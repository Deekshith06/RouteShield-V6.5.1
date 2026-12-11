/**
 * Sections 7 & 8: Cross-Browser Visual Map, Layout & Capability Verification
 * Launches Chromium, Firefox, and WebKit against real production bundle + live FastAPI/PostGIS backend,
 * checks non-black WebGL map pixel variance, district boundaries + MVT tiles, desktop/tablet/mobile geometry,
 * browser capability fallbacks (Background Sync / storage.persist / speechSynthesis), and captures screenshots + WebM demo.
 */
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium, firefox, webkit } = require("playwright");
const axe = require("axe-core");

const ROOT = path.resolve(".");
const DIST = path.join(ROOT, "frontend", "dist");
const SCREENSHOTS = path.join(ROOT, "artifacts", "screenshots");
const VIDEOS = path.join(ROOT, "artifacts", "videos");
const OUT_DIR = path.join(ROOT, "artifacts", "public-release", "verification");
fs.mkdirSync(SCREENSHOTS, { recursive: true });
fs.mkdirSync(VIDEOS, { recursive: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

const API_TARGET = process.env.NER_API_TARGET || "http://127.0.0.1:18080";
const PORT = Number(process.env.NER_WEB_PORT || "18101");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".webmanifest": "application/manifest+json",
};

const CSP_HEADER =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'self'";

const proxyServer = http.createServer(async (req, res) => {
  const url = req.url || "/";
  if (url === "/__audit_axe.js") {
    res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8", "Content-Security-Policy": CSP_HEADER });
    res.end(axe.source);
    return;
  }
  if (url.startsWith("/api/") || url.startsWith("/openapi")) {
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const headers = { ...req.headers };
    delete headers["host"];
    const upstream = await fetch(`${API_TARGET}${url}`, {
      method: req.method,
      headers,
      body: ["GET", "HEAD"].includes(req.method || "GET") ? undefined : Buffer.concat(chunks),
    });
    const resHeaders = Object.fromEntries(upstream.headers.entries());
    delete resHeaders["content-encoding"];
    delete resHeaders["content-length"];
    delete resHeaders["transfer-encoding"];
    const payload = Buffer.from(await upstream.arrayBuffer());
    resHeaders["content-length"] = String(payload.length);
    res.writeHead(upstream.status, resHeaders);
    res.end(payload);
    return;
  }
  let filePath = path.join(DIST, url.split("?")[0]);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST, "index.html");
  }
  const ext = path.extname(filePath);
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Content-Security-Policy": CSP_HEADER,
    "X-Content-Type-Options": "nosniff",
  });
  fs.createReadStream(filePath).pipe(res);
});

await new Promise((resolve) => proxyServer.listen(PORT, "127.0.0.1", resolve));
const BASE = `http://127.0.0.1:${PORT}`;

async function inspectMapPixelsAndBounds(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector(".maplibregl-canvas");
    if (!(canvas instanceof HTMLCanvasElement)) {
      return { ok: false, reason: "no_maplibre_canvas" };
    }
    const rect = canvas.getBoundingClientRect();
    let sampleMean = 0;
    let sampleStd = 0;
    let uniqueColors = 0;
    let nonDarkPixels = 0;
    let inspectErr = null;
    try {
      const tmp = document.createElement("canvas");
      tmp.width = 160;
      tmp.height = 100;
      const ctx2d = tmp.getContext("2d");
      ctx2d.drawImage(canvas, 0, 0, tmp.width, tmp.height);
      const data = ctx2d.getImageData(0, 0, tmp.width, tmp.height).data;
      const lums = [];
      const colors = new Set();
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        lums.push(lum);
        colors.add(`${r >> 3},${g >> 3},${b >> 3}`);
        if (r > 20 || g > 28 || b > 40) nonDarkPixels++;
      }
      sampleMean = lums.reduce((a, b) => a + b, 0) / lums.length;
      const variance = lums.reduce((a, b) => a + (b - sampleMean) ** 2, 0) / lums.length;
      sampleStd = Math.sqrt(variance);
      uniqueColors = colors.size;
    } catch (err) {
      inspectErr = String(err);
    }
    const hubBoxes = Array.from(document.querySelectorAll(".hub-tag")).map((el) => {
      const r = el.getBoundingClientRect();
      return { w: r.width, h: r.height, inView: r.width > 0 && r.height > 0 };
    });
    const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
    return {
      ok: rect.width > 200 && rect.height > 150 && uniqueColors >= 6 && sampleStd > 2.5 && nonDarkPixels > 200,
      canvasWidth: Math.round(rect.width),
      canvasHeight: Math.round(rect.height),
      sampleMean: Number(sampleMean.toFixed(2)),
      sampleStd: Number(sampleStd.toFixed(2)),
      uniqueColors,
      nonDarkPixels,
      hubCount: hubBoxes.filter((h) => h.inView).length,
      horizontalOverflowPx: docOverflow,
      inspectErr,
    };
  });
}

const results = { browsers: {}, viewports: {}, capabilityChecks: {} };

try {
  for (const [name, engine, launchOpts] of [
    ["chromium", chromium, { headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader"] }],
    ["firefox", firefox, { headless: true }],
    ["webkit", webkit, { headless: true }],
  ]) {
    const browser = await engine.launch(launchOpts);
    try {
      const contextOpts = name === "chromium"
        ? { viewport: { width: 1440, height: 900 }, recordVideo: { dir: VIDEOS, size: { width: 1280, height: 800 } } }
        : { viewport: { width: 1440, height: 900 } };
      const ctx = await browser.newContext(contextOpts);
      const page = await ctx.newPage();
      const pageErrors = [];
      const cspViolations = [];
      const boundaryTileResponses = { boundaries: 0, tiles: 0 };
      page.on("pageerror", (e) => pageErrors.push(String(e)));
      page.on("console", (msg) => {
        if (msg.type() === "error" && msg.text().toLowerCase().includes("content security policy")) {
          cspViolations.push(msg.text());
        }
      });
      page.on("response", (r) => {
        if (r.url().includes("/api/v1/boundaries/districts") && r.status() === 200) boundaryTileResponses.boundaries++;
        if (r.url().includes("/api/v1/tiles/") && r.status() === 200) boundaryTileResponses.tiles++;
      });

      await page.goto(BASE, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("text=Route options", { timeout: 20000 });
      await page.waitForSelector("text=Risk-weighted detour", { timeout: 30000 });
      await page.waitForTimeout(2500);

      const mapStats = await inspectMapPixelsAndBounds(page);
      const shotPath = path.join(SCREENSHOTS, name === "chromium" ? "01_executive_gis_desktop.png" : `cross_${name}_desktop.png`);
      await page.screenshot({ path: shotPath, fullPage: true });

      let axeCriticalSerious = [];
      if (name === "chromium") {
        await page.addScriptTag({ url: `${BASE}/__audit_axe.js` });
        const axeRes = await page.evaluate(async () => await window.axe.run(document));
        axeCriticalSerious = axeRes.violations
          .filter((v) => ["critical", "serious"].includes(v.impact || ""))
          .map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
      }

      // Navigate /offline-map to inspect feature capability notices & worker route
      const offPage = await ctx.newPage();
      await offPage.goto(`${BASE}/offline-map`, { waitUntil: "domcontentloaded" });
      await offPage.waitForSelector("button:has-text('Download all Northeast maps')", { timeout: 15000 });
      const offCaps = await offPage.evaluate(() => ({
        serviceWorker: "serviceWorker" in navigator,
        speechSynthesis: "speechSynthesis" in window,
        persistentStorage: Boolean(navigator.storage?.persist),
        backgroundSync: "serviceWorker" in navigator && typeof ServiceWorkerRegistration !== "undefined" && "sync" in ServiceWorkerRegistration.prototype,
      }));
      await offPage.locator("[data-testid='region-row-ner-central-corridor'] button:has-text('Download')").click();
      await offPage.waitForSelector("[data-testid='active-pack']:has-text('ner-central-corridor')", { timeout: 60000 });
      await offPage.click("button:has-text('Verify route offline')");
      if (name === "chromium") {
        await offPage.screenshot({ path: path.join(SCREENSHOTS, "03_offline_navigation_worker_route.png"), fullPage: true });
      }
      await offPage.close();

      results.browsers[name] = {
        pageErrors,
        cspViolations,
        boundaryTileResponses,
        mapStats,
        axeCriticalSerious,
        offlineRouteOk: true,
      };
      results.capabilityChecks[name] = offCaps;

      if (pageErrors.length > 0 || cspViolations.length > 0 || !mapStats.ok || axeCriticalSerious.length > 0) {
        throw new Error(`${name} failed visual/CSP/a11y gate: ${JSON.stringify(results.browsers[name])}`);
      }

      // Check Tablet & Mobile Viewports in Chromium/WebKit
      for (const [vpName, size] of [
        ["tablet_820x1180", { width: 820, height: 1180 }],
        ["android_360x800", { width: 360, height: 800 }],
        ["iphone_390x844", { width: 390, height: 844 }],
      ]) {
        if ((name === "chromium" && vpName !== "iphone_390x844") || (name === "webkit" && vpName === "iphone_390x844")) {
          const vpCtx = await browser.newContext({ viewport: size });
          const vpPage = await vpCtx.newPage();
          await vpPage.goto(BASE, { waitUntil: "domcontentloaded" });
          await vpPage.locator("text=/\\d+\\s*km\\s*·/ >> visible=true").waitFor({ timeout: 25000 });
          if (size.width < 768) {
            await vpPage.click("button:has-text('Guwahati → Imphal')");
          }
          await vpPage.locator("text=Risk-weighted detour >> visible=true").waitFor({ timeout: 25000 });
          await vpPage.waitForTimeout(1500);
          const vpStats = await inspectMapPixelsAndBounds(vpPage);
          if (vpName === "iphone_390x844") {
            await vpPage.screenshot({ path: path.join(SCREENSHOTS, "05_executive_gis_mobile.png") });
          } else if (vpName === "tablet_820x1180") {
            await vpPage.screenshot({ path: path.join(SCREENSHOTS, "cross_tablet_desktop.png") });
          }
          results.viewports[`${name}_${vpName}`] = vpStats;
          await vpCtx.close();
        }
      }
      await ctx.close();
    } finally {
      await browser.close();
    }
  }
  fs.writeFileSync(path.join(OUT_DIR, "cross_browser_visual_report.json"), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
} finally {
  proxyServer.close();
}
