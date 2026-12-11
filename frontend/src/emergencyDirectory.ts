/**
 * V5 Offline Official Emergency Contact Directory & Location SOS Helper.
 *
 * Strictly uses authoritative MHA / NDMA / Assam-NER SDMA helplines.
 * Never fabricates telephone numbers and explicitly notes cellular coverage requirement
 * (GNSS reception alone cannot transmit calls or SMS).
 */

import type { Position } from "./api";
import type { ValidatedFix } from "./gpsDiagnostics";

export interface EmergencyContactItem {
  id: string;
  label: string;
  number: string;
  type: string;
  authority: string;
  sourceUrl?: string;
}

export interface EmergencyDirectoryBundle {
  version: string;
  disclaimer: string;
  verifiedAt: string;
  national: EmergencyContactItem[];
  states: Record<string, EmergencyContactItem[]>;
}

const EMERGENCY_STORAGE_KEY = "routeshield_emergency_contacts_v1";

export const DEFAULT_VERIFIED_EMERGENCY_DIRECTORY: EmergencyDirectoryBundle = {
  version: "1.0",
  disclaimer:
    "Voice calls, SMS, and dispatch require mobile carrier coverage. GNSS reception alone cannot transmit emergency messages. Tap to open the device dialer intentionally.",
  verifiedAt: "2026-11-27",
  national: [
    {
      id: "erss-112",
      label: "Emergency Response Support System (Police, Fire, Medical)",
      number: "112",
      type: "emergency_unified",
      authority: "Ministry of Home Affairs, Government of India",
    },
    {
      id: "ambulance-108",
      label: "Emergency Medical & Ambulance Service",
      number: "108",
      type: "medical_ambulance",
      authority: "National Health Mission / State Health Services",
    },
    {
      id: "fire-101",
      label: "Fire Service Emergency",
      number: "101",
      type: "fire",
      authority: "Ministry of Home Affairs, Government of India",
    },
    {
      id: "ndma-control",
      label: "NDMA National Control Room",
      number: "011-26701728",
      type: "disaster_authority",
      authority: "National Disaster Management Authority",
    },
  ],
  states: {
    "Arunachal Pradesh": [
      { id: "ap-seoc", label: "Arunachal Pradesh SEOC Toll-Free", number: "1070", type: "seoc", authority: "Arunachal Pradesh SDMA" },
      { id: "ap-ctrl", label: "Arunachal Pradesh SEOC Helpline", number: "+91-9436074396", type: "seoc_mobile", authority: "Arunachal Pradesh SDMA" },
    ],
    Assam: [
      { id: "as-seoc", label: "ASDMA State Emergency Operations Centre", number: "1070", type: "seoc", authority: "ASDMA" },
      { id: "as-deoc", label: "Assam District Emergency Operations Centre", number: "1077", type: "deoc", authority: "ASDMA" },
      { id: "as-ctrl", label: "ASDMA Control Room", number: "0361-2237219", type: "seoc_landline", authority: "ASDMA" },
    ],
    Manipur: [
      { id: "mn-erss", label: "Manipur ERSS Emergency Helpline", number: "112", type: "emergency_unified", authority: "Government of Manipur / MHA" },
      { id: "mn-ctrl", label: "Manipur Relief & Disaster Control Room", number: "0385-2443441", type: "seoc_landline", authority: "NDMA / Government of Manipur" },
    ],
    Meghalaya: [
      { id: "ml-ctrl", label: "Meghalaya SDMA Control Room", number: "0364-2502098", type: "seoc_landline", authority: "Meghalaya SDMA" },
      { id: "ml-deoc", label: "Meghalaya District Emergency Helpline", number: "1077", type: "deoc", authority: "Meghalaya SDMA" },
    ],
    Mizoram: [
      { id: "mz-ctrl", label: "Mizoram DM&R Control Room", number: "0389-2322411", type: "seoc_landline", authority: "Mizoram DM&R" },
    ],
    Nagaland: [
      { id: "nl-seoc", label: "Nagaland SEOC Toll-Free", number: "1070", type: "seoc", authority: "Nagaland SDMA" },
      { id: "nl-ctrl", label: "Nagaland SEOC Landline", number: "0370-2291120", type: "seoc_landline", authority: "Nagaland SDMA" },
    ],
    Sikkim: [
      { id: "sk-erss", label: "Sikkim ERSS Emergency Helpline", number: "112", type: "emergency_unified", authority: "Government of Sikkim / MHA" },
      { id: "sk-deoc", label: "Sikkim District Emergency Helpline", number: "1077", type: "deoc", authority: "Sikkim SDMA" },
    ],
    Tripura: [
      { id: "tr-seoc", label: "Tripura SEOC Toll-Free", number: "1070", type: "seoc", authority: "Tripura SDMA" },
      { id: "tr-deoc", label: "Tripura DEOC Toll-Free", number: "1077", type: "deoc", authority: "Tripura SDMA" },
      { id: "tr-ctrl", label: "Tripura SEOC Landline", number: "0381-2416045", type: "seoc_landline", authority: "Tripura SDMA" },
    ],
  },
};

export function saveEmergencyDirectory(bundle: EmergencyDirectoryBundle): void {
  try {
    localStorage.setItem(EMERGENCY_STORAGE_KEY, JSON.stringify(bundle));
  } catch {
    // Storage restricted
  }
}

export function loadEmergencyDirectory(): EmergencyDirectoryBundle {
  try {
    const raw = localStorage.getItem(EMERGENCY_STORAGE_KEY);
    if (!raw) return DEFAULT_VERIFIED_EMERGENCY_DIRECTORY;
    const parsed = JSON.parse(raw) as EmergencyDirectoryBundle;
    if (Array.isArray(parsed?.national) && parsed.national.length > 0) return parsed;
  } catch {
    // Fallback
  }
  return DEFAULT_VERIFIED_EMERGENCY_DIRECTORY;
}

export function formatEmergencyLocationMessage(
  pos: ValidatedFix | Position | null,
  district?: string | null,
  state?: string | null,
): string {
  if (!pos) {
    return "RouteShield NER Emergency Info: Current GPS position unavailable. Emergency helpline: 112 (India ERSS).";
  }
  const lat = pos.lat.toFixed(6);
  const lon = pos.lon.toFixed(6);
  const acc = "accuracyM" in pos ? `±${Math.round(pos.accuracyM)}m` : "pin accuracy unverified";
  const ts = "timestampMs" in pos ? new Date(pos.timestampMs).toISOString() : "timestamp unavailable";
  const area = [district, state].filter(Boolean).join(", ");
  return `EMERGENCY LOCATION (RouteShield NER): Lat ${lat}, Lon ${lon} (${acc})${area ? ` near ${area}` : ""}. Fix time: ${ts}. Verified national emergency line: 112.`;
}

export function safeTelUri(phoneNumber: string): string {
  const cleaned = phoneNumber.replace(/[^+0-9]/g, "");
  return `tel:${cleaned || "112"}`;
}
