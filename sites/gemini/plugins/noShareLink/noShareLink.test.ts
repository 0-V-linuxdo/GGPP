import { describe, expect, test } from "bun:test";
import {
  NO_SHARE_ATTR,
  NO_SHARE_LINK_CSS,
  NO_SHARE_WRAP_ATTR,
  clearHiddenShareMenuItems,
  isShareMenuItem,
  markShareMenuItems,
} from "./index";

class FakeEl {
  tagName: string;
  attrs: Record<string, string>;
  children: FakeEl[] = [];
  parentElement: FakeEl | null = null;
  _text = "";

  constructor(tag: string, attrs: Record<string, string> = {}, children: FakeEl[] = [], text = "") {
    this.tagName = tag.toUpperCase();
    this.attrs = { ...attrs };
    this._text = text;
    for (const ch of children) this.append(ch);
  }

  get className(): string {
    return this.attrs.class ?? "";
  }

  get textContent(): string {
    if (this._text) return this._text;
    return this.children.map((c) => c.textContent).join(" ").trim();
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

  removeAttribute(k: string): void {
    delete this.attrs[k];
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
        } else if (a !== v) {
          return false;
        }
      }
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
}

describe("noShareLink Island UI menu detection and CSS rules", () => {
  test("CSS covers legacy, data-testid variants, marked items, and single-child outer wrappers", () => {
    expect(NO_SHARE_LINK_CSS).toContain("[role='menuitem'][data-test-id='share-button']");
    expect(NO_SHARE_LINK_CSS).toContain("gem-menu-item[data-test-id='share-button']");
    expect(NO_SHARE_LINK_CSS).toContain("[data-testid*='share' i]");
    expect(NO_SHARE_LINK_CSS).toContain(`[${NO_SHARE_ATTR}='1']`);
    expect(NO_SHARE_LINK_CSS).toContain(`:is(div, span, li)[${NO_SHARE_WRAP_ATTR}='1']:not([role='menu'])`);
    expect(NO_SHARE_LINK_CSS).not.toContain(":has(");
  });

  test("marks Island [role='menu'] share items by data-testid, multilingual labels, and Material Symbols icon", () => {
    const byTestId = new FakeEl("div", { role: "menuitem", "data-testid": "share-conversation-button" }, [], "Export");
    const byEn = new FakeEl("div", { role: "menuitem" }, [
      new FakeEl("span", { class: "material-symbols-outlined" }, [], "link"),
      new FakeEl("span", {}, [], "Share & export"),
    ]);
    const byZhTw = new FakeEl("div", { role: "menuitem" }, [], "建立公開連結");
    const byZhCn = new FakeEl("div", { role: "menuitem" }, [], "创建公开链接");
    const byShared = new FakeEl("div", { role: "menuitem" }, [], "共用");
    const byIcon = new FakeEl("div", { role: "menuitem" }, [
      new FakeEl("span", { class: "material-symbols-outlined", "aria-hidden": "true" }, [], "share"),
      new FakeEl("span", {}, [], "Send link"),
    ]);
    const keepDelete = new FakeEl("div", { role: "menuitem", "data-testid": "delete-button" }, [], "Delete");
    const keepPin = new FakeEl("div", { role: "menuitem" }, [], "Pin");
    const keepScreenShare = new FakeEl("div", { role: "menuitem" }, [], "Screen share");
    const keepGgpp = new FakeEl("div", { role: "menuitem", class: "ggpp-native-item" }, [], "Share");

    const menu = new FakeEl("div", { role: "menu" }, [
      new FakeEl("div", {}, [byTestId]),
      byEn,
      byZhTw,
      byZhCn,
      byShared,
      byIcon,
      keepDelete,
      keepPin,
      keepScreenShare,
      keepGgpp,
    ]);
    const outsideShareBtn = new FakeEl("button", { "data-testid": "share-button" }, [], "Share");
    const root = new FakeEl("div", {}, [menu, outsideShareBtn]);

    const count = markShareMenuItems(root as unknown as ParentNode);
    expect(count).toBe(6);
    expect(menu.children[0].getAttribute(NO_SHARE_WRAP_ATTR)).toBe("1");
    for (const el of [byTestId, byEn, byZhTw, byZhCn, byShared, byIcon]) {
      expect(el.getAttribute(NO_SHARE_ATTR)).toBe("1");
    }
    for (const el of [keepDelete, keepPin, keepScreenShare, keepGgpp, outsideShareBtn]) {
      expect(el.getAttribute(NO_SHARE_ATTR)).toBeNull();
    }
    expect(isShareMenuItem(outsideShareBtn as unknown as Element)).toBe(false);

    clearHiddenShareMenuItems(root as unknown as ParentNode);
    expect(byTestId.getAttribute(NO_SHARE_ATTR)).toBeNull();
    expect(menu.children[0].getAttribute(NO_SHARE_WRAP_ATTR)).toBeNull();
  });

  test("ignores Share-like items inside Island #at-mentions-v2-panel", () => {
    const mentionItem = new FakeEl("button", { role: "menuitem", "aria-label": "Share" }, [], "Share");
    const mentionMenu = new FakeEl("div", { role: "menu" }, [mentionItem]);
    const mentionPanel = new FakeEl("div", { id: "at-mentions-v2-panel" }, [mentionMenu]);
    // Patch closest on mentionPanel/menu/item to recognize #at-mentions-v2-panel
    const origMatches = FakeEl.prototype.matches;
    FakeEl.prototype.matches = function (sel: string): boolean {
      if (sel.includes("#at-mentions-v2-panel") && this.attrs.id === "at-mentions-v2-panel") return true;
      return origMatches.call(this, sel);
    };
    try {
      expect(isShareMenuItem(mentionItem as unknown as Element)).toBe(false);
      expect(markShareMenuItems(mentionPanel as unknown as ParentNode)).toBe(0);
      expect(mentionItem.getAttribute(NO_SHARE_ATTR)).toBeNull();
    } finally {
      FakeEl.prototype.matches = origMatches;
    }
  });

  test("marks share_2共用 inside <body class='ggpp-ms-no-chevron ggpp-ms-compact-menu'> without false isGgppOwned skip", () => {
    const share2Row = new FakeEl("div", { role: "menuitem" }, [
      new FakeEl("span", { "aria-hidden": "true" }, [], "share_2"),
      new FakeEl("span", {}, [], "共用"),
    ]);
    const menu = new FakeEl("div", { role: "menu" }, [share2Row]);
    const portal = new FakeEl("div", { "data-base-ui-portal": "" }, [menu]);
    const body = new FakeEl("body", { class: "ggpp-ms-no-chevron ggpp-ms-compact-menu" }, [portal]);
    const html = new FakeEl("html", { lang: "zh-TW" }, [body]);

    expect(markShareMenuItems(html as unknown as ParentNode)).toBe(1);
    expect(share2Row.getAttribute(NO_SHARE_ATTR)).toBe("1");
  });

  test("marks Neon Island top conversation menu share_1 ligature even when data-test-id is absent and locale is non-EN/ZH", () => {
    const share1Row = new FakeEl("div", { role: "menuitem" }, [
      new FakeEl("span", { "aria-hidden": "true" }, [], "share_1"),
      new FakeEl("span", {}, [], "Partager la conversation"),
    ]);
    const menu = new FakeEl("div", { role: "menu" }, [share1Row]);
    expect(isShareMenuItem(share1Row as unknown as Element)).toBe(true);
    expect(markShareMenuItems(menu as unknown as ParentNode)).toBe(1);
    expect(share1Row.getAttribute(NO_SHARE_ATTR)).toBe("1");
  });

  test("strips leading ligatures without corrupting English words starting with 'Share' (e.g. Shared / Unshare)", () => {
    const sharedLinksRow = new FakeEl("div", { role: "menuitem" }, [
      new FakeEl("span", { "aria-hidden": "true" }, [], "link"),
      new FakeEl("span", {}, [], "Shared links"),
    ]);
    const unshareRow = new FakeEl("div", { role: "menuitem" }, [
      new FakeEl("span", { "aria-hidden": "true" }, [], "link_off"),
      new FakeEl("span", {}, [], "Unshare"),
    ]);
    const concatCjkShareRow = new FakeEl(
      "div",
      { role: "menuitem" },
      [new FakeEl("span", { "aria-hidden": "true" }, [], "share_1")],
      "share_1分享對話",
    );
    const menu = new FakeEl("div", { role: "menu" }, [sharedLinksRow, unshareRow, concatCjkShareRow]);
    expect(isShareMenuItem(sharedLinksRow as unknown as Element)).toBe(false);
    expect(isShareMenuItem(unshareRow as unknown as Element)).toBe(false);
    expect(isShareMenuItem(concatCjkShareRow as unknown as Element)).toBe(true);
    expect(markShareMenuItems(menu as unknown as ParentNode)).toBe(1);
  });

  test("NO_SHARE_LINK_CSS and isShareMenuItem hide Neon Island jslog='211965;...' Share rows at Frame 0", () => {
    expect(NO_SHARE_LINK_CSS).toContain("[role='menu'] [role='menuitem'][jslog^='211965;']");
    const jslogOnlyRow = new FakeEl("div", {
      role: "menuitem",
      jslog: "211965;track:impression,generic_click",
    });
    const menu = new FakeEl("div", { role: "menu" }, [jslogOnlyRow]);
    expect(isShareMenuItem(jslogOnlyRow as unknown as Element)).toBe(true);
    expect(markShareMenuItems(menu as unknown as ParentNode)).toBe(1);
  });

  test("marks Share conversation inside ChatListStatus .ggpp-cls-native-menu fallback menu", () => {
    const shareItem = new FakeEl(
      "div",
      { role: "menuitem", class: "ggpp-cls-native-item", "data-test-id": "share-button" },
      [
        new FakeEl("div", { class: "ggpp-cls-native-item-inner" }, [
          new FakeEl("div", { class: "ggpp-cls-native-item-icon" }, [
            new FakeEl("span", { class: "ggpp-cls-lumi-icon", fonticon: "share_2", "aria-hidden": "true" }),
          ]),
          new FakeEl("div", { class: "ggpp-cls-native-item-label" }, [], "Share conversation"),
        ]),
      ],
    );
    const deleteItem = new FakeEl(
      "div",
      { role: "menuitem", class: "ggpp-cls-native-item ggpp-cls-danger", "data-test-id": "delete-button" },
      [new FakeEl("div", { class: "ggpp-cls-native-item-label" }, [], "Delete")],
    );
    const menu = new FakeEl(
      "div",
      { role: "menu", class: "ggpp-cls-native-menu ggpp-cls-fallback-menu" },
      [shareItem, deleteItem],
    );
    expect(isShareMenuItem(shareItem as unknown as Element)).toBe(true);
    expect(isShareMenuItem(deleteItem as unknown as Element)).toBe(false);
    expect(markShareMenuItems(menu as unknown as ParentNode)).toBe(1);
  });
});
