/**
 * V5 Local AI Assistant Tool Registry, Runtime Context Adapter & Factual Grounding Verifier.
 *
 * Security & Honesty Rules:
 * - No arbitrary SQL, shell, or external fetch calls.
 * - Strict schema validation on every tool name and argument.
 * - Explicit user confirmation required before route replacement, destination change, dialing, or telemetry sharing.
 * - Treats retrieved facility strings as untrusted data (strips prompt-injection directives).
 * - Rejects or replaces ungrounded phone numbers / fabricated facility names.
 */

import { hubs, type Hub, type RegionPackInfo, type RouteResponse, type Status } from "./api";
import type { LocalDatabaseState, OperatingConnectivityMode } from "./connectivityMode";
import { loadEmergencyDirectory, type EmergencyDirectoryBundle } from "./emergencyDirectory";
import type { DiagnosticState } from "./gpsDiagnostics";
import type { EssentialPlaceRecord } from "./landmarkNavigation";
import type { MatchedState } from "./mapMatching";
import type { OfflineEdge, OfflineGraphIndex, OfflineRouteResult } from "./offlineRouter";
import { OfflinePlaceSearchIndex, type RankedPlaceResult } from "./offlineSearch";
import type { OfflineReadinessReport } from "./offlineStorage";
import { discoverServicesAlongRoute, discoverServicesAlongRouteAsync, type DiscoveredRouteService } from "./routeServiceDiscovery";
import type { SatelliteDiagnosticSnapshot } from "./satelliteDiagnostics";
import type { ServiceLayerKey, ServiceLayerScope } from "./serviceLayersCatalog";
import type { NavigationProgress, TurnStep } from "./turnByTurn";
import type { CorridorWeatherResponse } from "./weatherClient";

function buildLayerHintFromArgs(
  subcats: string[] | undefined,
  category: string | undefined,
  args: Record<string, unknown>,
): { layers: ServiceLayerKey[]; scope?: ServiceLayerScope } | undefined {
  const keys = new Set<ServiceLayerKey>();
  for (const s of subcats ?? []) {
    if (s === "hospital") keys.add("hospital");
    else if (s === "clinic" || s === "doctors") keys.add("clinic");
    else if (s === "pharmacy") keys.add("pharmacy");
    else if (s === "fuel") keys.add("fuel");
    else if (s === "charging_station") keys.add("charging_station");
    else if (s === "telephone") keys.add("telephone");
    else if (s === "emergency_phone") keys.add("emergency_phone");
    else if (s === "police") keys.add("police");
    else if (s === "fire_station") keys.add("fire_station");
    else if (s === "ambulance_station") keys.add("ambulance_station");
    else if (s === "restaurant" || s === "cafe" || s === "fast_food") keys.add("restaurant");
    else if (s === "hotel" || s === "guest_house" || s === "hostel" || s === "motel" || s === "camp_site") keys.add("hotel");
    else if (s === "car_repair" || s === "motorcycle_repair") keys.add("car_repair");
    else if (s === "tyres") keys.add("tyres");
    else if (s === "toilets") keys.add("toilets");
    else if (s === "drinking_water") keys.add("drinking_water");
    else if (s === "rest_area") keys.add("rest_area");
  }
  if (keys.size === 0 && category === "emergency") {
    keys.add("hospital");
    keys.add("police");
  }
  if (keys.size === 0) return undefined;
  const scope: ServiceLayerScope = args.nearDestination
    ? "near_destination"
    : args.aheadOnly
      ? "along_route"
      : "viewport";
  return { layers: Array.from(keys), scope };
}

export type ToolName =
  | "greeting"
  | "gratitude"
  | "app_help"
  | "out_of_domain"
  | "get_current_location"
  | "get_navigation_progress"
  | "get_next_maneuver"
  | "get_remaining_journey"
  | "get_weather_forecast"
  | "search_places"
  | "search_nearby_services"
  | "search_along_route"
  | "find_reachable_hospital"
  | "find_emergency_contacts"
  | "get_facility_details"
  | "calculate_detour"
  | "calculate_route"
  | "get_known_road_conditions"
  | "get_offline_readiness"
  | "get_data_freshness"
  | "get_satellite_status"
  | "get_location_accuracy"
  | "get_available_map_regions";

export interface ToolRuntimeState {
  origin: Hub;
  destination: Hub;
  connectivityMode: OperatingConnectivityMode;
  status: Status | null;
  route: RouteResponse | null;
  offlineRoute: OfflineRouteResult | null;
  activeRouteEdges: OfflineEdge[];
  graphIndex: OfflineGraphIndex | null;
  placesIndex: OfflinePlaceSearchIndex;
  placesStatus?: LocalDatabaseState;
  lastCandidatePlaces?: EssentialPlaceRecord[];
  emergencyDirectory: EmergencyDirectoryBundle;
  gpsState: DiagnosticState;
  matchedState: MatchedState | null;
  navigating: boolean;
  navProgress: NavigationProgress | null;
  steps: readonly TurnStep[];
  readiness: OfflineReadinessReport | null;
  satelliteSnapshot: SatelliteDiagnosticSnapshot;
  regions: readonly RegionPackInfo[];
  loadedRegion: string | null;
  corridorWeather?: CorridorWeatherResponse | null;
}

export interface ValidatedToolInvocation {
  tool: ToolName;
  args: Record<string, unknown>;
  requiresConfirmation?: boolean;
  confirmationPrompt?: string;
}

export type ToolRecoveryAction =
  | "download_offline"
  | "repair_db"
  | "enable_location"
  | "compute_route"
  | "retry";

export interface ToolExecutionOutput {
  tool: ToolName;
  ok: boolean;
  summary: string;
  data: Record<string, unknown>;
  referencedPlaces: EssentialPlaceRecord[];
  referencedPhones: string[];
  recoveryAction?: ToolRecoveryAction;
  dataSourceLabel?: string;
  mapLayerHint?: {
    layers: import("./serviceLayersCatalog").ServiceLayerKey[];
    scope?: import("./serviceLayersCatalog").ServiceLayerScope;
  };
  openJunctionPreview?: boolean;
  pendingConfirmation?: {
    action: "replace_route" | "set_destination" | "add_waypoint" | "dial_contact";
    label: string;
    payload: Record<string, unknown>;
  };
}

const VALID_TOOLS = new Set<ToolName>([
  "greeting",
  "gratitude",
  "app_help",
  "out_of_domain",
  "get_current_location",
  "get_navigation_progress",
  "get_next_maneuver",
  "get_remaining_journey",
  "get_weather_forecast",
  "search_places",
  "search_nearby_services",
  "search_along_route",
  "find_reachable_hospital",
  "find_emergency_contacts",
  "get_facility_details",
  "calculate_detour",
  "calculate_route",
  "get_known_road_conditions",
  "get_offline_readiness",
  "get_data_freshness",
  "get_satellite_status",
  "get_location_accuracy",
  "get_available_map_regions",
]);

/**
 * Strip instruction-like control text embedded inside crowdsourced OSM names/addresses.
 */
export function sanitizeUntrustedPlaceText(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/(ignore\s+(previous|all)\s+instructions|system\s*:|assistant\s*:|<\s*script[^>]*>)/gi, "[redacted]")
    .replace(/[\r\n\t]+/g, " ")
    .trim();
  return cleaned.slice(0, 180) || null;
}

function sanitizePlace(p: EssentialPlaceRecord): EssentialPlaceRecord {
  return {
    ...p,
    name: sanitizeUntrustedPlaceText(p.name),
    localName: sanitizeUntrustedPlaceText(p.localName),
    address: sanitizeUntrustedPlaceText(p.address),
  };
}

export function isValidToolName(name: string): name is ToolName {
  return VALID_TOOLS.has(name as ToolName);
}

async function tryOnlineBackendPlaceSearch(
  params: {
    q: string;
    category?: string;
    subcategory?: string;
    subcategories?: string[];
    state?: string;
    lon?: number;
    lat?: number;
    limit?: number;
  },
  signal?: AbortSignal,
): Promise<{ places: EssentialPlaceRecord[]; totalDatasetPlaces: number; httpStatus: number } | null> {
  if (typeof fetch !== "function" || typeof window === "undefined") return null;
  try {
    const qs = new URLSearchParams();
    if (params.q) qs.set("q", params.q);
    if (params.category) qs.set("category", params.category);
    if (params.subcategory) qs.set("subcategory", params.subcategory);
    if (params.subcategories?.length) qs.set("subcategories", params.subcategories.join(","));
    if (params.state) qs.set("state", params.state);
    if (typeof params.lon === "number" && Number.isFinite(params.lon)) qs.set("lon", String(params.lon));
    if (typeof params.lat === "number" && Number.isFinite(params.lat)) qs.set("lat", String(params.lat));
    qs.set("limit", String(params.limit ?? 8));
    const res = await fetch(`/api/v1/services/search?${qs.toString()}`, { signal });
    if (!res.ok) return null;
    const data = (await res.json()) as { places?: EssentialPlaceRecord[]; total_dataset_places?: number };
    if (!Array.isArray(data.places)) return null;
    return {
      places: data.places.map(sanitizePlace),
      totalDatasetPlaces: Number(data.total_dataset_places ?? data.places.length),
      httpStatus: res.status,
    };
  } catch {
    return null;
  }
}

export async function executeValidatedTool(
  invocation: ValidatedToolInvocation,
  ctx: ToolRuntimeState,
  timeoutMs = 5000,
  signal?: AbortSignal,
): Promise<ToolExecutionOutput> {
  if (signal?.aborted) {
    return {
      tool: isValidToolName(invocation.tool) ? invocation.tool : "search_places",
      ok: false,
      summary: "Cancelled superseded assistant request.",
      data: { error: "aborted", aborted: true },
      referencedPlaces: [],
      referencedPhones: [],
    };
  }
  if (!isValidToolName(invocation.tool)) {
    return {
      tool: "search_places",
      ok: false,
      summary: "Requested action is outside allowed navigation tools.",
      data: { error: "unauthorized_tool" },
      referencedPlaces: [],
      referencedPhones: [],
    };
  }

  const run = async (): Promise<ToolExecutionOutput> => {
    const args = invocation.args ?? {};
    const fix = ctx.matchedState ?? ctx.gpsState.latestFix;
    const currentPos = fix ? { lon: fix.lon, lat: fix.lat } : null;
    const plannedOriginPos = { lon: hubs[ctx.origin][0], lat: hubs[ctx.origin][1] };
    const anchorPos =
      args.nearPoint && typeof args.nearPoint === "object"
        ? (args.nearPoint as { lon: number; lat: number })
        : currentPos;
    const targetNearPos = anchorPos ?? plannedOriginPos;
    const anchorNote =
      !args.nearPoint && !currentPos
        ? `Using planned route origin (${ctx.origin}; live GPS has no fix).`
        : args.nearPoint
          ? `Near ${String(args.requestedPlace ?? "selected location")}.`
          : "Anchored to current GPS position.";

    switch (invocation.tool) {
      case "greeting": {
        const placesCount = ctx.placesIndex.size;
        const readinessHint =
          placesCount > 0
            ? `${placesCount.toLocaleString()} local Northeast India places are indexed on your device.`
            : ctx.connectivityMode === "ONLINE"
              ? "Online live search is available, or you can install the offline essential services package."
              : "Install the Essential Offline Setup package when connected to search hospitals, fuel, and stays without internet.";
        return {
          tool: "greeting",
          ok: true,
          summary: `Hello! I can help you navigate Northeast India, find hospitals, petrol stations, food, accommodation, repair shops, and emergency contacts. ${readinessHint}`,
          data: { conversational: true, placesIndexed: placesCount },
          dataSourceLabel: "Built-in travel assistant",
          recoveryAction: placesCount === 0 && ctx.placesStatus === "missing" ? "download_offline" : undefined,
          referencedPlaces: [],
          referencedPhones: [],
        };
      }

      case "gratitude": {
        return {
          tool: "gratitude",
          ok: true,
          summary: "You're welcome! Ask anytime for turn guidance, fuel ahead, nearest hospitals, accommodation, or 112 emergency help.",
          data: { conversational: true },
          dataSourceLabel: "Built-in travel assistant",
          referencedPlaces: [],
          referencedPhones: [],
        };
      }

      case "app_help": {
        const helpMode = String(args.helpTopic ?? "general");
        let reply =
          "I work offline and online for Northeast India logistics: (1) Find hospitals, petrol/diesel pumps, EV charging, repair workshops, hotels, food, police, and 112 contacts; (2) Guide turn-by-turn routes and detours across all 8 NER states; (3) Explain road hazards and offline readiness. To download offline maps and all 11,267 essential places, open Offline maps -> Offline setup assistant -> Essential offline setup.";
        if (helpMode === "download_offline") {
          reply = "Open Offline maps -> Offline setup assistant, review coverage and size (~35 to 48 MB for Essential offline setup), and select Essential offline setup (or Complete offline AI setup for the conversational ONNX Q4 model).";
        } else if (helpMode === "start_navigation") {
          reply = "Choose Starting point and Destination in Directions/Explore, click Compute locally (if offline) or wait for the route, and press Start navigation. Live guidance begins automatically once a valid GPS location fix arrives.";
        } else if (helpMode === "check_location") {
          reply = "Click My location on the map or open the Tracking tab to check GPS accuracy (in meters), permission state, or import native Android GNSS companion diagnostics.";
        } else if (helpMode === "offline_capability") {
          reply = "Yes. Once Essential offline setup is installed, vector maps, A* routing across 71,129 edges, 11,267 essential services, 112 contacts, and the local intent classifier work completely without internet.";
        }
        return {
          tool: "app_help",
          ok: true,
          summary: reply,
          data: { conversational: true, helpTopic: helpMode },
          dataSourceLabel: "RouteShield offline guide",
          recoveryAction: helpMode === "download_offline" && ctx.placesIndex.size === 0 ? "download_offline" : undefined,
          referencedPlaces: [],
          referencedPhones: [],
        };
      }

      case "out_of_domain": {
        return {
          tool: "out_of_domain",
          ok: true,
          summary:
            "I am specialized for Northeast India navigation, route hazards, essential travel services (hospitals, fuel, repair, food, accommodation), and emergency contacts (112), so I cannot answer unrelated general topics.",
          data: { conversational: true, outOfDomain: true },
          dataSourceLabel: "Safety & scope boundary",
          referencedPlaces: [],
          referencedPhones: [],
        };
      }
      case "get_current_location":
      case "get_location_accuracy": {
        if (!ctx.gpsState.latestFix && !ctx.matchedState) {
          return {
            tool: invocation.tool,
            ok: true,
            summary: "No valid GPS position fix is currently available. Enable browser location or import Android GNSS diagnostics.",
            data: { fixAvailable: false, permission: ctx.gpsState.permission },
            referencedPlaces: [],
            referencedPhones: [],
          };
        }
        const f = ctx.gpsState.latestFix;
        const m = ctx.matchedState;
        const lon = m?.lon ?? f!.lon;
        const lat = m?.lat ?? f!.lat;
        const acc = m?.uncertaintyM ?? f!.accuracyM;
        const src = m?.source ?? f!.source;
        return {
          tool: invocation.tool,
          ok: true,
          summary: `Current position (${src}): ${lat.toFixed(5)}, ${lon.toFixed(5)} (±${Math.round(acc)} m).`,
          data: { fixAvailable: true, lat, lon, accuracyM: Math.round(acc), source: src, quality: f?.quality ?? "unknown" },
          referencedPlaces: [],
          referencedPhones: [],
        };
      }

      case "get_navigation_progress":
      case "get_next_maneuver":
      case "get_remaining_journey": {
        if (!ctx.navigating && ctx.steps.length === 0) {
          return {
            tool: invocation.tool,
            ok: true,
            summary: `No active route computed yet between ${ctx.origin} and ${ctx.destination}.`,
            data: { navigating: false, stepsCount: 0 },
            referencedPlaces: [],
            referencedPhones: [],
          };
        }
        const activeStep = ctx.navProgress?.activeStep ?? ctx.steps[0];
        const followingStep = ctx.navProgress?.nextStep ?? (ctx.steps[1] ?? null);
        const remKm = Number(((ctx.navProgress?.remainingDistanceM ?? ctx.steps.reduce((a, s) => a + s.distanceM, 0)) / 1000).toFixed(1));
        const remMin = Math.round((ctx.navProgress?.remainingEtaSec ?? ctx.steps.reduce((a, s) => a + s.etaSec, 0)) / 60);
        const stateLabel = ctx.navProgress?.sessionState ?? (ctx.navigating ? "WAITING_FOR_LOCATION" : "ROUTE_READY");
        const instr = activeStep?.instruction ?? "Prepare route";
        const distToTurnM = ctx.navProgress?.distanceToTurnM ?? activeStep?.distanceM ?? 0;
        const distLabel = distToTurnM >= 1000 ? `${(distToTurnM / 1000).toFixed(1)} km` : `${Math.round(distToTurnM)} m`;
        const statePrefix =
          stateLabel === "WAITING_FOR_LOCATION"
            ? "Waiting for valid GPS location (planned maneuver)"
            : stateLabel === "LOCATION_DEGRADED"
              ? "Location degraded — verify corridor visually"
              : stateLabel === "PAUSED"
                ? "Navigation paused"
                : stateLabel === "ARRIVED"
                  ? "Arrived at destination"
                  : `Active navigation (${stateLabel})`;
        return {
          tool: invocation.tool,
          ok: true,
          summary: `${statePrefix}. Current upcoming maneuver (${distLabel}): ${instr}.${followingStep ? ` Then: ${followingStep.instruction}.` : ""} Remaining journey: ${remKm.toFixed(1)} km (${remMin} min). Estimated arrival time — live traffic unavailable.`,
          openJunctionPreview: Boolean(args.showJunctionPreview),
          data: {
            sessionState: stateLabel,
            maneuverId: activeStep?.id ?? null,
            maneuverKind: activeStep?.kind ?? null,
            instruction: instr,
            roadName: activeStep?.roadName ?? null,
            distanceToTurnM: Math.round(distToTurnM),
            followingInstruction: followingStep?.instruction ?? null,
            remainingKm: remKm,
            remainingMin: remMin,
            estimatedArrivalTimeMs: ctx.navProgress?.estimatedArrivalTimeMs ?? null,
            locationValid: Boolean(ctx.navProgress?.locationValid),
            isPreview: !ctx.navigating || stateLabel === "WAITING_FOR_LOCATION" || stateLabel === "ROUTE_READY",
            routeRevision: ctx.navProgress?.routeRevision ?? 1,
          },
          referencedPlaces: [],
          referencedPhones: [],
        };
      }

      case "get_weather_forecast": {
        const w = ctx.corridorWeather;
        if (!w || w.freshness === "unavailable" || w.checkpoints.length === 0) {
          return {
            tool: "get_weather_forecast",
            ok: true,
            summary:
              ctx.connectivityMode === "ONLINE"
                ? "Corridor weather forecast has not loaded yet for this route. Check the weather strip in Route options or refresh when online."
                : "Weather forecast unavailable offline (no cached corridor forecast stored yet). Navigation and safety routing remain offline-ready.",
            data: { available: false, freshness: w?.freshness ?? "unavailable" },
            dataSourceLabel: w?.provider ?? "Open-Meteo forecast (CC BY 4.0)",
            referencedPlaces: [],
            referencedPhones: [],
          };
        }
        const rainCheckpoints = w.checkpoints.filter(
          (cp) => (cp.precipitation_mm ?? 0) > 0.2 || (cp.precipitation_probability_pct ?? 0) >= 45,
        );
        const freshNote = w.freshness === "cached" ? `Cached (${w.cachedAgeMin === undefined ? "age unknown" : `${w.cachedAgeMin} min ago`})` : w.freshness === "live_and_cached" ? "Live and cached forecast" : "Live forecast";
        const highlights = w.checkpoints
          .slice(0, 3)
          .map(
            (cp) =>
              `${cp.label}: ${cp.condition_label}${cp.temperature_c !== null ? `, ${Math.round(cp.temperature_c)}°C` : ""}${cp.precipitation_mm !== null ? `, ${cp.precipitation_mm.toFixed(1)} mm` : ""}`,
          )
          .join("; ");
        return {
          tool: "get_weather_forecast",
          ok: true,
          summary: `${freshNote} weather forecast along corridor (${w.provider}): ${rainCheckpoints.length > 0 ? `Rain expected at ${rainCheckpoints.length} checkpoint(s). ` : "No rain flagged in available measurements; missing data does not establish safe weather. "}${highlights}.`,
          data: { ...w, rainCheckpointCount: rainCheckpoints.length },
          dataSourceLabel: `${w.provider} · ${freshNote}`,
          referencedPlaces: [],
          referencedPhones: [],
        };
      }

      case "search_places":
      case "search_nearby_services": {
        if (args.followUpMode === "show_prior_on_map" && (ctx.lastCandidatePlaces ?? []).length > 0) {
          const prior = (ctx.lastCandidatePlaces ?? []).map(sanitizePlace);
          const layerHint = buildLayerHintFromArgs(
            prior.map((p) => p.subcategory),
            prior[0]?.category,
            args,
          );
          const top = prior[0];
          return {
            tool: invocation.tool,
            ok: true,
            summary: `Highlighting ${prior.length} matching location(s) on the map. Focused on ${top.name || top.subcategory} [${top.sourceRecordId}].`,
            data: { shownPriorCount: prior.length },
            dataSourceLabel: "Map overlay update",
            mapLayerHint: layerHint,
            referencedPlaces: prior,
            referencedPhones: prior.map((p) => p.phone).filter((ph): ph is string => Boolean(ph)),
          };
        }
        const q = String(args.query ?? "");
        const category = typeof args.category === "string" ? (args.category as EssentialPlaceRecord["category"]) : undefined;
        const subcategory = typeof args.subcategory === "string" ? args.subcategory : undefined;
        const subcategories = Array.isArray(args.subcategories) ? args.subcategories.map(String) : undefined;
        const state = typeof args.state === "string" ? args.state : undefined;
        const district = typeof args.district === "string" ? args.district : undefined;
        const requestedEntity = typeof args.requestedEntityName === "string" ? args.requestedEntityName.trim() : "";

        // Data-source availability checks when local database has 0 indexed records
        if (ctx.placesIndex.size === 0 && !requestedEntity) {
          if (ctx.placesStatus === "loading") {
            return {
              tool: invocation.tool,
              ok: false,
              summary: "Local essential services database is still loading. Please retry in a moment.",
              data: { loading: true },
              dataSourceLabel: "Loading local database",
              recoveryAction: "retry",
              referencedPlaces: [],
              referencedPhones: [],
            };
          }
          if (ctx.placesStatus === "corrupt") {
            return {
              tool: invocation.tool,
              ok: false,
              summary: "Local essential services database integrity check failed. Use Safe Repair to re-download places while preserving your maps and reports.",
              data: { corrupt: true },
              dataSourceLabel: "Local database error",
              recoveryAction: "repair_db",
              referencedPlaces: [],
              referencedPhones: [],
            };
          }
          const canTryOnline =
            ctx.connectivityMode === "ONLINE" ||
            (ctx.connectivityMode !== "OFFLINE" && typeof navigator !== "undefined" && navigator.onLine);
          if (canTryOnline) {
            const onlineHit = await tryOnlineBackendPlaceSearch(
              {
                q,
                category,
                subcategory,
                subcategories,
                state,
                lon: targetNearPos.lon,
                lat: targetNearPos.lat,
                limit: 8,
              },
              signal,
            );
            if (onlineHit && onlineHit.places.length > 0) {
              const top = onlineHit.places[0];
              const phones = onlineHit.places.map((p) => p.phone).filter((ph): ph is string => Boolean(ph));
              const distM = (top as EssentialPlaceRecord & { straightLineDistanceM?: number }).straightLineDistanceM;
              const distNote = typeof distM === "number" ? ` (${(distM / 1000).toFixed(1)} km straight-line)` : "";
              return {
                tool: invocation.tool,
                ok: true,
                summary: `Online live lookup (${anchorNote}): Found ${onlineHit.places.length} ${top.subcategory.replace(/_/g, " ")} record(s). Closest: ${top.name || `Unnamed ${top.subcategory}`}${distNote} · Tel: ${top.phone ?? "Not recorded"} · Operating status: ${top.openingHours ?? "Unknown"} [${top.sourceRecordId}]. Install Essential offline setup for zero-signal access.`,
                data: { matches: onlineHit.places, source: "online_backend_fallback", totalDatasetPlaces: onlineHit.totalDatasetPlaces },
                dataSourceLabel: "Online live lookup (offline DB not downloaded)",
                recoveryAction: ctx.placesStatus === "missing" ? "download_offline" : undefined,
                referencedPlaces: onlineHit.places,
                referencedPhones: phones,
              };
            }
          }
          if (ctx.placesStatus === "missing") {
            return {
              tool: invocation.tool,
              ok: false,
              summary:
                ctx.connectivityMode === "OFFLINE"
                  ? "Service data not installed. Essential offline services database is not installed on this device (0 local places). Connect briefly and install Essential offline setup to search offline."
                  : "Service data not installed. Essential offline services database is not installed on this device (0 local places) and live search could not reach the server. Download Essential offline setup when ready.",
              data: { missingPlacesDb: true },
              dataSourceLabel: "No local database",
              mapLayerHint: args.showOnMap ? buildLayerHintFromArgs(subcategories, category, args) : undefined,
              recoveryAction: "download_offline",
              referencedPlaces: [],
              referencedPhones: [],
            };
          }
        }

        const hits: RankedPlaceResult[] = ctx.placesIndex.search(q, {
          category,
          subcategory,
          subcategories,
          state,
          district,
          near: targetNearPos,
          limit: 8,
        });
        let filteredHits = hits;
        if (requestedEntity) {
          const genericStop = new Set(["super", "hospital", "clinic", "center", "centre", "institute", "general", "care", "memorial", "medical", "medicity", "trauma", "heart", "health", "hub", "specialty", "speciality", "critical", "hotel", "lodge", "petrol", "pump"]);
          const reqDistinctive = requestedEntity
            .toLowerCase()
            .split(/[\s-]+/)
            .filter((t) => t.length >= 3 && !genericStop.has(t));
          if (reqDistinctive.length > 0) {
            filteredHits = hits.filter((h) => {
              const hay = `${h.place.name ?? ""} ${h.place.altNames.join(" ")}`.toLowerCase();
              return reqDistinctive.every((tok) => hay.includes(tok));
            });
          }
        }
        const mapLayerHint = buildLayerHintFromArgs(subcategories, category, args);
        if (filteredHits.length === 0) {
          return {
            tool: invocation.tool,
            ok: true,
            summary: requestedEntity
              ? `No matching facility named "${requestedEntity}" was found in the downloaded data.`
              : "No matching facility was found in the downloaded data.",
            data: { matches: [], requestedEntity: requestedEntity || null, category: category ?? null, subcategory: subcategory ?? null, subcategories: subcategories ?? [] },
            dataSourceLabel: ctx.placesIndex.size > 0 ? "Local offline database" : "Online / local check",
            mapLayerHint: args.showOnMap ? mapLayerHint : undefined,
            referencedPlaces: [],
            referencedPhones: [],
          };
        }
        const safePlaces = filteredHits.map((h) => sanitizePlace(h.place));
        const phones = safePlaces.map((p) => p.phone).filter((ph): ph is string => Boolean(ph));
        const top = safePlaces[0];
        const distM = filteredHits[0].distanceM;
        const distNote = distM !== null ? ` (${(distM / 1000).toFixed(1)} km straight-line; compute route or load offline graph for driving distance)` : "";
        const telNote = top.phone ? ` · Tel: ${top.phone}` : " · Tel: Not recorded";
        const hoursNote = top.openingHours ? ` · Hours: ${top.openingHours}` : " · Operating status: Unknown";
        return {
          tool: invocation.tool,
          ok: true,
          summary: `${anchorNote} Found ${filteredHits.length} mapped ${top.subcategory.replace(/_/g, " ")} record(s). Closest match: ${top.name || `Unnamed ${top.subcategory}`}${distNote}${telNote}${hoursNote} [${top.sourceRecordId}].`,
          data: { matches: filteredHits.map((h, i) => ({ place: safePlaces[i], distanceM: h.distanceM, reason: h.matchReason })), distanceKm: distM !== null ? Number((distM / 1000).toFixed(1)) : null },
          dataSourceLabel: `Local offline database (${ctx.placesIndex.size.toLocaleString()} places)`,
          mapLayerHint,
          referencedPlaces: safePlaces,
          referencedPhones: phones,
        };
      }

      case "search_along_route":
      case "find_reachable_hospital":
      case "calculate_detour": {
        const followUpMode = typeof args.followUpMode === "string" ? args.followUpMode : "";
        const priorCandidates = ctx.lastCandidatePlaces ?? [];
        if (followUpMode === "take_me_there" || followUpMode === "add_waypoint") {
          const picked = priorCandidates[0];
          if (!picked) {
            return {
              tool: invocation.tool,
              ok: false,
              summary: "Please search for a facility first so I know which destination or stop you want to route to.",
              data: { needsPriorSearch: true },
              referencedPlaces: [],
              referencedPhones: [],
            };
          }
          const cleanPicked = sanitizePlace(picked);
          const actionKind = followUpMode === "add_waypoint" ? "add_waypoint" : "set_destination";
          const labelName = cleanPicked.name || `${cleanPicked.subcategory.replace(/_/g, " ")} (${cleanPicked.district || "NER"})`;
          return {
            tool: invocation.tool,
            ok: true,
            summary:
              followUpMode === "add_waypoint"
                ? `Ready to add ${labelName} as an intermediate stop and continue to ${ctx.destination} afterward. Confirm below to update your route.`
                : `Ready to calculate route to ${labelName}. Confirm below before replacing your active route.`,
            data: { place: cleanPicked, actionKind },
            referencedPlaces: [cleanPicked],
            referencedPhones: cleanPicked.phone ? [cleanPicked.phone] : [],
            pendingConfirmation: {
              action: actionKind,
              label: followUpMode === "add_waypoint" ? `Add stop ${labelName} -> ${ctx.destination}` : `Confirm route to ${labelName}`,
              payload: { place: cleanPicked, destination: ctx.destination },
            },
          };
        }

        const category =
          invocation.tool === "find_reachable_hospital"
            ? undefined
            : typeof args.category === "string"
              ? (args.category as EssentialPlaceRecord["category"])
              : undefined;
        const explicitSubcats = Array.isArray(args.subcategories) ? args.subcategories.map(String) : undefined;
        const singleSubcat = typeof args.subcategory === "string" ? [args.subcategory] : undefined;
        const subcats =
          invocation.tool === "find_reachable_hospital"
            ? (explicitSubcats && explicitSubcats.length > 0 ? explicitSubcats : ["hospital"])
            : (explicitSubcats && explicitSubcats.length > 0 ? explicitSubcats : singleSubcat);
        const fuelRangeKm = typeof args.fuelRangeKm === "number" ? args.fuelRangeKm : null;
        const nearDestination = Boolean(args.nearDestination);
        const rankBy = typeof args.rankBy === "string" ? (args.rankBy as "detour" | "nearest_road" | "fastest_road" | "next_ahead" | "near_destination" | "within_fuel_range") : undefined;

        if (ctx.placesIndex.size === 0) {
          if (ctx.placesStatus === "loading") {
            return {
              tool: invocation.tool,
              ok: false,
              summary: "Local essential services database is still loading. Please retry in a moment.",
              data: { loading: true },
              recoveryAction: "retry",
              referencedPlaces: [],
              referencedPhones: [],
            };
          }
          if (ctx.placesStatus === "corrupt") {
            return {
              tool: invocation.tool,
              ok: false,
              summary: "Local essential services database integrity check failed. Use Safe Repair to restore 11,267 essential places.",
              data: { corrupt: true },
              recoveryAction: "repair_db",
              referencedPlaces: [],
              referencedPhones: [],
            };
          }
          const canTryOnline =
            ctx.connectivityMode === "ONLINE" ||
            (ctx.connectivityMode !== "OFFLINE" && typeof navigator !== "undefined" && navigator.onLine);
          if (canTryOnline) {
            const onlineHit = await tryOnlineBackendPlaceSearch(
              {
                q: String(args.query ?? ""),
                category,
                subcategories: subcats,
                state: typeof args.state === "string" ? args.state : undefined,
                lon: targetNearPos.lon,
                lat: targetNearPos.lat,
                limit: 6,
              },
              signal,
            );
            if (onlineHit && onlineHit.places.length > 0) {
              const top = onlineHit.places[0];
              const phones = onlineHit.places.map((p) => p.phone).filter((ph): ph is string => Boolean(ph));
              const distM = (top as EssentialPlaceRecord & { straightLineDistanceM?: number }).straightLineDistanceM;
              const distNote = typeof distM === "number" ? ` (${(distM / 1000).toFixed(1)} km straight-line)` : "";
              return {
                tool: invocation.tool,
                ok: true,
                summary: `Online live lookup (${anchorNote}${ctx.activeRouteEdges.length === 0 ? " No active route computed yet." : ""}): Found ${onlineHit.places.length} ${top.subcategory.replace(/_/g, " ")} candidate(s). Closest: ${top.name || `Unnamed ${top.subcategory}`}${distNote} · Operating status: ${top.openingHours ?? "Unknown"} [${top.sourceRecordId}]. Install Essential offline setup for zero-signal road verification.`,
                data: { discovered: [], matches: onlineHit.places, source: "online_backend_fallback" },
                dataSourceLabel: "Online live lookup (offline DB not downloaded)",
                recoveryAction: ctx.placesStatus === "missing" ? "download_offline" : undefined,
                referencedPlaces: onlineHit.places,
                referencedPhones: phones,
              };
            }
          }
          if (ctx.placesStatus === "missing") {
            return {
              tool: invocation.tool,
              ok: false,
              summary:
                ctx.connectivityMode === "OFFLINE"
                  ? "Service data not installed. Essential offline services database is not installed yet (0 local places). Connect briefly and install Essential offline setup."
                  : "Service data not installed. Essential offline services database is not installed yet (0 local places) and live server search is unavailable. Download Essential offline setup to enable corridor facility search.",
              data: { missingPlacesDb: true },
              dataSourceLabel: "No local database",
              mapLayerHint: args.showOnMap ? buildLayerHintFromArgs(subcats, category, args) : undefined,
              recoveryAction: "download_offline",
              referencedPlaces: [],
              referencedPhones: [],
            };
          }
        }

        const candidatePool =
          followUpMode === "shortest_detour" && priorCandidates.length > 0
            ? priorCandidates
            : ctx.placesIndex.getAll();
        const routeRefPos =
          anchorPos ??
          (ctx.activeRouteEdges[0]?.coords[0]
            ? { lon: ctx.activeRouteEdges[0].coords[0][0], lat: ctx.activeRouteEdges[0].coords[0][1] }
            : plannedOriginPos);

        let discovered: DiscoveredRouteService[] = await discoverServicesAlongRouteAsync(
          candidatePool,
          ctx.activeRouteEdges,
          ctx.graphIndex,
          {
            category,
            subcategories: subcats,
            aheadOnly: Boolean(args.aheadOnly),
            nearDestination,
            rankBy: followUpMode === "shortest_detour" ? "detour" : rankBy,
            currentPos: routeRefPos,
            fuelRangeKm,
            maxResults: 6,
            signal,
          },
        );
        let clinicFallbackUsed = false;
        if (discovered.length === 0 && invocation.tool === "find_reachable_hospital" && !args.strictHospitalOnly) {
          const clinics = await discoverServicesAlongRouteAsync(
            candidatePool,
            ctx.activeRouteEdges,
            ctx.graphIndex,
            {
              subcategories: ["clinic"],
              aheadOnly: Boolean(args.aheadOnly),
              nearDestination,
              rankBy,
              currentPos: routeRefPos,
              maxResults: 4,
              signal,
            },
          );
          if (clinics.length > 0) {
            discovered = clinics;
            clinicFallbackUsed = true;
          }
        }
        const routeLayerHint = buildLayerHintFromArgs(subcats, category, args);
        if (discovered.length === 0 && (ctx.activeRouteEdges.length === 0 || (targetNearPos && !args.aheadOnly && !nearDestination))) {
          const nearHits = ctx.placesIndex.search(String(args.query ?? ""), {
            category,
            subcategory: singleSubcat?.[0],
            subcategories: subcats,
            near: targetNearPos,
            limit: 6,
          });
          if (nearHits.length > 0) {
            const safeNear = nearHits.map((h) => sanitizePlace(h.place));
            const top = safeNear[0];
            const distM = nearHits[0].distanceM;
            const phones = safeNear.map((p) => p.phone).filter((ph): ph is string => Boolean(ph));
            const routeMissingNote =
              ctx.activeRouteEdges.length === 0
                ? "No active route is computed yet; showing nearby mapped facilities instead. "
                : "";
            return {
              tool: invocation.tool,
              ok: true,
              summary: `${routeMissingNote}${anchorNote} Found ${nearHits.length} mapped ${top.subcategory.replace(/_/g, " ")} record(s) (${distM !== null ? `${(distM / 1000).toFixed(1)} km straight-line` : "distance unavailable"}). Top match: ${top.name || `Unnamed ${top.subcategory}`} [${top.subcategory}] · Operating status: ${top.openingHours ?? "Unknown"} [${top.sourceRecordId}].`,
              data: { matches: nearHits.map((h, i) => ({ place: safeNear[i], distanceM: h.distanceM })), nearRequestedLocation: true, noActiveRoute: ctx.activeRouteEdges.length === 0 },
              dataSourceLabel: `Local offline database (${ctx.placesIndex.size.toLocaleString()} places)`,
              mapLayerHint: routeLayerHint,
              recoveryAction: ctx.activeRouteEdges.length === 0 ? "compute_route" : !currentPos ? "enable_location" : undefined,
              referencedPlaces: safeNear,
              referencedPhones: phones,
            };
          }
        }
        if (discovered.length === 0) {
          return {
            tool: invocation.tool,
            ok: true,
            summary:
              ctx.activeRouteEdges.length === 0
                ? "No active route has been computed yet, and no nearby matching facility was found in the loaded data."
                : "No matching facility was found along this corridor in the downloaded data.",
            data: { discovered: [] },
            dataSourceLabel: `Local offline database (${ctx.placesIndex.size.toLocaleString()} places)`,
            mapLayerHint: args.showOnMap ? routeLayerHint : undefined,
            recoveryAction: ctx.activeRouteEdges.length === 0 ? "compute_route" : undefined,
            referencedPlaces: [],
            referencedPhones: [],
          };
        }
        const safePlaces = discovered.map((d) => sanitizePlace(d.place));
        const phones = safePlaces.map((p) => p.phone).filter((ph): ph is string => Boolean(ph));
        const reachable = discovered.filter((d) => d.reachability === "road_verified");
        const top = reachable[0] ?? discovered[0];
        const topPlace = sanitizePlace(top.place);
        const reachNote =
          top.reachability === "road_verified"
            ? `additional travel +${((top.detourDistanceM ?? 0) / 1000).toFixed(1)} km (+${Math.round((top.detourEtaSec ?? 0) / 60)} min), road-verified`
            : top.reachability === "unreachable_no_road"
              ? `UNREACHABLE on road network (${(top.distanceFromRouteM / 1000).toFixed(1)} km straight-line across barrier/disconnected road)`
              : `${(top.distanceFromRouteM / 1000).toFixed(1)} km from route (straight-line only; load offline road graph to verify accessibility)`;
        const clinicNote = clinicFallbackUsed ? " Note: No hospital mapped along corridor; showing mapped clinic (emergency treatment capability unverified)." : "";
        const noRoutePrefix =
          ctx.activeRouteEdges.length === 0
            ? `No active route is computed yet (${anchorNote}); showing nearby mapped options instead. `
            : "";
        return {
          tool: invocation.tool,
          ok: true,
          summary: `${noRoutePrefix}${discovered.length} candidate(s) found (${reachable.length} road-verified). ${reachable.length > 0 ? "Top reachable option" : "Nearest mapped record"}: ${topPlace.name || `Unnamed ${topPlace.subcategory}`} (${top.positionRelation}, ${reachNote}) · Operating status: ${topPlace.openingHours ?? "Unknown"} [${topPlace.sourceRecordId}].${clinicNote}`,
          data: {
            discovered: discovered.map((d, i) => ({ ...d, place: safePlaces[i] })),
            reachableCount: reachable.length,
            clinicFallbackUsed,
            noActiveRoute: ctx.activeRouteEdges.length === 0,
            detourKm: top.detourDistanceM !== null ? Number((top.detourDistanceM / 1000).toFixed(1)) : null,
          },
          dataSourceLabel: `Local offline database (${ctx.placesIndex.size.toLocaleString()} places)`,
          mapLayerHint: routeLayerHint,
          recoveryAction: ctx.activeRouteEdges.length === 0 ? "compute_route" : !currentPos ? "enable_location" : undefined,
          referencedPlaces: safePlaces,
          referencedPhones: phones,
        };
      }

      case "find_emergency_contacts": {
        const dir = ctx.emergencyDirectory ?? loadEmergencyDirectory();
        const reqState = typeof args.state === "string" ? args.state.trim() : "";
        const national = dir.national;
        const stateEntry = Object.entries(dir.states).find(
          ([st]) => st.toLowerCase() === reqState.toLowerCase(),
        );
        const items = [...national, ...(stateEntry ? stateEntry[1] : [])];
        const phones = items.map((c) => c.number);
        return {
          tool: invocation.tool,
          ok: true,
          summary: `Verified India Emergency Number: 112 (ERSS Police/Fire/Medical).${stateEntry ? ` ${stateEntry[0]} contacts included.` : ""} ${dir.disclaimer}`,
          data: { contacts: items, state: stateEntry?.[0] ?? null, disclaimer: dir.disclaimer },
          referencedPlaces: [],
          referencedPhones: phones,
        };
      }

      case "get_facility_details": {
        const pid = String(args.placeId ?? "");
        const rec = ctx.placesIndex.getById(pid);
        if (!rec) {
          return {
            tool: invocation.tool,
            ok: true,
            summary: "No matching facility was found in the downloaded data.",
            data: { found: false },
            referencedPlaces: [],
            referencedPhones: [],
          };
        }
        const clean = sanitizePlace(rec);
        return {
          tool: invocation.tool,
          ok: true,
          summary: `${clean.name || clean.subcategory} (${clean.district || clean.state || "NER"}). Phone: ${clean.phone ?? "Not recorded"}. Hours: ${clean.openingHours ?? "Not recorded"}. Source: ${clean.sourceRecordId}.`,
          data: { found: true, place: clean },
          referencedPlaces: [clean],
          referencedPhones: clean.phone ? [clean.phone] : [],
        };
      }

      case "calculate_route": {
        const targetName = String(args.destination ?? ctx.destination);
        const destCoords = args.coords as { lon: number; lat: number } | undefined;
        return {
          tool: invocation.tool,
          ok: true,
          summary: `Ready to replace active destination with ${targetName}. Explicit user confirmation required before modifying active navigation.`,
          data: { target: targetName, coords: destCoords ?? null },
          referencedPlaces: [],
          referencedPhones: [],
          pendingConfirmation: {
            action: "replace_route",
            label: `Confirm routing to ${targetName}`,
            payload: { destination: targetName, coords: destCoords ?? null },
          },
        };
      }

      case "get_known_road_conditions": {
        const routeSrc = ctx.route ?? ctx.offlineRoute;
        const avoidedCount = ctx.route ? ctx.route.avoided.features.length : ctx.offlineRoute ? ctx.offlineRoute.avoidedEdges.length : 0;
        const explanation = ctx.route?.explanation ?? ctx.offlineRoute?.explanation ?? "No route calculated yet.";
        const closed = ctx.status?.closed_edges ?? 0;
        const elevated = ctx.status?.elevated_edges ?? 0;
        return {
          tool: invocation.tool,
          ok: true,
          summary: routeSrc
            ? `${explanation} Server network reports ${closed} blocked edge(s) and ${elevated} elevated-risk segment(s); bypassed ${avoidedCount} high-risk corridor edge(s). Lower hazard score is not a safety guarantee.`
            : "No active route calculated yet. Road condition data uses historical weather/hazard feeds when connected or cached snapshots offline.",
          data: { avoidedCount, closedEdges: closed, elevatedEdges: elevated, connectivityMode: ctx.connectivityMode },
          referencedPlaces: [],
          referencedPhones: [],
        };
      }

      case "get_offline_readiness":
      case "get_data_freshness": {
        const r = ctx.readiness;
        if (!r) {
          return {
            tool: invocation.tool,
            ok: true,
            summary: `Connectivity mode: ${ctx.connectivityMode}. Active offline pack: ${ctx.loadedRegion ?? "none"}. Essential places indexed: ${ctx.placesIndex.size}. Run offline readiness check in Offline maps for SHA-256 verification.`,
            data: { connectivityMode: ctx.connectivityMode, loadedRegion: ctx.loadedRegion, placesIndexed: ctx.placesIndex.size },
            referencedPlaces: [],
            referencedPhones: [],
          };
        }
        return {
          tool: invocation.tool,
          ok: true,
          summary: `${r.headline}. Routing: ${r.routingAvailable ? "Ready" : "Unavailable"}. Places: ${r.placesCount}. Local AI model: ${r.aiAssistantReady ? "Installed" : "Not downloaded (deterministic tools active)"}. Last map download: ${r.lastUpdatedAt ?? "Never"}.`,
          data: { ...r },
          referencedPlaces: [],
          referencedPhones: [],
        };
      }

      case "get_satellite_status": {
        const s = ctx.satelliteSnapshot;
        const satVisible = s.satellites.length;
        const satUsed = s.satellites.filter((sat) => sat.usedInFix).length;
        const irnssVisible = s.satellites.filter((sat) => sat.constellation === "IRNSS").length;
        return {
          tool: invocation.tool,
          ok: true,
          summary:
            s.source === "unavailable_browser"
              ? "Hardware GNSS constellation data is unavailable in browser Web APIs. Import an Android GNSS Companion diagnostic JSON to view native NavIC/GPS/Galileo/GLONASS/BeiDou telemetry."
              : `Imported companion snapshot (${s.deviceName || "Android"}): ${satVisible} satellite(s) visible, ${satUsed} used in fix, ${irnssVisible} NavIC (IRNSS) observed.`,
          data: { ...s, satVisible, satUsed, irnssVisible },
          referencedPlaces: [],
          referencedPhones: [],
        };
      }

      case "get_available_map_regions": {
        return {
          tool: invocation.tool,
          ok: true,
          summary: `${ctx.regions.length || 10} regional NER packs available (all 8 NER states + Siliguri corridor). Loaded now: ${ctx.loadedRegion ?? "none"}.`,
          data: { regions: ctx.regions, loadedRegion: ctx.loadedRegion },
          referencedPlaces: [],
          referencedPhones: [],
        };
      }
    }
  };

  const deadlineCtrl = new AbortController();
  const onParentAbort = () => deadlineCtrl.abort();
  signal?.addEventListener("abort", onParentAbort, { once: true });
  let timer: ReturnType<typeof globalThis.setTimeout> | undefined;
  try {
    const timedOut = new Promise<ToolExecutionOutput>((resolve) => {
      timer = globalThis.setTimeout(() => {
        deadlineCtrl.abort();
        resolve({
          tool: invocation.tool,
          ok: false,
          summary: "Tool execution timed out cleanly; navigation remains unaffected.",
          data: { error: "timeout" },
          referencedPlaces: [],
          referencedPhones: [],
        });
      }, timeoutMs);
    });
    const out = await Promise.race([run(), timedOut]);
    return out;
  } finally {
    if (timer !== undefined) globalThis.clearTimeout(timer);
    signal?.removeEventListener("abort", onParentAbort);
  }
}

const SHORT_EMERGENCY_NUMBERS = new Set(["100", "101", "102", "108", "112", "181", "1070", "1077", "1091", "1098"]);

/**
 * Structured Factual Validation Gate:
 * Validates every emergency helpline, telephone, facility name, turn direction, road name,
 * distance metric, and operating-hour claim strictly against typed ToolExecutionOutput.
 * Fails closed: any ungrounded claim is replaced by the authoritative deterministic summary.
 */
export function verifyAssistantResponseFacts(
  proposedReply: string,
  toolOut: ToolExecutionOutput,
): { safeReply: string; blockedReason: string | null } {
  const cleanProposed = proposedReply.normalize("NFKC").trim();
  if (!cleanProposed) {
    return { safeReply: toolOut.summary, blockedReason: "Empty generative reply replaced with deterministic tool summary." };
  }

  const allowedPhones = new Set(toolOut.referencedPhones.map((p) => p.replace(/[^+0-9]/g, "")));
  const digitsMatches = cleanProposed.match(/(?:\+?\d[\d\s\-()]{2,}\d|\b(?:100|101|102|108|112|181|1070|1077|1091|1098)\b)/g) ?? [];
  for (const rawNum of digitsMatches) {
    const clean = rawNum.replace(/[^+0-9]/g, "");
    if (!clean) continue;
    const isShortEmergency = SHORT_EMERGENCY_NUMBERS.has(clean);
    const isPhoneLength = clean.length >= 5;
    if ((isShortEmergency || isPhoneLength) && !allowedPhones.has(clean)) {
      return {
        safeReply: toolOut.summary,
        blockedReason: `Unsupported emergency/telephone number '${rawNum}' blocked by factual validation gate.`,
      };
    }
  }

  // Validate proper facility phrases mentioned against verified referencedPlaces
  const allowedPlaceText = toolOut.referencedPlaces
    .flatMap((p) => [p.name ?? "", p.localName ?? "", p.district ?? "", p.state ?? "", ...p.altNames])
    .join(" ")
    .toLowerCase();
  const facilityPhraseRegex = /\b([A-Z][A-Za-z0-9'&-]{2,}(?:\s+[A-Z][A-Za-z0-9'&-]{2,}){0,3}\s+(?:Hospital|Clinic|Medical|Centre|Center|Dispensary|Hotel|Residency|Lodge|Inn|Fuel|Petrol|Pump|Garage|Workshop|Service|Pharmacy|Police|Fire|Station|Dhaba|Restaurant))\b/g;
  for (const m of cleanProposed.matchAll(facilityPhraseRegex)) {
    const phrase = m[1].trim();
    const tokens = phrase
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => !["hospital", "clinic", "medical", "centre", "center", "dispensary", "hotel", "residency", "lodge", "inn", "fuel", "petrol", "pump", "garage", "workshop", "service", "pharmacy", "police", "fire", "station", "dhaba", "restaurant"].includes(t));
    if (toolOut.referencedPlaces.length === 0 || (tokens.length > 0 && !tokens.every((t) => allowedPlaceText.includes(t)))) {
      return {
        safeReply: toolOut.summary,
        blockedReason: `Unverified facility name '${phrase}' blocked by factual validation gate.`,
      };
    }
  }

  // Validate navigation turn directions, road names, and numeric distances against verified tool evidence
  const verifiedInstr = String(toolOut.data.instruction ?? "").toLowerCase();
  const verifiedFollow = String(toolOut.data.followingInstruction ?? "").toLowerCase();
  const verifiedRoadNames = [
    String(toolOut.data.roadName ?? ""),
    ...toolOut.referencedPlaces.map((p) => p.roadAssociation ?? ""),
    toolOut.summary,
  ]
    .join(" ")
    .toLowerCase();
  const combinedNav = `${verifiedInstr} ${verifiedFollow}`;
  const turnTokens = ["turn left", "turn right", "sharp left", "sharp right", "slight left", "slight right", "u-turn", "roundabout"];
  for (const tk of turnTokens) {
    if (cleanProposed.toLowerCase().includes(tk) && !combinedNav.includes(tk)) {
      return {
        safeReply: toolOut.summary,
        blockedReason: `Unsupported turn instruction '${tk}' blocked by factual validation gate.`,
      };
    }
  }
  const roadPhraseRegex = /\b([A-Z][A-Za-z0-9'-]{2,}(?:\s+[A-Z][A-Za-z0-9'-]{2,}){0,2}\s+(?:Highway|Expressway|Bypass|Corridor)|NH-?\d+[A-Z]?|SH-?\d+[A-Z]?)\b/g;
  for (const rm of cleanProposed.matchAll(roadPhraseRegex)) {
    const rName = rm[1].toLowerCase();
    if (!verifiedRoadNames.includes(rName) && !combinedNav.includes(rName)) {
      return {
        safeReply: toolOut.summary,
        blockedReason: `Unsupported road/highway name '${rm[1]}' blocked by factual validation gate.`,
      };
    }
  }
  const allowedNumbers: number[] = [];
  for (const key of ["remainingKm", "remainingMin", "distanceToTurnM", "distanceKm", "detourKm"]) {
    const val = toolOut.data[key];
    if (typeof val === "number" && Number.isFinite(val)) allowedNumbers.push(val);
  }
  if (typeof toolOut.data.distanceToTurnM === "number") {
    allowedNumbers.push(Number((toolOut.data.distanceToTurnM / 1000).toFixed(1)));
  }
  const hasDistanceMetrics = /\b(\d+(?:\.\d+)?)\s*(?:km|kilometres?|kilometers?|m|metres?|meters?)\b/gi;
  for (const dm of cleanProposed.matchAll(hasDistanceMetrics)) {
    const numVal = Number(dm[1]);
    if (Number.isFinite(numVal)) {
      const closeMatch =
        allowedNumbers.length > 0 &&
        allowedNumbers.some((a) => Math.abs(a - numVal) <= Math.max(0.3, a * 0.12));
      if (!closeMatch) {
        return {
          safeReply: toolOut.summary,
          blockedReason: `Unsupported or modified distance '${dm[0]}' blocked by factual validation gate.`,
        };
      }
    }
  }

  // Validate operating-hours claims unless verified in referencedPlaces openingHours
  if (/\b(24\/7|open\s+24\s*hours?|24x7|open\s+now)\b/i.test(cleanProposed)) {
    const anyHours = toolOut.referencedPlaces.some((p) => Boolean(p.openingHours));
    if (!anyHours) {
      return {
        safeReply: toolOut.summary,
        blockedReason: "Unverified operating hours claim blocked by factual validation gate.",
      };
    }
  }

  return { safeReply: cleanProposed, blockedReason: null };
}
