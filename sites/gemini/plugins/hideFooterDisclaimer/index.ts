import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";

/**
 * Gemini's composer-footer disclaimer ("AI can make mistakes." and the same
 * line in other languages). The host is the custom element and, on the
 * redesigned footer, a div with the same class. Copy is localized, so the
 * rule keys off the element rather than the words.
 *
 * visibility:hidden keeps the element's box. display:none would drop that
 * space and let Default, the tool icons, and the input shift.
 */
export const FOOTER_DISCLAIMER_SELECTORS = [
  "hallucination-disclaimer",
  ".hallucination-disclaimer",
  "[data-chat-composer-dock] [data-test-id*='disclaimer' i]",
  "[data-chat-composer-dock] [data-testid*='disclaimer' i]",
  "[data-chat-composer-dock] > p",
] as const;

export const FOOTER_DISCLAIMER_CSS =
  "hallucination-disclaimer, .hallucination-disclaimer, [data-chat-composer-dock] [data-test-id*='disclaimer' i], [data-chat-composer-dock] [data-testid*='disclaimer' i], [data-chat-composer-dock] > p { visibility: hidden !important; }";

/** Same match as FOOTER_DISCLAIMER_SELECTORS: tag, class token, disclaimer test id, or direct <p> in composer dock. */
export function isFooterDisclaimerElement(el: {
  tagName?: string | null;
  className?: unknown;
  getAttribute?: (name: string) => string | null;
  parentElement?: { hasAttribute?: (name: string) => boolean } | null;
}): boolean {
  const tag = String(el.tagName || "").toLowerCase();
  if (tag === "hallucination-disclaimer") return true;
  if (tag === "p" && el.parentElement?.hasAttribute?.("data-chat-composer-dock")) return true;
  const raw = el.className;
  const cls = typeof raw === "string" ? raw : "";
  if (cls.split(/\s+/).filter(Boolean).includes("hallucination-disclaimer")) return true;
  if (typeof el.getAttribute === "function") {
    const tid = `${el.getAttribute("data-test-id") ?? ""} ${el.getAttribute("data-testid") ?? ""}`;
    if (/disclaimer/i.test(tid)) return true;
  }
  return false;
}

export default definePlugin({
  id: "hideFooterDisclaimer",
  name: "HideFooterDisclaimer",
  description: "Hide Gemini's footer disclaimer without shifting the composer.",
  tags: ["Composer", "Declutter"],
  icon: I.eyeOff,
  enabledByDefault: true,
  updated: "2026-12-03",
  start(ctx) {
    ctx.css(FOOTER_DISCLAIMER_CSS);
  },
});
