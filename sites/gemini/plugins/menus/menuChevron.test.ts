import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const uiCss = readFileSync(resolve(here, "../ui/ui.css"), "utf8");
const menusSrc = readFileSync(resolve(here, "./index.ts"), "utf8");
const flyoutSrc = readFileSync(resolve(here, "./nativeFlyout.ts"), "utf8");

describe("submenu chevron host-pseudo suppression", () => {
  test("ui.css suppresses ::before and ::after on #ggpp-layer .ggpp-menu-item", () => {
    expect(uiCss).toContain("#ggpp-layer .ggpp-menu-item::before");
    expect(uiCss).toContain("#ggpp-layer .ggpp-menu-item::after");
    expect(uiCss).toContain("content: none !important;");
    expect(uiCss).toContain("display: none !important;");
    expect(uiCss).toContain(".ggpp-menu-item:hover, .ggpp-menu-item:focus-visible");
  });

  test("menus/index.ts hides host ::after and submenu icon, and forces Lumi font classes on the trailing icon", () => {
    expect(menusSrc).toContain('.ggpp-native-item[aria-haspopup="menu"]::after');
    expect(menusSrc).toContain(".ggpp-native-item.mat-mdc-menu-item-submenu-trigger::after");
    expect(menusSrc).toContain(".ggpp-native-item .mat-mdc-menu-submenu-icon { display: none !important; }");
    expect(menusSrc).toContain('mi.classList.add("mat-icon", "notranslate", "lm-icon-m", "lumi-symbols", "mat-ligature-font")');
    expect(menusSrc).toContain("mat-mdc-menu-item-submenu-trigger");
  });

  test("native flyout forces the Luminous Symbols ligature font on mat-icon", () => {
    expect(flyoutSrc).toContain("mat-icon.lumi-symbols");
    expect(flyoutSrc).toContain('font-family: "Luminous Symbols", "Google Symbols", "Material Symbols Outlined", "lumi-symbols" !important;');
    expect(menusSrc).not.toContain("mi.textContent = name;");
  });
});
