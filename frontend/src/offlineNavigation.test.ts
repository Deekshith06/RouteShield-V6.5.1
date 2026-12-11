import { afterEach, describe, expect, it, vi } from "vitest";
import { db as reportsDb } from "./db";
import { RoadMapMatcher, MAX_DR_SECONDS } from "./mapMatching";
import { OfflineRoutingClient } from "./offlineNavigationEngine";
import {
  buildOfflineGraphIndex,
  computeOfflineRoute,
  OfflineGraphPack,
} from "./offlineRouter";
import {
  canonicalPackPayload,
  checkStorageQuotaSufficient,
  deleteRegionPack,
  listStoredRegionPacks,
  loadRegionPack,
  saveVerifiedRegionPack,
  sha256Hex,
  verifyGraphPackIntegrity,
} from "./offlineStorage";
import { getSnapToFixAvailability, attemptCameraSnapToFix } from "./snapToFix";
import { buildTurnSteps, TurnNavigator } from "./turnByTurn";

async function makeSignedTestPack(region = "meghalaya"): Promise<OfflineGraphPack> {
  const nodes: OfflineGraphPack["nodes"] = [
    [1, 91.85, 25.55],
    [2, 91.88, 25.55],
    [3, 91.91, 25.55],
    [4, 91.88, 25.58],
  ];
  const edges: OfflineGraphPack["edges"] = [
    // edge 1->2 fast risky NH-6
    [10, 1, 2, 3010, 60, 22, 0.91, 0.1, false, false, false, true, null, null, 1001, "GS Road", "NH-6", "pk-1-2", null],
    [11, 2, 3, 3010, 60, 24, 0.89, 0.1, false, false, false, true, null, null, 1002, "Shillong Bypass", "NH-6", "pk-2-3", null],
    // safer mountain detour 1->4->3 (hgv restricted bridge variant test)
    [12, 1, 4, 4200, 50, 8, 0.05, 0.0, false, false, false, true, 25, 4.5, 1003, "Mawiong Loop", "SH-1", "pk-1-4", [[91.86, 25.565]]],
    [13, 4, 3, 4200, 50, 8, 0.05, 0.0, false, false, false, true, 12, 3.8, 1004, "East Khasi Spur", "SH-1", "pk-4-3", null],
    // parallel frontage road near node 1->2 offset ~28m north (for map matching; high hazard)
    [14, 1, 2, 3015, 25, 4, 0.72, 0.0, false, false, false, false, null, null, 1005, "Service Lane", null, "pk-svc-1-2", [[91.865, 25.55025]]],
  ];
  const turn_restrictions: OfflineGraphPack["turn_restrictions"] = [];
  const basePack: OfflineGraphPack = {
    version: "1.0",
    region,
    generation: 2,
    revision: 7,
    bounds: [91.8, 25.5, 91.95, 25.62],
    generated_at: "2026-11-26T12:00:00Z",
    valid_until: "2026-11-26T18:00:00Z",
    sha256: "",
    node_count: nodes.length,
    edge_count: edges.length,
    nodes,
    edges,
    turn_restrictions,
  };
  basePack.sha256 = await sha256Hex(canonicalPackPayload(basePack));
  return basePack;
}

describe("Phases 5-8 Offline Routing, Pack Integrity, Turn-by-Turn, Map Matching & Camera Gate", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await deleteRegionPack("meghalaya").catch(() => undefined);
  });

  it("verifies pack SHA-256, rejects tampered packs, checks quota, and isolates queued reports", async () => {
    const pack = await makeSignedTestPack();
    expect(await verifyGraphPackIntegrity(pack)).toBe(true);

    const tampered: OfflineGraphPack = {
      ...pack,
      edges: pack.edges.map((e, i) => (i === 0 ? [e[0], e[1], e[2], 9999, ...e.slice(4)] as typeof e : e)),
    };
    expect(await verifyGraphPackIntegrity(tampered)).toBe(false);
    await expect(saveVerifiedRegionPack(tampered, 4, 1024)).rejects.toThrow(/Checksum/i);

    await saveVerifiedRegionPack(pack, 12, 200_000);
    const loaded = await loadRegionPack("meghalaya");
    expect(loaded?.meta.edgeCount).toBe(5);
    expect((await listStoredRegionPacks()).some((m) => m.region === "meghalaya")).toBe(true);

    // Deleting offline map pack leaves offline incident queue DB untouched
    const queuedBefore = await reportsDb.reports.count();
    await deleteRegionPack("meghalaya");
    expect(await loadRegionPack("meghalaya")).toBeNull();
    expect(await reportsDb.reports.count()).toBe(queuedBefore);

    vi.stubGlobal("navigator", {
      storage: { estimate: async () => ({ quota: 1_000_000, usage: 900_000 }) },
    });
    const quotaCheck = await checkStorageQuotaSufficient(500_000);
    expect(quotaCheck.ok).toBe(false);
    expect(quotaCheck.warning).toContain("Insufficient offline storage");
  });

  it("computes fastest vs risk-weighted offline detours and respects vehicle weight limits in worker client", async () => {
    const pack = await makeSignedTestPack();
    const client = new OfflineRoutingClient(false);
    await client.loadPack(pack);

    const safe = await client.computeRoute({
      origin: { lon: 91.85, lat: 25.55 },
      destination: { lon: 91.91, lat: 25.55 },
      mode: "risk_weighted",
      riskAversion: "balanced",
    });
    expect(safe.offlineMode).toBe(true);
    expect(safe.fastest.edges.map((e) => e.id)).toEqual([10, 11]);
    expect(safe.detour.edges.map((e) => e.id)).toEqual([12, 13]);
    expect(safe.avoidedEdges.length).toBe(2);

    // 18-tonne HGV cannot take edge 13 (maxweight_t = 12) so vehicle_restricted falls back to NH-6
    const hgv = await client.computeRoute({
      origin: { lon: 91.85, lat: 25.55 },
      destination: { lon: 91.91, lat: 25.55 },
      mode: "vehicle_restricted",
      riskAversion: "balanced",
      vehicleWeightT: 18,
    });
    expect(hgv.detour.edges.map((e) => e.id)).toEqual([10, 11]);

    // Local field report blockage blocks detour edges cleanly
    const blockedDetour = await client.computeRoute({
      origin: { lon: 91.85, lat: 25.55 },
      destination: { lon: 91.91, lat: 25.55 },
      mode: "risk_weighted",
      riskAversion: "balanced",
      localBlockedKeys: new Set(["pk-1-4"]),
    });
    expect(blockedDetour.detour.edges.map((e) => e.id)).toEqual([10, 11]);
    client.dispose();
  });

  it("generates accurate turn-by-turn steps and debounced off-route detection", async () => {
    const pack = await makeSignedTestPack();
    const idx = buildOfflineGraphIndex(pack);
    const res = computeOfflineRoute(idx, {
      origin: { lon: 91.85, lat: 25.55 },
      destination: { lon: 91.91, lat: 25.55 },
      mode: "risk_weighted",
      riskAversion: "balanced",
    });

    const steps = buildTurnSteps(res.detour.edges);
    expect(steps[0].kind).toBe("depart");
    expect(steps[0].instruction).toContain("SH-1");
    expect(steps[steps.length - 1].kind).toBe("arrive");

    const nav = new TurnNavigator(res.detour.edges);
    const onRoute = nav.updatePosition({ lon: 91.86, lat: 25.565, accuracyM: 10 }, false);
    expect(onRoute?.offRoute).toBe(false);

    // Single noisy jump does not false-trigger off-route; second consecutive off-route fix does
    const stray1 = nav.updatePosition({ lon: 91.86, lat: 25.53, accuracyM: 12 }, false);
    expect(stray1?.offRoute).toBe(false);
    const stray2 = nav.updatePosition({ lon: 91.86, lat: 25.529, accuracyM: 12 }, false);
    expect(stray2?.offRoute).toBe(true);
  });

  it("performs HMM map matching and bounded dead reckoning that degrades cleanly past 60s", async () => {
    const pack = await makeSignedTestPack();
    const idx = buildOfflineGraphIndex(pack);
    const matcher = new RoadMapMatcher();
    const t0 = Date.now();

    const matched = matcher.matchGpsFix(idx, {
      lon: 91.862,
      lat: 25.55002,
      accuracyM: 8,
      headingDeg: 90,
      speedMps: 15,
      timestampMs: t0,
    });
    expect(matched.mode).toBe("matched_gps");
    expect(matched.edgeId).toBe(10); // Main eastbound NH-6 corridor

    // 15 seconds into tunnel GPS blackout
    const drMid = matcher.stepDeadReckoning(idx, t0 + 15_000);
    expect(drMid.mode).toBe("dead_reckoning");
    expect(drMid.source).toBe("dead_reckoning");
    expect(drMid.uncertaintyM).toBeGreaterThan(20);
    expect(drMid.lon).toBeGreaterThan(matched.lon);

    // Past 60s tunnel limit -> explicit degraded state (never silent infinite drift)
    const drExpired = matcher.stepDeadReckoning(idx, t0 + (MAX_DR_SECONDS + 10) * 1000);
    expect(drExpired.mode).toBe("degraded_unlocalized");
    expect(drExpired.confidence).toBe(0);
    expect(drExpired.warning).toContain("Dead-reckoning limit exceeded");
  });

  it("keeps Camera Snap-to-Fix explicitly gated when no NER street-level dataset is verified", () => {
    const avail = getSnapToFixAvailability();
    expect(avail.enabled).toBe(false);
    expect(avail.reasonCode).toBe("NO_UNVERIFIED_NER_STREETVIEW_DATASET");
    expect(() => attemptCameraSnapToFix(new Uint8Array([1, 2, 3]))).toThrow(/disabled/i);
  });
});
