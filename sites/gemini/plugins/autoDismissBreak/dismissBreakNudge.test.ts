import { describe, expect, test } from "bun:test";
import { clickBreakNudge, findBreakDismissButton } from "./dismissBreakNudge";

type FakeEl = {
  tagName: string;
  className: string;
  attrs: Record<string, string>;
  disabled: boolean;
  parentElement: FakeEl | null;
  children: FakeEl[];
  clicks: number;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  querySelectorAll(sel: string): FakeEl[];
  closest(sel: string): FakeEl | null;
  click(): void;
};

function descendants(node: FakeEl, acc: FakeEl[] = []): FakeEl[] {
  for (const child of node.children) {
    acc.push(child);
    descendants(child, acc);
  }
  return acc;
}

function matchesSimple(node: FakeEl, selector: string): boolean {
  const sel = selector.trim();
  if (sel === "*") return true;
  if (sel === "digital-wellbeing-nudge") return node.tagName === "DIGITAL-WELLBEING-NUDGE";
  if (sel === '[role="dialog"]') return node.attrs.role === "dialog";
  if (sel.startsWith(".")) return node.className.split(/\s+/).includes(sel.slice(1));
  if (sel.startsWith("#")) return node.attrs.id === sel.slice(1);
  return node.tagName === sel.toUpperCase();
}

function el(tag: string, opts: { className?: string; attrs?: Record<string, string>; disabled?: boolean; children?: FakeEl[] } = {}): FakeEl {
  const node: FakeEl = {
    tagName: tag.toUpperCase(),
    className: opts.className || "",
    attrs: { ...(opts.attrs || {}) },
    disabled: !!opts.disabled,
    parentElement: null,
    children: [],
    clicks: 0,
    getAttribute(name) {
      if (name === "disabled") return this.disabled ? "" : null;
      if (name === "aria-disabled") return this.disabled ? "true" : (this.attrs["aria-disabled"] ?? null);
      return this.attrs[name] ?? null;
    },
    hasAttribute(name) {
      return this.getAttribute(name) != null;
    },
    querySelectorAll(sel) {
      return descendants(this).filter((child) => matchesSimple(child, sel));
    },
    closest(sel) {
      const parts = sel.split(",").map((part) => part.trim());
      let cur: FakeEl | null = this;
      while (cur) {
        if (parts.some((part) => matchesSimple(cur!, part))) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    click() {
      this.clicks += 1;
    },
  };
  for (const child of opts.children || []) {
    child.parentElement = node;
    node.children.push(child);
  }
  return node;
}

function nudge(opts: { title: string; body: string; label: string; disabled?: boolean; icon?: boolean }): FakeEl {
  const icon = opts.icon === false
    ? el("mat-icon", { className: "some-other-icon", attrs: { fonticon: "info" } })
    : el("mat-icon", { className: "digital-wellbeing-nudge-icon", attrs: { fonticon: "hourglass_empty" } });
  return el("digital-wellbeing-nudge", {
    children: [
      el("div", {
        className: "digital-wellbeing-nudge-container",
        children: [
          icon,
          el("div", {
            className: "digital-wellbeing-nudge-content",
            children: [
              el("h2", { className: "digital-wellbeing-nudge-title", attrs: { text: opts.title } }),
              el("p", { className: "digital-wellbeing-nudge-body", attrs: { text: opts.body } }),
            ],
          }),
          el("div", {
            className: "digital-wellbeing-nudge-actions",
            children: [el("button", { className: "mdc-button dismiss-button mat-primary", attrs: { text: opts.label }, disabled: opts.disabled })],
          }),
        ],
      }),
    ],
  });
}

const ENGLISH = {
  title: "Try a short break",
  body: "You’ve been chatting with Gemini for a while. It can be helpful to take breaks when you’re talking to an AI assistant that isn’t human.",
  label: "Got it",
};

describe("digital wellbeing break nudge", () => {
  test("clicks the dismiss button on the English reminder", () => {
    const dialog = nudge(ENGLISH);
    const root = el("body", { children: [dialog] });
    const button = dialog.querySelectorAll("button")[0];
    expect(findBreakDismissButton(root as unknown as ParentNode)).toBe(button);
    expect(clickBreakNudge(root as unknown as ParentNode)).toBe(true);
    expect(button.clicks).toBe(1);
    expect(clickBreakNudge(root as unknown as ParentNode)).toBe(false);
    expect(button.clicks).toBe(1);
  });

  test("clicks a server-localized reminder without matching the translated words", () => {
    const dialog = nudge({
      title: "试试休息一下",
      body: "你已经和 Gemini 聊了一段时间了。在与非人类的 AI 助手交谈时，适当休息可能会有所帮助。",
      label: "知道了",
    });
    const traditional = nudge({
      title: "稍作休息",
      body: "你已經和 Gemini 聊了一陣子。與不是人類的 AI 助理交談時，休息一下可能會有幫助。",
      label: "知道了",
    });
    const root = el("body", { children: [dialog, traditional] });
    expect(clickBreakNudge(root as unknown as ParentNode)).toBe(true);
    expect(dialog.querySelectorAll("button")[0].clicks).toBe(1);
    expect(traditional.querySelectorAll("button")[0].clicks).toBe(0);
    expect(clickBreakNudge(traditional as unknown as ParentNode)).toBe(true);
    expect(traditional.querySelectorAll("button")[0].clicks).toBe(1);
  });

  test("does not click Got it, 知道了, or Allow outside the break nudge", () => {
    const share = el("div", {
      attrs: { role: "dialog", id: "share-dialog" },
      children: [
        el("h2", { attrs: { text: "Share this chat" } }),
        el("button", { className: "mdc-button", attrs: { text: "Got it" } }),
        el("button", { className: "dismiss-button", attrs: { text: "知道了" } }),
      ],
    });
    const allow = el("div", {
      children: [
        el("p", { attrs: { text: "Allow Gemini to run evaluate_script on your machine?" } }),
        el("button", { attrs: { text: "Cancel" } }),
        el("button", { attrs: { text: "Allow" } }),
      ],
    });
    const quoted = el("model-response", {
      children: [
        el("p", { attrs: { text: ENGLISH.body } }),
        el("button", { className: "dismiss-button", attrs: { text: ENGLISH.label } }),
        el("mat-icon", { className: "digital-wellbeing-nudge-icon", attrs: { fonticon: "hourglass_empty" } }),
      ],
    });
    const root = el("body", { children: [share, allow, quoted] });
    expect(findBreakDismissButton(root as unknown as ParentNode)).toBeNull();
    expect(clickBreakNudge(root as unknown as ParentNode)).toBe(false);
    for (const button of root.querySelectorAll("button")) expect(button.clicks).toBe(0);
  });

  test("ignores a disabled dismiss button and a nudge without the hourglass", () => {
    const disabled = nudge({ ...ENGLISH, disabled: true });
    const other = nudge({ title: "Something else", body: "Not the break reminder.", label: "OK", icon: false });
    const root = el("body", { children: [disabled, other] });
    expect(findBreakDismissButton(root as unknown as ParentNode)).toBeNull();
    expect(clickBreakNudge(root as unknown as ParentNode)).toBe(false);
  });

  test("does not click a break nudge rendered inside GG++ UI", () => {
    const dialog = nudge(ENGLISH);
    const layer = el("div", { attrs: { id: "ggpp-layer" }, children: [dialog] });
    const root = el("body", { children: [layer] });
    expect(findBreakDismissButton(root as unknown as ParentNode)).toBeNull();
    expect(clickBreakNudge(root as unknown as ParentNode)).toBe(false);
    expect(dialog.querySelectorAll("button")[0].clicks).toBe(0);
  });

  test("clicks Got it inside a generic mat-dialog-container / role=dialog break reminder without digital-wellbeing-nudge tag", () => {
    const gotIt = el("button", { className: "mdc-button", attrs: { text: "Got it" } });
    const dialog = el("mat-dialog-container", {
      attrs: { role: "dialog" },
      children: [
        el("h2", { attrs: { text: ENGLISH.title } }),
        el("p", { attrs: { text: ENGLISH.body } }),
        gotIt,
      ],
    });
    const root = el("body", { children: [dialog] });
    expect(findBreakDismissButton(root as unknown as ParentNode)).toBe(gotIt);
    expect(clickBreakNudge(root as unknown as ParentNode)).toBe(true);
    expect(gotIt.clicks).toBe(1);
  });
});
