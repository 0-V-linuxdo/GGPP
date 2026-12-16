import { describe, expect, it } from "bun:test";
import {
  buildThinkingPanelCss,
  CLEAN_BG_ATTR,
  CLEAN_PSEUDO_ATTR,
  cleanThinkingGradients,
  normalizeExpandedMaxHeight,
} from "./index";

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

  it("marks obfuscated gradient overlays and pseudo-element scrims inside thinking panels", () => {
    const attrs = new Map<object, Record<string, string>>();
    const makeStub = (text = "") => {
      const el = {
        textContent: text,
        getAttribute(k: string) {
          return attrs.get(el)?.[k] ?? null;
        },
        setAttribute(k: string, v: string) {
          const bag = attrs.get(el) ?? {};
          bag[k] = v;
          attrs.set(el, bag);
        },
        querySelectorAll() {
          return [];
        },
      };
      return el;
    };
    const topBand = makeStub("");
    const stepList = makeStub("Webcodex");
    const host = makeStub("Thinking it through...");
    host.querySelectorAll = () => [topBand, stepList];
    const root = { querySelectorAll: () => [host] } as unknown as ParentNode;

    const fakeGetStyle = ((el: unknown, pseudo?: string) => {
      if (el === topBand && !pseudo) {
        return { backgroundImage: "linear-gradient(rgb(14, 14, 14), transparent)", pointerEvents: "none", position: "absolute" };
      }
      if (el === stepList && pseudo === "::before") {
        return { backgroundImage: "linear-gradient(to bottom, #0e0e0e, transparent)" };
      }
      return { backgroundImage: "none", pointerEvents: "auto", position: "static" };
    }) as unknown as typeof getComputedStyle;

    const marked = cleanThinkingGradients(root, fakeGetStyle);
    expect(marked).toBe(2);
    expect(topBand.getAttribute(CLEAN_BG_ATTR)).toBe("1");
    expect(stepList.getAttribute(CLEAN_PSEUDO_ATTR)).toBe("1");
  });

  it("caps Island UI expanded thinking steps with overflow-y: auto and unlocks inner single-child accordion wrappers", () => {
    const css = buildThinkingPanelCss({
      cleanBackground: false,
      scrollableHistory: true,
      expandedMaxHeight: 420,
    });
    expect(css).toContain('[data-testid="spark-thinking-steps"]:has([aria-expanded="true"]) > :not(:first-child)');
    expect(css).toContain('[data-testid="chat-turn-thinking"]:has([aria-expanded="true"]) > :not(:first-child)');
    expect(css).toContain("max-height: 420px !important;");
    expect(css).toContain("overflow-y: auto !important;");
    expect(css).toContain("overscroll-behavior: contain;");
    expect(css).toContain('[data-testid="spark-thinking-steps"]:has([aria-expanded="true"]) > :not(:first-child) > :only-child');
    expect(css).toContain('[data-testid="chat-turn-thinking"]:has([aria-expanded="true"]) > :not(:first-child) > :only-child');
    expect(css).toContain("overflow-y: visible !important;");
    expect(css).toContain("max-height: none !important;");
  });
});
