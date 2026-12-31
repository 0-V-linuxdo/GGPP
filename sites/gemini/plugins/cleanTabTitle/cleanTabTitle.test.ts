import { describe, expect, test } from "bun:test";
import cleanTabTitlePlugin, { stripGeminiTitleSuffix } from "./index";

describe("cleanTabTitle plugin", () => {
  test("stripGeminiTitleSuffix strips trailing - Google Gemini and - Gemini suffixes while preserving internal hyphens", () => {
    expect(stripGeminiTitleSuffix("GG++ - Google Gemini")).toBe("GG++");
    expect(stripGeminiTitleSuffix("Browser-Sessions - Google Gemini")).toBe("Browser-Sessions");
    expect(stripGeminiTitleSuffix("Arc Match - Google Gemini")).toBe("Arc Match");
    expect(stripGeminiTitleSuffix("My Project - Part 2 - Google Gemini")).toBe("My Project - Part 2");
    expect(stripGeminiTitleSuffix("Deep Dive – Google Gemini")).toBe("Deep Dive");
    expect(stripGeminiTitleSuffix("Deep Dive — Gemini")).toBe("Deep Dive");
    expect(stripGeminiTitleSuffix("Deep Dive | Google Gemini")).toBe("Deep Dive");
    expect(stripGeminiTitleSuffix("\u200eGG++ - Google Gemini\u200f  ")).toBe("GG++");
  });

  test("stripGeminiTitleSuffix never empties bare home titles or unrelated titles", () => {
    expect(stripGeminiTitleSuffix("Google Gemini")).toBe("Gemini");
    expect(stripGeminiTitleSuffix("Google Gemini", "Google Gemini")).toBe("Google Gemini");
    expect(stripGeminiTitleSuffix("Gemini")).toBe("Gemini");
    expect(stripGeminiTitleSuffix(" - Google Gemini")).toBe("Gemini");
    expect(stripGeminiTitleSuffix("")).toBe("");
    expect(stripGeminiTitleSuffix("GG++")).toBe("GG++");
    expect(stripGeminiTitleSuffix("Google Gemini Architecture Notes")).toBe("Google Gemini Architecture Notes");
  });

  test("lifecycle strips live document.title updates, handles <title> replacement, and restores original title on cleanup", () => {
    const prevDoc = globalThis.document;
    const prevMo = globalThis.MutationObserver;
    const cleanups: Array<() => void> = [];
    const bus = new Map<string, Array<(p?: unknown) => void>>();

    class FakeMo {
      cb: (records: MutationRecord[]) => void;
      static instances: FakeMo[] = [];
      constructor(cb: (records: MutationRecord[]) => void) {
        this.cb = cb;
        FakeMo.instances.push(this);
      }
      observe() {}
      disconnect() {
        const idx = FakeMo.instances.indexOf(this);
        if (idx >= 0) FakeMo.instances.splice(idx, 1);
      }
    }

    let titleEl: any = { nodeType: 1, tagName: "TITLE", textContent: "GG++ - Google Gemini" };
    let currentTitle = "GG++ - Google Gemini";
    let writeCount = 0;

    const fakeDoc: any = {
      get title() {
        return currentTitle;
      },
      set title(v: string) {
        writeCount++;
        currentTitle = v;
        if (titleEl) titleEl.textContent = v;
      },
      head: {
        querySelector: (sel: string) => (sel === "title" ? titleEl : null),
      },
    };

    globalThis.document = fakeDoc;
    globalThis.MutationObserver = FakeMo as unknown as typeof MutationObserver;

    try {
      const def = (cleanTabTitlePlugin as any).ggDef ?? cleanTabTitlePlugin;

      def.start({
        settings: { homeTitle: "Gemini" },
        on: (ev: string, fn: (p?: unknown) => void) => {
          bus.set(ev, [...(bus.get(ev) ?? []), fn]);
        },
        cleanup: (fn: () => void) => cleanups.push(fn),
      });

      expect(fakeDoc.title).toBe("GG++");
      expect(writeCount).toBe(1);

      // Re-firing observer when title is already "GG++" must be a zero-write no-op (no infinite loop)
      for (const mo of [...FakeMo.instances]) {
        mo.cb([{ addedNodes: [] as any, removedNodes: [] as any } as unknown as MutationRecord]);
      }
      expect(writeCount).toBe(1);

      // Simulate React 19 replacing <title> node with a new conversation title
      const nextTitleEl = { nodeType: 1, tagName: "TITLE", textContent: "Arc Match - Google Gemini" };
      titleEl = nextTitleEl;
      currentTitle = "Arc Match - Google Gemini";
      for (const mo of [...FakeMo.instances]) {
        mo.cb([{ addedNodes: [nextTitleEl] as any, removedNodes: [] as any } as unknown as MutationRecord]);
      }
      expect(fakeDoc.title).toBe("Arc Match");

      // Toggling plugin off restores the unstripped "Arc Match - Google Gemini" title
      for (const fn of cleanups) fn();
      expect(fakeDoc.title).toBe("Arc Match - Google Gemini");
    } finally {
      globalThis.document = prevDoc;
      globalThis.MutationObserver = prevMo;
    }
  });
});
