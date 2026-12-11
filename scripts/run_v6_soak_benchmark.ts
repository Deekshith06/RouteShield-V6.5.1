/**
 * V6 Endurance Soak & Performance Benchmark:
 * 10,000+ synthetic GPS ticks (30+ minutes simulated high-speed NER corridor drive),
 * multi-turn map-matching, rerouting, and RSS memory drift measurement.
 */
import fs from "node:fs";
import path from "node:path";
import { buildOfflineGraphIndex, computeOfflineRoute, type OfflineGraphPack } from "../frontend/src/offlineRouter";
import { RoadMapMatcher } from "../frontend/src/mapMatching";
import { TurnNavigator } from "../frontend/src/turnByTurn";

const ROOT = "/Users/deekshith/Downloads/Chrome/ner-logistics 2";

function main() {
  const nodes: Array<[number, number, number]> = [];
  const edges: OfflineGraphPack["edges"] = [];
  for (let i = 0; i <= 200; i++) {
    nodes.push([i + 1, 91.7458 + i * 0.0025, 26.1445 + Math.sin(i * 0.25) * 0.004]);
  }
  for (let i = 0; i < 200; i++) {
    const u = i + 1;
    const v = i + 2;
    edges.push([
      1000 + i,
      u,
      v,
      280,
      45,
      1.2,
      0.15,
      0.05,
      false,
      false,
      false,
      true,
      null,
      null,
      9000 + i,
      i % 20 === 0 ? `NH-27 Sector ${Math.floor(i / 20) + 1}` : `Corridor Link ${i}`,
      "NH-27",
      String(1000 + i),
      null,
      [9000 + i],
      "primary",
    ]);
  }
  const pack: OfflineGraphPack = {
    version: "6.0",
    region: "soak-benchmark",
    generation: 6,
    revision: 1,
    bounds: [91.7, 26.1, 92.3, 26.2],
    generated_at: "2026-11-28T00:00:00Z",
    valid_until: "2027-01-01T00:00:00Z",
    sha256: "soak",
    node_count: nodes.length,
    edge_count: edges.length,
    nodes,
    edges,
    turn_restrictions: [],
  };

  const t0 = performance.now();
  const idx = buildOfflineGraphIndex(pack);
  const route = computeOfflineRoute(idx, {
    origin: { lon: nodes[0][1], lat: nodes[0][2] },
    destination: { lon: nodes[nodes.length - 1][1], lat: nodes[nodes.length - 1][2] },
    mode: "risk_weighted",
    riskAversion: "balanced",
  });
  const nav = new TurnNavigator(route.detour.edges, { graphIndex: idx, routeRevision: 1 });
  const matcher = new RoadMapMatcher();

  const rssBeforeMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;
  const totalTicks = 10_000;
  let ts = 1_700_000_000_000;
  for (let tick = 0; tick < totalTicks; tick++) {
    const frac = tick / (totalTicks - 1);
    const nIdx = Math.min(nodes.length - 2, Math.floor(frac * (nodes.length - 1)));
    const localT = frac * (nodes.length - 1) - nIdx;
    const lon = nodes[nIdx][1] + (nodes[nIdx + 1][1] - nodes[nIdx][1]) * localT;
    const lat = nodes[nIdx][2] + (nodes[nIdx + 1][2] - nodes[nIdx][2]) * localT;
    ts += 200; // 5 Hz over 2000s (~33 min simulated drive)
    const matched = matcher.matchGpsFix(idx, { lon, lat, accuracyM: 7.5, headingDeg: 85, speedMps: 14.0, timestampMs: ts });
    nav.updatePosition(
      { lon: matched.lon, lat: matched.lat, accuracyM: matched.uncertaintyM, headingDeg: 85, speedMps: 14.0, locationValid: true },
      false,
    );
  }
  const rssAfterMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;
  const elapsedMs = Math.round((performance.now() - t0) * 10) / 10;
  const finalState = nav.snapshotWaitingForLocation();
  void finalState;

  const out = {
    ticks: totalTicks,
    simulatedMinutes: 33.3,
    routeEdges: route.detour.edges.length,
    routeDistanceM: route.detour.distanceM,
    stepsGenerated: nav.getSteps().length,
    elapsedMs,
    rssBeforeMb,
    rssAfterMb,
    rssDeltaMb: Math.round((rssAfterMb - rssBeforeMb) * 10) / 10,
  };
  const outPath = path.join(ROOT, "artifacts", "benchmarks", "v6_soak_benchmark.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
}

main();
