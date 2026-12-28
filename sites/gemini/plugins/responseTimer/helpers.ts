import type { GeminiApi } from "../gemini";

export const TIMER_BADGE_CLASS = "ggpp-response-timer";
export const TIMER_SLOT_CLASS = "ggpp-timer-fallback-row";
export const MAX_RUNNING_AGE_MS = 6 * 60 * 60_000;

export interface ThinkingAnchor {
  el: HTMLElement;
  mode: "after" | "inside";
  isThinking: boolean;
}

/**
 * Grounded directly against Gemini Web's Neon Island (`shared-599547a0-CPCvgNMX.js`)
 * & Legacy Angular thinking toggle elements:
 * - `[data-testid="structured-thinking-card-toggle"]` (Neon Island structured thinking toggle,
 *   present both during active `chat-turn-thinking` and after settling into `Finished thinking`)
 * - `[data-testid="spark-thinking-steps-header"]` (Neon Island Spark / agentic multi-step header)
 * - `[data-testid="chat-turn-thinking"] button`
 * - `model-thoughts .thoughts-header-button` / `[data-test-id="thoughts-header-button"]`
 */
export const THINKING_BUTTON_SELECTORS = [
  "model-thoughts .thoughts-header-button",
  '[data-test-id="thoughts-header-button"]',
  "[data-testid='structured-thinking-card-toggle']",
  "[data-testid='spark-thinking-steps-header']",
  "[data-testid='schedule-execution-title']",
  "[data-testid='vega-thinking-pill']",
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
  "[data-testid='spark-acknowledgement-row'] > div",
  "[data-testid='spark-acknowledgement-row']",
  "[data-testid='subagents-status-row']",
  "[data-testid='vega-thinking-header']",
  "thinking-overlay .thoughts-header",
  '[class*="thoughts-header" i]',
  '[class*="thought-header" i]',
  '[class*="thinking-header" i]',
  "[data-testid='structured-thinking-card']",
  "[data-testid='spark-thinking-steps']",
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
  if (/:(?:m|mh|ts):/.test(key)) return true;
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

export function quickHashText(text: string): number {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return h;
}

export function canonicalizeRelayOrDomTimerId(
  raw: string | null | undefined,
): { id: string; isClientOnly: boolean } | null {
  if (!raw || typeof raw !== "string") return null;
  const cleaned = raw
    .replace(/^(?:message-content-id-|model-response-message-content[-_]?)/i, "")
    .trim();
  if (!cleaned) return null;
  const isClient = /^client:/i.test(cleaned);
  if (!isClient && isStableTimerId(cleaned)) {
    return { id: cleaned, isClientOnly: false };
  }
  const embeddedServer = !isClient
    ? /(?:^|[:/_-])((?:r|rc)_[0-9a-f]{8,})(?:$|[:/_-])/i.exec(cleaned)
    : null;
  if (embeddedServer?.[1] && isStableTimerId(embeddedServer[1])) {
    return { id: embeddedServer[1], isClientOnly: false };
  }
  if (cleaned.length >= 12 && !/\s/.test(cleaned) && (isClient || /[:/+=]/.test(cleaned))) {
    const h = (quickHashText(cleaned) >>> 0).toString(16).padStart(8, "0");
    const slug = cleaned.replace(/[^a-z0-9]/gi, "").slice(-12).toLowerCase() || "relay";
    const encoded = `${isClient ? "ctid" : "rtid"}_${slug}_${h}z`;
    if (isStableTimerId(encoded)) {
      return { id: encoded, isClientOnly: isClient };
    }
  }
  return null;
}

/**
 * Extract strictly the response markdown/body text of `respEl` — excluding
 * thinking headers (`"Finished thinking"`), subagent banners, and `.ggpp-response-timer`
 * pills so two thinking-only replies never collide on the same fallback hash.
 */
export function extractModelBodyTextForHash(
  respEl: HTMLElement,
  gemini: Pick<GeminiApi, "messageText">,
): string {
  try {
    if (typeof respEl.querySelector === "function") {
      const bodyNode =
        respEl.querySelector<HTMLElement>(
          "[data-model-response-turn-id], message-content, .markdown, .model-response-text",
        ) ?? null;
      if (bodyNode) {
        const raw = (bodyNode.textContent ?? "").replace(/\s+/g, " ").trim();
        if (raw) return raw.slice(0, 240);
      }
      // If `respEl` has thinking chrome (`spark-thinking-steps`, `structured-thinking-card`,
      // `model-thoughts`, `chat-turn-thinking`) and NO body container yet, body is empty!
      const hasOnlyThinkingChrome = Boolean(
        respEl.querySelector(
          "model-thoughts, [data-testid='spark-thinking-steps'], [data-testid='structured-thinking-card'], [data-testid='chat-turn-thinking'], [data-testid='subagents-status-row']",
        ),
      );
      if (hasOnlyThinkingChrome) return "";
    }
  } catch {
    /* fallback to messageText on minimal test mocks */
  }
  let fallback = (gemini.messageText?.(respEl, "model") ?? respEl.textContent ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (THINKING_LABEL_RE.test(fallback) && fallback.length <= 48) {
    return "";
  }
  return fallback.slice(0, 240);
}
