import { webcrypto } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { AppProvider } from "./AppContext";
import { AssistantPanel } from "./components/AssistantPanel";
import { diagnoseConnection } from "./connectivityMode";
import { DEFAULT_VERIFIED_EMERGENCY_DIRECTORY } from "./emergencyDirectory";
import { GpsDiagnosticsController } from "./gpsDiagnostics";
import type { EssentialPlaceRecord } from "./landmarkNavigation";
import { runLocalAssistantQuery, setTrainedIntentArtifactForTest } from "./localAiClient";
import { OfflinePlaceSearchIndex } from "./offlineSearch";
import { UNAVAILABLE_BROWSER_SNAPSHOT } from "./satelliteDiagnostics";
import { StreamingSha256, sha256ResponseHex } from "./streamingSha256";
import type { ToolRuntimeState } from "./assistantTools";

function makeV52SamplePlaces(): EssentialPlaceRecord[] {
  return [
    {
      placeId: "v52-hosp-1",
      sourceRecordId: "osm:node/90001",
      sourceProvider: "OpenStreetMap",
      name: "Guwahati Medical College Hospital",
      localName: null,
      altNames: ["GMCH"],
      category: "emergency",
      subcategory: "hospital",
      lon: 91.771,
      lat: 26.153,
      address: "Bhangagarh, Guwahati",
      district: "Kamrup Metropolitan",
      state: "Assam",
      phone: "+91-361-2529457",
      phoneVerifiedType: "osm_tag",
      website: null,
      openingHours: "24/7",
      services: ["emergency"],
      vehicleAccessibility: "road_access",
      roadAssociation: "GS Road",
      lastSourceUpdate: "2026-11-01",
      dataConfidence: "high",
      sourceLicense: "ODbL",
      sourceReference: "osm:node/90001",
    },
    {
      placeId: "v52-fuel-1",
      sourceRecordId: "osm:node/90002",
      sourceProvider: "OpenStreetMap",
      name: "IndianOil Khanapara Pump",
      localName: null,
      altNames: ["IOCL Khanapara"],
      category: "vehicle",
      subcategory: "fuel",
      lon: 91.821,
      lat: 26.122,
      address: "NH-27, Khanapara",
      district: "Kamrup Metropolitan",
      state: "Assam",
      phone: null,
      phoneVerifiedType: "none",
      website: null,
      openingHours: null,
      services: ["fuel"],
      vehicleAccessibility: "highway_access",
      roadAssociation: "NH-27",
      lastSourceUpdate: "2026-11-01",
      dataConfidence: "medium",
      sourceLicense: "ODbL",
      sourceReference: "osm:node/90002",
    },
  ];
}

function makeCtx(overrides: Partial<ToolRuntimeState> = {}): ToolRuntimeState {
  return {
    origin: "Guwahati",
    destination: "Imphal",
    connectivityMode: "ONLINE",
    status: null,
    route: null,
    offlineRoute: null,
    activeRouteEdges: [],
    graphIndex: null,
    placesIndex: new OfflinePlaceSearchIndex([]),
    placesStatus: "missing",
    emergencyDirectory: DEFAULT_VERIFIED_EMERGENCY_DIRECTORY,
    gpsState: new GpsDiagnosticsController().snapshot(),
    matchedState: null,
    navigating: false,
    navProgress: null,
    steps: [],
    readiness: null,
    satelliteSnapshot: UNAVAILABLE_BROWSER_SNAPSHOT,
    regions: [],
    loadedRegion: null,
    ...overrides,
  };
}

describe("RouteShield V5.2 Real Application & Assistant Remediation", () => {
  afterEach(() => {
    setTrainedIntentArtifactForTest(null);
    vi.restoreAllMocks();
  });

  it("computes streaming SHA-256 identically to WebCrypto across multi-chunk streams", async () => {
    const payload = new TextEncoder().encode("RouteShield-V5.2-Streaming-SHA256-".repeat(4500));
    const hasher = new StreamingSha256();
    for (let i = 0; i < payload.length; i += 65536) {
      hasher.update(payload.subarray(i, Math.min(payload.length, i + 65536)));
    }
    const streamHex = hasher.digestHex();
    const expectedBuf = await webcrypto.subtle.digest("SHA-256", payload);
    const expectedHex = Buffer.from(expectedBuf).toString("hex");
    expect(streamHex).toBe(expectedHex);

    const streamResp = new Response(
      new ReadableStream({
        start(ctrl) {
          ctrl.enqueue(payload.subarray(0, 1024));
          ctrl.enqueue(payload.subarray(1024));
          ctrl.close();
        },
      }),
    );
    expect(await sha256ResponseHex(streamResp)).toBe(expectedHex);
  });

  it("separates plain-language connection labels from technical diagnostics", () => {
    const down = diagnoseConnection({
      navigatorOnline: true,
      apiReachable: false,
      httpStatus: 502,
      probeLatencyMs: 120,
      consecutiveFailures: 1,
    });
    expect(down.userLabel).toBe("Connection interrupted");
    expect(down.technicalCode).toBe("BACKEND_UNREACHABLE");
    expect(down.userLabel).not.toContain("DEGRADED_CONNECTION");

    const rate = diagnoseConnection({
      navigatorOnline: true,
      apiReachable: false,
      httpStatus: 429,
      probeLatencyMs: 45,
      consecutiveFailures: 1,
    });
    expect(rate.userLabel).toBe("Rate limited");

    const ok = diagnoseConnection({
      navigatorOnline: true,
      apiReachable: true,
      httpStatus: 200,
      geoServiceAvailable: true,
      probeLatencyMs: 85,
      consecutiveFailures: 0,
    });
    expect(ok.userLabel).toBe("Online");
  });

  it("handles greetings, gratitude, app help, and out-of-domain queries without geographic DB or GPS", async () => {
    const ctx = makeCtx({ placesIndex: new OfflinePlaceSearchIndex([]), placesStatus: "missing", connectivityMode: "OFFLINE" });
    for (const q of ["hi", "Hello!", "Good morning", "thank you", "What can you do?", "How do I download offline maps?", "What is the capital of France?"]) {
      const r = await runLocalAssistantQuery(q, ctx);
      expect(["greeting", "gratitude", "app_help", "out_of_domain"]).toContain(r.intent);
      expect(r.intent).not.toBe("search_places");
      expect(r.text).not.toContain("No matching facility was found");
    }
  });

  it("distinguishes missing, loading, corrupt DB states and uses online search fallback cleanly when connected", async () => {
    // Missing DB offline -> actionable download CTA, never misleading empty no-results
    const missingRes = await runLocalAssistantQuery(
      "Where is the nearest reachable hospital?",
      makeCtx({ connectivityMode: "OFFLINE", placesStatus: "missing" }),
    );
    expect(missingRes.toolOutput.recoveryAction).toBe("download_offline");
    expect(missingRes.text).toContain("not installed");

    // Loading DB -> retry notice
    const loadingRes = await runLocalAssistantQuery(
      "Find a petrol station ahead on my route",
      makeCtx({ connectivityMode: "OFFLINE", placesStatus: "loading" }),
    );
    expect(loadingRes.toolOutput.recoveryAction).toBe("retry");
    expect(loadingRes.text).toContain("loading");

    // Corrupt DB -> repair notice
    const corruptRes = await runLocalAssistantQuery(
      "Find a petrol station ahead on my route",
      makeCtx({ connectivityMode: "OFFLINE", placesStatus: "corrupt" }),
    );
    expect(corruptRes.toolOutput.recoveryAction).toBe("repair_db");
    expect(corruptRes.text).toContain("integrity check failed");

    // Online fallback when DB missing -> calls /api/v1/services/search and labels live result
    const mockFetch = vi.fn().mockImplementation(async (url: string | URL) => {
      const s = String(url);
      if (s.includes("/api/v1/services/search")) {
        return new Response(
          JSON.stringify({
            source: "server_v5_dataset",
            total_dataset_places: 11267,
            places: makeV52SamplePlaces().filter((p) => p.subcategory === "fuel"),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", mockFetch);
    const onlineFallback = await runLocalAssistantQuery(
      "Find a petrol station ahead on my route",
      makeCtx({ connectivityMode: "ONLINE", placesStatus: "missing" }),
    );
    expect(mockFetch).toHaveBeenCalled();
    expect(onlineFallback.toolOutput.referencedPlaces.length).toBeGreaterThan(0);
    expect(onlineFallback.text).toContain("IndianOil Khanapara Pump");
    expect(onlineFallback.toolOutput.dataSourceLabel).toContain("Online");
  });

  it("supports conversational follow-up reranking and waypoint confirmation without mutating route silently", async () => {
    const places = makeV52SamplePlaces();
    const ctx = makeCtx({
      placesIndex: new OfflinePlaceSearchIndex(places),
      placesStatus: "ready",
      lastCandidatePlaces: places.filter((p) => p.subcategory === "fuel"),
    });
    const followTake = await runLocalAssistantQuery("Take me there", ctx);
    expect(followTake.toolOutput.pendingConfirmation?.action).toBe("set_destination");
    expect(followTake.toolOutput.pendingConfirmation?.label).toContain("IndianOil Khanapara Pump");

    const followWay = await runLocalAssistantQuery("Continue to my original destination afterward", ctx);
    expect(followWay.toolOutput.pendingConfirmation?.action).toBe("add_waypoint");
    expect(followWay.toolOutput.pendingConfirmation?.label).toContain("Imphal");
  });

  it("renders redesigned AssistantPanel cleanly without raw DEGRADED_CONNECTION or horizontal scroll chips", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("API unavailable")));
    render(
      <AppProvider>
        <AssistantPanel open onClose={() => {}} onOpenSetup={() => {}} />
      </AppProvider>,
    );
    await waitFor(() => expect(screen.getByRole("complementary", { name: /RouteShield travel assistant/i })).toBeTruthy());
    const aside = screen.getByRole("complementary", { name: /RouteShield travel assistant/i });
    expect(aside.textContent).not.toContain("DEGRADED_CONNECTION");
    // Chips wrap instead of overflow-x-auto horizontal strip
    expect(aside.querySelector("div.overflow-x-auto")).toBeNull();
  });
});
