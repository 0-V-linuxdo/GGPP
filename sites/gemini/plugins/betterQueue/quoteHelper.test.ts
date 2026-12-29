import { expect, test } from "bun:test";
import {
  areComposerQuotesSubsetOf,
  cleanNativeQuoteText,
  clearComposerNativeQuote,
  findComposerNativeQuoteEl,
  readComposerNativeQuote,
} from "./quoteHelper";

/** Zero-dependency mock DOM node supporting CSS selector matching, tree traversal, cloneNode, remove, and click. */
class MockEl {
  tagName: string;
  id = "";
  className = "";
  attrs: Record<string, string> = {};
  ownText = "";
  children: MockEl[] = [];
  parentElement: MockEl | null = null;
  hidden = false;
  title = "";
  style: Record<string, string> = {};
  clicks = 0;
  onClick?: () => void;

  constructor(
    tagName: string,
    opts?: {
      id?: string;
      className?: string;
      attrs?: Record<string, string>;
      text?: string;
      hidden?: boolean;
      title?: string;
      style?: Record<string, string>;
      onClick?: () => void;
    },
    children: MockEl[] = [],
  ) {
    this.tagName = tagName.toUpperCase();
    if (opts?.id) this.id = opts.id;
    if (opts?.className) this.className = opts.className;
    if (opts?.attrs) this.attrs = { ...opts.attrs };
    if (opts?.text) this.ownText = opts.text;
    if (opts?.hidden) this.hidden = opts.hidden;
    if (opts?.title) this.title = opts.title;
    if (opts?.style) this.style = { ...opts.style };
    if (opts?.onClick) this.onClick = opts.onClick;
    for (const c of children) this.append(c);
  }

  append(...nodes: MockEl[]): this {
    for (const n of nodes) {
      n.parentElement = this;
      this.children.push(n);
    }
    return this;
  }

  remove(): void {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx >= 0) this.parentElement.children.splice(idx, 1);
    this.parentElement = null;
  }

  click(): void {
    this.clicks += 1;
    this.onClick?.();
  }

  get previousElementSibling(): MockEl | null {
    if (!this.parentElement) return null;
    const idx = this.parentElement.children.indexOf(this);
    return idx > 0 ? this.parentElement.children[idx - 1] : null;
  }

  get textContent(): string {
    if (!this.children.length) return this.ownText;
    return [this.ownText, ...this.children.map((c) => c.textContent)].filter(Boolean).join(" ");
  }

  getAttribute(name: string): string | null {
    if (name === "id") return this.id || null;
    if (name === "class") return this.className || null;
    if (name === "title") return this.title || this.attrs.title || null;
    return name in this.attrs ? this.attrs[name] : null;
  }

  matches(selector: string): boolean {
    return selector
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .some((part) => this.matchesSingle(part));
  }

  private matchesSingle(part: string): boolean {
    // Handle simple tag / #id / .class / [attr='val'] / [attr*='val' i] / [attr]
    const tokens = part.match(/(?:#[\w-]+|\.[\w-]+|\[[^\]]+\]|^[a-zA-Z][\w-]*)/g);
    if (!tokens || tokens.join("") !== part) return false;
    for (const tok of tokens) {
      if (tok.startsWith("#")) {
        if (this.id !== tok.slice(1)) return false;
      } else if (tok.startsWith(".")) {
        const cls = tok.slice(1);
        if (!this.className.split(/\s+/).includes(cls)) return false;
      } else if (tok.startsWith("[")) {
        const m = tok.match(/^\[([\w-]+)(?:([*]?)=['"]([^'"]*)['"](?:\s+i)?)?\]$/i);
        if (!m) return false;
        const [, attrName, op, val] = m;
        const actual = this.getAttribute(attrName);
        if (actual === null) return false;
        if (val !== undefined) {
          const ci = /\s+i\]$/i.test(tok);
          const a = ci ? actual.toLowerCase() : actual;
          const v = ci ? val.toLowerCase() : val;
          if (op === "*") {
            if (!a.includes(v)) return false;
          } else if (a !== v) {
            return false;
          }
        }
      } else {
        if (this.tagName !== tok.toUpperCase()) return false;
      }
    }
    return true;
  }

  closest(selector: string): MockEl | null {
    let cur: MockEl | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector: string): MockEl[] {
    const out: MockEl[] = [];
    const walk = (node: MockEl) => {
      for (const c of node.children) {
        if (c.matches(selector)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector: string): MockEl | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  cloneNode(deep = false): MockEl {
    const cloned = new MockEl(this.tagName, {
      id: this.id,
      className: this.className,
      attrs: this.attrs,
      text: this.ownText,
      hidden: this.hidden,
      title: this.title,
      style: this.style,
    });
    if (deep) {
      for (const c of this.children) cloned.append(c.cloneNode(true));
    }
    return cloned;
  }
}

const asEl = (node: MockEl): Element => node as unknown as Element;

test("cleanNativeQuoteText strips icon ligatures, leading arrows, NBSP, and zero-width chars while preserving multiline quotes", () => {
  expect(cleanNativeQuoteText("subdirectory_arrow_right  ↳  first\u00a0line\u200b\n\n\nsecond line  close")).toBe(
    "first line\n\nsecond line",
  );
  expect(cleanNativeQuoteText("format_quote   ")).toBe("");
});

test("skips earlier empty or ignored quote matches and finds the real native quote pill via querySelectorAll", () => {
  const ggppQuote = new MockEl("div", { className: "ggpp-q-quote", text: "queued item quote" });
  const emptyHiddenQuote = new MockEl("quoted-text", { hidden: true, text: "stale hidden" });
  const emptyPlaceholder = new MockEl("div", { className: "quote-container", text: "   " });
  const realQuote = new MockEl("div", { className: "quote-bar" }, [
    new MockEl("mat-icon", { attrs: { fonticon: "subdirectory_arrow_right" }, text: "subdirectory_arrow_right" }),
    new MockEl("span", { text: "Actual native quote" }),
    new MockEl("button", { attrs: { "aria-label": "Remove quote" }, text: "close" }),
  ]);
  const editor = new MockEl("rich-textarea", {}, [
    new MockEl("div", { className: "ql-editor" }, [new MockEl("div", { className: "quote-preview", text: "inside editor" })]),
  ]);

  const composer = new MockEl("input-container", {}, [
    ggppQuote,
    emptyHiddenQuote,
    emptyPlaceholder,
    realQuote,
    new MockEl("input-area-v2", {}, [editor]),
  ]);

  expect(findComposerNativeQuoteEl(asEl(composer))).toBe(realQuote as unknown as HTMLElement);
  expect(readComposerNativeQuote(asEl(composer))).toBe("Actual native quote");
});

test("finds native quote pill mounted outside input-area-v2 inside input-container even when passed input-area-v2", () => {
  const quotePill = new MockEl("selection-quote", {}, [new MockEl("span", { text: "Quoted from outer container" })]);
  const inputAreaV2 = new MockEl("input-area-v2", {}, [new MockEl("rich-textarea")]);
  new MockEl("input-container", {}, [quotePill, inputAreaV2]);

  expect(readComposerNativeQuote(asEl(inputAreaV2))).toBe("Quoted from outer container");
});

test("finds native quote pill mounted as a sibling bar directly above input-container while ignoring chat history", () => {
  const chatHistory = new MockEl("chat-history", {}, [
    new MockEl("model-response", {}, [new MockEl("quoted-text", { text: "History quote must be ignored" })]),
  ]);
  const siblingQuoteBar = new MockEl("reply-preview", {}, [
    new MockEl("span", { className: "google-symbols", text: "subdirectory_arrow_right" }),
    new MockEl("span", { text: "Sibling bar quote" }),
    new MockEl("button", { attrs: { "aria-label": "Close" } }),
  ]);
  const composer = new MockEl("input-container", {}, [new MockEl("input-area-v2", {}, [new MockEl("rich-textarea")])]);
  new MockEl("div", { className: "bottom-container" }, [chatHistory, siblingQuoteBar, composer]);

  expect(findComposerNativeQuoteEl(asEl(composer))).toBe(siblingQuoteBar as unknown as HTMLElement);
  expect(readComposerNativeQuote(asEl(composer))).toBe("Sibling bar quote");
});

test("ignores chat history quotes when no composer quote pill exists", () => {
  const chatHistory = new MockEl("infinite-scroller", {}, [
    new MockEl("user-query", {}, [new MockEl("div", { className: "quoted-text", text: "Old user quote" })]),
  ]);
  const composer = new MockEl("input-container", {}, [new MockEl("input-area-v2", {}, [new MockEl("rich-textarea")])]);
  new MockEl("div", { className: "chat-window-content" }, [chatHistory, composer]);

  expect(findComposerNativeQuoteEl(asEl(composer))).toBeNull();
  expect(readComposerNativeQuote(asEl(composer))).toBe("");
});

test("falls back to subdirectory_arrow_right mat-icon textContent without fonticon attribute", () => {
  const pill = new MockEl("div", { className: "custom-pill" }, [
    new MockEl("mat-icon", { text: "subdirectory_arrow_right" }),
    new MockEl("span", { text: "Icon fallback quote" }),
  ]);
  const composer = new MockEl("input-container", {}, [pill, new MockEl("input-area-v2", {}, [new MockEl("rich-textarea")])]);

  expect(findComposerNativeQuoteEl(asEl(composer))).toBe(pill as unknown as HTMLElement);
  expect(readComposerNativeQuote(asEl(composer))).toBe("Icon fallback quote");
});

test("clearComposerNativeQuote clicks sibling dismiss button on parent wrapper when inner quoted-text matched", () => {
  let wrapper!: MockEl;
  const closeBtn = new MockEl("button", {
    attrs: { "aria-label": "Dismiss" },
    onClick: () => wrapper.remove(),
  });
  wrapper = new MockEl("div", { className: "header-row" }, [
    new MockEl("span", { className: "quoted-text", text: "Inner quote span" }),
    closeBtn,
  ]);
  const composer = new MockEl("input-container", {}, [wrapper, new MockEl("input-area-v2", {}, [new MockEl("rich-textarea")])]);

  expect(readComposerNativeQuote(asEl(composer))).toBe("Inner quote span");
  expect(clearComposerNativeQuote(asEl(composer))).toBe(true);
  expect(closeBtn.clicks).toBe(1);
  expect(readComposerNativeQuote(asEl(composer))).toBe("");
});

test("clearComposerNativeQuote supports role=button with close icon and Chinese aria-labels across consecutive queued quotes", () => {
  const composer = new MockEl("input-container", {}, [new MockEl("input-area-v2", {}, [new MockEl("rich-textarea")])]);

  // Queue message #1 with quote 1
  const pill1 = new MockEl("quoted-text", {}, [
    new MockEl("span", { text: "First native quote" }),
    new MockEl("div", {
      attrs: { role: "button", "aria-label": "关闭引用" },
      onClick: () => pill1.remove(),
    }),
  ]);
  composer.children.unshift(pill1);
  pill1.parentElement = composer;

  expect(readComposerNativeQuote(asEl(composer))).toBe("First native quote");
  expect(clearComposerNativeQuote(asEl(composer))).toBe(true);
  expect(readComposerNativeQuote(asEl(composer))).toBe("");

  // Queue message #2 with quote 2
  const pill2 = new MockEl("div", { attrs: { "data-test-id": "selection-quote" } }, [
    new MockEl("span", { text: "Second native quote" }),
    new MockEl(
      "div",
      {
        attrs: { role: "button" },
        onClick: () => pill2.remove(),
      },
      [new MockEl("mat-icon", { attrs: { fonticon: "close" } })],
    ),
  ]);
  composer.children.unshift(pill2);
  pill2.parentElement = composer;

  expect(readComposerNativeQuote(asEl(composer))).toBe("Second native quote");
  expect(clearComposerNativeQuote(asEl(composer))).toBe(true);
  expect(readComposerNativeQuote(asEl(composer))).toBe("");
});

test("works with minimal mocks that only stub querySelector", () => {
  const quoteEl = {
    textContent: "subdirectory_arrow_right minimal quote close",
    closest: () => null,
    cloneNode: () => ({
      textContent: "minimal quote",
      querySelectorAll: () => [],
    }),
  };
  const composer = {
    querySelector: (sel: string) => (sel.includes("quoted-text") ? quoteEl : null),
    querySelectorAll: () => [],
  };
  expect(readComposerNativeQuote(composer as unknown as Element)).toBe("minimal quote");
});

test("detects and dismisses Neon Island UI [data-testid='composer-quote-banner'] while ignoring history submitted quotes and toolbar buttons", () => {
  const historySubmittedQuote = new MockEl(
    "div",
    { attrs: { "data-testid": "user-submitted-quote" } },
    [
      new MockEl("span", { attrs: { "aria-hidden": "true" }, text: "reply" }),
      new MockEl("span", { text: "Old submitted history quote" }),
    ],
  );
  const historyTurn = new MockEl("section", { attrs: { "data-test-id": "user-query" } }, [historySubmittedQuote]);

  let banner!: MockEl;
  const plusBtn = new MockEl("button", { attrs: { "aria-label": "開啟輸入選單，選取工具和上傳類型" } }, [
    new MockEl("span", { attrs: { "aria-hidden": "true" }, text: "plus" }),
  ]);
  const dismissBtn = new MockEl(
    "button",
    {
      attrs: {
        "aria-label": "移除引用的訊息",
        "data-testid": "composer-quote-banner-dismiss",
      },
      onClick: () => banner.remove(),
    },
    [new MockEl("span", { attrs: { "aria-hidden": "true" }, text: "close" })],
  );
  banner = new MockEl(
    "div",
    { attrs: { "data-testid": "composer-quote-banner" } },
    [
      new MockEl("div", {}, [new MockEl("span", { attrs: { "aria-hidden": "true" }, text: "reply" })]),
      new MockEl("div", {}, [new MockEl("span", { text: "Highlighted Island quote text" })]),
      dismissBtn,
    ],
  );
  const lexicalEditor = new MockEl("div", {
    attrs: { "data-test-id": "prompt-input", "data-lexical-editor": "true", contenteditable: "true" },
    text: "Follow-up prompt",
  });
  const sendBtn = new MockEl("button", { attrs: { "data-test-id": "send-button", "aria-label": "傳送訊息" } });
  const formGrid = new MockEl("div", {}, [banner, plusBtn, lexicalEditor, sendBtn]);
  const dock = new MockEl("div", { attrs: { "data-chat-composer-dock": "" } }, [
    new MockEl("form", {}, [formGrid]),
  ]);
  new MockEl("div", { attrs: { "data-chat-container": "" } }, [historyTurn, dock]);

  expect(findComposerNativeQuoteEl(asEl(dock))).toBe(banner as unknown as HTMLElement);
  expect(readComposerNativeQuote(asEl(dock))).toBe("Highlighted Island quote text");
  expect(clearComposerNativeQuote(asEl(dock))).toBe(true);
  expect(dismissBtn.clicks).toBe(1);
  expect(plusBtn.clicks).toBe(0);
  expect(sendBtn.clicks).toBe(0);
  expect(findComposerNativeQuoteEl(asEl(dock))).toBeNull();
  expect(readComposerNativeQuote(asEl(dock))).toBe("");
});

test("falls back to aria-hidden reply icon span on Island UI when data-testid is absent", () => {
  let banner!: MockEl;
  const closeBtn = new MockEl(
    "button",
    { onClick: () => banner.remove() },
    [new MockEl("span", { attrs: { "aria-hidden": "true" }, text: "close" })],
  );
  banner = new MockEl("div", { className: "x9f619 xeuugli" }, [
    new MockEl("span", { attrs: { "aria-hidden": "true" }, text: "reply" }),
    new MockEl("span", { text: "Reply icon fallback quote" }),
    closeBtn,
  ]);
  const editor = new MockEl("div", { attrs: { "data-test-id": "prompt-input", "data-lexical-editor": "true" } });
  const dock = new MockEl("div", { attrs: { "data-chat-composer-dock": "" } }, [
    new MockEl("form", {}, [new MockEl("div", {}, [banner, editor])]),
  ]);

  expect(readComposerNativeQuote(asEl(dock))).toBe("Reply icon fallback quote");
  expect(clearComposerNativeQuote(asEl(dock))).toBe(true);
  expect(closeBtn.clicks).toBe(1);
  expect(readComposerNativeQuote(asEl(dock))).toBe("");
});

test("body/html ggpp-* modifier classes (e.g. body.ggpp-ms-no-chevron) never block native quote detection or dismissal", () => {
  let banner!: MockEl;
  const dismissBtn = new MockEl(
    "button",
    {
      attrs: { "data-testid": "composer-quote-banner-dismiss" },
      onClick: () => banner.remove(),
    },
    [new MockEl("span", { attrs: { "aria-hidden": "true" }, text: "close" })],
  );
  banner = new MockEl("div", { attrs: { "data-testid": "composer-quote-banner" } }, [
    new MockEl("span", { attrs: { "aria-hidden": "true" }, text: "reply" }),
    new MockEl("span", { text: "Quote under body.ggpp-ms-no-chevron" }),
    dismissBtn,
  ]);
  const ggppQueuePill = new MockEl("div", { className: "ggpp-q" }, [
    new MockEl("span", { text: "Queued item inside GG++ widget" }),
  ]);
  const editor = new MockEl("div", { attrs: { "data-test-id": "prompt-input", "data-lexical-editor": "true" } });
  const dock = new MockEl("div", { attrs: { "data-chat-composer-dock": "" } }, [
    ggppQueuePill,
    new MockEl("form", {}, [new MockEl("div", {}, [banner, editor])]),
  ]);
  new MockEl("body", { className: "dark-theme ggpp-ms-no-chevron ggpp-ms-compact-menu" }, [dock]);

  expect(readComposerNativeQuote(asEl(dock))).toBe("Quote under body.ggpp-ms-no-chevron");
  expect(clearComposerNativeQuote(asEl(dock))).toBe(true);
  expect(dismissBtn.clicks).toBe(1);
  expect(findComposerNativeQuoteEl(asEl(dock))).toBeNull();
});

test("v0.2.281: clearComposerNativeQuote invokes React Fiber onDismissReplyQuote/clearQuotes atomically without clicking DOM dismiss buttons", () => {
  let onDismissCalls = 0;
  let dismissSnackId = "";
  let capAlertCalls = 0;
  let banner1!: MockEl;
  let banner2!: MockEl;

  const btn1 = new MockEl(
    "button",
    { attrs: { "data-testid": "composer-quote-banner-dismiss" }, onClick: () => banner1.remove() },
    [new MockEl("span", { attrs: { "aria-hidden": "true" }, text: "close" })],
  );
  const btn2 = new MockEl(
    "button",
    { attrs: { "data-testid": "composer-quote-banner-dismiss" }, onClick: () => banner2.remove() },
    [new MockEl("span", { attrs: { "aria-hidden": "true" }, text: "close" })],
  );
  banner1 = new MockEl("div", { attrs: { "data-testid": "composer-quote-banner" } }, [
    new MockEl("span", { text: "First staged quote" }),
    btn1,
  ]);
  banner2 = new MockEl("div", { attrs: { "data-testid": "composer-quote-banner" } }, [
    new MockEl("span", { text: "Second staged quote" }),
    btn2,
  ]);
  const capAlert = new MockEl("div", { attrs: { "data-testid": "composer-quote-cap-alert" } }, [
    new MockEl("span", { text: "You can quote up to 5 snippets" }),
  ]);
  const list = new MockEl("div", { attrs: { "data-testid": "composer-quote-banner-list" } }, [
    capAlert,
    banner1,
    banner2,
  ]);
  const editor = new MockEl("div", { attrs: { "data-lexical-editor": "true" } });
  const form = new MockEl("form", {}, [list, editor]);
  const dock = new MockEl("div", { attrs: { "data-chat-composer-dock": "" } }, [form]);

  // Attach React Fiber behind Gecko Xray wrappedJSObject wrapper
  (form as any).wrappedJSObject = {
    __reactFiber$island: {
      memoizedProps: {
        onDismissReplyQuote: () => {
          onDismissCalls++;
          banner1.remove();
          banner2.remove();
        },
        onDismissReplyQuotesCapAlert: () => {
          capAlertCalls++;
          capAlert.remove();
        },
        dismissSnack: (id: string) => {
          dismissSnackId = id;
        },
      },
      return: null,
    },
  };

  expect(readComposerNativeQuote(asEl(dock))).toBe("First staged quote\nSecond staged quote");
  expect(clearComposerNativeQuote(asEl(dock))).toBe(true);
  expect(onDismissCalls).toBe(1);
  expect(capAlertCalls).toBe(1);
  expect(dismissSnackId).toBe("composer-quote-removed-snackbar");
  // Must NOT click DOM dismiss buttons (avoids 5s undo snackbar and focus steal)
  expect(btn1.clicks).toBe(0);
  expect(btn2.clicks).toBe(0);
  expect(findComposerNativeQuoteEl(asEl(dock))).toBeNull();
});

test("v0.2.281: multi-quote DOM fallback clicks all dismiss buttons in reverse order and areComposerQuotesSubsetOf guards new quotes", () => {
  const clickOrder: number[] = [];
  let b1!: MockEl;
  let b2!: MockEl;
  let b3!: MockEl;

  const mkBanner = (idx: number, text: string, refSetter: (el: MockEl) => void) => {
    let el!: MockEl;
    const btn = new MockEl(
      "button",
      {
        attrs: { "data-testid": "composer-quote-banner-dismiss" },
        onClick: () => {
          clickOrder.push(idx);
          el.remove();
        },
      },
      [new MockEl("span", { attrs: { "aria-hidden": "true" }, text: "close" })],
    );
    el = new MockEl("div", { attrs: { "data-testid": "composer-quote-banner" } }, [
      new MockEl("span", { text }),
      btn,
    ]);
    refSetter(el);
    return el;
  };

  mkBanner(1, "Alpha quote text", (e) => (b1 = e));
  mkBanner(2, "Beta quote text", (e) => (b2 = e));
  mkBanner(3, "Gamma quote text", (e) => (b3 = e));

  const list = new MockEl("div", { attrs: { "data-testid": "composer-quote-banner-list" } }, [b1, b2, b3]);
  const editor = new MockEl("div", { attrs: { "data-lexical-editor": "true" } });
  const dock = new MockEl("div", { attrs: { "data-chat-composer-dock": "" } }, [
    new MockEl("form", {}, [list, editor]),
  ]);

  const snap = [
    { quotedText: "Alpha quote text" },
    { quotedText: "Beta quote text" },
    { quotedText: "Gamma quote text" },
  ];
  expect(areComposerQuotesSubsetOf(asEl(dock), snap)).toBe(true);

  // Partial residual (after b1 cleared): still a subset -> safe to clear
  b1.remove();
  expect(areComposerQuotesSubsetOf(asEl(dock), snap)).toBe(true);

  // Clear remaining banners via DOM fallback in reverse order (3 then 2)
  expect(clearComposerNativeQuote(asEl(dock))).toBe(true);
  expect(clickOrder).toEqual([3, 2]);
  expect(findComposerNativeQuoteEl(asEl(dock))).toBeNull();

  // Brand-new quote staged after send: NOT a subset -> must NOT be cleared
  const freshBanner = new MockEl("div", { attrs: { "data-testid": "composer-quote-banner" } }, [
    new MockEl("span", { text: "Brand new follow-up quote" }),
  ]);
  freshBanner.parentElement = list;
  list.children.push(freshBanner);
  expect(areComposerQuotesSubsetOf(asEl(dock), snap)).toBe(false);
});
