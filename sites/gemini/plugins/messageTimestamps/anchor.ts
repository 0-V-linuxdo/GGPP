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
  '[class*="avatar" i]',
].join(", ");

const ICON_FONT_RE = /symbols|icons/i;

function isIgnoredTextParent(el: Element, host: Element): boolean {
  try {
    const match = el.closest?.(IGNORED_TEXT_ANCESTOR_SEL);
    if (match && match !== host) return true;
  } catch {
    /* stub / detached */
  }
  let cur: Element | null = el;
  let depth = 0;
  while (cur && cur !== host && depth < 16) {
    depth++;
    if (typeof getComputedStyle === "function") {
      try {
        const s = getComputedStyle(cur);
        if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return true;
        if (s.fontSize === "0px") return true;
        if (cur === el && s.fontFamily && ICON_FONT_RE.test(s.fontFamily)) return true;
        const clip = (s.clip || "").replace(/\s+/g, "");
        if (clip === "rect(0px,0px,0px,0px)" || clip === "rect(0,0,0,0)") return true;
        if (s.clipPath && /inset\(\s*(?:50|100)%/.test(s.clipPath)) return true;
        if ((s.overflow === "hidden" || s.overflow === "clip") && typeof cur.getBoundingClientRect === "function") {
          const r = cur.getBoundingClientRect();
          if (r.width <= 2 || r.height <= 2) return true;
        }
      } catch {
        /* detached */
      }
    }
    if (typeof cur.getBoundingClientRect === "function") {
      const r = cur.getBoundingClientRect();
      if (r.width <= 2 && r.height <= 2) return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

function scanTextNodesForStart(
  root: Node,
  hostEl: Element,
  doc: Document,
  boxLeft: number,
  hostPaddingLeft: number,
  state: { scanned: number; fallbackZero: number | null },
): number | null {
  const SHOW_TEXT = 4;
  const walker = doc.createTreeWalker(root, SHOW_TEXT);
  const range = doc.createRange();
  let node: Node | null;
  while ((node = walker.nextNode()) && state.scanned < 250) {
    state.scanned++;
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
      if (state.fallbackZero === null) state.fallbackZero = 0;
    } catch {
      /* ignore invalid range */
    }
  }

  // Also traverse open Shadow DOM subtrees inside `root` (e.g. custom thinking header components).
  const elRoot = root as Element & { querySelectorAll?: (s: string) => ArrayLike<Element> };
  if (typeof elRoot.querySelectorAll === "function" && state.scanned < 250) {
    const all = elRoot.querySelectorAll("*");
    for (let i = 0; i < all.length && state.scanned < 250; i++) {
      const sr = (all[i] as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot;
      if (!sr) continue;
      const hit = scanTextNodesForStart(sr, hostEl, doc, boxLeft, hostPaddingLeft, state);
      if (hit !== null && hit > 0) return hit;
    }
  }
  return state.fallbackZero;
}

/**
 * Measure the exact left edge of the first visible indented text character inside
 * `host` (e.g. a collapsed thinking header "正在调查问题未解决的原因" / "Finished thinking"
 * or the first paragraph of a reply), skipping hidden/clipped ancestors, icon fonts,
 * and avatar gutters, and never letting a stray 0px node block a positive offset.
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

  const state = { scanned: 0, fallbackZero: null as number | null };
  const hit = scanTextNodesForStart(hostEl, hostEl, doc, boxLeft, hostPaddingLeft, state);
  if (hit !== null && hit > 0) return hit;

  // Fallback: if thinking header is mounted as a sibling inside .conversation-container
  // outside <model-response>, inspect non-user-query siblings in the same turn.
  const turn = typeof hostEl.closest === "function" ? hostEl.closest(".conversation-container") : null;
  if (turn && turn !== hostEl) {
    const kids = turn.children;
    for (let i = 0; i < kids.length && state.scanned < 250; i++) {
      const kid = kids[i];
      if (kid === hostEl || kid.tagName === "USER-QUERY") continue;
      const sibHit = scanTextNodesForStart(kid, turn, doc, boxLeft, hostPaddingLeft, state);
      if (sibHit !== null && sibHit > 0) return sibHit;
    }
  }

  return hit;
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
