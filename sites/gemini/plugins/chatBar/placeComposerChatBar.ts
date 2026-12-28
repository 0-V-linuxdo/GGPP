/**
 * Put the GG++ composer button bar inside the composer next to Gemini's model picker
 * or trailing actions. On narrow viewports Gemini moves the model picker into the top
 * page header; keep composer controls anchored inside the composer's trailing actions
 * whenever present, and only fall back to a header picker if the composer has no
 * trailing actions / send button container at all.
 */

const MODE_BUTTON = "[data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button']";

type QueryRoot = {
  querySelector: (sel: string) => Element | null;
  querySelectorAll?: (sel: string) => Iterable<Element>;
};

function isInsideSilentMask(el: Element | null | undefined): boolean {
  if (!el) return false;
  return Boolean(
    (el as HTMLElement).hasAttribute?.("data-ggpp-silent-mask") ||
      el.closest?.("[data-ggpp-silent-mask]"),
  );
}

function queryFirstNonMask<T extends HTMLElement = HTMLElement>(
  root: QueryRoot | null | undefined,
  sel: string,
): T | null {
  if (!root) return null;
  if (typeof root.querySelectorAll === "function") {
    for (const el of Array.from(root.querySelectorAll(sel))) {
      if (!isInsideSilentMask(el)) return el as T;
    }
    return null;
  }
  const first = root.querySelector(sel) as T | null;
  return isInsideSilentMask(first) ? null : first;
}

function modeHost(root: QueryRoot | null | undefined): HTMLElement | null {
  const mode = queryFirstNonMask(root, MODE_BUTTON);
  if (!mode) return null;
  return (mode.closest("bard-mode-switcher") ?? mode.closest(".model-picker-container") ?? mode) as HTMLElement;
}

function searchRootOf(composer: HTMLElement, searchRoot?: QueryRoot | null): QueryRoot | null {
  if (searchRoot) return searchRoot;
  const owner = (composer as HTMLElement & { ownerDocument?: Document | null }).ownerDocument;
  if (owner) return owner;
  if (typeof document !== "undefined") return document;
  return null;
}

function anchorBeforeModeHost(host: HTMLElement, selfBar?: HTMLElement): HTMLElement {
  let cur = host;
  while (
    cur.previousElementSibling &&
    cur.previousElementSibling !== selfBar &&
    ((cur.previousElementSibling as HTMLElement).classList?.contains("ggpp-ms") ||
      (selfBar && (cur.previousElementSibling as HTMLElement).classList?.contains("ggpp-chatbar")))
  ) {
    cur = cur.previousElementSibling as HTMLElement;
  }
  return cur;
}

function alreadyHasBar(host: HTMLElement, bar: HTMLElement): boolean {
  const anchor = anchorBeforeModeHost(host);
  const prev = anchor.previousElementSibling as HTMLElement | null;
  return !!prev && prev !== bar && !!prev.classList?.contains("ggpp-chatbar");
}

export function placeComposerChatBar(
  bar: HTMLElement,
  composer: HTMLElement,
  searchRoot?: QueryRoot | null,
): void {
  const inComposer = modeHost(composer);
  if (inComposer && composer.contains(inComposer)) {
    const anchor = anchorBeforeModeHost(inComposer, bar);
    if (anchor.previousElementSibling !== bar) anchor.before(bar);
    return;
  }

  const sendBox = composer.querySelector<HTMLElement>("[data-test-id='send-button-container'], [data-testid='send-button-container']");
  const sendIcon = composer.querySelector<HTMLElement>("gem-icon-button.send-button");
  const sendBtn = sendBox?.querySelector<HTMLElement>("button") ?? sendIcon?.querySelector<HTMLElement>("button");
  let trailing =
    queryFirstNonMask(composer, ".trailing-actions-wrapper") ??
    queryFirstNonMask(composer, "[class*='trailing-actions']") ??
    sendBtn?.parentElement ??
    sendBox ??
    sendIcon ??
    null;

  // React + StyleX Island composer (`[data-chat-composer-dock] > ... > form > div` 3-col grid: [+, editor, trailing])
  if (!trailing) {
    const form = composer.matches?.("form") ? composer : composer.querySelector<HTMLElement>("form");
    const grid = queryFirstNonMask(form, ":scope > div");
    const islandActionBtn = form?.querySelector<HTMLElement>(
      "button[data-test-id='stop-button'], button[data-testid='stop-button'], button[type='submit'], button[aria-label='Dictate'], button[aria-label*='Microphone' i], button[aria-label*='语音输入'], button[aria-label*='語音輸入'], button[aria-label*='听写'], button[aria-label*='聽寫'], button[aria-label*='麦克风'], button[aria-label*='麥克風'], button:has([fonticon='mic'], [data-mat-icon-name='mic']), button[aria-label*='Send' i], button[aria-label*='Submit' i], button[aria-label*='Steer' i], button[aria-label*='发送'], button[aria-label*='傳送'], button[aria-label*='提交'], button[aria-label*='引导'], button[aria-label*='引導']",
    );
    if (islandActionBtn && grid && grid.contains(islandActionBtn)) {
      let cur: HTMLElement | null = islandActionBtn;
      while (cur && cur.parentElement && cur.parentElement !== grid) cur = cur.parentElement;
      if (cur && cur.parentElement === grid) trailing = cur;
    } else if (grid && grid.children.length >= 3) {
      trailing = grid.children[grid.children.length - 1] as HTMLElement;
    } else if (islandActionBtn?.parentElement) {
      trailing = islandActionBtn.parentElement;
    }
  }

  if (trailing && trailing !== bar && composer.contains(trailing)) {
    if (trailing.firstElementChild !== bar) trailing.prepend(bar);
    return;
  }

  const headerHost = modeHost(searchRootOf(composer, searchRoot));
  if (headerHost && !composer.contains(headerHost)) {
    const otherComposer = headerHost.closest("input-container, [data-chat-composer-dock]");
    if (!otherComposer && !alreadyHasBar(headerHost, bar)) {
      const anchor = anchorBeforeModeHost(headerHost);
      if (anchor.previousElementSibling !== bar) anchor.before(bar);
      return;
    }
  }

  if (!bar.isConnected || !composer.contains(bar)) composer.append(bar);
}
