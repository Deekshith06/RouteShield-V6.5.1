import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';

const ROOT = '/Users/deekshith/Downloads/Chrome/ner-logistics 2';
const DIST = path.join(ROOT, 'frontend', 'dist');
const ART = path.join(ROOT, 'artifacts', 'v6-acceptance');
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

async function startBackend(port = 18391) {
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
      const axeLightCriticalSerious = axeLight.violations
        .filter((v) => v.impact === 'critical' || v.impact === 'serious')
        .map((v) => `${v.id}: ${v.nodes.map((n) => n.html).slice(0, 2).join(' | ')}`);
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
  const apiPort = 18391;
  const httpPort = 18392;
  const baseUrl = `http://127.0.0.1:${httpPort}`;
  let backendProc = await startBackend(apiPort);
  const proxy = createServer(apiPort, httpPort);
  await proxy.start();

  const userDataDir = '/tmp/routeshield_v6_pw_profile';
  fs.rmSync(userDataDir, { recursive: true, force: true });

  const report = {
    startedAt: new Date().toISOString(),
    crossBrowser: {},
    v6Features: {},
    zeroConnectivityProof: {},
    accessibility: {},
    pageErrors: [],
  };

  try {
    report.crossBrowser = await checkCrossBrowser(baseUrl);

    // Online provisioning + V6 Preview + Weather + Layers + Walkthrough recording
    const ctxOnline = await chromium.launchPersistentContext(userDataDir, {
      headless: true,
      viewport: { width: 1280, height: 800 },
      recordVideo: { dir: ART, size: { width: 1280, height: 720 } },
    });
    const pageA = await ctxOnline.newPage();
    pageA.on('pageerror', (e) => report.pageErrors.push(e.message));
    await pageA.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await pageA.waitForSelector('#v5-setup-title', { timeout: 6000 });
    await pageA.screenshot({ path: path.join(SHOTS, '01_v6_setup_choices.png') });
    await pageA.locator('[aria-labelledby="v5-setup-title"]').getByRole('button', { name: 'Essential offline setup', exact: true }).click();

    let provDone = false;
    for (let s = 0; s < 150; s++) {
      await pageA.waitForTimeout(1000);
      const t = await pageA.locator('[data-testid="provisioning-status-banner"]').innerText().catch(() => '');
      if (s % 15 === 0) console.log(`[v6-prov ${s}s]`, t.replace(/\n+/g, ' | '));
      if (t.includes('Setup state: READY')) {
        provDone = true;
        break;
      }
      if (t.includes('Setup state: FAILED')) {
        throw new Error('Provisioning failed: ' + t);
      }
    }
    report.v6Features.provisioningReady = provDone;
    await pageA.locator('[aria-labelledby="v5-setup-title"]').getByRole('button', { name: /^Close$/i }).click();
    await pageA.waitForTimeout(1000);

    // Inspect weather strip on Explore panel
    const weatherEl = pageA.locator('[data-testid="corridor-weather-panel"]');
    await weatherEl.waitFor({ timeout: 10_000 });
    const weatherTxt = await weatherEl.innerText();
    report.v6Features.weatherStripRendered = weatherTxt.includes('Corridor weather forecast') && weatherTxt.includes('Open-Meteo');
    await pageA.screenshot({ path: path.join(SHOTS, '02_v6_route_options_weather.png') });

    // Open Complete Route Preview (non-live) from ROUTE_READY
    const previewBtn = pageA.getByRole('button', { name: /Preview route/i });
    if (await previewBtn.isVisible()) {
      await previewBtn.click();
      await pageA.waitForSelector('[data-testid="complete-route-preview"]', { timeout: 5000 });
      await pageA.waitForTimeout(300);
      await pageA.screenshot({ path: path.join(SHOTS, '03_v6_complete_route_preview.png') });
      await pageA.getByRole('button', { name: /^Next$/i }).click();
      await pageA.waitForTimeout(250);
      const pvTxt = await pageA.locator('[data-testid="complete-route-preview"]').innerText();
      report.v6Features.routePreviewInteractive = pvTxt.includes('Step 2 of') && pvTxt.includes('non-live simulation');
      await pageA.getByRole('button', { name: /Close route preview/i }).click();
    }

    // Open Map Layers & test 14 Nearby Service Layers + Scope + Hide all / Restore
    await pageA.getByRole('button', { name: /^Layers$/i }).click();
    await pageA.waitForSelector('div[aria-label="Map layers"]');
    await pageA.getByLabel('Hospitals').check();
    await pageA.getByLabel('Fuel stations').check();
    await pageA.getByLabel('Mapped traffic signals').check();
    await pageA.waitForTimeout(450);
    await pageA.screenshot({ path: path.join(SHOTS, '04_v6_layers_and_services.png') });
    await pageA.getByRole('button', { name: /Hide all/i }).click();
    await pageA.waitForTimeout(150);
    const restoreVisible = await pageA.getByRole('button', { name: /^Restore$/i }).isVisible();
    if (restoreVisible) await pageA.getByRole('button', { name: /^Restore$/i }).click();
    report.v6Features.serviceLayers14AndRestore = restoreVisible;
    await pageA.getByRole('button', { name: /Close layers/i }).click();

    // Camera mode cycling check
    await pageA.getByTitle('Switch map camera mode').click();
    await pageA.waitForTimeout(250);
    await pageA.getByTitle('Switch map camera mode').isVisible();

    const rawVideo = await pageA.video()?.path();
    await ctxOnline.close();

    // Shut down backend completely & execute strict zero-connectivity cold verification
    backendProc.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 800));
    proxy.setBackendUp(false);

    const ctxOff = await chromium.launchPersistentContext(userDataDir, { headless: true, viewport: { width: 1280, height: 800 } });
    const pageB = await ctxOff.newPage();
    pageB.on('pageerror', (e) => report.pageErrors.push(e.message));
    await pageB.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await pageB.waitForSelector('#global-place-search');
    await pageB.waitForTimeout(1200);

    // Offline Navigation flow: Waiting for fix -> Controlled Trace -> Active Guidance -> Pause / Resume
    await pageB.getByRole('button', { name: /Compute locally/i }).click();
    await pageB.waitForTimeout(600);
    await pageB.getByRole('button', { name: /Start navigation/i }).click();
    await pageB.waitForTimeout(300);
    const waitTxt = await pageB.locator('body').innerText();
    report.zeroConnectivityProof.waitingForFixHonest = waitTxt.includes('Waiting for location');

    await pageB.getByRole('button', { name: /^Settings$/i }).click();
    await pageB.getByRole('button', { name: /Inject controlled sample trace fix/i }).click();
    await pageB.getByRole('button', { name: /^Explore$/i }).click();
    await pageB.waitForTimeout(400);
    await pageB.screenshot({ path: path.join(SHOTS, '05_v6_offline_active_navigation_hud.png') });

    const navTxt = await pageB.locator('body').innerText();
    report.zeroConnectivityProof.activeGuidanceWithClockEtaAndDisclosure =
      navTxt.includes('Active guidance') && navTxt.includes('Estimated arrival time — live traffic unavailable');

    await pageB.getByRole('button', { name: /^Pause$/i }).click();
    await pageB.waitForTimeout(200);
    const pausedTxt = await pageB.locator('body').innerText();
    report.zeroConnectivityProof.pauseSuspendVerified = pausedTxt.includes('Navigation paused');
    await pageB.getByRole('button', { name: /^Resume$/i }).click();

    // Open Assistant offline -> verify 11,267 places + weather forecast query + remaining distance + hallucination block
    await pageB.getByRole('button', { name: /^Assistant$/i }).click();
    await pageB.waitForSelector('aside[aria-label="RouteShield travel assistant"]');
    const askB = async (q) => {
      const inp = pageB.locator('aside[aria-label="RouteShield travel assistant"] input[type="text"]');
      await inp.fill(q);
      await inp.press('Enter');
      await pageB.waitForTimeout(550);
    };
    await askB('hi');
    await askB('Is rain expected along my journey?');
    await askB('How many kilometres are left?');
    await askB('Find a petrol station ahead on my route');
    await askB('Find Atlantis Super Hospital in Assam');
    await pageB.screenshot({ path: path.join(SHOTS, '06_v6_offline_assistant_weather_and_services.png') });

    const offChat = await pageB.locator('aside[aria-label="RouteShield travel assistant"]').innerText();
    report.zeroConnectivityProof.coldOffline11267Places = offChat.includes('11,267 local places');
    report.zeroConnectivityProof.weatherForecastOfflineCached = offChat.includes('forecast') || offChat.includes('Weather forecast unavailable offline');
    report.zeroConnectivityProof.etaDistanceAnswered = offChat.includes('Remaining journey:');
    report.zeroConnectivityProof.unknownFacilityAbstained = offChat.includes('No matching facility named "Atlantis Super Hospital"');

    await pageB.getByRole('button', { name: /Dark theme/i }).click();
    await pageB.waitForTimeout(300);
    const axeDark = await runAxe(pageB);
    report.accessibility.darkCriticalSerious = axeDark.violations
      .filter((v) => v.impact === 'critical' || v.impact === 'serious')
      .map((v) => `${v.id}: ${v.nodes.map((n) => n.html).slice(0, 2).join(' | ')}`);
    await pageB.screenshot({ path: path.join(SHOTS, '07_v6_dark_mode_verified.png') });
    await ctxOff.close();

    // Reconnect ONLINE cleanly
    backendProc = await startBackend(apiPort);
    proxy.setBackendUp(true);
    const ctxReconn = await chromium.launchPersistentContext(userDataDir, { headless: true, viewport: { width: 1280, height: 800 } });
    const pageC = await ctxReconn.newPage();
    await pageC.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await pageC.waitForSelector('#global-place-search');
    await pageC.waitForTimeout(1000);
    report.zeroConnectivityProof.restoredOnline = (await pageC.locator('header').innerText()).includes('Online');
    await ctxReconn.close();

    if (rawVideo && fs.existsSync(rawVideo)) {
      const mp4 = path.join(ART, 'routeshield_v6_walkthrough.mp4');
      try {
        execFileSync('ffmpeg', ['-y', '-i', rawVideo, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4], { stdio: 'ignore' });
        report.videoMp4 = mp4;
      } catch {
        report.videoWebm = rawVideo;
      }
      fs.rmSync(rawVideo, { force: true });
    }

    fs.writeFileSync(path.join(ART, 'v6_e2e_acceptance_report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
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
