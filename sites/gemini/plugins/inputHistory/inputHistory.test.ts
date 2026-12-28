import { describe, expect, test } from "bun:test";
import { computeHudAnchorTop, isMentionPopupOpen, normalizeHistoryText } from "./index";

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

  test("computeHudAnchorTop lifts .ggpp-ih-hud above visible BetterQueue and SubagentPill banners without colliding", () => {
    const composerRect = { left: 300, right: 1000, top: 760, bottom: 840, width: 700, height: 80 };
    expect(computeHudAnchorTop(composerRect, [])).toBe(752);

    const queueRect = { left: 300, right: 1000, top: 690, bottom: 752, width: 700, height: 62 };
    expect(computeHudAnchorTop(composerRect, [queueRect])).toBe(682);

    const pillAboveQueue = { left: 520, right: 780, top: 648, bottom: 682, width: 260, height: 34 };
    const offAxisSidebar = { left: 10, right: 240, top: 200, bottom: 740, width: 230, height: 540 };
    const collapsedHidden = { left: 300, right: 1000, top: 500, bottom: 500, width: 700, height: 0 };
    expect(computeHudAnchorTop(composerRect, [queueRect, pillAboveQueue, offAxisSidebar, collapsedHidden])).toBe(640);
  });
});
