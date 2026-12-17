import { describe, expect, test } from "bun:test";
import { isMentionPopupOpen, normalizeHistoryText } from "./index";

describe("inputHistory Island UI Lexical & mention popup helpers", () => {
  test("normalizeHistoryText matches Lexical multiline \u00a0 blank lines and NBSP runs", () => {
    const recalled = "First line\n\nSecond line\nThird line";
    const lexicalReadback = "First line\n\u00a0\nSecond\u00a0line\r\nThird line\u200b";
    expect(normalizeHistoryText(lexicalReadback)).toBe("First line\n\nSecond line\nThird line");
    expect(normalizeHistoryText(lexicalReadback)).toBe(normalizeHistoryText(recalled));
    expect(normalizeHistoryText("\u00a0\n   \n\u200b")).toBe("");
  });

  test("isMentionPopupOpen detects visible #at-mentions-v2-panel and ignores hidden panels", () => {
    const visiblePanel = {
      hidden: false,
      style: { display: "", visibility: "" },
      getAttribute: () => null,
    };
    const hiddenPanel = {
      hidden: false,
      style: { display: "none", visibility: "" },
      getAttribute: () => null,
    };
    const ariaHiddenPanel = {
      hidden: false,
      style: { display: "", visibility: "" },
      getAttribute: (k: string) => (k === "aria-hidden" ? "true" : null),
    };

    expect(isMentionPopupOpen({ querySelectorAll: () => [visiblePanel] } as unknown as ParentNode)).toBe(true);
    expect(isMentionPopupOpen({ querySelectorAll: () => [hiddenPanel, ariaHiddenPanel] } as unknown as ParentNode)).toBe(false);
    expect(isMentionPopupOpen({ querySelectorAll: () => [] } as unknown as ParentNode)).toBe(false);
  });
});
