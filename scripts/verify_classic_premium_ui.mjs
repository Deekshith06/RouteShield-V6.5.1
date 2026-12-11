import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(new URL('../frontend/package.json', import.meta.url))
const { chromium, firefox, webkit } = require('playwright')
const axe = require('axe-core')

const ROOT = path.resolve('.')
const DIST = path.join(ROOT, 'frontend', 'dist')
const SHOTS = path.join(ROOT, 'artifacts', 'screenshots', 'classic')
const AFTER_SHOTS = path.join(ROOT, 'artifacts', 'unslop', 'after')
const VIDEOS = path.join(ROOT, 'artifacts', 'videos_classic')
const DEMO_OUT = path.join(ROOT, 'artifacts', 'public-release', 'demo')
const VERIFY_OUT = path.join(ROOT, 'artifacts', 'public-release', 'verification')

fs.mkdirSync(SHOTS, { recursive: true })
fs.mkdirSync(AFTER_SHOTS, { recursive: true })
fs.mkdirSync(VIDEOS, { recursive: true })
fs.mkdirSync(DEMO_OUT, { recursive: true })
fs.mkdirSync(VERIFY_OUT, { recursive: true })

async function saveShot(page, name, report) {
  await page.screenshot({ path: path.join(SHOTS, name) })
  await page.screenshot({ path: path.join(AFTER_SHOTS, name) })
  report.screenshots.push(name)
}

const API_TARGET = process.env.NER_API_TARGET || 'http://127.0.0.1:18080'
const PORT = Number(process.env.NER_CLASSIC_WEB_PORT || '18105')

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
    const chunks = []
    for await (const ch of req) chunks.push(ch)
    const headers = { ...req.headers }
    delete headers['host']
    const upstream = await fetch(`${API_TARGET}${url}`, {
      method: req.method,
      headers,
      body: ['GET', 'HEAD'].includes(req.method || 'GET') ? undefined : Buffer.concat(chunks),
    })
    const resHeaders = Object.fromEntries(upstream.headers.entries())
    delete resHeaders['content-encoding']
    delete resHeaders['content-length']
    delete resHeaders['transfer-encoding']
    const payload = Buffer.from(await upstream.arrayBuffer())
    resHeaders['content-length'] = String(payload.length)
    res.writeHead(upstream.status, resHeaders)
    res.end(payload)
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
      uniqueColors,
      sampleStd: Number(sampleStd.toFixed(2)),
      overflowPx,
    }
  })
}

const report = {
  themes: {},
  browsers: {},
  performance: {},
  offlineAndRecovery: {},
  trackingAndSatellites: {},
  fieldReportSync: {},
  accessibility: {},
  screenshots: [],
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

try {
  // 1. Primary Walkthrough Video + Full Screen Capture in Chromium
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader'],
  })
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    geolocation: { longitude: 91.7458, latitude: 26.1445, accuracy: 8 },
    permissions: ['geolocation'],
    recordVideo: { dir: VIDEOS, size: { width: 1280, height: 800 } },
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

  // Step A: Light theme home screen + destination search + route comparison + timings
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.evaluate(() => localStorage.setItem('routeshield_theme_pref', 'light'))
  const tLoadStart = Date.now()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('text=Route options', { timeout: 20000 })
  report.performance.initialLoadMs = Date.now() - tLoadStart
  const tRouteStart = Date.now()
  await page.waitForSelector('text=Risk-weighted detour', { timeout: 25000 })
  report.performance.routeReadyMs = Date.now() - tRouteStart
  await page.waitForTimeout(2000)

  await saveShot(page, '17_desktop_route_comparison.png', report)

  const searchInput = page.locator('#global-place-search')
  await searchInput.fill('Shillong')
  await page.waitForSelector('role=listbox')
  await saveShot(page, '01_desktop_light_map_search.png', report)
  await searchInput.fill('')

  report.themes.lightMap = await inspectMap(page)

  // Step B: Switch to Dark theme in-place (verifies zero camera/route reset + timing!)
  const tThemeStart = Date.now()
  await page.click("button[aria-label='Dark theme']")
  await page.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'dark')
  report.performance.themeSwitchMs = Date.now() - tThemeStart
  await page.waitForTimeout(1500)
  const darkThemeAttr = await page.evaluate(() => document.documentElement.getAttribute('data-theme'))
  report.themes.darkAttr = darkThemeAttr
  report.themes.darkMap = await inspectMap(page)
  await saveShot(page, '02_desktop_dark_map_routes.png', report)

  // Axe accessibility check in dark & light themes
  await page.addScriptTag({ url: `${BASE}/__audit_axe.js` })
  const axeDark = await page.evaluate(async () => await window.axe.run(document))
  const axeDarkCrit = axeDark.violations.filter((v) => ['critical', 'serious'].includes(v.impact || ''))
  await page.click("button[aria-label='Light theme']")
  await page.waitForTimeout(700)
  const axeLight = await page.evaluate(async () => await window.axe.run(document))
  const axeLightCrit = axeLight.violations.filter((v) => ['critical', 'serious'].includes(v.impact || ''))
  report.accessibility = {
    darkCriticalSerious: axeDarkCrit.map((v) => v.id),
    lightCriticalSerious: axeLightCrit.map((v) => v.id),
  }

  // Step C: Turn-by-Turn Start Navigation
  await page.click("button:has-text('Start navigation')")
  await page.waitForSelector('text=Active guidance')
  await saveShot(page, '03_desktop_turn_by_turn.png', report)
  await page.click("button:has-text('Exit')")

  // Step D: Offline Maps Manager + Progress Capture + Corridor Pack + Offline Readiness
  await page.click("aside nav button:has-text('Offline maps')")
  await page.waitForSelector("button:has-text('Download all Northeast maps')")
  await saveShot(page, '04_desktop_offline_manager.png', report)

  const rowBtn = page.locator("[data-testid='region-row-ner-central-corridor'] button:has-text('Download')")
  await rowBtn.click()
  await page.waitForSelector("[aria-label='Download queue']", { timeout: 10000 })
  await page.waitForTimeout(400)
  await saveShot(page, '15_desktop_download_progress.png', report)
  await page.waitForSelector("[data-testid='active-pack']:has-text('ner-central-corridor')", { timeout: 60000 })
  await page.click("button:has-text('Check offline readiness')")
  await page.waitForSelector('text=Offline readiness verification')
  await saveShot(page, '05_desktop_offline_readiness.png', report)

  // Offline routing verification while browser offline!
  await ctx.setOffline(true)
  const tOffStart = Date.now()
  await page.click("button:has-text('Verify route offline')")
  await page.click("aside nav button:has-text('Map')")
  await page.waitForSelector('text=Offline Web Worker calculation', { timeout: 15000 })
  report.performance.offlineWorkerRouteMs = Date.now() - tOffStart
  report.offlineAndRecovery.offlineWorkerVerified = true
  await ctx.setOffline(false)

  // Step E: Live Tracking + Theme Switch During Tracking + Fleet Separation
  await ctx.setGeolocation({ longitude: 91.7458, latitude: 26.1445, accuracy: 8 })
  await page.click("aside nav button:has-text('Live tracking')")
  await page.waitForSelector("button:has-text('Start tracking')")
  await page.click("button:has-text('Start tracking')")
  await ctx.setGeolocation({ longitude: 91.7460, latitude: 26.1447, accuracy: 8 })
  await page.waitForSelector('text=Current location', { timeout: 10000 })
  await page.waitForTimeout(800)
  await saveShot(page, '06_desktop_live_tracking.png', report)
  // Verify theme toggle mid-tracking retains watch state cleanly
  await page.click("button[aria-label='Dark theme']")
  await page.waitForSelector('text=Current location', { timeout: 5000 })
  await page.click("button[aria-label='Light theme']")
  await page.click("button:has-text('Stop')")
  report.trackingAndSatellites.personalTrackingWorked = true

  await page.click("button[role='tab']:has-text('Authorized fleet')")
  await page.waitForSelector('text=Vehicle & device roster')
  await saveShot(page, '16_desktop_fleet_tracking.png', report)

  // Step F: Satellite Diagnostics (Empty Honest Browser State + Android Companion JSON Import)
  await page.click("aside nav button:has-text('Satellite status')")
  await page.waitForSelector('text=Sky plot')
  await saveShot(page, '07_desktop_satellites_unavailable.png', report)

  const tmpCompanion = path.join(VERIFY_OUT, 'tmp_companion_gnss.json')
  fs.writeFileSync(tmpCompanion, sampleCompanionJson)
  await page.setInputFiles("input[type='file'][accept*='json']", tmpCompanion)
  await page.waitForSelector("td:has-text('NavIC / IRNSS (IN)')")
  await saveShot(page, '08_desktop_satellites_imported.png', report)
  fs.unlinkSync(tmpCompanion)
  report.trackingAndSatellites.satelliteImportRendered = true

  // Step G: Reports -> offline enqueue -> authenticated sync
  await page.click("aside nav button:has-text('Reports')")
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

  // Step H: Operations & Settings + Memory Telemetry
  await page.click("aside nav button:has-text('Operations')")
  await page.waitForSelector('text=Network telemetry summary')
  await saveShot(page, '10_desktop_operations.png', report)

  await page.click("aside nav button:has-text('Settings')")
  await page.waitForSelector('text=About, attribution')
  await saveShot(page, '14_desktop_settings.png', report)

  report.performance.jsHeapUsedMB = await page.evaluate(() => {
    const m = performance && 'memory' in performance ? performance.memory : null
    return m ? Number((m.usedJSHeapSize / (1024 * 1024)).toFixed(1)) : null
  })

  const vidFile = await page.video()?.path()
  await ctx.close()
  if (vidFile && fs.existsSync(vidFile)) {
    const destWebm = path.join(DEMO_OUT, 'routeshield_classic_walkthrough.webm')
    fs.copyFileSync(vidFile, destWebm)
    report.videoWebm = destWebm
  }

  // Step I: Mobile Viewports (Light + Dark + Field Report)
  for (const [label, themePref, file] of [
    ['mobile_light', 'light', '11_mobile_light_map.png'],
    ['mobile_dark', 'dark', '12_mobile_dark_map.png'],
  ]) {
    const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const mPage = await mCtx.newPage()
    await mPage.goto(BASE, { waitUntil: 'domcontentloaded' })
    await mPage.evaluate((t) => localStorage.setItem('routeshield_theme_pref', t), themePref)
    await mPage.reload({ waitUntil: 'domcontentloaded' })
    await mPage.waitForSelector('text=Guwahati → Imphal', { timeout: 20000 })
    await mPage.locator('text=/\\d+\\s*km\\s*·/ >> visible=true').waitFor({ timeout: 20000 })
    await mPage.waitForTimeout(1800)
    if (label === 'mobile_dark') {
      await mPage.click("button:has-text('Guwahati → Imphal')")
      await mPage.locator("h2:has-text('Route options') >> visible=true").waitFor({ timeout: 10000 })
    }
    report.themes[label] = await inspectMap(mPage)
    await saveShot(mPage, file, report)
    if (label === 'mobile_light') {
      await mPage.click("nav[aria-label='Mobile navigation'] button:has-text('Report')")
      await mPage.waitForSelector('text=Report a road incident')
      await saveShot(mPage, '13_mobile_field_report.png', report)
    }
    await mCtx.close()
  }

  await browser.close()

  // Cross-browser check: Firefox & WebKit render & zero page/CSP errors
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
    await bPage.waitForTimeout(1800)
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
    throw new Error(`Accessibility critical/serious violations: ${JSON.stringify(report.accessibility)}`)
  }

  fs.writeFileSync(path.join(VERIFY_OUT, 'classic_premium_verification.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
} finally {
  fs.rmSync(VIDEOS, { recursive: true, force: true })
  server.close()
}
