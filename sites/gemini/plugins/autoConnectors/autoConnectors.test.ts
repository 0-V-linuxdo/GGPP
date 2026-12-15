import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  formatMessageWithConnectors,
  hasConnectorMention,
  normalizeConnectorList,
  placeLeadingConnectorButton,
  readEditorChipNames,
  renderConnectorButtonContent,
  resolveInputBox,
} from "./index";

type FakeRect = { left: number; right: number; top: number; bottom: number; width: number; height: number };

class FakeEl {
  tagName: string;
  attrs = new Map<string, string>();
  children: (FakeEl | string)[] = [];
  parentElement: FakeEl | null = null;
  styleProps = new Map<string, string>();
  rect: FakeRect = { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };

  style = {
    setProperty: (k: string, v: string) => {
      this.styleProps.set(k, v);
    },
    removeProperty: (k: string) => {
      this.styleProps.delete(k);
    },
  };

  constructor(tagName: string, attrs?: Record<string, string>) {
    this.tagName = tagName.toUpperCase();
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v);
    }
  }

  get previousElementSibling(): FakeEl | null {
    if (!this.parentElement) return null;
    const elems = this.parentElement.children.filter((c): c is FakeEl => c instanceof FakeEl);
    const idx = elems.indexOf(this);
    return idx > 0 ? elems[idx - 1] : null;
  }

  get textContent(): string {
    return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join("");
  }

  setAttribute(k: string, v: string) {
    this.attrs.set(k, v);
  }

  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }

  removeAttribute(k: string) {
    this.attrs.delete(k);
  }

  append(...nodes: (FakeEl | string)[]) {
    for (const n of nodes) {
      if (n instanceof FakeEl) {
        n.remove();
        n.parentElement = this;
      }
      this.children.push(n);
    }
  }

  prepend(...nodes: (FakeEl | string)[]) {
    for (const n of [...nodes].reverse()) {
      if (n instanceof FakeEl) {
        n.remove();
        n.parentElement = this;
      }
      this.children.unshift(n);
    }
  }

  before(node: FakeEl) {
    if (!this.parentElement) return;
    node.remove();
    const idx = this.parentElement.children.indexOf(this);
    if (idx >= 0) {
      node.parentElement = this.parentElement;
      this.parentElement.children.splice(idx, 0, node);
    }
  }

  remove() {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx >= 0) this.parentElement.children.splice(idx, 1);
    this.parentElement = null;
  }

  replaceChildren(...nodes: unknown[]) {
    for (const c of this.children) {
      if (c instanceof FakeEl) c.parentElement = null;
    }
    this.children = [];
    for (const n of nodes) {
      if (n instanceof FakeEl) {
        n.remove();
        n.parentElement = this;
        this.children.push(n);
      } else {
        // Mirror native DOM Element.prototype.replaceChildren string coercion
        this.children.push(String(n));
      }
    }
  }

  contains(other: FakeEl | null): boolean {
    let cur: FakeEl | null = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  getBoundingClientRect(): FakeRect {
    return this.rect;
  }
}

describe("autoConnectors helpers", () => {
  test("normalizeConnectorList strips leading @, trims whitespace, and deduplicates case-insensitively", () => {
    expect(normalizeConnectorList(["@Webcodex", "  webcodex ", "@@Mini   Rdc", "", "  "])).toEqual([
      "Webcodex",
      "Mini Rdc",
    ]);
  });

  test("hasConnectorMention detects existing inline mentions and chip names case-insensitively", () => {
    expect(hasConnectorMention("@Webcodex please check", "Webcodex")).toBe(true);
    expect(hasConnectorMention("please check @webcodex, thanks", "Webcodex")).toBe(true);
    expect(hasConnectorMention("hello @Mini Rdc\nrun test", "Mini Rdc")).toBe(true);
    expect(hasConnectorMention("hello @WebcodexPro", "Webcodex")).toBe(false);
    expect(hasConnectorMention("plain text", "Webcodex", ["Webcodex"])).toBe(true);
  });

  test("formatMessageWithConnectors prepends only missing connectors and keeps message intact", () => {
    expect(formatMessageWithConnectors("继续", ["Webcodex", "Mini Rdc"])).toBe("@Webcodex @Mini Rdc\n继续");
    expect(formatMessageWithConnectors("@Webcodex 继续", ["Webcodex", "Mini Rdc"])).toBe("@Mini Rdc\n@Webcodex 继续");
    expect(formatMessageWithConnectors("@Webcodex @Mini Rdc 继续", ["Webcodex", "Mini Rdc"])).toBe(
      "@Webcodex @Mini Rdc 继续",
    );
    expect(formatMessageWithConnectors("继续", ["Webcodex", "Mini Rdc"], ["Webcodex"])).toBe("@Mini Rdc\n继续");
    expect(formatMessageWithConnectors("   ", ["Webcodex"])).toBe("   ");
    expect(formatMessageWithConnectors("hello", [])).toBe("hello");
  });

  test("readEditorChipNames extracts normalized connector chip names from composer DOM", () => {
    const chips = [
      { textContent: "@Webcodex", getAttribute: () => null },
      { textContent: "", getAttribute: (k: string) => (k === "data-mention-name" ? "Mini Rdc" : null) },
    ];
    const editor = {
      querySelectorAll: () => chips,
    };
    expect(readEditorChipNames(editor as unknown as Element)).toEqual(["Webcodex", "Mini Rdc"]);
  });

  test("renderConnectorButtonContent renders only puzzle SVG (never literal 'false') when count is 0, and badge when > 0", () => {
    const prevDoc = (globalThis as any).document;
    const prevNode = (globalThis as any).Node;
    const prevSVG = (globalThis as any).SVGElement;
    (globalThis as any).Node = FakeEl;
    (globalThis as any).SVGElement = class FakeSVG extends FakeEl {};
    (globalThis as any).document = {
      createElement: (tag: string) => new FakeEl(tag),
      createElementNS: (_ns: string, tag: string) => new (globalThis as any).SVGElement(tag),
    };

    try {
      const btn = new FakeEl("button");

      renderConnectorButtonContent(btn as unknown as HTMLElement, 0);
      expect(btn.children.length).toBe(1);
      expect((btn.children[0] as FakeEl).tagName).toBe("SVG");
      expect(btn.textContent).toBe("");
      expect(btn.textContent).not.toContain("false");

      renderConnectorButtonContent(btn as unknown as HTMLElement, 2);
      expect(btn.children.length).toBe(2);
      expect((btn.children[0] as FakeEl).tagName).toBe("SVG");
      expect((btn.children[1] as FakeEl).tagName).toBe("SPAN");
      expect((btn.children[1] as FakeEl).getAttribute("class")).toBe("ggpp-ac-count");
      expect(btn.textContent).toBe("2");
    } finally {
      (globalThis as any).document = prevDoc;
      (globalThis as any).Node = prevNode;
      (globalThis as any).SVGElement = prevSVG;
    }
  });

  test("placeLeadingConnectorButton mounts OUTSIDE the rounded input box (not inside .leading-actions-wrapper)", () => {
    const composer = new FakeEl("input-container");
    const areaContainer = new FakeEl("div", { class: "input-area-container" });
    const inputAreaV2 = new FakeEl("input-area-v2");
    const inputArea = new FakeEl("div", { class: "input-area" });
    const leadingActions = new FakeEl("div", { class: "leading-actions-wrapper" });

    inputArea.append(leadingActions);
    inputAreaV2.append(inputArea);
    areaContainer.append(inputAreaV2);
    composer.append(areaContainer);

    // Host wider than rounded pill and shifted vertically (e.g. quote bar above pill)
    inputAreaV2.rect = { left: 100, right: 1260, top: 660, bottom: 800, width: 1160, height: 140 };
    inputArea.rect = { left: 300, right: 1060, top: 700, bottom: 756, width: 760, height: 56 };

    (composer as any).querySelector = (sel: string) => {
      if (sel === "input-area-v2 .input-area" || sel === ".input-area") return inputArea;
      if (sel === "input-area-v2") return inputAreaV2;
      if (sel === ".leading-actions-wrapper") return leadingActions;
      return null;
    };

    const btn = new FakeEl("button", { class: "ggpp-ac-btn" });
    const { host, box } = placeLeadingConnectorButton(
      btn as unknown as HTMLElement,
      composer as unknown as HTMLElement,
    );

    expect(box).toBe(inputArea as unknown as HTMLElement);
    expect(host).toBe(inputAreaV2 as unknown as HTMLElement);
    // Mounted outside the rounded input box and never inside .leading-actions-wrapper
    expect(btn.parentElement).toBe(inputAreaV2);
    expect(inputArea.contains(btn)).toBe(false);
    expect(leadingActions.contains(btn)).toBe(false);
    expect(inputArea.previousElementSibling).toBe(btn);
    expect(inputAreaV2.getAttribute("data-ggpp-ac-host")).toBe("");

    // Positioned 8px outside the left edge of the rounded input box and vertically centered with it
    expect(btn.styleProps.get("--ggpp-ac-right")).toBe(`${1260 - 300 + 8}px`);
    expect(btn.styleProps.get("--ggpp-ac-top")).toBe(`${700 - 660 + 28}px`);
  });

  test("resolveInputBox falls back to input-area-v2 when .input-area is not yet present", () => {
    const composer = new FakeEl("input-container");
    const areaContainer = new FakeEl("div", { class: "input-area-container" });
    const inputAreaV2 = new FakeEl("input-area-v2");
    areaContainer.append(inputAreaV2);
    composer.append(areaContainer);

    (composer as any).querySelector = (sel: string) => (sel === "input-area-v2" ? inputAreaV2 : null);

    expect(resolveInputBox(composer as unknown as HTMLElement)).toBe(inputAreaV2 as unknown as HTMLElement);

    const btn = new FakeEl("button", { class: "ggpp-ac-btn" });
    placeLeadingConnectorButton(btn as unknown as HTMLElement, composer as unknown as HTMLElement);
    expect(btn.parentElement).toBe(areaContainer);
    expect(inputAreaV2.contains(btn)).toBe(false);
    expect(inputAreaV2.previousElementSibling).toBe(btn);
  });

  test("autoConnectors source never passes boolean && directly into replaceChildren", () => {
    const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    const calls = [...src.matchAll(/\.replaceChildren\(([\s\S]*?)\);/g)];
    expect(calls.length).toBeGreaterThan(0);
    for (const m of calls) {
      expect(m[1]).not.toContain("&&");
    }
  });
});
