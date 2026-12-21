import { describe, expect, test } from "bun:test";
import { extractQuotePassageText, findBestQuotedPassageMatch, normQuoteText } from "./index";

describe("betterQuotes Neon Island user-submitted-quote & short/CJK passage matching", () => {
  test("extractQuotePassageText strips aria-hidden 'reply' icon ligature from Neon Island [data-testid='user-submitted-quote']", () => {
    const makeChip = (iconLigature: string, passage: string) => {
      const iconSpan = {
        nodeType: 1,
        textContent: iconLigature,
        childNodes: [{ nodeType: 3, nodeValue: iconLigature }],
        getAttribute: (k: string) => (k === "aria-hidden" ? "true" : null),
        matches: () => true,
      };
      const textSpan = {
        nodeType: 1,
        textContent: passage,
        childNodes: [{ nodeType: 3, nodeValue: passage }],
        getAttribute: () => null,
        matches: () => false,
      };
      return {
        nodeType: 1,
        textContent: `${iconLigature}${passage}`,
        childNodes: [iconSpan, textSpan],
        getAttribute: (k: string) => (k === "data-testid" ? "user-submitted-quote" : null),
        matches: () => false,
      } as unknown as Element;
    };

    expect(extractQuotePassageText(makeChip("reply", "Confirmed"))).toBe("Confirmed");
    expect(extractQuotePassageText(makeChip("reply", "There"))).toBe("There");
    expect(extractQuotePassageText(makeChip("reply", "yes"))).toBe("yes");
    expect(extractQuotePassageText(makeChip("reply", "確定無誤"))).toBe("確定無誤");
  });

  test("findBestQuotedPassageMatch resolves long, short English (2-5 chars), and CJK passages from prior model turns", () => {
    const msgs = [
      { role: "user" as const, text: "Hello there", id: "u1" },
      { role: "model" as const, text: "Hi there! Everything is confirmed and 確定無誤.", id: "m1" },
      { role: "user" as const, text: "Are you sure?", id: "u2" },
      { role: "model" as const, text: "Yes, ready to deploy.", id: "m2" },
    ];

    expect(findBestQuotedPassageMatch(msgs, "Confirmed")?.id).toBe("m1");
    expect(findBestQuotedPassageMatch(msgs, "There")?.id).toBe("m1");
    expect(findBestQuotedPassageMatch(msgs, "yes")?.id).toBe("m2");
    expect(findBestQuotedPassageMatch(msgs, "確定無誤")?.id).toBe("m1");
    expect(findBestQuotedPassageMatch(msgs, "> Everything is confirmed")?.id).toBe("m1");
    expect(findBestQuotedPassageMatch(msgs, "x")).toBeNull();
    expect(normQuoteText("↳ > Confirmed")).toBe("confirmed");
  });
});
