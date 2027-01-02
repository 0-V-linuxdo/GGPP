import { isVisible } from "../../../../src/lib/dom";
import {
  findExactReactFiber as findReactFiberOnNode,
  getPageWindow,
  isArrayLikeList,
  readIslandElementTurnSnapshot,
  readOwnKeysCrossRealm,
  toPageCallback,
  toPageData,
} from "./islandTurnSource";

const SUBAGENT_ZERO_RUNNING_RE =
  /\b0+(?:\s+of\s+\d+|\s*\/\s*\d+)?\s+subagents?\s+(?:running|in\s+progress)\b|(?:^|[^\d])0+(?:\s*\/\s*\d+)?\s*个?\s*(?:子代理\s*)?(?:正在运行|运行中)|\d+\s*个子代理中有\s*0+\s*个\s*(?:正在运行|运行中)/i;

const SUBAGENT_NEGATED_OR_ENDED_RE =
  /\b(?:no|not|without|zero)\s+(?:[\w-]+\s+){0,2}(?:subagents?|background\s+tasks?|tasks?)\b|\b(?:finished|stopped|cancelled|canceled|failed|done)\s+(?:working\s+in\s+the\s+background|running\s+tasks?\s+in\s+parallel|running\s+(?:\d+\s+)?subagents?|background\s+tasks?)\b|(?:没有|沒有|无|無|暂无|暫無)\s*(?:任何)?(?:子代理|后台任务|背景任務)|(?:已停止|已取消|已结束|已結束|不再)\s*(?:后台处理|背景處理|后台任务|背景任務|并行运行|並行執行|运行|運行)/i;

export const SUBAGENT_RUNNING_RE =
  /^(?!.*\b0+(?:\s+of\s+\d+|\s*\/\s*\d+)?\s+subagents?\s+(?:running|in\s+progress)\b)(?!.*(?:^|[^\d])0+(?:\s*\/\s*\d+)?\s*个?\s*(?:子代理\s*)?(?:正在运行|运行中))(?!.*\d+\s*个子代理中有\s*0+\s*个\s*(?:正在运行|运行中)).*(?:\b(?:[1-9]\d*(?:\s+of\s+\d+|\s*\/\s*\d+)?\s+)?subagents?\s+(?:running|in\s+progress)\b|\brunning\s+[1-9]\d*\s+subagents?\b|\brunning\s+tasks?\s+in\s+parallel\b|\bworking\s+in\s+the\s+background\b|\bbackground\s+tasks?\s+(?:running|in\s+progress)\b|(?:[1-9]\d*(?:\s*\/\s*\d+)?\s*[个個]\s*)?子代理(?:程式|人)?(?:正在[运運]行|[运運]行中|正在執行|執行中)|正在[运運]行\s*[1-9]\d*\s*[个個]?\s*子代理|\d+\s*[个個]子代理中有\s*[1-9]\d*\s*[个個]\s*(?:正在[运運]行|[运運]行中)|正在并行运行任务|正在並行執行任務|并行执行中|並行執行中|后台任务(?:正在运行|运行中)|背景任務(?:正在執行|執行中)|正在后台处理|正在背景處理)/i;

export const SUBAGENT_COMPLETED_RE =
  /(?:\b(?:all\s+subagents?|subagents?)\s+(?:completed|complete|done|finished)\b|\b([1-9]\d*)\s*(?:of|\/)\s*\1\s+subagents?\s+(?:completed|complete|done|finished)\b|(?:所有|全部)?子(?:代理|任务|任務)(?:程式|人)?(?:已|全部)?完成)/i;

const SUBAGENT_PARTIAL_EN_RE =
  /\b(\d+)\s*(?:of|\/)\s*(\d+)\s+subagents?(?:\s+(?:completed|complete|done|finished))?\b/i;

const SUBAGENT_PARTIAL_EN_PREFIX_RE =
  /\b(?:completed|complete|done|finished)\s+(\d+)\s*(?:of|\/)\s*(\d+)\s+subagents?\b/i;

const SUBAGENT_PARTIAL_ZH_TOTAL_FIRST_RE =
  /(\d+)\s*个?\s*子代理(?:中)?\s*(?:已|共)?(?:完成|结束)(?:了)?\s*(\d+)\s*个?/i;

const SUBAGENT_PARTIAL_ZH_FRAC_RE =
  /(?:已完成|完成)?\s*(\d+)\s*\/\s*(\d+)\s*个?\s*子代理(?:\s*(?:已完成|完成|结束))?/i;

export const ACTIVE_THINKING_TEXT_RE =
  /^(?:thinking(?:\s+it\s+through|\s+about\b.*)?(?:\.\.\.|…)|正在思考.*|思考中.*)$/i;

const ACTIVE_THINKING_PREFIX_RE =
  /^(?:thinking(?:\s+it\s+through|\s+about\b[^\n]{0,40})?\s*(?:\.\.\.|…)|正在思考|思考中)/i;

const FINISHED_THINKING_LABEL_RE =
  /^(?:finished\s+thinking|thought\s+for\b|已完成思考|完成思考|思考完成|思考完[毕畢]|思考了\b)/i;

export const SUBAGENT_WAIT_SENTINEL_RE = /^WAITING[_ ]FOR[_ ]SUBAGENTS?[.!]?$/i;

const THINKING_DURATION_CHEVRON_PREFIX_RE =
  /^(?:(?:[>›»]|chevron_right|keyboard_arrow_(?:right|down|up)|expand_(?:more|less)|(?:\d+h\s*)?(?:\d+m\s*)?\d+(?:\.\d+)?s)(?:\s+|$))+/i;

export function isSubagentWaitSentinelText(raw: string | null | undefined): boolean {
  let txt = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!txt) return false;
  if (SUBAGENT_WAIT_SENTINEL_RE.test(txt)) return true;
  if (FINISHED_THINKING_LABEL_RE.test(txt)) {
    txt = txt.replace(FINISHED_THINKING_LABEL_RE, "").trim();
    txt = txt.replace(THINKING_DURATION_CHEVRON_PREFIX_RE, "").trim();
    if (SUBAGENT_WAIT_SENTINEL_RE.test(txt)) return true;
  }
  return false;
}

export function resolveCurrentExchangeModelStartIdx(
  root: ParentNode,
  responses: readonly Element[],
  userSel = "user-query, [data-test-id='user-query'], [data-testid='user-query']",
  hasPromptContent?: (userEl: HTMLElement) => boolean,
  maxLookback = 8,
): number {
  if (responses.length <= 1) return 0;
  const unanchoredStart = Math.max(0, responses.length - 2);
  const anchoredFloor = Math.max(0, responses.length - maxLookback);
  try {
    const users = [...root.querySelectorAll<HTMLElement>(userSel)];
    for (let ui = users.length - 1; ui >= 0; ui--) {
      const u = users[ui];
      const contentful = hasPromptContent
        ? hasPromptContent(u)
        : (u.textContent ?? "").replace(/\s+/g, " ").trim().length > 0;
      if (!contentful || typeof u.compareDocumentPosition !== "function") continue;
      for (let ri = 0; ri < responses.length; ri++) {
        const r = responses[ri];
        if (typeof r.compareDocumentPosition === "function" && (u.compareDocumentPosition(r) & 4) !== 0) {
          return Math.max(anchoredFloor, ri);
        }
      }
      return responses.length;
    }
  } catch {
    /* ignore minimal stub DOM */
  }
  return unanchoredStart;
}

const ISLAND_MAX_ACTIVE_TURN_AGE_MS = 6 * 60 * 60_000;

export interface IslandTurnFiberActivity {
  isSettled?: boolean;
  isFailed?: boolean;
  isStopped?: boolean;
  isAwaitingTurnPunctualRefresh?: boolean;
  deepResearchInProgress?: boolean;
  timestampMs?: number;
  turnId?: string;
  requestId?: string;
  responseId?: string;
  clientTurnId?: string;
  conversationId?: string;
  hasStreamedInMount?: boolean;
  isColdLoadedTurn?: boolean;
  isPersistedTurn?: boolean;
  isHistoricalColdLoad?: boolean;
  serverE2eMs?: number;
  refetchTurn?: (onDone?: () => void, opts?: { preserveOnNull?: boolean }) => void;
}

export function readIslandTurnFiberActivity(lastResp: Element): IslandTurnFiberActivity | null {
  const snap = readIslandElementTurnSnapshot(lastResp);
  if (!snap) return null;
  if (snap.relayEnvironment && !cachedSidebarRelayEnv) {
    cachedSidebarRelayEnv = snap.relayEnvironment;
  }
  if (!snap.hasFiberMeta) return null;
  return {
    isSettled: snap.isSettled,
    isFailed: snap.isFailed,
    isStopped: snap.isStopped,
    isAwaitingTurnPunctualRefresh: snap.isAwaitingTurnPunctualRefresh,
    deepResearchInProgress: snap.deepResearchInProgress,
    timestampMs: snap.timestampMs,
    turnId: snap.turnId,
    requestId: snap.requestId,
    responseId: snap.responseId,
    clientTurnId: snap.clientTurnId,
    conversationId: snap.conversationId,
    hasStreamedInMount: snap.hasStreamedInMount,
    isColdLoadedTurn: snap.isColdLoadedTurn,
    isPersistedTurn: snap.isPersistedTurn,
    isHistoricalColdLoad: snap.isHistoricalColdLoad,
    serverE2eMs: snap.serverE2eMs,
    refetchTurn: snap.refetchTurn,
  };
}

export function readIslandTurnTimestampMs(respEl: Element | null | undefined): number | undefined {
  if (!respEl) return undefined;
  const ts = readIslandElementTurnSnapshot(respEl)?.timestampMs;
  return typeof ts === "number" && Number.isFinite(ts) && ts > 0 ? ts : undefined;
}

function readIslandComposerAgentBusy(root: ParentNode): boolean {
  const probeDoc = (doc: ParentNode | null | undefined): boolean => {
    if (!doc || typeof doc.querySelector !== "function") return false;
    try {
      const dock = doc.querySelector("[data-chat-composer-dock]");
      if (!dock) return false;
      const ed =
        dock.querySelector(
          "[data-lexical-editor='true'], [data-test-id='prompt-input'], [data-testid='prompt-input']",
        ) ?? dock;
      const target = (ed as any).wrappedJSObject ?? ed;
      if (!target || typeof target !== "object") return false;
      const fiber = findReactFiberOnNode(target);
      for (let cur = fiber, d = 0; cur && d < 36; cur = cur.return, d++) {
        const mp = cur.memoizedProps;
        if (mp && typeof mp === "object" && typeof mp.agentBusy === "boolean") {
          return mp.agentBusy;
        }
      }
    } catch {
      /* ignore */
    }
    return false;
  };
  if (probeDoc(root)) return true;
  try {
    const pageDoc =
      typeof unsafeWindow !== "undefined" && unsafeWindow?.document ? unsafeWindow.document : null;
    if (pageDoc && pageDoc !== root) return probeDoc(pageDoc);
  } catch {
    /* ignore */
  }
  return false;
}

export const DEFAULT_SETTLE_MS = 200;
export const PRE_SUBAGENT_ROW_SETTLE_MS = 1250;
export const THINKING_GAP_SETTLE_MS = 2000;
export const SUBAGENT_SETTLE_MS = 6000;
export const COMPLETED_SUBAGENT_MAX_WAIT_MS = 20_000;
export const FULL_SUBAGENT_SYNTHESIS_WAIT_MS = 180_000;

export function textIndicatesSubagentsRunning(text: string | null | undefined): boolean {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s || s.length > 80) return false;
  if (SUBAGENT_ZERO_RUNNING_RE.test(s)) return false;
  if (SUBAGENT_NEGATED_OR_ENDED_RE.test(s)) return false;
  if (SUBAGENT_RUNNING_RE.test(s)) return true;

  for (const re of [SUBAGENT_PARTIAL_EN_RE, SUBAGENT_PARTIAL_EN_PREFIX_RE, SUBAGENT_PARTIAL_ZH_FRAC_RE]) {
    const m = s.match(re);
    if (m) {
      const completed = Number(m[1]);
      const total = Number(m[2]);
      if (Number.isFinite(completed) && Number.isFinite(total) && total > 0 && completed < total) {
        return true;
      }
    }
  }

  const zhTotalFirst = s.match(SUBAGENT_PARTIAL_ZH_TOTAL_FIRST_RE);
  if (zhTotalFirst) {
    const total = Number(zhTotalFirst[1]);
    const completed = Number(zhTotalFirst[2]);
    if (Number.isFinite(completed) && Number.isFinite(total) && total > 0 && completed < total) {
      return true;
    }
  }

  return false;
}

export function textIndicatesSubagentsCompleted(text: string | null | undefined): boolean {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s || s.length > 80) return false;
  if (textIndicatesSubagentsRunning(s)) return false;
  if (SUBAGENT_COMPLETED_RE.test(s)) return true;
  for (const re of [SUBAGENT_PARTIAL_EN_RE, SUBAGENT_PARTIAL_EN_PREFIX_RE, SUBAGENT_PARTIAL_ZH_FRAC_RE]) {
    const m = s.match(re);
    if (m) {
      const completed = Number(m[1]);
      const total = Number(m[2]);
      if (Number.isFinite(completed) && Number.isFinite(total) && total > 0 && completed >= total) {
        return true;
      }
    }
  }
  const zhTotalFirst = s.match(SUBAGENT_PARTIAL_ZH_TOTAL_FIRST_RE);
  if (zhTotalFirst) {
    const total = Number(zhTotalFirst[1]);
    const completed = Number(zhTotalFirst[2]);
    if (Number.isFinite(completed) && Number.isFinite(total) && total > 0 && completed >= total) {
      return true;
    }
  }
  return false;
}

export function textIndicatesActiveThinking(text: string | null | undefined): boolean {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s || s.length > 120) return false;
  if (ACTIVE_THINKING_TEXT_RE.test(s)) return true;
  if (ACTIVE_THINKING_PREFIX_RE.test(s)) {
    const rest = s.replace(ACTIVE_THINKING_PREFIX_RE, "").trim();
    if (!rest) return true;
    // Allow trailing chevron glyphs / ligatures or GG++ / native elapsed duration tokens (e.g. "1m 20s", "4.2s", "chevron_right", ">").
    if (/^(?:[>›»]|chevron_right|keyboard_arrow_(?:right|down|up)|expand_(?:more|less)|(?:\d+h\s*)?(?:\d+m\s*)?\d+(?:\.\d+)?s)(?:\s+(?:[>›»]|chevron_right|keyboard_arrow_(?:right|down|up)|expand_(?:more|less)|(?:\d+h\s*)?(?:\d+m\s*)?\d+(?:\.\d+)?s))*$/i.test(rest)) {
      return true;
    }
  }
  return false;
}

function isIgnoredOrHiddenNode(el: Element): boolean {
  if (
    el.getAttribute?.("aria-hidden") === "true" ||
    el.hasAttribute?.("hidden") ||
    (el as HTMLElement).hidden === true
  ) {
    return true;
  }
  const inlineStyle = (el as HTMLElement).style;
  if (
    inlineStyle &&
    (inlineStyle.display === "none" || inlineStyle.visibility === "hidden" || inlineStyle.opacity === "0")
  ) {
    return true;
  }
  try {
    const isSubagentOrThinkingSignal = Boolean(
      el.closest?.(
        "[data-testid*='subagent' i], [data-test-id*='subagent' i], [class*='subagent' i], subagent-card, subagent-status, spark-thinking-steps, [data-testid='spark-thinking-steps'], [data-test-id='spark-thinking-steps'], [data-testid='structured-thinking-card'], [data-test-id='structured-thinking-card'], [data-testid='chat-turn-thinking'], [data-test-id='chat-turn-thinking'], [data-testid='spark-acknowledgement-row'], [data-test-id='spark-acknowledgement-row'], [data-testid='optimistic-steering-thinking'], [data-test-id='optimistic-steering-thinking'], [data-testid='steering-waiting-status'], [data-test-id='steering-waiting-status'], [data-testid='vega-typing-bubble'], [data-test-id='vega-typing-bubble']",
      ) && !el.closest?.(".markdown, .model-response-text, pre, code, blockquote"),
    );
    if (
      el.closest?.(
        isSubagentOrThinkingSignal
          ? "[inert], [hidden], .thinking-collapsible.collapsed, .step-row.is-history, [data-ggpp-own], .ggpp-subagent-pill-wrap, .ggpp-subagent-pill, .ggpp-response-timer, #ggpp-layer, .ggpp-cls, .ggpp-queue, .ggpp-queue-tray, user-query, user-query-content, [data-test-id='user-query'], [data-testid='user-query'], [data-testid='user-prompt-content'], [data-test-id='user-prompt-content'], [data-testid='user-prompt-bubble'], [data-test-id='user-prompt-bubble'], .markdown, .model-response-text, .thoughts-content, .thought-content, .thinking-content, .model-thoughts-content, message-actions, [data-testid='chat-response-action-bar'], [data-test-id='chat-response-action-bar'], [data-testid='user-turn-actions'], [data-test-id='user-turn-actions'], pre, code, blockquote, input-container, input-area-v2, [data-chat-composer-dock], [data-lexical-editor='true'], [data-test-id='prompt-input'], [data-testid='prompt-input'], rich-textarea, textarea, side-navigation-content, [data-sidenav-island-root], [data-test-id='side-nav'], [data-testid='side-nav'], [data-test-id='conversation'], [data-testid='conversation'], nav, [role='navigation'], [role='menu'], [role='dialog'], .cdk-overlay-container, [data-base-ui-portal], [data-floating-ui-portal]"
          : "[inert], [hidden], .thinking-collapsible.collapsed, .step-row.is-history, [data-ggpp-own], .ggpp-subagent-pill-wrap, .ggpp-subagent-pill, .ggpp-response-timer, #ggpp-layer, .ggpp-cls, .ggpp-queue, .ggpp-queue-tray, user-query, user-query-content, [data-test-id='user-query'], [data-testid='user-query'], [data-testid='user-prompt-content'], [data-test-id='user-prompt-content'], [data-testid='user-prompt-bubble'], [data-test-id='user-prompt-bubble'], message-content, [data-model-response-turn-id], .markdown, .model-response-text, .thoughts-content, .thought-content, .thinking-content, .model-thoughts-content, message-actions, [data-testid='chat-response-action-bar'], [data-test-id='chat-response-action-bar'], [data-testid='user-turn-actions'], [data-test-id='user-turn-actions'], pre, code, blockquote, input-container, input-area-v2, [data-chat-composer-dock], [data-lexical-editor='true'], [data-test-id='prompt-input'], [data-testid='prompt-input'], rich-textarea, textarea, side-navigation-content, [data-sidenav-island-root], [data-test-id='side-nav'], [data-testid='side-nav'], [data-test-id='conversation'], [data-testid='conversation'], nav, [role='navigation'], [role='menu'], [role='dialog'], .cdk-overlay-container, [data-base-ui-portal], [data-floating-ui-portal]",
      )
    ) {
      return true;
    }
  } catch {
    /* ignore stub */
  }
  if (typeof getComputedStyle === "function") {
    if (!isVisible(el)) return true;
    try {
      const s = getComputedStyle(el);
      if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return true;
    } catch {
      /* detached / stub */
    }
  }
  return false;
}

function isInsideCompletedThinkingSteps(el: Element): boolean {
  try {
    if (el.classList?.contains?.("done") || el.classList?.contains?.("is-history")) return true;
    if (el.closest?.(".thinking-header.done, .thinking-collapsible.collapsed, .step-row.is-history")) {
      return true;
    }
    const stepsHost = el.closest?.(
      "spark-thinking-steps, [data-testid='spark-thinking-steps'], [data-test-id='spark-thinking-steps']",
    );
    if (
      stepsHost &&
      typeof stepsHost.querySelector === "function" &&
      stepsHost.querySelector(".thinking-header.done") &&
      !stepsHost.querySelector(".thinking-header:not(.done)")
    ) {
      return true;
    }
  } catch {
    /* ignore stub */
  }
  return false;
}

function isInsideMarkdownBody(el: Element): boolean {
  const isSubagentOrThinkingChrome = Boolean(
    el.closest?.(
      "[data-testid*='subagent' i], [data-test-id*='subagent' i], [class*='subagent' i], subagent-card, subagent-status, spark-thinking-steps, [data-testid='spark-thinking-steps'], [data-test-id='spark-thinking-steps'], [data-testid='structured-thinking-card'], [data-test-id='structured-thinking-card'], [data-testid='chat-turn-thinking'], [data-test-id='chat-turn-thinking'], [data-testid='spark-acknowledgement-row'], [data-test-id='spark-acknowledgement-row']",
    ) && !el.closest?.(".markdown, .model-response-text, pre, code, blockquote"),
  );
  if (isSubagentOrThinkingChrome) return false;
  let cur: Element | null = el;
  while (cur) {
    const tag = cur.localName || cur.tagName;
    if (tag === "message-content" || tag === "MESSAGE-CONTENT") return true;
    if (cur.classList?.contains("markdown") || cur.classList?.contains("model-response-text")) return true;
    cur = cur.parentElement;
  }
  return false;
}

function isProgressElement(el: Element): boolean {
  const tag = (el.tagName ?? "").toLowerCase();
  if (
    tag === "progress" ||
    tag === "circular-progress" ||
    tag === "mat-progress-spinner" ||
    tag === "mat-spinner" ||
    tag === "thinking-dots-animation"
  ) {
    return true;
  }
  const role = el.getAttribute?.("role")?.toLowerCase();
  if (role === "progressbar") return true;
  const tid = `${el.getAttribute?.("data-testid") || ""} ${el.getAttribute?.("data-test-id") || ""}`.toLowerCase();
  if (tid.includes("thinking-dots-animation") || tid.includes("subagents-status-row-thinking-indicator")) {
    return true;
  }
  const icon = `${el.getAttribute?.("data-mat-icon-name") || ""} ${el.getAttribute?.("fonticon") || ""}`.toLowerCase();
  if (icon.includes("progress_activity") || icon.includes("autorenew")) return true;
  return false;
}

const TURN_WRAP_FALLBACK_SEL =
  ".conversation-container, [data-testid='latest-turn-exchange'], [data-test-id='latest-turn-exchange'], [data-turn-id], article > div > div[id]";
const USER_QUERY_ANCESTOR_SEL = "user-query, [data-test-id='user-query'], [data-testid='user-query']";

/**
 * True when `resp` has mounted final completion chrome (`message-actions` / `[data-testid="chat-response-action-bar"]`,
 * error banner, or `.info-content`), whether inside `resp` or as a Neon Island turn-wrapper sibling
 * (strictly excluding GG++'s `.ggpp-fallback-action-bar` / `[data-ggpp-own]` and `user-query` action bars).
 */
export function responseHasFinalChrome(
  resp: Element | null | undefined,
  actionsSel = "message-actions",
  errorSel = ".error-message",
  turnSel?: string,
): boolean {
  if (!resp || typeof resp.querySelector !== "function") return false;
  try {
    if (
      (actionsSel && resp.querySelector(actionsSel)) ||
      (errorSel && resp.querySelector(errorSel)) ||
      resp.querySelector(".info-content")
    ) {
      return true;
    }
    if (!actionsSel) return false;
    let sib = (resp as HTMLElement).nextElementSibling as HTMLElement | null;
    while (sib) {
      if (
        sib.matches?.("model-response, [data-test-id='model-response'], [data-testid='model-response']") ||
        sib.matches?.(USER_QUERY_ANCESTOR_SEL)
      ) {
        break;
      }
      if (!sib.hasAttribute?.("data-ggpp-own") && !sib.classList?.contains?.("ggpp-fallback-action-bar")) {
        if (sib.matches?.(actionsSel)) return true;
        const nested = sib.querySelector?.(actionsSel) ?? null;
        if (nested && !(nested as HTMLElement).closest?.(USER_QUERY_ANCESTOR_SEL)) return true;
      }
      sib = sib.nextElementSibling as HTMLElement | null;
    }
    const turnWrap =
      (typeof (resp as HTMLElement).closest === "function"
        ? (resp as HTMLElement).closest(turnSel || TURN_WRAP_FALLBACK_SEL)
        : null) ?? (resp as HTMLElement).parentElement;
    if (turnWrap && turnWrap !== resp && typeof turnWrap.querySelector === "function") {
      const siblingModels =
        typeof turnWrap.querySelectorAll === "function"
          ? turnWrap.querySelectorAll("model-response, [data-test-id='model-response'], [data-testid='model-response']")
          : null;
      if (!siblingModels || siblingModels.length <= 1) {
        const bar = turnWrap.querySelector(actionsSel);
        if (
          bar &&
          !(bar as HTMLElement).hasAttribute?.("data-ggpp-own") &&
          !(bar as HTMLElement).classList?.contains?.("ggpp-fallback-action-bar") &&
          !(bar as HTMLElement).closest?.(USER_QUERY_ANCESTOR_SEL)
        ) {
          return true;
        }
      }
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Detect when the latest `model-response` is still actively thinking or awaiting
 * an in-flight tool/connector call (e.g. "Thinking it through..." with no
 * completed `message-actions` footer yet), even if Gemini temporarily hides the
 * composer Stop button between tool legs or during chat-switch hydration.
 */
export function hasActiveThinkingOrToolCall(
  root: ParentNode,
  modelResponseSel = "model-response",
  responseActionsSel = "message-actions",
  errorSel = ".error-message",
  turnSel?: string,
): boolean {
  let lastResp: Element | null = null;
  try {
    const responses = [...root.querySelectorAll(modelResponseSel)];
    if (responses.length === 0) return false;
    lastResp = responses[responses.length - 1];
  } catch {
    return false;
  }
  if (!lastResp) return false;

  if (responseHasFinalChrome(lastResp, responseActionsSel, errorSel, turnSel)) {
    return false;
  }

  const turnStatus = (lastResp.getAttribute?.("data-turn-status") ?? "").trim().toLowerCase();
  if (turnStatus === "failed" || turnStatus === "cancelled" || turnStatus === "stopped") {
    return false;
  }

  const snap = readIslandElementTurnSnapshot(lastResp);
  const fiberTurn = readIslandTurnFiberActivity(lastResp);
  if ((fiberTurn && (fiberTurn.isFailed || fiberTurn.isStopped)) || snap?.isFailed || snap?.isStopped) {
    return false;
  }
  if (
    snap?.isSettled === true &&
    !snap.isHandedOff &&
    !snap.isActivelyStreaming &&
    snap.suppressCompleteForSubagents !== true &&
    responseHasSubstantiveBody(lastResp)
  ) {
    return false;
  }
  if (turnStatus === "pending" || turnStatus === "streaming" || snap?.isActivelyStreaming) {
    return true;
  }

  const isStaleColdTurn =
    fiberTurn?.hasStreamedInMount !== true &&
    typeof fiberTurn?.timestampMs === "number" &&
    fiberTurn.timestampMs > 0 &&
    Date.now() - fiberTurn.timestampMs > ISLAND_MAX_ACTIVE_TURN_AGE_MS;

  if (!isStaleColdTurn) {
    if (
      fiberTurn &&
      (fiberTurn.isAwaitingTurnPunctualRefresh ||
        fiberTurn.deepResearchInProgress ||
        (fiberTurn.isSettled === false && turnStatus !== "settled"))
    ) {
      return true;
    }
    if (turnStatus !== "settled" && fiberTurn?.isSettled !== true && readIslandComposerAgentBusy(root)) {
      return true;
    }
  }

  const turnScope: ParentNode =
    (typeof (lastResp as HTMLElement).closest === "function"
      ? (lastResp as HTMLElement).closest(
          ".conversation-container, [data-testid='latest-turn-exchange'], [data-test-id='latest-turn-exchange'], article[aria-label='Conversation'] > div > div[id], article > div > div[id]",
        )
      : null) ?? lastResp;

  try {
    if (!isStaleColdTurn) {
      for (const liveNode of turnScope.querySelectorAll(
        "thinking-dots-animation, spark-thinking-steps[data-progressive-mode]:not([data-progressive-mode='false']):not([data-progressive-mode='off']), [data-testid='optimistic-steering-thinking'], [data-test-id='optimistic-steering-thinking'], [data-testid='steering-waiting-status'], [data-test-id='steering-waiting-status'], [data-testid='vega-typing-bubble'], [data-test-id='vega-typing-bubble'], [data-testid='spark-acknowledgement-row'], [data-test-id='spark-acknowledgement-row'], [data-testid='spark-acknowledgement'], [data-test-id='spark-acknowledgement'], [data-testid='subagents-status-row-thinking-indicator'], [data-test-id='subagents-status-row-thinking-indicator'], [data-testid='thinking-dots-animation'], [data-test-id='thinking-dots-animation'], [data-testid='image-generation-shimmer'], [data-test-id='image-generation-shimmer'], [data-testid='spark-thinking-steps'][data-progressive-mode]:not([data-progressive-mode='false']):not([data-progressive-mode='off']), [data-test-id='spark-thinking-steps'][data-progressive-mode]:not([data-progressive-mode='false']):not([data-progressive-mode='off'])",
      )) {
        if (isIgnoredOrHiddenNode(liveNode) || isInsideCompletedThinkingSteps(liveNode)) continue;
        const tid = liveNode.getAttribute?.("data-testid") ?? liveNode.getAttribute?.("data-test-id") ?? "";
        const isDotsNode =
          tid === "thinking-dots-animation" ||
          liveNode.tagName?.toUpperCase() === "THINKING-DOTS-ANIMATION";
        if (isDotsNode && typeof (liveNode as HTMLElement).closest === "function") {
          const hdr = (liveNode as HTMLElement).closest(
            "[data-testid='spark-thinking-steps-header'], [data-test-id='spark-thinking-steps-header'], [data-testid='chat-turn-thinking'], [data-test-id='chat-turn-thinking'], spark-thinking-steps .thinking-header, .thinking-header",
          );
          if (hdr?.classList?.contains?.("done")) continue;
          const hdrLabel = (hdr?.textContent ?? "").replace(/\s+/g, " ").trim();
          if (hdrLabel && FINISHED_THINKING_LABEL_RE.test(hdrLabel)) continue;
        }
        return true;
      }
      for (const liveThink of turnScope.querySelectorAll(
        "[data-testid='chat-turn-thinking'][role='status'], [data-test-id='chat-turn-thinking'][role='status']",
      )) {
        if (isIgnoredOrHiddenNode(liveThink) || isInsideCompletedThinkingSteps(liveThink)) continue;
        const label = (liveThink.textContent ?? "").replace(/\s+/g, " ").trim();
        if (label && FINISHED_THINKING_LABEL_RE.test(label)) continue;
        return true;
      }
      for (const sp of turnScope.querySelectorAll(
        "model-thoughts progress, model-thoughts [role='progressbar'], model-thoughts circular-progress, model-thoughts mat-progress-spinner, model-thoughts mat-spinner, spark-thinking-steps progress, spark-thinking-steps [role='progressbar'], spark-thinking-steps circular-progress, spark-thinking-steps mat-progress-spinner, spark-thinking-steps mat-spinner, thinking-overlay progress, thinking-overlay [role='progressbar'], thinking-overlay circular-progress, thinking-overlay mat-progress-spinner, [data-testid='spark-thinking-steps'] progress, [data-testid='spark-thinking-steps'] [role='progressbar'], [data-testid='spark-thinking-steps'] circular-progress, [data-test-id='spark-thinking-steps'] progress, [data-test-id='spark-thinking-steps'] [role='progressbar'], [data-test-id='spark-thinking-steps'] circular-progress, [data-testid='chat-turn-thinking'] progress, [data-testid='chat-turn-thinking'] [role='progressbar'], [data-testid='chat-turn-thinking'] circular-progress, [data-test-id='chat-turn-thinking'] progress, [data-test-id='chat-turn-thinking'] [role='progressbar'], [data-test-id='chat-turn-thinking'] circular-progress",
      )) {
        if (isIgnoredOrHiddenNode(sp)) continue;
        return true;
      }
      for (const el of turnScope.querySelectorAll(
        "[data-testid='spark-thinking-steps-header'], [data-test-id='spark-thinking-steps-header'], [data-testid='chat-turn-thinking'] button, [data-test-id='chat-turn-thinking'] button, model-thoughts button, thinking-overlay button, thought-header, [class*='thoughts-header' i], [class*='thought-header' i], [class*='thinking-header' i], button, [role='button'], span, div",
      )) {
        if (el.childElementCount > 6) continue;
        if (isInsideMarkdownBody(el) || isInsideCompletedThinkingSteps(el)) continue;
        if (!textIndicatesActiveThinking(el.textContent)) continue;
        if (isIgnoredOrHiddenNode(el)) continue;
        return true;
      }
    }
  } catch {
    return false;
  }

  return false;
}

const SUBAGENT_CANDIDATE_SEL =
  "model-thoughts, [data-test-id*='subagent' i], [data-testid*='subagent' i], [class*='subagent' i], [class*='thought' i], [class*='thinking' i], [class*='status' i], button, span, div";

const SUBAGENT_TEXT_HINT_RE = /subagent|parallel|background|子代理|子任务|子任務|并行|並行|后台|背景/i;

const SUBAGENT_SPINNER_SEL = [
  "[data-testid='subagents-status-row-thinking-indicator']",
  "[data-test-id='subagents-status-row-thinking-indicator']",
  "[data-testid*='subagent' i] [data-testid='thinking-dots-animation']",
  "[data-test-id*='subagent' i] [data-testid='thinking-dots-animation']",
  "[data-testid*='subagent' i] [data-test-id='thinking-dots-animation']",
  "[data-test-id*='subagent' i] [data-test-id='thinking-dots-animation']",
  "[data-testid*='subagent' i] thinking-dots-animation",
  "[data-test-id*='subagent' i] thinking-dots-animation",
  "[class*='subagent' i] thinking-dots-animation",
  "subagent-card thinking-dots-animation",
  "subagent-status thinking-dots-animation",
  "[data-test-id*='subagent' i] progress",
  "[data-test-id*='subagent' i] [role='progressbar']",
  "[data-test-id*='subagent' i] circular-progress",
  "[data-test-id*='subagent' i] mat-progress-spinner",
  "[data-test-id*='subagent' i] mat-spinner",
  "[data-testid*='subagent' i] progress",
  "[data-testid*='subagent' i] [role='progressbar']",
  "[data-testid*='subagent' i] circular-progress",
  "[data-testid*='subagent' i] mat-progress-spinner",
  "[data-testid*='subagent' i] mat-spinner",
  "[class*='subagent' i] progress",
  "[class*='subagent' i] [role='progressbar']",
  "[class*='subagent' i] circular-progress",
  "[class*='subagent' i] mat-progress-spinner",
  "[class*='subagent' i] mat-spinner",
  "subagent-card progress",
  "subagent-card [role='progressbar']",
  "subagent-card circular-progress",
  "subagent-card mat-progress-spinner",
  "subagent-card mat-spinner",
  "subagent-status progress",
  "subagent-status [role='progressbar']",
  "subagent-status circular-progress",
  "subagent-status mat-progress-spinner",
  "subagent-status mat-spinner",
].join(", ");

export function scopeHasCompletedSubagentsBanner(scope: ParentNode | null | undefined): boolean {
  if (!scope || typeof scope.querySelectorAll !== "function") return false;
  let candidates: Element[] = [];
  try {
    candidates = [...scope.querySelectorAll(SUBAGENT_CANDIDATE_SEL)];
  } catch {
    return false;
  }
  for (const el of candidates) {
    const isExplicitSubagentHost = Boolean(
      el.matches?.("[data-testid*='subagent' i], [data-test-id*='subagent' i], subagent-status, subagent-card"),
    );
    if (!isExplicitSubagentHost && el.childElementCount > 8) continue;
    if (isInsideMarkdownBody(el)) continue;
    const text = el.textContent;
    if (!text || text.length > 200 || !SUBAGENT_TEXT_HINT_RE.test(text)) continue;
    if (!textIndicatesSubagentsCompleted(text)) continue;
    if (isIgnoredOrHiddenNode(el)) continue;
    return true;
  }
  return false;
}

export function responseHasCompletedSubagentsBanner(
  respEl: Element | null | undefined,
  turnSel = ".conversation-container",
): boolean {
  if (!respEl) return false;
  let scope: ParentNode = respEl;
  try {
    const turnContainer = typeof respEl.closest === "function" ? respEl.closest(turnSel) : null;
    if (turnContainer) scope = turnContainer;
  } catch {
    /* ignore stub */
  }
  return scopeHasCompletedSubagentsBanner(scope);
}

/**
 * Detect Gemini's active subagent status line (e.g. "2 subagents running",
 * "1 of 3 subagents completed", or an active subagent progress spinner),
 * where the composer Stop button is absent even though the turn is still active —
 * scanning backwards across all `model-response` turns in the current conversation
 * so still-running subagents on an earlier turn are detected even after a follow-up
 * user message or synthetic continuation container.
 */
export function hasRunningSubagents(
  root: ParentNode,
  modelResponseSel = "model-response",
  opts: {
    turnSel?: string;
    userSel?: string;
    hasPromptContent?: (userEl: HTMLElement) => boolean;
  } = {},
): boolean {
  const { turnSel = ".conversation-container" } = opts;

  let responses: HTMLElement[] = [];
  try {
    responses = [...root.querySelectorAll<HTMLElement>(modelResponseSel)];
  } catch {
    responses = [];
  }

  if (responses.length === 0) return false;

  const scopes: Array<{ node: ParentNode; settled: boolean }> = [];
  const seen = new Set<ParentNode>();
  const addScope = (node: ParentNode | null | undefined, settled: boolean) => {
    if (!node || seen.has(node)) return;
    seen.add(node);
    scopes.push({ node, settled });
  };

  const startIdx = resolveCurrentExchangeModelStartIdx(
    root,
    responses,
    opts.userSel,
    opts.hasPromptContent,
    8,
  );
  let chatSession: IslandChatSessionActivity | null | undefined;
  const isChatSessionBusy = () => {
    if (chatSession === undefined) {
      chatSession = readIslandChatSessionActivity(root, modelResponseSel);
    }
    return Boolean(
      chatSession &&
        (chatSession.hasActiveStream ||
          chatSession.isStreaming ||
          chatSession.hasWatchingTurn ||
          chatSession.hasRunningAgenticTask),
    );
  };
  for (let i = responses.length - 1; i >= startIdx; i--) {
    const resp = responses[i];
    const tStatus = (resp.getAttribute?.("data-turn-status") ?? "").trim().toLowerCase();
    if (tStatus === "failed" || tStatus === "cancelled" || tStatus === "stopped") {
      continue;
    }
    const ft = readIslandTurnFiberActivity(resp);
    if (ft && (ft.isFailed || ft.isStopped)) {
      continue;
    }
    const snap = readIslandElementTurnSnapshot(resp);
    if (snap?.hasFiberMeta) {
      if (
        typeof snap.dispatchedSubagentTotalCount === "number" &&
        snap.dispatchedSubagentTotalCount > 0 &&
        snap.dispatchedSubagentRunningCount === 0
      ) {
        continue;
      }
      const frozenIdleColdTranscript =
        snap.isColdLoadedTurn === true &&
        snap.hasStreamedInMount === false &&
        snap.transcriptIsBusy === false;
      if (
        (frozenIdleColdTranscript ||
          (snap.isHistoricalColdLoad &&
            !(typeof snap.dispatchedSubagentRunningCount === "number" && snap.dispatchedSubagentRunningCount > 0) &&
            snap.suppressCompleteForSubagents !== true &&
            snap.transcriptIsBusy !== true)) &&
        !isChatSessionBusy()
      ) {
        continue;
      }
    }
    const isSettled = tStatus === "settled" || ft?.isSettled === true;
    const turnContainer = typeof resp.closest === "function" ? resp.closest(turnSel) : null;
    addScope(turnContainer ?? resp, isSettled);
  }

  for (const { node: scope, settled } of scopes) {
    if (scopeHasCompletedSubagentsBanner(scope)) continue;
    try {
      for (const sp of scope.querySelectorAll(SUBAGENT_SPINNER_SEL)) {
        if (
          settled &&
          sp.matches?.("thinking-dots-animation, [data-testid='thinking-dots-animation'], [data-test-id='thinking-dots-animation']") &&
          !sp.closest?.(
            "[data-testid*='subagent' i], [data-test-id*='subagent' i], [class*='subagent' i], subagent-card, subagent-status",
          )
        ) {
          continue;
        }
        if (!isProgressElement(sp)) continue;
        if (isInsideCompletedThinkingSteps(sp) || isIgnoredOrHiddenNode(sp)) continue;
        return true;
      }
    } catch {
      /* ignore selector fallback */
    }

    let candidates: Element[] = [];
    try {
      candidates = [...scope.querySelectorAll(SUBAGENT_CANDIDATE_SEL)];
    } catch {
      continue;
    }

    for (const el of candidates) {
      const isExplicitSubagentHost = Boolean(
        el.matches?.("[data-testid*='subagent' i], [data-test-id*='subagent' i], subagent-status, subagent-card"),
      );
      if (!isExplicitSubagentHost && el.childElementCount > 8) continue;
      if (isInsideMarkdownBody(el) || isInsideCompletedThinkingSteps(el)) continue;
      const text = el.textContent;
      if (!text || text.length > 200 || !SUBAGENT_TEXT_HINT_RE.test(text)) continue;
      if (!textIndicatesSubagentsRunning(text)) continue;
      if (isIgnoredOrHiddenNode(el)) continue;
      return true;
    }
  }
  return false;
}

const NON_BODY_EXCLUDED_SEL =
  "model-thoughts, thinking-overlay, spark-thinking-steps, thinking-dots-animation, [data-testid='spark-thinking-steps'], [data-test-id='spark-thinking-steps'], [data-testid='spark-thinking-steps-header'], [data-test-id='spark-thinking-steps-header'], [data-testid='structured-thinking-card-toggle'], [data-test-id='structured-thinking-card-toggle'], [data-testid='chat-turn-thinking'], [data-test-id='chat-turn-thinking'], [data-test-id*='subagent' i], [data-testid*='subagent' i], [class*='thought' i], [class*='thinking' i], [class*='subagent' i], message-actions, [data-testid='chat-response-action-bar'], [data-test-id='chat-response-action-bar'], .info-content, .ggpp-response-timer, .ggpp-subagent-pill, .ggpp-subagent-pill-wrap, [data-ggpp-own]";

function isPureThinkingOrSubagentStatusText(raw: string): boolean {
  const txt = raw.replace(/\s+/g, " ").trim();
  if (!txt) return true;
  if (
    isSubagentWaitSentinelText(txt) ||
    textIndicatesSubagentsCompleted(txt) ||
    textIndicatesSubagentsRunning(txt) ||
    textIndicatesActiveThinking(txt)
  ) {
    return true;
  }
  if (FINISHED_THINKING_LABEL_RE.test(txt)) {
    const rest = txt.replace(FINISHED_THINKING_LABEL_RE, "").trim();
    if (!rest) return true;
    if (isSubagentWaitSentinelText(rest)) return true;
    const strippedRest = rest.replace(THINKING_DURATION_CHEVRON_PREFIX_RE, "").trim();
    if (!strippedRest || isSubagentWaitSentinelText(strippedRest)) return true;
  }
  return false;
}

const RICH_ARTIFACT_BODY_SEL =
  "img, video, audio, canvas, iframe, [data-testid*='immersive' i], [data-test-id*='immersive' i], [data-testid*='canvas' i], [data-test-id*='canvas' i], [data-testid*='generated-image' i], [data-test-id*='generated-image' i], .attachment-card";

export function isSubagentWaitSentinelResponse(respEl: Element | null | undefined): boolean {
  if (!respEl) return false;
  try {
    if (typeof respEl.querySelectorAll === "function") {
      const bodyNodes = [
        ...respEl.querySelectorAll("message-content, .markdown, .model-response-text, [data-model-response-turn-id]"),
      ].filter((n) => !(typeof n.closest === "function" && n.closest(NON_BODY_EXCLUDED_SEL)));
      if (bodyNodes.length > 0) {
        let sawSentinel = false;
        for (const node of bodyNodes) {
          const txt = (node.textContent ?? "").replace(/\s+/g, " ").trim();
          if (!txt) continue;
          if (isSubagentWaitSentinelText(txt)) {
            sawSentinel = true;
            continue;
          }
          if (!isPureThinkingOrSubagentStatusText(txt)) return false;
        }
        if (sawSentinel) return true;
      }
    }
    let ownText = (respEl.textContent ?? "").replace(/\s+/g, " ").trim();
    if (typeof respEl.querySelectorAll === "function") {
      for (const ex of respEl.querySelectorAll(NON_BODY_EXCLUDED_SEL)) {
        const exTxt = (ex.textContent ?? "").replace(/\s+/g, " ").trim();
        if (exTxt) ownText = ownText.replace(exTxt, " ").replace(/\s+/g, " ").trim();
      }
    }
    return isSubagentWaitSentinelText(ownText);
  } catch {
    return false;
  }
}

export function isSubagentIntermediateWakeupResponse(
  respEl: Element | null | undefined,
  opts: { inSubagentExchange?: boolean } = {},
): boolean {
  if (!respEl) return false;
  if (isSubagentWaitSentinelResponse(respEl)) return true;
  if (!opts.inSubagentExchange) return false;
  if (responseHasSubstantiveBody(respEl)) return false;
  try {
    if (typeof respEl.querySelector === "function" && respEl.querySelector(RICH_ARTIFACT_BODY_SEL)) {
      return false;
    }
  } catch {
    /* ignore stub */
  }
  return true;
}

export function responseHasSubstantiveBody(respEl: Element | null | undefined): boolean {
  if (!respEl || typeof respEl.querySelectorAll !== "function") return false;
  try {
    const bodyNodes = [...respEl.querySelectorAll("message-content, .markdown, .model-response-text, [data-model-response-turn-id]")];
    if (bodyNodes.length > 0) {
      for (const node of bodyNodes) {
        if (typeof node.closest === "function" && node.closest(NON_BODY_EXCLUDED_SEL)) continue;
        const txt = (node.textContent ?? "").replace(/\s+/g, " ").trim();
        if (!isPureThinkingOrSubagentStatusText(txt)) {
          return true;
        }
      }
      return false;
    }
    const children = (respEl as HTMLElement).children;
    if (children && children.length > 0) {
      for (const child of Array.from(children)) {
        if (typeof child.matches === "function" && child.matches(NON_BODY_EXCLUDED_SEL)) continue;
        if (typeof child.closest === "function" && child.closest(NON_BODY_EXCLUDED_SEL)) continue;
        let txt = (child.textContent ?? "").replace(/\s+/g, " ").trim();
        if (txt && typeof child.querySelectorAll === "function") {
          for (const ex of child.querySelectorAll(NON_BODY_EXCLUDED_SEL)) {
            const exTxt = (ex.textContent ?? "").replace(/\s+/g, " ").trim();
            if (exTxt) txt = txt.replace(exTxt, " ").replace(/\s+/g, " ").trim();
          }
        }
        if (!isPureThinkingOrSubagentStatusText(txt)) {
          return true;
        }
      }
      return false;
    }
    let ownText = (respEl.textContent ?? "").replace(/\s+/g, " ").trim();
    for (const ex of respEl.querySelectorAll(NON_BODY_EXCLUDED_SEL)) {
      const exTxt = (ex.textContent ?? "").replace(/\s+/g, " ").trim();
      if (exTxt) ownText = ownText.replace(exTxt, " ").replace(/\s+/g, " ").trim();
    }
    return !isPureThinkingOrSubagentStatusText(ownText);
  } catch {
    return false;
  }
}

export interface CompletedSubagentsAwaitingOpts {
  modelSel?: string;
  turnSel?: string;
  userSel?: string;
  hasPromptContent?: (userEl: HTMLElement) => boolean;
  actionsSel?: string;
  errorSel?: string;
  subagentLaunchResp?: Element | null;
  launchModelCount?: number;
  absorbedModelCount?: number;
  awaitingSynthesis?: boolean;
  recentTransition?: boolean;
  explicitlyStopped?: boolean;
  rowHasNativeSpinner?: boolean;
  completedSeenAt?: number;
  now?: number;
  maxWaitMs?: number;
}

/**
 * True when the current exchange displays "All subagents completed" (or holds `awaitingSynthesis`)
 * while the main agent is still transitioning through intermediate hidden wakeup turns
 * (`WAITING_FOR_SUBAGENTS` / thinking-only) into its final user-facing synthesis reply.
 */
export function hasCompletedSubagentsAwaitingReply(
  root: ParentNode,
  opts: CompletedSubagentsAwaitingOpts = {},
): boolean {
  const {
    modelSel = "model-response",
    turnSel = ".conversation-container",
    userSel,
    hasPromptContent,
    actionsSel = "message-actions",
    errorSel = ".error-message",
    subagentLaunchResp = null,
    launchModelCount = 0,
    absorbedModelCount = 0,
    awaitingSynthesis = false,
    recentTransition = false,
    explicitlyStopped = false,
    rowHasNativeSpinner = false,
    completedSeenAt,
    now = Date.now(),
    maxWaitMs = COMPLETED_SUBAGENT_MAX_WAIT_MS,
  } = opts;

  if (explicitlyStopped) return false;
  if (typeof completedSeenAt === "number" && completedSeenAt > 0 && now - completedSeenAt > maxWaitMs) {
    return false;
  }

  let responses: Element[] = [];
  try {
    responses = [...root.querySelectorAll(modelSel)];
  } catch {
    return false;
  }
  const lastResp = responses[responses.length - 1];
  if (!lastResp) return false;

  try {
    if (lastResp.querySelector(errorSel) || lastResp.querySelector(".info-content")) {
      return false;
    }
  } catch {
    /* ignore stub */
  }

  const exchangeStartIdx = resolveCurrentExchangeModelStartIdx(root, responses, userSel, hasPromptContent, 8);
  let bannerIdx = -1;
  for (let i = responses.length - 1; i >= exchangeStartIdx; i--) {
    const cand = responses[i];
    let candScope: ParentNode = cand;
    try {
      const tc = typeof cand.closest === "function" ? cand.closest(turnSel) : null;
      if (tc) candScope = tc;
    } catch {
      /* ignore stub */
    }
    if (scopeHasCompletedSubagentsBanner(candScope)) {
      bannerIdx = i;
      break;
    }
  }

  if (bannerIdx < 0 && !awaitingSynthesis) return false;

  const effectiveLaunchFloor = Math.max(
    bannerIdx >= 0 ? bannerIdx + 1 : 0,
    launchModelCount,
    absorbedModelCount,
  );

  let hasFinalChrome = false;
  try {
    hasFinalChrome = responseHasFinalChrome(lastResp, actionsSel, "", turnSel);
  } catch {
    hasFinalChrome = false;
  }

  if (isSubagentIntermediateWakeupResponse(lastResp, { inSubagentExchange: true })) {
    return true;
  }

  const hasBody = responseHasSubstantiveBody(lastResp);
  // (a) No final chrome or no substantive reply text outside thoughts/subagent cards/wait-sentinel
  if (!hasFinalChrome || !hasBody) return true;

  // (b) When a live subagent workflow was observed in this session (`awaitingSynthesis`, `recentTransition`,
  // `launchModelCount`, or `subagentLaunchResp`), Turn A's newly-unmasked action bar (`_s` flipping true the
  // instant `dispatchedSubagentRunningCount` reaches 0) must NOT satisfy completion before Turn C mounts!
  const hasLiveWorkflowContext =
    awaitingSynthesis ||
    recentTransition ||
    (effectiveLaunchFloor > 0 && (launchModelCount > 0 || absorbedModelCount > 0)) ||
    Boolean(subagentLaunchResp && subagentLaunchResp.isConnected);
  const mountedNewSynthesisAfterLaunch =
    effectiveLaunchFloor > 0
      ? responses.length > effectiveLaunchFloor
      : Boolean(subagentLaunchResp && subagentLaunchResp.isConnected && lastResp !== subagentLaunchResp);
  if ((subagentLaunchResp && lastResp === subagentLaunchResp) || (hasLiveWorkflowContext && !mountedNewSynthesisAfterLaunch)) {
    return true;
  }

  // (c) Sidebar row for this conversation still displays a native spinner
  if (rowHasNativeSpinner) return true;
  return false;
}

/**
 * True when Gemini is mid-turn even without a visible `.stop` button:
 * 1) Task/Agent mode swapped `.stop` to a live `Steer` button while the latest
 *    response still has no finished `message-actions` / error / stopped footer; or
 * 2) A synthetic empty-`<user-query>` subagent continuation `.conversation-container`
 *    has just mounted and its synthesis `<model-response>` has not finished yet.
 */
export function hasLiveSteerOrPendingContinuation(
  root: ParentNode,
  opts: {
    turnSel?: string;
    userSel?: string;
    modelSel?: string;
    actionsSel?: string;
    errorSel?: string;
    hasPromptContent?: (userEl: HTMLElement) => boolean;
  } = {},
): boolean {
  const {
    turnSel = ".conversation-container",
    userSel = "user-query",
    modelSel = "model-response",
    actionsSel = "message-actions",
    errorSel = ".error-message",
    hasPromptContent,
  } = opts;

  try {
    const responses = [...root.querySelectorAll<HTMLElement>(modelSel)];
    const lastResp = responses[responses.length - 1] ?? null;
    const lastRespDone = responseHasFinalChrome(lastResp, actionsSel, errorSel, turnSel);

    if (lastResp && !lastRespDone) {
      const turnStatus = (lastResp.getAttribute?.("data-turn-status") ?? "").trim().toLowerCase();
      const fiberTurn = readIslandTurnFiberActivity(lastResp);
      const isTerminalStoppedOrFailed =
        turnStatus === "failed" ||
        turnStatus === "cancelled" ||
        turnStatus === "stopped" ||
        fiberTurn?.isFailed === true ||
        fiberTurn?.isStopped === true;
      const isExplicitlySettled =
        turnStatus === "settled" || fiberTurn?.isSettled === true;

      if (!isTerminalStoppedOrFailed) {
        for (const steer of root.querySelectorAll<HTMLElement>(
          ":is([data-test-id='send-button-container'], [data-testid='send-button-container'], .send-button-container, [data-chat-composer-dock]) :is(button[aria-label*='Steer' i], button[aria-label*='引导'], button[aria-label*='引導'], [data-test-id*='steer' i] button, [data-test-id*='steer' i], [data-testid*='steer' i], gem-icon-button.send-button.has-input, gem-icon-button.send-button.submit, button[type='submit'], button[data-test-id='send-button'], button[data-testid='send-button'], button[aria-label*='Submit' i], button[aria-label*='Send' i], button[aria-label*='发送'], button[aria-label*='傳送'], button[aria-label*='提交'])",
        )) {
          if (
            steer.closest?.("[data-ggpp-silent-mask]") ||
            (steer as HTMLButtonElement).disabled === true ||
            steer.hasAttribute?.("disabled") ||
            steer.getAttribute?.("aria-disabled") === "true" ||
            steer.matches?.(".stop, [data-test-id='stop-button'], [data-testid='stop-button'], [disabled], [aria-disabled='true']") ||
            steer.closest?.(".stop, [data-test-id='stop-button'], [data-testid='stop-button'], [disabled], [aria-disabled='true']") ||
            steer.querySelector?.("[fonticon='stop'], [data-mat-icon-name='stop']") ||
            /^(?:stop\b|停止|中止)/i.test((steer.getAttribute?.("aria-label") ?? "").trim())
          ) {
            continue;
          }
          // When Neon Island explicitly marked the latest turn `data-turn-status="settled"` (e.g. `_s === false`
          // omitted ChatResponseActionBar), typing in the idle composer enables the normal `Send` button —
          // only an explicit `Steer` control indicates a live mid-turn steer!
          if (isExplicitlySettled) {
            const steerHint = `${steer.getAttribute?.("aria-label") ?? ""} ${steer.getAttribute?.("data-test-id") ?? ""} ${steer.getAttribute?.("data-testid") ?? ""}`;
            const isExplicitSteer =
              /\bsteer\b|引导|引導/i.test(steerHint) ||
              Boolean(steer.closest?.("[data-test-id*='steer' i], [data-testid*='steer' i]"));
            if (!isExplicitSteer) continue;
          }
          if (typeof getComputedStyle === "function" && !isVisible(steer)) continue;
          return true;
        }
      }
    }

    if (hasPromptContent) {
      const turns = [...root.querySelectorAll<HTMLElement>(turnSel)];
      const lastTurn = turns[turns.length - 1];
      if (lastTurn && turns.length >= 2) {
        const turnUsers = [...lastTurn.querySelectorAll<HTMLElement>(userSel)];
        if (turnUsers.length > 0 && turnUsers.every((u) => !hasPromptContent(u))) {
          const turnModels = [...lastTurn.querySelectorAll<HTMLElement>(modelSel)];
          if (turnModels.length === 0) return true;
          const tailModel = turnModels[turnModels.length - 1];
          const tailDone = responseHasFinalChrome(tailModel, actionsSel, errorSel, turnSel);
          if (!tailDone) return true;
        }
      }
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Compute how long to wait before declaring generation finished.
 * When a turn observed running subagents and no brand-new completed final
 * `model-response` has appeared after the subagent-launching response yet,
 * wait longer (`SUBAGENT_SETTLE_MS`) to bridge the 1-2s handoff gap before the
 * main agent begins streaming its final synthesis reply.
 */
/**
 * True only when `resp` has genuinely finalized its reply turn rather than settling an
 * intermediate thinking-only / subagent-dispatch / client-MCP handoff leg (`data-turn-status="settled"`
 * with `"思考完毕"` / `"Finished thinking"`, zero action bar, and zero substantive reply body).
 */
export function responseIsTrulyFinalized(
  resp: Element | null | undefined,
  actionsSel = "message-actions",
  errorSel = ".error-message",
  turnSel?: string,
): boolean {
  if (!resp) return false;
  const snap = readIslandElementTurnSnapshot(resp);
  if (snap?.isActivelyStreaming || snap?.isHandedOff || snap?.suppressCompleteForSubagents === true) {
    return false;
  }
  const domStatus = (resp.getAttribute?.("data-turn-status") ?? "").trim().toLowerCase();
  if (
    domStatus === "failed" ||
    domStatus === "cancelled" ||
    domStatus === "stopped" ||
    snap?.isFailed === true ||
    snap?.isStopped === true
  ) {
    return true;
  }
  if (isSubagentWaitSentinelResponse(resp)) {
    return false;
  }
  if (responseHasFinalChrome(resp, actionsSel, errorSel, turnSel)) {
    return true;
  }
  if (domStatus === "settled" || snap?.isSettled === true) {
    return responseHasSubstantiveBody(resp);
  }
  return false;
}

const TERMINAL_FOLLOW_UP_CHIP_SEL =
  "follow-up, elicitations, [data-testid*='follow-up' i], [data-test-id*='follow-up' i], [data-testid*='elicitation' i], [data-test-id*='elicitation' i]";

export function responseHasTerminalFollowUpChips(
  resp: Element | null | undefined,
  turnSel = ".conversation-container",
): boolean {
  if (!resp || typeof resp.querySelector !== "function") return false;
  try {
    const scope: ParentNode =
      (typeof resp.closest === "function" ? resp.closest(turnSel) : null) ?? resp;
    return Boolean(scope.querySelector(TERMINAL_FOLLOW_UP_CHIP_SEL));
  } catch {
    return false;
  }
}

export function responseLooksLikePreSubagentParkingReply(
  resp: Element | null | undefined,
  turnSel = ".conversation-container",
): boolean {
  if (!resp || typeof resp.querySelector !== "function") return false;
  if (responseHasTerminalFollowUpChips(resp, turnSel)) return false;
  const snap = readIslandElementTurnSnapshot(resp);
  if (snap?.isHistoricalColdLoad === true || snap?.hasStreamedInMount === false) return false;
  if (
    typeof snap?.dispatchedSubagentTotalCount === "number" &&
    snap.dispatchedSubagentTotalCount > 0 &&
    snap.dispatchedSubagentRunningCount === 0
  ) {
    return false;
  }
  if (snap?.hasDispatchedSubagentToolCall === true) return true;
  if (
    snap?.hasFiberMeta === true &&
    snap.isSettled === true &&
    snap.hasDispatchedSubagentToolCall === false &&
    (snap.responseTimestampMs !== undefined ||
      snap.serverE2eMs !== undefined ||
      snap.rawServerE2eMs !== undefined)
  ) {
    return false;
  }
  try {
    const scope: ParentNode =
      (typeof resp.closest === "function" ? resp.closest(turnSel) : null) ?? resp;
    if (
      scope.querySelector(
        "[data-testid*='subagent' i], [data-test-id*='subagent' i], subagent-status, subagent-card",
      )
    ) {
      return false;
    }
    const hasThinkingContainer = Boolean(
      scope.querySelector(
        "spark-thinking-steps, [data-testid='spark-thinking-steps'], [data-test-id='spark-thinking-steps'], [data-testid='chat-turn-thinking'], [data-test-id='chat-turn-thinking'], [data-testid='structured-thinking-card'], [data-test-id='structured-thinking-card'], model-thoughts",
      ),
    );
    if (!hasThinkingContainer) return false;
    if (typeof resp.querySelectorAll !== "function") return false;
    const bodyNodes = [
      ...resp.querySelectorAll("message-content, .markdown, .model-response-text, [data-model-response-turn-id]"),
    ].filter((n) => !(typeof n.closest === "function" && n.closest(NON_BODY_EXCLUDED_SEL)));
    if (!bodyNodes.length) return false;
    let bodyText = "";
    for (const node of bodyNodes) {
      const t = (node.textContent ?? "").replace(/\s+/g, " ").trim();
      if (t && !isPureThinkingOrSubagentStatusText(t)) bodyText += (bodyText ? " " : "") + t;
    }
    return bodyText.length > 0 && bodyText.length <= 320;
  } catch {
    return false;
  }
}

export function computeSettleDelayMs(opts: {
  sawSubagentsInTurn: boolean;
  subagentLaunchResp: Element | null;
  lastResp: Element | null;
  responseActionsSel?: string;
  errorSel?: string;
  turnSel?: string;
  explicitlyStopped?: boolean;
  settleMs?: number;
  preSubagentRowSettleMs?: number;
  thinkingGapSettleMs?: number;
  subagentSettleMs?: number;
}): number {
  const {
    sawSubagentsInTurn,
    subagentLaunchResp,
    lastResp,
    responseActionsSel = "message-actions",
    errorSel = ".error-message",
    turnSel,
    explicitlyStopped = false,
    settleMs = DEFAULT_SETTLE_MS,
    preSubagentRowSettleMs = PRE_SUBAGENT_ROW_SETTLE_MS,
    thinkingGapSettleMs = THINKING_GAP_SETTLE_MS,
    subagentSettleMs = SUBAGENT_SETTLE_MS,
  } = opts;
  if (explicitlyStopped) return settleMs;

  let lastHasFinalChrome = false;
  if (lastResp) {
    lastHasFinalChrome = responseIsTrulyFinalized(lastResp, responseActionsSel, errorSel, turnSel);
  }

  if (sawSubagentsInTurn) {
    if (lastResp && lastResp !== subagentLaunchResp && lastHasFinalChrome) {
      return settleMs;
    }
    return subagentSettleMs;
  }

  // Thinking/tool collapsed gap ("Finished thinking" with no final chrome and no reply body yet):
  // extend settle window so 200ms isn't pierced before final text streams in.
  if (lastResp && !lastHasFinalChrome && !responseHasSubstantiveBody(lastResp)) {
    return Math.max(settleMs, thinkingGapSettleMs);
  }

  // Subagent-launching replies often finish streaming a short 1-2 sentence parking note and mount
  // `[data-testid="chat-response-action-bar"]` 300-1100ms BEFORE Neon Island's subagent status query
  // mounts `[data-testid="subagents-status-row"]` ("N subagents running"). Hold settle long enough
  // for the status row to mount so premature completion chimes never leak in that gap.
  if (lastResp && lastHasFinalChrome && responseLooksLikePreSubagentParkingReply(lastResp, turnSel)) {
    return Math.max(settleMs, preSubagentRowSettleMs);
  }

  return settleMs;
}

export const SIDEBAR_NATIVE_SPINNER_SEL = [
  "progress",
  "[role='progressbar']",
  "[aria-busy='true']",
  "circular-progress",
  "mat-progress-spinner",
  "mat-spinner",
  "[data-mat-icon-name='progress_activity']",
  "[data-mat-icon-name='autorenew']",
  "[data-mat-icon-name='sync']",
  "[fonticon='progress_activity']",
  "[fonticon='autorenew']",
  "[fonticon='sync']",
  "[data-icon='progress_activity']",
  "[data-icon='autorenew']",
  "[data-icon='sync']",
  "remy-goal-status-badge [class*='spinner' i]",
  "remy-goal-status-badge [class*='loading' i]",
  "[class*='spinner' i]",
  "[class*='loading' i]",
  "[data-testid*='spinner' i]",
  "[data-testid*='loading' i]",
  "[data-testid*='progress' i]",
  "[data-test-id*='spinner' i]",
  "[data-test-id*='loading' i]",
  "[data-test-id*='progress' i]",
].join(", ");

const SIDEBAR_FALLBACK_SPINNER_SEL = [
  ".lumi-symbols",
  ".google-symbols",
  ".material-symbols-outlined",
  ".material-symbols-rounded",
  "mat-icon",
  "gem-icon",
  "svg",
  "span:not(.title-text):not([data-test-id='conversation-title']):not([data-testid='conversation-title']):not(.ggpp-cls):not(.ggpp-cls-icon)",
  "div:not(.title-text):not([data-test-id='conversation-title']):not([data-testid='conversation-title'])",
].join(", ");

const SIDEBAR_SPINNER_LIGATURE_RE = /^(?:progress_activity|autorenew|sync)$/i;
const SIDEBAR_SPINNER_ATTR_RE =
  /progress_activity|autorenew|(?:^|\s)sync(?:\s|$)|spinner|loading|generating|in\s+progress|in\s+a\s+call|思考中|生成中|回复中|回覆中|通话中|通話中|进行中|進行中|运行中|運行中/i;
const SIDEBAR_SR_RUNNING_STATUS_RE =
  /^(?:通话中|通話中|进行中|進行中|运行中|運行中|思考中|生成中|回复中|回覆中|generating|thinking|running|in\s+progress|in\s+a\s+call)$/i;
const SIDEBAR_EXCLUDED_PIN_OR_MENU_RE = /(?:^|[^a-z])(?:un)?pin(?:ned|ning)?(?:\b|$)|push_pin|pin_off|置顶|取消置顶|固定的对话|已固定|more options|更多选项/i;

function isTransparentCssColor(color: string): boolean {
  const c = color.trim().toLowerCase();
  return !c || c === "transparent" || c === "rgba(0, 0, 0, 0)" || /,\s*0\)$/.test(c);
}

function isExcludedSidebarChrome(el: Element): boolean {
  if (el.closest?.(".ggpp-cls, .ggpp-cls-menu-btn")) return true;
  try {
    if (
      el.closest?.(
        "[data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], .ggpp-cls-menu-btn, .conversation-pin-icon, .title-text, [data-test-id='conversation-title'], [data-testid='conversation-title']",
      )
    ) {
      return true;
    }
  } catch {
    /* stub */
  }
  const hostBadge = el.closest?.("remy-goal-status-badge, mat-icon, gem-icon, button");
  const label = [
    el.getAttribute?.("data-mat-icon-name"),
    el.getAttribute?.("fonticon"),
    el.getAttribute?.("data-icon"),
    el.getAttribute?.("aria-label"),
    el.getAttribute?.("title"),
    hostBadge?.getAttribute?.("data-mat-icon-name"),
    hostBadge?.getAttribute?.("fonticon"),
    hostBadge?.getAttribute?.("data-icon"),
    hostBadge?.getAttribute?.("aria-label"),
    hostBadge?.getAttribute?.("title"),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (
    label.includes("flag") ||
    label.includes("旗") ||
    label.includes("unread") ||
    label.includes("未读") ||
    label.includes("complete") ||
    label.includes("done") ||
    label.includes("完成") ||
    SIDEBAR_EXCLUDED_PIN_OR_MENU_RE.test(label)
  ) {
    return true;
  }
  return false;
}

function isHoverConcealedSidebarBadge(el: Element): boolean {
  try {
    const slot = el.closest?.("[style*='--x-width'], .xvy4d1p, .xgd8bvy");
    if (!slot) return false;
    const row = slot.closest?.("[data-test-id='conversation'], [data-testid='conversation']");
    if (
      !row ||
      (!row.matches?.(":hover, :focus-within") &&
        !row.querySelector?.(
          ":is([data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], button[aria-haspopup='menu'], .ggpp-cls-menu-btn)[aria-expanded='true']",
        ))
    ) {
      return false;
    }
    return Boolean(
      row.querySelector?.(
        "[data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], button[aria-haspopup='menu'], .ggpp-cls-menu-btn",
      ),
    );
  } catch {
    return false;
  }
}

function isSidebarElementVisible(el: Element): boolean {
  if (el.hasAttribute?.("hidden") || (el as HTMLElement).hidden === true) return false;
  const inlineStyle = (el as HTMLElement).style;
  if (inlineStyle && inlineStyle.display === "none") return false;
  const hoverConcealed = isHoverConcealedSidebarBadge(el);
  if (
    !hoverConcealed &&
    inlineStyle &&
    (inlineStyle.visibility === "hidden" || inlineStyle.opacity === "0")
  ) {
    return false;
  }
  if (typeof getComputedStyle === "function") {
    try {
      const s = getComputedStyle(el);
      if (s.display === "none") return false;
      if (s.visibility === "hidden" || s.opacity === "0") {
        if (hoverConcealed) {
          const r = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
          return !r || (r.width > 0 && r.height > 0);
        }
        return false;
      }
    } catch {
      /* detached / stub */
    }
    if (!isVisible(el)) return false;
  }
  return true;
}

function hasAnimatedOrCircularSpinnerStyle(el: Element): boolean {
  const tag = (el.tagName ?? "").toLowerCase();
  if (tag === "svg") {
    try {
      if (el.querySelector?.("animateTransform, animate")) return true;
    } catch {
      /* stub */
    }
  }
  if (typeof getComputedStyle !== "function") return false;
  try {
    const s = getComputedStyle(el);
    const hasAnim = Boolean(s.animationName && s.animationName !== "none");
    const rect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
    const isIconSized = !rect || (rect.width >= 6 && rect.width <= 36 && rect.height >= 6 && rect.height <= 36);
    if (hasAnim) {
      if (tag === "svg" || tag === "circle" || tag === "path" || tag === "mat-icon" || tag === "gem-icon" || isIconSized) {
        return true;
      }
    }
    if (tag === "svg") {
      for (const child of el.querySelectorAll?.("circle, path") ?? []) {
        try {
          const cs = getComputedStyle(child);
          if (cs.animationName && cs.animationName !== "none") return true;
        } catch {
          /* stub */
        }
      }
    }
    // Pure CSS circular border-arc spinner (e.g. StyleX hashed ring with prefers-reduced-motion or static frame).
    if (isIconSized && !(el.textContent ?? "").trim()) {
      const br =
        s.borderRadius ||
        s.borderTopLeftRadius ||
        (s as unknown as { borderStartStartRadius?: string }).borderStartStartRadius ||
        "";
      const circular = br === "50%" || br === "999px" || br === "9999px" || /50%/.test(br);
      if (circular) {
        const top = s.borderTopColor || "";
        const right = s.borderRightColor || "";
        const left = s.borderLeftColor || "";
        const bottom = s.borderBottomColor || "";
        if (top && right && top !== right) return true;
        if (!isTransparentCssColor(top) && (isTransparentCssColor(right) || isTransparentCssColor(left) || isTransparentCssColor(bottom))) {
          return true;
        }
        if (s.borderTopWidth && s.borderTopWidth !== "0px" && (isTransparentCssColor(right) || isTransparentCssColor(bottom))) {
          return true;
        }
      }
    }
  } catch {
    /* detached / stub */
  }
  return false;
}

export function normalizeConversationId(id: string | null | undefined): string | null {
  if (!id) return null;
  const trimmed = String(id).trim();
  if (!trimmed) return null;
  return trimmed.replace(/^c_/i, "").toLowerCase();
}

export function sameConversationId(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizeConversationId(a);
  const nb = normalizeConversationId(b);
  return !!na && !!nb && na === nb;
}

/**
 * Find the sidebar conversation row element matching `id`, supporting both
 * nested `<a href="...">` links and direct-link rows, `/app/`, `/gem/`, and
 * `/chat/` paths, and optional `c_` conversation ID prefixes.
 */
export function findSidebarRowForConversation(
  rows: readonly Element[],
  id: string | null | undefined,
  linkSel = ":is(a[href*='/app/']:not([href*='/app/download']), a[href*='/gem/'], a[href*='/chat/']):not([href*='SignOutOptions']):not([href*='accounts.google.com'])",
): Element | null {
  if (!id || rows.length === 0) return null;
  const normId = normalizeConversationId(id);
  for (const row of rows) {
    try {
      const directConvId =
        row.getAttribute?.("data-conversation-id") ||
        row.querySelector?.("[data-conversation-id]")?.getAttribute?.("data-conversation-id") ||
        "";
      if (directConvId && normId && normalizeConversationId(directConvId) === normId) {
        return row;
      }
    } catch {
      /* stub */
    }
    let href = "";
    try {
      const link =
        row.querySelector?.<HTMLAnchorElement>(linkSel) ??
        row.querySelector?.<HTMLAnchorElement>("a[href*='/app/']:not([href*='/app/download']):not([href*='SignOutOptions']):not([href*='accounts.google.com']), a[href*='/gem/']:not([href*='SignOutOptions']):not([href*='accounts.google.com']), a[href*='/chat/']:not([href*='SignOutOptions']):not([href*='accounts.google.com'])") ??
        null;
      href = link?.getAttribute?.("href") || link?.href || "";
    } catch {
      /* stub */
    }
    if (!href) {
      href = row.getAttribute?.("href") || (row as HTMLAnchorElement).href || "";
    }
    if (!href && normId) {
      try {
        const rowFiber = findReactFiberOnNode(row);
        for (let cur = rowFiber, d = 0; cur && d < 14; cur = cur.return, d++) {
          const mp = cur.memoizedProps;
          if (!mp || typeof mp !== "object") continue;
          const rawFiberId: unknown =
            mp.conversationId ??
            mp.conversation?.conversationId ??
            (typeof mp.conversation?.__id === "string"
              ? mp.conversation.__id.replace(/^client:assistant_lamda_ClientConversation:/i, "")
              : null);
          if (typeof rawFiberId === "string" && normalizeConversationId(rawFiberId) === normId) {
            return row;
          }
        }
      } catch {
        /* ignore fiber lookup errors */
      }
    }
    if (!href) continue;
    if (href.includes(id) || (normId && href.toLowerCase().includes(normId))) {
      return row;
    }
  }
  return null;
}

export function rowShowsNativeSpinner(row: ParentNode | null | undefined): boolean {
  if (!row) return false;
  try {
    const rowEl = row as Element;
    // Neon Island screen-reader status span (`<a aria-describedby="_r_12_">` -> `<span hidden id="_r_12_">通话中</span>`),
    // mounted by React strictly while `conversationState === "CLIENT_CONVERSATION_STATE_RUNNING"`, even when the sidenav drawer is collapsed.
    if (typeof rowEl.querySelectorAll === "function") {
      const doc = (rowEl as Node).ownerDocument ?? (typeof document !== "undefined" ? document : null);
      for (const link of rowEl.querySelectorAll("a[aria-describedby], [aria-describedby]")) {
        const ids = (link.getAttribute?.("aria-describedby") ?? "").trim().split(/\s+/).filter(Boolean);
        for (const id of ids) {
          const descEl =
            (typeof doc?.getElementById === "function" ? doc.getElementById(id) : null) ??
            Array.from(rowEl.querySelectorAll("[id]")).find((n) => n.getAttribute?.("id") === id) ??
            null;
          const descTxt = (descEl?.textContent ?? "").trim();
          if (descTxt && SIDEBAR_SR_RUNNING_STATUS_RE.test(descTxt)) return true;
        }
      }
      for (const hiddenSpan of rowEl.querySelectorAll("span[hidden][id]")) {
        const txt = (hiddenSpan.textContent ?? "").trim();
        if (txt && SIDEBAR_SR_RUNNING_STATUS_RE.test(txt)) return true;
      }
    }
    const rowRect =
      typeof (rowEl as HTMLElement).getBoundingClientRect === "function"
        ? (rowEl as HTMLElement).getBoundingClientRect()
        : null;
    const rowCollapsedDrawer = Boolean(rowRect && rowRect.width === 0 && rowRect.height === 0);
    for (const el of row.querySelectorAll(SIDEBAR_NATIVE_SPINNER_SEL)) {
      if (isExcludedSidebarChrome(el)) continue;
      if (!isSidebarElementVisible(el)) continue;
      return true;
    }
    // Neon Island UI (React + StyleX) fallback: ligature icon text (`.lumi-symbols`
    // containing `progress_activity`), animated SVG/circle arcs, or StyleX-hashed
    // circular border spinners without Angular `mat-progress-spinner` classes.
    for (const el of row.querySelectorAll(SIDEBAR_FALLBACK_SPINNER_SEL)) {
      if (isExcludedSidebarChrome(el)) continue;
      const visible = isSidebarElementVisible(el);
      if (!visible) {
        if (
          rowCollapsedDrawer &&
          !el.hasAttribute?.("hidden") &&
          (el as HTMLElement).style?.display !== "none" &&
          (el.childElementCount ?? 0) === 0 &&
          SIDEBAR_SPINNER_LIGATURE_RE.test((el.textContent ?? "").trim())
        ) {
          return true;
        }
        continue;
      }
      const ownAttrs = [
        el.getAttribute?.("data-mat-icon-name"),
        el.getAttribute?.("fonticon"),
        el.getAttribute?.("data-icon"),
        el.getAttribute?.("aria-label"),
      ]
        .filter(Boolean)
        .join(" ");
      if (ownAttrs && SIDEBAR_SPINNER_ATTR_RE.test(ownAttrs)) return true;
      if ((el.childElementCount ?? 0) <= 1) {
        const txt = (el.textContent ?? "").trim();
        if (txt && SIDEBAR_SPINNER_LIGATURE_RE.test(txt)) return true;
      }
      if (hasAnimatedOrCircularSpinnerStyle(el)) return true;
    }
  } catch {
    return false;
  }
  return false;
}

export interface AwayEntry {
  title: string;
  leftAt: number;
  lastData: number;
  endedAt: number;
  sawNativeSpinner: boolean;
  spinnerClearedAt: number;
  hadSubagents?: boolean;
}

export type AwayDecision = "wait" | "emit" | "drop";

/**
 * Decide whether a background chat that the user navigated away from has truly
 * finished. Never emits while the sidebar row still displays a native spinner,
 * and never emits purely on an unverified quiet timeout when neither a spinner
 * nor network chunks were ever observed.
 */
export function evaluateAwayCompletion(opts: {
  entry: AwayEntry;
  now: number;
  inFlight: boolean;
  rowHasNativeSpinner: boolean;
  lastAnyData: number;
  lastAnyStart: number;
  confirmMs?: number;
  quietMs?: number;
  spinnerSettleMs?: number;
  giveUpMs?: number;
}): AwayDecision {
  const {
    entry,
    now,
    inFlight,
    rowHasNativeSpinner,
    lastAnyData,
    lastAnyStart,
    confirmMs = 1200,
    quietMs = 2500,
    spinnerSettleMs = 600,
    giveUpMs = 15 * 60_000,
  } = opts;

  void lastAnyData;
  void lastAnyStart;

  const effectiveConfirmMs = entry.hadSubagents ? Math.max(confirmMs, SUBAGENT_SETTLE_MS) : confirmMs;
  const effectiveSpinnerSettleMs = entry.hadSubagents ? Math.max(spinnerSettleMs, SUBAGENT_SETTLE_MS) : spinnerSettleMs;

  if (rowHasNativeSpinner) {
    entry.sawNativeSpinner = true;
    entry.spinnerClearedAt = 0;
    entry.lastData = now;
    entry.endedAt = 0;
    return "wait";
  }

  if (entry.sawNativeSpinner) {
    if (!entry.spinnerClearedAt) entry.spinnerClearedAt = now;
    if (now - entry.spinnerClearedAt >= effectiveSpinnerSettleMs && !inFlight) {
      return "emit";
    }
    return "wait";
  }

  // Once this conversation's own stream explicitly ended and is no longer in-flight,
  // activity in OTHER chats (lastAnyData / lastAnyStart) must not block its completion.
  if (
    entry.endedAt > 0 &&
    !inFlight &&
    now - entry.endedAt >= effectiveConfirmMs &&
    (entry.lastData === 0 || now - entry.lastData >= 800)
  ) {
    return "emit";
  }

  if (
    entry.lastData > 0 &&
    !inFlight &&
    now - entry.leftAt >= quietMs &&
    now - entry.lastData >= quietMs
  ) {
    return "emit";
  }

  if (now - entry.leftAt >= giveUpMs) return "drop";
  return "wait";
}


export type SidebarRelayConversationState = "running" | "waiting" | "failed" | "unread" | "idle" | null;
let cachedSidebarRelayEnv: any = null;
const sidebarFiberEnvCache = new WeakMap<object, any>();
export function resetRelayConversationStateCache(): void { cachedSidebarRelayEnv = null; }
function classifyRelayRecordShared(rec: any, source?: any, isPendingProp = false): SidebarRelayConversationState {
  if (!rec || typeof rec !== "object") return isPendingProp ? "running" : null;
  const state = rec.conversationState ?? rec.clientConversationState;
  if (rec.clientIsPending === true || state === "CLIENT_CONVERSATION_STATE_RUNNING") return "running";
  if (state === "CLIENT_CONVERSATION_STATE_WAITING_FOR_USER") return "waiting";
  if (state === "CLIENT_CONVERSATION_STATE_FAILED") return "failed";
  let uRec: any = rec.unreadMetadata;
  if (uRec && typeof uRec === "object" && typeof uRec.__ref === "string" && source && typeof source.get === "function") {
    try { uRec = source.get(uRec.__ref); } catch { /* ignore */ }
  }
  if (rec.isUnread === true || rec.unread === true || rec.hasUnread === true || (uRec && typeof uRec === "object" && (uRec.isUnread === true || uRec.unread === true || uRec.hasUnread === true || Number(uRec.unreadTurnCount) > 0 || (typeof uRec.unreadCount === "number" && uRec.unreadCount > 0)))) return "unread";
  return "idle";
}
function extractRelayFromTarget(rawEl: any): { env: any; convRefId: string; isPendingProp: boolean } {
  const out = { env: null as any, convRefId: "", isPendingProp: false };
  if (!rawEl) return out;
  try {
    const target = rawEl.wrappedJSObject ?? rawEl;
    let fiber: any = null;
    const keys = readOwnKeysCrossRealm(target);
    for (let ki = 0; ki < keys.length; ki++) {
      const k = keys[ki];
      if (k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")) { fiber = target[k]; break; }
    }
    if (!fiber) return out;
    const visited: object[] = [];
    const maxD = cachedSidebarRelayEnv ? 14 : 110;
    for (let cur = fiber, d = 0; cur && d < maxD; cur = cur.return, d++) {
      if (typeof cur === "object") {
        visited.push(cur);
        if (!out.env && sidebarFiberEnvCache.has(cur)) out.env = sidebarFiberEnvCache.get(cur);
      }
      const mp = cur.memoizedProps;
      if (mp && typeof mp === "object") {
        if (!out.convRefId && typeof mp.conversation?.__id === "string") out.convRefId = mp.conversation.__id;
        else if (!out.convRefId && typeof mp.conversationId === "string" && mp.conversationId.trim()) {
          out.convRefId = `client:assistant_lamda_ClientConversation:${mp.conversationId.trim()}`;
        }
        if (mp.isPending === true && (d <= 8 || (out.convRefId && mp.conversation?.__id === out.convRefId))) out.isPendingProp = true;
        if (!out.env) {
          for (const c of [mp.queryRef?.environment, mp.initialQueryRef?.environment, mp.environment, mp.relayEnvironment, mp.value?.environment, mp.value]) {
            if (c && typeof c.getStore === "function") { out.env = c; break; }
          }
        }
      }
      if (!out.env) {
        for (let cl = cur.dependencies?.firstContext; cl; cl = cl.next) {
          const cv = cl.memoizedValue ?? cl.context?._currentValue;
          const cand = cv?.environment && typeof cv.environment.getStore === "function" ? cv.environment : cv;
          if (cand && typeof cand.getStore === "function") { out.env = cand; break; }
        }
      }
      if (!out.env && cur.memoizedState && typeof cur.memoizedState === "object") {
        for (let hk = cur.memoizedState, hg = 0; hk && hg < 32; hk = hk.next, hg++) {
          const ms = hk.memoizedState;
          const cand = isArrayLikeList(ms) ? ms[0] : (ms?.environment ?? ms);
          if (cand && typeof cand.getStore === "function") { out.env = cand; break; }
        }
      }
      if (out.env && out.convRefId) break;
    }
    if (out.env) { cachedSidebarRelayEnv = out.env; for (const v of visited) sidebarFiberEnvCache.set(v, out.env); }
  } catch { /* ignore */ }
  return out;
}
declare const unsafeWindow: Window | undefined;
export function readRelayConversationState(row?: ParentNode | null, conversationId?: string | null): SidebarRelayConversationState {
  let normId = normalizeConversationId(conversationId);
  if (!normId && row && typeof (row as Element).querySelector === 'function') {
    try {
      const link = (row as Element).querySelector('a[data-conversation-id], a[href*="/app/"], a[href*="/gem/"], a[href*="/chat/"]');
      normId = normalizeConversationId(link?.getAttribute?.('data-conversation-id') || link?.getAttribute?.('href'));
    } catch { /* ignore */ }
  }
  const lookupById = (env: any, id: string | null): SidebarRelayConversationState => {
    if (!env || !id) return null;
    try {
      const src = env.getStore?.()?.getSource?.();
      if (!src || typeof src.get !== 'function') return null;
      const rec = src.get(`client:assistant_lamda_ClientConversation:c_${id}`) ?? src.get(`client:assistant_lamda_ClientConversation:${id}`) ?? src.get(`c_${id}`) ?? src.get(id);
      return rec ? classifyRelayRecordShared(rec, src, false) : null;
    } catch { return null; }
  };
  if (cachedSidebarRelayEnv) {
    try {
      if (typeof cachedSidebarRelayEnv.getStore?.()?.getSource?.()?.get !== 'function') {
        cachedSidebarRelayEnv = null;
      }
    } catch {
      cachedSidebarRelayEnv = null;
    }
  }
  const fast = lookupById(cachedSidebarRelayEnv, normId);
  if (fast) return fast;
  let extracted = extractRelayFromTarget(row);
  if (!extracted.env && !extracted.convRefId && !extracted.isPendingProp) {
    const fallbackSel =
      "[data-test-id='conversation'], [data-testid='conversation'], [data-test-id='model-response'], [data-testid='model-response'], [data-chat-island-root], [data-chat-composer-dock]";
    try {
      if (!cachedSidebarRelayEnv && typeof document !== "undefined" && typeof document.querySelector === "function") {
        const localSeed = document.querySelector(fallbackSel);
        if (localSeed) extracted = extractRelayFromTarget(localSeed);
      }
    } catch { /* ignore */ }
    if (!extracted.env && !extracted.convRefId && !extracted.isPendingProp) {
      try {
        const pageDoc = (typeof unsafeWindow !== 'undefined' && unsafeWindow?.document) ? unsafeWindow.document : null;
        if (pageDoc && (!row || (row as Node).ownerDocument !== pageDoc)) {
          const pageSeed = pageDoc.querySelector(fallbackSel);
          if (pageSeed) extracted = extractRelayFromTarget(pageSeed);
        }
      } catch { /* ignore */ }
    }
  }
  const byExtractedId = lookupById(extracted.env ?? cachedSidebarRelayEnv, normId);
  if (byExtractedId) return byExtractedId;
  if (extracted.convRefId && (extracted.env ?? cachedSidebarRelayEnv)) {
    try {
      const src = (extracted.env ?? cachedSidebarRelayEnv).getStore?.()?.getSource?.();
      const rec = src?.get?.(extracted.convRefId);
      if (rec) return classifyRelayRecordShared(rec, src, extracted.isPendingProp);
    } catch { /* ignore */ }
  }
  return extracted.isPendingProp ? 'running' : null;
}
export function rowShowsGeneratingActivity(row: ParentNode | null | undefined, conversationId?: string | null): boolean {
  if (readRelayConversationState(row, conversationId) === 'running') return true;
  return rowShowsNativeSpinner(row);
}

export interface StalledTurnHealOptions {
  idleMs?: number;
  streamEnded?: boolean;
  responseActionsSel?: string;
  errorSel?: string;
  turnSel?: string;
  onComplete?: (settled: boolean) => void;
}

export interface StalledTurnHealResult {
  healedStore: boolean;
  triggeredNetworkRefetch: boolean;
  settled: boolean;
  streamInactive: boolean;
}

function isRelayTurnActivelyHandedOffInStore(src: any, turnId: string | null | undefined): boolean {
  if (!src || typeof src.get !== "function" || !turnId) return false;
  try {
    const tRec = src.get(turnId);
    if (!tRec || typeof tRec !== "object") return false;
    let respRec: any = tRec.response;
    if (respRec && typeof respRec.__ref === "string") respRec = src.get(respRec.__ref);
    if (
      respRec &&
      (respRec.finalResponse === true || respRec.responseAborted === true || respRec.responseFailed === true)
    ) {
      return false;
    }
    const genState = typeof tRec.clientGenerationState === "string" ? tRec.clientGenerationState.trim().toUpperCase() : "";
    if (genState === "HANDED_OFF" || respRec?.finalResponse === false) {
      return true;
    }
  } catch {
    /* ignore store inspection errors */
  }
  return false;
}

function isRelayTurnRecordSettledInStore(src: any, turnId: string | null | undefined): boolean {
  if (!src || typeof src.get !== "function" || !turnId) return false;
  try {
    const tRec = src.get(turnId);
    if (!tRec || typeof tRec !== "object") return false;
    let respRec: any = tRec.response;
    if (respRec && typeof respRec.__ref === "string") respRec = src.get(respRec.__ref);
    if (!respRec || typeof respRec !== "object") return false;
    if (respRec.finalResponse === true || respRec.responseAborted === true || respRec.responseFailed === true) {
      return true;
    }
    const genState = typeof tRec.clientGenerationState === "string" ? tRec.clientGenerationState.trim().toUpperCase() : "";
    // Intermediate client MCP tool-call steps (`HANDED_OFF`, `finalResponse === false`) set step-1
    // `completeness.state === "STATE_COMPLETE"` while the turn is still executing tools locally!
    if (respRec.finalResponse === false || genState === "HANDED_OFF") {
      return false;
    }
    const selectedId = typeof respRec.selectedResponseId === "string" ? respRec.selectedResponseId : "";
    const refs: any = isArrayLikeList(respRec.modelResponses?.__refs)
      ? respRec.modelResponses.__refs
      : isArrayLikeList(respRec.modelResponses)
        ? respRec.modelResponses
        : [];
    const refsLen = Math.min(Number(refs.length) || 0, 128);
    for (let i = 0; i < refsLen; i++) {
      const item = refs[i];
      const mr = typeof item === "string" ? src.get(item) : item?.__ref ? src.get(item.__ref) : item;
      if (!mr || typeof mr !== "object") continue;
      if (selectedId && typeof mr.responseId === "string" && mr.responseId !== selectedId) continue;
      let comp = mr.completeness;
      if (comp && typeof comp.__ref === "string") comp = src.get(comp.__ref);
      if (comp?.state === "STATE_COMPLETE") return true;
    }
  } catch {
    /* ignore store inspection errors */
  }
  return false;
}

function clearStuckRelayClientPendingFlags(
  env: any,
  normConvId: string | null,
  turnId: string | null | undefined,
): boolean {
  if (!env || typeof env.commitUpdate !== "function") return false;
  const src = env.getStore?.()?.getSource?.();
  if (!src || typeof src.get !== "function") return false;
  const convKeys = normConvId
    ? [
        `client:assistant_lamda_ClientConversation:c_${normConvId}`,
        `client:assistant_lamda_ClientConversation:${normConvId}`,
        `c_${normConvId}`,
        normConvId,
      ]
    : [];
  let needsTurnClear = false;
  let needsConvClear = false;
  try {
    if (turnId) {
      const tRec = src.get(turnId);
      const genState = tRec?.clientGenerationState;
      if (
        genState === "HANDED_OFF" ||
        genState === "STREAMING" ||
        genState === "WATCHING" ||
        genState === "CONNECTING"
      ) {
        needsTurnClear = true;
      }
    }
    for (const ck of convKeys) {
      const cRec = src.get(ck);
      if (!cRec || typeof cRec !== "object") continue;
      const st = cRec.conversationState ?? cRec.clientConversationState;
      if (cRec.clientIsPending === true || st === "CLIENT_CONVERSATION_STATE_RUNNING") {
        needsConvClear = true;
        break;
      }
    }
  } catch {
    return false;
  }
  if (!needsTurnClear && !needsConvClear) return false;
  try {
    env.commitUpdate(
      toPageCallback((store: any) => {
        if (needsTurnClear && turnId) {
          const tp = store.get?.(turnId);
          if (tp && typeof tp.setValue === "function") {
            const curState = tp.getValue?.("clientGenerationState");
            if (
              curState === "HANDED_OFF" ||
              curState === "STREAMING" ||
              curState === "WATCHING" ||
              curState === "CONNECTING"
            ) {
              tp.setValue(null, "clientGenerationState");
            }
          }
        }
        if (needsConvClear) {
          for (const ck of convKeys) {
            const cp = store.get?.(ck);
            if (!cp || typeof cp.setValue !== "function") continue;
            if (cp.getValue?.("clientIsPending") === true) {
              cp.setValue(false, "clientIsPending");
            }
            if (cp.getValue?.("conversationState") === "CLIENT_CONVERSATION_STATE_RUNNING") {
              cp.setValue("CLIENT_CONVERSATION_STATE_IDLE", "conversationState");
            }
          }
        }
      }, getPageWindow()),
    );
    return true;
  } catch {
    return false;
  }
}

export function probeAndHealStalledIslandTurn(
  root: ParentNode,
  conversationId: string | null | undefined,
  modelResponseSel = "model-response",
  opts: StalledTurnHealOptions = {},
): StalledTurnHealResult {
  const empty: StalledTurnHealResult = {
    healedStore: false,
    triggeredNetworkRefetch: false,
    settled: false,
    streamInactive: false,
  };
  const normConvId = normalizeConversationId(conversationId);
  if (!normConvId || !root || typeof root.querySelectorAll !== "function") return empty;

  let lastResp: Element | null = null;
  try {
    const resps = root.querySelectorAll(modelResponseSel);
    if (resps.length === 0) return empty;
    lastResp = resps[resps.length - 1];
  } catch {
    return empty;
  }
  if (!lastResp) return empty;

  let fiber = findReactFiberOnNode(lastResp);
  if (!fiber) {
    try {
      const pageDoc =
        typeof unsafeWindow !== "undefined" && unsafeWindow?.document ? unsafeWindow.document : null;
      if (pageDoc && lastResp.ownerDocument !== pageDoc && typeof pageDoc.querySelectorAll === "function") {
        const pageResps = pageDoc.querySelectorAll(modelResponseSel);
        const tailPageResp = pageResps.length > 0 ? pageResps[pageResps.length - 1] : null;
        if (tailPageResp) fiber = findReactFiberOnNode(tailPageResp);
      }
    } catch {
      /* ignore cross-compartment errors */
    }
  }
  if (!fiber) return empty;

  let turnVal: any = null;
  let chatSessionCtx: any = null;
  let refreshTurnsFn: ((onDone?: () => void) => any) | null = null;
  let env: any = cachedSidebarRelayEnv;

  try {
    for (let cur = fiber, d = 0; cur && d < 220; cur = cur.return, d++) {
      const mp = cur.memoizedProps;
      const val = mp?.value;
      if (
        !turnVal &&
        val &&
        typeof val === "object" &&
        ("isSettled" in val || "isAwaitingTurnPunctualRefresh" in val || typeof val.refetchTurn === "function")
      ) {
        turnVal = val;
      }
      for (let cl = cur.dependencies?.firstContext; cl; cl = cl.next) {
        const cv = cl.memoizedValue ?? cl.context?._currentValue;
        if (!cv || typeof cv !== "object") continue;
        if (!env) {
          const cand = cv.environment && typeof cv.environment.getStore === "function" ? cv.environment : cv;
          if (cand && typeof cand.getStore === "function") {
            env = cand;
            cachedSidebarRelayEnv = cand;
          }
        }
        if ("hasActiveStream" in cv || "isStreaming" in cv) {
          if (!chatSessionCtx) chatSessionCtx = cv;
          if (!refreshTurnsFn && typeof cv.refreshTurns === "function") {
            refreshTurnsFn = cv.refreshTurns;
          }
        } else if (!refreshTurnsFn && typeof cv.refreshTurns === "function") {
          refreshTurnsFn = cv.refreshTurns;
        }
      }
      if (!refreshTurnsFn) {
        const mcData = cur.updateQueue?.memoCache?.data;
        if (isArrayLikeList(mcData)) {
          const outerLen = Math.min(Number(mcData.length) || 0, 256);
          let fallbackRefreshFn: ((onDone?: () => void) => any) | null = null;
          for (let i = 0; i < outerLen && !refreshTurnsFn; i++) {
            const slot = mcData[i];
            if (isArrayLikeList(slot)) {
              const innerLen = Math.min(Number(slot.length) || 0, 256);
              for (let j = 0; j < innerLen; j++) {
                const entry = slot[j];
                if (entry && typeof entry === "object" && typeof entry.refreshTurns === "function") {
                  if ("loadedTurnRequestIds" in entry || "onConnectConversation" in entry) {
                    refreshTurnsFn = entry.refreshTurns;
                    break;
                  }
                  if (!fallbackRefreshFn) fallbackRefreshFn = entry.refreshTurns;
                }
              }
            } else if (slot && typeof slot === "object" && typeof slot.refreshTurns === "function") {
              if ("loadedTurnRequestIds" in slot || "onConnectConversation" in slot) {
                refreshTurnsFn = slot.refreshTurns;
                break;
              }
              if (!fallbackRefreshFn) fallbackRefreshFn = slot.refreshTurns;
            }
          }
          if (!refreshTurnsFn && fallbackRefreshFn) refreshTurnsFn = fallbackRefreshFn;
        }
      }
      if (!refreshTurnsFn && cur.memoizedState && typeof cur.memoizedState === "object") {
        for (let hk = cur.memoizedState, hg = 0; hk && hg < 60; hk = hk.next, hg++) {
          const curRef = hk.memoizedState?.current;
          if (curRef && typeof curRef === "object" && typeof curRef.refreshTurns === "function") {
            refreshTurnsFn = curRef.refreshTurns;
            break;
          }
        }
      }
      if (turnVal && chatSessionCtx && refreshTurnsFn && env) break;
    }
  } catch {
    /* ignore Xray / fiber traversal errors */
  }

  const turnId: string | undefined = typeof turnVal?.turnId === "string" ? turnVal.turnId : undefined;
  const src = env?.getStore?.()?.getSource?.();
  const hasFinalDom = responseHasFinalChrome(
    lastResp,
    opts.responseActionsSel ?? "message-actions",
    opts.errorSel ?? ".error-message",
    opts.turnSel,
  );
  const turnStatusAttr = (lastResp.getAttribute?.("data-turn-status") ?? "").trim().toLowerCase();
  const snap = readIslandElementTurnSnapshot(lastResp);
  const activelyHandedOff =
    isRelayTurnActivelyHandedOffInStore(src, turnId) ||
    Boolean(snap?.isHandedOff && !isRelayTurnRecordSettledInStore(src, turnId));
  const alreadySettled =
    hasFinalDom ||
    (!activelyHandedOff && turnStatusAttr === "settled") ||
    turnStatusAttr === "failed" ||
    turnStatusAttr === "cancelled" ||
    turnStatusAttr === "stopped" ||
    (!activelyHandedOff && turnVal?.isSettled === true) ||
    turnVal?.isFailed === true ||
    turnVal?.isStopped === true ||
    isRelayTurnRecordSettledInStore(src, turnId);

  const streamInactive = Boolean(
    opts.streamEnded ||
      turnVal?.isAwaitingTurnPunctualRefresh === true ||
      (chatSessionCtx &&
        chatSessionCtx.hasActiveStream === false &&
        chatSessionCtx.isStreaming === false &&
        chatSessionCtx.hasWatchingTurn !== true),
  );

  if (alreadySettled) {
    const healedStore = clearStuckRelayClientPendingFlags(env, normConvId, turnId);
    return {
      healedStore,
      triggeredNetworkRefetch: false,
      settled: true,
      streamInactive,
    };
  }

  const idleMs = typeof opts.idleMs === "number" && Number.isFinite(opts.idleMs) ? opts.idleMs : 0;
  const deepResearchActive = turnVal?.deepResearchProgress?.isInProgress === true;
  const docHidden = typeof document !== "undefined" && document.hidden === true;
  const requiredIdleMs = deepResearchActive
    ? 60_000
    : streamInactive
      ? docHidden && opts.streamEnded
        ? 900
        : 6_000
      : 18_000;
  if (idleMs < requiredIdleMs) {
    return { healedStore: false, triggeredNetworkRefetch: false, settled: false, streamInactive };
  }

  const canRefetchTurn = typeof turnVal?.refetchTurn === "function";
  const canRefreshConv = typeof refreshTurnsFn === "function" && (streamInactive || idleMs >= 18_000);
  if (!canRefetchTurn && !canRefreshConv) {
    return { healedStore: false, triggeredNetworkRefetch: false, settled: false, streamInactive };
  }

  let pendingCallbacks = 0;
  let completedOnce = false;
  const checkAfterRefetch = () => {
    if (pendingCallbacks > 0) pendingCallbacks--;
    if (pendingCallbacks > 0 || completedOnce) return;
    completedOnce = true;
    const latestSrc = env?.getStore?.()?.getSource?.();
    const latestFiber = readIslandTurnFiberActivity(lastResp!);
    const latestTurnId = latestFiber?.turnId ?? turnId;
    const stillHandedOff = isRelayTurnActivelyHandedOffInStore(latestSrc, latestTurnId);
    const nowSettled =
      responseHasFinalChrome(
        lastResp!,
        opts.responseActionsSel ?? "message-actions",
        opts.errorSel ?? ".error-message",
        opts.turnSel,
      ) ||
      (!stillHandedOff && latestFiber?.isSettled === true) ||
      latestFiber?.isFailed === true ||
      latestFiber?.isStopped === true ||
      isRelayTurnRecordSettledInStore(latestSrc, latestTurnId);
    if (nowSettled) {
      clearStuckRelayClientPendingFlags(env, normConvId, latestFiber?.turnId ?? turnId);
    }
    try {
      opts.onComplete?.(nowSettled);
    } catch {
      /* ignore callback errors */
    }
  };

  let triggered = false;
  const pageWin = getPageWindow();
  if (canRefetchTurn) {
    try {
      pendingCallbacks++;
      triggered = true;
      turnVal.refetchTurn(
        toPageCallback(() => checkAfterRefetch(), pageWin),
        toPageData({ preserveOnNull: true }, pageWin),
      );
    } catch {
      pendingCallbacks = Math.max(0, pendingCallbacks - 1);
    }
  }
  if (canRefreshConv && refreshTurnsFn) {
    try {
      pendingCallbacks++;
      triggered = true;
      refreshTurnsFn(toPageCallback(() => checkAfterRefetch(), pageWin));
    } catch {
      pendingCallbacks = Math.max(0, pendingCallbacks - 1);
    }
  }
  if (triggered && pendingCallbacks === 0) {
    checkAfterRefetch();
  }

  return {
    healedStore: false,
    triggeredNetworkRefetch: triggered,
    settled: false,
    streamInactive,
  };
}

export interface IslandChatSessionActivity {
  hasActiveStream: boolean;
  isStreaming: boolean;
  hasWatchingTurn: boolean;
  hasRunningAgenticTask: boolean;
  isSubagentAwaitingInput: boolean;
}

export function readIslandChatSessionActivity(
  root: ParentNode,
  modelResponseSel = "model-response",
): IslandChatSessionActivity | null {
  if (!root || typeof root.querySelectorAll !== "function") return null;
  let probeEl: Element | null = null;
  try {
    const resps = root.querySelectorAll(modelResponseSel);
    if (resps.length > 0) probeEl = resps[resps.length - 1];
    if (!probeEl && typeof (root as ParentNode & { querySelector?: (s: string) => Element | null }).querySelector === "function") {
      probeEl = (root as ParentNode & { querySelector: (s: string) => Element | null }).querySelector(
        "[data-chat-island-root], [data-chat-container], [data-chat-composer-dock]",
      );
    }
  } catch {
    return null;
  }
  if (!probeEl) return null;

  let fiber = findReactFiberOnNode(probeEl);
  if (!fiber) {
    try {
      const pageDoc =
        typeof unsafeWindow !== "undefined" && unsafeWindow?.document ? unsafeWindow.document : null;
      if (pageDoc && probeEl.ownerDocument !== pageDoc && typeof pageDoc.querySelectorAll === "function") {
        const pageResps = pageDoc.querySelectorAll(modelResponseSel);
        const tailPageResp = pageResps.length > 0 ? pageResps[pageResps.length - 1] : null;
        if (tailPageResp) fiber = findReactFiberOnNode(tailPageResp);
      }
    } catch {
      /* ignore cross-compartment errors */
    }
  }
  if (!fiber) return null;

  let hasActiveStream = false;
  let isStreaming = false;
  let hasWatchingTurn = false;
  let hasRunningAgenticTask = false;
  let isSubagentAwaitingInput = false;
  let found = false;

  const inspectCandidate = (obj: any) => {
    if (!obj || typeof obj !== "object") return;
    if (
      "hasActiveStream" in obj ||
      "isStreaming" in obj ||
      "hasWatchingTurn" in obj ||
      "hasRunningAgenticTask" in obj ||
      "isSubagentAwaitingInput" in obj
    ) {
      found = true;
      if (obj.hasActiveStream === true) hasActiveStream = true;
      if (obj.isStreaming === true) isStreaming = true;
      if (obj.hasWatchingTurn === true) hasWatchingTurn = true;
      if (obj.hasRunningAgenticTask === true) hasRunningAgenticTask = true;
      if (obj.isSubagentAwaitingInput === true) isSubagentAwaitingInput = true;
    }
  };

  try {
    for (let cur = fiber, d = 0; cur && d < 220; cur = cur.return, d++) {
      for (let cl = cur.dependencies?.firstContext; cl; cl = cl.next) {
        inspectCandidate(cl.memoizedValue ?? cl.context?._currentValue);
      }
      const mcData = cur.updateQueue?.memoCache?.data;
      if (isArrayLikeList(mcData)) {
        const outerLen = Math.min(Number(mcData.length) || 0, 256);
        for (let i = 0; i < outerLen; i++) {
          const slot = mcData[i];
          if (isArrayLikeList(slot)) {
            const innerLen = Math.min(Number(slot.length) || 0, 256);
            for (let j = 0; j < innerLen; j++) {
              inspectCandidate(slot[j]);
            }
          } else {
            inspectCandidate(slot);
          }
        }
      }
    }
  } catch {
    /* ignore Xray / fiber traversal errors */
  }

  return found
    ? {
        hasActiveStream,
        isStreaming,
        hasWatchingTurn,
        hasRunningAgenticTask,
        isSubagentAwaitingInput,
      }
    : null;
}

export interface RelayTurnWindowEntry {
  requestId: string | null;
  clientLocalTurnId: string | null;
  queryText: string;
  timestampMs: number | null;
  isRequestHidden: boolean;
}

function parseRelayIsoOrEpochMs(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return raw > 1e14 ? Math.round(raw / 1000) : raw < 1e11 ? Math.round(raw * 1000) : raw;
  }
  if (typeof raw === "string" && raw.trim()) {
    const trimmed = raw.trim();
    if (/^\d{10,17}$/.test(trimmed)) {
      const n = Number(trimmed);
      return n > 1e14 ? Math.round(n / 1000) : n < 1e11 ? Math.round(n * 1000) : n;
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

export function readRelayConversationTurnsWindow(
  root: ParentNode | null | undefined,
  conversationId: string | null | undefined,
  modelResponseSel = "model-response",
): RelayTurnWindowEntry[] {
  const normId = normalizeConversationId(conversationId);
  if (!normId) return [];

  let env: any = cachedSidebarRelayEnv;
  if (!env && root && typeof (root as ParentNode & { querySelector?: (s: string) => Element | null }).querySelector === "function") {
    const seedSel = `${modelResponseSel}, [data-test-id='user-query'], [data-testid='user-query'], [data-chat-island-root], [data-chat-container], [data-chat-composer-dock], main`;
    try {
      const seed = (root as ParentNode & { querySelector: (s: string) => Element | null }).querySelector(seedSel);
      if (seed) env = extractRelayFromTarget(seed).env ?? cachedSidebarRelayEnv;
    } catch {
      /* ignore selector errors */
    }
    if (!env) {
      try {
        const pageDoc = typeof unsafeWindow !== "undefined" && unsafeWindow?.document ? unsafeWindow.document : null;
        if (pageDoc && typeof pageDoc.querySelector === "function") {
          const pageSeed = pageDoc.querySelector(seedSel);
          if (pageSeed) env = extractRelayFromTarget(pageSeed).env ?? cachedSidebarRelayEnv;
        }
      } catch {
        /* ignore cross-compartment errors */
      }
    }
  }
  const src = env?.getStore?.()?.getSource?.();
  if (!src || typeof src.get !== "function") return [];

  const connKeys = [
    `client:root:viewer:__usePersistedChatSession_conversationTurns_connection(conversationId:"c_${normId}")`,
    `client:root:viewer:__usePersistedChatSession_conversationTurns_connection(conversationId:"${normId}")`,
    `client:root:viewer:conversationTurns(conversationId:"c_${normId}",first:10)`,
    `client:root:viewer:conversationTurns(conversationId:"${normId}",first:10)`,
  ];

  let connRec: any = null;
  try {
    for (const ck of connKeys) {
      const cand = src.get(ck);
      if (cand && typeof cand === "object" && cand.edges) {
        connRec = cand;
        break;
      }
    }
  } catch {
    return [];
  }
  if (!connRec) return [];

  const out: RelayTurnWindowEntry[] = [];
  try {
    const rawEdges = isArrayLikeList(connRec.edges?.__refs)
      ? connRec.edges.__refs
      : isArrayLikeList(connRec.edges)
        ? connRec.edges
        : [];
    const len = Math.min(Number(rawEdges.length) || 0, 64);
    for (let i = 0; i < len; i++) {
      const item = rawEdges[i];
      const edgeRec = typeof item === "string" ? src.get(item) : item?.__ref ? src.get(item.__ref) : item;
      const nodeId = edgeRec?.node?.__ref;
      const node = typeof nodeId === "string" ? src.get(nodeId) : edgeRec?.node;
      if (!node || typeof node !== "object") continue;

      const ident = node.currentTurnIdentifiers?.__ref
        ? src.get(node.currentTurnIdentifiers.__ref)
        : node.currentTurnIdentifiers;
      const vis = node.visibilityOption?.__ref ? src.get(node.visibilityOption.__ref) : node.visibilityOption;
      const req = node.request?.__ref ? src.get(node.request.__ref) : node.request;
      const query = req?.query?.__ref ? src.get(req.query.__ref) : req?.query;

      const requestId = typeof ident?.requestId === "string" && ident.requestId.trim() ? ident.requestId.trim() : null;
      const clientLocalTurnId =
        typeof node.clientLocalTurnId === "string" && node.clientLocalTurnId.trim()
          ? node.clientLocalTurnId.trim()
          : null;
      const queryText = typeof query?.text === "string" ? query.text : "";
      const timestampMs = parseRelayIsoOrEpochMs(node.timestamp ?? req?.timestamp);
      const isRequestHidden = Boolean(vis?.hideRequestOnClient || vis?.hideRequestFromUser);

      out.push({
        requestId,
        clientLocalTurnId,
        queryText,
        timestampMs,
        isRequestHidden,
      });
    }
  } catch {
    /* ignore store traversal errors */
  }
  return out;
}

export function triggerIslandRefreshTurns(
  root: ParentNode | null | undefined,
  conversationId: string | null | undefined,
  modelResponseSel = "model-response",
  onComplete?: () => void,
): boolean {
  const normConvId = normalizeConversationId(conversationId);
  if (!normConvId || !root) return false;

  const findSeedFiber = (docRoot: ParentNode): any => {
    try {
      if (typeof docRoot.querySelectorAll === "function") {
        const resps = docRoot.querySelectorAll(modelResponseSel);
        if (resps.length > 0) {
          const f = findReactFiberOnNode(resps[resps.length - 1]);
          if (f) return f;
        }
        const users = docRoot.querySelectorAll("[data-test-id='user-query'], [data-testid='user-query']");
        if (users.length > 0) {
          const f = findReactFiberOnNode(users[users.length - 1]);
          if (f) return f;
        }
      }
      if (typeof (docRoot as ParentNode & { querySelector?: (s: string) => Element | null }).querySelector === "function") {
        const seeds = [
          "[data-chat-composer-dock] form",
          "[data-chat-composer-dock]",
          "[data-chat-island-root]",
          "[data-chat-container]",
          "main",
        ];
        for (const sel of seeds) {
          const el = (docRoot as ParentNode & { querySelector: (s: string) => Element | null }).querySelector(sel);
          const f = el ? findReactFiberOnNode(el) : null;
          if (f) return f;
        }
      }
    } catch {
      /* ignore */
    }
    return null;
  };

  let fiber = findSeedFiber(root);
  if (!fiber) {
    try {
      const pageDoc = typeof unsafeWindow !== "undefined" && unsafeWindow?.document ? unsafeWindow.document : null;
      if (pageDoc && pageDoc !== root) fiber = findSeedFiber(pageDoc);
    } catch {
      /* ignore cross-compartment errors */
    }
  }
  if (!fiber) return false;

  let preferredFn: ((cb?: () => void) => any) | null = null;
  let fallbackFn: ((arg?: any) => any) | null = null;
  let fallbackTakesCallback = false;

  const inspectEntry = (entry: any, fromContext = false) => {
    if (!entry || typeof entry !== "object" || typeof entry.refreshTurns !== "function") return;
    if ("loadedTurnRequestIds" in entry || "onConnectConversation" in entry || "pendingConnects" in entry) {
      if (!preferredFn) preferredFn = entry.refreshTurns;
      return;
    }
    if (!fallbackFn) {
      fallbackFn = entry.refreshTurns;
      fallbackTakesCallback = fromContext && ("hasActiveStream" in entry || "isStreaming" in entry);
    }
  };

  try {
    for (let cur = fiber, d = 0; cur && d < 220 && !preferredFn; cur = cur.return, d++) {
      for (let cl = cur.dependencies?.firstContext; cl; cl = cl.next) {
        inspectEntry(cl.memoizedValue ?? cl.context?._currentValue, true);
      }
      if (cur.memoizedState && typeof cur.memoizedState === "object") {
        for (let hk = cur.memoizedState, hg = 0; hk && hg < 60 && !preferredFn; hk = hk.next, hg++) {
          inspectEntry(hk.memoizedState?.current, false);
        }
      }
      const mcData = cur.updateQueue?.memoCache?.data;
      if (isArrayLikeList(mcData)) {
        const outerLen = Math.min(Number(mcData.length) || 0, 256);
        for (let i = 0; i < outerLen && !preferredFn; i++) {
          const slot = mcData[i];
          if (isArrayLikeList(slot)) {
            const innerLen = Math.min(Number(slot.length) || 0, 256);
            for (let j = 0; j < innerLen && !preferredFn; j++) {
              inspectEntry(slot[j], false);
            }
          } else {
            inspectEntry(slot, false);
          }
        }
      }
    }
  } catch {
    /* ignore Xray / fiber walk errors */
  }

  const targetFn = preferredFn ?? fallbackFn;
  if (!targetFn) return false;
  const passCallback = Boolean(preferredFn || fallbackTakesCallback);

  let settled = false;
  const finish = () => {
    if (settled) return;
    settled = true;
    try {
      onComplete?.();
    } catch {
      /* ignore callback errors */
    }
  };

  try {
    const pageWin = getPageWindow();
    if (passCallback) {
      targetFn(toPageCallback(() => finish(), pageWin));
      setTimeout(finish, 6_000);
    } else {
      targetFn();
      setTimeout(finish, 500);
    }
    return true;
  } catch {
    return false;
  }
}
