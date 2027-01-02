import type { GeminiApi } from "./index";

/**
 * Webpage-source-grounded Neon Island (React 19 + Relay) & Vega turn inspector.
 *
 * Grounded directly against Gemini Web's real frontend source modules:
 * - `ChatTranscript`: `<f conversationId isBusy latestResponseId latestTurnStatus>`
 *   mapping `z` entries -> `<ChatTurnExchangeRow exchangeId publicTurnId turnIndex
 *   dispatchedSubagentRunningCount dispatchedSubagentTotalCount suppressCompleteForSubagents>`
 * - `ChatTurnView`: renders `[zs, Bs (<section data-test-id="user-query">), Vs,
 *   Hs (<Qa.Provider value={Xo}><section data-test-id="model-response" data-turn-status={Pn}>), Us]`
 * - `Vd` (`CollapsibleResponseContent`): `data-model-response-turn-id={requestId}` and
 *   `data-highlight-to-ask-turn-id={isSettled ? turnId : undefined}`
 * - `turnServerMetrics`: `Xo.toolsDebugOutput` JSON `{ ttftMs, modelTtftMs, e2eMs }`
 */

const MIN_VALID_EPOCH_MS = 100_000_000_000; // 1973-03-03 (`ut = 1e11` in Gemini Web `ji()`)
const MIN_VALID_EPOCH_MICROS = 100_000_000_000_000; // 1e14 micros -> 1973-03-03
const MAX_VALID_DURATION_MS = 6 * 60 * 60_000;
const SINGLE_RPC_SERVER_TOOLS = new Set(["google", "google_search", "music_gen", "data_analysis_tool"]);
const PROBE_ATTR = "data-ggpp-fiber-probe";

export type NormalizedTurnStatus = "pending" | "streaming" | "settled" | "failed" | "stopped";

export interface IslandElementTurnSnapshot {
  conversationId?: string;
  /** Relay canonical turn ID (`Xo.turnId` / `J.id` / `data-highlight-to-ask-turn-id`). */
  turnId?: string;
  /** Server request ID (`Xo.requestId` / `r_...` / `data-model-response-turn-id`). */
  requestId?: string;
  /** Candidate response ID (`Xo.identity.responseId` / `rc_...` / `veMetadata.responseId`). */
  responseId?: string;
  /** Optimistic client turn UUID (`Xo.worldGenClientTurnId` / `J.clientLocalTurnId`). */
  clientTurnId?: string;
  /** Oxygen turn ID (`Xo.oxygenTurnId`). */
  oxygenTurnId?: string;
  /** Exchange row ID from `ChatTurnExchangeRow`. */
  exchangeId?: string;
  publicTurnId?: string;
  turnIndex?: number;
  /** Authoritative turn timestamp (`Xo.timestampMs` = `Xa(J.timestamp)` in ms). */
  timestampMs?: number;
  /** True only if this turn actually streamed during the current mount (`Xo.hasStreamedInMount`). */
  hasStreamedInMount?: boolean;
  /** True when loaded from persisted history (`Xo.isColdLoadedTurn`). */
  isColdLoadedTurn?: boolean;
  /** True when settled from persisted history (`Xo.isPersistedTurn`). */
  isPersistedTurn?: boolean;
  isSettled?: boolean;
  isFailed?: boolean;
  isStopped?: boolean;
  isLatestTurn?: boolean;
  isAwaitingTurnPunctualRefresh?: boolean;
  deepResearchInProgress?: boolean;
  dispatchedSubagentRunningCount?: number;
  dispatchedSubagentTotalCount?: number;
  suppressCompleteForSubagents?: boolean;
  /** True when the turn invoked `invoke_subagent` (in `finalToolInvocations`, `statusUpdateResponses`, `remyProcessingState`, or `lmPrefixBlocks`). */
  hasDispatchedSubagentToolCall?: boolean;
  transcriptIsBusy?: boolean;
  latestTurnStatus?: string;
  /** Optional server-reported end-to-end latency (`turnServerMetrics.e2eMs` or Relay wall duration; suppressed when partial on multi-step MCP/actuation turns). */
  serverE2eMs?: number;
  /** Raw single-RPC `toolsDebugOutput.e2eMs` even on multi-step actuation turns (used to detect/heal poisoned partial-RPC badges). */
  rawServerE2eMs?: number;
  /** Authoritative Relay request start timestamp in ms (`requestTimestampMicros / 1000` or `timestampMs`). */
  requestTimestampMs?: number;
  /** Authoritative Relay final response completion timestamp in ms (`response.responseTimestampMicros / 1000`). */
  responseTimestampMs?: number;
  /** Authoritative Relay server wall-clock turn duration (`responseTimestampMs - requestTimestampMs`). */
  relayWallDurationMs?: number;
  /** Authoritative `ClientConversation.timestamp` from Relay store when the conversation is idle (completion timestamp of the conversation's latest settled turn). */
  conversationUpdatedTimestampMs?: number;
  /** Optional completion timestamp extracted from `debugInfo.lmPrefixBlocks` (`Completed At: <ISO>` + final RPC `e2eMs`) on multi-step turns when present. */
  debugCompletionTimestampMs?: number;
  /** True when the turn ran multi-step client/MCP actuation, Oxygen, Remy, Deep Research, or subagents where `toolsDebugOutput.e2eMs` only reflects the final continuation RPC. */
  isMultiStepActuationTurn?: boolean;
  /** True when Neon Island set `clientGenerationState === "HANDED_OFF"` (`finalResponse !== true`) during client MCP tool execution even though `Xn("HANDED_OFF")` writes `data-turn-status="settled"`. */
  isHandedOff?: boolean;
  refetchTurn?: (onDone?: () => void, opts?: { preserveOnNull?: boolean }) => void;
  /** Normalized DOM + Fiber lifecycle status for this specific turn. */
  turnStatus: NormalizedTurnStatus | null;
  /** True when this specific turn is currently generating (`pending` or `streaming`). */
  isActivelyStreaming: boolean;
  /** True when this specific turn has reached a terminal state (`settled`, `failed`, or `stopped`). */
  isTerminal: boolean;
  /** True when this turn was cold-loaded from server history and must never be stamped with `Date.now()`. */
  isHistoricalColdLoad: boolean;
  /** True when React Fiber metadata (`Xo` or `ChatTurnExchangeRow`) was observed on `el`. */
  hasFiberMeta: boolean;
  /** Captured Relay environment when discovered on fiber context dependencies. */
  relayEnvironment?: any;
}

declare const unsafeWindow: (Window & typeof globalThis) | undefined;
declare const exportFunction:
  | ((
      fn: (...args: any[]) => any,
      targetScope: object,
      options?: { defineAs?: string; allowCrossOriginArguments?: boolean },
    ) => any)
  | undefined;
declare const cloneInto:
  | (<T>(obj: T, targetScope: object, options?: { cloneFunctions?: boolean; wrapReflectors?: boolean }) => T)
  | undefined;

export function getPageWindow(): any {
  try {
    return (
      (typeof unsafeWindow !== "undefined" ? unsafeWindow : null) ??
      (globalThis as { unsafeWindow?: unknown }).unsafeWindow ??
      (typeof window !== "undefined" ? (window as { wrappedJSObject?: unknown }).wrappedJSObject : null) ??
      null
    );
  } catch {
    return null;
  }
}

export function toPageCallback<T extends (...args: any[]) => any>(fn: T, win: any = getPageWindow()): T {
  try {
    const localWin = typeof window !== "undefined" ? window : null;
    if (typeof exportFunction === "function" && win && win !== localWin) {
      try {
        return exportFunction(fn, win, { allowCrossOriginArguments: true });
      } catch {
        return exportFunction(fn, win);
      }
    }
  } catch {
    /* ignore Xray export errors */
  }
  return fn;
}

export function toPageData<T>(val: T, win: any = getPageWindow()): T {
  try {
    const localWin = typeof window !== "undefined" ? window : null;
    if (typeof cloneInto === "function" && win && win !== localWin) {
      return cloneInto(val, win);
    }
  } catch {
    /* ignore Xray clone errors */
  }
  return val;
}

export function isArrayLikeList(v: any): boolean {
  if (!v || typeof v !== "object") return false;
  if (Array.isArray(v)) return true;
  try {
    if (Object.prototype.toString.call(v) === "[object Array]") return true;
  } catch {
    /* ignore cross-compartment toString errors */
  }
  try {
    const len = v.length;
    if (typeof len === "number" && Number.isInteger(len) && len >= 0 && len <= 100_000) {
      if (typeof v.slice === "function" || typeof v.map === "function" || len === 0 || 0 in v) {
        if (typeof v.nodeType !== "number" && v.window !== v) return true;
      }
    }
  } catch {
    /* ignore Xray property errors */
  }
  return false;
}

export function readOwnKeysCrossRealm(target: any): string[] {
  if (!target || (typeof target !== "object" && typeof target !== "function")) return [];
  try {
    const own = Object.keys(target);
    if (own.length > 0) return own;
  } catch {
    /* ignore Xray own-keys errors */
  }
  try {
    const pw = getPageWindow();
    const pageKeys = pw?.Object?.keys?.(target);
    if (pageKeys && typeof pageKeys.length === "number") {
      const out: string[] = [];
      const len = Math.min(Number(pageKeys.length) || 0, 512);
      for (let i = 0; i < len; i++) {
        const k = pageKeys[i];
        if (typeof k === "string") out.push(k);
      }
      if (out.length > 0) return out;
    }
  } catch {
    /* ignore cross-compartment page Object.keys errors */
  }
  return [];
}

function readOwnReactFiber(rawEl: any): any {
  if (!rawEl) return null;
  try {
    const candidates = rawEl.wrappedJSObject ? [rawEl.wrappedJSObject, rawEl] : [rawEl];
    for (const target of candidates) {
      if (!target || (typeof target !== "object" && typeof target !== "function")) continue;
      const keys = readOwnKeysCrossRealm(target);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")) {
          const f = target[k];
          if (f && typeof f === "object") return f;
        }
      }
    }
  } catch {
    /* ignore Xray / stub errors */
  }
  return null;
}

/**
 * Resolve the React 19 Fiber for `el` specifically — never falling back to a
 * different/tail element when running inside a userscript sandbox.
 */
export function findExactReactFiber(el: Element | null | undefined): any {
  if (!el) return null;
  const direct = readOwnReactFiber(el);
  if (direct) return direct;

  try {
    const pageWin = getPageWindow();
    const pageDoc: Document | null = pageWin?.document ?? null;
    if (!pageDoc || typeof pageDoc.querySelector !== "function") return null;
    if (typeof el.setAttribute !== "function" || typeof el.removeAttribute !== "function") return null;
    const token = `p_${Math.random().toString(36).slice(2, 10)}`;
    el.setAttribute(PROBE_ATTR, token);
    try {
      const mirrored = pageDoc.querySelector(`[${PROBE_ATTR}="${token}"]`);
      if (mirrored) return readOwnReactFiber(mirrored);
    } finally {
      el.removeAttribute(PROBE_ATTR);
    }
  } catch {
    /* ignore cross-compartment errors */
  }
  return null;
}

export function parseGeminiTimestampMs(raw: unknown): number | undefined {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= MIN_VALID_EPOCH_MS ? raw : undefined;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isFinite(num) && num >= MIN_VALID_EPOCH_MS) return num;
      return undefined;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed >= MIN_VALID_EPOCH_MS ? parsed : undefined;
  }
  return undefined;
}

export function parseGeminiTimestampMicrosToMs(raw: unknown): number | undefined {
  let num: number | undefined;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    num = raw;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed && /^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed)) num = parsed;
    }
  }
  if (num === undefined || num <= 0) return undefined;
  if (num >= MIN_VALID_EPOCH_MICROS) {
    const ms = Math.round(num / 1000);
    return ms >= MIN_VALID_EPOCH_MS ? ms : undefined;
  }
  return num >= MIN_VALID_EPOCH_MS && num < MIN_VALID_EPOCH_MICROS ? Math.round(num) : undefined;
}

const STREAMED_DEBUG_JSON_CACHE = new Map<string, Record<string, any> | null>();
function parseCachedStreamedDebugJson(rawJson: unknown): Record<string, any> | null {
  if (typeof rawJson !== "string" || !rawJson || rawJson.length > 524_288) return null;
  const trimmed = rawJson.trim();
  if (!trimmed.startsWith("{")) return null;
  if (STREAMED_DEBUG_JSON_CACHE.has(trimmed)) {
    return STREAMED_DEBUG_JSON_CACHE.get(trimmed) ?? null;
  }
  let result: Record<string, any> | null = null;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !isArrayLikeList(parsed)) {
      result = parsed as Record<string, any>;
    }
  } catch {
    result = null;
  }
  if (STREAMED_DEBUG_JSON_CACHE.size >= 16) {
    const oldest = STREAMED_DEBUG_JSON_CACHE.keys().next().value;
    if (oldest !== undefined) STREAMED_DEBUG_JSON_CACHE.delete(oldest);
  }
  STREAMED_DEBUG_JSON_CACHE.set(trimmed, result);
  return result;
}

interface ParsedServerDebugMetrics {
  e2eMs?: number;
  toolCalls?: number;
  steps?: number;
  totalModelCalls?: number;
}

function parseServerDebugMetrics(toolsDebugOutput: unknown): ParsedServerDebugMetrics | null {
  if (typeof toolsDebugOutput !== "string" || !toolsDebugOutput || toolsDebugOutput.length > 65536) {
    return null;
  }
  try {
    const parsed = JSON.parse(toolsDebugOutput);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const rawE2e = parsed.e2eMs;
    const e2eMs =
      typeof rawE2e === "number" && Number.isFinite(rawE2e) && rawE2e > 0 && rawE2e <= MAX_VALID_DURATION_MS
        ? Math.round(rawE2e)
        : undefined;
    const toolCalls =
      typeof parsed.toolCalls === "number" && Number.isFinite(parsed.toolCalls) && parsed.toolCalls >= 0
        ? Math.trunc(parsed.toolCalls)
        : undefined;
    const steps =
      typeof parsed.steps === "number" && Number.isFinite(parsed.steps) && parsed.steps >= 0
        ? Math.trunc(parsed.steps)
        : undefined;
    let totalModelCalls: number | undefined;
    if (Array.isArray(parsed.models)) {
      let sum = 0;
      for (let i = 0; i < Math.min(parsed.models.length, 32); i++) {
        const c = parsed.models[i]?.calls;
        if (typeof c === "number" && Number.isFinite(c) && c > 0) sum += Math.trunc(c);
      }
      if (sum > 0) totalModelCalls = sum;
    }
    return { e2eMs, toolCalls, steps, totalModelCalls };
  } catch {
    return null;
  }
}

function isTurnContextValue(v: any): boolean {
  return Boolean(
    v &&
      typeof v === "object" &&
      !isArrayLikeList(v) &&
      ("isSettled" in v || "isAwaitingTurnPunctualRefresh" in v) &&
      ("hasStreamedInMount" in v || "isColdLoadedTurn" in v || "timestampMs" in v || "turnId" in v || "requestId" in v),
  );
}

function matchesDomTurnIdentity(
  cand: any,
  domRequestId: string | undefined,
  domTurnId: string | undefined,
): boolean {
  if (!cand || typeof cand !== "object") return false;
  if (domRequestId) {
    const candReq = cleanId(cand.requestId ?? cand.currentTurnIdentifiers?.requestId);
    if (candReq && candReq !== domRequestId) return false;
  }
  if (domTurnId && !domTurnId.startsWith("r_")) {
    const candTurn = cleanId(cand.turnId ?? cand.id);
    if (candTurn && !candTurn.startsWith("r_") && candTurn !== domTurnId) return false;
  }
  return true;
}

function findTurnContextInMemoCache(
  fiber: any,
  domRequestId?: string,
  domTurnId?: string,
): any {
  const data = fiber?.updateQueue?.memoCache?.data;
  if (!isArrayLikeList(data)) return null;
  const outerLen = Math.min(Number(data.length) || 0, 256);
  for (let i = 0; i < outerLen; i++) {
    const row = data[i];
    if (!isArrayLikeList(row)) {
      if (isTurnContextValue(row) && matchesDomTurnIdentity(row, domRequestId, domTurnId)) return row;
      continue;
    }
    const innerLen = Math.min(Number(row.length) || 0, 256);
    for (let j = 0; j < innerLen; j++) {
      if (isTurnContextValue(row[j]) && matchesDomTurnIdentity(row[j], domRequestId, domTurnId)) return row[j];
    }
  }
  return null;
}

function isTurnRecordObject(v: any): boolean {
  return Boolean(
    v &&
      typeof v === "object" &&
      !isArrayLikeList(v) &&
      ("parentTurnIdentifiers" in v || "requestTimestampMicros" in v || "clientGenerationState" in v) &&
      ("response" in v || "currentTurnIdentifiers" in v || "timestamp" in v),
  );
}

function findTurnRecordInMemoCache(
  fiber: any,
  domRequestId?: string,
  domTurnId?: string,
): any {
  const data = fiber?.updateQueue?.memoCache?.data;
  if (!isArrayLikeList(data)) return null;
  const outerLen = Math.min(Number(data.length) || 0, 256);
  for (let i = 0; i < outerLen; i++) {
    const row = data[i];
    if (!isArrayLikeList(row)) {
      if (isTurnRecordObject(row) && matchesDomTurnIdentity(row, domRequestId, domTurnId)) return row;
      continue;
    }
    const innerLen = Math.min(Number(row.length) || 0, 256);
    for (let j = 0; j < innerLen; j++) {
      if (isTurnRecordObject(row[j]) && matchesDomTurnIdentity(row[j], domRequestId, domTurnId)) return row[j];
    }
  }
  return null;
}

function cleanId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw
    .replace(/^(?:message-content-id-|model-response-message-content[-_]?)/i, "")
    .trim();
  return trimmed || undefined;
}

function normalizeStatusString(raw: string | null | undefined): NormalizedTurnStatus | null {
  const s = (raw ?? "").trim().toLowerCase();
  if (!s) return null;
  if (s === "pending" || s === "connecting") return "pending";
  if (s === "streaming" || s === "watching" || s === "running" || s === "generating") return "streaming";
  if (s === "settled" || s === "complete" || s === "completed" || s === "done") return "settled";
  if (s === "failed" || s === "error" || s === "interrupted") return "failed";
  if (s === "stopped" || s === "cancelled" || s === "canceled") return "stopped";
  return null;
}

export function readIslandElementTurnSnapshot(
  rawEl: Element | null | undefined,
): IslandElementTurnSnapshot | null {
  if (!rawEl) return null;
  const el: Element =
    (typeof rawEl.closest === "function"
      ? rawEl.closest(
          "[data-test-id='model-response'], [data-testid='model-response'], model-response, [data-test-id='user-query'], [data-testid='user-query'], user-query",
        )
      : null) ?? rawEl;

  const domStatusRaw =
    el.getAttribute?.("data-turn-status") ??
    el.closest?.("[data-turn-status]")?.getAttribute?.("data-turn-status") ??
    null;
  const domStatus = normalizeStatusString(domStatusRaw);

  const domRequestId = cleanId(
    el.getAttribute?.("data-model-response-turn-id") ??
      el.querySelector?.("[data-model-response-turn-id]")?.getAttribute?.("data-model-response-turn-id") ??
      el.getAttribute?.("data-vega-request-id") ??
      el.closest?.("[data-vega-request-id]")?.getAttribute?.("data-vega-request-id"),
  );
  const domTurnId = cleanId(
    el.getAttribute?.("data-highlight-to-ask-turn-id") ??
      el.querySelector?.("[data-highlight-to-ask-turn-id]")?.getAttribute?.("data-highlight-to-ask-turn-id") ??
      el.getAttribute?.("data-turn-id") ??
      el.closest?.("[data-turn-id]")?.getAttribute?.("data-turn-id") ??
      el.getAttribute?.("data-vega-turn-key") ??
      el.closest?.("[data-vega-turn-key]")?.getAttribute?.("data-vega-turn-key"),
  );
  const domResponseId = cleanId(
    el.getAttribute?.("data-response-id") ??
      el.querySelector?.("[data-response-id]")?.getAttribute?.("data-response-id"),
  );

  const fiber = findExactReactFiber(el);
  let xo: any = null;
  let veMeta: any = null;
  let exchangeProps: any = null;
  let transcriptProps: any = null;
  let turnPropObj: any = null;
  let relayEnv: any = null;

  if (fiber) {
    try {
      let passedExchangeBoundary = false;
      for (let cur = fiber, d = 0; cur && d < 28; cur = cur.return, d++) {
        if (!relayEnv) {
          for (let cl = cur.dependencies?.firstContext; cl; cl = cl.next) {
            const cv = cl.memoizedValue ?? cl.context?._currentValue;
            const cand = cv?.environment && typeof cv.environment.getStore === "function" ? cv.environment : cv;
            if (cand && typeof cand.getStore === "function") {
              relayEnv = cand;
              break;
            }
          }
        }
        const mp = cur.memoizedProps;
        if (mp && typeof mp === "object") {
          if (!passedExchangeBoundary) {
            if (!xo && isTurnContextValue(mp.value) && matchesDomTurnIdentity(mp.value, domRequestId, domTurnId)) {
              xo = mp.value;
            }
            if (!veMeta) {
              const candVe = mp.ve?.metadata ?? mp.veMetadata;
              if (candVe && typeof candVe === "object" && ("requestId" in candVe || "responseId" in candVe || "clientTurnId" in candVe)) {
                veMeta = candVe;
              }
            }
            if (!exchangeProps && ("exchangeId" in mp || "suppressCompleteForSubagents" in mp || "dispatchedSubagentTotalCount" in mp)) {
              exchangeProps = mp;
            }
            if (!turnPropObj && mp.turn && typeof mp.turn === "object" && matchesDomTurnIdentity(mp.turn, domRequestId, domTurnId)) {
              turnPropObj = mp.turn;
            }
          }
          if (!transcriptProps && "latestTurnStatus" in mp && "isBusy" in mp) {
            transcriptProps = mp;
          }
        }
        if (!passedExchangeBoundary && !xo) {
          const cachedXo = findTurnContextInMemoCache(cur, domRequestId, domTurnId);
          if (cachedXo) xo = cachedXo;
        }
        if (!passedExchangeBoundary && !turnPropObj) {
          const cachedTurn = findTurnRecordInMemoCache(cur, domRequestId, domTurnId);
          if (cachedTurn) turnPropObj = cachedTurn;
        }
        if (mp && typeof mp === "object" && ("exchangeId" in mp || "publicTurnId" in mp)) {
          passedExchangeBoundary = true;
        }
      }
    } catch {
      /* ignore Xray / fiber walk errors */
    }
  }

  const hasFiberMeta = Boolean(xo || exchangeProps || veMeta || turnPropObj);
  if (!hasFiberMeta && !domStatus && !domRequestId && !domTurnId && !domResponseId) {
    return null;
  }

  try {
  const resolvedTurnId = cleanId(xo?.turnId ?? turnPropObj?.id ?? domTurnId);
  let relayRec: any = null;
  let storeSrc: any = null;
  if (relayEnv && resolvedTurnId) {
    try {
      storeSrc = relayEnv.getStore?.()?.getSource?.() ?? null;
      if (storeSrc && typeof storeSrc.get === "function") {
        relayRec = storeSrc.get(resolvedTurnId) ?? null;
      }
    } catch {
      /* ignore Relay store read errors */
    }
  }

  const deref = (val: any): any => {
    if (val && typeof val === "object" && typeof val.__ref === "string" && storeSrc && typeof storeSrc.get === "function") {
      try {
        return storeSrc.get(val.__ref) ?? val;
      } catch {
        return val;
      }
    }
    return val;
  };

  const derefList = (val: any): any[] => {
    if (isArrayLikeList(val)) {
      const out: any[] = [];
      const len = Math.min(Number(val.length) || 0, 512);
      for (let i = 0; i < len; i++) {
        try {
          const r = deref(val[i]);
          if (r) out.push(r);
        } catch {
          /* ignore Xray element read errors */
        }
      }
      return out;
    }
    if (val && typeof val === "object" && isArrayLikeList(val.__refs) && storeSrc && typeof storeSrc.get === "function") {
      const out: any[] = [];
      const refs = val.__refs;
      const len = Math.min(Number(refs.length) || 0, 512);
      for (let i = 0; i < len; i++) {
        try {
          const r = storeSrc.get(refs[i]);
          if (r) out.push(r);
        } catch {
          /* ignore */
        }
      }
      return out;
    }
    return [];
  };

  const timestampMs =
    parseGeminiTimestampMs(xo?.timestampMs) ??
    parseGeminiTimestampMs(turnPropObj?.timestamp) ??
    parseGeminiTimestampMs(relayRec?.timestamp) ??
    parseGeminiTimestampMs(exchangeProps?.timestamp) ??
    parseGeminiTimestampMicrosToMs(turnPropObj?.requestTimestampMicros ?? relayRec?.requestTimestampMicros);

  const relayRespObj = deref(relayRec?.response);
  const propRespObj = deref(turnPropObj?.response);
  // Always prefer the live Relay RecordSource (`relayRec.response`) over `turnPropObj.response`
  // from React Fiber's memoCache: in hidden background tabs (`document.hidden === true`), React 19
  // defers committing Fiber re-renders while Relay's RecordSource already holds the settled response!
  const respObj = relayRespObj ?? propRespObj ?? null;
  const requestTimestampMs =
    parseGeminiTimestampMicrosToMs(
      respObj?.requestTimestampMicros ?? turnPropObj?.requestTimestampMicros ?? relayRec?.requestTimestampMicros,
    ) ?? timestampMs;
  const modelResponseTimestampMs = (() => {
    const mrs = derefList(respObj?.modelResponses);
    if (!mrs.length) return undefined;
    const selectedId = typeof respObj?.selectedResponseId === "string" ? respObj.selectedResponseId : "";
    for (const mr of mrs) {
      if (!mr || typeof mr !== "object") continue;
      if (selectedId && typeof mr.responseId === "string" && mr.responseId !== selectedId) continue;
      const cand =
        parseGeminiTimestampMicrosToMs(mr.responseTimestampMicros) ??
        parseGeminiTimestampMs(mr.responseTimestamp ?? mr.timestamp ?? mr.createTime);
      if (cand !== undefined) return cand;
    }
    return undefined;
  })();
  const responseTimestampMs =
    parseGeminiTimestampMicrosToMs(
      respObj?.responseTimestampMicros ?? turnPropObj?.responseTimestampMicros ?? relayRec?.responseTimestampMicros,
    ) ??
    parseGeminiTimestampMs(respObj?.responseTimestamp ?? turnPropObj?.responseTimestamp ?? relayRec?.responseTimestamp) ??
    modelResponseTimestampMs;
  const relayWallDurationMs =
    responseTimestampMs !== undefined &&
    requestTimestampMs !== undefined &&
    responseTimestampMs > requestTimestampMs &&
    responseTimestampMs - requestTimestampMs <= MAX_VALID_DURATION_MS
      ? responseTimestampMs - requestTimestampMs
      : undefined;

  const streamedDbgObj = parseCachedStreamedDebugJson(respObj?.clientStreamedDebugInfoJson);

  const debugText =
    typeof xo?.toolsDebugOutput === "string" && xo.toolsDebugOutput
      ? xo.toolsDebugOutput
      : typeof deref(respObj?.debugInfo)?.toolsDebugOutput === "string"
        ? deref(respObj.debugInfo).toolsDebugOutput
        : typeof streamedDbgObj?.toolsDebugOutput === "string" && streamedDbgObj.toolsDebugOutput
          ? streamedDbgObj.toolsDebugOutput
          : undefined;
  const parsedMetrics = parseServerDebugMetrics(debugText);
  const rawServerE2eMs =
    parsedMetrics?.e2eMs ??
    (typeof xo?.streamTelemetry?.e2eMs === "number" &&
    Number.isFinite(xo.streamTelemetry.e2eMs) &&
    xo.streamTelemetry.e2eMs > 0 &&
    xo.streamTelemetry.e2eMs <= MAX_VALID_DURATION_MS
      ? Math.round(xo.streamTelemetry.e2eMs)
      : undefined);

  const BUILTIN_SINGLE_RPC_TOOL_LABELS_RE =
    /^(?:google(?:\s+(?:search|maps|flights|hotels|workspace|docs|drive|calendar|keep|tasks|scholar|finance|shopping))?|search|browse|youtube(?:\s+music)?|maps|gmail|code\s+execution|python|data\s+analysis|music(?:\s+generation)?)$/i;
  const CLIENT_OR_MCP_TOOL_LABEL_RE =
    /(?:webcodex|ego\s*\(\s*lite\s*\)|\bmcp\b|running\s+script|web[_\s-]*browser[_\s-]*agent|payment[_\s-]*agent|duplex[_\s-]*phone)/i;

  const hasDomClientMcpStep = (() => {
    try {
      if (typeof el.querySelectorAll === "function") {
        const stepEls = el.querySelectorAll(
          "[data-testid='spark-thinking-steps'], [data-test-id='spark-thinking-steps'], [data-testid='structured-thinking-card'], [data-test-id='structured-thinking-card']",
        );
        for (const stepsEl of Array.from(stepEls)) {
          const txt = stepsEl?.textContent ?? "";
          if (txt && CLIENT_OR_MCP_TOOL_LABEL_RE.test(txt)) return true;
        }
        return false;
      }
      if (typeof el.querySelector !== "function") return false;
      const stepsEl = el.querySelector(
        "[data-testid='spark-thinking-steps'], [data-test-id='spark-thinking-steps'], [data-testid='structured-thinking-card'], [data-test-id='structured-thinking-card']",
      );
      const txt = stepsEl?.textContent ?? "";
      return txt ? CLIENT_OR_MCP_TOOL_LABEL_RE.test(txt) : false;
    } catch {
      return false;
    }
  })();

  const hasClientOrActuationToolInvocation =
    hasDomClientMcpStep ||
    [...derefList(respObj?.finalToolInvocations), ...derefList(respObj?.statusUpdateResponses)].some((u) => {
      const tp = deref(u?.toolProcessingState);
      if (tp && typeof tp === "object") {
        if (tp.toolCallType === "CLIENT_TOOL") return true;
        const tid = typeof tp.toolId === "string" ? tp.toolId.trim() : "";
        if (
          tid &&
          !SINGLE_RPC_SERVER_TOOLS.has(tid.toLowerCase()) &&
          (/^(?:custom_mcp|mcp[_:])/i.test(tid) ||
            /^(?:web_browser_agent|payment_agent|duplex_phone_call_agent)(?:[:._]|$)/i.test(tid))
        ) {
          return true;
        }
        const td = deref(tp.toolData);
        const disp = typeof td?.toolDisplayName === "string" ? td.toolDisplayName.trim() : "";
        const hdr = typeof td?.toolThoughtHeader === "string" ? td.toolThoughtHeader.trim() : "";
        if (
          (disp && !BUILTIN_SINGLE_RPC_TOOL_LABELS_RE.test(disp) && CLIENT_OR_MCP_TOOL_LABEL_RE.test(disp)) ||
          (hdr && CLIENT_OR_MCP_TOOL_LABEL_RE.test(hdr))
        ) {
          return true;
        }
      }
      const remy = deref(u?.remyProcessingState);
      if (remy && typeof remy === "object") {
        if (derefList(remy.toolCalls).some((tc) => tc?.toolCallType === "CLIENT_TOOL")) {
          return true;
        }
      }
      return false;
    }) ||
    derefList(respObj?.mutatingOps).some(
      (op) => op && typeof op === "object" && (op.expectsResult === true || op.actuateOp != null || op.advancedBrowserOp != null),
    );

  const SUBAGENT_TOOL_ID_RE = /^(?:default_api:)?invoke_subagent$/i;
  const SUBAGENT_PREFIX_BLOCK_RE =
    /Tool response for (?:default_api:)?invoke_subagent:|Created internal conversation in channel\s+[A-Z0-9_]+\s+with ID:\s*c_[0-9a-f]{12,}/;
  const hasDispatchedSubagentToolCall = Boolean(
    (typeof exchangeProps?.dispatchedSubagentTotalCount === "number" &&
      exchangeProps.dispatchedSubagentTotalCount > 0) ||
      exchangeProps?.suppressCompleteForSubagents === true ||
      [...derefList(respObj?.finalToolInvocations), ...derefList(respObj?.statusUpdateResponses)].some((u) => {
        const tp = deref(u?.toolProcessingState);
        if (tp && typeof tp === "object") {
          const tid = typeof tp.toolId === "string" ? tp.toolId.trim() : "";
          const tname = typeof tp.toolName === "string" ? tp.toolName.trim() : "";
          const fname = typeof tp.functionName === "string" ? tp.functionName.trim() : "";
          if (SUBAGENT_TOOL_ID_RE.test(tid) || SUBAGENT_TOOL_ID_RE.test(tname) || SUBAGENT_TOOL_ID_RE.test(fname)) {
            return true;
          }
        }
        const remy = deref(u?.remyProcessingState);
        if (remy && typeof remy === "object") {
          if (
            derefList(remy.toolCalls).some((tc) => {
              const id = typeof tc?.toolId === "string" ? tc.toolId.trim() : typeof tc?.name === "string" ? tc.name.trim() : "";
              return SUBAGENT_TOOL_ID_RE.test(id);
            })
          ) {
            return true;
          }
        }
        return false;
      }) ||
      (() => {
        try {
          const dbgObj = deref(respObj?.debugInfo);
          const blocks = dbgObj?.lmPrefixBlocks ?? streamedDbgObj?.lmPrefixBlocks;
          if (!isArrayLikeList(blocks)) return false;
          const bLen = Math.min(Number(blocks.length) || 0, 128);
          for (let bi = 0; bi < bLen; bi++) {
            const content = deref(blocks[bi])?.content;
            if (typeof content === "string" && content.length > 0 && content.length <= 262_144) {
              if (SUBAGENT_PREFIX_BLOCK_RE.test(content)) return true;
            }
          }
        } catch {
          /* ignore */
        }
        return false;
      })(),
  );

  const isMultiStepActuationTurn = Boolean(
    cleanId(xo?.oxygenTurnId) ||
      turnPropObj?.oxygenTurn ||
      turnPropObj?.clientOxygenTurn ||
      turnPropObj?.continuesActuationTurn === true ||
      relayRec?.oxygenTurn ||
      relayRec?.clientOxygenTurn ||
      relayRec?.continuesActuationTurn === true ||
      xo?.isRemyTurn === true ||
      xo?.deepResearchProgress != null ||
      (typeof exchangeProps?.dispatchedSubagentTotalCount === "number" &&
        exchangeProps.dispatchedSubagentTotalCount > 0) ||
      hasClientOrActuationToolInvocation ||
      (relayWallDurationMs !== undefined &&
        rawServerE2eMs !== undefined &&
        relayWallDurationMs > rawServerE2eMs + 5_000),
  );

  const serverE2eMs =
    relayWallDurationMs ?? (isMultiStepActuationTurn ? undefined : rawServerE2eMs);

  const isFailed = xo?.isFailed === true || domStatus === "failed";
  const isStopped = xo?.isStopped === true || domStatus === "stopped";

  // In Neon Island (`shared-c5e8d09b-MJoFauVY.js`), `Xn("HANDED_OFF", false)` maps `HANDED_OFF`
  // (active client MCP tool execution such as `Running script` / `Webcodex` / `Ego(lite) MCP`) to
  // `"settled"` (`data-turn-status="settled"`, `Xo.isSettled = true`) while `finalResponse` is still
  // `false` and `SparkThinkingSteps` keeps rendering `Thinking it through...` + thinking dots!
  const hasRelayGenStateField = Boolean(
    relayRec && typeof relayRec === "object" && "clientGenerationState" in relayRec,
  );
  const clientGenState = hasRelayGenStateField
    ? typeof relayRec.clientGenerationState === "string"
      ? relayRec.clientGenerationState.trim().toUpperCase()
      : undefined
    : typeof turnPropObj?.clientGenerationState === "string"
      ? turnPropObj.clientGenerationState.trim().toUpperCase()
      : typeof relayRec?.clientGenerationState === "string"
        ? relayRec.clientGenerationState.trim().toUpperCase()
        : undefined;
  const isFrozenColdIdleTranscript =
    xo?.isColdLoadedTurn === true &&
    xo?.hasStreamedInMount === false &&
    transcriptProps?.isBusy === false;
  const hasActiveSubagentSuppression =
    !isFrozenColdIdleTranscript &&
    (exchangeProps?.suppressCompleteForSubagents === true ||
      (typeof exchangeProps?.dispatchedSubagentRunningCount === "number" &&
        exchangeProps.dispatchedSubagentRunningCount > 0));
  const isRelayModelResponseComplete = (() => {
    if (!respObj || respObj.finalResponse === false) return false;
    if (
      clientGenState === "HANDED_OFF" ||
      clientGenState === "CONNECTING" ||
      clientGenState === "STREAMING" ||
      clientGenState === "WATCHING"
    ) {
      return false;
    }
    const mrs = derefList(respObj.modelResponses);
    if (!mrs.length) return false;
    const selectedId = typeof respObj.selectedResponseId === "string" ? respObj.selectedResponseId : "";
    for (const mr of mrs) {
      if (!mr || typeof mr !== "object") continue;
      if (selectedId && typeof mr.responseId === "string" && mr.responseId !== selectedId) continue;
      const comp = deref(mr.completeness);
      if (comp?.state === "STATE_COMPLETE") return true;
    }
    return false;
  })();
  const isExplicitlyFinalResponse =
    !hasActiveSubagentSuppression &&
    (respObj?.finalResponse === true ||
      respObj?.responseAborted === true ||
      respObj?.responseFailed === true ||
      isRelayModelResponseComplete ||
      clientGenState === "COMPLETED" ||
      clientGenState === "FINISHED" ||
      clientGenState === "DONE");
  const isHandedOff =
    !isFailed &&
    !isStopped &&
    !isExplicitlyFinalResponse &&
    (respObj?.finalResponse === false ||
      clientGenState === "HANDED_OFF" ||
      clientGenState === "CONNECTING" ||
      clientGenState === "STREAMING" ||
      clientGenState === "WATCHING" ||
      xo?.isAwaitingTurnPunctualRefresh === true ||
      xo?.deepResearchProgress?.isInProgress === true ||
      hasActiveSubagentSuppression);

  const hasLiveProcessingDom =
    !isFailed &&
    !isStopped &&
    !isExplicitlyFinalResponse &&
    (() => {
      try {
        if (typeof el.querySelector !== "function") return false;
        if (
          el.querySelector(
            "[data-testid='chat-response-action-bar'], [data-test-id='chat-response-action-bar'], message-actions",
          )
        ) {
          return false;
        }
        const FINISHED_RE = /^(?:finished\s+thinking|thought\s+for\b|已完成思考|完成思考|思考完成|思考完[毕畢]|思考了\b)/i;
        if (
          el.querySelector(
            "[data-testid='thinking-dots-animation'], [data-test-id='thinking-dots-animation'], [data-testid='spark-acknowledgement-row'], [data-test-id='spark-acknowledgement-row'], [data-testid='optimistic-steering-thinking'], [data-test-id='optimistic-steering-thinking'], [data-testid='subagents-status-row-thinking-indicator'], [data-test-id='subagents-status-row-thinking-indicator'], [data-testid='image-generation-shimmer'], [data-test-id='image-generation-shimmer']",
          )
        ) {
          const hdrs =
            typeof el.querySelectorAll === "function"
              ? Array.from(
                  el.querySelectorAll(
                    "[data-testid='spark-thinking-steps-header'], [data-test-id='spark-thinking-steps-header'], [data-testid='structured-thinking-card-toggle'], [data-test-id='structured-thinking-card-toggle'], [data-testid='chat-turn-thinking'], [data-test-id='chat-turn-thinking']",
                  ),
                )
              : [
                  el.querySelector(
                    "[data-testid='spark-thinking-steps-header'], [data-test-id='spark-thinking-steps-header'], [data-testid='structured-thinking-card-toggle'], [data-test-id='structured-thinking-card-toggle'], [data-testid='chat-turn-thinking'], [data-test-id='chat-turn-thinking']",
                  ),
                ].filter(Boolean);
          if (hdrs.length === 0) return true;
          for (const hdr of hdrs) {
            const txt = (hdr?.textContent ?? "").replace(/\s+/g, " ").trim();
            if (!txt || !FINISHED_RE.test(txt)) return true;
          }
        }
      } catch {
        /* ignore minimal mock DOMs */
      }
      return false;
    })();

  const isNotExpiredLiveTurn =
    timestampMs === undefined || Date.now() - timestampMs <= MAX_VALID_DURATION_MS;
  const activeHandoffOrProcessing = (isHandedOff || hasLiveProcessingDom) && isNotExpiredLiveTurn;

  const isSettled = activeHandoffOrProcessing
    ? false
    : isExplicitlyFinalResponse
      ? true
      : typeof xo?.isSettled === "boolean"
        ? xo.isSettled
        : domStatus === "settled"
          ? true
          : domStatus === "pending" || domStatus === "streaming"
            ? false
            : undefined;

  let turnStatus: NormalizedTurnStatus | null =
    activeHandoffOrProcessing && domStatus === "settled" ? "streaming" : domStatus;
  if (!turnStatus) {
    if (isStopped) turnStatus = "stopped";
    else if (isFailed) turnStatus = "failed";
    else if (activeHandoffOrProcessing) turnStatus = "streaming";
    else if (isSettled === true) turnStatus = "settled";
    else if (isSettled === false) turnStatus = "streaming";
  }

  const hasStreamedInMount =
    typeof xo?.hasStreamedInMount === "boolean" ? xo.hasStreamedInMount : undefined;
  const isColdLoadedTurn =
    typeof xo?.isColdLoadedTurn === "boolean" ? xo.isColdLoadedTurn : undefined;
  const isPersistedTurn =
    typeof xo?.isPersistedTurn === "boolean" ? xo.isPersistedTurn : undefined;

  const isTerminal =
    turnStatus === "settled" ||
    turnStatus === "failed" ||
    turnStatus === "stopped" ||
    isSettled === true ||
    isFailed ||
    isStopped;

  const isHistoricalColdLoad =
    isTerminal &&
    Boolean(
      isColdLoadedTurn === true ||
        isPersistedTurn === true ||
        hasStreamedInMount === false,
    );

  const isActivelyStreaming =
    !isTerminal &&
    Boolean(
      activeHandoffOrProcessing ||
        turnStatus === "pending" ||
        turnStatus === "streaming" ||
        (xo && xo.isSettled === false && isNotExpiredLiveTurn),
    );

  const resolvedConversationId = cleanId(
    xo?.conversationId ??
      veMeta?.conversationId ??
      exchangeProps?.conversationId ??
      transcriptProps?.conversationId ??
      relayRec?.conversationId ??
      (/^assistant_lamda_Turn:(c_[^:]+)(?::|$)/i.exec(resolvedTurnId ?? "")?.[1]),
  );

  let conversationUpdatedTimestampMs: number | undefined;
  if (isTerminal && !isActivelyStreaming && storeSrc && typeof storeSrc.get === "function" && resolvedConversationId) {
    try {
      const normConv = resolvedConversationId.replace(/^c_/i, "");
      const convRec =
        storeSrc.get(`client:assistant_lamda_ClientConversation:c_${normConv}`) ??
        storeSrc.get(`client:assistant_lamda_ClientConversation:${normConv}`) ??
        storeSrc.get(`c_${normConv}`) ??
        storeSrc.get(normConv) ??
        null;
      const convState = convRec?.conversationState ?? convRec?.clientConversationState;
      if (
        convRec &&
        typeof convRec === "object" &&
        convRec.clientIsPending !== true &&
        convState !== "CLIENT_CONVERSATION_STATE_RUNNING"
      ) {
        const parsedConvTs = parseGeminiTimestampMs(convRec.timestamp);
        if (
          parsedConvTs !== undefined &&
          (requestTimestampMs === undefined ||
            (parsedConvTs > requestTimestampMs && parsedConvTs - requestTimestampMs <= MAX_VALID_DURATION_MS))
        ) {
          conversationUpdatedTimestampMs = parsedConvTs;
        }
      }
    } catch {
      /* ignore Relay conversation lookup errors */
    }
  }

  let debugCompletionTimestampMs: number | undefined;
  if (isTerminal && !isActivelyStreaming && responseTimestampMs === undefined && requestTimestampMs !== undefined) {
    try {
      const dbgObj = deref(respObj?.debugInfo);
      const blocks = dbgObj?.lmPrefixBlocks ?? streamedDbgObj?.lmPrefixBlocks;
      let maxIsoMs = 0;
      const scanIsoAnchors = (txt: string) => {
        const re = /(?:Completed At|The current local time is):\s*(\d{4}-\d{2}-\d{2}T[0-9:.+-]+Z?)/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(txt)) !== null) {
          const ts = Date.parse(m[1]);
          if (Number.isFinite(ts) && ts >= requestTimestampMs && ts - requestTimestampMs <= MAX_VALID_DURATION_MS) {
            if (ts > maxIsoMs) maxIsoMs = ts;
          }
        }
      };
      if (isArrayLikeList(blocks)) {
        const bLen = Math.min(Number(blocks.length) || 0, 128);
        for (let bi = 0; bi < bLen; bi++) {
          const content = deref(blocks[bi])?.content;
          if (typeof content === "string" && content.length > 0 && content.length <= 262_144) {
            scanIsoAnchors(content);
          }
        }
      }
      if (maxIsoMs <= 0 && typeof debugText === "string" && debugText.includes("Completed At:")) {
        scanIsoAnchors(debugText);
      }
      if (maxIsoMs > 0) {
        const tailRpcMs =
          typeof rawServerE2eMs === "number" && rawServerE2eMs > 0 && rawServerE2eMs <= 300_000 ? rawServerE2eMs : 0;
        debugCompletionTimestampMs = maxIsoMs + tailRpcMs;
      }
    } catch {
      /* ignore debugInfo parse errors */
    }
  }

  return {
    conversationId: resolvedConversationId,
    turnId: resolvedTurnId,
    requestId: cleanId(xo?.identity?.requestId ?? xo?.requestId ?? veMeta?.requestId ?? exchangeProps?.requestId ?? domRequestId),
    responseId: cleanId(xo?.identity?.responseId ?? veMeta?.responseId ?? domResponseId),
    clientTurnId: cleanId(xo?.worldGenClientTurnId ?? veMeta?.clientTurnId ?? turnPropObj?.clientLocalTurnId ?? relayRec?.clientLocalTurnId),
    oxygenTurnId: cleanId(xo?.oxygenTurnId),
    exchangeId: cleanId(exchangeProps?.exchangeId),
    publicTurnId: cleanId(exchangeProps?.publicTurnId),
    turnIndex: typeof exchangeProps?.turnIndex === "number" ? exchangeProps.turnIndex : undefined,
    timestampMs,
    hasStreamedInMount,
    isColdLoadedTurn,
    isPersistedTurn,
    isSettled,
    isFailed,
    isStopped,
    isLatestTurn: typeof xo?.isLatestTurn === "boolean" ? xo.isLatestTurn : exchangeProps?.isLatestExchange,
    isAwaitingTurnPunctualRefresh: xo?.isAwaitingTurnPunctualRefresh === true,
    deepResearchInProgress: xo?.deepResearchProgress?.isInProgress === true,
    dispatchedSubagentRunningCount:
      typeof exchangeProps?.dispatchedSubagentRunningCount === "number"
        ? exchangeProps.dispatchedSubagentRunningCount
        : undefined,
    dispatchedSubagentTotalCount:
      typeof exchangeProps?.dispatchedSubagentTotalCount === "number"
        ? exchangeProps.dispatchedSubagentTotalCount
        : undefined,
    suppressCompleteForSubagents:
      typeof exchangeProps?.suppressCompleteForSubagents === "boolean"
        ? exchangeProps.suppressCompleteForSubagents
        : undefined,
    hasDispatchedSubagentToolCall,
    transcriptIsBusy:
      typeof transcriptProps?.isBusy === "boolean" ? transcriptProps.isBusy : undefined,
    latestTurnStatus:
      typeof transcriptProps?.latestTurnStatus === "string" ? transcriptProps.latestTurnStatus : undefined,
    serverE2eMs,
    rawServerE2eMs,
    requestTimestampMs,
    responseTimestampMs,
    relayWallDurationMs,
    conversationUpdatedTimestampMs,
    debugCompletionTimestampMs,
    isMultiStepActuationTurn,
    isHandedOff,
    refetchTurn: typeof xo?.refetchTurn === "function" ? xo.refetchTurn : undefined,
    turnStatus,
    isActivelyStreaming,
    isTerminal,
    isHistoricalColdLoad,
    hasFiberMeta,
    relayEnvironment: relayEnv ?? undefined,
  };
  } catch {
    return null;
  }
}

/**
 * Determine the 0-based reply index (`subIndex`) of `respEl` within a single
 * user prompt's reply group — supporting BOTH nested `.conversation-container`
 * DOM AND Neon Island flat sibling `<section data-test-id="model-response">`
 * continuations (`Turn 1a` + `Turn 1b` where `Turn 1b` has `isRequestHidden: true`).
 */
export function resolveLogicalModelGroup(
  respEl: HTMLElement,
  gemini: Pick<GeminiApi, "SEL" | "qa" | "hasUserPromptContent" | "messages">,
): { subIndex: number; groupModels: HTMLElement[]; ownerUserEl: HTMLElement | null } {
  // 1. Check nested turn container first (Legacy Angular & grouped synthetic DOMs)
  const turnSel = gemini.SEL?.conversationTurn;
  const turnEl = turnSel ? respEl.closest?.<HTMLElement>(turnSel) ?? null : null;
  if (turnEl && typeof turnEl.querySelectorAll === "function") {
    try {
      const inTurnModels = Array.from(turnEl.querySelectorAll<HTMLElement>(gemini.SEL.modelResponse));
      const inTurnIdx = inTurnModels.indexOf(respEl);
      if (inTurnModels.length > 1 && inTurnIdx >= 0) {
        let ownerUser: HTMLElement | null = null;
        if (gemini.SEL?.userQuery) {
          const inTurnUsers = Array.from(turnEl.querySelectorAll<HTMLElement>(gemini.SEL.userQuery));
          for (let i = inTurnUsers.length - 1; i >= 0; i--) {
            if (typeof gemini.hasUserPromptContent !== "function" || gemini.hasUserPromptContent(inTurnUsers[i])) {
              ownerUser = inTurnUsers[i];
              break;
            }
          }
        }
        return { subIndex: inTurnIdx, groupModels: inTurnModels, ownerUserEl: ownerUser };
      }
    } catch {
      /* ignore mock selector errors */
    }
  }

  // 2. Walk flat transcript sequence (Neon Island `ChatTranscript` where Turn 1b has no user-query)
  if (typeof gemini.messages === "function") {
    try {
      const msgs = gemini.messages({ includeSynthetic: false });
      const pos = msgs.findIndex((m) => m.el === respEl);
      if (pos >= 0) {
        let ownerIdx = -1;
        for (let i = pos - 1; i >= 0; i--) {
          if (msgs[i].role === "user") {
            ownerIdx = i;
            break;
          }
        }
        const groupModels: HTMLElement[] = [];
        for (let i = ownerIdx + 1; i < msgs.length; i++) {
          if (msgs[i].role === "user") break;
          groupModels.push(msgs[i].el);
        }
        const subIdx = groupModels.indexOf(respEl);
        if (subIdx >= 0) {
          return {
            subIndex: subIdx,
            groupModels,
            ownerUserEl: ownerIdx >= 0 ? msgs[ownerIdx].el : null,
          };
        }
      }
    } catch {
      /* ignore partial mock gemini objects */
    }
  }

  return { subIndex: 0, groupModels: [respEl], ownerUserEl: null };
}

/**
 * Promote/mirror any value stored under ANY candidate key in `keys` (e.g. an
 * optimistic `clientTurnId` key recorded during live streaming) onto all
 * higher-priority permanent server keys (`responseId`, `turnId`, `requestId`)
 * so page reloads never lose stored durations or timestamps.
 */
export function promoteAliasedStorageKeys<T>(
  store: Record<string, T>,
  permanentServerKeys: readonly string[],
  allCandidateKeys: readonly string[],
): { value: T | undefined; promoted: boolean } {
  let found: T | undefined;
  for (let i = 0; i < allCandidateKeys.length; i++) {
    const k = allCandidateKeys[i];
    if (k && store[k] !== undefined) {
      found = store[k];
      break;
    }
  }
  if (found === undefined) return { value: undefined, promoted: false };
  let promoted = false;
  for (let i = 0; i < permanentServerKeys.length; i++) {
    const pk = permanentServerKeys[i];
    if (pk && store[pk] === undefined) {
      store[pk] = found;
      promoted = true;
    }
  }
  return { value: found, promoted };
}
