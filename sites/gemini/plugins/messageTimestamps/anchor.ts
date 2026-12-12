export interface ModelAnchorRect {
  left: number;
  width: number;
  height: number;
}

export interface ModelAnchorHost {
  querySelectorAll(selector: string): ArrayLike<{ getBoundingClientRect(): ModelAnchorRect }>;
}

const IGNORED_TEXT_ANCESTOR_SEL = [
  ".cdk-visually-hidden",
  ".sr-only",
  ".visually-hidden",
  "[hidden]",
  "script",
  "style",
  "svg",
  "mat-icon",
  "gem-icon",
  ".lumi-symbols",
  ".material-icons",
  ".material-symbols-outlined",
  ".material-symbols-rounded",
  ".google-symbols",
  ".ggpp-response-timer",
  "#ggpp-response-model",
  ".ggpp-star-btn",
  ".ggpp-cls",
  "bard-avatar",
  ".avatar-gutter",
].join(", ");

function isIgnoredTextParent(el: Element, host: Element): boolean {
  try {
    const match = el.closest?.(IGNORED_TEXT_ANCESTOR_SEL);
    if (match && match !== host) return true;
  } catch {
    /* stub / detached */
  }
  if (typeof getComputedStyle === "function") {
    try {
      const s = getComputedStyle(el);
      if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return true;
    } catch {
      /* detached */
    }
  }
  if (typeof el.getBoundingClientRect === "function") {
    const r = el.getBoundingClientRect();
    if (r.width <= 2 && r.height <= 2) return true;
  }
  return false;
}

/**
 * Measure the exact left edge of the first visible rendered text character inside
 * `host` (e.g. a collapsed thinking header "正在调查问题未解决的原因" / "Finished thinking"
 * or the first paragraph of a reply), immune to full-width wrapper elements and
 * obfuscated class names.
 */
function resolveFirstVisibleTextStart(host: ModelAnchorHost, boxLeft: number): number | null {
  const hostEl = host as unknown as Element & { ownerDocument?: Document | null };
  const doc = hostEl.ownerDocument;
  if (!doc || typeof doc.createTreeWalker !== "function" || typeof doc.createRange !== "function") {
    return null;
  }

  let hostPaddingLeft = 0;
  if (typeof getComputedStyle === "function") {
    try {
      hostPaddingLeft = parseFloat(getComputedStyle(hostEl).paddingLeft) || 0;
    } catch {
      hostPaddingLeft = 0;
    }
  }

  const SHOW_TEXT = 4;
  const walker = doc.createTreeWalker(hostEl, SHOW_TEXT);
  const range = doc.createRange();
  let node: Node | null;
  let scanned = 0;
  let fallbackZero: number | null = null;
  while ((node = walker.nextNode()) && scanned < 200) {
    scanned++;
    const raw = node.nodeValue ?? "";
    const idx = raw.search(/\S/);
    if (idx < 0) continue;
    const parent = node.parentElement;
    if (!parent || isIgnoredTextParent(parent, hostEl)) continue;
    try {
      range.setStart(node, idx);
      range.setEnd(node, Math.min(raw.length, idx + 1));
      const rect = range.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const offset = Math.max(0, Math.round(rect.left - boxLeft - hostPaddingLeft));
      if (offset > 0) return offset;
      if (fallbackZero === null) fallbackZero = 0;
    } catch {
      /* ignore invalid range */
    }
  }
  return fallbackZero;
}

/**
 * Resolve the left-alignment offset (in px from host.left) for a model reply
 * timestamp. Prefers the exact rendered left edge of the first visible text
 * character inside the host (works across full-width thinking header wrappers,
 * obfuscated classes, and WiderChat layouts), falling back to priority selectors
 * for non-text replies or test stubs.
 */
export function resolveModelTimestampStart(
  host: ModelAnchorHost,
  boxLeft: number,
  selectors: { modelText: string; thoughts: string },
): number | null {
  const textStart = resolveFirstVisibleTextStart(host, boxLeft);
  if (textStart !== null && textStart > 0) return textStart;

  const prioritySelectors = [
    `${selectors.modelText} > *`,
    selectors.modelText,
    `${selectors.thoughts} :is(.thoughts-header-button, [data-test-id='thoughts-header-button'])`,
    `${selectors.thoughts} button`,
    `${selectors.thoughts} .thoughts-header`,
    `button[aria-expanded], [data-test-id*="thought" i] button, [class*="thought" i] button, [class*="thinking" i] button`,
    "message-content",
    selectors.thoughts,
  ];

  let fallbackZero: number | null = textStart === 0 ? 0 : null;
  for (const selector of prioritySelectors) {
    const nodes = host.querySelectorAll(selector);
    for (let i = 0; i < nodes.length; i++) {
      const rect = nodes[i].getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const offset = Math.max(0, rect.left - boxLeft);
      if (offset > 0) return offset;
      if (fallbackZero === null) fallbackZero = 0;
    }
  }

  return fallbackZero;
}
