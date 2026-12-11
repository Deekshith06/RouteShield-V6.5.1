# Geographic Landmark Guidance & Safe Manual Confirmation

## Landmark Matching ([`landmarkNavigation.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/landmarkNavigation.ts))
`landmarkNavigation.ts` attaches verified `EssentialPlaceRecord` hints (`fuel`, `hospital`, `police`, `pharmacy`, `hotel`, `bus_station`, `railway_station`, etc.) from the downloaded offline places catalog (`data/v5/ner_essential_services.json`, 11,267 OSM records) to maneuver nodes within bounded corridor proximity.

### Anti-Hallucination & Ambiguity Rules
1. **Explicit Source Anchor:** Every attached `StepLandmarkHint` preserves `sourceRecordId` (e.g., `osm:node/12166714638`), `category`, `subcategory`, and `distanceFromJunctionM`.
2. **Same-Category Ambiguity Suppression:** If multiple identical-category landmarks exist within the immediate junction envelope without clear primary dominance, ambiguous phrasing is suppressed rather than instructing `"turn at the fuel station"` ambiguously.
3. **Advisory Display Only:** `RouteSheet` displays landmark cues strictly as `Advisory: confirm if observed` with a `"Mark passed"` manual action.

## Safety Boundary on Manual Confirmation
- Clicking `"Mark passed"` (`confirmLandmarkPassed(stepId)` in `TurnNavigator`) stamps `manualLandmarkConfirmedAtMs` in operator/passenger state and highlights the next step hint.
- **Strictly Prohibited Side Effect:** `confirmLandmarkPassed` NEVER mutates `currentEdgeIdx`, `sessionState`, `completedStepIds`, or GPS `latestFix`. Only valid continuous position progression advances live maneuvers, preventing unsafe route state advancement if a passenger confirms a landmark mistakenly or while `WAITING_FOR_LOCATION`.
- Tested explicitly in [`v5IntelligentNavigation.test.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/v5IntelligentNavigation.test.tsx#L182-L186).
