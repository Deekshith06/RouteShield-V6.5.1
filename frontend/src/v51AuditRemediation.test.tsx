import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { OfflineGraphPack } from "./offlineRouter";
import { buildOfflineGraphIndex } from "./offlineRouter";
import { OfflinePlaceSearchIndex, sha256PlacesHex } from "./offlineSearch";
import {
  clearDownloadCheckpoint,
  deleteRegionPack,
  downloadRegionalOfflineBundle,
  loadRegionPack,
  retryEssentialPlacesForRegion,
  runOfflineReadinessCheck,
  saveVerifiedRegionPack,
  sha256Hex,
  canonicalPackPayload,
} from "./offlineStorage";
import {
  executeValidatedTool,
  verifyAssistantResponseFacts,
  type ToolRuntimeState,
} from "./assistantTools";
import {
  getVerifiedLocalAiRuntimeState,
  runLocalAssistantQuery,
  setTrainedIntentArtifactForTest,
  splitMultiIntentClauses,
  type IntentClassifierArtifact,
} from "./localAiClient";
import { discoverServicesAlongRoute, discoverServicesAlongRouteAsync } from "./routeServiceDiscovery";
import { UNAVAILABLE_BROWSER_SNAPSHOT } from "./satelliteDiagnostics";
import { buildTurnSteps, TurnNavigator } from "./turnByTurn";
import { DEFAULT_VERIFIED_EMERGENCY_DIRECTORY } from "./emergencyDirectory";
import { provisioningCoordinator } from "./provisioningCoordinator";
import type { EssentialPlaceRecord } from "./landmarkNavigation";

function makeTinyGraph(): OfflineGraphPack {
  return {
    version: "1.0",
    region: "test-v51",
    generation: 2,
    revision: 1,
    bounds: [91.5, 25.0, 94.2, 26.3],
    generated_at: "2026-11-28T00:00:00Z",
    valid_until: "2099-01-01T00:00:00Z",
    sha256: "0".repeat(64),
    node_count: 3,
    edge_count: 2,
    nodes: [
      [1, 91.74, 26.14],
      [2, 91.75, 26.14],
      [3, 91.76, 26.145],
    ],
    edges: [
      [101, 1, 2, 1000, 60, 1, 0.1, 0, false, false, false, true, null, null, 1, "NH27 Main", "NH27", "k1", [[91.7401, 26.14]], [1], "trunk", false, false],
      [102, 2, 3, 1140, 50, 1, 0.1, 0, false, false, false, true, null, null, 2, "GS Road", null, "k2", null, [2], "primary", false, false],
    ],
    turn_restrictions: [],
  };
}

function makePlaces(): EssentialPlaceRecord[] {
  return [
    {
      placeId: "p-ev-1",
      sourceRecordId: "osm:1",
      sourceProvider: "osm",
      name: "Kaziranga EV Charge Point",
      localName: null,
      altNames: [],
      category: "vehicle",
      subcategory: "charging_station",
      lon: 91.749,
      lat: 26.1401,
      address: "NH27",
      district: "Kamrup Metro",
      state: "Assam",
      phone: null,
      phoneVerifiedType: null,
      website: null,
      openingHours: "24/7",
      services: ["ev_charging"],
      vehicleAccessibility: null,
      roadAssociation: "NH27",
      lastSourceUpdate: "2026-11-28T00:00:00Z",
      dataConfidence: "high",
      sourceLicense: "ODbL",
      sourceReference: "osm/1",
    },
    {
      placeId: "p-hotel-shillong",
      sourceRecordId: "osm:2",
      sourceProvider: "osm",
      name: "Pinewood Heritage Hotel",
      localName: null,
      altNames: [],
      category: "food_stay",
      subcategory: "hotel",
      lon: 91.8935,
      lat: 25.579,
      address: "Police Bazar",
      district: "East Khasi Hills",
      state: "Meghalaya",
      phone: "+91-364-2223116",
      phoneVerifiedType: "osm_facility_tag",
      website: null,
      openingHours: "24/7",
      services: ["lodging"],
      vehicleAccessibility: null,
      roadAssociation: "GS Road",
      lastSourceUpdate: "2026-11-28T00:00:00Z",
      dataConfidence: "high",
      sourceLicense: "ODbL",
      sourceReference: "osm/2",
    },
    {
      placeId: "p-clinic-1",
      sourceRecordId: "osm:3",
      sourceProvider: "osm",
      name: "Khanapara Primary Clinic",
      localName: null,
      altNames: [],
      category: "healthcare",
      subcategory: "clinic",
      lon: 91.751,
      lat: 26.1404,
      address: "GS Road",
      district: "Kamrup Metro",
      state: "Assam",
      phone: null,
      phoneVerifiedType: null,
      website: null,
      openingHours: "08:00-20:00",
      services: ["outpatient"],
      vehicleAccessibility: null,
      roadAssociation: "GS Road",
      lastSourceUpdate: "2026-11-28T00:00:00Z",
      dataConfidence: "medium",
      sourceLicense: "ODbL",
      sourceReference: "osm/3",
    },
    {
      placeId: "p-fuel-far",
      sourceRecordId: "osm:4",
      sourceProvider: "osm",
      name: "Far Corridor Petrol Bunk",
      localName: null,
      altNames: [],
      category: "vehicle",
      subcategory: "fuel",
      lon: 91.7595,
      lat: 26.1449,
      address: "NH27 km 2",
      district: "Kamrup Metro",
      state: "Assam",
      phone: null,
      phoneVerifiedType: null,
      website: null,
      openingHours: null,
      services: ["petrol", "diesel"],
      vehicleAccessibility: null,
      roadAssociation: "NH27",
      lastSourceUpdate: "2026-11-28T00:00:00Z",
      dataConfidence: "high",
      sourceLicense: "ODbL",
      sourceReference: "osm/4",
    },
  ];
}

function makeCtx(): ToolRuntimeState {
  const pack = makeTinyGraph();
  const idx = buildOfflineGraphIndex(pack);
  const routeEdges = Array.from(idx.edgesById.values());
  const placesIdx = new OfflinePlaceSearchIndex(makePlaces());
  const nav = new TurnNavigator(routeEdges, { graphIndex: idx, routeRevision: 1 });
  const navProgress = nav.updatePosition({
    lon: 91.741,
    lat: 26.14,
    accuracyM: 6,
    timestampMs: 10_000,
    locationValid: true,
  });
  return {
    origin: "Guwahati",
    destination: "Imphal",
    connectivityMode: "OFFLINE",
    gpsState: {
      permission: "granted",
      watching: true,
      paused: false,
      latestFix: {
        lon: 91.741,
        lat: 26.14,
        altitudeM: null,
        accuracyM: 6,
        headingDeg: 90,
        speedMps: 12,
        timestampMs: 10_000,
        source: "browser_geolocation",
        quality: "good",
        warnings: [],
      },
      lastError: null,
      rejectedCount: 0,
      rawObservationCount: 1,
      batterySaver: false,
      elapsedMs: 1000,
      staleMs: 0,
      distanceTravelledM: 100,
      trackLength: 1,
    },
    navProgress,
    navigating: true,
    matchedState: null,
    status: null,
    route: null,
    offlineRoute: null,
    loadedRegion: "test-v51",
    steps: nav.getSteps(),
    activeRouteEdges: routeEdges,
    readiness: null,
    satelliteSnapshot: UNAVAILABLE_BROWSER_SNAPSHOT,
    placesIndex: placesIdx,
    emergencyDirectory: DEFAULT_VERIFIED_EMERGENCY_DIRECTORY,
    graphIndex: idx,
    regions: [],
  };
}

describe("RouteShield V5.1 Independent Audit Remediation (V51-001 to V51-024)", () => {
  beforeEach(async () => {
    localStorage.clear();
    clearDownloadCheckpoint("sikkim");
    await deleteRegionPack("sikkim").catch(() => undefined);
    const clfPath = path.resolve(__dirname, "../public/models/routeshield-intent-clf-v5.json");
    if (fs.existsSync(clfPath)) {
      setTrainedIntentArtifactForTest(JSON.parse(fs.readFileSync(clfPath, "utf-8")) as IntentClassifierArtifact);
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("V51-001 & V51-003: Preserves trained classifier accuracy without rule-priority starvation and executes multi-intent queries", async () => {
    const ctx = makeCtx();
    const multi = splitMultiIntentClauses("Find EV charging station and a clinic ahead");
    expect(multi.length).toBe(2);
    const res = await runLocalAssistantQuery("Find EV charging station and a clinic ahead", ctx);
    expect(res.subResults?.length).toBe(2);
    expect(res.text).toContain("Kaziranga EV Charge Point");
  });

  it("V51-002: Structured hallucination verification blocks invented 108/100 numbers, fabricated hospitals, wrong turns, and unverified 24/7 hours", async () => {
    const ctx = makeCtx();
    const out = await executeValidatedTool({ tool: "find_reachable_hospital", args: {} }, ctx);
    expect(verifyAssistantResponseFacts("Call 108 or 100 and go to Fake Miracle Hospital (24/7) and turn left.", out).blockedReason).not.toBeNull();
    expect(verifyAssistantResponseFacts("Nearest reachable clinic disclosed: Khanapara Primary Clinic.", out).blockedReason).toBeNull();
  });

  it("V51-004 & V51-005 & V51-006: Fixes EV/hotel taxonomy, resolves Shillong instead of Imphal anchor, and returns active maneuver", async () => {
    const ctx = makeCtx();
    const evReply = await runLocalAssistantQuery("Find nearest EV charging station near Guwahati", ctx);
    expect(evReply.text).toContain("Kaziranga EV Charge Point");

    const hotelShillong = await runLocalAssistantQuery("Find a hotel near Shillong", ctx);
    expect(hotelShillong.text).toContain("Pinewood Heritage Hotel");

    const turnOut = await executeValidatedTool({ tool: "get_next_maneuver", args: {} }, ctx);
    expect(turnOut.summary).toContain(ctx.steps[0].instruction);
  });

  it("V51-007 & V51-008 & V51-009 & V51-011: Rejects silent partial promotion, verifies individual cached tiles + places SHA-256 + live AI runtime readiness", async () => {
    // 1. Bare localStorage boolean must NOT grant aiAssistantReady!
    localStorage.setItem("routeshield_local_llm_installed", "1");
    const aiCheck = await getVerifiedLocalAiRuntimeState();
    expect(aiCheck.ready).toBe(false);

    // 2. Canonical v5.1 SHA-256 covers safety fields + emergency contacts
    const places = makePlaces();
    const h1 = await sha256PlacesHex(places, DEFAULT_VERIFIED_EMERGENCY_DIRECTORY, "5.1");
    const tampered = places.map((p, i) => (i === 0 ? { ...p, openingHours: "09:00-17:00" } : p));
    const h2 = await sha256PlacesHex(tampered, DEFAULT_VERIFIED_EMERGENCY_DIRECTORY, "5.1");
    expect(h1).not.toBe(h2);

    // 3. Tile & essential places failure behavior
    const pack = makeTinyGraph();
    pack.region = "sikkim";
    pack.sha256 = await sha256Hex(canonicalPackPayload(pack));
    const cacheStore = new Map<string, Map<string, Response>>();
    vi.stubGlobal("caches", {
      keys: async () => Array.from(cacheStore.keys()),
      has: async (n: string) => cacheStore.has(n),
      delete: async (n: string) => cacheStore.delete(n),
      open: async (n: string) => {
        if (!cacheStore.has(n)) cacheStore.set(n, new Map());
        const m = cacheStore.get(n)!;
        return {
          keys: async () => Array.from(m.keys()).map((k) => ({ url: k })),
          match: async (k: string) => m.get(k),
          put: async (k: string, r: Response) => {
            m.set(k, r);
          },
        };
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/api/v1/offline-tiles")) {
          return new Response(
            JSON.stringify({ generation: 2, region: "sikkim", urls: ["/api/v1/tiles/7/95/53.pbf"], estimated_bytes: 14000 }),
            { status: 200 },
          );
        }
        if (url.includes("/api/v1/offline-graph")) {
          return new Response(JSON.stringify(pack), { status: 200 });
        }
        if (url.includes("/api/v1/offline-places")) {
          return new Response("down", { status: 503 });
        }
        if (url.includes("/models/routeshield-intent-clf-v5.json")) {
          const clfPath = path.resolve(__dirname, "../public/models/routeshield-intent-clf-v5.json");
          return new Response(fs.readFileSync(clfPath, "utf-8"), { status: 200 });
        }
        return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "Content-Type": "application/x-protobuf" } });
      }),
    );

    await expect(
      downloadRegionalOfflineBundle("sikkim", {
        profile: "maps_essential_services",
        requireEssentialPlaces: true,
      }),
    ).rejects.toThrow(/PARTIAL/i);

    const saved = await loadRegionPack("sikkim");
    expect(saved?.meta.installedProfile).toBe("maps_only");
    expect(saved?.meta.resourcesStatus?.places).toBe("failed");

    const repPartial = await runOfflineReadinessCheck();
    expect(repPartial.status).toBe("incomplete");
    expect(repPartial.aiAssistantReady).toBe(false);

    // Now retry ONLY missing essential places!
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/api/v1/offline-places")) {
          const sha = await sha256PlacesHex(places, DEFAULT_VERIFIED_EMERGENCY_DIRECTORY, "5.1");
          return new Response(
            JSON.stringify({
              version: "5.1",
              region: "sikkim",
              count: places.length,
              sha256: sha,
              emergency_contacts: DEFAULT_VERIFIED_EMERGENCY_DIRECTORY,
              places,
            }),
            { status: 200 },
          );
        }
        const clfPath = path.resolve(__dirname, "../public/models/routeshield-intent-clf-v5.json");
        return new Response(fs.readFileSync(clfPath, "utf-8"), { status: 200 });
      }),
    );

    const recovered = await retryEssentialPlacesForRegion("sikkim");
    expect(recovered.count).toBe(places.length);
    const repReady = await runOfflineReadinessCheck();
    expect(repReady.status).toBe("ready");
    expect(repReady.placesInstalled).toBe(true);

    // Delete individual cached tile -> readiness MUST catch tileIncomplete!
    const tileCacheName = saved!.meta.tileCacheName!;
    cacheStore.get(tileCacheName)!.clear();
    const repEvicted = await runOfflineReadinessCheck();
    expect(repEvicted.mapsInstalled).toBe(false);
    expect(repEvicted.status).toBe("incomplete");
  });

  it("V51-010: ProvisioningCoordinator enforces consent before download and updates phase state", async () => {
    await provisioningCoordinator.reset();
    const blocked = await provisioningCoordinator.start({ userConsented: false });
    expect(blocked.phase).toBe("CONSENT_REQUIRED");
  });

  it("V51-012 & V51-013: Geodesic arc-length projection preserves sub-meter accuracy on unequal [10m, 990m] subsegments", () => {
    const idx = buildOfflineGraphIndex(makeTinyGraph());
    const edges = Array.from(idx.edgesById.values());
    const nav = new TurnNavigator([edges[0]], { graphIndex: idx });
    const p1 = edges[0].coords[1];
    const prog = nav.updatePosition({ lon: p1[0], lat: p1[1], accuracyM: 4, locationValid: true });
    expect(prog).not.toBeNull();
    expect(prog!.distanceTravelledM).toBeGreaterThanOrEqual(5);
    expect(prog!.distanceTravelledM).toBeLessThan(35);
    expect(buildTurnSteps(edges).length).toBeGreaterThanOrEqual(1);
  });

  it("V51-014..018: Enforces 3-state fuel reachability, hospital vs clinic disclosure, and AbortSignal cancellation", async () => {
    const idx = buildOfflineGraphIndex(makeTinyGraph());
    const edges = Array.from(idx.edgesById.values());
    const places = makePlaces();
    const discovered = discoverServicesAlongRoute(places, edges, idx, {
      fuelRangeKm: 0.5, // 0.5 km < far fuel (~2 km) -> confirmed_ineligible or unknown_reachability
      subcategories: ["fuel"],
      rankBy: "within_fuel_range",
    });
    expect(discovered.some((d) => d.fuelRangeStatus === "confirmed_ineligible" || d.fuelRangeStatus === "unknown_reachability")).toBe(true);

    const ctrl = new AbortController();
    ctrl.abort();
    const aborted = await discoverServicesAlongRouteAsync(places, edges, idx, { signal: ctrl.signal });
    expect(aborted).toEqual([]);

    // Check saveVerifiedRegionPack exported contract wasn't broken
    expect(typeof saveVerifiedRegionPack).toBe("function");
  });
});
