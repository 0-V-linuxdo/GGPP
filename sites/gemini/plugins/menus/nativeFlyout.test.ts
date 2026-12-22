import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyNativeFlyoutChrome,
  isOpaqueColor,
  NATIVE_FLYOUT_CLASS,
  NATIVE_NESTED_ITEM_DENSITY,
  nativeFlyoutChrome,
  nativeFlyoutInsetTop,
  pickNativeFlyoutChromeSource,
  positionNativeFlyout,
  isNativeFlyoutPanelClass,
} from "./nativeFlyout";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../../..");
const index = readFileSync(resolve(HERE, "index.ts"), "utf8");
const helper = readFileSync(resolve(HERE, "nativeFlyout.ts"), "utf8");
const flyout = readFileSync(resolve(HERE, "../settingsFlyout/index.ts"), "utf8");
const js = readFileSync(resolve(ROOT, "userscript/GGPP.user.js"), "utf8");

function fakeCs(props: Record<string, string>, enumerate = true) {
  const names = Object.keys(props);
  return {
    backgroundColor: props.backgroundColor ?? "",
    color: props.color ?? "",
    borderRadius: props.borderRadius ?? "",
    boxShadow: props.boxShadow ?? "",
    fontFamily: props.fontFamily ?? "",
    fontSize: props.fontSize ?? "",
    fontWeight: props.fontWeight ?? "",
    length: enumerate ? names.length : 0,
    item: (i: number) => (enumerate ? names[i] ?? "" : ""),
    getPropertyValue: (n: string) => props[n] ?? "",
  } as unknown as CSSStyleDeclaration;
}

test("native flyout helpers pick opaque rounded chrome and flip when the right side overflows", () => {
  expect(isOpaqueColor("transparent")).toBe(false);
  expect(isOpaqueColor("rgba(0, 0, 0, 0)")).toBe(false);
  expect(isOpaqueColor("rgb(30, 31, 32)")).toBe(true);
  const panel = { backgroundColor: "rgba(0, 0, 0, 0)", borderRadius: "0px" };
  const host = { backgroundColor: "rgb(30, 31, 32)", borderRadius: "16px" };
  expect(pickNativeFlyoutChromeSource(panel, host, (el) => el)).toBe(host);
  expect(pickNativeFlyoutChromeSource(host, panel, (el) => el)).toBe(host);
  expect(positionNativeFlyout({ top: 100, left: 20, right: 200, bottom: 148 }, { width: 180, height: 200 }, { width: 400, height: 400 })).toEqual({
    top: 92,
    left: 204,
  });
  expect(positionNativeFlyout({ top: 100, left: 220, right: 390, bottom: 148 }, { width: 180, height: 200 }, { width: 400, height: 400 })).toEqual({
    top: 92,
    left: 36,
  });
  expect(nativeFlyoutInsetTop({ paddingTop: "8px" })).toBe(8);
  expect(nativeFlyoutInsetTop({ paddingTop: "0px" })).toBe(8);
});

test("chrome copies explicit Gemini tokens even when CSSStyleDeclaration.length is empty", () => {
  const props: Record<string, string> = {
    backgroundColor: "rgb(30, 31, 32)",
    color: "rgb(227, 227, 227)",
    borderRadius: "16px",
    boxShadow: "0 4px 8px rgb(0 0 0 / 30%)",
    fontFamily: "Google Sans Text",
    fontSize: "14px",
    fontWeight: "400",
    "--mat-menu-container-color": "rgb(30, 31, 32)",
    "--mat-menu-container-shape": "16px",
    "--mat-menu-container-elevation-shadow": "0 4px 8px rgb(0 0 0 / 30%)",
    "--mat-menu-item-label-text-color": "rgb(227, 227, 227)",
    "--mat-menu-item-icon-color": "rgb(196, 199, 197)",
    "--mat-menu-item-hover-state-layer-color": "rgba(255, 255, 255, 0.08)",
    "--gem-sys-color--surface-container": "rgb(30, 31, 32)",
    "--gem-sys-color--on-surface": "rgb(227, 227, 227)",
    "--gem-sys-color--outline-variant": "rgb(68, 71, 70)",
    "--ggpp-fg": "#fff",
  };
  const chrome = nativeFlyoutChrome(fakeCs(props, false));
  expect(chrome.background).toBe("rgb(30, 31, 32)");
  expect(chrome.borderRadius).toBe("16px");
  expect(chrome.padding).toBeUndefined();
  expect(chrome["--mat-menu-container-color"]).toBe("rgb(30, 31, 32)");
  expect(chrome["--mat-menu-item-hover-state-layer-color"]).toBe("rgba(255, 255, 255, 0.08)");
  expect(chrome["--gem-sys-color--outline-variant"]).toBe("rgb(68, 71, 70)");
  expect(chrome["--ggpp-fg"]).toBeUndefined();
  expect(chrome["--mat-menu-item-container-height"]).toBe("36px");
  expect(chrome["--mdc-list-list-item-leading-icon-size"]).toBe("20px");
  const el = { style: { setProperty: (k: string, v: string) => ((el.style as Record<string, string>)[k] = v) } as CSSStyleDeclaration & Record<string, string> };
  applyNativeFlyoutChrome(el as unknown as HTMLElement, chrome);
  expect(el.style.background).toBe("rgb(30, 31, 32)");
  expect(el.style["--mat-menu-container-color"]).toBe("rgb(30, 31, 32)");
});

test("stamps Lumi/MDC panel classes and skips CDK position classes", () => {
  expect(isNativeFlyoutPanelClass("mat-mdc-menu-panel")).toBe(true);
  expect(isNativeFlyoutPanelClass("lm-menu-theme")).toBe(true);
  expect(isNativeFlyoutPanelClass("ia-redesign")).toBe(true);
  expect(isNativeFlyoutPanelClass("desktop-settings-menu")).toBe(false);
  expect(isNativeFlyoutPanelClass("expanded")).toBe(false);
  expect(isNativeFlyoutPanelClass("p42-enabled")).toBe(true);
  expect(isNativeFlyoutPanelClass("mat-menu-after")).toBe(false);
  expect(isNativeFlyoutPanelClass("mat-menu-above")).toBe(false);
  expect(isNativeFlyoutPanelClass("cdk-overlay-pane")).toBe(false);
  expect(helper).toContain("stampNativeFlyoutPanel");
  expect(helper).toContain(".mat-mdc-menu-content");
  expect(index).toContain("stampNativeFlyoutPanel(fly, panel)");
  expect(js).toContain("function stampNativeFlyoutPanel");
  expect(js).toContain('content.className = "mat-mdc-menu-content"');
});

test("native submenus from Gemini menus use Lumi chrome instead of ui.menu or Lucide chevrons", () => {
  expect(index).toContain("openNativeFlyout");
  expect(index).toContain(NATIVE_FLYOUT_CLASS);
  expect(index).toContain("paintNativeItem");
  expect(index).toContain("stampNativeFlyoutPanel");
  expect(index).toContain("highlightNativeItem");
  expect(index).toContain("nativeTrailingIcon");
  expect(index).toContain("lm-icon-m");
  expect(index).toContain("chevron_right");
  expect(index).toContain("function paintNativeLeading");
  expect(index).toContain("const LUMI_OK = new Set([");
  expect(index).toContain("function measureLumiLigature");
  expect(index).toContain("function lumiGlyphOk");
  expect(index).toContain('const LUMI_MISSING = new Set([');
  expect(index).toContain('"view_sidebar"');
  expect(index).toContain('"web_asset"');
  expect(index).toContain('"palette"');
  expect(index).toContain('"format_quote"');
  expect(index).toContain('"replay"');
  expect(index).toContain("if (!name || LUMI_MISSING.has(name) || !LUMI_OK.has(name) || !lumiGlyphOk(name)) return null");
  expect(index).toContain("host.replaceWith(wrap)");
  expect(index).toContain('slot.setAttribute("size", "small")');
  expect(index).not.toContain('slot.setAttribute("size", "medium")');
  expect(index).toContain("function lumiIconName");
  expect(index).toContain('I.puzzle, "extension"');
  expect(index).toContain("mat-mdc-menu-item-submenu-trigger");
  expect(index).not.toContain('width: 100%; height: 100%');
  expect(helper).not.toContain("desktop-settings-menu|expanded");
  expect(helper).toContain("> .gem-menu-content");
  expect(helper).toContain("width: max-content");
  expect(index).not.toContain("ui.menu(");
  expect(index).not.toContain("ggpp-native-more");
  expect(index).not.toContain("chevronRight, 18");
  expect(index).toContain("lumiGlyphOk(name)");
  expect(index).toContain("I.chevronRight");
  expect(index).not.toContain('el.append(h("span", { class: "ggpp-native-more" }');
  expect(helper).toContain("NATIVE_FLYOUT_TOKENS");
  expect(helper).toContain("stampNativeFlyoutPanel");
  expect(js).toContain("function openNativeFlyout");
  expect(js).toContain("ggpp-native-flyout");
  expect(js).toContain("function paintNativeItem");
  expect(js).toContain("function stampNativeFlyoutPanel");
  expect(js).toContain("function highlightNativeItem");
  expect(js).toContain("function nativeTrailingIcon");
  expect(js).toContain("lm-icon-m");
  expect(js).toContain("chevron_right");
  expect(js).toContain("mat-mdc-menu-content");
  expect(js).not.toContain("closeSub = ui.menu(el");
  expect(js).not.toContain("#ggpp-layer .ggpp-menu:last-of-type .ggpp-menu-item");
  expect(js).not.toContain('h4("span", { class: "ggpp-native-more" }, icon(I3.chevronRight, 18))');
});

test("GG++ flyouts stay a compact Help/Theme nested list: no 1px seps, Lumi for plugin icons, Lucide only for I.ggpp", () => {
  expect(flyout).not.toContain("{ separator: true }");
  expect(flyout).not.toContain("out.push({ separator: true })");
  expect(index).not.toContain("content.append(nativeSeparator(panel))");
  expect(index).toContain('if ("separator" in it) return;');
  expect(index).toContain('I.clock, "schedule"');
  expect(index).toContain('I.list, "list"');
  expect(index).toContain('I.sidebar, "view_sidebar"');
  expect(index).toContain('I.favicon, "web_asset"');
  expect(index).toContain('I.width, "width"');
  expect(index).toContain('I.blend, "blend"');
  expect(index).toContain('I.incognito, "privacy_tip"');
  expect(index).not.toContain("[I.ggpp");
  expect(index).toContain("if (name)");
  expect(index).not.toContain("if (host && name)");
  expect(index).toContain('mi.className = "mat-icon notranslate lm-icon-m lumi-symbols mat-ligature-font mat-icon-no-color"');
  expect(index).not.toContain("if (!/\\bmat-icon\\b/.test(mi.className))");
  expect(js).not.toContain("{ separator: true }");
  expect(js).not.toContain("content.append(nativeSeparator(panel))");
  expect(js).toContain('if ("separator" in it) return;');
  expect(js).toContain('I3.clock, "schedule"');
  expect(js).toContain('I3.list, "list"');
  expect(js).not.toContain("[I3.ggpp");
  expect(js).not.toContain("if (host && name)");
  const pkgVersion = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")).version as string;
  expect(js).toMatch(new RegExp(`@version\\s+${pkgVersion.replace(/\./g, "\\.")}`));
  expect(js).not.toMatch(/@version\s+0\.2\.43/);
  expect(js).not.toMatch(/@version\s+0\.2\.42/);
  expect(js).toMatch(/@updateURL\s+https:\/\/raw\.githubusercontent\.com\/0-V-linuxdo\/GGPP\/main\/userscript\/GGPP\.user\.js/);
  expect(js).toMatch(/@downloadURL\s+https:\/\/raw\.githubusercontent\.com\/0-V-linuxdo\/GGPP\/main\/userscript\/GGPP\.user\.js/);
  expect(js).not.toMatch(/@(?:update|download)URL\s+\S+GGPP\.meta\.js/);
  expect(js).not.toMatch(/@version\s+0\.2\.39/);
  expect(helper).toContain("height: 36px");
  expect(helper).toContain("#ggpp-layer .${NATIVE_FLYOUT_CLASS}");
  expect(helper).toContain('font-family: "Luminous Symbols"');
  expect(helper).toContain("min-height: 36px");
  expect(helper).toContain("max-height: 36px");
  expect(helper).not.toContain("min-height: 48px");
  expect(helper).toContain("padding: 0 8px");
  expect(helper).toContain("margin: 0;");
  expect(helper).toContain("width: 100%;");
  expect(helper).toContain("border-radius: 9999px");
  expect(helper).toContain("--mdc-list-list-item-one-line-container-height: 36px");
  expect(helper).toContain(".ggpp-native-item mat-icon");
  expect(helper).toContain(".ggpp-native-item .lm-icon-l");
  expect(js).toContain("height: 36px");
  expect(js).toContain("min-height: 36px");
  expect(js).not.toContain("min-height: 48px");
  expect(js).toContain("padding: 0 8px");
  expect(js).toContain("border-radius: 9999px");
  expect(NATIVE_NESTED_ITEM_DENSITY["--mat-menu-item-container-height"]).toBe("36px");

  // Caps oversized root Settings panel radii (e.g. 28px) to 20px on compact flyouts while preserving 16px
  const oversized = nativeFlyoutChrome(
    fakeCs(
      {
        backgroundColor: "rgb(30, 31, 32)",
        color: "rgb(227, 227, 227)",
        borderRadius: "28px",
        boxShadow: "0 4px 8px rgb(0 0 0 / 30%)",
      },
      false,
    ),
  );
  expect(oversized.borderRadius).toBe("20px");
  expect(index).toContain("gap: 8px !important; width: 100% !important; min-height: 20px;");
  expect(index).toContain(".ggpp-native-item.ggpp-native-inner-row { min-height: 36px; }");
  expect(helper).toContain("margin-inline-end: 0;");
});
