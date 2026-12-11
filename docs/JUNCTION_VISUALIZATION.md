# Topology-Grounded SVG Junction Diagrams

## Component Design ([`JunctionDiagramSvg.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/JunctionDiagramSvg.tsx))
`JunctionDiagramSvg.tsx` renders an accessible vector diagram (`role="img"`, dynamic `aria-label`) inside [`RouteSheet.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/RouteSheet.tsx) computed strictly from real graph `JunctionGeometry`:

- **`inBearingDeg` & `outBearingDeg`:** Approach vector `(inBearingDeg + 180) % 360 -> center -> outBearingDeg` with directional arrowhead rendered in `--route-primary`.
- **`intersectingBearingsDeg`:** All outgoing topological edges from the junction node extracted in `collectJunctionBranches()` (`turnByTurn.ts`) drawn in muted `--border-strong` stroke.
- **`isRoundabout` & `roundaboutExit`:** Renders an explicit circular ring and numeric exit count ONLY when OSM roundabout topology is verified.
- **`bridge` & `tunnel`:** Renders solid structural deck framing (`bridge`) or dashed portal indicator (`tunnel`) ONLY when explicit boolean OSM attributes are present.

## Zero-Fabrication & Visual Verification
- No rasterized generic arrow PNGs or invented multi-lane sprites are used.
- Tested in [`v5IntelligentNavigation.test.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/v5IntelligentNavigation.test.tsx#L382-L401) for roundabout/bridge rendering and visually confirmed across Light (`02_v5_waiting_for_location_svg_junction.png`, `03_v5_manual_preview_step.png`, `10_v5_active_guidance_with_fix_and_svg.png`) and Dark (`11_v5_dark_mode_guidance.png`) Playwright captures with `0` critical/serious `axe-core` errors.
