import { definePlugin } from "../../shims/types";
import { nextFrame } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";
import { classifySidebarNavItem, isOverflowMoreMenu, type SidebarFoldKey } from "./classifySidebarItem";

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
const OVERFLOW_BTN_SEL = "gem-nav-list-item[data-test-id='overflow-side-nav-entry-button'] button";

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

export default definePlugin({
  id: "sidebarMore",
  name: "SidebarMore",
  description: "Fold sidebar shortcuts (Daily brief, Library, Images, Scheduled, Customize) into the More popup menu.",
  tags: ["Sidebar", "Declutter"],
  dependencies: ["gemini"],
  icon: I.fold,
  enabledByDefault: false,
  liveSettings: true,
  updated: "2026-12-11",
  settings: {
    dailyBrief: { type: "boolean", label: "Move Daily brief into More", description: "Hide Daily brief from the sidebar and show it in the More popup.", default: true },
    library: { type: "boolean", label: "Move Library into More", description: "Hide Library from the sidebar and show it in the More popup.", default: true },
    images: { type: "boolean", label: "Move Images into More", description: "Hide Images from the sidebar and show it in the More popup.", default: true },
    scheduled: { type: "boolean", label: "Move Scheduled into More", description: "Hide Scheduled from the sidebar and show it in the More popup.", default: true },
    customize: { type: "boolean", label: "Move Customize into More", description: "Hide Customize from the sidebar and show it in the More popup.", default: false },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const folded = new Map<SidebarFoldKey, FoldedSidebarEntry>();

    ctx.css(`
      gem-nav-list-item[${FOLD_ATTR}="1"] { display: none !important; }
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

    function syncSidebar() {
      folded.clear();
      const items = document.querySelectorAll<HTMLElement>("side-navigation-content gem-nav-list-item");
      for (const item of items) {
        const trigger = item.querySelector<HTMLElement>("a, button");
        if (!trigger) continue;
        const href = trigger.getAttribute("href");
        const iconName = readIconName(item);
        const label = readLabel(item, trigger);
        const key = classifySidebarNavItem({
          testId: item.getAttribute("data-test-id"),
          href,
          icon: iconName,
          label,
        });
        if (!key) continue;
        if (isKeyEnabled(key)) {
          item.setAttribute(FOLD_ATTR, "1");
          const prev = folded.get(key);
          if (!prev || (!prev.label && label) || (label && item.querySelector(".title-text"))) {
            folded.set(key, { key, label: label || prev?.label || key, icon: iconName || prev?.icon || "", href: href || prev?.href || null, itemEl: item, triggerEl: trigger });
          }
        } else {
          item.removeAttribute(FOLD_ATTR);
        }
      }
    }

    function buildMenuItem(template: HTMLElement, entry: FoldedSidebarEntry): HTMLElement {
      const clone = template.cloneNode(true) as HTMLElement;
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
      const template = nativeItems.find((el) => el.classList.contains("overflow-menu-item")) ?? nativeItems[0];
      if (!template) return;

      const existingValues = new Set(nativeItems.map((el) => (el.getAttribute("value") || "").toLowerCase()));
      const existingPaths = new Set(
        nativeItems.map((el) => normalizePath(el.querySelector("a")?.getAttribute("href"))).filter(Boolean),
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
        const mo = new MutationObserver(scheduleSync);
        mo.observe(nav, { childList: true, subtree: true });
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
      for (const el of document.querySelectorAll(`[${INJECT_ATTR}]`)) {
        el.remove();
      }
    });

    syncSidebar();
    syncAllOpenMenus();
  },
});
