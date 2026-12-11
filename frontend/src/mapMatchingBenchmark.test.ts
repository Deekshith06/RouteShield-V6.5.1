import { describe, expect, it } from "vitest";
import {
  classifyFixQuality,
  GpsDiagnosticsController,
  validatePositionFix,
} from "./gpsDiagnostics";
import { RoadMapMatcher, MAX_DR_SECONDS, MAX_DR_UNCERTAINTY_M } from "./mapMatching";
import {
  buildOfflineGraphIndex,
  geodesicDistanceM,
  OfflineGraphPack,
} from "./offlineRouter";
import { canonicalPackPayload, sha256Hex } from "./offlineStorage";

async function makeStressPack(): Promise<OfflineGraphPack> {
  // Complex NER mountain junction network:
  // - Main highway (1->2->3->4) heading East then curving North-East (hairpin bend 3->4->5)
  // - Parallel frontage service road (1->12->2) offset ~28m north
  // - Intersecting branch road (2->6) going South
  const nodes: OfflineGraphPack["nodes"] = [
    [1, 91.8500, 25.5500],
    [2, 91.8600, 25.5500],
    [3, 91.8700, 25.5520],
    [4, 91.8705, 25.5535], // sharp switchback apex
    [5, 91.8610, 25.5560], // westbound upper ridge arm
    [6, 91.8600, 25.5420], // south cross road
    [12, 91.8550, 25.55025], // parallel service lane node (~28m N)
  ];
  const edges: OfflineGraphPack["edges"] = [
    [101, 1, 2, 1005, 60, 10, 0.1, 0.0, false, false, false, true, null, null, 1, "NH-6 Main", "NH-6", "pk-1-2", null],
    [102, 2, 3, 1030, 55, 14, 0.2, 0.0, false, false, false, true, null, null, 2, "NH-6 Ascent", "NH-6", "pk-2-3", null],
    [103, 3, 4, 175, 30, 24, 0.3, 0.0, false, false, false, true, null, null, 3, "Hairpin Outer", "NH-6", "pk-3-4", null],
    [104, 4, 5, 995, 45, 18, 0.25, 0.0, false, false, false, true, null, null, 4, "Upper Ridge", "NH-6", "pk-4-5", null],
    [105, 2, 6, 890, 40, 12, 0.15, 0.0, false, false, false, true, null, null, 5, "Shillong South Spur", "SH-5", "pk-2-6", null],
    [106, 1, 12, 505, 25, 4, 0.4, 0.0, false, false, false, false, null, null, 6, "Service Lane W", null, "pk-svc-w", null],
    [107, 12, 2, 505, 25, 4, 0.4, 0.0, false, false, false, false, null, null, 7, "Service Lane E", null, "pk-svc-e", null],
  ];
  const pack: OfflineGraphPack = {
    version: "1.0",
    region: "meghalaya",
    generation: 1,
    revision: 1,
    bounds: [91.84, 25.53, 91.88, 25.57],
    generated_at: "2026-11-26T00:00:00Z",
    valid_until: "2026-11-27T00:00:00Z",
    sha256: "",
    node_count: nodes.length,
    edge_count: edges.length,
    nodes,
    edges,
    turn_restrictions: [],
  };
  pack.sha256 = await sha256Hex(canonicalPackPayload(pack));
  return pack;
}

describe("Sections 9-11 GNSS Diagnostics, Map-Matching Benchmark & Dead Reckoning Audit", () => {
  it("disambiguates parallel frontage lane vs highway, handles mountain hairpin & tunnel bounded DR", async () => {
    const pack = await makeStressPack();
    const index = buildOfflineGraphIndex(pack);
    const matcher = new RoadMapMatcher();
    const t0 = 1_764_180_000_000;

    // 1. Noisy fixes biased toward parallel service lane (~14m from main road, ~14m from service lane),
    // heading East (90 deg) continuing onto edge 102 (topologically connected to 101)
    const trace = [
      { lon: 91.852, lat: 25.55002, accuracyM: 12, headingDeg: 89, speedMps: 14, timestampMs: t0, truthEdge: 101 },
      { lon: 91.856, lat: 25.55010, accuracyM: 14, headingDeg: 90, speedMps: 14, timestampMs: t0 + 25_000, truthEdge: 101 },
      { lon: 91.864, lat: 25.55090, accuracyM: 12, headingDeg: 78, speedMps: 13, timestampMs: t0 + 75_000, truthEdge: 102 },
      // Hairpin climb: 3->4 (bearing ~15 deg) then 4->5 (bearing ~285 deg)
      { lon: 91.8703, lat: 25.5529, accuracyM: 10, headingDeg: 16, speedMps: 8, timestampMs: t0 + 110_000, truthEdge: 103 },
      { lon: 91.8660, lat: 25.5548, accuracyM: 12, headingDeg: 286, speedMps: 11, timestampMs: t0 + 145_000, truthEdge: 104 },
    ];

    let correctEdges = 0;
    const crossTrackErrors: number[] = [];
    for (const pt of trace) {
      const m = matcher.matchGpsFix(index, pt);
      expect(m.mode).toBe("matched_gps");
      if (m.edgeId === pt.truthEdge) correctEdges += 1;
      crossTrackErrors.push(geodesicDistanceM(pt.lon, pt.lat, m.lon, m.lat));
    }
    expect(correctEdges).toBeGreaterThanOrEqual(4); // >= 80% accuracy on ambiguous parallel + hairpin
    const maxXte = Math.max(...crossTrackErrors);
    expect(maxXte).toBeLessThan(35);

    // 2. Tunnel blackout (dead reckoning bounded growth -> clean degradation after 60s / 200m)
    const dr20 = matcher.stepDeadReckoning(index, trace[trace.length - 1].timestampMs + 20_000);
    expect(dr20.mode).toBe("dead_reckoning");
    expect(dr20.source).toBe("dead_reckoning");
    expect(dr20.uncertaintyM).toBeGreaterThan(10);
    expect(dr20.uncertaintyM).toBeLessThanOrEqual(MAX_DR_UNCERTAINTY_M);

    const drOverLimit = matcher.stepDeadReckoning(index, trace[trace.length - 1].timestampMs + (MAX_DR_SECONDS + 5) * 1000);
    expect(drOverLimit.mode).toBe("degraded_unlocalized");
    expect(drOverLimit.confidence).toBe(0);
    expect(drOverLimit.warning).toContain("limit exceeded");

    // 3. Reacquisition after tunnel recovery
    const reacquired = matcher.matchGpsFix(index, {
      lon: 91.862,
      lat: 25.5558,
      accuracyM: 10,
      headingDeg: 286,
      speedMps: 11,
      timestampMs: trace[trace.length - 1].timestampMs + 75_000,
    });
    expect(reacquired.mode).toBe("matched_gps");
    expect(reacquired.edgeId).toBe(104);
  });

  it("enforces GPS fix validation: rejects null-island, NaN, supersonic jumps, marks stale fixes, exports valid GPX", () => {
    const now = 1_764_180_500_000;
    expect(validatePositionFix({ lon: 0, lat: 0, accuracyM: 10, timestampMs: now }, null, now).fix).toBeNull();
    expect(validatePositionFix({ lon: Number.NaN, lat: 26.1, accuracyM: 10, timestampMs: now }, null, now).fix).toBeNull();

    const first = validatePositionFix({ lon: 91.7458, lat: 26.1445, accuracyM: 12, timestampMs: now - 5000, source: "browser_geolocation" }, null, now).fix!;
    expect(first.quality).toBe("good");

    // 50 km teleport in 2 seconds -> implausible jump rejected
    const jump = validatePositionFix({ lon: 92.25, lat: 26.1445, accuracyM: 30, timestampMs: now - 3000, source: "browser_geolocation" }, first, now);
    expect(jump.fix).toBeNull();
    expect(jump.rejectionReason).toMatch(/Implausible position jump/i);

    expect(classifyFixQuality(10, 25_000).quality).toBe("stale");
    expect(classifyFixQuality(180, 1000).quality).toBe("poor");

    const ctrl = new GpsDiagnosticsController();
    ctrl.ingestRawPosition({ lon: 91.7458, lat: 26.1445, accuracyM: 12, timestampMs: now - 5000, source: "browser_geolocation" }, now - 5000);
    ctrl.ingestRawPosition({ lon: 92.25, lat: 26.1445, accuracyM: 40, timestampMs: now - 3000, source: "browser_geolocation" }, now - 3000);
    expect(ctrl.snapshot(now).rejectedCount).toBe(1);
    const diagJson = JSON.parse(ctrl.exportDiagnosticsJson(now));
    expect(diagJson.track).toHaveLength(1);
    expect(diagJson.disclaimer).toContain("not raw satellite GNSS");
  });
});
