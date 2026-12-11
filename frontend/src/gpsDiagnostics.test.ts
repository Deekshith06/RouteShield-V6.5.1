import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  exportTrackAsGpx,
  GpsDiagnosticsController,
  validatePositionFix,
} from "./gpsDiagnostics";

describe("gpsDiagnostics", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-15T10:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("rejects corrupt coordinates, null-island, and implausible jumps", () => {
    const now = Date.now();
    expect(
      validatePositionFix({ lon: Number.NaN, lat: 26.1, accuracyM: 12, timestampMs: now }).fix,
    ).toBeNull();
    expect(
      validatePositionFix({ lon: 0, lat: 0, accuracyM: 12, timestampMs: now }).fix,
    ).toBeNull();
    expect(
      validatePositionFix({ lon: 91.7, lat: 26.1, accuracyM: -5, timestampMs: now }).fix,
    ).toBeNull();

    const first = validatePositionFix({
      lon: 91.7362,
      lat: 26.1445,
      accuracyM: 8,
      timestampMs: now - 2000,
    }).fix;
    expect(first).not.toBeNull();

    // 100 km jump in 2 seconds with poor accuracy is rejected cleanly
    const jump = validatePositionFix(
      { lon: 92.7362, lat: 26.1445, accuracyM: 25, timestampMs: now },
      first,
      now,
    );
    expect(jump.fix).toBeNull();
    expect(jump.rejectionReason).toContain("Implausible");
  });

  it("classifies browser geolocation honestly and flags stale/poor fixes", () => {
    const now = Date.now();
    const poor = validatePositionFix(
      { lon: 91.73, lat: 26.14, accuracyM: 240, timestampMs: now, source: "browser_geolocation" },
      null,
      now,
    ).fix;
    expect(poor?.source).toBe("browser_geolocation");
    expect(poor?.quality).toBe("poor");
    expect(poor?.warnings[0]).toContain("Low horizontal accuracy");

    const stale = validatePositionFix(
      { lon: 91.73, lat: 26.14, accuracyM: 10, timestampMs: now - 35_000 },
      null,
      now,
    ).fix;
    expect(stale?.quality).toBe("stale");
  });

  it("tracks lifecycle, battery throttling, listener cleanup, and valid GPX/JSON export", () => {
    const clearWatch = vi.fn();
    const watchPosition = vi.fn().mockReturnValue(77);
    vi.stubGlobal("navigator", {
      geolocation: { watchPosition, clearWatch },
    });

    const ctrl = new GpsDiagnosticsController(100);
    const updates: number[] = [];
    const unsub = ctrl.subscribe((st) => updates.push(st.trackLength));

    ctrl.start();
    expect(watchPosition).toHaveBeenCalledTimes(1);

    ctrl.ingestRawPosition({
      lon: 91.7362,
      lat: 26.1445,
      accuracyM: 11,
      altitudeM: 58,
      timestampMs: Date.now(),
      source: "browser_geolocation",
    });
    expect(ctrl.getTrack()).toHaveLength(1);

    const gpx = exportTrackAsGpx(ctrl.getTrack(), "Guwahati-Test");
    expect(gpx).toContain("<gpx version=\"1.1\"");
    expect(gpx).toContain("<trkpt lat=\"26.144500\" lon=\"91.736200\">");
    expect(gpx).toContain("source=browser_geolocation");

    const diag = JSON.parse(ctrl.exportDiagnosticsJson());
    expect(diag.disclaimer).toContain("not raw satellite GNSS");
    expect(diag.track).toHaveLength(1);

    ctrl.setBatterySaver(true);
    expect(clearWatch).toHaveBeenCalledWith(77);
    expect(watchPosition).toHaveBeenCalledTimes(2);

    unsub();
    ctrl.stop();
    expect(clearWatch).toHaveBeenCalledTimes(2);
    expect(updates.length).toBeGreaterThanOrEqual(2);
  });
});
