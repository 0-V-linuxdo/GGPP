/**
 * Helpers to keep Gemini's chat scroller pinned to the bottom across post-route
 * GG++ DOM height mutations (timestamps, code auto-collapse, connector badges).
 */

export function isNearScrollBottom(
  scroller: Pick<HTMLElement, "scrollHeight" | "scrollTop" | "clientHeight"> | null | undefined,
  thresholdPx = 96,
): boolean {
  if (!scroller) return false;
  const { scrollHeight, scrollTop, clientHeight } = scroller;
  if (!Number.isFinite(scrollHeight) || !Number.isFinite(scrollTop) || !Number.isFinite(clientHeight)) return false;
  if (scrollHeight <= clientHeight) return false;
  return scrollHeight - scrollTop - clientHeight <= thresholdPx;
}

export function preserveBottomPin<T>(
  scroller: Pick<HTMLElement, "scrollHeight" | "scrollTop" | "clientHeight"> | null | undefined,
  fn: () => T,
  opts?: { thresholdPx?: number; userScrolled?: boolean },
): T {
  const thresholdPx = opts?.thresholdPx ?? 96;
  const beforeHeight = scroller?.scrollHeight ?? 0;
  const wasAtBottom = !opts?.userScrolled && isNearScrollBottom(scroller, thresholdPx);
  const result = fn();
  if (wasAtBottom && scroller && scroller.scrollHeight !== beforeHeight) {
    scroller.scrollTop = scroller.scrollHeight;
  }
  return result;
}
