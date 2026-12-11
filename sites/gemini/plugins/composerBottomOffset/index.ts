import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";

export const DEFAULT_BOTTOM_SCALE = 50;
export const MIN_BOTTOM_SCALE = 0;
export const MAX_BOTTOM_SCALE = 150;

const BASE_DISCLAIMER_HEIGHT_PX = 28;
const BASE_DISCLAIMER_PAD_Y_PX = 4;
const BASE_CONTAINER_PAD_BOTTOM_PX = 8;
const BASE_TOTAL_BOTTOM_PX = 36;

export function normalizeBottomScale(scale: unknown): number {
  const n = Number(scale);
  return Number.isFinite(n)
    ? Math.min(MAX_BOTTOM_SCALE, Math.max(MIN_BOTTOM_SCALE, Math.round(n)))
    : DEFAULT_BOTTOM_SCALE;
}

/**
 * Build CSS that scales the spacing between Gemini's composer and the bottom of the viewport.
 * - 100%: untouched (returns empty string).
 * - 0%: flush to bottom (collapses disclaimer height and composer bottom padding).
 * - 1..99%: proportionally compresses disclaimer spacing and composer bottom padding.
 * - 101..150%: adds proportional bottom padding on input-container.
 *
 * Intentionally avoids touching `visibility`, `background`, `border`, or `backdrop-filter`
 * so it composes cleanly with `hideFooterDisclaimer` and `composerOpacity`.
 */
export function buildComposerBottomOffsetCss(scale: unknown): string {
  const pct = normalizeBottomScale(scale);
  if (pct === 100) return "";

  if (pct === 0) {
    return `
      hallucination-disclaimer, .hallucination-disclaimer {
        height: 0 !important;
        min-height: 0 !important;
        max-height: 0 !important;
        margin-top: 0 !important;
        margin-bottom: 0 !important;
        padding-top: 0 !important;
        padding-bottom: 0 !important;
        overflow: hidden !important;
      }
      input-container, input-container .input-area-container, input-area-v2 {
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
      hallucination-disclaimer, .hallucination-disclaimer {
        min-height: 0 !important;
        max-height: ${disclaimerMaxH}px !important;
        margin-top: 0 !important;
        margin-bottom: 0 !important;
        padding-top: ${disclaimerPadY}px !important;
        padding-bottom: ${disclaimerPadY}px !important;
        line-height: 1.15 !important;
        overflow: hidden !important;
      }
      input-container, input-container .input-area-container {
        padding-bottom: ${containerPadBottom}px !important;
        margin-bottom: 0 !important;
      }
    `;
  }

  const extraPx = Math.round(((pct - 100) / 100) * BASE_TOTAL_BOTTOM_PX);
  return `
      input-container {
        padding-bottom: ${extraPx}px !important;
      }
    `;
}

export default definePlugin({
  id: "composerBottomOffset",
  name: "ComposerBottomOffset",
  description:
    "Customize the distance between the message box and the bottom of the page (defaults to half of Gemini's original spacing).",
  tags: ["Composer", "Appearance"],
  icon: I.fold,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-12-11",
  settings: {
    bottomScale: {
      type: "number",
      label: "Bottom spacing",
      description:
        "Percentage of Gemini's original bottom spacing. 50% is half of the default, 100% keeps Gemini's default, and 0% sits flush at the bottom.",
      default: DEFAULT_BOTTOM_SCALE,
      min: MIN_BOTTOM_SCALE,
      max: MAX_BOTTOM_SCALE,
      slider: true,
      unit: "%",
    },
  },
  start(ctx) {
    const style = ctx.css("");
    const apply = () => {
      style.textContent = buildComposerBottomOffsetCss(ctx.settings.bottomScale);
    };
    ctx.on("settings:composerBottomOffset", apply);
    apply();
  },
});
