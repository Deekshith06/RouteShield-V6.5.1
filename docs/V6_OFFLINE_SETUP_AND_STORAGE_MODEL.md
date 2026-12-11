# V6 Offline Setup Choices, Resumable Downloads & Storage Integrity

## 1. Five User-Facing Setup Choices
[`frontend/src/components/OfflineSetupModal.tsx`](../frontend/src/components/OfflineSetupModal.tsx) exposes explicit, permission-gated setup controls with realistic sizes (~35–48 MB Essential vs +~785 MB Complete AI vs ~45 MB Optional Voice):

1. **Essential offline setup (`maps_essential_services`):** Downloads all 963 corridor tiles, 71,129 directed road edges, 11,267 essential places, official 112/SEOC contacts, 882 OSM junctions, verified imagery manifest, and compact trained classifier (`routeshield-intent-clf-v5.json`).
2. **Complete offline AI setup (`complete_offline_package`):** Adds explicit user-consented download & SHA-256 verification of the fine-tuned Browser Q4 ONNX model (`routeshield-qwen05b-v51-browser-onnx`, `model_q4.onnx`).
3. **Optional Offline Voice Pack (`includeOfflineVoice`):** Opt-in ~45 MB Vosk EN-IN speech recognition opt-in toggle alongside native Web Speech / Android Vosk companion.
4. **Maps only (`maps_only`):** Downloads vector tiles + routing graph without places/AI weights when device storage is severely constrained.
5. **Set up later:** Closes cleanly and preserves online fallback capabilities cleanly.

## 2. Resumable Provisioning & Honest Partial-State Guards
- [`frontend/src/offlineStorage.ts`](../frontend/src/offlineStorage.ts) & [`frontend/src/provisioningCoordinator.ts`](../frontend/src/provisioningCoordinator.ts):
  - Enforces SHA-256 verification on both road graph packs and IndexedDB places bundles (`ner_essential_services`).
  - Failed places downloads preserve verified tiles/graph as `PARTIALLY_READY` (`maps_only`) and never emit false `READY`.
  - Automatically syncs `/api/v1/offline-junctions` and `/api/v1/offline-imagery` alongside offline pack completion.
  - Queued field incident reports remain stored in an isolated IndexedDB database (`ner-field-reports`), unaffected by map pack deletion or repair.
