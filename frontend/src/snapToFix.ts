/**
 * Offline & Optional Camera Snap-to-Fix Feasibility Gate (Phase 8).
 *
 * Scientific & Legal Verification:
 * - No lawfully licensed, redistributed bulk street-level visual localization database with verified
 *   8-state NER road-node density is bundled for offline PWA distribution (Mapillary/KartaView terms
 *   prohibit unlicensed bulk offline mirroring; OpenStreetView-5M lacks local NER road density).
 * - Therefore visual snap-to-fix remains EXPLICITLY DISABLED (`enabled = false`, status
 *   `NO_UNVERIFIED_NER_STREETVIEW_DATASET`) rather than fabricating visual place-recognition confidence.
 */

export interface SnapToFixAvailability {
  enabled: false;
  reasonCode: "NO_UNVERIFIED_NER_STREETVIEW_DATASET";
  message: string;
}

export function getSnapToFixAvailability(): SnapToFixAvailability {
  return {
    enabled: false,
    reasonCode: "NO_UNVERIFIED_NER_STREETVIEW_DATASET",
    message:
      "Camera Snap-to-Fix is disabled: no validated offline NER street-level reference index is licensed/bundled. Use GPS diagnostics, HMM map matching, or manual corridor pin placement.",
  };
}

export function attemptCameraSnapToFix(_imageData: Uint8Array | null): never {
  throw new Error(getSnapToFixAvailability().message);
}
