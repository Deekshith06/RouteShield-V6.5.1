/**
 * Browser-safe Offline Routing Client executing A* inside a dedicated Web Worker
 * with transparent main-thread fallback in environments lacking Worker support (e.g., jsdom tests).
 */

import {
  buildOfflineGraphIndex,
  computeOfflineRoute,
  OfflineGraphIndex,
  OfflineGraphPack,
  OfflineRouteRequest,
  OfflineRouteResult,
} from "./offlineRouter";

export class OfflineRoutingClient {
  private worker: Worker | null = null;
  private lastPack: OfflineGraphPack | null = null;
  private fallbackIndex: OfflineGraphIndex | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (val: unknown) => void; reject: (err: Error) => void }
  >();

  constructor(preferWorker = true) {
    if (preferWorker && typeof Worker !== "undefined") {
      try {
        this.worker = new Worker(new URL("./workers/routingWorker.ts", import.meta.url), {
          type: "module",
        });
        this.worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; error?: string; result?: unknown }>) => {
          const msg = event.data;
          const entry = this.pending.get(msg.id);
          if (!entry) return;
          this.pending.delete(msg.id);
          if (!msg.ok) {
            entry.reject(new Error(msg.error || "Offline worker failure"));
          } else {
            entry.resolve(msg);
          }
        };
        this.worker.onerror = (err) => {
          for (const [, p] of this.pending) {
            p.reject(new Error(err.message || "Worker execution error"));
          }
          this.pending.clear();
        };
      } catch {
        this.worker = null;
      }
    }
  }

  async loadPack(pack: OfflineGraphPack): Promise<{ region: string; edgeCount: number }> {
    this.lastPack = pack;
    // Defer main-thread index construction when Web Worker handles routing, avoiding duplicate graph indexing at startup.
    if (!this.worker) {
      this.fallbackIndex = buildOfflineGraphIndex(pack);
      return { region: pack.region, edgeCount: pack.edge_count };
    }
    this.fallbackIndex = null;
    const id = this.nextId++;
    const res = await new Promise<{ region: string; edgeCount: number }>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.worker!.postMessage({ id, type: "load", pack });
    });
    return res;
  }

  getLoadedIndex(): OfflineGraphIndex | null {
    if (!this.fallbackIndex && this.lastPack) {
      this.fallbackIndex = buildOfflineGraphIndex(this.lastPack);
    }
    return this.fallbackIndex;
  }

  async computeRoute(req: OfflineRouteRequest): Promise<OfflineRouteResult> {
    if (!this.worker) {
      const idx = this.getLoadedIndex();
      if (!idx) {
        throw new Error("No offline graph pack loaded");
      }
      return computeOfflineRoute(idx, req);
    }
    const id = this.nextId++;
    const res = await new Promise<{ result: OfflineRouteResult }>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.worker!.postMessage({
        id,
        type: "route",
        req: {
          ...req,
          localBlockedKeys: req.localBlockedKeys ? Array.from(req.localBlockedKeys) : undefined,
          localSingleLaneKeys: req.localSingleLaneKeys ? Array.from(req.localSingleLaneKeys) : undefined,
        },
      });
    });
    return res.result;
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.lastPack = null;
    this.fallbackIndex = null;
    this.pending.clear();
  }
}
