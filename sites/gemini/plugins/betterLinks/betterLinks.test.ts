import { describe, expect, test } from "bun:test";
import { betterLinksCss, isReactManagedContainer, linkifyElement } from "./index";

class FakeEl {
  tagName: string;
  attrs: Record<string, string>;
  parentElement: FakeEl | null = null;
  children: FakeEl[] = [];
  [key: string]: unknown;

  constructor(tag: string, attrs: Record<string, string> = {}, children: FakeEl[] = []) {
    this.tagName = tag.toUpperCase();
    this.attrs = { ...attrs };
    for (const ch of children) {
      ch.parentElement = this;
      this.children.push(ch);
    }
  }

  getAttribute(k: string): string | null {
    return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
  }

  matchesSingle(raw: string): boolean {
    const s = raw.trim();
    const attrParts = [...s.matchAll(/\[([^\]=]+)(?:=['"]([^'"]*)['"])?\]/g)];
    const tag = s.replace(/\[[^\]]+\]/g, "").trim();
    if (tag && this.tagName !== tag.toUpperCase()) return false;
    for (const [, name, val] of attrParts) {
      const actual = this.getAttribute(name);
      if (actual === null) return false;
      if (val !== undefined && actual !== val) return false;
    }
    return true;
  }

  matches(sel: string): boolean {
    return sel
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean)
      .some((part) => this.matchesSingle(part));
  }

  closest(sel: string): FakeEl | null {
    for (let cur: FakeEl | null = this; cur; cur = cur.parentElement) {
      if (cur.matches(sel)) return cur;
    }
    return null;
  }
}

describe("betterLinks Island UI React reconciliation safety", () => {
  test("betterLinksCss styles links across both Angular and Island UI message containers", () => {
    const css = betterLinksCss({ linkColor: "#112233", enableVisitedColor: true, visitedColor: "#445566" });
    expect(css).toContain("message-content");
    expect(css).toContain("[data-model-response-turn-id]");
    expect(css).toContain('[data-test-id="model-response"]');
    expect(css).toContain('[data-test-id="user-query"]');
    expect(css).toContain("#112233");
    expect(css).toContain(":visited");
    expect(css).toContain("#445566");
  });

  test("identifies Island UI React containers and skips destructive Text.replaceWith()", () => {
    const islandContent = new FakeEl("div", { "data-model-response-turn-id": "turn-1" });
    new FakeEl("div", { "data-chat-island-root": "" }, [
      new FakeEl("div", { "data-test-id": "model-response" }, [islandContent]),
    ]);

    const nonAngularModelResp = new FakeEl("div", {}, []);
    new FakeEl("div", { "data-test-id": "model-response" }, [nonAngularModelResp]);

    const fiberEl = new FakeEl("div");
    fiberEl.__reactFiber$abc = {};

    expect(isReactManagedContainer(islandContent as unknown as Element)).toBe(true);
    expect(isReactManagedContainer(nonAngularModelResp as unknown as Element)).toBe(true);
    expect(isReactManagedContainer(fiberEl as unknown as Element)).toBe(true);

    let walkerCalled = false;
    islandContent.ownerDocument = {
      createTreeWalker() {
        walkerCalled = true;
        throw new Error("should not walk React container");
      },
    };
    expect(linkifyElement(islandContent as unknown as HTMLElement)).toBe(0);
    expect(walkerCalled).toBe(false);
  });

  test("preserves legacy Angular container linkification", () => {
    const markdown = new FakeEl("div", { class: "markdown" });
    new FakeEl("model-response", {}, [new FakeEl("message-content", {}, [markdown])]);
    expect(isReactManagedContainer(markdown as unknown as Element)).toBe(false);

    const replaced: unknown[] = [];
    const fakeTextNode = {
      textContent: "Visit example.com/docs today",
      parentElement: { closest: () => null },
      replaceWith(frag: unknown) {
        replaced.push(frag);
      },
    };

    const appended: unknown[] = [];
    const prevDoc = (globalThis as Record<string, unknown>).document;
    const prevFilter = (globalThis as Record<string, unknown>).NodeFilter;
    const prevNode = (globalThis as Record<string, unknown>).Node;
    const fakeDoc = {
      createTreeWalker() {
        let done = false;
        return {
          nextNode() {
            if (done) return null;
            done = true;
            return fakeTextNode;
          },
        };
      },
      createDocumentFragment() {
        return {
          append(...args: unknown[]) {
            appended.push(...args);
          },
        };
      },
      createElement(tag: string) {
        const el = {
          tagName: tag.toUpperCase(),
          attrs: {} as Record<string, string>,
          children: [] as unknown[],
          setAttribute(k: string, v: string) {
            this.attrs[k] = v;
          },
          append(...nodes: unknown[]) {
            this.children.push(...nodes);
          },
        };
        return el;
      },
      createTextNode(t: string) {
        return t;
      },
    };

    (globalThis as Record<string, unknown>).document = fakeDoc;
    (globalThis as Record<string, unknown>).NodeFilter = { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 };
    (globalThis as Record<string, unknown>).Node = class FakeNode {};
    try {
      markdown.ownerDocument = fakeDoc;
      const made: HTMLAnchorElement[] = [];
      const count = linkifyElement(markdown as unknown as HTMLElement, made);
      expect(count).toBe(1);
      expect(made).toHaveLength(1);
      expect(replaced).toHaveLength(1);
    } finally {
      (globalThis as Record<string, unknown>).document = prevDoc;
      (globalThis as Record<string, unknown>).NodeFilter = prevFilter;
      (globalThis as Record<string, unknown>).Node = prevNode;
    }
  });
});
