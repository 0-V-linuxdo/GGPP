import { describe, expect, test } from "bun:test";
import slimScrollbarPlugin, {
  buildSlimScrollbarCss,
  normalizeScrollbarScope,
  normalizeScrollbarWidth,
} from "./index";

describe("slimScrollbar plugin", () => {
  test("normalizes thickness (2..8px, default 3px) and scope (all | sidebar)", () => {
    expect(normalizeScrollbarWidth(undefined)).toBe(3);
    expect(normalizeScrollbarWidth(NaN)).toBe(3);
    expect(normalizeScrollbarWidth(1)).toBe(2);
    expect(normalizeScrollbarWidth(3.4)).toBe(3);
    expect(normalizeScrollbarWidth(12)).toBe(8);

    expect(normalizeScrollbarScope(undefined)).toBe("all");
    expect(normalizeScrollbarScope("all")).toBe("all");
    expect(normalizeScrollbarScope("sidebar")).toBe("sidebar");
  });

  test("builds Base UI ScrollArea + native WebKit scrollbar CSS while preserving hidden scrollbars and collapsed rail", () => {
    const cssAll = buildSlimScrollbarCss({ width: 3, scope: "all", autoHide: false });
    // Targets Neon Island Base UI custom scrollbar track & 3px thumb
    expect(cssAll).toContain('[data-id$="-scrollbar"][data-orientation="vertical"]');
    expect(cssAll).toContain("width: 3px !important;");
    expect(cssAll).toContain("width: 4px !important;"); // hover width (3 + 1)
    expect(cssAll).toContain("width: 8px !important;"); // ergonomic transparent hit-track
    // Targets native ::-webkit-scrollbar with 2px transparent border around 3px content-box pill (7px box)
    expect(cssAll).toContain("width: 7px !important;");
    expect(cssAll).toContain("border: 2px solid transparent !important;");
    expect(cssAll).toContain("margin-inline-start: auto !important;");
    expect(cssAll).toContain("html:not(.base-ui-disable-scrollbar)");
    // Never uses bare [data-orientation="..."] > [data-orientation="..."] which collides with Base UI Tabs (Chat | Task),
    // and never forces scrollbar-width: auto !important onto StyleX scrollbar-width: none containers
    expect(cssAll).not.toContain('[data-orientation="horizontal"]:has(> [data-orientation="horizontal"])');
    expect(cssAll).not.toContain('[data-orientation="vertical"]:has(> [data-orientation="vertical"])');
    expect(cssAll).not.toContain("scrollbar-width: auto !important;");
    expect(cssAll).toContain(":not([role]):not([data-activation-direction])");
    expect(cssAll).toContain(":not([role]):only-child:empty");
    // Excludes hidden scrollbars (.base-ui-disable-scrollbar, .ggpp-cats, .ggpp-ct-stack, .ggpp-rt-panel) while slimming #ggpp-layer modals
    expect(cssAll).toContain(":not(.base-ui-disable-scrollbar)");
    expect(cssAll).not.toContain(":not(#ggpp-layer)");
    expect(cssAll).toContain(":not(.ggpp-cats)");
    // Covers all 5 dark-mode root selectors and collapsed 52px rail suppression
    expect(cssAll).toContain('html[data-color-scheme="dark"]');
    expect(cssAll).toContain('[data-root-style="dark"]');
    expect(cssAll).toContain('[data-ggpp-sidenav-collapsed="1"]');

    const cssSidebarOnly = buildSlimScrollbarCss({ width: 4, scope: "sidebar", autoHide: true });
    expect(cssSidebarOnly).toContain("width: 4px !important;");
    expect(cssSidebarOnly).not.toContain("body:not(.base-ui-disable-scrollbar)");
    expect(cssSidebarOnly).toContain("#ggpp-layer *:not(.base-ui-disable-scrollbar)");
    expect(cssSidebarOnly).toContain(".base-ui-disable-scrollbar:hover ~");
    expect(cssSidebarOnly).not.toContain(":has(> .base-ui-disable-scrollbar):hover");
    expect(cssSidebarOnly).toContain("opacity: 0 !important;");
  });

  test("is enabled by default with liveSettings under Appearance and Navigation tags", () => {
    const def = (slimScrollbarPlugin as unknown as (u: unknown) => Record<string, unknown>)({
      StartAt: { Init: "init", SiteReady: "siteReady" },
      OptionType: { NUMBER: 1, SLIDER: 2, SELECT: 3, BOOLEAN: 4, STRING: 0 },
      definePluginSettings: (s: unknown) => ({ def: s }),
      definePlugin: (d: unknown) => d,
    });
    expect(def.name).toBe("slimScrollbar");
    expect(def.ggDisplayName).toBe("SlimScrollbar");
    expect(def.enabledByDefault).toBe(true);
    expect(def.ggLiveSettings).toBe(true);
    expect(def.ggTags).toEqual(["Appearance", "Navigation"]);
  });
});
