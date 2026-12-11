import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';

const ROOT = '/Users/deekshith/Downloads/Chrome/ner-logistics 2';
const DIST = path.join(ROOT, 'frontend', 'dist');
const ART = path.join(ROOT, 'artifacts', 'v5.2-repro');
fs.mkdirSync(ART, { recursive: true });

const requireFromFrontend = createRequire(path.join(ROOT, 'frontend', 'package.json'));
const { chromium } = requireFromFrontend('playwright');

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

async function startBackend(port = 18281) {
  const proc = spawn(
    path.join(ROOT, 'backend', '.venv', 'bin', 'uvicorn'),
    ['ner.main:app', '--host', '127.0.0.1', '--port', String(port), '--log-level', 'info'],
    {
      cwd: path.join(ROOT, 'backend'),
      env: {
        ...process.env,
        DATABASE_URL: 'postgresql://ner_admin:test_admin_pw@127.0.0.1:55432/ner_fresh',
        NER_ALLOW_DEV_DEFAULTS: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const logs = [];
  proc.stdout.on('data', (d) => logs.push(d.toString()));
  proc.stderr.on('data', (d) => logs.push(d.toString()));
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (r.ok) return { proc, logs };
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  proc.kill();
  throw new Error('Backend failed to start');
}

function createServer(apiPort, httpPort) {
  let apiUp = true;
  const server = http.createServer((req, res) => {
    const reqUrl = (req.url || '/').split('?')[0];
    if ((req.url || '').startsWith('/api/') || (req.url || '').startsWith('/openapi')) {
      if (!apiUp) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'Backend unreachable (reproducing owner degraded state)' }));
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
    setApiUp: (v) => { apiUp = v; },
    start: () => new Promise((r) => server.listen(httpPort, '127.0.0.1', r)),
    stop: () => { server.closeAllConnections?.(); return new Promise((r) => server.close(r)); },
  };
}

async function run() {
  const apiPort = 18281;
  const httpPort = 18282;
  const baseUrl = `http://127.0.0.1:${httpPort}`;
  const { proc: backendProc, logs: backendLogs } = await startBackend(apiPort);
  const proxy = createServer(apiPort, httpPort);
  await proxy.start();

  const report = {
    reproducedAt: new Date().toISOString(),
    frontendUrl: baseUrl,
    backendUrl: `http://127.0.0.1:${apiPort}`,
    caseA_degradedZeroPlacesFreshLaunch: {},
    caseB_sameSessionAfterProvisioningStillZero: {},
  };

  try {
    // CASE A: Fresh user opens app when backend is degraded / unreachable (exact owner screenshot symptom)
    proxy.setApiUp(false);
    const b1 = await chromium.launch({ headless: true });
    const ctx1 = await b1.newContext({ viewport: { width: 1280, height: 800 } });
    const p1 = await ctx1.newPage();
    const net1 = [];
    const con1 = [];
    p1.on('response', (r) => {
      if (r.url().includes('/api/')) net1.push({ url: r.url(), status: r.status() });
    });
    p1.on('console', (m) => con1.push({ type: m.type(), text: m.text() }));

    await p1.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await p1.waitForSelector('#global-place-search');
    await p1.waitForTimeout(1200);
    await p1.getByRole('button', { name: /^Assistant$/i }).click();
    await p1.waitForSelector('aside[aria-label="RouteShield travel assistant"]');

    const ask = async (page, q) => {
      const inp = page.locator('aside[aria-label="RouteShield travel assistant"] input[type="text"]');
      await inp.fill(q);
      await inp.press('Enter');
      await page.waitForTimeout(350);
    };
    await ask(p1, 'Find a petrol station ahead on my route');
    await ask(p1, 'Where is the nearest reachable hospital?');
    await ask(p1, 'hi');

    const drawerTextA = await p1.locator('aside[aria-label="RouteShield travel assistant"]').innerText();
    const horizOverflowA = await p1.evaluate(() => {
      const chipBar = document.querySelector('aside[aria-label="RouteShield travel assistant"] div.overflow-x-auto');
      return chipBar ? chipBar.scrollWidth > chipBar.clientWidth : false;
    });
    await p1.screenshot({ path: path.join(ART, 'repro_caseA_degraded_zero_places.png') });
    report.caseA_degradedZeroPlacesFreshLaunch = {
      headerShowsDegradedZeroPlaces: drawerTextA.includes('DEGRADED_CONNECTION · 0 local places'),
      hiCalledSearchPlaces: drawerTextA.includes('Hi.\n\nTool: search_places') || drawerTextA.includes('Tool: search_places'),
      petrolAndHospitalFailed: drawerTextA.includes('No matching facility was found'),
      chipBarHorizontalScrollbar: horizOverflowA,
      networkSample: net1.slice(0, 8),
      consoleErrors: con1.filter((c) => c.type === 'error').slice(0, 6),
    };
    await b1.close();

    // CASE B: Live healthy backend + user runs Offline setup assistant -> Maps & essential services -> NEVER refreshes page -> opens Assistant
    proxy.setApiUp(true);
    const b2 = await chromium.launch({ headless: true });
    const ctx2 = await b2.newContext({ viewport: { width: 1280, height: 800 } });
    const p2 = await ctx2.newPage();
    const net2 = [];
    p2.on('response', (r) => {
      if (r.url().includes('/api/v1/offline-places') || r.url().includes('/api/v1/status')) {
        net2.push({ url: r.url(), status: r.status() });
      }
    });
    await p2.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await p2.waitForSelector('#global-place-search');
    await p2.waitForTimeout(800);

    // Did first launch auto-open OfflineSetupModal?
    const autoModalVisible = await p2.locator('#v5-setup-title').isVisible().catch(() => false);

    // Manually open Offline Setup & complete Maps & essential services
    await p2.getByRole('button', { name: /^Offline maps$/i }).click();
    await p2.getByRole('button', { name: /Offline setup assistant/i }).click();
    await p2.waitForSelector('#v5-setup-title');
    await p2.getByRole('button', { name: /Maps & essential services/i }).click();
    for (let s = 0; s < 120; s++) {
      await p2.waitForTimeout(1000);
      const t = await p2.locator('[data-testid="provisioning-status-banner"]').innerText().catch(() => '');
      if (t.includes('Setup state: READY') || t.includes('Setup state: FAILED') || t.includes('Setup state: PARTIALLY_READY')) {
        break;
      }
    }
    const closeBtn = p2.getByRole('button', { name: /^Close$/i });
    if (await closeBtn.count()) await closeBtn.first().click();

    // Check IndexedDB actual stored places count vs UI React placesIndex!
    const idbActualPlaces = await p2.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('routeshield_offline_places_v2', 1);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const rec = await new Promise((resolve) => {
        const tx = db.transaction('essential_places_bundles', 'readonly');
        const g = tx.objectStore('essential_places_bundles').get('ner-all');
        g.onsuccess = () => resolve(g.result);
        g.onerror = () => resolve(null);
      });
      const cacheKeys = await caches.keys();
      db.close();
      return {
        idbPlacesCount: rec?.places?.length ?? 0,
        idbVersion: rec?.version ?? null,
        cacheNames: cacheKeys,
      };
    });

    await p2.getByRole('button', { name: /^Explore$/i }).click();
    await p2.getByRole('button', { name: /^Assistant$/i }).click();
    await p2.waitForSelector('aside[aria-label="RouteShield travel assistant"]');
    await ask(p2, 'Find a petrol station ahead on my route');
    await ask(p2, 'hi');
    const drawerTextB = await p2.locator('aside[aria-label="RouteShield travel assistant"]').innerText();
    await p2.screenshot({ path: path.join(ART, 'repro_caseB_same_session_after_setup.png') });

    report.caseB_sameSessionAfterProvisioningStillZero = {
      autoOpenedFirstLaunchSetup: autoModalVisible,
      idbActualPlaces,
      assistantHeaderLine: drawerTextB.split('\n').slice(0, 4).join(' | '),
      stillShowedZeroLocalPlacesInSameSession: drawerTextB.includes('0 local places'),
      networkSample: net2,
    };
    await b2.close();
    report.backendLogsSample = backendLogs.join('').split('\n').slice(-12);
    fs.writeFileSync(path.join(ART, 'repro_report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await proxy.stop();
    backendProc.kill();
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
