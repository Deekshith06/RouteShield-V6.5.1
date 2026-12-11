# RouteShield NER — Updated User & Operator Guide (`v2.2.0`)

See also [`docs/USER_MANUAL.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/USER_MANUAL.md).

## Quick Workflow Guide

1. **Plan a Corridor Route (`/` or `/directions`):** Choose Starting Point and Destination (via selectors, hub markers, or top `#global-place-search` bar), compare **Fastest**, **Shortest**, and **Risk-informed** modes (expand *Advanced routing & monsoon options* for emergency/commodity/truck limits), and click **Start navigation** for maneuver-by-maneuver turn guidance.
2. **Switch Appearance Without Interrupting Work:** Use **Light**, **Dark**, or **System** in the header (or under **Settings**) at any time, online or offline; active routes, downloads, GPS tracks, and pending incident drafts are preserved intact.
3. **Prepare Offline Maps (`/offline-map`):** Tap **Download all Northeast maps** (or download individual states / `ner-central-corridor`). Pause, resume, or cancel active queue items at any time, run **Check offline readiness**, and click **Verify route offline** to confirm zero-network Web Worker routing.
4. **Live Tracking & Native Satellite Diagnostics (`/tracking`, `/satellites`):** Start, pause, resume, or stop personal GPS recording (`browser_geolocation`), enable *Battery-aware cadence*, inspect filtered vs. raw fixes, export `GPX`/`JSON`, or open **Satellite status** to import genuine multi-constellation JSON telemetry exported from the Android GNSS Companion app (`2.1.0-satellites`).
5. **Submit Road Incidents (`/field-report` / `Reports`):** Follow the 3-step workflow (`1. Incident type, severity & passability`, `2. Location` via GPS or pin tap, `3. Optional photograph & notes`). Sign in under the account panel to sync account-scoped IndexedDB drafts cleanly when connectivity returns.
6. **Operations (`Operations`) & Limitations:** Use `Operations` for telemetry, simulated vs. live fleet inspection, district accessibility, emergency commodity triage, ML evaluation evidence, and operator incident verification. Refer to [`docs/KNOWN_LIMITATIONS.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/KNOWN_LIMITATIONS.md) for physical GNSS (`BLOCKED`) and container security (`CVE-2026-6653`) release disclosures.
