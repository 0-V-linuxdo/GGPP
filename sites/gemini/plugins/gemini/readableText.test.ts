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

  test("preserves line breaks across stacked label/sublabel spans and spaces adjacent trigger spans", async () => {
    const { extractModelTriggerName } = await import("./index");
    const mkText = (t: string) => ({ nodeType: 3, textContent: t });
    const mkElem = (tag: string, text: string, cls: string, noise = false) => ({
      nodeType: 1,
      tagName: tag.toUpperCase(),
      className: cls,
      hidden: false,
      hasAttribute: () => false,
      getAttribute: () => "",
      matches: () => noise,
      childNodes: [mkText(text)],
    });
    const optionEl = {
      nodeType: 1,
      tagName: "DIV",
      innerText: "Code & complex work\nCarbon",
      textContent: "checkCode & complex workCarbon",
      querySelector: () => ({}),
      childNodes: [
        mkElem("span", "check", "lumi-symbols", true),
        mkElem("span", "Code & complex work", "gem-menu-item-label"),
        mkElem("span", "Carbon", "gem-menu-item-sublabel"),
      ],
    } as unknown as HTMLElement;

    expect(readableText(optionEl)).toBe("Code & complex work\nCarbon");

    // Non-bdi adjacent spans `<span>Carbon</span><span>High</span>` in trigger still strip "High"
    const spanTrigger: any = {
      textContent: "CarbonHigh",
      getAttribute: () => null,
      cloneNode: () => ({
        nodeType: 1,
        textContent: "CarbonHigh",
        querySelectorAll: () => [],
        childNodes: [
          { nodeType: 1, childNodes: [mkText("Carbon")] },
          { nodeType: 1, childNodes: [mkText("High")] },
        ],
      }),
    };
    expect(extractModelTriggerName(spanTrigger)).toBe("Carbon");
  });
});
