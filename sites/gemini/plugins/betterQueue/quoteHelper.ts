/** Helpers for locating, reading, and dismissing Gemini's native composer quote pill (`↳ ...`). */

const NATIVE_QUOTE_SEL = [
  "[data-testid='composer-quote-banner']",
  "[data-test-id='composer-quote-banner']",
  "quoted-text",
  "selection-quote",
  "reply-preview",
  "[data-test-id*='quote' i]",
  "[data-testid*='quote' i]",
  "[class*='quoted-text' i]",
  "[class*='quote-container' i]",
  "[class*='quote-preview' i]",
  "[class*='quote-bar' i]",
  "[class*='quote-chip' i]",
  "[class*='quote-pill' i]",
  "[class*='quoted-reply' i]",
  "[class*='selection-quote' i]",
  "[class*='reply-context' i]",
  "[class*='reply-preview' i]",
  "[class*='reply-bar' i]",
  "[aria-label*='quote' i]",
  "[aria-label*='引用']",
  "[class*='quote' i]",
].join(", ");

const EXPLICIT_DISMISS_BTN_SEL = [
  "[data-testid='composer-quote-banner-dismiss']",
  "[data-test-id='composer-quote-banner-dismiss']",
  "button[data-testid*='quote'][data-testid*='dismiss']",
  "button[data-test-id*='quote'][data-test-id*='dismiss']",
].join(", ");

const QUOTE_ICON_SEL = [
  "[fonticon='subdirectory_arrow_right']",
  "[data-mat-icon-name='subdirectory_arrow_right']",
  "[fonticon='format_quote']",
  "[data-mat-icon-name='format_quote']",
  "mat-icon",
  "gem-icon",
  ".lumi-symbols",
  ".google-symbols",
  ".material-icons",
  ".material-symbols-outlined",
  ".material-symbols-rounded",
  "span[aria-hidden='true']",
].join(", ");

const IGNORED_ANCESTOR_SEL = [
  "[data-ggpp-silent-mask]",
  "[data-ggpp-own]",
  "rich-textarea",
  ".ql-editor",
  "[data-lexical-editor='true']",
  "[data-test-id='prompt-input']",
  ".ggpp-q",
  ".ggpp-q-slot",
  ".ggpp-chatbar",
  ".ggpp-ms",
  "#ggpp-layer",
  ".leading-actions-wrapper",
  ".trailing-actions-wrapper",
  "user-query",
  "[data-test-id='user-query']",
  "[data-testid='user-query']",
  "[data-testid='user-submitted-quote']",
  "[data-testid='user-submitted-quotes']",
  "model-response",
  "[data-test-id='model-response']",
  "[data-testid='model-response']",
  "message-content",
  "[data-model-response-turn-id]",
  "[data-chat-scrollport]",
  "chat-history",
  "infinite-scroller",
].join(", ");

const CHROME_REMOVE_SEL = [
  "mat-icon",
  "gem-icon",
  "svg",
  "button",
  "[role='button']",
  "[aria-hidden='true']",
  ".lumi-symbols",
  ".google-symbols",
  ".material-icons",
  ".material-symbols-outlined",
  ".material-symbols-rounded",
  "[fonticon]",
  "[data-mat-icon-name]",
].join(", ");

const EDITOR_WRAPPER_SEL = "rich-textarea, .ql-editor, input-area-v2, [data-lexical-editor='true'], [data-test-id='prompt-input']";
const TOP_LEVEL_TAGS = new Set(["BODY", "HTML", "MAIN", "APP-ROOT"]);
const QUOTE_ICON_RE = /^(?:subdirectory_arrow_right|format_quote|reply)$/i;
const CLOSE_LIGATURE_RE = /^(?:close|clear|cancel)$/i;
const DISMISS_LABEL_RE = /remove|delete|cancel|close|clear|dismiss|×|✕|✖|移除|删除|刪除|取消|关闭|關閉/i;
const NON_DISMISS_ACTION_RE = /\b(?:send|submit|steer|dictate|mic|microphone|upload|attach|plus|menu)\b|发送|傳送|提交|語音|语音|開啟輸入選單|打开输入菜单/i;

/** Strip icon ligature names, UI arrows, NBSP/zero-width noise, and extra whitespace from native quote text. */
export function cleanNativeQuoteText(raw: string): string {
  const normalized = raw
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/\b(?:subdirectory_arrow_right|format_quote|close|clear|cancel)\b/gi, "");

  const lines = normalized.split("\n").map((line) => line.replace(/[ \t]+/g, " ").trim());

  let start = 0;
  while (start < lines.length && !lines[start]) start++;
  let end = lines.length;
  while (end > start && !lines[end - 1]) end--;

  const out: string[] = [];
  for (let i = start; i < end; i++) {
    let line = lines[i];
    if (out.length === 0) line = line.replace(/^[↳↪]\s*/, "").trim();
    if (!line) {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
    } else {
      out.push(line);
    }
  }
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out.join("\n").trim();
}

function isVisuallyHiddenStyle(el: Element): boolean {
  const htmlEl = el as HTMLElement;
  if (htmlEl.hidden === true) return true;
  if (htmlEl.style?.display === "none" || htmlEl.style?.visibility === "hidden") return true;
  return false;
}

function isHiddenEl(el: Element): boolean {
  if (isVisuallyHiddenStyle(el)) return true;
  if (el.getAttribute?.("aria-hidden") === "true") return true;
  return false;
}

const COMPOSER_SHELL_TAGS = new Set(["BODY", "HTML", "MAIN", "APP-ROOT", "INPUT-CONTAINER", "INPUT-AREA-V2", "FORM"]);

function isOwnGgppWidgetAncestor(el: Element): boolean {
  let cur: Element | null = el;
  while (cur) {
    const tag = (cur.tagName ?? "").toUpperCase();
    if (COMPOSER_SHELL_TAGS.has(tag) || cur.hasAttribute?.("data-chat-composer-dock")) {
      return false;
    }
    const cls = typeof (cur as HTMLElement).className === "string" ? (cur as HTMLElement).className : "";
    if (
      /\bggpp-/.test(cls) &&
      !/\b(?:input-area|text-input-field)\b/.test(cls)
    ) {
      return true;
    }
    cur = cur.parentElement ?? null;
  }
  return false;
}

function isIgnored(el: Element): boolean {
  if (isHiddenEl(el)) return true;
  if (isOwnGgppWidgetAncestor(el)) return true;
  if (el.closest?.(IGNORED_ANCESTOR_SEL)) return true;
  return false;
}

function isIconIgnored(el: Element): boolean {
  if (isVisuallyHiddenStyle(el)) return true;
  if (isOwnGgppWidgetAncestor(el)) return true;
  if (el.closest?.(IGNORED_ANCESTOR_SEL)) return true;
  return false;
}

function isStandaloneControl(el: Element): boolean {
  const tag = (el.tagName ?? "").toUpperCase();
  if (tag === "BUTTON" || tag === "INPUT" || tag === "TEXTAREA" || tag === "SVG") return true;
  if (el.getAttribute?.("role") === "button") return true;
  if (el.closest?.("button, [role='button']")) return true;
  return false;
}

function isQuoteIcon(el: Element): boolean {
  const fonticon = (el.getAttribute?.("fonticon") ?? "").trim();
  const matName = (el.getAttribute?.("data-mat-icon-name") ?? "").trim();
  if (QUOTE_ICON_RE.test(fonticon) || QUOTE_ICON_RE.test(matName)) return true;
  const text = (el.textContent ?? "").trim();
  return QUOTE_ICON_RE.test(text);
}

function extractCleanTextFromEl(el: Element): string {
  if (typeof el.cloneNode === "function") {
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll?.(CHROME_REMOVE_SEL).forEach((n) => n.remove?.());
    const cleaned = cleanNativeQuoteText(clone.textContent ?? "");
    if (cleaned) return cleaned;
  }
  return cleanNativeQuoteText(el.textContent ?? "");
}

function queryAllMatches(root: Element, selector: string): HTMLElement[] {
  const out: HTMLElement[] = [];
  const seen = new Set<Element>();
  const add = (el: Element | null | undefined) => {
    if (!el || seen.has(el)) return;
    seen.add(el);
    out.push(el as HTMLElement);
  };
  if (typeof root.matches === "function") {
    try {
      if (root.matches(selector)) add(root);
    } catch {
      // Ignore selector syntax errors in minimal mock environments.
    }
  }
  const list = root.querySelectorAll?.<HTMLElement>(selector);
  if (list) {
    for (const el of Array.from(list)) add(el);
  }
  if (!out.length) {
    const single = root.querySelector?.<HTMLElement>(selector);
    if (single) add(single);
  }
  return out;
}

function collectSearchRoots(composer: Element): Element[] {
  const roots: Element[] = [];
  const seen = new Set<Element>();
  const add = (el: Element | null | undefined) => {
    if (!el || seen.has(el)) return;
    seen.add(el);
    roots.push(el);
  };

  add(composer);

  const inputContainer = composer.closest?.("input-container, [data-chat-composer-dock]");
  if (inputContainer) add(inputContainer);

  const anchor = inputContainer ?? composer;
  let prev = anchor.previousElementSibling;
  for (let i = 0; prev && i < 2; i++, prev = prev.previousElementSibling) {
    if (!isIgnored(prev) && !prev.querySelector?.("user-query, model-response, [data-test-id='user-query'], [data-test-id='model-response'], chat-history, infinite-scroller, [data-chat-scrollport]")) {
      add(prev);
    }
  }

  const parent = anchor.parentElement;
  if (parent && !TOP_LEVEL_TAGS.has((parent.tagName ?? "").toUpperCase()) && !parent.closest?.("chat-history, infinite-scroller")) {
    add(parent);
  }

  return roots;
}

function findQuoteInRoot(root: Element): HTMLElement | null {
  for (const cand of queryAllMatches(root, NATIVE_QUOTE_SEL)) {
    if (isIgnored(cand) || isStandaloneControl(cand)) continue;
    if (cand.querySelector?.(EDITOR_WRAPPER_SEL)) continue;
    if (extractCleanTextFromEl(cand)) return cand;
  }

  for (const ic of queryAllMatches(root, QUOTE_ICON_SEL)) {
    if (!isQuoteIcon(ic) || isIconIgnored(ic) || ic.closest?.("button, [role='button']")) continue;
    let host: HTMLElement | null = ic.parentElement;
    for (let depth = 0; host && host !== root && depth < 6; depth++, host = host.parentElement) {
      if (isIgnored(host) || host.querySelector?.(EDITOR_WRAPPER_SEL)) break;
      if (extractCleanTextFromEl(host)) return host;
    }
    if (host === root && !isIgnored(root) && !root.querySelector?.(EDITOR_WRAPPER_SEL) && extractCleanTextFromEl(root)) {
      return root as HTMLElement;
    }
  }

  return null;
}

/**
 * Locate Gemini's native quote pill inside `composer` (including outside `input-area-v2`
 * inside `input-container`, or as a sibling bar directly above the composer), while
 * strictly ignoring `.ql-editor`, GG++ nodes, and chat history messages.
 */
export function findComposerNativeQuoteEl(composer: Element | null | undefined): HTMLElement | null {
  if (!composer) return null;
  for (const root of collectSearchRoots(composer)) {
    const found = findQuoteInRoot(root);
    if (found) return found;
  }
  return null;
}

/** Extract clean quoted text from Gemini's native composer quote pill, or empty string if absent. */
export function readComposerNativeQuote(composer: Element | null | undefined): string {
  const el = findComposerNativeQuoteEl(composer);
  if (!el) return "";
  return extractCleanTextFromEl(el);
}

function hasCloseGlyphSpan(btn: Element): boolean {
  const spans = btn.querySelectorAll?.("span, mat-icon, gem-icon, i") ?? [];
  for (const s of Array.from(spans)) {
    const childrenLen = (s as HTMLElement).children?.length ?? 0;
    if (childrenLen === 0 && CLOSE_LIGATURE_RE.test((s.textContent ?? "").trim())) {
      return true;
    }
  }
  return false;
}

function findDismissButton(container: Element, opts?: { requireExplicitOrLabel?: boolean }): HTMLElement | null {
  try {
    const explicit = container.querySelector?.<HTMLElement>(EXPLICIT_DISMISS_BTN_SEL);
    if (explicit && !isHiddenEl(explicit)) return explicit;
  } catch {
    // Ignore selector syntax errors in minimal mock environments.
  }

  const btns = container.querySelectorAll?.<HTMLElement>("button, [role='button']") ?? [];
  let unlabeledFallback: HTMLElement | null = null;
  for (const b of Array.from(btns)) {
    if (isHiddenEl(b)) continue;
    if (isOwnGgppWidgetAncestor(b) || b.closest?.(IGNORED_ANCESTOR_SEL)) continue;
    const testId = `${b.getAttribute?.("data-testid") ?? ""} ${b.getAttribute?.("data-test-id") ?? ""}`.toLowerCase();
    if (testId.includes("quote") && testId.includes("dismiss")) return b;
    const label = [
      b.getAttribute?.("aria-label") ?? "",
      b.getAttribute?.("title") ?? "",
      b.title ?? "",
      b.textContent ?? "",
      b.getAttribute?.("fonticon") ?? "",
      b.getAttribute?.("data-mat-icon-name") ?? "",
    ]
      .join(" ")
      .toLowerCase();
    if (NON_DISMISS_ACTION_RE.test(label) && !DISMISS_LABEL_RE.test(label)) continue;
    const hasCloseIcon =
      hasCloseGlyphSpan(b) ||
      !!b.querySelector?.(
        "[fonticon='close'], [data-mat-icon-name='close'], [fonticon='clear'], [data-mat-icon-name='clear'], [fonticon='cancel'], [data-mat-icon-name='cancel']",
      );
    if (hasCloseIcon || DISMISS_LABEL_RE.test(label)) {
      return b;
    }
    if (!opts?.requireExplicitOrLabel && !unlabeledFallback && !label.trim()) {
      unlabeledFallback = b;
    }
  }
  return unlabeledFallback;
}

/** Dismiss Gemini's native composer quote pill if it exposes a close/remove button (inline or on its immediate wrapper). */
export function clearComposerNativeQuote(composer: Element | null | undefined): boolean {
  if (!composer) return false;
  for (const root of collectSearchRoots(composer)) {
    try {
      const explicit = root.querySelector?.<HTMLElement>(EXPLICIT_DISMISS_BTN_SEL);
      if (
        explicit &&
        !isHiddenEl(explicit) &&
        !isOwnGgppWidgetAncestor(explicit) &&
        !explicit.closest?.(IGNORED_ANCESTOR_SEL)
      ) {
        explicit.click();
        return true;
      }
    } catch {
      /* ignore */
    }
  }

  const el = findComposerNativeQuoteEl(composer);
  if (!el) return false;

  const directBtn = findDismissButton(el);
  if (directBtn) {
    directBtn.click();
    return true;
  }

  let parent = el.parentElement;
  for (let depth = 0; parent && depth < 3; depth++, parent = parent.parentElement) {
    if (parent === composer || (parent.tagName ?? "").toUpperCase() === "INPUT-CONTAINER") break;
    if (isIgnored(parent)) break;
    const sharesEditor = !!parent.querySelector?.(EDITOR_WRAPPER_SEL);
    const siblingBtn = findDismissButton(parent, { requireExplicitOrLabel: sharesEditor });
    if (siblingBtn) {
      siblingBtn.click();
      return true;
    }
    if (sharesEditor) break;
  }

  return false;
}
