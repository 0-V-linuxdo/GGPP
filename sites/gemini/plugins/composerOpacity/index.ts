import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";

function normalizeOpacity(opacity: unknown): number {
  const n = Number(opacity);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 100;
}

function normalizeBlur(blur: unknown): number {
  const n = Number(blur);
  return Number.isFinite(n) ? Math.min(40, Math.max(0, n)) : 16;
}

export function buildComposerOpacityCss(opacity: unknown, blur: unknown): string {
  const op = normalizeOpacity(opacity);
  if (op >= 100) return "";
  const bl = normalizeBlur(blur);
  return `
      input-container.input-gradient, input-container, input-container .input-area-container, input-area-v2 { background: transparent !important; box-shadow: none !important; }
      input-container::before, input-container::after { background: none !important; }
      input-area-v2 .input-area {
        border-radius: var(--ggpp-composer-radius, 32px) !important;
        border: 1px solid var(--gem-sys-color--outline-variant, color-mix(in srgb, currentColor 18%, transparent)) !important;
        box-sizing: border-box;
        background-color: color-mix(in srgb, var(--gem-sys-color--surface-container, var(--ggpp-surface)) ${op}%, transparent) !important;
        ${bl > 0 ? `backdrop-filter: blur(${bl}px) !important;` : ""}
      }
    `;
}

export default definePlugin({
  id: "composerOpacity",
  name: "ComposerOpacity",
  description: "Make the message box see-through with an optional frosted blur.",
  tags: ["Composer", "Appearance"],
  dependencies: ["gemini"],
  icon: I.blend,
  enabledByDefault: false,
  liveSettings: true,
  updated: "2026-10-14",
  settings: {
    opacity: { type: "number", label: "Opacity", description: "Background opacity of the message box. 100 is fully opaque.", default: 100, min: 0, max: 100, slider: true, unit: "%" },
    blur: { type: "number", label: "Blur", description: "Backdrop blur in pixels; used when opacity is below 100.", default: 16, min: 0, max: 40, slider: true, unit: "px" },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const style = ctx.css("");
    let stopWatch: (() => void) | null = null;

    const apply = () => {
      const { opacity, blur } = ctx.settings;
      const op = normalizeOpacity(opacity);
      style.textContent = buildComposerOpacityCss(opacity, blur);
      if (op < 100) {
        if (!stopWatch) {
          // Gemini rounds the outer box; give the inner surface the same radius once it is see-through.
          stopWatch = gemini.watch("input-area-v2", (box) => {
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
    ctx.on("settings:composerOpacity", apply);
    apply();
  },
});
