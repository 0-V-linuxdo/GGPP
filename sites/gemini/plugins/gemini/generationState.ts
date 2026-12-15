import { isVisible } from "../../../../src/lib/dom";

export const SUBAGENT_RUNNING_RE =
  /^(?!.*\b0+(?:\s+of\s+\d+|\s*\/\s*\d+)?\s+subagents?\s+running\b)(?!.*(?:^|[^\d])0+(?:\s*\/\s*\d+)?\s*个?\s*(?:子代理\s*)?(?:正在运行|运行中)).*(?:\b(?:[1-9]\d*(?:\s+of\s+\d+|\s*\/\s*\d+)?\s+)?subagents?\s+running\b|(?:[1-9]\d*(?:\s*\/\s*\d+)?\s*个\s*)?子代理(?:正在运行|运行中)|\d+\s*个子代理中有\s*[1-9]\d*\s*个\s*(?:正在运行|运行中))/i;

export const ACTIVE_THINKING_TEXT_RE =
  /^(?:thinking(?:\s+it\s+through|\s+about\b.*)?(?:\.\.\.|…)|正在思考.*|思考中.*)$/i;

export function textIndicatesSubagentsRunning(text: string | null | undefined): boolean {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s || s.length > 80) return false;
  return SUBAGENT_RUNNING_RE.test(s);
}

export function textIndicatesActiveThinking(text: string | null | undefined): boolean {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s || s.length > 80) return false;
  return ACTIVE_THINKING_TEXT_RE.test(s);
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
      ? (lastResp as HTMLElement).closest(".conversation-container")
      : null) ?? lastResp;

  try {
    for (const sp of turnScope.querySelectorAll(
      "model-thoughts progress, model-thoughts [role='progressbar'], model-thoughts circular-progress, model-thoughts mat-progress-spinner, model-thoughts mat-spinner, thinking-overlay progress, thinking-overlay [role='progressbar'], thinking-overlay circular-progress, thinking-overlay mat-progress-spinner",
    )) {
      if (typeof getComputedStyle === "function" && !isVisible(sp)) continue;
      return true;
    }
    for (const el of turnScope.querySelectorAll(
      "model-thoughts button, thinking-overlay button, thought-header, [class*='thoughts-header' i], [class*='thought-header' i], [class*='thinking-header' i], button, span, div",
    )) {
      if (el.childElementCount > 4) continue;
      if (!textIndicatesActiveThinking(el.textContent)) continue;
      if (typeof getComputedStyle === "function" && !isVisible(el)) continue;
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

const SUBAGENT_CANDIDATE_SEL =
  "model-thoughts, [data-test-id*='subagent' i], [class*='subagent' i], [class*='thought' i], [class*='thinking' i], [class*='status' i], button, span, div";

/**
 * Detect Gemini's active subagent status line (e.g. "2 subagents running" or
 * "1 of 2 subagents running"), where the composer Stop button is absent even
 * though the turn is still active — including when a synthetic continuation
 * `model-response` has been appended below the parent response.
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
  const {
    turnSel = ".conversation-container",
    userSel = "user-query",
    hasPromptContent,
  } = opts;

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
    let latestRealUser: HTMLElement | null = null;
    try {
      const users = [...root.querySelectorAll<HTMLElement>(userSel)];
      for (let i = users.length - 1; i >= 0; i--) {
        const u = users[i];
        const isReal = hasPromptContent
          ? hasPromptContent(u)
          : Boolean((u.textContent ?? "").replace(/\s+/g, " ").trim());
        if (isReal) {
          latestRealUser = u;
          break;
        }
      }
    } catch {
      latestRealUser = null;
    }

    let targetResponses: HTMLElement[];
    if (latestRealUser && typeof latestRealUser.compareDocumentPosition === "function") {
      const FOLLOWING = 4; // Node.DOCUMENT_POSITION_FOLLOWING
      targetResponses = responses.filter((resp) => {
        try {
          return (latestRealUser!.compareDocumentPosition(resp) & FOLLOWING) !== 0;
        } catch {
          return false;
        }
      });
    } else {
      targetResponses = responses.slice(-3);
    }

    for (const resp of targetResponses) {
      const turnContainer = typeof resp.closest === "function" ? resp.closest(turnSel) : null;
      addScope(turnContainer ?? resp);
      if (turnContainer && turnContainer !== resp) {
        addScope(resp);
      }
    }
  }

  for (const scope of scopes) {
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
      if (typeof getComputedStyle === "function" && !isVisible(el)) continue;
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
        "[data-test-id='send-button-container'] :is(button[aria-label*='Steer' i], [data-test-id*='steer' i] button, [data-test-id*='steer' i])",
      )) {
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
          if (!tailDone && !(tailModel.textContent ?? "").trim()) return true;
        }
      }
    }
  } catch {
    return false;
  }
  return false;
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
  "remy-goal-status-badge svg",
  "remy-goal-status-badge [class*='spinner' i]",
  "[class*='spinner' i]",
  "[class*='loading' i]",
].join(", ");

export function rowShowsNativeSpinner(row: ParentNode | null | undefined): boolean {
  if (!row) return false;
  try {
    for (const el of row.querySelectorAll(SIDEBAR_NATIVE_SPINNER_SEL)) {
      if (el.closest(".ggpp-cls")) continue;
      const label = `${el.getAttribute?.("data-mat-icon-name") || ""} ${el.getAttribute?.("fonticon") || ""} ${el.getAttribute?.("aria-label") || ""}`.toLowerCase();
      if (label.includes("flag") || label.includes("旗") || label.includes("unread") || label.includes("未读")) continue;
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
    confirmMs = 3000,
    quietMs = 5000,
    spinnerSettleMs = 1500,
    giveUpMs = 15 * 60_000,
  } = opts;

  if (rowHasNativeSpinner) {
    entry.sawNativeSpinner = true;
    entry.spinnerClearedAt = 0;
    entry.lastData = now;
    return "wait";
  }

  if (entry.sawNativeSpinner) {
    if (!entry.spinnerClearedAt) entry.spinnerClearedAt = now;
    if (now - entry.spinnerClearedAt >= spinnerSettleMs && !inFlight) {
      return "emit";
    }
    return "wait";
  }

  if (
    entry.endedAt > 0 &&
    !inFlight &&
    now - entry.endedAt >= confirmMs &&
    now - lastAnyData >= 2000 &&
    lastAnyStart <= entry.endedAt
  ) {
    return "emit";
  }

  if (
    entry.lastData > 0 &&
    !inFlight &&
    now - entry.leftAt >= quietMs &&
    now - entry.lastData >= quietMs &&
    now - lastAnyStart >= quietMs
  ) {
    return "emit";
  }

  if (now - entry.leftAt >= giveUpMs) return "drop";
  return "wait";
}
