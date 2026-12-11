import fs from 'node:fs';
import path from 'node:path';
import { createServer } from '/Users/deekshith/Downloads/Chrome/ner-logistics 2/frontend/node_modules/vite/dist/node/index.js';

const ROOT = '/Users/deekshith/Downloads/Chrome/ner-logistics 2';
const vite = await createServer({
  root: path.join(ROOT, 'frontend'),
  server: { middlewareMode: true },
  appType: 'custom',
});

try {
  const ai = await vite.ssrLoadModule('/src/localAiClient.ts');
  const tools = await vite.ssrLoadModule('/src/assistantTools.ts');
  const turn = await vite.ssrLoadModule('/src/turnByTurn.ts');
  const router = await vite.ssrLoadModule('/src/offlineRouter.ts');
  const searchMod = await vite.ssrLoadModule('/src/offlineSearch.ts');
  const discMod = await vite.ssrLoadModule('/src/routeServiceDiscovery.ts');

  const clfArt = JSON.parse(fs.readFileSync(path.join(ROOT, 'frontend/public/models/routeshield-intent-clf-v5.json'), 'utf8'));
  ai.setTrainedIntentArtifactForTest(clfArt);

  const testRows = fs.readFileSync(path.join(ROOT, 'ml-assistant/datasets/test_locked.jsonl'), 'utf8')
    .trim().split('\n').map((l) => JSON.parse(l));

  // Minimal runtime context using empty index just for intent selection check
  const dummyCtx = {
    origin: 'Guwahati',
    destination: 'Imphal',
    connectivityMode: 'OFFLINE',
    status: null,
    route: null,
    offlineRoute: null,
    activeRouteEdges: [],
    graphIndex: null,
    placesIndex: new searchMod.OfflinePlaceSearchIndex([]),
    emergencyDirectory: { version: '1.0', disclaimer: '112', verified_at: '2026-11-27', national: [{ id: '112', label: 'ERSS', number: '112', type: 'emergency', authority: 'MHA' }], states: {} },
    gpsState: { permission: 'prompt', watching: false, paused: false, latestFix: null, rejectedCount: 0, rawObservationCount: 0, lastError: null, batterySaver: false, trackLength: 0, distanceTravelledM: 0, elapsedMs: 0, staleMs: 0 },
    matchedState: null,
    navigating: false,
    navProgress: null,
    steps: [],
    readiness: null,
    satelliteSnapshot: { source: 'unavailable_browser', receivedAtIso: null, deviceName: null, satellites: [] },
    regions: [],
    loadedRegion: 'ner-all',
  };

  let clfOnlyOk = 0;
  let ruleOnlyOk = 0;
  let hybridOk = 0;

  // Test classifier-only vs rules-only vs current hybrid
  for (const r of testRows) {
    const rp = ai.deterministicIntentRuleRouter(r.query);
    if (rp.intent === r.expected_tool) ruleOnlyOk++;
    const rep = await ai.runLocalAssistantQuery(r.query, dummyCtx);
    if (rep.intent === r.expected_tool) hybridOk++;
  }
  // Compute classifier directly matching export logic
  ai.setTrainedIntentArtifactForTest(null);
  ai.setTrainedIntentArtifactForTest(clfArt);

  // Reproduce V51-002
  const emptyToolOut = { tool: 'find_emergency_contacts', ok: true, summary: 'Verified India Emergency Number: 112.', data: {}, referencedPlaces: [], referencedPhones: ['112'] };
  const v108 = tools.verifyAssistantResponseFacts('Dial emergency helpline 108 right away.', emptyToolOut);
  const vFakeHosp = tools.verifyAssistantResponseFacts('Go to Mirage Trauma Centre immediately.', emptyToolOut);
  const vBadTurn = tools.verifyAssistantResponseFacts('Turn sharp left onto Magic Highway in 999 km.', emptyToolOut);

  // Reproduce V51-004/005
  const evRule = ai.deterministicIntentRuleRouter('Find nearest EV charging station');
  const hotelRule = ai.deterministicIntentRuleRouter('Find a hotel near Imphal');
  const shillongRule = ai.deterministicIntentRuleRouter('Find hotel near Shillong');

  // Reproduce V51-013 (unequal coordinate segment lengths: 10m + 990m = 1000m)
  const pack = {
    version: '1.0', region: 'repro', generation: 1, revision: 1,
    bounds: [91.0, 26.0, 92.0, 27.0], generated_at: '2026-01-01T00:00:00Z', valid_until: '2099-01-01T00:00:00Z', sha256: '0'.repeat(64),
    node_count: 2, edge_count: 1,
    nodes: [[1, 91.74, 26.14], [2, 91.75009, 26.14]],
    edges: [[1, 1, 2, 1000, 60, 0, 0, 0, false, false, true, true, null, null, 1, 'Test Rd', null, 'k1', [[91.7401, 26.14]], [1], 'primary', false, false]],
    turn_restrictions: [],
  };
  const gIdx = router.buildOfflineGraphIndex(pack);
  const edge1 = gIdx.edgesById.get(1);
  const nav = new turn.TurnNavigator([edge1], { graphIndex: gIdx, routeRevision: 1 });
  // Fix at 5m along 10m first segment (91.74005, 26.14) -> true travelled ~5m out of 1000m; index-based fraction gives 0.25 -> ~250m!
  const progUnequal = nav.updatePosition({ lon: 91.74005, lat: 26.14, accuracyM: 5, locationValid: true });

  console.log(JSON.stringify({
    v51_001_rules_only: `${ruleOnlyOk}/${testRows.length} (${(ruleOnlyOk / testRows.length * 100).toFixed(2)}%)`,
    v51_001_hybrid_deployed: `${hybridOk}/${testRows.length} (${(hybridOk / testRows.length * 100).toFixed(2)}%)`,
    v51_002_108_blocked: v108.blockedReason !== null,
    v51_002_fake_hosp_blocked: vFakeHosp.blockedReason !== null,
    v51_002_bad_turn_blocked: vBadTurn.blockedReason !== null,
    v51_004_ev_subcat: evRule.args.subcategory,
    v51_004_hotel_args: hotelRule.args,
    v51_005_shillong_nearDest: shillongRule.args.nearDestination ?? false,
    v51_013_unequal_seg_reported_travelled_m: progUnequal.distanceTravelledM,
  }, null, 2));
} finally {
  await vite.close();
}
