import { describe, expect, test } from "bun:test";
import {
  actionBarIsDetachedFromMessage,
  CANVAS_WINDOW_SELECTOR,
  chatListStatusHost,
  chipLooksOpenFromDom,
  collectMessageHostTags,
  FOREIGN_TIMELINE_SELECTOR,
  foreignTimelineHideCss,
  IMMERSIVE_CHROME_SELECTOR,
  IMMERSIVE_HOST_SELECTOR,
  immersiveChromeHideCss,
  immersiveTimestampHideCss,
  isIgnoredTurnChildTag,
  isImmersiveHostTag,
  isImmersiveOpen,
  isLargeImmersiveRect,
  isMessageHostTag,
  legacyFindLastModelIndex,
  liveNavigatorIndex,
  looksLikeCanvasCloseControl,
  preferTaskShouldClick,
  rectsOverlap,
  shouldHideChatListStatus,
  shouldHideModelStar,
  shouldHideNavigatorForImmersive,
  shouldHideRailForImmersive,
  STAR_ACTION_ROW_SELECTOR,
  stopButtonCountsAsGenerating,
} from "./taskLayout";

const DUMP_TURNS = [
  ["chat-day-timestamp", "user-query", "model-response", "div", "model-response-disclaimers"],
  ["user-query", "model-response", "div", "model-response-disclaimers"],
] as const;

const OFFSCREEN_CHIP = { left: 448, top: -673, width: 708, height: 133, right: 1156, bottom: -540 };
const OPEN_CANVAS = { left: 448, top: 424, width: 708, height: 902, right: 1156, bottom: 1326 };
const STICKY_ACTIONS = { left: 442, top: -16, right: 1150, bottom: 20 };
const INFLOW_ACTIONS = { left: 442, top: 1778, right: 1150, bottom: 1814 };

describe("dump turn children → 4 named hosts", () => {
  test("both Task turns, document order, no extra custom children", () => {
    expect(DUMP_TURNS.flatMap((tags) => collectMessageHostTags([...tags]))).toEqual([
      "user-query",
      "model-response",
      "user-query",
      "model-response",
    ]);
  });

  test("timestamp, div, disclaimers, crust-task are not hosts", () => {
    for (const tag of ["chat-day-timestamp", "div", "model-response-disclaimers", "crust-task", "remy-goal-status-badge"]) {
      expect(isMessageHostTag(tag)).toBe(false);
    }
    expect(isIgnoredTurnChildTag("chat-day-timestamp")).toBe(true);
    expect(isIgnoredTurnChildTag("div")).toBe(true);
    expect(isIgnoredTurnChildTag("model-response-disclaimers")).toBe(true);
    expect(collectMessageHostTags(["crust-task", "chat-day-timestamp"])).toEqual([]);
  });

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
});

describe("live tick is the last item", () => {
  test("4 shipped ticks, generating → index 3", () => {
    expect(liveNavigatorIndex(4, true)).toBe(3);
  });

  test("findLast(model) misses a trailing user; last-item does not", () => {
    const roles = ["user", "model", "user"] as const;
    expect(legacyFindLastModelIndex([...roles], true)).toBe(1);
    expect(liveNavigatorIndex(roles.length, true)).toBe(2);
  });

  test("timestamp wrongly counted as model still must not win over a later user", () => {
    const roles = ["model", "user", "model", "user"] as const;
    expect(legacyFindLastModelIndex([...roles], true)).toBe(2);
    expect(liveNavigatorIndex(roles.length, true)).toBe(3);
  });

  test("idle and empty", () => {
    expect(liveNavigatorIndex(4, false)).toBe(-1);
    expect(liveNavigatorIndex(0, true)).toBe(-1);
    expect(legacyFindLastModelIndex(["user", "model"], false)).toBe(-1);
  });
});

describe("open canvas hides the rail; a closed card does not", () => {
  test("dump: offscreen 133px chip alone does not hide", () => {
    expect(isLargeImmersiveRect(OFFSCREEN_CHIP, 1000)).toBe(false);
    expect(shouldHideNavigatorForImmersive([OFFSCREEN_CHIP], 1000)).toBe(false);
  });

  test("dump: 708×902 chip at y=424 hides the rail", () => {
    expect(isLargeImmersiveRect(OPEN_CANVAS, 1000)).toBe(true);
    expect(shouldHideNavigatorForImmersive([OFFSCREEN_CHIP, OPEN_CANVAS], 1000)).toBe(true);
  });

  test("large chip fully above or below the viewport does not hide", () => {
    expect(isLargeImmersiveRect({ width: 708, height: 902, top: -1200, bottom: -298 }, 1000)).toBe(false);
    expect(isLargeImmersiveRect({ width: 708, height: 902, top: 1000, bottom: 1902 }, 1000)).toBe(false);
  });

  test("in-view card under 240px stays a card", () => {
    expect(isLargeImmersiveRect({ width: 708, height: 133, top: 200, bottom: 333 }, 1000)).toBe(false);
  });
});

describe("live DOM open-canvas signals", () => {
  const closedCard = {
    hasInlinePreview: false,
    hasCloseControl: false,
    rect: { width: 708, height: 133, top: 200, bottom: 333 },
  };
  const openChip = {
    hasInlinePreview: true,
    hasCloseControl: true,
    rect: { width: 708, height: 902, top: 424, bottom: 1326 },
  };

  test("inline-preview + Close is open even if the size heuristic would miss", () => {
    expect(
      chipLooksOpenFromDom({
        hasInlinePreview: true,
        hasCloseControl: true,
        rect: { width: 708, height: 180, top: 200, bottom: 380 },
        viewportHeight: 1000,
      }),
    ).toBe(true);
    expect(looksLikeCanvasCloseControl("Close")).toBe(true);
    expect(looksLikeCanvasCloseControl("关闭")).toBe(true);
    expect(looksLikeCanvasCloseControl("Close sidebar")).toBe(false);
    expect(looksLikeCanvasCloseControl("Open")).toBe(false);
  });

  test("closed gem-processing-card (Open, no preview) is not open", () => {
    expect(chipLooksOpenFromDom({ ...closedCard, viewportHeight: 1000 })).toBe(false);
    expect(isImmersiveOpen({ chatWindowHasCanvasStyling: false, chips: [closedCard], viewportHeight: 1000 })).toBe(false);
  });

  test("dump pair: one closed card + one preview/Close canvas is open", () => {
    expect(isImmersiveOpen({ chatWindowHasCanvasStyling: false, chips: [closedCard, openChip], viewportHeight: 1000 })).toBe(true);
  });

  test("collapsed 708x133 chip + leftover lm-canvas-styling is not open", () => {
    expect(CANVAS_WINDOW_SELECTOR).toBe("chat-window.lm-canvas-styling");
    const collapsed = {
      hasInlinePreview: false,
      hasCloseControl: false,
      rect: { width: 708, height: 133, top: 400, bottom: 533 },
    };
    expect(
      isImmersiveOpen({ chatWindowHasCanvasStyling: true, chips: [collapsed], viewportHeight: 1000 }),
    ).toBe(false);
  });

  test("large visible chip is open even without lm-canvas-styling", () => {
    const large = {
      hasInlinePreview: false,
      hasCloseControl: false,
      rect: { width: 800, height: 600, top: 80, bottom: 680 },
    };
    expect(
      isImmersiveOpen({ chatWindowHasCanvasStyling: false, chips: [large], viewportHeight: 1000 }),
    ).toBe(true);
  });

  test("preview+close is open when in viewport, but scrolled-off historical inline-preview is not open", () => {
    expect(
      isImmersiveOpen({ chatWindowHasCanvasStyling: false, chips: [openChip], viewportHeight: 1000 }),
    ).toBe(true);
    const scrolledOffHistoricalPreview = {
      hasInlinePreview: true,
      hasCloseControl: true,
      rect: { left: 633, right: 1341, top: -4603, bottom: -3701, width: 708, height: 902 },
    };
    expect(
      chipLooksOpenFromDom({ ...scrolledOffHistoricalPreview, viewportHeight: 1000 }),
    ).toBe(false);
    expect(
      isImmersiveOpen({ chatWindowHasCanvasStyling: false, chips: [scrolledOffHistoricalPreview], viewportHeight: 1000 }),
    ).toBe(false);
  });

  test("class-only, empty chips is not open", () => {
    expect(isImmersiveOpen({ chatWindowHasCanvasStyling: true, chips: [], viewportHeight: 1000 })).toBe(false);
    expect(isImmersiveOpen({ chatWindowHasCanvasStyling: false, chips: [], viewportHeight: 1000 })).toBe(false);
  });

  test("size fallback still opens a large in-view host without Close", () => {
    expect(
      chipLooksOpenFromDom({
        hasInlinePreview: false,
        hasCloseControl: false,
        rect: OPEN_CANVAS,
        viewportHeight: 1000,
      }),
    ).toBe(true);
  });
});

describe("stars on sticky canvas-top actions", () => {
  test("dump sticky bar does not geometrically overlap the open canvas", () => {
    expect(rectsOverlap(STICKY_ACTIONS, OPEN_CANVAS)).toBe(false);
  });

  test("first reply scrolled off: hide the star stuck at y=-16", () => {
    expect(
      shouldHideModelStar({
        action: STICKY_ACTIONS,
        messageBottom: -200,
        chips: [OFFSCREEN_CHIP, OPEN_CANVAS],
        viewportHeight: 1000,
      }),
    ).toBe(true);
    expect(actionBarIsDetachedFromMessage({ actionTop: -16, messageBottom: -200 })).toBe(true);
  });

  test("second reply actions at y=1778 stay", () => {
    expect(
      shouldHideModelStar({
        action: INFLOW_ACTIONS,
        messageBottom: 1810,
        chips: [OPEN_CANVAS],
        viewportHeight: 1000,
      }),
    ).toBe(false);
  });

  test("action row painted on the open canvas hides even if the message is still tall", () => {
    const onCanvas = { left: 442, top: 430, right: 1150, bottom: 466 };
    expect(rectsOverlap(onCanvas, OPEN_CANVAS)).toBe(true);
    expect(
      shouldHideModelStar({
        action: onCanvas,
        messageBottom: 1326,
        chips: [OPEN_CANVAS],
        viewportHeight: 1000,
      }),
    ).toBe(true);
  });

  test("sticky header with the message still on screen is not detached", () => {
    expect(actionBarIsDetachedFromMessage({ actionTop: -16, messageBottom: 400 })).toBe(false);
  });

  test("normal in-flow model and user action bars near the top of the viewport stay visible", () => {
    const modelNearTop = { left: 442, top: 43, right: 1150, bottom: 75 };
    const modelHalfOffTop = { left: 442, top: -10, right: 1150, bottom: 22 };
    const userNearTop = { left: 442, top: 27, right: 1150, bottom: 63 };
    const modelOffscreen = { left: 442, top: -136, right: 1150, bottom: -104 };
    const zeroRect = { left: 0, top: 0, right: 0, bottom: 0 };

    expect(shouldHideModelStar({ action: modelNearTop, messageBottom: 75, chips: [], viewportHeight: 1000 })).toBe(false);
    expect(shouldHideModelStar({ action: modelHalfOffTop, messageBottom: 22, chips: [], viewportHeight: 1000 })).toBe(false);
    expect(shouldHideModelStar({ action: userNearTop, messageBottom: 75, chips: [], viewportHeight: 1000 })).toBe(false);
    expect(shouldHideModelStar({ action: modelOffscreen, messageBottom: -104, chips: [], viewportHeight: 1000 })).toBe(false);
    expect(shouldHideModelStar({ action: zeroRect, messageBottom: 0, chips: [], viewportHeight: 1000 })).toBe(false);
  });

  test("sticky bar stays hidden as soon as its message scrolls above the viewport", () => {
    expect(
      shouldHideModelStar({
        action: STICKY_ACTIONS,
        messageBottom: -5,
        chips: [OPEN_CANVAS],
        viewportHeight: 1000,
      }),
    ).toBe(true);
  });

  test("user-star hosts are in the action-row selector", () => {
    expect(STAR_ACTION_ROW_SELECTOR).toContain("luminous-actions-container");
    expect(STAR_ACTION_ROW_SELECTOR).toContain("query-content-actions");
    expect(STAR_ACTION_ROW_SELECTOR).toContain("message-actions");
  });
});

describe("sidebar flag", () => {
  test("remy-goal-status-badge hides GG++ status; other rows keep it", () => {
    expect(shouldHideChatListStatus(true)).toBe(true);
    expect(shouldHideChatListStatus(false)).toBe(false);
  });

  test("host is trailing-slot-content when present", () => {
    expect(chatListStatusHost(true)).toBe("trailing-slot");
    expect(chatListStatusHost(false)).toBe("row");
  });
});

describe("preferTask is home-only", () => {
  test("Task thread (not home, no spark toggle) does not click", () => {
    expect(
      preferTaskShouldClick({
        isHome: false,
        href: "https://gemini.google.com/app/44eaf038f87ea041",
        doneForHref: "",
        tempChatOn: false,
        taskAlreadySelected: false,
        hasTaskButton: false,
      }),
    ).toBe(false);
  });

  test("never clicks on /app/<id> or /app/c_<id> even if isHome is wrongly true", () => {
    expect(
      preferTaskShouldClick({
        isHome: true,
        href: "https://gemini.google.com/app/44eaf038f87ea041",
        doneForHref: "",
        tempChatOn: false,
        taskAlreadySelected: false,
        hasTaskButton: true,
      }),
    ).toBe(false);
    expect(
      preferTaskShouldClick({
        isHome: true,
        href: "https://gemini.google.com/app/c_44eaf038f87ea041",
        tempChatOn: false,
        taskAlreadySelected: false,
        hasTaskButton: true,
      }),
    ).toBe(false);
  });

  test("home clicks once and respects settled, userOverrode, hasMessages, and editorHasText", () => {
    const home = {
      isHome: true,
      href: "https://gemini.google.com/app",
      doneForHref: "",
      tempChatOn: false,
      taskAlreadySelected: false,
      hasTaskButton: true,
    };
    expect(preferTaskShouldClick(home)).toBe(true);
    expect(preferTaskShouldClick({ ...home, doneForHref: home.href })).toBe(false);
    expect(preferTaskShouldClick({ ...home, settled: true })).toBe(false);
    expect(preferTaskShouldClick({ ...home, userOverrode: true })).toBe(false);
    expect(preferTaskShouldClick({ ...home, hasMessages: true })).toBe(false);
    expect(preferTaskShouldClick({ ...home, editorHasText: true })).toBe(false);
    expect(preferTaskShouldClick({ ...home, tempChatOn: true })).toBe(false);
    expect(preferTaskShouldClick({ ...home, taskAlreadySelected: true })).toBe(false);
    expect(preferTaskShouldClick({ ...home, hasTaskButton: false })).toBe(false);
  });
});

describe("generating signal", () => {
  test("visible stop outside immersive counts; chip chrome does not", () => {
    expect(stopButtonCountsAsGenerating(true, false)).toBe(true);
    expect(stopButtonCountsAsGenerating(true, true)).toBe(false);
    expect(stopButtonCountsAsGenerating(false, false)).toBe(false);
  });
});

describe("immersive hosts and foreign timelines", () => {
  test("treats chip, panel, and inline-preview tags as immersive hosts", () => {
    expect(isImmersiveHostTag("immersive-entry-chip")).toBe(true);
    expect(isImmersiveHostTag("immersive-panel")).toBe(true);
    expect(isImmersiveHostTag("code-immersive-panel")).toBe(true);
    expect(isImmersiveHostTag("inline-preview")).toBe(true);
    expect(isImmersiveHostTag("user-query")).toBe(false);
    expect(IMMERSIVE_HOST_SELECTOR).toContain("immersive-panel");
    expect(IMMERSIVE_HOST_SELECTOR).toContain("inline-preview");
  });

  test("names Voyager ruler so canvas-open CSS can hide it", () => {
    expect(FOREIGN_TIMELINE_SELECTOR).toContain(".gemini-timeline-bar");
    expect(FOREIGN_TIMELINE_SELECTOR).toContain(".gv-timeline-style-ruler");
    const css = foreignTimelineHideCss();
    expect(css).toBe("body.ggpp-immersive-open .gemini-timeline-bar, body.ggpp-immersive-open .gv-timeline-style-ruler");
  });

  test("hides GG++ chrome that sits on the canvas while keeping in-composer chatbar", () => {
    expect(IMMERSIVE_CHROME_SELECTOR).not.toContain(".ggpp-chatbar");
    expect(IMMERSIVE_CHROME_SELECTOR).toContain(".ggpp-ms");
    expect(IMMERSIVE_CHROME_SELECTOR).toContain(".ggpp-q");
    expect(IMMERSIVE_CHROME_SELECTOR).toContain(".ggpp-ih-hud");
    expect(IMMERSIVE_CHROME_SELECTOR).toContain(".ggpp-subagent-pill-wrap");
    expect(IMMERSIVE_CHROME_SELECTOR).toContain(".uspp-ggpp-floating");
    expect(IMMERSIVE_CHROME_SELECTOR).toContain("uspp-ggpp-root");
    expect(IMMERSIVE_CHROME_SELECTOR).toContain("uspp-cttf-root");
    expect(IMMERSIVE_CHROME_SELECTOR).toContain(".uspp-cttf-bar");
    expect(IMMERSIVE_CHROME_SELECTOR).toContain(".gv-usage-pill");
    expect(IMMERSIVE_CHROME_SELECTOR).not.toContain("uspp-ggpp-ggpp");
    expect(IMMERSIVE_CHROME_SELECTOR).not.toContain("uspp-ggpp-cttf");
    expect(immersiveChromeHideCss()).toBe(
      "body.ggpp-immersive-open :is(.ggpp-ms, .ggpp-q, .ggpp-ih-hud, .ggpp-subagent-pill-wrap, .uspp-ggpp-floating, uspp-ggpp-root, uspp-cttf-root, .uspp-cttf-bar, .gv-usage-pill)",
    );
  });

  test("only hides nav rail when an open immersive host overlaps the rail strip", () => {
    const railRect = { left: 1292, right: 1332, top: 100, bottom: 700 };
    const inlineCard = {
      hasInlinePreview: true,
      hasCloseControl: true,
      rect: { left: 448, right: 1156, top: 200, bottom: 700, width: 708, height: 500 },
    };
    const coveringCanvas = {
      hasInlinePreview: true,
      hasCloseControl: true,
      rect: { left: 288, right: 1344, top: 0, bottom: 900, width: 1056, height: 900 },
    };
    expect(shouldHideRailForImmersive({ railRect, chips: [inlineCard], viewportHeight: 1000 })).toBe(false);
    expect(shouldHideRailForImmersive({ railRect, chips: [coveringCanvas], viewportHeight: 1000 })).toBe(true);
  });

  test("hides GG++ timestamps, not native chat-day-timestamp", () => {
    const css = immersiveTimestampHideCss();
    expect(css).toContain("[data-ggpp-ts]");
    expect(css).toContain('[data-testid="user-query"]');
    expect(css).toContain('[data-testid="model-response"]');
    expect(css).not.toContain("chat-day-timestamp");
    expect(looksLikeCanvasCloseControl("關閉")).toBe(true);
  });
});
