import { describe, expect, test } from "bun:test";
import { findTaskToggle, isTaskToggleSelected, shouldClickTask, taskToggleName } from "./findTaskToggle";

type Attrs = Record<string, string>;

class FakeEl {
  tagName: string;
  attrs: Attrs;
  parent: FakeEl | null = null;
  kids: FakeEl[] = [];
  text: string;
  constructor(tag: string, attrs: Attrs = {}, text = "") {
    this.tagName = tag.toUpperCase();
    this.attrs = { ...attrs };
    this.text = text;
  }
  get className() {
    return this.attrs.class ?? "";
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
    return this.attrs[name] ?? null;
  }
  contains(other: FakeEl | null): boolean {
    if (!other) return false;
    if (other === this) return true;
    return this.kids.some((kid) => kid.contains(other));
  }
  closest(sel: string): FakeEl | null {
    let node: FakeEl | null = this;
    while (node) {
      if (matches(node, sel)) return node;
      node = node.parent;
    }
    return null;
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

function matches(el: FakeEl, sel: string): boolean {
  return sel.split(",").some((part) => matchOne(el, part.trim()));
}

function matchOne(el: FakeEl, part: string): boolean {
  if (!part) return false;
  if (part.startsWith(".")) return el.className.split(/\s+/).includes(part.slice(1));
  const attr = part.match(/^(?:([a-z0-9-]+))?\[([^\]]+)\]$/i);
  if (attr) {
    if (attr[1] && el.tagName !== attr[1].toUpperCase()) return false;
    const body = attr[2];
    const contains = body.match(/^([a-z0-9-]+)\*='([^']+)'$/i);
    if (contains) return (el.getAttribute(contains[1]) || "").includes(contains[2]);
    const eq = body.match(/^([a-z0-9-]+)='([^']+)'$/i);
    if (eq) return el.getAttribute(eq[1]) === eq[2];
    return el.getAttribute(body) != null;
  }
  return el.tagName === part.toUpperCase();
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

  test("accepts Chinese Chat/Task labels", () => {
    const host = el(
      "div",
      { role: "tablist" },
      el("button", { role: "tab", "aria-selected": "true" }, "聊天"),
      el("button", { role: "tab", "aria-selected": "false" }, "任务"),
    );
    const task = findTaskToggle(asRoot(host));
    expect(taskToggleName(task!)).toBe("任务");
    expect(shouldClickTask(task)).toBe(true);
  });
});
