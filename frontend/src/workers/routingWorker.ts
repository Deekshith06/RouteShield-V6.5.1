import {
  buildOfflineGraphIndex,
  computeOfflineRoute,
  OfflineGraphIndex,
  OfflineGraphPack,
  OfflineRouteRequest,
  OfflineRouteResult,
} from "../offlineRouter";

type WorkerRequest =
  | { id: number; type: "load"; pack: OfflineGraphPack }
  | {
      id: number;
      type: "route";
      req: Omit<OfflineRouteRequest, "localBlockedKeys" | "localSingleLaneKeys"> & {
        localBlockedKeys?: string[];
        localSingleLaneKeys?: string[];
      };
    };

type WorkerResponse =
  | { id: number; ok: true; kind: "loaded"; region: string; edgeCount: number }
  | { id: number; ok: true; kind: "routed"; result: OfflineRouteResult }
  | { id: number; ok: false; error: string };

let activeIndex: OfflineGraphIndex | null = null;

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === "load") {
      activeIndex = buildOfflineGraphIndex(msg.pack);
      const reply: WorkerResponse = {
        id: msg.id,
        ok: true,
        kind: "loaded",
        region: msg.pack.region,
        edgeCount: msg.pack.edge_count,
      };
      self.postMessage(reply);
      return;
    }
    if (!activeIndex) {
      throw new Error("No offline graph pack loaded inside routing worker");
    }
    const result = computeOfflineRoute(activeIndex, {
      ...msg.req,
      localBlockedKeys: msg.req.localBlockedKeys ? new Set(msg.req.localBlockedKeys) : undefined,
      localSingleLaneKeys: msg.req.localSingleLaneKeys ? new Set(msg.req.localSingleLaneKeys) : undefined,
    });
    const reply: WorkerResponse = { id: msg.id, ok: true, kind: "routed", result };
    self.postMessage(reply);
  } catch (err) {
    const reply: WorkerResponse = {
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(reply);
  }
};
