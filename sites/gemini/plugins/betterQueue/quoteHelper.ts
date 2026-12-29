/** Helpers for locating, reading, and dismissing Gemini's native composer quote pill (`↳ ...`). */

const EXPLICIT_QUOTE_BANNER_SEL = "[data-testid='composer-quote-banner'], [data-test-id='composer-quote-banner']";
const QUOTE_CONTAINER_ONLY_SEL =
  "[data-testid='composer-quote-banner-list'], [data-test-id='composer-quote-banner-list'], [data-testid='composer-quote-cap-alert'], [data-test-id='composer-quote-cap-alert']";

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
  "[data-testid='prompt-input']",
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
  "[data-test-id='user-submitted-quote']",
  "[data-testid='user-submitted-quotes']",
  "[data-test-id='user-submitted-quotes']",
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

const EDITOR_WRAPPER_SEL = "rich-textarea, .ql-editor, input-area-v2, [data-lexical-editor='true'], [data-test-id='prompt-input'], [data-testid='prompt-input']";
const TOP_LEVEL_TAGS = new Set(["BODY", "HTML", "MAIN", "APP-ROOT"]);
const QUOTE_ICON_RE = /^(?:subdirectory_arrow_right|format_quote|reply)$/i;
const CLOSE_LIGATURE_RE = /^(?:close|clear|cancel)$/i;
const DISMISS_LABEL_RE = /remove|delete|cancel|close|clear|dismiss|×|✕|✖|移除|删除|刪除|取消|关闭|關閉|清除|清空|舍弃|捨棄/i;
const NON_DISMISS_ACTION_RE = /\b(?:send|submit|steer|stop|dictate|mic|microphone|upload|attach|plus|menu)\b|发送|傳送|提交|引导|引導|停止|中止|語音|语音|听写|聽寫|麦克风|麥克風|開啟輸入選單|打开输入菜单/i;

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

function isQuoteContainerOnlyEl(el: Element): boolean {
  const tid = `${el.getAttribute?.("data-testid") ?? ""} ${el.getAttribute?.("data-test-id") ?? ""}`.toLowerCase();
  if (tid.includes("composer-quote-cap-alert")) return true;
  if (tid.includes("composer-quote-banner-list")) {
    try {
      return Boolean(el.querySelector?.(EXPLICIT_QUOTE_BANNER_SEL));
    } catch {
      return false;
    }
  }
  return false;
}

function findQuoteBannersInRoot(root: Element): HTMLElement[] {
  const explicit: HTMLElement[] = [];
  for (const cand of queryAllMatches(root, EXPLICIT_QUOTE_BANNER_SEL)) {
    if (isIgnored(cand) || isStandaloneControl(cand)) continue;
    if (cand.querySelector?.(EDITOR_WRAPPER_SEL)) continue;
    if (extractCleanTextFromEl(cand)) explicit.push(cand);
  }
  if (explicit.length > 0) return explicit;
  return [];
}

function findQuoteInRoot(root: Element): HTMLElement | null {
  const explicit = findQuoteBannersInRoot(root);
  if (explicit.length > 0) return explicit[0];

  for (const cand of queryAllMatches(root, NATIVE_QUOTE_SEL)) {
    if (isIgnored(cand) || isStandaloneControl(cand) || isQuoteContainerOnlyEl(cand)) continue;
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

/** Extract clean quoted text from Gemini's native composer quote pill(s), or empty string if absent. */
export function readComposerNativeQuote(composer: Element | null | undefined): string {
  if (!composer) return "";
  for (const root of collectSearchRoots(composer)) {
    const banners = findQuoteBannersInRoot(root);
    if (banners.length > 0) {
      const texts = banners.map((b) => extractCleanTextFromEl(b)).filter(Boolean);
      if (texts.length > 0) return texts.join("\n");
    }
  }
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

function callPageFn(target: any, fn: unknown, ...args: unknown[]): boolean {
  if (typeof fn !== "function") return false;
  try {
    (fn as (...a: unknown[]) => unknown).apply(target, args);
    return true;
  } catch {
    return false;
  }
}

function clearComposerNativeQuoteViaFiber(composer: Element): boolean {
  const roots = collectSearchRoots(composer);
  const seeds: Element[] = [];
  const seenSeeds = new Set<Element>();
  const addSeed = (el: Element | null | undefined) => {
    if (!el || seenSeeds.has(el)) return;
    seenSeeds.add(el);
    seeds.push(el);
  };

  for (const r of roots) {
    try {
      const listEl = r.querySelector?.(QUOTE_CONTAINER_ONLY_SEL);
      if (listEl && !isOwnGgppWidgetAncestor(listEl) && !listEl.closest?.(IGNORED_ANCESTOR_SEL)) {
        addSeed(listEl);
      }
      const banners = r.querySelectorAll?.(EXPLICIT_QUOTE_BANNER_SEL) ?? [];
      for (const b of Array.from(banners)) {
        if (!isHiddenEl(b) && !isOwnGgppWidgetAncestor(b) && !b.closest?.(IGNORED_ANCESTOR_SEL)) {
          addSeed(b);
        }
      }
      addSeed(r.querySelector?.("[data-lexical-editor='true']"));
      addSeed(r.querySelector?.("form"));
      addSeed(r.closest?.("[data-chat-composer-dock], form"));
    } catch {
      /* ignore */
    }
    addSeed(r);
  }

  let cleared = false;
  let dismissedSnack = false;
  let dismissedCap = false;

  const inspectObject = (obj: any) => {
    if (!obj || typeof obj !== "object") return;
    if (!cleared && typeof obj.onDismissReplyQuote === "function") {
      if (callPageFn(obj, obj.onDismissReplyQuote)) cleared = true;
    }
    if (
      !cleared &&
      typeof obj.clearQuotes === "function" &&
      (Array.isArray(obj.quotes) || typeof obj.stageQuote === "function" || typeof obj.removeQuoteAt === "function")
    ) {
      if (callPageFn(obj, obj.clearQuotes)) cleared = true;
    }
    if (!dismissedCap && typeof obj.onDismissReplyQuotesCapAlert === "function") {
      if (callPageFn(obj, obj.onDismissReplyQuotesCapAlert)) dismissedCap = true;
    }
    if (
      !dismissedCap &&
      typeof obj.dismissCapAlert === "function" &&
      (Array.isArray(obj.quotes) || typeof obj.clearQuotes === "function")
    ) {
      if (callPageFn(obj, obj.dismissCapAlert)) dismissedCap = true;
    }
    if (!dismissedSnack && typeof obj.dismissSnack === "function") {
      if (callPageFn(obj, obj.dismissSnack, "composer-quote-removed-snackbar")) dismissedSnack = true;
    }
  };

  for (const seed of seeds) {
    let f = getReactFiberFromNode(seed);
    let step = 0;
    while (f && step < 95) {
      try {
        inspectObject(f.memoizedProps);
        if (f.ref && typeof f.ref === "object") inspectObject(f.ref.current);
        if (f.memoizedProps?.ref && typeof f.memoizedProps.ref === "object") {
          inspectObject(f.memoizedProps.ref.current);
        }
        let h = f.memoizedState;
        let hi = 0;
        while (h && hi < 60 && !cleared) {
          const ms = h.memoizedState;
          if (ms && typeof ms === "object") {
            inspectObject(ms);
            if (ms.current && typeof ms.current === "object") inspectObject(ms.current);
          }
          h = h.next;
          hi++;
        }
      } catch {
        /* ignore */
      }
      if (cleared && (dismissedSnack || step > 45)) break;
      f = f.return;
      step++;
    }
    if (cleared) return true;
  }

  return false;
}

/**
 * Dismiss Gemini's native composer quote pill(s).
 * Prefers invoking Neon Island's React Fiber `onDismissReplyQuote` / `clearQuotes` directly
 * (clearing all staged quotes atomically without triggering the 5s undo snackbar or stealing focus),
 * and falls back to clicking all matching DOM dismiss buttons in reverse order.
 */
export function clearComposerNativeQuote(composer: Element | null | undefined): boolean {
  if (!composer) return false;

  if (clearComposerNativeQuoteViaFiber(composer)) {
    return true;
  }

  const clickedBtns = new Set<HTMLElement>();
  let clickedAny = false;

  // Click explicit dismiss buttons in reverse order so multi-quote list indices don't shift in batched React updates.
  for (let round = 0; round < 8; round++) {
    const roundBtns: HTMLElement[] = [];
    const seenRoundBtns = new Set<HTMLElement>();
    for (const root of collectSearchRoots(composer)) {
      try {
        const matches = queryAllMatches(root, EXPLICIT_DISMISS_BTN_SEL);
        for (const btn of matches) {
          if (
            clickedBtns.has(btn) ||
            seenRoundBtns.has(btn) ||
            isHiddenEl(btn) ||
            isOwnGgppWidgetAncestor(btn) ||
            btn.closest?.(IGNORED_ANCESTOR_SEL)
          ) {
            continue;
          }
          seenRoundBtns.add(btn);
          roundBtns.push(btn);
        }
      } catch {
        /* ignore */
      }
    }
    if (roundBtns.length === 0) break;
    for (let i = roundBtns.length - 1; i >= 0; i--) {
      const btn = roundBtns[i];
      clickedBtns.add(btn);
      btn.click();
      clickedAny = true;
    }
    if (!findComposerNativeQuoteEl(composer)) break;
  }
  if (clickedAny) return true;

  for (let round = 0; round < 8; round++) {
    const el = findComposerNativeQuoteEl(composer);
    if (!el) break;

    let clickedRound = false;
    const directBtn = findDismissButton(el);
    if (directBtn && !clickedBtns.has(directBtn)) {
      clickedBtns.add(directBtn);
      directBtn.click();
      clickedAny = true;
      clickedRound = true;
    } else {
      let parent = el.parentElement;
      for (let depth = 0; parent && depth < 3; depth++, parent = parent.parentElement) {
        if (parent === composer) break;
        if (isIgnored(parent)) break;
        const isInputContainer = (parent.tagName ?? "").toUpperCase() === "INPUT-CONTAINER";
        const sharesEditor = isInputContainer || !!parent.querySelector?.(EDITOR_WRAPPER_SEL);
        const siblingBtn = findDismissButton(parent, { requireExplicitOrLabel: sharesEditor });
        if (siblingBtn && !clickedBtns.has(siblingBtn)) {
          clickedBtns.add(siblingBtn);
          siblingBtn.click();
          clickedAny = true;
          clickedRound = true;
          break;
        }
        if (sharesEditor) break;
      }
    }
    if (!clickedRound) break;
  }

  return clickedAny;
}

export function normalizeQuoteComparableText(raw: string): string {
  return cleanNativeQuoteText(raw).replace(/\s+/g, " ").trim();
}

function quotePayloadsMatch(
  cur: import("./store").NativeQuotePayload,
  snap: import("./store").NativeQuotePayload,
): boolean {
  if (cur.requestId && snap.requestId && cur.requestId !== snap.requestId) return false;
  if (cur.conversationId && snap.conversationId && cur.conversationId !== snap.conversationId) return false;
  const a = normalizeQuoteComparableText(cur.quotedText);
  const b = normalizeQuoteComparableText(snap.quotedText);
  if (!a || !b) return false;
  if (a === b) return true;
  // Tolerate DOM ellipsis truncation on long quotes when fiber metadata was unavailable on one side.
  const stripEllipsis = (s: string) => s.replace(/(?:\.\.\.|…)+$/, "").trim();
  const sa = stripEllipsis(a);
  const sb = stripEllipsis(b);
  if (sa.length >= 12 && sb.length >= 12) {
    return sa.startsWith(sb) || sb.startsWith(sa);
  }
  return false;
}

/**
 * Return `true` when the composer currently has one or more native quote(s) and EVERY staged quote
 * belongs to `snapshotPayloads` captured before send. This safely allows clearing full or partial
 * residual quotes from a multi-quote send while never dismissing a brand-new quote staged by the user.
 */
export function areComposerQuotesSubsetOf(
  composer: Element | null | undefined,
  snapshotPayloads: readonly import("./store").NativeQuotePayload[],
): boolean {
  if (!composer || snapshotPayloads.length === 0) return false;
  const current = readComposerNativeQuotePayloads(composer);
  if (current.length === 0) return false;
  return current.every((cur) => snapshotPayloads.some((snap) => quotePayloadsMatch(cur, snap)));
}

function unwrapDomNode(el: Element | null | undefined): any {
  if (!el) return null;
  try {
    return (el as any).wrappedJSObject ?? el;
  } catch {
    return el;
  }
}

function getReactFiberFromNode(el: Element | null | undefined): any {
  const raw = unwrapDomNode(el);
  if (!raw || typeof raw !== "object") return null;
  try {
    for (const k of Object.keys(raw)) {
      if (k.startsWith("__reactFiber$")) return raw[k];
    }
  } catch {
    /* ignore Xray/sandbox errors */
  }
  return null;
}

function sanitizeQuoteRecord(raw: unknown): import("./store").NativeQuotePayload | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const text = typeof r.quotedText === "string" ? r.quotedText.trim() : "";
  if (!text) return null;
  const optStr = (v: unknown, trim = false) => {
    if (typeof v !== "string") return undefined;
    const s = trim ? v.trim() : v;
    return s.length > 0 ? s : undefined;
  };
  const prefixContext = optStr(r.prefixContext, false);
  const suffixContext = optStr(r.suffixContext, false);
  const requestId = optStr(r.requestId, true);
  const conversationId = optStr(r.conversationId, true);
  const targetBubbleId = optStr(r.targetBubbleId, true);
  return {
    quotedText: text,
    ...(prefixContext ? { prefixContext } : {}),
    ...(suffixContext ? { suffixContext } : {}),
    ...(requestId ? { requestId } : {}),
    ...(conversationId ? { conversationId } : {}),
    ...(targetBubbleId ? { targetBubbleId } : {}),
    ...(r.allowMultiple === true ? { allowMultiple: true } : {}),
  };
}

/**
 * Capture structured native quote payload(s) (`quotedText`, `requestId`, `conversationId`,
 * `prefixContext`, `suffixContext`) from Neon Island's React composer / quote banner fibers,
 * falling back to `[{ quotedText }]` from DOM text when React fiber state is unavailable.
 */
export function readComposerNativeQuotePayloads(
  composer: Element | null | undefined,
): import("./store").NativeQuotePayload[] {
  if (!composer) return [];
  const collected: import("./store").NativeQuotePayload[] = [];
  const pushUnique = (cand: unknown) => {
    const clean = sanitizeQuoteRecord(cand);
    if (!clean) return;
    const exists = collected.some(
      (q) =>
        q.quotedText === clean.quotedText &&
        (q.requestId ?? "") === (clean.requestId ?? "") &&
        (q.conversationId ?? "") === (clean.conversationId ?? ""),
    );
    if (!exists && collected.length < 5) collected.push(clean);
  };

  const roots = collectSearchRoots(composer);
  const fiberSeeds: Element[] = [];
  for (const r of roots) {
    try {
      const banners = r.querySelectorAll?.("[data-testid='composer-quote-banner'], [data-test-id='composer-quote-banner']") ?? [];
      for (const b of Array.from(banners)) {
        if (!isHiddenEl(b) && !isOwnGgppWidgetAncestor(b) && !b.closest?.(IGNORED_ANCESTOR_SEL)) {
          fiberSeeds.push(b);
        }
      }
      const ed = r.querySelector?.("[data-lexical-editor='true'], form");
      if (ed) fiberSeeds.push(ed);
    } catch {
      /* ignore */
    }
    fiberSeeds.push(r);
  }

  for (const seed of fiberSeeds) {
    let f = getReactFiberFromNode(seed);
    let step = 0;
    while (f && step < 75) {
      try {
        const props = f.memoizedProps;
        if (props && typeof props === "object") {
          const ctxArr = props.highlightToAskContext?.quotedContexts;
          if (Array.isArray(ctxArr) && ctxArr.length > 0) {
            for (const item of ctxArr) pushUnique(item);
            if (collected.length > 0) return collected;
          }
          if (Array.isArray(props.quotes) && props.quotes.length > 0) {
            for (const item of props.quotes) pushUnique(item);
            if (collected.length > 0) return collected;
          }
          if (props.quote && typeof props.quote === "object") {
            pushUnique(props.quote);
          }
        }
      } catch {
        /* ignore */
      }
      f = f.return;
      step++;
    }
    if (collected.length > 0) return collected;
  }

  const domText = readComposerNativeQuote(composer);
  return domText ? [{ quotedText: domText }] : [];
}

function findIslandQuoteSetter(
  composer: Element | null | undefined,
): ((payload: import("./store").NativeQuotePayload) => void) | null {
  const doc = composer?.ownerDocument ?? (typeof document !== "undefined" ? document : null);
  const seeds: Array<Element | null | undefined> = [
    composer?.querySelector?.("[data-lexical-editor='true']"),
    composer?.closest?.("form") ?? composer?.querySelector?.("form"),
    composer,
    doc?.querySelector?.("[data-chat-composer-dock]"),
    doc?.querySelector?.("[data-chat-island-root], main"),
  ];

  for (const seed of seeds) {
    let f = getReactFiberFromNode(seed);
    let step = 0;
    while (f && step < 95) {
      try {
        const props = f.memoizedProps;
        const candidates = [props?.value, props, props?.ref?.current];
        for (const obj of candidates) {
          if (!obj || typeof obj !== "object") continue;
          if (typeof obj.quoteIntoComposer === "function") {
            const target = obj;
            return (p) => target.quoteIntoComposer(p);
          }
          if (typeof obj.stageReplyQuote === "function") {
            const target = obj;
            return (p) => target.stageReplyQuote(p);
          }
        }
      } catch {
        /* ignore */
      }
      f = f.return;
      step++;
    }
  }
  return null;
}

/**
 * Programmatically stage native Gemini quote(s) back into Neon Island's composer state
 * so queued messages submit with genuine `[data-testid="user-submitted-quote"]` metadata
 * instead of degrading into `> ...` Markdown text. Returns `true` once the native quote
 * banner is verified in the composer DOM.
 */
export async function restoreComposerNativeQuotes(
  quotes: readonly import("./store").NativeQuotePayload[],
  composer: Element | null | undefined,
): Promise<boolean> {
  const valid = quotes.map((q) => sanitizeQuoteRecord(q)).filter((q): q is import("./store").NativeQuotePayload => q !== null);
  if (!valid.length || !composer) return false;
  const setter = findIslandQuoteSetter(composer);
  if (!setter) return false;

  if (readComposerNativeQuote(composer)) {
    clearComposerNativeQuote(composer);
    await new Promise((r) => setTimeout(r, 20));
  }

  const pageWin =
    (typeof (globalThis as any).unsafeWindow !== "undefined" ? (globalThis as any).unsafeWindow : null) ??
    composer.ownerDocument?.defaultView ??
    null;
  const cloneFn = typeof (globalThis as any).cloneInto === "function" ? (globalThis as any).cloneInto : null;

  try {
    const multi = valid.length > 1;
    for (const q of valid) {
      const arg = multi ? { ...q, allowMultiple: true } : { ...q };
      const marshaled = cloneFn && pageWin ? cloneFn(arg, pageWin) : arg;
      setter(marshaled);
    }
  } catch {
    return false;
  }

  const deadline = Date.now() + 260;
  while (Date.now() < deadline) {
    if (findComposerNativeQuoteEl(composer) || readComposerNativeQuote(composer)) {
      return true;
    }
    await new Promise((r) => setTimeout(r, 16));
  }
  return Boolean(findComposerNativeQuoteEl(composer) || readComposerNativeQuote(composer));
}
