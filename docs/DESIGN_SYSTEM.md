# RouteShield NER — Design System Specification (`v2.2.0`)

## 1. Semantic CSS Tokens ([`frontend/src/styles.css`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/styles.css))

- **Themes:** Controlled via `document.documentElement.dataset.theme` (`"light"` | `"dark"`) initialized synchronously via `initThemeSynchronously()` in `main.tsx` (CSP-safe: zero inline HTML `<script>`).
- **Palette:** Exact dual-theme Slate Light (`#F8FAFC` / `#FFFFFF` / `#0F172A` / `#2F5D8A` / `#1E3A5F` / `#00A896` / `#028090` / `#0F172A` / `#475569` / `#E2E8F0`) and Charcoal Dark (`#101318` / `#191D24` / `#12161C` / `#547DA6` / `#29384A` / `#00A896` / `#2BB3B1` / `#F1F5F9` / `#A1A1AA` / `#2C333D`), plus subtle surfaces (`--surface-subtle`: `#F1F5F9` / `#202630`) and muted semantic status tags (`--status-safe`, `--status-warning`, `--status-danger`).

## 2. Typography & Spacing Scale (`tokens.md`)

- **Font Families (100% Self-Hosted Offline):** `Inter` (`@fontsource/inter/latin-400|500|600.css`) + `JetBrains Mono` (`@fontsource/jetbrains-mono/latin-400|500.css`).
- **Grid:** Strict `4 px` rhythm (`4`, `8`, `12`, `16`, `20`, `24`, `32`, `56`, `240`, `380`).
- **Nested Radii:** Surfaces/Cards `12 px` (`rounded-xl`), Controls/Inputs/Dropdowns `8 px` (`rounded-lg`), Tags/Map Attribution `6 px` (`rounded-md`).
- **Primitive Components ([`frontend/src/ui.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/ui.tsx)):** `Button` (`primary`, `secondary`, `outline`, `ghost`, `danger`), `Surface`, `StatusTag` (`neutral`, `safe`, `warning`, `danger`, `accent`), `MapBoundary`.
- **Accessibility & Motion:** High-visibility focus ring (`2px solid var(--location-selected)`, `2px` offset); unified `150ms cubic-bezier(0.22, 1, 0.36, 1)` transitions on color, background, border, and subtle press scale (`0.98`).
