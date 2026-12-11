# Multilingual Evaluation & Script Support

## Implemented Coverage ([`multilingual.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/multilingual.ts), [`offlineSearch.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/offlineSearch.ts))
- **Fully Evaluated (Navigation UI + Search + Assistant Templates):**
  - **English (`en`)**
  - **Hindi (`hi`, Devanagari script + Romanized Hinglish):** Word-boundary detection for `najdik / haspatal / dawai / rasta / kitna / agla / mod / petrol pump` plus Devanagari (`\u0900-\u097F`) queries such as `"नजदीकी अस्पताल"`. Critical status messages (`waiting_for_location`, `arrived`, `off_route`, `no_match`, `emergency_notice`) use human-reviewed static Hindi templates rather than unverified runtime translation.
- **Place-Name & Synonym Preservation Supported (`as`, `bn`, `mni`, `ne`):**
  - Proper facility names and official `name:as` / `name:bn` / `name:ne` local tags (`600` records extracted from real OSM PBFs in `data/v5/ner_essential_services.json`) and exact emergency digits (`112`, `108`, `101`, SEOC lines) are preserved byte-for-byte without machine alteration.
  - Synonym normalization supports Bengali/Assamese keywords (`হাসপাতাল`, `ফার্মেসী`, `থানা`, `পাম্প`, `রেস্তোরাঁ`).

## Observed Bug Discovered & Repaired During Playwright Review
- **Defect:** In early Playwright inspection (`07_v5_offline_assistant_queries.png`), English queries containing `"petrol"` (`"Find a petrol station ahead on my route"`) were misclassified as `HI` because `"petrol"` appeared as a standalone substring in `hiMarkers`.
- **Fix & Re-verification:** Replaced substring match with word-boundary Hindi tokens (`/\bpetrol\s+pump\b/`, excluding bare `"petrol"`) in [`multilingual.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/multilingual.ts#L10-L23); re-verified in final screenshot `07` (`EN` badge accurately shown) and Vitest (`detectQueryLanguage("नजदीकी अस्पताल") === "hi"`).
- **Untested Gap Disclosed:** Full conversational sentence fluency in Assamese, Manipuri, Mizo, Khasi, Garo, Ao, or Sikkimese Nepali beyond place-name preservation and search aliases is NOT claimed and remains out of scope for V5 local SLM training.
