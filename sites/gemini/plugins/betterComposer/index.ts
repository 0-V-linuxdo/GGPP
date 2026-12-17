import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";

export const DEFAULT_BOTTOM_SCALE = 50;
export const MIN_BOTTOM_SCALE = 0;
export const MAX_BOTTOM_SCALE = 150;

const BASE_DISCLAIMER_HEIGHT_PX = 28;
const BASE_DISCLAIMER_PAD_Y_PX = 4;
const BASE_CONTAINER_PAD_BOTTOM_PX = 8;
const BASE_TOTAL_BOTTOM_PX = 36;

/** Home zero-state wash — keep scoped under modular-zero-state. */
export const HIDE_BLUE_BACKGROUND_SELECTOR = "modular-zero-state .blur-bg";

/** Chat lm-glow paint host ::before — colored ambient glow body. */
export const HIDE_BLUE_LM_GLOW_BEFORE_SELECTOR =
  "chat-window.show-lm-background > div.lm-glow::before";

/** Exact rules for hiding Gemini's blue decorative wash & ambient glow. */
export const HIDE_BLUE_BACKGROUND_CSS = [
  `${HIDE_BLUE_BACKGROUND_SELECTOR} { display: none !important; }`,
  `${HIDE_BLUE_LM_GLOW_BEFORE_SELECTOR} { background-image: none !important; }`,
].join("\n");

/** Chat lm-glow paint host ::after — dark zero-state ambient bloom shadow. */
export const HIDE_GLOW_SHADOW_SELECTOR =
  "chat-window.show-lm-background > div.lm-glow::after";

export const HIDE_GLOW_SHADOW_CSS = `${HIDE_GLOW_SHADOW_SELECTOR} { display: none !important; }`;

export function normalizeBottomScale(scale: unknown): number {
  const n = Number(scale);
  return Number.isFinite(n)
    ? Math.min(MAX_BOTTOM_SCALE, Math.max(MIN_BOTTOM_SCALE, Math.round(n)))
    : DEFAULT_BOTTOM_SCALE;
}

export function normalizeOpacity(opacity: unknown): number {
  const n = Number(opacity);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 100;
}

export function normalizeBlur(blur: unknown): number {
  const n = Number(blur);
  return Number.isFinite(n) ? Math.min(40, Math.max(0, n)) : 16;
}

/**
 * Build CSS that scales the spacing between Gemini's composer and the bottom of the viewport.
 * - 100%: untouched (returns empty string).
 * - 0%: flush to bottom (collapses disclaimer height and composer bottom padding).
 * - 1..99%: proportionally compresses disclaimer spacing and composer bottom padding.
 * - 101..150%: adds proportional bottom padding on input-container.
 */
/** Scope Island UI bottom-dock spacing strictly to active conversations so New Chat vertical centering stays intact. */
export const ISLAND_ACTIVE_COMPOSER_DOCK_SELECTOR =
  ":is([data-chat-island-root], [data-chat-container]):has([data-test-id='user-query'], [data-test-id='model-response']) [data-chat-composer-dock]";

export function buildComposerBottomOffsetCss(scale: unknown): string {
  const pct = normalizeBottomScale(scale);
  if (pct === 100) return "";
  const activeDock = ISLAND_ACTIVE_COMPOSER_DOCK_SELECTOR;

  if (pct === 0) {
    return `
      hallucination-disclaimer, .hallucination-disclaimer,
      ${activeDock} [data-test-id*='disclaimer' i], ${activeDock} [data-testid*='disclaimer' i], ${activeDock} > p {
        height: 0 !important;
        min-height: 0 !important;
        max-height: 0 !important;
        margin-top: 0 !important;
        margin-bottom: 0 !important;
        padding-top: 0 !important;
        padding-bottom: 0 !important;
        overflow: hidden !important;
      }
      input-container:not(:has(.is-zero-state)), input-container:not(:has(.is-zero-state)) .input-area-container, input-area-v2:not(:has(.is-zero-state)), ${activeDock} {
        padding-bottom: 0 !important;
        margin-bottom: 0 !important;
      }
    `;
  }

  if (pct < 100) {
    const factor = pct / 100;
    const disclaimerMaxH = Math.round(BASE_DISCLAIMER_HEIGHT_PX * factor);
    const disclaimerPadY = Math.round(BASE_DISCLAIMER_PAD_Y_PX * factor);
    const containerPadBottom = Math.round(BASE_CONTAINER_PAD_BOTTOM_PX * factor);
    return `
      hallucination-disclaimer, .hallucination-disclaimer,
      ${activeDock} [data-test-id*='disclaimer' i], ${activeDock} [data-testid*='disclaimer' i], ${activeDock} > p {
        min-height: 0 !important;
        max-height: ${disclaimerMaxH}px !important;
        margin-top: 0 !important;
        margin-bottom: 0 !important;
        padding-top: ${disclaimerPadY}px !important;
        padding-bottom: ${disclaimerPadY}px !important;
        line-height: 1.15 !important;
        overflow: hidden !important;
      }
      input-container:not(:has(.is-zero-state)), input-container:not(:has(.is-zero-state)) .input-area-container, ${activeDock} {
        padding-bottom: ${containerPadBottom}px !important;
        margin-bottom: 0 !important;
      }
    `;
  }

  const extraPx = Math.round(((pct - 100) / 100) * BASE_TOTAL_BOTTOM_PX);
  return `
      input-container:not(:has(.is-zero-state)), ${activeDock} {
        padding-bottom: ${extraPx}px !important;
      }
    `;
}

export function buildComposerOpacityCss(opacity: unknown, blur: unknown): string {
  const op = normalizeOpacity(opacity);
  if (op >= 100) return "";
  const bl = normalizeBlur(blur);
  return `
      input-container.input-gradient, input-container, input-container .input-area-container, input-area-v2, [data-chat-composer-dock] { background: transparent !important; box-shadow: none !important; }
      input-container::before, input-container::after, [data-chat-composer-dock]::before, [data-chat-composer-dock]::after { background: none !important; }
      input-area-v2 .input-area, [data-chat-composer-dock] form {
        border-radius: var(--ggpp-composer-radius, 32px) !important;
        border: 1px solid var(--gem-sys-color--outline-variant, color-mix(in srgb, currentColor 18%, transparent)) !important;
        box-sizing: border-box;
        background-color: color-mix(in srgb, var(--gem-sys-color--surface-container, var(--ggpp-surface)) ${op}%, transparent) !important;
        ${bl > 0 ? `backdrop-filter: blur(${bl}px) !important;` : ""}
      }
    `;
}

export interface BetterComposerSettings {
  bottomScale?: unknown;
  opacity?: unknown;
  blur?: unknown;
  hideBlueBackground?: unknown;
  hideGlowShadow?: unknown;
}

export function buildBetterComposerCss(settings: BetterComposerSettings): string {
  const chunks: string[] = [];
  const bottomCss = buildComposerBottomOffsetCss(settings.bottomScale);
  if (bottomCss) chunks.push(bottomCss);
  const opacityCss = buildComposerOpacityCss(settings.opacity, settings.blur);
  if (opacityCss) chunks.push(opacityCss);
  if (settings.hideBlueBackground !== false) chunks.push(HIDE_BLUE_BACKGROUND_CSS);
  if (settings.hideGlowShadow !== false) chunks.push(HIDE_GLOW_SHADOW_CSS);
  return chunks.join("\n");
}

export default definePlugin({
  id: "betterComposer",
  name: "BetterComposer",
  description:
    "Customize the message box appearance: bottom spacing, frosted transparency, and hiding Gemini's ambient blue glow & dark bloom shadow.",
  tags: ["Composer", "Appearance"],
  dependencies: ["gemini"],
  icon: I.blend,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-12-14",
  settings: {
    bottomScale: {
      type: "number",
      label: "Bottom spacing",
      description:
        "Bottom spacing relative to Gemini's default (0% flush, 100% default).",
      default: DEFAULT_BOTTOM_SCALE,
      min: MIN_BOTTOM_SCALE,
      max: MAX_BOTTOM_SCALE,
      slider: true,
      unit: "%",
    },
    opacity: {
      type: "number",
      label: "Opacity",
      description: "Background opacity of the message box. 100 is fully opaque.",
      default: 100,
      min: 0,
      max: 100,
      slider: true,
      unit: "%",
    },
    blur: {
      type: "number",
      label: "Blur",
      description: "Backdrop blur in pixels; used when opacity is below 100.",
      default: 16,
      min: 0,
      max: 40,
      slider: true,
      unit: "px",
    },
    hideBlueBackground: {
      type: "boolean",
      label: "Hide blue ambient glow",
      description: "Hide Gemini's home zero-state .blur-bg wash and chat-window lm-glow ::before radial glow.",
      default: true,
    },
    hideGlowShadow: {
      type: "boolean",
      label: "Hide dark bloom shadow",
      description: "Hide Gemini's zero-state ambient bloom shadow (lm-glow ::after) behind the greeting and composer.",
      default: true,
    },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const style = ctx.css("");
    let stopWatch: (() => void) | null = null;

    const apply = () => {
      const { bottomScale, opacity, blur, hideBlueBackground, hideGlowShadow } = ctx.settings;
      const op = normalizeOpacity(opacity);
      style.textContent = buildBetterComposerCss({
        bottomScale,
        opacity,
        blur,
        hideBlueBackground,
        hideGlowShadow,
      });
      if (op < 100) {
        if (!stopWatch) {
          // Gemini rounds the outer box; give the inner surface the same radius once it is see-through.
          stopWatch = gemini.watch("input-area-v2, [data-chat-composer-dock] form", (box) => {
            const r = getComputedStyle(box).borderTopLeftRadius;
            if (r && r !== "0px") box.style.setProperty("--ggpp-composer-radius", r);
            return () => box.style.removeProperty("--ggpp-composer-radius");
          });
        }
      } else if (stopWatch) {
        stopWatch();
        stopWatch = null;
      }
    };

    ctx.cleanup(() => {
      stopWatch?.();
      stopWatch = null;
    });
    ctx.on("settings:betterComposer", apply);
    apply();
  },
});
