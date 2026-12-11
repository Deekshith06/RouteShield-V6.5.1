# V4 Previous UI Audit — Rejection Evidence & Structural Root-Cause Analysis

**Baseline inspected:** `feature/unslop-classic-premium` @ commit `bf2fe53`
**Archived screenshots:** [`artifacts/v4-design/before/`](../artifacts/v4-design/before/) (17 screenshots, `01_desktop_light_map_search.png` – `17_desktop_route_comparison.png`)
**Hallmark baseline scan:** [`artifacts/v4-design/hallmark_before.json`](../artifacts/v4-design/hallmark_before.json) (`12 FAIL`, `4 REFLEX`, `15 WARN`, `117` tracked handlers, `5` test hooks)

## 1. Visual Inspection Summary of the Rejected UI

Inspection of the actual rendered screenshots under `artifacts/v4-design/before/` confirms why the V3 Unslop pass failed to produce a fundamentally distinct product:

1. **Permanent `240px` Dark Left Sidebar Template (`01`, `04`, `06`, `08`, `09`, `10`, `14`)**
   - Every desktop view is dominated by an identical `#12161C` vertical sidebar containing 8 stacked nav links (`Map`, `Directions`, `Offline maps`, `Live tracking`, `Satellite status`, `Reports`, `Operations`, `Settings`) and a bottom disclaimer block.
   - Because the sidebar + header bar + left drawer eat ~540px horizontally, the actual Northeast India cartographic map in `01_desktop_light_map_search.png` is squeezed into roughly half of the viewport width.
2. **Repetitive `rounded-xl` SaaS Boxes Across Non-Map Pages (`04`, `06`, `08`, `09`, `10`, `14`)**
   - `10_desktop_operations.png`: Two floating white rounded boxes (`Network telemetry summary` and `Geofence alerts`) sitting in blank canvas space, with 8 pill tabs above them.
   - `06_desktop_live_tracking.png`: Two rounded boxes (`My location & track recorder` and `Recording controls`) with oversized padded containers and sparse operational density.
   - `08_desktop_satellites_imported.png`: Two adjacent boxes (`Sky plot` and `Browser & native measurement details`) instead of a crisp field instrument layout.
   - `04_desktop_offline_manager.png`: Stacked boxed status tiles inside a boxed readiness container above boxed region rows.
   - `14_desktop_settings.png`: Stacked white cards (`Appearance`, `Offline storage`, `Tracking`, `Synchronization`, `Operator account`, `About`).
3. **Top Chrome Clutter**
   - A full-width bar containing a rectangular search input alongside multiple rounded status pills (`Online`, `No fix`/`±8m`, `Offline ready`, segmented theme pills, and `?` button) duplicates status already visible on-map and breaks spatial immersion.
4. **Vector Map Canvas Visual Flatness (`01`, `11`)**
   - Roads look like faint hairline wires on bare grey/white background with little elevation/hydrology/forest contrast and no clear road hierarchy casing between primary National Highways (`NH-27`, `NH-29`, `NH-2`), state roads, and tracks.
5. **Mechanical Gate Findings (`sloplint --before`)**
   - **12 Floor Failures:** `10a` (`transition-[width]`), `19` (`Elevated` buzzword & em/en-dash typography), `48` (raw hex classes like `bg-[#00A896]`, `bg-[#2F5D8A]`, `border-[#2F5D8A]`, `styles.css` hardcoded colors), `63` (template punctuation).
   - **4 Reflex Findings:** `24b` off-scale spacing tokens in `styles.css`.

## 2. Structural Verdict for V4 Reconstruction

Cosmetic token tweaks cannot rescue a sidebar + card-grid skeleton. V4 completely eliminates:
- The permanent 240px left sidebar on desktop.
- The topbar badge cluster clutter.
- The stacked card-in-card SaaS layout across Offline Maps, Tracking, Satellites, Reports, Operations, and Settings.

Replaced by:
- **Concept A (Desktop Cartographic Atlas):** Slim 48px horizontal top navigation bar + full-viewport interactive map + floating omnibox & collapsible route/place sheet + integrated edge controls.
- **Concept B (Operations & Instrument Workbench patterns):** Tabular hairline workspace splits, sticky dispatch queues, filter bars, and instrument panels (no repetitive SaaS cards) for Operations, Tracking, Satellites, Offline Maps, and Reports.
- **Concept C (Mobile Field Navigation App):** True mobile map-first shell with compact floating search pill, large touch-friendly map buttons, expandable draggable/tappable bottom sheet, and 5-item bottom navigation (`Map`, `Offline`, `Track`, `Report`, `More`).
