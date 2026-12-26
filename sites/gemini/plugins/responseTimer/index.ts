import { definePlugin } from "../../shims/types";
import { eventElement } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { isMainComposerSendButton, type GeminiApi, type ResponseEvent, type Route } from "../gemini";
import {
  findSidebarRowForConversation,
  hasActiveThinkingOrToolCall,
  normalizeConversationId,
  readIslandTurnTimestampMs,
  responseHasFinalChrome,
  rowShowsGeneratingActivity,
  sameConversationId,
} from "../gemini/generationState";
import { readSidebarConversations } from "../gemini/sidebarSync";
import type { UiApi } from "../ui";

export const TIMER_BADGE_CLASS = "ggpp-response-timer";
const MAX_STORED_DURATIONS = 5000;
const NEW_CONV_BUCKET = "__new__";
export const MAX_RUNNING_AGE_MS = 60 * 60_000;

export interface ThinkingAnchor {
  el: HTMLElement;
  mode: "after" | "inside";
  isThinking: boolean;
}

export const THINKING_BUTTON_SELECTORS = [
  "model-thoughts .thoughts-header-button",
  '[data-test-id="thoughts-header-button"]',
  "[data-testid='spark-thinking-steps-header']",
  "[data-testid='chat-turn-thinking'] button",
  "thinking-overlay .thoughts-header-button",
  "model-thoughts button",
  "thinking-overlay button",
  '[data-test-id*="thought" i] button',
  '[data-test-id*="thinking" i] button',
  '[class*="thoughts-header" i] button',
  '[class*="thought-header" i] button',
  '[class*="thinking-header" i] button',
  '[class*="thinking-toggle" i]',
] as const;

export const THINKING_HEADER_SELECTORS = [
  "thought-header",
  "model-thoughts .thoughts-header",
  "[data-testid='chat-turn-thinking']",
  "[data-testid='spark-thinking-steps']",
  "thinking-overlay .thoughts-header",
  '[class*="thoughts-header" i]',
  '[class*="thought-header" i]',
  '[class*="thinking-header" i]',
] as const;

export const THINKING_LABEL_RE =
  /^(?:thinking|thought|show thinking|hide thinking|finished thinking|思考|正在思考|思考过程|思考過程|思考中|推理|显示思路|隐藏思路|顯示思路|隱藏思路|显示思考|隐藏思考|顯示思考|隱藏思考|已完成思考|完成思考|思考完成)/i;

export const FALLBACK_HEADER_SELECTORS = [
  ".response-header",
  ".model-response-header",
  ".response-container-header",
  "[data-testid='chat-turn-header']",
  "[data-testid='model-response-header']",
] as const;

/** Format an elapsed duration in milliseconds as a compact human-readable string. */
export function formatElapsed(ms: number, showTenths = true): string {
  const clamped = Number.isFinite(ms) && ms > 0 ? ms : 0;

  if (showTenths && clamped < 60_000) {
    const tenths = Math.round(clamped / 100);
    if (tenths < 600) {
      return `${(tenths / 10).toFixed(1)}s`;
    }
    const mins = Math.floor(tenths / 600);
    const secs = Math.floor((tenths % 600) / 10);
    return `${mins}m ${secs}s`;
  }

  const totalSec = Math.floor(clamped / 1000);
  if (totalSec < 60) return `${totalSec}s`;

  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return hrs > 0 ? `${hrs}h ${mins}m ${secs}s` : `${mins}m ${secs}s`;
}

/**
 * Find the best anchor inside a response/turn to place the timer badge directly
 * to the right of Gemini's thinking header (falling back to the response header
 * until the thinking block mounts).
 */
export function findThinkingAnchor(root: ParentNode | null | undefined): ThinkingAnchor | null {
  if (!root || typeof root.querySelector !== "function") return null;

  for (const sel of THINKING_BUTTON_SELECTORS) {
    const el = root.querySelector<HTMLElement>(sel);
    if (el) return { el, mode: "after", isThinking: true };
  }
  for (const sel of THINKING_HEADER_SELECTORS) {
    const el = root.querySelector<HTMLElement>(sel);
    if (el) return { el, mode: "inside", isThinking: true };
  }
  if (typeof root.querySelectorAll === "function") {
    try {
      const anchorExcludeSel =
        "user-query, user-query-content, [data-test-id='user-query'], [data-testid='user-query'], [data-testid='user-prompt-content'], [data-testid='user-prompt-bubble'], message-content, [data-model-response-turn-id], .markdown, .model-response-text, pre, code, blockquote, message-actions, [data-testid='chat-response-action-bar'], [data-testid='user-turn-actions'], .ggpp-response-timer";
      const iconNoiseSel =
        "mat-icon, gem-icon, svg, style, [aria-hidden='true'], [style*='font-variation-settings'], .google-symbols, .lumi-symbols, .material-icons, .material-symbols-outlined, .material-symbols-rounded";
      for (const el of root.querySelectorAll<HTMLElement>("button, [role='button']")) {
        if (el.closest?.(anchorExcludeSel)) continue;
        let rawText = el.textContent ?? "";
        if (typeof el.cloneNode === "function" && el.querySelector?.(iconNoiseSel)) {
          const clone = el.cloneNode(true) as HTMLElement;
          clone.querySelectorAll?.(iconNoiseSel).forEach((n) => n.remove());
          rawText = clone.textContent ?? "";
        }
        const text = rawText.replace(/\s+/g, " ").trim();
        if (text && text.length <= 80 && THINKING_LABEL_RE.test(text)) {
          return { el, mode: "after", isThinking: true };
        }
      }
    } catch {
      /* ignore test mocks without selector support */
    }
  }
  for (const sel of FALLBACK_HEADER_SELECTORS) {
    const el = root.querySelector<HTMLElement>(sel);
    if (el) return { el, mode: "inside", isThinking: false };
  }
  return null;
}

/** Place `badge` relative to `anchor` without redundant DOM moves. */
export function placeTimerBadge(anchor: ThinkingAnchor, badge: HTMLElement): boolean {
  if (!anchor?.el || !badge) return false;

  if (anchor.mode === "after") {
    if (badge.previousElementSibling === anchor.el && badge.parentNode === anchor.el.parentNode) {
      return true;
    }
    if (typeof anchor.el.insertAdjacentElement === "function") {
      anchor.el.insertAdjacentElement("afterend", badge);
      return true;
    }
    if (typeof anchor.el.after === "function") {
      anchor.el.after(badge);
      return true;
    }
    return false;
  }

  if (badge.parentNode === anchor.el && anchor.el.lastElementChild === badge) {
    return true;
  }
  anchor.el.append(badge);
  return true;
}

/**
 * True only when `badge` is still connected and sitting in the exact DOM position
 * required by `anchor` (immediately AFTER `anchor.el` for `mode: "after"`, or as
 * the last child inside `anchor.el` for `mode: "inside"`). Detects Island UI React
 * reconciliations that replace or re-append `[data-testid="spark-thinking-steps-header"]`
 * after an unmanaged `.ggpp-response-timer` sibling, leaving the pill on the left.
 */
export function isTimerBadgeCorrectlyPlaced(
  badge: HTMLElement | null | undefined,
  anchor: ThinkingAnchor | null | undefined,
): boolean {
  if (!badge || !anchor?.el) return false;
  if (badge.isConnected === false || anchor.el.isConnected === false) return false;
  if (anchor.mode === "after") {
    return badge.parentNode === anchor.el.parentNode && badge.previousElementSibling === anchor.el;
  }
  return badge.parentNode === anchor.el && anchor.el.lastElementChild === badge;
}

interface ActiveTimer {
  startAt: number;
  workflowStartAt: number;
  turnSettledElapsedMs: number;
  convKey: string;
  badge: HTMLElement;
  targetRespEl: HTMLElement | null;
  anchoredToThinking: boolean;
  anchor: ThinkingAnchor | null;
  lastRehomeAt: number;
  intervalId: ReturnType<typeof setInterval> | null;
}

export type TimerTimingMode = "turn" | "full";

export function normalizeTimerTimingMode(v: unknown): TimerTimingMode {
  return v === "full" ? "full" : "turn";
}

export function getTimerTimingModeCopy(localeRaw?: string): {
  chipFull: string;
  chipTurn: string;
  menuFull: string;
  menuTurn: string;
  tooltipFull: string;
  tooltipTurn: string;
} {
  const raw = (
    localeRaw ??
    (typeof document !== "undefined" ? document.documentElement?.lang : "") ??
    (typeof navigator !== "undefined" ? navigator.language : "") ??
    "en"
  ).toLowerCase();
  if (raw.startsWith("zh")) {
    if (raw.includes("tw") || raw.includes("hk") || raw.includes("mo") || raw.includes("hant")) {
      return {
        chipFull: "等完全結束",
        chipTurn: "等本次回覆結束",
        menuFull: "等完全結束（含子代理彙整回覆）",
        menuTurn: "等本次回覆結束（本次回覆所用時間，與時間戳對齊）",
        tooltipFull: "計時方式：等完全結束（含子代理及彙整回覆總耗時）。點擊切換",
        tooltipTurn: "計時方式：等本次回覆結束（本次回覆所用時間，與時間戳對齊）。點擊切換",
      };
    }
    return {
      chipFull: "等完全结束",
      chipTurn: "等本次回复结束",
      menuFull: "等完全结束（含子代理汇总回复）",
      menuTurn: "等本次回复结束（本次回复所用时间，与时间戳对齐）",
      tooltipFull: "计时方式：等完全结束（含子代理及汇总回复总耗时）。点击切换",
      tooltipTurn: "计时方式：等本次回复结束（本次回复所用时间，与时间戳对齐）。点击切换",
    };
  }
  return {
    chipFull: "Full finish",
    chipTurn: "This reply",
    menuFull: "Full completion (incl. subagent synthesis)",
    menuTurn: "Current reply elapsed time (aligns with timestamps)",
    tooltipFull: "Timer mode: Full completion (including post-subagent synthesis). Click to switch.",
    tooltipTurn: "Timer mode: Current reply elapsed time (aligns with timestamps). Click to switch.",
  };
}

const REHOME_THROTTLE_MS = 650;

export function isStableTimerId(id: string | null | undefined): boolean {
  if (!id) return false;
  const s = id.trim();
  if (!s) return false;
  if (/(?:^|[-_])(?:r|c|rc)_[0-9a-f]{8,}(?:$|[-_])/i.test(s)) return true;
  if (/^[0-9a-f]{12,}$/i.test(s)) return true;
  if (/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(s)) return true;
  if (/(?:^|[-_])_r_[0-9a-z]+_(?:$|[-_])/i.test(s) || /:r[0-9a-z]+:/i.test(s)) {
    return false;
  }
  if (
    /^(?:user-query|model-response|message-content|conversation-container|turn|cdk|mat|ng|mdc|base-ui|radix|floating-ui|react-aria|headlessui|mui|aria|spark|collapsible|accordion|popover|tooltip|dialog|menu|listbox|tab|panel|chat-turn|latest-turn)(?:[-_]|$)/i.test(
      s,
    )
  ) {
    return false;
  }
  if (/[-_]\d{1,4}$/.test(s)) return false;
  return s.length >= 16 && /^[a-z0-9_-]+$/i.test(s) && /[a-z0-9]{12,}/i.test(s) && /[a-z]/i.test(s) && /\d/.test(s);
}

export function isValidDurationMs(ms: unknown): ms is number {
  return typeof ms === "number" && Number.isFinite(ms) && ms > 0 && ms <= MAX_RUNNING_AGE_MS;
}

export function isValidDurationKey(key: string): boolean {
  if (!key || typeof key !== "string") return false;
  if (key.startsWith("hex:")) {
    const rawHex = key.slice(4).replace(/#\d+$/, "");
    return /^[0-9a-f]{8,}$/i.test(rawHex);
  }
  if (key.startsWith("r:") || key.startsWith("t:")) {
    const rawId = key.slice(2).replace(/#\d+$/, "");
    return isStableTimerId(rawId);
  }
  if (/:(?:m|mh):/.test(key)) return true;
  return isStableTimerId(key.replace(/#\d+$/, ""));
}

export function sanitizePersistedDurations(
  raw: Readonly<Record<string, unknown>>,
): { cleaned: Record<string, number>; purged: boolean } {
  const cleaned: Record<string, number> = {};
  let purged = false;
  for (const [k, v] of Object.entries(raw)) {
    if (isValidDurationKey(k) && isValidDurationMs(v)) {
      cleaned[k] = v;
    } else {
      purged = true;
    }
  }
  return { cleaned, purged };
}

function quickHash(text: string): number {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return h;
}

export default definePlugin({
  id: "responseTimer",
  name: "ResponseTimer",
  description:
    "Show a live elapsed timer to the right of Gemini's thinking header while generating a reply.",
  tags: ["Messages"],
  icon: I.clock,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-12-26",
  dependencies: ["gemini", "ui"],
  settings: {
    timingMode: {
      type: "select",
      label: "Timing mode",
      description:
        "Measure each reply's own elapsed time (aligned with message timestamps) or full multi-step completion including subagent synthesis. Click any timer badge to switch.",
      default: "turn",
      options: [
        { label: "Current reply elapsed time (aligns with timestamps)", value: "turn" },
        { label: "Full completion (incl. subagent synthesis)", value: "full" },
      ],
    },
    keepAfterComplete: {
      type: "boolean",
      label: "Keep elapsed time after completion",
      description:
        "Keep the final elapsed duration visible next to the thinking header once the reply finishes.",
      default: true,
    },
    showTenths: {
      type: "boolean",
      label: "Show tenths of a second",
      description: "Display one decimal place under one minute (e.g. 4.2s instead of 4s).",
      default: true,
    },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const rawUi =
      typeof ctx.tryUse === "function"
        ? ctx.tryUse<UiApi>("ui")
        : (() => {
            try {
              return ctx.use<UiApi>("ui");
            } catch {
              return undefined;
            }
          })();
    const ui = rawUi && typeof rawUi.menu === "function" ? rawUi : undefined;

    ctx.css(`
      .${TIMER_BADGE_CLASS} {
        display: inline-flex;
        align-items: center;
        margin-inline-start: 8px;
        padding: 1px 7px;
        border-radius: 999px;
        font: 500 12px/18px var(--ggpp-font, "Google Sans Text", sans-serif);
        font-variant-numeric: tabular-nums;
        letter-spacing: 0.01em;
        color: var(--gem-sys-color--on-surface-variant, var(--ggpp-fg-2, #9aa0a6));
        background: color-mix(in srgb, currentColor 8%, transparent);
        white-space: nowrap;
        user-select: none;
        pointer-events: auto;
        cursor: pointer;
        vertical-align: middle;
        flex-shrink: 0;
        transition: background 120ms ease, color 120ms ease;
      }
      .${TIMER_BADGE_CLASS}:hover {
        background: color-mix(in srgb, currentColor 16%, transparent);
      }
      .${TIMER_BADGE_CLASS}[data-state="running"] {
        color: var(--gem-sys-color--primary, var(--ggpp-accent, #8ab4f8));
        background: color-mix(in srgb, currentColor 11%, transparent);
      }
      body.ggpp-immersive-open .${TIMER_BADGE_CLASS} { display: none !important; }
      @media (max-width: 840px) {
        :is(model-response, [data-test-id="model-response"], [data-testid="model-response"]) :is(model-thoughts, thinking-overlay, thought-header, .thoughts-header, .response-header, .model-response-header, [data-testid="chat-turn-thinking"], [data-testid="spark-thinking-steps"]):has(> .${TIMER_BADGE_CLASS}) {
          max-width: calc(100% - 18px);
          box-sizing: border-box;
        }
        :is(model-response, [data-test-id="model-response"], [data-testid="model-response"]) :is(button, [role="button"]):has(+ .${TIMER_BADGE_CLASS}) {
          min-width: 0;
          max-width: calc(100% - 68px);
        }
      }
      @media (max-width: 560px) {
        .${TIMER_BADGE_CLASS} {
          margin-inline-start: 6px;
          padding: 1px 6px;
          font-size: 11px;
        }
      }
    `);

    const timingMode = (): TimerTimingMode => normalizeTimerTimingMode(ctx.settings.timingMode);
    const showTenths = () => ctx.settings.showTenths !== false;
    const keepAfterComplete = () => ctx.settings.keepAfterComplete !== false;
    const bucketOf = (cid: string | null | undefined) => normalizeConversationId(cid) || cid || NEW_CONV_BUCKET;
    const isReplyStreamActiveForTurnMode = (): boolean =>
      typeof gemini.isReplyStreaming === "function" ? gemini.isReplyStreaming() : gemini.isGenerating();
    const isWorkflowActiveForFullMode = (): boolean =>
      gemini.isGenerating() || Boolean(gemini.isAwaitingSubagentSynthesis?.());
    const effectiveActiveStart = (timer: ActiveTimer): number =>
      timingMode() === "full" && timer.workflowStartAt > 0
        ? Math.min(timer.startAt, timer.workflowStartAt)
        : timer.startAt;

    let active: ActiveTimer | null = null;
    /** Live start times preserved per conversation across chat switches. */
    const runningByConv = new Map<string, number>();
    /** Overall multi-step subagent workflow start times preserved until workflowComplete. */
    const workflowStartByConv = new Map<string, number>();
    /** Elapsed durations for background chats that finished while viewing another chat. */
    const pendingCompletedByConv = new Map<string, number>();
    /** Most recent completed turn start time per conversation so continuation legs keep the original startAt. */
    const lastFinishedByConv = new Map<
      string,
      {
        startAt: number;
        finishedAt: number;
        respEl: HTMLElement | null;
        modelCount: number;
        userCount: number;
        authoritativeFinal?: boolean;
      }
    >();
    /** Persisted completed per-reply durations keyed by stable response/turn ID (or conversation fallback key). */
    let durations: Record<string, number> = {};
    /** Persisted completed full-workflow durations keyed by stable response/turn ID when full > turn. */
    let fullDurations: Record<string, number> = {};
    /** Keys measured live to final completion in this session (immune to rounded timestamp overwrites). */
    const authoritativeFinalKeys = new Set<string>();
    const knownSidebarIds = new Set<string>();
    const refreshSidebarIds = () => {
      try {
        for (const id of readSidebarConversations(document, gemini.SEL).byId.keys()) knownSidebarIds.add(id);
      } catch {
        /* ignore in test stubs */
      }
    };
    refreshSidebarIds();
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    let lastSendAt = 0;

    const persistDurationsNow = () => {
      if (!ctx.data?.set) return;
      for (const k of Object.keys(durations)) {
        if (!isValidDurationKey(k) || !isValidDurationMs(durations[k])) {
          delete durations[k];
        }
      }
      const keys = Object.keys(durations);
      if (keys.length > MAX_STORED_DURATIONS) {
        for (const k of keys.slice(0, keys.length - MAX_STORED_DURATIONS)) {
          delete durations[k];
        }
      }
      void ctx.data.set("durations", { ...durations });
      for (const fk of Object.keys(fullDurations)) {
        if (!isValidDurationKey(fk) || !isValidDurationMs(fullDurations[fk])) {
          delete fullDurations[fk];
        }
      }
      const fKeys = Object.keys(fullDurations);
      if (fKeys.length > MAX_STORED_DURATIONS) {
        for (const fk of fKeys.slice(0, fKeys.length - MAX_STORED_DURATIONS)) {
          delete fullDurations[fk];
        }
      }
      void ctx.data.set("fullDurations", { ...fullDurations });
    };

    const scheduleSaveDurations = () => {
      if (!ctx.data?.set) return;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(persistDurationsNow, 400);
    };

    if (ctx.data?.get) {
      void Promise.all([
        Promise.resolve(ctx.data.get<Record<string, number>>("durations", {})),
        Promise.resolve(ctx.data.get<Record<string, number>>("fullDurations", {})),
      ])
        .then(([loaded, loadedFull]) => {
          let anyLoaded = false;
          let anyPurged = false;
          if (loaded && typeof loaded === "object") {
            const { cleaned, purged } = sanitizePersistedDurations(loaded);
            durations = { ...cleaned, ...durations };
            for (const k of Object.keys(durations)) {
              if (!isValidDurationKey(k) || !isValidDurationMs(durations[k])) {
                delete durations[k];
              }
            }
            anyLoaded = true;
            if (purged) anyPurged = true;
          }
          if (loadedFull && typeof loadedFull === "object") {
            const { cleaned: cleanedFull, purged: purgedFull } = sanitizePersistedDurations(loadedFull);
            fullDurations = { ...cleanedFull, ...fullDurations };
            for (const fk of Object.keys(fullDurations)) {
              if (!isValidDurationKey(fk) || !isValidDurationMs(fullDurations[fk])) {
                delete fullDurations[fk];
              }
            }
            anyLoaded = true;
            if (purgedFull) anyPurged = true;
          }
          if (anyLoaded) {
            if (anyPurged) persistDurationsNow();
            restoreCompletedBadges();
          }
        })
        .catch(() => {});
    }

    const clearTimerInterval = (timer: ActiveTimer | null = active) => {
      if (timer?.intervalId !== null && timer?.intervalId !== undefined) {
        clearInterval(timer.intervalId);
        timer.intervalId = null;
      }
    };

    const findDoneBadge = (root: ParentNode): HTMLElement | null => {
      try {
        return root.querySelector?.<HTMLElement>(`.${TIMER_BADGE_CLASS}[data-state="done"]`) ?? null;
      } catch {
        return null;
      }
    };

    const pruneDuplicateBadgesInRoot = (root: ParentNode | null | undefined, keepBadge?: HTMLElement | null) => {
      if (!root) return;
      try {
        root.querySelectorAll?.<HTMLElement>(`.${TIMER_BADGE_CLASS}`).forEach((el) => {
          if (el !== keepBadge) el.remove();
        });
      } catch {
        /* ignore in minimal DOM stubs */
      }
    };

    const removeAllDoneBadges = () => {
      try {
        document.querySelectorAll?.<HTMLElement>(`.${TIMER_BADGE_CLASS}[data-state="done"]`).forEach((el) => {
          el.remove();
        });
      } catch {
        /* ignore in minimal DOM stubs */
      }
    };

    const normalizeTimerHex = (raw: string | null | undefined): string | null => {
      if (!raw) return null;
      const s = raw.trim();
      const rMatch = s.match(/(?:^|[^a-z0-9])(?:r|rc)_([0-9a-f]{8,})(?:$|[^0-9a-f])/i);
      if (rMatch) return rMatch[1].toLowerCase();
      if (/^[0-9a-f]{12,}$/i.test(s)) return s.toLowerCase();
      return null;
    };

    const ownIdsCache = new WeakMap<HTMLElement, { sig: string; ids: string[] }>();
    const extractOwnResponseIds = (el: HTMLElement): string[] => {
      const sig = `${el.id || ""}|${el.getAttribute?.("data-model-response-turn-id") || ""}|${el.getAttribute?.("data-response-id") || ""}|${el.getAttribute?.("data-message-id") || ""}|${el.childElementCount ?? 0}`;
      const cached = ownIdsCache.get(el);
      if (cached && cached.sig === sig) return cached.ids;
      const ids: string[] = [];
      const pushId = (raw: string | null | undefined) => {
        if (!raw) return;
        const cleaned = raw.trim().replace(/^(?:message-content-id-|model-response-message-content[-_]?)/, "");
        if (!isStableTimerId(cleaned)) return;
        if (cleaned && !ids.includes(cleaned)) ids.push(cleaned);
      };
      pushId(gemini.responseId?.(el) ?? null);
      pushId(el.getAttribute?.("data-model-response-turn-id"));
      pushId(el.getAttribute?.("data-response-id"));
      pushId(el.getAttribute?.("data-message-id"));
      try {
        const turnEl = el.querySelector?.<HTMLElement>("[data-model-response-turn-id]");
        pushId(turnEl?.getAttribute?.("data-model-response-turn-id"));
        const respAttrEl = el.querySelector?.<HTMLElement>("[data-response-id]");
        pushId(respAttrEl?.getAttribute?.("data-response-id"));
        const msgAttrEl = el.querySelector?.<HTMLElement>("[data-message-id]");
        pushId(msgAttrEl?.getAttribute?.("data-message-id"));
        const mcEl = el.querySelector?.<HTMLElement>("[id^='message-content-id-'], [id^='model-response-message-content']");
        pushId(mcEl?.id);
        pushId(el.id);
      } catch {
        /* ignore mock without selector support */
      }
      ownIdsCache.set(el, { sig, ids });
      return ids;
    };

    const resolveLogicalTurnModels = (
      respEl: HTMLElement | null | undefined,
      precomputedTurnModels?: Map<HTMLElement, HTMLElement[]>,
    ): { models: HTMLElement[]; index: number; multi: boolean } => {
      if (!respEl) return { models: [], index: 0, multi: false };
      const turnEl = respEl.closest?.<HTMLElement>(gemini.SEL.conversationTurn);
      let inTurnModels: HTMLElement[] = [];
      if (turnEl) {
        const pre = precomputedTurnModels?.get(turnEl);
        if (pre) {
          inTurnModels = pre;
        } else if (typeof turnEl.querySelectorAll === "function") {
          inTurnModels = Array.from(turnEl.querySelectorAll<HTMLElement>(gemini.SEL.modelResponse));
          precomputedTurnModels?.set(turnEl, inTurnModels);
        }
      }
      let bestModels = inTurnModels;
      if (typeof gemini.messages === "function") {
        try {
          const msgs = gemini.messages({ includeSynthetic: true });
          const mIdx = msgs.findIndex((m) => m.el === respEl);
          if (mIdx >= 0) {
            const isRealUser = (el: HTMLElement) =>
              typeof gemini.hasUserPromptContent === "function" ? gemini.hasUserPromptContent(el) : true;
            let startIdx = 0;
            for (let i = mIdx - 1; i >= 0; i--) {
              if (msgs[i]?.role === "user" && isRealUser(msgs[i].el)) {
                startIdx = i + 1;
                break;
              }
            }
            const logicalModels: HTMLElement[] = [];
            for (let i = startIdx; i < msgs.length; i++) {
              if (msgs[i]?.role === "user" && isRealUser(msgs[i].el)) break;
              if (msgs[i]?.role === "model") logicalModels.push(msgs[i].el);
            }
            if (logicalModels.length > bestModels.length) {
              bestModels = logicalModels;
            }
          }
        } catch {
          /* ignore test stubs */
        }
      }
      const idx = Math.max(0, bestModels.indexOf(respEl));
      return { models: bestModels, index: idx, multi: bestModels.length > 1 };
    };

    const extractRespStableKeys = (
      respEl: HTMLElement | null | undefined,
      precomputedTurnModels?: Map<HTMLElement, HTMLElement[]>,
    ): string[] => {
      if (!respEl) return [];
      const keys: string[] = [];
      const add = (k: string) => {
        if (k && !keys.includes(k)) keys.push(k);
      };
      const turnEl = respEl.closest?.<HTMLElement>(gemini.SEL.conversationTurn);
      const { models: inTurnModels, index: inTurnIdx, multi: multiInTurn } = resolveLogicalTurnModels(
        respEl,
        precomputedTurnModels,
      );
      const suffix = inTurnIdx > 0 ? `#${inTurnIdx}` : "";

      const rawTurn =
        turnEl?.id ||
        turnEl?.getAttribute?.("data-turn-id") ||
        respEl.getAttribute?.("data-turn-id") ||
        "";
      const turnTrim = isStableTimerId(rawTurn) ? rawTurn.trim() : "";
      const turnHex = turnTrim ? normalizeTimerHex(turnTrim) : null;

      // Prioritize respEl's own response IDs before turnEl-derived keys.
      const ownIds = extractOwnResponseIds(respEl);
      let siblingIdSet: Set<string> | null = null;
      const hasSiblingId = (id: string): boolean => {
        if (!multiInTurn) return false;
        if (!siblingIdSet) {
          siblingIdSet = new Set<string>();
          for (let i = 0; i < inTurnModels.length; i++) {
            const other = inTurnModels[i];
            if (other === respEl) continue;
            const otherIds = extractOwnResponseIds(other);
            for (let j = 0; j < otherIds.length; j++) siblingIdSet.add(otherIds[j]);
          }
          if (inTurnIdx > 0) {
            for (const other of gemini.qa(gemini.SEL.modelResponse)) {
              if (other === respEl) continue;
              for (const oid of extractOwnResponseIds(other)) siblingIdSet.add(oid);
            }
          }
        }
        return siblingIdSet.has(id);
      };
      for (const id of ownIds) {
        const hex = normalizeTimerHex(id);
        const isShared =
          multiInTurn &&
          (hasSiblingId(id) ||
            (!!turnTrim && (id === turnTrim || (!!hex && !!turnHex && hex === turnHex))));
        const idSuffix = isShared ? suffix : "";
        if (hex) add(`hex:${hex}${idSuffix}`);
        add(`r:${id}${idSuffix}`);
      }

      if (turnTrim) {
        if (turnHex) add(`hex:${turnHex}${suffix}`);
        add(`t:${turnTrim}${suffix}`);
      }
      return keys;
    };

    const extractRespFallbackKeys = (
      respEl: HTMLElement | null | undefined,
      convKeyStr: string,
      allResponses?: HTMLElement[],
    ): string[] => {
      if (!respEl || !convKeyStr) return [];
      const list = allResponses ?? gemini.qa(gemini.SEL.modelResponse);
      const idx = list.indexOf(respEl);
      let bodyCandidate = "";
      if (gemini.SEL?.modelText && typeof respEl.querySelector === "function") {
        const mdEl = respEl.querySelector<HTMLElement>(gemini.SEL.modelText);
        if (mdEl) {
          bodyCandidate = gemini.messageText?.(mdEl, "model") ?? mdEl.textContent ?? "";
        }
      } else {
        bodyCandidate = gemini.messageText?.(respEl, "model") ?? respEl.textContent ?? "";
      }
      let rawText = bodyCandidate.replace(/\s+/g, " ").trim().slice(0, 180);
      if (rawText && rawText.length < 48 && THINKING_LABEL_RE.test(rawText)) {
        rawText = "";
      }
      if (!rawText) {
        return [];
      }
      const h = quickHash(rawText);
      if (rawText.length >= 48) {
        return [`${convKeyStr}:m:${h}#${Math.max(0, idx)}`, `${convKeyStr}:mh:${h}`];
      }
      return [`${convKeyStr}:m:${h}#${Math.max(0, idx)}`];
    };

    const recordDurationForElement = (
      hostEl: ParentNode | null | undefined,
      convKeyStr: string,
      elapsedMs: number,
      authoritativeFinal = false,
      fullElapsedMs?: number,
    ) => {
      if (!isValidDurationMs(elapsedMs)) return;
      let respEl: HTMLElement | null = null;
      const asEl = hostEl as HTMLElement | null;
      if (asEl) {
        if (asEl.tagName?.toLowerCase() === "model-response" || asEl.matches?.(gemini.SEL.modelResponse)) respEl = asEl;
        else respEl = asEl.closest?.<HTMLElement>(gemini.SEL.modelResponse) ?? asEl.querySelector?.<HTMLElement>(gemini.SEL.modelResponse) ?? null;
      }
      if (!respEl) {
        const responses = gemini.qa(gemini.SEL.modelResponse);
        respEl = responses[responses.length - 1] ?? null;
      }
      const validFull =
        isValidDurationMs(fullElapsedMs) && fullElapsedMs >= elapsedMs + 500 ? fullElapsedMs : undefined;
      const stables = extractRespStableKeys(respEl);
      const fallbacks = extractRespFallbackKeys(respEl, convKeyStr);
      for (const k of stables) {
        durations[k] = elapsedMs;
        if (validFull !== undefined) fullDurations[k] = validFull;
        if (authoritativeFinal) authoritativeFinalKeys.add(k);
        else authoritativeFinalKeys.delete(k);
      }
      for (const k of fallbacks) {
        durations[k] = elapsedMs;
        if (validFull !== undefined) fullDurations[k] = validFull;
        if (authoritativeFinal) authoritativeFinalKeys.add(k);
        else authoritativeFinalKeys.delete(k);
      }
      if (stables.length || fallbacks.length) scheduleSaveDurations();
    };

    const purgePartialDurationForElement = (respEl: HTMLElement | null, convKeyStr: string) => {
      if (!respEl) return;
      if (respEl.dataset?.ggppDurationMs) {
        delete respEl.dataset.ggppDurationMs;
      }
      const stables = extractRespStableKeys(respEl);
      const fallbacks = extractRespFallbackKeys(respEl, convKeyStr);
      let dirty = false;
      for (const k of [...stables, ...fallbacks]) {
        authoritativeFinalKeys.delete(k);
        if (durations[k] !== undefined) {
          delete durations[k];
          dirty = true;
        }
      }
      if (dirty) scheduleSaveDurations();
    };

    const isStaleBeforeLatestUser = (node: ParentNode): boolean => {
      if (!gemini.SEL.userQuery) return false;
      const users = gemini.qa(gemini.SEL.userQuery);
      let lastUser: HTMLElement | undefined;
      for (let i = users.length - 1; i >= 0; i--) {
        if (typeof gemini.hasUserPromptContent !== "function" || gemini.hasUserPromptContent(users[i])) {
          lastUser = users[i];
          break;
        }
      }
      if (!lastUser || node === lastUser) return false;
      if (typeof (node as Node).contains === "function" && (node as Node).contains(lastUser)) return false;
      if (typeof lastUser.compareDocumentPosition === "function") {
        const pos = lastUser.compareDocumentPosition(node as Node);
        // Reject nodes that precede the latest user query in document order (previous turn).
        if (pos & 2 /* DOCUMENT_POSITION_PRECEDING */) return true;
      }
      return false;
    };

    const candidateRoots = (preferredRoot?: ParentNode | null, allowExistingDone = false): ParentNode[] => {
      const roots: ParentNode[] = [];
      const push = (node: ParentNode | null | undefined) => {
        if (!node || roots.includes(node)) return;
        if (isStaleBeforeLatestUser(node)) return;
        if (!allowExistingDone && findDoneBadge(node)) return;
        roots.push(node);
      };
      const responses = gemini.qa(gemini.SEL.modelResponse);
      const lastResp = responses.length > 0 ? responses[responses.length - 1] : null;
      const turns = gemini.qa(gemini.SEL.conversationTurn);
      const lastTurn = turns.length > 0 ? turns[turns.length - 1] : null;
      let multiModelsInLastTurn = resolveLogicalTurnModels(lastResp).multi;
      if (!multiModelsInLastTurn && lastTurn && typeof lastTurn.querySelectorAll === "function") {
        try {
          multiModelsInLastTurn = lastTurn.querySelectorAll(gemini.SEL.modelResponse).length > 1;
        } catch {
          multiModelsInLastTurn = false;
        }
      }
      // When multiple <model-response> elements share a single conversationTurn (multi-step subagent
      // replies), scope strictly to the newest <model-response> so Reply 2 never reads or steals Reply 1's badge.
      if (multiModelsInLastTurn) {
        if (lastResp) push(lastResp);
        if (preferredRoot && preferredRoot !== lastTurn) push(preferredRoot);
        return roots;
      }
      if (lastTurn) push(lastTurn);
      push(preferredRoot);
      if (lastResp) push(lastResp);
      return roots;
    };

    const attachBadge = (
      timer: ActiveTimer,
      preferredRoot?: ParentNode | null,
      allowReactivate = false,
    ): boolean => {
      const syncTargetResp = (rootNode: ParentNode) => {
        const fromBadge = timer.badge.parentElement?.closest?.<HTMLElement>(gemini.SEL.modelResponse) ?? null;
        if (fromBadge) {
          timer.targetRespEl = fromBadge;
          return;
        }
        const asEl = rootNode as HTMLElement;
        if (asEl?.matches?.(gemini.SEL.modelResponse)) {
          timer.targetRespEl = asEl;
        } else if (typeof asEl?.querySelector === "function") {
          const inner = asEl.querySelector<HTMLElement>(gemini.SEL.modelResponse);
          if (inner) timer.targetRespEl = inner;
        }
      };
      for (const root of candidateRoots(preferredRoot, false)) {
        const anchor = findThinkingAnchor(root);
        if (!anchor) continue;
        if (placeTimerBadge(anchor, timer.badge)) {
          timer.anchoredToThinking = anchor.isThinking;
          timer.anchor = anchor;
          syncTargetResp(root);
          pruneDuplicateBadgesInRoot(root, timer.badge);
          return true;
        }
      }
      if (allowReactivate) {
        for (const root of candidateRoots(preferredRoot, true)) {
          const existingDone = findDoneBadge(root);
          const anchor = findThinkingAnchor(root);
          if (!anchor) continue;
          if (existingDone && existingDone !== timer.badge) {
            existingDone.remove();
          }
          if (placeTimerBadge(anchor, timer.badge)) {
            timer.anchoredToThinking = anchor.isThinking;
            timer.anchor = anchor;
            syncTargetResp(root);
            pruneDuplicateBadgesInRoot(root, timer.badge);
            return true;
          }
        }
      }
      return false;
    };

    let applyTimingModeSwitch: ((nextMode: TimerTimingMode) => void) | null = null;

    const syncBadgeTooltipAndMode = (badge: HTMLElement) => {
      const mode = timingMode();
      const copy = getTimerTimingModeCopy();
      const tip = mode === "full" ? copy.tooltipFull : copy.tooltipTurn;
      badge.dataset.timingMode = mode;
      badge.setAttribute?.("data-ggpp-tooltip", tip);
      badge.setAttribute?.("data-ggpp-tooltip-pos", "above");
      badge.setAttribute?.("aria-label", tip);
      badge.setAttribute?.("role", "button");
      if ("tabIndex" in badge) {
        (badge as HTMLElement).tabIndex = 0;
      }
    };

    const openTimingModeMenu = (anchorEl: HTMLElement) => {
      if (!ui) return;
      const mode = timingMode();
      const copy = getTimerTimingModeCopy();
      ui.menu(anchorEl, [
        {
          label: copy.menuFull,
          checked: mode === "full",
          onClick: () => applyTimingModeSwitch?.("full"),
        },
        {
          label: copy.menuTurn,
          checked: mode === "turn",
          onClick: () => applyTimingModeSwitch?.("turn"),
        },
      ]);
    };

    const bindBadgeEvents = (badge: HTMLElement) => {
      syncBadgeTooltipAndMode(badge);
      if (badge.dataset.ggppTimerBound === "1" || typeof badge.addEventListener !== "function") return;
      badge.dataset.ggppTimerBound = "1";
      const stopPress = (e: Event) => {
        e.stopPropagation();
      };
      badge.addEventListener("pointerdown", stopPress);
      badge.addEventListener("mousedown", stopPress);
      badge.addEventListener("click", (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        openTimingModeMenu(badge);
      });
      badge.addEventListener("keydown", (e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          openTimingModeMenu(badge);
        }
      });
    };

    const createBadgeEl = (
      state: "running" | "done",
      elapsedMs: number,
      turnMs?: number,
      fullMs?: number,
    ): HTMLElement => {
      const badge = document.createElement("span");
      badge.className = TIMER_BADGE_CLASS;
      badge.dataset.state = state;
      if (state === "done") {
        badge.dataset.elapsedMs = String(elapsedMs);
        if (isValidDurationMs(turnMs)) badge.dataset.turnElapsedMs = String(turnMs);
        if (isValidDurationMs(fullMs)) badge.dataset.fullElapsedMs = String(fullMs);
      }
      badge.setAttribute("aria-live", "off");
      bindBadgeEvents(badge);
      badge.textContent = formatElapsed(elapsedMs, showTenths());
      return badge;
    };

    const restoreCompletedBadges = () => {
      if (!keepAfterComplete()) {
        removeAllDoneBadges();
        return;
      }
      const cid = gemini.route().conversationId;
      const cKey = bucketOf(cid);
      const kept = new Set<HTMLElement>();
      if (active?.badge) kept.add(active.badge);
      const pruneUnkept = () => {
        try {
          document.querySelectorAll?.<HTMLElement>(`.${TIMER_BADGE_CLASS}`).forEach((el) => {
            if (!kept.has(el)) el.remove();
          });
        } catch {
          /* ignore in minimal DOM stubs */
        }
      };

      const responses = gemini.qa(gemini.SEL.modelResponse);
      if (responses.length === 0) {
        pruneUnkept();
        return;
      }

      const lastResp = responses[responses.length - 1];

      // Apply any background completion recorded while viewing another chat to the latest response.
      if (!active && !gemini.isGenerating()) {
        const idleUsers = gemini.SEL?.userQuery ? gemini.qa(gemini.SEL.userQuery) : [];
        let idleUserCount = idleUsers.length;
        if (typeof gemini.hasUserPromptContent === "function") {
          idleUserCount = 0;
          for (let ui = 0; ui < idleUsers.length; ui++) {
            if (gemini.hasUserPromptContent(idleUsers[ui])) idleUserCount++;
          }
        }
        lastIdleTurnByConv.set(cKey, {
          userCount: idleUserCount,
          modelCount: responses.length,
          respEl: lastResp,
        });
      }

      if (cid && pendingCompletedByConv.has(cKey) && !gemini.isGenerating() && !isStaleBeforeLatestUser(lastResp)) {
        const pendingMs = pendingCompletedByConv.get(cKey)!;
        pendingCompletedByConv.delete(cKey);
        recordDurationForElement(lastResp, cKey, pendingMs);
      }

      let backfilledAny = false;
      const turnModelsCache = new Map<HTMLElement, HTMLElement[]>();
      for (let i = 0; i < responses.length; i++) {
        const resp = responses[i];
        const turn = resp.closest?.<HTMLElement>(gemini.SEL.conversationTurn) ?? resp;
        const multiInTurn = resolveLogicalTurnModels(resp, turnModelsCache).multi;
        const badgeScope = multiInTurn ? resp : turn;
        const isLast = i === responses.length - 1;

        // Leave the actively generating response's live running badge untouched (and immediately
        // re-attach if React reconciled the thinking header before the next tick, preventing any
        // transient fallback to an earlier partial duration in `durations` or `ggppDurationMs`).
        if (
          active &&
          (resp === active.badge.parentNode ||
            (typeof resp.contains === "function" && resp.contains(active.badge)) ||
            (!multiInTurn &&
              (turn === active.badge.parentNode ||
                (typeof turn.contains === "function" && turn.contains(active.badge)))))
        ) {
          continue;
        }
        if (
          isLast &&
          ((active && active.convKey === cKey && !isStaleBeforeLatestUser(resp)) ||
            (((timingMode() === "full" ? isWorkflowActiveForFullMode() : isReplyStreamActiveForTurnMode()) ||
              generatingStopDebounce !== undefined) &&
              runningByConv.has(cKey) &&
              !isStaleBeforeLatestUser(resp)))
        ) {
          if (active && active.convKey === cKey) {
            if (needsBadgeRehome(active)) {
              attachBadge(active, badgeScope, true);
            }
            kept.add(active.badge);
            pruneDuplicateBadgesInRoot(badgeScope, active.badge);
          }
          continue;
        }

        const stables = extractRespStableKeys(resp, turnModelsCache);
        let fallbacksCache: string[] | null = null;
        const getFallbacks = () => (fallbacksCache ??= extractRespFallbackKeys(resp, cKey, responses));
        const lookupStoredFullMs = (): number | undefined => {
          for (const fk of stables) {
            if (isValidDurationMs(fullDurations[fk])) return fullDurations[fk];
          }
          for (const fk of getFallbacks()) {
            if (isValidDurationMs(fullDurations[fk])) return fullDurations[fk];
          }
          return undefined;
        };
        const hasAuthoritativeFinal = stables.some((k) => authoritativeFinalKeys.has(k)) ||
          (stables.length === 0 && getFallbacks().some((k) => authoritativeFinalKeys.has(k)));
        const tsDurRaw = Number(resp.dataset?.ggppDurationMs);
        const tsDur = Number.isFinite(tsDurRaw) && tsDurRaw > 0 && tsDurRaw <= MAX_RUNNING_AGE_MS ? tsDurRaw : undefined;
        const existing = multiInTurn ? findDoneBadge(resp) : (findDoneBadge(turn) ?? findDoneBadge(resp));
        if (existing) {
          bindBadgeEvents(existing);
          const rawTurnMs = Number(existing.dataset.turnElapsedMs);
          let turnMs = isValidDurationMs(rawTurnMs) ? rawTurnMs : Number(existing.dataset.elapsedMs);
          const rawFullMs = Number(existing.dataset.fullElapsedMs);
          const fullMs = isValidDurationMs(rawFullMs) ? rawFullMs : lookupStoredFullMs();
          if (isValidDurationMs(fullMs)) existing.dataset.fullElapsedMs = String(fullMs);
          if (
            tsDur !== undefined &&
            (!isValidDurationMs(turnMs) ||
              (!hasAuthoritativeFinal &&
                timingMode() === "full" &&
                stables.length > 0 &&
                tsDur - turnMs > 65_000 &&
                tsDur <= 15 * 60_000 &&
                tsDur <= turnMs * 6))
          ) {
            turnMs = tsDur;
            for (const k of [...stables, ...getFallbacks()]) {
              durations[k] = tsDur;
              backfilledAny = true;
            }
          } else if (!isValidDurationMs(turnMs)) {
            for (const k of [...stables, ...getFallbacks()]) {
              if (durations[k] !== undefined && !isValidDurationMs(durations[k])) {
                delete durations[k];
                backfilledAny = true;
              }
            }
            existing.remove();
            continue;
          } else {
            for (const k of stables) {
              if (durations[k] === undefined) {
                durations[k] = turnMs;
                backfilledAny = true;
              }
            }
          }
          existing.dataset.turnElapsedMs = String(turnMs);
          const displayMs = timingMode() === "full" && isValidDurationMs(fullMs) ? fullMs : turnMs;
          existing.dataset.elapsedMs = String(displayMs);
          existing.textContent = formatElapsed(displayMs, showTenths());
          kept.add(existing);
          const anchor = multiInTurn ? findThinkingAnchor(resp) : (findThinkingAnchor(turn) ?? findThinkingAnchor(resp));
          if (anchor) {
            placeTimerBadge(anchor, existing);
            pruneDuplicateBadgesInRoot(badgeScope, existing);
          }
          continue;
        }

        let elapsedMs: number | undefined;
        for (const k of stables) {
          const v = durations[k];
          if (v !== undefined) {
            if (isValidDurationMs(v)) {
              elapsedMs = v;
              break;
            }
            delete durations[k];
            backfilledAny = true;
          }
        }
        if (elapsedMs === undefined) {
          for (const k of getFallbacks()) {
            const v = durations[k];
            if (v !== undefined) {
              if (isValidDurationMs(v)) {
                elapsedMs = v;
                break;
              }
              delete durations[k];
              backfilledAny = true;
            }
          }
        }
        if (
          tsDur !== undefined &&
          (elapsedMs === undefined ||
            (!hasAuthoritativeFinal &&
              timingMode() === "full" &&
              stables.length > 0 &&
              tsDur - elapsedMs > 65_000 &&
              tsDur <= 15 * 60_000 &&
              tsDur <= elapsedMs * 6))
        ) {
          elapsedMs = tsDur;
          for (const k of [...stables, ...getFallbacks()]) {
            durations[k] = tsDur;
            backfilledAny = true;
          }
        }
        if (!isValidDurationMs(elapsedMs)) continue;

        for (const k of stables) {
          if (durations[k] === undefined) {
            durations[k] = elapsedMs;
            backfilledAny = true;
          }
        }

        const anchor = multiInTurn ? findThinkingAnchor(resp) : (findThinkingAnchor(turn) ?? findThinkingAnchor(resp));
        if (!anchor) continue;
        const storedFullMs = lookupStoredFullMs();
        const displayMs = timingMode() === "full" && isValidDurationMs(storedFullMs) ? storedFullMs : elapsedMs;
        const badge = createBadgeEl("done", displayMs, elapsedMs, storedFullMs);
        placeTimerBadge(anchor, badge);
        pruneDuplicateBadgesInRoot(badgeScope, badge);
        kept.add(badge);
      }

      pruneUnkept();
      if (backfilledAny) scheduleSaveDurations();
    };

    /** Pause the DOM interval when switching away without losing the conversation's running `startAt`. */
    const detachActiveView = () => {
      if (!active) return;
      clearTimerInterval(active);
      active.badge.remove();
      active = null;
    };

    const needsBadgeRehome = (timer: ActiveTimer): boolean => {
      if (!timer.badge.isConnected || !timer.anchoredToThinking || !timer.anchor) return true;
      // Upgrade container-attached badges (e.g. [data-testid="spark-thinking-steps"] before
      // spark-thinking-steps-header mounts) as soon as the header button appears.
      if (timer.anchor.mode !== "after") return true;
      return !isTimerBadgeCorrectlyPlaced(timer.badge, timer.anchor);
    };

    const maybeRehomeActive = (now: number) => {
      if (!active) return;
      const urgentDetachOrMisplace =
        !active.badge.isConnected ||
        (active.anchor !== null && !isTimerBadgeCorrectlyPlaced(active.badge, active.anchor));
      if (!urgentDetachOrMisplace && now - active.lastRehomeAt < REHOME_THROTTLE_MS) return;
      active.lastRehomeAt = now;
      if (urgentDetachOrMisplace || needsBadgeRehome(active)) {
        attachBadge(active, null, true);
      }
    };

    const tick = () => {
      if (!active) return;
      const currentKey = bucketOf(gemini.route().conversationId);
      if (currentKey !== active.convKey) {
        detachActiveView();
        return;
      }
      const now = Date.now();
      const text = formatElapsed(now - effectiveActiveStart(active), showTenths());
      if (active.badge.textContent !== text) {
        active.badge.textContent = text;
      }
      maybeRehomeActive(now);
    };

    const startInterval = () => {
      if (!active || active.intervalId !== null || document.hidden) return;
      const stepMs = showTenths() ? 100 : 1000;
      active.intervalId = setInterval(tick, stepMs);
    };

    const lastIdleTurnByConv = new Map<
      string,
      { userCount: number; modelCount: number; respEl: HTMLElement | null }
    >();

    const startTimer = (ev?: ResponseEvent & { forceFullHold?: boolean }) => {
      const now = Date.now();
      const currentKey = bucketOf(gemini.route().conversationId);
      const mode = timingMode();
      if (
        mode === "turn" &&
        !ev?.forceFullHold &&
        typeof gemini.isReplyStreaming === "function" &&
        !gemini.isReplyStreaming()
      ) {
        return;
      }
      const hadRecentSend = lastSendAt > 0 && now - lastSendAt <= 4000;
      if (hadRecentSend) {
        lastFinishedByConv.delete(currentKey);
        workflowStartByConv.delete(currentKey);
      }

      // Determine whether an existing done badge in the current turn should be reactivated
      // (e.g. a multi-step MCP/connector tool call resumed after a brief Stop-button gap).
      let reactivatedElapsed = 0;
      if (!hadRecentSend) {
        for (const root of candidateRoots(null, true)) {
          const done = findDoneBadge(root);
          if (done) {
            const ms = Number(done.dataset.turnElapsedMs ?? done.dataset.elapsedMs);
            if (Number.isFinite(ms) && ms > 0 && ms <= MAX_RUNNING_AGE_MS) {
              reactivatedElapsed = ms;
              break;
            }
          }
        }
      }

      const lastFinished = !hadRecentSend ? lastFinishedByConv.get(currentKey) : undefined;
      const countContentfulUsers = (): number => {
        if (!gemini.SEL?.userQuery) return 0;
        const users = gemini.qa(gemini.SEL.userQuery);
        if (typeof gemini.hasUserPromptContent !== "function") return users.length;
        let n = 0;
        for (let i = 0; i < users.length; i++) {
          if (gemini.hasUserPromptContent(users[i])) n++;
        }
        return n;
      };
      const currentResponses = gemini.qa(gemini.SEL.modelResponse);
      const latestResp = currentResponses[currentResponses.length - 1] ?? null;
      const curUserCount = countContentfulUsers();
      const replacedInPlaceForSameTurn =
        !!lastFinished &&
        now - lastFinished.finishedAt <= 30_000 &&
        currentResponses.length === lastFinished.modelCount &&
        curUserCount <= lastFinished.userCount &&
        lastFinished.respEl !== null &&
        lastFinished.respEl.isConnected === false;
      const mountedNewResponse =
        !!lastFinished &&
        !replacedInPlaceForSameTurn &&
        (currentResponses.length > lastFinished.modelCount ||
          curUserCount > lastFinished.userCount ||
          (latestResp !== null && lastFinished.respEl !== null && latestResp !== lastFinished.respEl));

      const lastIdle = !hadRecentSend ? lastIdleTurnByConv.get(currentKey) : undefined;
      const mountedNewSinceIdle =
        !ev?.resumed &&
        !!lastIdle &&
        (curUserCount > lastIdle.userCount ||
          currentResponses.length > lastIdle.modelCount ||
          (latestResp !== null &&
            lastIdle.respEl !== null &&
            latestResp !== lastIdle.respEl &&
            lastIdle.respEl.isConnected !== false));
      const latestTurnTsMs = readIslandTurnTimestampMs(latestResp);
      const isOlderThanCurrentTurnFiber = (candidateTs: number | undefined): boolean =>
        typeof candidateTs === "number" &&
        typeof latestTurnTsMs === "number" &&
        latestTurnTsMs > 0 &&
        latestTurnTsMs - candidateTs > 15_000;

      const explicitTurnStart =
        typeof ev?.turnStartedAt === "number" &&
        ev.turnStartedAt > 0 &&
        now >= ev.turnStartedAt - 5_000 &&
        now - ev.turnStartedAt <= MAX_RUNNING_AGE_MS
          ? ev.turnStartedAt
          : undefined;
      const explicitWorkflowStart =
        typeof ev?.workflowStartedAt === "number" &&
        ev.workflowStartedAt > 0 &&
        now >= ev.workflowStartedAt - 5_000 &&
        now - ev.workflowStartedAt <= MAX_RUNNING_AGE_MS
          ? ev.workflowStartedAt
          : undefined;

      let startAt: number;
      const rawPreserved = runningByConv.get(currentKey);
      const preserved =
        rawPreserved !== undefined &&
        now >= rawPreserved - 5_000 &&
        now - rawPreserved <= MAX_RUNNING_AGE_MS &&
        !isOlderThanCurrentTurnFiber(rawPreserved) &&
        !mountedNewSinceIdle &&
        !(mountedNewResponse && lastFinished && rawPreserved <= lastFinished.finishedAt)
          ? rawPreserved
          : undefined;
      if (rawPreserved !== undefined && preserved === undefined) {
        runningByConv.delete(currentKey);
      }
      const evStartForTurn = explicitTurnStart ?? ev?.startedAt;
      const validResumedStart =
        ev?.resumed &&
        typeof evStartForTurn === "number" &&
        evStartForTurn > 0 &&
        now >= evStartForTurn - 5_000 &&
        now - evStartForTurn <= MAX_RUNNING_AGE_MS &&
        !isOlderThanCurrentTurnFiber(evStartForTurn) &&
        !(mode === "turn" && mountedNewResponse && lastFinished && evStartForTurn <= lastFinished.finishedAt)
          ? evStartForTurn
          : undefined;
      if (!hadRecentSend && preserved !== undefined) {
        startAt = preserved;
      } else if (!hadRecentSend && explicitTurnStart !== undefined && mountedNewResponse) {
        startAt = explicitTurnStart;
      } else if (!hadRecentSend && validResumedStart !== undefined) {
        startAt = validResumedStart;
      } else if (
        !hadRecentSend &&
        !mountedNewResponse &&
        !mountedNewSinceIdle &&
        lastFinished &&
        now - lastFinished.finishedAt <= 600_000 &&
        lastFinished.startAt > 0 &&
        !isOlderThanCurrentTurnFiber(lastFinished.startAt) &&
        (mode === "full" || replacedInPlaceForSameTurn || !lastFinished.authoritativeFinal)
      ) {
        startAt = lastFinished.startAt;
      } else if (!hadRecentSend && reactivatedElapsed > 0 && (!mountedNewResponse || mode === "full")) {
        startAt = now - reactivatedElapsed;
      } else if (
        typeof evStartForTurn === "number" &&
        evStartForTurn > 0 &&
        now >= evStartForTurn - 5_000 &&
        now - evStartForTurn <= 600_000 &&
        !isOlderThanCurrentTurnFiber(evStartForTurn) &&
        !hadRecentSend &&
        !(mode === "turn" && mountedNewResponse && lastFinished && evStartForTurn <= lastFinished.finishedAt)
      ) {
        startAt = evStartForTurn;
      } else {
        startAt = now;
      }

      const prevWfStart = !hadRecentSend ? workflowStartByConv.get(currentKey) : undefined;
      const validPrevWf =
        prevWfStart !== undefined &&
        now >= prevWfStart - 5_000 &&
        now - prevWfStart <= MAX_RUNNING_AGE_MS &&
        !isOlderThanCurrentTurnFiber(prevWfStart) &&
        !mountedNewSinceIdle
          ? prevWfStart
          : undefined;
      const workflowStartAt = Math.min(
        startAt,
        validPrevWf ?? explicitWorkflowStart ?? startAt,
      );
      workflowStartByConv.set(currentKey, workflowStartAt);

      if (hadRecentSend) lastSendAt = 0;
      runningByConv.set(currentKey, startAt);
      pendingCompletedByConv.delete(currentKey);
      if (latestResp && !isStaleBeforeLatestUser(latestResp) && (!mountedNewResponse || !findDoneBadge(latestResp))) {
        purgePartialDurationForElement(latestResp, currentKey);
      }

      if (active) detachActiveView();

      const dispStart = mode === "full" ? workflowStartAt : startAt;
      const badge = createBadgeEl("running", Math.max(0, now - dispStart));

      active = {
        startAt,
        workflowStartAt,
        turnSettledElapsedMs: 0,
        convKey: currentKey,
        badge,
        targetRespEl: (ev?.responseEl?.isConnected ? ev.responseEl : null) ?? latestResp,
        anchoredToThinking: false,
        anchor: null,
        lastRehomeAt: now,
        intervalId: null,
      };

      const allowReactivate =
        !mountedNewResponse && (reactivatedElapsed > 0 || preserved !== undefined || !!ev?.resumed);
      attachBadge(active, null, allowReactivate);
      startInterval();
    };

    const findSidebarRow = (id: string | null | undefined): Element | null => {
      if (!id || typeof gemini.qa !== "function" || !gemini.SEL?.conversationRow) return null;
      return findSidebarRowForConversation(gemini.qa(gemini.SEL.conversationRow), id, gemini.SEL.conversationLink);
    };

    const finishTimer = (ev?: ResponseEvent & { replyTurnOnly?: boolean }) => {
      const currentKey = bucketOf(gemini.route().conversationId);
      const evKey = ev?.conversationId ? bucketOf(ev.conversationId) : currentKey;
      const mode = timingMode();
      const holdingForFullWorkflow =
        mode === "full" &&
        !ev?.error &&
        !ev?.interrupted &&
        evKey === currentKey &&
        (ev?.workflowComplete === false || isWorkflowActiveForFullMode());

      if (holdingForFullWorkflow) {
        if (active && ev?.replyTurnOnly && active.turnSettledElapsedMs <= 0 && active.startAt > 0) {
          const legMs = Math.max(0, Date.now() - active.startAt);
          if (isValidDurationMs(legMs)) {
            active.turnSettledElapsedMs = legMs;
            const legHost =
              (ev?.responseEl?.isConnected ? ev.responseEl : null) ??
              (active.targetRespEl?.isConnected ? active.targetRespEl : null) ??
              active.badge.parentElement ??
              null;
            recordDurationForElement(legHost, active.convKey, legMs, true);
          }
        }
        if (!active) {
          const wfStart = workflowStartByConv.get(currentKey) ?? runningByConv.get(currentKey) ?? ev?.workflowStartedAt ?? ev?.startedAt;
          startTimer({
            conversationId: ev?.conversationId ?? gemini.route().conversationId,
            title: ev?.title ?? "",
            hidden: document.hidden,
            startedAt: wfStart,
            workflowStartedAt: wfStart,
            resumed: true,
            forceFullHold: true,
          });
        }
        return;
      }

      if (
        !ev?.replyTurnOnly &&
        !ev?.error &&
        !ev?.interrupted &&
        evKey === currentKey &&
        isReplyStreamActiveForTurnMode()
      ) {
        if (!active) {
          startTimer({
            conversationId: ev?.conversationId ?? gemini.route().conversationId,
            title: ev?.title ?? "",
            hidden: document.hidden,
            startedAt: runningByConv.get(currentKey) ?? ev?.turnStartedAt ?? ev?.startedAt,
            turnStartedAt: runningByConv.get(currentKey) ?? ev?.turnStartedAt,
            workflowStartedAt: workflowStartByConv.get(currentKey) ?? ev?.workflowStartedAt,
            resumed: true,
          });
        }
        return;
      }

      const savedTurnStart = runningByConv.get(evKey) ?? runningByConv.get(currentKey);
      const savedWfStart = workflowStartByConv.get(evKey) ?? workflowStartByConv.get(currentKey);
      runningByConv.delete(evKey);
      if (evKey === currentKey) runningByConv.delete(currentKey);
      if (ev?.workflowComplete !== false || ev?.error || ev?.interrupted) {
        workflowStartByConv.delete(evKey);
        if (evKey === currentKey) workflowStartByConv.delete(currentKey);
      }

      if (!active) {
        const bgDur =
          mode === "full" && isValidDurationMs(ev?.workflowDuration)
            ? ev!.workflowDuration
            : isValidDurationMs(ev?.turnDuration)
              ? ev!.turnDuration
              : ev?.duration;
        if (ev?.conversationId && isValidDurationMs(bgDur)) {
          pendingCompletedByConv.set(bucketOf(ev.conversationId), bgDur);
        }
        return;
      }
      const cur = active;
      clearTimerInterval(cur);
      active = null;

      if (currentKey !== cur.convKey) {
        cur.badge.remove();
        return;
      }

      const nowFinish = Date.now();
      const effectiveTurnStart = cur.startAt > 0 ? cur.startAt : (savedTurnStart ?? 0);
      const rawEvTurnDur =
        typeof ev?.turnDuration === "number" && isValidDurationMs(ev.turnDuration) ? ev.turnDuration : ev?.duration;
      const wallTurnElapsedMs =
        cur.turnSettledElapsedMs > 0 && !isReplyStreamActiveForTurnMode()
          ? cur.turnSettledElapsedMs
          : Math.max(
              0,
              Number.isFinite(rawEvTurnDur) && effectiveTurnStart <= 0
                ? Number(rawEvTurnDur)
                : nowFinish - effectiveTurnStart,
            );
      const turnElapsedMs =
        ev?.clampedStall &&
        typeof rawEvTurnDur === "number" &&
        isValidDurationMs(rawEvTurnDur) &&
        rawEvTurnDur < wallTurnElapsedMs
          ? rawEvTurnDur
          : wallTurnElapsedMs;

      const effectiveWfStart =
        cur.workflowStartAt > 0
          ? Math.min(effectiveTurnStart > 0 ? effectiveTurnStart : cur.workflowStartAt, cur.workflowStartAt)
          : (savedWfStart ?? effectiveTurnStart);
      const rawFullElapsedMs =
        isValidDurationMs(ev?.workflowDuration) && effectiveWfStart <= 0
          ? ev!.workflowDuration!
          : effectiveWfStart > 0
            ? Math.max(turnElapsedMs, nowFinish - effectiveWfStart)
            : turnElapsedMs;
      const fullElapsedMs =
        isValidDurationMs(rawFullElapsedMs) && rawFullElapsedMs >= turnElapsedMs + 500
          ? rawFullElapsedMs
          : undefined;
      const displayElapsedMs = mode === "full" && fullElapsedMs !== undefined ? fullElapsedMs : turnElapsedMs;

      if (!Number.isFinite(displayElapsedMs) || displayElapsedMs > MAX_RUNNING_AGE_MS || !Number.isFinite(turnElapsedMs) || turnElapsedMs > MAX_RUNNING_AGE_MS) {
        cur.badge.remove();
        return;
      }

      if (needsBadgeRehome(cur)) {
        attachBadge(cur, null, true);
      }

      const responsesAtFinish = gemini.qa(gemini.SEL.modelResponse);
      const finishedRespEl =
        (ev?.responseEl?.isConnected ? ev.responseEl : null) ??
        cur.badge.parentElement?.closest?.<HTMLElement>(gemini.SEL.modelResponse) ??
        (cur.targetRespEl?.isConnected ? cur.targetRespEl : null) ??
        responsesAtFinish[responsesAtFinish.length - 1] ??
        null;
      let isAuthoritativeFinal = Boolean(effectiveTurnStart > 0 && (ev?.error || ev?.interrupted || ev?.replyTurnOnly));
      if (effectiveTurnStart > 0) {
        const turnStatus = (finishedRespEl?.getAttribute?.("data-turn-status") ?? "").trim().toLowerCase();
        if (
          finishedRespEl &&
          (turnStatus === "settled" ||
            responseHasFinalChrome(
              finishedRespEl,
              gemini.SEL?.responseActions ?? "message-actions",
              gemini.SEL?.error ?? ".error-message",
              gemini.SEL?.conversationTurn,
            ))
        ) {
          isAuthoritativeFinal = true;
        }
        const usersAtFinish = gemini.SEL?.userQuery ? gemini.qa(gemini.SEL.userQuery) : [];
        let userCountAtFinish = usersAtFinish.length;
        if (typeof gemini.hasUserPromptContent === "function") {
          userCountAtFinish = 0;
          for (let i = 0; i < usersAtFinish.length; i++) {
            if (gemini.hasUserPromptContent(usersAtFinish[i])) userCountAtFinish++;
          }
        }
        lastFinishedByConv.set(cur.convKey, {
          startAt: effectiveTurnStart,
          finishedAt: nowFinish,
          respEl: finishedRespEl,
          modelCount: responsesAtFinish.length,
          userCount: userCountAtFinish,
          authoritativeFinal: isAuthoritativeFinal,
        });
        lastIdleTurnByConv.set(cur.convKey, {
          userCount: userCountAtFinish,
          modelCount: responsesAtFinish.length,
          respEl: finishedRespEl,
        });
      }
      recordDurationForElement(
        finishedRespEl ?? cur.badge.parentElement ?? null,
        cur.convKey,
        turnElapsedMs,
        isAuthoritativeFinal,
        fullElapsedMs,
      );

      if (!keepAfterComplete()) {
        cur.badge.remove();
        removeAllDoneBadges();
        return;
      }

      cur.badge.dataset.state = "done";
      cur.badge.dataset.turnElapsedMs = String(turnElapsedMs);
      if (fullElapsedMs !== undefined) cur.badge.dataset.fullElapsedMs = String(fullElapsedMs);
      cur.badge.dataset.elapsedMs = String(displayElapsedMs);
      syncBadgeTooltipAndMode(cur.badge);
      cur.badge.textContent = formatElapsed(displayElapsedMs, showTenths());
    };

    const onVisibilityChange = () => {
      if (!active) return;
      if (document.hidden) {
        clearTimerInterval(active);
      } else {
        tick();
        startInterval();
      }
    };

    const markSendStart = () => {
      lastSendAt = Date.now();
      const bKey = bucketOf(gemini.route().conversationId);
      runningByConv.delete(bKey);
      workflowStartByConv.delete(bKey);
      lastFinishedByConv.delete(bKey);
    };

    document.addEventListener("visibilitychange", onVisibilityChange, { signal: ctx.signal });
    document.addEventListener(
      "keydown",
      (e: KeyboardEvent) => {
        if (
          e.key === "Enter" &&
          !e.shiftKey &&
          !e.altKey &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.isComposing &&
          e.keyCode !== 229
        ) {
          const ed = typeof gemini.editor === "function" ? gemini.editor() : null;
          if (!ed || !e.target || ed.contains(e.target as Node)) markSendStart();
        }
      },
      { capture: true, signal: ctx.signal },
    );
    document.addEventListener(
      "click",
      (e: MouseEvent) => {
        const t = eventElement(e.target);
        const btn = t?.closest?.<HTMLElement>(
          `${gemini.SEL.sendButton}, [data-test-id='send-button-container'] button, [data-testid='send-button-container'] button, button.send-button, button[aria-label*='Send' i], button[aria-label*='Steer' i], button[aria-label*='发送'], button[aria-label*='傳送'], button[aria-label*='提交'], button[aria-label*='引导'], button[aria-label*='引導']`,
        );
        if (btn && !btn.className?.toString().includes("ggpp-") && isMainComposerSendButton(btn)) {
          markSendStart();
          return;
        }
        const actionBtn = t?.closest?.<HTMLElement>(
          "button[aria-label*='Regenerate' i], button[aria-label*='Redo' i], button[aria-label*='Retry' i], button[aria-label*='重新生成'], button[aria-label*='重新產生'], button[aria-label*='重试'], button[aria-label*='重試'], [data-testid*='regenerate' i], [data-test-id*='regenerate' i], [data-testid*='retry' i], [data-test-id*='retry' i], [data-testid*='edit' i] button[type='submit'], button[data-testid*='update-prompt' i], button[data-test-id*='update-prompt' i]",
        );
        if (actionBtn && !actionBtn.className?.toString().includes("ggpp-")) {
          markSendStart();
        }
      },
      { capture: true, signal: ctx.signal },
    );
    ctx.on("gemini:send", markSendStart);

    let restoreMicroQueued = false;
    let delayedRestoreQueued = false;
    const scheduleCoalescedRestore = (withDelayedFollowUp = false) => {
      if (!restoreMicroQueued) {
        restoreMicroQueued = true;
        queueMicrotask(() => {
          restoreMicroQueued = false;
          if (ctx.signal?.aborted) return;
          restoreCompletedBadges();
        });
      }
      if (withDelayedFollowUp && !delayedRestoreQueued && typeof ctx.setTimeout === "function") {
        delayedRestoreQueued = true;
        ctx.setTimeout(() => {
          delayedRestoreQueued = false;
          restoreCompletedBadges();
        }, 140);
      }
    };

    ctx.on("ggpp:response-duration", (payload?: { el?: HTMLElement }) => {
      if (!payload?.el) {
        restoreCompletedBadges();
        return;
      }
      scheduleCoalescedRestore(false);
    });
    let generatingStopDebounce: ReturnType<typeof setTimeout> | undefined;
    ctx.cleanup(() => clearTimeout(generatingStopDebounce));
    const isStillVisiblyRunning = (): boolean => {
      if (timingMode() === "full" ? isWorkflowActiveForFullMode() : isReplyStreamActiveForTurnMode()) return true;
      try {
        if (gemini.SEL?.stop) {
          for (const s of gemini.qa(gemini.SEL.stop)) {
            const r = s.getBoundingClientRect?.();
            if (r && r.width > 0 && r.height > 0) return true;
          }
        }
        if (
          typeof document !== "undefined" &&
          hasActiveThinkingOrToolCall(
            document,
            gemini.SEL?.modelResponse ?? "model-response",
            gemini.SEL?.responseActions ?? "message-actions",
            gemini.SEL?.error ?? ".error-message",
            gemini.SEL?.conversationTurn,
          )
        ) {
          return true;
        }
      } catch {
        /* ignore test stubs */
      }
      return false;
    };

    ctx.on("gemini:response-start", (ev?: ResponseEvent) => {
      clearTimeout(generatingStopDebounce);
      startTimer(ev);
    });
    ctx.on("gemini:reply-turn-start", (ev?: ResponseEvent) => {
      clearTimeout(generatingStopDebounce);
      if (active && timingMode() === "full") {
        // A new reply leg (Turn 1b) began inside an ongoing full-workflow timer:
        // update per-turn startAt for future mode switches and rehome onto the new reply.
        const nowLeg = Date.now();
        if (typeof ev?.turnStartedAt === "number" && ev.turnStartedAt > 0) {
          active.startAt = ev.turnStartedAt;
          runningByConv.set(active.convKey, ev.turnStartedAt);
        } else {
          active.startAt = nowLeg;
          runningByConv.set(active.convKey, nowLeg);
        }
        active.turnSettledElapsedMs = 0;
        restoreCompletedBadges();
        attachBadge(active, null, false);
        tick();
        return;
      }
      startTimer(ev);
    });
    ctx.on("gemini:reply-turn-end", (ev: ResponseEvent) => {
      clearTimeout(generatingStopDebounce);
      finishTimer({ ...ev, replyTurnOnly: true });
    });
    ctx.on("gemini:workflow-complete", (ev?: ResponseEvent) => {
      clearTimeout(generatingStopDebounce);
      const targetKey = bucketOf(ev?.conversationId ?? gemini.route().conversationId);
      if (active && active.convKey === targetKey) {
        finishTimer({
          conversationId: ev?.conversationId ?? gemini.route().conversationId,
          title: ev?.title ?? "",
          hidden: document.hidden,
          startedAt: ev?.startedAt,
          workflowStartedAt: ev?.workflowStartedAt,
          duration: ev?.duration,
          workflowDuration: ev?.workflowDuration,
          workflowComplete: true,
        });
      } else {
        workflowStartByConv.delete(targetKey);
      }
    });
    ctx.on("gemini:generating", (on: boolean) => {
      clearTimeout(generatingStopDebounce);
      if (on) {
        if (!active && (timingMode() === "full" || isReplyStreamActiveForTurnMode())) startTimer();
        return;
      }
      if (active) {
        if (timingMode() === "full" && isWorkflowActiveForFullMode()) return;
        if (!isStillVisiblyRunning() && Date.now() - effectiveActiveStart(active) < 1000) {
          runningByConv.delete(active.convKey);
          detachActiveView();
          return;
        }
        // Debounce teardown on multi-second / visibly-active turns so transient multi-step MCP/tool gaps never reset an active timer.
        generatingStopDebounce = setTimeout(() => {
          generatingStopDebounce = undefined;
          if (active && !isStillVisiblyRunning()) {
            runningByConv.delete(active.convKey);
            detachActiveView();
          }
        }, 260);
      }
    });
    ctx.on("gemini:response-end", (ev: ResponseEvent) => {
      clearTimeout(generatingStopDebounce);
      finishTimer(ev);
    });
    ctx.on("gemini:response-left", (ev: ResponseEvent) => {
      if (ev?.conversationId && typeof ev.startedAt === "number" && ev.startedAt > 0) {
        runningByConv.set(bucketOf(ev.conversationId), ev.startedAt);
      }
    });
    ctx.on("gemini:response-elsewhere", (ev: ResponseEvent) => {
      if (!ev?.conversationId) return;
      const targetKey = bucketOf(ev.conversationId);
      if (
        !ev.error &&
        ((sameConversationId(ev.conversationId, gemini.route().conversationId) && gemini.isGenerating()) ||
          rowShowsGeneratingActivity(findSidebarRow(ev.conversationId), ev.conversationId))
      ) {
        return;
      }
      const savedStart = runningByConv.get(targetKey);
      runningByConv.delete(targetKey);
      const dur =
        typeof ev.duration === "number" && ev.duration > 0
          ? ev.duration
          : savedStart
            ? Math.max(0, Date.now() - savedStart)
            : 0;
      if (isValidDurationMs(dur)) pendingCompletedByConv.set(targetKey, dur);
    });
    ctx.on("gemini:response-lost", (ev: ResponseEvent) => {
      if (ev?.conversationId) runningByConv.delete(bucketOf(ev.conversationId));
    });
    ctx.on("gemini:route", (payload?: { route?: Route; prev?: Route }) => {
      const prevId = payload?.prev?.conversationId;
      const rawNextId = payload?.route?.conversationId ?? gemini.route().conversationId;
      const nextId = rawNextId ? bucketOf(rawNextId) : null;

      // Brand-new chat created from /app adopts its server-assigned conversationId without losing its timer.
      if (prevId === null && nextId && !knownSidebarIds.has(nextId)) {
        const newStart = runningByConv.get(NEW_CONV_BUCKET);
        if (newStart !== undefined) {
          runningByConv.set(nextId, newStart);
          runningByConv.delete(NEW_CONV_BUCKET);
        }
        const newWfStart = workflowStartByConv.get(NEW_CONV_BUCKET);
        if (newWfStart !== undefined) {
          workflowStartByConv.set(nextId, newWfStart);
          workflowStartByConv.delete(NEW_CONV_BUCKET);
        }
        const newFinished = lastFinishedByConv.get(NEW_CONV_BUCKET);
        if (newFinished !== undefined) {
          lastFinishedByConv.set(nextId, newFinished);
          lastFinishedByConv.delete(NEW_CONV_BUCKET);
        }
        const newIdle = lastIdleTurnByConv.get(NEW_CONV_BUCKET);
        if (newIdle !== undefined) {
          lastIdleTurnByConv.set(nextId, newIdle);
          lastIdleTurnByConv.delete(NEW_CONV_BUCKET);
        }
        const newPendingDone = pendingCompletedByConv.get(NEW_CONV_BUCKET);
        if (newPendingDone !== undefined) {
          pendingCompletedByConv.set(nextId, newPendingDone);
          pendingCompletedByConv.delete(NEW_CONV_BUCKET);
        }
        for (const k of Object.keys(durations)) {
          if (k.startsWith(`${NEW_CONV_BUCKET}:`)) {
            const targetKey = `${nextId}:${k.slice(NEW_CONV_BUCKET.length + 1)}`;
            durations[targetKey] = durations[k];
            delete durations[k];
            if (authoritativeFinalKeys.delete(k)) authoritativeFinalKeys.add(targetKey);
          }
        }
        for (const fk of Object.keys(fullDurations)) {
          if (fk.startsWith(`${NEW_CONV_BUCKET}:`)) {
            const targetKey = `${nextId}:${fk.slice(NEW_CONV_BUCKET.length + 1)}`;
            fullDurations[targetKey] = fullDurations[fk];
            delete fullDurations[fk];
          }
        }
        if (active && active.convKey === NEW_CONV_BUCKET) {
          active.convKey = nextId;
          refreshSidebarIds();
          knownSidebarIds.add(nextId);
          return;
        }
      }
      refreshSidebarIds();
      if (nextId) knownSidebarIds.add(nextId);

      const nowRoute = Date.now();
      for (const [k, ts] of runningByConv) {
        if (nowRoute < ts - 5_000 || nowRoute - ts > MAX_RUNNING_AGE_MS) {
          runningByConv.delete(k);
        }
      }
      const currentKey = bucketOf(nextId);
      if (active && currentKey !== active.convKey) {
        detachActiveView();
      }
      if (
        !active &&
        (timingMode() === "full" ? isWorkflowActiveForFullMode() : isReplyStreamActiveForTurnMode())
      ) {
        const turnSt = runningByConv.get(currentKey);
        const wfSt = workflowStartByConv.get(currentKey) ?? turnSt;
        startTimer({
          conversationId: nextId,
          title: "",
          hidden: document.hidden,
          startedAt: timingMode() === "full" ? (turnSt ?? wfSt) : turnSt,
          turnStartedAt: turnSt,
          workflowStartedAt: wfSt,
          resumed: runningByConv.has(currentKey) || (timingMode() === "full" && workflowStartByConv.has(currentKey)),
          forceFullHold: timingMode() === "full" && isWorkflowActiveForFullMode(),
        });
      }
      restoreCompletedBadges();
      if (typeof ctx.setTimeout === "function") {
        ctx.setTimeout(() => {
          const settledKey = bucketOf(gemini.route().conversationId);
          if (
            settledKey === currentKey &&
            !active &&
            runningByConv.has(settledKey) &&
            !gemini.isGenerating() &&
            !isStillVisiblyRunning() &&
            !(nextId && rowShowsGeneratingActivity(findSidebarRow(nextId), nextId)) &&
            gemini.qa(gemini.SEL.modelResponse).length > 0 &&
            Date.now() - (runningByConv.get(settledKey) ?? 0) > 5_000
          ) {
            runningByConv.delete(settledKey);
          }
          restoreCompletedBadges();
        }, 350);
      }
    });

    const onResponseMount = (el: HTMLElement) => {
      const currentKey = bucketOf(gemini.route().conversationId);
      const shouldRunNow = timingMode() === "full" ? isWorkflowActiveForFullMode() : isReplyStreamActiveForTurnMode();
      if (!active && shouldRunNow) {
        const turnSt = runningByConv.get(currentKey);
        const wfSt = workflowStartByConv.get(currentKey) ?? turnSt;
        startTimer({
          conversationId: gemini.route().conversationId,
          title: "",
          hidden: document.hidden,
          startedAt: timingMode() === "full" ? (turnSt ?? wfSt) : turnSt,
          turnStartedAt: turnSt,
          workflowStartedAt: wfSt,
          resumed: runningByConv.has(currentKey) || (timingMode() === "full" && workflowStartByConv.has(currentKey)),
          forceFullHold: timingMode() === "full" && isWorkflowActiveForFullMode(),
        });
      }
      if (active) {
        if (currentKey !== active.convKey) {
          detachActiveView();
        } else {
          const ownResp = el.matches?.(gemini.SEL.modelResponse) ? el : el.closest?.<HTMLElement>(gemini.SEL.modelResponse);
          const turnWrap = el.closest?.<HTMLElement>(gemini.SEL.conversationTurn);
          const multiInWrap = resolveLogicalTurnModels(ownResp).multi;
          const root = multiInWrap ? (ownResp ?? el) : (turnWrap ?? ownResp ?? el);
          active.lastRehomeAt = Date.now();
          attachBadge(active, root, !multiInWrap && runningByConv.has(currentKey));
        }
      }
      // When 60 historical responses mount together in one watcher pass, coalesce the O(N) sweep
      // while running synchronously only when at most 2 responses exist (preserving instant single-turn behavior).
      if (gemini.qa(gemini.SEL.modelResponse).length <= 2) {
        restoreCompletedBadges();
        scheduleCoalescedRestore(true);
      } else {
        scheduleCoalescedRestore(true);
      }
    };

    ctx.cleanup(gemini.watch(gemini.SEL.thoughts, onResponseMount));
    ctx.cleanup(gemini.watch(gemini.SEL.modelResponse, onResponseMount));

    const refreshBadgesForSettings = () => {
      const mode = timingMode();
      const currentKey = bucketOf(gemini.route().conversationId);
      if (active && active.convKey === currentKey) {
        if (mode === "turn" && !isReplyStreamActiveForTurnMode()) {
          finishTimer({ conversationId: gemini.route().conversationId, title: "", hidden: document.hidden, replyTurnOnly: true });
        } else {
          syncBadgeTooltipAndMode(active.badge);
          clearTimerInterval(active);
          tick();
          startInterval();
        }
      } else if (!active && mode === "full" && isWorkflowActiveForFullMode()) {
        const wfSt = workflowStartByConv.get(currentKey) ?? lastFinishedByConv.get(currentKey)?.startAt;
        startTimer({
          conversationId: gemini.route().conversationId,
          title: "",
          hidden: document.hidden,
          startedAt: wfSt,
          workflowStartedAt: wfSt,
          resumed: wfSt !== undefined,
          forceFullHold: true,
        });
      }
      const keep = keepAfterComplete();
      const tenths = showTenths();
      document.querySelectorAll<HTMLElement>(`.${TIMER_BADGE_CLASS}[data-state="done"]`).forEach((el) => {
        if (!keep) {
          el.remove();
          return;
        }
        syncBadgeTooltipAndMode(el);
        const turnVal = Number(el.dataset.turnElapsedMs);
        const fullVal = Number(el.dataset.fullElapsedMs);
        const fallbackVal = Number(el.dataset.elapsedMs);
        const baseTurn = isValidDurationMs(turnVal) ? turnVal : fallbackVal;
        const chosen = mode === "full" && isValidDurationMs(fullVal) ? fullVal : baseTurn;
        if (isValidDurationMs(chosen)) {
          el.dataset.elapsedMs = String(chosen);
          el.textContent = formatElapsed(chosen, tenths);
        } else {
          el.remove();
        }
      });
      if (keep) {
        restoreCompletedBadges();
      }
    };

    applyTimingModeSwitch = (nextMode: TimerTimingMode) => {
      if (typeof ctx.setSetting === "function") {
        ctx.setSetting("timingMode", nextMode);
      } else {
        (ctx.settings as Record<string, unknown>).timingMode = nextMode;
      }
      refreshBadgesForSettings();
    };

    ctx.on("settings:responseTimer", refreshBadgesForSettings);

    if (timingMode() === "full" ? isWorkflowActiveForFullMode() : isReplyStreamActiveForTurnMode()) {
      startTimer({ forceFullHold: timingMode() === "full" && isWorkflowActiveForFullMode() });
    } else {
      restoreCompletedBadges();
    }

    ctx.cleanup(() => {
      clearTimeout(saveTimer);
      clearTimerInterval(active);
      active = null;
      runningByConv.clear();
      workflowStartByConv.clear();
      pendingCompletedByConv.clear();
      document.querySelectorAll(`.${TIMER_BADGE_CLASS}`).forEach((el) => el.remove());
    });
  },
});
