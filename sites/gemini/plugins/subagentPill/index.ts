import { definePlugin } from "../../shims/types";
import { h, icon, isStreamingOrEditorNode, isVisible } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";
import { readIslandElementTurnSnapshot } from "../gemini/islandTurnSource";

/**
 * Floating pill button above Gemini's composer showing how many subagents are
 * currently running in the active turn. Clicking it scrolls directly to the
 * live subagent status element.
 */

export interface SubagentRunningInfo {
  running: number;
  total?: number;
}

export interface ActiveSubagentStatus extends SubagentRunningInfo {
  sourceEl: HTMLElement;
}

export interface FindActiveSubagentOptions {
  modelSel?: string;
  turnSel?: string;
  userSel?: string;
  actionsSel?: string;
  errorSel?: string;
  isGenerating?: boolean;
  hasPromptContent?: (el: HTMLElement) => boolean;
}

/** Lucide "bot" icon (24x24 stroke paths) for subagent status. */
export const SUBAGENT_BOT_ICON = [
  "M12 8V4H8",
  "M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z",
  "M2 14h2",
  "M20 14h2",
  "M15 13v2",
  "M9 13v2",
];

const MAX_STATUS_TEXT_LEN = 80;
const MAX_RAW_CANDIDATE_TEXT_LEN = 256;
export const MAX_RECENT_SCOPES = 12;

/**
 * Lightweight pre-filter covering every legitimate English and Chinese
 * subagent / parallel / background status or completion keyword.
 * Applied to raw `el.textContent` before any layout/style checks.
 */
const FAST_STATUS_KEYWORD_RE =
  /subagent|parallel|background|子代理|子任务|子任務|并行|並行|后台|背景/i;

const IGNORED_MUTATION_ANCESTOR_SEL = [
  ".ggpp-response-timer",
  "#ggpp-layer",
  "[data-chat-composer-dock]",
  "[data-lexical-editor]",
  ".ql-editor",
  "rich-textarea",
  "input-container",
  "input-area-v2",
].join(", ");

const EN_OF_RE = /^(\d+)\s+of\s+(\d+)\s+subagents?\s+(?:running|in\s+progress)$/i;
const EN_SLASH_RE = /^(\d+)\s*\/\s*(\d+)\s+subagents?\s+(?:running|in\s+progress)$/i;
const EN_COUNT_RE = /^(\d+)\s+subagents?\s+(?:running|in\s+progress)$/i;

const EN_COMPLETED_OF_RE = /^(\d+)\s+of\s+(\d+)\s+subagents?\s+(?:completed|finished|done)$/i;
const EN_COMPLETED_SLASH_RE = /^(\d+)\s*\/\s*(\d+)\s+subagents?\s+(?:completed|finished|done)$/i;
const EN_ALL_COMPLETED_RE = /^(?:(?:all\s+)?subagents?\s+(?:completed|complete|finished|done)|0+(?:\s+of\s+\d+|\s*\/\s*\d+)?\s+subagents?\s+(?:running|in\s+progress))$/i;

const ZH_SLASH_RE = /^(\d+)\s*\/\s*(\d+)\s*[个個]?子代理(?:程式|人)?(?:正在[运運]行|[运運]行中|正在執行|執行中)$/;
const ZH_OF_RE = /^(\d+)\s*[个個]?子代理(?:程式|人)?中有\s*(\d+)\s*[个個]?(?:正在[运運]行|[运運]行中|正在執行|執行中)$/;
const ZH_COUNT_RE = /^(?:(\d+)\s*[个個]?子代理(?:程式|人)?(?:正在[运運]行|[运運]行中|正在執行|執行中)|(?:正在[运運]行|正在[执執]行)\s*(\d+)\s*[个個]?子代理(?:程式|人)?)$/;
const EN_PARALLEL_BG_RE = /^(?:running\s+tasks?\s+in\s+parallel|working\s+in\s+the\s+background|background\s+tasks?\s+(?:running|in\s+progress))$/i;
const ZH_BARE_SUBAGENT_RE = /^(?:子代理(?:程式|人)?(?:正在[运運]行|[运運]行中|正在執行|執行中)|(?:正在[运運]行|正在[执執]行)子代理(?:程式|人)?)$/;
const ZH_PARALLEL_BG_RE = /^(?:正在并行运行任务|正在並行執行任務|并行执行中|並行執行中|后台任务(?:正在运行|运行中)|背景任務(?:正在執行|執行中)|正在后台处理|正在背景處理)$/;

const ZH_COMPLETED_SLASH_RE = /^(\d+)\s*\/\s*(\d+)\s*[个個]?子代理(?:程式|人)?(?:已完成|完成|已[结結]束)$/;
const ZH_COMPLETED_OF_RE = /^(\d+)\s*[个個]?子代理(?:程式|人)?中有\s*(\d+)\s*[个個]?(?:已完成|完成|已[结結]束)$/;
const ZH_ALL_COMPLETED_RE = /^(?:(?:所有|全部)?子(?:代理|任务|任務)(?:程式|人)?(?:已|全部)?(?:完成|[结結]束)|[1-9]\d*\s*[个個]?子代理(?:程式|人)?(?:已完成|已[结結]束)|0+(?:\s*\/\s*\d+)?\s*[个個]?子代理(?:程式|人)?(?:正在[运運]行|[运運]行中|正在執行|執行中)|\d+\s*[个個]?子代理(?:程式|人)?中有\s*0+\s*[个個]?(?:正在[运運]行|[运運]行中|正在執行|執行中))$/;

const SUBAGENT_CANDIDATE_SEL = [
  "model-thoughts",
  "[data-test-id*='subagent' i]",
  "[data-testid*='subagent' i]",
  "spark-thinking-steps",
  "[data-testid='spark-thinking-steps']",
  "[data-testid='chat-turn-thinking']",
  "[class*='subagent' i]",
  "[class*='thought' i]",
  "[class*='thinking' i]",
  "[class*='status' i]",
  "button",
  "span",
  "div",
].join(", ");

const EXCLUDED_ANCESTOR_SEL = [
  "[data-ggpp-own]",
  ".ggpp-subagent-pill-wrap",
  ".ggpp-subagent-pill",
  "#ggpp-layer",
  ".ggpp-queue",
  ".ggpp-queue-tray",
  ".ggpp-cls",
  "user-query",
  "user-query-content",
  "[data-test-id='user-query']",
  "[data-testid='user-query']",
  "[data-testid='user-prompt-content']",
  "[data-testid='user-prompt-bubble']",
  ".query-text",
  ".user-query-bubble-with-background",
  "message-content",
  "[data-model-response-turn-id]",
  ".markdown",
  ".markdown-main-panel",
  ".model-response-text",
  ".thoughts-content",
  ".thought-content",
  ".thinking-content",
  ".model-thoughts-content",
  "pre",
  "code",
  "blockquote",
  "p",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "td",
  "th",
  "input-container",
  "input-area-v2",
  "[data-chat-composer-dock]",
  "[data-lexical-editor='true']",
  "rich-textarea",
  "textarea",
  "input",
  "message-actions",
  "[data-testid='chat-response-action-bar']",
  "[data-testid='user-turn-actions']",
  "side-navigation-content",
  "[data-sidenav-island-root]",
  "top-bar-actions",
  "[data-testid='chat-mobile-header']",
  "nav",
  "aside",
  "header",
  "[role='dialog']",
  "[role='menu']",
  "[role='listbox']",
  ".cdk-overlay-container",
  "[data-base-ui-portal]",
  "[data-floating-ui-portal]",
  "[hidden]",
  "[aria-hidden='true']",
  ".cdk-visually-hidden",
  ".sr-only",
  ".visually-hidden",
].join(", ");

const DEFAULT_ACTIONS_SEL = "message-actions, [data-testid='chat-response-action-bar'], .ggpp-fallback-action-bar";
const DEFAULT_ERROR_SEL = ".error-message, .response-error, [data-test-id='error-message']";

const PROGRESS_SPINNER_SEL = [
  "progress",
  "[role='progressbar']",
  "circular-progress",
  "mat-progress-spinner",
  "mat-spinner",
  "[data-mat-icon-name='progress_activity']",
  "[fonticon='progress_activity']",
  "[data-mat-icon-name='autorenew']",
  "[fonticon='autorenew']",
].join(", ");

const ICON_NOISE_SEL =
  "mat-icon, gem-icon, svg, [aria-hidden='true'], [style*='font-variation-settings'], .google-symbols, .lumi-symbols, .material-symbols-outlined, .material-symbols-rounded, .material-icons";

function normalizeStatusText(text: string | null | undefined): string {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[•·–—\-:·\s]+/, "")
    .replace(/(?:\.{3}|…|[.。•·\s])+$/, "")
    .trim();
}

/**
 * True when a status label represents a generic background/parallel activity
 * indicator (without an explicit subagent count) that can linger in completed
 * thinking steps once a turn finishes.
 */
export function isGenericBackgroundLabel(text: string | null | undefined): boolean {
  const s = normalizeStatusText(text);
  if (!s || s.length > MAX_STATUS_TEXT_LEN) return false;
  return EN_PARALLEL_BG_RE.test(s) || ZH_PARALLEL_BG_RE.test(s);
}

/**
 * True when a status label explicitly indicates that subagents in a turn have
 * all completed (or 0 subagents are running).
 */
export function isSubagentCompletedText(text: string | null | undefined): boolean {
  const s = normalizeStatusText(text);
  if (!s || s.length > MAX_STATUS_TEXT_LEN) return false;
  if (EN_ALL_COMPLETED_RE.test(s) || ZH_ALL_COMPLETED_RE.test(s)) return true;

  let m = EN_COMPLETED_OF_RE.exec(s) ?? EN_COMPLETED_SLASH_RE.exec(s) ?? ZH_COMPLETED_SLASH_RE.exec(s);
  if (m) {
    const completed = Number.parseInt(m[1], 10);
    const total = Number.parseInt(m[2], 10);
    if (Number.isFinite(completed) && Number.isFinite(total) && total > 0 && completed >= total) {
      return true;
    }
  }

  m = ZH_COMPLETED_OF_RE.exec(s);
  if (m) {
    const total = Number.parseInt(m[1], 10);
    const completed = Number.parseInt(m[2], 10);
    if (Number.isFinite(completed) && Number.isFinite(total) && total > 0 && completed >= total) {
      return true;
    }
  }

  return false;
}

/**
 * Parse English and Chinese running-subagent status lines.
 * Returns `null` when `running === 0`, text indicates completion, text is
 * arbitrary prose rather than a status label, or text is longer than 80 characters.
 */
export function parseSubagentRunningText(
  text: string | null | undefined,
): SubagentRunningInfo | null {
  const s = normalizeStatusText(text);
  if (!s || s.length > MAX_STATUS_TEXT_LEN) return null;

  let m = EN_OF_RE.exec(s);
  if (m) {
    const running = Number.parseInt(m[1], 10);
    const total = Number.parseInt(m[2], 10);
    if (!Number.isFinite(running) || running <= 0) return null;
    return Number.isFinite(total) && total > 0 ? { running, total } : { running };
  }

  m = EN_SLASH_RE.exec(s);
  if (m) {
    const running = Number.parseInt(m[1], 10);
    const total = Number.parseInt(m[2], 10);
    if (!Number.isFinite(running) || running <= 0) return null;
    return Number.isFinite(total) && total > 0 ? { running, total } : { running };
  }

  m = EN_COUNT_RE.exec(s);
  if (m) {
    const running = Number.parseInt(m[1], 10);
    if (!Number.isFinite(running) || running <= 0) return null;
    return { running };
  }

  m = ZH_SLASH_RE.exec(s);
  if (m) {
    const running = Number.parseInt(m[1], 10);
    const total = Number.parseInt(m[2], 10);
    if (!Number.isFinite(running) || running <= 0) return null;
    return Number.isFinite(total) && total > 0 ? { running, total } : { running };
  }

  m = ZH_OF_RE.exec(s);
  if (m) {
    const total = Number.parseInt(m[1], 10);
    const running = Number.parseInt(m[2], 10);
    if (!Number.isFinite(running) || running <= 0) return null;
    return Number.isFinite(total) && total > 0 ? { running, total } : { running };
  }

  m = ZH_COUNT_RE.exec(s);
  if (m) {
    const running = Number.parseInt(m[1] ?? m[2], 10);
    if (!Number.isFinite(running) || running <= 0) return null;
    return { running };
  }

  if (EN_PARALLEL_BG_RE.test(s) || ZH_BARE_SUBAGENT_RE.test(s) || ZH_PARALLEL_BG_RE.test(s)) {
    return { running: 1 };
  }

  m = EN_COMPLETED_OF_RE.exec(s) ?? EN_COMPLETED_SLASH_RE.exec(s) ?? ZH_COMPLETED_SLASH_RE.exec(s);
  if (m) {
    const completed = Number.parseInt(m[1], 10);
    const total = Number.parseInt(m[2], 10);
    const running = total - completed;
    if (!Number.isFinite(completed) || !Number.isFinite(total) || total <= 0 || running <= 0) {
      return null;
    }
    return { running, total };
  }

  m = ZH_COMPLETED_OF_RE.exec(s);
  if (m) {
    const total = Number.parseInt(m[1], 10);
    const completed = Number.parseInt(m[2], 10);
    const running = total - completed;
    if (!Number.isFinite(completed) || !Number.isFinite(total) || total <= 0 || running <= 0) {
      return null;
    }
    return { running, total };
  }

  return null;
}

function isInsideIslandThinkingBody(el: HTMLElement): boolean {
  if (typeof el.closest !== "function") return false;
  const thinkingHost = el.closest<HTMLElement>(
    "spark-thinking-steps, [data-testid='spark-thinking-steps'], [data-testid='chat-turn-thinking']",
  );
  if (!thinkingHost) return false;
  if (
    el.closest(
      "[data-test-id*='subagent' i], [data-testid*='subagent' i], [class*='subagent' i], subagent-card, subagent-status",
    )
  ) {
    return false;
  }
  if (
    el.closest(
      "spark-thinking-steps .thinking-header, .thinking-header, [data-testid='spark-thinking-steps-header'], [data-testid*='thinking-header' i]",
    )
  ) {
    return false;
  }
  if (el.closest(".thinking-collapsible")) return true;
  const firstChild =
    thinkingHost.firstElementChild ??
    (thinkingHost as unknown as { children?: HTMLElement[] }).children?.[0] ??
    null;
  if (!firstChild) return false;
  if (el === firstChild) return false;
  if (typeof firstChild.contains === "function" && firstChild.contains(el)) return false;
  let cur: HTMLElement | null = el.parentElement ?? null;
  while (cur && cur !== thinkingHost) {
    if (cur === firstChild) return false;
    cur = cur.parentElement ?? null;
  }
  return true;
}

function isExcludedOrHiddenNode(el: HTMLElement, userSel: string): boolean {
  if (
    typeof el.closest === "function" &&
    (el.closest(EXCLUDED_ANCESTOR_SEL) || (userSel && el.closest(userSel)))
  ) {
    return true;
  }
  if (isInsideIslandThinkingBody(el)) return true;
  if (
    el.getAttribute?.("aria-hidden") === "true" ||
    el.hasAttribute?.("hidden") ||
    el.hidden === true
  ) {
    return true;
  }
  const inlineStyle = el.style;
  if (
    inlineStyle &&
    (inlineStyle.display === "none" ||
      inlineStyle.visibility === "hidden" ||
      inlineStyle.opacity === "0")
  ) {
    return true;
  }
  if (typeof getComputedStyle === "function") {
    if (!isVisible(el)) return true;
    try {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") {
        return true;
      }
    } catch {
      /* detached or test stub */
    }
  }
  return false;
}

function extractCandidateText(el: HTMLElement): string {
  if (typeof el.cloneNode === "function" && typeof el.querySelector === "function") {
    try {
      if (el.querySelector(ICON_NOISE_SEL)) {
        const clone = el.cloneNode(true) as HTMLElement;
        clone.querySelectorAll(ICON_NOISE_SEL).forEach((n) => n.remove());
        return (clone.textContent ?? "").trim() || (el.getAttribute?.("aria-label") ?? "");
      }
    } catch {
      /* ignore minimal test DOM */
    }
  }
  return el.textContent ?? "";
}

function hasVisibleProgressSpinner(scope: ParentNode, userSel: string): boolean {
  try {
    const spinners = scope.querySelectorAll<HTMLElement>(PROGRESS_SPINNER_SEL);
    for (let i = 0; i < spinners.length; i++) {
      if (!isExcludedOrHiddenNode(spinners[i], userSel)) return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

function isScopeFinalized(scope: ParentNode, actionsSel: string, errorSel: string): boolean {
  try {
    const checkStatus = (el: Element | null | undefined): boolean => {
      const s = (el?.getAttribute?.("data-turn-status") ?? "").trim().toLowerCase();
      return s === "settled" || s === "failed" || s === "cancelled" || s === "stopped";
    };
    if (checkStatus(scope as Element)) return true;
    if (typeof scope.querySelectorAll === "function") {
      const statusHosts = scope.querySelectorAll("[data-turn-status]");
      if (statusHosts.length > 0 && [...statusHosts].every((el) => checkStatus(el))) return true;
    }
    if (actionsSel && scope.querySelectorAll(actionsSel).length > 0) return true;
    if (errorSel && scope.querySelectorAll(errorSel).length > 0) return true;
  } catch {
    /* ignore */
  }
  return false;
}

function resolveTurnScope(el: HTMLElement, turnSel: string): ParentNode {
  if (typeof el.closest === "function") {
    const turn = el.closest<HTMLElement>(turnSel);
    if (turn) return turn;
  }
  return el;
}

/**
 * Scan recent `model-response` / `.conversation-container` scopes in the current
 * conversation from newest to oldest (not stopping at the latest `user-query` or
 * the first active turn) and aggregate running subagent counts across all active
 * turns. Completed turns (whose status text moved away from `running` or shows a
 * completion banner) are skipped, while concurrent subagents launched across
 * multiple turns are summed into a single total. `total` is included only when
 * every active turn reports an explicit total; `sourceEl` points to the newest
 * active turn's status element.
 */
export function findActiveSubagentStatus(
  root: ParentNode,
  opts: FindActiveSubagentOptions = {},
): ActiveSubagentStatus | null {
  const {
    modelSel = "model-response",
    turnSel = ".conversation-container",
    userSel = "user-query",
    actionsSel = DEFAULT_ACTIONS_SEL,
    errorSel = DEFAULT_ERROR_SEL,
    isGenerating,
  } = opts;

  const isDocRoot =
    (typeof Document !== "undefined" && root instanceof Document) ||
    (root as { nodeType?: number }).nodeType === 9;

  const scopeSet = new Set<ParentNode>();
  try {
    const responses = [...root.querySelectorAll<HTMLElement>(modelSel)];
    if (responses.length > 0) {
      for (const resp of responses) {
        const snap = readIslandElementTurnSnapshot(resp);
        const turnScope = resolveTurnScope(resp, turnSel);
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
            !hasVisibleProgressSpinner(turnScope, userSel)
          ) {
            continue;
          }
        }
        scopeSet.add(turnScope);
      }
    } else {
      const turns = [...root.querySelectorAll<HTMLElement>(turnSel)];
      if (turns.length > 0) {
        for (const turn of turns) {
          scopeSet.add(turn);
        }
      } else if (!isDocRoot) {
        scopeSet.add(root);
      }
    }
  } catch {
    if (!isDocRoot) scopeSet.add(root);
  }

  const scopes = [...scopeSet];
  const minScopeIdx = Math.max(0, scopes.length - MAX_RECENT_SCOPES);
  let totalRunning = 0;
  let totalAll = 0;
  let allHaveTotal = true;
  let newestSourceEl: HTMLElement | null = null;

  for (let sIdx = scopes.length - 1; sIdx >= minScopeIdx; sIdx--) {
    const scope = scopes[sIdx];
    let candidates: HTMLElement[] = [];
    try {
      candidates = [...scope.querySelectorAll<HTMLElement>(SUBAGENT_CANDIDATE_SEL)];
    } catch {
      continue;
    }

    // Fast text pre-screen before any DOM layout/style checks (isExcludedOrHiddenNode)
    // or DOM cloning (extractCandidateText). Walk in reverse pre-order so innermost
    // and later nodes are evaluated first.
    const textCandidates: HTMLElement[] = [];
    for (let i = candidates.length - 1; i >= 0; i--) {
      const el = candidates[i];
      if ((el.childElementCount ?? 0) > 4) continue;
      const raw = el.textContent;
      if (!raw || raw.length > MAX_RAW_CANDIDATE_TEXT_LEN) continue;
      if (!FAST_STATUS_KEYWORD_RE.test(raw)) continue;
      textCandidates.push(el);
    }
    if (textCandidates.length === 0) continue;

    // If this turn already shows an explicit subagent completion banner (e.g.
    // "All subagents completed" or "3 of 3 subagents completed"), ignore any
    // stale running/background labels left inside the same turn.
    const visibleCandidates: Array<{ el: HTMLElement; text: string }> = [];
    let scopeCompleted = false;
    for (let i = 0; i < textCandidates.length; i++) {
      const el = textCandidates[i];
      if (isExcludedOrHiddenNode(el, userSel)) continue;
      const text = extractCandidateText(el);
      if (isSubagentCompletedText(text)) {
        scopeCompleted = true;
        break;
      }
      visibleCandidates.push({ el, text });
    }
    if (scopeCompleted) continue;

    let scopeFinalized: boolean | null = null;
    let scopeHasSpinner: boolean | null = null;

    for (let i = 0; i < visibleCandidates.length; i++) {
      const { el, text } = visibleCandidates[i];
      const parsed = parseSubagentRunningText(text);
      if (!parsed) continue;

      // Generic background/parallel phrases (e.g. "Running tasks in parallel",
      // "Working in the background") have no subagent count and can persist in
      // completed thinking headers/steps after a turn finishes. Only treat them
      // as active when the turn is still live (not finalized or has a visible
      // progress spinner, and not explicitly idle without a spinner).
      if (isGenericBackgroundLabel(text)) {
        if (scopeHasSpinner === null) {
          scopeHasSpinner = hasVisibleProgressSpinner(scope, userSel);
        }
        if (!scopeHasSpinner) {
          if (isGenerating === false) continue;
          if (scopeFinalized === null) {
            scopeFinalized = isScopeFinalized(scope, actionsSel, errorSel);
          }
          if (scopeFinalized) continue;
        }
      }

      totalRunning += parsed.running;
      if (parsed.total !== undefined) {
        totalAll += parsed.total;
      } else {
        allHaveTotal = false;
      }
      if (!newestSourceEl) {
        newestSourceEl = el;
      }
      break;
    }
  }

  if (!newestSourceEl || totalRunning <= 0) return null;
  return allHaveTotal
    ? { running: totalRunning, total: totalAll, sourceEl: newestSourceEl }
    : { running: totalRunning, sourceEl: newestSourceEl };
}

/** Format the pill label in English, Simplified Chinese, or Traditional Chinese. */
export function formatSubagentPillLabel(info: SubagentRunningInfo, isZh: boolean, isZhHant = false): string {
  if (isZh) {
    const suffix = isZhHant ? "個子代理執行中" : "个子代理运行中";
    if (info.total !== undefined) {
      return `${info.running}/${info.total} ${suffix}`;
    }
    return `${info.running} ${suffix}`;
  }
  if (info.total !== undefined) {
    return `${info.running}/${info.total} subagents running`;
  }
  return info.running === 1 ? "1 subagent running" : `${info.running} subagents running`;
}

export function formatSubagentPillCompactLabel(
  info: SubagentRunningInfo,
  isZh: boolean,
): string {
  const { running, total } = info;
  if (typeof total === "number" && total > 0) {
    return isZh ? `${running}/${total} 子代理` : `${running}/${total} subagents`;
  }
  if (isZh) return `${running} 子代理`;
  return running === 1 ? "1 subagent" : `${running} subagents`;
}

function detectIsZh(): boolean {
  const lang = (document.documentElement?.lang || navigator.language || "").toLowerCase();
  return lang.startsWith("zh");
}

function detectIsZhHant(): boolean {
  const lang = (document.documentElement?.lang || navigator.language || "").toLowerCase();
  return /^zh-(?:tw|hk|mo|hant)/.test(lang);
}

export interface PillMountTarget {
  /** Element to insert the pill wrapper before (inside `input-container`), or null to prepend to `composer`. */
  beforeEl: HTMLElement | null;
  /** Visible rounded composer input box whose left edge the pill should align with. */
  alignRef: HTMLElement;
}

export interface HorizontalRect {
  left: number;
  width: number;
}

const ALIGN_REF_SELECTORS = [
  "input-area-v2 .input-area",
  "input-area-v2 fieldset",
  ".input-area",
  "fieldset",
  "input-area-v2",
  ".text-input-field",
  ".input-area-container",
  "[data-chat-composer-dock] form",
  "form",
] as const;

/**
 * Resolve where to mount the subagent pill wrapper inside `composer` and which
 * inner rounded input box element defines its visible left edge.
 */
export function resolvePillMount(composer: HTMLElement): PillMountTarget {
  const areaContainer = composer.querySelector<HTMLElement>(".input-area-container");
  const inputAreaV2 = composer.querySelector<HTMLElement>("input-area-v2");
  const islandForm = composer.querySelector<HTMLElement>("form");
  let beforeEl = areaContainer ?? inputAreaV2 ?? islandForm ?? null;
  if (composer.matches?.("[data-chat-composer-dock]")) {
    while (beforeEl && beforeEl.parentElement && beforeEl.parentElement !== composer) {
      beforeEl = beforeEl.parentElement;
    }
  }
  while (beforeEl?.previousElementSibling?.classList?.contains?.("ggpp-q-slot")) {
    beforeEl = beforeEl.previousElementSibling as HTMLElement;
  }

  let firstMatch: HTMLElement | null = null;
  for (const sel of ALIGN_REF_SELECTORS) {
    const el = composer.querySelector<HTMLElement>(sel);
    if (!el) continue;
    if (!firstMatch) firstMatch = el;
    if (typeof el.getBoundingClientRect === "function") {
      const rect = el.getBoundingClientRect();
      if (rect && rect.width > 0) {
        return { beforeEl, alignRef: el };
      }
    }
  }

  return { beforeEl, alignRef: firstMatch ?? composer };
}

/**
 * Compute the left padding offset (in px) needed on the full-width pill wrapper
 * so the pill's left edge aligns strictly with the rounded composer input box.
 */
export function computePillAlignOffset(
  wrapRect: HorizontalRect | null | undefined,
  refRect: HorizontalRect | null | undefined,
): number {
  if (!wrapRect || !refRect) return 0;
  if (!Number.isFinite(wrapRect.left) || !Number.isFinite(refRect.left)) return 0;
  if (wrapRect.width <= 0 || refRect.width <= 0) return 0;
  const delta = Math.round(refRect.left - wrapRect.left);
  if (delta <= 0 || delta >= wrapRect.width) return 0;
  return delta;
}

export default definePlugin({
  id: "subagentPill",
  name: "SubagentPill",
  description:
    "Show a pill above the composer for running subagents; click to jump to them.",
  tags: ["Composer", "Notifications"],
  icon: SUBAGENT_BOT_ICON,
  enabledByDefault: true,
  updated: "2026-12-15",
  dependencies: ["gemini"],

  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");

    ctx.css(`
      .ggpp-subagent-pill-wrap {
        display: flex;
        justify-content: flex-start;
        align-items: center;
        width: 100%;
        margin: 0 0 8px;
        padding: 0;
        box-sizing: border-box;
        pointer-events: none;
        position: relative;
        z-index: 2;
      }
      .ggpp-subagent-pill {
        pointer-events: auto;
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding: 6px 14px;
        border-radius: 9999px;
        border: 1px solid var(--gem-sys-color--outline-variant, rgba(128, 128, 128, 0.28));
        background: var(--gem-sys-color--surface-container, var(--ggpp-surface, #f0f4f9));
        color: var(--gem-sys-color--on-surface, var(--ggpp-fg, #1f1f1f));
        font: 500 13px/1.2 var(--ggpp-font, "Google Sans", system-ui, -apple-system, sans-serif);
        cursor: pointer;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
        transition: transform 0.15s ease, box-shadow 0.15s ease, border-color 0.15s ease, background-color 0.15s ease;
      }
      .ggpp-subagent-pill:hover,
      .ggpp-subagent-pill:focus-visible {
        transform: translateY(-1px);
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.18);
        border-color: var(--gem-sys-color--primary, var(--ggpp-accent, #1a73e8));
        outline: none;
      }
      .ggpp-subagent-pill:active {
        transform: translateY(0);
      }
      .ggpp-subagent-pill.ggpp-compact {
        padding: 3px 10px;
        gap: 0;
        font-size: 12px;
      }
      .ggpp-subagent-pill.ggpp-compact .ggpp-subagent-pill-dot,
      .ggpp-subagent-pill.ggpp-compact .ggpp-subagent-pill-icon {
        display: none;
      }
      .ggpp-subagent-pill-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: var(--gem-sys-color--primary, var(--ggpp-accent, #1a73e8));
        flex-shrink: 0;
        animation: ggpp-subagent-pulse 1.4s ease-in-out infinite;
      }
      .ggpp-subagent-pill-icon {
        color: var(--gem-sys-color--primary, var(--ggpp-accent, #1a73e8));
        flex-shrink: 0;
      }
      .ggpp-subagent-pill-text {
        white-space: nowrap;
      }
      @keyframes ggpp-subagent-pulse {
        0%, 100% {
          opacity: 1;
          transform: scale(1);
        }
        50% {
          opacity: 0.35;
          transform: scale(0.72);
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .ggpp-subagent-pill,
        .ggpp-subagent-pill-dot {
          animation: none;
          transition: none;
        }
      }
    `);

    let currentComposer: HTMLElement | null = gemini.composer();
    let activeStatus: ActiveSubagentStatus | null = null;
    let rafId: number | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let lastLabel = "";
    let collapsed = false;

    const dotEl = h("span", { class: "ggpp-subagent-pill-dot", "aria-hidden": "true" });
    const iconEl = icon(SUBAGENT_BOT_ICON, 15, { class: "ggpp-subagent-pill-icon" });
    const textEl = h("span", { class: "ggpp-subagent-pill-text" });

    function applyLabel(status: ActiveSubagentStatus) {
      const zh = detectIsZh();
      const zhHant = zh && detectIsZhHant();
      const label = collapsed
        ? formatSubagentPillCompactLabel(status, zh)
        : formatSubagentPillLabel(status, zh, zhHant);
      buttonEl.classList.toggle("ggpp-compact", collapsed);
      buttonEl.setAttribute("aria-expanded", String(!collapsed));
      if (label !== lastLabel) {
        textEl.textContent = label;
        buttonEl.setAttribute("aria-label", label);
        lastLabel = label;
      }
    }

    const buttonEl = h(
      "button",
      {
        type: "button",
        class: "ggpp-subagent-pill",
        "aria-live": "polite",
        "aria-expanded": "true",
        onClick: (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          collapsed = !collapsed;
          if (activeStatus) applyLabel(activeStatus);
        },
      },
      dotEl,
      iconEl,
      textEl,
    );
    const wrapEl = h("div", { class: "ggpp-subagent-pill-wrap", "data-ggpp-own": "1" }, buttonEl);

    let lastAlignOffset = -1;
    let observedComposer: HTMLElement | null = null;
    let observedAlignRef: HTMLElement | null = null;

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            if (wrapEl.isConnected && currentComposer?.isConnected) {
              syncAlignment(currentComposer);
            }
          })
        : null;

    function clearResizeTargets() {
      resizeObserver?.disconnect();
      observedComposer = null;
      observedAlignRef = null;
    }

    function syncResizeTargets(composer: HTMLElement, alignRef: HTMLElement) {
      if (!resizeObserver) return;
      if (observedComposer === composer && observedAlignRef === alignRef) return;
      resizeObserver.disconnect();
      resizeObserver.observe(composer);
      resizeObserver.observe(wrapEl);
      if (alignRef !== composer && alignRef !== wrapEl) {
        resizeObserver.observe(alignRef);
      }
      observedComposer = composer;
      observedAlignRef = alignRef;
    }

    function syncAlignment(composer: HTMLElement) {
      if (!wrapEl.isConnected) return;
      const { alignRef } = resolvePillMount(composer);
      syncResizeTargets(composer, alignRef);
      if (
        typeof wrapEl.getBoundingClientRect !== "function" ||
        typeof alignRef.getBoundingClientRect !== "function"
      ) {
        return;
      }
      const offset = computePillAlignOffset(
        wrapEl.getBoundingClientRect(),
        alignRef.getBoundingClientRect(),
      );
      if (offset !== lastAlignOffset) {
        lastAlignOffset = offset;
        wrapEl.style.paddingLeft = offset > 0 ? `${offset}px` : "";
      }
    }

    function unmountPill() {
      clearResizeTargets();
      if (wrapEl.isConnected) {
        wrapEl.remove();
      }
      wrapEl.style.paddingLeft = "";
      lastAlignOffset = -1;
      lastLabel = "";
    }

    function ensureMounted(composer: HTMLElement) {
      const { beforeEl } = resolvePillMount(composer);
      if (beforeEl) {
        if (wrapEl.parentElement !== beforeEl.parentElement || wrapEl.nextElementSibling !== beforeEl) {
          beforeEl.before(wrapEl);
        }
      } else if (wrapEl.parentElement !== composer) {
        composer.prepend(wrapEl);
      }
      syncAlignment(composer);
    }

    function refresh() {
      if (ctx.signal.aborted) return;

      const status = findActiveSubagentStatus(document, {
        modelSel: gemini.SEL.modelResponse,
        turnSel: gemini.SEL.conversationTurn,
        userSel: gemini.SEL.userQuery,
        actionsSel: gemini.SEL.responseActions,
        errorSel: gemini.SEL.error,
        hasPromptContent: gemini.hasUserPromptContent,
      });
      activeStatus = status;

      if (!status) {
        unmountPill();
        return;
      }

      const composer = currentComposer?.isConnected ? currentComposer : gemini.composer();
      currentComposer = composer;
      if (!composer || !composer.isConnected) {
        unmountPill();
        return;
      }

      applyLabel(status);
      ensureMounted(composer);
    }

    function scheduleRefresh() {
      if (ctx.signal.aborted) return;
      if (timerId !== null) return;
      timerId = setTimeout(() => {
        timerId = null;
        if (ctx.signal.aborted) return;
        if (document.hidden || typeof requestAnimationFrame !== "function") {
          refresh();
          return;
        }
        if (rafId !== null) return;
        rafId = requestAnimationFrame(() => {
          rafId = null;
          refresh();
        });
      }, 60);
    }

    const turnOrThinkingSel = [
      gemini.SEL.modelResponse,
      gemini.SEL.conversationTurn,
      gemini.SEL.thoughts,
      "[data-testid='chat-turn-thinking']",
      "[data-test-id*='subagent' i]",
      "[data-testid*='subagent' i]",
      "[class*='subagent' i]",
    ]
      .filter(Boolean)
      .join(", ");

    function mutationAddsTurnOrThinking(rec: MutationRecord): boolean {
      if (rec.type !== "childList" || rec.addedNodes.length === 0) return false;
      for (let i = 0; i < rec.addedNodes.length; i++) {
        const node = rec.addedNodes[i];
        if (!(node instanceof Element)) continue;
        if (node.matches(turnOrThinkingSel) || node.querySelector(turnOrThinkingSel)) {
          return true;
        }
      }
      return false;
    }

    const observer = new MutationObserver((records) => {
      let checkedIdle = false;
      let idle = false;
      let lastTarget: Node | null = null;
      let lastSkip = false;
      for (let i = 0; i < records.length; i++) {
        const rec = records[i];
        const target = rec.target;
        if (target !== lastTarget) {
          lastTarget = target;
          if ((target instanceof Node && wrapEl.contains(target)) || isStreamingOrEditorNode(target)) {
            lastSkip = true;
          } else {
            const targetEl = target instanceof Element ? target : target.parentElement;
            lastSkip = Boolean(targetEl?.closest?.(IGNORED_MUTATION_ANCESTOR_SEL));
          }
        }
        if (lastSkip) continue;
        if (!checkedIdle) {
          checkedIdle = true;
          idle = !activeStatus && !gemini.isGenerating();
        }
        if (idle && !mutationAddsTurnOrThinking(rec)) continue;
        scheduleRefresh();
        return;
      }
    });
    const observeTarget = document.body ?? document.documentElement;
    if (observeTarget) {
      observer.observe(observeTarget, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["class", "hidden", "aria-hidden", "data-turn-status", "data-progressive-mode", "role"],
      });
    }

    const stopComposerWatch = gemini.watch(gemini.SEL.composer, (composer) => {
      currentComposer = composer;
      scheduleRefresh();
    });

    const stopResponseWatch = gemini.watch(gemini.SEL.modelResponse, () => {
      scheduleRefresh();
    });

    const onWindowResize = () => {
      if (wrapEl.isConnected && currentComposer?.isConnected) {
        syncAlignment(currentComposer);
      }
    };
    window.addEventListener("resize", onWindowResize);

    ctx.on("gemini:route", () => {
      activeStatus = null;
      collapsed = false;
      unmountPill();
      scheduleRefresh();
    });
    ctx.on("gemini:response-start", scheduleRefresh);
    ctx.on("gemini:response-end", scheduleRefresh);
    ctx.on("gemini:generating", scheduleRefresh);

    ctx.cleanup(() => {
      window.removeEventListener("resize", onWindowResize);
      observer.disconnect();
      stopComposerWatch();
      stopResponseWatch();
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      activeStatus = null;
      unmountPill();
    });

    refresh();
  },
});
