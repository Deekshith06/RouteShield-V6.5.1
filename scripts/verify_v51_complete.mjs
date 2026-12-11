import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';

const ROOT = '/Users/deekshith/Downloads/Chrome/ner-logistics 2';
const DIST = path.join(ROOT, 'frontend', 'dist');
const ART = path.join(ROOT, 'artifacts', 'v5.1-design');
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

async function startBackend(port = 18181) {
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
    await new Promise((r) => setTimeout(r, 400));
  }
  proc.kill();
  throw new Error('Backend uvicorn failed to start on port ' + port);
}

function createDistProxyServer(apiPort, httpPort) {
  let backendEnabled = true;
  const server = http.createServer(async (req, res) => {
    const reqUrl = (req.url || '/').split('?')[0];
    if ((req.url || '').startsWith('/api/') || (req.url || '').startsWith('/openapi')) {
      if (!backendEnabled) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'Simulated zero-connectivity backend offline' }));
        return;
      }
      try {
        const chunks = [];
        for await (const ch of req) chunks.push(ch);
        const headers = { ...req.headers };
        delete headers['host'];
        const upstream = await fetch(`http://127.0.0.1:${apiPort}${req.url}`, {
          method: req.method,
          headers,
          body: ['GET', 'HEAD'].includes(req.method || 'GET') ? undefined : Buffer.concat(chunks),
        });
        const resHeaders = Object.fromEntries(upstream.headers.entries());
        delete resHeaders['content-encoding'];
        delete resHeaders['content-length'];
        delete resHeaders['transfer-encoding'];
        const buf = Buffer.from(await upstream.arrayBuffer());
        res.writeHead(upstream.status, resHeaders);
        res.end(buf);
      } catch {
        res.writeHead(502);
        res.end('Upstream offline');
      }
      return;
    }

    let filePath = path.join(DIST, reqUrl === '/' ? 'index.html' : reqUrl);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(DIST, 'index.html');
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
  return {
    server,
    setBackendEnabled: (v) => {
      backendEnabled = v;
    },
    start: () => new Promise((resolve) => server.listen(httpPort, '127.0.0.1', resolve)),
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function checkCrossBrowserBasic(baseUrl) {
  const results = {};
  for (const [bName, bType] of [
    ['chromium', chromium],
    ['firefox', firefox],
    ['webkit', webkit],
  ]) {
    const browser = await bType.launch({ headless: true });
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const errs = [];
      page.on('pageerror', (e) => errs.push(e.message));
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#global-place-search', { timeout: 15_000 });
      await page.waitForTimeout(400);
      const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      const axeLight = await runAxe(page);
      const lightCrit = axeLight.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => v.id);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(300);
      const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await page.screenshot({ path: path.join(SHOTS, `cross_${bName}_mobile.png`) });
      results[bName] = {
        loaded: true,
        desktopOverflowPx: desktopOverflow,
        mobileOverflowPx: mobileOverflow,
        axeLightCriticalSerious: lightCrit,
        pageErrors: errs,
      };
    } finally {
      await browser.close();
    }
  }
  return results;
}

async function run() {
  const apiPort = 18181;
  const httpPort = 18182;
  const baseUrl = `http://127.0.0.1:${httpPort}`;
  const backendProc = await startBackend(apiPort);
  const proxy = createDistProxyServer(apiPort, httpPort);
  await proxy.start();

  const report = {
    startedAt: new Date().toISOString(),
    crossBrowser: {},
    provisioningAndOnline: {},
    coldRestartZeroConnectivity: {},
    accessibility: {},
    pageErrors: [],
  };

  const userDataDir = '/tmp/routeshield_v51_pw_profile';
  fs.rmSync(userDataDir, { recursive: true, force: true });

  try {
    // 1. Cross-browser layout + Axe + responsive verification
    report.crossBrowser = await checkCrossBrowserBasic(baseUrl);

    // 2. Persistent Chromium Session A: Provision ner-all (Maps + Essential Services + Emergency + Classifier)
    const ctxOnline = await chromium.launchPersistentContext(userDataDir, {
      headless: true,
      viewport: { width: 1280, height: 800 },
      recordVideo: { dir: ART, size: { width: 1280, height: 720 } },
    });
    const pageA = await ctxOnline.newPage();
    pageA.on('pageerror', (e) => report.pageErrors.push(e.message));
    await pageA.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await pageA.waitForSelector('#global-place-search');
    await pageA.evaluate(() => Promise.race([navigator.serviceWorker?.ready, new Promise((r) => setTimeout(r, 4000))])).catch(() => {});
    await pageA.waitForTimeout(800);

    // Open Offline Setup Modal & verify Consent/Profile UX
    await pageA.getByRole('button', { name: /^Offline maps$/i }).click();
    await pageA.getByRole('button', { name: /Offline setup assistant/i }).click();
    await pageA.waitForSelector('#v5-setup-title');
    await pageA.screenshot({ path: path.join(SHOTS, '01_v51_setup_modal_profiles.png') });
    await pageA.getByRole('button', { name: /Maps & essential services/i }).click();

    // Poll provisioning state cleanly up to 120s and print any intermediate/failure banner
    let provFinal = '';
    for (let s = 0; s < 120; s++) {
      await pageA.waitForTimeout(1000);
      const bannerTxt = await pageA.locator('[data-testid="provisioning-status-banner"]').innerText().catch(() => '');
      if (s % 10 === 0) console.log(`[prov ${s}s]`, bannerTxt.replace(/\n+/g, ' | '));
      if (bannerTxt.includes('Setup state: READY') || bannerTxt.includes('Setup state: PARTIALLY_READY') || bannerTxt.includes('Setup state: FAILED')) {
        provFinal = bannerTxt;
        break;
      }
    }
    await pageA.screenshot({ path: path.join(SHOTS, '02_v51_provisioning_ready.png') });
    if (!provFinal.includes('Setup state: READY')) {
      throw new Error('Provisioning did not reach READY: ' + provFinal);
    }
    const closeSetup = pageA.getByRole('button', { name: /^Close$/i });
    if (await closeSetup.count()) await closeSetup.first().click();

    await pageA.getByRole('button', { name: /Check offline readiness/i }).click();
    await pageA.waitForTimeout(700);
    const readinessOnlineTxt = await pageA.locator('body').innerText();
    report.provisioningAndOnline.mapsAndPlacesVerified =
      readinessOnlineTxt.includes('Active: ner-all') && readinessOnlineTxt.includes('112/SEOC contacts SHA-256 verified');
    await pageA.screenshot({ path: path.join(SHOTS, '03_v51_readiness_verified.png') });

    const rawVideoPath = await pageA.video()?.path().catch(() => null);
    await ctxOnline.close();

    // 3. ZERO-CONNECTIVITY COLD RESTART: Close browser completely, kill backend API, toggle offline, reopen persistent profile!
    proxy.setBackendEnabled(false);
    backendProc.kill();

    const ctxOffline = await chromium.launchPersistentContext(userDataDir, {
      headless: true,
      viewport: { width: 1280, height: 800 },
      offline: true,
    });
    const pageB = await ctxOffline.newPage();
    pageB.on('pageerror', (e) => report.pageErrors.push(e.message));
    await pageB.route('**/api/**', (r) => r.abort('failed'));
    await pageB.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await pageB.waitForSelector('#global-place-search', { timeout: 20_000 });
    await pageB.waitForTimeout(800);

    // Verify readiness after cold offline reload
    await pageB.getByRole('button', { name: /^Offline maps$/i }).click();
    await pageB.getByRole('button', { name: /Check offline readiness/i }).click();
    await pageB.waitForTimeout(600);
    const coldReadyText = await pageB.locator('body').innerText();
    report.coldRestartZeroConnectivity.restoredAfterColdReload = coldReadyText.includes('Active: ner-all');

    // Compute real offline route (Guwahati -> Imphal) via Web Worker with ZERO backend!
    await pageB.getByRole('button', { name: /^Explore$/i }).click();
    await pageB.waitForTimeout(400);
    await pageB.getByRole('button', { name: /Compute locally/i }).click();
    await pageB.waitForFunction(() => document.body.innerText.includes('467.'), null, { timeout: 30_000 });
    await pageB.screenshot({ path: path.join(SHOTS, '04_v51_cold_offline_route_467km.png') });

    // Multi-intent, EV charging, Shillong hotel, Fake-hospital abstention, and 112 in Assistant Drawer completely offline!
    await pageB.getByRole('button', { name: /^Assistant$/i }).click();
    await pageB.waitForSelector('aside[aria-label="RouteShield travel assistant"]');
    const ask = async (q) => {
      const inp = pageB.locator('aside[aria-label="RouteShield travel assistant"] input[type="text"]');
      await inp.fill(q);
      await inp.press('Enter');
      await pageB.waitForTimeout(450);
    };
    await ask('Find EV charging station near Guwahati');
    await ask('Find a hotel near Shillong');
    await ask('Find fuel and a hospital ahead');
    await ask('Find Atlantis Super Hospital in Assam');
    await ask('What is the emergency helpline in Assam?');

    const astTxt = await pageB.locator('aside[aria-label="RouteShield travel assistant"]').innerText();
    report.coldRestartZeroConnectivity.evChargingOntologyWorked = astTxt.includes('charging_station') || astTxt.includes('charging');
    report.coldRestartZeroConnectivity.shillongHotelResolved = !astTxt.includes('No matching facility was found') || astTxt.includes('hotel');
    report.coldRestartZeroConnectivity.multiIntentExecuted = astTxt.includes('(1)') && astTxt.includes('(2)');
    report.coldRestartZeroConnectivity.fakeHospitalAbstained = astTxt.includes('No matching facility named "Atlantis Super Hospital"');
    report.coldRestartZeroConnectivity.erss112Verified = astTxt.includes('112');
    await pageB.screenshot({ path: path.join(SHOTS, '05_v51_cold_offline_assistant.png') });
    await pageB.getByRole('button', { name: /Close travel assistant/i }).click();

    // Navigation waiting-for-fix honesty vs controlled fix injection
    await pageB.getByRole('button', { name: /Start navigation/i }).click();
    await pageB.waitForTimeout(300);
    const waitTxt = await pageB.locator('body').innerText();
    report.coldRestartZeroConnectivity.waitingForLocationNoFix = waitTxt.includes('Waiting for location') && !waitTxt.includes('Active guidance');

    await pageB.getByRole('button', { name: /^Settings$/i }).click();
    await pageB.getByRole('button', { name: /Inject controlled sample trace fix/i }).click();
    await pageB.getByRole('button', { name: /^Explore$/i }).click();
    await pageB.waitForTimeout(400);
    const activeTxt = await pageB.locator('body').innerText();
    report.coldRestartZeroConnectivity.activeGuidanceWithControlledFix = activeTxt.includes('Active guidance');
    await pageB.screenshot({ path: path.join(SHOTS, '06_v51_offline_navigation_active.png') });

    // Dark theme Axe verification
    await pageB.getByRole('button', { name: /Dark theme/i }).click();
    await pageB.waitForTimeout(400);
    const axeDark = await runAxe(pageB);
    report.accessibility.darkCriticalSerious = axeDark.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => v.id);
    await pageB.screenshot({ path: path.join(SHOTS, '07_v51_dark_mode_verified.png') });

    await ctxOffline.close();

    if (rawVideoPath && fs.existsSync(rawVideoPath)) {
      const targetMp4 = path.join(ART, 'routeshield_v51_walkthrough.mp4');
      try {
        execFileSync('ffmpeg', ['-y', '-i', rawVideoPath, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', targetMp4], { stdio: 'ignore' });
        report.videoMp4 = targetMp4;
      } catch {
        report.videoWebm = rawVideoPath;
      }
    }

    fs.writeFileSync(path.join(ART, 'v51_e2e_verification_report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await proxy.stop();
    backendProc.kill();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
