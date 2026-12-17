import { describe, expect, test } from "bun:test";
import { findTempChatButton, isTempChatAlreadyOn, isTempChatButton } from "./index";

class FakeEl {
  tagName: string;
  attrs: Record<string, string>;
  children: FakeEl[] = [];
  parentElement: FakeEl | null = null;
  textContent: string;

  constructor(tag: string, attrs: Record<string, string> = {}, children: FakeEl[] = [], text = "") {
    this.tagName = tag.toUpperCase();
    this.attrs = { ...attrs };
    this.textContent = text;
    for (const ch of children) this.append(ch);
  }

  get className(): string {
    return this.attrs.class ?? "";
  }

  get childElementCount(): number {
    return this.children.length;
  }

  append(ch: FakeEl) {
    ch.parentElement = this;
    this.children.push(ch);
  }

  getAttribute(k: string): string | null {
    return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
  }

  setAttribute(k: string, v: string): void {
    this.attrs[k] = v;
  }

  get fullText(): string {
    if (this.textContent) return this.textContent;
    return this.children.map((c) => c.fullText).join(" ").trim();
  }

  matchesSingle(raw: string): boolean {
    const s = raw.trim();
    if (!s) return false;
    if (s.startsWith("#")) return this.attrs.id === s.slice(1);
    if (s.startsWith(".")) return this.className.split(/\s+/).includes(s.slice(1));

    const attrParts = [...s.matchAll(/\[([^\]=~*^$|]+)(?:(\*|\^|\$)?=['"]([^'"]*)['"](\s+i)?)?\]/g)];
    const stripped = s.replace(/\[[^\]]+\]/g, "").trim();
    const [tagPart, ...classes] = stripped.split(".").filter(Boolean);
    if (tagPart && !stripped.startsWith(".") && this.tagName !== tagPart.toUpperCase()) return false;
    for (const cls of classes) {
      if (!this.className.split(/\s+/).includes(cls)) return false;
    }
    if (stripped.startsWith(".") && tagPart && !this.className.split(/\s+/).includes(tagPart)) return false;

    for (const [, name, op, val, ci] of attrParts) {
      const actual = this.getAttribute(name);
      if (actual === null) return false;
      if (val !== undefined) {
        const a = ci ? actual.toLowerCase() : actual;
        const v = ci ? val.toLowerCase() : val;
        if (op === "*") {
          if (!a.includes(v)) return false;
        } else if (op === "^") {
          if (!a.startsWith(v)) return false;
        } else if (op === "$") {
          if (!a.endsWith(v)) return false;
        } else if (a !== v) {
          return false;
        }
      }
    }
    return true;
  }

  matches(sel: string): boolean {
    for (const part of sel.split(",").map((x) => x.trim()).filter(Boolean)) {
      const chain = part.split(/\s+/);
      if (chain.length === 1) {
        if (this.matchesSingle(chain[0])) return true;
      } else {
        if (!this.matchesSingle(chain[chain.length - 1])) continue;
        let cur: FakeEl | null = this.parentElement;
        let idx = chain.length - 2;
        while (cur && idx >= 0) {
          if (cur.matchesSingle(chain[idx])) idx--;
          cur = cur.parentElement;
        }
        if (idx < 0) return true;
      }
    }
    return false;
  }

  closest(sel: string): FakeEl | null {
    for (let cur: FakeEl | null = this; cur; cur = cur.parentElement) {
      if (cur.matches(sel)) return cur;
    }
    return null;
  }

  querySelectorAll(sel: string): FakeEl[] {
    const out: FakeEl[] = [];
    const walk = (node: FakeEl) => {
      for (const ch of node.children) {
        if (ch.matches(sel)) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }

  querySelector(sel: string): FakeEl | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
}

// Mirror textContent aggregation for buttons with child spans
Object.defineProperty(FakeEl.prototype, "textContent", {
  get(this: FakeEl & { _text?: string }) {
    if (this._text) return this._text;
    return this.children.map((c) => c.textContent).join(" ").trim();
  },
  set(this: FakeEl & { _text?: string }, v: string) {
    this._text = v;
  },
});

describe("incognito Island UI & Angular temporary chat detection", () => {
  test("finds legacy Angular temp-chat-button", () => {
    const btn = new FakeEl("button", { "aria-label": "Temporary chat" });
    const root = new FakeEl("div", {}, [
      new FakeEl("temp-chat-button", {}, [new FakeEl("gem-icon-button", { class: "temp-chat-entry" }, [btn])]),
    ]);
    expect(findTempChatButton(root as unknown as ParentNode)).toBe(btn as unknown as HTMLElement);
    expect(isTempChatAlreadyOn(btn as unknown as Element, root as unknown as ParentNode)).toBe(false);
    btn.setAttribute("aria-pressed", "true");
    expect(isTempChatAlreadyOn(btn as unknown as Element, root as unknown as ParentNode)).toBe(true);
  });

  test("finds Island UI temp chat by data-testid wrapper and direct button", () => {
    const innerBtn = new FakeEl("button", { type: "button" }, [], "Start");
    const root = new FakeEl("div", {}, [
      new FakeEl("div", { "data-testid": "temp-chat-button" }, [innerBtn]),
    ]);
    expect(findTempChatButton(root as unknown as ParentNode)).toBe(innerBtn as unknown as HTMLElement);
  });

  test("finds Island UI sidenav & header temp chat links/buttons across EN / zh-TW / zh-CN", () => {
    for (const label of ["Temporary chat", "臨時對話", "临时对话", "Incognito"]) {
      const link = new FakeEl("a", { href: "/app?temp=1" }, [], label);
      const sidenav = new FakeEl("div", { "data-sidenav-island-root": "" }, [
        new FakeEl("button", {}, [], "New chat"),
        link,
      ]);
      const root = new FakeEl("div", {}, [sidenav]);
      expect(findTempChatButton(root as unknown as ParentNode)).toBe(link as unknown as HTMLElement);
    }

    const headerBtn = new FakeEl("button", { "aria-label": "Temporary chat" });
    const headerRoot = new FakeEl("div", {}, [
      new FakeEl("header", { "data-testid": "chat-mobile-header" }, [headerBtn]),
    ]);
    expect(findTempChatButton(headerRoot as unknown as ParentNode)).toBe(headerBtn as unknown as HTMLElement);
  });

  test("falls back to Material Symbols icon ligatures inside Island sidenav", () => {
    const iconBtn = new FakeEl("button", {}, [
      new FakeEl("span", { class: "material-symbols-outlined", "aria-hidden": "true" }, [], "chat_dashed"),
    ]);
    const root = new FakeEl("div", {}, [
      new FakeEl("div", { "data-sidenav-island-root": "" }, [
        new FakeEl("button", {}, [new FakeEl("span", { class: "material-symbols-outlined" }, [], "settings")]),
        iconBtn,
      ]),
    ]);
    expect(findTempChatButton(root as unknown as ParentNode)).toBe(iconBtn as unknown as HTMLElement);
  });

  test("ignores unrelated buttons and GG++ owned controls, and detects Island active states", () => {
    const ggppBtn = new FakeEl("button", { class: "ggpp-btn", "aria-label": "Temporary chat" });
    const settingsBtn = new FakeEl("button", { "aria-label": "Settings" }, [], "Settings");
    const root = new FakeEl("div", {}, [
      new FakeEl("div", { id: "ggpp-layer" }, [ggppBtn]),
      new FakeEl("div", { "data-sidenav-island-root": "" }, [settingsBtn]),
    ]);
    expect(isTempChatButton(ggppBtn as unknown as Element)).toBe(false);
    expect(isTempChatButton(settingsBtn as unknown as Element)).toBe(false);
    expect(findTempChatButton(root as unknown as ParentNode)).toBeNull();

    const activeIslandBtn = new FakeEl("button", { "data-testid": "temporary-chat-toggle", "data-state": "on" });
    expect(isTempChatAlreadyOn(activeIslandBtn as unknown as Element, root as unknown as ParentNode)).toBe(true);
  });
});
