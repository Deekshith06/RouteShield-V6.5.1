# V6.1 Baseline, Runtime & Process Audit

## Repository & Release Preservation
- **Canonical Workspace:** `/Users/deekshith/Downloads/Chrome/ner-logistics 2`
- **Base V6 Branch & Commit:** `feature/v6-live-journey-intelligence` (`a5f9820`)
- **Base Archive Verified:** `RouteShield_NER_V6_Live_Journey_Intelligence.zip` (SHA-256 `40869a471f37c61891bd39202205293b0b8cf886533749a7c08a95bde2699213`)
- **Corrective Branch Created:** `feature/v6.1-actual-runtime-remediation`

## Host Runtime & Listener Audit
- Audited TCP listeners via `lsof -iTCP -sTCP:LISTEN` and `docker ps -a`: prior to V6.1 verification, no frontend or FastAPI backend process was actively listening on ports `80`, `4173`, `5173`, or `8000`; PostgreSQL test container `routeshield-test-pg` was active on `127.0.0.1:55432` (`ner_fresh` / `ner_test`).
- Reconciled offline essential-service dataset `data/v5/ner_essential_services.json` (`11,267` verified OpenStreetMap records across Northeast India):
  - Medical: `hospital: 880`, `clinic: 3206`, `doctors: 161`, `pharmacy: 447`, `ambulance_station: 0`
  - Vehicle & Fuel: `fuel: 598`, `charging_station: 8`, `car_repair: 91`, `motorcycle_repair: 96`, `tyres: 85`
  - Communication & Safety: `police: 269`, `fire_station: 40`, `telephone: 3`, `emergency_phone: 2`
  - Food, Stay & Utilities: `restaurant: 1191`, `fast_food: 410`, `cafe: 363`, `hotel: 885`, `guest_house: 289`, `hostel: 166`, `motel: 23`, `camp_site: 90`, `toilets: 168`, `drinking_water: 68`, `rest_area: 0`, `bus_station: 509`
- Verified Java / Android toolchain: `/opt/homebrew/opt/openjdk@17` (`17.0.19`) and AVD `~/.android/avd/routeshield_api34.avd` present.
