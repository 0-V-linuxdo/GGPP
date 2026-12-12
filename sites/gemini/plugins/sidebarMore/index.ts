import { definePlugin } from "../../shims/types";
import { nextFrame } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";
import { classifySidebarNavItem, isNewChatSidebarItem, isOverflowMoreMenu, type SidebarFoldKey } from "./classifySidebarItem";

interface FoldedSidebarEntry {
  key: SidebarFoldKey;
  label: string;
  icon: string;
  href: string | null;
  itemEl: HTMLElement;
  triggerEl: HTMLElement;
}

const FOLD_ATTR = "data-ggpp-sidebar-folded";
const INJECT_ATTR = "data-ggpp-sidebar-more";
const PROMOTE_ATTR = "data-ggpp-sidebar-promoted";
const HIDE_MORE_ATTR = "data-ggpp-sidebar-more-hidden";
const OVERFLOW_ITEM_SEL = "gem-nav-list-item[data-test-id='overflow-side-nav-entry-button']";
const OVERFLOW_BTN_SEL = `${OVERFLOW_ITEM_SEL} button`;
const NEW_CHAT_ITEM_SEL = "gem-nav-list-item[data-test-id='new-chat-button']";

function readIconName(el: Element | null | undefined): string {
  const ic = el?.querySelector("mat-icon, .lumi-symbols, .google-symbols");
  if (!ic) return "";
  return (
    ic.getAttribute("fonticon") ||
    ic.getAttribute("data-mat-icon-name") ||
    ic.textContent?.trim() ||
    ""
  );
}

function readLabel(item: HTMLElement, trigger: HTMLElement): string {
  const titleEl = item.querySelector<HTMLElement>(".title-text, .label");
  const fromTitle = titleEl?.textContent?.replace(/\s+/g, " ").trim();
  if (fromTitle) return fromTitle;
  const fromAria = trigger.getAttribute("aria-label")?.trim() || item.getAttribute("title")?.trim();
  if (fromAria) return fromAria;
  return (item.textContent || "").replace(/\s+/g, " ").trim();
}

function normalizePath(href: string | null | undefined): string {
  if (!href) return "";
  try {
    return new URL(href, location.origin).pathname.replace(/^\/u\/\d+(?=\/|$)/, "").replace(/\/+$/, "").toLowerCase();
  } catch {
    return href.replace(/^\/u\/\d+(?=\/|$)/, "").replace(/[?#].*$/, "").replace(/\/+$/, "").toLowerCase();
  }
}

export function isSidebarContentReady(root: ParentNode): boolean {
  if (root.querySelector("side-navigation-content .loading-content-spinner-container.is-loading")) return false;
  const container = root.querySelector("side-navigation-content .sidenav-with-history-container");
  if (!container) return true;
  if (container.classList.contains("content-loaded")) return true;
  return !!container.querySelector("expandable-section, gem-nav-list-item[data-test-id='conversation']");
}

export default definePlugin({
  id: "sidebarMore",
  name: "SidebarMore",
  description: "Fold sidebar shortcuts (Daily brief, Library, Images, Scheduled, Customize) into the More popup menu.",
  tags: ["Sidebar", "Declutter"],
  dependencies: ["gemini"],
  icon: I.fold,
  enabledByDefault: false,
  liveSettings: true,
  updated: "2026-12-12",
  settings: {
    hideNewChat: { type: "boolean", label: "Hide New chat", description: "Hide the New chat button from the sidebar.", default: false },
    dailyBrief: { type: "boolean", label: "Move Daily brief into More", description: "Hide Daily brief from the sidebar and show it in the More popup.", default: true },
    library: { type: "boolean", label: "Move Library into More", description: "Hide Library from the sidebar and show it in the More popup.", default: true },
    images: { type: "boolean", label: "Move Images into More", description: "Hide Images from the sidebar and show it in the More popup.", default: true },
    scheduled: { type: "boolean", label: "Move Scheduled into More", description: "Hide Scheduled from the sidebar and show it in the More popup.", default: true },
    customize: { type: "boolean", label: "Move Customize into More", description: "Hide Customize from the sidebar and show it in the More popup.", default: false },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const folded = new Map<SidebarFoldKey, FoldedSidebarEntry>();
    let customizeHref: string | null = null;
    let customizeIcon = "settings_alt";
    let customizeLabel = "Customize";
    let mutatingSidebar = false;

    ctx.css(`
      side-navigation-content [${FOLD_ATTR}="1"],
      gem-nav-list-item[${FOLD_ATTR}="1"],
      gem-menu-item[${HIDE_MORE_ATTR}="1"] { display: none !important; }
      gem-menu-item[${INJECT_ATTR}],
      gem-menu-item[${INJECT_ATTR}] > a,
      gem-menu-item[${INJECT_ATTR}] > button,
      gem-menu-item[${INJECT_ATTR}] gem-menu-item-content {
        background: transparent !important;
        background-color: transparent !important;
        box-shadow: none !important;
      }
      gem-menu-item[${INJECT_ATTR}]:is(:hover, .active, [data-active="true"]),
      gem-menu-item[${INJECT_ATTR}]:is(:hover, .active, [data-active="true"]) gem-menu-item-content {
        background-color: color-mix(in srgb, var(--gem-sys-color--on-surface, currentColor) 8%, transparent) !important;
      }
    `);

    const isKeyEnabled = (key: SidebarFoldKey): boolean => !!ctx.settings[key];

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

    function syncSidebar() {
      folded.clear();
      const newChatTargets = new Set<HTMLElement>();
      let newChatListItem: HTMLElement | null = null;
      for (const el of document.querySelectorAll<HTMLElement>("side-navigation-content [data-test-id='new-chat-button'], bard-sidenav [data-test-id='new-chat-button']")) {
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
          if (item.getAttribute(FOLD_ATTR) !== "1") item.setAttribute(FOLD_ATTR, "1");
          const prev = folded.get(key);
          if (!prev || (!prev.label && label) || (label && item.querySelector(".title-text"))) {
            folded.set(key, { key, label: label || prev?.label || key, icon: iconName || prev?.icon || "", href: href || prev?.href || null, itemEl: item, triggerEl: trigger });
          }
        } else if (item.hasAttribute(FOLD_ATTR)) {
          item.removeAttribute(FOLD_ATTR);
        }
      }

      for (const target of newChatTargets) {
        if (ctx.settings.hideNewChat) {
          if (target.getAttribute(FOLD_ATTR) !== "1") target.setAttribute(FOLD_ATTR, "1");
        } else if (target.hasAttribute(FOLD_ATTR)) {
          target.removeAttribute(FOLD_ATTR);
        }
      }

      const existingPromoted = document.querySelector<HTMLElement>(`gem-nav-list-item[${PROMOTE_ATTR}="customize"]`);
      const wantPromotedCustomize = !isKeyEnabled("customize") && !hasNativeCustomize;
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

    let mutatingMenu = false;

    function syncMenu(menu: HTMLElement) {
      if (mutatingMenu) return;
      const moreBtn = document.querySelector<HTMLElement>(OVERFLOW_BTN_SEL);
      const isMore = isOverflowMoreMenu({
        hasOverflowMenuItem: !!menu.querySelector("gem-menu-item.overflow-menu-item"),
        moreButtonExpanded: moreBtn?.getAttribute("aria-expanded") === "true",
      });
      if (!isMore) return;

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
      if (currentKeys === desiredKeys) return;

      mutatingMenu = true;
      try {
        for (const old of currentInjected) old.remove();
        const firstNative = nativeItems[0];
        for (const entry of desired) {
          firstNative.before(buildMenuItem(template, entry));
        }
      } finally {
        mutatingMenu = false;
      }
    }

    function syncAllOpenMenus() {
      for (const menu of document.querySelectorAll<HTMLElement>("gem-menu")) {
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
      gemini.watch("side-navigation-content", (nav) => {
        syncSidebar();
        const mo = new MutationObserver((records) => {
          if (mutatingSidebar) return;
          const onlyOurs = records.every((r) => {
            if (r.type !== "childList") return false;
            const nodes = [...r.addedNodes, ...r.removedNodes];
            return nodes.length > 0 && nodes.every((n) => n instanceof Element && n.hasAttribute(PROMOTE_ATTR));
          });
          if (onlyOurs) return;
          scheduleSync();
        });
        mo.observe(nav, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
        return () => mo.disconnect();
      }),
    );

    ctx.cleanup(
      gemini.watch("gem-menu", (menu) => {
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
          syncSidebar();
          syncMenu(menu);
          mo.takeRecords();
        };
        run();
        nextFrame(run);
        mo.observe(menu, { childList: true, attributes: true, attributeFilter: ["data-visible"] });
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

    ctx.on("settings:sidebarMore", () => {
      syncSidebar();
      syncAllOpenMenus();
    });

    ctx.cleanup(() => {
      if (raf) cancelAnimationFrame(raf);
      for (const el of document.querySelectorAll<HTMLElement>(`[${FOLD_ATTR}]`)) {
        el.removeAttribute(FOLD_ATTR);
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
  },
});
