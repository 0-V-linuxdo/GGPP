import { describe, expect, test } from "bun:test";
import {
  ANSWER_NOW_ATTR,
  ANSWER_NOW_WRAP_ATTR,
  HIDE_ANSWER_NOW_CSS,
  clearHiddenAnswerNowButtons,
  hideAnswerNowButtons,
  isAnswerNowButton,
} from "./index";

interface FakeEl {
  tagName: string;
  className: string;
  textContent: string;
  attrs: Record<string, string>;
  excludedAncestor?: boolean;
  parentElement?: FakeEl | null;
  childElementCount?: number;
  matches(sel: string): boolean;
  closest(sel: string): FakeEl | null;
  getAttribute(k: string): string | null;
  setAttribute(k: string, v: string): void;
  removeAttribute(k: string): void;
}

function makeEl(opts: {
  tag?: string;
  className?: string;
  text?: string;
  attrs?: Record<string, string>;
  excludedAncestor?: boolean;
  parentElement?: FakeEl | null;
  childElementCount?: number;
}): FakeEl {
  const attrs = { ...(opts.attrs ?? {}) };
  const tag = (opts.tag ?? "button").toUpperCase();
  const el: FakeEl = {
    tagName: tag,
    className: opts.className ?? "",
    textContent: opts.text ?? "",
    attrs,
    excludedAncestor: opts.excludedAncestor,
    parentElement: opts.parentElement ?? null,
    childElementCount: opts.childElementCount,
    matches(sel: string) {
      if (sel.includes("button") && tag === "BUTTON") return true;
      if (sel.includes('[role="button"]') && attrs.role === "button") return true;
      return false;
    },
    closest() {
      return el.excludedAncestor ? el : null;
    },
    getAttribute(k: string) {
      return k in attrs ? attrs[k] : null;
    },
    setAttribute(k: string, v: string) {
      attrs[k] = v;
    },
    removeAttribute(k: string) {
      delete attrs[k];
    },
  };
  return el;
}

describe("hideAnswerNow", () => {
  test("matches English and Chinese Answer now / Skip thinking buttons above composer", () => {
    const en = makeEl({ text: "Answer now" });
    const zh = makeEl({ text: "立即回复" });
    const zh2 = makeEl({ text: "立即回答" });
    const aria = makeEl({ tag: "div", attrs: { role: "button", "aria-label": "Skip thinking" } });
    const tid = makeEl({ text: "Custom", attrs: { "data-test-id": "answer-now-button" } });
    const other = makeEl({ text: "Send" });
    const all = [en, zh, zh2, aria, tid, other];

    expect(isAnswerNowButton(en as unknown as Element)).toBe(true);
    expect(isAnswerNowButton(zh as unknown as Element)).toBe(true);
    expect(isAnswerNowButton(zh2 as unknown as Element)).toBe(true);
    expect(isAnswerNowButton(aria as unknown as Element)).toBe(true);
    expect(isAnswerNowButton(tid as unknown as Element)).toBe(true);
    expect(isAnswerNowButton(other as unknown as Element)).toBe(false);

    const root = {
      querySelectorAll(sel: string) {
        if (sel.includes(ANSWER_NOW_ATTR)) return all.filter((e) => ANSWER_NOW_ATTR in e.attrs);
        return all;
      },
    } as unknown as ParentNode;

    expect(hideAnswerNowButtons(root)).toBe(5);
    expect(en.getAttribute(ANSWER_NOW_ATTR)).toBe("1");
    expect(other.getAttribute(ANSWER_NOW_ATTR)).toBeNull();

    clearHiddenAnswerNowButtons(root);
    expect(en.getAttribute(ANSWER_NOW_ATTR)).toBeNull();
  });

  test("ignores buttons inside message content or GG++ layer", () => {
    const md = makeEl({ text: "Answer now", excludedAncestor: true });
    const pill = makeEl({ text: "Answer now", className: "ggpp-subagent-pill" });
    const root = { querySelectorAll: () => [md, pill] } as unknown as ParentNode;

    expect(isAnswerNowButton(md as unknown as Element)).toBe(false);
    expect(isAnswerNowButton(pill as unknown as Element)).toBe(false);
    expect(hideAnswerNowButtons(root)).toBe(0);
  });

  test("collapses guarded single-child wrappers via data attribute without global :has() CSS", () => {
    expect(HIDE_ANSWER_NOW_CSS).toContain(`[${ANSWER_NOW_ATTR}="1"]`);
    expect(HIDE_ANSWER_NOW_CSS).toContain(`[${ANSWER_NOW_WRAP_ATTR}="1"]`);
    expect(HIDE_ANSWER_NOW_CSS).not.toContain(":has(");

    const singleWrap = makeEl({ tag: "div", childElementCount: 1 });
    const btnInSingle = makeEl({ text: "Answer now", parentElement: singleWrap });

    const multiWrap = makeEl({ tag: "div", childElementCount: 2 });
    const btnInMulti = makeEl({ text: "Answer now", parentElement: multiWrap });

    const dockWrap = makeEl({
      tag: "div",
      attrs: { "data-chat-composer-dock": "" },
      childElementCount: 1,
    });
    const btnInDock = makeEl({ text: "Answer now", parentElement: dockWrap });

    const buttons = [btnInSingle, btnInMulti, btnInDock];
    const allNodes = [singleWrap, multiWrap, dockWrap, ...buttons];
    const root = {
      querySelectorAll(sel: string) {
        if (sel.includes(ANSWER_NOW_WRAP_ATTR) && !sel.includes(ANSWER_NOW_ATTR + "]")) {
          return allNodes.filter((e) => ANSWER_NOW_WRAP_ATTR in e.attrs);
        }
        if (sel.includes(ANSWER_NOW_ATTR)) {
          return allNodes.filter((e) => ANSWER_NOW_ATTR in e.attrs || ANSWER_NOW_WRAP_ATTR in e.attrs);
        }
        return buttons;
      },
    } as unknown as ParentNode;

    expect(hideAnswerNowButtons(root)).toBe(3);
    expect(singleWrap.getAttribute(ANSWER_NOW_WRAP_ATTR)).toBe("1");
    expect(multiWrap.getAttribute(ANSWER_NOW_WRAP_ATTR)).toBeNull();
    expect(dockWrap.getAttribute(ANSWER_NOW_WRAP_ATTR)).toBeNull();

    // Recycling button away from Answer now cleans up wrapper attribute too
    btnInSingle.textContent = "Copy";
    expect(hideAnswerNowButtons(root)).toBe(2);
    expect(singleWrap.getAttribute(ANSWER_NOW_WRAP_ATTR)).toBeNull();

    // Re-marking and clearing via clearHiddenAnswerNowButtons cleans both attributes
    btnInSingle.textContent = "Answer now";
    expect(hideAnswerNowButtons(root)).toBe(3);
    expect(singleWrap.getAttribute(ANSWER_NOW_WRAP_ATTR)).toBe("1");
    clearHiddenAnswerNowButtons(root);
    expect(btnInSingle.getAttribute(ANSWER_NOW_ATTR)).toBeNull();
    expect(singleWrap.getAttribute(ANSWER_NOW_WRAP_ATTR)).toBeNull();
  });

  test("removes stale hidden attribute from recycled buttons when label changes away from Answer now", () => {
    const recycled = makeEl({ text: "Answer now" });
    const root = { querySelectorAll: () => [recycled] } as unknown as ParentNode;

    expect(hideAnswerNowButtons(root)).toBe(1);
    expect(recycled.getAttribute(ANSWER_NOW_ATTR)).toBe("1");

    recycled.textContent = "Copy";
    expect(hideAnswerNowButtons(root)).toBe(0);
    expect(recycled.getAttribute(ANSWER_NOW_ATTR)).toBeNull();
  });
});
