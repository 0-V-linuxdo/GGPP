export interface ModelAnchorRect {
  left: number;
  width: number;
  height: number;
}

export interface ModelAnchorHost {
  querySelectorAll(selector: string): ArrayLike<{ getBoundingClientRect(): ModelAnchorRect }>;
}

/**
 * Resolve the left-alignment offset (in px from host.left) for a model reply
 * timestamp using strict selector priority order.
 *
 * A single combined querySelectorAll() returns elements in DOM order, which
 * causes full-width outer wrappers (e.g. .response-container-content or
 * model-thoughts) to win over indented reply text or thinking header buttons.
 */
export function resolveModelTimestampStart(
  host: ModelAnchorHost,
  boxLeft: number,
  selectors: { modelText: string; thoughts: string },
): number | null {
  const prioritySelectors = [
    `${selectors.modelText} > *`,
    selectors.modelText,
    `${selectors.thoughts} :is(.thoughts-header-button, [data-test-id='thoughts-header-button'])`,
    `${selectors.thoughts} button`,
    `${selectors.thoughts} .thoughts-header`,
    "message-content",
    selectors.thoughts,
  ];

  for (const selector of prioritySelectors) {
    const nodes = host.querySelectorAll(selector);
    let firstVisibleOffset: number | null = null;
    for (let i = 0; i < nodes.length; i++) {
      const rect = nodes[i].getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const offset = Math.max(0, rect.left - boxLeft);
      if (offset > 0) return offset;
      if (firstVisibleOffset === null) firstVisibleOffset = offset;
    }
    if (firstVisibleOffset !== null) return firstVisibleOffset;
  }

  return null;
}
