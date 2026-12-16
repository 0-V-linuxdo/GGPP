import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";

const HIDE_ATTR = "data-ggpp-no-starters";

const ZERO_STATE_ROOT =
  ":is(modular-zero-state, [data-chat-island-root]:not(:has([data-test-id='user-query'], [data-test-id='model-response'])))";

const STARTER_ITEM_SEL = [
  "suggestion-block",
  "suggestion",
  ".zero-state-suggestions",
  "zero-state-suggestions",
  "suggested-prompts",
  "prompt-suggestions",
  "starter-prompts",
  "spark-suggestions",
  "task-suggestions",
  "[data-test-id*='suggestion' i]",
  "[data-test-id*='starter' i]",
  "[data-test-id*='prompt-card' i]",
  "[data-test-id*='recommended' i]",
  "[data-testid*='suggestion' i]",
  "[data-testid*='starter' i]",
  "[data-testid*='prompt-card' i]",
  "[data-testid*='recommended' i]",
  "intent-card",
  "card-zero-state",
  `[${HIDE_ATTR}="1"]`,
].join(", ");

export const NO_STARTERS_CSS = `
  ${ZERO_STATE_ROOT} :is(
    zero-state-block-picker:has(suggestion-block, suggestion),
    zero-state-block-picker ~ :not(assistant-messages-primary):not(h1):not(:has(assistant-messages-primary, h1)),
    suggestion-block,
    suggestion,
    .bottom-section-container:has(suggestion-block, suggestion),
    chat-spark-toggle ~ :not(input-container):not(:has(input-container)):not([data-chat-composer-dock]):not(:has([data-chat-composer-dock])):not(.blur-bg),
    :has(> chat-spark-toggle) ~ :not(input-container):not(:has(input-container)):not([data-chat-composer-dock]):not(:has([data-chat-composer-dock])):not(.blur-bg),
    .zero-state-suggestions,
    zero-state-suggestions,
    suggested-prompts,
    prompt-suggestions,
    starter-prompts,
    spark-suggestions,
    task-suggestions,
    [data-test-id*='suggestion' i],
    [data-test-id*='starter' i],
    [data-test-id*='prompt-card' i],
    [data-test-id*='recommended' i],
    [data-testid*='suggestion' i],
    [data-testid*='starter' i],
    [data-testid*='prompt-card' i],
    [data-testid*='recommended' i],
    intent-card,
    card-zero-state,
    .greeting-container button
  ),
  ${ZERO_STATE_ROOT} div:not(:has([data-chat-composer-dock], input-container, h1, .ggpp-greeting)):has(> :is(${STARTER_ITEM_SEL})):not(:has(> :not(:is(${STARTER_ITEM_SEL})))),
  [${HIDE_ATTR}="1"],
  prompt-flow-bar:not(.in-conversation) { display: none !important; }
`;

/**
 * Walk from `chat-spark-toggle` (the Chat | Task toggle on the home screen)
 * up to `modular-zero-state` and hide following sibling recommendation lists
 * without ever touching the greeting, composer, or toggle itself.
 */
export function markZeroStateRecommendations(root: ParentNode, hide: boolean): void {
  const zeroStates = root.querySelectorAll<HTMLElement>("modular-zero-state");
  for (const zs of zeroStates) {
    const toggle = zs.querySelector<HTMLElement>("chat-spark-toggle");
    if (!toggle) continue;
    let cur: HTMLElement | null = toggle;
    while (cur && cur !== zs) {
      let sib = cur.nextElementSibling as HTMLElement | null;
      while (sib) {
        const keep =
          sib.matches("input-container, input-area-v2, [data-chat-composer-dock], .blur-bg, assistant-messages-primary, h1, chat-spark-toggle") ||
          !!sib.querySelector("input-container, input-area-v2, [data-chat-composer-dock], assistant-messages-primary, h1, chat-spark-toggle");
        if (!keep) {
          if (hide) {
            if (sib.getAttribute(HIDE_ATTR) !== "1") sib.setAttribute(HIDE_ATTR, "1");
          } else if (sib.getAttribute(HIDE_ATTR) !== null) {
            sib.removeAttribute(HIDE_ATTR);
          }
        }
        sib = sib.nextElementSibling as HTMLElement | null;
      }
      cur = cur.parentElement;
    }
  }
}

export default definePlugin({
  id: "noStarters",
  name: "NoStarters",
  description: "Hide suggested prompts, task recommendations, and promo cards on the home screen.",
  tags: ["Declutter"],
  dependencies: ["gemini"],
  icon: I.sparkles,
  enabledByDefault: false,
  updated: "2026-12-12",
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    ctx.css(NO_STARTERS_CSS);

    const sync = () => markZeroStateRecommendations(document, true);
    ctx.cleanup(
      gemini.watch("modular-zero-state, chat-spark-toggle, [data-chat-island-root]", (host) => {
        sync();
        const mo = new MutationObserver(sync);
        mo.observe(host, { childList: true, subtree: true });
        return () => mo.disconnect();
      }),
    );
    ctx.on("gemini:route", sync);
    ctx.cleanup(() => {
      for (const el of document.querySelectorAll<HTMLElement>(`[${HIDE_ATTR}]`)) {
        el.removeAttribute(HIDE_ATTR);
      }
    });
    sync();
  },
});
