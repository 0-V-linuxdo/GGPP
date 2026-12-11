import { describe, expect, it } from "bun:test";
import { buildThinkingPanelCss, normalizeExpandedMaxHeight } from "./index";

describe("thinkingPanel", () => {
  it("normalizes expanded max height with safe clamps and 0 unlimited", () => {
    expect(normalizeExpandedMaxHeight(420)).toBe(420);
    expect(normalizeExpandedMaxHeight(0)).toBe(0);
    expect(normalizeExpandedMaxHeight(-50)).toBe(0);
    expect(normalizeExpandedMaxHeight(40)).toBe(120);
    expect(normalizeExpandedMaxHeight(2000)).toBe(900);
    expect(normalizeExpandedMaxHeight("bad")).toBe(420);
  });

  it("emits background cleanup, scrollability, and max-height rules by default", () => {
    const css = buildThinkingPanelCss({
      cleanBackground: true,
      scrollableHistory: true,
      expandedMaxHeight: 420,
    });
    expect(css).toContain("background-image: none !important");
    expect(css).toContain("overflow-y: auto !important");
    expect(css).toContain("max-height: 420px !important");
  });

  it("omits max-height rule when expandedMaxHeight is 0", () => {
    const css = buildThinkingPanelCss({
      cleanBackground: true,
      scrollableHistory: true,
      expandedMaxHeight: 0,
    });
    expect(css).not.toContain("max-height:");
    expect(css).toContain("overflow-y: auto !important");
  });

  it("returns empty CSS when all features are disabled", () => {
    const css = buildThinkingPanelCss({
      cleanBackground: false,
      scrollableHistory: false,
      expandedMaxHeight: 0,
    });
    expect(css).toBe("");
  });
});
