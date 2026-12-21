import { eventElement } from "../../../../src/lib/dom";

const GGPP_LAYER_SEL = "#ggpp-layer";

/** Icon selectors used inside Gemini's Stop button across locales. */
export const STOP_ICON_SEL =
  'mat-icon[fonticon="stop"], [data-mat-icon-name="stop"], .stop-icon, .lumi-symbols[fonticon="stop"], .lumi-symbols[data-icon="stop"]';

const STOP_LUMI_TEXT_RE = /^stop(?:_circle|_rounded)?$/i;

const STOP_BASE_FALLBACK_SEL = [
  "button.stop",
  '[data-test-id="stop-button"]',
  '[data-testid="stop-button"]',
  'button[aria-label*="Stop" i]',
  'button[aria-label*="停止"]',
  'button[aria-label*="中止"]',
].join(", ");

/**
 * Broad fallback selector covering Gemini Stop button variants (EN/ZH aria-labels,
 * `.stop`, `[data-test-id="stop-button"]`, and icon-bearing Stop buttons).
 */
export const STOP_FALLBACK_SEL = [
  STOP_BASE_FALLBACK_SEL,
  `button:has(${STOP_ICON_SEL})`,
].join(", ");

export interface ManualStopEventLike {
  isTrusted?: boolean;
  target: EventTarget | null;
  button?: number;
}

export interface ManualStopOptions {
  stopSel: string;
  immersiveSel?: string;
  internalStopActive?: boolean;
}

function safeClosest(el: HTMLElement, selector: string): HTMLElement | null {
  if (!selector || typeof el.closest !== "function") return null;
  try {
    return el.closest<HTMLElement>(selector);
  } catch {
    return null;
  }
}

function safeQuerySelector(el: HTMLElement, selector: string): HTMLElement | null {
  if (!selector || typeof el.querySelector !== "function") return null;
  try {
    return el.querySelector<HTMLElement>(selector);
  } catch {
    return null;
  }
}

/**
 * Returns true if `target` belongs to Gemini's main composer Stop button (matching either
 * `stopSel` or `STOP_FALLBACK_SEL` / stop icons inside a `<button>`), while excluding
 * immersive/canvas host controls and GG++'s own `#ggpp-layer` overlay.
 */
export function isManualStopTarget(
  target: EventTarget | null,
  stopSel: string,
  immersiveSel?: string,
): boolean {
  const el = eventElement(target);
  if (!el) return false;

  if (safeClosest(el, GGPP_LAYER_SEL)) return false;
  if (immersiveSel && safeClosest(el, immersiveSel)) return false;

  if (stopSel && safeClosest(el, stopSel)) return true;
  if (safeClosest(el, STOP_FALLBACK_SEL)) return true;
  if (safeClosest(el, STOP_BASE_FALLBACK_SEL)) return true;

  const btn = safeClosest(el, "button");
  if (btn) {
    if (safeClosest(el, STOP_ICON_SEL) || safeQuerySelector(btn, STOP_ICON_SEL)) return true;
    const lumiIcons = btn.querySelectorAll?.<HTMLElement>(".lumi-symbols, span[aria-hidden='true']");
    if (lumiIcons) {
      for (const ic of Array.from(lumiIcons)) {
        if (STOP_LUMI_TEXT_RE.test((ic.textContent ?? "").trim())) return true;
      }
    }
    const aria = btn.getAttribute?.("aria-label") ?? "";
    if (/\bstop\b/i.test(aria) || aria.includes("停止") || aria.includes("中止")) return true;
  }

  return false;
}

/**
 * Determines whether a `pointerdown` or `click` event represents a genuine manual user
 * press on Gemini's main Stop button that should immediately pause the queue.
 *
 * - Real user events (`e.isTrusted === true`) are NEVER suppressed by `internalStopActive`.
 * - Synthetic/untrusted `.click()` calls (`e.isTrusted === false`) are always ignored.
 * - Non-primary pointer buttons (`button !== 0`) are ignored.
 */
export function isManualStopEvent(
  e: ManualStopEventLike,
  opts: ManualStopOptions,
): boolean {
  if (typeof e.button === "number" && e.button !== 0) return false;
  if (e.isTrusted === false) return false;
  if (opts.internalStopActive && e.isTrusted !== true) return false;

  return isManualStopTarget(e.target, opts.stopSel, opts.immersiveSel);
}
