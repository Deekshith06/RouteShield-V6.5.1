# V4 Functional Preservation & Non-Regression Report

**Hallmark Baseline Fingerprint:** `.hallmark/before.json` (`12 FAIL`, `4 REFLEX`, `15 WARN`, `2` links, `1` form field, `117` handlers, `5` test hooks).
**Hallmark Final Verification (`sloplint --scope app --kept`):** `0 FAIL`, `0 REFLEX` (`kept: links 2/2, fields 1/1, handlers 115/117 (2 dropped on record), test hooks 5/5`).

## Intentional Handler Replacements Recorded on Stamp
1. `setSidebarCollapsed`: Removed because V4 eliminated the rejected 240px permanent desktop sidebar in favor of the 48px horizontal top instrument bar (`AppShell.tsx`).
2. `setMobileSheetExpanded`: Replaced by the 3-state `setMobileSheetState` (`collapsed` | `half` | `expanded` | `dismissed`) mobile bottom sheet controller in `MapHomeView.tsx`.

## Preserved Logic & Domain Contracts (Verified)
- **`AppContext.tsx`**: Preserved all 8 navigation routes (`/`, `/directions`, `/offline-map`, `/offline`, `/tracking`, `/satellites`, `/field-report`, `/field`, `/operations`, `/settings`), routing parameters, Web Worker client, GPS controller, offline download subscriptions, and RBAC session lifecycle. Added immediate `/api/v1/status` refresh upon `online` event recovery and multi-pack completion activation (`jobs.filter(completed)`).
- **`db.ts`**: Preserved scoped IndexedDB outbox queue, DPDP Act 2023 isolation, and atomic `replaceId`. Fixed forced-flush concurrency race (`rerunForced`) when signing in immediately after restoring connectivity.
- **`offlineNavigationEngine.ts`**: Preserved `OfflineRoutingClient` API (`loadPack`, `getLoadedIndex`, `computeRoute`, `dispose`) while deferring main-thread graph indexing lazily until `getLoadedIndex()` is actually requested.
- **`backend/ner/main.py`**: Preserved all API contracts and rate limiters while fixing `route()` cache reuse so cached `RouteResponse` entries with expired `valid_until <= datetime.now(UTC)` are evicted and recomputed cleanly.
- **Immutable Scientific & Security Disclosures**: `71,129` directed road edges across 8 NER states, `12` canonical turn restrictions, explicit `SIMULATED` badges, honest `Unavailable` browser GNSS disclosure, uncertified physical phone GNSS RF disclosure, and no guaranteed-safety claims remain intact.
