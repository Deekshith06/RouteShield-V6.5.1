# V4 Design Concepts & Reference Board

## 1. Real-World Cartographic & Instrument Reference Board

| Reference | Principles Adopted | Why Adapted (No Proprietary Copying) |
|---|---|---|
| **Apple Maps / Organic Maps** | Map-first edge-to-edge canvas; floating contextual search + route sheet; uncluttered corner map controls (`My location`, `Layers`, `Compass`, `+ / -`) | Eliminates the 240px permanent dark sidebar that previously stole ~540px of horizontal viewport alongside the route drawer |
| **OsmAnd / Organic Maps Offline Library** | Single top action (**Download all Northeast maps**), clear installed/available/updates split, honest storage usage & resume controls without exposing graph internals | Replaces generic white card stacks with a structured map library where non-technical drivers understand coverage immediately |
| **GPSTest** | Polar zenith/horizon GNSS sky plot paired directly with C/N0 signal bars, fix-use badges, constellation separation (NavIC/IRNSS, GPS, Galileo, GLONASS, BeiDou, QZSS), and honest unavailable state | Establishes the secondary visual signature: precision field instrument rather than generic dashboard cards |
| **Printed Road Atlases & ArcGIS** | Cased road hierarchy (trunk highways with dark/light casing over secondary/local roads), crisp state/district boundary hairlines, legible selected route casing vs dashed alternative route | Solves the flat hairline-grey map complaint where highways and selected routes blended together |
| **Transportation Control Systems** | Split-pane operational tables, sticky headers, compact single-strip summary metrics, explicit `SIMULATED` provenance tags | Replaces floating empty SaaS cards on the Operations, Fleet, and Incident Review views |

---

## 2. Three Structurally Distinct Executable Concepts

Rendered previews are archived in `artifacts/v4-design/concepts/`:
- [`concept-a.html`](../artifacts/v4-design/concepts/concept-a.html) ([desktop](../artifacts/v4-design/concepts/concept-a_desktop.png), [mobile](../artifacts/v4-design/concepts/concept-a_mobile.png))
- [`concept-b.html`](../artifacts/v4-design/concepts/concept-b.html) ([desktop](../artifacts/v4-design/concepts/concept-b_desktop.png), [mobile](../artifacts/v4-design/concepts/concept-b_mobile.png))
- [`concept-c.html`](../artifacts/v4-design/concepts/concept-c.html) ([desktop](../artifacts/v4-design/concepts/concept-c_desktop.png), [mobile](../artifacts/v4-design/concepts/concept-c_mobile.png))

### Comparison Matrix

| Criterion | Concept A — Cartographic Atlas | Concept B — Professional Navigation Console | Concept C — Field Navigation Application |
|---|---|---|---|
| **Layout Structure** | 48px horizontal top navigation + full-viewport map + collapsible floating search & directions sheet | Compact top instrument strip + high-density hairline split workspace (table + sky plot + vehicle roster) | Edge-to-edge mobile map + floating search pill + quick mode chips + draggable/expandable bottom sheet + 5-tab bottom bar |
| **Ease of use** | Immediate route planning and map exploration with zero sidebar chrome | Fast scannability for dispatchers reviewing multiple alerts, corridors, and vehicles simultaneously | Single-thumb reachability for drivers and field engineers |
| **Visual distinction** | Breaks completely from the rejected 240px sidebar + header cluster | Eliminates floating SaaS `rounded-xl` card grids in favor of hairline tabular splits | Feels like a native mobile navigator rather than a squished web dashboard |
| **Navigation clarity** | 7 clear top-level sections (`Explore`, `Directions`, `Offline maps`, `Tracking`, `Reports`, `Operations`, `Settings`) | Sub-workspace filter tabs (`Corridor alerts`, `Dispatch fleet`, `Incident review`, `District access`) | 5 concise bottom tabs (`Map`, `Offline`, `Track`, `Report`, `More`) |
| **Map readability** | Map covers >80% of desktop viewport; floating sheet collapses cleanly to a search pill | Focused on tabular telemetry and instrument plots; secondary map/inspector pane | Map occupies ~75–85% of phone screen with sheet collapsed |
| **Accessibility** | Clear keyboard tab order, instant `:focus-visible`, collapsible panel keeps map operable | Sticky table headers, `tabIndex={0}` scroll regions, unambiguous provenance tags | 44–48px touch targets, safe-area bottom inset, keyboard-safe sheet |
| **Responsive behavior** | Desktop-optimized floating panel transitions cleanly when paired with Concept C below `md` | Two-column hairline split collapses cleanly into stacked tabular sections | Purpose-built for `360x800` and `390x844` mobile viewports |
| **Offline usability** | Offline status & loaded region accessible right in the sheet and top status indicator | Explicit verification indicators and `SIMULATED` separation | One-tap offline indicator in the search pill and dedicated `Offline` tab |

---

## 3. Approved V4 Synthesis

- **Desktop Primary Direction:** **Concept A (Cartographic Atlas)** — 48px horizontal navigation rail, edge-to-edge MapLibre canvas, floating contextual omnibox + collapsible directions/place sheet, and edge-anchored map controls.
- **Desktop Operations & Instrument Views:** **Concept B (Professional Navigation Console)** patterns — hairline-divided workbench splits, tabular rosters, compact 1-row instrument strips, and unified sky plot + C/N0 signal workbench for Satellite Diagnostics, Personal/Fleet Tracking, Offline Map Library, Incident Reporting, Operations, and Settings (zero stacked `rounded-xl` SaaS boxes).
- **Mobile Primary Direction:** **Concept C (Field Navigation Application)** — full-screen map, floating search capsule, quick mode chips, bottom-right location/layer triggers, expandable bottom sheet (`collapsed` / `half` / `expanded` + dismiss), and 5-item bottom bar (`Map`, `Offline`, `Track`, `Report`, `More`).
