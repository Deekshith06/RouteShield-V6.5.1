import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");
const axe = require("axe-core");

const ROOT = path.resolve(".");
const DIST = path.join(ROOT, "frontend", "dist");
const SCREENSHOTS = path.join(ROOT, "artifacts", "screenshots");
fs.mkdirSync(SCREENSHOTS, { recursive: true });

const API_TARGET = "http://127.0.0.1:18080";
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

const proxyServer = http.createServer(async (req, res) => {
  const url = req.url || "/";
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
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
});

await new Promise((resolve) => proxyServer.listen(18100, "127.0.0.1", resolve));
const BASE = "http://127.0.0.1:18100";

const report = { desktop: {}, offlineNav: {}, fieldReporter: {}, mobile: {} };
const browser = await chromium.launch({ headless: true });

try {
  // 1. Desktop Executive GIS + Route Calculation + Axe A11y Audit
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const consoleErrors = [];
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("text=Route options");
  await page.waitForSelector("text=Risk-weighted detour", { timeout: 25000 });
  await page.screenshot({ path: path.join(SCREENSHOTS, "01_executive_gis_desktop.png"), fullPage: true });

  // Switch tabs (Operations: Commodity allocation & Research evidence)
  await page.click("aside nav button:has-text('Operations')");
  await page.waitForSelector("text=Network telemetry summary", { timeout: 10000 });
  await page.click("button[role='tab']:has-text('Commodity allocation')");
  await page.waitForSelector("text=Essential commodity triage", { timeout: 10000 });
  await page.screenshot({ path: path.join(SCREENSHOTS, "02_executive_triage_tab.png") });
  await page.click("button[role='tab']:has-text('Research evidence')");
  await page.waitForSelector("text=Hazard model & scientific scope", { timeout: 10000 });

  // Inject axe-core & run WCAG audit
  await page.addScriptTag({ content: axe.source });
  const axeRes = await page.evaluate(async () => await window.axe.run(document));
  const criticalOrSerious = axeRes.violations.filter((v) =>
    ["critical", "serious"].includes(v.impact || ""),
  );
  report.desktop = {
    pageErrors: consoleErrors,
    axeViolationsTotal: axeRes.violations.length,
    axeCriticalSerious: criticalOrSerious.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })),
  };
  if (consoleErrors.length > 0 || criticalOrSerious.length > 0) {
    throw new Error(`Desktop gate failed: pageErrors=${consoleErrors.length}, criticalA11y=${JSON.stringify(criticalOrSerious)}`);
  }
  await ctx.close();

  // 2. Offline Navigation Pack Download + Offline Switch + Real Worker Routing
  const offCtx = await browser.newContext({ viewport: { width: 1280, height: 850 } });
  const offPage = await offCtx.newPage();
  const offErrors = [];
  offPage.on("pageerror", (e) => offErrors.push(String(e)));
  offPage.on("response", (r) => {
    if (r.status() >= 400) offErrors.push(`HTTP ${r.status()} ${r.url()}`);
  });
  await offPage.goto(`${BASE}/offline-map`, { waitUntil: "domcontentloaded" });
  await offPage.locator("[data-testid='region-row-ner-central-corridor'] button:has-text('Download')").click();
  try {
    await offPage.waitForSelector("[data-testid='active-pack']:has-text('ner-central-corridor')", { timeout: 60000 });
  } catch (err) {
    console.error("OFFLINE ERROR:", await offPage.locator("[role='alert']").allInnerTexts(), offErrors);
    throw err;
  }

  // Go truly offline and compute an offline route via Web Worker!
  await offCtx.setOffline(true);
  await offPage.click("button:has-text('Verify route offline')");
  await offPage.click("aside nav button:has-text('Map')");
  await offPage.waitForSelector("text=Offline Web Worker calculation", { timeout: 15000 });
  await offPage.click("button:has-text('Start navigation')");
  await offPage.waitForSelector("text=Active guidance", { timeout: 10000 });
  await offPage.screenshot({ path: path.join(SCREENSHOTS, "03_offline_navigation_worker_route.png"), fullPage: true });
  report.offlineNav = {
    packActiveText: "ner-central-corridor",
    localLatencyText: await offPage.locator("text=Active guidance").innerText(),
    turnStepsCount: await offPage.locator("ol li").count(),
  };
  await offCtx.close();

  // 3. Field Reporter Offline Queue + Auth-Protected Sync Recovery + Mobile Viewport
  const mobCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mobPage = await mobCtx.newPage();
  await mobPage.goto(`${BASE}/field-report`, { waitUntil: "domcontentloaded" });
  await mobPage.waitForSelector("text=Report a road incident");
  await mobCtx.setOffline(true);
  await mobPage.locator("main").getByText("Offline", { exact: true }).waitFor({ state: "visible" });
  await mobPage.fill("input[type='number'] >> nth=0", "26.1445");
  await mobPage.fill("input[type='number'] >> nth=1", "91.7458");
  await mobPage.click("button:has-text('Save incident report')");
  await mobPage.waitForSelector("text=Pending Sync");
  await mobPage.screenshot({ path: path.join(SCREENSHOTS, "04_field_reporter_mobile_offline.png"), fullPage: true });

  await mobCtx.setOffline(false);
  await mobPage.locator("main").getByText("Online", { exact: true }).waitFor({ state: "visible" });
  await mobPage.waitForTimeout(400);
  // Sign in as authorized operator so preserved offline report syncs securely (PUBLIC-002 & PUBLIC-014)
  await mobPage.fill("input[placeholder='e.g. field']", "field");
  await mobPage.fill("label:has-text('Password') input", process.env.NER_FIELD_PASSWORD || "ner-field-local");
  await mobPage.click("button:has-text('Sign in to sync reports')");
  await mobPage.waitForSelector("text=Synced", { timeout: 20000 });
  report.fieldReporter = { queuedOffline: true, syncedOnline: true, authenticatedSync: true };
  await mobPage.goto(BASE, { waitUntil: "domcontentloaded" });
  await mobPage.locator("text=Guwahati → Imphal >> visible=true").waitFor({ timeout: 20000 });
  await mobPage.screenshot({ path: path.join(SCREENSHOTS, "05_executive_gis_mobile.png") });
  report.mobile = { testedViewport: "390x844" };
  await mobCtx.close();

  const outDir = path.join(ROOT, "artifacts", "public-release", "verification");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, "playwright_e2e_report.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
  proxyServer.close();
}
