import { describe, expect, test } from "bun:test";
import {
  DEFAULT_THINKING_INDICATOR_CSS,
  defaultThinkingIndicatorDef,
  ISLAND_ROOT_SELECTOR,
  isSnowflakeRenderCallback,
  LEGACY_SNOWFLAKE_INDICATOR_SELECTOR,
  SNOWFLAKE_INDICATOR_SELECTOR,
  syncSnowflakeThinkingContext,
} from "./index";

describe("DefaultThinkingIndicator plugin", () => {
  test("plugin metadata enables by default, covers dynamic island roots, and exposes searchable English + Chinese description", () => {
    expect(defaultThinkingIndicatorDef.id).toBe("defaultThinkingIndicator");
    expect(defaultThinkingIndicatorDef.name).toBe("DefaultThinkingIndicator");
    expect(defaultThinkingIndicatorDef.enabledByDefault).toBe(true);
    expect(defaultThinkingIndicatorDef.tags).toEqual(["Messages", "Appearance"]);
    expect(defaultThinkingIndicatorDef.description).toContain("snowflake");
    expect(defaultThinkingIndicatorDef.description).toContain("雪花");
    expect(defaultThinkingIndicatorDef.description).toContain("default");
    expect(ISLAND_ROOT_SELECTOR).toContain("[data-chat-island-root]");
    expect(ISLAND_ROOT_SELECTOR).toContain("[data-canvas-island-root]");
    expect(ISLAND_ROOT_SELECTOR).toContain("[data-immersive-island-root]");
    expect(ISLAND_ROOT_SELECTOR).toContain("[data-lcp-region]");
  });

  test("DEFAULT_THINKING_INDICATOR_CSS morphs mounted snowflake indicators to exact 1:1 default three-dot geometry, color, and high-contrast support", () => {
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain(SNOWFLAKE_INDICATOR_SELECTOR);
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain(".xzttl6h.xzttl6h");
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain("color: var(--x13pcbat, var(--gem-sys-color--on-surface, currentColor)) !important;");
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain('[data-snowflake-stage="true"]');
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain("scale: 0.7937 !important;");
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain("display: block !important;");
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain("aspect-ratio: 1 / 1 !important;");
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain("width: 18% !important;");
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain("height: 18% !important;");
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain("border-radius: 9999px !important;");
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain("background-color: currentColor !important;");
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain("transform: none !important;");
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain("[data-snowflake-glyph] > svg");
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain("display: none !important;");
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain("@media (forced-colors: active)");
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain("background-color: CanvasText !important;");
    // Legacy Angular UI <thinking-dots-animation><span class="snowflake-thinking-indicator"> support
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain(LEGACY_SNOWFLAKE_INDICATOR_SELECTOR);
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain(".snowflake-stage");
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain(".snowflake-glyph-wrapper");
    expect(DEFAULT_THINKING_INDICATOR_CSS).toContain("svg.snowflake-glyph");
  });

  test("isSnowflakeRenderCallback identifies uninitialized and resolved React.lazy SnowflakeThinkingIndicator callbacks without false positives", () => {
    const lazyUninit = {
      $$typeof: Symbol.for("react.lazy"),
      _payload: {
        _status: -1,
        _result: () => Promise.resolve("./SnowflakeThinkingIndicator-CQzQCL49.js"),
      },
    };
    const createElement = (type: any, props: any) => ({
      $$typeof: Symbol.for("react.transitional.element"),
      type,
      props,
    });
    function krUninit(e: any) {
      return createElement(lazyUninit, e);
    }
    expect(isSnowflakeRenderCallback(krUninit)).toBe(true);

    function resolvedSnowflakeComponent() {
      return { "data-testid": "thinking-dots-animation", "data-thinking-variant": "snowflake" };
    }
    const lazyResolved = {
      $$typeof: Symbol.for("react.lazy"),
      _payload: {
        _status: 1,
        _result: { default: resolvedSnowflakeComponent },
      },
    };
    function krResolved(e: any) {
      return createElement(lazyResolved, e);
    }
    expect(isSnowflakeRenderCallback(krResolved)).toBe(true);

    const veTracker = (el: any, meta: any) => {
      el.trackElement?.(meta);
    };
    const otherLazy = {
      $$typeof: Symbol.for("react.lazy"),
      _payload: {
        _status: -1,
        _result: () => Promise.resolve("./ChatImageGalleryLightbox-Ca9VSL5f.js"),
      },
    };
    function otherLazyRender(e: any) {
      return createElement(otherLazy, e);
    }
    expect(isSnowflakeRenderCallback(veTracker)).toBe(false);
    expect(isSnowflakeRenderCallback(otherLazyRender)).toBe(false);
    expect(isSnowflakeRenderCallback(null)).toBe(false);
  });

  test("syncSnowflakeThinkingContext neutralizes double-buffered React 19 Context + memoCache and restores cleanly on disable", () => {
    const lazySnow = {
      $$typeof: Symbol.for("react.lazy"),
      _payload: {
        _status: -1,
        _result: () => Promise.resolve("./SnowflakeThinkingIndicator-CQzQCL49.js"),
      },
    };
    const createElement = (type: any, props: any) => ({
      $$typeof: Symbol.for("react.transitional.element"),
      type,
      props,
    });
    function kr(e: any) {
      return createElement(lazySnow, e);
    }
    function krNext(e: any) {
      return createElement(lazySnow, e);
    }

    const holidayCtx: any = {
      $$typeof: Symbol.for("react.context"),
      _currentValue: kr,
      _currentValue2: kr,
    };

    const currentProps = { value: kr, children: null };
    const altProps = { value: kr, children: null };
    const cachedElementProps = { value: kr, children: null };

    const arParentFiber: any = {
      updateQueue: {
        memoCache: {
          data: [[null, null, null, null, null, null, { type: holidayCtx, props: cachedElementProps }]],
        },
      },
    };

    const providerFiber: any = {
      tag: 10,
      type: holidayCtx,
      memoizedProps: currentProps,
      pendingProps: currentProps,
      return: arParentFiber,
    };
    const providerAlternate: any = {
      tag: 10,
      type: holidayCtx,
      memoizedProps: altProps,
      pendingProps: altProps,
      return: arParentFiber,
    };
    providerFiber.alternate = providerAlternate;
    providerAlternate.alternate = providerFiber;

    const indicatorChildFiber: any = {
      tag: 5,
      type: "span",
      return: providerFiber,
    };

    const unknownIslandIndicatorEl: any = {
      __reactFiber$xyz: indicatorChildFiber,
      matches: () => false,
      querySelectorAll: () => [],
    };

    const fakeDoc: any = {
      querySelectorAll: (sel: string) =>
        sel.includes("thinking-dots-animation") ? [unknownIslandIndicatorEl] : [],
    };

    const patched = syncSnowflakeThinkingContext(fakeDoc as ParentNode, true);
    expect(patched).toBe(1);
    expect(holidayCtx._currentValue).toBeUndefined();
    expect(holidayCtx._currentValue2).toBeUndefined();
    expect(providerFiber.memoizedProps.value).toBeUndefined();
    expect(providerAlternate.memoizedProps.value).toBeUndefined();
    expect(cachedElementProps.value).toBeUndefined();

    // Simulate an `Ar` React Compiler cache-miss re-render writing `holidayCtx._currentValue = krNext`
    holidayCtx._currentValue = krNext;
    holidayCtx._currentValue2 = krNext;
    expect(holidayCtx._currentValue).toBeUndefined();
    expect(holidayCtx._currentValue2).toBeUndefined();

    const restored = syncSnowflakeThinkingContext(fakeDoc as ParentNode, false);
    expect(restored).toBeGreaterThanOrEqual(1);
    const desc = Object.getOwnPropertyDescriptor(holidayCtx, "_currentValue");
    expect(desc?.writable).toBe(true);
    expect(desc?.get).toBeUndefined();
    expect(holidayCtx._currentValue).toBe(krNext);
    expect(holidayCtx._currentValue2).toBe(krNext);
    expect(providerFiber.memoizedProps.value).toBe(krNext);
    expect(providerAlternate.memoizedProps.value).toBe(krNext);
    expect(cachedElementProps.value).toBe(krNext);
  });
});
