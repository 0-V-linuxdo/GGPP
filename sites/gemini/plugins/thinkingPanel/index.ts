import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";

export interface ThinkingPanelOptions {
  cleanBackground?: unknown;
  scrollableHistory?: unknown;
  expandedMaxHeight?: unknown;
}

const THINKING_HOST_SEL =
  ':is(model-thoughts, thinking-overlay, spark-thinking-steps, thought-process, thinking-process, [data-testid="spark-thinking-steps"], [data-test-id="spark-thinking-steps"], [data-testid="chat-turn-thinking"], [data-test-id="chat-turn-thinking"], [class*="thought" i], [class*="thinking" i], [class*="tool-call" i], [class*="trajectory" i], [data-test-id*="thought" i], [data-test-id*="thinking" i], [data-testid*="thought" i], [data-testid*="thinking" i])';

const THINKING_SCOPED_HOST_SEL = `:is(model-thoughts, thinking-overlay, spark-thinking-steps, [data-testid="spark-thinking-steps"], [data-test-id="spark-thinking-steps"], [data-testid="chat-turn-thinking"], [data-test-id="chat-turn-thinking"], :is(model-response, [data-test-id="model-response"], [data-testid="model-response"], .conversation-container, [data-testid="latest-turn-exchange"], [data-test-id="latest-turn-exchange"], [data-turn-id], article > div > div[id]) ${THINKING_HOST_SEL})`;

export const CLEAN_BG_ATTR = "data-ggpp-tp-clean";
export const CLEAN_PSEUDO_ATTR = "data-ggpp-tp-clean-pseudo";
export const UNCLIP_ATTR = "data-ggpp-tp-unclip";
export const THINKING_EXPANDED_ATTR = "data-ggpp-tp-expanded";
export const THINKING_COLLAPSED_ATTR = "data-ggpp-tp-collapsed";

const THINKING_STATE_HOST_SEL =
  'spark-thinking-steps, [data-testid="spark-thinking-steps"], [data-test-id="spark-thinking-steps"], [data-testid="chat-turn-thinking"], [data-test-id="chat-turn-thinking"], model-thoughts, thinking-overlay';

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
        .bottom-scrim
      ),
      [${CLEAN_BG_ATTR}="1"] {
        background: transparent !important;
        background-image: none !important;
        mask-image: none !important;
        -webkit-mask-image: none !important;
      }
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
        .bottom-scrim
      )::before,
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
        .bottom-scrim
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
        .mat-expansion-panel-body
      ),
      [data-testid="spark-thinking-steps"]:not([${THINKING_COLLAPSED_ATTR}="1"]) > :is(div, section):not(:first-child),
      [data-testid="chat-turn-thinking"]:not([${THINKING_COLLAPSED_ATTR}="1"]) > :is(div, section):not(:first-child),
      spark-thinking-steps:not([${THINKING_COLLAPSED_ATTR}="1"]) .thinking-collapsible {
        overflow-y: auto !important;
        overscroll-behavior: contain;
      }
      @supports not selector(::-webkit-scrollbar) {
        ${THINKING_SCOPED_HOST_SEL} :is(
          .thoughts-content,
          .thoughts-container,
          .thought-content,
          .thinking-content,
          .thoughts-preview,
          .thoughts-content-expanded,
          .mat-expansion-panel-body
        ),
        [data-testid="spark-thinking-steps"]:not([${THINKING_COLLAPSED_ATTR}="1"]) > :is(div, section):not(:first-child),
        [data-testid="chat-turn-thinking"]:not([${THINKING_COLLAPSED_ATTR}="1"]) > :is(div, section):not(:first-child),
        spark-thinking-steps:not([${THINKING_COLLAPSED_ATTR}="1"]) .thinking-collapsible {
          scrollbar-width: thin;
          scrollbar-color: color-mix(in srgb, var(--gem-sys-color--on-surface, currentColor) 24%, transparent) transparent;
        }
      }
      :is(
        [data-testid="spark-thinking-steps"]:not([${THINKING_COLLAPSED_ATTR}="1"]),
        [data-testid="chat-turn-thinking"]:not([${THINKING_COLLAPSED_ATTR}="1"]),
        spark-thinking-steps:not([${THINKING_COLLAPSED_ATTR}="1"]),
        model-thoughts:not([${THINKING_COLLAPSED_ATTR}="1"]),
        thinking-overlay:not([${THINKING_COLLAPSED_ATTR}="1"])
      ) [${UNCLIP_ATTR}="1"] {
        overflow-y: visible !important;
        overflow-x: visible !important;
        clip-path: none !important;
        mask-image: none !important;
        -webkit-mask-image: none !important;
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
        .thoughts-content:not(.collapsed)
      ),
      [data-testid="spark-thinking-steps"][${THINKING_EXPANDED_ATTR}="1"] > :not(:first-child),
      [data-testid="chat-turn-thinking"][${THINKING_EXPANDED_ATTR}="1"] > :not(:first-child),
      spark-thinking-steps[${THINKING_EXPANDED_ATTR}="1"] .thinking-collapsible {
        max-height: ${maxHeight}px !important;
        overflow-y: auto !important;
        overscroll-behavior: contain;
      }
      /* Unlock Island UI CSS-grid / flex accordion inner wrappers ONLY while expanded (never when aria-expanded="false")
         so capping the outer body height makes it scroll cleanly without breaking collapse. */
      :is(
        [data-testid="spark-thinking-steps"]:not([${THINKING_COLLAPSED_ATTR}="1"]),
        [data-testid="chat-turn-thinking"]:not([${THINKING_COLLAPSED_ATTR}="1"]),
        spark-thinking-steps:not([${THINKING_COLLAPSED_ATTR}="1"]),
        model-thoughts:not([${THINKING_COLLAPSED_ATTR}="1"]),
        thinking-overlay:not([${THINKING_COLLAPSED_ATTR}="1"])
      ) [${UNCLIP_ATTR}="1"],
      [data-testid="spark-thinking-steps"][${THINKING_EXPANDED_ATTR}="1"] > :not(:first-child) > :only-child,
      [data-testid="chat-turn-thinking"][${THINKING_EXPANDED_ATTR}="1"] > :not(:first-child) > :only-child,
      [data-testid="spark-thinking-steps"][${THINKING_EXPANDED_ATTR}="1"] > :not(:first-child) > :only-child > :only-child,
      [data-testid="chat-turn-thinking"][${THINKING_EXPANDED_ATTR}="1"] > :not(:first-child) > :only-child > :only-child,
      spark-thinking-steps[${THINKING_EXPANDED_ATTR}="1"] .thinking-collapsible > .v2-scroll {
        overflow-y: visible !important;
        overflow-x: visible !important;
        max-height: none !important;
        mask-image: none !important;
        -webkit-mask-image: none !important;
      }
    `);
  }

  return parts.join("\n").trim();
}

const cleanCheckedEls = new WeakSet<HTMLElement>();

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
  const inspect = (el: HTMLElement, isChild: boolean) => {
    if (visited.has(el)) return;
    visited.add(el);
    if (isChild && cleanCheckedEls.has(el)) return;
    try {
      const s = getStyle(el);
      let hasGradient = false;
      if (
        s.backgroundImage &&
        s.backgroundImage.includes("gradient(") &&
        (s.pointerEvents === "none" ||
          s.position === "absolute" ||
          s.position === "sticky" ||
          !(el.textContent ?? "").trim())
      ) {
        hasGradient = true;
        if (el.getAttribute(CLEAN_BG_ATTR) !== "1") {
          el.setAttribute(CLEAN_BG_ATTR, "1");
          marked++;
        }
      }
      const beforeBg = getStyle(el, "::before").backgroundImage || "";
      const afterBg = getStyle(el, "::after").backgroundImage || "";
      if (beforeBg.includes("gradient(") || afterBg.includes("gradient(")) {
        hasGradient = true;
        if (el.getAttribute(CLEAN_PSEUDO_ATTR) !== "1") {
          el.setAttribute(CLEAN_PSEUDO_ATTR, "1");
          marked++;
        }
      }
      if (isChild && !hasGradient) {
        cleanCheckedEls.add(el);
      }
    } catch {
      /* detached / test stub */
    }
  };
  for (const host of hosts) {
    inspect(host, false);
    for (const child of host.querySelectorAll<HTMLElement>("*")) {
      inspect(child, true);
    }
  }
  return marked;
}

export function syncThinkingHostExpandState(host: HTMLElement): { hasExpanded: boolean; hasCollapsed: boolean } {
  const selfExpanded = host.getAttribute?.("aria-expanded");
  const hasExpanded =
    selfExpanded === "true" ||
    (typeof host.querySelector === "function" && !!host.querySelector('[aria-expanded="true"]'));
  const hasCollapsed =
    selfExpanded === "false" ||
    (typeof host.querySelector === "function" && !!host.querySelector('[aria-expanded="false"]'));
  if (hasExpanded) {
    if (host.getAttribute?.(THINKING_EXPANDED_ATTR) !== "1") host.setAttribute?.(THINKING_EXPANDED_ATTR, "1");
  } else if (host.getAttribute?.(THINKING_EXPANDED_ATTR) !== null) {
    host.removeAttribute?.(THINKING_EXPANDED_ATTR);
  }
  if (hasCollapsed) {
    if (host.getAttribute?.(THINKING_COLLAPSED_ATTR) !== "1") host.setAttribute?.(THINKING_COLLAPSED_ATTR, "1");
  } else if (host.getAttribute?.(THINKING_COLLAPSED_ATTR) !== null) {
    host.removeAttribute?.(THINKING_COLLAPSED_ATTR);
  }
  return { hasExpanded, hasCollapsed };
}

export function syncThinkingPanelStates(root: ParentNode): void {
  if (!root) return;
  if ((root as Element).matches?.(THINKING_STATE_HOST_SEL)) {
    syncThinkingHostExpandState(root as HTMLElement);
  }
  if (typeof root.querySelectorAll !== "function") return;
  const hosts = root.querySelectorAll<HTMLElement>(THINKING_STATE_HOST_SEL);
  for (const host of hosts) {
    syncThinkingHostExpandState(host);
  }
}

/**
 * Mark inner clipping wrappers (overflow: hidden/clip or gradient mask-image) inside open/streaming
 * thinking panels so the outer scrollable container displays the full trace without top/bottom truncation.
 * Never touches collapsed 0px accordions.
 */
export function unclipThinkingContainers(
  root: ParentNode,
  getStyle: typeof getComputedStyle = globalThis.getComputedStyle,
): number {
  if (!root || typeof root.querySelectorAll !== "function" || typeof getStyle !== "function") return 0;
  let marked = 0;
  const hosts = root.querySelectorAll<HTMLElement>(THINKING_STATE_HOST_SEL);
  for (const host of hosts) {
    const { hasCollapsed: isCollapsed } = syncThinkingHostExpandState(host);
    if (isCollapsed) {
      if (typeof host.querySelectorAll === "function") {
        for (const prev of host.querySelectorAll<HTMLElement>(`[${UNCLIP_ATTR}]`)) {
          prev.removeAttribute(UNCLIP_ATTR);
        }
      }
      continue;
    }
    const children = Array.from(host.children ?? []) as HTMLElement[];
    const bodies = children.length > 1 ? children.slice(1) : children;
    for (const body of bodies) {
      const bodyHeight = body.getBoundingClientRect?.().height ?? body.clientHeight ?? 0;
      if (bodyHeight <= 20) {
        if (typeof body.querySelectorAll === "function") {
          for (const prev of body.querySelectorAll<HTMLElement>(`[${UNCLIP_ATTR}]`)) {
            prev.removeAttribute(UNCLIP_ATTR);
          }
        }
        continue;
      }
      if (typeof body.querySelectorAll !== "function") continue;
      for (const el of body.querySelectorAll<HTMLElement>("div, section, ul, ol")) {
        try {
          const s = getStyle(el) as CSSStyleDeclaration & { webkitMaskImage?: string };
          const oy = s.overflowY || s.overflow || "";
          const clippedOverflow =
            (oy === "hidden" || oy === "clip") &&
            (el.clientHeight ?? 0) > 20 &&
            (el.scrollHeight ?? 0) > (el.clientHeight ?? 0) + 2;
          const mask = `${s.maskImage || ""} ${s.webkitMaskImage || ""}`;
          const hasMaskFade = mask.includes("gradient(");
          if (clippedOverflow || hasMaskFade) {
            if (el.getAttribute(UNCLIP_ATTR) !== "1") {
              el.setAttribute(UNCLIP_ATTR, "1");
              marked++;
            }
          }
        } catch {
          /* detached / test stub */
        }
      }
    }
  }
  return marked;
}

export default definePlugin({
  id: "thinkingPanel",
  name: "ThinkingPanel",
  description:
    "Clean up tool-call/thinking fade backgrounds, enable scrollable tool-call history, and cap max height when manually expanded.",
  tags: ["Messages", "Appearance"],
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
      document.querySelectorAll(`[${UNCLIP_ATTR}]`).forEach((n) => n.removeAttribute(UNCLIP_ATTR));
      document.querySelectorAll(`[${THINKING_EXPANDED_ATTR}]`).forEach((n) => n.removeAttribute(THINKING_EXPANDED_ATTR));
      document.querySelectorAll(`[${THINKING_COLLAPSED_ATTR}]`).forEach((n) => n.removeAttribute(THINKING_COLLAPSED_ATTR));
    };
    const sweep = (root: ParentNode = document) => {
      syncThinkingPanelStates(root);
      if (ctx.settings.cleanBackground !== false) cleanThinkingGradients(root);
      if (ctx.settings.scrollableHistory !== false) unclipThinkingContainers(root);
    };
    const apply = () => {
      style.textContent = buildThinkingPanelCss(ctx.settings);
      if (ctx.settings.cleanBackground === false && ctx.settings.scrollableHistory === false) clearMarks();
      else sweep();
    };
    ctx.on("settings:thinkingPanel", apply);
    ctx.on("gemini:response-start", () => sweep());
    ctx.on("gemini:response-end", () => sweep());
    ctx.on("gemini:route", () => ctx.setTimeout(() => sweep(), 300));
    ctx.cleanup(
      gemini.watch(THINKING_STATE_HOST_SEL, (host) => {
        syncThinkingHostExpandState(host);
        if (typeof MutationObserver !== "function") return;
        const mo = new MutationObserver((records) => {
          for (let i = 0; i < records.length; i++) {
            const rec = records[i]!;
            if (rec.type === "attributes" && rec.attributeName?.startsWith("data-ggpp-")) continue;
            syncThinkingHostExpandState(host);
            if (rec.type === "attributes" && rec.attributeName === "aria-expanded") {
              if (ctx.settings.scrollableHistory !== false) unclipThinkingContainers(host.parentElement ?? host);
            }
            return;
          }
        });
        mo.observe(host, {
          attributes: true,
          attributeFilter: ["aria-expanded"],
          childList: true,
          subtree: true,
        });
        return () => mo.disconnect();
      }),
    );
    ctx.cleanup(gemini.watch(gemini.SEL.thoughts, (el) => sweep(el.closest(gemini.SEL.conversationTurn) ?? el.parentElement ?? el)));
    ctx.cleanup(gemini.watch(gemini.SEL.conversationTurn, (el) => sweep(el)));
    ctx.cleanup(gemini.watch(gemini.SEL.modelResponse, (el) => sweep(el)));
    document.addEventListener(
      "click",
      (e) => {
        if (ctx.settings.cleanBackground === false && ctx.settings.scrollableHistory === false) return;
        const turn = (e.target instanceof Element ? e.target : null)?.closest(gemini.SEL.conversationTurn);
        if (turn) setTimeout(() => sweep(turn), 80);
      },
      { capture: true, signal: ctx.signal },
    );
    ctx.setInterval(() => {
      if (!document.hidden && (ctx.settings.cleanBackground !== false || ctx.settings.scrollableHistory !== false) && gemini.isGenerating()) {
        const responses = gemini.qa(gemini.SEL.modelResponse);
        const lastResp = responses[responses.length - 1];
        if (!lastResp) return;
        const turn = lastResp.closest<HTMLElement>(gemini.SEL.conversationTurn);
        const target =
          turn && turn.querySelectorAll(gemini.SEL.modelResponse).length <= 2
            ? turn
            : lastResp;
        if (target.querySelector('spark-thinking-steps, [data-testid="spark-thinking-steps"], [data-test-id="spark-thinking-steps"], [data-testid="chat-turn-thinking"], [data-test-id="chat-turn-thinking"], model-thoughts, thinking-overlay')) {
          sweep(target);
        }
      }
    }, 1000);
    ctx.cleanup(clearMarks);
    apply();
  },
});
