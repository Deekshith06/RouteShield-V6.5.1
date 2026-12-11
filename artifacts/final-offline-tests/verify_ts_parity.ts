import fs from "node:fs";
import assert from "node:assert/strict";
import { buildOfflineGraphIndex, computeOfflineRoute, RoutingMode } from "../../frontend/src/offlineRouter";

const pack = JSON.parse(fs.readFileSync("/tmp/ner_cc_pack.json", "utf-8"));
const srv = JSON.parse(fs.readFileSync("/tmp/ner_srv_routes.json", "utf-8"));
const idx = buildOfflineGraphIndex(pack);

const modes: RoutingMode[] = [
  "fastest",
  "shortest",
  "risk_weighted",
  "essential_commodity",
  "emergency",
  "vehicle_restricted",
];

const comparisons: Record<string, unknown> = {};
for (const mode of modes) {
  const off = computeOfflineRoute(idx, {
    origin: { lon: 91.7458, lat: 26.1445 },
    destination: { lon: 91.8933, lat: 25.5788 },
    mode,
    riskAversion: "balanced",
  });
  const distDiffPct = Math.abs(off.detour.distanceM - srv[mode].dist) / Math.max(1, srv[mode].dist) * 100;
  const etaDiffPct = Math.abs(off.detour.etaSec - srv[mode].eta) / Math.max(1, srv[mode].eta) * 100;
  assert.ok(distDiffPct <= 1.0, `Mode ${mode} distance parity drifted by ${distDiffPct.toFixed(2)}%`);
  comparisons[mode] = {
    server_dist_m: srv[mode].dist,
    offline_dist_m: +off.detour.distanceM.toFixed(2),
    server_eta_s: srv[mode].eta,
    offline_eta_s: +off.detour.etaSec.toFixed(2),
    dist_diff_pct: +distDiffPct.toFixed(4),
    eta_diff_pct: +etaDiffPct.toFixed(4),
    offline_latency_ms: off.latencyMs,
  };
}
fs.writeFileSync("artifacts/final-offline-tests/live_parity_6modes.json", JSON.stringify(comparisons, null, 2));
console.log(JSON.stringify(comparisons, null, 2));
