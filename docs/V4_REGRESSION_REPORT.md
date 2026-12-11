# V4 Complete Regression & Verification Report

## 1. Automated Test Suites
- **Backend (`pytest` against PostGIS `ner_fresh` on `127.0.0.1:55432`):** **`58 passed, 0 failed`** (`57` baseline tests + `1` new regression test `test_route_cache_ignores_expired_valid_until` in `backend/tests/test_audit_fixes.py`).
- **Frontend (`vitest run`):** **`9 test files, 33 tests passed, 0 failed`** (`30` baseline tests + `3` new V4 reconstruction tests in `frontend/src/v4Reconstruction.test.tsx`).
- **TypeScript & Production Bundle (`tsc --noEmit && vite build`):** **`0` errors** (`dist/` built cleanly with `IBM Plex Sans` + `JetBrains Mono` self-hosted fonts and `24` Workbox precache entries).

## 2. Design & Wiring Gates
- **Hallmark (`sloplint.mjs --scope app --kept`):** **`0 FAIL, 0 REFLEX`** (`12` informational `WARN`s); `links 2/2`, `fields 1/1`, `handlers 115/117` (`setSidebarCollapsed` & `setMobileSheetExpanded` intentionally dropped on record), `test hooks 5/5`.
- **Accessibility (`axe-core` WCAG 2.2 AA in Light & Dark):** **`0` critical or serious violations**.
- **Cross-Browser Playwright (Chromium, Firefox, WebKit):** **`0` page errors, `0` CSP violations**, map canvases rendered (`83–91` unique colors, `0px` horizontal overflow).

## 3. Defects Discovered & Remediated During Verification
1. **Stale route cache (`backend/ner/main.py:route` & `backend/tests/test_audit_fixes.py`):** Cached `RouteResponse` ignored expired `valid_until` when `snapshot.revision` remained unchanged. Added `cached.valid_until > datetime.now(UTC)` check + eviction + regression test.
2. **Duplicate search ID (`frontend/src/components/AppShell.tsx`):** Separate mobile/desktop omnibox renders duplicated `#global-place-search`. Unified into one responsive omnibox container.
3. **Forced outbox flush race (`frontend/src/db.ts:flushReports`):** Calling `flushReports(true)` upon login while an unauthenticated background flush was active returned the stale promise. Added `rerunForced` chaining so authenticated flushes execute immediately after in-flight sync finishes.
4. **Multi-pack download activation (`frontend/src/AppContext.tsx`):** `jobs.find(completed)` stopped at the first completed pack when a second pack completed. Switched to `jobs.filter(completed)`.
5. **Tablet `768px` header & legend overlap (`AppShell.tsx`, `MapHomeView.tsx`):** Adjusted responsive nav spacing/wordmark visibility at `md` (`768px`) and gated the bottom-left legend to `lg+`.
6. **False `AbortError` banner on download pause (`OfflineMapManager.tsx`):** Ignored user-initiated `AbortError` when pausing `ner-all`.
7. **Slow online recovery (`AppContext.tsx`):** Triggered immediate `/api/v1/status` fetch on window `online` event.

## 4. Android Companion & Known Boundaries Preserved
- **Android Companion (`android-gnss-companion/`):** Verified `JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home ANDROID_HOME=/opt/homebrew/share/android-commandlinetools gradle lintDebug testDebugUnitTest assembleDebug --console=plain` (`BUILD SUCCESSFUL`, debug APK SHA-256 `793a1184e99de5035198bee2580ac543277183f7518f8711f3749479113557cf`). `adb devices -l` showed no running emulator or physical device during V4 sign-off (no Kotlin/Android files were modified in V4; prior live Android 14 emulator E2E results are preserved in [`docs/FINAL_ANDROID_VERIFICATION.md`](FINAL_ANDROID_VERIFICATION.md)).
- Physical phone GNSS/NavIC RF hardware testing remains unverified outside Android companion JSON imports.
- `CVE-2026-6653` container risk register, strict CSP, DPDP Act 2023 outbox isolation, and non-guarantee hazard disclosures remain unchanged.
