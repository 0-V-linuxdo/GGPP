import { definePlugin } from "../../shims/types";
import { coerceListSetting } from "../../runtime";
import { debounce, eventElement, h, icon, isVisible } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { isMenuPanelOpen, isNestedOverlayMenu } from "../menus/overlayMenu";
import {
  findEmptySectionHeaderIndices,
  isProtectedGgppRow,
  isSettingsDividerElement,
  isSettingsMenuPanel,
  isSettingsSectionHeader,
  matchBuiltInSettingsItem,
  normalizeSettingsItemLabel,
  SETTINGS_MENU_ITEMS,
  SETTINGS_PANEL_SEL,
  SETTINGS_ROW_SEL,
  shouldHideSettingsItem,
} from "./rules";

export function stepVisibleSettingsIndex(
  currentIndex: number,
  count: number,
  key: "ArrowDown" | "ArrowUp" | "Home" | "End",
): number {
  if (count <= 0) return -1;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown") return currentIndex < 0 || currentIndex >= count ? 0 : (currentIndex + 1) % count;
  return currentIndex < 0 || currentIndex >= count ? count - 1 : (currentIndex - 1 + count) % count;
}

const SMC_HIDDEN_ATTR = "data-ggpp-smc-hidden";
const SMC_HIDDEN_WRAP_ATTR = "data-ggpp-smc-hidden-wrap";
const SMC_ROW_ATTR = "data-ggpp-smc-row";
const SMC_HAS_TRAIL_ATTR = "data-ggpp-smc-has-trail";
const SMC_TRAIL_KIND_ATTR = "data-ggpp-smc-trail";
const SMC_QUICK_HIDE_PANEL_ATTR = "data-ggpp-smc-quick-hide";

export type SettingsTrailingKind = "none" | "icon" | "shortcut" | "switch";

function isSmcHidden(el: {
  classList?: { contains?: (c: string) => boolean };
  getAttribute?: (name: string) => string | null;
  dataset?: { ggppSmcHidden?: string };
}): boolean {
  return (
    !!el.classList?.contains?.("ggpp-smc-hidden") ||
    el.getAttribute?.(SMC_HIDDEN_ATTR) === "1" ||
    el.dataset?.ggppSmcHidden === "1"
  );
}

function setSmcHidden(el: HTMLElement, hidden: boolean): void {
  el.classList.toggle("ggpp-smc-hidden", hidden);
  if (hidden) el.setAttribute(SMC_HIDDEN_ATTR, "1");
  else el.removeAttribute(SMC_HIDDEN_ATTR);
  const p = el.parentElement;
  if (p && (p.tagName === "DIV" || p.tagName === "SPAN" || p.tagName === "LI")) {
    const validWrap =
      p.children.length === 1 &&
      !el.classList.contains("ggpp-native-item") &&
      p.getAttribute("role") !== "menu" &&
      !p.classList.contains("mat-mdc-menu-panel") &&
      !p.classList.contains("mat-mdc-menu-content") &&
      !p.classList.contains("desktop-settings-menu") &&
      p.id !== "ggpp-layer" &&
      p.getAttribute("data-ggpp-smc-ready") !== "1";
    if (hidden && validWrap) {
      if (p.getAttribute(SMC_HIDDEN_WRAP_ATTR) !== "1") p.setAttribute(SMC_HIDDEN_WRAP_ATTR, "1");
    } else if (p.hasAttribute(SMC_HIDDEN_WRAP_ATTR)) {
      p.removeAttribute(SMC_HIDDEN_WRAP_ATTR);
    }
  }
}

export function collectVisibleSettingsRows(panel: ParentNode): HTMLElement[] {
  let rows: HTMLElement[] = [];
  try {
    rows = Array.from(panel.querySelectorAll<HTMLElement>(SETTINGS_ROW_SEL));
  } catch {
    return [];
  }
  return rows.filter((row) => {
    if (row.hidden) return false;
    if (isSmcHidden(row)) return false;
    if (typeof row.closest === "function" && row.closest(".ggpp-smc-revealed-group, .ggpp-smc-hidden-bar")) {
      return false;
    }
    if (row.style?.display === "none") return false;
    if (typeof getComputedStyle === "function" && !isVisible(row)) return false;
    return true;
  });
}

const CSS = `
@keyframes ggpp-smc-reveal-fallback {
  to { opacity: 1; }
}
:is(.cdk-overlay-popover, .cdk-overlay-pane) .desktop-settings-menu:not([data-ggpp-smc-ready="1"]),
:is(.cdk-overlay-popover, .cdk-overlay-pane, [data-base-ui-portal], [data-floating-ui-portal]) :is(.mat-mdc-menu-panel, [role="menu"], gem-menu):has([data-test-id="settings-and-help-button"], [data-test-id="theme-toggle"], [data-test-id="activity-link"], [data-test-id="extensions-link"], [data-test-id="desktop-theme-menu-button"], [data-testid="desktop-theme-menu-button"], [data-test-id="desktop-bard-activity-control"], [data-testid="desktop-bard-activity-control"], [data-test-id="desktop-usage-metrics-button"], [data-testid="desktop-usage-metrics-button"]):not([data-ggpp-smc-ready="1"]) {
  opacity: 0;
  animation: ggpp-smc-reveal-fallback 0s 120ms forwards;
}
.ggpp-smc-hidden:not(.ggpp-native-item),
[${SMC_HIDDEN_ATTR}="1"]:not(.ggpp-native-item),
:is(.cdk-overlay-container, .cdk-overlay-popover, [data-base-ui-portal], [data-floating-ui-portal], .desktop-settings-menu, [role="menu"], gem-menu) :is(div, span, li)[${SMC_HIDDEN_WRAP_ATTR}="1"]:not([role="menu"]):not(.mat-mdc-menu-panel):not(.mat-mdc-menu-content):not(.desktop-settings-menu):not(#ggpp-layer):not([data-ggpp-smc-ready="1"]) {
  display: none !important;
}
:is(.desktop-settings-menu, .mat-mdc-menu-panel.desktop-settings-menu)[${SMC_QUICK_HIDE_PANEL_ATTR}="1"] {
  min-width: 272px;
}
:is([data-base-ui-portal], [data-floating-ui-portal]) [role="menu"][${SMC_QUICK_HIDE_PANEL_ATTR}="1"] {
  min-width: 264px;
}
.ggpp-smc-row,
[${SMC_ROW_ATTR}="1"] {
  position: relative !important;
  --ggpp-smc-fg: var(--ggpp-fg, #1f1f1f);
  --ggpp-smc-fg-2: var(--ggpp-fg-2, #444746);
  --ggpp-smc-btn-hover: var(--ggpp-hover, rgb(68 71 70 / 10%));
}
:where(:root[data-ggpp-theme="dark"], body.dark-theme, html.dark-theme, html[data-color-scheme="dark"], [data-root-style="dark"]) :is(.ggpp-smc-row, [${SMC_ROW_ATTR}="1"]) {
  --ggpp-smc-fg: var(--ggpp-fg, #e3e3e3);
  --ggpp-smc-fg-2: var(--ggpp-fg-2, #c4c7c5);
  --ggpp-smc-btn-hover: var(--ggpp-hover, rgb(227 227 227 / 12%));
}
.ggpp-smc-hide-btn {
  position: absolute;
  right: var(--ggpp-smc-hide-right, 32px);
  top: 50%;
  transform: translateY(-50%);
  width: 24px;
  height: 24px;
  padding: 0;
  margin: 0;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--ggpp-smc-fg-2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s ease, color 0.1s ease, background 0.1s ease;
  z-index: 5;
}
.ggpp-smc-row:not(.ggpp-smc-has-trail) > .ggpp-smc-hide-btn,
[${SMC_ROW_ATTR}="1"]:not([${SMC_HAS_TRAIL_ATTR}="1"]) > .ggpp-smc-hide-btn,
[${SMC_ROW_ATTR}="1"][${SMC_TRAIL_KIND_ATTR}="none"] > .ggpp-smc-hide-btn {
  right: var(--ggpp-smc-hide-right, 10px);
}
[${SMC_ROW_ATTR}="1"][${SMC_TRAIL_KIND_ATTR}="icon"] > .ggpp-smc-hide-btn {
  right: var(--ggpp-smc-hide-right, 32px);
}
[${SMC_ROW_ATTR}="1"][${SMC_TRAIL_KIND_ATTR}="shortcut"] > .ggpp-smc-hide-btn {
  right: var(--ggpp-smc-hide-right, 42px);
}
[${SMC_ROW_ATTR}="1"][${SMC_TRAIL_KIND_ATTR}="switch"] > .ggpp-smc-hide-btn {
  right: var(--ggpp-smc-hide-right, 46px);
}
:is(.ggpp-smc-row, [${SMC_ROW_ATTR}="1"]):hover .menu-item-title-with-trailing-component > .gem-menu-item-label {
  padding-right: 26px;
}
.ggpp-smc-row:hover > .ggpp-smc-hide-btn,
[${SMC_ROW_ATTR}="1"]:hover > .ggpp-smc-hide-btn,
.ggpp-smc-hide-btn:focus-visible {
  opacity: 1;
  pointer-events: auto;
}
.ggpp-smc-hide-btn:hover {
  background: var(--ggpp-smc-btn-hover);
  color: var(--ggpp-smc-fg);
}
.ggpp-smc-hide-btn svg {
  width: 15px;
  height: 15px;
}
.ggpp-smc-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 14px;
  margin-top: 2px;
  border-top: 1px solid var(--ggpp-border-soft, rgb(128 128 128 / 16%));
  font-family: var(--ggpp-font, "Google Sans Text", "Google Sans", Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  font-size: 12px;
  color: var(--ggpp-fg-3, #747775);
}
.ggpp-smc-footer button {
  border: none;
  background: transparent;
  color: var(--ggpp-accent, #0b57d0);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 6px;
}
.ggpp-smc-footer button:hover {
  background: var(--ggpp-hover, rgb(128 128 128 / 10%));
}
.ggpp-smc-revealed-group {
  margin-top: 2px;
  padding: 4px 0 2px;
  border-top: 1px solid var(--ggpp-border-soft, rgb(128 128 128 / 16%));
  font-family: var(--ggpp-font, "Google Sans Text", "Google Sans", Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
}
.ggpp-smc-revealed-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 14px;
  font-size: 13px;
  color: var(--ggpp-fg-2, #444746);
  opacity: 0.78;
  cursor: pointer;
  border-radius: 8px;
  transition: background 0.1s ease, opacity 0.1s ease;
}
.ggpp-smc-revealed-row:hover {
  background: var(--ggpp-hover, rgb(128 128 128 / 10%));
  opacity: 1;
}
.ggpp-smc-revealed-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ggpp-smc-unhide-btn {
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--ggpp-fg-2, #444746);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.ggpp-smc-unhide-btn:hover {
  background: var(--ggpp-hover, rgb(128 128 128 / 14%));
  color: var(--ggpp-accent, #0b57d0);
}
:where(:root[data-ggpp-theme="dark"], body.dark-theme, html.dark-theme, html[data-color-scheme="dark"], [data-root-style="dark"]) .ggpp-smc-footer {
  color: var(--ggpp-fg-3, #8e918f);
}
:where(:root[data-ggpp-theme="dark"], body.dark-theme, html.dark-theme, html[data-color-scheme="dark"], [data-root-style="dark"]) .ggpp-smc-footer button,
:where(:root[data-ggpp-theme="dark"], body.dark-theme, html.dark-theme, html[data-color-scheme="dark"], [data-root-style="dark"]) .ggpp-smc-unhide-btn:hover {
  color: var(--ggpp-accent, #a8c7fa);
}
:where(:root[data-ggpp-theme="dark"], body.dark-theme, html.dark-theme, html[data-color-scheme="dark"], [data-root-style="dark"]) :is(.ggpp-smc-revealed-row, .ggpp-smc-unhide-btn) {
  color: var(--ggpp-fg-2, #c4c7c5);
}
.ggpp-smc-unhide-btn svg {
  width: 14px;
  height: 14px;
}
`;

function buildBuiltInSettingsSchema() {
  const out: Record<string, { type: "boolean"; label: string; description: string; default: boolean }> = {};
  for (const item of SETTINGS_MENU_ITEMS) {
    out[item.key] = {
      type: "boolean",
      label: item.label,
      description: `Hide "${item.label.replace(/^Hide\s+/i, "")}" in Gemini's Settings popup (${item.section}).`,
      default: false,
    };
  }
  return out;
}

const SETTINGS_TRAILING_SWITCH_SEL =
  "mat-slide-toggle, [role='switch'], .mdc-switch, input[type='checkbox'], [class*='slide-toggle' i], [class*='switch' i]:not([class*='ggpp-']), [data-base-ui-switch], [data-checked]:not([role^='menuitem']):not([class*='ggpp-']), [data-unchecked]:not([role^='menuitem']):not([class*='ggpp-']), [data-state='checked']:not([role^='menuitem']):not([class*='ggpp-']), [data-state='unchecked']:not([role^='menuitem']):not([class*='ggpp-']), [aria-checked]:not([role^='menuitem']):not([class*='ggpp-'])";
const SETTINGS_TRAILING_SHORTCUT_SEL = ".shortcut-hint, [class*='shortcut' i], kbd, [data-shortcut], [aria-keyshortcuts]";
const SETTINGS_TRAILING_ICON_SEL =
  ".mat-mdc-menu-submenu-icon, .gem-menu-item-trailing-icon, .gem-menu-item-hover-trailing-icon, .trailing-container, [fonticon='chevron_right'], [data-mat-icon-name='chevron_right'], [fonticon='keyboard_arrow_right'], [data-mat-icon-name='keyboard_arrow_right'], [fonticon='arrow_outward'], [data-mat-icon-name='arrow_outward'], [fonticon='open_in_new'], [data-mat-icon-name='open_in_new']";

const SETTINGS_ICON_NOISE_SEL =
  `mat-icon, gem-icon, svg, [fonticon], [data-mat-icon-name], .google-symbols, .lumi-symbols, .material-icons, .material-symbols-outlined, .material-symbols-rounded, [style*='font-variation-settings'], [class*='ggpp-'], [class*='shortcut' i], .shortcut-hint, kbd, .trailing-container, ${SETTINGS_TRAILING_SWITCH_SEL}`;

export function extractRowText(row: Element): string {
  const rawLabelEl = row.querySelector?.(
    ".gem-menu-item-label, .mat-mdc-menu-item-text, .mdc-list-item__primary-text, [class*='label' i]:not(.mdc-label):not([class*='ggpp-'])",
  );
  const labelEl =
    rawLabelEl && !(rawLabelEl as HTMLElement).closest?.(SETTINGS_TRAILING_SWITCH_SEL) ? rawLabelEl : null;
  if (labelEl) {
    const clone = labelEl.cloneNode(true) as HTMLElement;
    clone.querySelectorAll?.(`${SETTINGS_ICON_NOISE_SEL}, [aria-hidden='true']`).forEach((n) => n.remove());
    const t = normalizeSettingsItemLabel(clone.textContent ?? "");
    if (t) return t;
  }
  const clone = row.cloneNode(true) as HTMLElement;
  clone.querySelectorAll?.(`${SETTINGS_ICON_NOISE_SEL}, [aria-hidden='true']`).forEach((n) => n.remove());
  const stripped = normalizeSettingsItemLabel(clone.textContent ?? "");
  if (stripped) return stripped;

  // Island UI menuitems may wrap visual labels in aria-hidden="true" and expose the label on aria-label.
  const ariaLabel = normalizeSettingsItemLabel(row.getAttribute?.("aria-label") ?? "");
  if (ariaLabel) return ariaLabel;

  const fallbackClone = row.cloneNode(true) as HTMLElement;
  fallbackClone.querySelectorAll?.(SETTINGS_ICON_NOISE_SEL).forEach((n) => n.remove());
  return normalizeSettingsItemLabel(fallbackClone.textContent ?? "");
}

export function detectRowTrailingKind(row: Element): SettingsTrailingKind {
  const role = row.getAttribute?.("role") ?? "";
  if (
    role === "menuitemcheckbox" ||
    role === "switch" ||
    row.classList?.contains?.("p42-settings-toggle-item") ||
    row.hasAttribute?.("data-checked") ||
    row.hasAttribute?.("data-unchecked") ||
    (role !== "menuitemradio" && Boolean(row.getAttribute?.("aria-checked"))) ||
    row.querySelector?.(SETTINGS_TRAILING_SWITCH_SEL)
  ) {
    return "switch";
  }
  if (row.querySelector?.(SETTINGS_TRAILING_SHORTCUT_SEL) || row.getAttribute?.("aria-keyshortcuts")) return "shortcut";
  const rawText = row.textContent ?? "";
  if (/(?:⌘|⌃|⌥|⇧|Ctrl\+|Alt\+|Shift\+)/i.test(rawText)) return "shortcut";
  if (row.getAttribute?.("aria-haspopup") === "menu") return "icon";
  if (row.classList?.contains?.("mat-mdc-menu-item-submenu-trigger")) return "icon";
  if (row.querySelector?.(SETTINGS_TRAILING_ICON_SEL)) return "icon";
  if (/(?:keyboard_arrow_right|chevron_right|arrow_outward|open_in_new)\b/i.test(rawText)) return "icon";
  return "none";
}

function measureTrailingHideButtonOffset(row: HTMLElement, kind: SettingsTrailingKind): number | null {
  if (kind === "none" || typeof row.getBoundingClientRect !== "function") return null;
  const sel =
    kind === "switch"
      ? SETTINGS_TRAILING_SWITCH_SEL
      : kind === "shortcut"
        ? SETTINGS_TRAILING_SHORTCUT_SEL
        : SETTINGS_TRAILING_ICON_SEL;
  const trailEl = row.querySelector<HTMLElement>(sel);
  if (!trailEl || typeof trailEl.getBoundingClientRect !== "function") return null;
  const rr = row.getBoundingClientRect();
  const tr = trailEl.getBoundingClientRect();
  if (rr.width <= 0 || tr.width <= 0) return null;
  const scale = row.offsetWidth > 0 ? rr.width / row.offsetWidth : 1;
  const normScale = scale > 0.2 && scale < 3 ? scale : 1;
  const fromRight = (rr.right - tr.left) / normScale;
  if (!Number.isFinite(fromRight) || fromRight <= 0 || fromRight > 140) return null;
  const minFloor = kind === "switch" ? 44 : kind === "shortcut" ? 42 : 32;
  return Math.max(minFloor, Math.ceil(fromRight + 6));
}

export default definePlugin({
  id: "settingsMenuCleaner",
  name: "SettingsMenuCleaner",
  description: "Hide unwanted items from Gemini's bottom-left Settings popup menu (with one-click hover hide and per-item toggles).",
  tags: ["Declutter"],
  icon: I.eyeOff,
  enabledByDefault: true,
  updated: "2026-12-13",
  dependencies: ["gemini"],
  liveSettings: true,
  settings: {
    quickHideButton: {
      type: "boolean",
      label: "Hover hide button",
      description: "Show a subtle eye-off button when hovering any native Settings menu item to hide it in one click.",
      default: true,
    },
    showRestoreFooter: {
      type: "boolean",
      label: "Show hidden-count footer",
      description: "Show a compact footer bar in the Settings popup when items are hidden so you can temporarily reveal or restore them.",
      default: false,
    },
    ...buildBuiltInSettingsSchema(),
    customHidden: {
      type: "list",
      label: "Extra items to hide",
      description: "Exact menu item labels (one per row) to hide in addition to the switches above.",
      placeholder: "e.g. Location",
      default: [] as string[],
    },
  },
  async start(ctx) {
    ctx.css(CSS);

    const initialQuickHidden = await ctx.data.get<string[]>("quickHidden", []);
    let quickHidden: string[] = Array.isArray(initialQuickHidden)
      ? initialQuickHidden.map((s) => normalizeSettingsItemLabel(String(s)).toLowerCase()).filter(Boolean)
      : [];
    let revealHidden = false;
    let mutating = false;
    let scheduled = false;
    let scanRaf: number | null = null;

    const persistQuick = debounce(() => {
      void ctx.data.set("quickHidden", quickHidden);
    }, 150);
    ctx.cleanup(() => persistQuick.cancel());

    ctx.on("data:changed", ({ key, value }: { key: string; value: unknown }) => {
      if (key !== "settingsMenuCleaner:quickHidden" || !Array.isArray(value)) return;
      quickHidden = value.map((s) => normalizeSettingsItemLabel(String(s)).toLowerCase()).filter(Boolean);
      scheduleScan();
    });

    const getEnabledBuiltInKeys = (): Set<string> => {
      const s = new Set<string>();
      for (const item of SETTINGS_MENU_ITEMS) {
        if (ctx.settings[item.key]) s.add(item.key);
      }
      return s;
    };

    const getCustomHiddenLower = (): Set<string> => {
      const s = new Set<string>(quickHidden);
      for (const name of coerceListSetting(ctx.settings.customHidden)) {
        const clean = normalizeSettingsItemLabel(name).toLowerCase();
        if (clean) s.add(clean);
      }
      return s;
    };

    const hideLabel = (label: string, testId?: string | null) => {
      const def = matchBuiltInSettingsItem(label, { testId });
      if (def) {
        ctx.setSetting(def.key, true);
        scheduleScan();
        return;
      }
      const lower = normalizeSettingsItemLabel(label).toLowerCase();
      if (lower && !quickHidden.includes(lower)) {
        quickHidden = [...quickHidden, lower];
        persistQuick();
        scheduleScan();
      }
    };

    const restoreAll = () => {
      for (const item of SETTINGS_MENU_ITEMS) {
        if (ctx.settings[item.key]) ctx.setSetting(item.key, false);
      }
      if (coerceListSetting(ctx.settings.customHidden).length) {
        ctx.setSetting("customHidden", []);
      }
      if (quickHidden.length) {
        quickHidden = [];
        persistQuick();
      }
      revealHidden = false;
      scheduleScan();
    };

    const preventClose = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };

    let suppressRowClickUntil = 0;
    const onWindowClickCapture = (e: MouseEvent) => {
      if (Date.now() >= suppressRowClickUntil) return;
      if (eventElement(e.target)?.closest?.("#ggpp-layer, .ggpp-backdrop, .ggpp-modal")) return;
      suppressRowClickUntil = 0;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    };
    window.addEventListener("click", onWindowClickCapture, true);
    ctx.cleanup(() => window.removeEventListener("click", onWindowClickCapture, true));

    const onMenuKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
      const targetEl = eventElement(e.target);
      if (targetEl?.closest?.("#ggpp-layer, .ggpp-backdrop, .ggpp-modal")) return;
      const openPanel = Array.from(document.querySelectorAll<HTMLElement>(SETTINGS_PANEL_SEL)).find(
        (p) => isVisible(p) && isSettingsMenuPanel(p) && !isNestedOverlayMenu(p, document),
      );
      if (!openPanel || !openPanel.querySelector(`.ggpp-smc-hidden, [${SMC_HIDDEN_ATTR}='1']`)) return;
      const rows = collectVisibleSettingsRows(openPanel);
      if (!rows.length) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      const activeEl = (document.activeElement as HTMLElement | null)?.closest?.<HTMLElement>(SETTINGS_ROW_SEL) ?? null;
      const curIdx = activeEl ? rows.indexOf(activeEl) : -1;
      const nextIdx = stepVisibleSettingsIndex(curIdx, rows.length, e.key);
      if (nextIdx >= 0) rows[nextIdx].focus();
    };
    window.addEventListener("keydown", onMenuKeyDown, true);
    ctx.cleanup(() => window.removeEventListener("keydown", onMenuKeyDown, true));

    function processPanel(panel: HTMLElement) {
      if (isNestedOverlayMenu(panel, document)) return;

      const enabledKeys = getEnabledBuiltInKeys();
      const customLower = getCustomHiddenLower();
      const rows = Array.from(panel.querySelectorAll<HTMLElement>(SETTINGS_ROW_SEL));
      if (!rows.length) return;

      // Track hidden state per row and organize by parent to collapse empty section headers.
      const rowHiddenMap = new Map<HTMLElement, boolean>();
      const parents = new Set<HTMLElement>();
      let hiddenCount = 0;
      const hiddenRows: { el: HTMLElement; label: string; testId: string | null }[] = [];

      if (ctx.settings.quickHideButton) panel.setAttribute(SMC_QUICK_HIDE_PANEL_ATTR, "1");
      else panel.removeAttribute(SMC_QUICK_HIDE_PANEL_ATTR);

      for (const row of rows) {
        const label = extractRowText(row);
        const testId = row.getAttribute("data-test-id") ?? row.getAttribute("data-testid");
        if (!label || isProtectedGgppRow(row, label)) {
          row.classList.remove("ggpp-smc-hidden", "ggpp-smc-row", "ggpp-smc-has-trail");
          row.removeAttribute(SMC_HIDDEN_ATTR);
          row.parentElement?.removeAttribute(SMC_HIDDEN_WRAP_ATTR);
          row.removeAttribute(SMC_ROW_ATTR);
          row.removeAttribute(SMC_HAS_TRAIL_ATTR);
          row.removeAttribute(SMC_TRAIL_KIND_ATTR);
          row.style?.removeProperty?.("--ggpp-smc-hide-right");
          row.querySelector(":scope > .ggpp-smc-hide-btn")?.remove();
          rowHiddenMap.set(row, false);
          if (row.parentElement) parents.add(row.parentElement);
          continue;
        }

        const hidden = shouldHideSettingsItem(label, enabledKeys, customLower, { testId });
        if (hidden) {
          hiddenCount++;
          hiddenRows.push({ el: row, label, testId });
        }
        setSmcHidden(row, hidden);
        rowHiddenMap.set(row, hidden);
        if (row.parentElement) parents.add(row.parentElement);

        const existingBtn = row.querySelector<HTMLElement>(":scope > .ggpp-smc-hide-btn");
        if (ctx.settings.quickHideButton && !hidden) {
          const trailKind = detectRowTrailingKind(row);
          const hasTrail = trailKind !== "none";
          row.classList.add("ggpp-smc-row");
          row.setAttribute(SMC_ROW_ATTR, "1");
          row.setAttribute(SMC_TRAIL_KIND_ATTR, trailKind);
          row.classList.toggle("ggpp-smc-has-trail", hasTrail);
          if (hasTrail) row.setAttribute(SMC_HAS_TRAIL_ATTR, "1");
          else row.removeAttribute(SMC_HAS_TRAIL_ATTR);
          const measuredRight = measureTrailingHideButtonOffset(row, trailKind);
          if (measuredRight !== null) {
            row.style?.setProperty?.("--ggpp-smc-hide-right", `${measuredRight}px`);
          } else {
            row.style?.removeProperty?.("--ggpp-smc-hide-right");
          }
          const btnSig = `${label}|${hidden ? 1 : 0}`;
          if (!existingBtn || existingBtn.dataset.ggppSmcSig !== btnSig) {
            existingBtn?.remove();
            const btn = h(
              "span",
              {
                role: "button",
                tabindex: "0",
                class: "ggpp-smc-hide-btn",
                dataset: { ggppSmcSig: btnSig },
                "aria-label": hidden ? `Unhide ${label}` : `Hide ${label}`,
                "data-ggpp-tooltip": hidden ? `Unhide ${label}` : `Hide ${label}`,
                "data-ggpp-tooltip-pos": "above",
              },
              icon(I.eyeOff, 13),
            );
            const runHideAction = () => {
              if (hidden) {
                const def = matchBuiltInSettingsItem(label, { testId });
                if (def && ctx.settings[def.key]) ctx.setSetting(def.key, false);
                const lower = normalizeSettingsItemLabel(label).toLowerCase();
                if (quickHidden.includes(lower)) {
                  quickHidden = quickHidden.filter((x) => x !== lower);
                  persistQuick();
                }
                scan();
              } else {
                hideLabel(label, testId);
              }
            };
            let lastPointerTriggerAt = 0;
            btn.addEventListener("pointerdown", (e: PointerEvent) => {
              if (e.button !== 0) return;
              e.preventDefault();
              e.stopPropagation();
              e.stopImmediatePropagation();
              lastPointerTriggerAt = Date.now();
              suppressRowClickUntil = lastPointerTriggerAt + 450;
              runHideAction();
            });
            btn.addEventListener("mousedown", (e: MouseEvent) => {
              e.preventDefault();
              e.stopPropagation();
              e.stopImmediatePropagation();
            });
            btn.addEventListener("click", (e: MouseEvent) => {
              e.preventDefault();
              e.stopPropagation();
              e.stopImmediatePropagation();
              if (Date.now() - lastPointerTriggerAt < 500) return;
              runHideAction();
            });
            btn.addEventListener("keydown", (e: KeyboardEvent) => {
              if (e.key !== "Enter" && e.key !== " ") return;
              e.preventDefault();
              e.stopPropagation();
              e.stopImmediatePropagation();
              runHideAction();
            });
            row.append(btn);
          }
        } else {
          existingBtn?.remove();
          row.classList.remove("ggpp-smc-row", "ggpp-smc-has-trail");
          row.removeAttribute(SMC_ROW_ATTR);
          row.removeAttribute(SMC_HAS_TRAIL_ATTR);
          row.removeAttribute(SMC_TRAIL_KIND_ATTR);
          row.style?.removeProperty?.("--ggpp-smc-hide-right");
        }
      }

      // Hide section headers whose items are all hidden.
      for (const parent of parents) {
        const children = Array.from(parent.children) as HTMLElement[];
        const classified = children.map((child) => {
          if (rowHiddenMap.has(child)) {
            return { kind: "item" as const, hidden: !!rowHiddenMap.get(child) };
          }
          if (isSettingsSectionHeader(child)) {
            return { kind: "header" as const };
          }
          return { kind: "other" as const };
        });
        const emptyHeaderIndices = findEmptySectionHeaderIndices(classified);
        children.forEach((child, idx) => {
          if (classified[idx].kind === "header") {
            setSmcHidden(child, emptyHeaderIndices.has(idx));
          }
        });
        // Hide orphaned native dividers (leading, trailing right before GG++ footer/revealed group, or consecutive).
        let seenVisible = false;
        let prevVisibleWasDivider = false;
        const dividerOrphan = new Set<number>();
        const isDiv = children.map((c) => isSettingsDividerElement(c));
        const isFooterEl = (c: HTMLElement) =>
          c.classList.contains("ggpp-smc-footer") || c.classList.contains("ggpp-smc-revealed-group");
        for (let i = 0; i < children.length; i++) {
          const c = children[i];
          if (isFooterEl(c)) continue;
          if (isDiv[i]) {
            if (!seenVisible || prevVisibleWasDivider) dividerOrphan.add(i);
            else prevVisibleWasDivider = true;
            continue;
          }
          if (!isSmcHidden(c)) {
            seenVisible = true;
            prevVisibleWasDivider = false;
          }
        }
        let hasVisibleAfter = false;
        for (let i = children.length - 1; i >= 0; i--) {
          const c = children[i];
          if (isFooterEl(c)) continue;
          if (isDiv[i]) {
            if (!hasVisibleAfter) dividerOrphan.add(i);
            continue;
          }
          if (!isSmcHidden(c)) hasVisibleAfter = true;
        }
        children.forEach((child, idx) => {
          if (isDiv[idx]) setSmcHidden(child, dividerOrphan.has(idx));
        });
      }

      const host = panel.querySelector<HTMLElement>(".mat-mdc-menu-content") ?? panel;
      const existingRevealed = host.querySelector<HTMLElement>(":scope > .ggpp-smc-revealed-group");
      const existingFooter = panel.querySelector<HTMLElement>(".ggpp-smc-footer");

      // Render revealed hidden settings items at the bottom (right above the footer bar) so showing them never jumps the menu.
      if (ctx.settings.showRestoreFooter && revealHidden && hiddenRows.length > 0) {
        const revSig = hiddenRows.map((r) => r.label).join("|");
        if (!existingRevealed || existingRevealed.dataset.ggppSmcSig !== revSig) {
          existingRevealed?.remove();
          const revGroup = h("div", {
            class: "ggpp-smc-revealed-group",
            dataset: { ggppSmcSig: revSig },
            onpointerdown: preventClose,
            onmousedown: preventClose,
          });
          for (const item of hiddenRows) {
            const unhideBtn = h(
              "button",
              {
                type: "button",
                class: "ggpp-smc-unhide-btn",
                "aria-label": `Unhide ${item.label}`,
                "data-ggpp-tooltip": `Unhide ${item.label}`,
                "data-ggpp-tooltip-pos": "above",
                onpointerdown: preventClose,
                onmousedown: preventClose,
                onclick: (e: MouseEvent) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const def = matchBuiltInSettingsItem(item.label, { testId: item.testId });
                  if (def && ctx.settings[def.key]) ctx.setSetting(def.key, false);
                  const lower = normalizeSettingsItemLabel(item.label).toLowerCase();
                  if (quickHidden.includes(lower)) {
                    quickHidden = quickHidden.filter((x) => x !== lower);
                    persistQuick();
                  }
                  scan();
                },
              },
              icon(I.eyeOff, 14),
            );
            const revRow = h(
              "div",
              {
                class: "ggpp-smc-revealed-row",
                onpointerdown: preventClose,
                onmousedown: preventClose,
                onclick: (e: MouseEvent) => {
                  if ((e.target as Element | null)?.closest?.(".ggpp-smc-unhide-btn")) return;
                  e.preventDefault();
                  e.stopPropagation();
                  item.el.click();
                },
              },
              h("span", { class: "ggpp-smc-revealed-label" }, item.label),
              unhideBtn,
            );
            revGroup.append(revRow);
          }
          if (existingFooter && existingFooter.parentElement === host) existingFooter.before(revGroup);
          else host.append(revGroup);
        }
      } else {
        existingRevealed?.remove();
      }

      // Optional restore footer bar updated in-place so clicking Show / Hide again never drops the button mid-click.
      if (ctx.settings.showRestoreFooter && hiddenCount > 0) {
        if (!existingFooter) {
          const countSpan = h("span", { class: "ggpp-smc-footer-count" }, `${hiddenCount} hidden`);
          const toggleBtn = h(
            "button",
            {
              type: "button",
              class: "ggpp-smc-footer-toggle",
              onpointerdown: preventClose,
              onmousedown: preventClose,
              onclick: (e: MouseEvent) => {
                e.preventDefault();
                e.stopPropagation();
                revealHidden = !revealHidden;
                scan();
              },
            },
            revealHidden ? "Hide again" : "Show",
          );
          const restoreBtn = h(
            "button",
            {
              type: "button",
              class: "ggpp-smc-footer-restore",
              onpointerdown: preventClose,
              onmousedown: preventClose,
              onclick: (e: MouseEvent) => {
                e.preventDefault();
                e.stopPropagation();
                restoreAll();
              },
            },
            "Restore all",
          );
          const footer = h(
            "div",
            {
              class: "ggpp-smc-footer",
              onpointerdown: preventClose,
              onmousedown: preventClose,
            },
            countSpan,
            h("div", null, toggleBtn, restoreBtn),
          );
          host.append(footer);
        } else {
          const countSpan = existingFooter.querySelector<HTMLElement>(".ggpp-smc-footer-count");
          const nextCount = `${hiddenCount} hidden`;
          if (countSpan && countSpan.textContent !== nextCount) countSpan.textContent = nextCount;
          const toggleBtn = existingFooter.querySelector<HTMLElement>(".ggpp-smc-footer-toggle");
          const nextToggle = revealHidden ? "Hide again" : "Show";
          if (toggleBtn && toggleBtn.textContent !== nextToggle) toggleBtn.textContent = nextToggle;
        }
      } else {
        existingFooter?.remove();
      }
      panel.setAttribute("data-ggpp-smc-ready", "1");
    }

    function scan() {
      scheduled = false;
      if (mutating) return;
      document.querySelectorAll<HTMLElement>("[data-ggpp-smc-ready='1']").forEach((p) => {
        if (!isMenuPanelOpen(p)) p.removeAttribute("data-ggpp-smc-ready");
      });
      const panels = Array.from(document.querySelectorAll<HTMLElement>(SETTINGS_PANEL_SEL)).filter(
        (p) => isMenuPanelOpen(p) && getComputedStyle(p).display !== "none" && isSettingsMenuPanel(p),
      );
      if (!panels.length) {
        revealHidden = false;
        return;
      }
      const panelSet = new Set(panels);
      const roots = panels.filter((p) => {
        let cur = p.parentElement;
        while (cur) {
          if (panelSet.has(cur)) return false;
          cur = cur.parentElement;
        }
        return true;
      });
      mutating = true;
      try {
        for (const p of roots) processPanel(p);
      } finally {
        mutating = false;
      }
    }

    function scheduleScan() {
      if (scheduled) return;
      scheduled = true;
      scanRaf = requestAnimationFrame(() => {
        scanRaf = null;
        scan();
      });
    }

    const isNoiseNode = (n: Node) =>
      n.nodeType === 1 &&
      ((n as Element).classList?.contains("mat-ripple-element") ||
        (n as Element).classList?.contains("ggpp-smc-hide-btn"));

    const SKIP_MUTATION_SEL =
      "[data-chat-scrollport], [data-chat-composer-dock], [data-lexical-editor], infinite-scroller, message-content, [data-model-response-turn-id]";
    const OVERLAY_NODE_SEL =
      ".cdk-overlay-pane, .mat-mdc-menu-panel, gem-menu, [role='menu'], [data-base-ui-portal], [data-floating-ui-portal]";

    const nodeMatchesOverlay = (n: Node): boolean =>
      n.nodeType === 1 &&
      Boolean((n as Element).matches?.(OVERLAY_NODE_SEL) || (n as Element).querySelector?.("[role='menu']"));

    const isOverlayMutation = (r: MutationRecord): boolean => {
      const t = r.target as Element | null;
      if (
        t?.closest?.(
          ".cdk-overlay-container, [data-base-ui-portal], [data-floating-ui-portal], .desktop-settings-menu, [data-ggpp-smc-ready='1']",
        )
      ) {
        return true;
      }
      const added = r.addedNodes;
      for (let i = 0; i < added.length; i++) {
        if (nodeMatchesOverlay(added[i])) return true;
      }
      const removed = r.removedNodes;
      for (let i = 0; i < removed.length; i++) {
        if (nodeMatchesOverlay(removed[i])) return true;
      }
      return false;
    };

    const mo = new MutationObserver((records) => {
      if (mutating) return;
      let urgentOverlay = false;
      let lastTarget: Node | null = null;
      let lastSkip = false;
      for (let idx = 0; idx < records.length; idx++) {
        const r = records[idx];
        if (r.target !== lastTarget) {
          lastTarget = r.target;
          const targetEl = r.target as Element | null;
          lastSkip = Boolean(targetEl?.closest?.(SKIP_MUTATION_SEL));
        }
        if (lastSkip) continue;
        let hit = false;
        const added = r.addedNodes;
        for (let i = 0; i < added.length; i++) {
          if (!isNoiseNode(added[i])) { hit = true; break; }
        }
        if (!hit) {
          const removed = r.removedNodes;
          for (let i = 0; i < removed.length; i++) {
            if (!isNoiseNode(removed[i])) { hit = true; break; }
          }
        }
        if (hit && isOverlayMutation(r)) {
          urgentOverlay = true;
          break;
        }
      }
      if (urgentOverlay) {
        const hasPopover = !!document.querySelector(".cdk-overlay-popover gem-menu, .cdk-overlay-popover [role='menu']");
        if (!hasPopover) scan();
        scheduleScan();
      }
    });
    const smcObserveRoot = document.body ?? document.documentElement;
    if (smcObserveRoot) {
      mo.observe(smcObserveRoot, { childList: true, subtree: true });
    }
    scheduleScan();

    ctx.on("settings:settingsMenuCleaner", () => scheduleScan());

    ctx.cleanup(() => {
      mo.disconnect();
      if (scanRaf !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(scanRaf);
        scanRaf = null;
      }
      document.querySelectorAll(".ggpp-smc-hide-btn, .ggpp-smc-revealed-group, .ggpp-smc-footer").forEach((el) => el.remove());
      document
        .querySelectorAll(`.ggpp-smc-hidden, .ggpp-smc-row, .ggpp-smc-has-trail, [${SMC_HIDDEN_ATTR}], [${SMC_ROW_ATTR}], [${SMC_HAS_TRAIL_ATTR}], [${SMC_TRAIL_KIND_ATTR}], [${SMC_QUICK_HIDE_PANEL_ATTR}], [data-ggpp-smc-ready]`)
        .forEach((el) => {
          el.classList.remove("ggpp-smc-hidden", "ggpp-smc-row", "ggpp-smc-has-trail");
          el.removeAttribute(SMC_HIDDEN_ATTR);
          el.removeAttribute(SMC_ROW_ATTR);
          el.removeAttribute(SMC_HAS_TRAIL_ATTR);
          el.removeAttribute(SMC_TRAIL_KIND_ATTR);
          el.removeAttribute(SMC_QUICK_HIDE_PANEL_ATTR);
          el.removeAttribute("data-ggpp-smc-ready");
          (el as HTMLElement).style?.removeProperty?.("--ggpp-smc-hide-right");
        });
    });
  },
});
