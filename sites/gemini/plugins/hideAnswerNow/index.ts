import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";

export const ANSWER_NOW_ATTR = "data-ggpp-hide-answer-now";

export const ANSWER_NOW_RE =
  /^(?:answer\s+now|skip\s+thinking|立即回复|立即回覆|立即回答|马上回复|馬上回覆|马上回答|跳过思考|跳過思考)$/i;

const ANSWER_NOW_WRAPPER_TARGETS = [
  `[${ANSWER_NOW_ATTR}="1"]`,
  '[data-test-id="answer-now-button"]',
  '[data-testid="answer-now-button"]',
  '[data-test-id="skip-thinking-button"]',
  '[data-testid="skip-thinking-button"]',
  ".answer-now-button",
  ".skip-thinking-button",
].join(", ");

export const HIDE_ANSWER_NOW_CSS = `
[${ANSWER_NOW_ATTR}="1"],
button[data-test-id="answer-now-button"],
[data-test-id="answer-now-button"],
button[data-testid="answer-now-button"],
[data-testid="answer-now-button"],
button[data-test-id="skip-thinking-button"],
[data-test-id="skip-thinking-button"],
button[data-testid="skip-thinking-button"],
[data-testid="skip-thinking-button"],
.answer-now-button,
.skip-thinking-button,
:is(div, span):not([data-chat-composer-dock]):not([data-chat-island-root]):not([data-test-id="model-response"]):has(> :is(${ANSWER_NOW_WRAPPER_TARGETS}):only-child) {
  display: none !important;
}
`;

const BUTTON_SEL = 'button, [role="button"]';
const EXCLUDED_ANCESTOR_SEL = '#ggpp-layer, .markdown, .response-content, message-content, pre, code, user-query, user-query-content, [data-test-id="user-query"], [data-testid="user-query"], [data-testid="user-prompt-content"], [data-testid="user-prompt-bubble"], [data-model-response-turn-id]';

function normalizeLabel(text: string | null | undefined): string {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

/** Check whether an interactive button element is Gemini's floating "Answer now" / "立即回复" button. */
export function isAnswerNowButton(el: Element | null | undefined): boolean {
  if (!el || typeof el.matches !== "function") return false;
  if (!el.matches(BUTTON_SEL)) return false;
  if (el.closest?.(EXCLUDED_ANCESTOR_SEL)) return false;
  const cls = typeof el.className === "string" ? el.className : "";
  if (/\bggpp-/.test(cls)) return false;

  const testId = (el.getAttribute("data-test-id") ?? el.getAttribute("data-testid") ?? "").trim().toLowerCase();
  if (testId === "answer-now-button" || testId === "skip-thinking-button") return true;

  const text = normalizeLabel(el.textContent);
  if (text && ANSWER_NOW_RE.test(text)) return true;

  const aria = normalizeLabel(el.getAttribute("aria-label"));
  if (aria && ANSWER_NOW_RE.test(aria)) return true;

  return false;
}

/** Mark all matching "Answer now" / "立即回复" buttons under `root` so CSS hides them cleanly. */
export function hideAnswerNowButtons(root: ParentNode = document): number {
  if (!root || typeof root.querySelectorAll !== "function") return 0;
  let count = 0;
  const buttons = Array.from(root.querySelectorAll<HTMLElement>(BUTTON_SEL));
  for (const btn of buttons) {
    if (isAnswerNowButton(btn)) {
      if (btn.getAttribute(ANSWER_NOW_ATTR) !== "1") {
        btn.setAttribute(ANSWER_NOW_ATTR, "1");
      }
      count++;
    } else if (btn.getAttribute(ANSWER_NOW_ATTR) === "1") {
      btn.removeAttribute(ANSWER_NOW_ATTR);
    }
  }
  return count;
}

export function clearHiddenAnswerNowButtons(root: ParentNode = document): void {
  if (!root || typeof root.querySelectorAll !== "function") return;
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(`[${ANSWER_NOW_ATTR}]`))) {
    el.removeAttribute(ANSWER_NOW_ATTR);
  }
}

export default definePlugin({
  id: "hideAnswerNow",
  name: "HideAnswerNow",
  description: "Hide Gemini's floating \"Answer now\" / \"立即回复\" button above the composer while thinking.",
  tags: ["Composer", "Appearance"],
  icon: I.eyeOff,
  enabledByDefault: true,
  updated: "2026-12-15",
  dependencies: ["gemini"],

  start(ctx) {
    ctx.css(HIDE_ANSWER_NOW_CSS);

    let rafId: number | null = null;
    const scan = () => {
      rafId = null;
      hideAnswerNowButtons(document);
    };
    const schedule = () => {
      if (rafId !== null) return;
      rafId = typeof requestAnimationFrame === "function"
        ? requestAnimationFrame(scan)
        : window.setTimeout(scan, 16);
    };

    scan();

    const mo = new MutationObserver(() => schedule());
    if (document.body) mo.observe(document.body, { childList: true, subtree: true, characterData: true });

    ctx.on("gemini:route", schedule);
    ctx.on("gemini:response-start", schedule);
    ctx.on("gemini:generating", schedule);

    ctx.cleanup(() => {
      mo.disconnect();
      if (rafId !== null) {
        if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
        else clearTimeout(rafId);
        rafId = null;
      }
      clearHiddenAnswerNowButtons(document);
    });
  },
});
