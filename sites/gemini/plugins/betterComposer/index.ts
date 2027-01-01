import { definePlugin } from "../../shims/types";
import { isStreamingOrEditorNode } from "../../../../src/lib/dom";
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
  `[data-chat-island-root] .blur-bg, [data-chat-island-root] .lm-glow, [data-chat-container] .blur-bg, [data-chat-container] .lm-glow, declared-route-island-page .blur-bg, declared-route-island-page .lm-glow { display: none !important; }`,
  `[data-ggpp-bc-glow="1"] { display: none !important; opacity: 0 !important; visibility: hidden !important; background-image: none !important; }`,
  `[data-ggpp-bc-bg="1"] { background-image: none !important; box-shadow: none !important; }`,
  `[data-ggpp-bc-glow-pseudo="1"]::before, [data-ggpp-bc-glow-pseudo="1"]::after { display: none !important; opacity: 0 !important; background-image: none !important; box-shadow: none !important; }`,
].join("\n");

/** Chat lm-glow paint host ::after — dark zero-state ambient bloom shadow. */
export const HIDE_GLOW_SHADOW_SELECTOR =
  "chat-window.show-lm-background > div.lm-glow::after";

export const HIDE_GLOW_SHADOW_CSS = `${HIDE_GLOW_SHADOW_SELECTOR} { display: none !important; }`;

const ISLAND_GLOW_ROOT_SEL = "[data-chat-island-root], [data-chat-container], declared-route-island-page";
const ISLAND_SHELL_ANCESTOR_SEL = "main, [role='main'], chat-app, bard-sidenav-content, chat-window, body";
const ISLAND_GLOW_PROTECTED_SEL = [
  "input-container",
  "input-area-v2",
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
  "[role='tablist']",
  "[role='tab']",
  "[role='radiogroup']",
  "[role='radio']",
  "bard-mode-switcher",
  "[data-test-id='bard-mode-menu-button']",
  "[data-testid='bard-mode-menu-button']",
  "[data-test-id='user-query']",
  "[data-test-id='model-response']",
  "[data-testid='user-query']",
  "[data-testid='model-response']",
  "[data-model-response-turn-id]",
  "side-navigation-content",
  "[data-sidenav-island-root]",
  "[data-test-id='side-nav']",
  "nav",
  "header",
  "footer",
  "#ggpp-layer",
  "[role='menu']",
  "[role='dialog']",
].join(", ");

const ISLAND_GLOW_UNSAFE_ANCESTOR_SEL = [
  "input-container",
  "input-area-v2",
  "[data-chat-composer-dock]",
  "form",
  "button",
  "a",
  "h1",
  "h2",
  ".ggpp-greeting",
  "chat-spark-toggle",
  "[role='tablist']",
  "[role='tab']",
  "[role='radiogroup']",
  "[role='radio']",
  "bard-mode-switcher",
  "side-navigation-content",
  "[data-sidenav-island-root]",
  "[data-test-id='side-nav']",
  "nav",
  "header",
  "footer",
  "#ggpp-layer",
  "[role='menu']",
  "[role='dialog']",
].join(", ");

const ISLAND_CONVERSATION_SEL =
  "user-query, [data-test-id='user-query'], [data-testid='user-query'], model-response, [data-test-id='model-response'], [data-testid='model-response'], [data-model-response-turn-id]";

const GLOW_ATTRS = ["data-ggpp-bc-glow", "data-ggpp-bc-bg", "data-ggpp-bc-glow-pseudo"] as const;
const MAX_ANCESTOR_DEPTH = 6;
const MAX_CONTAINER_DEPTH = 5;

function clearGlowMarks(scope: ParentNode): void {
  for (const attr of GLOW_ATTRS) {
    scope.querySelectorAll?.<HTMLElement>(`[${attr}]`).forEach((el) => el.removeAttribute(attr));
  }
  const el = scope as unknown as HTMLElement;
  if (typeof el.removeAttribute === "function") {
    for (const attr of GLOW_ATTRS) {
      if (el.hasAttribute?.(attr)) el.removeAttribute(attr);
    }
  }
}

function getCssProp(cs: CSSStyleDeclaration | null | undefined, prop: string, camel: string): string {
  if (!cs) return "";
  const direct = (cs as unknown as Record<string, unknown>)[camel];
  if (typeof direct === "string" && direct) return direct;
  if (typeof cs.getPropertyValue === "function") return cs.getPropertyValue(prop) || "";
  return "";
}

function hasBlurFilter(cs: CSSStyleDeclaration | null | undefined): boolean {
  if (!cs) return false;
  const filter = (cs.filter || "").toLowerCase();
  if (!filter || filter === "none") return false;
  if (/blur\(\s*(?:[89]|[1-9]\d|\d{3,})(?:\.\d+)?px\s*\)/i.test(filter)) return true;
  if (/blur\(\s*(?:0?\.[5-9]|[1-9]\d*(?:\.\d+)?)(?:rem|em|vw|vh|vmin|vmax)\s*\)/i.test(filter)) return true;
  if (/\burl\(/i.test(filter)) return true;
  return false;
}

function hasStrongBlurFilter(cs: CSSStyleDeclaration | null | undefined): boolean {
  if (!cs) return false;
  const filter = (cs.filter || "").toLowerCase();
  if (!filter || filter === "none") return false;
  if (/blur\(\s*(?:[2-9]\d|\d{3,})(?:\.\d+)?px\s*\)/i.test(filter)) return true;
  if (/blur\(\s*(?:1\.(?:2[5-9]|[3-9]\d*)|[2-9]\d*(?:\.\d+)?)(?:rem|em|vw|vh|vmin|vmax)\s*\)/i.test(filter)) return true;
  if (/\burl\(/i.test(filter)) return true;
  return false;
}

function hasGlowBackgroundImage(cs: CSSStyleDeclaration | null | undefined): boolean {
  if (!cs) return false;
  const bgClip = (
    getCssProp(cs, "background-clip", "backgroundClip") ||
    getCssProp(cs, "-webkit-background-clip", "webkitBackgroundClip")
  ).toLowerCase();
  if (bgClip.includes("text")) return false;
  const bg = (cs.backgroundImage || "").toLowerCase();
  if (!bg || bg === "none") return false;
  if (/(?:radial|conic|linear)-gradient\(/i.test(bg)) return true;
  if (/url\([^)]*(?:glow|blur|aurora|ambient|mesh|wash)/i.test(bg)) return true;
  return false;
}

function hasGlowBoxShadow(cs: CSSStyleDeclaration | null | undefined): boolean {
  if (!cs) return false;
  const shadow = (cs.boxShadow || "").toLowerCase();
  return Boolean(shadow && shadow !== "none" && /\b(?:[4-9]\d|\d{3,})px\b/.test(shadow));
}

function hasGlowMask(cs: CSSStyleDeclaration | null | undefined): boolean {
  if (!cs) return false;
  const mask = (
    getCssProp(cs, "mask-image", "maskImage") ||
    getCssProp(cs, "-webkit-mask-image", "webkitMaskImage")
  ).toLowerCase();
  if (!mask || mask === "none") return false;
  return /(?:radial|conic|linear)-gradient\(|glow|blur|aurora|ambient/i.test(mask);
}

function hasGlowFilterOrGradient(cs: CSSStyleDeclaration | null | undefined): boolean {
  return (
    hasGlowBackgroundImage(cs) ||
    hasBlurFilter(cs) ||
    hasGlowBoxShadow(cs) ||
    hasGlowMask(cs)
  );
}

function hasContainerGlowBg(cs: CSSStyleDeclaration | null | undefined): boolean {
  return hasGlowBackgroundImage(cs) || hasGlowBoxShadow(cs);
}

function isProtectedOrUnsafe(el: HTMLElement): boolean {
  return Boolean(
    el.matches?.(ISLAND_GLOW_PROTECTED_SEL) ||
      el.closest?.(ISLAND_GLOW_UNSAFE_ANCESTOR_SEL),
  );
}

/**
 * Detect and mark/unmark Neon Island UI zero-state ambient blue/purple glow layers
 * (decorative blurred/masked/gradient divs, ambient canvases/svgs/images/videos,
 * wrapper-container gradients/shadows, sibling/ancestor shell layers, and deeper
 * pseudo-elements) while strictly protecting the greeting, composer, Chat|Task toggle,
 * sidebar, and active conversation turns.
 */
export function syncIslandAmbientGlow(root: ParentNode, hide: boolean): void {
  if (!root || typeof root.querySelectorAll !== "function") return;
  if (!hide) {
    clearGlowMarks(root);
    return;
  }
  const hosts = Array.from(root.querySelectorAll<HTMLElement>(ISLAND_GLOW_ROOT_SEL));
  if (hosts.length === 0) return;

  const hasActiveConversation =
    Boolean(root.querySelector?.(ISLAND_CONVERSATION_SEL)) ||
    hosts.some((h) => Boolean(h.querySelector?.(ISLAND_CONVERSATION_SEL)));
  if (hasActiveConversation) {
    clearGlowMarks(root);
    return;
  }

  const containerTargets = new Set<HTMLElement>();
  const standaloneCandidates = new Set<HTMLElement>();
  const CANDIDATE_SEL = "canvas, svg, img, video, div, span, section";

  for (const host of hosts) {
    // 1. Collect ancestor shell containers up to <body> and their non-protected sibling layers.
    let cur: HTMLElement | null = host;
    let ancDepth = 0;
    while (cur && ancDepth <= MAX_ANCESTOR_DEPTH) {
      const tag = (cur.tagName || "").toUpperCase();
      if (tag === "HTML") break;
      if (!isProtectedOrUnsafe(cur)) {
        containerTargets.add(cur);
      }
      const parent = cur.parentElement as HTMLElement | null;
      if (parent && (parent.tagName || "").toUpperCase() !== "HTML") {
        const siblings = Array.from(parent.children ?? []) as HTMLElement[];
        for (const sib of siblings) {
          if (sib === cur || sib === host || sib.contains?.(host)) continue;
          if (isProtectedOrUnsafe(sib) || sib.querySelector?.(ISLAND_GLOW_PROTECTED_SEL)) continue;
          standaloneCandidates.add(sib);
          containerTargets.add(sib);
          sib.querySelectorAll?.<HTMLElement>(CANDIDATE_SEL).forEach((d) => standaloneCandidates.add(d));
        }
      }
      if (tag === "BODY") break;
      cur = parent;
      ancDepth += 1;
    }

    // 2. Collect wrapper containers inside host up to depth 5 (BFS) for gradient/pseudo checks.
    const queue: Array<{ el: HTMLElement; depth: number }> = [{ el: host, depth: 0 }];
    while (queue.length > 0) {
      const next = queue.shift()!;
      if (next.depth >= MAX_CONTAINER_DEPTH) continue;
      const children = Array.from(next.el.children ?? []) as HTMLElement[];
      for (const child of children) {
        if (isProtectedOrUnsafe(child)) continue;
        containerTargets.add(child);
        queue.push({ el: child, depth: next.depth + 1 });
      }
    }

    // 3. Collect decorative standalone candidates inside host.
    host.querySelectorAll?.<HTMLElement>(CANDIDATE_SEL).forEach((el) => standaloneCandidates.add(el));
  }

  // 4. Mark standalone decorative non-interactive glow elements with display:none attribute.
  for (const el of standaloneCandidates) {
    if (el.getAttribute?.("data-ggpp-bc-glow") === "1") continue;
    if (isProtectedOrUnsafe(el)) continue;
    if (el.querySelector?.(ISLAND_GLOW_PROTECTED_SEL)) continue;
    if ((el.textContent ?? "").trim().length > 0) continue;

    const tag = (el.tagName || "").toUpperCase();
    if (tag === "CANVAS") {
      el.setAttribute("data-ggpp-bc-glow", "1");
      continue;
    }
    if (tag === "SVG") {
      let cs: CSSStyleDeclaration | null = null;
      if (typeof getComputedStyle === "function") {
        try {
          cs = getComputedStyle(el);
        } catch {
          /* ignore test stubs */
        }
      }
      if (el.querySelector?.("feGaussianBlur, radialGradient, linearGradient") || hasBlurFilter(cs)) {
        const r = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
        if (!r || (r.width === 0 && r.height === 0) || (r.width >= 120 && r.height >= 80)) {
          el.setAttribute("data-ggpp-bc-glow", "1");
        }
      }
      continue;
    }

    if (typeof getComputedStyle !== "function") continue;
    try {
      const cs = getComputedStyle(el);
      if (tag === "IMG" || tag === "VIDEO") {
        const isDecorativeMedia =
          el.getAttribute("aria-hidden") === "true" ||
          cs.pointerEvents === "none" ||
          cs.position === "absolute" ||
          cs.position === "fixed" ||
          (tag === "IMG" && (el.getAttribute("alt") ?? "") === "") ||
          (tag === "VIDEO" && !el.hasAttribute?.("controls"));
        if (!isDecorativeMedia) continue;
        if (tag === "IMG") {
          const hint = `${el.getAttribute("src") || ""} ${typeof el.className === "string" ? el.className : ""}`;
          if (!hasGlowFilterOrGradient(cs) && !/(?:glow|blur|gradient|aurora|ambient|mesh|wash|bg)/i.test(hint)) {
            continue;
          }
        }
        const r = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
        if (r && r.width > 0 && r.height > 0 && (r.width < 120 || r.height < 80)) continue;
        el.setAttribute("data-ggpp-bc-glow", "1");
        continue;
      }

      if (!hasGlowFilterOrGradient(cs)) continue;
      const r = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
      if (r && r.width > 0 && r.height > 0) {
        const minW = hasStrongBlurFilter(cs) ? 40 : 120;
        const minH = hasStrongBlurFilter(cs) ? 40 : 80;
        if (r.width < minW || r.height < minH) continue;
      }
      el.setAttribute("data-ggpp-bc-glow", "1");
    } catch {
      /* ignore test stubs */
    }
  }

  // 5. Strip background-image/box-shadow and ::before/::after glows on wrapper containers without hiding them.
  if (typeof getComputedStyle === "function") {
    for (const target of containerTargets) {
      if (target.getAttribute?.("data-ggpp-bc-glow") === "1") continue;
      if (isProtectedOrUnsafe(target)) continue;
      try {
        if (target.getAttribute?.("data-ggpp-bc-glow-pseudo") !== "1") {
          const before = getComputedStyle(target, "::before");
          const after = getComputedStyle(target, "::after");
          const hasPseudoGlow =
            (before && before.content !== "none" && hasGlowFilterOrGradient(before)) ||
            (after && after.content !== "none" && hasGlowFilterOrGradient(after));
          if (hasPseudoGlow) target.setAttribute("data-ggpp-bc-glow-pseudo", "1");
        }
        if (target.getAttribute?.("data-ggpp-bc-bg") !== "1") {
          const cs = getComputedStyle(target);
          if (hasContainerGlowBg(cs)) {
            target.setAttribute("data-ggpp-bc-bg", "1");
          }
        }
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
      [data-chat-composer-dock] [data-test-id*='disclaimer' i], [data-chat-composer-dock] [data-testid*='disclaimer' i], [data-chat-composer-dock] > p[data-ggpp-disclaimer-p="1"] {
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
      [data-chat-composer-dock] [data-test-id*='disclaimer' i], [data-chat-composer-dock] [data-testid*='disclaimer' i], [data-chat-composer-dock] > p[data-ggpp-disclaimer-p="1"] {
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
        position: relative;
        isolation: isolate;
        border-radius: var(--ggpp-composer-radius, 32px) !important;
        border: 1px solid var(--gem-sys-color--outline-variant, color-mix(in srgb, currentColor 18%, transparent)) !important;
        box-sizing: border-box;
        background: transparent !important;
      }
      input-area-v2 .input-area:has([role="tooltip"], [data-morph-tooltip]),
      [data-chat-composer-dock] form:has([role="tooltip"], [data-morph-tooltip]) {
        z-index: 50000;
      }
      input-area-v2 .input-area::before, [data-chat-composer-dock] form::before {
        content: "";
        position: absolute;
        inset: 0;
        z-index: -1;
        border-radius: inherit;
        pointer-events: none;
        background-color: color-mix(in srgb, var(--gem-sys-color--surface-container, var(--ggpp-surface)) ${op}%, transparent) !important;
        ${bl > 0 ? `-webkit-backdrop-filter: blur(${bl}px) !important; backdrop-filter: blur(${bl}px) !important;` : ""}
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
      label: "Hide home ambient glow",
      description: "Hide Gemini's blue ambient background wash and radial glow on the new-chat home screen.",
      default: true,
    },
    hideGlowShadow: {
      type: "boolean",
      label: "Hide dark bloom shadow",
      description: "Hide Gemini's dark ambient bloom shadow behind the greeting and composer on legacy layouts.",
      default: true,
      showIf: () => typeof document === "undefined" || Boolean(document.querySelector("chat-window")),
    },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const style = ctx.css("");
    let stopWatch: (() => void) | null = null;
    let glowRaf = 0;
    let glowMo: MutationObserver | null = null;
    let glowClearedForActiveConv = false;

    const shouldHideGlow = () => ctx.settings.hideBlueBackground !== false;

    const runGlowSync = () => {
      glowRaf = 0;
      if (typeof document === "undefined") return;
      const r = gemini.route();
      if (r.conversationId || !r.isHome) {
        if (!glowClearedForActiveConv) {
          clearGlowMarks(document);
          glowClearedForActiveConv = true;
        }
        return;
      }
      glowClearedForActiveConv = false;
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
      glowClearedForActiveConv = false;
      if (typeof document !== "undefined") {
        for (const dock of document.querySelectorAll<HTMLElement>("[data-chat-composer-dock]")) {
          const ps = dock.querySelectorAll<HTMLElement>(":scope > p");
          const lastP = ps.length > 0 ? ps[ps.length - 1] : null;
          for (let i = 0; i < ps.length; i++) {
            const p = ps[i];
            const isDisclaimer = p === lastP && !p.querySelector("button, input, textarea");
            if (isDisclaimer) {
              if (p.getAttribute("data-ggpp-disclaimer-p") !== "1") p.setAttribute("data-ggpp-disclaimer-p", "1");
            } else if (p.hasAttribute("data-ggpp-disclaimer-p")) {
              p.removeAttribute("data-ggpp-disclaimer-p");
            }
          }
        }
        runGlowSync();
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
        const route = gemini.route();
        if (route.conversationId || !route.isHome) {
          if (!glowClearedForActiveConv) scheduleGlowSync();
          return;
        }
        let lastTarget: Node | null = null;
        let lastSkip = false;
        for (let i = 0; i < records.length; i++) {
          const r = records[i];
          if (r.target !== lastTarget) {
            lastTarget = r.target;
            lastSkip = isStreamingOrEditorNode(r.target);
          }
          if (lastSkip) continue;
          const t = r.target as Element | null;
          if (t?.closest?.("[data-sidenav-island-root], side-navigation-content")) continue;
          if (r.type === "attributes") {
            if (
              t?.closest?.(ISLAND_GLOW_ROOT_SEL) ||
              t?.matches?.(ISLAND_SHELL_ANCESTOR_SEL) ||
              t?.parentElement?.matches?.(ISLAND_SHELL_ANCESTOR_SEL)
            ) {
              scheduleGlowSync();
              break;
            }
            continue;
          }
          if (t?.closest?.(ISLAND_GLOW_ROOT_SEL) || t?.matches?.(ISLAND_SHELL_ANCESTOR_SEL)) {
            scheduleGlowSync();
            break;
          }
        }
      });
      glowMo.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "style"],
      });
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
    const resetAndScheduleGlow = () => {
      glowClearedForActiveConv = false;
      scheduleGlowSync();
      for (const ms of [150, 450]) {
        ctx.setTimeout(() => {
          if (gemini.route().isHome) scheduleGlowSync();
        }, ms);
      }
    };
    ctx.on("gemini:route", resetAndScheduleGlow);
    ctx.on("gemini:new-chat", resetAndScheduleGlow);
    ctx.on("settings:betterComposer", apply);
    apply();
  },
});
