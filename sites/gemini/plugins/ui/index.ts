import { definePlugin } from "../../shims/types";
import { eventElement, h, icon } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";
import { whenDocumentBody } from "../../runtime";
import { computeNativeTooltipPosition, resolvePreferredPlacement, type TooltipPlacement } from "./nativeTooltip";
import {
  isTextEntryElement,
  MODAL_BUBBLE_ISOLATE_EVENTS,
  MODAL_CAPTURE_KEY_EVENTS,
  MODAL_CAPTURE_POINTER_EVENTS,
  OVERLAY_BUBBLE_ISOLATE_EVENTS,
  isUsppOverlayTarget,
  shouldBlockOutsideInputEvent,
  shouldSuppressOutsideFocusLoss,
  stopBubbleEvents,
} from "./modalIsolation";
import { createSafeTriangleGuard } from "./safeTriangle";
import css from "./ui.css";

/**
 * Shared UI kit: theme tokens that follow Gemini's light/dark mode, toasts,
 * modals, confirm dialogs and small controls. Other plugins draw with it so
 * GG++ looks like one product.
 */

export interface ToastOptions {
  title?: string;
  body?: string;
  icon?: string[];
  /** ms; 0 keeps it until dismissed. */
  duration?: number;
  onClick?: () => void;
  actions?: { label: string; onClick: () => void }[];
}

export interface ModalHandle {
  root: HTMLElement;
  body: HTMLElement;
  close(): void;
}

export interface ModalOptions {
  title: string;
  icon?: string[];
  width?: number;
  content?: Node | Node[];
  footer?: Node | Node[];
  onClose?: () => void;
  className?: string;
}

export type MenuEntry =
  | {
      label: string;
      subtitle?: string;
      icon?: string[];
      onClick: () => void;
      checked?: boolean;
      danger?: boolean;
      dividerBefore?: boolean;
      submenu?: undefined;
    }
  | {
      label: string;
      subtitle?: string;
      icon?: string[];
      dividerBefore?: boolean;
      submenu: () => MenuEntry[];
      onClick?: undefined;
    }
  | { separator: true }
  | { heading: string };

export interface MenuOptions {
  side?: "below" | "above" | "right";
  level?: number;
  variant?: "default" | "native";
  maxBottom?: number;
  onClose?: () => void;
}

export interface UiApi {
  toast(o: ToastOptions): { close(): void };
  modal(o: ModalOptions): ModalHandle;
  confirm(o: { title: string; body?: string | Node | Node[]; confirm?: string; cancel?: string; danger?: boolean; width?: number }): Promise<boolean>;
  prompt(o: {
    title: string;
    label?: string;
    value?: string;
    multiline?: boolean;
    placeholder?: string;
    rows?: number;
    width?: number;
    matchComposer?: boolean;
  }): Promise<string | null>;
  switch(checked: boolean, onChange: (v: boolean) => void, disabled?: boolean): HTMLElement;
  button(label: string | Node, onClick: (e: MouseEvent) => void, kind?: "primary" | "ghost" | "danger" | "default"): HTMLButtonElement;
  iconButton(paths: string[], title: string, onClick: (e: MouseEvent) => void): HTMLButtonElement;
  /** Attach Gemini-native tooltip text to an element (removes native OS `title`). */
  tooltip(el: HTMLElement, text: string, placement?: TooltipPlacement): void;
  /** A pop-up menu below the anchor (or to its right, for submenus). Returns a function that closes it. */
  menu(anchor: HTMLElement, items: MenuEntry[], opts?: MenuOptions): () => void;
  ensureLayer(): HTMLElement;
  theme(): "dark" | "light";
}

export default definePlugin({
  id: "ui",
  name: "UI Kit",
  description: "Toasts, dialogs and theme colors shared by all GG++ plugins.",
  tags: [],
  required: true,
  hidden: true,
  dependencies: ["gemini"],
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    ctx.css(css);

    const root = h("div", { id: "ggpp-layer" });
    const toasts = h("div", { class: "ggpp-toasts" });
    const tipEl = h("div", { class: "ggpp-mat-tooltip", role: "tooltip", hidden: true });
    root.append(toasts, tipEl);
    const ensureLayer = (): HTMLElement => {
      if (document.body && root.parentElement !== document.body) {
        document.body.append(root);
      }
      return root;
    };

    let tipAnchor: HTMLElement | null = null;
    let tipPending: HTMLElement | null = null;
    let tipShowTimer: ReturnType<typeof setTimeout> | undefined;
    let tipHideTimer: ReturnType<typeof setTimeout> | undefined;
    let tipWarmUntil = 0;

    const cancelPendingTip = () => {
      clearTimeout(tipShowTimer);
      tipShowTimer = undefined;
      tipPending = null;
    };

    const hideTip = (immediate = false) => {
      cancelPendingTip();
      clearTimeout(tipHideTimer);
      tipHideTimer = undefined;
      if (!tipAnchor && tipEl.hidden) return;
      const finishHide = () => {
        tipEl.classList.remove("ggpp-in");
        tipEl.hidden = true;
        tipAnchor = null;
        tipHideTimer = undefined;
      };
      if (immediate) {
        finishHide();
      } else {
        tipWarmUntil = Date.now() + 350;
        tipEl.classList.remove("ggpp-in");
        tipHideTimer = setTimeout(finishHide, 80);
      }
    };

    const showTipFor = (target: HTMLElement) => {
      cancelPendingTip();
      const label = (target.getAttribute("data-ggpp-tooltip") ?? "").trim();
      if (!label || !target.isConnected) {
        hideTip(true);
        return;
      }
      if (target.hasAttribute("title")) target.removeAttribute("title");
      clearTimeout(tipHideTimer);
      tipHideTimer = undefined;
      ensureLayer();
      tipAnchor = target;
      tipEl.textContent = label;
      tipEl.style.left = "0px";
      tipEl.style.top = "0px";
      tipEl.hidden = false;
      const ar = target.getBoundingClientRect();
      if (ar.width <= 0 && ar.height <= 0) {
        hideTip(true);
        return;
      }
      const pref = resolvePreferredPlacement(target, target.getAttribute("data-ggpp-tooltip-pos"));
      const pos = computeNativeTooltipPosition({
        anchor: ar,
        tooltip: { width: tipEl.offsetWidth || 64, height: tipEl.offsetHeight || 30 },
        viewport: { width: window.innerWidth || 1280, height: window.innerHeight || 800 },
        placement: pref,
      });
      tipEl.style.left = `${pos.left}px`;
      tipEl.style.top = `${pos.top}px`;
      requestAnimationFrame(() => {
        if (tipAnchor === target) tipEl.classList.add("ggpp-in");
      });
    };

    const scheduleTip = (el: HTMLElement) => {
      if (el.hasAttribute("title")) el.removeAttribute("title");
      const label = (el.getAttribute("data-ggpp-tooltip") ?? "").trim();
      if (!label) return;
      if (tipPending === el && tipShowTimer !== undefined) return;
      cancelPendingTip();
      clearTimeout(tipHideTimer);
      tipHideTimer = undefined;
      if (tipAnchor === el && !tipEl.hidden) {
        showTipFor(el);
        return;
      }
      const delay = Date.now() < tipWarmUntil ? 0 : 40;
      if (delay === 0) {
        showTipFor(el);
      } else {
        tipPending = el;
        tipShowTimer = setTimeout(() => showTipFor(el), delay);
      }
    };

    document.addEventListener(
      "pointerover",
      (e: PointerEvent) => {
        if (e.pointerType === "touch") return;
        const targetEl = eventElement(e.target);
        const t = targetEl?.closest?.<HTMLElement>("[data-ggpp-tooltip]");
        if (t) {
          scheduleTip(t);
        } else if (
          (tipAnchor || tipPending) &&
          targetEl?.closest?.(
            "[data-base-ui-portal], [data-floating-ui-portal], .cdk-overlay-container, button, [role='button'], [role='menuitem'], a[href]",
          )
        ) {
          hideTip(true);
        } else if (tipAnchor) {
          hideTip(false);
        } else if (tipPending) cancelPendingTip();
      },
      { capture: true, signal: ctx.signal },
    );
    document.addEventListener(
      "pointerout",
      (e: PointerEvent) => {
        const active = tipAnchor ?? tipPending;
        if (!active) return;
        const related = e.relatedTarget as Node | null;
        if (related && active.contains(related)) return;
        if ((e.target as Node | null) && active.contains(e.target as Node)) {
          if (tipAnchor) hideTip(false);
          else cancelPendingTip();
        }
      },
      { capture: true, signal: ctx.signal },
    );
    document.addEventListener("pointerdown", () => hideTip(true), { capture: true, signal: ctx.signal });
    document.addEventListener(
      "focusin",
      (e: FocusEvent) => {
        const t = eventElement(e.target)?.closest?.<HTMLElement>("[data-ggpp-tooltip]");
        if (t && t.matches?.(":focus-visible")) scheduleTip(t);
      },
      { capture: true, signal: ctx.signal },
    );
    document.addEventListener("focusout", () => hideTip(true), { capture: true, signal: ctx.signal });
    document.addEventListener(
      "keydown",
      (e: KeyboardEvent) => {
        if (e.key === "Escape") hideTip(true);
      },
      { capture: true, signal: ctx.signal },
    );
    document.addEventListener("scroll", () => hideTip(true), { capture: true, passive: true, signal: ctx.signal });
    document.addEventListener("wheel", () => hideTip(true), { capture: true, passive: true, signal: ctx.signal });
    window.addEventListener("resize", () => hideTip(true), { passive: true, signal: ctx.signal });
    window.addEventListener("blur", () => hideTip(true), { signal: ctx.signal });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) hideTip(true);
      },
      { signal: ctx.signal },
    );
    ctx.on("gemini:route", () => hideTip(true));
    ctx.cleanup(() => hideTip(true));

    const syncTheme = () => {
      if (document.documentElement) {
        document.documentElement.dataset.ggppTheme = gemini.theme();
      }
    };
    syncTheme();
    // StartAt.Init may run before <body> exists — defer mount/observe.
    ctx.cleanup(
      whenDocumentBody((body) => {
        ensureLayer();
        syncTheme();
        const mo = new MutationObserver(syncTheme);
        mo.observe(body, { attributes: true, attributeFilter: ["class", "style"] });
        if (document.documentElement) {
          mo.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ["class", "style", "data-color-scheme", "data-root-style"],
          });
        }
        return () => {
          mo.disconnect();
          root.remove();
        };
      }),
    );
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", syncTheme, { signal: ctx.signal });
    ctx.cleanup(() => {
      if (document.documentElement?.dataset) {
        delete document.documentElement.dataset.ggppTheme;
      }
    });

    function toast(o: ToastOptions) {
      const close = () => {
        el.classList.add("ggpp-out");
        setTimeout(() => el.remove(), 180);
      };
      const el = h(
        "div",
        { class: `ggpp-toast${o.onClick ? " ggpp-clickable" : ""}`, role: "status" },
        o.icon && h("span", { class: "ggpp-toast-icon" }, icon(o.icon, 18)),
        h(
          "div",
          { class: "ggpp-toast-text" },
          o.title && h("div", { class: "ggpp-toast-title" }, o.title),
          o.body && h("div", { class: "ggpp-toast-body" }, o.body),
          o.actions?.length &&
            h(
              "div",
              { class: "ggpp-toast-actions" },
              o.actions.map((a) =>
                h("button", { class: "ggpp-link", onclick: (e: Event) => (e.stopPropagation(), a.onClick(), close()) }, a.label),
              ),
            ),
        ),
        h(
          "button",
          { class: "ggpp-toast-x", "data-ggpp-tooltip": "Dismiss", "data-ggpp-tooltip-pos": "above", "aria-label": "Dismiss", onclick: (e: Event) => (e.stopPropagation(), close()) },
          icon(I.x, 14),
        ),
      );
      stopBubbleEvents(el, OVERLAY_BUBBLE_ISOLATE_EVENTS);
      if (o.onClick) {
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          o.onClick!();
          close();
        });
      }
      ensureLayer();
      toasts.append(el);
      const duration = o.duration ?? 5000;
      if (duration > 0) setTimeout(close, duration);
      return { close };
    }

    const openModals: { backdrop: HTMLElement; dialog: HTMLElement; close: () => void; backdropGesture: boolean }[] = [];
    let modalGuardsAttached = false;
    let modalFocusTransitionUntil = 0;

    const topModal = () => {
      for (let i = openModals.length - 1; i >= 0; i--) {
        if (openModals[i].backdrop.isConnected) return openModals[i];
      }
      return null;
    };

    const onModalWindowFocusOut = (e: FocusEvent) => {
      const top = topModal();
      if (!top) return;
      if (typeof document.hasFocus === "function" && !document.hasFocus()) return;
      if (e.relatedTarget && toasts.contains(e.relatedTarget as Node)) return;
      if (shouldSuppressOutsideFocusLoss(top.backdrop, e.target, e.relatedTarget, Date.now() < modalFocusTransitionUntil)) {
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
    };

    const onModalWindowPointer = (e: Event) => {
      const top = topModal();
      if (!top) return;
      const target = e.target as Node | null;
      if (target === top.backdrop) {
        if (e.type === "pointerdown") {
          top.backdropGesture = true;
          hideTip(true);
          modalFocusTransitionUntil = Date.now() + 300;
        } else if (e.type === "click") {
          const shouldClose = top.backdropGesture;
          top.backdropGesture = false;
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          if (shouldClose) top.close();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        return;
      }
      if (target && top.backdrop.contains(target)) {
        if (e.type === "pointerdown" || e.type === "mousedown") {
          top.backdropGesture = false;
          modalFocusTransitionUntil = Date.now() + 300;
        }
        if (isTextEntryElement(target)) {
          if (e.type === "pointerdown") hideTip(true);
          e.stopPropagation();
        }
        return;
      }
      if (target && toasts.contains(target)) return;
      if (
        !e.isTrusted &&
        e.type === "click" &&
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" || target.tagName === "A")
      ) {
        return;
      }
      if (isUsppOverlayTarget(target)) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    };

    const onModalWindowKey = (e: Event) => {
      const top = topModal();
      if (!top) return;
      if (e.type === "keydown" && (e as KeyboardEvent).key === "Escape" && root.lastElementChild === top.backdrop) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        top.close();
        return;
      }
      if (e.target && toasts.contains(e.target as Node)) return;
      if (shouldBlockOutsideInputEvent(top.backdrop, e.target)) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
    };

    const attachModalGuards = () => {
      if (modalGuardsAttached) return;
      modalGuardsAttached = true;
      window.addEventListener("focusout", onModalWindowFocusOut, true);
      window.addEventListener("blur", onModalWindowFocusOut, true);
      for (const ev of MODAL_CAPTURE_POINTER_EVENTS) window.addEventListener(ev, onModalWindowPointer, true);
      for (const ev of MODAL_CAPTURE_KEY_EVENTS) window.addEventListener(ev, onModalWindowKey, true);
    };

    const detachModalGuards = () => {
      if (!modalGuardsAttached) return;
      modalGuardsAttached = false;
      window.removeEventListener("focusout", onModalWindowFocusOut, true);
      window.removeEventListener("blur", onModalWindowFocusOut, true);
      for (const ev of MODAL_CAPTURE_POINTER_EVENTS) window.removeEventListener(ev, onModalWindowPointer, true);
      for (const ev of MODAL_CAPTURE_KEY_EVENTS) window.removeEventListener(ev, onModalWindowKey, true);
    };
    ctx.cleanup(detachModalGuards);

    function modal(o: ModalOptions): ModalHandle {
      hideTip(true);
      closeFrom(0);
      try {
        window.dispatchEvent(new CustomEvent("ggpp:modal-open"));
      } catch {
        /* ignore in minimal test DOM */
      }
      const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const body = h("div", { class: "ggpp-modal-body" }, o.content as any);
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        hideTip(true);
        const idx = openModals.findIndex((m) => m.backdrop === backdrop);
        if (idx >= 0) openModals.splice(idx, 1);
        if (!openModals.length) detachModalGuards();
        backdrop.remove();
        if (!openModals.length && prevFocus?.isConnected && !backdrop.contains(prevFocus)) {
          try {
            prevFocus.focus({ preventScroll: true });
          } catch {}
        }
        o.onClose?.();
      };
      const dialog = h(
        "div",
        {
          class: `ggpp-modal ${o.className ?? ""}`,
          role: "dialog",
          "aria-modal": "true",
          "aria-label": o.title,
          tabindex: "-1",
          style: { width: `min(${o.width ?? 560}px, calc(100vw - 32px))` },
        },
        h(
          "header",
          { class: "ggpp-modal-head" },
          o.icon && icon(o.icon, 20),
          h("h2", null, o.title),
          h("button", { class: "ggpp-icon-btn", type: "button", "data-ggpp-tooltip": "Close", "data-ggpp-tooltip-pos": "above", "aria-label": "Close", onclick: close }, icon(I.x, 18)),
        ),
        body,
        o.footer && h("footer", { class: "ggpp-modal-foot" }, o.footer as any),
      );
      const backdrop = h("div", { class: "ggpp-backdrop" }, dialog);
      stopBubbleEvents(backdrop, MODAL_BUBBLE_ISOLATE_EVENTS);
      openModals.push({ backdrop, dialog, close, backdropGesture: false });
      attachModalGuards();
      modalFocusTransitionUntil = Date.now() + 300;
      ensureLayer().append(backdrop);
      if (!dialog.contains(document.activeElement)) {
        try {
          dialog.focus({ preventScroll: true });
        } catch {}
      }
      ctx.cleanup(() => backdrop.isConnected && close());
      return { root: dialog, body, close };
    }

    function button(label: string | Node, onClick: (e: MouseEvent) => void, kind = "default") {
      return h("button", { class: `ggpp-btn ggpp-btn-${kind}`, type: "button", onclick: onClick }, label);
    }

    /** Open menus, outermost first. A submenu replaces any deeper ones. */
    const menus: { el: HTMLElement; onClose?: () => void; maxBottom?: number }[] = [];
    const menuAim = createSafeTriangleGuard();
    const onMenuPointerMove = (e: PointerEvent) => menuAim.onMove(e.clientX, e.clientY);
    const onMenuWindowKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && menus.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        closeFrom(menus.length - 1);
      }
    };
    const closeFrom = (level: number) => {
      menuAim.cancel();
      for (const m of menus.splice(level)) {
        m.el.remove();
        m.onClose?.();
      }
      if (!menus.length) {
        menuAim.reset();
        window.removeEventListener("mousedown", outside, true);
        window.removeEventListener("pointermove", onMenuPointerMove, true);
        window.removeEventListener("keydown", onMenuWindowKey, true);
      }
    };
    const outside = (e: Event) => {
      if (!menus.some((m) => m.el.contains(e.target as Node))) closeFrom(0);
    };
    ctx.cleanup(() => closeFrom(0));

    function openMenu(anchor: HTMLElement, items: MenuEntry[], opts: MenuOptions = {}) {
      const level = Math.min(opts.level ?? 0, menus.length);
      const isNative = opts.variant === "native";
      closeFrom(level);
      const sub = (el: HTMLElement, entries: () => MenuEntry[]) => {
        const show = () => {
          menuAim.cancel();
          if (menus[level + 1]?.el.dataset.owner === el.dataset.key) return;
          el.dataset.submenuOpen = "true";
          el.setAttribute("aria-expanded", "true");
          const parentMaxBottom = menus[level]?.maxBottom;
          openMenu(el, entries(), {
            side: "right",
            level: level + 1,
            variant: opts.variant,
            maxBottom: parentMaxBottom,
            onClose: () => {
              delete el.dataset.submenuOpen;
              if (el.hasAttribute("aria-haspopup")) el.setAttribute("aria-expanded", "false");
            },
          });
          if (menus[level + 1]) menus[level + 1].el.dataset.owner = el.dataset.key!;
        };
        el.addEventListener("pointerenter", (e) => {
          const openChild = menus[level + 1]?.el;
          if (openChild && openChild.dataset.owner !== el.dataset.key) {
            menuAim.deferOrRun(() => menus[level + 1]?.el, show, { x: e.clientX, y: e.clientY });
            return;
          }
          menuAim.markOrigin(e.clientX, e.clientY);
          show();
        });
        el.addEventListener("pointermove", (e) => {
          if (menus[level + 1]?.el.dataset.owner === el.dataset.key) {
            menuAim.markOrigin(e.clientX, e.clientY);
          }
        });
        el.addEventListener("click", (e) => (e.stopPropagation(), show()));
        el.addEventListener("keydown", (e) => {
          if (e.key !== "ArrowRight" && (!isNative || (e.key !== "Enter" && e.key !== " "))) return;
          e.preventDefault();
          show();
          menus[level + 1]?.el.querySelector<HTMLElement>(".ggpp-menu-item")?.focus();
        });
      };
      const hasAnyIcon = items.some((it) => !("separator" in it) && !("heading" in it) && Boolean(it.icon?.length));
      const renderedChildren: Node[] = [];
      items.forEach((it, i) => {
        if ("separator" in it) {
          renderedChildren.push(h("div", { class: "ggpp-menu-sep", role: "separator" }));
          return;
        }
        if ("heading" in it) {
          renderedChildren.push(h("div", { class: "ggpp-menu-heading" }, it.heading));
          return;
        }
        if (it.dividerBefore) {
          renderedChildren.push(h("div", { class: "ggpp-menu-sep", role: "separator" }));
        }
        const labelEl = h("span", { class: "ggpp-menu-label" }, it.label);
        const hasSubtitle = Boolean(it.subtitle);
        const el = isNative
          ? h(
              "button",
              {
                class: `ggpp-menu-item${"danger" in it && it.danger ? " ggpp-danger" : ""}`,
                role: it.submenu ? "menuitem" : "menuitemradio",
                type: "button",
                dataset: {
                  key: `${level}-${i}`,
                  ...(hasSubtitle ? { twoLine: "1" } : {}),
                },
                "aria-checked": it.submenu ? undefined : it.checked ? "true" : "false",
                "aria-haspopup": it.submenu ? "menu" : undefined,
                "aria-expanded": it.submenu ? "false" : undefined,
              },
              h(
                "span",
                { class: "ggpp-menu-native-lead", "aria-hidden": "true" },
                !it.submenu && it.checked && icon(I.check, 16, { class: "ggpp-icon ggpp-menu-native-check" }),
              ),
              h(
                "span",
                { class: "ggpp-menu-native-copy" },
                labelEl,
                hasSubtitle && h("span", { class: "ggpp-menu-sublabel" }, it.subtitle!),
              ),
              it.submenu &&
                h(
                  "span",
                  { class: "ggpp-menu-native-trail", "aria-hidden": "true" },
                  icon(I.chevronRight, 16, { class: "ggpp-icon ggpp-menu-more" }),
                ),
            )
          : h(
              "button",
              {
                class: `ggpp-menu-item${"danger" in it && it.danger ? " ggpp-danger" : ""}`,
                role: "menuitem",
                type: "button",
                dataset: { key: `${level}-${i}` },
                "aria-haspopup": it.submenu ? "menu" : undefined,
              },
              hasAnyIcon && (it.icon?.length ? icon(it.icon, 16) : h("span", { class: "ggpp-menu-gap" })),
              labelEl,
              it.submenu
                ? icon(I.chevronRight, 16, { class: "ggpp-icon ggpp-menu-check ggpp-menu-more" })
                : it.checked && icon(I.check, 16, { class: "ggpp-icon ggpp-menu-check" }),
            );
        if (it.submenu) sub(el, it.submenu);
        else {
          const run = it.onClick;
          el.addEventListener("click", (e) => (e.stopPropagation(), closeFrom(0), run()));
          // Moving onto a plain item closes a sibling's submenu (respecting safe triangle).
          el.addEventListener("pointerenter", (e) => {
            menuAim.deferOrRun(
              () => menus[level + 1]?.el,
              () => closeFrom(level + 1),
              { x: e.clientX, y: e.clientY },
            );
          });
        }
        renderedChildren.push(el);
      });
      const menu = h(
        "div",
        {
          class: isNative ? "ggpp-menu ggpp-menu-native" : "ggpp-menu",
          role: "menu",
          dataset: { hasIcons: hasAnyIcon ? "1" : "0", ...(isNative ? { variant: "native" } : {}) },
        },
        renderedChildren,
      );
      stopBubbleEvents(menu, OVERLAY_BUBBLE_ISOLATE_EVENTS);
      menu.addEventListener("pointerenter", () => menuAim.cancel());
      menu.addEventListener("keydown", (e) => {
        e.stopPropagation();
        const all = [...menu.querySelectorAll<HTMLElement>(".ggpp-menu-item")];
        const i = all.indexOf(document.activeElement as HTMLElement);
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          all[(i + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
        } else if (e.key === "Escape" || (e.key === "ArrowLeft" && level > 0)) {
          e.preventDefault();
          e.stopPropagation();
          closeFrom(level);
          if (level > 0) anchor.focus();
        }
      });
      ensureLayer().append(menu);
      const r = anchor.getBoundingClientRect();
      const mh = menu.offsetHeight;
      const mw = menu.offsetWidth;
      let top: number, left: number;
      let resolvedMaxBottom = opts.maxBottom;
      if (opts.side === "right") {
        const sideGap = isNative ? 0 : 4;
        const rawLeft =
          r.right + sideGap + mw > innerWidth - 8 ? r.left - mw - sideGap : r.right + sideGap;
        left = Math.max(8, Math.min(rawLeft, Math.max(8, innerWidth - mw - 8)));
        const bottomBound =
          typeof opts.maxBottom === "number"
            ? Math.min(innerHeight - 8, opts.maxBottom)
            : innerHeight - 8;
        top = Math.min(Math.max(8, r.top - 8), Math.max(8, bottomBound - mh));
      } else {
        const openGap = isNative ? 6 : 4;
        const preferAbove = opts.side === "above";
        const opensAbove = preferAbove
          ? r.top - openGap - mh >= 8 || r.top >= innerHeight - r.bottom
          : r.bottom + openGap + mh > innerHeight - 8;
        top = opensAbove
          ? Math.max(8, r.top - mh - openGap)
          : Math.min(r.bottom + openGap, Math.max(8, innerHeight - mh - 8));
        left = Math.max(8, Math.min(r.left, Math.max(8, innerWidth - mw - 8)));
        if (isNative && opensAbove) {
          resolvedMaxBottom = top + mh;
        }
      }
      menus.push({ el: menu, onClose: opts.onClose, maxBottom: resolvedMaxBottom });
      Object.assign(menu.style, { top: `${top}px`, left: `${left}px` });
      if (menus.length === 1) {
        window.addEventListener("pointermove", onMenuPointerMove, true);
        window.addEventListener("keydown", onMenuWindowKey, true);
        setTimeout(() => menus.length && window.addEventListener("mousedown", outside, true));
      }
      return () => closeFrom(menus.findIndex((m) => m.el === menu) === -1 ? menus.length : menus.findIndex((m) => m.el === menu));
    }

    const api: UiApi = {
      toast,
      modal,
      confirm: (o) =>
        new Promise((resolve) => {
          let done = false;
          const finish = (v: boolean) => {
            if (done) return;
            done = true;
            m.close();
            resolve(v);
          };
          const content =
            typeof o.body === "string"
              ? h("p", { class: "ggpp-muted" }, o.body)
              : o.body ?? [];
          const m = modal({
            title: o.title,
            width: o.width ?? 420,
            content,
            footer: [
              button(o.cancel ?? "Cancel", () => finish(false), "ghost"),
              button(o.confirm ?? "OK", () => finish(true), o.danger ? "danger" : "primary"),
            ],
            onClose: () => finish(false),
          });
        }),
      prompt: (o) =>
        new Promise((resolve) => {
          let done = false;
          const alignToComposer = Boolean(o.matchComposer ?? o.multiline);
          const input = o.multiline
            ? h("textarea", {
                class: alignToComposer ? "ggpp-input ggpp-composer-input" : "ggpp-input",
                rows: o.rows ?? 6,
                placeholder: o.placeholder ?? "",
                value: o.value ?? "",
              })
            : h("input", {
                class: alignToComposer ? "ggpp-input ggpp-composer-input" : "ggpp-input",
                placeholder: o.placeholder ?? "",
                value: o.value ?? "",
              });
          if (alignToComposer && typeof document !== "undefined" && typeof getComputedStyle === "function") {
            const liveEditor =
              gemini.editor?.() ??
              document.querySelector<HTMLElement>(
                "[data-lexical-editor], .ql-editor, rich-textarea [contenteditable='true']",
              );
            if (liveEditor) {
              const MENTION_CHIP_SEL =
                "[data-at-mention-chip], .query-mention-chip, .mention-chip, .ql-mention, .inline-chip";
              const prosePara = Array.from(liveEditor.querySelectorAll<HTMLElement>(":scope > p")).find(
                (p) => !p.matches(MENTION_CHIP_SEL) && !p.querySelector(MENTION_CHIP_SEL),
              );
              const edCs = getComputedStyle(liveEditor);
              const rawSampleCs = prosePara ? getComputedStyle(prosePara) : edCs;
              const rawSampleSize = parseFloat(rawSampleCs.fontSize);
              const useSample = Number.isFinite(rawSampleSize) && rawSampleSize >= 14 && rawSampleSize <= 24;
              const cs = useSample ? rawSampleCs : edCs;
              const fontFamily = cs.fontFamily || edCs.fontFamily;
              const fontSize = parseFloat(cs.fontSize || edCs.fontSize);
              const lineHeight = cs.lineHeight && cs.lineHeight !== "normal" ? cs.lineHeight : edCs.lineHeight;
              const letterSpacing =
                cs.letterSpacing && cs.letterSpacing !== "normal" ? cs.letterSpacing : edCs.letterSpacing;
              const fontWeight = cs.fontWeight || edCs.fontWeight;
              if (fontFamily) input.style.fontFamily = fontFamily;
              if (Number.isFinite(fontSize) && fontSize >= 14 && fontSize <= 24) {
                input.style.fontSize = `${fontSize}px`;
              }
              if (lineHeight && lineHeight !== "normal") input.style.lineHeight = lineHeight;
              if (fontWeight) input.style.fontWeight = fontWeight;
              if (letterSpacing && letterSpacing !== "normal") input.style.letterSpacing = letterSpacing;
            }
          }
          const finish = (v: string | null) => {
            if (done) return;
            done = true;
            m.close();
            resolve(v);
          };
          input.addEventListener("keydown", (e) => {
            const k = e as KeyboardEvent;
            if (k.isComposing || k.keyCode === 229) return;
            if (k.key === "Enter" && (!o.multiline || k.metaKey || k.ctrlKey)) {
              k.preventDefault();
              k.stopPropagation();
              finish(input.value);
            }
          });
          const m = modal({
            title: o.title,
            width: o.width ?? (alignToComposer ? 560 : 460),
            content: o.label ? [h("label", { class: "ggpp-label" }, o.label), input] : [input],
            footer: [button("Cancel", () => finish(null), "ghost"), button("Save", () => finish(input.value), "primary")],
            onClose: () => finish(null),
          });
          setTimeout(() => {
            if (o.multiline && alignToComposer && input instanceof HTMLTextAreaElement && input.scrollHeight > 0) {
              input.style.height = `${Math.min(420, Math.max(156, input.scrollHeight + 4))}px`;
            }
            input.focus();
            try {
              const len = input.value.length;
              input.setSelectionRange(len, len);
            } catch {}
          });
        }),
      switch(checked, onChange, disabled) {
        const el = h("button", {
          class: "ggpp-switch",
          role: "switch",
          type: "button",
          "aria-checked": String(checked),
          disabled: !!disabled,
          onclick: (e: Event) => {
            e.stopPropagation();
            const next = el.getAttribute("aria-checked") !== "true";
            el.setAttribute("aria-checked", String(next));
            onChange(next);
          },
        });
        return el;
      },
      button,
      iconButton: (paths, title, onClick) =>
        h(
          "button",
          {
            class: "ggpp-icon-btn",
            type: "button",
            "data-ggpp-tooltip": title,
            "aria-label": title,
            onclick: onClick,
          },
          icon(paths, 18),
        ),
      tooltip(el, text, placement) {
        if (el.hasAttribute("title")) el.removeAttribute("title");
        if (text) {
          el.setAttribute("data-ggpp-tooltip", text);
          if (placement) el.setAttribute("data-ggpp-tooltip-pos", placement);
          else el.removeAttribute("data-ggpp-tooltip-pos");
          if (!el.getAttribute("aria-label")) el.setAttribute("aria-label", text);
          if (tipAnchor === el && !tipEl.hidden) showTipFor(el);
        } else {
          el.removeAttribute("data-ggpp-tooltip");
          el.removeAttribute("data-ggpp-tooltip-pos");
          if (tipAnchor === el || tipPending === el) hideTip(true);
        }
      },
      menu: openMenu,
      ensureLayer,
      theme: gemini.theme,
    };
    ctx.provide("ui", api);
  },
});
