/** Gemini / Angular Material overlay menus. Nested CDK submenus are sibling panes, not DOM children. */
export const MENU_PANEL_SEL =
  "gem-menu, .mat-mdc-menu-panel, [role='menu'], [data-base-ui-portal] [role='listbox'], [data-floating-ui-portal] [role='listbox']";

/**
 * True when a `role="menu"` panel belongs to GG++ itself, Gemini's `@` mentions popup
 * (classic or Island UI `#at-mentions-v2-panel`), composer upload menu, or toolbox drawer,
 * and therefore must NOT be intercepted or populated by the `menus` plugin.
 */
export function isExcludedMenuPanel(
  panel: Pick<Element, "tagName" | "classList" | "getAttribute" | "closest" | "querySelector">,
): boolean {
  if (
    panel.closest?.(
      "#ggpp-layer, #at-mentions-v2-panel, [id^='at-mentions-'], at-mentions-menu, at-mention-menu, mention-menu, .simplified-input-menu, toolbox-drawer, .toolbox-drawer-menu, .at-mentions-v2-panel, .at-mentions-menu-redesign-panel",
    )
  ) {
    return true;
  }
  if (
    panel.classList?.contains("ggpp-native-flyout") ||
    panel.classList?.contains("simplified-input-menu") ||
    (panel.tagName ?? "").toLowerCase().includes("mention")
  ) {
    return true;
  }
  if (panel.getAttribute?.("data-ggpp-thinking-submenu") === "1") return true;
  const ariaLabel = panel.getAttribute?.("aria-label")?.trim() ?? "";
  if (/^(?:mentions?|提及)$/i.test(ariaLabel)) return true;
  if (panel.querySelector?.("[id^='at-mentions-v2-'], .at-mentions-v2-item")) return true;
  return false;
}

function cssIdent(id: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(id);
  return id.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function asEl(n: EventTarget | null | undefined): HTMLElement | null {
  if (!n || typeof (n as HTMLElement).getAttribute !== "function") return null;
  return n as HTMLElement;
}

export function overlayHost(panel: HTMLElement): HTMLElement | null {
  return asEl(
    panel.closest(
      ".cdk-overlay-pane, .cdk-overlay-popover, .cdk-overlay-connected-position-bounding-box, [data-base-ui-portal], [data-floating-ui-portal], [data-side]",
    ),
  );
}

export function isMenuPanelOpen(panel: HTMLElement): boolean {
  if (panel.getAttribute("data-visible") === "false") return false;
  if (panel.getAttribute("aria-hidden") === "true") return false;
  if (panel.hidden) return false;
  const host = overlayHost(panel);
  if (host?.getAttribute("aria-hidden") === "true") return false;
  if (host?.getAttribute("data-visible") === "false") return false;
  const popover = asEl(panel.closest?.(".cdk-overlay-popover[popover], [popover]"));
  if (popover && typeof popover.matches === "function") {
    try {
      if (!popover.matches(":popover-open")) return false;
    } catch {
      /* ignore test DOMs without :popover-open support */
    }
  }
  return true;
}

/** Root menu owned by a page control via aria-controls / aria-owns. */
export function menuOwnedByTrigger(trigger: HTMLElement | null, root: ParentNode = document): HTMLElement | null {
  if (!trigger || trigger.closest(MENU_PANEL_SEL)) return null;
  const controls = trigger.getAttribute("aria-controls") || trigger.getAttribute("aria-owns");
  if (!controls) return null;
  for (const one of controls.trim().split(/\s+/)) {
    if (!one) continue;
    const el = asEl(root.querySelector(`#${cssIdent(one)}`));
    const menu = asEl(el?.closest(MENU_PANEL_SEL) ?? null);
    if (menu) return menu;
  }
  return null;
}

/**
 * True when `panel` is a nested overlay (Help / Location flyouts, conversation submenus)
 * rather than a root menu opened from a page control.
 *
 * Hover-opened CDK submenus often have no lastMenuTrigger (remember() used to
 * ignore pointerover / menuitems) and mismatched aria-controls. A later overlay
 * is not nested just because another root (Settings vs conversation ⋮) is still
 * open — only when a menuitem opened it, or the page trigger already owns a
 * different open menu.
 */
export function isNestedOverlayMenu(
  panel: HTMLElement,
  root: ParentNode = document,
  menuTrigger: HTMLElement | null = null,
  pageTrigger: HTMLElement | null = null,
): boolean {
  if (panel.closest("#ggpp-layer") || panel.classList?.contains("ggpp-native-flyout")) return true;
  if (panel.parentElement?.closest(MENU_PANEL_SEL)) return true;
  if (menuTrigger) {
    const ownerMenu = asEl(menuTrigger.closest(MENU_PANEL_SEL));
    if (ownerMenu && ownerMenu !== panel && isMenuPanelOpen(ownerMenu)) return true;
  }
  const owned = menuOwnedByTrigger(pageTrigger, root);
  if (owned && owned !== panel && isMenuPanelOpen(owned) && !owned.contains(panel) && !panel.contains(owned)) {
    return true;
  }
  const id = panel.id;
  if (id) {
    const owner = asEl(root.querySelector(`[aria-controls="${cssIdent(id)}"], [aria-owns="${cssIdent(id)}"]`));
    const ownerMenu = owner?.closest(MENU_PANEL_SEL);
    if (ownerMenu && ownerMenu !== panel) return true;
  }
  for (const node of root.querySelectorAll(MENU_PANEL_SEL)) {
    const other = asEl(node);
    if (!other || other === panel) continue;
    if (other.closest("#ggpp-layer") || other.classList?.contains("ggpp-native-flyout")) continue;
    if (other.contains(panel) || panel.contains(other)) continue;
    if (!isMenuPanelOpen(other)) continue;
    let submenuOpen = false;
    for (const exp of other.querySelectorAll("[aria-expanded='true']")) {
      const expanded = asEl(exp);
      if (!expanded || panel.contains(expanded)) continue;
      submenuOpen = true;
      const controls = expanded.getAttribute("aria-controls") || expanded.getAttribute("aria-owns");
      if (id && controls === id) return true;
    }
    if (!submenuOpen) continue;
    // Independent second root: the current page control owns this panel.
    if (owned === panel) continue;
    const pane = overlayHost(panel);
    const otherPane = overlayHost(other);
    if (
      pane &&
      otherPane &&
      pane !== otherPane &&
      (otherPane.compareDocumentPosition(pane) & 4 /* Node.DOCUMENT_POSITION_FOLLOWING */)
    ) {
      return true;
    }
  }
  return false;
}
