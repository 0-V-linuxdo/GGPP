import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyNativeFlyoutChrome,
  isOpaqueColor,
  NATIVE_FLYOUT_CLASS,
  nativeFlyoutChrome,
  pickNativeFlyoutChromeSource,
  positionNativeFlyout,
} from "./nativeFlyout";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../../..");
const index = readFileSync(resolve(HERE, "index.ts"), "utf8");
const js = readFileSync(resolve(ROOT, "userscript/GGPP.user.js"), "utf8");

test("native flyout helpers pick opaque rounded chrome and flip when the right side overflows", () => {
  expect(isOpaqueColor("transparent")).toBe(false);
  expect(isOpaqueColor("rgba(0, 0, 0, 0)")).toBe(false);
  expect(isOpaqueColor("rgb(30, 31, 32)")).toBe(true);
  const panel = { backgroundColor: "rgba(0, 0, 0, 0)", borderRadius: "0px" };
  const host = { backgroundColor: "rgb(30, 31, 32)", borderRadius: "16px" };
  expect(pickNativeFlyoutChromeSource(panel, host, (el) => el)).toBe(host);
  expect(pickNativeFlyoutChromeSource(host, panel, (el) => el)).toBe(host);
  expect(positionNativeFlyout({ top: 100, left: 20, right: 200, bottom: 148 }, { width: 180, height: 200 }, { width: 400, height: 400 })).toEqual({
    top: 100,
    left: 204,
  });
  expect(positionNativeFlyout({ top: 100, left: 220, right: 390, bottom: 148 }, { width: 180, height: 200 }, { width: 400, height: 400 })).toEqual({
    top: 100,
    left: 36,
  });
});

test("chrome copies Gemini menu tokens and keeps 8px list padding", () => {
  const props: Record<string, string> = {
    backgroundColor: "rgb(30, 31, 32)",
    color: "rgb(227, 227, 227)",
    borderRadius: "16px",
    boxShadow: "0 4px 8px rgb(0 0 0 / 30%)",
    fontFamily: "Google Sans Text",
    fontSize: "14px",
    fontWeight: "400",
    "--mat-menu-container-color": "rgb(30, 31, 32)",
    "--gem-sys-color--outline-variant": "rgb(68, 71, 70)",
    "--ggpp-fg": "#fff",
  };
  const names = Object.keys(props);
  const cs = {
    backgroundColor: props.backgroundColor,
    color: props.color,
    borderRadius: props.borderRadius,
    boxShadow: props.boxShadow,
    fontFamily: props.fontFamily,
    fontSize: props.fontSize,
    fontWeight: props.fontWeight,
    length: names.length,
    item: (i: number) => names[i] ?? "",
    getPropertyValue: (n: string) => props[n] ?? "",
  } as unknown as CSSStyleDeclaration;
  const chrome = nativeFlyoutChrome(cs);
  expect(chrome.background).toBe("rgb(30, 31, 32)");
  expect(chrome.borderRadius).toBe("16px");
  expect(chrome.padding).toBe("8px 0");
  expect(chrome["--mat-menu-container-color"]).toBe("rgb(30, 31, 32)");
  expect(chrome["--gem-sys-color--outline-variant"]).toBe("rgb(68, 71, 70)");
  expect(chrome["--ggpp-fg"]).toBeUndefined();
  const el = { style: { setProperty: (k: string, v: string) => ((el.style as Record<string, string>)[k] = v) } as CSSStyleDeclaration & Record<string, string> };
  applyNativeFlyoutChrome(el as unknown as HTMLElement, chrome);
  expect(el.style.background).toBe("rgb(30, 31, 32)");
  expect(el.style["--mat-menu-container-color"]).toBe("rgb(30, 31, 32)");
});

test("native submenus from Gemini menus no longer use the GG++ ui.menu card", () => {
  expect(index).toContain("openNativeFlyout");
  expect(index).toContain(NATIVE_FLYOUT_CLASS);
  expect(index).toContain("paintNativeItem");
  expect(index).not.toContain("ui.menu(");
  expect(index).not.toContain("#ggpp-layer .ggpp-menu:last-of-type .ggpp-menu-item");
  expect(js).toContain("function openNativeFlyout");
  expect(js).toContain("ggpp-native-flyout");
  expect(js).toContain("function paintNativeItem");
  expect(js).not.toContain("closeSub = ui.menu(el");
  expect(js).not.toContain("#ggpp-layer .ggpp-menu:last-of-type .ggpp-menu-item");
});
