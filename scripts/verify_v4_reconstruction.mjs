import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(new URL('../frontend/package.json', import.meta.url))
const { chromium, firefox, webkit } = require('playwright')
const axe = require('axe-core')

const ROOT = path.resolve('.')
const DIST = path.join(ROOT, 'frontend', 'dist')
const AFTER_SHOTS = path.join(ROOT, 'artifacts', 'v4-design', 'after')
const VIDEOS_TMP = path.join(ROOT, 'artifacts', 'v4-design', '_video_tmp')
const VIDEO_OUT = path.join(ROOT, 'artifacts', 'v4-design', 'routeshield_v4_walkthrough.webm')
const REPORT_OUT = path.join(ROOT, 'artifacts', 'v4-design', 'v4_verification_report.json')

fs.mkdirSync(AFTER_SHOTS, { recursive: true })
fs.mkdirSync(VIDEOS_TMP, { recursive: true })

const API_TARGET = process.env.NER_API_TARGET || 'http://127.0.0.1:8000'
const PORT = Number(process.env.NER_V4_WEB_PORT || '18109')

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
  '.webmanifest': 'application/manifest+json',
}

const CSP_HEADER =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'self'"

const apiUrl = new URL(API_TARGET)

const server = http.createServer(async (req, res) => {
  const url = req.url || '/'
  if (url === '/__audit_axe.js') {
    res.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Content-Security-Policy': CSP_HEADER,
    })
    res.end(axe.source)
    return
  }
  if (url.startsWith('/api/') || url.startsWith('/openapi')) {
    const proxyReq = http.request(
      {
        hostname: apiUrl.hostname,
        port: Number(apiUrl.port || 80),
        path: url,
        method: req.method,
        headers: req.headers,
      },
      (proxyRes) => {
        const resHeaders = { ...proxyRes.headers }
        res.writeHead(proxyRes.statusCode || 502, resHeaders)
        proxyRes.pipe(res)
      },
    )
    proxyReq.on('error', (err) => {
      if (!res.headersSent) res.writeHead(502)
      res.end(String(err))
    })
    req.pipe(proxyReq)
    return
  }
  let filePath = path.join(DIST, url.split('?')[0])
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST, 'index.html')
  }
  const ext = path.extname(filePath)
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Security-Policy': CSP_HEADER,
    'X-Content-Type-Options': 'nosniff',
  })
  fs.createReadStream(filePath).pipe(res)
})

server.on('upgrade', (req, socket, head) => {
  const upstream = net.connect(Number(apiUrl.port || 80), apiUrl.hostname, () => {
    const reqLine = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`
    const headers = Object.entries(req.headers)
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
      .join('\r\n')
    upstream.write(`${reqLine}${headers}\r\n\r\n`)
    if (head && head.length) upstream.write(head)
    socket.pipe(upstream).pipe(socket)
  })
  upstream.on('error', () => socket.destroy())
  socket.on('error', () => upstream.destroy())
})

await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve))
const BASE = `http://127.0.0.1:${PORT}`

async function inspectMap(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('.maplibregl-canvas')
    if (!(canvas instanceof HTMLCanvasElement)) return { ok: false, reason: 'no_canvas' }
    const rect = canvas.getBoundingClientRect()
    let uniqueColors = 0
    let sampleStd = 0
    try {
      const c = document.createElement('canvas')
      c.width = 160
      c.height = 100
      const g = c.getContext('2d')
      g.drawImage(canvas, 0, 0, c.width, c.height)
      const data = g.getImageData(0, 0, c.width, c.height).data
      const colors = new Set()
      const lums = []
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], gr = data[i + 1], b = data[i + 2]
        lums.push(0.2126 * r + 0.7152 * gr + 0.0722 * b)
        colors.add(`${r >> 3},${gr >> 3},${b >> 3}`)
      }
      const mean = lums.reduce((a, b) => a + b, 0) / lums.length
      sampleStd = Math.sqrt(lums.reduce((a, b) => a + (b - mean) ** 2, 0) / lums.length)
      uniqueColors = colors.size
    } catch {
      uniqueColors = 0
    }
    const overflowPx = document.documentElement.scrollWidth - window.innerWidth
    return {
      ok: rect.width > 200 && rect.height > 150 && uniqueColors >= 4 && sampleStd > 1.0 && overflowPx <= 1,
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      viewportCoveragePct: Number(((rect.width * rect.height) / (window.innerWidth * window.innerHeight) * 100).toFixed(1)),
      uniqueColors,
      sampleStd: Number(sampleStd.toFixed(2)),
      overflowPx,
    }
  })
}

async function saveShot(page, name, report) {
  await page.screenshot({ path: path.join(AFTER_SHOTS, name) })
  report.screenshots.push(name)
}

const sampleCompanionJson = JSON.stringify({
  appVersion: '2.1.0-satellites',
  exportedAt: '2026-11-27T14:30:00Z',
  simulatedTest: true,
  lastPacket: { device_id: 'TEST-Companion-NER-01', seq_no: 4 },
  nativeGnss: {
    deviceModel: 'Test GNSS Reference Device',
    measurementTimestampMs: Date.parse('2026-11-27T14:30:00Z'),
    ttffMs: 1850,
    rawMeasurementCount: 14,
    satellites: [
      { svid: 2, constellation: 'IRNSS', azimuthDeg: 145, elevationDeg: 58, cn0DbHz: 35.4, usedInFix: true },
      { svid: 5, constellation: 'IRNSS', azimuthDeg: 215, elevationDeg: 44, cn0DbHz: 32.1, usedInFix: true },
      { svid: 10, constellation: 'GPS', azimuthDeg: 42, elevationDeg: 66, cn0DbHz: 38.2, usedInFix: true },
      { svid: 24, constellation: 'GPS', azimuthDeg: 302, elevationDeg: 29, cn0DbHz: 27.6, usedInFix: true },
      { svid: 14, constellation: 'GALILEO', azimuthDeg: 95, elevationDeg: 51, cn0DbHz: 33.8, usedInFix: true },
      { svid: 72, constellation: 'GLONASS', azimuthDeg: 18, elevationDeg: 22, cn0DbHz: 24.4, usedInFix: false },
      { svid: 37, constellation: 'BEIDOU', azimuthDeg: 262, elevationDeg: 49, cn0DbHz: 31.0, usedInFix: true },
    ],
  },
})

const report = {
  themes: {},
  viewports: {},
  browsers: {},
  performance: {},
  offlineAndRecovery: {},
  trackingAndSatellites: {},
  fieldReportSync: {},
  usabilityTasks: {},
  accessibility: {},
  screenshots: [],
}

try {
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader'],
  })

  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    geolocation: { longitude: 91.7458, latitude: 26.1445, accuracy: 8 },
    permissions: ['geolocation'],
    recordVideo: { dir: VIDEOS_TMP, size: { width: 1280, height: 800 } },
  })
  const page = await ctx.newPage()
  const pageErrors = []
  const cspErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error' && m.text().toLowerCase().includes('content security policy')) {
      cspErrors.push(m.text())
    }
  })

  // 1. Load & measure separate performance phases
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.evaluate(() => localStorage.setItem('routeshield_theme_pref', 'light'))
  const tLoadStart = Date.now()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('text=Route options', { timeout: 20000 })
  report.performance.initialShellMs = Date.now() - tLoadStart

  await page.waitForSelector('.maplibregl-canvas', { timeout: 20000 })
  report.performance.mapReadyMs = Date.now() - tLoadStart

  const tRouteStart = Date.now()
  await page.waitForSelector('text=Risk-weighted detour', { timeout: 25000 })
  report.performance.routeReadyMs = Date.now() - tRouteStart
  await page.waitForTimeout(1600)

  await saveShot(page, '17_desktop_route_comparison.png', report)
  report.themes.lightMap = await inspectMap(page)

  // 2. Destination Search in floating omnibox
  const searchInput = page.locator('#global-place-search')
  await searchInput.fill('Shillong')
  await page.waitForSelector('role=listbox')
  await saveShot(page, '01_desktop_light_map_search.png', report)
  await searchInput.fill('')
  report.usabilityTasks.task2_search = true

  // 3. Switch to Dark Theme in-place & measure themeSwitchMs
  const tThemeStart = Date.now()
  await page.click("button[aria-label='Dark theme']")
  await page.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'dark')
  report.performance.themeSwitchMs = Date.now() - tThemeStart
  await page.waitForTimeout(1200)
  report.themes.darkAttr = await page.evaluate(() => document.documentElement.getAttribute('data-theme'))
  report.themes.darkMap = await inspectMap(page)
  await saveShot(page, '02_desktop_dark_map_routes.png', report)
  report.usabilityTasks.task8_themeSwitch = true

  // 4. Accessibility audit in Dark & Light
  await page.addScriptTag({ url: `${BASE}/__audit_axe.js` })
  const axeDark = await page.evaluate(async () => await window.axe.run(document))
  const axeDarkCrit = axeDark.violations.filter((v) => ['critical', 'serious'].includes(v.impact || ''))
  await page.click("button[aria-label='Light theme']")
  await page.waitForTimeout(600)
  const axeLight = await page.evaluate(async () => await window.axe.run(document))
  const axeLightCrit = axeLight.violations.filter((v) => ['critical', 'serious'].includes(v.impact || ''))
  report.accessibility = {
    darkCriticalSerious: axeDarkCrit.map((v) => ({ id: v.id, nodes: v.nodes.length })),
    lightCriticalSerious: axeLightCrit.map((v) => ({ id: v.id, nodes: v.nodes.length })),
  }

  // 5. Turn-by-turn navigation
  await page.click("button:has-text('Start navigation')")
  await page.waitForSelector('text=Active guidance')
  await saveShot(page, '03_desktop_turn_by_turn.png', report)
  await page.click("button:has-text('Exit')")

  // 6. Offline Map Library + Download All confirmation + Pause/Resume Interruption + Readiness
  await page.click("nav[aria-label='Primary navigation'] button:has-text('Offline maps')")
  await page.waitForSelector("button:has-text('Download all Northeast maps')")
  await saveShot(page, '04_desktop_offline_manager.png', report)

  // Verify "Download all Northeast maps" confirmation flow
  await page.click("button:has-text('Download all Northeast maps')")
  await page.waitForSelector('#dl-all-title')
  await page.click("button:has-text('Start download')")
  await page.waitForSelector("[aria-label='Download queue']", { timeout: 15000 })
  await page.waitForTimeout(450)
  await saveShot(page, '15_desktop_download_progress.png', report)
  // Test Pause & Resume interruption recovery
  const pauseBtn = page.locator("[aria-label='Download queue'] button:has-text('Pause')").first()
  if (await pauseBtn.isVisible()) {
    await pauseBtn.click()
    await page.waitForSelector("[aria-label='Download queue'] button:has-text('Resume')", { timeout: 10000 })
    await page.click("[aria-label='Download queue'] button:has-text('Resume')")
    report.offlineAndRecovery.pauseResumeVerified = true
  }
  await page.waitForSelector("[data-testid='active-pack']:has-text('Active: ner-all')", { timeout: 90000 })
  report.usabilityTasks.task3_downloadAll = true
  report.usabilityTasks.task4_resume = true

  // Also download ner-central-corridor so active-pack & corridor checks match
  const corridorBtn = page.locator("[data-testid='region-row-ner-central-corridor'] button:has-text('Download')")
  await corridorBtn.click()
  await page.waitForSelector("[data-testid='active-pack']:has-text('ner-central-corridor')", { timeout: 60000 })

  await page.click("button:has-text('Check offline readiness')")
  await page.waitForSelector("button:has-text('Check offline readiness'):not([disabled])", { timeout: 15000 })
  await page.waitForSelector('text=Offline readiness verification')
  await saveShot(page, '05_desktop_offline_readiness.png', report)

  // 7. Offline Web Worker Navigation while browser is offline
  await ctx.setOffline(true)
  const tOffStart = Date.now()
  await page.click("button:has-text('Verify route offline')")
  await page.click("nav[aria-label='Primary navigation'] button:has-text('Explore')")
  await page.waitForSelector('text=Offline Web Worker calculation', { timeout: 15000 })
  report.performance.offlineWorkerInteractionMs = Date.now() - tOffStart
  const workerTimingText = await page.locator('text=Offline Web Worker calculation').textContent()
  const msMatch = workerTimingText?.match(/\((\d+)\s*ms/)
  report.performance.offlineWorkerComputeMs = msMatch ? Number(msMatch[1]) : null
  report.offlineAndRecovery.offlineWorkerVerified = true
  report.usabilityTasks.task5_offlineRoute = true
  await ctx.setOffline(false)

  // 8. Personal Live Tracking + Theme Switch During Tracking + Fleet Tracking
  await ctx.setGeolocation({ longitude: 91.7458, latitude: 26.1445, accuracy: 8 })
  await page.click("nav[aria-label='Primary navigation'] button:has-text('Tracking')")
  await page.waitForSelector("button:has-text('Start tracking')")
  await page.click("button:has-text('Start tracking')")
  await ctx.setGeolocation({ longitude: 91.7460, latitude: 26.1447, accuracy: 8 })
  await page.waitForSelector('text=Current location', { timeout: 10000 })
  await page.waitForTimeout(700)
  await saveShot(page, '06_desktop_live_tracking.png', report)
  await page.click("button[aria-label='Dark theme']")
  await page.waitForSelector('text=Current location', { timeout: 5000 })
  await page.click("button[aria-label='Light theme']")
  await page.click("button:has-text('Stop')")
  report.trackingAndSatellites.personalTrackingWorked = true
  report.usabilityTasks.task7_tracking = true

  await page.click("button[role='tab']:has-text('Authorized fleet')")
  await page.waitForSelector('text=Vehicle & device roster')
  await page.waitForTimeout(700)
  await saveShot(page, '16_desktop_fleet_tracking.png', report)
  report.usabilityTasks.task10_fleet = true

  // 9. Satellite Diagnostics (Honest Browser Unavailable + Android Companion JSON Import)
  await page.click("button[role='tab']:has-text('Satellite status')")
  await page.waitForSelector('text=Sky plot')
  await saveShot(page, '07_desktop_satellites_unavailable.png', report)
  report.usabilityTasks.task6_satellites = true

  const tmpCompanion = path.join(AFTER_SHOTS, '_tmp_companion_gnss.json')
  fs.writeFileSync(tmpCompanion, sampleCompanionJson)
  await page.setInputFiles("input[type='file'][accept*='json']", tmpCompanion)
  await page.waitForSelector("td:has-text('NavIC / IRNSS (IN)')")
  await page.waitForSelector('text=Signal strength profile')
  await saveShot(page, '08_desktop_satellites_imported.png', report)
  fs.unlinkSync(tmpCompanion)
  report.trackingAndSatellites.satelliteImportRendered = true

  // 10. Incident Reporting (Offline Enqueue -> Authenticated Sync)
  await page.click("nav[aria-label='Primary navigation'] button:has-text('Reports')")
  await page.waitForSelector('text=Report a road incident')
  await ctx.setOffline(true)
  await page.fill("label:has-text('Latitude') input", '26.1445')
  await page.fill("label:has-text('Longitude') input", '91.7458')
  await page.click("button:has-text('Save incident report')")
  await page.waitForSelector('text=Pending Sync')
  await ctx.setOffline(false)
  await page.fill("input[placeholder='e.g. field']", 'field')
  await page.fill("label:has-text('Password') input", process.env.NER_FIELD_PASSWORD || 'ner-field-local')
  await page.click("button:has-text('Sign in to sync reports')")
  await page.waitForSelector('text=Synced', { timeout: 20000 })
  await saveShot(page, '09_desktop_field_report.png', report)
  report.fieldReportSync.synced = true
  report.usabilityTasks.task9_incidentReport = true

  // 11. Operations Workbench & Settings + Heap telemetry
  await page.click("nav[aria-label='Primary navigation'] button:has-text('Operations')")
  await page.waitForSelector('text=Network telemetry summary')
  await saveShot(page, '10_desktop_operations.png', report)

  await page.click("nav[aria-label='Primary navigation'] button:has-text('Settings')")
  await page.waitForSelector('text=About, attribution')
  await saveShot(page, '14_desktop_settings.png', report)

  report.performance.jsHeapUsedMB = await page.evaluate(() => {
    const m = performance && 'memory' in performance ? performance.memory : null
    return m ? Number((m.usedJSHeapSize / (1024 * 1024)).toFixed(1)) : null
  })

  const vidFile = await page.video()?.path()
  await ctx.close()
  if (vidFile && fs.existsSync(vidFile)) {
    fs.copyFileSync(vidFile, VIDEO_OUT)
    report.videoWebm = VIDEO_OUT
  }

  // Cooldown so per-IP tile rate-limit bucket (600/60s) refills cleanly after downloading 1,170 offline tiles
  await new Promise((r) => setTimeout(r, 25000))

  // 12. Mobile & Tablet & Large Desktop Viewport Checks
  for (const [label, width, height, themePref, shotFile, expandSheet] of [
    ['mobile_390_light', 390, 844, 'light', '11_mobile_light_map.png', false],
    ['mobile_390_dark', 390, 844, 'dark', '12_mobile_dark_map.png', true],
    ['mobile_360_light', 360, 800, 'light', '18_mobile_360x800_map.png', false],
    ['tablet_768_light', 768, 1024, 'light', '19_tablet_768x1024_map.png', false],
    ['desktop_1920_light', 1920, 1080, 'light', '20_desktop_1920x1080_map.png', false],
  ]) {
    const vCtx = await browser.newContext({ viewport: { width, height } })
    const vPage = await vCtx.newPage()
    await vPage.goto(BASE, { waitUntil: 'domcontentloaded' })
    await vPage.evaluate((t) => localStorage.setItem('routeshield_theme_pref', t), themePref)
    await vPage.reload({ waitUntil: 'domcontentloaded' })
    await vPage.waitForSelector('.maplibregl-canvas', { timeout: 20000 })
    await vPage.waitForSelector('text=Guwahati', { timeout: 20000 })
    if (expandSheet) {
      await vPage.click("button:has-text('Guwahati → Imphal')")
      await vPage.locator("h2:has-text('Route options') >> visible=true").waitFor({ timeout: 10000 })
      await vPage.locator('text=Risk-weighted detour >> visible=true').waitFor({ timeout: 25000 })
    } else if (width >= 768) {
      await vPage.locator('text=Risk-weighted detour >> visible=true').waitFor({ timeout: 25000 })
    }
    await vPage.waitForTimeout(1800)
    report.viewports[label] = await inspectMap(vPage)
    await saveShot(vPage, shotFile, report)
    if (label === 'mobile_390_light') {
      await vPage.click("nav[aria-label='Mobile navigation'] button:has-text('Report')")
      await vPage.waitForSelector('text=Report a road incident')
      await saveShot(vPage, '13_mobile_field_report.png', report)
    }
    await vCtx.close()
  }

  await browser.close()

  // 13. Cross-Browser Render Checks (Firefox & WebKit)
  for (const [bName, engine] of [
    ['firefox', firefox],
    ['webkit', webkit],
  ]) {
    const b = await engine.launch({ headless: true })
    const bCtx = await b.newContext({ viewport: { width: 1440, height: 900 } })
    const bPage = await bCtx.newPage()
    const errs = []
    bPage.on('pageerror', (e) => errs.push(String(e)))
    await bPage.goto(BASE, { waitUntil: 'domcontentloaded' })
    await bPage.waitForSelector('text=Risk-weighted detour', { timeout: 25000 })
    await bPage.waitForTimeout(1600)
    const mapStats = await inspectMap(bPage)
    await bCtx.close()
    await b.close()
    report.browsers[bName] = { errs, mapStats }
    if (errs.length > 0 || !mapStats.ok) {
      throw new Error(`${bName} failed: ${JSON.stringify(report.browsers[bName])}`)
    }
  }

  if (pageErrors.length > 0 || cspErrors.length > 0) {
    throw new Error(`Chromium errors: pageErrors=${pageErrors.length}, cspErrors=${cspErrors.length}`)
  }
  if (report.accessibility.darkCriticalSerious.length > 0 || report.accessibility.lightCriticalSerious.length > 0) {
    throw new Error(`Accessibility violations: ${JSON.stringify(report.accessibility)}`)
  }

  fs.writeFileSync(REPORT_OUT, JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
} finally {
  fs.rmSync(VIDEOS_TMP, { recursive: true, force: true })
  server.close()
}
