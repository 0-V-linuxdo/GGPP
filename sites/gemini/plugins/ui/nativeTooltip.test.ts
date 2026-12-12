import { describe, expect, test } from "bun:test";
import { computeNativeTooltipPosition, resolvePreferredPlacement } from "./nativeTooltip";
import { GOOGLE_TOPIC_PALETTE, pickGoogleTopicTone } from "../recentTopics/index";

describe("nativeTooltip positioning & placement", () => {
  test("auto-selects right placement in collapsed rail, below in top-bar-actions, and above otherwise", () => {
    const railBtn = {
      closest: (sel: string) => (sel === "side-navigation-content.rail" ? {} : null),
    } as unknown as Element;
    expect(resolvePreferredPlacement(railBtn, "above")).toBe("right");

    const topBarBtn = {
      closest: (sel: string) => (sel === "top-bar-actions" ? {} : null),
    } as unknown as Element;
    expect(resolvePreferredPlacement(topBarBtn, null)).toBe("below");

    const footerBtn = {
      closest: () => null,
    } as unknown as Element;
    expect(resolvePreferredPlacement(footerBtn, "above")).toBe("above");
  });

  test("positions above, below, and right cleanly and flips when near viewport edge", () => {
    const viewport = { width: 1280, height: 800 };
    const tooltip = { width: 72, height: 32 };

    // Sidenav expanded footer button near bottom -> places above
    const above = computeNativeTooltipPosition({
      anchor: { left: 180, right: 220, top: 740, bottom: 780, width: 40, height: 40 },
      tooltip,
      viewport,
      placement: "above",
    });
    expect(above).toEqual({ placement: "above", left: 164, top: 700 });

    // Sidenav rail button -> places to the right, vertically centered
    const right = computeNativeTooltipPosition({
      anchor: { left: 16, right: 48, top: 720, bottom: 752, width: 32, height: 32 },
      tooltip,
      viewport,
      placement: "right",
    });
    expect(right).toEqual({ placement: "right", left: 56, top: 720 });

    // Top-bar button near top edge requesting above -> flips to below
    const flipped = computeNativeTooltipPosition({
      anchor: { left: 1180, right: 1220, top: 12, bottom: 52, width: 40, height: 40 },
      tooltip,
      viewport,
      placement: "above",
    });
    expect(flipped.placement).toBe("below");
    expect(flipped.top).toBe(60);
  });
});

describe("RecentTopics Google four-color tonal palette", () => {
  test("uses official Google Blue, Red, Yellow, and Green tonal families", () => {
    expect(GOOGLE_TOPIC_PALETTE.map((t) => t.id)).toEqual(["blue", "red", "yellow", "green"]);
    expect(pickGoogleTopicTone("home").id).toBe("blue");

    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const tone = pickGoogleTopicTone(`conv_${i}_abcdef`);
      seen.add(tone.id);
      expect(tone.lightAccent).toMatch(/^#[0-9a-f]{6}$/i);
      expect(tone.darkAccent).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(seen.size).toBe(4);
  });
});
