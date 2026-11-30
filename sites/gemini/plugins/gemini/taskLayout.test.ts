import { describe, expect, test } from "bun:test";
import {
  actionBarIsDetachedFromMessage,
  collectMessageHostTags,
  FOREIGN_TIMELINE_SELECTOR,
  foreignTimelineHideCss,
  IMMERSIVE_HOST_SELECTOR,
  isIgnoredTurnChildTag,
  isImmersiveHostTag,
  isLargeImmersiveRect,
  isMessageHostTag,
  liveNavigatorIndex,
  rectsOverlap,
  shouldHideChatListStatus,
  shouldHideNavigatorForImmersive,
} from "./taskLayout";

describe("Task turn hosts", () => {
  test("keeps only user-query / model-response from a Task conversation-container", () => {
    expect(
      collectMessageHostTags([
        "chat-day-timestamp",
        "user-query",
        "model-response",
        "div",
        "model-response-disclaimers",
      ]),
    ).toEqual(["user-query", "model-response"]);
  });

  test("does not treat crust-task or timestamp as a message host", () => {
    expect(isMessageHostTag("crust-task")).toBe(false);
    expect(isMessageHostTag("chat-day-timestamp")).toBe(false);
    expect(isIgnoredTurnChildTag("chat-day-timestamp")).toBe(true);
    expect(isMessageHostTag("user-query")).toBe(true);
    expect(isMessageHostTag("MODEL-RESPONSE")).toBe(true);
  });
});

describe("navigator live tick", () => {
  test("generating → last item, not an earlier model", () => {
    expect(liveNavigatorIndex(4, true)).toBe(3);
    expect(liveNavigatorIndex(1, true)).toBe(0);
  });

  test("idle → no live tick", () => {
    expect(liveNavigatorIndex(4, false)).toBe(-1);
    expect(liveNavigatorIndex(0, true)).toBe(-1);
  });
});

describe("immersive / canvas", () => {
  test("hides navigator when a large chip is in view", () => {
    expect(
      shouldHideNavigatorForImmersive(
        [
          { width: 708, height: 133, top: -673, bottom: -540 },
          { width: 708, height: 902, top: 424, bottom: 1326 },
        ],
        1000,
      ),
    ).toBe(true);
  });

  test("keeps navigator for closed canvas cards", () => {
    expect(isLargeImmersiveRect({ width: 708, height: 133, top: 200, bottom: 333 }, 1000)).toBe(false);
    expect(shouldHideNavigatorForImmersive([{ width: 708, height: 133, top: 200, bottom: 333 }], 1000)).toBe(false);
  });
});

describe("stars vs canvas chrome", () => {
  test("hides sticky action bar when the message has scrolled off", () => {
    expect(actionBarIsDetachedFromMessage({ actionTop: -16, messageBottom: -200 })).toBe(true);
    expect(actionBarIsDetachedFromMessage({ actionTop: 1778, messageBottom: 1810 })).toBe(false);
  });

  test("detects overlap with the open canvas", () => {
    expect(
      rectsOverlap(
        { top: -16, bottom: 20, left: 442, right: 1150 },
        { top: 424, bottom: 1326, left: 448, right: 1156 },
      ),
    ).toBe(false);
    expect(
      rectsOverlap(
        { top: 430, bottom: 466, left: 442, right: 1150 },
        { top: 424, bottom: 1326, left: 448, right: 1156 },
      ),
    ).toBe(true);
  });
});

describe("chat list vs native flag", () => {
  test("hides GG++ status when remy-goal-status-badge is present", () => {
    expect(shouldHideChatListStatus(true)).toBe(true);
    expect(shouldHideChatListStatus(false)).toBe(false);
  });
});

describe("immersive hosts and foreign timelines", () => {
  test("treats chip and panel tags as immersive hosts", () => {
    expect(isImmersiveHostTag("immersive-entry-chip")).toBe(true);
    expect(isImmersiveHostTag("immersive-panel")).toBe(true);
    expect(isImmersiveHostTag("code-immersive-panel")).toBe(true);
    expect(isImmersiveHostTag("user-query")).toBe(false);
    expect(IMMERSIVE_HOST_SELECTOR).toContain("immersive-panel");
  });

  test("names Voyager ruler so canvas-open CSS can hide it", () => {
    expect(FOREIGN_TIMELINE_SELECTOR).toContain(".gemini-timeline-bar");
    expect(FOREIGN_TIMELINE_SELECTOR).toContain(".gv-timeline-style-ruler");
    const css = foreignTimelineHideCss();
    expect(css).toBe("body.ggpp-immersive-open .gemini-timeline-bar, body.ggpp-immersive-open .gv-timeline-style-ruler");
  });
});
