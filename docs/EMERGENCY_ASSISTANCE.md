# Emergency Assistance & Verified 112/SEOC Directory

## Architecture & Honest Capabilities
[`EmergencyModal.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/EmergencyModal.tsx) and [`emergencyDirectory.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/emergencyDirectory.ts) provide one-tap `112 SOS` access directly from the top desktop bar and map HUD, functioning completely offline once downloaded or via the built-in verified `DEFAULT_VERIFIED_EMERGENCY_DIRECTORY` backed by [`data/v5/ner_emergency_contacts.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/data/v5/ner_emergency_contacts.json) (`verified_at: 2026-11-27`).

### Verified Official Contacts Included
- **National:** ERSS Unified Emergency (`112`, MHA), Ambulance (`108`, NHM), Fire Service (`101`, MHA), NDMA Disaster Control Room (`011-26701728`), NDRF Disaster Response Helpline (`011-24363260`).
- **8 NER States SEOC/DEOC Lines:**
  - Arunachal Pradesh (`1070`, `+91-9436074396`), Assam (`1070`, `1077`, `0361-2237219`), Manipur (`112`, `0385-2443441`), Meghalaya (`0364-2502098`, `1077`), Mizoram (`0389-2322411`), Nagaland (`1070`, `0370-2291120`), Sikkim (`112`, `1077`), Tripura (`1070`, `1077`, `0381-2416045`).

### Location Share & Telecom Honesty
- **Location SMS Formatter (`formatEmergencyLocationMessage`):** Generates exact WGS84 coordinates, nearest known road/district/state, and timestamp (`"RouteShield NER Emergency Info: Location lat, lon ... Emergency helpline: 112 (India ERSS)"`) or an explicit `"Current GPS position unavailable"` notice when `latestFix` is null.
- **Explicit Physical Constraint:** Discloses cleanly in modal and directory metadata that voice dialing (`tel:`), SMS dispatch, and live calls require cellular coverage; GNSS/NavIC reception alone cannot transmit signals.
- **Reachability-Verified Emergency Facilities:** Lists offline mapped **Hospitals**, **Police**, **Fire**, and **Public/Emergency Telephones** ranked by actual A* road detour reachability (`routeServiceDiscovery.ts`) with one-tap `Route` detour action.
