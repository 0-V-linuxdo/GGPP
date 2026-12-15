import { describe, expect, test } from "bun:test";
import {
  formatMessageWithConnectors,
  hasConnectorMention,
  normalizeConnectorList,
  placeLeadingConnectorButton,
  readEditorChipNames,
} from "./index";

describe("autoConnectors helpers", () => {
  test("normalizeConnectorList strips leading @, trims whitespace, and deduplicates case-insensitively", () => {
    expect(normalizeConnectorList(["@Webcodex", "  webcodex ", "@@Mini   Rdc", "", "  "])).toEqual([
      "Webcodex",
      "Mini Rdc",
    ]);
  });

  test("hasConnectorMention detects existing inline mentions and chip names case-insensitively", () => {
    expect(hasConnectorMention("@Webcodex please check", "Webcodex")).toBe(true);
    expect(hasConnectorMention("please check @webcodex, thanks", "Webcodex")).toBe(true);
    expect(hasConnectorMention("hello @Mini Rdc\nrun test", "Mini Rdc")).toBe(true);
    expect(hasConnectorMention("hello @WebcodexPro", "Webcodex")).toBe(false);
    expect(hasConnectorMention("plain text", "Webcodex", ["Webcodex"])).toBe(true);
  });

  test("formatMessageWithConnectors prepends only missing connectors and keeps message intact", () => {
    expect(formatMessageWithConnectors("继续", ["Webcodex", "Mini Rdc"])).toBe("@Webcodex @Mini Rdc\n继续");
    expect(formatMessageWithConnectors("@Webcodex 继续", ["Webcodex", "Mini Rdc"])).toBe("@Mini Rdc\n@Webcodex 继续");
    expect(formatMessageWithConnectors("@Webcodex @Mini Rdc 继续", ["Webcodex", "Mini Rdc"])).toBe(
      "@Webcodex @Mini Rdc 继续",
    );
    expect(formatMessageWithConnectors("继续", ["Webcodex", "Mini Rdc"], ["Webcodex"])).toBe("@Mini Rdc\n继续");
    expect(formatMessageWithConnectors("   ", ["Webcodex"])).toBe("   ");
    expect(formatMessageWithConnectors("hello", [])).toBe("hello");
  });

  test("readEditorChipNames extracts normalized connector chip names from composer DOM", () => {
    const chips = [
      { textContent: "@Webcodex", getAttribute: () => null },
      { textContent: "", getAttribute: (k: string) => (k === "data-mention-name" ? "Mini Rdc" : null) },
    ];
    const editor = {
      querySelectorAll: () => chips,
    };
    expect(readEditorChipNames(editor as unknown as Element)).toEqual(["Webcodex", "Mini Rdc"]);
  });

  test("placeLeadingConnectorButton mounts inside .leading-actions-wrapper on the left of the composer", () => {
    const appended: unknown[] = [];
    const leading = {
      append(node: unknown) {
        appended.push(node);
      },
    };
    const btn = { parentElement: null as unknown };
    const composer = {
      querySelector(sel: string) {
        return sel === ".leading-actions-wrapper" ? leading : null;
      },
      contains: () => true,
    };
    placeLeadingConnectorButton(btn as unknown as HTMLElement, composer as unknown as HTMLElement);
    expect(appended).toEqual([btn]);
  });
});
