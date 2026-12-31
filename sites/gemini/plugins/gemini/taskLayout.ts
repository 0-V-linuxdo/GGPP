/**
 * Pure Task / canvas layout helpers. No DOM so bun tests can import this module.
 */

export function isMessageHostTag(tagName: string): boolean {
  const tag = tagName.toUpperCase();
  return tag === "USER-QUERY" || tag === "MODEL-RESPONSE";
}

export function isIgnoredTurnChildTag(tagName: string): boolean {
  const tag = tagName.toUpperCase();
  return tag === "CHAT-DAY-TIMESTAMP" || tag === "MODEL-RESPONSE-DISCLAIMERS" || tag === "DIV";
}

export function collectMessageHostTags(childTags: string[]): string[] {
  return childTags.filter(isMessageHostTag);
}

/** Live outline tick: last collected item while generating, never an earlier model. */
export function liveNavigatorIndex(itemCount: number, generating: boolean): number {
  if (!generating || itemCount < 1) return -1;
  return itemCount - 1;
}

/** The bug: dashed tick lands on an earlier model when a later non-model exists. */
export function legacyFindLastModelIndex(roles: Array<"user" | "model">, generating: boolean): number {
  if (!generating) return -1;
  for (let i = roles.length - 1; i >= 0; i--) if (roles[i] === "model") return i;
  return -1;
}

export function isLargeImmersiveRect(
  rect: { width: number; height: number; top: number; bottom: number },
  viewportHeight = 800,
  min = 240,
): boolean {
  if (rect.width < min || rect.height < min) return false;
  return rect.bottom > 0 && rect.top < viewportHeight;
}

export function shouldHideNavigatorForImmersive(
  chips: { width: number; height: number; top: number; bottom: number }[],
  viewportHeight = 800,
): boolean {
  return chips.some((chip) => isLargeImmersiveRect(chip, viewportHeight));
}

/** Open canvas hosts besides the collapsed/expanded chip. */
export const IMMERSIVE_HOST_SELECTOR = "immersive-entry-chip, immersive-panel, code-immersive-panel, inline-preview";

/** Gemini applies this class while a canvas is expanded; it can remain after Close. */
export const CANVAS_WINDOW_SELECTOR = "chat-window.lm-canvas-styling";

export const STAR_ACTION_ROW_SELECTOR =
  'message-actions, .luminous-actions-container, .query-content-actions, [data-testid="chat-response-action-bar"], .ggpp-fallback-action-bar, [data-testid="user-turn-actions"]';

/** `uspp-` page names. Split so USPP scopeNames cannot rewrite them to uspp-ggpp-*. */
function pageUsSel(name: string): string {
  return `us${"pp-"}${name}`;
}

export const IMMERSIVE_CHROME_SELECTOR = [
  ".ggpp-ms",
  ".ggpp-q",
  ".ggpp-ih-hud",
  ".ggpp-subagent-pill-wrap",
  `.${pageUsSel("ggpp-floating")}`,
  pageUsSel("ggpp-root"),
  pageUsSel("cttf-root"),
  `.${pageUsSel("cttf-bar")}`,
  ".gv-usage-pill",
].join(", ");

/** Gemini Voyager (and similar) timeline rails that sit on the same edge as BetterNavigator. */
export const FOREIGN_TIMELINE_SELECTOR = ".gemini-timeline-bar, .gv-timeline-style-ruler";

export function foreignTimelineHideCss(prefix = "body.ggpp-immersive-open"): string {
  return FOREIGN_TIMELINE_SELECTOR.split(",").map((sel) => `${prefix} ${sel.trim()}`).join(", ");
}

export function immersiveChromeHideCss(prefix = "body.ggpp-immersive-open"): string {
  return `${prefix} :is(${IMMERSIVE_CHROME_SELECTOR})`;
}

export function immersiveTimestampHideCss(prefix = "body.ggpp-immersive-open"): string {
  return `${prefix} :is(user-query, [data-test-id="user-query"], [data-testid="user-query"], model-response, [data-test-id="model-response"], [data-testid="model-response"])[data-ggpp-ts]::before`;
}

export function isImmersiveHostTag(tagName: string): boolean {
  const tag = tagName.toLowerCase();
  return tag === "immersive-entry-chip" || tag === "immersive-panel" || tag === "code-immersive-panel" || tag === "inline-preview";
}

export function looksLikeCanvasCloseControl(label: string): boolean {
  return /^(close|关闭|關閉)$/i.test(label.replace(/\s+/g, " ").trim());
}

export type ImmersiveChipSignal = {
  hasInlinePreview: boolean;
  hasCloseControl: boolean;
  rect: { width: number; height: number; top: number; bottom: number; left?: number; right?: number };
};

/** Hide the nav rail only when an open immersive host actually overlaps the rail strip. */
export function shouldHideRailForImmersive(opts: {
  railRect: { left: number; right: number; top: number; bottom: number };
  chips: ImmersiveChipSignal[];
  viewportHeight?: number;
}): boolean {
  return opts.chips.some((chip) => {
    if (!chipLooksOpenFromDom({ ...chip, viewportHeight: opts.viewportHeight })) return false;
    if (chip.rect.left === undefined || chip.rect.right === undefined) return true;
    return rectsOverlap(opts.railRect, {
      left: chip.rect.left,
      right: chip.rect.right,
      top: chip.rect.top,
      bottom: chip.rect.bottom,
    });
  });
}

/** Preview + Close in the live chip is open when visible; size ≥240×240 in view is the fallback. */
export function chipLooksOpenFromDom(opts: ImmersiveChipSignal & { viewportHeight?: number }): boolean {
  const vh = opts.viewportHeight ?? 800;
  const inView =
    opts.rect.width > 0 &&
    opts.rect.height > 0 &&
    opts.rect.bottom > 0 &&
    opts.rect.top < vh;
  if (opts.hasInlinePreview && opts.hasCloseControl) return inView;
  return isLargeImmersiveRect(opts.rect, vh);
}

/**
 * Open = any chip looks open from DOM.
 * `chatWindowHasCanvasStyling` is kept for callers; Gemini can leave
 * `lm-canvas-styling` on chat-window after Close, so it is not sufficient.
 */
export function isImmersiveOpen(opts: {
  chatWindowHasCanvasStyling: boolean;
  chips: ImmersiveChipSignal[];
  viewportHeight?: number;
}): boolean {
  return opts.chips.some((chip) => chipLooksOpenFromDom({ ...chip, viewportHeight: opts.viewportHeight }));
}

/** Sticky / canvas-chrome action bar whose message body has scrolled off the top. */
export function actionBarIsDetachedFromMessage(opts: {
  actionTop: number;
  actionBottom?: number;
  messageBottom: number;
  viewportTop?: number;
}): boolean {
  const top = opts.viewportTop ?? 0;
  const hasBottom = opts.actionBottom !== undefined;
  const actionBottom = opts.actionBottom ?? opts.actionTop;
  // Ignore offscreen or zero-height rects (e.g. Island UI content-visibility: auto skipped turns).
  if (hasBottom && (actionBottom <= opts.actionTop || actionBottom <= top)) return false;
  if (!hasBottom && opts.actionTop < top - 20) return false;
  return opts.actionTop < top + 80 && opts.messageBottom <= top && actionBottom > opts.messageBottom + 4;
}

export function rectsOverlap(
  a: { top: number; bottom: number; left: number; right: number },
  b: { top: number; bottom: number; left: number; right: number },
): boolean {
  return a.bottom > b.top && a.top < b.bottom && a.right > b.left && a.left < b.right;
}

export function shouldHideModelStar(opts: {
  action: { top: number; bottom: number; left: number; right: number };
  messageBottom: number;
  chips: { width: number; height: number; top: number; bottom: number; left: number; right: number }[];
  viewportHeight?: number;
}): boolean {
  if (
    actionBarIsDetachedFromMessage({
      actionTop: opts.action.top,
      actionBottom: opts.action.bottom,
      messageBottom: opts.messageBottom,
    })
  ) {
    return true;
  }
  const vh = opts.viewportHeight ?? 800;
  return opts.chips.some((chip) => {
    if (!isLargeImmersiveRect(chip, vh)) return false;
    return rectsOverlap(opts.action, chip);
  });
}

/** Native Task rows already show remy-goal-status-badge (flag). Hide GG++ status. */
export function shouldHideChatListStatus(nativeGoalBadgePresent: boolean): boolean {
  return nativeGoalBadgePresent;
}

/** Remaining marks go in .trailing-slot-content, not position:absolute; right:36px. */
export function chatListStatusHost(hasTrailingSlot: boolean): "trailing-slot" | "row" {
  return hasTrailingSlot ? "trailing-slot" : "row";
}

/** preferTask is a home-screen toggle click, not a thread adapter. Thread spark count was 0. */
export function preferTaskShouldClick(opts: {
  isHome: boolean;
  href: string;
  doneForHref?: string;
  settled?: boolean;
  userOverrode?: boolean;
  hasMessages?: boolean;
  editorHasText?: boolean;
  tempChatOn: boolean;
  taskAlreadySelected: boolean;
  hasTaskButton: boolean;
}): boolean {
  if (!opts.isHome) return false;
  if (opts.settled || opts.userOverrode || opts.hasMessages || opts.editorHasText) return false;
  if (opts.doneForHref && opts.doneForHref === opts.href) return false;
  if (opts.tempChatOn || opts.taskAlreadySelected || !opts.hasTaskButton) return false;
  if (/\/(?:app|gem\/[^/]+|chat)\/(?:c_)?[0-9a-f]{8,}(?:[/?#]|$)/i.test(opts.href)) return false;
  return true;
}

/** Stop control inside an immersive chip is canvas chrome, not "this chat is generating". */
export function stopButtonCountsAsGenerating(visible: boolean, insideImmersiveHost: boolean): boolean {
  return visible && !insideImmersiveHost;
}
