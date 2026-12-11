# ADR-002: Explicit Gating of Optional Camera Snap-to-Fix Visual Localization

- **Status:** Accepted (Feature Explicitly Gated / Disabled by Default)
- **Phase:** Phase 8 — Optional Camera Snap-to-Fix Evaluation

## Context

Visual place recognition ("Camera Snap-to-Fix") requires matching a live roadside photograph against a densely sampled, lawfully redistributable, georeferenced street-level image database indexed to local road vertices.

## Decision

Camera Snap-to-Fix is **explicitly disabled** (`enabled = false`, code `NO_UNVERIFIED_NER_STREETVIEW_DATASET`) in [`snapToFix.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/snapToFix.ts) until a licensed, verified North Eastern Region roadside imagery corpus exists.

## Alternatives Evaluated

1. **Mapillary / KartaView live crowdsourced APIs:** Require registered OAuth developer tokens and prohibit offline bulk mirroring of geotagged street-level imagery into PWA client bundles.
2. **OpenStreetView-5M:** Global benchmark dataset with sparse rural NER hill-highway coverage; insufficient local vertex density to certify corridor relocalization accuracy across the 8 NER states.
3. **Synthetic/heuristic camera confidence score:** Explicitly rejected as scientific fabrication under engineering honesty standards.

## Consequences

- The offline navigation client exposes clear diagnostic messaging (`NO_UNVERIFIED_NER_STREETVIEW_DATASET`) and refuses mock/stubbed camera snaps (`attemptCameraSnapToFix()` throws deterministically).
- Urban/highway relocalization relies strictly on validated browser geolocation, native Android GNSS (`android-gnss-companion`), HMM Viterbi road map-matching, and manual corridor pin placement.
