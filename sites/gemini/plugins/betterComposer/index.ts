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
  `[data-chat-island-root] .blur-bg, [data-chat-island-root] .lm-glow, [data-chat-container] .blur-bg, [data-chat-container] .lm-glow { display: none !important; }`,
  `[data-ggpp-bc-glow="1"] { display: none !important; opacity: 0 !important; visibility: hidden !important; background-image: none !important; }`,
  `[data-ggpp-bc-glow-pseudo="1"]::before, [data-ggpp-bc-glow-pseudo="1"]::after { display: none !important; opacity: 0 !important; background-image: none !important; box-shadow: none !important; }`,
].join("\n");

/** Chat lm-glow paint host ::after — dark zero-state ambient bloom shadow. */
export const HIDE_GLOW_SHADOW_SELECTOR =
  "chat-window.show-lm-background > div.lm-glow::after";

export const HIDE_GLOW_SHADOW_CSS = `${HIDE_GLOW_SHADOW_SELECTOR} { display: none !important; }`;

const ISLAND_GLOW_ROOT_SEL = "[data-chat-island-root], [data-chat-container], declared-route-island-page";
const ISLAND_GLOW_PROTECTED_SEL = [
  "input-container",
  "[data-chat-composer-dock]",
  "form",
  "button",
  "a",
  "input",
  "textarea",
  "[contenteditable='true']",
  "h1",
  "h2",
  ".ggpp-greeting",
  "chat-spark-toggle",
  "[data-test-id='user-query']",
  "[data-test-id='model-response']",
  "[data-testid='user-query']",
  "[data-testid='model-response']",
  "side-navigation-content",
  "[data-sidenav-island-root]",
  "nav",
  "header",
  "footer",
  "#ggpp-layer",
  "[role='menu']",
  "[role='dialog']",
].join(", ");

const ISLAND_CONVERSATION_SEL =
  "user-query, [data-test-id='user-query'], [data-testid='user-query'], model-response, [data-test-id='model-response'], [data-testid='model-response'], [data-model-response-turn-id]";

function hasGlowFilterOrGradient(cs: CSSStyleDeclaration | null | undefined): boolean {
  if (!cs) return false;
  const bg = (cs.backgroundImage || "").toLowerCase();
  if (bg && bg !== "none" && /(?:radial|conic|linear)-gradient\(/i.test(bg)) return true;
  const filter = (cs.filter || "").toLowerCase();
  if (/blur\(\s*(?:[2-9]\d|\d{3,})px/i.test(filter)) return true;
  const shadow = (cs.boxShadow || "").toLowerCase();
  if (shadow && shadow !== "none" && /\b(?:[4-9]\d|\d{3,})px\b/.test(shadow)) return true;
  return false;
}

/**
 * Detect and mark/unmark Neon Island UI zero-state ambient blue/purple glow layers
 * (decorative blurred divs, gradient overlays, ambient canvases, and radial-gradient pseudo-elements)
 * while strictly protecting the greeting, composer, Chat|Task toggle, and real conversation messages.
 */
export function syncIslandAmbientGlow(root: ParentNode, hide: boolean): void {
  if (!root || typeof root.querySelectorAll !== "function") return;
  if (!hide) {
    root.querySelectorAll<HTMLElement>("[data-ggpp-bc-glow]").forEach((el) => el.removeAttribute("data-ggpp-bc-glow"));
    root.querySelectorAll<HTMLElement>("[data-ggpp-bc-glow-pseudo]").forEach((el) => el.removeAttribute("data-ggpp-bc-glow-pseudo"));
    return;
  }
  const hosts = Array.from(root.querySelectorAll<HTMLElement>(ISLAND_GLOW_ROOT_SEL));
  for (const host of hosts) {
    if (host.querySelector?.(ISLAND_CONVERSATION_SEL)) {
      host.querySelectorAll<HTMLElement>("[data-ggpp-bc-glow]").forEach((el) => el.removeAttribute("data-ggpp-bc-glow"));
      host.querySelectorAll<HTMLElement>("[data-ggpp-bc-glow-pseudo]").forEach((el) => el.removeAttribute("data-ggpp-bc-glow-pseudo"));
      continue;
    }

    // Check pseudo-elements on the zero-state root and its direct layout containers.
    const pseudoTargets: HTMLElement[] = [host, ...(Array.from(host.children ?? []) as HTMLElement[])];
    for (const target of pseudoTargets) {
      if (typeof getComputedStyle !== "function") break;
      try {
        const before = getComputedStyle(target, "::before");
        const after = getComputedStyle(target, "::after");
        const hasPseudoGlow =
          (before && before.content !== "none" && hasGlowFilterOrGradient(before)) ||
          (after && after.content !== "none" && hasGlowFilterOrGradient(after));
        if (hasPseudoGlow) target.setAttribute("data-ggpp-bc-glow-pseudo", "1");
        else if (target.hasAttribute("data-ggpp-bc-glow-pseudo")) target.removeAttribute("data-ggpp-bc-glow-pseudo");
      } catch {
        /* ignore test stubs */
      }
    }

    // Check decorative non-interactive glow elements (canvas, svg with blur/radialGradient, absolute/fixed blurred/gradient divs).
    const candidates = Array.from(host.querySelectorAll<HTMLElement>("canvas, svg, div, span"));
    for (const el of candidates) {
      if (el.getAttribute("data-ggpp-bc-glow") === "1") continue;
      if (el.matches?.(ISLAND_GLOW_PROTECTED_SEL) || el.closest?.("form, button, a, nav, header, footer, #ggpp-layer")) continue;
      if (el.querySelector?.(ISLAND_GLOW_PROTECTED_SEL)) continue;
      if ((el.textContent ?? "").trim().length > 0) continue;

      const tag = (el.tagName || "").toUpperCase();
      if (tag === "CANVAS") {
        el.setAttribute("data-ggpp-bc-glow", "1");
        continue;
      }
      if (tag === "SVG") {
        if (el.querySelector?.("feGaussianBlur, radialGradient")) {
          const r = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
          if (!r || (r.width >= 120 && r.height >= 80)) {
            el.setAttribute("data-ggpp-bc-glow", "1");
          }
        }
        continue;
      }

      if (typeof getComputedStyle !== "function") continue;
      try {
        const cs = getComputedStyle(el);
        const isOverlayLayer =
          cs.position === "absolute" ||
          cs.position === "fixed" ||
          cs.pointerEvents === "none" ||
          el.getAttribute("aria-hidden") === "true";
        if (!isOverlayLayer) continue;
        if (!hasGlowFilterOrGradient(cs)) continue;
        const r = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
        if (r && r.width > 0 && r.height > 0 && (r.width < 120 || r.height < 80)) continue;
        el.setAttribute("data-ggpp-bc-glow", "1");
      } catch {
        /* ignore test stubs */
      }
    }
  }
}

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
export function buildComposerBottomOffsetCss(scale: unknown): string {
  const pct = normalizeBottomScale(scale);
  if (pct === 100) return "";

  if (pct === 0) {
    return `
      hallucination-disclaimer, .hallucination-disclaimer,
      [data-chat-composer-dock] [data-test-id*='disclaimer' i], [data-chat-composer-dock] [data-testid*='disclaimer' i], [data-chat-composer-dock] > p {
        height: 0 !important;
        min-height: 0 !important;
        max-height: 0 !important;
        margin-top: 0 !important;
        margin-bottom: 0 !important;
        padding-top: 0 !important;
        padding-bottom: 0 !important;
        overflow: hidden !important;
      }
      input-container, input-container .input-area-container, input-area-v2, [data-chat-composer-dock] {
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
      [data-chat-composer-dock] [data-test-id*='disclaimer' i], [data-chat-composer-dock] [data-testid*='disclaimer' i], [data-chat-composer-dock] > p {
        min-height: 0 !important;
        max-height: ${disclaimerMaxH}px !important;
        margin-top: 0 !important;
        margin-bottom: 0 !important;
        padding-top: ${disclaimerPadY}px !important;
        padding-bottom: ${disclaimerPadY}px !important;
        line-height: 1.15 !important;
        overflow: hidden !important;
      }
      input-container, input-container .input-area-container, [data-chat-composer-dock] {
        padding-bottom: ${containerPadBottom}px !important;
        margin-bottom: 0 !important;
      }
    `;
  }

  const extraPx = Math.round(((pct - 100) / 100) * BASE_TOTAL_BOTTOM_PX);
  return `
      input-container, [data-chat-composer-dock] {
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
    let glowRaf = 0;
    let glowMo: MutationObserver | null = null;

    const shouldHideGlow = () =>
      ctx.settings.hideBlueBackground !== false || ctx.settings.hideGlowShadow !== false;

    const runGlowSync = () => {
      glowRaf = 0;
      if (typeof document === "undefined") return;
      syncIslandAmbientGlow(document, shouldHideGlow());
    };

    const scheduleGlowSync = () => {
      if (typeof document === "undefined" || glowRaf) return;
      if (typeof requestAnimationFrame === "function") {
        glowRaf = requestAnimationFrame(runGlowSync);
      } else {
        runGlowSync();
      }
    };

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
      if (typeof document !== "undefined") {
        syncIslandAmbientGlow(document, shouldHideGlow());
      }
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

    if (typeof document !== "undefined" && typeof MutationObserver !== "undefined" && document.body) {
      glowMo = new MutationObserver((records) => {
        if (!shouldHideGlow()) return;
        for (const r of records) {
          const t = r.target as Element | null;
          if (t?.closest?.("[data-lexical-editor], rich-textarea, .ql-editor, #ggpp-layer")) continue;
          if (t?.closest?.(ISLAND_GLOW_ROOT_SEL) || r.addedNodes.length > 0) {
            scheduleGlowSync();
            break;
          }
        }
      });
      glowMo.observe(document.body, { childList: true, subtree: true });
    }

    ctx.cleanup(() => {
      if (glowRaf && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(glowRaf);
        glowRaf = 0;
      }
      glowMo?.disconnect();
      glowMo = null;
      if (typeof document !== "undefined") syncIslandAmbientGlow(document, false);
      stopWatch?.();
      stopWatch = null;
    });
    ctx.on("gemini:route", () => scheduleGlowSync());
    ctx.on("settings:betterComposer", apply);
    apply();
  },
});
