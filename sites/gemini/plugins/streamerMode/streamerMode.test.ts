import { describe, expect, test } from "bun:test";
import { AREAS, buildStreamerCss } from "./index";

describe("streamerMode Island UI gems/notebooks privacy blur", () => {
  test("AREAS.gems covers legacy classes and Island UI sidenav gem/notebook links", () => {
    const joined = AREAS.gems.join("\n");
    expect(joined).toContain(".gem-title");
    expect(joined).toContain(".bot-name");
    expect(joined).toContain("project-item-button-gem .title-text");
    expect(joined).toContain("[data-sidenav-island-root] a[href*='/gem/']");
    expect(joined).toContain("[data-sidenav-island-root] a[href*='/gems/']");
    expect(joined).toContain("[data-sidenav-island-root] a[href*='/skill/']");
    expect(joined).toContain("[data-sidenav-island-root] a[href*='/notebooks/']");
    expect(joined).toContain("nav[aria-label*='Gem' i]");
    expect(joined).toContain("nav[aria-label*='Skill' i]");
    expect(joined).toContain("nav[aria-label*='Notebook' i]");
    expect(joined).toContain("nav[aria-label*='筆記本']");
    expect(joined).toContain("nav[aria-label*='笔记本']");
  });

  test("buildStreamerCss emits blur and hover-reveal rules when gems is enabled and omits them when disabled", () => {
    const cssOn = buildStreamerCss({
      avatar: false,
      name: false,
      conversations: false,
      gems: true,
      greeting: false,
      strength: 8,
    });
    expect(cssOn).toContain("filter: blur(8px) !important;");
    expect(cssOn).toContain("[data-sidenav-island-root] a[href*='/gem/']:hover");
    expect(cssOn).toContain("[data-sidenav-island-root] a[href*='/gems/']:hover");
    expect(cssOn).toContain("nav[aria-label*='筆記本']");
    expect(cssOn).toContain("a[href$='/create']");
    expect(cssOn).toContain(".ggpp-sb-plus) { filter: none !important; }");

    const cssOff = buildStreamerCss({
      avatar: false,
      name: false,
      conversations: false,
      gems: false,
      greeting: false,
      strength: 8,
    });
    expect(cssOff).toBe("");
  });
});
