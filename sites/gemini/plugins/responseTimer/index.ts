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
  convKey: string;
  badge: HTMLElement;
  anchoredToThinking: boolean;
  anchor: ThinkingAnchor | null;
  lastRehomeAt: number;
  intervalId: ReturnType<typeof setInterval> | null;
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
  if (/:(?:m|mh|idx):/.test(key)) return true;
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
  updated: "2026-12-12",
  dependencies: ["gemini"],
  settings: {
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
        pointer-events: none;
        vertical-align: middle;
        flex-shrink: 0;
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

    const showTenths = () => ctx.settings.showTenths !== false;
    const keepAfterComplete = () => ctx.settings.keepAfterComplete !== false;
    const bucketOf = (cid: string | null | undefined) => normalizeConversationId(cid) || cid || NEW_CONV_BUCKET;

    let active: ActiveTimer | null = null;
    /** Live start times preserved per conversation across chat switches. */
    const runningByConv = new Map<string, number>();
    /** Elapsed durations for background chats that finished while viewing another chat. */
    const pendingCompletedByConv = new Map<string, number>();
    /** Most recent completed turn start time per conversation so continuation legs keep the original startAt. */
    const lastFinishedByConv = new Map<
      string,
      { startAt: number; finishedAt: number; respEl: HTMLElement | null; modelCount: number; userCount: number }
    >();
    /** Persisted completed durations keyed by stable response/turn ID (or conversation fallback key). */
    let durations: Record<string, number> = {};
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
    };

    const scheduleSaveDurations = () => {
      if (!ctx.data?.set) return;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(persistDurationsNow, 400);
    };

    if (ctx.data?.get) {
      void Promise.resolve(ctx.data.get<Record<string, number>>("durations", {}))
        .then((loaded) => {
          if (loaded && typeof loaded === "object") {
            const { cleaned, purged } = sanitizePersistedDurations(loaded);
            durations = { ...cleaned, ...durations };
            for (const k of Object.keys(durations)) {
              if (!isValidDurationKey(k) || !isValidDurationMs(durations[k])) {
                delete durations[k];
              }
            }
            if (purged) persistDurationsNow();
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
      const inTurnIdx = Math.max(0, inTurnModels.indexOf(respEl));
      const suffix = inTurnIdx > 0 ? `#${inTurnIdx}` : "";
      const multiInTurn = inTurnModels.length > 1;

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
      const rawText = (gemini.messageText?.(respEl, "model") ?? respEl.textContent ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 180);
      if (!rawText && idx < 0) return [];
      if (rawText) {
        const h = quickHash(rawText);
        return [`${convKeyStr}:m:${h}#${Math.max(0, idx)}`, `${convKeyStr}:mh:${h}`];
      }
      if (convKeyStr === NEW_CONV_BUCKET) return [];
      return [`${convKeyStr}:idx:${idx}`];
    };

    const recordDurationForElement = (
      hostEl: ParentNode | null | undefined,
      convKeyStr: string,
      elapsedMs: number,
      authoritativeFinal = false,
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
      const stables = extractRespStableKeys(respEl);
      const fallbacks = extractRespFallbackKeys(respEl, convKeyStr);
      for (const k of stables) {
        durations[k] = elapsedMs;
        if (authoritativeFinal) authoritativeFinalKeys.add(k);
        else authoritativeFinalKeys.delete(k);
      }
      for (const k of fallbacks) {
        durations[k] = elapsedMs;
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
      // Prefer the newest conversation turn first so a new timer never attaches to the previous turn's response.
      const turns = gemini.qa(gemini.SEL.conversationTurn);
      if (turns.length > 0) push(turns[turns.length - 1]);
      push(preferredRoot);
      const responses = gemini.qa(gemini.SEL.modelResponse);
      if (responses.length > 0) push(responses[responses.length - 1]);
      return roots;
    };

    const attachBadge = (
      timer: ActiveTimer,
      preferredRoot?: ParentNode | null,
      allowReactivate = false,
    ): boolean => {
      for (const root of candidateRoots(preferredRoot, false)) {
        const anchor = findThinkingAnchor(root);
        if (!anchor) continue;
        if (placeTimerBadge(anchor, timer.badge)) {
          timer.anchoredToThinking = anchor.isThinking;
          timer.anchor = anchor;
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
            pruneDuplicateBadgesInRoot(root, timer.badge);
            return true;
          }
        }
      }
      return false;
    };

    const createBadgeEl = (state: "running" | "done", elapsedMs: number): HTMLElement => {
      const badge = document.createElement("span");
      badge.className = TIMER_BADGE_CLASS;
      badge.dataset.state = state;
      if (state === "done") badge.dataset.elapsedMs = String(elapsedMs);
      badge.setAttribute("aria-live", "off");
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
        let turnModelCount = 1;
        if (turn !== resp) {
          let list = turnModelsCache.get(turn);
          if (!list && typeof turn.querySelectorAll === "function") {
            list = Array.from(turn.querySelectorAll<HTMLElement>(gemini.SEL.modelResponse));
            turnModelsCache.set(turn, list);
          }
          turnModelCount = list ? list.length : 1;
        }
        const multiInTurn = turnModelCount > 1;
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
            ((gemini.isGenerating() || generatingStopDebounce !== undefined) &&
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
        const hasAuthoritativeFinal = stables.some((k) => authoritativeFinalKeys.has(k)) ||
          (stables.length === 0 && getFallbacks().some((k) => authoritativeFinalKeys.has(k)));
        const tsDurRaw = Number(resp.dataset?.ggppDurationMs);
        const tsDur = Number.isFinite(tsDurRaw) && tsDurRaw > 0 && tsDurRaw <= MAX_RUNNING_AGE_MS ? tsDurRaw : undefined;
        const existing = multiInTurn ? findDoneBadge(resp) : (findDoneBadge(turn) ?? findDoneBadge(resp));
        if (existing) {
          let savedMs = Number(existing.dataset.elapsedMs);
          if (
            tsDur !== undefined &&
            (!isValidDurationMs(savedMs) ||
              (!hasAuthoritativeFinal &&
                stables.length > 0 &&
                tsDur - savedMs > 65_000 &&
                tsDur <= 15 * 60_000 &&
                tsDur <= savedMs * 6))
          ) {
            savedMs = tsDur;
            existing.dataset.elapsedMs = String(tsDur);
            existing.textContent = formatElapsed(tsDur, showTenths());
            for (const k of [...stables, ...getFallbacks()]) {
              durations[k] = tsDur;
              backfilledAny = true;
            }
          } else if (!isValidDurationMs(savedMs)) {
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
                durations[k] = savedMs;
                backfilledAny = true;
              }
            }
          }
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
        const badge = createBadgeEl("done", elapsedMs);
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
      const text = formatElapsed(now - active.startAt, showTenths());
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

    const startTimer = (ev?: ResponseEvent) => {
      const now = Date.now();
      const currentKey = bucketOf(gemini.route().conversationId);
      const hadRecentSend = lastSendAt > 0 && now - lastSendAt <= 4000;

      // Determine whether an existing done badge in the current turn should be reactivated
      // (e.g. a multi-step MCP/connector tool call resumed after a brief Stop-button gap).
      let reactivatedElapsed = 0;
      if (!hadRecentSend) {
        for (const root of candidateRoots(null, true)) {
          const done = findDoneBadge(root);
          if (done) {
            const ms = Number(done.dataset.elapsedMs);
            if (Number.isFinite(ms) && ms > 0 && ms <= MAX_RUNNING_AGE_MS) {
              reactivatedElapsed = ms;
              break;
            }
          }
        }
      }

      const lastFinished = !hadRecentSend ? lastFinishedByConv.get(currentKey) : undefined;
      if (hadRecentSend) lastFinishedByConv.delete(currentKey);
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
      const validResumedStart =
        ev?.resumed &&
        typeof ev.startedAt === "number" &&
        ev.startedAt > 0 &&
        now >= ev.startedAt - 5_000 &&
        now - ev.startedAt <= MAX_RUNNING_AGE_MS &&
        !isOlderThanCurrentTurnFiber(ev.startedAt)
          ? ev.startedAt
          : undefined;
      if (!hadRecentSend && preserved !== undefined) {
        startAt = preserved;
      } else if (!hadRecentSend && validResumedStart !== undefined) {
        startAt = validResumedStart;
      } else if (
        !hadRecentSend &&
        !mountedNewResponse &&
        !mountedNewSinceIdle &&
        lastFinished &&
        now - lastFinished.finishedAt <= 600_000 &&
        lastFinished.startAt > 0 &&
        !isOlderThanCurrentTurnFiber(lastFinished.startAt)
      ) {
        startAt = lastFinished.startAt;
      } else if (!hadRecentSend && reactivatedElapsed > 0) {
        startAt = now - reactivatedElapsed;
      } else if (
        typeof ev?.startedAt === "number" &&
        ev.startedAt > 0 &&
        now >= ev.startedAt - 5_000 &&
        now - ev.startedAt <= 600_000 &&
        !isOlderThanCurrentTurnFiber(ev.startedAt) &&
        !hadRecentSend
      ) {
        startAt = ev.startedAt;
      } else {
        startAt = now;
      }

      if (hadRecentSend) lastSendAt = 0;
      runningByConv.set(currentKey, startAt);
      pendingCompletedByConv.delete(currentKey);
      if (latestResp && !isStaleBeforeLatestUser(latestResp)) {
        purgePartialDurationForElement(latestResp, currentKey);
      }

      if (active) detachActiveView();

      const badge = createBadgeEl("running", Math.max(0, now - startAt));

      active = {
        startAt,
        convKey: currentKey,
        badge,
        anchoredToThinking: false,
        anchor: null,
        lastRehomeAt: now,
        intervalId: null,
      };

      attachBadge(active, null, reactivatedElapsed > 0 || preserved !== undefined || !!ev?.resumed);
      startInterval();
    };

    const findSidebarRow = (id: string | null | undefined): Element | null => {
      if (!id || typeof gemini.qa !== "function" || !gemini.SEL?.conversationRow) return null;
      return findSidebarRowForConversation(gemini.qa(gemini.SEL.conversationRow), id, gemini.SEL.conversationLink);
    };

    const finishTimer = (ev?: ResponseEvent) => {
      const currentKey = bucketOf(gemini.route().conversationId);
      const evKey = ev?.conversationId ? bucketOf(ev.conversationId) : currentKey;
      if (!ev?.error && !ev?.interrupted && evKey === currentKey && gemini.isGenerating()) {
        if (!active) {
          startTimer({
            conversationId: ev?.conversationId ?? gemini.route().conversationId,
            title: ev?.title ?? "",
            hidden: document.hidden,
            startedAt: runningByConv.get(currentKey) ?? ev?.startedAt,
            resumed: true,
          });
        }
        return;
      }
      const savedStart = runningByConv.get(evKey) ?? runningByConv.get(currentKey);
      runningByConv.delete(evKey);
      if (evKey === currentKey) runningByConv.delete(currentKey);

      if (!active) {
        if (ev?.conversationId && isValidDurationMs(ev.duration)) {
          pendingCompletedByConv.set(bucketOf(ev.conversationId), ev.duration);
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

      const effectiveStart = cur.startAt > 0 ? cur.startAt : (savedStart ?? 0);
      const wallElapsedMs = Math.max(
        0,
        Number.isFinite(ev?.duration) && effectiveStart <= 0
          ? Number(ev?.duration)
          : Date.now() - effectiveStart,
      );
      const elapsedMs =
        ev?.clampedStall &&
        typeof ev.duration === "number" &&
        isValidDurationMs(ev.duration) &&
        ev.duration < wallElapsedMs
          ? ev.duration
          : wallElapsedMs;

      if (!Number.isFinite(elapsedMs) || elapsedMs > MAX_RUNNING_AGE_MS) {
        cur.badge.remove();
        return;
      }

      if (needsBadgeRehome(cur)) {
        attachBadge(cur, null, true);
      }

      let isAuthoritativeFinal = Boolean(effectiveStart > 0 && (ev?.error || ev?.interrupted));
      if (effectiveStart > 0) {
        const responsesAtFinish = gemini.qa(gemini.SEL.modelResponse);
        const finishedRespEl =
          cur.badge.parentElement?.closest?.<HTMLElement>(gemini.SEL.modelResponse) ??
          responsesAtFinish[responsesAtFinish.length - 1] ??
          null;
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
          startAt: effectiveStart,
          finishedAt: Date.now(),
          respEl: finishedRespEl,
          modelCount: responsesAtFinish.length,
          userCount: userCountAtFinish,
        });
        lastIdleTurnByConv.set(cur.convKey, {
          userCount: userCountAtFinish,
          modelCount: responsesAtFinish.length,
          respEl: finishedRespEl,
        });
      }
      recordDurationForElement(cur.badge.parentElement ?? null, cur.convKey, elapsedMs, isAuthoritativeFinal);

      if (!keepAfterComplete()) {
        cur.badge.remove();
        removeAllDoneBadges();
        return;
      }

      cur.badge.dataset.state = "done";
      cur.badge.dataset.elapsedMs = String(elapsedMs);
      cur.badge.textContent = formatElapsed(elapsedMs, showTenths());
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
      if (gemini.isGenerating()) return true;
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
    ctx.on("gemini:generating", (on: boolean) => {
      clearTimeout(generatingStopDebounce);
      if (on) {
        if (!active) startTimer();
        return;
      }
      if (active) {
        if (!isStillVisiblyRunning() && Date.now() - active.startAt < 1000) {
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
      if (!active && (gemini.isGenerating() || (nextId && runningByConv.has(nextId) && gemini.isGenerating()))) {
        startTimer({ conversationId: nextId, title: "", hidden: document.hidden, startedAt: runningByConv.get(currentKey), resumed: runningByConv.has(currentKey) });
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
      if (!active && gemini.isGenerating()) {
        startTimer({
          conversationId: gemini.route().conversationId,
          title: "",
          hidden: document.hidden,
          startedAt: runningByConv.get(currentKey),
          resumed: runningByConv.has(currentKey),
        });
      }
      if (active) {
        if (currentKey !== active.convKey) {
          detachActiveView();
        } else {
          const root = el.closest?.(gemini.SEL.conversationTurn) ?? el.closest?.(gemini.SEL.modelResponse) ?? el;
          active.lastRehomeAt = Date.now();
          attachBadge(active, root, runningByConv.has(currentKey));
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

    ctx.on("settings:responseTimer", () => {
      if (active) {
        clearTimerInterval(active);
        tick();
        startInterval();
      }
      const keep = keepAfterComplete();
      const tenths = showTenths();
      document.querySelectorAll<HTMLElement>(`.${TIMER_BADGE_CLASS}[data-state="done"]`).forEach((el) => {
        if (!keep) {
          el.remove();
          return;
        }
        const saved = Number(el.dataset.elapsedMs);
        if (isValidDurationMs(saved)) {
          el.textContent = formatElapsed(saved, tenths);
        } else {
          el.remove();
        }
      });
      if (keep) {
        restoreCompletedBadges();
      }
    });

    if (gemini.isGenerating()) {
      startTimer();
    } else {
      restoreCompletedBadges();
    }

    ctx.cleanup(() => {
      clearTimeout(saveTimer);
      clearTimerInterval(active);
      active = null;
      runningByConv.clear();
      pendingCompletedByConv.clear();
      document.querySelectorAll(`.${TIMER_BADGE_CLASS}`).forEach((el) => el.remove());
    });
  },
});
