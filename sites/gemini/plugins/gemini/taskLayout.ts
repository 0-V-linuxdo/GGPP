/**
 * Pure Task / canvas layout helpers. No DOM so bun tests can import this module.
 */

export function isMessageHostTag(tagName: string): boolean {
  const tag = tagName.toUpperCase();
  return tag === "USER-QUERY" || tag === "MODEL-RESPONSE";
}

export function isIgnoredTurnChildTag(tagName: string): boolean {
  const tag = tagName.toUpperCase();
  return tag === "CHAT-DAY-TIMESTAMP" || tag === "MODEL-RESPONSE-DISCLAIMERS";
}

export function collectMessageHostTags(childTags: string[]): string[] {
  return childTags.filter(isMessageHostTag);
}

/** Live outline tick: last collected item while generating, never an earlier model. */
export function liveNavigatorIndex(itemCount: number, generating: boolean): number {
  if (!generating || itemCount < 1) return -1;
  return itemCount - 1;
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
export const IMMERSIVE_HOST_SELECTOR = "immersive-entry-chip, immersive-panel, code-immersive-panel";

/** Gemini Voyager (and similar) timeline rails that sit on the same edge as BetterNavigator. */
export const FOREIGN_TIMELINE_SELECTOR = ".gemini-timeline-bar, .gv-timeline-style-ruler";

export function foreignTimelineHideCss(prefix = "body.ggpp-immersive-open"): string {
  return FOREIGN_TIMELINE_SELECTOR.split(",").map((sel) => `${prefix} ${sel.trim()}`).join(", ");
}

export function isImmersiveHostTag(tagName: string): boolean {
  const tag = tagName.toLowerCase();
  return tag === "immersive-entry-chip" || tag === "immersive-panel" || tag === "code-immersive-panel";
}

/** Sticky / canvas-chrome action bar whose message body has scrolled off the top. */
export function actionBarIsDetachedFromMessage(opts: {
  actionTop: number;
  messageBottom: number;
  viewportTop?: number;
}): boolean {
  const top = opts.viewportTop ?? 0;
  return opts.actionTop < top + 80 && opts.messageBottom < top + 80;
}

export function rectsOverlap(
  a: { top: number; bottom: number; left: number; right: number },
  b: { top: number; bottom: number; left: number; right: number },
): boolean {
  return a.bottom > b.top && a.top < b.bottom && a.right > b.left && a.left < b.right;
}

/** Native Task rows already show remy-goal-status-badge (flag). Hide GG++ status. */
export function shouldHideChatListStatus(nativeGoalBadgePresent: boolean): boolean {
  return nativeGoalBadgePresent;
}
