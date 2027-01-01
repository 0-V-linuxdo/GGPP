import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";

export type SlimScrollbarScope = "sidebar" | "all";

export interface SlimScrollbarOptions {
  width?: unknown;
  scope?: unknown;
  autoHide?: unknown;
}

const SIDENAV_ROOT_SEL =
  ':is(side-navigation-content, [data-sidenav-island-root], [data-test-id="side-nav"], [data-testid="side-nav"], bard-sidenav)';

const COLLAPSED_SIDENAV_SEL =
  `${SIDENAV_ROOT_SEL}:is([data-collapsed="true"], [data-ggpp-sidenav-collapsed="1"])`;

const BASE_UI_V_TRACK_SEL =
  ':is([data-id$="-scrollbar"][data-orientation="vertical"], [role="scrollbar"][data-orientation="vertical"], .base-ui-disable-scrollbar ~ [data-orientation="vertical"]:not([role]):not([data-activation-direction]):has(> [data-orientation="vertical"]:not([role]):only-child:empty))';

const BASE_UI_H_TRACK_SEL =
  ':is([data-id$="-scrollbar"][data-orientation="horizontal"], [role="scrollbar"][data-orientation="horizontal"], .base-ui-disable-scrollbar ~ [data-orientation="horizontal"]:not([role]):not([data-activation-direction]):has(> [data-orientation="horizontal"]:not([role]):only-child:empty))';

const BASE_UI_V_TRACK_PARENT_SEL =
  ':is([data-id$="-scrollbar"][data-orientation="vertical"], [role="scrollbar"][data-orientation="vertical"], .base-ui-disable-scrollbar ~ [data-orientation="vertical"]:not([role]):not([data-activation-direction]))';

const BASE_UI_H_TRACK_PARENT_SEL =
  ':is([data-id$="-scrollbar"][data-orientation="horizontal"], [role="scrollbar"][data-orientation="horizontal"], .base-ui-disable-scrollbar ~ [data-orientation="horizontal"]:not([role]):not([data-activation-direction]))';

const BASE_UI_V_THUMB_SEL = ':is([data-id$="-thumb"], [data-orientation="vertical"]:not([role]):only-child:empty)';

const BASE_UI_H_THUMB_SEL = ':is([data-id$="-thumb"], [data-orientation="horizontal"]:not([role]):only-child:empty)';

const NATIVE_SCROLLBAR_EXCLUDE_SEL =
  ':not(.base-ui-disable-scrollbar):not(.gds-sidenav-list):not(.ggpp-cats):not(.ggpp-ct-stack):not(.ggpp-rt-panel):not(.uspp-tabs):not(.no-scrollbar):not(.scrollbar-none):not([style*="scrollbar-width: none"]):not([style*="scrollbar-width:none"])';

export function normalizeScrollbarWidth(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 3;
  return Math.min(8, Math.max(2, Math.round(n)));
}

export function normalizeScrollbarScope(raw: unknown): SlimScrollbarScope {
  return raw === "sidebar" ? "sidebar" : "all";
}

export function buildSlimScrollbarCss(opts: SlimScrollbarOptions = {}): string {
  const w = normalizeScrollbarWidth(opts.width);
  const scope = normalizeScrollbarScope(opts.scope);
  const autoHide = Boolean(opts.autoHide);
  const hoverW = Math.min(8, w + 1);
  const trackW = Math.max(8, w + 5);
  const nativePad = 2;
  const nativeBox = w + nativePad * 2;

  const baseUiScopePrefix = scope === "sidebar" ? `${SIDENAV_ROOT_SEL} ` : "";
  const nativeTargetSel =
    scope === "sidebar"
      ? `${SIDENAV_ROOT_SEL}${NATIVE_SCROLLBAR_EXCLUDE_SEL}, ${SIDENAV_ROOT_SEL} *${NATIVE_SCROLLBAR_EXCLUDE_SEL}, #ggpp-layer *${NATIVE_SCROLLBAR_EXCLUDE_SEL}`
      : `html${NATIVE_SCROLLBAR_EXCLUDE_SEL}, body${NATIVE_SCROLLBAR_EXCLUDE_SEL}, body *${NATIVE_SCROLLBAR_EXCLUDE_SEL}`;

  const autoHideCss = autoHide
    ? `
      ${baseUiScopePrefix}${BASE_UI_V_TRACK_PARENT_SEL}:not(:hover):not(:active):not([data-hovering]):not([data-scrolling]) > ${BASE_UI_V_THUMB_SEL},
      ${baseUiScopePrefix}${BASE_UI_H_TRACK_PARENT_SEL}:not(:hover):not(:active):not([data-hovering]):not([data-scrolling]) > ${BASE_UI_H_THUMB_SEL} {
        opacity: 0 !important;
      }
      ${SIDENAV_ROOT_SEL}:hover ${BASE_UI_V_TRACK_PARENT_SEL} > ${BASE_UI_V_THUMB_SEL},
      ${baseUiScopePrefix}.base-ui-disable-scrollbar:hover ~ ${BASE_UI_V_TRACK_PARENT_SEL} > ${BASE_UI_V_THUMB_SEL},
      ${baseUiScopePrefix}.base-ui-disable-scrollbar:hover ~ ${BASE_UI_H_TRACK_PARENT_SEL} > ${BASE_UI_H_THUMB_SEL} {
        opacity: 1 !important;
      }
      ${
        scope === "all"
          ? `
      :is([data-chat-scrollport], infinite-scroller.chat-history, #chat-history, .chat-history-scroll-container, code-block, [data-testid="code-block"], pre, [data-base-ui-portal], [data-floating-ui-portal], .cdk-overlay-container, #at-mentions-v2-panel, [role="menu"], [role="listbox"], [role="dialog"], mat-dialog-container, input-container, input-area-v2, [data-chat-composer-dock]):hover ${BASE_UI_V_TRACK_PARENT_SEL} > ${BASE_UI_V_THUMB_SEL},
      :is([data-chat-scrollport], infinite-scroller.chat-history, #chat-history, .chat-history-scroll-container, code-block, [data-testid="code-block"], pre, [data-base-ui-portal], [data-floating-ui-portal], .cdk-overlay-container, #at-mentions-v2-panel, [role="menu"], [role="listbox"], [role="dialog"], mat-dialog-container, input-container, input-area-v2, [data-chat-composer-dock]):hover ${BASE_UI_H_TRACK_PARENT_SEL} > ${BASE_UI_H_THUMB_SEL} {
        opacity: 1 !important;
      }
      `
          : ""
      }
      :is(${nativeTargetSel}):not(:hover):not(:active)::-webkit-scrollbar-thumb {
        background-color: transparent !important;
      }
    `
    : "";

  return `
    :root {
      --ggpp-slim-sb-thumb: color-mix(in srgb, var(--gem-sys-color--on-surface, #1f1f1f) 20%, transparent);
      --ggpp-slim-sb-thumb-active: color-mix(in srgb, var(--gem-sys-color--on-surface, #1f1f1f) 38%, transparent);
    }
    :where(body.dark-theme, html.dark-theme, :root[data-ggpp-theme="dark"], html[data-color-scheme="dark"], [data-root-style="dark"]) {
      --ggpp-slim-sb-thumb: color-mix(in srgb, var(--gem-sys-color--on-surface, #e3e3e3) 22%, transparent);
      --ggpp-slim-sb-thumb-active: color-mix(in srgb, var(--gem-sys-color--on-surface, #e3e3e3) 42%, transparent);
    }

    /* Neon Island Base UI custom ScrollArea vertical & horizontal scrollbars */
    ${baseUiScopePrefix}${BASE_UI_V_TRACK_SEL} {
      width: ${trackW}px !important;
      min-width: 0 !important;
      padding-inline: 2px !important;
      box-sizing: border-box !important;
      background: transparent !important;
      justify-content: flex-end !important;
    }
    ${baseUiScopePrefix}${BASE_UI_V_TRACK_PARENT_SEL} > ${BASE_UI_V_THUMB_SEL} {
      width: ${w}px !important;
      min-width: ${w}px !important;
      max-width: ${w}px !important;
      margin-inline-start: auto !important;
      margin-inline-end: 0 !important;
      align-self: flex-end !important;
      border-radius: 9999px !important;
      background-color: var(--ggpp-slim-sb-thumb) !important;
      transition: width 120ms ease, background-color 140ms ease, opacity 140ms ease !important;
    }
    ${baseUiScopePrefix}${BASE_UI_V_TRACK_PARENT_SEL}:is(:hover, :active, [data-hovering], [data-scrolling]) > ${BASE_UI_V_THUMB_SEL} {
      width: ${hoverW}px !important;
      min-width: ${hoverW}px !important;
      max-width: ${hoverW}px !important;
      background-color: var(--ggpp-slim-sb-thumb-active) !important;
    }

    ${baseUiScopePrefix}${BASE_UI_H_TRACK_SEL} {
      height: ${trackW}px !important;
      min-height: 0 !important;
      padding-block: 2px !important;
      box-sizing: border-box !important;
      background: transparent !important;
      align-items: flex-end !important;
    }
    ${baseUiScopePrefix}${BASE_UI_H_TRACK_PARENT_SEL} > ${BASE_UI_H_THUMB_SEL} {
      height: ${w}px !important;
      min-height: ${w}px !important;
      max-height: ${w}px !important;
      margin-top: auto !important;
      margin-bottom: 0 !important;
      align-self: flex-end !important;
      border-radius: 9999px !important;
      background-color: var(--ggpp-slim-sb-thumb) !important;
      transition: height 120ms ease, background-color 140ms ease, opacity 140ms ease !important;
    }
    ${baseUiScopePrefix}${BASE_UI_H_TRACK_PARENT_SEL}:is(:hover, :active, [data-hovering], [data-scrolling]) > ${BASE_UI_H_THUMB_SEL} {
      height: ${hoverW}px !important;
      min-height: ${hoverW}px !important;
      max-height: ${hoverW}px !important;
      background-color: var(--ggpp-slim-sb-thumb-active) !important;
    }

    /* Native WebKit/Blink scrollbars (Legacy sidebar, chat scrollport, code blocks, dialogs) */
    :is(${nativeTargetSel})::-webkit-scrollbar,
    :is(${nativeTargetSel})::-webkit-scrollbar-corner {
      width: ${nativeBox}px !important;
      height: ${nativeBox}px !important;
      background: transparent !important;
    }
    :is(${nativeTargetSel})::-webkit-scrollbar-track {
      background: transparent !important;
    }
    :is(${nativeTargetSel})::-webkit-scrollbar-thumb {
      background-color: var(--ggpp-slim-sb-thumb) !important;
      background-clip: content-box !important;
      border: ${nativePad}px solid transparent !important;
      border-radius: 9999px !important;
      min-height: 36px !important;
      min-width: 36px !important;
    }
    :is(${nativeTargetSel})::-webkit-scrollbar-thumb:hover,
    :is(${nativeTargetSel})::-webkit-scrollbar-thumb:active {
      background-color: var(--ggpp-slim-sb-thumb-active) !important;
    }

    /* Always suppress scrollbars on the collapsed 52px sidebar rail */
    ${COLLAPSED_SIDENAV_SEL} :is(${BASE_UI_V_TRACK_SEL}, ${BASE_UI_H_TRACK_SEL}),
    ${SIDENAV_ROOT_SEL} > :is([data-collapsed="true"], [data-ggpp-sidenav-collapsed="1"]) :is(${BASE_UI_V_TRACK_SEL}, ${BASE_UI_H_TRACK_SEL}),
    ${SIDENAV_ROOT_SEL} :is([data-test-id="side-nav"], [data-testid="side-nav"]):is([data-collapsed="true"], [data-ggpp-sidenav-collapsed="1"]) :is(${BASE_UI_V_TRACK_SEL}, ${BASE_UI_H_TRACK_SEL}) {
      opacity: 0 !important;
      pointer-events: none !important;
    }
    ${COLLAPSED_SIDENAV_SEL}::-webkit-scrollbar,
    ${COLLAPSED_SIDENAV_SEL} *::-webkit-scrollbar {
      width: 0 !important;
      height: 0 !important;
      display: none !important;
    }
    ${autoHideCss}
  `;
}

export default definePlugin({
  id: "slimScrollbar",
  name: "SlimScrollbar",
  description:
    "Slim down Gemini's thick left sidebar scrollbar (and page scrollbars) into a sleek thin pill.",
  tags: ["Appearance", "Navigation"],
  icon: I.sidebar,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-12-21",
  settings: {
    width: {
      type: "number",
      label: "Scrollbar thickness",
      description: "Visible scrollbar thumb thickness in pixels (Gemini default is 8px).",
      default: 3,
      min: 2,
      max: 8,
      step: 1,
      slider: true,
      unit: "px",
    },
    scope: {
      type: "select",
      label: "Apply to",
      description: "Slim all Gemini scrollbars or only the left sidebar scrollbar.",
      default: "all",
      options: [
        { value: "all", label: "All Gemini scrollbars" },
        { value: "sidebar", label: "Left sidebar only" },
      ],
    },
    autoHide: {
      type: "boolean",
      label: "Subtle until hover",
      description: "Hide the scrollbar thumb until hovering the scrollable area.",
      default: false,
    },
  },
  start(ctx) {
    const style = ctx.css(buildSlimScrollbarCss(ctx.settings));
    ctx.on("settings:slimScrollbar", () => {
      style.textContent = buildSlimScrollbarCss(ctx.settings);
    });
  },
});
