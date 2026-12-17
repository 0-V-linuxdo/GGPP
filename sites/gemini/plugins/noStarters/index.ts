import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";

const HIDE_ATTR = "data-ggpp-no-starters";

const ZERO_STATE_ROOT =
  ":is(modular-zero-state, [data-chat-island-root]:not(:has([data-test-id='user-query'], [data-test-id='model-response'])))";

const EXPLICIT_STARTER_ITEMS = [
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
];

const EXPLICIT_STARTER_SEL = EXPLICIT_STARTER_ITEMS.join(", ");
const STARTER_ITEM_SEL = [...EXPLICIT_STARTER_ITEMS, `[${HIDE_ATTR}="1"]`].join(", ");

const ISLAND_CONVERSATION_SEL =
  "user-query, [data-test-id='user-query'], model-response, [data-test-id='model-response'], [data-model-response-turn-id]";

const LEGACY_KEEP_SEL =
  "input-container, input-area-v2, [data-chat-composer-dock], form, bard-mode-switcher, [data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button'], .ggpp-ms, .ggpp-chatbar, .blur-bg, assistant-messages-primary, h1, chat-spark-toggle";

const ISLAND_KEEP_SEL = [
  LEGACY_KEEP_SEL,
  ".greeting-headline",
  ".ggpp-greeting",
  "side-navigation-content",
  "[data-sidenav-island-root]",
  "[data-test-id='side-nav']",
  "nav",
  "header",
  "footer",
  "[role='navigation']",
  "[role='banner']",
  "[role='contentinfo']",
  "top-bar-actions",
  "[data-testid='chat-mobile-header']",
  "[data-test-id='prompt-input']",
  "[data-lexical-editor='true']",
].join(", ");

export const NO_STARTERS_CSS = `
  ${ZERO_STATE_ROOT} :is(
    zero-state-block-picker:has(suggestion-block, suggestion),
    zero-state-block-picker ~ :not(assistant-messages-primary):not(h1):not(:has(assistant-messages-primary, h1)),
    suggestion-block,
    suggestion,
    .bottom-section-container:has(suggestion-block, suggestion),
    chat-spark-toggle ~ :not(input-container):not(:has(input-container)):not([data-chat-composer-dock]):not(:has([data-chat-composer-dock])):not(bard-mode-switcher):not(:has(bard-mode-switcher, [data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button'], .ggpp-ms, .ggpp-chatbar)):not(.blur-bg),
    :has(> chat-spark-toggle) ~ :not(input-container):not(:has(input-container)):not([data-chat-composer-dock]):not(:has([data-chat-composer-dock])):not(bard-mode-switcher):not(:has(bard-mode-switcher, [data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button'], .ggpp-ms, .ggpp-chatbar)):not(.blur-bg),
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
  ${ZERO_STATE_ROOT} div:not(:has([data-chat-composer-dock], input-container, bard-mode-switcher, [data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button'], .ggpp-ms, .ggpp-chatbar, h1, .ggpp-greeting)):has(> :is(${STARTER_ITEM_SEL})):not(:has(> :not(:is(${STARTER_ITEM_SEL})))),
  [${HIDE_ATTR}="1"],
  prompt-flow-bar:not(.in-conversation) { display: none !important; }
`;

/**
 * Walk from `chat-spark-toggle` (the Chat | Task toggle on the home screen)
 * up to `modular-zero-state` and hide following sibling recommendation lists
 * without ever touching the greeting, composer, or toggle itself.
 */
function setHidden(el: HTMLElement, hide: boolean): void {
  if (hide) {
    if (el.getAttribute(HIDE_ATTR) !== "1") el.setAttribute(HIDE_ATTR, "1");
  } else if (el.getAttribute(HIDE_ATTR) !== null) {
    el.removeAttribute(HIDE_ATTR);
  }
}

function isProtected(el: HTMLElement, keepSel: string): boolean {
  return el.matches(keepSel) || !!el.querySelector(keepSel);
}

export function markZeroStateRecommendations(root: ParentNode, hide: boolean): void {
  const zeroStates = root.querySelectorAll<HTMLElement>("modular-zero-state");
  for (const zs of zeroStates) {
    const toggle = zs.querySelector<HTMLElement>("chat-spark-toggle");
    if (!toggle) continue;
    let cur: HTMLElement | null = toggle;
    while (cur && cur !== zs) {
      let sib = cur.nextElementSibling as HTMLElement | null;
      while (sib) {
        if (!isProtected(sib, LEGACY_KEEP_SEL)) {
          setHidden(sib, hide);
        }
        sib = sib.nextElementSibling as HTMLElement | null;
      }
      cur = cur.parentElement;
    }
  }

  const islandRoots = root.querySelectorAll<HTMLElement>("[data-chat-island-root]");
  for (const islandRoot of islandRoots) {
    const hasConversation = !!islandRoot.querySelector(ISLAND_CONVERSATION_SEL);
    if (!hide || hasConversation) {
      for (const marked of islandRoot.querySelectorAll<HTMLElement>(`[${HIDE_ATTR}]`)) {
        marked.removeAttribute(HIDE_ATTR);
      }
      continue;
    }

    for (const item of islandRoot.querySelectorAll<HTMLElement>(EXPLICIT_STARTER_SEL)) {
      if (!isProtected(item, ISLAND_KEEP_SEL)) {
        setHidden(item, true);
      }
    }

    const anchors = islandRoot.querySelectorAll<HTMLElement>("[data-chat-composer-dock], chat-spark-toggle");
    for (const anchor of anchors) {
      let cur: HTMLElement | null = anchor;
      while (cur && cur !== islandRoot) {
        let sib = cur.nextElementSibling as HTMLElement | null;
        while (sib) {
          if (!isProtected(sib, ISLAND_KEEP_SEL)) {
            const looksLikeStarter =
              sib.matches(EXPLICIT_STARTER_SEL) ||
              !!sib.querySelector(EXPLICIT_STARTER_SEL) ||
              !!sib.querySelector("button, [role='button']");
            if (looksLikeStarter) {
              setHidden(sib, true);
            }
          }
          sib = sib.nextElementSibling as HTMLElement | null;
        }
        cur = cur.parentElement;
      }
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
