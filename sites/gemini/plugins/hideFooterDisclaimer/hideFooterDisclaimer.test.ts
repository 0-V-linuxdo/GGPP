/**
 * HideFooterDisclaimer — visibility keeps the footer box; the host element
 * covers every locale. Not a live Gemini DOM capture.
 */
import { expect, test, describe } from "bun:test";
import {
  FOOTER_DISCLAIMER_CSS,
  FOOTER_DISCLAIMER_SELECTORS,
  isFooterDisclaimerElement,
} from "./index";
import pluginFactory from "./index";

describe("hideFooterDisclaimer CSS", () => {
  test("hides the tag and the class with visibility, and does not remove the box", () => {
    expect(FOOTER_DISCLAIMER_SELECTORS).toEqual([
      "hallucination-disclaimer",
      ".hallucination-disclaimer",
      "[data-chat-composer-dock] [data-test-id*='disclaimer' i]",
      "[data-chat-composer-dock] [data-testid*='disclaimer' i]",
      "[data-chat-composer-dock] > p",
    ]);
    expect(FOOTER_DISCLAIMER_CSS).toBe(
      `${FOOTER_DISCLAIMER_SELECTORS.join(", ")} { visibility: hidden !important; }`,
    );
    expect(FOOTER_DISCLAIMER_CSS).not.toMatch(/display\s*:/i);
    expect(FOOTER_DISCLAIMER_CSS).not.toMatch(/font-size\s*:|height\s*:|max-height\s*:|content\s*:|opacity\s*:/i);
    expect(FOOTER_DISCLAIMER_CSS.split("{").length - 1).toBe(1);
    expect(FOOTER_DISCLAIMER_CSS).not.toMatch(/ggpp|model-response|button|input|textarea|bard-mode|send-button/i);
  });
});

describe("hideFooterDisclaimer element match", () => {
  test("matches the footer host in English and Chinese, not neighbors or chat text", () => {
    expect(isFooterDisclaimerElement({ tagName: "HALLUCINATION-DISCLAIMER", className: "" })).toBe(true);
    expect(
      isFooterDisclaimerElement({
        tagName: "hallucination-disclaimer",
        className: "ng-star-inserted",
      }),
    ).toBe(true);
    expect(
      isFooterDisclaimerElement({
        tagName: "div",
        className: "hallucination-disclaimer ng-star-inserted",
      }),
    ).toBe(true);
    // Locale is irrelevant: the same hosts carry 中文 and English copy.
    for (const text of ["AI can make mistakes.", "AI 也可能会犯错。", "Gemini 是 AI，也可能会犯错。"]) {
      expect(
        isFooterDisclaimerElement({ tagName: "div", className: "hallucination-disclaimer", text } as {
          tagName: string;
          className: string;
        }),
      ).toBe(true);
      expect(text.length).toBeGreaterThan(0);
    }
    expect(
      isFooterDisclaimerElement({
        tagName: "model-response-disclaimers",
        className: "",
      }),
    ).toBe(false);
    expect(
      isFooterDisclaimerElement({
        tagName: "div",
        className: "condensed-tos-disclaimer",
      }),
    ).toBe(false);
    expect(isFooterDisclaimerElement({ tagName: "button", className: "mode-chip" })).toBe(false);
    expect(isFooterDisclaimerElement({ tagName: "div", className: "ggpp-modal" })).toBe(false);
    expect(isFooterDisclaimerElement({ tagName: "div", className: "hallucination-disclaimer-extra" })).toBe(false);
    expect(isFooterDisclaimerElement({ tagName: "div", className: { baseVal: "hallucination-disclaimer" } })).toBe(false);
    expect(
      isFooterDisclaimerElement({
        tagName: "P",
        className: "x1ghz6dp",
        parentElement: { hasAttribute: (n) => n === "data-chat-composer-dock" },
      }),
    ).toBe(true);
    expect(
      isFooterDisclaimerElement({
        tagName: "P",
        className: "",
        parentElement: { hasAttribute: () => false },
      }),
    ).toBe(false);
  });

  test("a centered footer keeps Default in place when the disclaimer box stays", () => {
    const gap = 8;
    const row = 640;
    const places = (includeDisclaimer: boolean) => {
      const items = [
        { id: "default", w: 72 },
        { id: "yellow", w: 28 },
        { id: "gear", w: 28 },
        ...(includeDisclaimer ? [{ id: "disclaimer", w: 148 }] : []),
      ];
      const total = items.reduce((sum, item) => sum + item.w, 0) + gap * (items.length - 1);
      let x = (row - total) / 2;
      return items.map((item) => {
        const at = x;
        x += item.w + gap;
        return { id: item.id, at, w: item.w };
      });
    };
    const reserved = places(true);
    const removed = places(false);
    expect(reserved.find((item) => item.id === "default")!.at).toBe(
      removed.find((item) => item.id === "default")!.at - 78,
    );
    expect(reserved.find((item) => item.id === "disclaimer")!.w).toBe(148);
    expect(removed.find((item) => item.id === "disclaimer")).toBeUndefined();
  });
});

describe("hideFooterDisclaimer plugin", () => {
  test("default on, composer footer only, one css registration", () => {
    const U = {
      OptionType: { BOOLEAN: "BOOLEAN", STRING: "STRING", NUMBER: "NUMBER", SLIDER: "SLIDER", SELECT: "SELECT", COLOR: "COLOR" },
      StartAt: { Init: "Init", SiteReady: "SiteReady" },
      definePlugin(def: any) {
        return def;
      },
      plugins: {},
    };
    const out = (pluginFactory as any)(U);
    expect(out.name).toBe("hideFooterDisclaimer");
    expect(out.enabledByDefault).toBe(true);
    expect(out.ggTags).toEqual(["Composer", "Declutter"]);
    expect(out.description).toMatch(/footer disclaimer/i);
    expect(out.description).toMatch(/space|shift/i);
    const kept: { text: string | null; removed: boolean }[] = [];
    const prev = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      createElement() {
        const el = {
          text: null as string | null,
          removed: false,
          setAttribute() {},
          set textContent(value: string) {
            this.text = value;
          },
          remove() {
            this.removed = true;
          },
        };
        return el;
      },
      documentElement: {
        appendChild(el: { text: string | null; removed: boolean }) {
          kept.push(el);
        },
      },
    };
    const cleanups: Array<() => void> = [];
    try {
      out.start({ register: (fn: () => void) => cleanups.push(fn) });
    } finally {
      if (prev === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = prev;
    }
    expect(kept.map((el) => el.text)).toEqual([FOOTER_DISCLAIMER_CSS]);
    expect(cleanups).toHaveLength(1);
    cleanups[0]!();
    expect(kept[0]!.removed).toBe(true);
  });
});
