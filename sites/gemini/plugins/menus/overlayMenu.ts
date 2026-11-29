/** Gemini / Angular Material overlay menus. Nested CDK submenus are sibling panes, not DOM children. */
export const MENU_PANEL_SEL = "gem-menu, .mat-mdc-menu-panel, [role='menu']";

function cssIdent(id: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(id);
  return id.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function asEl(n: EventTarget | null | undefined): HTMLElement | null {
  if (!n || typeof (n as HTMLElement).getAttribute !== "function") return null;
  return n as HTMLElement;
}

export function overlayHost(panel: HTMLElement): HTMLElement | null {
  return asEl(panel.closest(".cdk-overlay-pane, .cdk-overlay-connected-position-bounding-box"));
}

export function isMenuPanelOpen(panel: HTMLElement): boolean {
  if (panel.getAttribute("data-visible") === "false") return false;
  if (panel.getAttribute("aria-hidden") === "true") return false;
  if (panel.hidden) return false;
  const host = overlayHost(panel);
  if (host?.getAttribute("aria-hidden") === "true") return false;
  if (host?.getAttribute("data-visible") === "false") return false;
  return true;
}

/**
 * True when `panel` is a nested overlay (Help / Location flyouts, conversation submenus)
 * rather than the root menu opened from a page control.
 */
export function isNestedOverlayMenu(panel: HTMLElement, root: ParentNode = document): boolean {
  if (panel.closest("#ggpp-layer")) return true;
  if (panel.parentElement?.closest(MENU_PANEL_SEL)) return true;
  const id = panel.id;
  if (id) {
    const owner = asEl(root.querySelector(`[aria-controls="${cssIdent(id)}"], [aria-owns="${cssIdent(id)}"]`));
    const ownerMenu = owner?.closest(MENU_PANEL_SEL);
    if (ownerMenu && ownerMenu !== panel) return true;
  }
  for (const node of root.querySelectorAll(MENU_PANEL_SEL)) {
    const other = asEl(node);
    if (!other || other === panel) continue;
    if (other.closest("#ggpp-layer")) continue;
    if (other.contains(panel) || panel.contains(other)) continue;
    if (!isMenuPanelOpen(other)) continue;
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
    if (other.querySelector(".ggpp-native-item")) return true;
    const expanded = other.querySelector("[aria-expanded='true']");
    if (expanded && !panel.contains(expanded)) return true;
  }
  return false;
}
