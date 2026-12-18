import { describe, expect, test } from "bun:test";
import {
  AGENT_ENTRY_ATTR,
  AGENT_ENTRY_WRAP_ATTR,
  clearHiddenAgentEntryElements,
  HIDE_AGENT_ENTRY_CSS,
  hideAgentEntryElements,
  isAgentEntryElement,
} from "./index";

type Attrs = Record<string, string>;

class FakeNode {
  tagName: string;
  attrs: Attrs;
  parent: FakeNode | null = null;
  children: FakeNode[] = [];
  text: string;

  constructor(tag: string, attrs: Attrs = {}, text = "") {
    this.tagName = tag.toUpperCase();
    this.attrs = { ...attrs };
    this.text = text;
  }
  get className() {
    return this.attrs.class ?? "";
  }
  get childElementCount() {
    return this.children.length;
  }
  get parentElement() {
    return this.parent;
  }
  get textContent(): string {
    return this.text || this.children.map((c) => c.textContent).join("");
  }
  getAttribute(name: string): string | null {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }
  hasAttribute(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.attrs, name);
  }
  setAttribute(name: string, val: string) {
    this.attrs[name] = val;
  }
  removeAttribute(name: string) {
    delete this.attrs[name];
  }
  matches(sel: string): boolean {
    return matchesSel(this, sel);
  }
  closest(sel: string): FakeNode | null {
    let cur: FakeNode | null = this;
    while (cur) {
      if (matchesSel(cur, sel)) return cur;
      cur = cur.parent;
    }
    return null;
  }
  querySelector(sel: string): FakeNode | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
  querySelectorAll(sel: string): FakeNode[] {
    const out: FakeNode[] = [];
    const walk = (n: FakeNode) => {
      for (const c of n.children) {
        if (matchesSel(c, sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
}

function splitTopCommas(sel: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i];
    if (ch === "[" || ch === "(") depth++;
    else if (ch === "]" || ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      parts.push(sel.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(sel.slice(start).trim());
  return parts.filter(Boolean);
}

function matchesSel(node: FakeNode, sel: string): boolean {
  return splitTopCommas(sel).some((part) => {
    const tokens = part.trim().split(/\s+/);
    if (!matchAtom(node, tokens[tokens.length - 1])) return false;
    let cur = node.parent;
    let idx = tokens.length - 2;
    while (cur && idx >= 0) {
      if (matchAtom(cur, tokens[idx])) idx--;
      cur = cur.parent;
    }
    return idx < 0;
  });
}

function matchAtom(node: FakeNode, part: string): boolean {
  if (!part) return false;
  if (part.startsWith("#")) return node.getAttribute("id") === part.slice(1);
  const tag = part.match(/^[a-z0-9-]+/i);
  if (tag && node.tagName !== tag[0].toUpperCase()) return false;
  for (const cm of part.matchAll(/\.([a-z0-9_-]+)/gi)) {
    if (!node.className.split(/\s+/).includes(cm[1])) return false;
  }
  for (const am of part.matchAll(/\[([^\]]+)\]/g)) {
    const body = am[1].trim();
    const ci = /\s+i$/i.test(body);
    const expr = ci ? body.replace(/\s+i$/i, "").trim() : body;
    const op = expr.match(/^([a-z0-9_-]+)\s*(\*=|\^=|\$=|=)\s*['"]([^'"]*)['"]$/i);
    if (op) {
      const raw = node.getAttribute(op[1]);
      if (raw === null) return false;
      const l = ci ? raw.toLowerCase() : raw;
      const r = ci ? op[3].toLowerCase() : op[3];
      if (op[2] === "=" && l !== r) return false;
      if (op[2] === "*=" && !l.includes(r)) return false;
      if (op[2] === "^=" && !l.startsWith(r)) return false;
      if (op[2] === "$=" && !l.endsWith(r)) return false;
    } else if (!node.hasAttribute(expr)) {
      return false;
    }
  }
  return Boolean(tag || part.includes(".") || part.includes("["));
}

function el(tag: string, attrs: Attrs = {}, ...kids: Array<FakeNode | string>): FakeNode {
  const node = new FakeNode(tag, attrs, typeof kids[0] === "string" ? String(kids[0]) : "");
  for (const k of kids) {
    if (typeof k === "string") continue;
    k.parent = node;
    node.children.push(k);
  }
  return node;
}

describe("HideAgentEntry", () => {
  test("CSS covers Neon Island UI and Legacy Angular UI takeover squish and CTA selectors while preserving 40px bottom spacing", () => {
    expect(HIDE_AGENT_ENTRY_CSS).toContain('[data-test-id="takeover-squish"]');
    expect(HIDE_AGENT_ENTRY_CSS).toContain('[data-test-id="zero-state-takeover-greeting-cta-button"]');
    expect(HIDE_AGENT_ENTRY_CSS).toContain("zero-state-takeover-greeting .greeting-squish");
    expect(HIDE_AGENT_ENTRY_CSS).toContain("zero-state-takeover-greeting .greeting-cta-wrapper");
    expect(HIDE_AGENT_ENTRY_CSS).toContain('jslog^="388490;"');
    expect(HIDE_AGENT_ENTRY_CSS).toContain("padding-bottom: 16px !important;");
  });

  test("marks Neon Island UI 3D sparkle emblem and 'Let's get started' button while keeping CustomGreeting, native h1, composer, and Chat|Task toggle untouched", () => {
    const squish = el(
      "div",
      { "data-test-id": "takeover-squish" },
      el("span", { "data-testid": "squish" }, el("canvas", { width: "403", height: "403" })),
    );
    const customGreet = el("h1", { class: "ggpp-greeting" }, "The best way to predict the future is to create it.");
    const nativeGreet = el("h1", { class: "ggpp-greet-hidden", "data-ggpp-greet-hidden": "1" }, "Try your new agent");
    const ctaBtn = el(
      "button",
      {
        type: "button",
        "data-takeover-touch-guard": "",
        "data-test-id": "zero-state-takeover-greeting-cta-button",
        jslog: "388490;track:impression,generic_click;mutable:true",
      },
      el("span", {}, "Let's get started"),
    );
    const takeover = el(
      "div",
      { "data-test-id": "zero-state-takeover-greeting" },
      squish,
      el("div", {}, customGreet, nativeGreet),
      ctaBtn,
    );
    const composer = el("div", { "data-chat-composer-dock": "" }, el("button", {}, "Send"));
    const modeFoot = el(
      "div",
      { "data-zero-state-composer-foot": "" },
      el("button", { role: "tab", jslog: "370079;track:impression" }, "Chat"),
      el("button", { role: "tab", jslog: "370080;track:impression" }, "Task"),
    );
    const root = el("div", { "data-chat-island-root": "" }, takeover, composer, modeFoot);

    const hidden = hideAgentEntryElements(root as unknown as ParentNode);
    expect(hidden).toBe(2);
    expect(squish.getAttribute(AGENT_ENTRY_ATTR)).toBe("1");
    expect(ctaBtn.getAttribute(AGENT_ENTRY_ATTR)).toBe("1");
    expect(takeover.getAttribute(AGENT_ENTRY_ATTR)).toBeNull();
    expect(customGreet.getAttribute(AGENT_ENTRY_ATTR)).toBeNull();
    expect(nativeGreet.getAttribute(AGENT_ENTRY_ATTR)).toBeNull();
    expect(composer.getAttribute(AGENT_ENTRY_ATTR)).toBeNull();
    expect(modeFoot.getAttribute(AGENT_ENTRY_ATTR)).toBeNull();

    clearHiddenAgentEntryElements(root as unknown as ParentNode);
    expect(squish.getAttribute(AGENT_ENTRY_ATTR)).toBeNull();
    expect(ctaBtn.getAttribute(AGENT_ENTRY_ATTR)).toBeNull();
  });

  test("marks Legacy Angular UI .greeting-squish and .greeting-cta-wrapper and protects normal 40x40 inline aurora icon, sidebar, composer, and chat messages", () => {
    const legacySquish = el("div", { class: "greeting-squish" }, el("img", { class: "greeting-squish-fallback" }));
    const legacyGreet = el("div", { class: "greeting-text" }, el("h1", { class: "greeting-headline" }, "Try your new agent"));
    const legacyCtaBtn = el("button", { jslog: "388490;track:generic_click,impression;mutable:true" }, "Let's get started");
    const legacyCtaGem = el("gem-button", { class: "greeting-cta" }, legacyCtaBtn);
    const legacyCtaWrap = el("div", { class: "greeting-cta-wrapper" }, legacyCtaGem);
    const legacyTakeover = el("zero-state-takeover-greeting", {}, el("div", { class: "greeting-container" }, legacySquish, legacyGreet, legacyCtaWrap));

    const normalAurora = el("img", { width: "40", height: "40", src: "https://www.gstatic.com/lamda/images/gemini_sparkle_aurora.svg" });
    const sidebarLink = el("div", { "data-sidenav-island-root": "" }, el("a", { href: "/agent" }, "Agent"));
    const chatReplyBtn = el("div", { "data-test-id": "model-response" }, el("button", {}, "Let's get started"));

    const homeRoot = el("modular-zero-state", {}, legacyTakeover, normalAurora, sidebarLink);
    expect(isAgentEntryElement(normalAurora as unknown as Element)).toBe(false);
    expect(isAgentEntryElement(sidebarLink.children[0] as unknown as Element)).toBe(false);
    expect(isAgentEntryElement(chatReplyBtn.children[0] as unknown as Element)).toBe(false);

    hideAgentEntryElements(homeRoot as unknown as ParentNode);
    expect(legacySquish.getAttribute(AGENT_ENTRY_ATTR)).toBe("1");
    expect(legacyCtaWrap.getAttribute(AGENT_ENTRY_ATTR)).toBe("1");
    expect(legacyCtaBtn.getAttribute(AGENT_ENTRY_ATTR)).toBe("1");
    expect(legacyCtaGem.getAttribute(AGENT_ENTRY_WRAP_ATTR)).toBe("1");
    expect(legacyGreet.getAttribute(AGENT_ENTRY_ATTR)).toBeNull();
  });
});
