# RouteShield NER — Classic Premium Product Design & UI Audit (`v2.1.0`)

**Branch:** `feature/classic-premium-navigation`  
**Preserved Frozen Baseline:** `f6f14fc0e7d803609b773db50d1aed9c544cae46` (`dev/public-release`), original baseline `bcd35d6`  
**Methodology Attribution:** Layout and anti-slop redline review follows *unslop* (CC BY 4.0) by Damir Sokolovsky (`@heydamir`, `https://heydamir.design/unslop`), paired with WCAG 2.2 AA accessibility auditing (`axe-core`).

---

## 1. Visual Direction & Anti-AI Restraint

RouteShield NER operates as a **map-first regional corridor navigation and field reporting tool**, rather than a promotional landing page or glowing dark-tech dashboard:

- **Typography & Numeric Legibility:** Self-hosted `Inter` (`@fontsource/inter`, Latin `400`/`500`/`600`/`700` bundled offline — zero external Google Fonts CDN calls) with `tabular-nums` on every distance, ETA, accuracy, byte counter, satellite C/N0, and elevation metric.
- **Controlled Dual-Theme Token Architecture ([`frontend/src/styles.css`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/styles.css), [`ThemeProvider.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/theme/ThemeProvider.tsx)):**
  - **Light Theme (Default):** Background `#F8FAFC`, Surface `#FFFFFF`, Sidebar `#0F172A`, Primary `#2F5D8A`, Secondary `#1E3A5F`, Location Selected `#00A896`, Route Primary `#028090`, Text `#0F172A` / `#475569`, Borders `#E2E8F0`.
  - **Charcoal Dark Theme (Zero Purple/Neon Tint):** Background `#101318`, Surface `#191D24`, Sidebar `#12161C`, Primary `#547DA6`, Secondary `#29384A`, Location Selected `#00A896`, Route Primary `#2BB3B1`, Text `#F1F5F9` / `#A1A1AA`, Borders `#2C333D`.
  - **System Preference + No-Flash CSP Compliance:** `initThemeSynchronously()` executes inside [`main.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/main.tsx) prior to React mount without inline scripts (preserving strict Caddy `script-src 'self' 'wasm-unsafe-eval'` CSP). Switching between `Light`, `Dark`, and `System` never interrupts active routes, tracking sessions, or offline map downloads.
- **Cartographic Restraint ([`MapCanvas.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/MapCanvas.tsx)):** Vector base roads stay muted slate (`#64748B` light / `#7D899B` dark at subtle opacity) so active `#028090` / `#2BB3B1` route geometry, origin/destination markers, and road closures lead immediately.

---

## 2. Systematic *unslop* 9-Pass Verification

1. **Product Direction & Copy:** Replaced marketing jargon and internal jargon across end-user views with direct navigation language (`Map`, `Directions`, `Offline maps`, `Live tracking`, `Satellite status`, `Reports`, `Operations`, `Settings`), reserving ML validation and incident moderation for `Operations`.
2. **Spacing & Rhythm:** Enforced consistent `4 px` scale padding, `16 px` card padding, clean hairline borders (`1 px solid var(--border)`), and zero uneven margins across mobile (`360x800`, `390x844`), tablet (`820x1180`), and desktop (`1440x900`).
3. **Color & Surface Discipline:** Removed heavy drop shadows, neon/glow accents, animated gradient backgrounds, and synthetic radar sweep animations.
4. **Icons & Badges:** Standardized `lucide-react` stroke weights (`1.5`), eliminated decorative emoji from status labels, and applied plain status tags (`Online`, `Offline`, `Offline ready`, `Current location`, `Synced`).
5. **Layout Geometry:** Full-bleed desktop map (`h-[100dvh]`) with collapsible `380 px` route drawer + collapsible `220 px` navy sidebar; mobile map renders a concise collapsible bottom sheet above a 5-item tab bar (`Map`, `Offline`, `Track`, `Report`, `More`).
6. **Honest Empty & Offline States:**
   - **Browser Satellites:** Never fabricates PRNs/azimuths/elevations when `navigator.geolocation` omits raw GNSS observables; cleanly renders an empty sky plot and explains Android Companion JSON import (`Satellites: Unavailable`).
   - **Live Telemetry vs. Simulation:** Separates authenticated `registered_devices` telemetry from WebSocket demonstration convoys (`SIMULATED`).
   - **Camera Snap-to-Fix:** Remains explicitly disabled (`NO_UNVERIFIED_NER_STREETVIEW_DATASET`).
7. **Layout Shift & Transitions:** Removed CSS width/height property transitions; navigation highlights and state panels switch immediately without animation jitter.
8. **Accessibility (`axe-core` WCAG 2.2 AA):** Resolved active routing mode contrast (`ring-1` + `--text-primary` giving >15:1 in Light & Dark) and aligned button accessible names with visible labels (`Hide panel` / `Directions`). Both Light and Dark themes achieve **`0` critical and `0` serious `axe-core` violations**.

---

## 3. Verified Implementation & Evidence Summary

| Check | Result | Artifact / Scope |
|---|---|---|
| **Frontend Unit & Regression Tests** | **`27 / 27` passed** across `7` suites (`vitest run`) | Includes `4` new classic UI / resumable offline HTTP 429+503 recovery / stationary GPS jitter tests ([`classicPremiumUi.test.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/classicPremiumUi.test.tsx)) |
| **TypeScript & Vite PWA Build** | **`0` errors** (`tsc --noEmit && vite build`) | Self-hosted fonts, `routingWorker`, and `sw.js` precaching (`22` entries) |
| **Backend + PostGIS Full Regression** | **`57 / 57` passed, `0` skipped** (`pytest -W error::DeprecationWarning`) | Verified live `ner_fresh` (`71,129` edges, `12` turn restrictions, multi-worker auth/rate-limit, RBAC) |
| **Cross-Browser Playwright + Accessibility** | **`0` page errors, `0` CSP errors, `0` `axe-core` critical/serious** | Verified Chromium (`Light` & `Dark`), Firefox, WebKit, `820x1180`, `390x844`, `360x800` ([`classic_premium_verification.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/public-release/verification/classic_premium_verification.json), [`cross_browser_visual_report.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/public-release/verification/cross_browser_visual_report.json)) |
| **Static & Dependency Security** | **`0` runtime npm vulns, `0` gitleaks secrets, `0` Semgrep findings** | `npm audit --omit=dev`, `gitleaks`, `semgrep --no-git-ignore --error` (`82` files, `452` rules); `trivy fs` `0` vuln/misconfig outside documented `postgres.Dockerfile` `DS-0002` |
| **Walkthrough Recording** | **`1280x800` H.264 MP4 (`30.76s`, `769` frames)** | [`routeshield_classic_walkthrough.mp4`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/public-release/demo/routeshield_classic_walkthrough.mp4) |

---

## 4. Captured Classic Screenshots (`artifacts/screenshots/classic/`)

`01_desktop_light_map_search.png` (Light map + destination suggestions) · `02_desktop_dark_map_routes.png` (Charcoal Dark map + alternate routes) · `03_desktop_turn_by_turn.png` (Active guidance) · `04_desktop_offline_manager.png` (Package catalog) · `05_desktop_offline_readiness.png` (`ner-central-corridor` 207/207 installed + readiness verified) · `06_desktop_live_tracking.png` (Personal GPS tracking) · `07_desktop_satellites_unavailable.png` (Honest empty sky plot) · `08_desktop_satellites_imported.png` (Imported Android Companion NavIC/GPS/Galileo/GLONASS/BeiDou sky plot) · `09_desktop_field_report.png` (Offline report + authenticated sync) · `10_desktop_operations.png` (Operations telemetry workbench) · `11_mobile_light_map.png` · `12_mobile_dark_map.png` · `13_mobile_field_report.png` · `14_desktop_settings.png`.

---

## 5. Preserved Scientific & Security Boundaries

- **Physical Phone GNSS / NavIC RF Certification:** **`BLOCKED`** (`physical_devices_attached: []`; synthetic companion JSON import and Android 14 emulator tests do not certify live multi-band RF reception on field highways).
- **Container CVE Gate (`CVE-2026-6653`):** Upstream `libxml2` `CRITICAL` finding in `postgres:16-trixie` remains documented under system-owner approval gating in [`docs/RESIDUAL_SECURITY_RISK_REGISTER.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/RESIDUAL_SECURITY_RISK_REGISTER.md).
