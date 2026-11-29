/** Chrome + placement for GG++ flyouts that sit beside Gemini's own menus. */

export const NATIVE_FLYOUT_CLASS = "ggpp-native-flyout";

export const NATIVE_FLYOUT_CSS = `
.${NATIVE_FLYOUT_CLASS} {
  position: fixed;
  min-width: 112px;
  max-width: min(360px, calc(100vw - 16px));
  max-height: 60vh;
  overflow: auto;
  box-sizing: border-box;
}
.${NATIVE_FLYOUT_CLASS} .ggpp-native-item { width: 100%; }
.ggpp-native-heading {
  padding: 8px 16px 4px;
  font: 500 12px/16px inherit;
  color: var(--mat-menu-item-label-text-color, var(--gem-sys-color--on-surface-variant, currentColor));
  opacity: 0.72;
  cursor: default;
}
`;

const TOKEN = /^--(?:mat-menu|mdc-menu|mat-sys|gem-sys-color|gem-sys)/;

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

/** Copy Gemini menu surface tokens so a #ggpp-layer flyout matches Help/Theme. */
export function nativeFlyoutChrome(cs: CSSStyleDeclaration): NativeFlyoutChrome {
  const radius = parseFloat(cs.borderRadius) > 0 ? cs.borderRadius : "var(--mat-menu-container-shape, 16px)";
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
    padding: "8px 0",
  };
  const len = Number(cs.length) || 0;
  for (let i = 0; i < len; i++) {
    const name = cs.item(i);
    if (!name || !TOKEN.test(name)) continue;
    const value = cs.getPropertyValue(name).trim();
    if (value) style[name] = value;
  }
  return style;
}

export function applyNativeFlyoutChrome(el: HTMLElement, chrome: NativeFlyoutChrome): void {
  for (const [key, value] of Object.entries(chrome)) {
    if (key.startsWith("--")) el.style.setProperty(key, value);
    else (el.style as unknown as Record<string, string>)[key] = value;
  }
}

export function positionNativeFlyout(
  anchor: { top: number; left: number; right: number; bottom: number },
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
  gap = 4,
  margin = 8,
): { top: number; left: number } {
  const left =
    anchor.right + gap + menu.width > viewport.width - margin
      ? Math.max(margin, anchor.left - menu.width - gap)
      : anchor.right + gap;
  const maxTop = Math.max(margin, viewport.height - menu.height - margin);
  const top = Math.min(Math.max(margin, anchor.top), maxTop);
  return { top, left };
}
