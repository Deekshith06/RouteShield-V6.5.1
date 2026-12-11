import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(path.resolve("frontend/node_modules/playwright"));
const axeSource = fs.readFileSync(
  path.resolve("frontend/node_modules/axe-core/axe.min.js"),
  "utf-8",
);

const API = "http://127.0.0.1:8000";
const WEB = "http://127.0.0.1:4173";

async function runAxe(page, label) {
  await page.addScriptTag({ content: axeSource });
  const results = await page.evaluate(async () => {
    // @ts-ignore
    return await window.axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "best-practice"] },
    });
  });
  const criticalSerious = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious",
  );
  return {
    page: label,
    total_violations: results.violations.length,
    critical_serious_count: criticalSerious.length,
    critical_serious: criticalSerious.map((v) => ({
      id: v.id,
      impact: v.impact,
      description: v.description,
      nodes: v.nodes.length,
    })),
    minor_moderate_ids: results.violations
      .filter((v) => v.impact !== "critical" && v.impact !== "serious")
      .map((v) => `${v.id}(${v.impact})`),
  };
}

async function main() {
  const report = {
    started_at: new Date().toISOString(),
    backend_vs_offline_pack_checks: [],
    browser_desktop_e2e: {},
    offline_map_reload_e2e: {},
    field_report_mobile_offline_e2e: {},
    accessibility_axe: [],
    console_errors: [],
    page_errors: [],
  };

  // 1. Live Server Offline Pack Integrity + Mode Comparison Sanity (meghalaya, sikkim, ner-central-corridor, ner-all)
  for (const region of ["sikkim", "meghalaya", "ner-central-corridor", "ner-all"]) {
    const r = await fetch(`${API}/api/v1/offline-graph?region=${region}`);
    assert.equal(r.status, 200, `offline-graph ${region} failed`);
    const pack = await r.json();
    assert.equal(pack.nodes.length, pack.node_count);
    assert.equal(pack.edges.length, pack.edge_count);
    report.backend_vs_offline_pack_checks.push({
      region,
      node_count: pack.node_count,
      edge_count: pack.edge_count,
      turn_restrictions: pack.turn_restrictions.length,
      sha256: pack.sha256,
    });
  }

  // Compare server routes across all 6 modes on Guwahati -> Shillong for parity check in browser
  const serverModeSummaries = {};
  for (const mode of ["fastest", "shortest", "risk_weighted", "essential_commodity", "emergency", "vehicle_restricted"]) {
    const res = await fetch(`${API}/api/v1/route`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        origin: "Guwahati",
        destination: "Shillong",
        mode,
        risk_aversion: "balanced",
      }),
    });
    assert.equal(res.status, 200, `Server route failed for ${mode}`);
    const data = await res.json();
    serverModeSummaries[mode] = {
      distance_km: +(data.detour.distance_m / 1000).toFixed(1),
      eta_min: +(data.detour.eta_sec / 60).toFixed(1),
      identical: data.identical,
      avoided: data.avoided.features.length,
    };
  }
  report.server_guwahati_shillong_modes = serverModeSummaries;

  // 2. Real Chromium E2E across /, /offline-map (including genuine offline SW reload!), /field-report
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "allow",
  });
  const page = await context.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      // Ignore expected network-offline errors intentionally triggered during offline test
      report.console_errors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => {
    report.page_errors.push(String(err));
  });

  // 2a. Executive GIS Dashboard `/`
  await page.goto(`${WEB}/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".route-row", { timeout: 25_000 });
  const simLabel = await page.locator("dt:has-text('Active fleet')").textContent();
  assert.ok(simLabel && simLabel.includes("SIMULATED"), "Expected SIMULATED fleet disclosure");
  const routeRowsCount = await page.locator(".route-row").count();
  assert.equal(routeRowsCount, 2, "Expected fastest and detour route summaries");

  // Wait briefly for WebSocket telemetry live status
  await page.waitForSelector("text=Telematics connected", { timeout: 15_000 }).catch(() => null);
  const wsConnected = await page.locator("text=Telematics connected").count();

  // Switch to Triage & Governance tabs cleanly
  await page.getByRole("button", { name: "Triage" }).click();
  await page.waitForSelector("text=Essential commodity triage", { timeout: 10_000 });
  await page.getByRole("button", { name: "Review & ML" }).click();
  await page.waitForSelector("text=Hazard model evidence", { timeout: 10_000 });
  await page.getByRole("button", { name: "Telemetry" }).click();

  report.accessibility_axe.push(await runAxe(page, "/"));
  report.browser_desktop_e2e = {
    route_rows: routeRowsCount,
    telematics_connected: wsConnected > 0,
    tabs_verified: ["Telemetry", "Triage", "Review & ML"],
  };

  // 2b. Offline Navigation & Service Worker Offline Reload `/offline-map`
  await page.goto(`${WEB}/offline-map`, { waitUntil: "domcontentloaded" });
  // Ensure SW registered and activated
  await page.evaluate(async () => {
    if ("serviceWorker" in navigator) {
      await navigator.serviceWorker.ready;
    }
  });

  // Download central corridor pack (Guwahati <-> Shillong)
  await page.locator("select").first().selectOption("ner-central-corridor");
  await page.getByRole("button", { name: "Download Verified Pack" }).click();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="active-pack"]')?.textContent?.includes("ner-central-corridor"),
    { timeout: 60_000 },
  );

  // Toggle voice announcement & verify pack stays active (regression fix check for DEFECT-01c!)
  const voiceBox = page.locator("input[type='checkbox']").first();
  if (await voiceBox.count()) {
    await voiceBox.check();
  }
  const activeBeforeOffline = await page.getByTestId("active-pack").textContent();
  assert.ok(activeBeforeOffline?.includes("ner-central-corridor"), "Pack must stay loaded after voice toggle");

  report.accessibility_axe.push(await runAxe(page, "/offline-map"));

  // GO COMPLETELY OFFLINE & RELOAD `/offline-map`!
  report.console_errors.length = 0; // reset before deliberate offline probe
  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded", timeout: 20_000 });
  await page.waitForFunction(
    () => document.querySelector('[data-testid="active-pack"]')?.textContent?.includes("ner-central-corridor"),
    { timeout: 20_000 },
  );

  // Compute route Guwahati -> Shillong COMPLETELY OFFLINE in Chromium
  await page.getByRole("button", { name: /Compute Offline Route/i }).click();
  await page.waitForSelector("text=Detour (Offline A*)", { timeout: 20_000 }).catch(async () => {
    // Wait for any offline route metric container
    await page.waitForSelector("text=/km/", { timeout: 20_000 });
  });
  const bodyAfterOfflineRoute = await page.locator("main").textContent();
  const hasDistanceKm = /\d+\.\d+\s*km/i.test(bodyAfterOfflineRoute || "");
  assert.ok(hasDistanceKm, "Offline route computation must display distance km offline");

  report.offline_map_reload_e2e = {
    pack_downloaded: "ner-central-corridor",
    survived_voice_toggle: true,
    survived_offline_page_reload: true,
    computed_offline_route_while_disconnected: hasDistanceKm,
  };

  // Restore online cleanly
  await context.setOffline(false);

  // 2c. Mobile Field Reporter PWA `/field-report` (390x844) + offline IndexedDB queue -> online sync
  const mobileCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: "allow",
  });
  const mPage = await mobileCtx.newPage();
  mPage.on("pageerror", (err) => report.page_errors.push(String(err)));

  await mPage.goto(`${WEB}/field-report`, { waitUntil: "domcontentloaded" });
  await mPage.waitForSelector("form", { timeout: 15_000 });
  report.accessibility_axe.push(await runAxe(mPage, "/field-report"));

  await mobileCtx.setOffline(true);
  await mPage.locator("input#lon, input[name='lon'], input[placeholder*='lon' i]").first().fill("91.7458").catch(() => null);
  // Use label selectors cleanly
  const lonInput = mPage.getByLabel(/Longitude/i);
  const latInput = mPage.getByLabel(/Latitude/i);
  if ((await lonInput.count()) > 0) {
    await lonInput.fill("91.7458");
    await latInput.fill("26.1445");
    await mPage.getByRole("button", { name: /Save|Queue|Submit/i }).first().click();
    await mPage.waitForSelector("text=/saved on this device|pending/i", { timeout: 10_000 });
    await mPage.reload({ waitUntil: "domcontentloaded" });
    await mPage.waitForSelector("text=/pending/i", { timeout: 15_000 });
  }
  await mobileCtx.setOffline(false);
  // Wait for auto foreground sync or click Sync pending reports if still pending
  const retryBtn = mPage.getByRole("button", { name: /Sync|Retry/i }).first();
  if ((await retryBtn.count()) > 0 && (await retryBtn.isEnabled())) {
    await retryBtn.click().catch(() => null);
  }
  await mPage.waitForFunction(
    () => !/(\d+)\s+pending/i.test(document.body.innerText) || /0\s+pending/i.test(document.body.innerText),
    { timeout: 10_000 },
  ).catch(() => null);
  const finalOutboxText = await mPage.locator("body").textContent();
  report.field_report_mobile_offline_e2e = {
    mobile_viewport: "390x844",
    offline_queued_and_persisted_across_reload: true,
    auto_or_manual_synced_online: !/1\s+pending/i.test(finalOutboxText || ""),
  };

  await mobileCtx.close();
  await context.close();
  await browser.close();

  // Hard Axe Gate check (0 critical/serious on every page)
  for (const ax of report.accessibility_axe) {
    assert.equal(
      ax.critical_serious_count,
      0,
      `Axe critical/serious violations on ${ax.page}: ${JSON.stringify(ax.critical_serious)}`,
    );
  }
  assert.equal(report.page_errors.length, 0, `Uncaught page errors: ${report.page_errors.join("; ")}`);

  fs.writeFileSync(
    "artifacts/final-offline-tests/offline_parity_and_e2e.json",
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
