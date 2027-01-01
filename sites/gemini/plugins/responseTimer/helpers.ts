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
  "spark-thinking-steps",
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

const NATIVE_THINKING_NOISE_TAG_RE = /^(?:svg|mat-icon|gem-icon|style|script)$/i;
const NATIVE_THINKING_NOISE_CLASS_RE =
  /\b(?:ggpp-response-timer|google-symbols|lumi-symbols|material-icons|material-symbols-outlined|material-symbols-rounded|material-symbols-sharp)\b/i;
const ICON_LIGATURE_WORD_RE =
  /(?:\b|(?<=\d[a-zA-Z]?)|(?<=[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]))(?:chevron_right|chevron_left|expand_more|expand_less|keyboard_arrow_down|keyboard_arrow_up|keyboard_arrow_right|keyboard_arrow_left|arrow_forward_ios|arrow_drop_down|arrow_drop_up|progress_activity|auto_awesome|psychology)\b/gi;
const ZERO_WIDTH_CHAR_RE = /[\u200B-\u200D\u2060\uFEFF]+/g;
const NBSP_CHAR_RE = /[\u00A0\u202F]+/g;
const LEADING_CHEVRON_CHAR_RE = /^[‹«❮›»❯⌃⌄▾▴▼▲→←\s]+/;
const TRAILING_CHEVRON_CHAR_RE = /[>›»❯⌃⌄▾▴▼▲‹«❮→←\s]+$/;

function isNativeThinkingNoiseElement(node: any): boolean {
  if (!node || typeof node !== "object") return false;
  const tag = typeof node.tagName === "string" ? node.tagName : "";
  if (tag && NATIVE_THINKING_NOISE_TAG_RE.test(tag)) return true;
  if (node.dataset?.ggppOwn || node.getAttribute?.("data-ggpp-own") || node.hasAttribute?.("data-ggpp-own")) {
    return true;
  }
  if (node.hasAttribute?.("data-icon") || node.getAttribute?.("data-icon")) return true;
  const cls = typeof node.className === "string" ? node.className : "";
  if (cls && NATIVE_THINKING_NOISE_CLASS_RE.test(cls)) return true;
  return false;
}

function readCleanNodeText(node: any, depth = 0): string {
  if (!node || depth > 12) return "";
  const nt = node.nodeType;
  if (nt === 3) return typeof node.nodeValue === "string" ? node.nodeValue : (node.textContent ?? "");
  if (nt !== undefined && nt !== 1 && nt !== 11) return "";
  if (isNativeThinkingNoiseElement(node)) return "";

  const childNodes = node.childNodes;
  if (childNodes && typeof childNodes.length === "number" && childNodes.length > 0) {
    let acc = "";
    for (let i = 0; i < childNodes.length; i++) {
      const child = childNodes[i];
      const sub = readCleanNodeText(child, depth + 1);
      if (!sub) continue;
      acc += child?.nodeType === 1 ? ` ${sub} ` : sub;
    }
    return acc;
  }

  const children = node.children;
  if (Array.isArray(children) || (children && typeof children.length === "number" && children.length > 0)) {
    let hasNoise = false;
    let childAcc = "";
    for (let i = 0; i < children.length; i++) {
      if (isNativeThinkingNoiseElement(children[i])) {
        hasNoise = true;
      } else {
        childAcc += ` ${readCleanNodeText(children[i], depth + 1)}`;
      }
    }
    if (hasNoise) return childAcc;
    if (childAcc.trim().length > 0) return childAcc;
  }

  return typeof node.textContent === "string" ? node.textContent : "";
}

function normalizeThinkingHeaderLabel(raw: string): string {
  return raw
    .replace(ZERO_WIDTH_CHAR_RE, "")
    .replace(NBSP_CHAR_RE, " ")
    .replace(ICON_LIGATURE_WORD_RE, " ")
    .replace(/\s+/g, " ")
    .replace(LEADING_CHEVRON_CHAR_RE, "")
    .replace(TRAILING_CHEVRON_CHAR_RE, "")
    .trim();
}

export function extractNativeThinkingDurationText(
  anchorEl: HTMLElement | null | undefined,
): string {
  if (!anchorEl) return "";
  return normalizeThinkingHeaderLabel(readCleanNodeText(anchorEl));
}

const EN_OFFICIAL_DUR =
  "(?:<\\s*1\\s*(?:s|sec|secs|second|seconds)|less\\s+than\\s+(?:a|1)\\s+second|a\\s+few\\s+seconds|a\\s+(?:second|minute)|\\d+\\s*(?:h|hr|hrs|hour|hours)(?:\\s*\\d+\\s*(?:m|min|mins|minute|minutes))?(?:\\s*\\d+\\s*(?:s|sec|secs|second|seconds))?|\\d+\\s*(?:m|min|mins|minute|minutes)(?:\\s*\\d+\\s*(?:s|sec|secs|second|seconds))?|\\d+(?:\\.\\d+)?\\s*(?:s|sec|secs|second|seconds))";
const ZH_OFFICIAL_DUR =
  "(?:(?:不到|少于|少於|<)\\s*1\\s*(?:秒[钟鐘]?|s)|(?:几|幾|数|數)\\s*秒[钟鐘]?|\\d+\\s*(?:小[时時]|h)(?:\\s*\\d+\\s*分[钟鐘]?)?(?:\\s*\\d+\\s*(?:秒[钟鐘]?|s))?|\\d+\\s*分[钟鐘]?(?:\\s*\\d+\\s*(?:秒[钟鐘]?|s))?|\\d+(?:\\.\\d+)?\\s*(?:秒[钟鐘]?|s))";
const JA_OFFICIAL_DUR =
  "(?:1\\s*秒未[満满]|数秒|\\d+\\s*時間(?:\\s*\\d+\\s*分)?(?:\\s*\\d+\\s*秒)?|\\d+\\s*分(?:\\s*\\d+\\s*秒)?|\\d+(?:\\.\\d+)?\\s*秒)";
const KO_OFFICIAL_DUR =
  "(?:1초\\s*미만|몇\\s*초|\\d+시간(?:\\s*\\d+분)?(?:\\s*\\d+초)?|\\d+분(?:\\s*\\d+초)?|\\d+(?:\\.\\d+)?초)";
const FR_OFFICIAL_DUR =
  "(?:moins\\s+d['’]une\\s+seconde|quelques\\s+secondes|<\\s*1\\s*s|\\d+\\s*h(?:\\s*\\d+\\s*min)?(?:\\s*\\d+\\s*s)?|\\d+\\s*(?:min|minute|minutes)(?:\\s*\\d+\\s*(?:s|sec|seconde|secondes))?|\\d+(?:[.,]\\d+)?\\s*(?:s|sec|seconde|secondes))";
const DE_OFFICIAL_DUR =
  "(?:weniger\\s+als\\s+1\\s*(?:Sek\\.?|Sekunde|s)|einige\\s+Sekunden|<\\s*1\\s*s|\\d+\\s*(?:Std\\.?|Stunde|Stunden|h)(?:\\s*\\d+\\s*(?:Min\\.?|Minute|Minuten|m))?(?:\\s*\\d+\\s*(?:Sek\\.?|Sekunde|Sekunden|s))?|\\d+\\s*(?:Min\\.?|Minute|Minuten|m)(?:\\s*\\d+\\s*(?:Sek\\.?|Sekunde|Sekunden|s))?|\\d+(?:[.,]\\d+)?\\s*(?:Sek\\.?|Sekunde|Sekunden|s))";
const ES_OFFICIAL_DUR =
  "(?:menos\\s+de\\s+(?:1|un)\\s*(?:s|seg\\.?|segundo)|unos\\s+segundos|algunos\\s+segundos|<\\s*1\\s*s|\\d+\\s*h(?:\\s*\\d+\\s*min)?(?:\\s*\\d+\\s*(?:s|seg\\.?|segundos?))?|\\d+\\s*(?:min|minuto|minutos)(?:\\s*\\d+\\s*(?:s|seg\\.?|segundos?))?|\\d+(?:[.,]\\d+)?\\s*(?:s|seg\\.?|segundo|segundos))";
const IT_OFFICIAL_DUR =
  "(?:meno\\s+di\\s+(?:1|un)\\s*(?:s|sec\\.?|secondo)|qualche\\s+secondo|alcuni\\s+secondi|<\\s*1\\s*s|\\d+\\s*h(?:\\s*\\d+\\s*min)?(?:\\s*\\d+\\s*(?:s|sec\\.?|secondi?))?|\\d+\\s*(?:min|minuto|minuti)(?:\\s*\\d+\\s*(?:s|sec\\.?|secondi?))?|\\d+(?:[.,]\\d+)?\\s*(?:s|sec\\.?|secondo|secondi))";
const PT_OFFICIAL_DUR =
  "(?:menos\\s+de\\s+(?:1|um)\\s*(?:s|seg\\.?|segundo)|alguns\\s+segundos|<\\s*1\\s*s|\\d+\\s*h(?:\\s*\\d+\\s*min)?(?:\\s*\\d+\\s*(?:s|seg\\.?|segundos?))?|\\d+\\s*(?:min|minuto|minutos)(?:\\s*\\d+\\s*(?:s|seg\\.?|segundos?))?|\\d+(?:[.,]\\d+)?\\s*(?:s|seg\\.?|segundo|segundos))";

export const OFFICIAL_THINKING_DURATION_PATTERNS: readonly RegExp[] = [
  new RegExp(`^Thought\\s+for\\s+(${EN_OFFICIAL_DUR})$`, "i"),
  new RegExp(`^(?:已思考|思考了|思考耗[时時]|思考用[时時])\\s*(${ZH_OFFICIAL_DUR})$`),
  new RegExp(`^(${JA_OFFICIAL_DUR})(?:間)?思考(?:しました|済み)?$`),
  new RegExp(`^(${KO_OFFICIAL_DUR})\\s*(?:동안\\s*)?생각(?:함|했음|했습니다)$`),
  new RegExp(`^(?:Pensé|Réfléchi)\\s+pendant\\s+(${FR_OFFICIAL_DUR})$`, "i"),
  new RegExp(`^(?:Für\\s+)?(${DE_OFFICIAL_DUR})\\s+nachgedacht$`, "i"),
  new RegExp(`^Pens[óo]\\s+durante\\s+(${ES_OFFICIAL_DUR})$`, "i"),
  new RegExp(`^Ha\\s+riflettuto\\s+per\\s+(${IT_OFFICIAL_DUR})$`, "i"),
  new RegExp(`^Pensou\\s+(?:por|durante)\\s+(${PT_OFFICIAL_DUR})$`, "i"),
];

export function hasOfficialThinkingDuration(
  anchorElOrText: HTMLElement | string | null | undefined,
): boolean {
  const text =
    typeof anchorElOrText === "string"
      ? normalizeThinkingHeaderLabel(anchorElOrText)
      : extractNativeThinkingDurationText(anchorElOrText);
  if (!text || text.length > 96) return false;
  return OFFICIAL_THINKING_DURATION_PATTERNS.some((re) => re.test(text));
}

export function parseOfficialThinkingDurationMs(
  anchorElOrText: HTMLElement | string | null | undefined,
): number | null {
  const text =
    typeof anchorElOrText === "string"
      ? normalizeThinkingHeaderLabel(anchorElOrText)
      : extractNativeThinkingDurationText(anchorElOrText);
  if (!text || text.length > 96) return null;

  let dur: string | null = null;
  for (const re of OFFICIAL_THINKING_DURATION_PATTERNS) {
    const m = re.exec(text);
    if (m) {
      dur = m[1];
      break;
    }
  }
  if (!dur) return null;

  if (
    /<|less\s+than|a\s+few|a\s+second|a\s+minute|不到|少于|少於|几|幾|数|數|未満|未满|미만|몇|moins|quelques|weniger|einige|menos|unos|algunos|meno|qualche|alcuni|alguns/i.test(
      dur,
    )
  ) {
    return null;
  }

  let totalSec = 0;
  let matched = false;
  const hr = /(\d+)\s*(?:hours?|hrs?|hr|h|小[时時]|時間|시간|Std\.?|Stunden?)/i.exec(dur);
  if (hr) {
    totalSec += Number(hr[1]) * 3600;
    matched = true;
  }
  const min = /(\d+)\s*(?:minutes?|mins?|min|m(?!s|i|o|e)|分[钟鐘]?|분|Min\.?|Minuten?)/i.exec(dur);
  if (min) {
    totalSec += Number(min[1]) * 60;
    matched = true;
  }
  const sec =
    /(\d+(?:[.,]\d+)?)\s*(?:seconds?|secs?|sec|seg\.?|secondes?|secondi?|secondo|segundos?|Sek\.?|Sekunden?|秒[钟鐘]?|초|s(?!t|e))/i.exec(
      dur,
    );
  if (sec) {
    totalSec += Number(sec[1].replace(",", "."));
    matched = true;
  }
  return matched ? Math.round(totalSec * 1000) : null;
}

const THINKING_ANCHOR_EXCLUDE_SEL =
  "user-query, user-query-content, [data-test-id='user-query'], [data-testid='user-query'], [data-testid='user-prompt-content'], [data-testid='user-prompt-bubble'], message-content, [data-model-response-turn-id], .markdown, .model-response-text, pre, code, blockquote, message-actions, [data-testid='chat-response-action-bar'], [data-testid='user-turn-actions'], .ggpp-response-timer";

function containerHasOfficialThinkingDurationButton(container: HTMLElement): boolean {
  if (hasOfficialThinkingDuration(container)) return true;
  if (typeof container.querySelector !== "function") return false;
  for (const sel of THINKING_BUTTON_SELECTORS) {
    try {
      if (typeof container.querySelectorAll === "function") {
        for (const btn of container.querySelectorAll<HTMLElement>(sel)) {
          if (hasOfficialThinkingDuration(btn)) return true;
        }
      } else {
        const btn = container.querySelector<HTMLElement>(sel);
        if (btn && hasOfficialThinkingDuration(btn)) return true;
      }
    } catch {
      /* ignore unsupported selector in minimal test mocks */
    }
  }
  if (typeof container.querySelectorAll === "function") {
    try {
      for (const btn of container.querySelectorAll<HTMLElement>("button, [role='button']")) {
        if (btn.closest?.(THINKING_ANCHOR_EXCLUDE_SEL)) continue;
        if (hasOfficialThinkingDuration(btn)) return true;
      }
    } catch {
      /* ignore */
    }
  }
  return false;
}

export function findOfficialThinkingDurationAnchor(
  root: ParentNode | null | undefined,
): { el: HTMLElement; durationMs: number | null } | null {
  if (!root || typeof root.querySelector !== "function") return null;

  for (const sel of THINKING_BUTTON_SELECTORS) {
    try {
      const el = root.querySelector<HTMLElement>(sel);
      if (!el) continue;
      if (hasOfficialThinkingDuration(el)) {
        return { el, durationMs: parseOfficialThinkingDurationMs(el) };
      }
      if (typeof root.querySelectorAll === "function") {
        const list = root.querySelectorAll<HTMLElement>(sel);
        for (let i = 0; i < list.length; i++) {
          if (list[i] !== el && hasOfficialThinkingDuration(list[i])) {
            return { el: list[i], durationMs: parseOfficialThinkingDurationMs(list[i]) };
          }
        }
      }
    } catch {
      /* ignore minimal test mocks */
    }
  }

  if (typeof root.querySelectorAll === "function") {
    try {
      for (const el of root.querySelectorAll<HTMLElement>("button, [role='button']")) {
        if (el.closest?.(THINKING_ANCHOR_EXCLUDE_SEL)) continue;
        if (hasOfficialThinkingDuration(el)) {
          return { el, durationMs: parseOfficialThinkingDurationMs(el) };
        }
      }
    } catch {
      /* ignore */
    }
  }

  for (const sel of THINKING_HEADER_SELECTORS) {
    try {
      const el = root.querySelector<HTMLElement>(sel);
      if (el && hasOfficialThinkingDuration(el)) {
        return { el, durationMs: parseOfficialThinkingDurationMs(el) };
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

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
  const isCompletedThinkingNode = (el: HTMLElement): boolean =>
    Boolean(el.classList?.contains?.("done") || el.closest?.(".thinking-header.done"));

  for (const sel of THINKING_BUTTON_SELECTORS) {
    const el = root.querySelector<HTMLElement>(sel);
    if (!el) continue;
    if (!hasOfficialThinkingDuration(el)) {
      return { el, mode: "after", isThinking: !isCompletedThinkingNode(el) };
    }
    if (typeof root.querySelectorAll === "function") {
      try {
        const matches = root.querySelectorAll<HTMLElement>(sel);
        for (let i = 0; i < matches.length; i++) {
          if (matches[i] !== el && !hasOfficialThinkingDuration(matches[i])) {
            return { el: matches[i], mode: "after", isThinking: !isCompletedThinkingNode(matches[i]) };
          }
        }
      } catch {
        /* ignore minimal test mocks */
      }
    }
  }
  for (const sel of THINKING_HEADER_SELECTORS) {
    const el = root.querySelector<HTMLElement>(sel);
    if (!el) continue;
    if (!containerHasOfficialThinkingDurationButton(el)) {
      return { el, mode: "inside", isThinking: !isCompletedThinkingNode(el) };
    }
    if (typeof root.querySelectorAll === "function") {
      try {
        const matches = root.querySelectorAll<HTMLElement>(sel);
        for (let i = 0; i < matches.length; i++) {
          if (matches[i] !== el && !containerHasOfficialThinkingDurationButton(matches[i])) {
            return { el: matches[i], mode: "inside", isThinking: !isCompletedThinkingNode(matches[i]) };
          }
        }
      } catch {
        /* ignore minimal test mocks */
      }
    }
  }
  if (typeof root.querySelectorAll === "function") {
    try {
      const iconNoiseSel =
        "mat-icon, gem-icon, svg, style, [aria-hidden='true'], [style*='font-variation-settings'], .google-symbols, .lumi-symbols, .material-icons, .material-symbols-outlined, .material-symbols-rounded";
      for (const el of root.querySelectorAll<HTMLElement>("button, [role='button']")) {
        if (el.closest?.(THINKING_ANCHOR_EXCLUDE_SEL)) continue;
        if (hasOfficialThinkingDuration(el)) continue;
        let rawText = el.textContent ?? "";
        if (typeof el.cloneNode === "function" && el.querySelector?.(iconNoiseSel)) {
          const clone = el.cloneNode(true) as HTMLElement;
          clone.querySelectorAll?.(iconNoiseSel).forEach((n) => n.remove());
          rawText = (clone.textContent ?? "").trim() || (el.getAttribute?.("aria-label") ?? "");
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
  if (key.startsWith("post:")) {
    return isValidDurationKey(key.slice(5));
  }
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
          "model-thoughts, spark-thinking-steps, [data-testid='spark-thinking-steps'], [data-testid='structured-thinking-card'], [data-testid='chat-turn-thinking'], [data-testid='subagents-status-row']",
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
