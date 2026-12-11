# V4 Design Skill Register & Attribution

This register records every design skill inspected and applied during RouteShield NER V4 Complete Frontend Reconstruction.

| Skill | Author / Maintainer | License | Source / Path | Version / Git Commit | Role in V4 Reconstruction |
|---|---|---|---|---|---|
| **Unslop** | Damir Sokolovsky (`@heydamir`) | CC BY 4.0 (attribution preserved in code & docs) | `~/.gemini/config/skills/unslop-official/skills/unslop` (`https://github.com/heydamir/unslop`) | `620163eedb3529d9cd23a3994ed8d287d06f760d` | 9-pass visual craft refinement, anti-AI tells elimination (`signs.md`), OKLCH semantic tokens (`tokens.md`), restraint, hierarchy, motion restraint (`effects.md`), Playwright screenshot auditing |
| **Frontend Design (Anthropic Official)** | Anthropic (`anthropics/skills`) | Upstream Apache-2.0 (`skills/frontend-design/LICENSE.txt` checked) | `~/.gemini/config/skills/v4-external/anthropic-skills/skills/frontend-design` (`https://github.com/anthropics/skills`) | `e4bb5d9` (plus local repo adaptation at `~/.gemini/config/skills/frontend-design/SKILL.md`) | Two-pass concept differentiation vs uniform SaaS boxes, typographic restraint (no misused monospace, no ALL-CAPS eyebrows), structural novelty |
| **Hallmark** | Together AI (`nutlope/hallmark`) | MIT (`LICENSE` inspected) | `~/.gemini/config/skills/v4-external/hallmark/skills/hallmark` (`https://github.com/nutlope/hallmark`) | `04977e1` | `--scope app` gate discipline, zero Floor violations (tokens over hex literals, explicit transition properties, clean punctuation, accessible focus-visible, zero horizontal overflow), and `--before` / `--kept` automated functional wiring preservation checks via `sloplint.mjs` |
| **UI/UX Pro Max** | NextLevelBuilder (`nextlevelbuilder/ui-ux-pro-max-skill`) | MIT (`LICENSE` inspected) | `~/.gemini/config/skills/v4-external/ui-ux-pro-max` (`https://github.com/nextlevelbuilder/ui-ux-pro-max-skill`) | `11ca2b3` | Local CSV knowledge queries (`search.py`) for Web Map UX (keyboard pan/zoom WCAG 2.1.1 & 2.5.7, sticky nav spacing, marker clustering, GIS map-first + linked layer layout) |

## Attribution Compliance

- **Damir Sokolovsky (`@heydamir`) — Unslop (CC BY 4.0):** Preserved in `docs/V4_DESIGN_SKILL_REGISTER.md`, `docs/V4_DESIGN_SYSTEM.md`, and stylesheet attribution headers.
- External scripts (`sloplint.mjs` and `search.py`) were inspected directly before execution and run strictly offline/locally without network fetches.
