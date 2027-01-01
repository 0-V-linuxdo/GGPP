import { definePlugin } from "../../shims/types";
import {eventElement, h, icon, isStreamingOrEditorNode, nextFrame, sleep} from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";
import { normalizeConversationId, sameConversationId } from "../gemini/generationState";
import type { UiApi } from "../ui";
import {
  classifySidebarNavItem,
  isIslandMoreButtonProbe,
  isIslandOverflowPath,
  isIslandSectionToggleProbe,
  isNewChatSidebarItem,
  isOverflowMoreMenu,
  normalizeSidebarPath,
  type SidebarFoldKey,
} from "./classifySidebarItem";

/**
 * Side panel improvements: section header actions on hover, a new-chat plus on
 * the chats header, default section states, click-empty-space to toggle, bulk
 * select + delete of chats, hiding New chat, and folding sidebar shortcuts into
 * the More popup menu.
 */

const SECTION = (key: string) => `expandable-section[storagekey='${key}']`;

async function waitFor<T extends Element>(find: () => T | null | undefined, ms = 3000): Promise<T | null> {
  const end = Date.now() + ms;
  for (;;) {
    const el = find();
    if (el) return el;
    if (Date.now() > end) return null;
    await sleep(80);
  }
}

export interface FoldedSidebarEntry {
  key: SidebarFoldKey;
  label: string;
  icon: string;
  href: string | null;
  itemEl: HTMLElement;
  triggerEl: HTMLElement;
}

const FOLD_ATTR = "data-ggpp-sidebar-folded";
const FOLD_WRAP_ATTR = "data-ggpp-sidebar-folded-wrap";
const SB_PLUS_HOST_ATTR = "data-ggpp-sb-plus-host";
const SB_PLUS_SECTION_ATTR = "data-ggpp-sb-plus-section";
const SB_ACTIONS_OPEN_ATTR = "data-ggpp-sb-actions-open";
const SB_EDITING_ATTR = "data-ggpp-sb-editing";
const INJECT_ATTR = "data-ggpp-sidebar-more";
const PROMOTE_ATTR = "data-ggpp-sidebar-promoted";
const HIDE_MORE_ATTR = "data-ggpp-sidebar-more-hidden";
const OVERFLOW_ITEM_SEL = "gem-nav-list-item[data-test-id='overflow-side-nav-entry-button']";
const OVERFLOW_BTN_SEL = `${OVERFLOW_ITEM_SEL} button`;
const ISLAND_SIDENAV_SEL = "[data-sidenav-island-root], [data-test-id='side-nav']";
const MENU_SEL = "gem-menu, [role='menu']";
const ICON_SEL = "mat-icon, .lumi-symbols, .google-symbols, .material-symbols-outlined, .material-symbols-rounded";
const LIGATURE_RE = /^[a-z][a-z0-9_]+$/;
const KNOWN_LEADING_LIGATURE_RE = /^(?:spark_outline|features|schedule|settings_alt|more_horiz|imagesmode|photo_library|event_available|calendar_today)$/;

function findIconElement(el: Element | null | undefined): HTMLElement | SVGElement | null {
  if (!el) return null;
  const direct = el.querySelector<HTMLElement>(ICON_SEL);
  if (direct) return direct;
  for (const hidden of Array.from(el.querySelectorAll<HTMLElement>("[aria-hidden='true']"))) {
    if (hidden.tagName.toLowerCase() === "svg") return hidden;
    const txt = hidden.textContent?.trim() || "";
    if (LIGATURE_RE.test(txt)) return hidden;
  }
  const svg = el.querySelector<SVGElement>("svg");
  if (svg) return svg;
  return null;
}

function readIconName(el: Element | null | undefined): string {
  const ic = el?.querySelector(ICON_SEL);
  if (ic) {
    return (
      ic.getAttribute("fonticon") ||
      ic.getAttribute("data-mat-icon-name") ||
      ic.textContent?.trim() ||
      ""
    );
  }
  if (el) {
    for (const hidden of Array.from(el.querySelectorAll("[aria-hidden='true']"))) {
      if (hidden.tagName.toLowerCase() === "svg") continue;
      const txt = hidden.textContent?.trim() || "";
      if (LIGATURE_RE.test(txt)) return txt;
    }
  }
  return "";
}

function extractCleanLabel(root: HTMLElement): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      const t = (node.nodeValue || "").replace(/\s+/g, " ").trim();
      if (t) parts.push(t);
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (tag === "svg" || el.matches?.(ICON_SEL)) return;
    if (el.getAttribute("aria-hidden") === "true") return;
    for (const child of Array.from(el.childNodes)) walk(child);
  };
  walk(root);
  if (parts.length > 1 && KNOWN_LEADING_LIGATURE_RE.test(parts[0])) {
    parts.shift();
  }
  if (parts.length > 1 && /^(?:new|全新|新)$/i.test(parts[parts.length - 1])) {
    parts.pop();
  }
  return parts.join(" ").trim();
}

function readLabel(item: HTMLElement, trigger: HTMLElement): string {
  const titleEl = item.querySelector<HTMLElement>(".title-text, .label");
  const fromTitle = titleEl?.textContent?.replace(/\s+/g, " ").trim();
  if (fromTitle) return fromTitle;
  const fromAria = trigger.getAttribute("aria-label")?.trim() || item.getAttribute("title")?.trim();
  if (fromAria) return fromAria;
  const fromClean = extractCleanLabel(trigger) || extractCleanLabel(item);
  if (fromClean) return fromClean;
  return (item.textContent || "").replace(/\s+/g, " ").trim();
}

function normalizePath(href: string | null | undefined): string {
  return normalizeSidebarPath(href);
}

/**
 * Walk upward from an Island UI shortcut `<a>` to its exclusive per-item `<div>`/`<li>` wrapper
 * inside `nav` so hiding it leaves no blank gap, while never hiding a shared parent container
 * that holds other shortcut links or the More button.
 */
export function resolveIslandHideTarget(link: HTMLElement, nav: HTMLElement): HTMLElement {
  let target: HTMLElement = link;
  let parent = target.parentElement;
  while (parent && parent !== nav && nav.contains(parent)) {
    const tag = parent.tagName.toLowerCase();
    if (tag !== "div" && tag !== "li") break;
    const hasOtherLink = Array.from(parent.querySelectorAll("a[href]")).some((a) => a !== link);
    const hasOtherButton = Array.from(parent.querySelectorAll("button")).some((b) => !link.contains(b));
    if (hasOtherLink || hasOtherButton) break;
    target = parent;
    parent = target.parentElement;
  }
  return target;
}

const RECENT_CHATS_NAV_RE = /^(?:recent\s+chats?|最近对话|最近對話|近期对话|近期對話)$/i;
const NOTEBOOKS_NAV_RE = /^(?:notebooks?|笔记本|筆記本)$/i;
const CONVERSATION_ROW_SEL = "[data-test-id='conversation'], [data-testid='conversation']";

export function findIslandMoreButton(root: ParentNode): HTMLElement | null {
  for (const btn of Array.from(root.querySelectorAll<HTMLElement>("button[aria-haspopup='menu']"))) {
    if (btn.closest?.(CONVERSATION_ROW_SEL)) continue;
    if (
      isIslandMoreButtonProbe({
        testId: btn.getAttribute("data-test-id") || btn.getAttribute("data-testid"),
        ariaHasPopup: btn.getAttribute("aria-haspopup"),
        ariaLabel: btn.getAttribute("aria-label"),
        icon: readIconName(btn),
        text: extractCleanLabel(btn) || btn.textContent,
      })
    ) {
      return btn;
    }
  }
  return null;
}

/**
 * Return all Island UI shortcut `<nav>` containers (e.g. primary actions nav holding `Agent` / `New chat`
 * AND secondary actions nav holding `Library` / `Scheduled` / `Customize` / `More`), excluding the
 * outer wrapper `<nav>`, recent-chats `<nav>`, and notebooks `<nav>`.
 */
export function findIslandShortcutNavs(islandRoot: ParentNode): HTMLElement[] {
  const navs: HTMLElement[] = [];
  for (const nav of Array.from(islandRoot.querySelectorAll<HTMLElement>("nav"))) {
    const navAria = (nav.getAttribute("aria-label") || "").trim();
    if (RECENT_CHATS_NAV_RE.test(navAria) || NOTEBOOKS_NAV_RE.test(navAria)) continue;
    if (nav.querySelector(CONVERSATION_ROW_SEL)) continue;
    // Skip outer container <nav> that wraps child <nav> sections.
    if (Array.from(nav.querySelectorAll("nav")).some((child) => child !== nav)) continue;
    const hasMore = !!findIslandMoreButton(nav);
    let hasShortcutOrNewChat = false;
    for (const a of Array.from(nav.querySelectorAll<HTMLElement>("a[href]"))) {
      const probe = {
        testId: a.getAttribute("data-test-id") || a.getAttribute("data-testid"),
        href: a.getAttribute("href"),
        icon: readIconName(a),
        label: readLabel(a, a),
      };
      if (classifySidebarNavItem(probe) || isNewChatSidebarItem(probe)) {
        hasShortcutOrNewChat = true;
        break;
      }
    }
    if (hasShortcutOrNewChat || hasMore || /主要動作選單|主要操作菜单|其他動作選單|其他操作菜单|primary|secondary/i.test(navAria)) {
      navs.push(nav);
    }
  }
  return navs;
}

export function findIslandShortcutNav(islandRoot: ParentNode): HTMLElement | null {
  const all = findIslandShortcutNavs(islandRoot);
  if (!all.length) return null;
  const withMore = all.find((nav) => !!findIslandMoreButton(nav));
  return withMore ?? all[0];
}

export function findIslandSectionToggle(root: ParentNode, key: string): HTMLElement | null {
  const island =
    (root as Element).matches?.(ISLAND_SIDENAV_SEL)
      ? (root as ParentNode)
      : root.querySelector(ISLAND_SIDENAV_SEL);
  if (!island) return null;
  for (const btn of Array.from(island.querySelectorAll<HTMLElement>("button[aria-expanded]"))) {
    if (btn.closest?.(CONVERSATION_ROW_SEL)) continue;
    const iconName = readIconName(btn);
    const hasArrowIcon =
      !!btn.querySelector("svg") ||
      !!btn.nextElementSibling?.matches?.(`${ICON_SEL}, svg`) ||
      /keyboard_arrow_down|keyboard_arrow_right|chevron_right|expand_more|expand_less/i.test(iconName);
    if (
      isIslandSectionToggleProbe(key, {
        testId: btn.getAttribute("data-test-id") || btn.getAttribute("data-testid"),
        ariaExpanded: btn.getAttribute("aria-expanded"),
        ariaLabel: btn.getAttribute("aria-label"),
        icon: iconName,
        text: extractCleanLabel(btn) || btn.textContent,
        hasArrowIcon,
      })
    ) {
      return btn;
    }
  }
  return null;
}

function replaceMenuItemLabel(clone: HTMLElement, iconEl: Element | null, label: string) {
  const labelEl = clone.querySelector<HTMLElement>(".label, .title-text");
  if (labelEl) {
    labelEl.textContent = label;
    return;
  }
  let replaced = false;
  const walk = (node: Node) => {
    if (iconEl && (node === iconEl || iconEl.contains(node))) return;
    if (node.nodeType === 3) {
      if ((node.nodeValue || "").trim()) {
        if (!replaced) {
          node.nodeValue = label;
          replaced = true;
        } else {
          node.nodeValue = "";
        }
      }
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (el.tagName.toLowerCase() === "svg" || el.matches?.(ICON_SEL)) return;
    for (const child of Array.from(el.childNodes)) walk(child);
  };
  walk(clone);
  if (!replaced) {
    const span = clone.ownerDocument.createElement("span");
    span.textContent = label;
    clone.append(span);
  }
}

export function buildIslandMenuItem(
  template: HTMLElement,
  entry: FoldedSidebarEntry,
  onNavigate?: (href: string) => void,
): HTMLElement {
  const clone = template.cloneNode(true) as HTMLElement;
  clone.removeAttribute(HIDE_MORE_ATTR);
  clone.removeAttribute(FOLD_ATTR);
  clone.removeAttribute("jslog");
  clone.removeAttribute("id");
  clone.removeAttribute("data-active");
  clone.removeAttribute("data-highlighted");
  clone.removeAttribute("data-ve-uid");
  clone.removeAttribute("aria-current");
  clone.removeAttribute("aria-selected");
  clone.removeAttribute("data-selected");
  clone.setAttribute("tabindex", "-1");
  clone.setAttribute(INJECT_ATTR, entry.key);
  const staleClasses = [
    "active",
    "selected",
    "is-active",
    "router-link-active",
    "mdc-list-item--selected",
    "mdc-list-item--activated",
    "mat-mdc-list-item-active",
  ];
  clone.classList.remove(...staleClasses);
  clone.style.removeProperty("background");
  clone.style.removeProperty("background-color");

  const link = clone.tagName.toLowerCase() === "a" ? (clone as HTMLAnchorElement) : clone.querySelector<HTMLAnchorElement>("a");
  if (link) {
    if (entry.href) {
      link.setAttribute("href", entry.href);
      if (!/^https?:\/\//i.test(entry.href)) {
        link.removeAttribute("target");
        link.removeAttribute("rel");
      }
    } else {
      link.removeAttribute("href");
      link.removeAttribute("target");
      link.removeAttribute("rel");
    }
  }

  let tplIcon = findIconElement(clone);
  const srcIcon = findIconElement(entry.triggerEl);
  if (tplIcon) {
    const tplTag = tplIcon.tagName.toLowerCase();
    if (tplTag === "mat-icon" && entry.icon) {
      tplIcon.setAttribute("fonticon", entry.icon);
      tplIcon.setAttribute("data-mat-icon-name", entry.icon);
      tplIcon.setAttribute("data-mat-icon-type", "font");
      tplIcon.setAttribute("data-mat-icon-namespace", "lumi-symbols");
      tplIcon.classList.add("lumi-symbols", "mat-ligature-font");
      tplIcon.textContent = "";
    } else if (tplTag !== "svg" && entry.icon) {
      if (tplIcon.hasAttribute("fonticon")) tplIcon.setAttribute("fonticon", entry.icon);
      if (tplIcon.hasAttribute("data-mat-icon-name")) tplIcon.setAttribute("data-mat-icon-name", entry.icon);
      tplIcon.textContent = entry.icon;
    } else if (srcIcon) {
      const clonedSrc = srcIcon.cloneNode(true) as HTMLElement | SVGElement;
      const tplClass = tplIcon.getAttribute("class");
      if (tplClass && !clonedSrc.getAttribute("class")) clonedSrc.setAttribute("class", tplClass);
      tplIcon.replaceWith(clonedSrc);
      tplIcon = clonedSrc;
    }
  }

  replaceMenuItemLabel(clone, tplIcon, entry.label);
  if (clone.hasAttribute("aria-label")) clone.setAttribute("aria-label", entry.label);

  const activate = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    const doc = clone.ownerDocument;
    doc.querySelector<HTMLElement>(".cdk-overlay-backdrop")?.click();
    const menuEl = clone.closest?.("[role='menu']");
    const esc = () => new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true });
    if (menuEl) menuEl.dispatchEvent(esc());
    doc.dispatchEvent(esc());
    if (entry.triggerEl.isConnected) {
      entry.triggerEl.click();
    } else if (entry.href && onNavigate) {
      onNavigate(entry.href);
    }
  };
  clone.addEventListener("pointerenter", () => {
    clone.classList.add("active");
    clone.setAttribute("data-active", "true");
    clone.setAttribute("data-highlighted", "");
  });
  clone.addEventListener("pointerleave", () => {
    clone.classList.remove("active");
    clone.removeAttribute("data-active");
    clone.removeAttribute("data-highlighted");
  });
  clone.addEventListener("click", activate);
  return clone;
}

export function isSidebarContentReady(root: ParentNode): boolean {
  const island = root.querySelector(ISLAND_SIDENAV_SEL);
  if (island) {
    return !!island.querySelector("nav, a[href], button[aria-haspopup='menu'], button[aria-expanded], [data-test-id='conversation']");
  }
  if (root.querySelector("side-navigation-content .loading-content-spinner-container.is-loading")) return false;
  const container = root.querySelector("side-navigation-content .sidenav-with-history-container");
  if (!container) return true;
  if (container.classList.contains("content-loaded")) return true;
  return !!container.querySelector("expandable-section, gem-nav-list-item[data-test-id='conversation']");
}

export default definePlugin({
  id: "betterSidebar",
  name: "BetterSidebar",
  description: "Side panel tweaks: hover header actions, bulk delete, section states, and folding shortcuts into More.",
  tags: ["Navigation", "Chats"],
  icon: I.sidebar,
  enabledByDefault: true,
  updated: "2026-12-14",
  dependencies: ["gemini", "ui"],
  settings: {
    titleRowHover: { type: "boolean", label: "Header actions on hover", description: "Show section header buttons (filter, add) only when hovering that section.", default: true },
    chatsPlus: { type: "boolean", label: "New chat plus", description: "Add a + to the chats header that starts a new chat.", default: true },
    notebooksDefaultCollapsed: { type: "boolean", label: "Collapse Notebooks", description: "Start with the Notebooks section collapsed on page load.", default: true },
    chatsDefaultExpanded: { type: "boolean", label: "Expand chats", description: "Start with the chats section expanded on page load.", default: false },
    clickToToggle: { type: "boolean", label: "Click to toggle", description: "Click empty space in the side panel to collapse or expand it.", default: false },
    batchSelect: { type: "boolean", label: "Bulk delete", description: "Checkboxes on chats for selecting several and deleting them together. Ctrl/⌘-click a chat to select it.", default: true },
    hideNewChat: { type: "boolean", label: "Hide New chat", description: "Hide the New chat button from the sidebar.", default: false },
    foldShortcuts: { type: "boolean", label: "Fold shortcuts into More", description: "Move selected sidebar shortcuts (Agent, Daily brief, Library, Images, Scheduled, Customize) into the More popup menu.", default: false },
    agent: { type: "boolean", label: "Move Agent into More", description: "Hide Agent from the sidebar and show it in the More popup when folding is enabled.", default: true },
    dailyBrief: { type: "boolean", label: "Move Daily brief into More", description: "Hide Daily brief from the sidebar and show it in the More popup when folding is enabled.", default: true },
    library: { type: "boolean", label: "Move Library into More", description: "Hide Library from the sidebar and show it in the More popup when folding is enabled.", default: true },
    images: { type: "boolean", label: "Move Images into More", description: "Hide Images from the sidebar and show it in the More popup when folding is enabled.", default: true },
    scheduled: { type: "boolean", label: "Move Scheduled into More", description: "Hide Scheduled from the sidebar and show it in the More popup when folding is enabled.", default: true },
    customize: { type: "boolean", label: "Move Customize into More", description: "Hide Customize from the sidebar and show it in the More popup when folding is enabled.", default: false },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const ui = ctx.use<UiApi>("ui");
    const s = ctx.settings;

    ctx.css(`
      ${
        s.titleRowHover
          ? `@media (min-width: 48rem) {
        ${gemini.SEL.sidenav} .expandable-section-header-actions,
        :is([data-sidenav-island-root], [data-test-id="side-nav"], [data-testid="side-nav"], bard-sidenav) [${SB_PLUS_HOST_ATTR}="1"] { opacity: 0; transition: opacity .15s; pointer-events: none; }
        ${gemini.SEL.sidenav} expandable-section:is(:hover, :focus-within) .expandable-section-header-actions,
        ${gemini.SEL.sidenav} .expandable-section-header-actions[${SB_ACTIONS_OPEN_ATTR}="1"],
        :is([data-sidenav-island-root], [data-test-id="side-nav"], [data-testid="side-nav"], bard-sidenav) [${SB_PLUS_SECTION_ATTR}="1"]:is(:hover, :focus-within) [${SB_PLUS_HOST_ATTR}="1"],
        :is([data-sidenav-island-root], [data-test-id="side-nav"], [data-testid="side-nav"], bard-sidenav) [${SB_PLUS_HOST_ATTR}="1"]:is(:hover, :focus-within, [${SB_ACTIONS_OPEN_ATTR}="1"]) { opacity: 1; pointer-events: auto; }
      }
      @media (prefers-reduced-motion: reduce) { ${gemini.SEL.sidenav} .expandable-section-header-actions, :is([data-sidenav-island-root], [data-test-id="side-nav"], [data-testid="side-nav"], bard-sidenav) [${SB_PLUS_HOST_ATTR}="1"] { transition: none; } }`
          : ""
      }
      .ggpp-sb-plus { all: unset; pointer-events: inherit; display: inline-grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; cursor: pointer; color: inherit; }
      .ggpp-sb-plus > * { pointer-events: none; }
      .ggpp-sb-plus:hover { background: rgb(127 127 127 / 16%); }
      .ggpp-sb-check {
        position: absolute; left: 4px; top: 50%; transform: translateY(-50%); z-index: 2; width: 16px; height: 16px; margin: 0;
        accent-color: var(--ggpp-accent); cursor: pointer; opacity: 0; pointer-events: none;
      }
      ${gemini.SEL.conversationRow} { position: relative; }
      ${gemini.SEL.conversationRow}:not([data-ggpp-cls-editing="1"]):not([${SB_EDITING_ATTR}="1"]):hover .ggpp-sb-check, .ggpp-sb-check:checked, .ggpp-sb-selecting .ggpp-sb-check, [data-ggpp-sb-selecting="1"] .ggpp-sb-check { opacity: 1; pointer-events: auto; }
      ${gemini.SEL.conversationRow}:is(.ggpp-sb-selected, [data-ggpp-sb-selected="1"]) > a { background: color-mix(in srgb, var(--ggpp-accent) 14%, transparent) !important; }
      .ggpp-sb-bar {
        display: flex; align-items: center; gap: 6px; margin: 4px 8px; padding: 6px 6px 6px 12px; border-radius: 18px;
        background: var(--ggpp-surface-2); color: var(--ggpp-fg); font: 500 12px/16px var(--ggpp-font);
      }
      .ggpp-sb-bar span { flex: 1; }
      .ggpp-sb-bar .ggpp-btn { height: 28px; padding: 0 12px; font-size: 12px; }
      :is([data-ggpp-sidenav-collapsed="1"], [data-collapsed="true"]) .ggpp-sb-check,
      :is([data-ggpp-sidenav-collapsed="1"], [data-collapsed="true"]) .ggpp-sb-bar,
      :is([data-ggpp-sidenav-collapsed="1"], [data-collapsed="true"]) .ggpp-sb-plus { display: none !important; }
      ${gemini.SEL.sidenav} [${FOLD_ATTR}="1"],
      ${gemini.SEL.sidenav} [${FOLD_WRAP_ATTR}="1"],
      gem-nav-list-item[${FOLD_ATTR}="1"] { display: none !important; }
      @keyframes ggpp-bs-reveal-fallback { to { opacity: 1; } }
      .cdk-overlay-popover gem-menu:has(> gem-menu-item.overflow-menu-item):not([data-ggpp-bs-ready="1"])${
        s.foldShortcuts
          ? `,
      :is([data-base-ui-portal], [data-floating-ui-portal]) [role="menu"]:has(> a[href="/labs"], > a[href^="/labs?"]):not([data-ggpp-bs-ready="1"])`
          : ""
      } {
        opacity: 0;
        animation: ggpp-bs-reveal-fallback 0s 120ms forwards;
      }
      :is(gem-menu-item, [role="menuitem"])[${HIDE_MORE_ATTR}="1"] { display: none !important; }
      gem-menu-item[${INJECT_ATTR}],
      gem-menu-item[${INJECT_ATTR}] > a,
      gem-menu-item[${INJECT_ATTR}] > button,
      gem-menu-item[${INJECT_ATTR}] gem-menu-item-content {
        background: transparent !important;
        background-color: transparent !important;
        box-shadow: none !important;
      }
      gem-menu-item[${INJECT_ATTR}]:is(:hover, .active, [data-active="true"]),
      gem-menu-item[${INJECT_ATTR}]:is(:hover, .active, [data-active="true"]) gem-menu-item-content,
      [role="menu"] [${INJECT_ATTR}]:is(:hover, .active, [data-active="true"], [data-highlighted]) {
        background-color: color-mix(in srgb, var(--gem-sys-color--on-surface, currentColor) 8%, transparent) !important;
      }
    `);

    // ---------- default section states ----------
    const once = (key: string, want: boolean) => {
      const end = Date.now() + 10_000;
      const tick = () => {
        const btn =
          gemini.q(`${SECTION(key)} [data-test-id='expandable-section-toggle']`) ??
          findIslandSectionToggle(document, key);
        if (btn) {
          if ((btn.getAttribute("aria-expanded") === "true") !== want) btn.click();
          return;
        }
        if (Date.now() < end) ctx.setTimeout(tick, 300);
      };
      tick();
    };
    if (s.notebooksDefaultCollapsed) once("notebooks", false);
    if (s.chatsDefaultExpanded) once("chats", true);

    if (s.titleRowHover) {
      const syncActionsOpen = (el: HTMLElement) => {
        const open = !!el.querySelector("[aria-expanded='true']");
        if (open) {
          if (el.getAttribute(SB_ACTIONS_OPEN_ATTR) !== "1") el.setAttribute(SB_ACTIONS_OPEN_ATTR, "1");
        } else if (el.hasAttribute(SB_ACTIONS_OPEN_ATTR)) {
          el.removeAttribute(SB_ACTIONS_OPEN_ATTR);
        }
      };
      ctx.cleanup(
        gemini.watch(`${gemini.SEL.sidenav} .expandable-section-header-actions`, (actions) => {
          syncActionsOpen(actions);
          const mo = new MutationObserver(() => syncActionsOpen(actions));
          mo.observe(actions, { attributes: true, attributeFilter: ["aria-expanded"], childList: true, subtree: true });
          return () => {
            mo.disconnect();
            actions.removeAttribute(SB_ACTIONS_OPEN_ATTR);
          };
        }),
      );
    }

    // ---------- chats plus ----------
    if (s.chatsPlus) {
      const syncPlusHostState = (host: HTMLElement) => {
        const tag = host.tagName;
        const isDivOrSpan = tag === "DIV" || tag === "SPAN";
        const hasPlus = isDivOrSpan && !!host.querySelector(":scope > .ggpp-sb-plus");
        const hasSectionToggle = !!host.querySelector(":scope > button[aria-controls]");
        const activeHost = hasPlus && !hasSectionToggle;
        if (activeHost) {
          if (host.getAttribute(SB_PLUS_HOST_ATTR) !== "1") host.setAttribute(SB_PLUS_HOST_ATTR, "1");
          const sec = host.parentElement;
          if (sec && (sec.tagName === "DIV" || sec.tagName === "SECTION")) {
            if (sec.getAttribute(SB_PLUS_SECTION_ATTR) !== "1") sec.setAttribute(SB_PLUS_SECTION_ATTR, "1");
          }
          const open = !!host.querySelector("[aria-expanded='true']");
          if (open) {
            if (host.getAttribute(SB_ACTIONS_OPEN_ATTR) !== "1") host.setAttribute(SB_ACTIONS_OPEN_ATTR, "1");
          } else if (host.hasAttribute(SB_ACTIONS_OPEN_ATTR)) {
            host.removeAttribute(SB_ACTIONS_OPEN_ATTR);
          }
        } else {
          if (host.hasAttribute(SB_PLUS_HOST_ATTR)) host.removeAttribute(SB_PLUS_HOST_ATTR);
          if (host.hasAttribute(SB_ACTIONS_OPEN_ATTR)) host.removeAttribute(SB_ACTIONS_OPEN_ATTR);
          const sec = host.parentElement;
          if (sec?.hasAttribute(SB_PLUS_SECTION_ATTR) && !sec.querySelector(`:scope > [${SB_PLUS_HOST_ATTR}="1"]`)) {
            sec.removeAttribute(SB_PLUS_SECTION_ATTR);
          }
        }
      };
      const makeChatsPlusBtn = () =>
        h(
          "button",
          {
            class: "ggpp-sb-plus",
            type: "button",
            "data-ggpp-tooltip": "New chat",
            "data-ggpp-tooltip-pos": "above",
            "aria-label": "New chat",
            onclick: (e: Event) => {
              e.stopPropagation();
              gemini.navigate(gemini.newChatUrl());
            },
          },
          icon(I.plus, 16),
        );
      ctx.cleanup(
        gemini.watch(`${SECTION("chats")} .expandable-section-header-actions`, (actions) => {
          if (actions.querySelector(".ggpp-sb-plus")) return;
          const btn = makeChatsPlusBtn();
          actions.prepend(btn);
          return () => btn.remove();
        }),
      );
      // Island UI chats header: mount '+' next to the Filter button (filter_alt) in [data-sidenav-island-root].
      const ISLAND_FILTER_BTN_SEL = [
        "[data-sidenav-island-root] button[aria-label='Filter' i]",
        "[data-sidenav-island-root] button[aria-label*='Filter' i]",
        "[data-sidenav-island-root] button[aria-label*='篩選']",
        "[data-sidenav-island-root] button[aria-label*='筛选']",
        "[data-test-id='side-nav'] button[aria-label='Filter' i]",
        "[data-test-id='side-nav'] button[aria-label*='Filter' i]",
        "[data-test-id='side-nav'] button[aria-label*='篩選']",
        "[data-test-id='side-nav'] button[aria-label*='筛选']",
      ].join(", ");
      ctx.cleanup(
        gemini.watch(ISLAND_FILTER_BTN_SEL, (filterBtn) => {
          let anchor: HTMLElement = filterBtn;
          while (
            anchor.parentElement &&
            anchor.parentElement.tagName === "SPAN" &&
            anchor.parentElement.children.length === 1
          ) {
            anchor = anchor.parentElement;
          }
          const host = anchor.parentElement;
          if (!host || host.querySelector(":scope > .ggpp-sb-plus")) return;
          const btn = makeChatsPlusBtn();
          anchor.before(btn);
          syncPlusHostState(host);
          const hostMo = new MutationObserver(() => syncPlusHostState(host));
          hostMo.observe(host, { attributes: true, attributeFilter: ["aria-expanded", "aria-controls"], childList: true, subtree: true });
          return () => {
            hostMo.disconnect();
            btn.remove();
            syncPlusHostState(host);
          };
        }),
      );
    }

    // ---------- click empty space to toggle ----------
    if (s.clickToToggle) {
      document.addEventListener(
        "click",
        (e) => {
          const t = eventElement(e.target);
          const nav = t?.closest?.(gemini.SEL.sidenav);
          if (!nav || t?.closest(`a, button, input, textarea, [role='button'], [role='menuitem'], ${gemini.SEL.accountFooter}, .ggpp-sb-bar`)) return;
          if (getSelection()?.toString()) return;
          gemini.toggleSidenav();
        },
        { signal: ctx.signal },
      );
    }

    // ---------- hide New chat & fold shortcuts into More ----------
    if (s.hideNewChat || s.foldShortcuts) {
      const folded = new Map<SidebarFoldKey, FoldedSidebarEntry>();
      let customizeHref: string | null = null;
      let customizeIcon = "settings_alt";
      let customizeLabel = "Customize";
      let mutatingSidebar = false;
      let mutatingMenu = false;

      const isKeyEnabled = (key: SidebarFoldKey): boolean => !!ctx.settings.foldShortcuts && !!ctx.settings[key];

      function buildPromotedSidebarItem(template: HTMLElement, href: string): HTMLElement {
        const clone = template.cloneNode(true) as HTMLElement;
        clone.classList.remove("ng-star-inserted");
        clone.style.display = "block";
        clone.removeAttribute("data-test-id");
        clone.removeAttribute(FOLD_ATTR);
        clone.removeAttribute(HIDE_MORE_ATTR);
        clone.removeAttribute("jslog");
        clone.removeAttribute("id");
        clone.setAttribute(PROMOTE_ATTR, "customize");

        const trigger = clone.querySelector<HTMLElement>("a, button");
        if (trigger) {
          trigger.removeAttribute("jslog");
          trigger.removeAttribute("aria-expanded");
          trigger.removeAttribute("aria-haspopup");
          trigger.setAttribute("aria-label", customizeLabel);
          if (trigger.tagName === "A") trigger.setAttribute("href", href);
        }
        const matIcon = clone.querySelector<HTMLElement>("mat-icon, .lumi-symbols, .google-symbols");
        if (matIcon) {
          matIcon.setAttribute("fonticon", customizeIcon);
          matIcon.setAttribute("data-mat-icon-name", customizeIcon);
          matIcon.setAttribute("data-mat-icon-type", "font");
          matIcon.setAttribute("data-mat-icon-namespace", "lumi-symbols");
          matIcon.classList.add("lumi-symbols", "mat-ligature-font");
          matIcon.textContent = "";
        }
        const titleEl = clone.querySelector<HTMLElement>(".title-text, .label");
        if (titleEl) titleEl.textContent = customizeLabel;

        const onClick = (e: Event) => {
          e.preventDefault();
          e.stopPropagation();
          gemini.navigate(href);
        };
        (trigger ?? clone).addEventListener("click", onClick);
        return clone;
      }

      const setFoldAttr = (el: HTMLElement, on: boolean) => {
        if (on) {
          if (el.getAttribute(FOLD_ATTR) !== "1") el.setAttribute(FOLD_ATTR, "1");
        } else if (el.hasAttribute(FOLD_ATTR)) {
          el.removeAttribute(FOLD_ATTR);
        }
        const p = el.parentElement;
        if (p && (p.tagName === "DIV" || p.tagName === "LI")) {
          if (on && p.children.length === 1) {
            if (p.getAttribute(FOLD_WRAP_ATTR) !== "1") p.setAttribute(FOLD_WRAP_ATTR, "1");
          } else if (p.hasAttribute(FOLD_WRAP_ATTR)) {
            p.removeAttribute(FOLD_WRAP_ATTR);
          }
        }
      };

      function syncSidebar() {
        folded.clear();
        const newChatTargets = new Set<HTMLElement>();
        let newChatListItem: HTMLElement | null = null;
        for (const el of document.querySelectorAll<HTMLElement>(`${gemini.SEL.sidenav} [data-test-id='new-chat-button'], bard-sidenav [data-test-id='new-chat-button']`)) {
          const host = el.closest<HTMLElement>("gem-nav-list-item, side-nav-action-button") ?? el;
          newChatTargets.add(host);
          if (!newChatListItem && host.tagName.toLowerCase() === "gem-nav-list-item") newChatListItem = host;
        }

        let hasNativeCustomize = false;
        const items = document.querySelectorAll<HTMLElement>(`side-navigation-content gem-nav-list-item:not([${PROMOTE_ATTR}])`);
        for (const item of items) {
          const trigger = item.querySelector<HTMLElement>("a, button");
          if (!trigger) continue;
          const href = trigger.getAttribute("href");
          const iconName = readIconName(item);
          const label = readLabel(item, trigger);
          const testId = item.getAttribute("data-test-id") || trigger.getAttribute("data-test-id");
          if (isNewChatSidebarItem({ testId, href, icon: iconName, label })) {
            newChatTargets.add(item);
            if (!newChatListItem) newChatListItem = item;
            continue;
          }
          const key = classifySidebarNavItem({
            testId,
            href,
            icon: iconName,
            label,
          });
          if (!key) continue;
          if (key === "customize") {
            hasNativeCustomize = true;
            if (href) customizeHref = href;
            if (iconName) customizeIcon = iconName;
            if (label) customizeLabel = label;
          }
          if (isKeyEnabled(key)) {
            setFoldAttr(item, true);
            const prev = folded.get(key);
            if (!prev || (!prev.label && label) || (label && item.querySelector(".title-text"))) {
              folded.set(key, { key, label: label || prev?.label || key, icon: iconName || prev?.icon || "", href: href || prev?.href || null, itemEl: item, triggerEl: trigger });
            }
          } else if (item.hasAttribute(FOLD_ATTR)) {
            setFoldAttr(item, false);
          }
        }

        for (const islandRoot of Array.from(document.querySelectorAll<HTMLElement>(ISLAND_SIDENAV_SEL))) {
          const shortcutNavs = findIslandShortcutNavs(islandRoot);
          for (const shortcutNav of shortcutNavs) {
            for (const link of Array.from(shortcutNav.querySelectorAll<HTMLElement>("a[href]"))) {
              const href = link.getAttribute("href");
              const iconName = readIconName(link);
              const label = readLabel(link, link);
              const testId = link.getAttribute("data-test-id") || link.getAttribute("data-testid");
              const hideTarget = resolveIslandHideTarget(link, shortcutNav);
              if (isNewChatSidebarItem({ testId, href, icon: iconName, label })) {
                newChatTargets.add(hideTarget);
                if (hideTarget !== link && newChatTargets.has(link)) {
                  newChatTargets.delete(link);
                  if (link.hasAttribute(FOLD_ATTR)) setFoldAttr(link, false);
                }
                continue;
              }
              const key = classifySidebarNavItem({
                testId,
                href,
                icon: iconName,
                label,
              });
              if (!key) continue;
              if (key === "customize") {
                hasNativeCustomize = true;
                if (href) customizeHref = href;
                if (iconName) customizeIcon = iconName;
                if (label) customizeLabel = label;
              }
              if (isKeyEnabled(key)) {
                setFoldAttr(hideTarget, true);
                if (hideTarget !== link && link.hasAttribute(FOLD_ATTR)) setFoldAttr(link, false);
                const prev = folded.get(key);
                if (!prev || (!prev.label && label)) {
                  folded.set(key, {
                    key,
                    label: label || prev?.label || key,
                    icon: iconName || prev?.icon || "",
                    href: href || prev?.href || null,
                    itemEl: hideTarget,
                    triggerEl: link,
                  });
                }
              } else {
                if (hideTarget.hasAttribute(FOLD_ATTR)) setFoldAttr(hideTarget, false);
                if (link.hasAttribute(FOLD_ATTR)) setFoldAttr(link, false);
              }
            }
          }
        }

        for (const target of newChatTargets) {
          if (ctx.settings.hideNewChat) {
            setFoldAttr(target, true);
          } else if (target.hasAttribute(FOLD_ATTR)) {
            setFoldAttr(target, false);
          }
        }
        for (const wrap of document.querySelectorAll<HTMLElement>(`[${FOLD_WRAP_ATTR}]`)) {
          if (wrap.children.length !== 1 || wrap.firstElementChild?.getAttribute(FOLD_ATTR) !== "1") {
            wrap.removeAttribute(FOLD_WRAP_ATTR);
          }
        }

        const existingPromoted = document.querySelector<HTMLElement>(`gem-nav-list-item[${PROMOTE_ATTR}="customize"]`);
        const wantPromotedCustomize = !!ctx.settings.foldShortcuts && !isKeyEnabled("customize") && !hasNativeCustomize;
        if (wantPromotedCustomize) {
          // Defer inserting a sibling into Angular's *ngIf container until sidebar hydration completes.
          if (isSidebarContentReady(document)) {
            const overflowItem = document.querySelector<HTMLElement>(OVERFLOW_ITEM_SEL);
            if (overflowItem && !existingPromoted) {
              const template = newChatListItem ?? overflowItem;
              const fallbackHref = customizeHref ?? `${gemini.newChatUrl().replace(/\/app\/?$/, "")}/customize`;
              mutatingSidebar = true;
              try {
                overflowItem.before(buildPromotedSidebarItem(template, fallbackHref));
              } finally {
                mutatingSidebar = false;
              }
            }
          }
        } else if (existingPromoted) {
          mutatingSidebar = true;
          try {
            existingPromoted.remove();
          } finally {
            mutatingSidebar = false;
          }
        }
      }

      function buildMenuItem(template: HTMLElement, entry: FoldedSidebarEntry): HTMLElement {
        const clone = template.cloneNode(true) as HTMLElement;
        clone.removeAttribute(HIDE_MORE_ATTR);
        clone.removeAttribute(FOLD_ATTR);
        clone.removeAttribute("jslog");
        clone.removeAttribute("id");
        clone.removeAttribute("data-active");
        clone.removeAttribute("aria-current");
        clone.removeAttribute("aria-selected");
        clone.removeAttribute("data-selected");
        clone.setAttribute("value", entry.key);
        clone.setAttribute("tabindex", "-1");
        clone.setAttribute(INJECT_ATTR, entry.key);
        const staleClasses = [
          "active",
          "selected",
          "is-active",
          "router-link-active",
          "mdc-list-item--selected",
          "mdc-list-item--activated",
          "mat-mdc-list-item-active",
        ];
        clone.classList.remove(...staleClasses);
        clone.style.removeProperty("background");
        clone.style.removeProperty("background-color");
        for (const el of clone.querySelectorAll<HTMLElement>("a, button, gem-menu-item-content")) {
          el.classList.remove(...staleClasses);
          el.removeAttribute("aria-current");
          el.removeAttribute("aria-selected");
          el.removeAttribute("data-active");
          el.removeAttribute("data-selected");
          el.style.removeProperty("background");
          el.style.removeProperty("background-color");
        }

        const matIcon = clone.querySelector<HTMLElement>("mat-icon");
        if (matIcon && entry.icon) {
          matIcon.setAttribute("fonticon", entry.icon);
          matIcon.setAttribute("data-mat-icon-name", entry.icon);
          matIcon.setAttribute("data-mat-icon-type", "font");
          matIcon.setAttribute("data-mat-icon-namespace", "lumi-symbols");
          matIcon.classList.add("lumi-symbols", "mat-ligature-font");
          matIcon.textContent = "";
        }

        const labelEl = clone.querySelector<HTMLElement>(".label");
        if (labelEl) labelEl.textContent = ` ${entry.label} `;

        const link = clone.querySelector<HTMLAnchorElement>("a");
        if (link) {
          if (entry.href) link.setAttribute("href", entry.href);
          else link.removeAttribute("href");
        }

        const activate = (e: Event) => {
          e.preventDefault();
          e.stopPropagation();
          document.querySelector<HTMLElement>(".cdk-overlay-backdrop")?.click();
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          entry.triggerEl.click();
        };
        clone.addEventListener("pointerenter", () => {
          clone.classList.add("active");
          clone.setAttribute("data-active", "true");
          clone.querySelector("gem-menu-item-content")?.classList.add("active");
        });
        clone.addEventListener("pointerleave", () => {
          clone.classList.remove("active");
          clone.removeAttribute("data-active");
          clone.querySelector("gem-menu-item-content")?.classList.remove("active");
        });
        clone.addEventListener("click", activate);
        return clone;
      }

      function syncIslandMenu(menu: HTMLElement) {
        const nativeItems = [...menu.querySelectorAll<HTMLElement>(`[role="menuitem"]:not([${INJECT_ATTR}])`)];
        if (!nativeItems.length) return;

        const islandRoot = document.querySelector<HTMLElement>(ISLAND_SIDENAV_SEL);
        const moreBtn = islandRoot ? findIslandMoreButton(islandRoot) : null;
        const moreButtonExpanded =
          !!moreBtn && (moreBtn.getAttribute("aria-expanded") === "true" || moreBtn.hasAttribute("data-popup-open"));
        const hasOverflowNavLink = nativeItems.some((el) => {
          const href = el.getAttribute("href") || el.querySelector("a")?.getAttribute("href");
          return isIslandOverflowPath(href);
        });
        const hasAnchorMenuItem = nativeItems.some((el) => el.tagName.toLowerCase() === "a" || !!el.querySelector("a[href]"));
        const isMore = isOverflowMoreMenu({
          hasOverflowMenuItem: false,
          moreButtonExpanded: moreButtonExpanded && hasAnchorMenuItem,
          hasOverflowNavLink,
        });
        if (!isMore) return;

        if (!ctx.settings.foldShortcuts) {
          mutatingMenu = true;
          try {
            for (const old of menu.querySelectorAll<HTMLElement>(`[${INJECT_ATTR}]`)) old.remove();
            for (const el of menu.querySelectorAll<HTMLElement>(`[${HIDE_MORE_ATTR}]`)) el.removeAttribute(HIDE_MORE_ATTR);
          } finally {
            mutatingMenu = false;
            menu.setAttribute("data-ggpp-bs-ready", "1");
          }
          return;
        }

        for (const nativeItem of nativeItems) {
          const linkHref = nativeItem.getAttribute("href") || nativeItem.querySelector("a")?.getAttribute("href");
          const nativeKey = classifySidebarNavItem({
            testId: nativeItem.getAttribute("data-test-id") || nativeItem.getAttribute("data-testid"),
            href: linkHref,
            icon: readIconName(nativeItem),
            label: readLabel(nativeItem, nativeItem),
          });
          if (nativeKey === "customize") {
            if (linkHref) customizeHref = linkHref;
            const ic = readIconName(nativeItem);
            if (ic) customizeIcon = ic;
            const lbl = readLabel(nativeItem, nativeItem);
            if (lbl) customizeLabel = lbl;
            if (!isKeyEnabled("customize")) nativeItem.setAttribute(HIDE_MORE_ATTR, "1");
            else nativeItem.removeAttribute(HIDE_MORE_ATTR);
          }
        }

        const template =
          nativeItems.find((el) => el.tagName.toLowerCase() === "a" && !el.hasAttribute(HIDE_MORE_ATTR)) ??
          nativeItems.find((el) => !el.hasAttribute(HIDE_MORE_ATTR)) ??
          nativeItems[0];
        if (!template) {
          menu.setAttribute("data-ggpp-bs-ready", "1");
          return;
        }

        const visibleNativeItems = nativeItems.filter((el) => !el.hasAttribute(HIDE_MORE_ATTR));
        const existingKeys = new Set(
          visibleNativeItems
            .map((el) =>
              classifySidebarNavItem({
                testId: el.getAttribute("data-test-id") || el.getAttribute("data-testid"),
                href: el.getAttribute("href") || el.querySelector("a")?.getAttribute("href"),
                icon: readIconName(el),
                label: readLabel(el, el),
              }),
            )
            .filter(Boolean),
        );
        const existingPaths = new Set(
          visibleNativeItems
            .map((el) => normalizePath(el.getAttribute("href") || el.querySelector("a")?.getAttribute("href")))
            .filter(Boolean),
        );
        const desired = [...folded.values()].filter((entry) => {
          if (existingKeys.has(entry.key)) return false;
          const entryPath = normalizePath(entry.href);
          if (entryPath && existingPaths.has(entryPath)) return false;
          return true;
        });

        const currentInjected = [...menu.querySelectorAll<HTMLElement>(`[${INJECT_ATTR}]`)];
        const currentKeys = currentInjected.map((el) => el.getAttribute(INJECT_ATTR) ?? "").join(",");
        const desiredKeys = desired.map((e) => e.key).join(",");
        if (currentKeys === desiredKeys) {
          menu.setAttribute("data-ggpp-bs-ready", "1");
          return;
        }

        mutatingMenu = true;
        try {
          for (const old of currentInjected) old.remove();
          const firstNative = nativeItems[0];
          for (const entry of desired) {
            firstNative.before(buildIslandMenuItem(template, entry, (href) => gemini.navigate(href)));
          }
        } finally {
          mutatingMenu = false;
          menu.setAttribute("data-ggpp-bs-ready", "1");
        }
      }

      function syncMenu(menu: HTMLElement) {
        if (mutatingMenu) return;
        if (menu.closest?.("#at-mentions-v2-panel, .at-mentions-v2-panel, .at-mentions-menu-redesign-panel, at-mentions-menu, at-mention-menu, mention-menu")) return;
        if (menu.tagName.toLowerCase() !== "gem-menu") {
          syncIslandMenu(menu);
          return;
        }
        const moreBtn = document.querySelector<HTMLElement>(OVERFLOW_BTN_SEL);
        const isMore = isOverflowMoreMenu({
          hasOverflowMenuItem: !!menu.querySelector("gem-menu-item.overflow-menu-item"),
          moreButtonExpanded: moreBtn?.getAttribute("aria-expanded") === "true",
        });
        if (!isMore) return;

        if (!ctx.settings.foldShortcuts) {
          mutatingMenu = true;
          try {
            for (const old of menu.querySelectorAll<HTMLElement>(`[${INJECT_ATTR}]`)) old.remove();
            for (const el of menu.querySelectorAll<HTMLElement>(`[${HIDE_MORE_ATTR}]`)) el.removeAttribute(HIDE_MORE_ATTR);
          } finally {
            mutatingMenu = false;
            menu.setAttribute("data-ggpp-bs-ready", "1");
          }
          return;
        }

        const nativeItems = [...menu.querySelectorAll<HTMLElement>(`gem-menu-item:not([${INJECT_ATTR}])`)];
        if (!nativeItems.length) return;

        for (const nativeItem of nativeItems) {
          const linkHref = nativeItem.querySelector("a")?.getAttribute("href");
          const nativeKey = classifySidebarNavItem({
            testId: nativeItem.getAttribute("data-test-id"),
            href: linkHref,
            icon: readIconName(nativeItem),
            label: nativeItem.querySelector(".label")?.textContent ?? nativeItem.textContent,
          });
          if (nativeKey === "customize") {
            if (linkHref) customizeHref = linkHref;
            const ic = readIconName(nativeItem);
            if (ic) customizeIcon = ic;
            const lbl = nativeItem.querySelector(".label")?.textContent?.replace(/\s+/g, " ").trim();
            if (lbl) customizeLabel = lbl;
            if (!isKeyEnabled("customize")) nativeItem.setAttribute(HIDE_MORE_ATTR, "1");
            else nativeItem.removeAttribute(HIDE_MORE_ATTR);
          }
        }

        const template =
          nativeItems.find((el) => el.classList.contains("overflow-menu-item") && !el.hasAttribute(HIDE_MORE_ATTR)) ??
          nativeItems.find((el) => !el.hasAttribute(HIDE_MORE_ATTR)) ??
          nativeItems.find((el) => el.classList.contains("overflow-menu-item")) ??
          nativeItems[0];
        if (!template) return;

        const visibleNativeItems = nativeItems.filter((el) => !el.hasAttribute(HIDE_MORE_ATTR));
        const existingValues = new Set(visibleNativeItems.map((el) => (el.getAttribute("value") || "").toLowerCase()));
        const existingPaths = new Set(
          visibleNativeItems.map((el) => normalizePath(el.querySelector("a")?.getAttribute("href"))).filter(Boolean),
        );
        const desired = [...folded.values()].filter((entry) => {
          if (existingValues.has(entry.key)) return false;
          const entryPath = normalizePath(entry.href);
          if (entryPath && existingPaths.has(entryPath)) return false;
          return true;
        });

        const currentInjected = [...menu.querySelectorAll<HTMLElement>(`[${INJECT_ATTR}]`)];
        const currentKeys = currentInjected.map((el) => el.getAttribute(INJECT_ATTR) ?? "").join(",");
        const desiredKeys = desired.map((e) => e.key).join(",");
        if (currentKeys === desiredKeys) {
          menu.setAttribute("data-ggpp-bs-ready", "1");
          return;
        }

        mutatingMenu = true;
        try {
          for (const old of currentInjected) old.remove();
          const firstNative = nativeItems[0];
          for (const entry of desired) {
            firstNative.before(buildMenuItem(template, entry));
          }
        } finally {
          mutatingMenu = false;
          menu.setAttribute("data-ggpp-bs-ready", "1");
        }
      }

      function syncAllOpenMenus() {
        for (const menu of document.querySelectorAll<HTMLElement>(MENU_SEL)) {
          syncMenu(menu);
        }
      }

      let raf = 0;
      const scheduleSync = () => {
        if (raf) return;
        raf = requestAnimationFrame(() => {
          raf = 0;
          syncSidebar();
          syncAllOpenMenus();
        });
      };

      ctx.cleanup(
        gemini.watch(gemini.SEL.sidenav, (nav) => {
          syncSidebar();
          const mo = new MutationObserver((records) => {
            if (mutatingSidebar) return;
            const onlyOurs = records.every((r) => {
              if (r.type !== "childList") return false;
              const nodes = [...r.addedNodes, ...r.removedNodes];
              return nodes.length > 0 && nodes.every((n) => n instanceof Element && (n.hasAttribute(PROMOTE_ATTR) || n.hasAttribute("data-ggpp-own") || n.classList?.contains("ggpp-cls") || n.classList?.contains("ggpp-cls-menu-btn")));
            });
            if (onlyOurs) return;
            scheduleSync();
          });
          mo.observe(nav, { childList: true, subtree: true });
          return () => mo.disconnect();
        }),
      );

      const overlayMenuMo = new MutationObserver((records) => {
        if (mutatingMenu) return;
        let lastTarget: Node | null = null;
        let lastSkip = false;
        for (let idx = 0; idx < records.length; idx++) {
          const r = records[idx];
          const added = r.addedNodes;
          if (added.length === 0) continue;
          if (r.target !== lastTarget) {
            lastTarget = r.target;
            lastSkip = isStreamingOrEditorNode(r.target);
          }
          if (lastSkip) continue;
          for (let i = 0; i < added.length; i++) {
            const n = added[i];
            if (n.nodeType !== 1) continue;
            const el = n as HTMLElement;
            const handleMenu = (m: HTMLElement) => {
              if (m.closest?.(".cdk-overlay-popover")) nextFrame(() => m.isConnected && syncMenu(m));
              else {
                syncSidebar();
                syncMenu(m);
              }
            };
            if (el.matches?.(MENU_SEL)) handleMenu(el);
            if (el.childElementCount > 0) {
              el.querySelectorAll?.<HTMLElement>(MENU_SEL).forEach(handleMenu);
            }
          }
        }
      });
      const overlayObserveRoot = document.body ?? document.documentElement ?? document;
      if (overlayObserveRoot) {
        overlayMenuMo.observe(overlayObserveRoot, { childList: true, subtree: true });
      }
      ctx.cleanup(() => overlayMenuMo.disconnect());

      ctx.cleanup(
        gemini.watch(MENU_SEL, (menu) => {
          const mo = new MutationObserver((records) => {
            if (mutatingMenu) return;
            const onlyOurs = records.every((r) => {
              if (r.type !== "childList") return false;
              const nodes = [...r.addedNodes, ...r.removedNodes];
              return nodes.length > 0 && nodes.every((n) => n instanceof Element && n.hasAttribute(INJECT_ATTR));
            });
            if (onlyOurs) return;
            run();
          });
          const run = () => {
            if (!menu.isConnected) return;
            if (
              menu.getAttribute("data-visible") === "false" ||
              menu.getAttribute("aria-hidden") === "true" ||
              menu.hasAttribute("hidden") ||
              menu.hasAttribute("data-closed")
            ) {
              menu.removeAttribute("data-ggpp-bs-ready");
              return;
            }
            syncSidebar();
            syncMenu(menu);
            mo.takeRecords();
          };
          run();
          nextFrame(run);
          mo.observe(menu, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["data-visible", "data-open", "data-closed", "aria-hidden", "hidden"],
          });
          return () => mo.disconnect();
        }),
      );

      ctx.cleanup(
        gemini.watch("gem-menu-item.overflow-menu-item", (item) => {
          const menu = item.closest<HTMLElement>("gem-menu");
          if (!menu) return;
          syncSidebar();
          syncMenu(menu);
        }),
      );

      ctx.on("settings:betterSidebar", () => {
        syncSidebar();
        syncAllOpenMenus();
      });

      ctx.cleanup(() => {
        if (raf) cancelAnimationFrame(raf);
        for (const el of document.querySelectorAll<HTMLElement>(`[${FOLD_ATTR}], [${FOLD_WRAP_ATTR}]`)) {
          el.removeAttribute(FOLD_ATTR);
          el.removeAttribute(FOLD_WRAP_ATTR);
        }
        for (const el of document.querySelectorAll(`[${INJECT_ATTR}], [${PROMOTE_ATTR}]`)) {
          el.remove();
        }
        for (const el of document.querySelectorAll<HTMLElement>(`[${HIDE_MORE_ATTR}]`)) {
          el.removeAttribute(HIDE_MORE_ATTR);
        }
      });

      syncSidebar();
      syncAllOpenMenus();
    }

    // ---------- bulk select ----------
    if (s.batchSelect) {
      const selected = new Set<string>();
      let bar: HTMLElement | null = null;
      let batchSyncRaf = 0;

      const rowId = (row: Element) => {
        const link = row.querySelector<HTMLAnchorElement>(gemini.SEL.conversationLink);
        const href = link?.getAttribute?.("href") ?? link?.href ?? "";
        const fromHref = href.match(/\/((?:c_)?[0-9a-f]{8,})(?:[/?#]|$)/i)?.[1] ?? null;
        if (fromHref) return normalizeConversationId(fromHref) ?? fromHref;
        const fromAttr = normalizeConversationId(
          link?.getAttribute?.("data-conversation-id") ?? row.getAttribute?.("data-conversation-id"),
        );
        return fromAttr || null;
      };
      const rowFor = (id: string) => gemini.qa(gemini.SEL.conversationRow).find((r) => sameConversationId(rowId(r), id)) ?? null;

      function sync() {
        const rows = gemini.qa(gemini.SEL.conversationRow);
        if (selected.size && gemini.sidenav()) {
          const present = new Set<string>();
          for (const row of rows) {
            const id = rowId(row);
            if (id) present.add(id);
          }
          for (const id of [...selected]) {
            if (!present.has(id)) selected.delete(id);
          }
        }
        for (const row of rows) {
          const id = rowId(row);
          const on = !!id && selected.has(id);
          row.classList.toggle("ggpp-sb-selected", on);
          if (on) row.setAttribute("data-ggpp-sb-selected", "1");
          else row.removeAttribute("data-ggpp-sb-selected");
          const box = row.querySelector<HTMLInputElement>(".ggpp-sb-check");
          if (box) box.checked = on;
        }
        const sidenav = gemini.sidenav();
        sidenav?.classList.toggle("ggpp-sb-selecting", selected.size > 0);
        if (selected.size > 0) sidenav?.setAttribute("data-ggpp-sb-selecting", "1");
        else sidenav?.removeAttribute("data-ggpp-sb-selecting");
        if (!selected.size) {
          bar?.remove();
          bar = null;
          return;
        }
        if (!bar) {
          bar = h(
            "div",
            { class: "ggpp-sb-bar", role: "toolbar" },
            h("span"),
            ui.button("Cancel", () => (selected.clear(), sync()), "ghost"),
            ui.button("Delete", () => void remove(), "danger"),
          );
        }
        bar.querySelector("span")!.textContent = `Selected · ${selected.size}`;
        const header =
          gemini.q(`${SECTION("chats")} .expandable-section-header-row`) ??
          gemini.q(
            "[data-sidenav-island-root] nav[aria-label='Recent chats' i], [data-sidenav-island-root] nav[aria-label='最近对话'], [data-sidenav-island-root] nav[aria-label='最近對話'], [data-sidenav-island-root] nav[aria-label='近期对话'], [data-sidenav-island-root] nav[aria-label='近期對話'], [data-test-id='side-nav'] nav[aria-label='Recent chats' i], [data-test-id='side-nav'] nav[aria-label='最近对话'], [data-test-id='side-nav'] nav[aria-label='最近對話'], [data-test-id='side-nav'] nav[aria-label='近期对话'], [data-test-id='side-nav'] nav[aria-label='近期對話']",
          ) ??
          rows[0]?.closest<HTMLElement>("[data-sidenav-island-root] nav, [data-test-id='side-nav'] nav") ??
          rows[0]?.parentElement;
        if (header && bar.nextElementSibling !== header) header.before(bar);
      }

      function scheduleBatchSync() {
        if (batchSyncRaf) return;
        batchSyncRaf = requestAnimationFrame(() => {
          batchSyncRaf = 0;
          sync();
        });
      }

      function toggle(rawId: string) {
        const id = normalizeConversationId(rawId) ?? rawId;
        if (selected.has(id)) selected.delete(id);
        else selected.add(id);
        sync();
      }

      const DELETE_MENU_RE = /^(?:delete|remove|删除|刪除|削除|삭제|eliminar|supprimer|löschen)\b/i;
      const CONFIRM_DELETE_RE = /^(?:delete|confirm|yes,?\s*delete|删除|刪除|确认|確認|确定|確定|削除|삭제|eliminar|supprimer|löschen)\b/i;

      const CLOSED_PORTAL_GUARD_SEL =
        "[aria-hidden='true'], [hidden], [data-closed], [data-ending-style], [data-state='closed'], [data-visible='false']";

      const findDeleteMenuItem = (): HTMLElement | null => {
        for (const el of Array.from(
          document.querySelectorAll<HTMLElement>(
            "gem-menu-item[data-test-id='delete-button'], [role='menuitem'][data-test-id='delete-button'], gem-menu-item[data-testid='delete-button'], [role='menuitem'][data-testid='delete-button'], [data-test-id='delete-button'], [data-testid='delete-button']",
          ),
        )) {
          if (!el.closest?.(CLOSED_PORTAL_GUARD_SEL)) return el;
        }
        for (const menu of Array.from(document.querySelectorAll<HTMLElement>("[role='menu'], gem-menu"))) {
          if (
            menu.getAttribute("aria-hidden") === "true" ||
            menu.getAttribute("data-visible") === "false" ||
            menu.hasAttribute("hidden") ||
            menu.hasAttribute("data-closed") ||
            menu.closest?.(CLOSED_PORTAL_GUARD_SEL)
          ) {
            continue;
          }
          for (const item of Array.from(menu.querySelectorAll<HTMLElement>("[role='menuitem'], gem-menu-item, button"))) {
            const iconName = readIconName(item).toLowerCase();
            if (iconName === "delete" || iconName === "delete_outline") return item;
            const txt = extractCleanLabel(item) || (item.textContent ?? "").trim();
            const aria = (item.getAttribute("aria-label") ?? "").trim();
            if (DELETE_MENU_RE.test(txt) || DELETE_MENU_RE.test(aria)) return item;
          }
        }
        return null;
      };

      const findConfirmButton = (): HTMLElement | null => {
        for (const el of Array.from(
          document.querySelectorAll<HTMLElement>("[data-test-id='confirm-button'], [data-testid='confirm-button']"),
        )) {
          if (!el.closest?.(CLOSED_PORTAL_GUARD_SEL)) return el;
        }
        for (const dlg of Array.from(document.querySelectorAll<HTMLElement>("[role='alertdialog'], [role='dialog']"))) {
          if (dlg.getAttribute("aria-hidden") === "true" || dlg.hasAttribute("hidden") || dlg.closest?.(CLOSED_PORTAL_GUARD_SEL)) continue;
          for (const btn of Array.from(dlg.querySelectorAll<HTMLElement>("button, [role='button']"))) {
            const txt = extractCleanLabel(btn) || (btn.textContent ?? "").trim();
            const aria = (btn.getAttribute("aria-label") ?? "").trim();
            if (CONFIRM_DELETE_RE.test(txt) || CONFIRM_DELETE_RE.test(aria)) return btn;
          }
        }
        return null;
      };

      async function remove() {
        const ids = [...selected];
        const n = ids.length;
        if (
          !(await ui.confirm({
            title: "Delete conversations",
            body: `Are you sure you want to delete ${n} conversation${n === 1 ? "" : "s"}? This cannot be undone.`,
            confirm: "Delete",
            danger: true,
          }))
        )
          return;
        selected.clear();
        sync();
        const activeConvId = gemini.route().conversationId;
        if (activeConvId && ids.some((x) => sameConversationId(x, activeConvId))) gemini.navigate(gemini.newChatUrl());
        let failed = 0;
        // Gemini has no bulk API here, so drive each row's own Delete, one at a time.
        for (const id of ids) {
          try {
            const row = await waitFor(() => rowFor(id));
            const menuBtn =
              row?.querySelector<HTMLElement>(`${gemini.SEL.rowMenuButton} button, ${gemini.SEL.rowMenuButton}`) ??
              row?.querySelector<HTMLElement>(
                "[data-test-id='actions-menu-button'] button, [data-test-id='actions-menu-button'], [data-testid='actions-menu-button'] button, [data-testid='actions-menu-button'], button[aria-haspopup='menu']",
              );
            if (!menuBtn) throw new Error("row menu not found");
            menuBtn.click();
            const del = await waitFor(findDeleteMenuItem);
            if (!del) throw new Error("delete item not found");
            del.click();
            const confirm = await waitFor(findConfirmButton);
            if (!confirm) throw new Error("confirm button not found");
            confirm.click();
            await waitFor(() => (rowFor(id) ? null : document.body), 4000);
          } catch (e) {
            failed++;
            ctx.log.warn(`could not delete ${id}`, e);
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            await sleep(300);
          }
        }
        ui.toast({ title: failed ? `Deleted ${n - failed} of ${n}` : `Deleted ${n} conversation${n === 1 ? "" : "s"}`, icon: failed ? I.x : I.trash });
      }

      ctx.cleanup(
        gemini.watch(gemini.SEL.conversationRow, (row) => {
          const syncRowEditing = () => {
            const editing = !!row.querySelector("input:not(.ggpp-sb-check), textarea, [contenteditable='true']");
            if (editing) {
              if (row.getAttribute(SB_EDITING_ATTR) !== "1") row.setAttribute(SB_EDITING_ATTR, "1");
            } else if (row.hasAttribute(SB_EDITING_ATTR)) {
              row.removeAttribute(SB_EDITING_ATTR);
            }
          };
          row.addEventListener("pointerenter", syncRowEditing);
          row.addEventListener("focusin", syncRowEditing);
          row.addEventListener("focusout", syncRowEditing);
          const box = h("input", {
            type: "checkbox",
            class: "ggpp-sb-check",
            "aria-label": "Select conversation",
            onclick: (e: Event) => {
              e.stopPropagation();
              const id = rowId(row);
              if (id) toggle(id);
            },
          });
          row.append(box);
          scheduleBatchSync();
          return () => {
            row.removeEventListener("pointerenter", syncRowEditing);
            row.removeEventListener("focusin", syncRowEditing);
            row.removeEventListener("focusout", syncRowEditing);
            row.removeAttribute(SB_EDITING_ATTR);
            box.remove();
          };
        }),
      );
      document.addEventListener(
        "click",
        (e) => {
          if (!(e.ctrlKey || e.metaKey)) return;
          const row = eventElement(e.target)?.closest?.(gemini.SEL.conversationRow);
          const id = row && rowId(row);
          if (!id) return;
          e.preventDefault();
          e.stopPropagation();
          toggle(id);
        },
        { capture: true, signal: ctx.signal },
      );
      ctx.cleanup(() => {
        if (batchSyncRaf) cancelAnimationFrame(batchSyncRaf);
        selected.clear();
        bar?.remove();
        gemini.qa(".ggpp-sb-selected, [data-ggpp-sb-selected]").forEach((r) => {
          r.classList.remove("ggpp-sb-selected");
          r.removeAttribute("data-ggpp-sb-selected");
        });
        gemini.sidenav()?.classList.remove("ggpp-sb-selecting");
        gemini.sidenav()?.removeAttribute("data-ggpp-sb-selecting");
      });
    }
  },
});
