import { describe, expect, test } from "bun:test";
import {
  CHAT_VE_JSLOG_PREFIX,
  findTaskToggle,
  findTaskTogglePair,
  isTaskToggleSelected,
  shouldClickTask,
  TASK_VE_JSLOG_PREFIX,
  taskToggleName,
} from "./findTaskToggle";
import { isNewChatTriggerElement, isTempChatActive, normalizeHomeSessionKey } from "./index";

type Attrs = Record<string, string>;

class FakeEl {
  tagName: string;
  attrs: Attrs;
  parent: FakeEl | null = null;
  kids: FakeEl[] = [];
  text: string;
  disabled = false;
  clickCount = 0;
  onClick?: () => void;
  constructor(tag: string, attrs: Attrs = {}, text = "") {
    this.tagName = tag.toUpperCase();
    this.attrs = { ...attrs };
    this.text = text;
  }
  get className() {
    return this.attrs.class ?? "";
  }
  set className(val: string) {
    this.attrs.class = val;
  }
  get classList() {
    return { contains: (name: string) => this.className.split(/\s+/).includes(name) };
  }
  get innerText(): string {
    return this.text || this.kids.map((kid) => kid.innerText).join("");
  }
  get textContent(): string {
    return this.innerText;
  }
  get parentElement() {
    return this.parent;
  }
  getAttribute(name: string) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }
  setAttribute(name: string, val: string) {
    this.attrs[name] = val;
  }
  removeAttribute(name: string) {
    delete this.attrs[name];
  }
  hasAttribute(name: string) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name);
  }
  cloneNode(deep = false): FakeEl {
    const copy = new FakeEl(this.tagName, { ...this.attrs }, this.text);
    if (deep) {
      for (const kid of this.kids) {
        const kidCopy = kid.cloneNode(true);
        kidCopy.parent = copy;
        copy.kids.push(kidCopy);
      }
    }
    return copy;
  }
  remove() {
    if (!this.parent) return;
    const idx = this.parent.kids.indexOf(this);
    if (idx >= 0) this.parent.kids.splice(idx, 1);
    this.parent = null;
  }
  click() {
    this.clickCount += 1;
    this.onClick?.();
  }
  contains(other: FakeEl | null): boolean {
    if (!other) return false;
    if (other === this) return true;
    return this.kids.some((kid) => kid.contains(other));
  }
  matches(sel: string): boolean {
    return matches(this, sel);
  }
  closest(sel: string): FakeEl | null {
    let node: FakeEl | null = this;
    while (node) {
      if (matches(node, sel)) return node;
      node = node.parent;
    }
    return null;
  }
  querySelector(sel: string): FakeEl | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
  querySelectorAll(sel: string): FakeEl[] {
    const out: FakeEl[] = [];
    const walk = (node: FakeEl) => {
      for (const kid of node.kids) {
        if (matches(kid, sel)) out.push(kid);
        walk(kid);
      }
    };
    walk(this);
    return out;
  }
}

function splitTopLevelCommas(sel: string): string[] {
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

function matches(el: FakeEl, sel: string): boolean {
  return splitTopLevelCommas(sel).some((part) => matchChain(el, part));
}

function matchChain(el: FakeEl, chain: string): boolean {
  const tokens = chain.trim().split(/\s+/);
  if (tokens.length === 1) return matchCompound(el, tokens[0]);
  if (!matchCompound(el, tokens[tokens.length - 1])) return false;
  let cur = el.parent;
  let idx = tokens.length - 2;
  while (cur && idx >= 0) {
    if (matchCompound(cur, tokens[idx])) idx--;
    cur = cur.parent;
  }
  return idx < 0;
}

function matchCompound(el: FakeEl, part: string): boolean {
  if (!part) return false;
  if (part.startsWith("#")) return el.getAttribute("id") === part.slice(1);
  const tagMatch = part.match(/^[a-z0-9-]+/i);
  if (tagMatch && el.tagName !== tagMatch[0].toUpperCase()) return false;
  const classMatches = [...part.matchAll(/\.([a-z0-9_-]+)/gi)];
  for (const cm of classMatches) {
    if (!el.className.split(/\s+/).includes(cm[1])) return false;
  }
  const attrMatches = [...part.matchAll(/\[([^\]]+)\]/g)];
  for (const am of attrMatches) {
    const body = am[1].trim();
    const ci = /\s+i$/i.test(body);
    const expr = ci ? body.replace(/\s+i$/i, "").trim() : body;
    const opMatch = expr.match(/^([a-z0-9_-]+)\s*(\*=|\^=|\$=|=)\s*['"]([^'"]*)['"]$/i);
    if (opMatch) {
      const rawVal = el.getAttribute(opMatch[1]);
      if (rawVal === null) return false;
      const lhs = ci ? rawVal.toLowerCase() : rawVal;
      const rhs = ci ? opMatch[3].toLowerCase() : opMatch[3];
      const op = opMatch[2];
      if (op === "=" && lhs !== rhs) return false;
      if (op === "*=" && !lhs.includes(rhs)) return false;
      if (op === "^=" && !lhs.startsWith(rhs)) return false;
      if (op === "$=" && !lhs.endsWith(rhs)) return false;
    } else if (!el.hasAttribute(expr)) {
      return false;
    }
  }
  return Boolean(tagMatch || classMatches.length || attrMatches.length);
}

function el(tag: string, attrs: Attrs = {}, ...kids: Array<FakeEl | string>): FakeEl {
  const node = new FakeEl(tag, attrs, typeof kids[0] === "string" ? String(kids[0]) : "");
  for (const kid of kids) {
    if (typeof kid === "string") continue;
    kid.parent = node;
    node.kids.push(kid);
  }
  return node;
}

const asRoot = (node: FakeEl) => node as unknown as ParentNode;

describe("findTaskToggle", () => {
  test("clicks Task when Chat is the selected sibling under the composer", () => {
    const host = el(
      "chat-window",
      {},
      el("input-container", {}, el("textarea", { placeholder: "Ask Gemini" })),
      el(
        "div",
        { class: "mode-pair" },
        el("button", { "aria-pressed": "true" }, "Chat"),
        el("button", { "aria-pressed": "false" }, "Task"),
      ),
    );
    const task = findTaskToggle(asRoot(host));
    expect(taskToggleName(task!)).toBe("Task");
    expect(isTaskToggleSelected(task!)).toBe(false);
    expect(shouldClickTask(task)).toBe(true);
  });

  test("does not click when Task is already selected", () => {
    const host = el(
      "div",
      {},
      el("button", { "aria-selected": "false" }, "Chat"),
      el("button", { "aria-selected": "true" }, "Task"),
    );
    const task = findTaskToggle(asRoot(host));
    expect(shouldClickTask(task)).toBe(false);
  });

  test("ignores the Neon model picker and a lone Task button", () => {
    const host = el(
      "div",
      {},
      el(
        "bard-mode-switcher",
        {},
        el("button", { "data-test-id": "bard-mode-menu-button", "aria-label": "Model currently Neon" }, "Neon"),
      ),
      el("button", {}, "Task"),
      el(
        "side-navigation-content",
        {},
        el("button", {}, "Chat"),
        el("button", {}, "Task"),
      ),
    );
    expect(findTaskToggle(asRoot(host))).toBeNull();
  });

  test("accepts Simplified & Traditional Chinese Chat/Task labels including 对话 and 對話", () => {
    const zhCn = el(
      "div",
      { role: "tablist" },
      el("button", { role: "tab", "aria-selected": "true" }, "对话"),
      el("button", { role: "tab", "aria-selected": "false" }, "任务"),
    );
    const cnTask = findTaskToggle(asRoot(zhCn));
    expect(taskToggleName(cnTask!)).toBe("任务");
    expect(shouldClickTask(cnTask)).toBe(true);

    const zhTw = el(
      "div",
      { "data-zero-state-composer-foot": "" },
      el(
        "div",
        { role: "tablist", "aria-label": "對話模式" },
        el("button", { role: "tab", "aria-selected": "true", "data-active": "" }, el("span", {}, "對話")),
        el("button", { role: "tab", "aria-selected": "false" }, el("span", {}, "任務")),
      ),
    );
    const pair = findTaskTogglePair(asRoot(zhTw));
    expect(pair).not.toBeNull();
    expect(taskToggleName(pair!.chat!)).toBe("對話");
    expect(taskToggleName(pair!.task)).toBe("任務");
    expect(shouldClickTask(pair!.task)).toBe(true);
  });

  test("matches Neon Island UI locale-invariant VE jslog IDs (370079 / 370080) even in non-EN/ZH locales", () => {
    const host = el(
      "div",
      { "data-chat-island-root": "" },
      el("div", { "data-chat-composer-dock": "" }),
      el(
        "div",
        { "data-zero-state-composer-foot": "" },
        el(
          "div",
          { role: "tablist", "aria-label": "モード" },
          el(
            "button",
            { role: "tab", "aria-selected": "true", "data-active": "", jslog: `${CHAT_VE_JSLOG_PREFIX}track:impression,generic_click` },
            el("span", {}, "チャット"),
          ),
          el(
            "button",
            { role: "tab", "aria-selected": "false", jslog: `${TASK_VE_JSLOG_PREFIX}track:impression,generic_click` },
            el("span", {}, "タスク"),
          ),
        ),
      ),
    );
    const pair = findTaskTogglePair(asRoot(host));
    expect(pair).not.toBeNull();
    expect(pair!.task.getAttribute("jslog")).toContain("370080;");
    expect(isTaskToggleSelected(pair!.chat!)).toBe(true);
    expect(isTaskToggleSelected(pair!.task)).toBe(false);

    // Simulate Base UI activating Task tab via data-active=""
    pair!.task.setAttribute("data-active", "");
    expect(isTaskToggleSelected(pair!.task)).toBe(true);
  });

  test("strips Material icon ligatures and does not let verbose aria-label shadow visible Task label", () => {
    const host = el(
      "div",
      {},
      el(
        "button",
        { "aria-label": "Switch to Chat mode", "aria-pressed": "true" },
        el("span", { class: "google-symbols", "aria-hidden": "true" }, "chat_bubble"),
        el("span", {}, "Chat"),
      ),
      el(
        "button",
        { "aria-label": "Switch to Task mode", "aria-pressed": "false" },
        el("span", { class: "lumi-symbols", "aria-hidden": "true" }, "task_alt"),
        el("span", {}, "Task"),
      ),
    );
    const task = findTaskToggle(asRoot(host));
    expect(task).not.toBeNull();
    expect(taskToggleName(task!)).toBe("Task");
    expect(shouldClickTask(task)).toBe(true);
  });

  test("deduplicates nested [role='tab'] > button wrappers and checks wrapper gem-segmented-button-selected", () => {
    const host = el(
      "div",
      {},
      el(
        "gem-segmented-button",
        { role: "tab", class: "gem-segmented-button" },
        el("button", { "aria-pressed": "false" }, "Chat"),
      ),
      el(
        "gem-segmented-button",
        { role: "tab", class: "gem-segmented-button gem-segmented-button-selected" },
        el("button", { "aria-pressed": "false" }, "Task"),
      ),
    );
    const task = findTaskToggle(asRoot(host));
    expect(task?.tagName).toBe("BUTTON");
    expect(isTaskToggleSelected(task!)).toBe(true);
  });

  test("detects Temporary Chat active across Island UI and Legacy Angular UI without false positives when OFF", () => {
    const islandOff = el(
      "div",
      {},
      el("button", { "data-test-id": "temp-chat-button", "aria-pressed": "false" }, "gemini_chat_temp"),
    );
    expect(isTempChatActive(asRoot(islandOff))).toBe(false);

    const islandOn = el(
      "div",
      {},
      el("button", { "data-test-id": "temp-chat-button", "aria-pressed": "true" }, "close"),
    );
    expect(isTempChatActive(asRoot(islandOn))).toBe(true);

    const islandZeroState = el("div", {}, el("div", { "data-test-id": "temporary-chat-zero-state" }));
    expect(isTempChatActive(asRoot(islandZeroState))).toBe(true);

    const legacyOff = el(
      "div",
      { "data-test-id": "temp-chat-button-container" },
      el("temp-chat-button", {}, el("button", {}, el("mat-icon", { fonticon: "gemini_chat_temp" }))),
    );
    expect(isTempChatActive(asRoot(legacyOff))).toBe(false);

    const legacyOn = el(
      "div",
      { "data-test-id": "temp-chat-button-container" },
      el("temp-chat-button", {}, el("button", {}, el("mat-icon", { fonticon: "close" }))),
    );
    expect(isTempChatActive(asRoot(legacyOn))).toBe(true);
  });

  test("normalizes home session keys ignoring ?hl= query params and multi-account /u/N prefixes", () => {
    expect(normalizeHomeSessionKey("https://gemini.google.com/app")).toBe("https://gemini.google.com/app");
    expect(normalizeHomeSessionKey("https://gemini.google.com/u/1/app/?hl=zh-TW")).toBe("https://gemini.google.com/app");
    expect(normalizeHomeSessionKey("https://gemini.google.com/gem/coding-helper?hl=en")).toBe(
      "https://gemini.google.com/gem/coding-helper",
    );
  });

  test("recognizes native and GG++ New Chat triggers", () => {
    const newChatLink = el("a", { "data-test-id": "new-chat-button", href: "/app" }, el("span", {}, "New chat"));
    expect(isNewChatTriggerElement(newChatLink.kids[0] as unknown as Element)).toBe(true);

    const bsPlus = el("button", { class: "ggpp-bs-plus" }, "+");
    expect(isNewChatTriggerElement(bsPlus as unknown as Element)).toBe(true);

    const convLink = el("a", { href: "/app/c_1234567890abcdef" }, "Old chat");
    expect(isNewChatTriggerElement(convLink as unknown as Element)).toBe(false);
  });
});
