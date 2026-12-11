import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAuthSession, getAuthSession, setAuthSession } from "./authSession";
import { db, enqueue, flushReports } from "./db";
import { astarSearch, buildOfflineGraphIndex, type OfflineGraphPack } from "./offlineRouter";
import {
  VERSIONED_TILE_CACHE_PREFIX,
  canonicalPackPayload,
  downloadRegionalOfflineBundle,
  pruneObsoleteTileCaches,
  sha256Hex,
} from "./offlineStorage";

describe("Public Release Hardening (PUBLIC-005, PUBLIC-006, PUBLIC-014)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    clearAuthSession();
  });

  beforeEach(async () => {
    clearAuthSession();
    await db.reports.clear();
    vi.stubGlobal("navigator", { ...navigator, onLine: false });
  });

  it("PUBLIC-005: downloads tiles into generation-scoped cache and prunes obsolete unreferenced caches", async () => {
    const manifest = {
      generation: 9,
      region: "sikkim",
      bounds: [88.0, 27.0, 89.0, 28.1],
      urls: ["/api/v1/tiles/7/95/53.pbf"],
      estimated_bytes: 14000,
    };
    const pack: OfflineGraphPack = {
      version: "1.0",
      region: "sikkim",
      generation: 9,
      revision: 4,
      bounds: [88.0, 27.0, 89.0, 28.1],
      generated_at: "2026-11-27T00:00:00Z",
      valid_until: "2026-11-28T00:00:00Z",
      sha256: "",
      node_count: 1,
      edge_count: 0,
      nodes: [[1, 88.6138, 27.3314]],
      edges: [],
      turn_restrictions: [],
    };
    pack.sha256 = await sha256Hex(canonicalPackPayload(pack));

    const createdCaches = new Map<string, Map<string, Response>>();
    createdCaches.set("ner-tiles-v1", new Map());
    createdCaches.set(`${VERSIONED_TILE_CACHE_PREFIX}1-sikkim-old`, new Map());

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.includes("/api/v1/offline-tiles")) {
          return new Response(JSON.stringify(manifest), { status: 200 });
        }
        if (input.includes("/api/v1/offline-graph")) {
          return new Response(JSON.stringify(pack), { status: 200 });
        }
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "Content-Type": "application/x-protobuf" },
        });
      }),
    );

    vi.stubGlobal("caches", {
      keys: async () => Array.from(createdCaches.keys()),
      delete: async (name: string) => createdCaches.delete(name),
      open: async (name: string) => {
        if (!createdCaches.has(name)) createdCaches.set(name, new Map());
        const store = createdCaches.get(name)!;
        return {
          match: async (k: string) => store.get(k),
          put: async (k: string, v: Response) => {
            store.set(k, v);
          },
        };
      },
    });

    const meta = await downloadRegionalOfflineBundle("sikkim");
    expect(meta.tileCacheName).toMatch(new RegExp(`^${VERSIONED_TILE_CACHE_PREFIX}9-sikkim-r4`));
    // Obsolete legacy cache must be garbage-collected after atomic promotion
    expect(createdCaches.has("ner-tiles-v1")).toBe(false);
    expect(createdCaches.has(`${VERSIONED_TILE_CACHE_PREFIX}1-sikkim-old`)).toBe(false);
    expect(await pruneObsoleteTileCaches()).toBe(0);
  });

  it("PUBLIC-006: Web Worker offlineRouter enforces way-via turn restrictions and multi-way osm_ids", () => {
    const pack: OfflineGraphPack = {
      version: "1.0",
      region: "test",
      generation: 1,
      revision: 1,
      bounds: [91.6, 26.0, 91.8, 26.2],
      generated_at: "2026-11-27T00:00:00Z",
      valid_until: "2026-11-28T00:00:00Z",
      sha256: "0".repeat(64),
      node_count: 5,
      edge_count: 5,
      nodes: [
        [1, 91.700, 26.100],
        [2, 91.702, 26.100],
        [3, 91.704, 26.100],
        [4, 91.706, 26.100],
        [5, 91.704, 26.105],
      ],
      edges: [
        [1, 1, 2, 100, 50, 2, 0.05, 0.01, false, false, false, true, null, null, 10, "W10", null, "k1", null, [10]],
        [2, 2, 3, 100, 50, 2, 0.05, 0.01, false, false, false, true, null, null, 20, "W20", null, "k2", null, [20]],
        [3, 3, 4, 150, 50, 2, 0.05, 0.01, false, false, false, true, null, null, 30, "W30", null, "k3", null, [30]],
        [4, 2, 5, 900, 50, 2, 0.05, 0.01, false, false, false, true, null, null, 25, "W25", null, "k4", null, [25]],
        [5, 5, 4, 900, 50, 2, 0.05, 0.01, false, false, false, true, null, null, 35, "W35", null, "k5", null, [35]],
      ],
      turn_restrictions: [[10, 0, 30, "no_left_turn", "way", [20], "all"]],
    };
    const index = buildOfflineGraphIndex(pack);
    const edges = astarSearch(index, 1, 4, 1.0, "fastest", {
      origin: { lon: 91.700, lat: 26.100 },
      destination: { lon: 91.706, lat: 26.100 },
      mode: "fastest",
      riskAversion: "balanced",
    });
    expect(edges.map((e) => e.id)).toEqual([1, 4, 5]);
  });

  it("PUBLIC-014: isolates outbox drafts by operator username and preserves pending reports on HTTP 401", async () => {
    const idA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const idB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    setAuthSession({ access_token: "tok-a", username: "field_a", role: "Field Engineer" });
    await enqueue(
      {
        id: idA,
        position: { lon: 91.7458, lat: 26.1445 },
        incident_type: "landslide",
        severity: 4,
        passability: "blocked",
        reported_at: "2026-11-27T01:00:00Z",
      },
      null,
    );
    await enqueue(
      {
        id: idB,
        position: { lon: 91.75, lat: 26.15 },
        incident_type: "pothole",
        severity: 2,
        passability: "passable",
        reported_at: "2026-11-27T01:00:00Z",
      },
      null,
      undefined,
      "field_b",
    );

    // Expired/unauthenticated flush receives 401 -> stops batch and preserves pending report untouched
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ detail: "Expired" }), { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    const done = await flushReports(true);
    expect(done).toBe(false);
    // Only field_a's owned report was attempted while field_b stayed isolated
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await db.reports.get(idA))?.state).toBe("pending");
    expect((await db.reports.get(idB))?.state).toBe("pending");
    clearAuthSession();
    expect(getAuthSession()).toBeNull();
  });
});
