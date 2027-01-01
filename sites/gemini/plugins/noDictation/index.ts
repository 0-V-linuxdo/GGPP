import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";

const MIC_ARIA_MATCHERS = [
  '[aria-label*="Dictate" i]',
  '[aria-label*="Microphone" i]',
  '[aria-label*="听写"]',
  '[aria-label*="聽寫"]',
  '[aria-label*="语音"]',
  '[aria-label*="語音"]',
  '[aria-label*="麦克风"]',
  '[aria-label*="麥克風"]',
].join(", ");

const ISLAND_MIC_BTN = `button:is(${MIC_ARIA_MATCHERS}):not([class*="ggpp-"])`;

// Hide classic + localized Island mic buttons, collapse direct wrappers, and collapse
// the idle Island trailing grid column using state attributes synced by `chatBar` (`[data-ggpp-mic-*="1"]`)
// so zero bare-tag `:has()` rules trigger Blink subtree style invalidation during typing.
export const NO_DICTATION_CSS = `input-container :is(speech-dictation-mic-button, .mic-button-container),
[data-chat-composer-dock] ${ISLAND_MIC_BTN},
[data-chat-composer-dock] :is(div, span)[data-ggpp-mic-wrap="1"] { display: none !important; }
input-container .input-buttons-wrapper-bottom:has(> .mic-button-container:only-child) { min-width: 0 !important; }
[data-chat-composer-dock] form > div[data-ggpp-mic-only-grid="1"] { grid-template-columns: auto minmax(0, 1fr) !important; }
[data-chat-composer-dock] form > div > [data-ggpp-mic-only-col="1"]:last-child { display: none !important; width: 0 !important; min-width: 0 !important; }`;

export default definePlugin({
  id: "noDictation",
  name: "NoDictation",
  description: "Hide the microphone (voice input) button in the message box.",
  tags: ["Declutter"],
  icon: I.micOff,
  enabledByDefault: false,
  updated: "2026-10-14",
  start(ctx) {
    ctx.css(NO_DICTATION_CSS);
  },
});
