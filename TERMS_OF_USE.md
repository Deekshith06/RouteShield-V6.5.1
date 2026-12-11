# RouteShield NER — Terms of Use

**Effective Date:** 2026-11-27  
**Release Classification:** Public Research & Demonstration Software (Apache-2.0 Source License)

## 1. Research / Demonstration Boundary — Not Life-Safety Certified

RouteShield NER computes hazard indices using a historical calibrated Random Forest model (NASA COOLR 2007–2017 + ERA5 precipitation + Copernicus DEM GLO-30 terrain metrics), real-time weather feeds, and user-submitted field reports.

**Important Safety Notice:**
- RouteShield NER is **not** a certified emergency dispatch system, air/roadworthiness navigation aid, or real-time landslide warning service.
- Hazard scores represent **calibrated relative susceptibility** conditioned on historical sampling assumptions—not guaranteed physical slope stability probabilities.
- Unmonitored/unscored road edges remain risky; operators must follow physical signage, traffic police directives, BRO/NHIDCL closures, and disaster-management authorities in North East India.

## 2. Simulated Telemetry Disclosure

Unless explicitly connected to authenticated and enrolled hardware devices (`source = "android_native_gnss"` or `"live-device"`), convoy positions rendered on the Executive GIS dashboard (`/ws/telematics`) are **synthetic fleet simulation** (`simulated: true`) for demonstration and resilience testing.

## 3. Third-Party Data & API Usage Terms

Use of bundled or connected third-party datasets remains subject to their respective upstream terms (see [`DATA_LICENSES.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/DATA_LICENSES.md) and [`THIRD_PARTY_NOTICES.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/THIRD_PARTY_NOTICES.md)):
- **Open-Meteo API:** Free usage applies strictly to non-commercial / academic / open research workloads (<= 10,000 calls/day). **Commercial deployments must obtain a paid Open-Meteo commercial API plan** or substitute a licensed weather provider.
- **OpenStreetMap / Geofabrik:** Derived databases redistributed publicly must comply with ODbL 1.0 share-alike terms.

## 4. Limitation of Liability

Per Apache-2.0 Sections 7–8, the software and outputs are provided **"AS IS"** without warranty of fitness for any particular emergency or safety-critical purpose.
