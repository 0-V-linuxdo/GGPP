import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";

/**
 * Hide Gemini's dark zero-state ambient shadow ("bloom") layer:
 *   chat-window.show-lm-background > div.lm-glow::after
 *
 * In Gemini's zero-state / centered-input layout, div.lm-glow renders two
 * masked pseudo-elements sharing https://www.gstatic.com/gemini/spark/glow_mask.svg:
 * - ::before (mask-position: 0 0)    — colored ambient glow body (handled by hideBlueBackground)
 * - ::after  (mask-position: 0 100%) — bloom/contrast shadow overlay using
 *   background: var(--bard-color-lm-glow-bloom) (rgb(0, 0, 0) at opacity: 0.5 in dark mode)
 *
 * Hiding ::after with display: none !important removes the dark radial shadow
 * behind the greeting and composer and stops its bloom animation, without
 * altering host layout, ::before, textarea, or voice controls.
 */

export const HIDE_GLOW_SHADOW_SELECTOR =
  "chat-window.show-lm-background > div.lm-glow::after";

export const HIDE_GLOW_SHADOW_CSS = `${HIDE_GLOW_SHADOW_SELECTOR} { display: none !important; }`;

export default definePlugin({
  id: "hideGlowShadow",
  name: "HideGlowShadow",
  description:
    "Hide Gemini's zero-state ambient bloom shadow (chat-window.show-lm-background > div.lm-glow::after, the dark glow_mask.svg overlay behind the greeting and composer). Does not alter host layout, ::before, textarea, or voice controls.",
  tags: ["Composer", "Appearance"],
  icon: I.eyeOff,
  enabledByDefault: true,
  updated: "2026-12-14",
  start(ctx) {
    ctx.css(HIDE_GLOW_SHADOW_CSS);
  },
});
