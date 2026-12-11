# RouteShield NER — Complete UI, Regression, Performance & Security Verification Report

## 1. Automated Test & Build Results

| Verification Suite | Outcome | Notes / Scope |
|---|---|---|
| **TypeScript Strict Check + Vite PWA Build** | **PASS (`0` errors)** | `tsc --noEmit && vite build` (`1706` modules, `24` SW precache entries incl. offline `Inter` + `JetBrains Mono`) |
| **Frontend Vitest Unit & Adversarial Suites** | **`30 / 30` passed (`8` files)** | Preserved baseline `23` tests + `classicPremiumUi.test.tsx` (`4`) + `hardcoreAdversarial.test.tsx` (`3`) |
| **Backend + Live PostGIS Suite (`pytest -W error::DeprecationWarning`)** | **`57 / 57` passed (`0` skipped)** | Executed against `ner_fresh` (`71,129` directed edges, `12` turn restrictions); `test_db_schema_and_security.py` updated for `AppContext.tsx` API sites |
| **Cross-Browser Playwright & Accessibility** | **PASS (`0` errors, `0` CSP, `0` critical/serious `axe`)** | Chromium (Light & Dark), Firefox, WebKit; Desktop (`1440x900`), Tablet (`820x1180`), Mobile (`390x844`, `360x800`) |
| **Dependencies & Static Security** | **`0` npm prod vulns, `0` gitleaks, `0` Semgrep findings** | `npm audit --omit=dev`, `gitleaks`, `semgrep --no-git-ignore --error` (`452` rules, `83` files). Container CVE register (`CVE-2026-6653` owner gate) unchanged per [`docs/RESIDUAL_SECURITY_RISK_REGISTER.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/RESIDUAL_SECURITY_RISK_REGISTER.md) |
| **Android Companion (`v2.1.0-satellites`)** | **PASS (`lintDebug`, JUnit, `assembleDebug`, Emulator)** | Physical phone RF reception remains explicitly **`BLOCKED`** |

## 2. Measured Performance Telemetry ([`classic_premium_verification.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/public-release/verification/classic_premium_verification.json))

Measured on headless Chromium (`1440x900`, `SwiftShader` WebGL) against local 2-worker FastAPI + PostGIS:
- **Initial shell load:** `1,166 ms`
- **Live route pair ready:** `4,848 ms`
- **In-place Light -> Dark theme transition:** `652 ms`
- **Offline Web Worker A* route verification (`ner-central-corridor`):** `7,444 ms`
- **Chromium JS Heap used after full end-to-end session:** `189.8 MB`
- **Walkthrough Video (`routeshield_classic_walkthrough.mp4`):** H.264 `1280x800`, `30.76 s`, `769` frames (`1,844,276` bytes)
- **Unslop Transformation Story Video (`routeshield_unslop_story.mp4`):** Generated via official `unslop/scripts/story.mjs` with `unslop by @heydamir` attribution
