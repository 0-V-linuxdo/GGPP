/** Chrome + placement for GG++ flyouts that sit beside Gemini's own menus. */

export const NATIVE_FLYOUT_CLASS = "ggpp-native-flyout";

export const NATIVE_FLYOUT_TOKENS = [
  "--mat-menu-container-color",
  "--mat-menu-container-shape",
  "--mat-menu-container-elevation-shadow",
  "--mat-menu-item-label-text-color",
  "--mat-menu-item-label-text-size",
  "--mat-menu-item-label-text-weight",
  "--mat-menu-item-label-text-tracking",
  "--mat-menu-item-label-text-line-height",
  "--mat-menu-item-label-text-font",
  "--mat-menu-item-icon-color",
  "--mat-menu-item-hover-state-layer-color",
  "--mat-menu-item-focus-state-layer-color",
  "--gem-sys-color--surface-container",
  "--gem-sys-color--surface-container-high",
  "--gem-sys-color--surface-container-highest",
  "--gem-sys-color--surface-container-low",
  "--gem-sys-color--surface-container-lowest",
  "--gem-sys-color--on-surface",
  "--gem-sys-color--on-surface-variant",
  "--gem-sys-color--outline-variant",
] as const;

const TOKEN = /^--(?:mat-menu|mdc-menu|mat-sys|gem-sys-color|gem-sys)/;
const PANEL_CLASS = /^(mat-mdc-menu-panel|ia-redesign|lm-menu-theme|p42-enabled|ng-star-inserted|lm-menu)/;

export function isNativeFlyoutPanelClass(name: string): boolean {
  return PANEL_CLASS.test(name);
}

/** Nested Help/Theme/Location density. Root Settings clones bring 48px/24px tokens. */
export const NATIVE_NESTED_ITEM_DENSITY: Record<string, string> = {
  "--mat-menu-item-container-height": "36px",
  "--mdc-list-list-item-one-line-container-height": "36px",
  "--mdc-list-list-item-leading-icon-size": "20px",
  "--mdc-list-list-item-trailing-icon-size": "20px",
  "--mat-menu-item-icon-size": "20px",
};

export const NATIVE_FLYOUT_CSS = `
#ggpp-layer .${NATIVE_FLYOUT_CLASS} {
  position: fixed;
  z-index: 2147483045;
  width: max-content;
  min-width: 112px;
  max-width: min(360px, calc(100vw - 16px));
  max-height: 60vh;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  box-sizing: border-box;
  --mat-menu-item-container-height: 36px;
  --mdc-list-list-item-one-line-container-height: 36px;
  --mdc-list-list-item-leading-icon-size: 20px;
  --mdc-list-list-item-trailing-icon-size: 20px;
  --mat-menu-item-icon-size: 20px;
}
#ggpp-layer .${NATIVE_FLYOUT_CLASS} > .mat-mdc-menu-content,
#ggpp-layer .${NATIVE_FLYOUT_CLASS} > gem-menu-content,
#ggpp-layer .${NATIVE_FLYOUT_CLASS} > .gem-menu-content {
  padding: 8px 0;
  display: block;
}
#ggpp-layer .${NATIVE_FLYOUT_CLASS} > .mat-mdc-menu-content:has(.ggpp-native-inner-row) {
  padding: 8px;
}
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-item[role="menuitem"],
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-item.mat-mdc-menu-item,
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-item.mdc-list-item {
  display: flex;
  align-items: center;
  height: 36px;
  min-height: 36px;
  max-height: 36px;
  padding: 0 8px;
  margin: 0;
  width: 100%;
  box-sizing: border-box;
  border-radius: 9999px;
  overflow: hidden;
  font-family: var(--mat-menu-item-label-text-font, inherit);
  font-size: var(--mat-menu-item-label-text-size, 14px);
  font-weight: var(--mat-menu-item-label-text-weight, 400);
  line-height: var(--mat-menu-item-label-text-line-height, 20px);
  color: var(--mat-menu-item-label-text-color, var(--gem-sys-color--on-surface, inherit));
}
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-item[role="menuitem"] .mat-mdc-menu-item-text {
  display: flex;
  align-items: center;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-item[role="menuitem"]:hover,
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-item[role="menuitem"].cdk-mouse-focused,
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-item[role="menuitem"][data-highlighted],
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-item[role="menuitem"][aria-expanded="true"] {
  background-color: var(--mat-menu-item-hover-state-layer-color, color-mix(in srgb, currentColor 8%, transparent));
}
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-item .mdc-list-item__start,
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-item .leading-container,
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-item gem-icon:not(.gem-menu-item-trailing-icon),
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .gem-menu-item-icon:not(.gem-menu-item-trailing-icon),
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-icon {
  display: inline-grid;
  place-items: center;
  flex: none;
  align-self: center;
  width: 20px;
  height: 20px;
  min-width: 20px;
  min-height: 20px;
  max-width: 20px;
  max-height: 20px;
  margin: 0;
  margin-inline-end: 12px;
  overflow: hidden;
  font-size: 20px;
  line-height: 20px;
  color: var(--mat-menu-item-icon-color, currentColor);
}
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-inner-row > :is(.gem-menu-item-icon, .ggpp-native-icon, gem-icon):not(.gem-menu-item-trailing-icon) {
  margin-inline-end: 0;
}
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-item :is(.mdc-list-item__start, .leading-container):empty {
  display: none;
  width: 0;
  min-width: 0;
  margin: 0;
}
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .gem-menu-item-trailing-icon {
  display: inline-grid;
  place-items: center;
  margin: 0;
  margin-inline-start: auto;
  flex: none;
  width: 20px;
  height: 20px;
  min-width: 20px;
  min-height: 20px;
  max-width: 20px;
  max-height: 20px;
  overflow: hidden;
  font-size: 20px;
  line-height: 20px;
  color: var(--mat-menu-item-icon-color, currentColor);
}
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-item mat-icon,
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-item .lm-icon-m,
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-item .lm-icon-l,
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-item .lm-icon-s,
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-item .lm-icon-xl,
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-icon svg,
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .ggpp-native-item svg.ggpp-icon {
  width: 20px;
  height: 20px;
  min-width: 20px;
  min-height: 20px;
  max-width: 20px;
  max-height: 20px;
  font-size: 20px;
  line-height: 20px;
  display: block;
  overflow: hidden;
}
#ggpp-layer .${NATIVE_FLYOUT_CLASS} mat-icon.lumi-symbols,
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .mat-icon.lumi-symbols {
  font-family: "Luminous Symbols", "Google Symbols", "Material Symbols Outlined", "lumi-symbols" !important;
  font-feature-settings: "liga";
  font-variation-settings: "FILL" 0, "GRAD" 0, "ROND" 100, "opsz" 20, "wght" 340;
  -webkit-font-smoothing: antialiased;
}
#ggpp-layer .${NATIVE_FLYOUT_CLASS} mat-icon.lumi-symbols[fonticon]:empty::before,
#ggpp-layer .${NATIVE_FLYOUT_CLASS} .mat-icon.lumi-symbols[fonticon]:empty::before {
  content: attr(fonticon);
}
.ggpp-native-heading {
  padding: 8px 16px 4px;
  font: 500 12px/16px inherit;
  color: var(--mat-menu-item-label-text-color, var(--gem-sys-color--on-surface-variant, currentColor));
  opacity: 0.72;
  cursor: default;
}
`;

export function isOpaqueColor(value: string | null | undefined): boolean {
  const v = String(value ?? "").trim().toLowerCase();
  if (!v || v === "transparent" || v === "none" || v === "inherit" || v === "initial") return false;
  if (/^rgba?\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0(?:\.0+)?\s*\)$/.test(v)) return false;
  if (/^#(?:0000|00000000)$/.test(v)) return false;
  if (/^hsla?\([^)]*,\s*0(?:\.0+)?\s*\)$/.test(v)) return false;
  return true;
}

export function pickNativeFlyoutChromeSource<T>(
  panel: T,
  host: T | null,
  read: (el: T) => { backgroundColor: string; borderRadius: string },
): T {
  const candidates = host && host !== panel ? [panel, host] : [panel];
  const scored = candidates.map((el) => {
    const s = read(el);
    return { el, opaque: isOpaqueColor(s.backgroundColor), radius: parseFloat(s.borderRadius) > 0 };
  });
  return scored.find((s) => s.opaque && s.radius)?.el ?? scored.find((s) => s.opaque)?.el ?? panel;
}

export type NativeFlyoutChrome = Record<string, string>;

function readToken(cs: CSSStyleDeclaration, name: string): string {
  try {
    return cs.getPropertyValue(name).trim();
  } catch {
    return "";
  }
}

/** Copy Gemini menu surface tokens so a #ggpp-layer flyout matches Help/Theme. */
export function nativeFlyoutChrome(cs: CSSStyleDeclaration): NativeFlyoutChrome {
  const rawRadius = String(cs.borderRadius ?? "").trim();
  const parsedRadius = parseFloat(rawRadius);
  const radius =
    parsedRadius > 0
      ? parsedRadius > 20 && /^\d+(?:\.\d+)?px$/i.test(rawRadius)
        ? "20px"
        : rawRadius
      : "var(--mat-menu-container-shape, 16px)";
  const shadow = cs.boxShadow && cs.boxShadow !== "none" ? cs.boxShadow : "var(--mat-menu-container-elevation-shadow, var(--ggpp-shadow))";
  const background = isOpaqueColor(cs.backgroundColor)
    ? cs.backgroundColor
    : "var(--mat-menu-container-color, var(--gem-sys-color--surface-container, var(--ggpp-bg)))";
  const style: NativeFlyoutChrome = {
    background,
    color: cs.color || "var(--mat-menu-item-label-text-color, var(--ggpp-fg))",
    borderRadius: radius,
    boxShadow: shadow,
    fontFamily: cs.fontFamily || 'var(--ggpp-font, "Google Sans Text", "Google Sans", Roboto, sans-serif)',
    fontSize: cs.fontSize || "14px",
    fontWeight: cs.fontWeight || "400",
  };
  for (const name of NATIVE_FLYOUT_TOKENS) {
    const value = readToken(cs, name);
    if (value) style[name] = value;
  }
  const len = Number(cs.length) || 0;
  for (let i = 0; i < len; i++) {
    const name = cs.item(i);
    if (!name || !TOKEN.test(name) || style[name]) continue;
    const value = readToken(cs, name);
    if (value) style[name] = value;
  }
  Object.assign(style, NATIVE_NESTED_ITEM_DENSITY);
  return style;
}

export function applyNativeFlyoutChrome(el: HTMLElement, chrome: NativeFlyoutChrome): void {
  for (const [key, value] of Object.entries(chrome)) {
    if (key.startsWith("--")) el.style.setProperty(key, value);
    else (el.style as unknown as Record<string, string>)[key] = value;
  }
}

export function copyNgAttrs(from: Element | null | undefined, to: Element): void {
  if (!from) return;
  for (const attr of from.getAttributeNames()) {
    if (attr.startsWith("_ng")) to.setAttribute(attr, from.getAttribute(attr) ?? "");
  }
}

/** Stamp Lumi/MDC panel classes and wrap rows in mat-mdc-menu-content. */
export function stampNativeFlyoutPanel(fly: HTMLElement, panel: HTMLElement): HTMLElement {
  fly.classList.add(NATIVE_FLYOUT_CLASS);
  for (const name of panel.classList) {
    if (PANEL_CLASS.test(name)) fly.classList.add(name);
  }
  if (!fly.classList.contains("mat-mdc-menu-panel")) fly.classList.add("mat-mdc-menu-panel");
  if (!fly.classList.contains("lm-menu-theme")) fly.classList.add("lm-menu-theme");
  fly.setAttribute("tabindex", "-1");
  copyNgAttrs(panel, fly);
  const src =
    panel.querySelector<HTMLElement>(".mat-mdc-menu-content") ??
    panel.querySelector<HTMLElement>("gem-menu-content") ??
    panel.querySelector<HTMLElement>(".gem-menu-content");
  const content = src ? (src.cloneNode(false) as HTMLElement) : document.createElement("div");
  if (!src) content.className = "mat-mdc-menu-content";
  content.replaceChildren();
  fly.replaceChildren(content);
  return content;
}

export function nativeFlyoutInsetTop(content: { paddingTop?: string } | CSSStyleDeclaration | null | undefined, fallback = 8): number {
  const raw = content && "paddingTop" in content ? String(content.paddingTop ?? "") : "";
  const pad = parseFloat(raw);
  return Number.isFinite(pad) && pad > 0 ? pad : fallback;
}

export function positionNativeFlyout(
  anchor: { top: number; left: number; right: number; bottom: number },
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
  gap = 4,
  margin = 8,
  insetTop = 8,
): { top: number; left: number } {
  const left =
    anchor.right + gap + menu.width > viewport.width - margin
      ? Math.max(margin, anchor.left - menu.width - gap)
      : anchor.right + gap;
  const maxTop = Math.max(margin, viewport.height - menu.height - margin);
  const top = Math.min(Math.max(margin, anchor.top - insetTop), maxTop);
  return { top, left };
}
