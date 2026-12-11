# RouteShield NER — Unslop Design Direction

**Methodology:** *unslop* (CC BY 4.0) by Damir Sokolovsky (`@heydamir`, `https://github.com/heydamir/unslop`, commit `620163eedb3529d9cd23a3994ed8d287d06f760d`)

---

## Five-Line Product Direction (`SKILL.md`)

- **Product.** A disaster-aware navigation and logistics platform that helps drivers, field engineers, and logistics dispatchers travel safely across Northeast India using road topology, calibrated hazard estimates, offline packages, and verified location tools.
- **Character.** Calm, dependable, exact.
- **World.** Printed topographic atlases, mountain survey maps, regional highway control rooms, and calibrated field navigation instruments.
- **Moments.** First, the full-bleed Northeast India vector map where muted secondary highways step back so the teal corridor route and verified hazard conditions read immediately. Second, the static azimuth/elevation polar sky plot when genuine Android GNSS satellite measurements are imported.
- **Signature.** A crisp teal primary route polyline (`#028090` light / `#2BB3B1` charcoal dark) paired with restrained emerald/slate origin–destination markers and tabular `JetBrains Mono` distance/bearing/coordinate telemetry.

---

## Token Mapping (`references/tokens.md` + Section 8 Palette)

| Semantic Role | Light Theme (Default) | Charcoal Dark Theme | Usage Constraint |
|---|---|---|---|
| Background | `#F8FAFC` | `#101318` | Neutral slate / charcoal ground across app shell |
| Surface | `#FFFFFF` | `#191D24` | Elevated panels, sheets, route cards |
| Surface Subtle | `#F1F5F9` | `#202630` | Input fields, summary wells, segmented tracks |
| Sidebar | `#0F172A` | `#12161C` | Persistent left navigation rail |
| Primary Action | `#2F5D8A` | `#547DA6` | Primary CTAs, active nav pill, key actions only |
| Secondary Action | `#1E3A5F` | `#29384A` | Toggled active controls |
| Selected Location | `#00A896` | `#00A896` | Active origin pin and validated GPS marker/ring |
| Primary Route | `#028090` | `#2BB3B1` | Route polyline and active route card accent border |
| Primary Text | `#0F172A` | `#F1F5F9` | Headlines, labels, metrics (>12:1 contrast) |
| Secondary Text | `#475569` | `#A1A1AA` | Metadata, helper text (>=4.5:1 contrast) |
| Hairline Borders | `#E2E8F0` | `#2C333D` | 1 px neutral structural separators (zero neon glows) |
| Type Pair | `Inter` (`400`, `500`, `600`) | `JetBrains Mono` (`400`, `500`) | Offline `@fontsource` bundles only (no external CDN) |
