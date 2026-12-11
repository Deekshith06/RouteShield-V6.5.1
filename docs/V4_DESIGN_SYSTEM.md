# V4 Design System — RouteShield NER: Cartographic Field Instrument

**Design Authority:** Anthropic Frontend Design (product identity & typographic restraint) · Hallmark v2.0.0 (`--scope app` Floor & wiring preservation) · UI/UX Pro Max (Web Map UX & keyboard accessibility) · Unslop (CC BY 4.0 by `@heydamir`, 9-pass refinement).

---

## 1. Visual Identity & Anti-AI Guardrails

- **Product Identity:** **RouteShield — Cartographic Field Instrument** for Northeast India (8 states, `71,129` directed road edges, `12` canonical turn restrictions).
- **Primary Visual Asset:** The live vector road atlas (cased trunk/primary/local highway hierarchy, district boundaries, route casing, hazard markers).
- **Secondary Visual Signature:** Precision GNSS sky plot, C/N0 signal bar profile, and tabular corridor telemetry.
- **Zero-Slop Rules:** No decorative gradients, no glassmorphism blur washes, no neon glows, no purple palettes, no emoji icons, no ALL-CAPS tracked eyebrows, no `transition: all`, no animating `width`/`height`/`top`/`left`, no identical stacked SaaS card grids.

---

## 2. Color & Material Tokens

All colors are declared as CSS custom properties in `frontend/src/styles.css` (`:root` for Light, `[data-theme="dark"]` for Dark) and consumed exclusively through tokens.

### Light Appearance (Daylight Road Atlas)
| Token | Value | Role |
|---|---|---|
| `--background` | `#F8FAFC` | Canvas & map backdrop |
| `--surface` | `#FFFFFF` | Floating panels, top bar, sheets, table surfaces |
| `--surface-subtle` | `#F1F5F9` | Recessed inputs, table headers, instrument wells |
| `--nav-surface` | `#FFFFFF` | Desktop 48px horizontal instrument bar |
| `--text-primary` | `#0F172A` | Primary headings, labels, route figures |
| `--text-secondary` | `#475569` | Secondary copy, distance/ETA meta |
| `--primary` | `#2F5D8A` | Primary CTA buttons, active focus accents |
| `--secondary` | `#1E3A5F` | Secondary emphasized controls & fleet markers |
| `--location-selected` | `#00A896` | User GPS dot, accuracy ring, focus ring |
| `--route-primary` | `#028090` | Active selected route line & active nav underline |
| `--border` | `#E2E8F0` | Quiet 1px structural hairlines |

### Dark Appearance (Night Cockpit / Low-Glare Field Mode)
| Token | Value | Role |
|---|---|---|
| `--background` | `#101318` | Canvas & dark map backdrop |
| `--surface` | `#191D24` | Raised panels, sheets, tables |
| `--surface-subtle` | `#202630` | Input fields, recessed wells |
| `--nav-surface` | `#12161C` | Desktop 48px horizontal instrument bar |
| `--text-primary` | `#F1F5F9` | Primary headings, route instructions |
| `--text-secondary` | `#94A3B8` | Secondary captions & metadata |
| `--primary` | `#547DA6` | Primary link/highlight accent |
| `--primary-btn-bg` | `#2F5D8A` | Primary filled button background (WCAG AA contrast with `#FFFFFF`) |
| `--secondary` | `#29384A` | Secondary action fill |
| `--location-selected` | `#00A896` | GPS fix dot & focus ring |
| `--route-primary` | `#2BB3B1` | High-contrast selected corridor route on dark basemap |
| `--border` | `#2C333D` | 1px dark structural hairlines |

---

## 3. Typography System

- **Interface Typeface:** **IBM Plex Sans** (`@fontsource/ibm-plex-sans`, OFL-1.1, bundled locally for offline + strict CSP `'self'`), weights `400`, `500`, `600`. Chosen for technical cartographic legibility, distinct numeral aperture, and zero reliance on system/AI defaults.
- **Technical Coordinates & GNSS Diagnostics:** **JetBrains Mono** (`@fontsource/jetbrains-mono`, OFL-1.1), used strictly for lat/lon coordinates, GNSS PRN/C/N0 figures, and SHA-256 verification metadata.
- **Numeric Formatting:** `.tabular-nums` (`font-variant-numeric: tabular-nums`) on all distances, ETAs, speeds, byte counts, and elevation/azimuth tables.
- **Type Scale:**
  - Page / Workspace Heading: `20px–22px`, weight `600`, tight `-0.01em`
  - Panel / Section Heading: `15px–16px`, weight `600`
  - Body / Control Label: `13px–14px`, weight `400–500`, sentence case (no ALL-CAPS tracked labels)
  - Meta / Coordinate Readout: `12px`, weight `400–500`
  - Active Turn Distance: `26px`, weight `600`, tabular numerals

---

## 4. Layout & Surface Rules

- **4px Spacing Scale:** All gaps, padding, and heights use multiples of `4px` (`4, 8, 12, 16, 20, 24, 32, 48`).
- **Hairline Structural Splits over Card Grids:** Operations, Offline Library, Tracking, Satellites, Reports, and Settings use full-bleed split panes, compact top summary strips, and `divide-y` hairline lists rather than floating `rounded-xl` boxes inside boxes.
- **Corner Radii:** Controls & inputs `6px–8px`, floating map panels `10px–12px`, small tags `4px`.
- **Motion:** Single easing curve `cubic-bezier(0.22, 1, 0.36, 1)` for color/border/opacity/transform only (`150ms`), with `prefers-reduced-motion: reduce` fallback and `transform: scaleX(...)` for download progress bars (zero layout-property transitions).
