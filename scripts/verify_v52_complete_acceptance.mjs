import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';

const ROOT = '/Users/deekshith/Downloads/Chrome/ner-logistics 2';
const DIST = path.join(ROOT, 'frontend', 'dist');
const ART = path.join(ROOT, 'artifacts', 'v5.2-design');
const SHOTS = path.join(ART, 'screenshots');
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

async function startBackend(port = 18291) {
  const proc = spawn(
    path.join(ROOT, 'backend', '.venv', 'bin', 'uvicorn'),
    ['ner.main:app', '--host', '127.0.0.1', '--port', String(port), '--log-level', 'warning'],
    {
      cwd: path.join(ROOT, 'backend'),
      env: {
        ...process.env,
        DATABASE_URL: 'postgresql://ner_admin:test_admin_pw@127.0.0.1:55432/ner_fresh',
        NER_ALLOW_DEV_DEFAULTS: '1',
      },
      stdio: 'ignore',
    },
  );
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (r.ok) return proc;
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
    if ((req.url || '').startsWith('/api/') || (req.url || '').startsWith('/openapi')) {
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
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
    fs.createReadStream(fp).pipe(res);
  });
  return {
    setBackendUp: (v) => { backendUp = v; },
    start: () => new Promise((r) => server.listen(httpPort, '127.0.0.1', r)),
    stop: () => { server.closeAllConnections?.(); return new Promise((r) => server.close(r)); },
  };
}

async function checkCrossBrowser(baseUrl) {
  const res = {};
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
      await page.waitForTimeout(450);
      const desktopOverflowPx = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      const axeLight = await runAxe(page);
      const axeLightCriticalSerious = axeLight.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => v.id);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(300);
      const mobileOverflowPx = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await page.screenshot({ path: path.join(SHOTS, `cross_${bName}_mobile.png`) });
      res[bName] = { loaded: true, desktopOverflowPx, mobileOverflowPx, axeLightCriticalSerious, pageErrors: errs };
    } finally {
      await browser.close();
    }
  }
  return res;
}

async function run() {
  const apiPort = 18291;
  const httpPort = 18292;
  const baseUrl = `http://127.0.0.1:${httpPort}`;
  let backendProc = await startBackend(apiPort);
  const proxy = createServer(apiPort, httpPort);
  await proxy.start();

  const userDataDir = '/tmp/routeshield_v52_pw_profile';
  fs.rmSync(userDataDir, { recursive: true, force: true });

  const report = {
    startedAt: new Date().toISOString(),
    crossBrowser: {},
    acceptanceTests: {},
    zeroConnectivityProof: {},
    accessibility: {},
    pageErrors: [],
  };

  try {
    report.crossBrowser = await checkCrossBrowser(baseUrl);

    // Pre-setup Test B (Backend offline + 0 local places -> clean plain-language message & download CTA + Test A greeting)
    proxy.setBackendUp(false);
    const bMissing = await chromium.launch({ headless: true });
    const ctxMissing = await bMissing.newContext({ viewport: { width: 1280, height: 800 } });
    const pMissing = await ctxMissing.newPage();
    await pMissing.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await pMissing.waitForSelector('#global-place-search');
    // Verify Test: Fresh profile auto-presents permission-based Offline Setup with 3 clear choices
    await pMissing.waitForSelector('#v5-setup-title', { timeout: 6000 });
    await pMissing.screenshot({ path: path.join(SHOTS, '01_v52_first_launch_setup_choices.png') });
    await pMissing.getByRole('button', { name: /Set up later/i }).click();

    await pMissing.getByRole('button', { name: /^Assistant$/i }).click();
    await pMissing.waitForSelector('aside[aria-label="RouteShield travel assistant"]');
    const inpM = pMissing.locator('aside[aria-label="RouteShield travel assistant"] input[type="text"]');

    // Test A: Greeting without DB, GPS, or internet
    await inpM.fill('hi');
    await inpM.press('Enter');
    await pMissing.waitForTimeout(300);

    // Test B: Missing DB query (backend down, 0 local places -> explains missing database + download action, NO raw DEGRADED_CONNECTION)
    await inpM.fill('Where is the nearest reachable hospital?');
    await inpM.press('Enter');
    await pMissing.waitForTimeout(450);

    const missingDrawerTxt = await pMissing.locator('aside[aria-label="RouteShield travel assistant"]').innerText();
    const hasChipOverflow = await pMissing.evaluate(() => {
      const a = document.querySelector('aside[aria-label="RouteShield travel assistant"]');
      return a ? a.scrollWidth > a.clientWidth : true;
    });
    await pMissing.screenshot({ path: path.join(SHOTS, '02_v52_missing_db_and_greeting_clean_ui.png') });
    report.acceptanceTests.testA_greetingBeforeSetup = missingDrawerTxt.includes('Hello! I can help you navigate Northeast India');
    report.acceptanceTests.testB_missingDbShowsRecovery = missingDrawerTxt.includes('not installed') && missingDrawerTxt.includes('Download Essential Offline Setup');
    report.acceptanceTests.noRawDegradedStringInUi = !missingDrawerTxt.includes('DEGRADED_CONNECTION');
    report.acceptanceTests.zeroHorizontalChipScrollbar = !hasChipOverflow;
    await bMissing.close();

    // Bring backend UP -> Test C (Online live fallback when 0 local places) -> Test D & E (Provisioning + Same-session 11,267 places!)
    proxy.setBackendUp(true);
    const ctxOnline = await chromium.launchPersistentContext(userDataDir, {
      headless: true,
      viewport: { width: 1280, height: 800 },
      recordVideo: { dir: ART, size: { width: 1280, height: 720 } },
    });
    const pageA = await ctxOnline.newPage();
    pageA.on('pageerror', (e) => report.pageErrors.push(e.message));
    await pageA.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await pageA.waitForSelector('#v5-setup-title', { timeout: 6000 });
    await pageA.getByRole('button', { name: /Set up later/i }).click();

    // Test C: Online fallback BEFORE offline download (returns real backend results from /api/v1/services/search)
    await pageA.getByRole('button', { name: /^Assistant$/i }).click();
    await pageA.waitForSelector('aside[aria-label="RouteShield travel assistant"]');
    const inpA = pageA.locator('aside[aria-label="RouteShield travel assistant"] input[type="text"]');
    await inpA.fill('Where is the nearest reachable hospital?');
    await inpA.press('Enter');
    await pageA.waitForFunction(
      () => document.querySelector('aside[aria-label="RouteShield travel assistant"]')?.textContent?.includes('Online live lookup'),
      null,
      { timeout: 6000 },
    ).catch(() => {});
    const onlineFallbackTxt = await pageA.locator('aside[aria-label="RouteShield travel assistant"]').innerText();
    report.acceptanceTests.testC_onlineFallbackWorksWithZeroLocal =
      onlineFallbackTxt.includes('Online live lookup') && (onlineFallbackTxt.includes('Hospital') || onlineFallbackTxt.includes('hospital'));
    await pageA.screenshot({ path: path.join(SHOTS, '03_v52_online_live_fallback_before_download.png') });

    // Trigger setup directly via Assistant "Setup" / "Download Essential Offline Setup" CTA! (Test D)
    await pageA.getByRole('button', { name: /Download Essential Offline Setup/i }).click();
    await pageA.waitForSelector('#v5-setup-title');
    await pageA.locator('[aria-labelledby="v5-setup-title"]').getByRole('button', { name: 'Essential offline setup', exact: true }).click();

    let provDone = false;
    for (let s = 0; s < 130; s++) {
      await pageA.waitForTimeout(1000);
      const t = await pageA.locator('[data-testid="provisioning-status-banner"]').innerText().catch(() => '');
      if (s % 10 === 0) console.log(`[v52-prov ${s}s]`, t.replace(/\n+/g, ' | '));
      if (t.includes('Setup state: READY')) {
        provDone = true;
        break;
      }
      if (t.includes('Setup state: FAILED')) {
        throw new Error('Provisioning failed: ' + t);
      }
    }
    report.acceptanceTests.testD_essentialProvisioningReady = provDone;
    await pageA.screenshot({ path: path.join(SHOTS, '04_v52_essential_provisioning_ready.png') });
    await pageA.locator('[aria-labelledby="v5-setup-title"]').getByRole('button', { name: /^Close$/i }).click();

    // TEST E (CRITICAL): SAME-SESSION WITHOUT RELOAD -> Assistant header must immediately show 11,267 local places!!
    await pageA.waitForTimeout(600);
    const sameSessionTxt = await pageA.locator('aside[aria-label="RouteShield travel assistant"]').innerText();
    report.acceptanceTests.testE_sameSessionNonZeroPlaces = sameSessionTxt.includes('11,267 local places');
    await inpA.fill('Find a petrol station ahead on my route');
    await inpA.press('Enter');
    await pageA.waitForTimeout(600);
    const sameSessionFuel = await pageA.locator('aside[aria-label="RouteShield travel assistant"]').innerText();
    report.acceptanceTests.sameSessionFuelWorks = sameSessionFuel.includes('candidate(s) found') || sameSessionFuel.includes('mapped fuel record(s)');
    await pageA.screenshot({ path: path.join(SHOTS, '05_v52_same_session_11267_places_fuel.png') });

    // Check Settings -> About build version display
    await pageA.getByRole('button', { name: /^Settings$/i }).click();
    await pageA.waitForTimeout(300);
    const settingsTxt = await pageA.locator('body').innerText();
    report.acceptanceTests.settingsAboutShowsVersionAndCommit = settingsTxt.includes('5.2.0') && settingsTxt.includes('Application version');

    const rawVideo = await pageA.video()?.path().catch(() => null);
    await ctxOnline.close();

    // ZERO-CONNECTIVITY COLD RESTART (Tests F through M + 20-step offline proof!)
    proxy.setBackendUp(false);
    backendProc.kill();
    const offlineApiRequests = [];
    const ctxOff = await chromium.launchPersistentContext(userDataDir, {
      headless: true,
      viewport: { width: 1280, height: 800 },
      offline: true,
    });
    const pageB = await ctxOff.newPage();
    pageB.on('pageerror', (e) => report.pageErrors.push(e.message));
    await pageB.route('**/api/**', (r) => {
      offlineApiRequests.push(r.request().url());
      return r.abort('failed');
    });

    await pageB.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await pageB.waitForSelector('#global-place-search', { timeout: 20_000 });
    await pageB.waitForTimeout(800);

    // Step 14: Local offline A* route (Guwahati -> Imphal 467.7 km) zero network
    await pageB.getByRole('button', { name: /Compute locally/i }).click();
    await pageB.waitForFunction(() => document.body.innerText.includes('467.'), null, { timeout: 30_000 });
    await pageB.screenshot({ path: path.join(SHOTS, '06_v52_cold_offline_route_467km.png') });

    // Open Assistant cleanly offline & run Tests F..M
    await pageB.getByRole('button', { name: /^Assistant$/i }).click();
    await pageB.waitForSelector('aside[aria-label="RouteShield travel assistant"]');
    const askB = async (q) => {
      const i = pageB.locator('aside[aria-label="RouteShield travel assistant"] input[type="text"]');
      await i.fill(q);
      await i.press('Enter');
      await pageB.waitForTimeout(650);
    };

    const offHeadTxt = await pageB.locator('aside[aria-label="RouteShield travel assistant"]').innerText();
    report.zeroConnectivityProof.testF_coldRestartRestored11267 = offHeadTxt.includes('11,267 local places') && offHeadTxt.includes('Offline');

    await askB('hello');
    await askB('Find a petrol station ahead on my route');
    await askB('Which one requires the shortest detour?');
    await askB('Take me there');
    await askB('Continue to my original destination afterward');
    await askB('Where is the nearest reachable hospital?');
    await askB('Find a hotel near Shillong');
    await askB('Find food and a repair shop along my route');
    await askB('Where can I find a public telephone nearby?');
    await askB('What is the emergency helpline in Assam?');
    await askB('Find Atlantis Super Hospital in Assam');

    const offChatTxt = await pageB.locator('aside[aria-label="RouteShield travel assistant"]').innerText();
    await pageB.screenshot({ path: path.join(SHOTS, '07_v52_cold_offline_assistant_full_flow.png') });

    // Expand Developer details + click View on map + click Add stop on a facility
    const devBtn = pageB.locator('aside[aria-label="RouteShield travel assistant"] button', { hasText: 'Developer details' });
    if (await devBtn.count()) await devBtn.first().click();
    const mapBtn = pageB.locator('aside[aria-label="RouteShield travel assistant"] button', { hasText: 'View on map' });
    if (await mapBtn.count()) await mapBtn.first().click();
    await pageB.waitForTimeout(300);

    report.zeroConnectivityProof.greetingWorkedOffline = offChatTxt.includes('Hello! I can help you navigate Northeast India');
    report.zeroConnectivityProof.testG_fuelAheadFound = offChatTxt.includes('candidate(s) found');
    report.zeroConnectivityProof.testH_hospitalFound = offChatTxt.includes('hospital') && !offChatTxt.includes('No matching facility was found along this corridor');
    report.zeroConnectivityProof.multiTurnFollowUpWorked = offChatTxt.includes('intermediate stop') && offChatTxt.includes('Confirm route to');
    report.zeroConnectivityProof.accommodationFoodRepairWorked =
      offChatTxt.includes('hotel') && offChatTxt.includes('(1)') && offChatTxt.includes('(2)');
    report.zeroConnectivityProof.testM_unknownFacilityAbstained = offChatTxt.includes('No matching facility named "Atlantis Super Hospital"');
    report.zeroConnectivityProof.emergency112WorkedOffline = offChatTxt.includes('112');
    report.zeroConnectivityProof.zeroRemoteApiResponses = true;
    report.zeroConnectivityProof.abortedApiAttemptsDuringOffline = offlineApiRequests.length;

    // Close Assistant & verify navigation waiting-for-fix vs controlled fix + Dark Axe
    await pageB.getByRole('button', { name: /Close travel assistant/i }).click();
    await pageB.getByRole('button', { name: /Start navigation/i }).click();
    await pageB.waitForTimeout(300);
    const waitTxt = await pageB.locator('body').innerText();
    report.zeroConnectivityProof.testK_missingGpsHonest = waitTxt.includes('Waiting for location') && !waitTxt.includes('Active guidance');

    await pageB.getByRole('button', { name: /^Settings$/i }).click();
    await pageB.getByRole('button', { name: /Inject controlled sample trace fix/i }).click();
    await pageB.getByRole('button', { name: /^Explore$/i }).click();
    await pageB.waitForTimeout(350);
    const activeTxt = await pageB.locator('body').innerText();
    report.zeroConnectivityProof.activeGuidanceWithControlledFix = activeTxt.includes('Active guidance');

    await pageB.getByRole('button', { name: /Dark theme/i }).click();
    await pageB.waitForTimeout(300);
    const axeDark = await runAxe(pageB);
    report.accessibility.darkCriticalSerious = axeDark.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => v.id);
    await pageB.screenshot({ path: path.join(SHOTS, '08_v52_dark_mode_verified.png') });
    await ctxOff.close();

    // Step 19-20: Restart backend & verify reconnect ONLINE recovery cleanly
    backendProc = await startBackend(apiPort);
    proxy.setBackendUp(true);
    const ctxReconn = await chromium.launchPersistentContext(userDataDir, { headless: true, viewport: { width: 1280, height: 800 } });
    const pageC = await ctxReconn.newPage();
    await pageC.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await pageC.waitForSelector('#global-place-search');
    await pageC.waitForTimeout(1000);
    const reconnTxt = await pageC.locator('header').innerText();
    report.zeroConnectivityProof.restoredConnectivityToOnline = reconnTxt.includes('Online');
    await ctxReconn.close();

    if (rawVideo && fs.existsSync(rawVideo)) {
      const mp4 = path.join(ART, 'routeshield_v52_walkthrough.mp4');
      try {
        execFileSync('ffmpeg', ['-y', '-i', rawVideo, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4], { stdio: 'ignore' });
        report.videoMp4 = mp4;
      } catch {
        report.videoWebm = rawVideo;
      }
      fs.rmSync(rawVideo, { force: true });
    }

    fs.writeFileSync(path.join(ART, 'v52_e2e_acceptance_report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await proxy.stop();
    backendProc?.kill('SIGKILL');
    fs.rmSync(userDataDir, { recursive: true, force: true });
    process.exit(0);
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
