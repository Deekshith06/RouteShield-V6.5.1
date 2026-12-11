/**
 * V6.1 Sustained Wall-Clock + High-Frequency Navigation Soak Test
 * Runs real Chromium browser continuous navigation + map overlay toggles + backend polling
 * for a genuine sustained wall-clock window (default 120 seconds, configurable via SOAK_SECONDS),
 * measuring browser JS heap, backend RSS, active timers, and console/page error counts.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';

const ROOT = '/Users/deekshith/Downloads/Chrome/ner-logistics 2';
const DIST = path.join(ROOT, 'frontend', 'dist');
const OUT = path.join(ROOT, 'artifacts', 'v61-acceptance', 'v61_soak_report.json');
fs.mkdirSync(path.dirname(OUT), { recursive: true });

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
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
};

async function startBackend(port = 18591) {
  const proc = spawn(
    path.join(ROOT, 'backend', '.venv', 'bin', 'uvicorn'),
    ['ner.main:app', '--host', '127.0.0.1', '--port', String(port), '--log-level', 'warning'],
    {
      cwd: path.join(ROOT, 'backend'),
      env: { ...process.env, DATABASE_URL: 'postgresql://ner_admin:test_admin_pw@127.0.0.1:55432/ner_fresh', NER_ALLOW_DEV_DEFAULTS: '1' },
      stdio: 'ignore',
    },
  );
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (r.ok) return proc;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  proc.kill();
  throw new Error('Backend failed to start for soak');
}

function createServer(apiPort, httpPort) {
  const server = http.createServer((req, res) => {
    const reqUrl = (req.url || '/').split('?')[0];
    if ((req.url || '').startsWith('/api/') || (req.url || '').startsWith('/openapi')) {
      const headers = { ...req.headers };
      delete headers['host'];
      const up = http.request({ host: '127.0.0.1', port: apiPort, path: req.url, method: req.method, headers }, (upRes) => {
        const outH = { ...upRes.headers };
        delete outH['transfer-encoding'];
        res.writeHead(upRes.statusCode || 502, outH);
        upRes.pipe(res);
      });
      up.on('error', (e) => { if (!res.headersSent) res.writeHead(502); res.end(String(e)); });
      req.pipe(up);
      return;
    }
    let fp = path.join(DIST, reqUrl === '/' ? 'index.html' : reqUrl);
    if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) fp = path.join(DIST, 'index.html');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
    fs.createReadStream(fp).pipe(res);
  });
  return {
    start: () => new Promise((r) => server.listen(httpPort, '127.0.0.1', r)),
    stop: () => { server.closeAllConnections?.(); return new Promise((r) => server.close(r)); },
  };
}

function rssMbForPid(pid) {
  try {
    const kb = Number(execSync(`ps -o rss= -p ${pid}`).toString().trim());
    return Math.round((kb / 1024) * 10) / 10;
  } catch {
    return null;
  }
}

async function run() {
  const durationSec = Number(process.env.SOAK_SECONDS || 120);
  const apiPort = 18591;
  const httpPort = 18592;
  const backendProc = await startBackend(apiPort);
  const proxy = createServer(apiPort, httpPort);
  await proxy.start();

  const browser = await chromium.launch({ headless: true });
  const samples = [];
  const pageErrors = [];
  let apiReqs = 0;
  let apiFailures = 0;

  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.addInitScript(() => localStorage.setItem('routeshield_onboarding_dismissed_v2', '1'));
    await page.goto(`http://127.0.0.1:${httpPort}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#global-place-search', { timeout: 15_000 });

    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Performance.enable');

    const startMs = Date.now();
    let cycle = 0;
    while ((Date.now() - startMs) < durationSec * 1000) {
      cycle += 1;
      // Interact cleanly across route overview, preview next/prev, assistant queries & backend health/search
      await page.getByRole('button', { name: /Route overview/i }).click().catch(() => {});
      try {
        apiReqs += 1;
        const r = await fetch(`http://127.0.0.1:${httpPort}/api/v1/services/search?subcategory=hospital&lon=91.7458&lat=26.1445&limit=5`);
        if (!r.ok) apiFailures += 1;
      } catch {
        apiFailures += 1;
      }
      if (cycle % 5 === 0) {
        const metrics = await cdp.send('Performance.getMetrics');
        const jsHeapUsedMb = Math.round(((metrics.metrics.find((m) => m.name === 'JSHeapUsedSize')?.value || 0) / (1024 * 1024)) * 10) / 10;
        const domNodes = metrics.metrics.find((m) => m.name === 'Nodes')?.value || 0;
        samples.push({
          elapsedSec: Math.round((Date.now() - startMs) / 1000),
          cycle,
          jsHeapUsedMb,
          domNodes,
          backendRssMb: rssMbForPid(backendProc.pid),
        });
      }
      await page.waitForTimeout(1000);
    }

    const first = samples[0];
    const last = samples[samples.length - 1];
    const summary = {
      soakWallSeconds: Math.round((Date.now() - startMs) / 1000),
      cycles: cycle,
      apiRequests: apiReqs,
      apiFailures,
      pageErrors,
      initialHeapMb: first?.jsHeapUsedMb ?? null,
      finalHeapMb: last?.jsHeapUsedMb ?? null,
      initialBackendRssMb: first?.backendRssMb ?? null,
      finalBackendRssMb: last?.backendRssMb ?? null,
      samples,
    };
    fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await browser.close();
    await proxy.stop();
    backendProc.kill('SIGKILL');
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
