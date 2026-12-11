import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';

const ROOT = '/Users/deekshith/Downloads/Chrome/ner-logistics 2';
const DIST = path.join(ROOT, 'frontend', 'dist');
const REPORTS = path.join(ROOT, 'ml-assistant', 'reports');
fs.mkdirSync(REPORTS, { recursive: true });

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

async function startBackend(port = 18191) {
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
  throw new Error('Backend uvicorn failed to start');
}

function createDistProxyServer(apiPort, httpPort) {
  let backendEnabled = true;
  const server = http.createServer((req, res) => {
    const reqUrl = (req.url || '/').split('?')[0];
    if ((req.url || '').startsWith('/api/') || (req.url || '').startsWith('/openapi')) {
      if (!backendEnabled) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'Simulated zero-connectivity offline' }));
        return;
      }
      const headers = { ...req.headers };
      delete headers['host'];
      const up = http.request(
        { host: '127.0.0.1', port: apiPort, path: req.url, method: req.method, headers },
        (upRes) => {
          const outH = { ...upRes.headers };
          delete outH['transfer-encoding'];
          res.writeHead(upRes.statusCode || 502, outH);
          upRes.pipe(res);
        },
      );
      up.on('error', (err) => {
        if (!res.headersSent) res.writeHead(502);
        res.end(String(err));
      });
      req.pipe(up);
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

async function run() {
  const apiPort = 18191;
  const httpPort = 18192;
  const baseUrl = `http://127.0.0.1:${httpPort}`;
  const backendProc = await startBackend(apiPort);
  const proxy = createDistProxyServer(apiPort, httpPort);
  await proxy.start();

  const userDataDir = '/tmp/routeshield_v51_slm_pw';
  fs.rmSync(userDataDir, { recursive: true, force: true });

  const out = {
    startedAt: new Date().toISOString(),
    manifestEndpoint: null,
    provisioningStates: [],
    slmCacheKeysAfterSetup: [],
    localAiVerificationAfterSetup: null,
    offlineColdReloadStatus: null,
    consoleErrors: [],
    pageErrors: [],
  };

  try {
    const manifestResp = await fetch(`${baseUrl}/api/v1/offline-slm-manifest`);
    out.manifestEndpoint = { status: manifestResp.status, json: await manifestResp.json() };

    const ctx = await chromium.launchPersistentContext(userDataDir, {
      headless: true,
      viewport: { width: 1280, height: 800 },
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => { console.log('[PAGEERROR]', e.message); out.pageErrors.push(e.message); });
    page.on('crash', () => { console.log('[PAGE_CRASHED]'); out.pageErrors.push('PAGE_CRASHED'); });
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning' || m.type() === 'info') {
        console.log(`[CONSOLE ${m.type()}]`, m.text().slice(0, 300));
        if (m.type() === 'error') out.consoleErrors.push(m.text());
      }
    });

    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#global-place-search');
    await page.waitForTimeout(600);

    await page.waitForSelector('#v5-setup-title', { timeout: 10000 });
    await page.locator('[aria-labelledby="v5-setup-title"]').getByRole('button', { name: 'Complete offline AI setup', exact: true }).click();

    let lastBanner = '';
    for (let s = 0; s < 180; s++) {
      await page.waitForTimeout(1000);
      const bannerTxt = await page.locator('[data-testid="provisioning-status-banner"]').innerText().catch(() => '');
      if (bannerTxt && bannerTxt !== lastBanner) {
        lastBanner = bannerTxt;
        const line = bannerTxt.replace(/\n+/g, ' | ');
        console.log(`[slm-prov ${s}s]`, line);
        out.provisioningStates.push({ sec: s, line });
      }
      if (
        bannerTxt.includes('Setup state: READY') ||
        bannerTxt.includes('Setup state: PARTIALLY_READY') ||
        bannerTxt.includes('Setup state: FAILED')
      ) {
        break;
      }
    }

    // Inspect CacheStorage & localStorage digest directly inside page
    const storageCheck = await page.evaluate(async () => {
      const keys = await caches.keys();
      const slmKeys = [];
      if (keys.includes('routeshield-slm-onnx-v51')) {
        const c = await caches.open('routeshield-slm-onnx-v51');
        const reqs = await c.keys();
        for (const r of reqs) slmKeys.push(new URL(r.url).pathname);
      }
      return {
        allCaches: keys,
        slmKeys,
        digest: localStorage.getItem('routeshield_local_slm_verified_v51'),
      };
    });
    out.slmCacheKeysAfterSetup = storageCheck.slmKeys;
    out.localAiVerificationAfterSetup = storageCheck;

    const closeBtn = page.getByRole('button', { name: /^Close$/i });
    if (await closeBtn.count()) await closeBtn.first().click();

    await page.getByRole('button', { name: /Check offline readiness/i }).click();
    await page.waitForTimeout(600);
    out.onlineReadinessText = (await page.locator('body').innerText()).slice(0, 2000);

    await ctx.close();

    // Cold offline restart
    proxy.setBackendEnabled(false);
    backendProc.kill();
    const ctxOff = await chromium.launchPersistentContext(userDataDir, {
      headless: true,
      viewport: { width: 1280, height: 800 },
      offline: true,
    });
    const pageB = await ctxOff.newPage();
    pageB.on('pageerror', (e) => out.pageErrors.push(e.message));
    pageB.on('console', (m) => {
      if (m.type() === 'info' && m.text().includes('RouteShield SLM Init')) {
        console.log('[OFFLINE CONSOLE]', m.text());
      }
    });
    await pageB.route('**/api/**', (r) => r.abort('failed'));
    await pageB.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await pageB.waitForSelector('#global-place-search', { timeout: 20_000 });
    await pageB.getByRole('button', { name: /^Assistant$/i }).click();
    await pageB.waitForSelector('aside[aria-label="RouteShield travel assistant"]');
    const inp = pageB.locator('aside[aria-label="RouteShield travel assistant"] input[type="text"]');
    await inp.fill('Find reachable hospital near Guwahati');
    await inp.press('Enter');
    await pageB.waitForTimeout(10000);
    await inp.fill('Find fuel station near Shillong');
    await inp.press('Enter');
    await pageB.waitForTimeout(6000);
    out.offlineColdReloadStatus = {
      assistantText: await pageB.locator('aside[aria-label="RouteShield travel assistant"]').innerText(),
    };
    await ctxOff.close();

    fs.writeFileSync(path.join(REPORTS, 'v51_browser_onnx_q4_verify.json'), JSON.stringify(out, null, 2));
    console.log(JSON.stringify(out, null, 2));
  } finally {
    await proxy.stop();
    backendProc.kill('SIGKILL');
    fs.rmSync(userDataDir, { recursive: true, force: true });
    process.exit(0);
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
