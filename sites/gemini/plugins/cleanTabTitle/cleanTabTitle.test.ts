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

  test("MAIN-world synchronous title descriptor absorbs repeated background-tab title writes with zero dirty intermediate states and preserves React 19 single Text node", () => {
    const prevDoc = globalThis.document;
    const prevWin = (globalThis as any).window;
    const prevUnsafe = (globalThis as any).unsafeWindow;
    const prevMo = globalThis.MutationObserver;
    const cleanups: Array<() => void> = [];

    class FakeMo {
      observe() {}
      disconnect() {}
    }

    const dirtyWritesSeenByEngine: string[] = [];
    let textData = "Browser Sessions - Google Gemini";
    class FakeCharacterData {
      parentNode: any = null;
      nodeType = 3;
      get data() {
        return textData;
      }
      set data(v: string) {
        textData = String(v);
        dirtyWritesSeenByEngine.push(textData);
      }
    }
    const textNode = new FakeCharacterData();

    class FakeNode {
      nodeType = 1;
      tagName = "TITLE";
      childNodes: any[] = [textNode];
      get firstChild() {
        return this.childNodes[0] ?? null;
      }
      get textContent() {
        return textData;
      }
      set textContent(v: string) {
        // Simulate WHATWG replaceAll destroying existing Text node if raw textContent setter runs!
        const replacement = new FakeCharacterData();
        replacement.parentNode = this;
        textData = String(v);
        dirtyWritesSeenByEngine.push(textData);
        this.childNodes = [replacement];
      }
    }

    class FakeTitleElement extends FakeNode {
      get text() {
        return this.textContent;
      }
      set text(v: string) {
        this.textContent = v;
      }
    }

    const titleEl = new FakeTitleElement();
    textNode.parentNode = titleEl;

    class FakeDocument {
      defaultView: any = null;
      head = {
        querySelector: (sel: string) => (sel === "title" ? titleEl : null),
        querySelectorAll: (sel: string) => (sel === "title" ? [titleEl] : []),
      };
      get title() {
        return textData;
      }
      set title(v: string) {
        titleEl.textContent = String(v);
      }
    }

    const mainDoc = new FakeDocument();
    const mainWin: any = {
      document: mainDoc,
      Document: FakeDocument,
      Node: FakeNode,
      CharacterData: FakeCharacterData,
      HTMLTitleElement: FakeTitleElement,
    };
    mainDoc.defaultView = mainWin;

    globalThis.document = mainDoc as unknown as Document;
    (globalThis as any).window = mainWin;
    (globalThis as any).unsafeWindow = mainWin;
    globalThis.MutationObserver = FakeMo as unknown as typeof MutationObserver;

    const origNodeTextDesc = Object.getOwnPropertyDescriptor(FakeNode.prototype, "textContent");
    const origCharDataDesc = Object.getOwnPropertyDescriptor(FakeCharacterData.prototype, "data");

    try {
      const def = (cleanTabTitlePlugin as any).ggDef ?? cleanTabTitlePlugin;
      def.start({
        settings: { homeTitle: "Gemini" },
        on: () => {},
        cleanup: (fn: () => void) => cleanups.push(fn),
      });

      // Global Node.prototype.textContent and CharacterData.prototype.data must NEVER be wrapped
      // (preserving native Blink/V8 C++ DOM text setters during typing and streaming).
      expect(Object.getOwnPropertyDescriptor(FakeNode.prototype, "textContent")?.set).toBe(origNodeTextDesc?.set);
      expect(Object.getOwnPropertyDescriptor(FakeCharacterData.prototype, "data")?.set).toBe(origCharDataDesc?.set);

      // Initial startup stripped suffix in-place without replacing React 19's single Text node
      expect(mainDoc.title).toBe("Browser Sessions");
      expect(titleEl.firstChild).toBe(textNode);
      expect(dirtyWritesSeenByEngine).toEqual(["Browser Sessions"]);

      // Simulate Gemini's background-tab RxJS Title service repeatedly writing `... - Google Gemini`
      for (let i = 0; i < 10; i++) {
        mainDoc.title = "Browser Sessions - Google Gemini";
        titleEl.textContent = "Browser Sessions - Google Gemini";
        titleEl.text = "Browser Sessions - Google Gemini";
        textNode.data = "Browser Sessions - Google Gemini";
      }

      // ZERO additional engine writes and ZERO `- Google Gemini` frames ever reached the DOM/IPC!
      expect(mainDoc.title).toBe("Browser Sessions");
      expect(titleEl.firstChild).toBe(textNode);
      expect(dirtyWritesSeenByEngine).toEqual(["Browser Sessions"]);

      // Changing to a new conversation title updates once cleanly in-place with zero suffix flash
      mainDoc.title = "汇喜 v3 - Google Gemini";
      expect(mainDoc.title).toBe("汇喜 v3");
      expect(titleEl.firstChild).toBe(textNode);
      expect(dirtyWritesSeenByEngine).toEqual(["Browser Sessions", "汇喜 v3"]);

      // Cleanup restores native descriptors and original unstripped title
      for (const fn of cleanups) fn();
      expect(mainDoc.title).toBe("汇喜 v3 - Google Gemini");
    } finally {
      globalThis.document = prevDoc;
      (globalThis as any).window = prevWin;
      (globalThis as any).unsafeWindow = prevUnsafe;
      globalThis.MutationObserver = prevMo;
    }
  });
});
