import { describe, expect, test } from "bun:test";
import { SEL, isActionableSendButton } from "./index";
import { placeComposerChatBar } from "../chatBar/placeComposerChatBar";
import { resolveQueueMount } from "../betterQueue/index";
import { findThinkingAnchor } from "../responseTimer/index";

class FakeEl {
  tagName: string;
  attrs: Record<string, string>;
  children: FakeEl[] = [];
  parentElement: FakeEl | null = null;
  classList: { contains: (c: string) => boolean };
  isConnected = true;
  _text = "";

  constructor(tag: string, attrs: Record<string, string> = {}, children: FakeEl[] = [], text = "") {
    this.tagName = tag.toUpperCase();
    this.attrs = { ...attrs };
    this._text = text;
    const classes = new Set((attrs.class ?? "").split(/\s+/).filter(Boolean));
    this.classList = { contains: (c: string) => classes.has(c) };
    for (const ch of children) this.append(ch);
  }

  get textContent(): string {
    return this._text + this.children.map((c) => c.textContent).join("");
  }

  set textContent(v: string) {
    this._text = v;
    this.children = [];
  }

  cloneNode(deep = false): FakeEl {
    return new FakeEl(
      this.tagName.toLowerCase(),
      { ...this.attrs },
      deep ? this.children.map((c) => c.cloneNode(true)) : [],
      this._text,
    );
  }

  get firstElementChild(): FakeEl | null {
    return this.children[0] ?? null;
  }

  get previousElementSibling(): FakeEl | null {
    if (!this.parentElement) return null;
    const idx = this.parentElement.children.indexOf(this);
    return idx > 0 ? this.parentElement.children[idx - 1] : null;
  }

  getAttribute(name: string): string | null {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }

  hasAttribute(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.attrs, name);
  }

  append(el: FakeEl) {
    el.remove();
    el.parentElement = this;
    this.children.push(el);
  }

  prepend(el: FakeEl) {
    el.remove();
    el.parentElement = this;
    this.children.unshift(el);
  }

  before(el: FakeEl) {
    if (!this.parentElement) return;
    el.remove();
    const idx = this.parentElement.children.indexOf(this);
    el.parentElement = this.parentElement;
    this.parentElement.children.splice(idx, 0, el);
  }

  remove() {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx >= 0) this.parentElement.children.splice(idx, 1);
    this.parentElement = null;
  }

  contains(other: FakeEl | null): boolean {
    for (let cur = other; cur; cur = cur.parentElement) {
      if (cur === this) return true;
    }
    return false;
  }

  matches(sel: string): boolean {
    for (const part of sel.split(",").map((s) => s.trim()).filter(Boolean)) {
      if (part === ":scope > div") return this.tagName === "DIV";
      if (part === "form") { if (this.tagName === "FORM") return true; continue; }
      const m = part.match(/^([a-z0-9-]*)(\[([^\]=]+)(?:=['"]([^'"]+)['"])?\])?$/i);
      if (!m) continue;
      const [, tag, , attr, val] = m;
      if (tag && this.tagName !== tag.toUpperCase()) continue;
      if (attr) {
        if (!this.hasAttribute(attr)) continue;
        if (val !== undefined && this.getAttribute(attr) !== val) continue;
      }
      if (tag || attr) return true;
    }
    return false;
  }

  closest(sel: string): FakeEl | null {
    for (let cur: FakeEl | null = this; cur; cur = cur.parentElement) {
      if (cur.matches(sel)) return cur;
    }
    return null;
  }

  querySelector(sel: string): FakeEl | null {
    if (sel === ":scope > div") {
      return this.children.find((c) => c.tagName === "DIV") ?? null;
    }
    const walk = (node: FakeEl): FakeEl | null => {
      for (const ch of node.children) {
        if (ch.matches(sel)) return ch;
        const hit = walk(ch);
        if (hit) return hit;
      }
      return null;
    };
    return walk(this);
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

describe("Gemini Neon React + StyleX Island UI adaptation", () => {
  test("SEL includes Island UI selectors alongside classic Angular selectors", () => {
    expect(SEL.composer).toContain("[data-chat-composer-dock]");
    expect(SEL.inputArea).toContain("[data-chat-composer-dock] form");
    expect(SEL.editor).toContain("[data-test-id='prompt-input']");
    expect(SEL.editor).toContain("[data-lexical-editor='true']");
    expect(SEL.userQuery).toContain("[data-test-id='user-query']");
    expect(SEL.modelResponse).toContain("[data-test-id='model-response']");
    expect(SEL.messageContent).toContain("[data-model-response-turn-id]");
    expect(SEL.scroller).toContain("[data-chat-scrollport]");
    expect(SEL.thoughts).toContain("[data-testid='spark-thinking-steps']");
    expect(SEL.stop).toContain("button[data-test-id='stop-button']");
    expect(SEL.mic).toContain("button[aria-label='Dictate']");
    expect(SEL.sidenav).toContain("[data-sidenav-island-root]");
    expect(SEL.codeBlock).toContain("[data-testid='code-block']");
  });

  test("isActionableSendButton rejects Island stop-button and accepts submit button", () => {
    const stopBtn = new FakeEl("button", { "data-test-id": "stop-button", "aria-label": "Stop response" });
    const sendBtn = new FakeEl("button", { type: "submit", "aria-label": "Send message" });
    expect(isActionableSendButton(stopBtn)).toBe(false);
    expect(isActionableSendButton(sendBtn)).toBe(true);
  });

  test("findThinkingAnchor locates spark-thinking-steps-header in Island model-response", () => {
    const headerBtn = new FakeEl("button", { "data-testid": "spark-thinking-steps-header" });
    const resp = new FakeEl("section", { "data-test-id": "model-response" }, [
      new FakeEl("div", { "data-testid": "spark-thinking-steps" }, [
        new FakeEl("div", { "data-testid": "chat-turn-thinking" }, [headerBtn]),
      ]),
    ]);
    const host = findThinkingAnchor(resp as unknown as HTMLElement);
    expect(host?.el).toBe(headerBtn as unknown as HTMLElement);
  });

  test("placeComposerChatBar mounts .ggpp-chatbar in Island composer trailing grid column & resolveQueueMount anchors to form", () => {
    const leading = new FakeEl("div", {}, [new FakeEl("button", { type: "button" })]);
    const editor = new FakeEl("div", {}, [new FakeEl("div", { "data-test-id": "prompt-input", contenteditable: "true" })]);
    const dictateBtn = new FakeEl("button", { type: "button", "aria-label": "Dictate" });
    const trailing = new FakeEl("div", {}, [dictateBtn]);
    const grid = new FakeEl("div", {}, [leading, editor, trailing]);
    const form = new FakeEl("form", {}, [grid]);
    const dock = new FakeEl("div", { "data-chat-composer-dock": "" }, [form]);
    const bar = new FakeEl("div", { class: "ggpp-chatbar" });

    placeComposerChatBar(bar as unknown as HTMLElement, dock as unknown as HTMLElement, null);
    expect(bar.parentElement).toBe(trailing);
    expect(trailing.firstElementChild).toBe(bar);

    const qMount = resolveQueueMount(dock as unknown as HTMLElement);
    expect(qMount.beforeEl).toBe(form as unknown as HTMLElement);
    expect(qMount.widthRef).toBe(form as unknown as HTMLElement);
  });

  test("placeComposerChatBar anchors stably before .ggpp-ms without ping-pong reordering next to bard-mode-menu-button", () => {
    const modeBtn = new FakeEl("button", { "data-test-id": "bard-mode-menu-button" });
    const msBar = new FakeEl("span", { class: "ggpp-ms" });
    const chatBar = new FakeEl("div", { class: "ggpp-chatbar" });
    const trailing = new FakeEl("span", {}, [msBar, modeBtn]);
    const dock = new FakeEl("div", { "data-chat-composer-dock": "" }, [new FakeEl("form", {}, [trailing])]);

    placeComposerChatBar(chatBar as unknown as HTMLElement, dock as unknown as HTMLElement, null);
    expect(trailing.children).toEqual([chatBar, msBar, modeBtn]);

    // Running placeComposerChatBar again (or after betterModeSelect verifies modeBtn.previousElementSibling === msBar) is a no-op.
    expect(modeBtn.previousElementSibling).toBe(msBar);
    placeComposerChatBar(chatBar as unknown as HTMLElement, dock as unknown as HTMLElement, null);
    expect(trailing.children).toEqual([chatBar, msBar, modeBtn]);
  });

  test("SEL.topBar targets Neon Island 48px overlay header bar without matching full-viewport chat-split-layout wrapper", () => {
    expect(SEL.topBar).toContain("[data-header-mode] > div > div:has(+ :is([data-testid='chat-split-layout'], [data-test-id='chat-split-layout']))");
    expect(SEL.topBar).toContain(":not(:has([data-testid='chat-split-layout'], [data-test-id='chat-split-layout'], [data-chat-composer-dock]))");
  });

  test("isActionableSendButton rejects zh-TW 中止 and Neon Island bare <span aria-hidden='true'>stop</span> ligature buttons", () => {
    const abortBtn = new FakeEl("button", { "aria-label": "中止回應" });
    const bareLigatureStop = new FakeEl("button", { type: "button" }, [
      new FakeEl("span", { "aria-hidden": "true" }, [], "stop"),
    ]);
    expect(isActionableSendButton(abortBtn)).toBe(false);
    expect(isActionableSendButton(bareLigatureStop)).toBe(false);
  });

  test("findThinkingAnchor strips Neon Island bare <span aria-hidden='true'> icon ligatures on localized zh-TW header buttons", () => {
    const zhTwHeaderBtn = new FakeEl("button", { type: "button" }, [
      new FakeEl("span", { "aria-hidden": "true" }, [], "expand_more"),
      new FakeEl("span", {}, [], "顯示思路"),
    ]);
    const resp = new FakeEl("section", { "data-testid": "model-response" }, [
      new FakeEl("div", {}, [zhTwHeaderBtn]),
    ]);
    const host = findThinkingAnchor(resp as unknown as HTMLElement);
    expect(host?.el).toBe(zhTwHeaderBtn as unknown as HTMLElement);
  });
});
