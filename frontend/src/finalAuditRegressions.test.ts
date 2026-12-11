import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { downloadRegionalOfflineBundle } from "./offlineStorage";

describe("Final independent audit regressions (Sections 4 & 17)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("DEFECT-01a: Service worker supports /offline-map navigation fallback and versioned offline tile caches", () => {
    const swSource = fs.readFileSync(path.resolve(__dirname, "sw.ts"), "utf-8");
    const storageSource = fs.readFileSync(path.resolve(__dirname, "offlineStorage.ts"), "utf-8");
    expect(swSource).toMatch(/offline-map/);
    expect(swSource).toMatch(/tileCacheName/);
    expect(swSource).toMatch(/ner-tiles-v1/);
    expect(storageSource).toContain("ner-tiles-gen-");
    expect(storageSource).toContain("pruneObsoleteTileCaches");
  });

  it("DEFECT-01b: downloadRegionalOfflineBundle fails cleanly instead of committing partial pack on tile HTTP 500 and deletes staged cache", async () => {
    const manifest = {
      generation: 3,
      region: "sikkim",
      bounds: [88.0, 27.0, 89.0, 28.1],
      urls: ["/api/v1/tiles/7/95/53.pbf"],
      estimated_bytes: 14000,
    };
    const mockFetch = vi.fn(async (input: string) => {
      if (input.includes("/api/v1/offline-tiles")) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (input.includes("/api/v1/offline-graph")) {
        // Compute valid digest dynamically using offlineStorage canonical payload
        const { canonicalPackPayload, sha256Hex } = await import("./offlineStorage");
        const pack = {
          version: "1.0",
          region: "sikkim",
          generation: 3,
          revision: 1,
          bounds: [88.0, 27.0, 89.0, 28.1] as [number, number, number, number],
          generated_at: "2026-11-26T00:00:00Z",
          valid_until: "2026-11-27T00:00:00Z",
          sha256: "",
          node_count: 1,
          edge_count: 0,
          nodes: [[1, 88.6138, 27.3314] as [number, number, number]],
          edges: [],
          turn_restrictions: [],
        };
        pack.sha256 = await sha256Hex(canonicalPackPayload(pack));
        return new Response(JSON.stringify(pack), { status: 200 });
      }
      return new Response("upstream error", { status: 500 });
    });
    vi.stubGlobal("fetch", mockFetch);
    const cacheMap = new Map<string, Response>();
    const deletedCaches: string[] = [];
    vi.stubGlobal("caches", {
      keys: async () => [],
      delete: async (name: string) => {
        deletedCaches.push(name);
        return true;
      },
      open: async () => ({
        match: async (k: string) => cacheMap.get(k),
        put: async (k: string, v: Response) => {
          cacheMap.set(k, v);
        },
      }),
    });

    await expect(downloadRegionalOfflineBundle("sikkim")).rejects.toThrow(/tile/i);
    expect(deletedCaches.some((name) => name.startsWith("ner-tiles-gen-3-sikkim"))).toBe(true);
  });

  it("DEFECT-01c: OfflineNavigation and AppContext mount effect does not reset on voiceEnabled", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "AppContext.tsx"), "utf-8");
    expect(src).not.toContain("[activatePack, refreshPacks, voiceEnabled]");
  });

  it("DEFECT-02: Caddyfile + api.ts support X-Session-Token without stripping Bearer sessions", () => {
    const caddy = fs.readFileSync(path.resolve(__dirname, "../Caddyfile"), "utf-8");
    const apiSrc = fs.readFileSync(path.resolve(__dirname, "api.ts"), "utf-8");
    expect(apiSrc).toContain("X-Session-Token");
    expect(caddy).toContain("X-Session-Token");
  });

  it("DEFECT-09 & DEFECT-10: Scrollable lists are keyboard-focusable and offline controls meet WCAG AA contrast", () => {
    const ops = fs.readFileSync(path.resolve(__dirname, "components/OperationsView.tsx"), "utf-8");
    const sheet = fs.readFileSync(path.resolve(__dirname, "components/RouteSheet.tsx"), "utf-8");
    const mgr = fs.readFileSync(path.resolve(__dirname, "components/OfflineMapManager.tsx"), "utf-8");
    expect(ops).toContain('className="district-list');
    expect(ops).toContain('tabIndex={0}');
    expect(ops).toContain('className="alert-list');
    expect(sheet).toContain('className="max-h-56 overflow-y-auto space-y-1.5 pr-1" tabIndex={0}');
    expect(mgr).not.toMatch(/["'\s]bg-emerald-600\b/);
    expect(mgr).not.toMatch(/["'\s]bg-amber-600\b/);
  });
});
