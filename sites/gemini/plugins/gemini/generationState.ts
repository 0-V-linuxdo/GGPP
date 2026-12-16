import { isVisible } from "../../../../src/lib/dom";

const SUBAGENT_ZERO_RUNNING_RE =
  /\b0+(?:\s+of\s+\d+|\s*\/\s*\d+)?\s+subagents?\s+(?:running|in\s+progress)\b|(?:^|[^\d])0+(?:\s*\/\s*\d+)?\s*个?\s*(?:子代理\s*)?(?:正在运行|运行中)|\d+\s*个子代理中有\s*0+\s*个\s*(?:正在运行|运行中)/i;

export const SUBAGENT_RUNNING_RE =
  /^(?!.*\b0+(?:\s+of\s+\d+|\s*\/\s*\d+)?\s+subagents?\s+(?:running|in\s+progress)\b)(?!.*(?:^|[^\d])0+(?:\s*\/\s*\d+)?\s*个?\s*(?:子代理\s*)?(?:正在运行|运行中))(?!.*\d+\s*个子代理中有\s*0+\s*个\s*(?:正在运行|运行中)).*(?:\b(?:[1-9]\d*(?:\s+of\s+\d+|\s*\/\s*\d+)?\s+)?subagents?\s+(?:running|in\s+progress)\b|\brunning\s+[1-9]\d*\s+subagents?\b|(?:[1-9]\d*(?:\s*\/\s*\d+)?\s*个\s*)?子代理(?:正在运行|运行中)|正在运行\s*[1-9]\d*\s*个?\s*子代理|\d+\s*个子代理中有\s*[1-9]\d*\s*个\s*(?:正在运行|运行中))/i;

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

export const DEFAULT_SETTLE_MS = 200;
export const SUBAGENT_SETTLE_MS = 2500;

export function textIndicatesSubagentsRunning(text: string | null | undefined): boolean {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s || s.length > 80) return false;
  if (SUBAGENT_ZERO_RUNNING_RE.test(s)) return false;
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

export function textIndicatesActiveThinking(text: string | null | undefined): boolean {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s || s.length > 80) return false;
  return ACTIVE_THINKING_TEXT_RE.test(s);
}

function isIgnoredOrHiddenNode(el: Element): boolean {
  try {
    if (el.closest?.(".ggpp-subagent-pill, #ggpp-layer, .ggpp-cls, .ggpp-queue, .ggpp-queue-tray, user-query, user-query-content, [data-test-id='user-query'], message-content, [data-model-response-turn-id], .markdown, .model-response-text, .thoughts-content, .thought-content, .thinking-content, .model-thoughts-content, pre, code, blockquote, input-container, input-area-v2, [data-chat-composer-dock], rich-textarea")) return true;
  } catch {
    /* ignore stub */
  }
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

function isProgressElement(el: Element): boolean {
  const tag = (el.tagName ?? "").toLowerCase();
  if (
    tag === "progress" ||
    tag === "circular-progress" ||
    tag === "mat-progress-spinner" ||
    tag === "mat-spinner"
  ) {
    return true;
  }
  const role = el.getAttribute?.("role")?.toLowerCase();
  if (role === "progressbar") return true;
  const icon = `${el.getAttribute?.("data-mat-icon-name") || ""} ${el.getAttribute?.("fonticon") || ""}`.toLowerCase();
  if (icon.includes("progress_activity") || icon.includes("autorenew")) return true;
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

  try {
    if (lastResp.querySelector(responseActionsSel) || lastResp.querySelector(errorSel) || lastResp.querySelector(".info-content")) {
      return false;
    }
  } catch {
    /* ignore selector fallback */
  }

  const turnScope: ParentNode =
    (typeof (lastResp as HTMLElement).closest === "function"
      ? (lastResp as HTMLElement).closest(".conversation-container, [data-testid='latest-turn-exchange']")
      : null) ?? lastResp;

  try {
    for (const sp of turnScope.querySelectorAll(
      "model-thoughts progress, model-thoughts [role='progressbar'], model-thoughts circular-progress, model-thoughts mat-progress-spinner, model-thoughts mat-spinner, thinking-overlay progress, thinking-overlay [role='progressbar'], thinking-overlay circular-progress, thinking-overlay mat-progress-spinner",
    )) {
      if (isIgnoredOrHiddenNode(sp)) continue;
      return true;
    }
    for (const el of turnScope.querySelectorAll(
      "model-thoughts button, thinking-overlay button, thought-header, [class*='thoughts-header' i], [class*='thought-header' i], [class*='thinking-header' i], button, span, div",
    )) {
      if (el.childElementCount > 4) continue;
      if (!textIndicatesActiveThinking(el.textContent)) continue;
      if (isIgnoredOrHiddenNode(el)) continue;
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

const SUBAGENT_CANDIDATE_SEL =
  "model-thoughts, [data-test-id*='subagent' i], [class*='subagent' i], [class*='thought' i], [class*='thinking' i], [class*='status' i], button, span, div";

const SUBAGENT_SPINNER_SEL = [
  "[data-test-id*='subagent' i] progress",
  "[data-test-id*='subagent' i] [role='progressbar']",
  "[data-test-id*='subagent' i] circular-progress",
  "[data-test-id*='subagent' i] mat-progress-spinner",
  "[data-test-id*='subagent' i] mat-spinner",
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

  const scopes: ParentNode[] = [];
  const seen = new Set<ParentNode>();
  const addScope = (node: ParentNode | null | undefined) => {
    if (!node || seen.has(node)) return;
    seen.add(node);
    scopes.push(node);
  };

  if (responses.length === 0) {
    addScope(root);
  } else {
    for (let i = responses.length - 1; i >= 0; i--) {
      const resp = responses[i];
      const turnContainer = typeof resp.closest === "function" ? resp.closest(turnSel) : null;
      addScope(turnContainer ?? resp);
      if (turnContainer && turnContainer !== resp) {
        addScope(resp);
      }
    }
  }

  for (const scope of scopes) {
    try {
      for (const sp of scope.querySelectorAll(SUBAGENT_SPINNER_SEL)) {
        if (!isProgressElement(sp)) continue;
        if (isIgnoredOrHiddenNode(sp)) continue;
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
      if (el.childElementCount > 4) continue;
      const text = el.textContent;
      if (!textIndicatesSubagentsRunning(text)) continue;
      if (isIgnoredOrHiddenNode(el)) continue;
      return true;
    }
  }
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
    const lastRespDone =
      !!lastResp &&
      !!(
        lastResp.querySelector(actionsSel) ||
        lastResp.querySelector(errorSel) ||
        lastResp.querySelector(".info-content")
      );

    if (lastResp && !lastRespDone) {
      for (const steer of root.querySelectorAll<HTMLElement>(
        ":is([data-test-id='send-button-container'], .send-button-container, [data-chat-composer-dock]) :is(button[aria-label*='Steer' i], [data-test-id*='steer' i] button, [data-test-id*='steer' i], gem-icon-button.send-button.has-input, gem-icon-button.send-button.submit, button[type='submit'], button[data-test-id='send-button'], button[data-testid='send-button'], button[aria-label*='Submit' i], button[aria-label*='Send' i], button[aria-label*='发送'], button[aria-label*='傳送'], button[aria-label*='提交'])",
      )) {
        if (
          (steer as HTMLButtonElement).disabled === true ||
          steer.hasAttribute?.("disabled") ||
          steer.getAttribute?.("aria-disabled") === "true" ||
          steer.matches?.(".stop, [data-test-id='stop-button'], [data-testid='stop-button'], [disabled], [aria-disabled='true']") ||
          steer.closest?.(".stop, [data-test-id='stop-button'], [data-testid='stop-button'], [disabled], [aria-disabled='true']") ||
          steer.querySelector?.("[fonticon='stop'], [data-mat-icon-name='stop']") ||
          /^(?:stop\b|停止)/i.test((steer.getAttribute?.("aria-label") ?? "").trim())
        ) {
          continue;
        }
        if (typeof getComputedStyle === "function" && !isVisible(steer)) continue;
        return true;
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
          const tailDone = !!(
            tailModel.querySelector(actionsSel) ||
            tailModel.querySelector(errorSel) ||
            tailModel.querySelector(".info-content")
          );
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
export function computeSettleDelayMs(opts: {
  sawSubagentsInTurn: boolean;
  subagentLaunchResp: Element | null;
  lastResp: Element | null;
  responseActionsSel?: string;
  errorSel?: string;
  explicitlyStopped?: boolean;
  settleMs?: number;
  subagentSettleMs?: number;
}): number {
  const {
    sawSubagentsInTurn,
    subagentLaunchResp,
    lastResp,
    responseActionsSel = "message-actions",
    errorSel = ".error-message",
    explicitlyStopped = false,
    settleMs = DEFAULT_SETTLE_MS,
    subagentSettleMs = SUBAGENT_SETTLE_MS,
  } = opts;
  if (!sawSubagentsInTurn || explicitlyStopped) return settleMs;
  if (lastResp && lastResp !== subagentLaunchResp) {
    try {
      if (
        lastResp.querySelector(responseActionsSel) ||
        lastResp.querySelector(errorSel) ||
        lastResp.querySelector(".info-content")
      ) {
        return settleMs;
      }
    } catch {
      /* ignore selector fallback */
    }
  }
  return subagentSettleMs;
}

export const SIDEBAR_NATIVE_SPINNER_SEL = [
  "progress",
  "[role='progressbar']",
  "circular-progress",
  "mat-progress-spinner",
  "mat-spinner",
  "[data-mat-icon-name='progress_activity']",
  "[data-mat-icon-name='autorenew']",
  "[fonticon='progress_activity']",
  "[fonticon='autorenew']",
  "remy-goal-status-badge [class*='spinner' i]",
  "remy-goal-status-badge [class*='loading' i]",
  "[class*='spinner' i]",
  "[class*='loading' i]",
].join(", ");

export function rowShowsNativeSpinner(row: ParentNode | null | undefined): boolean {
  if (!row) return false;
  try {
    for (const el of row.querySelectorAll(SIDEBAR_NATIVE_SPINNER_SEL)) {
      if (el.closest(".ggpp-cls")) continue;
      const hostBadge = el.closest?.("remy-goal-status-badge, mat-icon");
      const label = [
        el.getAttribute?.("data-mat-icon-name"),
        el.getAttribute?.("fonticon"),
        el.getAttribute?.("aria-label"),
        hostBadge?.getAttribute?.("data-mat-icon-name"),
        hostBadge?.getAttribute?.("fonticon"),
        hostBadge?.getAttribute?.("aria-label"),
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
        label.includes("完成")
      ) {
        continue;
      }
      if (typeof getComputedStyle === "function") {
        if (!isVisible(el)) continue;
        try {
          const s = getComputedStyle(el);
          if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") continue;
        } catch {
          /* detached / stub */
        }
      }
      return true;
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
