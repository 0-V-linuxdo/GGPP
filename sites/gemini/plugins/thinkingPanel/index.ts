import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";

export interface ThinkingPanelOptions {
  cleanBackground?: unknown;
  scrollableHistory?: unknown;
  expandedMaxHeight?: unknown;
}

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
      :is(model-thoughts, thinking-overlay) :is(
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
        [class*="fade" i],
        [class*="gradient" i]
      ) {
        background: transparent !important;
        background-image: none !important;
      }
      :is(model-thoughts, thinking-overlay) :is(
        .thoughts-content,
        .thoughts-container,
        .thought-content,
        .thinking-content,
        .thoughts-preview
      )::before,
      :is(model-thoughts, thinking-overlay) :is(
        .thoughts-content,
        .thoughts-container,
        .thought-content,
        .thinking-content,
        .thoughts-preview
      )::after {
        background: transparent !important;
        background-image: none !important;
      }
    `);
  }

  if (scrollable) {
    parts.push(`
      /* Allow scrolling through tool-call and thinking history. */
      :is(model-thoughts, thinking-overlay) :is(
        .thoughts-content,
        .thoughts-container,
        .thought-content,
        .thinking-content,
        .thoughts-preview,
        .thoughts-content-expanded,
        .mat-expansion-panel-body
      ) {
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
      :is(model-thoughts, thinking-overlay) :is(
        .thoughts-content-expanded,
        .thoughts-content[aria-hidden="false"],
        .thoughts-container[aria-expanded="true"],
        .mat-expanded .mat-expansion-panel-body,
        [data-expanded="true"] .thoughts-content,
        .thoughts-content:not(.collapsed)
      ) {
        max-height: ${maxHeight}px !important;
        overflow-y: auto !important;
        overscroll-behavior: contain;
      }
    `);
  }

  return parts.join("\n").trim();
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
  updated: "2026-12-11",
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
    const style = ctx.css("");
    const apply = () => {
      style.textContent = buildThinkingPanelCss(ctx.settings);
    };
    ctx.on("settings:thinkingPanel", apply);
    apply();
  },
});
