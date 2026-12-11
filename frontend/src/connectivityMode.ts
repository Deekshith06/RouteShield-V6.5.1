/**
 * V5.2 Connectivity & Local Resource State Classifier.
 *
 * Separates raw technical connection telemetry (surfaced only under Developer /
 * Advanced Diagnostics) from clear plain-language user indicators (`Online`,
 * `Offline`, `Connection interrupted`, `Service unavailable`, `Rate limited`).
 * Never relies solely on `navigator.onLine`.
 */

export type OperatingConnectivityMode = "ONLINE" | "OFFLINE" | "DEGRADED_CONNECTION";

export type DetailedConnectionState =
  | "online_operational"
  | "offline_operational"
  | "internet_unavailable"
  | "backend_unreachable"
  | "geo_service_unavailable"
  | "rate_limited"
  | "auth_failure"
  | "request_timeout";

export type LocalDatabaseState = "ready" | "loading" | "missing" | "corrupt";

export interface ConnectionDiagnostic {
  mode: OperatingConnectivityMode;
  detailedState: DetailedConnectionState;
  userLabel: string;
  detailMessage: string;
  technicalCode: string;
  httpStatus: number | null;
  latencyMs: number | null;
  checkedAtIso: string;
}

export interface ConnectivitySnapshot {
  mode: OperatingConnectivityMode;
  navigatorOnline: boolean;
  apiReachable: boolean;
  lastProbeLatencyMs: number | null;
  checkedAtIso: string;
}

export function classifyConnectivityMode(params: {
  navigatorOnline: boolean;
  apiReachable: boolean;
  probeLatencyMs: number | null;
  consecutiveFailures: number;
  geoServiceAvailable?: boolean;
}): OperatingConnectivityMode {
  if (!params.navigatorOnline) return "OFFLINE";
  if (!params.apiReachable) {
    return "DEGRADED_CONNECTION";
  }
  if (params.geoServiceAvailable === false || (params.probeLatencyMs !== null && params.probeLatencyMs > 2500)) {
    return "DEGRADED_CONNECTION";
  }
  return "ONLINE";
}

export function diagnoseConnection(params: {
  navigatorOnline: boolean;
  apiReachable: boolean;
  httpStatus?: number | null;
  timedOut?: boolean;
  geoServiceAvailable?: boolean;
  probeLatencyMs: number | null;
  consecutiveFailures: number;
  offlineReady?: boolean;
  errorMessage?: string;
}): ConnectionDiagnostic {
  const checkedAtIso = new Date().toISOString();
  const httpStatus = params.httpStatus ?? null;

  if (!params.navigatorOnline) {
    return {
      mode: "OFFLINE",
      detailedState: params.offlineReady ? "offline_operational" : "internet_unavailable",
      userLabel: "Offline",
      detailMessage: params.offlineReady
        ? "Offline mode active using verified local maps and services."
        : "No internet connection detected.",
      technicalCode: params.offlineReady ? "OFFLINE_OPERATIONAL" : "INTERNET_UNAVAILABLE",
      httpStatus,
      latencyMs: params.probeLatencyMs,
      checkedAtIso,
    };
  }

  if (!params.apiReachable) {
    let detailedState: DetailedConnectionState = "backend_unreachable";
    let userLabel = "Connection interrupted";
    let detailMessage = params.errorMessage || "RouteShield API server could not be reached.";

    if (params.timedOut) {
      detailedState = "request_timeout";
      detailMessage = "Backend status check timed out; retrying automatically.";
    } else if (httpStatus === 429) {
      detailedState = "rate_limited";
      userLabel = "Rate limited";
      detailMessage = "Too many requests sent recently; automatic retry backoff is active.";
    } else if (httpStatus === 401 || httpStatus === 403) {
      detailedState = "auth_failure";
      userLabel = "Authentication required";
      detailMessage = "Sign-in or gateway authorization is required for online sync.";
    } else if (httpStatus && httpStatus >= 500) {
      detailedState = "backend_unreachable";
      detailMessage = `Backend service returned HTTP ${httpStatus}; retrying automatically.`;
    }

    return {
      mode: classifyConnectivityMode(params),
      detailedState,
      userLabel,
      detailMessage,
      technicalCode: detailedState.toUpperCase(),
      httpStatus,
      latencyMs: params.probeLatencyMs,
      checkedAtIso,
    };
  }

  if (params.geoServiceAvailable === false) {
    return {
      mode: "DEGRADED_CONNECTION",
      detailedState: "geo_service_unavailable",
      userLabel: "Service unavailable",
      detailMessage: "API server is reachable, but geographic routing graph is still initializing.",
      technicalCode: "GEO_SERVICE_UNAVAILABLE",
      httpStatus: httpStatus ?? 200,
      latencyMs: params.probeLatencyMs,
      checkedAtIso,
    };
  }

  if (params.probeLatencyMs !== null && params.probeLatencyMs > 2500) {
    return {
      mode: "DEGRADED_CONNECTION",
      detailedState: "online_operational",
      userLabel: "Online (slow)",
      detailMessage: `Connected with high latency (${params.probeLatencyMs} ms).`,
      technicalCode: "HIGH_LATENCY_ONLINE",
      httpStatus: httpStatus ?? 200,
      latencyMs: params.probeLatencyMs,
      checkedAtIso,
    };
  }

  return {
    mode: "ONLINE",
    detailedState: "online_operational",
    userLabel: "Online",
    detailMessage: "Connected to RouteShield geographic services.",
    technicalCode: "ONLINE_OPERATIONAL",
    httpStatus: httpStatus ?? 200,
    latencyMs: params.probeLatencyMs,
    checkedAtIso,
  };
}

export async function probeApiHealth(timeoutMs = 3500): Promise<{
  ok: boolean;
  latencyMs: number;
  httpStatus: number | null;
  timedOut: boolean;
}> {
  const t0 = performance.now();
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);
  try {
    const res = await fetch("/healthz", { cache: "no-store", signal: ctrl.signal });
    let healthy = false;
    if (res.ok && /\bapplication\/json\b/i.test(res.headers.get("content-type") ?? "")) {
      const body = await res.json().catch(() => null);
      healthy = body?.status === "ok" && body?.db === true && typeof body?.model_loaded === "boolean";
    }
    return { ok: healthy && !ctrl.signal.aborted, latencyMs: Math.round(performance.now() - t0), httpStatus: res.status, timedOut };
  } catch {
    return { ok: false, latencyMs: Math.round(performance.now() - t0), httpStatus: null, timedOut };
  } finally {
    globalThis.clearTimeout(timer);
  }
}
