/**
 * V5 Fully Offline Geographic Search Engine.
 *
 * Supports text, category, subcategory, coordinate, district, state, typo-tolerant fuzzy matching,
 * multilingual/transliteration synonyms (Hindi / Hinglish / regional), nearby, and near-point queries.
 * Runs 100% locally in browser IndexedDB + inverted/spatial index (zero network or LLM dependency).
 */

import type { EssentialPlaceRecord } from "./landmarkNavigation";
import { geodesicDistanceM } from "./offlineRouter";
import { parseCoordinateQuery } from "./placeSearch";

const PLACES_DB_NAME = "routeshield_offline_places_v2";
const PLACES_DB_VERSION = 1;
const PLACES_STORE = "essential_places_bundles";

export interface StoredEssentialPlacesBundle {
  region: string;
  version: string;
  sha256: string;
  count: number;
  downloadedAt: string;
  places: EssentialPlaceRecord[];
}

export interface PlaceSearchQueryOptions {
  category?: EssentialPlaceRecord["category"];
  subcategory?: string;
  subcategories?: string[];
  near?: { lon: number; lat: number };
  maxRadiusM?: number;
  state?: string;
  district?: string;
  limit?: number;
}

export interface RankedPlaceResult {
  place: EssentialPlaceRecord;
  score: number;
  distanceM: number | null;
  matchReason: string;
}

// Reviewed transliteration & strict category-isolated domain ontology (never mixes EV charging/fuel, hotel/restaurant, police/hospital)
export const SYNONYM_MAP: Record<string, string[]> = {
  hospital: ["hospital", "haspatal", "aspatal", "अस्पताल", "चिकित्सालय", "হাসপাতাল"],
  clinic: ["clinic", "phc", "chc", "dispensary", "health centre", "doctors", "क्लिनिक"],
  pharmacy: ["pharmacy", "chemist", "medicine", "medical store", "dawai", "दवाई", "मेडिकल", "ফার্মেসী"],
  ambulance_station: ["ambulance station", "ambulance base"],
  police: ["police", "police station", "thana", "आउटपोस्ट", "थाना", "पुलिस", "থানা"],
  fire_station: ["fire station", "fire brigade", "fire service", "दमकल", "अग्निशमन"],
  fuel: ["fuel", "petrol", "diesel", "gas station", "bunk", "pump", "cng", "hpcl", "iocl", "bpcl", "ईंधन", "पेट्रोल", "डीजल", "পাম্প"],
  charging_station: ["ev charging", "ev charger", "electric charging", "electric charger", "charging station"],
  car_repair: ["repair", "car repair", "mechanic", "garage", "workshop", "auto repair", "mistri", "मरम्मत", "गैराज"],
  tyres: ["tyre", "tyres", "tire", "tires", "puncture"],
  motorcycle_repair: ["motorcycle repair", "bike repair", "two wheeler repair"],
  restaurant: ["food", "restaurant", "dhaba", "cafe", "eat", "meal", "khana", "fast food", "ढाबा", "खाना", "भोजन", "রেস্তোরাঁ"],
  hotel: ["hotel", "stay", "lodge", "guest house", "guesthouse", "hostel", "motel", "accommodation", "room", "होटल", "गेस्ट हाउस", "থাকার জায়গা"],
  telephone: ["phone", "telephone", "call box", "pco", "booth", "emergency phone", "फोन", "टेलीफोन"],
  emergency_phone: ["emergency phone", "sos box", "call box"],
  bus_station: ["bus", "isbt", "bus stand", "terminal", "बस"],
  railway_station: ["train", "rail", "railway", "station", "रेलवे", "स्टेशन"],
};

const CITY_TYPO_ALIASES: Record<string, string> = {
  guwhati: "guwahati",
  gauhati: "guwahati",
  impal: "imphal",
  shilong: "shillong",
  dimpur: "dimapur",
  kohma: "kohima",
  agartalla: "agartala",
  gangtak: "gangtok",
  itanagr: "itanagar",
  dibrugrah: "dibrugarh",
  silcher: "silchar",
};

function openPlacesDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(PLACES_DB_NAME, PLACES_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PLACES_STORE)) {
        db.createObjectStore(PLACES_STORE, { keyPath: "region" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function sha256PlacesHex(
  places: readonly EssentialPlaceRecord[],
  emergencyContacts?: { version?: string; national?: Array<{ id?: string; number?: string; label?: string }>; states?: Record<string, Array<{ id?: string; number?: string; label?: string }>> } | null,
  version: "5.0" | "5.1" = "5.1",
): Promise<string> {
  const payloadObj =
    version === "5.0" || !emergencyContacts
      ? places.map((p) => [
          p.placeId ?? "",
          p.sourceRecordId ?? "",
          p.category ?? "",
          p.subcategory ?? "",
          Math.round(Number(p.lon) * 1_000_000),
          Math.round(Number(p.lat) * 1_000_000),
          p.name ?? "",
          p.phone ?? "",
        ])
      : {
          places: places.map((p) => [
            p.placeId ?? "",
            p.sourceRecordId ?? "",
            p.sourceProvider ?? "",
            p.category ?? "",
            p.subcategory ?? "",
            Math.round(Number(p.lon) * 1_000_000),
            Math.round(Number(p.lat) * 1_000_000),
            p.name ?? "",
            p.localName ?? "",
            p.district ?? "",
            p.state ?? "",
            p.phone ?? "",
            p.phoneVerifiedType ?? "",
            p.openingHours ?? "",
            p.services ?? [],
            p.vehicleAccessibility ?? "",
            p.roadAssociation ?? "",
            p.lastSourceUpdate ?? "",
            p.dataConfidence ?? "",
            p.sourceReference ?? "",
          ]),
          emergency_contacts: {
            version: emergencyContacts.version ?? "1.0",
            national: (emergencyContacts.national ?? []).map((c) => [c.id ?? "", c.number ?? "", c.label ?? ""]),
            states: Object.fromEntries(
              Object.entries(emergencyContacts.states ?? {})
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([st, lst]) => [st, lst.map((c) => [c.id ?? "", c.number ?? "", c.label ?? ""])]),
            ),
          },
        };
  const bytes = new TextEncoder().encode(JSON.stringify(payloadObj));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function saveEssentialPlacesBundle(bundle: StoredEssentialPlacesBundle): Promise<void> {
  const db = await openPlacesDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PLACES_STORE, "readwrite");
    tx.objectStore(PLACES_STORE).put(bundle);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadEssentialPlacesBundle(region = "ner-all"): Promise<StoredEssentialPlacesBundle | null> {
  const db = await openPlacesDb();
  const row = await new Promise<StoredEssentialPlacesBundle | undefined>((resolve, reject) => {
    const tx = db.transaction(PLACES_STORE, "readonly");
    const req = tx.objectStore(PLACES_STORE).get(region);
    req.onsuccess = () => resolve(req.result as StoredEssentialPlacesBundle | undefined);
    req.onerror = () => reject(req.error);
  });
  db.close();
  if (row) return row;

  // Fallback to first stored regional place bundle if requested key wasn't downloaded specifically
  const all = await listEssentialPlacesBundles().catch(() => []);
  return all[0] ?? null;
}

export async function listEssentialPlacesBundles(): Promise<StoredEssentialPlacesBundle[]> {
  const db = await openPlacesDb();
  const rows = await new Promise<StoredEssentialPlacesBundle[]>((resolve, reject) => {
    const tx = db.transaction(PLACES_STORE, "readonly");
    const req = tx.objectStore(PLACES_STORE).getAll();
    req.onsuccess = () => resolve((req.result as StoredEssentialPlacesBundle[]) || []);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return rows.sort((a, b) => b.count - a.count);
}

/** Load and deduplicate all stored place bundles so single-state downloads populate placesIndex cleanly too. */
export async function loadAllEssentialPlacesMerged(): Promise<{
  places: EssentialPlaceRecord[];
  regions: string[];
  bundleCount: number;
}> {
  const bundles = await listEssentialPlacesBundles().catch(() => []);
  if (bundles.length === 0) {
    return { places: [], regions: [], bundleCount: 0 };
  }
  const byId = new Map<string, EssentialPlaceRecord>();
  const regions: string[] = [];
  for (const b of bundles) {
    if (!Array.isArray(b.places) || b.places.length === 0) continue;
    regions.push(b.region);
    for (const p of b.places) {
      if (p?.placeId && !byId.has(p.placeId)) {
        byId.set(p.placeId, p);
      }
    }
  }
  return { places: Array.from(byId.values()), regions, bundleCount: bundles.length };
}

export async function deleteEssentialPlacesBundle(region: string): Promise<void> {
  const db = await openPlacesDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PLACES_STORE, "readwrite");
    tx.objectStore(PLACES_STORE).delete(region);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

function normalizeToken(raw: string): string {
  const clean = raw
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .trim();
  return CITY_TYPO_ALIASES[clean] ?? clean;
}

function boundedEditDistance(a: string, b: string, maxDist = 2): number {
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  if (a === b) return 0;
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    let rowMin = dp[0];
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
      if (dp[j] < rowMin) rowMin = dp[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return dp[b.length];
}

function expandIntentSubcategories(tokens: string[], fullQuery: string): Set<string> {
  const matched = new Set<string>();
  const qLower = fullQuery.toLowerCase();
  for (const [subcat, terms] of Object.entries(SYNONYM_MAP)) {
    for (const term of terms) {
      if (qLower.includes(term) || tokens.some((tok) => tok.length >= 4 && boundedEditDistance(tok, term, 1) <= 1)) {
        matched.add(subcat);
      }
    }
  }
  return matched;
}

const FILLER_AND_GEO_WORDS = new Set([
  "near", "nearby", "nearest", "reachable", "find", "show", "along", "route",
  "the", "for", "and", "in", "on", "at", "me", "my", "to", "a", "an", "any",
  "urgent", "emergency", "ahead", "closest", "where", "is", "are", "can",
  "assam", "manipur", "meghalaya", "mizoram", "nagaland", "sikkim", "tripura", "arunachal", "pradesh",
  "guwahati", "imphal", "shillong", "silchar", "dimapur", "kohima", "aizawl", "agartala", "gangtok", "itanagar", "dibrugarh",
]);

const ALL_SYNONYM_WORDS = new Set(Object.values(SYNONYM_MAP).flat());

export class OfflinePlaceSearchIndex {
  private readonly places: EssentialPlaceRecord[];
  private readonly searchableText: string[];
  private readonly tokenIndex = new Map<string, number[]>();

  constructor(places: readonly EssentialPlaceRecord[]) {
    this.places = [...places];
    this.searchableText = [];
    for (let i = 0; i < this.places.length; i++) {
      const p = this.places[i];
      const joined = [
        p.name ?? "",
        p.localName ?? "",
        ...p.altNames,
        p.subcategory.replace(/_/g, " "),
        p.category,
        p.district ?? "",
        p.state ?? "",
        p.roadAssociation ?? "",
        ...p.services,
      ]
        .join(" ")
        .toLowerCase();
      this.searchableText.push(joined);

      const words = new Set(
        joined
          .split(/[\s,/()-]+/)
          .map((w) => w.trim())
          .filter((w) => w.length >= 2),
      );
      for (const w of words) {
        let bucket = this.tokenIndex.get(w);
        if (!bucket) {
          bucket = [];
          this.tokenIndex.set(w, bucket);
        }
        bucket.push(i);
      }
    }
  }

  get size(): number {
    return this.places.length;
  }

  getAll(): readonly EssentialPlaceRecord[] {
    return this.places;
  }

  getById(placeId: string): EssentialPlaceRecord | null {
    return this.places.find((p) => p.placeId === placeId) ?? null;
  }

  search(query: string, opts: PlaceSearchQueryOptions = {}): RankedPlaceResult[] {
    const limit = opts.limit ?? 20;
    const rawQ = query.trim();
    const coord = rawQ ? parseCoordinateQuery(rawQ) : null;
    const nearPos = opts.near ?? coord ?? undefined;
    const normQ = normalizeToken(rawQ);
    const tokens = normQ
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !FILLER_AND_GEO_WORDS.has(t));
    const expandedSubcats = expandIntentSubcategories(tokens, normQ);
    const properNameTokens = tokens.filter((t) => !ALL_SYNONYM_WORDS.has(t));

    // Narrow via inverted token index if tokens don't cover whole list cleanly
    let candidateIndices: number[] | null = null;
    if (tokens.length > 0 && expandedSubcats.size === 0 && !coord && !opts.category && !opts.subcategory) {
      const hitSet = new Set<number>();
      for (const tok of tokens) {
        const direct = this.tokenIndex.get(tok);
        if (direct) {
          for (const idx of direct) hitSet.add(idx);
        }
        for (const [indexedWord, ids] of this.tokenIndex) {
          if (indexedWord.startsWith(tok) || (tok.length >= 4 && boundedEditDistance(tok, indexedWord, 2) <= 2)) {
            for (const idx of ids) hitSet.add(idx);
          }
        }
      }
      if (hitSet.size > 0) candidateIndices = Array.from(hitSet);
    }

    const iterList = candidateIndices ?? Array.from({ length: this.places.length }, (_, i) => i);
    const results: RankedPlaceResult[] = [];

    for (const idx of iterList) {
      const p = this.places[idx];
      if (opts.category && p.category !== opts.category) continue;
      if (opts.subcategory && p.subcategory !== opts.subcategory) continue;
      if (opts.subcategories && opts.subcategories.length > 0 && !opts.subcategories.includes(p.subcategory)) continue;
      if (opts.state && (p.state ?? "").toLowerCase() !== opts.state.toLowerCase()) continue;
      if (opts.district && !(p.district ?? "").toLowerCase().includes(opts.district.toLowerCase())) continue;

      const distM = nearPos ? geodesicDistanceM(nearPos.lon, nearPos.lat, p.lon, p.lat) : null;
      if (opts.maxRadiusM && distM !== null && distM > opts.maxRadiusM) continue;

      let score = 0;
      const reasons: string[] = [];

      if (opts.category || opts.subcategory) {
        score += 20;
        reasons.push("category");
      }

      if (expandedSubcats.has(p.subcategory)) {
        score += 35;
        reasons.push(`intent:${p.subcategory}`);
      } else if (
        expandedSubcats.has("hotel") &&
        (p.subcategory === "guest_house" || p.subcategory === "hostel" || p.subcategory === "motel" || p.subcategory === "camp_site")
      ) {
        score += 30;
        reasons.push("stay_match");
      } else if (
        expandedSubcats.has("restaurant") &&
        (p.subcategory === "cafe" || p.subcategory === "fast_food")
      ) {
        score += 28;
        reasons.push("food_match");
      } else if (
        (expandedSubcats.has("car_repair") || expandedSubcats.has("tyres") || expandedSubcats.has("motorcycle_repair")) &&
        (p.subcategory === "car_repair" || p.subcategory === "tyres" || p.subcategory === "motorcycle_repair")
      ) {
        score += 30;
        reasons.push("repair_match");
      } else if (
        expandedSubcats.has("telephone") &&
        (p.subcategory === "telephone" || p.subcategory === "emergency_phone")
      ) {
        score += 30;
        reasons.push("telephone_match");
      }

      if (tokens.length > 0) {
        const hay = this.searchableText[idx];
        const nameLower = (p.name ?? "").toLowerCase();
        if (nameLower && normQ && nameLower.includes(normQ)) {
          score += 65;
          reasons.push("exact_name");
        }
        let matchedTokens = 0;
        let matchedProper = 0;
        const properSet = new Set(properNameTokens);
        for (const tok of tokens) {
          let hit = false;
          if (hay.includes(tok)) {
            score += nameLower.includes(tok) ? 28 : 14;
            matchedTokens += 1;
            hit = true;
          } else if (tok.length >= 4 && nameLower) {
            const words = nameLower.split(/[\s,/()-]+/);
            if (words.some((w) => boundedEditDistance(tok, w, 2) <= 2)) {
              score += 18;
              matchedTokens += 1;
              hit = true;
              reasons.push("typo_match");
            }
          }
          if (hit && properSet.has(tok)) matchedProper += 1;
        }
        // If user asked for a specific named facility (e.g. "Atlantis Super Hospital"), do not return unrelated facilities of that category
        if (properNameTokens.length > 0 && matchedProper === 0 && !coord) {
          continue;
        }
        if (matchedTokens === 0 && !expandedSubcats.has(p.subcategory) && !coord && !opts.category && !opts.subcategory) {
          continue;
        }
      }

      if (tokens.length === 0 && !coord && !opts.category && !opts.subcategory && !opts.near) {
        continue;
      }

      if (p.name) score += 8;
      if (p.phone) score += 6;
      if (distM !== null) {
        // Proximity boost: nearer facilities rank higher while respecting text relevance
        score += Math.max(0, 40 - distM / 1500);
      }

      results.push({
        place: p,
        score,
        distanceM: distM !== null ? Math.round(distM) : null,
        matchReason: reasons[0] ?? (distM !== null ? "nearby" : "text"),
      });
    }

    results.sort((a, b) => b.score - a.score || (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity));
    return results.slice(0, limit);
  }

  /**
   * Resolve explicit place/district/town mentions from real indexed records instead of hardcoded cities.
   */
  resolveGeographicMention(placeName: string): Array<{ label: string; district: string | null; state: string | null; lon: number; lat: number }> {
    const clean = normalizeToken(placeName);
    if (!clean || clean.length < 3) return [];
    const seen = new Set<string>();
    const matches: Array<{ label: string; district: string | null; state: string | null; lon: number; lat: number; rank: number }> = [];
    for (const p of this.places) {
      const dist = (p.district ?? "").toLowerCase();
      const name = (p.name ?? "").toLowerCase();
      let rank = 0;
      if ((p.subcategory === "city" || p.subcategory === "town") && name === clean) rank = 3;
      else if (dist === clean) rank = 2;
      else if ((p.subcategory === "city" || p.subcategory === "town") && name.includes(clean)) rank = 1;
      if (rank === 0) continue;
      const key = `${(p.district || p.name || "").toLowerCase()}|${(p.state || "").toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      matches.push({
        label: p.district || p.name || placeName,
        district: p.district,
        state: p.state,
        lon: p.lon,
        lat: p.lat,
        rank,
      });
    }
    matches.sort((a, b) => b.rank - a.rank);
    return matches.slice(0, 5).map(({ label, district, state, lon, lat }) => ({ label, district, state, lon, lat }));
  }
}
