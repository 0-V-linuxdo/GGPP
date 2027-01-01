import { definePlugin } from "../../shims/types";
import { h, icon } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { truncate } from "../../../../src/lib/text";
import type { NavigatorApi } from "../betterNavigator";
import type { GeminiApi } from "../gemini";
import { normalizeConversationId, sameConversationId } from "../gemini/generationState";
import { readSidebarConversations, reconcileCachedConversations } from "../gemini/sidebarSync";
import { STAR_ACTION_ROW_SELECTOR, shouldHideModelStar } from "../gemini/taskLayout";
import { findRightSidebarEntryButtons } from "../compactRightSidebar";

/** Star any message, see this chat's starred list from the top bar, and jump back to it. */

interface Star {
  conversationId: string;
  messageId: string;
  role: "user" | "model";
  snippet: string;
  title: string;
  at: number;
}

const ORANGE = "#ff7a17";

/** Host picker shape for tests / Element.querySelector. */
export type StarHostLike = {
  querySelector(selectors: string): StarHostLike | null;
  readonly firstElementChild: StarHostLike | null;
  matches?(selectors: string): boolean;
  querySelectorAll?(selectors: string): ArrayLike<unknown>;
};

/** Count non-GG++ action controls so injecting `.ggpp-star-btn` never flips 1-button Island rows between outer & inner hosts. */
export function countNativeActionControls(
  container: { querySelectorAll?(selectors: string): ArrayLike<unknown> } | null | undefined,
): number {
  if (!container || typeof container.querySelectorAll !== "function") return 0;
  const list = container.querySelectorAll("button, [role='button']");
  let count = 0;
  for (let i = 0; i < list.length; i++) {
    const btn = list[i] as {
      classList?: { contains?(c: string): boolean };
      getAttribute?(k: string): string | null;
    } | null;
    const cls = btn?.getAttribute?.("class") ?? "";
    if (
      btn?.classList?.contains?.("ggpp-star-btn") ||
      (btn as { hasAttribute?(k: string): boolean } | null)?.hasAttribute?.("data-ggpp-own") ||
      /\bggpp-(?:star-btn|fallback-(?:copy|like|dislike|feedback)-btn|rmc-empty-trigger)\b/.test(cls)
    ) {
      continue;
    }
    count++;
  }
  return count;
}

/** Prefer native button row; else legacy hosts in document order. */
export function pickModelStarHost<T extends StarHostLike>(row: T): StarHostLike {
  const legacy =
    row.querySelector(".buttons-container-v2") ??
    row.querySelector(".actions-container-v2, .response-actions");
  if (legacy) return legacy;
  const first = row.firstElementChild;
  if (first) {
    const hasDomChecks = typeof first.matches === "function" && typeof first.querySelectorAll === "function";
    if (
      !hasDomChecks ||
      (!first.matches!("button, [role='button'], svg") && countNativeActionControls(first) >= 1)
    ) {
      return first;
    }
  }
  return row;
}

/** Resolve the owning `model-response` for a descendant, turn-wrapper sibling, or `.ggpp-fallback-action-bar` action row. */
export function resolveModelResponseForActionRow(
  row: Element | null | undefined,
  modelResponseSel: string,
  conversationTurnSel?: string,
): HTMLElement | null {
  if (!row) return null;
  if (row.closest?.("user-query, [data-test-id='user-query'], [data-testid='user-query']")) return null;
  const direct = row.closest?.<HTMLElement>(modelResponseSel);
  if (direct) return direct;
  let prev = (row as HTMLElement).previousElementSibling as HTMLElement | null;
  while (prev) {
    if (prev.matches?.(modelResponseSel)) return prev;
    if (prev.matches?.("user-query, [data-test-id='user-query'], [data-testid='user-query']")) return null;
    prev = prev.previousElementSibling as HTMLElement | null;
  }
  const parent = row.parentElement;
  if (parent) {
    const inParent = parent.querySelectorAll?.<HTMLElement>(modelResponseSel);
    if (inParent && inParent.length === 1) return inParent[0] ?? null;
  }
  const turnSel =
    conversationTurnSel || "[data-testid='latest-turn-exchange'], [data-turn-id], .conversation-container";
  const turnWrap = row.closest?.<HTMLElement>(turnSel);
  if (turnWrap) {
    const inTurn = turnWrap.querySelectorAll?.<HTMLElement>(modelResponseSel);
    if (inTurn && inTurn.length === 1) return inTurn[0] ?? null;
  }
  return null;
}

/** Remove btn; delete map entry only if it still references this btn. */
export function releaseStarButton<M, B extends { remove(): void }>(
  buttons: Map<M, B>,
  msg: M,
  btn: B,
): void {
  btn.remove();
  if (buttons.get(msg) === btn) buttons.delete(msg);
}

/** Prefer the inner hover toolbar (copy/edit) over a wrapping actions row. */
export function pickUserStarHost<T extends StarHostLike>(row: T): StarHostLike {
  return (
    row.querySelector(".luminous-actions-container") ??
    row.querySelector(".query-content-actions") ??
    row
  );
}

/** Place the star before any inline model badge (`.ggpp-reply-model`) or Gemini's trailing flex `.spacer` so `[actions...] → Star → ModelPill` order never flips. */
export function insertModelStarButton<
  B,
  S extends { before(node: B): void },
  H extends { querySelector(selectors: string): S | null; append(node: B): void },
>(host: H, btn: B): void {
  const modelBadge = host.querySelector(".ggpp-reply-model");
  if (modelBadge) {
    modelBadge.before(btn);
    return;
  }
  const spacer = host.querySelector(".spacer");
  if (spacer) spacer.before(btn);
  else host.append(btn);
}

/** Re-home an existing star when a better inner toolbar, model badge, or trailing spacer appears later. */
export function placeStarOnHost<
  B extends { parentElement?: H | null; nextElementSibling?: unknown },
  S extends { before(node: B): void },
  H extends { querySelector(selectors: string): S | null; append(node: B): void },
>(host: H, btn: B): void {
  if (btn.parentElement === host) {
    const modelBadge = host.querySelector(".ggpp-reply-model");
    if (modelBadge) {
      if (btn.nextElementSibling !== modelBadge) modelBadge.before(btn);
      return;
    }
    const spacer = host.querySelector(".spacer");
    if (spacer && btn.nextElementSibling !== spacer) spacer.before(btn);
    return;
  }
  insertModelStarButton(host, btn);
}

export interface HeaderStarAnchorSelectors {
  conversationMenuButton: string;
  userQuery: string;
  modelResponse: string;
  sidenav: string;
  composer: string;
}

function isVisibleHeaderAnchor(el: Element): boolean {
  if (typeof el.getBoundingClientRect !== "function" || typeof window === "undefined" || !(window.innerWidth > 0)) {
    return true;
  }
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

/**
 * Find the best top-right header element to anchor the Starred-messages button before:
 * 1) Visible conversation menu button (outside message turns), or
 * 2) On active Neon Island UI conversations, the leftmost visible top-right panel pill
 *    (`[data-ggpp-rsb='1']`, `[data-ggpp-rsb-wrap='1']`, `remy-plan-pill`, or plain-div
 *    `Computer` / `Getting started` pills discovered by `findRightSidebarEntryButtons`).
 */
export function findHeaderStarAnchor(
  root: ParentNode,
  sel: HeaderStarAnchorSelectors,
  opts: { hasConversation?: boolean } = {},
): Element | null {
  try {
    const turnSel = `${sel.userQuery}, ${sel.modelResponse}`;
    for (const more of root.querySelectorAll?.(sel.conversationMenuButton) ?? []) {
      if (more.closest?.(turnSel)) continue;
      if (!isVisibleHeaderAnchor(more)) continue;
      return more;
    }
  } catch {
    /* ignore minimal test DOMs */
  }

  if (!opts.hasConversation) return null;

  const excludedSel = `${sel.userQuery}, ${sel.modelResponse}, ${sel.sidenav}, ${sel.composer}`;
  const candidates: Element[] = [];
  const addCandidate = (el: Element | null | undefined) => {
    if (!el) return;
    try {
      if (el.closest?.(excludedSel)) return;
    } catch {
      /* ignore minimal test DOMs */
    }
    let anchor: Element = el;
    try {
      anchor = el.closest?.("[data-ggpp-rsb-wrap='1'], remy-plan-pill") ?? el;
    } catch {
      anchor = el;
    }
    if (!isVisibleHeaderAnchor(anchor)) return;
    if (!candidates.includes(anchor)) candidates.push(anchor);
  };

  try {
    for (const pill of root.querySelectorAll?.("[data-ggpp-rsb='1'], [data-ggpp-rsb-wrap='1'], remy-plan-pill") ?? []) {
      addCandidate(pill);
    }
  } catch {
    /* ignore minimal test DOMs */
  }
  for (const pill of findRightSidebarEntryButtons(root)) {
    addCandidate(pill);
  }

  if (!candidates.length) return null;
  if (candidates.length === 1) return candidates[0]!;

  if (typeof window !== "undefined" && window.innerWidth > 0) {
    let best = candidates[0]!;
    let bestLeft = typeof best.getBoundingClientRect === "function" ? best.getBoundingClientRect().left : Number.POSITIVE_INFINITY;
    for (let i = 1; i < candidates.length; i++) {
      const c = candidates[i]!;
      const left = typeof c.getBoundingClientRect === "function" ? c.getBoundingClientRect().left : Number.POSITIVE_INFINITY;
      if (left < bestLeft) {
        best = c;
        bestLeft = left;
      }
    }
    return best;
  }

  return candidates[0]!;
}

export default definePlugin({
  id: "messageStars",
  name: "MessageStars",
  description: "Star any message from its hover toolbar, then open this chat's starred list from the top bar to jump back.",
  tags: ["Messages"],
  icon: I.star,
  updated: "2026-12-11",
  dependencies: ["gemini"],
  enabledByDefault: true,
  settings: {
    showInHeader: { type: "boolean", label: "Starred list in top bar", description: "Show a star next to the conversation menu that opens this chat's starred messages.", default: true },
  },
  async start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    let stars = await ctx.data.get<Star[]>("stars", []);
    // Stars made in another tab.
    ctx.on("data:changed", ({ key, value }: { key: string; value: Star[] }) => {
      if (key !== "messageStars:stars" || !Array.isArray(value)) return;
      stars = value;
      refresh();
    });
    const save = () => ctx.data.set("stars", stars);
    const nav = () => ctx.tryUse<NavigatorApi>("navigator");
    const seenSidebarIds = new Set<string>();

    function syncStarsWithSidebar() {
      if (!stars.length) return;
      const snapshot = readSidebarConversations(document, gemini.SEL);
      const res = reconcileCachedConversations(stars, {
        getId: (s) => s.conversationId || null,
        snapshot,
        seenIds: seenSidebarIds,
        currentConversationId: gemini.route().conversationId,
      });
      if (!res.changed) return;
      stars = res.items;
      void save();
    }

    ctx.css(`
      .ggpp-star-btn { all: unset; pointer-events: auto; box-sizing: border-box; display: inline-grid; place-items: center; flex-shrink: 0; align-self: center; width: 32px; height: 32px; border-radius: 9999px; cursor: pointer; color: var(--gem-sys-color--on-surface-variant, var(--ggpp-fg-3, #8e918f)); transition: opacity 0.15s ease, color 0.15s ease, background-color 0.15s ease; }
      .ggpp-star-glyph { font-family: "Luminous Symbols", "Google Symbols", "Material Symbols Outlined", "Material Symbols Rounded", "lumi-symbols", sans-serif !important; font-size: 20px; width: 20px; height: 20px; line-height: 20px; display: inline-flex; align-items: center; justify-content: center; color: currentColor; font-feature-settings: "liga"; font-variation-settings: "FILL" 0, "GRAD" 0, "ROND" 100, "opsz" 20, "wght" 320; -webkit-font-smoothing: antialiased; user-select: none; }
      .ggpp-star-glyph::before { content: attr(fonticon); }
      :where(.ggpp-fallback-action-bar, [data-testid="chat-response-action-bar"]) .ggpp-star-btn { color: rgb(31, 31, 31); }
      :where(body.dark-theme, html.dark-theme, html[data-color-scheme="dark"], :root[data-ggpp-theme="dark"], [data-root-style="dark"]) :where(.ggpp-fallback-action-bar, [data-testid="chat-response-action-bar"]) .ggpp-star-btn,
      :where(declared-route-island-page[data-root-style="dark"], [data-chat-island-root][data-root-style="dark"]) :where(.ggpp-fallback-action-bar, [data-testid="chat-response-action-bar"]) .ggpp-star-btn { color: rgb(230, 230, 230); }
      :where(body.light-theme, html.light-theme, html[data-color-scheme="light"], :root[data-ggpp-theme="light"], [data-root-style="light"]) :where(.ggpp-fallback-action-bar, [data-testid="chat-response-action-bar"]) .ggpp-star-btn,
      :where(declared-route-island-page[data-root-style="light"], [data-chat-island-root][data-root-style="light"]) :where(.ggpp-fallback-action-bar, [data-testid="chat-response-action-bar"]) .ggpp-star-btn { color: rgb(31, 31, 31); }
      :where([data-testid="user-turn-actions"]) .ggpp-star-btn { color: rgba(0, 0, 0, 0.55); }
      :where(body.dark-theme, html.dark-theme, [data-root-style="dark"], html[data-color-scheme="dark"], :root[data-ggpp-theme="dark"]) :where([data-testid="user-turn-actions"]) .ggpp-star-btn,
      :where(declared-route-island-page[data-root-style="dark"], [data-chat-island-root][data-root-style="dark"]) :where([data-testid="user-turn-actions"]) .ggpp-star-btn { color: rgba(255, 255, 255, 0.55); }
      :where(body.light-theme, html.light-theme, [data-root-style="light"], html[data-color-scheme="light"], :root[data-ggpp-theme="light"]) :where([data-testid="user-turn-actions"]) .ggpp-star-btn,
      :where(declared-route-island-page[data-root-style="light"], [data-chat-island-root][data-root-style="light"]) :where([data-testid="user-turn-actions"]) .ggpp-star-btn { color: rgba(0, 0, 0, 0.55); }
      :where(top-bar-actions, [data-header-mode], [data-testid="chat-mobile-header"], declared-route-island-page, [data-chat-island-root]) .ggpp-stars-wrap .ggpp-star-btn { width: 36px; height: 36px; color: rgb(31, 31, 31); }
      :where(body.dark-theme, html.dark-theme, [data-root-style="dark"], html[data-color-scheme="dark"], :root[data-ggpp-theme="dark"]) :where(top-bar-actions, [data-header-mode], [data-testid="chat-mobile-header"], declared-route-island-page, [data-chat-island-root]) .ggpp-stars-wrap .ggpp-star-btn,
      :where(declared-route-island-page[data-root-style="dark"], [data-chat-island-root][data-root-style="dark"]) .ggpp-stars-wrap .ggpp-star-btn { color: rgb(227, 227, 227); }
      :where(declared-route-island-page, [data-chat-island-root]) .ggpp-stars-wrap .ggpp-star-glyph { font-size: 24px; width: 24px; height: 24px; line-height: 24px; font-variation-settings: "FILL" 0, "GRAD" 0, "ROND" 100, "opsz" 24, "wght" 300; }
      :where(declared-route-island-page, [data-chat-island-root]) .ggpp-stars-wrap.ggpp-has .ggpp-star-glyph { font-variation-settings: "FILL" 1, "GRAD" 0, "ROND" 100, "opsz" 24, "wght" 300; }
      .ggpp-star-btn > * { pointer-events: none; }
      .ggpp-star-btn[hidden] { display: none; }
      .enable-lr26-response-chrome-updates model-response message-actions,
      .enable-lr26-response-chrome-updates .message-actions-hover-boundary message-actions,
      .enable-lr26-response-chrome-updates .message-actions-hover-boundary .hide-action-bar,
      model-response message-actions,
      model-response .response-container-footer,
      model-response .actions-container-v2,
      model-response .buttons-container-v2,
      model-response message-actions.hide-action-bar,
      .message-actions-hover-boundary message-actions,
      .message-actions-hover-boundary .response-container-footer,
      .message-actions-hover-boundary .actions-container-v2,
      .message-actions-hover-boundary .buttons-container-v2,
      .message-actions-hover-boundary message-actions.hide-action-bar,
      .message-actions-hover-boundary .hide-action-bar,
      [data-testid="chat-response-action-bar"]:not([data-test-id="user-query"] *, [data-testid="user-query"] *),
      [data-test-id="chat-response-action-bar"]:not([data-test-id="user-query"] *, [data-testid="user-query"] *) {
        opacity: 1 !important;
        visibility: visible !important;
        pointer-events: auto !important;
      }
      user-query .ggpp-star-btn, [data-test-id="user-query"] .ggpp-star-btn, [data-testid="user-query"] .ggpp-star-btn { opacity: 0; pointer-events: none; }
      :is([data-test-id="user-query"], [data-testid="user-query"]):not([data-ggpp-uq-editing="1"]):is(:hover, :focus-within, [data-ggpp-uq-menu-open="1"]) .ggpp-user-turn-actions[data-testid="user-turn-actions"]:not([hidden]) { opacity: 1 !important; visibility: visible !important; pointer-events: auto !important; }
      user-query:hover .luminous-actions-container .ggpp-star-btn, user-query:focus-within .luminous-actions-container .ggpp-star-btn, user-query:hover .query-content-actions:not(:has(.luminous-actions-container)) .ggpp-star-btn, user-query:focus-within .query-content-actions:not(:has(.luminous-actions-container)) .ggpp-star-btn, :is([data-test-id="user-query"], [data-testid="user-query"]):is(:hover, :focus-within, [data-ggpp-uq-menu-open="1"]) [data-testid="user-turn-actions"] .ggpp-star-btn { opacity: 1; pointer-events: auto; }
      @media (hover: none) { user-query .luminous-actions-container .ggpp-star-btn, user-query .query-content-actions:not(:has(.luminous-actions-container)) .ggpp-star-btn, :is([data-test-id="user-query"], [data-testid="user-query"]) [data-testid="user-turn-actions"] .ggpp-star-btn { opacity: 1; pointer-events: auto; } }
      .ggpp-star-btn:hover, .ggpp-star-btn:focus-visible { color: var(--gem-sys-color--on-surface, var(--ggpp-fg, currentColor)); background: var(--ggpp-hover, rgb(127 127 127 / 14%)); }
      .ggpp-star-btn[aria-pressed="true"] { color: ${ORANGE}; background: color-mix(in srgb, ${ORANGE} 14%, transparent); }
      .ggpp-star-btn[aria-pressed="true"] svg { fill: currentColor; }
      .ggpp-star-btn[aria-pressed="true"] .ggpp-star-glyph, .ggpp-stars-wrap.ggpp-has .ggpp-star-glyph { font-variation-settings: "FILL" 1, "GRAD" 0, "ROND" 100, "opsz" 20, "wght" 320; }
      :where(declared-route-island-page, [data-chat-island-root]) .ggpp-stars-wrap.ggpp-has .ggpp-star-glyph { font-variation-settings: "FILL" 1, "GRAD" 0, "ROND" 100, "opsz" 24, "wght" 300; }
      .ggpp-stars-wrap { position: relative; display: inline-flex; align-items: center; pointer-events: auto; }
      .ggpp-stars-wrap.ggpp-has .ggpp-star-btn { color: ${ORANGE}; }
      @media (max-width: 560px) { .ggpp-stars-wrap .ggpp-star-btn { width: 30px; height: 30px; } }
      .ggpp-stars-list {
        position: fixed; z-index: 2147483041; box-sizing: border-box; width: min(18rem, calc(100vw - 16px)); max-height: 60vh; overflow-y: auto; overflow-x: hidden; padding: 8px;
        border-radius: 12px; background: var(--ggpp-surface); color: var(--ggpp-fg); box-shadow: var(--ggpp-shadow); font: 13px/18px var(--ggpp-font);
        animation: ggpp-fade 0.12s;
      }
      @media (prefers-reduced-motion: reduce) { .ggpp-star-btn { transition: none; } .ggpp-stars-list { animation: none; } }
      .ggpp-stars-list[hidden] { display: none; }
      .ggpp-stars-head { display: flex; align-items: center; gap: 6px; padding: 4px 8px 8px; font-weight: 500; color: ${ORANGE}; }
      .ggpp-stars-row { display: flex; align-items: center; gap: 8px; padding: 6px 4px 6px 8px; border-radius: 8px; cursor: pointer; }
      .ggpp-stars-row:hover { background: var(--ggpp-hover); }
      .ggpp-stars-role { color: var(--ggpp-fg-3); flex: none; width: 3.6em; }
      .ggpp-stars-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ggpp-stars-row .ggpp-star-btn { width: 26px; height: 26px; }
      .ggpp-stars-empty { padding: 8px; color: var(--ggpp-fg-2); }
    `);

    const conv = () => normalizeConversationId(gemini.route().conversationId);
    const idOf = (el: HTMLElement): string | null => {
      if (el.matches(gemini.SEL.modelResponse)) return gemini.responseId(el);
      const turn = el.closest<HTMLElement>(gemini.SEL.conversationTurn);
      return turn?.id ? `${turn.id}:u` : null;
    };
    const isStarred = (mid: string) => stars.some((s) => sameConversationId(s.conversationId, conv()) && s.messageId === mid);

    function toggle(el: HTMLElement) {
      const c = conv();
      const mid = idOf(el);
      if (!c || !mid) return;
      if (isStarred(mid)) stars = stars.filter((s) => !(sameConversationId(s.conversationId, c) && s.messageId === mid));
      else {
        const role = el.matches(gemini.SEL.modelResponse) ? "model" : "user";
        stars.push({
          conversationId: c,
          messageId: mid,
          role,
          snippet: truncate(gemini.messageText(el, role).replace(/\s+/g, " ").trim(), 61) || "Starred",
          title: gemini.title(),
          at: Date.now(),
        });
      }
      void save();
      refresh();
    }

    const buttons = new Map<HTMLElement, HTMLButtonElement>();
    const createNativeStarGlyph = () =>
      h("span", {
        class: "ggpp-star-glyph notranslate lumi-symbols",
        "aria-hidden": "true",
        fonticon: "star",
        "data-mat-icon-name": "star",
      });
    function starButton(msg: HTMLElement) {
      const btn = h(
        "button",
        {
          class: "ggpp-star-btn",
          type: "button",
          onclick: (e: Event) => {
            e.stopPropagation();
            toggle(msg);
          },
        },
        createNativeStarGlyph(),
      );
      buttons.set(msg, btn);
      syncButton(msg, btn);
      return btn;
    }
    function syncButton(msg: HTMLElement, btn: HTMLButtonElement) {
      const mid = idOf(msg);
      const on = !!mid && isStarred(mid);
      const label = on ? "Unstar" : "Star";
      btn.setAttribute("aria-pressed", String(on));
      btn.removeAttribute("title");
      btn.setAttribute("data-ggpp-tooltip", label);
      btn.setAttribute("data-ggpp-tooltip-pos", "below");
      btn.setAttribute("aria-label", label);
    }

    function readChipRects() {
      return gemini.qa(gemini.SEL.immersiveHost ?? gemini.SEL.immersiveChip).map((chip) => {
        const c = chip.getBoundingClientRect();
        return { width: c.width, height: c.height, top: c.top, bottom: c.bottom, left: c.left, right: c.right };
      });
    }

    function starShouldHide(msg: HTMLElement, row: HTMLElement, chips = readChipRects()) {
      const rr = row.getBoundingClientRect();
      const mr = msg.getBoundingClientRect();
      return shouldHideModelStar({
        action: { top: rr.top, bottom: rr.bottom, left: rr.left, right: rr.right },
        messageBottom: mr.bottom,
        chips,
        viewportHeight: innerHeight,
      });
    }

    function starActionRow(msg: HTMLElement, btn: HTMLButtonElement): HTMLElement | null {
      const row = btn.closest(STAR_ACTION_ROW_SELECTOR) ?? msg.querySelector(STAR_ACTION_ROW_SELECTOR);
      return row instanceof HTMLElement ? row : null;
    }

    function syncStarVisibility() {
      if (document.hidden || !buttons.size) return;
      const chips = readChipRects();
      const updates: [HTMLButtonElement, boolean][] = [];
      for (const [msg, btn] of buttons) {
        if (!msg.isConnected) continue;
        const row = starActionRow(msg, btn);
        if (!row) continue;
        updates.push([btn, starShouldHide(msg, row, chips)]);
      }
      for (const [btn, hide] of updates) {
        if (btn.hidden !== hide) btn.hidden = hide;
      }
    }

    function mountStar(
      msg: HTMLElement,
      host: HTMLElement,
      hideAgainst: HTMLElement,
      chips?: ReturnType<typeof readChipRects>,
    ) {
      let btn = buttons.get(msg);
      if (!btn || !btn.isConnected) btn = starButton(msg);
      placeStarOnHost(host, btn);
      const hide = starShouldHide(msg, hideAgainst, chips);
      if (btn.hidden !== hide) btn.hidden = hide;
      return btn;
    }

    let navMarksRaf = 0;
    const scheduleSyncNavMarks = () => {
      if (navMarksRaf) return;
      navMarksRaf = requestAnimationFrame(() => {
        navMarksRaf = 0;
        syncNavMarks();
      });
    };
    ctx.cleanup(() => {
      if (navMarksRaf) cancelAnimationFrame(navMarksRaf);
    });

    const MODEL_ACTION_ROW_WATCH_SEL =
      'message-actions, message-actions .buttons-container-v2, [data-testid="chat-response-action-bar"], .ggpp-fallback-action-bar';

    // Model replies: the action row under each reply (descendant, turn-wrapper sibling, or `.ggpp-fallback-action-bar`).
    ctx.cleanup(
      gemini.watch(MODEL_ACTION_ROW_WATCH_SEL, (row) => {
        const msg = resolveModelResponseForActionRow(row, gemini.SEL.modelResponse, gemini.SEL.conversationTurn);
        if (!msg) return;
        const isFallback = row.classList.contains("ggpp-fallback-action-bar");
        const nativeInMsg = isFallback ? msg.querySelector<HTMLElement>(gemini.SEL.responseActions) : null;
        if (nativeInMsg && countNativeActionControls(nativeInMsg) >= 1) return;
        const actions =
          row.closest("message-actions, [data-testid='chat-response-action-bar'], .ggpp-fallback-action-bar") ?? row;
        const host = pickModelStarHost(actions) as HTMLElement;
        const btn = mountStar(msg, host, row);
        scheduleSyncNavMarks();
        return () => {
          if (btn.parentElement === host) releaseStarButton(buttons, msg, btn);
          scheduleSyncNavMarks();
        };
      }),
    );
    // Your prompts: the hover actions next to the bubble (skip empty synthetic subagent shells).
    // Re-home if Gemini stamps the inner copy/edit bar after the outer wrap.
    ctx.cleanup(
      gemini.watch(`${gemini.SEL.userQuery} .luminous-actions-container, ${gemini.SEL.userQuery} .query-content-actions, ${gemini.SEL.userQuery} [data-testid="user-turn-actions"]`, (row) => {
        const msg = row.closest<HTMLElement>(gemini.SEL.userQuery)!;
        if (!gemini.hasUserPromptContent(msg)) return;
        const isIslandActions = row.getAttribute("data-testid") === "user-turn-actions";
        if (isIslandActions) row.classList.add("ggpp-user-turn-actions");
        const syncMsgFlags = () => {
          const editing = !!msg.querySelector("textarea, [contenteditable='true']");
          if (editing) {
            if (msg.getAttribute("data-ggpp-uq-editing") !== "1") msg.setAttribute("data-ggpp-uq-editing", "1");
          } else if (msg.hasAttribute("data-ggpp-uq-editing")) {
            msg.removeAttribute("data-ggpp-uq-editing");
          }
          const menuOpen = !!msg.querySelector("[aria-expanded='true']");
          if (menuOpen) {
            if (msg.getAttribute("data-ggpp-uq-menu-open") !== "1") msg.setAttribute("data-ggpp-uq-menu-open", "1");
          } else if (msg.hasAttribute("data-ggpp-uq-menu-open")) {
            msg.removeAttribute("data-ggpp-uq-menu-open");
          }
        };
        syncMsgFlags();
        const onDelayedSync = () => setTimeout(syncMsgFlags, 0);
        msg.addEventListener("pointerenter", syncMsgFlags);
        msg.addEventListener("pointerleave", onDelayedSync);
        msg.addEventListener("focusin", syncMsgFlags);
        msg.addEventListener("focusout", onDelayedSync);
        msg.addEventListener("click", onDelayedSync);
        msg.addEventListener("keydown", onDelayedSync);
        const host = pickUserStarHost(row) as HTMLElement;
        const btn = mountStar(msg, host, row);
        scheduleSyncNavMarks();
        return () => {
          msg.removeEventListener("pointerenter", syncMsgFlags);
          msg.removeEventListener("pointerleave", onDelayedSync);
          msg.removeEventListener("focusin", syncMsgFlags);
          msg.removeEventListener("focusout", onDelayedSync);
          msg.removeEventListener("click", onDelayedSync);
          msg.removeEventListener("keydown", onDelayedSync);
          msg.removeAttribute("data-ggpp-uq-editing");
          msg.removeAttribute("data-ggpp-uq-menu-open");
          if (isIslandActions) row.classList.remove("ggpp-user-turn-actions");
          if (btn.parentElement === host) releaseStarButton(buttons, msg, btn);
          scheduleSyncNavMarks();
        };
      }),
    );

    // ---------- top bar list ----------

    const list = h("div", { class: "ggpp-stars-list", hidden: true, role: "dialog", "aria-label": "Starred messages" });
    document.body.append(list);
    ctx.cleanup(() => list.remove());
    let wrap: HTMLElement | null = null;
    let pinned = false;
    let hoverTimer: ReturnType<typeof setTimeout> | undefined;

    function renderList() {
      const mine = stars.filter((s) => sameConversationId(s.conversationId, conv()));
      const order = gemini.messages().map((m) => idOf(m.el));
      mine.sort((a, b) => {
        const ia = order.indexOf(a.messageId);
        const ib = order.indexOf(b.messageId);
        if (ia >= 0 && ib >= 0) return ia - ib;
        if (ia >= 0) return -1;
        if (ib >= 0) return 1;
        return b.at - a.at;
      });
      list.replaceChildren(
        h("div", { class: "ggpp-stars-head" }, icon(I.star, 16), "Starred"),
        ...(mine.length
          ? mine.map((s) =>
              h(
                "div",
                {
                  class: "ggpp-stars-row",
                  onclick: () => {
                    closeList();
                    const target = gemini.messages().find((m) => idOf(m.el) === s.messageId);
                    if (!target) return;
                    const n = nav();
                    if (n) n.jump(target.el);
                    else target.el.scrollIntoView({ block: "start" });
                  },
                },
                h("span", { class: "ggpp-stars-role" }, s.role === "user" ? "You" : "Gemini"),
                h("span", { class: "ggpp-stars-text", "data-ggpp-tooltip": s.snippet, "data-ggpp-tooltip-pos": "above" }, s.snippet),
                h(
                  "button",
                  {
                    class: "ggpp-star-btn",
                    type: "button",
                    "aria-pressed": "true",
                    "data-ggpp-tooltip": "Unstar",
                    "data-ggpp-tooltip-pos": "above",
                    "aria-label": "Unstar",
                    onclick: (e: Event) => {
                      e.stopPropagation();
                      stars = stars.filter((x) => x !== s);
                      void save();
                      refresh();
                    },
                  },
                  icon(I.star, 16),
                ),
              ),
            )
          : [h("div", { class: "ggpp-stars-empty" }, "No starred messages in this chat")]),
      );
    }

    function openList() {
      if (!wrap) return;
      syncStarsWithSidebar();
      renderList();
      list.style.left = "0px";
      list.style.top = "0px";
      list.hidden = false;
      const r = wrap.getBoundingClientRect();
      const below = r.bottom + 8;
      list.style.left = `${Math.max(8, Math.min(r.right - list.offsetWidth, innerWidth - list.offsetWidth - 8))}px`;
      list.style.top =
        below + list.offsetHeight > innerHeight - 8
          ? `${Math.max(8, r.top - 8 - list.offsetHeight)}px`
          : `${below}px`;
    }
    function closeList() {
      list.hidden = true;
      pinned = false;
    }
    window.addEventListener("ggpp:modal-open", closeList, { signal: ctx.signal });

    let syncHeaderMount = () => {};

    if (ctx.settings.showInHeader) {
      const ensureHeaderWrap = (): HTMLElement => {
        if (wrap) return wrap;
        const btn = h("button", { class: "ggpp-star-btn", type: "button", "aria-label": "Starred messages" }, createNativeStarGlyph());
        const w = h("span", { class: "ggpp-stars-wrap" }, btn);
        const fine = matchMedia("(pointer: fine)").matches;
        w.addEventListener("mouseenter", () => {
          if (!fine) return;
          clearTimeout(hoverTimer);
          hoverTimer = setTimeout(openList, 120);
        });
        const leave = () => {
          clearTimeout(hoverTimer);
          if (!pinned) hoverTimer = setTimeout(() => !list.matches(":hover") && !w.matches(":hover") && closeList(), 180);
        };
        w.addEventListener("mouseleave", leave);
        list.addEventListener("mouseleave", leave);
        list.addEventListener("mouseenter", () => clearTimeout(hoverTimer));
        btn.addEventListener("click", () => {
          if (pinned) closeList();
          else {
            pinned = true;
            openList();
          }
        });
        btn.addEventListener("focus", openList);
        wrap = w;
        return w;
      };

      const mountHeaderStarBefore = (anchor: Element) => {
        if (!anchor.isConnected) return;
        const w = ensureHeaderWrap();
        if (anchor.previousElementSibling !== w) {
          anchor.before(w);
        }
        syncHeader();
      };

      syncHeaderMount = () => {
        const hasConv = !!conv();
        if (!hasConv) {
          if (wrap?.isConnected) wrap.remove();
          return;
        }
        const anchor = findHeaderStarAnchor(document, gemini.SEL, { hasConversation: true });
        if (anchor) {
          mountHeaderStarBefore(anchor);
        } else if (wrap?.isConnected) {
          wrap.remove();
        }
      };

      const headerRetryTimers: Array<ReturnType<typeof setTimeout>> = [];
      const clearHeaderRetryTimers = () => {
        while (headerRetryTimers.length) {
          clearTimeout(headerRetryTimers.pop()!);
        }
      };
      const scheduleHeaderMountRetries = () => {
        clearHeaderRetryTimers();
        for (const delay of [24, 90, 200]) {
          headerRetryTimers.push(
            setTimeout(() => {
              if (!wrap?.isConnected) syncHeaderMount();
            }, delay),
          );
        }
      };

      ctx.cleanup(
        gemini.watch(gemini.SEL.conversationMenuButton, (more) => {
          if (more.closest(`${gemini.SEL.userQuery}, ${gemini.SEL.modelResponse}`)) return;
          syncHeaderMount();
          if (!wrap?.isConnected) scheduleHeaderMountRetries();
          return () => {
            syncHeaderMount();
          };
        }),
      );

      // Neon Island UI fallback: when conversation-actions-menu-icon-button is absent or hidden in the
      // top-right header, anchor the Star button to the left of the top-right panel pill container
      // (e.g. "Computer" / "Getting started" / CompactRightSidebar) and re-mount on React re-renders.
      ctx.cleanup(
        gemini.watch("[data-ggpp-rsb='1'], [data-ggpp-rsb-wrap='1'], remy-plan-pill, [data-chat-island-root], declared-route-island-page", () => {
          syncHeaderMount();
          if (!wrap?.isConnected) scheduleHeaderMountRetries();
          return () => {
            syncHeaderMount();
          };
        }),
      );

      ctx.cleanup(() => {
        clearHeaderRetryTimers();
        wrap?.remove();
        wrap = null;
      });
      document.addEventListener(
        "pointerdown",
        (e) => {
          if (list.hidden) return;
          const t = e.target as Node;
          if (!list.contains(t) && !wrap?.contains(t)) closeList();
        },
        { capture: true, signal: ctx.signal },
      );
      document.addEventListener("keydown", (e) => e.key === "Escape" && !list.hidden && closeList(), { signal: ctx.signal });
    }

    function syncHeader() {
      wrap?.classList.toggle("ggpp-has", stars.some((s) => sameConversationId(s.conversationId, conv())));
    }

    function syncNavMarks() {
      const marked = new Set(
        gemini
          .messages()
          .filter((m) => {
            const id = idOf(m.el);
            return !!id && isStarred(id);
          })
          .map((m) => m.el),
      );
      nav()?.setMarks(marked);
    }

    function relocateStars() {
      for (const [msg, btn] of [...buttons]) {
        if (!msg.isConnected) releaseStarButton(buttons, msg, btn);
      }
      const chips = readChipRects();
      const modelRows = gemini.qa(MODEL_ACTION_ROW_WATCH_SEL);
      for (const row of modelRows) {
        if (!row.classList.contains("ggpp-fallback-action-bar")) continue;
        const msg = resolveModelResponseForActionRow(row, gemini.SEL.modelResponse, gemini.SEL.conversationTurn);
        if (!msg) continue;
        const nativeInMsg = msg.querySelector<HTMLElement>(gemini.SEL.responseActions);
        if (nativeInMsg && countNativeActionControls(nativeInMsg) >= 1) continue;
        const host = pickModelStarHost(row) as HTMLElement;
        mountStar(msg, host, row, chips);
      }
      for (const row of modelRows) {
        if (row.classList.contains("ggpp-fallback-action-bar")) continue;
        const msg = resolveModelResponseForActionRow(row, gemini.SEL.modelResponse, gemini.SEL.conversationTurn);
        if (!msg) continue;
        const actions = row.closest("message-actions, [data-testid='chat-response-action-bar']") ?? row;
        const host = pickModelStarHost(actions) as HTMLElement;
        mountStar(msg, host, row, chips);
      }
      for (const row of gemini.qa(`${gemini.SEL.userQuery} .luminous-actions-container, ${gemini.SEL.userQuery} .query-content-actions, ${gemini.SEL.userQuery} [data-testid="user-turn-actions"]`)) {
        const msg = row.closest<HTMLElement>(gemini.SEL.userQuery);
        if (!msg || !gemini.hasUserPromptContent(msg)) continue;
        const host = pickUserStarHost(row) as HTMLElement;
        mountStar(msg, host, row, chips);
      }
    }

    function refresh() {
      syncStarsWithSidebar();
      buttons.forEach((btn, msg) => syncButton(msg, btn));
      relocateStars();
      syncStarVisibility();
      syncHeaderMount();
      syncHeader();
      if (!list.hidden) renderList();
      syncNavMarks();
    }
    ctx.on("gemini:route", () => {
      closeList();
      syncHeaderMount();
      setTimeout(syncHeaderMount, 60);
      setTimeout(syncHeaderMount, 160);
      setTimeout(refresh, 300);
      setTimeout(syncHeaderMount, 900);
    });
    ctx.on("plugin:started", (id: string) => id === "betterNavigator" && refresh());
    let starVisRaf = 0;
    const scheduleSyncStarVisibility = () => {
      if (starVisRaf || document.hidden) return;
      starVisRaf = requestAnimationFrame(() => {
        starVisRaf = 0;
        syncStarVisibility();
      });
    };
    ctx.cleanup(() => {
      if (starVisRaf) cancelAnimationFrame(starVisRaf);
    });
    ctx.cleanup(
      gemini.watch(gemini.SEL.immersiveHost ?? gemini.SEL.immersiveChip, () => {
        scheduleSyncStarVisibility();
        return () => scheduleSyncStarVisibility();
      }),
    );
    ctx.on("gemini:response-start", () => {
      syncHeaderMount();
    });
    ctx.on("gemini:response-end", () => {
      syncHeaderMount();
      relocateStars();
      scheduleSyncStarVisibility();
    });
    document.addEventListener("scroll", scheduleSyncStarVisibility, { capture: true, passive: true, signal: ctx.signal });
    window.addEventListener("resize", scheduleSyncStarVisibility, { signal: ctx.signal });
    // Low-frequency fallback: re-mount header star if React replaced the top bar, and skip message scan when connected.
    ctx.setInterval(() => {
      if (document.hidden) return;
      if (ctx.settings.showInHeader && conv() && (!wrap || !wrap.isConnected)) {
        syncHeaderMount();
      }
      if (!buttons.size) return;
      for (const [msg, btn] of buttons) {
        if (!msg.isConnected || !btn.isConnected) {
          relocateStars();
          return;
        }
      }
    }, 5000);
    setTimeout(refresh, 500);
    ctx.cleanup(() => nav()?.setMarks(new Set()));
  },
});
