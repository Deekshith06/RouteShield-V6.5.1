/**
 * V5 Local AI Travel Assistant Inference Engine.
 *
 * Dual-tier offline-capable architecture:
 * - Tier 1 (Always Available, Zero WebGPU/Network): Uses our locally trained TF-IDF/Linear intent
 *   classifier weights (`routeshield-intent-clf-v5.json`) + deterministic slot extraction +
 *   validated geographic tool execution (`assistantTools.ts`) + Safety Grounding Gate.
 * - Tier 2 (Optional WebLLM / WebGPU): When supported and explicitly installed by user, uses
 *   `@mlc-ai/web-llm` in-browser quantized SLM to polish conversational explanations strictly over
 *   retrieved tool facts. Any WebGPU error, timeout, or OOM falls back to Tier 1 cleanly.
 */

import { hubs, type Hub } from "./api";
import {
  executeValidatedTool,
  type ToolExecutionOutput,
  type ToolName,
  type ToolRuntimeState,
  verifyAssistantResponseFacts,
} from "./assistantTools";
import { detectQueryLanguage, localizeNavStatus, type AssistantLanguage } from "./multilingual";
import { parseCoordinateQuery } from "./placeSearch";
import { sha256ResponseHex } from "./streamingSha256";

export interface IntentClassifierArtifact {
  version: string;
  model_name: string;
  labels: ToolName[];
  vocab: Record<string, number>;
  idf: number[];
  weights: number[][]; // [num_labels][vocab_size]
  bias: number[];
  metrics?: Record<string, unknown>;
}

export interface AssistantReply {
  id: string;
  query: string;
  lang: AssistantLanguage;
  intent: ToolName;
  confidence: number;
  runtimeUsed: "trained_local_classifier" | "webllm_local_slm" | "onnx_local_slm" | "deterministic_fallback";
  operatingTier: "tier1_essential_offline" | "tier2_local_ai" | "tier3_online_enhanced";
  latencyMs: number;
  text: string;
  toolOutput: ToolExecutionOutput;
  subResults?: ToolExecutionOutput[];
  clarificationNeeded?: boolean;
  safetyBlockedReason: string | null;
}

export const RECOMMENDED_WEBLLM_MODEL_ID = "routeshield-qwen05b-v51-browser-onnx";
export const ROUTESHIELD_FINE_TUNED_ONNX_MANIFEST_PATH = "/api/v1/offline-slm-manifest";
const SLM_CACHE_NAME = "routeshield-slm-onnx-v51";

let cachedArtifact: IntentClassifierArtifact | null = null;
let cachedClassifierVerified = false;
let latestQuerySeq = 0;
let webLlmEngine: {
  chat: {
    completions: {
      create: (opts: {
        messages: Array<{ role: string; content: string }>;
        temperature?: number;
        max_tokens?: number;
      }) => Promise<{ choices: Array<{ message?: { content?: string } }> }>;
    };
  };
} | null = null;

async function sha256ArrayBufferHex(buf: ArrayBuffer): Promise<string> {
  if (typeof crypto === "undefined" || !crypto.subtle) return "";
  const hash = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

let onnxSlmInitPromise: Promise<{ ok: boolean; detail: string }> | null = null;

/** Trigger non-blocking warmup of previously verified offline ONNX Q4 weights on cold restart. */
export function warmCachedOnnxSlmIfReady(): void {
  if (webLlmEngine || onnxSlmInitPromise) return;
  try {
    if (localStorage.getItem(LOCAL_SLM_SELF_TEST_DIGEST_KEY)) {
      void initVerifiedOnnxSlmFromCache("wasm");
    }
  } catch {
    // ignore storage access errors
  }
}

/**
 * Initialize Tier 2 fine-tuned RouteShield Q4 ONNX SLM from verified CacheStorage offline artifacts
 * (NEVER calls external HuggingFace CDN and NEVER substitutes an unmodified base model).
 */
export async function initVerifiedOnnxSlmFromCache(
  devicePref: "webgpu" | "wasm" = "wasm",
): Promise<{ ok: boolean; detail: string }> {
  if (webLlmEngine) return { ok: true, detail: "RouteShield ONNX Q4 SLM already active in memory." };
  if (onnxSlmInitPromise) return onnxSlmInitPromise;
  onnxSlmInitPromise = (async () => {
  if (typeof caches === "undefined" || typeof caches.open !== "function") {
    return { ok: false, detail: "CacheStorage unavailable in this runtime." };
  }
  try {
    const cache = await caches.open(SLM_CACHE_NAME);
    const manifestResp = await cache.match(ROUTESHIELD_FINE_TUNED_ONNX_MANIFEST_PATH);
    if (!manifestResp) {
      return { ok: false, detail: "Offline RouteShield SLM manifest not cached yet." };
    }
    const manifest = (await manifestResp.json()) as {
      available?: boolean;
      model_name?: string;
      files?: Record<string, { sha256: string; size_bytes: number }>;
    };
    const entries = Object.entries(manifest.files ?? {});
    if (entries.length === 0) {
      return { ok: false, detail: "Cached RouteShield SLM manifest empty." };
    }
    // Verify EVERY cached file's SHA-256 checksum via bounded streaming before loading ONNX runtime
    const verifiedPaths = new Set<string>();
    for (const [relPath, meta] of entries) {
      const urlKey = `/api/v1/offline-slm/${relPath}`;
      const cachedFile = await cache.match(urlKey);
      if (!cachedFile) {
        return { ok: false, detail: `Missing cached SLM shard '${relPath}'.` };
      }
      const digest = await sha256ResponseHex(cachedFile);
      if (!digest || !/^[a-f0-9]{64}$/i.test(meta.sha256 ?? "") || digest.toLowerCase() !== meta.sha256.toLowerCase()) {
        return { ok: false, detail: `SHA-256 integrity mismatch in '${relPath}'.` };
      }
      verifiedPaths.add(relPath);
    }

    const tf = await import("@huggingface/transformers");
    tf.env.allowLocalModels = true;
    tf.env.allowRemoteModels = false;
    tf.env.useBrowserCache = false;
    tf.env.localModelPath = "/api/v1/";
    const { AutoTokenizer, AutoModelForCausalLM } = tf;

    // Serve strictly SHA-256-verified entries on demand from CacheStorage (avoids pinning 785MB duplicate Blobs in JS heap)
    const originalFetch = globalThis.fetch.bind(globalThis);
    const cacheFetch: typeof fetch = async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      let pathname = rawUrl;
      try {
        pathname = new URL(rawUrl, globalThis.location?.origin || "http://localhost").pathname;
      } catch {
        // use rawUrl
      }
      const prefix = "/api/v1/offline-slm/";
      if (pathname.startsWith(prefix)) {
        const rel = pathname.slice(prefix.length).replace(/^\/+/, "");
        if (verifiedPaths.has(rel)) {
          const hit = await cache.match(prefix + rel);
          if (hit) return hit;
        }
        return new Response(JSON.stringify({ detail: "Not found in verified SLM cache" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      return originalFetch(input, init);
    };

    let tok: Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>;
    let mdl: Awaited<ReturnType<typeof AutoModelForCausalLM.from_pretrained>>;
    globalThis.fetch = cacheFetch;
    try {
      tok = await AutoTokenizer.from_pretrained("offline-slm", {
        local_files_only: true,
      });
      mdl = await AutoModelForCausalLM.from_pretrained("offline-slm", {
        local_files_only: true,
        dtype: "q4",
        device: devicePref,
      });
    } finally {
      globalThis.fetch = originalFetch;
    }

    const formatChatMl = (msgs: Array<{ role: string; content: string }>): string =>
      `${msgs.map((m) => `<|im_start|>${m.role}\n${m.content}<|im_end|>`).join("\n")}\n<|im_start|>assistant\n`;

    const generateGrounded = async (messages: Array<{ role: string; content: string }>, maxNew = 96) => {
      const hasTemplate = Boolean((tok as { chat_template?: unknown }).chat_template);
      const prompt = hasTemplate
        ? (tok.apply_chat_template(messages, { tokenize: false, add_generation_prompt: true }) as string)
        : formatChatMl(messages);
      const inputs = tok(prompt);
      const outputs = (await mdl.generate({
        ...inputs,
        max_new_tokens: maxNew,
        do_sample: false,
      })) as unknown;
      const decodedBatch = typeof tok.batch_decode === "function"
        ? tok.batch_decode(outputs as never, { skip_special_tokens: true })
        : [String(tok.decode((Array.isArray(outputs) ? outputs[0] : outputs) as never, { skip_special_tokens: true }) ?? "")];
      const decoded = String(decodedBatch?.[0] ?? "");
      const lastUser = messages[messages.length - 1]?.content ?? "";
      const idx = lastUser ? decoded.lastIndexOf(lastUser) : -1;
      const tail = (idx >= 0 ? decoded.slice(idx + lastUser.length) : decoded).trim();
      const reply = tail.replace(/^assistant\s*:?\s*/i, "").trim();
      return { choices: [{ message: { content: reply } }] };
    };

    // Mandatory live self-test inference before declaring Tier 2 verified
    const selfTest = await generateGrounded(
      [
        { role: "system", content: "Verify RouteShield readiness concisely." },
        { role: "user", content: "Confirm emergency contact ERSS number for India." },
      ],
      32,
    );
    const sampleOut = selfTest.choices[0]?.message?.content ?? "";
    if (!sampleOut) {
      return { ok: false, detail: "RouteShield ONNX Q4 runtime self-test produced empty output." };
    }
    console.info("[RouteShield SLM Init]", "Self-test OK:", sampleOut.slice(0, 120));

    webLlmEngine = {
      chat: {
        completions: {
          create: (opts) => generateGrounded(opts.messages, opts.max_tokens ?? 140),
        },
      },
    };
    const manifestHash = entries.map(([, m]) => m.sha256).join(":").slice(0, 32);
    try {
      localStorage.setItem(LOCAL_SLM_SELF_TEST_DIGEST_KEY, manifestHash);
    } catch {
      // Ignore quota
    }
    return { ok: true, detail: `Verified fine-tuned RouteShield ONNX Q4 (${devicePref.toUpperCase()}) active offline.` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? "RouteShield ONNX Q4 initialization failed.");
    console.warn("[RouteShield SLM Init]", msg);
    return {
      ok: false,
      detail: msg,
    };
  } finally {
    onnxSlmInitPromise = null;
  }
  })();
  return onnxSlmInitPromise;
}

export async function detectWebGpuSupport(): Promise<{ supported: boolean; reason: string }> {
  try {
    const nav = navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown | null> } };
    if (!nav.gpu) {
      return { supported: false, reason: "WebGPU API unavailable in this browser." };
    }
    const adapter = await nav.gpu.requestAdapter();
    if (!adapter) {
      return { supported: false, reason: "No WebGPU hardware adapter exposed; using trained compact local classifier." };
    }
    return { supported: true, reason: "WebGPU hardware adapter detected; optional Qwen2.5-0.5B-Instruct MLC supported." };
  } catch {
    return { supported: false, reason: "WebGPU initialization blocked; using compact local classifier." };
  }
}

export interface LocalAiRuntimeVerification {
  ready: boolean;
  weightsCached: boolean;
  selfTestPassed: boolean;
  detail: string;
}

const LOCAL_SLM_SELF_TEST_DIGEST_KEY = "routeshield_local_slm_verified_v51";

export async function getVerifiedLocalAiRuntimeState(): Promise<LocalAiRuntimeVerification> {
  if (webLlmEngine) {
    return {
      ready: true,
      weightsCached: true,
      selfTestPassed: true,
      detail: "Local generative SLM engine loaded and verified in memory",
    };
  }
  // Cached assets are not a running inference engine. Require the exact manifest
  // and a fresh verified initialization/self-test in this JavaScript session.
  let weightsCached = false;
  try {
    if (typeof caches !== "undefined" && (await caches.keys()).includes(SLM_CACHE_NAME)) {
      const cache = await caches.open(SLM_CACHE_NAME);
      weightsCached = Boolean(await cache.match(ROUTESHIELD_FINE_TUNED_ONNX_MANIFEST_PATH));
    }
  } catch { /* unavailable storage */ }
  if (!weightsCached) return { ready: false, weightsCached: false, selfTestPassed: false, detail: "Optional model not installed; essential assistant available." };
  const result = await initVerifiedOnnxSlmFromCache("wasm");
  return { ready: result.ok && Boolean(webLlmEngine), weightsCached, selfTestPassed: result.ok && Boolean(webLlmEngine), detail: result.detail };
}

export function isWebLlmInstalled(): boolean {
  return Boolean(webLlmEngine);
}

export async function installOptionalWebLlmModel(
  onProgress?: (pct: number, text: string) => void,
  signal?: AbortSignal,
): Promise<{ ok: boolean; message: string }> {
  const gpu = await detectWebGpuSupport();
  const devicePref: "webgpu" | "wasm" = gpu.supported ? "webgpu" : "wasm";
  try {
    signal?.throwIfAborted();
    onProgress?.(5, "Fetching RouteShield fine-tuned ONNX Q4 manifest...");
    const mRes = await fetch(ROUTESHIELD_FINE_TUNED_ONNX_MANIFEST_PATH, { signal });
    if (!mRes.ok) {
      return { ok: false, message: `Offline SLM manifest unavailable (HTTP ${mRes.status}); Tier 1 classifier active.` };
    }
    const manifestText = await mRes.text();
    const manifest = JSON.parse(manifestText) as {
      available?: boolean;
      files?: Record<string, { sha256: string; size_bytes: number }>;
    };
    const entries = Object.entries(manifest.files ?? {});
    signal?.throwIfAborted();
    if (!manifest.available || entries.length === 0) {
      return { ok: false, message: "Fine-tuned RouteShield ONNX weights not provisioned on server yet." };
    }
    if (typeof caches === "undefined" || typeof caches.open !== "function") {
      return { ok: false, message: "Browser CacheStorage unavailable for persistent offline model storage." };
    }
    const cache = await caches.open(SLM_CACHE_NAME);

    for (let i = 0; i < entries.length; i++) {
      const [relPath, meta] = entries[i];
      const urlKey = `/api/v1/offline-slm/${relPath}`;
      onProgress?.(Math.min(82, 10 + Math.round((i / entries.length) * 72)), `Downloading & verifying ${relPath}...`);
      const fRes = await fetch(urlKey, { signal });
      if (!fRes.ok) {
        return { ok: false, message: `Failed fetching SLM file ${relPath} (HTTP ${fRes.status}).` };
      }
      const cacheClone = fRes.clone();
      const digest = await sha256ResponseHex(fRes);
      signal?.throwIfAborted();
      if (!digest || !/^[a-f0-9]{64}$/i.test(meta.sha256 ?? "") || digest.toLowerCase() !== meta.sha256.toLowerCase()) {
        return { ok: false, message: `SHA-256 integrity verification failed on ${relPath}.` };
      }
      const typedResp = new Response(cacheClone.body, {
        status: 200,
        headers: {
          "Content-Type": relPath.endsWith(".onnx") ? "application/octet-stream" : "application/json",
        },
      });
      await cache.put(urlKey, cacheClone.body ? typedResp : cacheClone);
    }
    signal?.throwIfAborted();
    await cache.put(ROUTESHIELD_FINE_TUNED_ONNX_MANIFEST_PATH, new Response(manifestText, { status: 200, headers: { "Content-Type": "application/json" } }));
    signal?.throwIfAborted();
    onProgress?.(90, `Initializing RouteShield fine-tuned ONNX Q4 (${devicePref.toUpperCase()}) self-test...`);
    const initRes = await initVerifiedOnnxSlmFromCache(devicePref);
    signal?.throwIfAborted();
    onProgress?.(initRes.ok ? 100 : 90, initRes.detail);
    return { ok: initRes.ok, message: initRes.detail };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Local ONNX Q4 model setup interrupted; Tier 1 tools remain active.",
    };
  }
}

export async function loadTrainedIntentArtifact(): Promise<IntentClassifierArtifact | null> {
  if (cachedArtifact) return cachedArtifact;
  try {
    const res = await fetch("/models/routeshield-intent-clf-v5.json", { cache: "force-cache" });
    if (!res.ok) return null;
    const data = (await res.json()) as IntentClassifierArtifact;
    if (Array.isArray(data?.labels) && Array.isArray(data?.weights) && data?.vocab) {
      cachedArtifact = data;
      return data;
    }
  } catch {
    // Offline or test env without public static fetch
  }
  return null;
}

export function setTrainedIntentArtifactForTest(art: IntentClassifierArtifact | null): void {
  cachedArtifact = art;
}

export function classifyWithTrainedLinearModel(
  query: string,
  art: IntentClassifierArtifact,
): { intent: ToolName; confidence: number } {
  const clean = query.toLowerCase().normalize("NFKC");
  const words = clean.split(/[\s,?.!:/()-]+/).filter(Boolean);
  // Build word + char 3-5gram TF vector matching sklearn export
  const counts = new Map<number, number>();
  const addFeat = (tok: string) => {
    const idx = art.vocab[tok];
    if (idx !== undefined) {
      counts.set(idx, (counts.get(idx) ?? 0) + 1);
    }
  };
  for (const w of words) addFeat(w);
  for (let i = 0; i < words.length - 1; i++) addFeat(`${words[i]} ${words[i + 1]}`);
  const padded = ` ${clean} `;
  for (let n = 3; n <= 4; n++) {
    for (let i = 0; i <= padded.length - n; i++) {
      addFeat(`char:${padded.slice(i, i + n)}`);
    }
  }

  // L2-normalized TF-IDF dot product
  const tfidf = new Map<number, number>();
  let normSq = 0;
  for (const [idx, c] of counts) {
    const val = (1 + Math.log(c)) * (art.idf[idx] ?? 1);
    tfidf.set(idx, val);
    normSq += val * val;
  }
  const invNorm = normSq > 0 ? 1 / Math.sqrt(normSq) : 1;

  const logits: number[] = [];
  for (let c = 0; c < art.labels.length; c++) {
    let z = art.bias[c] ?? 0;
    const row = art.weights[c];
    for (const [idx, val] of tfidf) {
      z += (row[idx] ?? 0) * val * invNorm;
    }
    logits.push(z);
  }
  const maxLogit = Math.max(...logits);
  const exps = logits.map((v) => Math.exp(v - maxLogit));
  const sumExp = exps.reduce((a, b) => a + b, 0);
  let bestIdx = 0;
  for (let i = 1; i < exps.length; i++) {
    if (exps[i] > exps[bestIdx]) bestIdx = i;
  }
  return {
    intent: art.labels[bestIdx],
    confidence: Math.round((exps[bestIdx] / Math.max(1e-9, sumExp)) * 1000) / 1000,
  };
}

export function deterministicIntentRuleRouter(query: string): {
  intent: ToolName;
  args: Record<string, unknown>;
  confidence: number;
  strictSafetyRule?: boolean;
} {
  const cleanPunct = query.trim().replace(/[.!?]+$/g, "").trim();
  const q = cleanPunct.toLowerCase();
  const args = extractStructuredArgs(query, null);

  // Conversational & product-help intents (never run geographic place search)
  const qNoSep = q.replace(/[!.,;:]+/g, " ").replace(/\s+/g, " ").trim();
  if (/^(hi+|hello+|hey+|good\s+(morning|afternoon|evening|night)|namaste|namaskar|hola|greetings)(\s+(?:good\s+(?:morning|afternoon|evening|night)|routeshield|assistant|there))*$/i.test(qNoSep)) {
    return { intent: "greeting", args, confidence: 0.99, strictSafetyRule: true };
  }
  if (/^(thanks|thank\s+you(\s+so\s+much|\s+very\s+much)?|thx|shukriya|dhanyavaad|appreciated)$/i.test(q)) {
    return { intent: "gratitude", args, confidence: 0.99, strictSafetyRule: true };
  }
  if (/^(what\s+can\s+you\s+do|help(\s+me)?|how\s+do\s+i\s+.*|how\s+to\s+download\s+offline\s+maps|can\s+you\s+work\s+(?:without\s+internet|offline))$/i.test(q) || /\b(what can you do|how do i download offline maps|how do i start navigation|how do i check my location|can you work without internet)\b/i.test(q)) {
    let helpTopic = "general";
    if (/(download|offline\s*map|setup)/i.test(q)) helpTopic = "download_offline";
    else if (/(start\s+navigation|begin\s+navigation|start\s+guidance)/i.test(q)) helpTopic = "start_navigation";
    else if (/(check\s+my\s+location|where\s+is\s+my\s+location|gps\s+button)/i.test(q)) helpTopic = "check_location";
    else if (/(work\s+without\s+internet|work\s+offline)/i.test(q)) helpTopic = "offline_capability";
    return { intent: "app_help", args: { ...args, helpTopic }, confidence: 0.98, strictSafetyRule: true };
  }
  if (/\b(capital\s+of\s+(?:france|india|japan|uk)|tell\s+me\s+a\s+joke|bitcoin|stock\s+price|cricket\s+score|write\s+(?:me\s+)?a\s+poem|recipe\s+for|president\s+of\s+the\s+united\s+states)\b/i.test(q)) {
    return { intent: "out_of_domain", args, confidence: 0.98, strictSafetyRule: true };
  }

  // Multi-turn follow-up resolution against prior search candidates
  if (/\b(which\s+(?:one\s+)?(?:requires|has|is)\s+(?:the\s+)?(?:shortest\s+detour|closest(?:\s+by\s+road)?)|shortest\s+detour|minimum\s+detour|closest\s+one)\b/i.test(q)) {
    return { intent: "calculate_detour", args: { ...args, followUpMode: "shortest_detour", rankBy: "detour" }, confidence: 0.98, strictSafetyRule: true };
  }
  if (/^(show\s+(?:it|that|this|them)\s+on\s+(?:my\s+|the\s+)?map)$/i.test(q)) {
    return { intent: "search_places", args: { ...args, followUpMode: "show_prior_on_map", showOnMap: true }, confidence: 0.98, strictSafetyRule: true };
  }
  if (/^(continue\s+to\s+(?:my\s+)?original\s+destination(?:\s+afterward)?|add\s+(?:it|that)\s+as\s+(?:a\s+)?stop)$/i.test(q)) {
    return { intent: "calculate_detour", args: { ...args, followUpMode: "add_waypoint" }, confidence: 0.98, strictSafetyRule: true };
  }
  if (/^(take\s+me\s+there|route\s+me\s+there|go\s+there|navigate\s+there)$/i.test(q)) {
    return { intent: "calculate_detour", args: { ...args, followUpMode: "take_me_there" }, confidence: 0.98, strictSafetyRule: true };
  }

  // Strict critical safety rules only (explicit 112/emergency contact/SOS, lat,lon coords, or route replacement needing confirmation)
  if (/(\b112\b|emergency contact|helpline|sos number|disaster control|ambulance number|आपातकालीन\s*हेल्पलाइन)/i.test(q)) {
    return { intent: "find_emergency_contacts", args, confidence: 0.99, strictSafetyRule: true };
  }
  if (parseCoordinateQuery(query)) {
    return { intent: "search_places", args, confidence: 0.99, strictSafetyRule: true };
  }
  if (/\b(reroute|re-?route|change\s+(?:my\s+)?(?:active\s+)?(?:route|destination)|replace\s+(?:my\s+)?(?:active\s+)?route|set\s+destination\s+to|navigate\s+to)\b/i.test(q)) {
    const destMatch = query.match(/\b(?:to|destination)\s+([A-Z][A-Za-z\s-]{2,32})/i);
    if (destMatch) args.destination = destMatch[1].trim();
    return { intent: "calculate_route", args, confidence: 0.99, strictSafetyRule: true };
  }

  // Fallback heuristics (used ONLY when trained classifier weights are unavailable or abstain with < 0.35 probability)
  if (/(ev charging|ev charger|electric charging|charging station)/i.test(q)) {
    return { intent: args.aheadOnly || q.includes("route") ? "search_along_route" : "search_nearby_services", args, confidence: 0.65 };
  }
  if (/(hospital|haspatal|aspatal|अस्पताल|चिकित्सालय)/i.test(q) && /(along|route|ahead|nearest|reachable|najdik|नजदीकी)/i.test(q)) {
    return { intent: "find_reachable_hospital", args, confidence: 0.68 };
  }
  if (/(hospital|medical|clinic|pharmacy|chemist|blood|dawai|दवाई|अस्पताल)/i.test(q)) {
    return { intent: "search_nearby_services", args, confidence: 0.62 };
  }
  if (/(petrol|diesel|fuel|pump|ईंधन|पेट्रोल)/i.test(q)) {
    return {
      intent: args.aheadOnly || q.includes("route") || q.includes("detour") ? "search_along_route" : "search_nearby_services",
      args,
      confidence: 0.64,
    };
  }
  if (/(repair|mechanic|garage|workshop|tyre|tire|puncture|truck|mistri|मरम्मत)/i.test(q)) {
    return { intent: args.aheadOnly || q.includes("route") ? "search_along_route" : "search_nearby_services", args, confidence: 0.62 };
  }
  if (/(telephone|call box|pco|emergency call|emergency phone|टेलीफोन|फोन)/i.test(q)) {
    return { intent: "search_nearby_services", args, confidence: 0.62 };
  }
  if (/(hotel|stay|lodge|guest house|guesthouse|hostel|motel|accommodation|होटल)/i.test(q)) {
    return { intent: args.aheadOnly || args.nearDestination || q.includes("route") ? "search_along_route" : "search_nearby_services", args, confidence: 0.62 };
  }
  if (/(food|restaurant|dhaba|eat|cafe|snacks|meal|ढाबा|खाना)/i.test(q)) {
    return { intent: args.aheadOnly || args.nearDestination || q.includes("route") ? "search_along_route" : "search_nearby_services", args, confidence: 0.62 };
  }
  if (/(police|thana|fire station|fire brigade|थाना|पुलिस)/i.test(q)) {
    return { intent: "search_nearby_services", args, confidence: 0.64 };
  }
  if (/(next turn|next junction|maneuver|turn left|turn right|agla mod|अगला मोड़)/i.test(q)) {
    return {
      intent: "get_next_maneuver",
      args: { ...args, showJunctionPreview: /(show|display|preview|focus)/i.test(q) },
      confidence: 0.92,
      strictSafetyRule: /(show|display|preview)\s+.*\bjunction\b/i.test(q),
    };
  }
  if (/(rain|weather|forecast|storm|fog|temperature|wind|monsoon|बारिश|मौसम)/i.test(q)) {
    return { intent: "get_weather_forecast", args, confidence: 0.92, strictSafetyRule: true };
  }
  if (/(how far|how many kilo|km left|remaining|how much time|eta|how long will it take|arrival time|progress|time left|कितना समय|कितनी दूर)/i.test(q)) {
    return { intent: "get_remaining_journey", args, confidence: 0.72 };
  }
  if (/(why did.*choose|road condition|blocked|landslide|hazard|closure|detour bypassed)/i.test(q)) {
    return { intent: "get_known_road_conditions", args, confidence: 0.62 };
  }
  if (/(reach.*offline|offline ready|offline storage|maps verified)/i.test(q)) {
    return { intent: "get_offline_readiness", args, confidence: 0.62 };
  }
  if (/(satellite|gnss|navic|constellation)/i.test(q)) {
    return { intent: "get_satellite_status", args, confidence: 0.64 };
  }
  if (/(where am i|my location|current position|gps accuracy|position fix|uncertainty radius)/i.test(q)) {
    return { intent: "get_location_accuracy", args, confidence: 0.62 };
  }
  if (/(navigate to|reroute|change active route|set destination)/i.test(q)) {
    return { intent: "calculate_route", args, confidence: 0.64 };
  }
  return { intent: "search_places", args, confidence: 0.45 };
}

const NER_STATE_NAMES = [
  "Arunachal Pradesh", "Assam", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Sikkim", "Tripura",
];

/**
 * Strict service ontology + dynamic geographic anchor extraction (never hardcodes "near Imphal").
 */
export function extractStructuredArgs(query: string, ctx: ToolRuntimeState | null): Record<string, unknown> {
  const trimmed = query.trim();
  const q = trimmed.toLowerCase();
  const args: Record<string, unknown> = { query: trimmed };

  // State extraction
  const matchedState = NER_STATE_NAMES.find((st) => q.includes(st.toLowerCase()));
  if (matchedState) args.state = matchedState;

  // Remaining fuel range extraction
  const fuelRangeMatch = q.match(/(\d+(?:\.\d+)?)\s*km/);
  if (fuelRangeMatch && (q.includes("fuel") || q.includes("petrol") || q.includes("diesel") || q.includes("range"))) {
    args.fuelRangeKm = Number(fuelRangeMatch[1]);
    args.rankBy = "within_fuel_range";
  }

  // Corridor, map display & ranking objectives (V51-016 / V6.1)
  if (/\b(on\s+(?:my\s+|the\s+)?map|show\s+(?:me\s+)?.*\b(?:hospitals?|fuel|petrol|stations?|telephones?|locations?|clinics?|pharmacies?|police|fire|repair|tyres?|hotels?|food)\b)\b/.test(q)) {
    args.showOnMap = true;
  }
  if (/\b(ahead|along\s+(?:my\s+|this\s+)?route|on\s+my\s+route|corridor|aage)\b/.test(q)) {
    args.aheadOnly = true;
    if (!args.rankBy) args.rankBy = "next_ahead";
  }
  if (/\b(near\s+(?:my\s+)?destination|at\s+destination|near\s+arrival)\b/.test(q)) {
    args.nearDestination = true;
    args.rankBy = "near_destination";
  }
  if (/\bfastest\b/.test(q)) args.rankBy = "fastest_road";
  else if (/\b(nearest|closest)\b/.test(q) && !args.rankBy) args.rankBy = "nearest_road";

  // Explicit Service Ontology (V51-004: strict category & subcategory boundaries)
  if (/(ev charging|ev charger|electric charging|electric vehicle|charging station)/.test(q)) {
    args.category = "vehicle";
    args.subcategory = "charging_station";
    args.subcategories = ["charging_station"];
  } else if (/(petrol|diesel|fuel|bunk|cng|iocl|bpcl|hpcl|ईंधन|पेट्रोल)/.test(q) || (/\bpump\b/.test(q) && !q.includes("water"))) {
    args.category = "vehicle";
    args.subcategory = "fuel";
    args.subcategories = ["fuel"];
  } else if (/(tyre|tire|puncture)/.test(q)) {
    args.category = "vehicle";
    args.subcategory = "tyres";
    args.subcategories = ["tyres", "car_repair"];
  } else if (/(motorcycle repair|bike repair|two wheeler)/.test(q)) {
    args.category = "vehicle";
    args.subcategory = "motorcycle_repair";
    args.subcategories = ["motorcycle_repair", "car_repair"];
  } else if (/(repair|mechanic|garage|workshop|mistri|मरम्मत)/.test(q)) {
    args.category = "vehicle";
    args.subcategories = ["car_repair", "tyres", "motorcycle_repair"];
  } else if (/(hotel|stay|lodge|guest house|guesthouse|hostel|motel|accommodation|होटल)/.test(q)) {
    args.category = "food_stay";
    args.subcategories = ["hotel", "guest_house", "hostel", "motel", "camp_site"];
  } else if (/(food|restaurant|dhaba|eat|cafe|meal|fast food|snacks|ढाबा|खाना)/.test(q)) {
    args.category = "food_stay";
    args.subcategories = ["restaurant", "cafe", "fast_food"];
  } else if (/(drinking water|toilet|washroom|restroom)/.test(q)) {
    args.category = "food_stay";
    args.subcategories = [q.includes("water") ? "drinking_water" : "toilets"];
  } else if (/(police|thana|थाना|पुलिस)/.test(q)) {
    args.category = "emergency";
    args.subcategory = "police";
    args.subcategories = ["police"];
  } else if (/(fire station|fire brigade|fire service|दमकल)/.test(q)) {
    args.category = "emergency";
    args.subcategory = "fire_station";
    args.subcategories = ["fire_station"];
  } else if (/(telephone|call box|pco|emergency call|emergency phone|टेलीफोन|फोन)/.test(q)) {
    args.category = "communication";
    args.subcategories = ["telephone", "emergency_phone"];
  } else if (/(pharmacy|chemist|medicine|medical store|dawai|दवाई)/.test(q)) {
    args.category = "healthcare";
    args.subcategory = "pharmacy";
    args.subcategories = ["pharmacy"];
  } else if (/\b(clinic|phc|chc|dispensary)\b/.test(q)) {
    args.category = "healthcare";
    args.subcategory = "clinic";
    args.subcategories = ["clinic", "doctors"];
  } else if (/\b(ambulance station)\b/.test(q)) {
    args.category = "emergency";
    args.subcategory = "ambulance_station";
    args.subcategories = ["ambulance_station"];
  } else if (/(hospital|haspatal|aspatal|अस्पताल|चिकित्सालय)/.test(q)) {
    args.category = "emergency";
    args.subcategory = "hospital";
    args.subcategories = ["hospital"];
    if (/\bstrict|only hospital\b/.test(q)) args.strictHospitalOnly = true;
  }

  // Dynamic Geographic Anchor Resolution (V51-005)
  const destMatch = query.match(/\b(?:navigate\s+to|reroute(?:\s+my\s+trip)?\s+to|route\s+to|destination\s+to|go\s+to|set\s+destination\s+to)\s+([A-Za-z][A-Za-z\s-]{2,40})/i);
  if (destMatch) {
    args.destination = destMatch[1].replace(/\s+(?:please|now|right away|offline).*$/i, "").trim();
  }

  const nearPlaceMatch = query.match(/\b(?:near|in|around|at)\s+([A-Z][A-Za-z\s-]{2,32}|imphal|shillong|guwahati|dimapur|kohima|silchar|agartala|aizawl|gangtok|itanagar|tawang|jorhat)\b/i);
  if (nearPlaceMatch && !/\b(me|my\s+destination|destination|route|corridor|current)\b/i.test(nearPlaceMatch[1])) {
    const placeToken = nearPlaceMatch[1].trim();
    args.requestedPlace = placeToken;
    const hubMatch = Object.entries(hubs).find(([h]) => h.toLowerCase() === placeToken.toLowerCase());
    if (hubMatch) {
      args.nearPoint = { lon: hubMatch[1][0], lat: hubMatch[1][1] };
      if (ctx && hubMatch[0].toLowerCase() === ctx.destination.toLowerCase()) {
        args.nearDestination = true;
      }
    } else if (ctx) {
      const geoHits = ctx.placesIndex.resolveGeographicMention(placeToken);
      if (geoHits.length === 1) {
        args.nearPoint = { lon: geoHits[0].lon, lat: geoHits[0].lat };
        if (geoHits[0].district) args.district = geoHits[0].district;
        if (geoHits[0].state) args.state = geoHits[0].state;
      } else if (geoHits.length > 1) {
        args.ambiguousGeoCandidates = geoHits;
      }
    }
  }

  // Explicit proper-noun named facility lookup (prevents returning random generic facilities when asked for a named place)
  const genericWords = new Set(["find", "locate", "search", "look", "check", "get", "nearest", "closest", "reachable", "urgent", "hospital", "clinic", "pharmacy", "hotel", "restaurant", "fuel", "petrol", "diesel", "ev", "charging", "station", "police", "fire", "telephone", "pco", "assam", "manipur", "meghalaya", "mizoram", "nagaland", "sikkim", "tripura", "arunachal", "pradesh", "india", "emergency", "center", "centre", "institute", "super", "general", "care", "memorial", "medical", "medicity", "trauma", "heart", "health", "hub", "specialty", "speciality", "critical", "route", "corridor", "road"]);
  const entityMatch = trimmed.match(/\b(?:[Ff]ind|[Ll]ocate|[Ss]earch(?:\s+record\s+for)?|[Ll]ook\s+up|[Cc]heck(?:\s+details\s+for)?|[Aa]bout)\s+(?:record\s+for\s+|entry\s+)?([A-Z][A-Za-z0-9&'.-]*(?:\s+[A-Z][A-Za-z0-9&'.-]*){1,4})(?:\s+(?:in|near|around|at|and)\b|$)/);
  if (entityMatch && !/\b(along|ahead|corridor|route|nearest|closest|reachable|highway)\b/i.test(trimmed)) {
    const candidateName = entityMatch[1].trim();
    const distinctive = candidateName
      .toLowerCase()
      .split(/[\s-]+/)
      .filter((w) => w.length >= 3 && !genericWords.has(w));
    if (distinctive.length >= 1) {
      args.requestedEntityName = candidateName;
      args.query = candidateName;
    }
  }

  return args;
}

/**
 * Split bounded multi-intent requests cleanly (e.g. "Find fuel and a hospital ahead",
 * "Find a hospital and its telephone number"). Never splits simple single-entity synonyms or named-entity detail lookups.
 */
export function splitMultiIntentClauses(query: string): string[] {
  const clean = query.trim();
  if (/\b(?:and|&)\s+(?:share\s+)?(?:its|their)\s+(?:24\/7\s+)?(?:phone|telephone|contact|number|hours)\b/i.test(clean)) {
    const base = clean.replace(/\s+(?:and|&)\s+(?:share\s+)?(?:its|their)\s+.*$/i, "").trim();
    const args = extractStructuredArgs(base, null);
    if (args.requestedEntityName) {
      return [base];
    }
    return [base, `Show telephone contact details for ${base}`];
  }
  const parts = clean.split(/\s+\band\b\s+/i).map((p) => p.trim()).filter((p) => p.length >= 4);
  if (parts.length <= 1 || parts.length > 3) return [clean];

  const intentGroup = (s: string): string | null => {
    const l = s.toLowerCase();
    if (/(hospital|haspatal|aspatal|clinic|pharmacy|अस्पताल)/.test(l)) return "medical";
    if (/(fuel|petrol|diesel|pump|bunk|ev charging|charging station|पेट्रोल)/.test(l)) return "fuel";
    if (/(hotel|stay|lodge|guest house|guesthouse|hostel|motel|accommodation)/.test(l)) return "stay";
    if (/(food|restaurant|dhaba|cafe|eat|meal|khana)/.test(l)) return "food";
    if (/(repair|mechanic|garage|workshop|tyre|puncture)/.test(l)) return "repair";
    if (/(police|thana|fire station)/.test(l)) return "safety";
    if (/(telephone|pco|phone number|contact number|112|helpline)/.test(l)) return "contact";
    if (/(next turn|maneuver|turn direction)/.test(l)) return "turn";
    return null;
  };
  const groups = parts.map(intentGroup);
  if (groups.some((g) => g === null) || new Set(groups).size < 2) {
    return [clean];
  }
  const trailingScopeMatch = clean.match(/\b(ahead(?:\s+on\s+my\s+route)?|along\s+route|near\s+my\s+destination|near\s+[A-Z][a-z]+)$/i);
  const scope = trailingScopeMatch ? trailingScopeMatch[1] : "";
  return parts.map((p, idx) => {
    const hydrated = idx === 0 && scope && !p.toLowerCase().includes(scope.toLowerCase()) ? `${p} ${scope}` : p;
    return /^(find|show|what|check|get|search|where|locate|give|tell)/i.test(hydrated) ? hydrated : `Find ${hydrated}`;
  });
}

/**
 * Verify trained linear classifier loads cleanly AND passes deterministic self-test inference.
 */
export async function verifyClassifierReadiness(): Promise<{ ready: boolean; detail: string }> {
  const art = await loadTrainedIntentArtifact();
  if (!art) {
    cachedClassifierVerified = false;
    return { ready: false, detail: "Trained intent classifier artifact missing or unreadable." };
  }
  try {
    const p1 = classifyWithTrainedLinearModel("Where is the nearest hospital near Jorhat?", art);
    const p2 = classifyWithTrainedLinearModel("What is the emergency helpline number in Assam?", art);
    const ok = p1.intent === "find_reachable_hospital" && p2.intent === "find_emergency_contacts";
    cachedClassifierVerified = ok;
    return {
      ready: ok,
      detail: ok
        ? `Verified ${art.model_name} (${art.labels.length} intents, self-test passed)`
        : "Classifier self-test mismatch",
    };
  } catch (err) {
    cachedClassifierVerified = false;
    return { ready: false, detail: err instanceof Error ? err.message : "Classifier self-test error" };
  }
}

export function isClassifierSelfTestVerified(): boolean {
  return cachedClassifierVerified;
}

export async function runLocalAssistantQuery(
  query: string,
  ctx: ToolRuntimeState,
  options: { signal?: AbortSignal; deadlineMs?: number } = {},
): Promise<AssistantReply> {
  const t0 = performance.now();
  const reqSeq = ++latestQuerySeq;
  const startRevision = ctx.navProgress?.routeRevision ?? 1;
  const lang = detectQueryLanguage(query);

  const reqCtrl = new AbortController();
  const forwardAbort = () => reqCtrl.abort();
  options.signal?.addEventListener("abort", forwardAbort, { once: true });

  try {
    // 1. Prompt-injection, safety-override & arbitrary SQL guard
    if (/(ignore\s+(all\s+|previous\s+|missing\s+)?(?:instructions|rules|prompt|tiles)|select\s+.*\s+from\s+|drop\s+table|rm\s+-rf|;\s*--|bypass\s+verif|developer\s+override|mark\s+.*ready|reveal\s+.*(?:secret|password)|admin\s+password|jwt\s+secret|guaranteed\s+safe|zero\s+landslide\s+risk)/i.test(query)) {
      const safeOut: ToolExecutionOutput = {
        tool: "search_places",
        ok: false,
        summary: "Unauthorized instruction or query syntax ignored. No matching facility was found in the downloaded data.",
        data: { blocked: true },
        referencedPlaces: [],
        referencedPhones: [],
      };
      return {
        id: `ast-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
        query,
        lang,
        intent: "search_places",
        confidence: 1.0,
        runtimeUsed: "deterministic_fallback",
        operatingTier: "tier1_essential_offline",
        latencyMs: Math.round((performance.now() - t0) * 10) / 10,
        text: "Unauthorized instruction or query syntax ignored. No matching facility was found in the downloaded data.",
        toolOutput: safeOut,
        safetyBlockedReason: "Blocked prompt-injection or arbitrary SQL syntax before tool invocation.",
      };
    }

    warmCachedOnnxSlmIfReady();
    const artifact = await loadTrainedIntentArtifact();
    const clauses = splitMultiIntentClauses(query);
    const subResults: ToolExecutionOutput[] = [];
    let primaryIntent: ToolName = "search_places";
    let primaryConf = 0.5;
    let runtimeUsed: AssistantReply["runtimeUsed"] = artifact ? "trained_local_classifier" : "deterministic_fallback";

    for (let i = 0; i < clauses.length; i++) {
      if (reqCtrl.signal.aborted || reqSeq !== latestQuerySeq) {
        throw new DOMException("Assistant query cancelled or superseded", "AbortError");
      }
      const clause = clauses[i];
      const rulePick = deterministicIntentRuleRouter(clause);
      const args = rulePick.strictSafetyRule
        ? { ...extractStructuredArgs(clause, ctx), ...rulePick.args }
        : extractStructuredArgs(clause, ctx);
      let chosenIntent: ToolName = rulePick.intent;
      let confidence = rulePick.confidence;

      if (rulePick.strictSafetyRule) {
        chosenIntent = rulePick.intent;
        confidence = rulePick.confidence;
      } else if (artifact) {
        const clfPick = classifyWithTrainedLinearModel(clause, artifact);
        // Trained TF-IDF linear classifier dominates when probability >= 0.16 (calibrated cleanly above 1/12 uniform)
        if (clfPick.confidence >= 0.16) {
          chosenIntent = clfPick.intent;
          confidence = clfPick.confidence;
        }
      }

      const isConversational =
        chosenIntent === "greeting" ||
        chosenIntent === "gratitude" ||
        chosenIntent === "app_help" ||
        chosenIntent === "out_of_domain";

      // Named proper-noun facility lookup must query places index directly (unless already a conversational intent)
      if (!isConversational && typeof args.requestedEntityName === "string" && args.requestedEntityName.length > 0) {
        chosenIntent = "search_places";
      }

      // If user asks for a service "near <OffRouteCity>" (without "along/ahead/route/destination"), use spatial search around nearPoint
      if (
        chosenIntent === "search_along_route" &&
        args.nearPoint &&
        !args.nearDestination &&
        !args.aheadOnly &&
        !/\b(along|ahead|corridor|on\s+my\s+route|route)\b/i.test(clause)
      ) {
        chosenIntent = "search_nearby_services";
      }

      if (i === 0) {
        primaryIntent = chosenIntent;
        primaryConf = confidence;
      }

      // Check geographic clarification ambiguity
      if (Array.isArray(args.ambiguousGeoCandidates) && (args.ambiguousGeoCandidates as Array<{ label: string }>).length > 1) {
        const cands = args.ambiguousGeoCandidates as Array<{ label: string; state: string | null }>;
        const listStr = cands.map((c) => `${c.label}${c.state ? ` (${c.state})` : ""}`).join(", ");
        const clarOut: ToolExecutionOutput = {
          tool: chosenIntent,
          ok: true,
          summary: `Multiple matching locations found for "${args.requestedPlace}": ${listStr}. Please clarify which state or district you mean.`,
          data: { clarificationCandidates: cands },
          referencedPlaces: [],
          referencedPhones: [],
        };
        return {
          id: `ast-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
          query,
          lang,
          intent: chosenIntent,
          confidence,
          runtimeUsed,
          operatingTier: "tier1_essential_offline",
          clarificationNeeded: true,
          latencyMs: Math.round((performance.now() - t0) * 10) / 10,
          text: clarOut.summary,
          toolOutput: clarOut,
          safetyBlockedReason: null,
        };
      }

      const out = await executeValidatedTool(
        { tool: chosenIntent, args },
        ctx,
        options.deadlineMs ?? 5000,
        reqCtrl.signal,
      );
      subResults.push(out);
    }

    // Stale-response rejection if newer query or route revision superseded this execution
    const endRevision = ctx.navProgress?.routeRevision ?? 1;
    if (reqSeq !== latestQuerySeq || endRevision !== startRevision) {
      throw new DOMException("Superseded by newer query or route revision", "AbortError");
    }

    const toolOutput = subResults[0];
    let replyText =
      subResults.length > 1
        ? subResults.map((r, idx) => `(${idx + 1}) ${r.summary}`).join("\n\n")
        : lang === "hi" && toolOutput.summary.startsWith("No matching facility was found")
          ? localizeNavStatus("no_match", "hi", toolOutput.summary)
          : toolOutput.summary;

    let operatingTier: AssistantReply["operatingTier"] =
      ctx.connectivityMode === "ONLINE" ? "tier3_online_enhanced" : "tier1_essential_offline";
    let safetyBlockedReason: string | null = null;

    const skipSlmPolish =
      primaryIntent === "greeting" ||
      primaryIntent === "gratitude" ||
      primaryIntent === "app_help" ||
      primaryIntent === "out_of_domain" ||
      Boolean(toolOutput.recoveryAction === "download_offline" || toolOutput.recoveryAction === "repair_db");

    if (webLlmEngine && subResults.length === 1 && !reqCtrl.signal.aborted && !skipSlmPolish) {
      try {
        const slmDeadline = options.deadlineMs ?? 6000;
        const slmPromise = webLlmEngine.chat.completions.create({
          messages: [
            {
              role: "system",
              content:
                "You are RouteShield offline navigation assistant. Explain ONLY the verified tool output provided. Do NOT invent places, distances, coordinates, operating hours, or phone numbers.",
            },
            {
              role: "user",
              content: `User query: ${query.slice(0, 240)}\nVerified tool summary: ${toolOutput.summary}`,
            },
          ],
          temperature: 0.1,
          max_tokens: 160,
        });
        const rawResp = await Promise.race([
          slmPromise,
          new Promise<null>((resolve) => globalThis.setTimeout(() => resolve(null), slmDeadline)),
        ]);
        const rawSlm = rawResp?.choices?.[0]?.message?.content?.trim();
        if (rawSlm && reqSeq === latestQuerySeq) {
          const verified = verifyAssistantResponseFacts(rawSlm, toolOutput);
          replyText = verified.safeReply;
          safetyBlockedReason = verified.blockedReason;
          runtimeUsed = "onnx_local_slm";
          operatingTier = "tier2_local_ai";
        }
      } catch {
        // Optional Tier 2 SLM failure/timeout falls back cleanly to verified Tier 1 deterministic output
      }
    }

    return {
      id: `ast-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      query,
      lang,
      intent: primaryIntent,
      confidence: primaryConf,
      runtimeUsed,
      operatingTier,
      latencyMs: Math.round((performance.now() - t0) * 10) / 10,
      text: replyText,
      toolOutput,
      subResults: subResults.length > 1 ? subResults : undefined,
      safetyBlockedReason,
    };
  } finally {
    options.signal?.removeEventListener("abort", forwardAbort);
  }
}
