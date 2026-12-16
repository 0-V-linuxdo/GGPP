import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";

export interface ThinkingPanelOptions {
  cleanBackground?: unknown;
  scrollableHistory?: unknown;
  expandedMaxHeight?: unknown;
}

const THINKING_HOST_SEL =
  ':is(model-thoughts, thinking-overlay, thought-process, thinking-process, [data-testid="spark-thinking-steps"], [data-testid="chat-turn-thinking"], [class*="thought" i], [class*="thinking" i], [class*="tool-call" i], [class*="trajectory" i], [data-test-id*="thought" i], [data-test-id*="thinking" i], [data-testid*="thought" i], [data-testid*="thinking" i])';

const THINKING_SCOPED_HOST_SEL = `:is(model-thoughts, thinking-overlay, [data-testid="spark-thinking-steps"], [data-testid="chat-turn-thinking"], :is(model-response, [data-test-id="model-response"], .conversation-container, [data-testid="latest-turn-exchange"]) ${THINKING_HOST_SEL})`;

export const CLEAN_BG_ATTR = "data-ggpp-tp-clean";
export const CLEAN_PSEUDO_ATTR = "data-ggpp-tp-clean-pseudo";

export function normalizeExpandedMaxHeight(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 420;
  if (n <= 0) return 0;
  return Math.min(900, Math.max(120, Math.round(n)));
}

export function buildThinkingPanelCss(opts: ThinkingPanelOptions): string {
  const cleanBg = opts.cleanBackground !== false;
  const scrollable = opts.scrollableHistory !== false;
  const maxHeight = normalizeExpandedMaxHeight(opts.expandedMaxHeight);
  const parts: string[] = [];

  if (cleanBg) {
    parts.push(`
      /* Remove mismatched dark opaque fade bands over tool-call / thinking previews. */
      ${THINKING_SCOPED_HOST_SEL} :is(
        .thoughts-content,
        .thoughts-container,
        .thought-content,
        .thinking-content,
        .thoughts-preview,
        .tool-call-container,
        .tool-calls-container,
        .fade-overlay,
        .top-fade,
        .bottom-fade,
        .gradient-overlay,
        .top-gradient,
        .bottom-gradient,
        .scrim,
        .top-scrim,
        .bottom-scrim,
        [class*="fade" i],
        [class*="gradient" i],
        [class*="scrim" i],
        [class*="mask" i],
        [class*="vignette" i]
      ),
      [${CLEAN_BG_ATTR}="1"] {
        background: transparent !important;
        background-image: none !important;
      }
      ${THINKING_SCOPED_HOST_SEL} :is(
        .thoughts-content,
        .thoughts-container,
        .thought-content,
        .thinking-content,
        .thoughts-preview,
        .tool-call-container,
        .tool-calls-container,
        [class*="thought" i],
        [class*="thinking" i],
        [class*="tool" i],
        [class*="scroll" i],
        [class*="preview" i],
        [class*="fade" i],
        [class*="gradient" i],
        [class*="scrim" i]
      )::before,
      ${THINKING_SCOPED_HOST_SEL} :is(
        .thoughts-content,
        .thoughts-container,
        .thought-content,
        .thinking-content,
        .thoughts-preview,
        .tool-call-container,
        .tool-calls-container,
        [class*="thought" i],
        [class*="thinking" i],
        [class*="tool" i],
        [class*="scroll" i],
        [class*="preview" i],
        [class*="fade" i],
        [class*="gradient" i],
        [class*="scrim" i]
      )::after,
      [${CLEAN_PSEUDO_ATTR}="1"]::before,
      [${CLEAN_PSEUDO_ATTR}="1"]::after {
        background: transparent !important;
        background-image: none !important;
      }
    `);
  }

  if (scrollable) {
    parts.push(`
      /* Allow scrolling through tool-call and thinking history. */
      ${THINKING_SCOPED_HOST_SEL} :is(
        .thoughts-content,
        .thoughts-container,
        .thought-content,
        .thinking-content,
        .thoughts-preview,
        .thoughts-content-expanded,
        .mat-expansion-panel-body,
        [data-testid="spark-thinking-steps"] > :not(:first-child),
        [data-testid="chat-turn-thinking"] > :not(:first-child)
      ),
      [data-testid="spark-thinking-steps"] > :not(:first-child),
      [data-testid="chat-turn-thinking"] > :not(:first-child) {
        overflow-y: auto !important;
        overscroll-behavior: contain;
        scrollbar-width: thin;
        scrollbar-color: color-mix(in srgb, var(--gem-sys-color--on-surface, currentColor) 24%, transparent) transparent;
      }
    `);
  }

  if (maxHeight > 0) {
    parts.push(`
      /* Cap height when manually expanded so long tool-call traces stay manageable. */
      ${THINKING_SCOPED_HOST_SEL} :is(
        .thoughts-content-expanded,
        .thoughts-content[aria-hidden="false"],
        .thoughts-container[aria-expanded="true"],
        .mat-expanded .mat-expansion-panel-body,
        [data-expanded="true"] .thoughts-content,
        .thoughts-content:not(.collapsed),
        [data-testid="spark-thinking-steps"]:has([aria-expanded="true"]) > :not(:first-child),
        [data-testid="chat-turn-thinking"]:has([aria-expanded="true"]) > :not(:first-child)
      ),
      [data-testid="spark-thinking-steps"]:has([aria-expanded="true"]) > :not(:first-child),
      [data-testid="chat-turn-thinking"]:has([aria-expanded="true"]) > :not(:first-child) {
        max-height: ${maxHeight}px !important;
        overflow-y: auto !important;
        overscroll-behavior: contain;
      }
      /* Unlock Island UI CSS-grid / flex accordion inner wrapper (overflow: hidden; min-height: 0)
         so capping the outer body height makes it scroll cleanly instead of clipping the bottom line. */
      [data-testid="spark-thinking-steps"]:has([aria-expanded="true"]) > :not(:first-child) > :only-child,
      [data-testid="chat-turn-thinking"]:has([aria-expanded="true"]) > :not(:first-child) > :only-child,
      [data-testid="spark-thinking-steps"]:has([aria-expanded="true"]) > :not(:first-child) > :only-child > :only-child,
      [data-testid="chat-turn-thinking"]:has([aria-expanded="true"]) > :not(:first-child) > :only-child > :only-child {
        overflow-y: visible !important;
        overflow-x: visible !important;
        max-height: none !important;
      }
    `);
  }

  return parts.join("\n").trim();
}

/**
 * Mark obfuscated gradient fade overlays (and ::before/::after gradient scrims)
 * inside thinking / tool-call containers so CSS removes mismatched dark bands.
 */
export function cleanThinkingGradients(
  root: ParentNode,
  getStyle: typeof getComputedStyle = globalThis.getComputedStyle,
): number {
  if (!root || typeof root.querySelectorAll !== "function" || typeof getStyle !== "function") return 0;
  let marked = 0;
  const hosts = root.querySelectorAll<HTMLElement>(THINKING_SCOPED_HOST_SEL);
  const visited = new Set<HTMLElement>();
  const inspect = (el: HTMLElement) => {
    if (visited.has(el)) return;
    visited.add(el);
    try {
      const s = getStyle(el);
      if (
        s.backgroundImage &&
        s.backgroundImage.includes("gradient(") &&
        (s.pointerEvents === "none" ||
          s.position === "absolute" ||
          s.position === "sticky" ||
          !(el.textContent ?? "").trim())
      ) {
        if (el.getAttribute(CLEAN_BG_ATTR) !== "1") {
          el.setAttribute(CLEAN_BG_ATTR, "1");
          marked++;
        }
      }
      const beforeBg = getStyle(el, "::before").backgroundImage || "";
      const afterBg = getStyle(el, "::after").backgroundImage || "";
      if (beforeBg.includes("gradient(") || afterBg.includes("gradient(")) {
        if (el.getAttribute(CLEAN_PSEUDO_ATTR) !== "1") {
          el.setAttribute(CLEAN_PSEUDO_ATTR, "1");
          marked++;
        }
      }
    } catch {
      /* detached / test stub */
    }
  };
  for (const host of hosts) {
    inspect(host);
    for (const child of host.querySelectorAll<HTMLElement>("*")) {
      inspect(child);
    }
  }
  return marked;
}

export default definePlugin({
  id: "thinkingPanel",
  name: "ThinkingPanel",
  description:
    "Clean up tool-call/thinking fade backgrounds, enable scrollable tool-call history, and cap max height when manually expanded.",
  tags: ["Chat", "Appearance"],
  icon: I.fold,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-12-12",
  dependencies: ["gemini"],
  settings: {
    cleanBackground: {
      type: "boolean",
      label: "Clean tool-call background",
      description: "Remove dark mismatched gradient overlays on thinking and tool-call previews.",
      default: true,
    },
    scrollableHistory: {
      type: "boolean",
      label: "Scrollable call history",
      description: "Let you scroll inside the thinking / tool-call list to view history.",
      default: true,
    },
    expandedMaxHeight: {
      type: "number",
      label: "Expanded max height",
      description: "Maximum height when manually expanded (0 = unlimited).",
      default: 420,
      min: 0,
      max: 900,
      slider: true,
      unit: "px",
    },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const style = ctx.css("");
    const clearMarks = () => {
      document.querySelectorAll(`[${CLEAN_BG_ATTR}]`).forEach((n) => n.removeAttribute(CLEAN_BG_ATTR));
      document.querySelectorAll(`[${CLEAN_PSEUDO_ATTR}]`).forEach((n) => n.removeAttribute(CLEAN_PSEUDO_ATTR));
    };
    const sweep = (root: ParentNode = document) => {
      if (ctx.settings.cleanBackground === false) return;
      cleanThinkingGradients(root);
    };
    const apply = () => {
      style.textContent = buildThinkingPanelCss(ctx.settings);
      if (ctx.settings.cleanBackground === false) clearMarks();
      else sweep();
    };
    ctx.on("settings:thinkingPanel", apply);
    ctx.on("gemini:response-start", () => sweep());
    ctx.on("gemini:response-end", () => sweep());
    ctx.on("gemini:route", () => ctx.setTimeout(() => sweep(), 300));
    ctx.cleanup(gemini.watch(gemini.SEL.thoughts, (el) => sweep(el.closest(gemini.SEL.conversationTurn) ?? el.parentElement ?? el)));
    ctx.cleanup(gemini.watch(gemini.SEL.conversationTurn, (el) => sweep(el)));
    ctx.cleanup(gemini.watch(gemini.SEL.modelResponse, (el) => sweep(el)));
    document.addEventListener(
      "click",
      (e) => {
        if (ctx.settings.cleanBackground === false) return;
        const turn = (e.target instanceof Element ? e.target : null)?.closest(gemini.SEL.conversationTurn);
        if (turn) setTimeout(() => sweep(turn), 80);
      },
      { capture: true, signal: ctx.signal },
    );
    ctx.setInterval(() => {
      if (!document.hidden && ctx.settings.cleanBackground !== false && gemini.isGenerating()) {
        sweep();
      }
    }, 1000);
    ctx.cleanup(clearMarks);
    apply();
  },
});
