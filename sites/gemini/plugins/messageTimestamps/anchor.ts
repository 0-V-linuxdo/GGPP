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
  "[class*='screen-reader' i]",
  "[data-testid*='screen-reader' i]",
  "[data-test-id*='screen-reader' i]",
  "[hidden]",
  "[style*='font-variation-settings']",
  "script",
  "style",
  "svg",
  "mat-icon",
  "gem-icon",
  "[fonticon]",
  "[data-mat-icon-name]",
  ".lumi-symbols",
  ".material-icons",
  ".material-symbols-outlined",
  ".material-symbols-rounded",
  ".google-symbols",
  ".ggpp-response-timer",
  ".ggpp-timer-fallback-row",
  "#ggpp-response-model",
  ".ggpp-reply-model",
  ".ggpp-star-btn",
  ".ggpp-cls",
  "bard-avatar",
  ".avatar-gutter",
].join(", ");

const THINKING_HEADER_LABEL_ANCESTOR_SEL = [
  "spark-thinking-steps .thinking-header",
  "spark-thinking-steps",
  ".thinking-header",
  "[data-testid='structured-thinking-card-toggle']",
  "[data-test-id='structured-thinking-card-toggle']",
  "[data-testid='structured-thinking-card']",
  "[data-test-id='structured-thinking-card']",
  "[data-testid='spark-thinking-steps-header']",
  "[data-test-id='spark-thinking-steps-header']",
  "[data-testid='spark-thinking-steps']",
  "[data-test-id='spark-thinking-steps']",
  "[data-testid='chat-turn-thinking']",
  "[data-test-id='chat-turn-thinking']",
  "[data-testid='subagents-status-row']",
  "[data-test-id='subagents-status-row']",
  "[data-testid='spark-acknowledgement-row']",
  "[data-test-id='spark-acknowledgement-row']",
  "model-thoughts .thoughts-header",
  ".thoughts-header",
  ".thoughts-header-button",
  "[data-test-id='thoughts-header-button']",
].join(", ");

function isIgnoredTextParent(el: Element, host: Element): boolean {
  try {
    const match = el.closest?.(IGNORED_TEXT_ANCESTOR_SEL);
    if (match && match !== host) return true;
    const ariaHidden = el.closest?.("[aria-hidden='true']");
    if (ariaHidden && ariaHidden !== host) {
      // Legacy Angular `<spark-thinking-steps>` renders its visible "Finished thinking" label
      // inside `<span aria-hidden="true" class="gds-body-l">` because the parent `.thinking-header`
      // carries `aria-label`. Keep that visible label instead of skipping into an indented reply body.
      const inThinkingHeader = el.closest?.(THINKING_HEADER_LABEL_ANCESTOR_SEL);
      if (!inThinkingHeader || inThinkingHeader === host) return true;
    }
  } catch {
    /* stub / detached */
  }
  if (typeof getComputedStyle === "function") {
    try {
      const s = getComputedStyle(el);
      if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return true;
      if (/(?:symbols|material icons)/i.test(s.fontFamily || "")) return true;
    } catch {
      /* detached */
    }
  }
  // Walk up to `host` to detect StyleX / Angular visually-hidden screen-reader wrappers
  // (e.g. `width: 1px; height: 1px; overflow: hidden; clip: rect(0,0,0,0); clip-path: inset(50%)`)
  // while never discarding `0x0` `display: contents` ancestor wrappers.
  let cur: Element | null = el;
  for (let depth = 0; depth < 10 && cur && cur !== host; depth++, cur = cur.parentElement) {
    const isSelf = depth === 0;
    if (typeof getComputedStyle === "function") {
      try {
        const cs = getComputedStyle(cur);
        if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return true;
        const clip = (cs.clip || "").replace(/\s+/g, "");
        if (clip === "rect(0px,0px,0px,0px)" || clip === "rect(0,0,0,0)") return true;
        const clipPath = cs.clipPath || "";
        if (clipPath.includes("inset(50%)") || clipPath.includes("inset(100%)")) return true;
        if (typeof cur.getBoundingClientRect === "function") {
          const r = cur.getBoundingClientRect();
          if (isSelf && r.width <= 2 && r.height <= 2) return true;
          if (!isSelf && r.width > 0 && r.width <= 2 && r.height > 0 && r.height <= 2) return true;
          if (
            (r.width <= 2 || r.height <= 2) &&
            (cs.overflow === "hidden" ||
              cs.overflowX === "hidden" ||
              cs.overflowY === "hidden" ||
              cs.overflow === "clip" ||
              cs.overflowY === "clip" ||
              cs.maxHeight === "0px")
          ) {
            return true;
          }
        }
      } catch {
        /* detached */
      }
    } else if (typeof cur.getBoundingClientRect === "function") {
      const r = cur.getBoundingClientRect();
      if (isSelf && r.width <= 2 && r.height <= 2) return true;
      if (!isSelf && r.width > 0 && r.width <= 2 && r.height > 0 && r.height <= 2) return true;
    }
  }
  return false;
}

const LEADING_ICON_MAX_GAP_PX = 64;
const LEADING_BLOCK_CARD_MAX_GAP_PX = 96;

const EXPLICIT_PADDED_BLOCK_SEL = [
  "ul",
  "ol",
  "dl",
  "blockquote",
  "details",
  "figure",
  "mat-card",
  "code-block",
  "[data-testid='code-block']",
  "[data-test-id='code-block']",
  "pre",
  "table-block",
  ".table-block-component",
  "table",
  ".action-card",
  ".attachment-container",
  ".md-has-block-component",
  "[data-test-id='generic-action-card']",
  "[data-testid='vega-consent-bubble']",
  "[data-vega-card-slot]",
  "[data-testid='tool-consent-tombstone']",
  "[data-testid*='consent-card' i]",
  "[data-test-id*='consent-card' i]",
  "[data-testid*='tool-confirmation' i]",
  "[data-test-id*='tool-confirmation' i]",
  "tool-confirmation",
  "mcp-tool-confirmation",
  "extension-confirmation",
].join(", ");

const INDENTED_BLOCK_SEL = `${EXPLICIT_PADDED_BLOCK_SEL}, :is(.markdown, .markdown-main-panel) > *, :is(.markdown, .markdown-main-panel) > response-element > *`;

/**
 * When the first visible text inside a model response is a thinking header label
 * (e.g. "Thinking it through...") preceded by an animated dots/spinner icon,
 * snap the anchor left edge back to the leading icon / header button so the
 * timestamp stays aligned with the response column rather than indented past
 * the spinner. Ignores full-width wrappers (> 64px to the left of the text).
 */
function snapToLeadingHeaderControl(
  parent: Element,
  hostEl: Element,
  textRect: { left: number; top: number; bottom: number },
): { left: number; snapped: boolean } {
  let left = textRect.left;
  let snapped = false;
  try {
    const btn = parent.closest?.(
      "button, [role='button'], spark-thinking-steps .thinking-header, .thinking-header, .thoughts-header-button, [data-test-id='thoughts-header-button'], [data-testid='structured-thinking-card-toggle'], [data-test-id='structured-thinking-card-toggle'], [data-testid='structured-thinking-card'], [data-test-id='structured-thinking-card'], [data-testid='spark-thinking-steps-header'], [data-test-id='spark-thinking-steps-header'], [data-testid='subagents-status-row'], [data-test-id='subagents-status-row'], [data-testid='spark-acknowledgement-row'], [data-test-id='spark-acknowledgement-row']",
    );
    if (btn && btn !== hostEl && typeof btn.getBoundingClientRect === "function") {
      const br = btn.getBoundingClientRect();
      const gap = textRect.left - br.left;
      if (br.width > 0 && br.height > 0 && gap > 0 && gap <= LEADING_ICON_MAX_GAP_PX) {
        left = br.left;
        snapped = true;
      }
      // Island UI: when GG++'s own running .ggpp-response-timer pill sits immediately
      // before the thinking header button in the same flex row, snap back to the row
      // start so the timestamp stays aligned with the response column.
      const prevSib = (btn as Element & { previousElementSibling?: Element | null }).previousElementSibling;
      if (prevSib?.classList?.contains("ggpp-response-timer")) {
        const row = btn.parentElement;
        if (row && row !== hostEl && typeof row.getBoundingClientRect === "function") {
          const rr = row.getBoundingClientRect();
          const rowGap = textRect.left - rr.left;
          if (rr.width > 0 && rr.height > 0 && rowGap > 0 && rowGap <= 160 && rr.left < left) {
            left = rr.left;
            snapped = true;
          }
        }
      }
    }
    const thoughtsHost = parent.closest?.(
      "model-thoughts, thinking-overlay, spark-thinking-steps, .thoughts-header, .thinking-header, [data-testid='structured-thinking-card'], [data-test-id='structured-thinking-card'], [data-testid='spark-thinking-steps'], [data-test-id='spark-thinking-steps'], [data-testid='chat-turn-thinking'], [data-test-id='chat-turn-thinking'], [data-testid='subagents-status-row'], [data-test-id='subagents-status-row'], [data-testid='spark-acknowledgement-row'], [data-test-id='spark-acknowledgement-row'], [class*='thought' i], [class*='thinking' i]",
    );
    if (thoughtsHost && thoughtsHost !== hostEl && typeof thoughtsHost.querySelectorAll === "function") {
      const candidates = thoughtsHost.querySelectorAll(
        "svg, img, canvas, mat-icon, gem-icon, lottie-animation, mat-spinner, mat-progress-spinner, [role='progressbar'], [data-testid*='thinking-dots' i], [data-test-id*='thinking-dots' i], [data-testid*='spinner' i], [data-test-id*='spinner' i], [data-thinking-variant], [data-snowflake-stage], [class*='spinner' i], [class*='dot' i], [class*='icon' i], [class*='loader' i]",
      );
      for (let i = 0; i < candidates.length; i++) {
        const cand = candidates[i];
        if (!cand || typeof cand.getBoundingClientRect !== "function") continue;
        const cr = cand.getBoundingClientRect();
        if (cr.width <= 0 || cr.height <= 0) continue;
        if (cr.bottom <= textRect.top || cr.top >= textRect.bottom) continue;
        const gap = textRect.left - cr.left;
        if (gap > 0 && gap <= LEADING_ICON_MAX_GAP_PX && cr.right <= textRect.left + 12 && cr.left < left) {
          left = cr.left;
          snapped = true;
        }
      }
    }
    const hostRect =
      typeof (hostEl as Element & { getBoundingClientRect?: () => ModelAnchorRect }).getBoundingClientRect === "function"
        ? (hostEl as Element & { getBoundingClientRect(): ModelAnchorRect }).getBoundingClientRect()
        : null;
    let indentedBlock: Element | null = parent.closest?.(INDENTED_BLOCK_SEL) ?? null;
    for (let depth = 0; depth < 6 && indentedBlock && indentedBlock !== hostEl; depth++) {
      if (typeof indentedBlock.getBoundingClientRect === "function") {
        const br = indentedBlock.getBoundingClientRect();
        const isExplicitBlock =
          typeof indentedBlock.matches === "function" ? indentedBlock.matches(EXPLICIT_PADDED_BLOCK_SEL) : true;
        let isUnpaddedFullWidthShell = false;
        if (
          !isExplicitBlock &&
          hostRect !== null &&
          hostRect.width > 0 &&
          br.width >= hostRect.width - 8 &&
          br.left <= hostRect.left + 2
        ) {
          let padOrBorderLeft = 0;
          if (typeof getComputedStyle === "function") {
            try {
              const bcs = getComputedStyle(indentedBlock);
              padOrBorderLeft = (parseFloat(bcs.paddingLeft) || 0) + (parseFloat(bcs.borderLeftWidth) || 0);
            } catch {
              padOrBorderLeft = 0;
            }
          }
          if (padOrBorderLeft <= 0) {
            isUnpaddedFullWidthShell = true;
          }
        }
        if (!isUnpaddedFullWidthShell) {
          const gap = left - br.left;
          if (br.width > 0 && br.height > 0 && gap > 0 && gap <= LEADING_BLOCK_CARD_MAX_GAP_PX) {
            left = br.left;
            snapped = true;
          }
        }
      }
      indentedBlock = indentedBlock.parentElement?.closest?.(INDENTED_BLOCK_SEL) ?? null;
    }
  } catch {
    /* stub / detached */
  }
  return { left, snapped };
}

/**
 * Measure the exact left edge of the first visible rendered text character inside
 * `host` (e.g. a collapsed thinking header "正在调查问题未解决的原因" / "Finished thinking"
 * or the first paragraph of a reply), immune to full-width wrapper elements and
 * obfuscated class names.
 */
function getHostPaddingLeft(host: ModelAnchorHost): number {
  const hostEl = host as unknown as Element;
  if (typeof getComputedStyle === "function") {
    try {
      return parseFloat(getComputedStyle(hostEl).paddingLeft) || 0;
    } catch {
      return 0;
    }
  }
  return 0;
}

/**
 * Distinguish a tiny stray 0px icon ligature (e.g. a 16x16 "spark" glyph without
 * standard icon classes) from genuine visible prose or thinking-header text that
 * starts flush with the host's content edge (rawOffset === 0 on Island UI).
 */
function isLikelyStrayZeroText(parent: Element, rawText: string): boolean {
  const trimmed = rawText.trim();
  if (!trimmed) return true;
  if (typeof parent.getBoundingClientRect === "function") {
    const pr = parent.getBoundingClientRect();
    if (pr.width > 0 && pr.width <= 24 && pr.height > 0 && pr.height <= 28 && /^[a-z0-9_]+$/i.test(trimmed)) {
      return true;
    }
  }
  return false;
}

function resolveFirstVisibleTextStart(
  host: ModelAnchorHost,
  boxLeft: number,
  hostPaddingLeft: number,
): { offset: number; authoritative: boolean } | null {
  const hostEl = host as unknown as Element & { ownerDocument?: Document | null };
  const doc = hostEl.ownerDocument;
  if (!doc || typeof doc.createTreeWalker !== "function" || typeof doc.createRange !== "function") {
    return null;
  }

  const SHOW_TEXT = 4;
  const walker = doc.createTreeWalker(hostEl, SHOW_TEXT);
  const range = doc.createRange();
  const ignoredParents = new WeakMap<Element, boolean>();
  let node: Node | null;
  let scanned = 0;
  let fallbackZero: { offset: number; authoritative: boolean } | null = null;
  while ((node = walker.nextNode()) && scanned < 200) {
    scanned++;
    const raw = node.nodeValue ?? "";
    const idx = raw.search(/\S/);
    if (idx < 0) continue;
    const parent = node.parentElement;
    if (!parent) continue;
    let ignored = ignoredParents.get(parent);
    if (ignored === undefined) {
      ignored = isIgnoredTextParent(parent, hostEl);
      ignoredParents.set(parent, ignored);
    }
    if (ignored) continue;
    try {
      range.setStart(node, idx);
      range.setEnd(node, Math.min(raw.length, idx + 1));
      const rect = range.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const rawOffset = Math.max(0, Math.round(rect.left - boxLeft - hostPaddingLeft));
      if (rawOffset > 0) {
        const { left, snapped } = snapToLeadingHeaderControl(parent, hostEl, rect);
        const offset = Math.max(0, Math.round(left - boxLeft - hostPaddingLeft));
        return { offset, authoritative: snapped || offset > 0 };
      }
      if (!isLikelyStrayZeroText(parent, raw)) {
        return { offset: 0, authoritative: true };
      }
      if (fallbackZero === null) fallbackZero = { offset: 0, authoritative: false };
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
  const hostPaddingLeft = getHostPaddingLeft(host);
  const textStart = resolveFirstVisibleTextStart(host, boxLeft, hostPaddingLeft);

  // Measure visible thinking / subagent header containers across both Neon Island (`structured-thinking-card`,
  // `spark-thinking-steps`, `chat-turn-thinking`, `subagents-status-row`, `spark-acknowledgement-row`)
  // and Legacy Angular (`<spark-thinking-steps>`, `<model-thoughts>`).
  // Clamp `textStart.offset` when an inner text node was indented <= 64px past the outer thinking header
  // (e.g. collapsed step text or leading icon gutter), and guard against stray 0px screen-reader wrappers.
  const sparkNodes = host.querySelectorAll(
    "[data-testid='structured-thinking-card-toggle'], [data-test-id='structured-thinking-card-toggle'], [data-testid='structured-thinking-card'], [data-test-id='structured-thinking-card'], [data-testid='spark-thinking-steps-header'], [data-test-id='spark-thinking-steps-header'], [data-testid='spark-thinking-steps'], [data-test-id='spark-thinking-steps'], [data-testid='chat-turn-thinking'], [data-test-id='chat-turn-thinking'], [data-testid='subagents-status-row'], [data-test-id='subagents-status-row'], [data-testid='spark-acknowledgement-row'], [data-test-id='spark-acknowledgement-row'], spark-thinking-steps .thinking-header, spark-thinking-steps .spark-thinking-container, spark-thinking-steps, model-thoughts .thoughts-header",
  );
  let minPositiveSparkOffset: number | null = null;
  for (let i = 0; i < sparkNodes.length; i++) {
    const node = sparkNodes[i];
    if (!node || typeof node.getBoundingClientRect !== "function") continue;
    if (typeof getComputedStyle === "function") {
      try {
        const scs = getComputedStyle(node as unknown as Element);
        if (scs.display === "none" || scs.visibility === "hidden" || scs.opacity === "0") continue;
      } catch {
        /* ignore synthetic test stubs */
      }
    }
    const rect = node.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const offset = Math.max(0, Math.round(rect.left - boxLeft - hostPaddingLeft));
    if (offset > 4 && (minPositiveSparkOffset === null || offset < minPositiveSparkOffset)) {
      minPositiveSparkOffset = offset;
    }
  }

  if (textStart !== null && textStart.offset > 0) {
    if (
      minPositiveSparkOffset !== null &&
      minPositiveSparkOffset < textStart.offset &&
      textStart.offset - minPositiveSparkOffset <= LEADING_ICON_MAX_GAP_PX
    ) {
      return minPositiveSparkOffset;
    }
    return textStart.offset;
  }

  if (minPositiveSparkOffset !== null) return minPositiveSparkOffset;

  if (textStart !== null && textStart.authoritative) return textStart.offset;

  const prioritySelectors = [
    "[data-testid='structured-thinking-card-toggle']",
    "[data-testid='structured-thinking-card']",
    "[data-testid='spark-thinking-steps-header']",
    "[data-testid='spark-thinking-steps']",
    "[data-testid='chat-turn-thinking']",
    "spark-thinking-steps .thinking-header",
    "spark-thinking-steps .spark-thinking-container",
    "spark-thinking-steps",
    `${selectors.modelText} > *`,
    selectors.modelText,
    `${selectors.thoughts} :is(.thoughts-header-button, [data-test-id='thoughts-header-button'])`,
    `${selectors.thoughts} button`,
    `${selectors.thoughts} .thoughts-header`,
    `button[aria-expanded], [data-test-id*="thought" i] button, [class*="thought" i] button, [class*="thinking" i] button`,
    "message-content",
    "[data-model-response-turn-id]",
    selectors.thoughts,
  ];

  let fallbackZero: number | null = textStart?.offset === 0 ? 0 : null;
  for (const selector of prioritySelectors) {
    const nodes = host.querySelectorAll(selector);
    for (let i = 0; i < nodes.length; i++) {
      const rect = nodes[i].getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const offset = Math.max(0, Math.round(rect.left - boxLeft - hostPaddingLeft));
      if (offset > 0) return offset;
      if (fallbackZero === null) fallbackZero = 0;
    }
  }

  return fallbackZero;
}
