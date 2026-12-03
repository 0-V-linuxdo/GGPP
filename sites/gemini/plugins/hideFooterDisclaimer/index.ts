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
] as const;

export const FOOTER_DISCLAIMER_CSS =
  "hallucination-disclaimer, .hallucination-disclaimer { visibility: hidden !important; }";

/** Same match as FOOTER_DISCLAIMER_SELECTORS: tag, or the class as a whole token. */
export function isFooterDisclaimerElement(el: { tagName?: string | null; className?: unknown }): boolean {
  const tag = String(el.tagName || "").toLowerCase();
  if (tag === "hallucination-disclaimer") return true;
  const raw = el.className;
  const cls = typeof raw === "string" ? raw : "";
  return cls.split(/\s+/).filter(Boolean).includes("hallucination-disclaimer");
}

export default definePlugin({
  id: "hideFooterDisclaimer",
  name: "HideFooterDisclaimer",
  description:
    "Hide Gemini's footer disclaimer (\"AI can make mistakes.\" and the same line in other languages) while keeping its space, so the bottom bar does not shift.",
  tags: ["Composer", "Declutter"],
  icon: I.eyeOff,
  enabledByDefault: true,
  updated: "2026-12-03",
  start(ctx) {
    ctx.css(FOOTER_DISCLAIMER_CSS);
  },
});
