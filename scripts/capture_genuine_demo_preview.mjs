import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import crypto from "node:crypto";

const ROOT = process.cwd();
const require = createRequire(import.meta.url);
const { chromium } = require(path.join(ROOT, "frontend/node_modules/playwright"));
const DIST = path.join(ROOT, "frontend/dist");
const SHOTS = path.join(ROOT, "artifacts/screenshots");
const DEMO_DIR = path.join(ROOT, "artifacts/public-release/demo");
const API_PORT = 18116;
const WEB_PORT = 18117;
const DB_URL =
  process.env.NER_FRESH_DATABASE_URL ||
  "postgresql://ner_admin:test_admin_pw@127.0.0.1:55432/ner_fresh";

fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(DEMO_DIR, { recursive: true });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function startStaticWithProxy() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url, `http://127.0.0.1:${WEB_PORT}`);
      if (
        reqUrl.pathname.startsWith("/api/") ||
        reqUrl.pathname === "/healthz" ||
        reqUrl.pathname === "/openapi.json"
      ) {
        const proxyReq = http.request(
          {
            hostname: "127.0.0.1",
            port: API_PORT,
            path: reqUrl.pathname + reqUrl.search,
            method: req.method,
            headers: { ...req.headers, host: `127.0.0.1:${WEB_PORT}` },
          },
          (proxyRes) => {
            res.writeHead(proxyRes.statusCode || 500, proxyRes.headers);
            proxyRes.pipe(res, { end: true });
          }
        );
        req.pipe(proxyReq, { end: true });
        return;
      }
      let filePath = path.join(DIST, reqUrl.pathname === "/" ? "index.html" : reqUrl.pathname);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(DIST, "index.html");
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });

    server.on("upgrade", (req, socket, head) => {
      const upstream = net.connect(API_PORT, "127.0.0.1", () => {
        const rawHeaders = Object.entries(req.headers)
          .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
          .join("\r\n");
        upstream.write(`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n${rawHeaders}\r\n\r\n`);
        if (head && head.length) upstream.write(head);
        socket.pipe(upstream);
        upstream.pipe(socket);
      });
      upstream.on("error", () => socket.destroy());
      socket.on("error", () => upstream.destroy());
    });

    server.listen(WEB_PORT, "127.0.0.1", () => resolve(server));
  });
}

async function waitForBackend() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${API_PORT}/healthz`);
      if (r.ok) {
        const data = await r.json();
        if (data.db && data.model_loaded) return data;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("Backend failed to reach healthy state with model_loaded=true");
}

async function inspectMapPixels(page) {
  return await page.evaluate(() => {
    const canvas = document.querySelector(".maplibregl-canvas");
    if (!canvas) return { ok: false, reason: "missing canvas" };
    const ctx = canvas.getContext("webgl2") || canvas.getContext("webgl");
    let unique = 0;
    let nonZero = 0;
    if (ctx) {
      const w = Math.min(200, canvas.width);
      const h = Math.min(200, canvas.height);
      const buf = new Uint8Array(w * h * 4);
      ctx.readPixels(Math.floor((canvas.width - w) / 2), Math.floor((canvas.height - h) / 2), w, h, ctx.RGBA, ctx.UNSIGNED_BYTE, buf);
      const seen = new Set();
      for (let i = 0; i < buf.length; i += 16) {
        const r = buf[i], g = buf[i + 1], b = buf[i + 2];
        if (r > 15 || g > 15 || b > 25) nonZero++;
        seen.add(`${r >> 4},${g >> 4},${b >> 4}`);
      }
      unique = seen.size;
    }
    return { ok: canvas.width > 100 && canvas.height > 100 && unique > 8, width: canvas.width, height: canvas.height, uniqueColors: unique, nonDarkSamples: nonZero };
  });
}

async function main() {
  const secret = crypto.randomBytes(32).toString("hex");
  const api = spawn(
    path.join(ROOT, "backend/.venv/bin/python"),
    ["-m", "uvicorn", "ner.main:app", "--host", "127.0.0.1", "--port", String(API_PORT)],
    {
      cwd: path.join(ROOT, "backend"),
      env: {
        ...process.env,
        DATABASE_URL: DB_URL,
        NER_DATA_DIR: path.join(ROOT, "data"),
        NER_ENV: "development",
        NER_ALLOW_DEV_DEFAULTS: "1",
        NER_SESSION_SECRET: secret,
        NER_FLEET_ENABLED: "true",
        NER_ROUTE_RATE_LIMIT: "5000",
        NER_READ_RATE_LIMIT: "5000",
        NER_TILE_RATE_LIMIT: "5000",
        NER_PACK_RATE_LIMIT: "500",
        NER_PUBLIC_ORIGIN: `http://127.0.0.1:${WEB_PORT}`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    }
  );
  const webServer = await startStaticWithProxy();
  const baseUrl = `http://127.0.0.1:${WEB_PORT}`;
  let browser;
  const manifest = { captured: {}, apiStatus: null, backendHealth: null };

  try {
    manifest.backendHealth = await waitForBackend();
    manifest.apiStatus = await (await fetch(`${baseUrl}/api/v1/status`)).json();

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      recordVideo: { dir: DEMO_DIR, size: { width: 1440, height: 900 } },
    });
    const page = await context.newPage();

    // 1. Landing / Executive GIS Dashboard (initial full view with WS fleet + 71,129/71,129 scored)
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await page.waitForSelector(".maplibregl-canvas", { timeout: 20000 });
    await page.waitForTimeout(2500);
    await page.screenshot({ path: path.join(SHOTS, "demo_01_executive_dashboard.png") });
    manifest.captured.executive = await inspectMapPixels(page);

    // 2. Enable Risk + Flood + COOLR + Reports layers + Monsoon Simulate rainfall -> Fastest vs Risk-Weighted detour
    for (const label of ["Risk", "Flood", "COOLR", "Reports"]) {
      const btn = page.getByRole("button", { name: label, exact: true });
      if ((await btn.count()) && (await btn.getAttribute("aria-pressed")) === "false") {
        await btn.click();
      }
    }
    const maxSafetyBtn = page.getByRole("button", { name: "Max safety", exact: true });
    if (await maxSafetyBtn.count()) await maxSafetyBtn.click();
    const simCb = page.locator("label.checkbox-row input[type='checkbox']");
    if ((await simCb.count()) && (await simCb.isEnabled())) {
      await simCb.check();
      await page.locator("#rain").fill("180");
    }
    await page.waitForTimeout(2200);
    await page.screenshot({ path: path.join(SHOTS, "demo_02_hazard_flood_and_routes.png") });

    // 3. Telemetry Tab (District Connectivity & Live Fleet)
    await page.getByRole("button", { name: "Telemetry", exact: true }).click();
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(SHOTS, "demo_03_districts_and_fleet.png") });

    // 4. Triage Tab (Essential Commodity Prioritization)
    await page.getByRole("button", { name: "Triage", exact: true }).click();
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(SHOTS, "demo_04_commodity_prioritization.png") });

    // 5. Review & ML Tab (Authentication + Role-Based Incident Verification Queue)
    await page.getByRole("button", { name: "Review & ML", exact: true }).click();
    await page.waitForTimeout(700);
    const userIn = page.locator("input[placeholder*='Username' i]").first();
    const passIn = page.locator("input[placeholder='Password']").first();
    if ((await userIn.count()) && (await passIn.count())) {
      await userIn.fill("admin");
      await passIn.fill("ner-admin-local-only");
      await page.getByRole("button", { name: /Sign in/i }).click();
      await page.waitForTimeout(1500);
    }
    await page.screenshot({ path: path.join(SHOTS, "demo_05_auth_rbac_governance.png") });

    // 6. Offline Navigation + Turn-by-Turn Instructions
    await page.goto(`${baseUrl}/offline-map`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Download Verified Pack/i }).click();
    await page.waitForSelector("[data-testid='active-pack']", { timeout: 25000 });
    await page.waitForFunction(
      () => document.querySelector("[data-testid='active-pack']")?.textContent?.includes("Active: ner-central-corridor"),
      { timeout: 25000 }
    );
    const compBtn = page.getByRole("button", { name: /Compute.*Route/i });
    if (await compBtn.count()) {
      await compBtn.click();
    }
    await page.waitForSelector("ol li", { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(SHOTS, "demo_06_offline_nav_turn_by_turn.png") });

    // 7. Mobile Field Reporting (390x844)
    const mobCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mobPage = await mobCtx.newPage();
    await mobPage.goto(`${baseUrl}/field-report`, { waitUntil: "networkidle" });
    await mobPage.waitForTimeout(1500);
    await mobPage.screenshot({ path: path.join(SHOTS, "demo_07_mobile_field_reporting.png") });
    await mobCtx.close();

    const video = page.video();
    await context.close();
    if (video) {
      const rawWebm = await video.path();
      const finalWebm = path.join(DEMO_DIR, "routeshield_walkthrough.webm");
      fs.renameSync(rawWebm, finalWebm);
      manifest.videoWebm = path.relative(ROOT, finalWebm);
    }

    fs.writeFileSync(path.join(DEMO_DIR, "demo_capture_manifest.json"), JSON.stringify(manifest, null, 2));
    console.log(JSON.stringify(manifest, null, 2));
  } finally {
    if (browser) await browser.close();
    webServer.closeAllConnections?.();
    webServer.close();
    api.kill("SIGKILL");
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
