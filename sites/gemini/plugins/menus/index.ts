import { definePlugin } from "../../shims/types";
import { eventElement, h, icon, isStreamingOrEditorNode, nextFrame } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";
import type { MenuEntry, UiApi } from "../ui";
import { createSafeTriangleGuard } from "../ui/safeTriangle";
import { OVERLAY_BUBBLE_ISOLATE_EVENTS, stopBubbleEvents } from "../ui/modalIsolation";
import {
  applyNativeFlyoutChrome,
  copyNgAttrs,
  NATIVE_FLYOUT_CLASS,
  NATIVE_FLYOUT_CSS,
  nativeFlyoutChrome,
  nativeFlyoutInsetTop,
  pickNativeFlyoutChromeSource,
  positionNativeFlyout,
  stampNativeFlyoutPanel,
} from "./nativeFlyout";
import { isExcludedMenuPanel, isMenuPanelOpen, isNestedOverlayMenu, MENU_PANEL_SEL, overlayHost } from "./overlayMenu";

/**
 * Adds plugin items to Gemini's own pop-up menus (Angular Material overlays).
 * It notes which button opened a menu, classifies the menu, and appends the
 * registered items styled like Gemini's.
 */

export type MenuLocation = "conversation" | "message" | "settings" | "model" | "other";

export interface MenuContext {
  location: MenuLocation;
  trigger: HTMLElement;
  /** Conversation id for "conversation" menus, when it can be read. */
  conversationId?: string | null;
  /** The model-response element for "message" menus. */
  message?: HTMLElement;
}

export interface MenuItem {
  id: string;
  location: MenuLocation;
  label: string | ((c: MenuContext) => string);
  icon?: string[];
  order?: number;
  /** Return false to hide the item for this menu. */
  when?: (c: MenuContext) => boolean;
  /** Render as a muted, non-interactive info row (no leading icon). */
  disabled?: boolean;
  /** Called when the item is chosen. Ignored when the item has a submenu. */
  onSelect?(c: MenuContext): void;
  /** Entries of a flyout that opens beside the item on hover or click. */
  submenu?(c: MenuContext): MenuEntry[];
}

export interface MenusApi {
  register(item: MenuItem): () => void;
  hasVisibleItems?(location: MenuLocation, ctx: Omit<MenuContext, "location">): boolean;
}

export function classifyMenuTrigger(trigger: HTMLElement, sel: GeminiApi["SEL"]): MenuContext {
  const label = `${trigger.getAttribute("aria-label") ?? ""} ${trigger.getAttribute("mattooltip") ?? ""} ${trigger.dataset?.testId ?? ""} ${trigger.getAttribute("data-testid") ?? ""}`;
  const iconEl = trigger.querySelector(
    "mat-icon, span.google-symbols, .google-symbols, .lumi-symbols, .material-symbols-outlined, .material-symbols-rounded",
  );
  let iconName = (
    iconEl?.getAttribute("fonticon") ??
    iconEl?.getAttribute("data-mat-icon-name") ??
    iconEl?.textContent ??
    ""
  ).trim();
  if (!iconName) {
    for (const hidden of Array.from(trigger.querySelectorAll("[aria-hidden='true']"))) {
      const txt = (hidden.textContent ?? "").trim();
      if (txt === "settings") {
        iconName = "settings";
        break;
      }
    }
  }
  const modelResp = trigger.closest<HTMLElement>(sel.modelResponse);
  if (modelResp) {
    return { location: "message", trigger, message: modelResp };
  }
  const actionsBar = trigger.closest<HTMLElement>(sel.responseActions);
  if (actionsBar) {
    let siblingResp: HTMLElement | null = null;
    let prev = actionsBar.previousElementSibling as HTMLElement | null;
    while (prev) {
      if (prev.matches?.(sel.modelResponse)) {
        siblingResp = prev;
        break;
      }
      if (prev.matches?.(sel.userQuery)) break;
      prev = prev.previousElementSibling as HTMLElement | null;
    }
    const turnSel =
      sel.conversationTurn ||
      ".conversation-container, [data-testid='latest-turn-exchange'], [data-turn-id], article[aria-label='Conversation'] > div > div[id], article > div > div[id]";
    const turn = actionsBar.closest<HTMLElement>(turnSel);
    const turnResponses = turn?.querySelectorAll?.<HTMLElement>(sel.modelResponse);
    const singleTurnResp =
      turnResponses && turnResponses.length === 1
        ? turnResponses[0]
        : !turnResponses
          ? turn?.querySelector<HTMLElement>(sel.modelResponse) ?? null
          : null;
    const parentResponses = actionsBar.parentElement?.querySelectorAll?.<HTMLElement>(sel.modelResponse);
    const singleParentResp =
      parentResponses && parentResponses.length === 1
        ? parentResponses[0]
        : !parentResponses
          ? actionsBar.parentElement?.querySelector<HTMLElement>(sel.modelResponse) ?? null
          : null;
    const resolvedMsg =
      actionsBar.closest<HTMLElement>(sel.modelResponse) ??
      siblingResp ??
      singleTurnResp ??
      singleParentResp ??
      actionsBar;
    return { location: "message", trigger, message: resolvedMsg };
  }
  const row = trigger.closest<HTMLElement>(sel.conversationRow);
  if (row) {
    const link = row.querySelector<HTMLAnchorElement>(sel.conversationLink);
    const href = link?.getAttribute?.("href") ?? link?.href ?? "";
    const fromHref = href.match(/\/((?:c_)?[0-9a-f]{8,})(?:[/?#]|$)/i)?.[1]?.replace(/^c_/i, "") ?? null;
    const fromAttr =
      (link?.getAttribute?.("data-conversation-id") ?? row.getAttribute?.("data-conversation-id") ?? "")
        .trim()
        .replace(/^c_/i, "") || null;
    return { location: "conversation", trigger, conversationId: fromHref ?? fromAttr };
  }
  if (
    trigger.closest(sel.conversationMenuButton) ||
    /conversation actions|對話動作|对话操作|對話選項|对话选项/i.test(label)
  ) {
    const fromPath = location.pathname.match(/\/((?:c_)?[0-9a-f]{8,})(?:[/?#]|$)/i)?.[1]?.replace(/^c_/i, "") ?? null;
    const fromTriggerAttr =
      (
        trigger.getAttribute?.("data-conversation-id") ??
        trigger.closest?.("[data-conversation-id]")?.getAttribute?.("data-conversation-id") ??
        ""
      )
        .trim()
        .replace(/^c_/i, "") || null;
    return { location: "conversation", trigger, conversationId: fromPath ?? fromTriggerAttr };
  }
  if (
    trigger.matches("[data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button']") ||
    trigger.closest("bard-mode-switcher, [data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button']")
  ) {
    return { location: "model", trigger };
  }
  if (
    trigger.matches("[data-test-id='settings-and-help-button'], [data-testid='settings-and-help-button']") ||
    trigger.closest("[data-test-id='settings-and-help-button'], [data-testid='settings-and-help-button']") ||
    iconName === "settings" ||
    /settings|设置|設定/i.test(label)
  ) {
    return { location: "settings", trigger };
  }
  return { location: "other", trigger };
}

/**
 * Steps out of single-child wrapper elements (e.g. Island UI `div`/`li` wrapping one
 * menuitem) so injected `.ggpp-native-item` rows are inserted as siblings at the menu
 * container level rather than trapped inside a hidden single-item wrapper.
 */
export function resolveTailInsertAnchor(panel: HTMLElement, tail: HTMLElement): HTMLElement {
  const contentRoot = panel.querySelector<HTMLElement>(".mat-mdc-menu-content") ?? panel;
  let cur = tail;
  while (cur.parentElement && cur.parentElement !== contentRoot && cur.parentElement !== panel) {
    const parent = cur.parentElement;
    const tag = parent.tagName?.toLowerCase() ?? "";
    if ((tag === "div" || tag === "li") && parent.children.length === 1) {
      cur = parent;
    } else {
      break;
    }
  }
  return cur;
}

const STRIP_ATTRS = [
  "data-test-id",
  "data-testid",
  "data-highlighted",
  "data-ve-uid",
  "href",
  "id",
  "value",
  "leadingicon",
  "aria-describedby",
  "jslog",
  "target",
  "aria-expanded",
  "aria-haspopup",
  "aria-controls",
  "aria-checked",
  "aria-selected",
];

export default definePlugin({
  id: "menus",
  name: "Menu Items",
  description: "Lets plugins add entries to Gemini's conversation, response and settings menus.",
  tags: [],
  required: true,
  hidden: true,
  dependencies: ["gemini", "ui"],
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const ui = ctx.use<UiApi>("ui");
    /** Closes the flyout opened from a native menu, if any. */
    let closeSub: (() => void) | null = null;
    const dropSub = () => {
      const close = closeSub;
      closeSub = null;
      close?.();
    };
    ctx.cleanup(dropSub);
    const items = new Map<string, MenuItem>();
    let lastTrigger: HTMLElement | null = null;
    let lastMenuTrigger: HTMLElement | null = null;

    const PANEL = MENU_PANEL_SEL;
    const ITEM = "gem-menu-item, [role^='menuitem'], [role='option']";
    const TRIGGER = "button, [role='button'], a, gem-icon-button, gem-menu-item, [role^='menuitem']";
    const inMenu = (el: Element) => !!el.closest(`${PANEL}, .cdk-overlay-container`);
    const nested = (panel: HTMLElement) => isNestedOverlayMenu(panel, document, lastMenuTrigger, lastTrigger);

    const remember = (e: Event) => {
      const t = eventElement(e.target)?.closest?.<HTMLElement>(TRIGGER);
      if (!t) return;
      if (inMenu(t)) {
        lastMenuTrigger = t;
        return;
      }
      // Page hover must not steal lastTrigger while a menu is open.
      if (e.type === "pointerover") return;
      lastTrigger = t;
      lastMenuTrigger = null;
    };
    for (const ev of ["pointerdown", "pointerover", "click", "keydown"]) document.addEventListener(ev, remember, { capture: true, signal: ctx.signal });

    function closeMenu(panel: HTMLElement) {
      const esc = () => new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true });
      panel.dispatchEvent(esc());
      document.querySelector<HTMLElement>(".cdk-overlay-backdrop")?.click();
      document.dispatchEvent(esc());
    }

    function highlightNativeItem(el: HTMLElement, on: boolean) {
      el.classList.toggle("cdk-focused", on);
      el.classList.toggle("cdk-mouse-focused", on);
      el.classList.toggle("active", on);
      if (on) el.setAttribute("data-highlighted", "");
      else el.removeAttribute("data-highlighted");
      if (el.hasAttribute("data-active") || el.querySelector("[data-active]")) {
        el.setAttribute("data-active", on ? "true" : "false");
        el.querySelectorAll("[data-active]").forEach((n) => n.setAttribute("data-active", on ? "true" : "false"));
      }
    }

    function bindNativeItemHover(el: HTMLElement) {
      el.addEventListener("pointerenter", () => highlightNativeItem(el, true));
      el.addEventListener("pointerleave", () => {
        if (el.getAttribute("aria-expanded") === "true") return;
        highlightNativeItem(el, false);
      });
    }

    const LUMI_ICON_NAMES = new Map<string, string>(
      (
        [
          [I.settings, "settings"],
          [I.puzzle, "extension"],
          [I.palette, "palette"],
          [I.code, "code"],
          [I.user, "person"],
          [I.download, "download"],
          [I.scroll, "description"],
          [I.check, "check"],
          [I.trash, "delete"],
          [I.copy, "content_copy"],
          [I.edit, "edit"],
          [I.star, "star"],
          [I.info, "info"],
          [I.share, "share"],
          [I.history, "history"],
          [I.archive, "inventory_2"],
          [I.external, "arrow_outward"],
          [I.sparkles, "spark"],
          [I.bell, "notifications"],
          [I.list, "list"],
          [I.sidebar, "view_sidebar"],
          [I.eyeOff, "visibility_off"],
          [I.brush, "brush"],
          [I.width, "width"],
          [I.blend, "blend"],
          [I.message, "chat"],
          [I.quote, "format_quote"],
          [I.link, "link"],
          [I.fold, "unfold_less"],
          [I.clock, "schedule"],
          [I.favicon, "web_asset"],
          [I.grid, "grid_view"],
          [I.micOff, "mic_off"],
          [I.userX, "person_off"],
          [I.cat, "pets"],
          [I.bug, "bug_report"],
          [I.retry, "replay"],
          [I.repeat, "repeat"],
          [I.layers, "layers"],
          [I.ban, "block"],
          [I.incognito, "privacy_tip"],
        ] as const
      ).map(([paths, name]) => [paths.join("\n"), name]),
    );
    const LUMI_OK = new Set([
      "arrow_outward",
      "brush",
      "bug_report",
      "chat",
      "check",
      "chevron_right",
      "code",
      "content_copy",
      "delete",
      "description",
      "download",
      "edit",
      "extension",
      "history",
      "info",
      "mic_off",
      "notifications",
      "person",
      "pets",
      "privacy_tip",
      "schedule",
      "settings",
      "spark",
      "star",
      "unfold_less",
    ]);
    const LUMI_MISSING = new Set([
      "layers",
      "list",
      "blend",
      "view_sidebar",
      "web_asset",
      "width",
      "palette",
      "share",
      "visibility_off",
      "format_quote",
      "link",
      "grid_view",
      "person_off",
      "replay",
      "block",
      "inventory_2",
    ]);
    const lumiGlyphCache = new Map<string, boolean>();
    function measureLumiLigature(name: string): number {
      const el = document.createElement("span");
      el.className = "mat-icon notranslate lm-icon-m lumi-symbols mat-ligature-font";
      el.setAttribute("aria-hidden", "true");
      el.style.cssText =
        "position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;white-space:nowrap;display:inline-block;font-size:20px;line-height:20px;font-family:'Luminous Symbols','Google Symbols','Material Symbols Outlined','lumi-symbols';font-feature-settings:'liga';";
      el.textContent = name;
      document.documentElement.append(el);
      const w = el.getBoundingClientRect().width;
      el.remove();
      return w;
    }
    function lumiGlyphOk(name: string): boolean {
      const hit = lumiGlyphCache.get(name);
      if (hit != null) return hit;
      let good = 0;
      let w = 0;
      try {
        good = measureLumiLigature("settings");
        w = measureLumiLigature(name);
      } catch {
        return false;
      }
      if (!(good > 0 && good <= 28)) return false;
      const ok = w > 0 && w <= 28;
      lumiGlyphCache.set(name, ok);
      return ok;
    }
    function lumiIconName(paths: string[] | undefined): string | null {
      if (!paths?.length) return null;
      const name = LUMI_ICON_NAMES.get(paths.join("\n")) ?? null;
      if (!name || LUMI_MISSING.has(name) || !LUMI_OK.has(name) || !lumiGlyphOk(name)) return null;
      return name;
    }
    function paintNativeLeading(host: HTMLElement | null, el: HTMLElement, iconPaths: string[] | undefined): void {
      const name = lumiIconName(iconPaths);
      if (name) {
        let slot = host;
        if (!slot) {
          slot = document.createElement("gem-icon");
          slot.setAttribute("size", "small");
          slot.className = "gem-menu-item-icon";
          el.prepend(slot);
        }
        let mi = slot.querySelector("mat-icon");
        if (!mi) {
          mi = document.createElement("mat-icon");
          slot.replaceChildren(mi);
        }
        mi.setAttribute("role", "img");
        mi.setAttribute("aria-hidden", "true");
        mi.className = "mat-icon notranslate lm-icon-m lumi-symbols mat-ligature-font mat-icon-no-color";
        mi.setAttribute("fonticon", name);
        mi.setAttribute("data-mat-icon-type", "font");
        mi.setAttribute("data-mat-icon-name", name);
        if (!mi.getAttribute("data-mat-icon-namespace")) mi.setAttribute("data-mat-icon-namespace", "lumi-symbols");
        mi.replaceChildren();
        slot.classList.add("gem-menu-item-icon");
        slot.setAttribute("size", "small");
        return;
      }
      const svgIcon = icon(iconPaths ?? I.puzzle, 20, { "stroke-width": "1.7" });
      const wrap = h("span", { class: "ggpp-native-icon" }, svgIcon);
      if (host) {
        wrap.classList.add("gem-menu-item-icon");
        host.replaceWith(wrap);
      } else el.prepend(h("span", { class: "ggpp-native-icon ggpp-native-icon-pad" }, svgIcon));
    }
    function nativeTrailingIcon(template: HTMLElement | undefined, kind: "more" | "check"): HTMLElement {
      const src =
        template?.querySelector<HTMLElement>(".gem-menu-item-trailing-icon") ??
        template?.querySelector<HTMLElement>(".trailing-container gem-icon") ??
        template?.querySelector<HTMLElement>("gem-icon");
      const name = kind === "check" ? "check" : "chevron_right";
      const paths = kind === "check" ? I.check : I.chevronRight;
      if (!LUMI_MISSING.has(name) && LUMI_OK.has(name) && lumiGlyphOk(name)) {
        const host = document.createElement("gem-icon");
        host.setAttribute("size", "small");
        host.className = "gem-menu-item-icon gem-menu-item-trailing-icon";
        copyNgAttrs(src ?? template, host);
        const mi = document.createElement("mat-icon");
        mi.setAttribute("role", "img");
        mi.setAttribute("aria-hidden", "true");
        const srcIcon = src?.querySelector("mat-icon");
        mi.className = srcIcon?.className || "mat-icon notranslate lm-icon-m mat-icon-rtl-mirror lumi-symbols mat-ligature-font mat-icon-no-color";
        if (!/\blm-icon-m\b/.test(mi.className)) mi.classList.add("lm-icon-m");
        // Always carry the Lumi ligature font classes; a copied class list without them renders "chevron_right" as clipped serif text ("ch").
        mi.classList.add("mat-icon", "notranslate", "lm-icon-m", "lumi-symbols", "mat-ligature-font");
        mi.setAttribute("fonticon", name);
        mi.setAttribute("data-mat-icon-type", "font");
        mi.setAttribute("data-mat-icon-name", name);
        mi.setAttribute("data-mat-icon-namespace", srcIcon?.getAttribute("data-mat-icon-namespace") || "lumi-symbols");
        copyNgAttrs(srcIcon ?? src ?? template, mi);
        mi.replaceChildren();
        host.append(mi);
        return host;
      }
      const wrap = h("span", { class: "ggpp-native-icon gem-menu-item-icon gem-menu-item-trailing-icon" }, icon(paths, 20));
      copyNgAttrs(src ?? template, wrap);
      return wrap;
    }

    function paintNativeItem(template: HTMLElement | undefined, label: string, iconPaths: string[] | undefined, trailing: "more" | "check" | null): HTMLElement {
      let el: HTMLElement;
      if (template) {
        el = template.cloneNode(true) as HTMLElement;
        for (const n of [el, ...el.querySelectorAll<HTMLElement>("*")]) {
          for (const attr of STRIP_ATTRS) n.removeAttribute(attr);
        }
        el.classList.remove(
          "mat-mdc-menu-item-highlighted",
          "cdk-focused",
          "cdk-mouse-focused",
          "cdk-keyboard-focused",
          "active",
          "selected",
          "mat-mdc-menu-trigger",
          "mat-mdc-menu-item-submenu-trigger",
          "ggpp-smc-hidden",
          "ggpp-smc-row",
          "ggpp-smc-has-trail",
        );
        if (el.hasAttribute("data-active")) el.setAttribute("data-active", "false");
        el.hidden = false;
        el.style.removeProperty("display");
        el.style.removeProperty("width");
        el.style.removeProperty("height");
        el.style.removeProperty("min-height");
        el.style.removeProperty("max-height");
        el.style.removeProperty("padding");
        el.querySelectorAll(".mat-mdc-menu-submenu-icon, .gem-menu-item-hover-trailing-icon, .ggpp-smc-hide-btn").forEach((n) => n.remove());
        el.querySelectorAll(".trailing-container > *, .gem-menu-item-trailing-icon").forEach((n) => n.remove());
        const leading = [...el.querySelectorAll<HTMLElement>("gem-icon")].find((n) => !n.closest(".trailing-container") && !n.classList.contains("gem-menu-item-trailing-icon")) ?? null;
        const text = [".gem-menu-item-label", ".label span", ".label"].map((sel) => el.querySelector(sel)).find(Boolean);
        const fallback = !text ? el.querySelector(".mat-mdc-menu-item-text") : null;
        if (text) {
          paintNativeLeading(leading, el, iconPaths);
          text.textContent = label;
        } else if (fallback) {
          paintNativeLeading(leading, el, iconPaths);
          if (!fallback.querySelector("gem-icon")) fallback.textContent = label;
        } else {
          // Island UI / StyleX [role="menuitem"] template without Angular class names.
          // The outer <a>/<div> is display:block while its single inner <div> is the flex row
          // containing [iconWrapperDiv, labelDiv]. Populate inside that inner flex row and
          // remove the emptied native icon wrapper so items never stack vertically or double-gap.
          el.removeAttribute("href");
          const innerRow =
            el.children.length === 1 && el.firstElementChild instanceof HTMLElement
              ? (el.firstElementChild as HTMLElement)
              : el;
          innerRow.classList.add("ggpp-native-inner-row");
          innerRow.querySelectorAll("svg, [aria-hidden='true']").forEach((n) => n.remove());
          const textLeaf = [...innerRow.querySelectorAll<HTMLElement>("span, div")].find(
            (n) => !n.children.length && (n.textContent ?? "").trim().length > 0,
          );
          // Drop emptied native icon wrapper divs left behind after removing [aria-hidden='true'].
          for (const child of [...innerRow.children]) {
            if (child !== textLeaf && !child.contains(textLeaf ?? null) && !(child.textContent ?? "").trim()) {
              child.remove();
            }
          }
          if (textLeaf) {
            textLeaf.textContent = label;
            textLeaf.classList.add("ggpp-native-label");
          } else {
            innerRow.replaceChildren(h("span", { class: "gem-menu-item-label ggpp-native-label" }, label));
          }
          paintNativeLeading(leading, innerRow, iconPaths);
          // Avoid double margin when innerRow already uses flex gap (remove pad class on innerRow).
          const injectedPad = innerRow.querySelector(":scope > .ggpp-native-icon-pad");
          if (injectedPad) injectedPad.classList.remove("ggpp-native-icon-pad");
        }
      } else {
        el = h("button", { class: "mat-mdc-menu-item mat-focus-indicator lm-menu-item-theme", type: "button" }, h("span", { class: "gds-body-s gem-menu-item-label" }, label));
        paintNativeLeading(null, el, iconPaths);
      }
      el.classList.add("ggpp-native-item");
      el.setAttribute("role", "menuitem");
      el.tabIndex = 0;
      if (trailing === "more" || trailing === "check") {
        const slot = el.querySelector(".trailing-container") ?? el.querySelector(".ggpp-native-inner-row") ?? el.querySelector(".mat-mdc-menu-item-text") ?? el;
        slot.append(nativeTrailingIcon(template, trailing));
        if (trailing === "more") el.classList.add("mat-mdc-menu-trigger", "mat-mdc-menu-item-submenu-trigger");
      }
      bindNativeItemHover(el);
      return el;
    }

    function nativeSeparator(panel: HTMLElement): HTMLElement {
      const found = [...panel.querySelectorAll<HTMLElement>("mat-divider, [role='separator']")].find(
        (n) => !n.closest(".ggpp-native-item") && !n.closest(`.${NATIVE_FLYOUT_CLASS}`),
      );
      if (found) {
        const el = found.cloneNode(true) as HTMLElement;
        el.classList.add("ggpp-native-item", "ggpp-native-sep");
        el.setAttribute("role", "separator");
        return el;
      }
      return h("div", { class: "ggpp-native-item ggpp-native-sep", role: "separator" });
    }

    const nativeSubs: { el: HTMLElement; onClose?: () => void }[] = [];
    const safeAim = createSafeTriangleGuard();
    const onNativePointerMove = (e: PointerEvent) => safeAim.onMove(e.clientX, e.clientY);
    const closeNativeFrom = (level: number) => {
      safeAim.cancel();
      for (const m of nativeSubs.splice(level)) {
        m.el.remove();
        m.onClose?.();
      }
      if (!nativeSubs.length) {
        safeAim.reset();
        window.removeEventListener("mousedown", onNativeOutside, true);
        window.removeEventListener("keydown", onNativeKey, true);
        window.removeEventListener("pointermove", onNativePointerMove, true);
      }
    };
    window.addEventListener("ggpp:modal-open", () => closeNativeFrom(0), { signal: ctx.signal });
    const onNativeOutside = (e: Event) => {
      const t = e.target as Node | null;
      if (nativeSubs.some((m) => m.el.contains(t))) return;
      if (eventElement(t)?.closest?.(`.${NATIVE_FLYOUT_CLASS}, .ggpp-native-item[aria-haspopup='menu']`)) return;
      closeNativeFrom(0);
    };
    const onNativeKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !nativeSubs.length) return;
      e.preventDefault();
      e.stopPropagation();
      closeNativeFrom(nativeSubs.length - 1);
    };

    function openNativeFlyout(
      anchor: HTMLElement,
      entries: MenuEntry[],
      panel: HTMLElement,
      template: HTMLElement | undefined,
      opts: { level?: number; onClose?: () => void } = {},
    ): () => void {
      const level = Math.min(opts.level ?? 0, nativeSubs.length);
      closeNativeFrom(level);
      const fly = h("div", { class: NATIVE_FLYOUT_CLASS, role: "menu" });
      const content = stampNativeFlyoutPanel(fly, panel);
      const source = pickNativeFlyoutChromeSource(panel, overlayHost(panel), (el) => {
        const cs = getComputedStyle(el);
        return { backgroundColor: cs.backgroundColor, borderRadius: cs.borderRadius };
      });
      applyNativeFlyoutChrome(fly, nativeFlyoutChrome(getComputedStyle(source)));
      entries.forEach((it, i) => {
        if ("separator" in it) return;
        if ("heading" in it) {
          content.append(h("div", { class: "ggpp-native-heading" }, it.heading));
          return;
        }
        const row = paintNativeItem(template, it.label, it.icon, it.submenu ? "more" : it.checked ? "check" : null);
        row.dataset.key = `${level}-${i}`;
        if ("danger" in it && it.danger) row.classList.add("ggpp-danger");
        if (it.submenu) {
          row.setAttribute("aria-haspopup", "menu");
          row.setAttribute("aria-expanded", "false");
          const show = () => {
            safeAim.cancel();
            if (nativeSubs[level + 1]?.el.dataset.owner === row.dataset.key) return;
            row.setAttribute("aria-expanded", "true");
            highlightNativeItem(row, true);
            openNativeFlyout(row, it.submenu!(), panel, template, {
              level: level + 1,
              onClose: () => {
                row.setAttribute("aria-expanded", "false");
                highlightNativeItem(row, false);
              },
            });
            if (nativeSubs[level + 1]) nativeSubs[level + 1].el.dataset.owner = row.dataset.key!;
          };
          row.addEventListener("pointerenter", (e) => {
            const openChild = nativeSubs[level + 1]?.el;
            if (openChild && openChild.dataset.owner !== row.dataset.key) {
              safeAim.deferOrRun(() => nativeSubs[level + 1]?.el, show, { x: e.clientX, y: e.clientY });
              return;
            }
            safeAim.markOrigin(e.clientX, e.clientY);
            show();
          });
          row.addEventListener("pointermove", (e) => {
            if (nativeSubs[level + 1]?.el.dataset.owner === row.dataset.key) {
              safeAim.markOrigin(e.clientX, e.clientY);
            }
          });
          row.addEventListener(
            "click",
            (e) => {
              e.preventDefault();
              e.stopImmediatePropagation();
              show();
            },
            true,
          );
        } else {
          row.addEventListener("pointerenter", (e) => {
            safeAim.deferOrRun(
              () => nativeSubs[level + 1]?.el,
              () => closeNativeFrom(level + 1),
              { x: e.clientX, y: e.clientY },
            );
          });
          const run = "onClick" in it ? it.onClick : undefined;
          row.addEventListener(
            "click",
            (e) => {
              if ("button" in e && (e as PointerEvent).button !== 0) return;
              e.preventDefault();
              e.stopImmediatePropagation();
              closeNativeFrom(0);
              try {
                run?.();
              } catch (err) {
                ctx.log.error("native flyout item failed", err);
              }
            },
            true,
          );
        }
        content.append(row);
      });
      stopBubbleEvents(fly, OVERLAY_BUBBLE_ISOLATE_EVENTS);
      fly.addEventListener("keydown", (e) => {
        e.stopPropagation();
        const all = [...fly.querySelectorAll<HTMLElement>(".ggpp-native-item[role='menuitem']")];
        const i = all.indexOf(document.activeElement as HTMLElement);
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          all[(i + (e.key === "ArrowDown" ? 1 : all.length - 1) + all.length) % all.length]?.focus();
        } else if (e.key === "Escape" || (e.key === "ArrowLeft" && level > 0)) {
          e.preventDefault();
          e.stopPropagation();
          closeNativeFrom(level);
          if (level > 0) anchor.focus();
        } else if ((e.key === "ArrowRight" || e.key === "Enter" || e.key === " ") && i >= 0) {
          const cur = all[i];
          if (cur?.getAttribute("aria-haspopup") === "menu") {
            e.preventDefault();
            cur.click();
            nativeSubs[level + 1]?.el.querySelector<HTMLElement>(".ggpp-native-item[role='menuitem']")?.focus();
          } else if (cur && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            cur.click();
          }
        }
      });
      fly.addEventListener("pointerenter", () => safeAim.cancel());
      const host = ui.ensureLayer?.() ?? document.getElementById("ggpp-layer") ?? document.body;
      host.append(fly);
      nativeSubs.push({ el: fly, onClose: opts.onClose });
      const insetTop = nativeFlyoutInsetTop(getComputedStyle(content));
      const pos = positionNativeFlyout(anchor.getBoundingClientRect(), { width: fly.offsetWidth, height: fly.offsetHeight }, { width: innerWidth, height: innerHeight }, 4, 8, insetTop);
      Object.assign(fly.style, { top: `${pos.top}px`, left: `${pos.left}px` });
      if (nativeSubs.length === 1) {
        window.addEventListener("pointermove", onNativePointerMove, true);
        setTimeout(() => {
          if (!nativeSubs.length) return;
          window.addEventListener("mousedown", onNativeOutside, true);
          window.addEventListener("keydown", onNativeKey, true);
        });
      }
      return () => {
        const at = nativeSubs.findIndex((m) => m.el === fly);
        closeNativeFrom(at === -1 ? nativeSubs.length : at);
      };
    }

    /** Native-looking item: a clone of a neighbour (keeps Gemini's scoped styles) with our icon and label. */
    function makeItem(template: HTMLElement | undefined, item: MenuItem, c: MenuContext, panel: HTMLElement): HTMLElement {
      const label = typeof item.label === "function" ? item.label(c) : item.label;
      if (item.disabled) {
        const el = h(
          "div",
          {
            class: "ggpp-native-item ggpp-native-info",
            role: "menuitem",
            "aria-disabled": "true",
            tabindex: -1,
            dataset: { ggppItem: item.id },
          },
          label,
        );
        const swallow = (e: Event) => {
          e.preventDefault();
          e.stopImmediatePropagation();
        };
        el.addEventListener("pointerdown", swallow, true);
        el.addEventListener("click", swallow, true);
        return el;
      }
      const el = paintNativeItem(template, label, item.icon, item.submenu ? "more" : null);
      el.dataset.ggppItem = item.id;
      let selected = false;
      const activateSelect = (e: Event) => {
        if ("button" in e && (e as PointerEvent).button !== 0) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (selected) return;
        selected = true;
        setTimeout(() => {
          selected = false;
        }, 0);
        const close = closeSub;
        closeSub = null;
        close?.();
        closeMenu(panel);
        try {
          item.onSelect?.(c);
        } catch (err) {
          ctx.log.error(`menu item ${item.id} failed`, err);
        }
      };
      if (item.submenu) {
        el.setAttribute("aria-haspopup", "menu");
        el.setAttribute("aria-expanded", "false");
        // Choosing an entry deep in the flyout also closes Gemini's menu.
        const wrap = (entries: MenuEntry[]): MenuEntry[] =>
          entries.map((en) => {
            if ("submenu" in en && en.submenu) {
              const inner = en.submenu;
              return { ...en, submenu: () => wrap(inner()) };
            }
            if ("onClick" in en && en.onClick) {
              const run = en.onClick;
              return {
                ...en,
                onClick: () => {
                  const close = closeSub;
                  closeSub = null;
                  close?.();
                  closeMenu(panel);
                  try {
                    run();
                  } catch (err) {
                    ctx.log.error(`menu item ${item.id} failed`, err);
                  }
                },
              };
            }
            return en;
          });
        const show = () => {
          if (closeSub) return;
          el.setAttribute("aria-expanded", "true");
          highlightNativeItem(el, true);
          closeSub = openNativeFlyout(el, wrap(item.submenu!(c)), panel, template, {
            onClose: () => {
              el.setAttribute("aria-expanded", "false");
              highlightNativeItem(el, false);
              closeSub = null;
            },
          });
        };
        el.addEventListener("pointerenter", (e) => {
          safeAim.cancel();
          safeAim.markOrigin(e.clientX, e.clientY);
          show();
        });
        el.addEventListener("pointermove", (e) => {
          if (closeSub) safeAim.markOrigin(e.clientX, e.clientY);
        });
        if (typeof item.onSelect === "function") {
          el.addEventListener("pointerdown", activateSelect, true);
          el.addEventListener("click", activateSelect, true);
        } else {
          el.addEventListener(
            "click",
            (e) => {
              e.preventDefault();
              e.stopImmediatePropagation();
              show();
            },
            true,
          );
        }
        el.addEventListener("keydown", (e) => {
          if (e.key !== "ArrowRight" && e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          e.stopImmediatePropagation();
          show();
          document.querySelector<HTMLElement>(`#ggpp-layer .${NATIVE_FLYOUT_CLASS}:last-of-type .ggpp-native-item[role='menuitem']`)?.focus();
        }, true);
        return el;
      }
      el.addEventListener("pointerdown", activateSelect, true);
      el.addEventListener("click", activateSelect, true);
      el.addEventListener(
        "keydown",
        (e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          activateSelect(e);
        },
        true,
      );
      return el;
    }

    function fill(panel: HTMLElement, trigger: HTMLElement | null) {
      if (!trigger || !isMenuPanelOpen(panel) || nested(panel)) return;
      if (panel.querySelector("gem-menu-item.overflow-menu-item")) return;
      const c = classifyMenuTrigger(trigger, gemini.SEL);
      const list = [...items.values()]
        .filter((i) => i.location === c.location && (!i.when || i.when(c)))
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      if (!list.length) return;
      const native = [...panel.querySelectorAll<HTMLElement>(ITEM)].filter((n) => !n.closest(".ggpp-native-item") && n.parentElement?.closest(ITEM) === null);
      if (!native.length) return;
      // Conversation menus: just above the last (destructive) action, like Delete. Elsewhere: at the end.
      const anchor = c.location === "conversation" && native.length > 1 ? native[native.length - 1] : null;
      const visibleNative = native.filter(
        (n) => !n.classList.contains("ggpp-smc-hidden") && !n.classList.contains("ggpp-rmc-hidden") && !n.hidden,
      );
      const pool = visibleNative.length ? visibleNative : native;
      const template =
        pool.find((n) => n.classList.contains("mat-mdc-menu-item-submenu-trigger") || n.getAttribute("aria-haspopup") === "menu") ??
        native.find((n) => n.classList.contains("mat-mdc-menu-item-submenu-trigger") || n.getAttribute("aria-haspopup") === "menu") ??
        (anchor ? native[native.length - 2] : pool[pool.length - 1]) ??
        native[0];
      const nodes = list.map((item) => makeItem(template, item, c, panel));
      const moved = [...panel.querySelectorAll<HTMLElement>(".ggpp-rmc-moved-item")];
      const rawTail = moved.length ? moved[moved.length - 1] : native[native.length - 1];
      const tail = resolveTailInsertAnchor(panel, rawTail);
      if (anchor) resolveTailInsertAnchor(panel, anchor).before(...nodes);
      else if (visibleNative.length > 0 || moved.length > 0) tail.after(h("div", { class: "ggpp-native-item ggpp-native-sep", role: "separator" }), ...nodes);
      else tail.after(...nodes);
      if (nodes.length > 0 && panel.classList.contains("ggpp-rmc-empty-panel")) {
        panel.classList.remove("ggpp-rmc-empty-panel");
      }
    }

    ctx.css(`
      @keyframes ggpp-menus-reveal-fallback { to { opacity: 1; } }
      .cdk-overlay-popover gem-menu[role="menu"]:not(.simplified-input-menu):not(.ggpp-native-flyout):not([data-ggpp-menus-ready="1"]) {
        opacity: 0;
        animation: ggpp-menus-reveal-fallback 0s 120ms forwards;
      }
      .ggpp-native-icon { display: inline-grid; place-items: center; width: 20px; height: 20px; min-width: 20px; min-height: 20px; flex: none; color: var(--mat-menu-item-icon-color, currentColor); }
      .ggpp-native-icon-pad { width: 20px; height: 20px; flex: none; margin-inline-end: 12px; }
      .ggpp-native-item { cursor: pointer; }
      .ggpp-native-item gem-icon.gem-menu-item-icon { display: inline-grid; place-items: center; width: 20px; height: 20px; min-width: 20px; min-height: 20px; flex: none; color: var(--mat-menu-item-icon-color, currentColor); }
      .ggpp-native-item gem-icon.gem-menu-item-icon > mat-icon { width: 20px; height: 20px; font-size: 20px; line-height: 20px; display: inline-flex; align-items: center; justify-content: center; }
      .ggpp-native-item mat-icon.lumi-symbols,
      .ggpp-native-item .mat-icon.lumi-symbols { font-family: "Luminous Symbols", "Google Symbols", "Material Symbols Outlined", "Material Symbols Rounded", "lumi-symbols" !important; font-feature-settings: "liga"; font-variation-settings: "FILL" 0, "GRAD" 0, "ROND" 100, "opsz" 20, "wght" 340; -webkit-font-smoothing: antialiased; }
      .ggpp-native-item mat-icon.lumi-symbols[fonticon]:empty::before,
      .ggpp-native-item .mat-icon.lumi-symbols[fonticon]:empty::before { content: attr(fonticon); }
      :where([role="menu"]:not(gem-menu):not(.mat-mdc-menu-panel)) .ggpp-native-item :is(.ggpp-native-icon, gem-icon.gem-menu-item-icon, mat-icon) { color: currentColor; }
      :where([role="menu"]:not(gem-menu):not(.mat-mdc-menu-panel)) .ggpp-native-item[role="menuitem"]:is(:hover, .active, [data-highlighted], [aria-expanded="true"]) { background-color: color-mix(in srgb, var(--gem-sys-color--on-surface, currentColor) 8%, transparent); }
      .ggpp-native-inner-row { display: flex !important; flex-direction: row !important; align-items: center !important; gap: 8px !important; width: 100% !important; min-height: 20px; box-sizing: border-box; }
      .ggpp-native-item.ggpp-native-inner-row { min-height: 36px; }
      .ggpp-native-inner-row > .ggpp-native-label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ggpp-native-inner-row > .gem-menu-item-trailing-icon { margin-inline-start: auto !important; flex: none !important; }
      .ggpp-native-info { display: block; align-self: stretch; box-sizing: border-box; padding: 6px 16px 4px; font: 400 13px/18px var(--ggpp-font, "Google Sans Text", Roboto, system-ui, sans-serif); color: currentColor; opacity: 0.56; cursor: default !important; pointer-events: none; user-select: none; white-space: nowrap; }
      gem-menu > .ggpp-native-info { padding: 6px 8px 4px; }
      .ggpp-native-item .gem-menu-item-trailing-icon { margin-inline-start: auto; }
      .ggpp-native-item.mat-mdc-menu-item-submenu-trigger::after,
      .ggpp-native-item[aria-haspopup="menu"]::after { content: none !important; display: none !important; }
      .ggpp-native-item .mat-mdc-menu-submenu-icon { display: none !important; }
      .ggpp-native-sep { display: block; align-self: stretch; width: calc(100% - 32px); box-sizing: border-box; height: 1px; margin: 6px 16px; background: color-mix(in srgb, currentColor 18%, transparent); cursor: default; }
      gem-menu > .ggpp-native-sep { width: calc(100% - 16px); margin: 6px 8px; }
      ${NATIVE_FLYOUT_CSS}
    `);

    const attachedPanels = new WeakMap<HTMLElement, () => void>();
    const attachPanel = (panel: HTMLElement) => {
      if (attachedPanels.has(panel)) return;
      // GG++'s own pop-up menus, @-mention popups (classic & Island UI #at-mentions-v2-panel),
      // composer upload menus, and toolbox drawers also use role=menu.
      if (isExcludedMenuPanel(panel) || panel.classList.contains(NATIVE_FLYOUT_CLASS)) {
        if (panel.tagName.toLowerCase() === "gem-menu") {
          panel.setAttribute("data-ggpp-menus-ready", "1");
        }
        return;
      }
      const run = () => {
        if (nested(panel)) {
          panel.querySelectorAll(".ggpp-native-item:not(.ggpp-rmc-moved-item)").forEach((n) => n.remove());
          panel.setAttribute("data-ggpp-menus-ready", "1");
          return;
        }
        if (!panel.querySelector(".ggpp-native-item:not(.ggpp-rmc-moved-item)")) fill(panel, lastTrigger);
        panel.setAttribute("data-ggpp-menus-ready", "1");
      };
      if (panel.querySelector(ITEM)) run();
      nextFrame(run);
      // Hovering one of Gemini's own items closes a flyout opened from ours (respecting safe triangle).
      const offHover = (e: Event) => {
        const t = eventElement(e.target)?.closest?.(ITEM);
        if (t && !t.closest(".ggpp-native-item")) {
          const pe = e as PointerEvent;
          safeAim.deferOrRun(
            () => nativeSubs[0]?.el,
            dropSub,
            typeof pe.clientX === "number" ? { x: pe.clientX, y: pe.clientY } : undefined,
          );
        }
      };
      panel.addEventListener("pointerover", offHover);
      // Menus may be rebuilt while open, or reused for the next opening (data-visible flips).
      const mo = new MutationObserver((records) => {
        if (records.some((r) => r.type === "attributes" && panel.getAttribute("data-visible") === "true")) {
          panel.querySelectorAll(".ggpp-native-item:not(.ggpp-rmc-moved-item)").forEach((n) => n.remove());
        }
        if (panel.getAttribute("data-visible") === "false") {
          panel.removeAttribute("data-ggpp-menus-ready");
          dropSub();
        }
        run();
      });
      mo.observe(panel, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-visible"] });
      const detach = () => {
        mo.disconnect();
        panel.removeEventListener("pointerover", offHover);
        dropSub();
        attachedPanels.delete(panel);
      };
      attachedPanels.set(panel, detach);
    };

    // Attach newly mounted overlay panels synchronously only for classic CDK panes; defer HTML
    // .cdk-overlay-popover menus to gemini.watch / nextFrame so Angular finishes its first-open lifecycle.
    const syncOverlayMo = new MutationObserver((records) => {
      const handlePanel = (panel: HTMLElement) => {
        if (panel.closest?.(".cdk-overlay-popover")) {
          nextFrame(() => {
            if (panel.isConnected && isMenuPanelOpen(panel)) attachPanel(panel);
          });
        } else if (isMenuPanelOpen(panel)) {
          attachPanel(panel);
        }
      };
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
          if (el.matches?.(PANEL)) handlePanel(el);
          if (el.childElementCount > 0) {
            el.querySelectorAll?.<HTMLElement>(PANEL).forEach(handlePanel);
          }
        }
      }
    });
    const overlayObserveRoot = document.body ?? document.documentElement;
    if (overlayObserveRoot) {
      syncOverlayMo.observe(overlayObserveRoot, { childList: true, subtree: true });
    }
    ctx.cleanup(() => syncOverlayMo.disconnect());

    ctx.cleanup(
      gemini.watch(PANEL, (panel) => {
        attachPanel(panel);
        return () => attachedPanels.get(panel)?.();
      }),
    );
    ctx.cleanup(() => {
      document.querySelectorAll("[data-ggpp-menus-ready]").forEach((n) => n.removeAttribute("data-ggpp-menus-ready"));
      document.querySelectorAll(".ggpp-native-item, .ggpp-native-flyout").forEach((n) => n.remove());
    });

    ctx.provide("menus", {
      register(item) {
        items.set(item.id, item);
        return () => items.delete(item.id);
      },
      hasVisibleItems(location: MenuLocation, menuCtx: Omit<MenuContext, "location">) {
        const fullCtx: MenuContext = { location, ...menuCtx };
        for (const item of items.values()) {
          if (item.location !== location) continue;
          try {
            if (!item.when || item.when(fullCtx)) return true;
          } catch {
            /* ignore */
          }
        }
        return false;
      },
    });
  },
});
