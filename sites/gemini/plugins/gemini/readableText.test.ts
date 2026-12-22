import { describe, expect, test } from "bun:test";
import { readableText } from "./index";

function el(inner: string, content: string) {
  return {
    innerText: inner,
    textContent: content,
  } as unknown as HTMLElement;
}

describe("readableText", () => {
  test("prefers visible innerText", () => {
    expect(readableText(el("「落地 1–2」已完成", "hidden Run take_snapshot?"))).toBe("「落地 1–2」已完成");
  });

  test("falls back to textContent when innerText is skipped", () => {
    expect(readableText(el("", " Run take_snapshot? Allow Gemini to run take_snapshot on your machine? {\"pageId\":37}"))).toBe(
      'Run take_snapshot? Allow Gemini to run take_snapshot on your machine? {"pageId":37}',
    );
  });

  test("strips visible Lumi ligatures, aria-hidden chrome, and .ggpp-* timers even when innerText is populated", () => {
    const mkText = (t: string) => ({ nodeType: 3, textContent: t });
    const mkElem = (tag: string, text: string, noise: boolean, hidden = false) => ({
      nodeType: 1,
      tagName: tag.toUpperCase(),
      hidden,
      hasAttribute: (k: string) => (hidden && k === "hidden"),
      getAttribute: () => "",
      matches: () => noise,
      childNodes: [mkText(text)],
    });
    const root = {
      nodeType: 1,
      tagName: "SECTION",
      innerText: "Thinking it through... keyboard_arrow_down 3.9s Real reply text",
      textContent: "Thinking it through... keyboard_arrow_down 3.9s Real reply text hidden junk",
      querySelector: () => ({}),
      childNodes: [
        mkElem("span", "keyboard_arrow_down", true),
        mkElem("span", "3.9s", true),
        mkElem("div", "hidden junk", false, true),
        mkElem("p", "Real reply text", false),
      ],
    } as unknown as HTMLElement;

    expect(readableText(root)).toBe("Real reply text");
  });
});
