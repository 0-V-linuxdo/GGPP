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
const MAX_VALID_DURATION_MS = 60 * 60_000;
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
  transcriptIsBusy?: boolean;
  latestTurnStatus?: string;
  /** Optional server-reported end-to-end latency (`turnServerMetrics.e2eMs`). */
  serverE2eMs?: number;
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

function readOwnReactFiber(rawEl: any): any {
  if (!rawEl) return null;
  try {
    const candidates = rawEl.wrappedJSObject ? [rawEl.wrappedJSObject, rawEl] : [rawEl];
    for (const target of candidates) {
      if (!target || (typeof target !== "object" && typeof target !== "function")) continue;
      for (const k of Object.keys(target)) {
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
declare const unsafeWindow: (Window & typeof globalThis) | undefined;

export function findExactReactFiber(el: Element | null | undefined): any {
  if (!el) return null;
  const direct = readOwnReactFiber(el);
  if (direct) return direct;

  try {
    const pageWin: any =
      (typeof unsafeWindow !== "undefined" ? unsafeWindow : null) ??
      (globalThis as { unsafeWindow?: unknown }).unsafeWindow ??
      (typeof window !== "undefined" ? (window as { wrappedJSObject?: unknown }).wrappedJSObject : null) ??
      null;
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

function parseServerE2eMs(toolsDebugOutput: unknown): number | undefined {
  if (typeof toolsDebugOutput !== "string" || !toolsDebugOutput || toolsDebugOutput.length > 65536) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(toolsDebugOutput);
    const e2e = parsed?.e2eMs;
    if (typeof e2e === "number" && Number.isFinite(e2e) && e2e > 0 && e2e <= MAX_VALID_DURATION_MS) {
      return Math.round(e2e);
    }
  } catch {
    /* ignore non-JSON debug text */
  }
  return undefined;
}

function isTurnContextValue(v: any): boolean {
  return Boolean(
    v &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      ("isSettled" in v || "isAwaitingTurnPunctualRefresh" in v) &&
      ("hasStreamedInMount" in v || "isColdLoadedTurn" in v || "timestampMs" in v || "turnId" in v || "requestId" in v),
  );
}

function findTurnContextInMemoCache(fiber: any): any {
  const data = fiber?.updateQueue?.memoCache?.data;
  if (!Array.isArray(data)) return null;
  for (let i = 0; i < data.length; i++) {
    const row = data[i];
    if (!Array.isArray(row)) {
      if (isTurnContextValue(row)) return row;
      continue;
    }
    for (let j = 0; j < row.length; j++) {
      if (isTurnContextValue(row[j])) return row[j];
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
  el: Element | null | undefined,
): IslandElementTurnSnapshot | null {
  if (!el) return null;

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
            if (!xo && isTurnContextValue(mp.value)) {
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
            if (!turnPropObj && mp.turn && typeof mp.turn === "object") {
              turnPropObj = mp.turn;
            }
          }
          if (!transcriptProps && "latestTurnStatus" in mp && "isBusy" in mp) {
            transcriptProps = mp;
          }
        }
        if (!passedExchangeBoundary && !xo) {
          const cachedXo = findTurnContextInMemoCache(cur);
          if (cachedXo) xo = cachedXo;
        }
        if (mp && typeof mp === "object" && ("exchangeId" in mp || "publicTurnId" in mp || "turnRef" in mp)) {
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

  const timestampMs =
    parseGeminiTimestampMs(xo?.timestampMs) ??
    parseGeminiTimestampMs(turnPropObj?.timestamp) ??
    parseGeminiTimestampMs(exchangeProps?.timestamp);

  const isFailed = xo?.isFailed === true || domStatus === "failed";
  const isStopped = xo?.isStopped === true || domStatus === "stopped";
  const isSettled =
    typeof xo?.isSettled === "boolean"
      ? xo.isSettled
      : domStatus === "settled"
        ? true
        : domStatus === "pending" || domStatus === "streaming"
          ? false
          : undefined;

  let turnStatus: NormalizedTurnStatus | null = domStatus;
  if (!turnStatus) {
    if (isStopped) turnStatus = "stopped";
    else if (isFailed) turnStatus = "failed";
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

  const isHistoricalColdLoad = Boolean(
    isColdLoadedTurn === true ||
      isPersistedTurn === true ||
      (hasStreamedInMount === false && isTerminal),
  );

  const isActivelyStreaming =
    !isTerminal &&
    Boolean(
      turnStatus === "pending" ||
        turnStatus === "streaming" ||
        (xo && xo.isSettled === false && !isHistoricalColdLoad),
    );

  return {
    conversationId: cleanId(xo?.conversationId ?? veMeta?.conversationId ?? exchangeProps?.conversationId ?? transcriptProps?.conversationId),
    turnId: cleanId(xo?.turnId ?? turnPropObj?.id ?? domTurnId),
    requestId: cleanId(xo?.identity?.requestId ?? xo?.requestId ?? veMeta?.requestId ?? exchangeProps?.requestId ?? domRequestId),
    responseId: cleanId(xo?.identity?.responseId ?? veMeta?.responseId ?? domResponseId),
    clientTurnId: cleanId(xo?.worldGenClientTurnId ?? veMeta?.clientTurnId),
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
    transcriptIsBusy:
      typeof transcriptProps?.isBusy === "boolean" ? transcriptProps.isBusy : undefined,
    latestTurnStatus:
      typeof transcriptProps?.latestTurnStatus === "string" ? transcriptProps.latestTurnStatus : undefined,
    serverE2eMs:
      parseServerE2eMs(xo?.toolsDebugOutput) ??
      (typeof xo?.streamTelemetry?.e2eMs === "number" &&
      Number.isFinite(xo.streamTelemetry.e2eMs) &&
      xo.streamTelemetry.e2eMs > 0
        ? Math.round(xo.streamTelemetry.e2eMs)
        : undefined),
    refetchTurn: typeof xo?.refetchTurn === "function" ? xo.refetchTurn : undefined,
    turnStatus,
    isActivelyStreaming,
    isTerminal,
    isHistoricalColdLoad,
    hasFiberMeta,
    relayEnvironment: relayEnv ?? undefined,
  };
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
