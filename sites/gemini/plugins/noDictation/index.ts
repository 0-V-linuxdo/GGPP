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
const NON_MIC_BTN = `button:not(${MIC_ARIA_MATCHERS})`;

// Hide classic + localized Island mic buttons, collapse direct wrappers, and collapse
// the idle Island trailing grid column when no non-empty .ggpp-chatbar or Send/Stop button is present.
export const NO_DICTATION_CSS = `input-container :is(speech-dictation-mic-button, .mic-button-container),
[data-chat-composer-dock] ${ISLAND_MIC_BTN},
[data-chat-composer-dock] :is(div, span):has(> ${ISLAND_MIC_BTN}):not(:has(.ggpp-chatbar)):not(:has(${NON_MIC_BTN})) { display: none !important; }
input-container .input-buttons-wrapper-bottom:has(> .mic-button-container:only-child) { min-width: 0 !important; }
[data-chat-composer-dock] form > div:has(> :last-child ${ISLAND_MIC_BTN}):not(:has(> :last-child .ggpp-chatbar:not(:empty))):not(:has(> :last-child ${NON_MIC_BTN})) { grid-template-columns: auto minmax(0, 1fr) !important; }
[data-chat-composer-dock] form > div > :last-child:has(${ISLAND_MIC_BTN}):not(:has(.ggpp-chatbar:not(:empty))):not(:has(${NON_MIC_BTN})) { display: none !important; width: 0 !important; min-width: 0 !important; }`;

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
