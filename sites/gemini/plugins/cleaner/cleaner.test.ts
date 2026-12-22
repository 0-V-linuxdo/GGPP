import { describe, expect, test } from "bun:test";
import {
  CLEANER_LOCKED_MODEL_ATTR,
  CLEANER_PROMO_ATTR,
  cleanerCss,
  clearCleanerMarks,
  hasLockIcon,
  isIslandPromoGreeting,
  isLockedModelMenuItem,
  markIslandPromoGreetings,
  markLockedModels,
} from "./index";

const on = {
  hideUpgrade: true,
  hidePromoGreeting: true,
  hideGetApp: true,
  hideBanners: true,
  hideLockedModels: true,
};

test("cleaner display:none rules do not include the footer disclaimer", () => {
  const css = cleanerCss(on);
  expect(css).toHaveLength(1);
  expect(css[0]).toContain("display: none !important");
  expect(css[0]).not.toContain("hallucination-disclaimer");
  expect(css[0]).toContain("condensed-tos-disclaimer");
});

test("cleaner emits no CSS when all toggles are off", () => {
  const css = cleanerCss({
    hideUpgrade: false,
    hidePromoGreeting: false,
    hideGetApp: false,
    hideBanners: false,
    hideLockedModels: false,
  });
  expect(css).toEqual([]);
});

test("cleaner collapses guarded single-child wrappers for upgrade, get-app, and empty promo greeting", () => {
  const upgradeCss = cleanerCss({ ...on, hidePromoGreeting: false, hideGetApp: false, hideBanners: false, hideLockedModels: false })[0];
  expect(upgradeCss).toContain(":is(div, span):not(:is(user-query, [data-test-id='user-query'], [data-testid='user-query'], model-response, [data-test-id='model-response'], [data-testid='model-response'], [data-testid='chat-split-layout'], [data-test-id='chat-split-layout'], [data-header-mode], chat-spark-toggle, [role='tablist'], [role='tab'])):not(:has(.ggpp-greeting, [data-chat-composer-dock], input-container, [data-test-id='bard-mode-menu-button'], chat-spark-toggle, [role='tablist'], [role='tab'], [data-testid='chat-split-layout'], [data-test-id='chat-split-layout'], user-query, [data-test-id='user-query'], [data-testid='user-query'], model-response, [data-test-id='model-response'], [data-testid='model-response'])):has(> :is(");
  expect(upgradeCss).toContain("[data-test-id='desktop-upgrade-tier2-button']");
  expect(upgradeCss).toContain(":only-child)");

  const getAppCss = cleanerCss({ ...on, hideUpgrade: false, hidePromoGreeting: false, hideBanners: false, hideLockedModels: false })[0];
  expect(getAppCss).toContain(":is(div, span):not(:is(user-query, [data-test-id='user-query'], [data-testid='user-query'], model-response, [data-test-id='model-response'], [data-testid='model-response'], [data-testid='chat-split-layout'], [data-test-id='chat-split-layout'], [data-header-mode], chat-spark-toggle, [role='tablist'], [role='tab'])):not(:has(.ggpp-greeting, [data-chat-composer-dock], input-container, [data-test-id='bard-mode-menu-button'], chat-spark-toggle, [role='tablist'], [role='tab'], [data-testid='chat-split-layout'], [data-test-id='chat-split-layout'], user-query, [data-test-id='user-query'], [data-testid='user-query'], model-response, [data-test-id='model-response'], [data-testid='model-response'])):has(> :is(desktop-get-app-button,");
  expect(getAppCss).toContain(":only-child)");

  const promoCss = cleanerCss({ ...on, hideUpgrade: false, hideGetApp: false, hideBanners: false, hideLockedModels: false })[0];
  expect(promoCss).toContain("new-model-promo-greeting:not(:has(.ggpp-greeting))");
});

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

  get childElementCount(): number {
    return this.children.length;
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
        } else if (op === "^") {
          if (!a.startsWith(v)) return false;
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

  querySelector(sel: string): FakeEl | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
}

describe("cleaner Island UI hideLockedModels & hidePromoGreeting", () => {
  test("CSS includes Island UI locked-model and promo-greeting rules with wrapper collapse", () => {
    const lockedCss = cleanerCss({ ...on, hideUpgrade: false, hidePromoGreeting: false, hideGetApp: false, hideBanners: false })[0];
    expect(lockedCss).toContain(`[${CLEANER_LOCKED_MODEL_ATTR}='1']`);
    expect(lockedCss).toContain(`:is(div, span, li):not([role='menu'])`);
    expect(lockedCss).toContain(":only-child)");

    const promoCss = cleanerCss({ ...on, hideUpgrade: false, hideGetApp: false, hideBanners: false, hideLockedModels: false })[0];
    expect(promoCss).toContain("[data-testid*='promo-greeting' i]");
    expect(promoCss).toContain(`[${CLEANER_PROMO_ATTR}='1']`);
  });

  test("identifies and marks Island UI locked models with Material Symbols <span>lock</span>", () => {
    const unlockedFlash = new FakeEl("div", { role: "menuitemradio" }, [new FakeEl("span", {}, [], "2.5 Flash")]);
    const lockedHydrogen = new FakeEl("div", { role: "menuitemradio" }, [
      new FakeEl("span", {}, [], "4 Hydrogen"),
      new FakeEl("span", { class: "material-symbols-outlined" }, [], "lock"),
    ]);
    const lockedNeon = new FakeEl("div", { role: "menuitem" }, [
      new FakeEl("span", {}, [], "4 Neon"),
      new FakeEl("span", {}, [], "lock"),
    ]);
    const lockedCarbon = new FakeEl("div", { role: "menuitemradio" }, [
      new FakeEl("span", {}, [], "4 Carbon"),
      new FakeEl("span", {}, [], "lock"),
    ]);
    const modelMenu = new FakeEl("div", { role: "menu" }, [
      new FakeEl("div", {}, [unlockedFlash]),
      new FakeEl("div", {}, [lockedHydrogen]),
      new FakeEl("div", {}, [lockedNeon]),
      new FakeEl("div", {}, [lockedCarbon]),
    ]);

    const nonModelMenu = new FakeEl("div", { role: "menu" }, [
      new FakeEl("div", { role: "menuitem" }, [
        new FakeEl("span", {}, [], "Privacy"),
        new FakeEl("span", {}, [], "lock"),
      ]),
    ]);
    const root = new FakeEl("div", {}, [modelMenu, nonModelMenu]);

    expect(hasLockIcon(lockedHydrogen as unknown as Element)).toBe(true);
    expect(hasLockIcon(unlockedFlash as unknown as Element)).toBe(false);

    const marked = markLockedModels(root as unknown as ParentNode);
    expect(marked).toBe(3);
    expect(lockedHydrogen.getAttribute(CLEANER_LOCKED_MODEL_ATTR)).toBe("1");
    expect(lockedNeon.getAttribute(CLEANER_LOCKED_MODEL_ATTR)).toBe("1");
    expect(lockedCarbon.getAttribute(CLEANER_LOCKED_MODEL_ATTR)).toBe("1");
    expect(unlockedFlash.getAttribute(CLEANER_LOCKED_MODEL_ATTR)).toBeNull();
    expect(isLockedModelMenuItem(nonModelMenu.children[0] as unknown as Element)).toBe(false);

    clearCleanerMarks(root as unknown as ParentNode);
    expect(lockedHydrogen.getAttribute(CLEANER_LOCKED_MODEL_ATTR)).toBeNull();
  });

  test("identifies and marks Island UI home promo banners while protecting .ggpp-greeting and active chats", () => {
    const promoByTestId = new FakeEl("div", { "data-testid": "home-promo-banner" }, [], "Try our newest model");
    const promoBanner = new FakeEl("div", { role: "banner" }, [], "Introducing Gemini 4 — Let's go");
    const ggppGreeting = new FakeEl("div", { "data-testid": "zero-state-promo-wrap" }, [
      new FakeEl("h1", { class: "ggpp-greeting" }, [], "Hello"),
    ]);
    const composerDock = new FakeEl("div", { "data-chat-composer-dock": "" }, [], "Ask Gemini");
    const homeIsland = new FakeEl("div", { "data-chat-island-root": "" }, [
      promoByTestId,
      promoBanner,
      ggppGreeting,
      composerDock,
    ]);

    const activeChatPromo = new FakeEl("div", { "data-testid": "home-promo-banner" }, [], "Promo");
    const activeIsland = new FakeEl("div", { "data-chat-island-root": "" }, [
      new FakeEl("div", { "data-test-id": "model-response" }, [], "Reply"),
      activeChatPromo,
    ]);

    const root = new FakeEl("div", {}, [homeIsland, activeIsland]);
    const marked = markIslandPromoGreetings(root as unknown as ParentNode);
    expect(marked).toBe(2);
    expect(promoByTestId.getAttribute(CLEANER_PROMO_ATTR)).toBe("1");
    expect(promoBanner.getAttribute(CLEANER_PROMO_ATTR)).toBe("1");
    expect(ggppGreeting.getAttribute(CLEANER_PROMO_ATTR)).toBeNull();
    expect(isIslandPromoGreeting(activeChatPromo as unknown as Element)).toBe(false);

    clearCleanerMarks(root as unknown as ParentNode);
    expect(promoByTestId.getAttribute(CLEANER_PROMO_ATTR)).toBeNull();
  });

  test("isLockedModelMenuItem ignores locked rows inside Island #at-mentions-v2-panel", () => {
    const lockedMentionItem = {
      matches: (sel: string) => sel.includes("[role='menuitem']"),
      getAttribute: () => null,
      closest: (sel: string) => (sel.includes("#at-mentions-v2-panel") ? {} : null),
      querySelector: () => null,
      querySelectorAll: () => [{ childElementCount: 0, textContent: "lock" }],
      textContent: "lock Private Connector",
    } as unknown as Element;
    expect(isLockedModelMenuItem(lockedMentionItem)).toBe(false);
  });

  test("isLockedModelMenuItem never hides Thinking level submenu triggers with aria-haspopup='menu'", () => {
    const submenuTrigger = new FakeEl(
      "div",
      { role: "menuitem", "aria-haspopup": "menu" },
      [new FakeEl("span", {}, [], "思考程度"), new FakeEl("span", {}, [], "lock")],
    );
    const modelMenu = new FakeEl("div", { role: "menu" }, [
      new FakeEl("div", { role: "menuitemradio", "data-test-id": "bard-mode-option-neon" }, [], "Neon"),
      submenuTrigger,
    ]);
    expect(isLockedModelMenuItem(submenuTrigger as unknown as Element)).toBe(false);
    expect(markLockedModels(modelMenu as unknown as ParentNode)).toBe(0);
  });
});
