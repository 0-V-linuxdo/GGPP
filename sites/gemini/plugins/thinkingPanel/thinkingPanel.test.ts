import { describe, expect, it } from "bun:test";
import {
  buildThinkingPanelCss,
  CLEAN_BG_ATTR,
  CLEAN_PSEUDO_ATTR,
  cleanThinkingGradients,
  normalizeExpandedMaxHeight,
  syncThinkingHostExpandState,
  THINKING_COLLAPSED_ATTR as COLLAPSED_HOST_ATTR,
  THINKING_EXPANDED_ATTR as EXPANDED_HOST_ATTR,
  UNCLIP_ATTR,
  unclipThinkingContainers,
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

  it("caps Island UI expanded thinking steps with overflow-y: auto and unlocks inner single-child accordion wrappers without :has() subtree invalidation", () => {
    const css = buildThinkingPanelCss({
      cleanBackground: false,
      scrollableHistory: true,
      expandedMaxHeight: 420,
    });
    expect(css).not.toContain(":has(");
    expect(css).toContain(`[data-testid="spark-thinking-steps"][${EXPANDED_HOST_ATTR}="1"] > :not(:first-child)`);
    expect(css).toContain(`[data-testid="chat-turn-thinking"][${EXPANDED_HOST_ATTR}="1"] > :not(:first-child)`);
    expect(css).toContain("max-height: 420px !important;");
    expect(css).toContain("overflow-y: auto !important;");
    expect(css).toContain("overscroll-behavior: contain;");
    expect(css).toContain(`[data-testid="spark-thinking-steps"][${EXPANDED_HOST_ATTR}="1"] > :not(:first-child) > :only-child`);
    expect(css).toContain(`[data-testid="chat-turn-thinking"][${EXPANDED_HOST_ATTR}="1"] > :not(:first-child) > :only-child`);
    expect(css).toContain("overflow-y: visible !important;");
    expect(css).toContain("max-height: none !important;");
  });

  it("unclips inner hidden/masked wrappers inside open streaming thinking panels while leaving collapsed panels untouched", () => {
    const makeNode = (opts: { height: number; clientHeight?: number; scrollHeight?: number; children?: unknown[] }) => {
      const attrs = new Map<string, string>();
      return {
        clientHeight: opts.clientHeight ?? opts.height,
        scrollHeight: opts.scrollHeight ?? opts.height,
        children: opts.children ?? [],
        getBoundingClientRect: () => ({ height: opts.height }),
        getAttribute: (k: string) => attrs.get(k) ?? null,
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        removeAttribute: (k: string) => attrs.delete(k),
        querySelectorAll: () => opts.children ?? [],
      };
    };

    const clippedInner = makeNode({ height: 120, clientHeight: 120, scrollHeight: 480 });
    const maskedInner = makeNode({ height: 120, clientHeight: 120, scrollHeight: 120 });
    const openBody = makeNode({ height: 320, children: [clippedInner, maskedInner] });
    const header = makeNode({ height: 32 });
    const openHost = makeNode({ height: 360, children: [header, openBody] });

    const collapsedInner = makeNode({ height: 0, clientHeight: 0, scrollHeight: 300 });
    collapsedInner.setAttribute(UNCLIP_ATTR, "1");
    const collapsedBody = makeNode({ height: 0, children: [collapsedInner] });
    const collapsedHost = makeNode({ height: 32, children: [header, collapsedBody] });

    const root = { querySelectorAll: () => [openHost, collapsedHost] } as unknown as ParentNode;
    const fakeStyle = ((el: unknown) => {
      if (el === clippedInner) return { overflowY: "hidden", overflow: "hidden", maskImage: "none" };
      if (el === maskedInner) return { overflowY: "visible", overflow: "visible", maskImage: "linear-gradient(transparent, black)" };
      return { overflowY: "visible", overflow: "visible", maskImage: "none" };
    }) as unknown as typeof getComputedStyle;

    expect(unclipThinkingContainers(root, fakeStyle)).toBe(2);
    expect(clippedInner.getAttribute(UNCLIP_ATTR)).toBe("1");
    expect(maskedInner.getAttribute(UNCLIP_ATTR)).toBe("1");
    expect(collapsedInner.getAttribute(UNCLIP_ATTR)).toBeNull();
  });

  it("strips UNCLIP_ATTR and disables unclip/scroll overrides when aria-expanded=false so panels collapse cleanly", () => {
    const css = buildThinkingPanelCss({ cleanBackground: true, scrollableHistory: true, expandedMaxHeight: 420 });
    expect(css).not.toContain(":has(");
    expect(css).toContain(`[data-testid="spark-thinking-steps"]:not([${COLLAPSED_HOST_ATTR}="1"])`);
    expect(css).toContain(`[data-testid="chat-turn-thinking"]:not([${COLLAPSED_HOST_ATTR}="1"])`);

    const attrs = new Map<string, string>([[UNCLIP_ATTR, "1"]]);
    const hostAttrs = new Map<string, string>([[EXPANDED_HOST_ATTR, "1"]]);
    const inner = {
      getAttribute: (k: string) => attrs.get(k) ?? null,
      setAttribute: (k: string, v: string) => attrs.set(k, v),
      removeAttribute: (k: string) => attrs.delete(k),
    };
    const collapsedHost = {
      getAttribute: (k: string) => hostAttrs.get(k) ?? null,
      setAttribute: (k: string, v: string) => hostAttrs.set(k, v),
      removeAttribute: (k: string) => hostAttrs.delete(k),
      hasAttribute: (k: string) => hostAttrs.has(k),
      querySelector: (sel: string) => (sel.includes('aria-expanded="false"') ? {} : null),
      querySelectorAll: () => [inner],
      children: [],
    };
    syncThinkingHostExpandState(collapsedHost as unknown as Element);
    expect(collapsedHost.getAttribute(COLLAPSED_HOST_ATTR)).toBe("1");
    expect(collapsedHost.getAttribute(EXPANDED_HOST_ATTR)).toBeNull();
    const root = { querySelectorAll: () => [collapsedHost] } as unknown as ParentNode;
    expect(unclipThinkingContainers(root, (() => ({})) as unknown as typeof getComputedStyle)).toBe(0);
    expect(inner.getAttribute(UNCLIP_ATTR)).toBeNull();
  });

  it("scopes CSS to historical Neon Island turns (article > div > div[id]) and [data-testid='model-response']", () => {
    const css = buildThinkingPanelCss({ cleanBackground: true, scrollableHistory: true, expandedMaxHeight: 420 });
    expect(css).toContain("article > div > div[id]");
    expect(css).toContain('[data-testid="model-response"]');
  });

  it("covers Legacy Angular <spark-thinking-steps> custom element (.thinking-collapsible and .v2-scroll)", () => {
    const css = buildThinkingPanelCss({ cleanBackground: true, scrollableHistory: true, expandedMaxHeight: 420 });
    expect(css).toContain(`spark-thinking-steps:not([${COLLAPSED_HOST_ATTR}="1"]) .thinking-collapsible`);
    expect(css).toContain(`spark-thinking-steps[${EXPANDED_HOST_ATTR}="1"] .thinking-collapsible`);
    expect(css).toContain(`spark-thinking-steps[${EXPANDED_HOST_ATTR}="1"] .thinking-collapsible > .v2-scroll`);
  });
});
