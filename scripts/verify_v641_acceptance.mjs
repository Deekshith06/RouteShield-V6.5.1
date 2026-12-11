import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';

import { fileURLToPath } from 'node:url';
import { attachWebsocketProxy } from './v62_websocket_proxy.mjs';
import { waitMap, installControlledWatch, replayCompleteJourney } from './v64_browser_checks.mjs';
import { evaluateBrowserGate } from './v641_release_gates.mjs';
import {verifyOffRouteRecovery,verifyAuthorizedRecovery} from './v641_browser_scenarios.mjs';
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const DIST = path.join(ROOT, 'frontend', 'dist');
const ART = path.join(ROOT, 'artifacts', 'v641-acceptance');
const SHOTS = path.join(ART, 'screenshots');
fs.rmSync(ART, { recursive: true, force: true });
fs.mkdirSync(SHOTS, { recursive: true });

const requireFromFrontend = createRequire(path.join(ROOT, 'frontend', 'package.json'));
const { chromium, firefox, webkit } = requireFromFrontend('playwright');
const axePath = requireFromFrontend.resolve('axe-core');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.webmanifest': 'application/manifest+json',
};

async function runAxe(page) {
  await page.addScriptTag({ path: axePath });
  return page.evaluate(async () => await window.axe.run());
}

async function startBackend(port = 18491) {
  const proc = spawn(
    path.join(ROOT, 'backend', '.venv', 'bin', 'uvicorn'),
    ['ner.main:app', '--host', '127.0.0.1', '--port', String(port), '--log-level', 'warning'],
    {
      cwd: path.join(ROOT, 'backend'),
      env: {
        ...process.env,
        DATABASE_URL: process.env.NER_TEST_DATABASE_URL,
        NER_ALLOW_DEV_DEFAULTS: '1',
      },
      stdio: 'ignore',
    },
  );
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (r.ok) {const h=await r.json();if(h.status==='ok'&&h.db===true)return proc;}
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  proc.kill();
  throw new Error('Backend failed to start');
}

function createServer(apiPort, httpPort) {
  let backendUp = true;
  const server = http.createServer((req, res) => {
    const reqUrl = (req.url || '/').split('?')[0];
    if (reqUrl === '/healthz' || reqUrl.startsWith('/api/') || reqUrl === '/openapi.json') {
      if (!backendUp) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'Simulated zero-connectivity offline' }));
        return;
      }
      const headers = { ...req.headers };
      delete headers['host'];
      const up = http.request({ host: '127.0.0.1', port: apiPort, path: req.url, method: req.method, headers }, (upRes) => {
        const outH = { ...upRes.headers };
        delete outH['transfer-encoding'];
        res.writeHead(upRes.statusCode || 502, outH);
        upRes.pipe(res);
      });
      up.on('error', (err) => {
        if (!res.headersSent) res.writeHead(502);
        res.end(String(err));
      });
      req.pipe(up);
      return;
    }
    let fp = path.join(DIST, reqUrl === '/' ? 'index.html' : reqUrl);
    if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) fp = path.join(DIST, 'index.html');
    const isFresh = reqUrl === '/' || reqUrl === '/index.html' || reqUrl === '/sw.js' || reqUrl === '/sw.mjs';
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream',
      ...(isFresh ? { 'Cache-Control': 'no-cache, no-store, must-revalidate' } : {}),
    });
    fs.createReadStream(fp).pipe(res);
  });
  const closeWebSockets = attachWebsocketProxy(server, apiPort, () => backendUp);
  return {
    setBackendUp: (v) => { backendUp = v; },
    start: () => new Promise((r) => server.listen(httpPort, '127.0.0.1', r)),
    stop: () => { closeWebSockets(); server.closeAllConnections?.(); return new Promise((r) => server.close(r)); },
  };
}

async function checkRealMacOsSafari(baseUrl) {
  const wdPort = 18445;
  const driver = spawn('safaridriver', ['-p', String(wdPort)], { stdio: 'ignore' });
  driver.on('error', () => {});
  const out = { tested: false, available: false, error: null, versionShown: null, searchPresent: false };
  try {
    for (let i = 0; i < 20; i++) {
      try {
        const st = await fetch(`http://127.0.0.1:${wdPort}/status`);
        if (st.ok) {
          out.available = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!out.available) return out;
    const sessRes = await fetch(`http://127.0.0.1:${wdPort}/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ capabilities: { alwaysMatch: { browserName: 'safari' } } }),
    });
    const sessJson = await sessRes.json();
    if (!sessRes.ok || !sessJson?.value?.sessionId) {
      out.error = sessJson?.value?.message || `HTTP ${sessRes.status}`;
      return out;
    }
    const sid = sessJson.value.sessionId;
    try {
      await fetch(`http://127.0.0.1:${wdPort}/session/${sid}/window/rect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ width: 1280, height: 800, x: 20, y: 20 }),
      });
      await fetch(`http://127.0.0.1:${wdPort}/session/${sid}/url`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: baseUrl }),
      });
      await new Promise((r) => setTimeout(r, 2500));
      const execRes = await fetch(`http://127.0.0.1:${wdPort}/session/${sid}/execute/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          script: `return { search: Boolean(document.querySelector('#global-place-search')), sw: window.__ROUTESHIELD_SW_STATE__ || null, bodyLen: document.body.innerText.length }`,
          args: [],
        }),
      });
      const execJson = await execRes.json();
      out.tested = true;
      out.searchPresent = Boolean(execJson?.value?.search);
      out.swState = execJson?.value?.sw;
      // Navigate to Settings -> About check
      await fetch(`http://127.0.0.1:${wdPort}/session/${sid}/execute/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          script: `const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Settings'); if (btn) btn.click();`,
          args: [],
        }),
      });
      await new Promise((r) => setTimeout(r, 800));
      const verRes = await fetch(`http://127.0.0.1:${wdPort}/session/${sid}/execute/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          script: `return document.querySelector('#settings-about')?.innerText || document.body.innerText.slice(0, 600)`,
          args: [],
        }),
      });
      const verJson = await verRes.json();
      out.versionShown = String(verJson?.value || '').includes('6.4.1') ? '6.4.1' : String(verJson?.value || '').slice(0, 200);
      const shotRes = await fetch(`http://127.0.0.1:${wdPort}/session/${sid}/screenshot`);
      const shotJson = await shotRes.json();
      if (shotJson?.value) {
        fs.writeFileSync(path.join(SHOTS, '05_macos_safari_live.png'), Buffer.from(shotJson.value, 'base64'));
      }
    } finally {
      await fetch(`http://127.0.0.1:${wdPort}/session/${sid}`, { method: 'DELETE' }).catch(() => {});
    }
    return out;
  } catch (e) {
    out.error = String(e);
    return out;
  } finally {
    driver.kill('SIGKILL');
  }
}

async function checkCrossBrowser(baseUrl) {
  const res = {};
  const deskShotNames = {
    chromium: '01_desktop_chromium.png',
    firefox: '03_desktop_firefox.png',
    webkit: '04_desktop_webkit.png',
  };
  for (const [bName, bType] of [['chromium', chromium], ['firefox', firefox], ['webkit', webkit]]) {
    const browser = await bType.launch({ headless: true });
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const errs = [];
      page.on('pageerror', (e) => errs.push(e.message));
      await page.addInitScript(() => {
        localStorage.setItem('routeshield_onboarding_dismissed_v2', '1');
      });
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#global-place-search', { timeout: 15_000 });
      await page.waitForTimeout(800);
      const desktopOverflowPx = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      const axeLight = await runAxe(page);
      const axeLightCriticalSerious = axeLight.violations
        .filter((v) => v.impact === 'critical' || v.impact === 'serious')
        .map((v) => `${v.id}: ${v.nodes.map((n) => n.html).slice(0, 2).join(' | ')}`);
      await page.screenshot({ path: path.join(SHOTS, deskShotNames[bName]) });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(300);
      const mobileOverflowPx = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (bName === 'chromium') {
        await page.screenshot({ path: path.join(SHOTS, '02_mobile_chromium.png') });
      } else if (bName === 'webkit') {
        await page.screenshot({ path: path.join(SHOTS, '05_mobile_webkit_safari_engine.png') });
      }
      res[bName] = { loaded: true, desktopOverflowPx, mobileOverflowPx, axeLightCriticalSerious, pageErrors: errs };
    } finally {
      await browser.close();
    }
  }
  return res;
}

async function run() {
  if (!process.env.NER_TEST_DATABASE_URL) throw new Error('Use an explicitly designated isolated NER_TEST_DATABASE_URL; no production database fallback.');
  const apiPort = 18491;
  const httpPort = 18492;
  const baseUrl = `http://127.0.0.1:${httpPort}`;
  let backendProc = await startBackend(apiPort);
  const proxy = createServer(apiPort, httpPort);
  await proxy.start();

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'routeshield_v62_'));
  fs.rmSync(userDataDir, { recursive: true, force: true });

  const report = {
    startedAt: new Date().toISOString(),
    crossBrowser: {},
    safariMacOs: null,
    v61Features: {},
    assistantQueries: {},
    zeroConnectivityProof: {},
    accessibility: {},
    consoleErrors: [],
    pageErrors: [],
    screenshotCount: 0,
  };

  try {
    report.crossBrowser = await checkCrossBrowser(baseUrl);
    report.safariMacOs = await checkRealMacOsSafari(baseUrl);

    const ctxOnline = await chromium.launchPersistentContext(userDataDir, {
      headless: true,
      viewport: { width: 1280, height: 800 },
      recordVideo: { dir: ART, size: { width: 1280, height: 720 } },
    });
    const pageA = await ctxOnline.newPage();
    pageA.on('pageerror', (e) => report.pageErrors.push(e.message));
    pageA.on('console', (m) => {
      if (m.type() === 'error') report.consoleErrors.push(m.text());
    });

    await installControlledWatch(pageA);
    await ctxOnline.grantPermissions(['geolocation']);
    await pageA.goto(baseUrl+'?audit=1', { waitUntil: 'domcontentloaded' });
    await pageA.waitForSelector('#v5-setup-title', { timeout: 10_000 });
    await pageA.screenshot({ path: path.join(SHOTS, '06_setup_modal_fresh.png') });

    await pageA.locator('[aria-labelledby="v5-setup-title"]').getByRole('button', { name: 'Essential offline setup', exact: true }).click();
    let provDone = false;
    for (let s = 0; s < 150; s++) {
      await pageA.waitForTimeout(1000);
      const t = await pageA.locator('[data-testid="provisioning-status-banner"]').innerText().catch(() => '');
      if (s % 15 === 0) console.log(`[v61-prov ${s}s]`, t.replace(/\n+/g, ' | '));
      if (t.includes('Setup state: READY')) {
        provDone = true;
        break;
      }
      if (t.includes('Setup state: FAILED')) {
        throw new Error('Provisioning failed: ' + t);
      }
    }
    report.v61Features.essentialProvisioningReady = provDone;
    await pageA.screenshot({ path: path.join(SHOTS, '07_essential_setup_ready.png') });
    await pageA.locator('[aria-labelledby="v5-setup-title"]').getByRole('button', { name: /^Close$/i }).click();
    await pageA.waitForTimeout(800);

    // Check Settings -> About V6.1 telemetry
    await pageA.getByRole('button', { name: /^Settings$/i }).click();
    await pageA.waitForSelector('#settings-about', { timeout: 6000 });
    const aboutTxt = await pageA.locator('#settings-about').innerText();
    report.v61Features.settingsAboutRevision61 = aboutTxt.includes('6.4.1') && aboutTxt.includes('Frontend / Backend:');
    await pageA.screenshot({ path: path.join(SHOTS, '08_settings_about_diagnostics.png') });
    await pageA.getByRole('button', { name: /^Explore$/i }).click();
    await pageA.waitForTimeout(700);

    // Route options & Weather visible above the fold
    const weatherEl = pageA.locator('[data-testid="corridor-weather-panel"]');
    await weatherEl.waitFor({ timeout: 10_000 });
    const weatherVisibleBox = await weatherEl.boundingBox();
    const weatherTxt = await weatherEl.innerText();
    report.v61Features.weatherAboveFold = Boolean(weatherVisibleBox && weatherVisibleBox.y < 760);
    report.v61Features.weatherAttributed = weatherTxt.includes('Corridor weather forecast');
    await pageA.screenshot({ path: path.join(SHOTS, '09_route_weather_planning.png') });

    // Switch origin/dest to Guwahati -> Shillong & compute locally so preview steps are deterministic (and inspect ALL steps)
    await pageA.getByRole('button', { name: /Compute locally/i }).first().click();
    await pageA.waitForTimeout(700);
    await pageA.getByRole('button', { name: /Preview route/i }).first().click();
    await pageA.waitForSelector('[data-testid="complete-route-preview"]', { timeout: 8000 });
    const pvBox = pageA.locator('[data-testid="complete-route-preview"]').first();
    const total = Number(await pvBox.getAttribute('data-total-steps'));
    assert(Number.isInteger(total) && total > 1 && total < 10000);
    const read = async () => ({ index: Number(await pvBox.getAttribute('data-step-index')), remaining: Number(await pvBox.getAttribute('data-remaining-m')), seconds: Number(await pvBox.getAttribute('data-remaining-sec')) });
    let old = await read();
    assert.equal(old.index, 0);
    for (let k = 1; k < total; k++) {
      await pvBox.getByRole('button', { name: /^Next$/i }).click();
      await pageA.waitForFunction((i) => Number(document.querySelector('[data-testid="complete-route-preview"]')?.getAttribute('data-step-index')) === i, k);
      const next = await read();
      assert(next.remaining <= old.remaining && next.seconds <= old.seconds);
      assert(await pageA.getByRole('img', {name: 'Simulated route preview position'}).isVisible());
      old = next;
    }
    assert.equal(old.remaining, 0); assert.equal(old.seconds, 0);
    assert(await pvBox.getByRole('button', {name: /^Next$/i}).isDisabled());
    for (let k = total - 2; k >= 0; k--) {
      await pvBox.getByRole('button', {name: /^Prev$/i}).click();
      await pageA.waitForFunction((i) => Number(document.querySelector('[data-testid="complete-route-preview"]')?.getAttribute('data-step-index')) === i, k);
      const next = await read(); assert(next.remaining >= old.remaining && next.seconds >= old.seconds); old = next;
    }
    assert(await pvBox.getByRole('button', {name: /^Prev$/i}).isDisabled());
    report.v61Features.routePreviewFullStepped = true;
    await pageA.screenshot({ path: path.join(SHOTS, '10_route_preview_steps.png') });
    const closePvBtn = pageA.getByRole('button', { name: /Close route preview/i }).first();
    if (await closePvBtn.isVisible().catch(() => false)) {
      await closePvBtn.click();
    }

    // Route overview fit action
    await pageA.getByRole('button', { name: /Route overview/i }).click();
    await pageA.waitForTimeout(500);
    await pageA.screenshot({ path: path.join(SHOTS, '11_route_line_overview.png') });

    report.v61Features.renderedRoute=Boolean(await waitMap(pageA,s=>s.counts['primary-route-line']>0));
    // Nearby Services Bar & 18 Selectable Layers
    if (await pageA.locator('[data-testid="nearby-chip-hospitals"]').getAttribute('aria-pressed') !== 'true') await pageA.locator('[data-testid="nearby-chip-hospitals"]').click();
    if (await pageA.locator('[data-testid="nearby-chip-fuel"]').getAttribute('aria-pressed') !== 'true') await pageA.locator('[data-testid="nearby-chip-fuel"]').click();
    const services=await waitMap(pageA,s=>s.counts['service-points-circle']+s.counts['service-clusters']>0);
    // Independently enable each category: a rendered cluster must actually contain that sole category.
    await pageA.locator('[data-testid="nearby-chip-fuel"]').click();
    report.v61Features.renderedHospital=Boolean(await waitMap(pageA,s=>s.servicePoints.some(p=>p.layerKey==='hospital')||s.clusterCategories.includes('hospital')));
    await pageA.locator('[data-testid="nearby-chip-hospitals"]').click();
    await pageA.locator('[data-testid="nearby-chip-fuel"]').click();
    report.v61Features.renderedFuel=Boolean(await waitMap(pageA,s=>s.servicePoints.some(p=>p.layerKey==='fuel')||s.clusterCategories.includes('fuel')));
    await pageA.locator('[data-testid="nearby-chip-hospitals"]').click();
    await pageA.screenshot({ path: path.join(SHOTS, '12_map_hospitals_fuel.png') });

    await pageA.locator('[data-testid="nearby-chip-phone"]').click();
    await pageA.locator('[data-testid="nearby-chip-emergency"]').click();
    await pageA.waitForTimeout(450);
    await pageA.screenshot({ path: path.join(SHOTS, '13_map_phone_emergency_layers.png') });

    await pageA.getByRole('button', { name: /^Layers$/i }).click();
    await pageA.waitForSelector('div[aria-label="Map layers"]');
    const layerText = await pageA.locator('div[aria-label="Map layers"]').innerText();
    report.v61Features.layers18Present = layerText.includes('Nearby services (18)') && layerText.includes('Ambulance & rescue');
    await pageA.getByRole('button', { name: /Hide all/i }).click();
    await pageA.getByLabel(/Ambulance & rescue/i).check();
    await pageA.waitForTimeout(250);
    const emptyNotice = await pageA.locator('[data-testid="service-empty-notice"], div[aria-label="Map layers"]').allInnerTexts();
    report.v61Features.emptyCategoryHonestNotice = emptyNotice.join(' ').includes('No mapped locations in this area.');
    await pageA.screenshot({ path: path.join(SHOTS, '14_layers_18_and_empty_honesty.png') });
    await pageA.locator('div[aria-label="Map layers"]').getByRole('button', { name: /^Restore$/i }).click();
    await pageA.getByRole('button', { name: /Close layers/i }).click();

    // Test scope dropdown & Assistant installation + map binding
    await pageA.getByRole('button', { name: /^Assistant$/i }).click();
    await pageA.waitForSelector('aside[aria-label="RouteShield travel assistant"]');
    await pageA.getByText(/AI readiness:/).click();
    await pageA.waitForSelector('[data-testid="ai-readiness-matrix"]');
    await pageA.screenshot({ path: path.join(SHOTS, '16_assistant_readiness_before.png') });

    // Install real offline Q4 ONNX assistant via UI button
    await pageA.locator('[data-testid="install-offline-ai-btn"]').click();
    let aiInstalled = false;
    for (let s = 0; s < 180; s++) {
      await pageA.waitForTimeout(1000);
      const rTxt = await pageA.locator('[data-testid="ai-readiness-bar"]').innerText().catch(() => '');
      if (s % 15 === 0) console.log(`[v61-ai-install ${s}s]`, rTxt.replace(/\n+/g, ' | ').slice(0, 140));
      if (rTxt.includes('Full Q4 AI ready')) {
        aiInstalled = true;
        break;
      }
      if (rTxt.toLowerCase().includes('failed')) break;
    }
    report.v61Features.assistantQ4InstalledInBrowser = aiInstalled;
    await pageA.screenshot({ path: path.join(SHOTS, '17_assistant_onnx_q4_ready.png') });

    const askA = async (q) => {
      const panel = pageA.locator('aside[aria-label="RouteShield travel assistant"]');
      const replies = panel.getByTestId('assistant-reply');
      const ids = await replies.evaluateAll(nodes => nodes.map(n => n.getAttribute('data-reply-id')));
      const inp = panel.locator('input[type="text"]'); await inp.fill(q); await inp.press('Enter');
      await pageA.waitForFunction(old => Array.from(document.querySelectorAll('[data-testid="assistant-reply"]')).some(n => !old.includes(n.getAttribute('data-reply-id'))), ids, {timeout:120000});
      return await replies.last().innerText();
    };
    const hospitalReply = await askA('Show hospitals on my map');
    const fuelReply = await askA('Show fuel stations on my route');
    const phoneReply = await askA('Show emergency telephone locations');
    await pageA.screenshot({ path: path.join(SHOTS, '18_assistant_map_binding_queries.png') });

    // Verify facility card "View on map" + clicking highlighted marker opens rich popup with Copy location
    await askA('Show hospitals on my map');
    const viewBtn = pageA.locator('aside[aria-label="RouteShield travel assistant"]').getByRole('button', { name: /View on map/i }).last();
    if (await viewBtn.isVisible()) {
      await viewBtn.click();
      await pageA.waitForTimeout(350);
    }
    const hlMarker = pageA.locator('button[title*="(hospital)"]').first();
    if ((await hlMarker.count()) > 0) {
      await hlMarker.click({ force: true }).catch(() => {});
      await pageA.waitForTimeout(350);
    }
    const popupVisible = await pageA.locator('div[aria-label="Selected facility details"]').isVisible().catch(() => false);
    report.v61Features.facilityPopupVisible = popupVisible;
    await pageA.screenshot({ path: path.join(SHOTS, '15_facility_popup_details.png') });

    const multiReply = await askA('Find fuel and a hospital');
    await askA('Which is closest by road?');
    await askA('Show the next junction');
    await pageA.waitForTimeout(500);
    await pageA.screenshot({ path: path.join(SHOTS, '19_assistant_multiturn_junction.png') });

    const chatTextA = await pageA.locator('aside[aria-label="RouteShield travel assistant"]').innerText();
    report.assistantQueries.showHospitalsTriggered = /Found/i.test(hospitalReply) && /hospital/i.test(hospitalReply);
    report.assistantQueries.showFuelOnRouteTriggered = /fuel|petrol/i.test(fuelReply) && /Found/i.test(fuelReply);
    report.assistantQueries.telephoneHonest = /telephone|112/i.test(phoneReply);
    report.assistantQueries.multiIntentFuelAndHospital = multiReply.includes('[2/2]');

    // Full controlled movement using the actual selected rendered route, not a single location fix.
    await pageA.getByRole('button', { name: /Close travel assistant/i }).click();
    report.liveJourneyEvidence=await replayCompleteJourney(pageA,total);
    report.v61Features.fullLiveJourney=report.liveJourneyEvidence.passed;
    await pageA.screenshot({path:path.join(SHOTS,'21_full_controlled_journey_arrived.png')});
    const stop=pageA.getByRole('button',{name:/^Stop$|Stop navigation/i}).first();
    if(await stop.isVisible())await stop.click();

    report.offRouteScenario=await verifyOffRouteRecovery(ctxOnline,baseUrl,process.env.NER_TEST_REROUTE_FIXTURE);
    report.liveJourneyEvidence.offRouteRerouteChecked=report.offRouteScenario.passed;
    const rawVideo = await pageA.video()?.path();
    await ctxOnline.close();

    // Zero-Connectivity Cold Restart
    backendProc.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 700));
    proxy.setBackendUp(false);

    const ctxOff = await chromium.launchPersistentContext(userDataDir, { headless: true, viewport: { width: 1280, height: 800 }, offline: true });
    const pageB = await ctxOff.newPage();
    pageB.on('pageerror', (e) => report.pageErrors.push(e.message));
    await pageB.goto(baseUrl+'?audit=1', { waitUntil: 'domcontentloaded' });
    await pageB.waitForSelector('#global-place-search');
    await pageB.waitForTimeout(1000);
    await pageB.getByRole('button', { name: /Compute locally/i }).click();
    await pageB.waitForTimeout(700);
    await pageB.getByRole('button', { name: /Dark theme/i }).click();
    await pageB.waitForTimeout(350);
    const axeDark = await runAxe(pageB);
    report.accessibility.darkCriticalSerious = axeDark.violations
      .filter((v) => v.impact === 'critical' || v.impact === 'serious')
      .map((v) => `${v.id}: ${v.nodes.map((n) => n.html).slice(0, 2).join(' | ')}`);
    await pageB.screenshot({ path: path.join(SHOTS, '23_offline_cold_dark_verified.png') });

    await pageB.getByRole('button', { name: /^Assistant$/i }).click();
    await pageB.waitForSelector('aside[aria-label="RouteShield travel assistant"]');
    const askB = async (q) => {
      const panel=pageB.locator('aside[aria-label="RouteShield travel assistant"]');
      const replies=panel.getByTestId('assistant-reply');
      const old=await replies.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-reply-id')));
      const inp=panel.locator('input[type="text"]');await inp.fill(q);await inp.press('Enter');
      await pageB.waitForFunction(ids=>Array.from(document.querySelectorAll('[data-testid="assistant-reply"]')).some(n=>!ids.includes(n.getAttribute('data-reply-id'))),old,{timeout:120000});
      return {id:await replies.last().getAttribute('data-reply-id'),runtime:await replies.last().getAttribute('data-runtime'),text:await replies.last().innerText()};
    };
    await askB('hi');
    const coldReplies=[];
    coldReplies.push(await askB('Where is the nearest reachable hospital?'));
    coldReplies.push(await askB('Find a petrol station ahead on my route'));
    coldReplies.push(await askB('Is rain expected along my journey?'));
    const unknown=await askB('Find Atlantis Super Hospital in Assam');
    report.coldRuntimeEvidence=coldReplies.map(({id,runtime})=>({id,runtime}));
    report.zeroConnectivityProof.coldRestartGenerative=coldReplies.some(r=>r.runtime==='onnx_local_slm');
    await pageB.screenshot({path:path.join(SHOTS,'24_offline_assistant_queries.png')});
    const offTxt=await pageB.locator('aside[aria-label="RouteShield travel assistant"]').innerText();
    report.zeroConnectivityProof.places11267LoadedOffline=offTxt.includes('11,267 local places');
    report.zeroConnectivityProof.unknownAbstained=unknown.text.includes('No matching facility named "Atlantis Super Hospital"');
    // Recover in the SAME cold-offline context. A header alone cannot pass.
    await pageB.getByRole('button',{name:/Close travel assistant/i}).click();
    const beforeRoute=await waitMap(pageB,s=>s.planned?.length>0);
    const weatherPanel=pageB.getByTestId('corridor-weather-panel');
    const beforeWeather=await weatherPanel.getAttribute('data-weather-generated-at');
    backendProc=await startBackend(apiPort);proxy.setBackendUp(true);
    const healthResponse=pageB.waitForResponse(r=>new URL(r.url()).pathname==='/healthz'&&r.ok(),{timeout:45000});
    const weatherResponse=pageB.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/weather/corridor'&&r.ok(),{timeout:45000});
    await ctxOff.setOffline(false);
    const health=await (await healthResponse).json();
    assert.equal(health.status,'ok');assert.equal(health.db,true);
    const weather=await (await weatherResponse).json();
    assert(['live','cached','live_and_cached'].includes(weather.freshness),'No usable weather on reconnect');
    assert(Date.parse(weather.generated_at_iso)>Date.parse(beforeWeather||'1970-01-01T00:00:00Z'),'Weather envelope not refreshed');
    await pageB.waitForFunction(stamp=>document.querySelector('[data-testid="corridor-weather-panel"]')?.getAttribute('data-weather-generated-at')===stamp,weather.generated_at_iso);
    const afterRoute=await waitMap(pageB,s=>s.planned?.length>0);
    assert.deepEqual(afterRoute.planned,beforeRoute.planned,'Reconnect unexpectedly changed planned route');
    report.zeroConnectivityProof.reconnectedOnline=true;
    report.zeroConnectivityProof.reconnectWeatherData=true;
    report.authorizedRecoveryScenario=await verifyAuthorizedRecovery(pageB,ctxOff,baseUrl);
    report.zeroConnectivityProof.authorizedQueueAndTelemetryRecovery=report.authorizedRecoveryScenario.passed;
    await pageB.screenshot({path:path.join(SHOTS,'25_reconnected_application.png')});
    await ctxOff.close();

    if (rawVideo && fs.existsSync(rawVideo)) {
      const mp4 = path.join(ART, 'routeshield_v61_walkthrough.mp4');
      try {
        execFileSync('ffmpeg', ['-y', '-i', rawVideo, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4], { stdio: 'ignore' });
        report.videoMp4 = mp4;
      } catch {
        report.videoWebm = rawVideo;
      }
      fs.rmSync(rawVideo, { force: true });
    }

    report.screenshotCount = fs.readdirSync(SHOTS).filter((f) => f.endsWith('.png')).length;
    fs.writeFileSync(path.join(ART, 'v61_e2e_acceptance_report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    report.releaseGates=evaluateBrowserGate(report);
    fs.writeFileSync(path.join(ART,'v641_e2e_acceptance_report.json'),JSON.stringify(report,null,2));
    if(report.releaseGates.browserSoftware.status!=='PASS')throw new Error('Browser acceptance failed: '+JSON.stringify(report.releaseGates.browserSoftware.checks));
    console.log('Browser software suite passed; separate release, native field and security gates remain independent.');
  } finally {
    await proxy.stop();
    backendProc?.kill('SIGKILL');
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
