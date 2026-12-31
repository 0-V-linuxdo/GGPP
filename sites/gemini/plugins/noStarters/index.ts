import { definePlugin } from "../../shims/types";
import { isStreamingOrEditorNode } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";

const HIDE_ATTR = "data-ggpp-no-starters";

const ZERO_STATE_ROOT =
  ":is(modular-zero-state, [data-chat-island-root]:not(:has([data-test-id='user-query'], [data-testid='user-query'], [data-test-id='model-response'], [data-testid='model-response'])), [data-chat-container]:not(:has([data-test-id='user-query'], [data-testid='user-query'], [data-test-id='model-response'], [data-testid='model-response'])))";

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
  "user-query, [data-test-id='user-query'], [data-testid='user-query'], model-response, [data-test-id='model-response'], [data-testid='model-response'], [data-model-response-turn-id]";

const LEGACY_KEEP_SEL =
  "input-container, input-area-v2, [data-chat-composer-dock], [data-zero-state-composer-foot], form, bard-mode-switcher, [data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button'], .ggpp-ms, .ggpp-chatbar, .blur-bg, assistant-messages-primary, h1, chat-spark-toggle";

const ISLAND_STRUCTURAL_KEEP_SEL = [
  "input-container",
  "input-area-v2",
  "[data-chat-composer-dock]",
  "form",
  "bard-mode-switcher",
  "[data-test-id='bard-mode-menu-button']",
  "[data-testid='bard-mode-menu-button']",
  ".ggpp-ms",
  ".ggpp-chatbar",
  ".blur-bg",
  "assistant-messages-primary",
  "h1",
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

const ISLAND_KEEP_SEL = [
  LEGACY_KEEP_SEL,
  ISLAND_STRUCTURAL_KEEP_SEL,
].join(", ");

export const NO_STARTERS_CSS = `
  ${ZERO_STATE_ROOT} :is(
    zero-state-block-picker:has(suggestion-block, suggestion),
    zero-state-block-picker ~ :not(assistant-messages-primary):not(h1):not(:has(assistant-messages-primary, h1)),
    suggestion-block,
    suggestion,
    .bottom-section-container:has(suggestion-block, suggestion),
    chat-spark-toggle ~ div:not(input-container):not(:has(input-container)):not([data-chat-composer-dock]):not(:has([data-chat-composer-dock])):not(bard-mode-switcher):not(:has(bard-mode-switcher, [data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button'], .ggpp-ms, .ggpp-chatbar)):not(.blur-bg),
    div:has(> chat-spark-toggle) ~ div:not(input-container):not(:has(input-container)):not([data-chat-composer-dock]):not(:has([data-chat-composer-dock])):not(bard-mode-switcher):not(:has(bard-mode-switcher, [data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button'], .ggpp-ms, .ggpp-chatbar)):not(.blur-bg),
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
  ${ZERO_STATE_ROOT} div:not([data-chat-composer-dock] ~ div):not([data-ggpp-no-starters-keep="1"]):not(:has([data-chat-composer-dock], input-container, bard-mode-switcher, [data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button'], .ggpp-ms, .ggpp-chatbar, h1, .ggpp-greeting)):has(> :is(${STARTER_ITEM_SEL})):not(:has(> :not(:is(${STARTER_ITEM_SEL})))),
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

  const islandRoots = root.querySelectorAll<HTMLElement>("[data-chat-island-root], [data-chat-container]");
  for (const islandRoot of islandRoots) {
    const hasConversation = !!islandRoot.querySelector(ISLAND_CONVERSATION_SEL);
    if (!hide || hasConversation) {
      for (const marked of islandRoot.querySelectorAll<HTMLElement>(`[${HIDE_ATTR}]`)) {
        marked.removeAttribute(HIDE_ATTR);
      }
      for (const kept of islandRoot.querySelectorAll<HTMLElement>("[data-ggpp-no-starters-keep]")) {
        kept.removeAttribute("data-ggpp-no-starters-keep");
      }
      continue;
    }

    for (const item of islandRoot.querySelectorAll<HTMLElement>(EXPLICIT_STARTER_SEL)) {
      if (!isProtected(item, ISLAND_KEEP_SEL)) {
        setHidden(item, true);
      }
    }

    const MODE_TOGGLE_CHAT_RE = /^(?:chat|聊天|對話|对话)$/i;
    const MODE_TOGGLE_TASK_RE = /^(?:task|tasks|assign|assign a task|任务|任務)$/i;
    const findIslandModeToggle = (container: Element): HTMLElement | null => {
      const explicit = container.querySelector<HTMLElement>("chat-spark-toggle, [data-zero-state-composer-foot]");
      if (explicit) return explicit;
      const buttons = Array.from(container.querySelectorAll<HTMLElement>("button, [role='button'], [role='tab']"));
      let chatBtn: HTMLElement | null = null;
      let taskBtn: HTMLElement | null = null;
      for (const b of buttons) {
        const jslog = (b.getAttribute("jslog") ?? "").trim();
        let rawTxt = b.textContent ?? "";
        if (typeof b.cloneNode === "function" && b.querySelector?.("[aria-hidden='true'], [style*='font-variation-settings'], mat-icon, gem-icon, svg")) {
          const clone = b.cloneNode(true) as HTMLElement;
          clone.querySelectorAll?.("[aria-hidden='true'], [style*='font-variation-settings'], mat-icon, gem-icon, svg").forEach((n) => n.remove());
          rawTxt = clone.textContent ?? "";
        }
        const txt = rawTxt.replace(/\s+/g, " ").trim();
        if (!chatBtn && (jslog.startsWith("370079;") || MODE_TOGGLE_CHAT_RE.test(txt))) chatBtn = b;
        else if (!taskBtn && (jslog.startsWith("370080;") || MODE_TOGGLE_TASK_RE.test(txt))) taskBtn = b;
      }
      if (!chatBtn || !taskBtn) return null;
      // Find lowest common ancestor of Chat and Task buttons inside container.
      const ancestors = new Set<Element>();
      for (let p: Element | null = chatBtn; p && p !== container; p = p.parentElement) ancestors.add(p);
      for (let p: Element | null = taskBtn; p && p !== container; p = p.parentElement) {
        if (ancestors.has(p)) return p as HTMLElement;
      }
      return chatBtn.parentElement;
    };

    const isFlexSpacer = (el: HTMLElement): boolean => {
      if (typeof getComputedStyle === "function") {
        try {
          const grow = parseFloat(getComputedStyle(el).flexGrow || "0");
          if (Number.isFinite(grow) && grow > 0) return true;
        } catch {
          /* ignore */
        }
      }
      return false;
    };

    const hideStartersInside = (container: HTMLElement) => {
      container.setAttribute("data-ggpp-no-starters-keep", "1");
      setHidden(container, false);
      const toggle = findIslandModeToggle(container);
      if (toggle) {
        // Walk up from the Chat | Task toggle to container and hide following sibling starter blocks only.
        let cur: HTMLElement | null = toggle;
        while (cur && cur !== container) {
          cur.setAttribute("data-ggpp-no-starters-keep", "1");
          setHidden(cur, false);
          let next = cur.nextElementSibling as HTMLElement | null;
          while (next) {
            if (!isProtected(next, ISLAND_KEEP_SEL) && !next.contains(toggle)) {
              const looksLikeStarter =
                next.matches(EXPLICIT_STARTER_SEL) ||
                !!next.querySelector(EXPLICIT_STARTER_SEL) ||
                !!next.querySelector("button, [role='button']");
              if (looksLikeStarter) setHidden(next, true);
            }
            next = next.nextElementSibling as HTMLElement | null;
          }
          cur = cur.parentElement;
        }
        return;
      }
      // No Chat | Task toggle inside this flex spacer: hide its starter child rows while keeping the spacer itself visible.
      for (const child of Array.from(container.children) as HTMLElement[]) {
        if (isProtected(child, ISLAND_KEEP_SEL)) continue;
        const looksLikeStarter =
          child.matches(EXPLICIT_STARTER_SEL) ||
          !!child.querySelector(EXPLICIT_STARTER_SEL) ||
          !!child.querySelector("button, [role='button']");
        if (looksLikeStarter) setHidden(child, true);
      }
    };

    const anchors = islandRoot.querySelectorAll<HTMLElement>("[data-chat-composer-dock], chat-spark-toggle");
    for (const anchor of anchors) {
      const isDockAnchor = anchor.matches?.("[data-chat-composer-dock]");
      let cur: HTMLElement | null = anchor;
      while (cur && cur !== islandRoot) {
        let sib = cur.nextElementSibling as HTMLElement | null;
        while (sib) {
          const hasToggle = !!findIslandModeToggle(sib);
          if (hasToggle && !isProtected(sib, ISLAND_STRUCTURAL_KEEP_SEL)) {
            hideStartersInside(sib);
          } else if (!isProtected(sib, ISLAND_KEEP_SEL)) {
            if (isFlexSpacer(sib)) {
              hideStartersInside(sib);
            } else {
              const looksLikeStarter =
                sib.matches(EXPLICIT_STARTER_SEL) ||
                !!sib.querySelector(EXPLICIT_STARTER_SEL) ||
                !!sib.querySelector("button, [role='button']");
              if (looksLikeStarter) {
                setHidden(sib, true);
              }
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
    const isZeroStateActive = (): boolean => {
      const r = gemini.route();
      if (r.conversationId || !r.isHome) return false;
      return !document.querySelector(ISLAND_CONVERSATION_SEL);
    };
    const styleEl = ctx.css(NO_STARTERS_CSS);
    if (styleEl) styleEl.media = isZeroStateActive() ? "all" : "not all";
    let rafId = 0;

    const sync = () => {
      rafId = 0;
      const active = isZeroStateActive();
      if (styleEl) styleEl.media = active ? "all" : "not all";
      if (!active) return;
      markZeroStateRecommendations(document, true);
    };

    const scheduleSync = () => {
      const r = gemini.route();
      if (r.conversationId || !r.isHome) {
        if (styleEl) styleEl.media = "not all";
        return;
      }
      if (rafId) return;
      if (typeof requestAnimationFrame === "function") {
        rafId = requestAnimationFrame(sync);
      } else {
        sync();
      }
    };

    ctx.cleanup(
      gemini.watch("modular-zero-state, chat-spark-toggle, [role='tablist'], [data-chat-island-root], [data-chat-container]", (host) => {
        sync();
        const mo = new MutationObserver((records) => {
          const r = gemini.route();
          if (r.conversationId || !r.isHome) {
            if (styleEl) styleEl.media = "not all";
            return;
          }
          for (let i = 0; i < records.length; i++) {
            if (isStreamingOrEditorNode(records[i].target)) continue;
            scheduleSync();
            return;
          }
        });
        mo.observe(host, { childList: true, subtree: true });
        return () => mo.disconnect();
      }),
    );
    const syncWithSettle = () => {
      sync();
      for (const ms of [140, 450]) {
        ctx.setTimeout(() => {
          if (gemini.route().isHome) scheduleSync();
        }, ms);
      }
    };
    ctx.on("gemini:route", syncWithSettle);
    ctx.on("gemini:new-chat", syncWithSettle);
    ctx.cleanup(() => {
      if (rafId && typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
      for (const el of document.querySelectorAll<HTMLElement>(`[${HIDE_ATTR}]`)) {
        el.removeAttribute(HIDE_ATTR);
      }
    });
    sync();
  },
});
