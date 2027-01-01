import { describe, expect, test } from "bun:test";
import { resolveModelTimestampStart, type ModelAnchorRect } from "./anchor";
import {
  buildModelFallbackKey,
  buildUserFallbackKey,
  computeUserTimestampOffsets,
  elementHasUserPromptContent,
  isFallbackTimestampConsistent,
  isSameOrAdoptedConversation,
  isStableDomId,
  NEW_CONV_BUCKET,
  normalizePromptTextForHash,
  normalizeTurnOrResponseHex,
  persistFallbackTimestamp,
  resolveConsistentFallbackFromStamps,
  resolveModelStoredTimestamp,
  resolveUserStoredTimestamp,
  shouldAutoStampLiveModelResponse,
  shouldAutoStampLiveUserQuery,
  shouldClearInflightOnExistingStamp,
} from "./index";

const SEL = {
  modelText: ":is(message-content .markdown-main-panel, message-content .markdown)",
  thoughts: ":is(thinking-overlay, model-thoughts)",
};

function mockHost(map: Record<string, ModelAnchorRect[]>) {
  return {
    querySelectorAll(selector: string) {
      return (map[selector] ?? []).map((rect) => ({
        getBoundingClientRect: () => rect,
      }));
    },
  };
}

describe("resolveModelTimestampStart", () => {
  test("prefers indented reply text over full-width model-thoughts wrapper", () => {
    const host = mockHost({
      [SEL.thoughts]: [{ left: 0, width: 900, height: 40 }],
      [`${SEL.modelText} > *`]: [{ left: 164, width: 680, height: 24 }],
      [SEL.modelText]: [{ left: 164, width: 680, height: 24 }],
    });
    expect(resolveModelTimestampStart(host, 0, SEL)).toBe(164);
  });

  test("falls back to indented thoughts header button while thinking (empty markdown)", () => {
    const host = mockHost({
      [`${SEL.modelText} > *`]: [],
      [SEL.modelText]: [{ left: 0, width: 900, height: 0 }],
      [`${SEL.thoughts} :is(.thoughts-header-button, [data-test-id='thoughts-header-button'])`]: [
        { left: 152, width: 180, height: 32 },
      ],
      [SEL.thoughts]: [{ left: 0, width: 900, height: 40 }],
    });
    expect(resolveModelTimestampStart(host, 0, SEL)).toBe(152);
  });

  test("returns 0 when visible reply text genuinely starts at host left", () => {
    const host = mockHost({
      [`${SEL.modelText} > *`]: [{ left: 20, width: 320, height: 20 }],
    });
    expect(resolveModelTimestampStart(host, 20, SEL)).toBe(0);
  });

  test("returns null when no visible anchor exists yet", () => {
    const host = mockHost({
      [`${SEL.modelText} > *`]: [{ left: 164, width: 0, height: 0 }],
    });
    expect(resolveModelTimestampStart(host, 0, SEL)).toBeNull();
  });

  test("does not snap to 0 when a full-width wrapper precedes an indented thinking button", () => {
    const host = mockHost({
      [SEL.modelText]: [{ left: 0, width: 900, height: 24 }],
      [`${SEL.thoughts} button`]: [{ left: 152, width: 180, height: 32 }],
    });
    expect(resolveModelTimestampStart(host, 0, SEL)).toBe(152);
  });

  test("measures first visible text character via Range even when thinking header wrapper is full-width", () => {
    const srHidden = {
      closest: (s: string) => (s.includes(".cdk-visually-hidden") ? {} : null),
      getBoundingClientRect: () => ({ left: 0, width: 1, height: 1 }),
    };
    const headerSpan = {
      closest: () => null,
      getBoundingClientRect: () => ({ left: 240, width: 180, height: 24 }),
    };
    const nodes = [
      { nodeValue: "Gemini said", parentElement: srHidden },
      { nodeValue: "   ", parentElement: headerSpan },
      { nodeValue: "正在调查问题未解决的原因", parentElement: headerSpan },
    ];
    let idx = 0;
    let activeNode: (typeof nodes)[number] | null = null;
    const host = {
      querySelectorAll: () => [],
      ownerDocument: {
        createTreeWalker: () => ({
          nextNode: () => (idx < nodes.length ? nodes[idx++] : null),
        }),
        createRange: () => ({
          setStart(n: (typeof nodes)[number]) {
            activeNode = n;
          },
          setEnd() {},
          getBoundingClientRect: () =>
            activeNode === nodes[2] ? { left: 240, width: 14, height: 20 } : { left: 0, width: 0, height: 0 },
        }),
      },
    };
    expect(resolveModelTimestampStart(host as unknown as Parameters<typeof resolveModelTimestampStart>[0], 0, SEL)).toBe(240);
  });

  test("skips 0px leading text nodes (e.g. clipped sr-only / icon ligature) to find indented thinking header", () => {
    const strayZero = {
      closest: () => null,
      parentElement: null,
      getBoundingClientRect: () => ({ left: 0, width: 16, height: 16 }),
    };
    const headerSpan = {
      closest: () => null,
      parentElement: null,
      getBoundingClientRect: () => ({ left: 240, width: 180, height: 24 }),
    };
    const nodes = [
      { nodeValue: "spark", parentElement: strayZero },
      { nodeValue: "Finished thinking", parentElement: headerSpan },
    ];
    let idx = 0;
    let activeNode: (typeof nodes)[number] | null = null;
    const host = {
      querySelectorAll: () => [],
      ownerDocument: {
        createTreeWalker: () => ({
          nextNode: () => (idx < nodes.length ? nodes[idx++] : null),
        }),
        createRange: () => ({
          setStart(n: (typeof nodes)[number]) {
            activeNode = n;
          },
          setEnd() {},
          getBoundingClientRect: () =>
            activeNode === nodes[1] ? { left: 240, width: 14, height: 20 } : { left: 0, width: 16, height: 16 },
        }),
      },
    };
    expect(resolveModelTimestampStart(host as unknown as Parameters<typeof resolveModelTimestampStart>[0], 0, SEL)).toBe(240);
  });

  test("aligns to aria-hidden visible thinking header inside .ggpp-wide / .response-container-with-gpi-avatar / display:contents instead of .ggpp-response-timer", () => {
    const displayContentsWrapper = {
      closest: () => null,
      parentElement: null,
      getBoundingClientRect: () => ({ left: 0, width: 0, height: 0 }),
    };
    const ariaHiddenLabel = {
      closest: (s: string) =>
        s.includes('[aria-hidden="true"]') || s.includes('[class*="ggpp-"]') || s.includes('[class*="avatar"')
          ? {}
          : null,
      parentElement: displayContentsWrapper,
      getBoundingClientRect: () => ({ left: 164, width: 220, height: 24 }),
    };
    const timerBadge = {
      closest: (s: string) => (s.includes(".ggpp-response-timer") ? {} : null),
      parentElement: displayContentsWrapper,
      getBoundingClientRect: () => ({ left: 420, width: 56, height: 20 }),
    };
    const nodes = [
      { nodeValue: "分析并修复持续存在的异常问题", parentElement: ariaHiddenLabel },
      { nodeValue: "1m 35s", parentElement: timerBadge },
    ];
    let idx = 0;
    let activeNode: (typeof nodes)[number] | null = null;
    const host = {
      querySelectorAll: () => [],
      ownerDocument: {
        createTreeWalker: () => ({
          nextNode: () => (idx < nodes.length ? nodes[idx++] : null),
        }),
        createRange: () => ({
          setStart(n: (typeof nodes)[number]) {
            activeNode = n;
          },
          setEnd() {},
          getBoundingClientRect: () =>
            activeNode === nodes[0] ? { left: 164, width: 14, height: 20 } : { left: 420, width: 10, height: 16 },
        }),
      },
    };
    expect(resolveModelTimestampStart(host as unknown as Parameters<typeof resolveModelTimestampStart>[0], 0, SEL)).toBe(164);
  });

  test("snaps thinking-in-progress timestamp back to leading spinner/button left edge instead of indenting past dots", () => {
    const spinner = {
      getBoundingClientRect: () => ({ left: 100, right: 124, top: 20, bottom: 40, width: 24, height: 20 }),
    };
    const thoughtsHeader = {
      querySelectorAll: () => [spinner],
      getBoundingClientRect: () => ({ left: 100, width: 600, height: 32 }),
    };
    const headerBtn = {
      getBoundingClientRect: () => ({ left: 136, width: 180, height: 32 }),
    };
    const labelSpan = {
      closest: (s: string) => {
        if (s.includes("button")) return headerBtn;
        if (s.includes("model-thoughts")) return thoughtsHeader;
        return null;
      },
      getBoundingClientRect: () => ({ left: 136, top: 20, bottom: 40, width: 160, height: 20 }),
    };
    const nodes = [{ nodeValue: "Thinking it through...", parentElement: labelSpan }];
    let idx = 0;
    const host = {
      querySelectorAll: (sel: string) =>
        sel.includes("button") ? [{ left: 136, width: 180, height: 32 }] : [],
      ownerDocument: {
        createTreeWalker: () => ({
          nextNode: () => (idx < nodes.length ? nodes[idx++] : null),
        }),
        createRange: () => ({
          setStart() {},
          setEnd() {},
          getBoundingClientRect: () => ({ left: 136, right: 146, top: 20, bottom: 40, width: 10, height: 20 }),
        }),
      },
    };
    // Host itself starts at left=100; snapping to the leading spinner at left=100 yields 0px (aligned with finished replies).
    expect(resolveModelTimestampStart(host as unknown as Parameters<typeof resolveModelTimestampStart>[0], 100, SEL)).toBe(0);
    // When host starts at left=0 (full-width wrapper), snapping yields 100px (column edge, not 136px).
    idx = 0;
    expect(resolveModelTimestampStart(host as unknown as Parameters<typeof resolveModelTimestampStart>[0], 0, SEL)).toBe(100);
  });

  test("returns 0 on Island UI model-response when thinking header text is flush with host padding-left instead of drifting to trailing chevron icon or nested steps", () => {
    const headerSpan = {
      closest: () => null,
      parentElement: null,
      getBoundingClientRect: () => ({ left: 344, width: 351, height: 24 }),
    };
    const chevronSpan = {
      closest: () => null,
      parentElement: null,
      getBoundingClientRect: () => ({ left: 711, width: 24, height: 24 }),
    };
    const nestedStepSpan = {
      closest: () => null,
      parentElement: null,
      getBoundingClientRect: () => ({ left: 372, width: 240, height: 20 }),
    };
    const nodes = [
      { nodeValue: "Fixed UI layout issues and released GG++ v0.2.169.", parentElement: headerSpan },
      { nodeValue: "keyboard_arrow_down", parentElement: chevronSpan },
      { nodeValue: "正在审查岛屿界面的布局文件", parentElement: nestedStepSpan },
    ];
    let idx = 0;
    let activeNode: (typeof nodes)[number] | null = null;
    const host = {
      querySelectorAll: () => [],
      ownerDocument: {
        createTreeWalker: () => ({
          nextNode: () => (idx < nodes.length ? nodes[idx++] : null),
        }),
        createRange: () => ({
          setStart(n: (typeof nodes)[number]) {
            activeNode = n;
          },
          setEnd() {},
          getBoundingClientRect: () => {
            if (activeNode === nodes[0]) return { left: 344, width: 10, height: 20 };
            if (activeNode === nodes[1]) return { left: 711, width: 24, height: 24 };
            return { left: 372, width: 12, height: 20 };
          },
        }),
      },
    };
    const origGetComputedStyle = globalThis.getComputedStyle;
    (globalThis as unknown as { getComputedStyle: (el: unknown) => { paddingLeft?: string; display?: string; visibility?: string; opacity?: string; fontFamily?: string } }).getComputedStyle = (el: unknown) => {
      if (el === host) return { paddingLeft: "16px" };
      if (el === chevronSpan) return { fontFamily: "Luminous Symbols, Google Symbols, sans-serif" };
      return { fontFamily: "Google Sans, sans-serif" };
    };
    try {
      expect(resolveModelTimestampStart(host as unknown as Parameters<typeof resolveModelTimestampStart>[0], 328, SEL)).toBe(0);
    } finally {
      (globalThis as unknown as { getComputedStyle: typeof origGetComputedStyle }).getComputedStyle = origGetComputedStyle;
    }
  });

  test("snaps Island UI thinking-in-progress timestamp back to row start when running .ggpp-response-timer precedes spark-thinking-steps-header", () => {
    const timerSpan = {
      classList: { contains: (c: string) => c === "ggpp-response-timer" },
      closest: (s: string) => (s.includes(".ggpp-response-timer") ? {} : null),
      getBoundingClientRect: () => ({ left: 352, right: 408, top: 237, bottom: 257, width: 56, height: 20 }),
    };
    const headerRow = {
      getBoundingClientRect: () => ({ left: 344, right: 748, top: 235, bottom: 259, width: 404, height: 24 }),
    };
    const headerBtn = {
      previousElementSibling: timerSpan,
      parentElement: headerRow,
      getBoundingClientRect: () => ({ left: 416, right: 748, top: 235, bottom: 259, width: 332, height: 24 }),
    };
    const labelSpan = {
      closest: (s: string) => (s.includes("button") ? headerBtn : null),
      parentElement: headerBtn,
      getBoundingClientRect: () => ({ left: 416, right: 700, top: 235, bottom: 259, width: 284, height: 24 }),
    };
    const nodes = [
      { nodeValue: "2m 57s", parentElement: timerSpan },
      { nodeValue: "执行了三个并行任务并审计UI布局问题。", parentElement: labelSpan },
    ];
    let idx = 0;
    let activeNode: (typeof nodes)[number] | null = null;
    const host = {
      querySelectorAll: () => [],
      ownerDocument: {
        createTreeWalker: () => ({
          nextNode: () => (idx < nodes.length ? nodes[idx++] : null),
        }),
        createRange: () => ({
          setStart(n: (typeof nodes)[number]) {
            activeNode = n;
          },
          setEnd() {},
          getBoundingClientRect: () =>
            activeNode === nodes[1]
              ? { left: 416, right: 428, top: 235, bottom: 259, width: 12, height: 24 }
              : { left: 352, right: 362, top: 237, bottom: 257, width: 10, height: 20 },
        }),
      },
    };
    const origGetComputedStyle = globalThis.getComputedStyle;
    (globalThis as unknown as { getComputedStyle: (el: unknown) => { paddingLeft?: string; fontFamily?: string } }).getComputedStyle = (el: unknown) => {
      if (el === host) return { paddingLeft: "16px" };
      return { fontFamily: "Google Sans, sans-serif" };
    };
    try {
      expect(resolveModelTimestampStart(host as unknown as Parameters<typeof resolveModelTimestampStart>[0], 328, SEL)).toBe(0);
    } finally {
      (globalThis as unknown as { getComputedStyle: typeof origGetComputedStyle }).getComputedStyle = origGetComputedStyle;
    }
  });

  test("aligns to Legacy Angular <spark-thinking-steps> aria-hidden label instead of indented list body", () => {
    const thinkingHeader = {
      closest: (s: string) => (s.includes("thinking-header") || s.includes("[role='button']") ? thinkingHeader : null),
      getBoundingClientRect: () => ({ left: 530, right: 1238, top: 100, bottom: 128, width: 708, height: 28 }),
    };
    const labelSpan = {
      closest: (s: string) => {
        if (s.includes("aria-hidden")) return labelSpan;
        if (s.includes("thinking-header") || s.includes("[role='button']")) return thinkingHeader;
        return null;
      },
      parentElement: thinkingHeader,
      getBoundingClientRect: () => ({ left: 530, right: 680, top: 102, bottom: 126, width: 150, height: 24 }),
    };
    const ulEl = {
      getBoundingClientRect: () => ({ left: 530, right: 1238, top: 140, bottom: 200, width: 708, height: 60 }),
    };
    const liEl = {
      closest: (s: string) => (s.includes("ul") ? ulEl : null),
      getBoundingClientRect: () => ({ left: 554, right: 1238, top: 140, bottom: 164, width: 684, height: 24 }),
    };
    const nodes = [
      { nodeValue: "Finished thinking", parentElement: labelSpan },
      { nodeValue: "Indented list item", parentElement: liEl },
    ];
    let idx = 0;
    let activeNode: (typeof nodes)[number] | null = null;
    const host = {
      querySelectorAll: () => [],
      ownerDocument: {
        createTreeWalker: () => ({
          nextNode: () => (idx < nodes.length ? nodes[idx++] : null),
        }),
        createRange: () => ({
          setStart(n: (typeof nodes)[number]) {
            activeNode = n;
          },
          setEnd() {},
          getBoundingClientRect: () =>
            activeNode === nodes[0]
              ? { left: 530, right: 540, top: 102, bottom: 126, width: 10, height: 24 }
              : { left: 554, right: 564, top: 140, bottom: 164, width: 10, height: 24 },
        }),
      },
    };
    const origGetComputedStyle = globalThis.getComputedStyle;
    (globalThis as unknown as { getComputedStyle: (el: unknown) => { paddingLeft?: string; fontFamily?: string } }).getComputedStyle = (el: unknown) => {
      if (el === host) return { paddingLeft: "0px" };
      return { fontFamily: "Google Sans, sans-serif" };
    };
    try {
      expect(resolveModelTimestampStart(host as unknown as Parameters<typeof resolveModelTimestampStart>[0], 300, SEL)).toBe(230);
    } finally {
      (globalThis as unknown as { getComputedStyle: typeof origGetComputedStyle }).getComputedStyle = origGetComputedStyle;
    }
  });
});

describe("buildUserFallbackKey & chronological guard", () => {
  test("keeps first occurrence backwards-compatible and disambiguates duplicate prompts like 重试", () => {
    const k0 = buildUserFallbackKey("chat-1", "重试", 0);
    const k1 = buildUserFallbackKey("chat-1", "重试", 1);
    const k2 = buildUserFallbackKey("chat-1", "重试", 2);
    expect(k0).toBeTruthy();
    expect(k0).not.toContain("#");
    expect(k1).toBe(`${k0}#1`);
    expect(k2).toBe(`${k0}#2`);
    expect(new Set([k0, k1, k2]).size).toBe(3);
    expect(buildUserFallbackKey("chat-1", "", 0)).toBeNull();
  });

  test("rejects stale fallback timestamps that violate neighbor chronology while keeping >10m pauses between turns", () => {
    const dec11 = Date.UTC(2026, 11, 11, 10, 43);
    const dec12Prev = Date.UTC(2026, 11, 12, 10, 35);
    const dec12Next = Date.UTC(2026, 11, 12, 10, 39);
    const dec12Later = Date.UTC(2026, 11, 12, 11, 20);
    expect(isFallbackTimestampConsistent(dec11, dec12Prev, dec12Next)).toBe(false);
    expect(isFallbackTimestampConsistent(dec11, undefined, dec12Next)).toBe(false);
    expect(isFallbackTimestampConsistent(dec12Prev + 60_000, dec12Prev, dec12Next)).toBe(true);
    // Normal 40-minute gap before the next turn must NOT drop a chronologically valid fallback timestamp
    expect(isFallbackTimestampConsistent(dec12Prev + 60_000, dec12Prev, dec12Later)).toBe(true);
    expect(isFallbackTimestampConsistent(dec12Prev + 60_000, undefined, dec12Later)).toBe(true);
  });

  test("isStableDomId accepts server turn/response IDs and rejects positional/framework DOM IDs", () => {
    expect(isStableDomId("r_eb13b992a05c9c6f")).toBe(true);
    expect(isStableDomId("eb13b992a05c9c6f")).toBe(true);
    expect(isStableDomId("c_37bde2ba5e2d90a0")).toBe(true);
    expect(isStableDomId("550e8400-e29b-41d4-a716-446655440000")).toBe(true);
    expect(isStableDomId("user-query-content-0")).toBe(false);
    expect(isStableDomId("user-query-0")).toBe(false);
    expect(isStableDomId("model-response-0")).toBe(false);
    expect(isStableDomId("cdk-overlay-0")).toBe(false);
    expect(isStableDomId("mat-expansion-panel-header-1")).toBe(false);
    expect(isStableDomId("0")).toBe(false);
    expect(isStableDomId("")).toBe(false);
  });

  test("resolveUserStoredTimestamp rejects poisoned stable keys and self-heals from paired model reply", () => {
    const dec11 = Date.UTC(2026, 11, 11, 10, 43);
    const dec13Prev = Date.UTC(2026, 11, 12, 18, 59);
    const dec13Reply = Date.UTC(2026, 11, 12, 19, 1);

    // Poisoned stable key violating previous turn chronology -> heals to paired reply - 1s
    expect(
      resolveUserStoredTimestamp({
        stored: dec11,
        isFallback: false,
        inMessageList: true,
        prevTimestamp: dec13Prev,
        nextTimestamp: dec13Reply,
        pairedModelTimestamp: dec13Reply,
      }),
    ).toEqual({ timestamp: dec13Reply - 1000, corrupted: true });

    // Poisoned stable key at top of virtualized window (no prev) > 1h older than paired reply -> heals
    expect(
      resolveUserStoredTimestamp({
        stored: dec11,
        isFallback: false,
        inMessageList: true,
        prevTimestamp: undefined,
        nextTimestamp: dec13Reply,
        pairedModelTimestamp: dec13Reply,
      }),
    ).toEqual({ timestamp: dec13Reply - 1000, corrupted: true });

    // Fallback key when element isn't in message list -> rejected even without neighbors
    expect(
      resolveUserStoredTimestamp({
        stored: dec11,
        isFallback: true,
        inMessageList: false,
        prevTimestamp: undefined,
        nextTimestamp: undefined,
        pairedModelTimestamp: undefined,
      }),
    ).toEqual({ timestamp: undefined, corrupted: true });

    // Normal valid stable key -> kept untouched
    expect(
      resolveUserStoredTimestamp({
        stored: dec13Reply - 2000,
        isFallback: false,
        inMessageList: true,
        prevTimestamp: dec13Prev,
        nextTimestamp: dec13Reply,
        pairedModelTimestamp: dec13Reply,
      }),
    ).toEqual({ timestamp: dec13Reply - 2000, corrupted: false });
  });

  test("shouldAutoStampLiveUserQuery stamps steer messages during generation but ignores route load and scroll-up history", () => {
    const t0 = 1_700_000_000_000;
    // Live steer message mounted at bottom while generating after route settled -> stamp!
    expect(
      shouldAutoStampLiveUserQuery({
        isLastUserQuery: true,
        isGenerating: true,
        now: t0 + 5000,
        routeLoadedAt: t0,
        hasExistingStamp: false,
      }),
    ).toBe(true);

    // Within route-load grace window -> do not stamp history
    expect(
      shouldAutoStampLiveUserQuery({
        isLastUserQuery: true,
        isGenerating: true,
        now: t0 + 1000,
        routeLoadedAt: t0,
        hasExistingStamp: false,
      }),
    ).toBe(false);

    // Scrolled-up historical user-query (not last) -> do not stamp
    expect(
      shouldAutoStampLiveUserQuery({
        isLastUserQuery: false,
        isGenerating: true,
        now: t0 + 5000,
        routeLoadedAt: t0,
        hasExistingStamp: false,
      }),
    ).toBe(false);

    // Already stamped -> do not overwrite
    expect(
      shouldAutoStampLiveUserQuery({
        isLastUserQuery: true,
        isGenerating: true,
        now: t0 + 5000,
        routeLoadedAt: t0,
        hasExistingStamp: true,
      }),
    ).toBe(false);
  });

  test("computeUserTimestampOffsets never produces negative top/end that clip outside user-query", () => {
    // With 18px top padding on user-query, content starts at box.top + 18 -> topPx = 1
    expect(computeUserTimestampOffsets({ top: 100, right: 800 }, 118, 760)).toEqual({ endPx: 44, topPx: 1 });
    // Even if content is flush with box.top (0px gap), topPx clamps to 0 instead of -17px
    expect(computeUserTimestampOffsets({ top: 100, right: 800 }, 100, 810)).toEqual({ endPx: 0, topPx: 0 });
  });

  test("shouldAutoStampLiveModelResponse stamps fast/steered replies but ignores route load and scroll-up history", () => {
    const t0 = 1_700_000_000_000;
    // Fast connector reply right after send (isGenerating already false) -> stamp!
    expect(
      shouldAutoStampLiveModelResponse({
        isLastModelResponse: true,
        isGenerating: false,
        hasRecentSendOrReply: true,
        pairedUserRecentlyStamped: false,
        now: t0 + 5000,
        routeLoadedAt: t0,
        hasExistingStamp: false,
      }),
    ).toBe(true);

    // Paired user prompt was just stamped (e.g. steer turn) -> stamp!
    expect(
      shouldAutoStampLiveModelResponse({
        isLastModelResponse: true,
        isGenerating: false,
        hasRecentSendOrReply: false,
        pairedUserRecentlyStamped: true,
        now: t0 + 5000,
        routeLoadedAt: t0,
        hasExistingStamp: false,
      }),
    ).toBe(true);

    // Within route-load grace window -> do not stamp historical replies
    expect(
      shouldAutoStampLiveModelResponse({
        isLastModelResponse: true,
        isGenerating: true,
        hasRecentSendOrReply: true,
        pairedUserRecentlyStamped: true,
        now: t0 + 1000,
        routeLoadedAt: t0,
        hasExistingStamp: false,
      }),
    ).toBe(false);

    // Scrolled-up historical model-response (not last) -> do not stamp
    expect(
      shouldAutoStampLiveModelResponse({
        isLastModelResponse: false,
        isGenerating: true,
        hasRecentSendOrReply: true,
        pairedUserRecentlyStamped: true,
        now: t0 + 5000,
        routeLoadedAt: t0,
        hasExistingStamp: false,
      }),
    ).toBe(false);

    // Explicit post-load user send bypasses the 2.5s route grace period safely
    expect(
      shouldAutoStampLiveModelResponse({
        isLastModelResponse: true,
        isGenerating: false,
        hasRecentSendOrReply: true,
        pairedUserRecentlyStamped: true,
        now: t0 + 800,
        routeLoadedAt: t0,
        hasExistingStamp: false,
        hasPostLoadSend: true,
      }),
    ).toBe(true);
    expect(
      shouldAutoStampLiveUserQuery({
        isLastUserQuery: true,
        isGenerating: false,
        now: t0 + 800,
        routeLoadedAt: t0,
        hasExistingStamp: false,
        hasPostLoadSend: true,
      }),
    ).toBe(true);
  });

  test("new-chat __new__ bucket, model fallback keys, and conversation adoption prevent mid-stream chat-switch loss", () => {
    const newUserKey = buildUserFallbackKey(null, "检查项目", 0);
    expect(newUserKey).toStartWith(`${NEW_CONV_BUCKET}:u:`);
    expect(newUserKey).not.toStartWith("null:");

    const m0 = buildModelFallbackKey({
      conversationId: "chat-abc",
      pairedUserFallbackKey: "chat-abc:u:12345",
      subModelIndex: 0,
    });
    const m1 = buildModelFallbackKey({
      conversationId: "chat-abc",
      pairedUserFallbackKey: "chat-abc:u:12345",
      subModelIndex: 1,
    });
    expect(m0).toBe("chat-abc:u:12345:m");
    expect(m1).toBe("chat-abc:u:12345:m#1");

    const standalone = buildModelFallbackKey({
      conversationId: null,
      modelText: "Thinking it through...",
      occurrence: 0,
    });
    expect(standalone).toStartWith(`${NEW_CONV_BUCKET}:m:`);

    expect(isSameOrAdoptedConversation(null, null)).toBe(true);
    expect(isSameOrAdoptedConversation(null, "c_abc123")).toBe(true);
    expect(isSameOrAdoptedConversation("c_abc123", "c_abc123")).toBe(true);
    expect(isSameOrAdoptedConversation("c_abc123", "c_other")).toBe(false);
    expect(isSameOrAdoptedConversation("c_abc123", null)).toBe(false);
  });

  test("normalizeTurnOrResponseHex unifies bare .conversation-container hex and r_ message-content IDs", () => {
    expect(normalizeTurnOrResponseHex("eb13b992a05c9c6f")).toBe("eb13b992a05c9c6f");
    expect(normalizeTurnOrResponseHex("r_eb13b992a05c9c6f")).toBe("eb13b992a05c9c6f");
    expect(normalizeTurnOrResponseHex("message-content-id-r_eb13b992a05c9c6f")).toBe("eb13b992a05c9c6f");
    expect(normalizeTurnOrResponseHex("model-response-message-contentr_eb13b992a05c9c6f")).toBe("eb13b992a05c9c6f");
    expect(normalizeTurnOrResponseHex("model-response-message-content-r_EB13B992A05C9C6F")).toBe("eb13b992a05c9c6f");
    expect(normalizeTurnOrResponseHex("user-query-content-0")).toBeNull();
    expect(normalizeTurnOrResponseHex("cdk-overlay-0")).toBeNull();
    expect(normalizePromptTextForHash("  @Webcodex \n\n  检查时间戳  ")).toBe("@Webcodex 检查时间戳");
  });

  test("resolveConsistentFallbackFromStamps rescues virtualized duplicate #occ shifts and /app __new__ early switches", () => {
    const dec11 = Date.UTC(2026, 11, 11, 10, 0);
    const dec12Turn1 = Date.UTC(2026, 11, 12, 14, 0);
    const dec12Turn2 = Date.UTC(2026, 11, 12, 14, 15);
    const base = buildUserFallbackKey("chat-v", "观察结果:还是无响应!", 0)!;
    const occ2 = buildUserFallbackKey("chat-v", "观察结果:还是无响应!", 2)!;

    // Earlier two occurrences scrolled out of infinite-scroller -> DOM reports occ=0 (dec11), but prevTimestamp is dec12Turn1
    const rescued = resolveConsistentFallbackFromStamps({
      stamps: { [base]: dec11, [occ2]: dec12Turn2 },
      primaryKeys: [base],
      baseKeys: [base],
      prevTimestamp: dec12Turn1,
      nextTimestamp: dec12Turn2 + 3000,
      now: dec12Turn2 + 5000,
    });
    expect(rescued).toEqual({
      timestamp: dec12Turn2,
      matchedKey: occ2,
      fromNewBucket: false,
    });

    // User left /app before URL assignment -> __new__ key rescued when opening newly created chat-new
    const newKey = buildUserFallbackKey(null, "新对话首条消息", 0)!;
    const chatKey = buildUserFallbackKey("chat-new", "新对话首条消息", 0)!;
    const adopted = resolveConsistentFallbackFromStamps({
      stamps: { [newKey]: dec12Turn2 },
      primaryKeys: [chatKey],
      baseKeys: [chatKey],
      newChatAltKeys: [newKey],
      prevTimestamp: undefined,
      nextTimestamp: undefined,
      now: dec12Turn2 + 10_000,
    });
    expect(adopted).toEqual({
      timestamp: dec12Turn2,
      matchedKey: newKey,
      fromNewBucket: true,
    });
  });

  test("elementHasUserPromptContent rejects empty synthetic subagent user-query shells while keeping mentions and real attachments", () => {
    // Exact Gemini empty subagent wakeup DOM: has `enable-inline-at-mention-chips` class and empty `.file-preview-container`
    const emptySubagentTurn = {
      querySelector: () => null,
      querySelectorAll: (sel: string) =>
        sel.includes(".file-preview-container") ? [{ children: { length: 0 } }] : [],
    };
    expect(elementHasUserPromptContent(emptySubagentTurn, "")).toBe(false);

    // Real uploaded file inside `.file-preview-container` with no text
    const fileOnlyTurn = {
      querySelector: () => null,
      querySelectorAll: (sel: string) =>
        sel.includes(".file-preview-container") ? [{ children: { length: 1 } }] : [],
    };
    expect(elementHasUserPromptContent(fileOnlyTurn, "")).toBe(true);

    // `@mention` chip-only prompt (`data-at-mention-chip` / `.query-mention-chip`)
    const mentionOnlyTurn = {
      querySelector: (sel: string) => (sel.includes("[data-at-mention-chip]") ? {} : null),
      querySelectorAll: () => [],
    };
    expect(elementHasUserPromptContent(mentionOnlyTurn, "")).toBe(true);

    // Text prompt
    expect(elementHasUserPromptContent(emptySubagentTurn, "检查文件列表")).toBe(true);
  });

  test("resolveUserStoredTimestamp heals late-stamped user prompts recorded >5s after their paired reply", () => {
    const replyAt = Date.UTC(2026, 11, 13, 5, 0, 34);
    const lateUserAt = Date.UTC(2026, 11, 13, 5, 6, 55);
    expect(
      resolveUserStoredTimestamp({
        stored: lateUserAt,
        isFallback: false,
        inMessageList: true,
        prevTimestamp: undefined,
        nextTimestamp: replyAt + 9 * 60_000,
        pairedModelTimestamp: replyAt,
      }),
    ).toEqual({ timestamp: replyAt - 1000, corrupted: true });
  });

  test("shouldClearInflightOnExistingStamp keeps fresh inflight timestamps when relabel runs before the new turn mounts", () => {
    const prevTurnAt = Date.UTC(2026, 11, 13, 20, 59, 0);
    const newSendAt = Date.UTC(2026, 11, 13, 21, 1, 0);
    // Older turn's existing stamp must NOT clear a freshly recorded inflight timestamp.
    expect(shouldClearInflightOnExistingStamp(prevTurnAt, newSendAt)).toBe(false);
    expect(shouldClearInflightOnExistingStamp(undefined, newSendAt)).toBe(false);
    // Once the new turn itself is stamped (at or near newSendAt), clearing inflight is safe.
    expect(shouldClearInflightOnExistingStamp(newSendAt, newSendAt)).toBe(true);
    expect(shouldClearInflightOnExistingStamp(newSendAt + 2000, newSendAt)).toBe(true);
    expect(shouldClearInflightOnExistingStamp(newSendAt - 5000, newSendAt)).toBe(true);
  });

  test("shouldAutoStampLiveUserQuery stamps a newly appended bottom prompt after settle even before isGenerating flips", () => {
    const t0 = Date.UTC(2026, 11, 13, 21, 0, 0);
    // Still inside initial route settle grace -> must NOT stamp historical messages
    expect(
      shouldAutoStampLiveUserQuery({
        isLastUserQuery: true,
        isGenerating: false,
        now: t0 + 800,
        routeLoadedAt: t0,
        hasExistingStamp: false,
        hasPostLoadSend: false,
        isAppendedBottomUser: true,
      }),
    ).toBe(false);
    // After route settled, a newly appended bottom user-query MUST stamp even if onSend/isGenerating missed
    expect(
      shouldAutoStampLiveUserQuery({
        isLastUserQuery: true,
        isGenerating: false,
        now: t0 + 5000,
        routeLoadedAt: t0,
        hasExistingStamp: false,
        hasPostLoadSend: false,
        isAppendedBottomUser: true,
      }),
    ).toBe(true);
  });

  test("persistFallbackTimestamp allocates next #occ slot when base fallback key belongs to an older repeated prompt", () => {
    const oldTurnAt = Date.UTC(2026, 11, 13, 20, 50, 0);
    const prevReplyAt = Date.UTC(2026, 11, 13, 20, 59, 0);
    const repeatedSendAt = Date.UTC(2026, 11, 13, 21, 0, 10);
    const base = buildUserFallbackKey("chat-repeat", "仔细检查,是否存在类似的问题? 一并修正", 0)!;
    const stamps: Record<string, number> = { [base]: oldTurnAt };

    const dirty = persistFallbackTimestamp(stamps, [base], [base], repeatedSendAt);
    expect(dirty).toBe(true);
    expect(stamps[base]).toBe(oldTurnAt);
    expect(stamps[`${base}#1`]).toBe(repeatedSendAt);

    const resolved = resolveConsistentFallbackFromStamps({
      stamps,
      primaryKeys: [base],
      baseKeys: [base],
      prevTimestamp: prevReplyAt,
      nextTimestamp: undefined,
      now: repeatedSendAt + 2000,
    });
    expect(resolved).toEqual({
      timestamp: repeatedSendAt,
      matchedKey: `${base}#1`,
      fromNewBucket: false,
    });
  });

  test("isStableDomId rejects React 19 useId and Base UI / Radix / Spark framework DOM IDs", () => {
    expect(isStableDomId("base-ui-_r_1a_")).toBe(false);
    expect(isStableDomId("base-ui-_r_123_")).toBe(false);
    expect(isStableDomId("_r_12a_")).toBe(false);
    expect(isStableDomId(":r1a:")).toBe(false);
    expect(isStableDomId("radix-_r_123_")).toBe(false);
    expect(isStableDomId("floating-ui-123")).toBe(false);
    expect(isStableDomId("react-aria-1234")).toBe(false);
    expect(isStableDomId("spark-thinking-0")).toBe(false);
    expect(isStableDomId("collapsible-panel-1")).toBe(false);
    expect(isStableDomId("chat-turn-001")).toBe(false);
    expect(isStableDomId("r_eb13b992a05c9c6f")).toBe(true);
    expect(isStableDomId("eb13b992a05c9c6f")).toBe(true);
    expect(isStableDomId("550e8400-e29b-41d4-a716-446655440000")).toBe(true);
  });

  test("resolveModelStoredTimestamp detects day-old poisoned model stamps and self-heals from paired user prompt", () => {
    const dec16Stale = Date.UTC(2026, 11, 16, 12, 39, 0);
    const dec17User = Date.UTC(2026, 11, 17, 14, 6, 0);
    const dec17Next = Date.UTC(2026, 11, 17, 14, 7, 0);

    // Poisoned stable key from Dec 16 after a Dec 17 paired user prompt -> self-heal to user + 1s
    expect(
      resolveModelStoredTimestamp({
        stored: dec16Stale,
        isFallback: false,
        inMessageList: true,
        prevTimestamp: dec17User,
        nextTimestamp: dec17Next,
        ownerUserTimestamp: dec17User,
        allowHealFromOwner: true,
      }),
    ).toEqual({ timestamp: dec17User + 1000, corrupted: true });

    // Secondary reply in the same turn should drop corrupted stamp rather than backfilling user + 1s
    expect(
      resolveModelStoredTimestamp({
        stored: dec16Stale,
        isFallback: false,
        inMessageList: true,
        prevTimestamp: dec17User,
        nextTimestamp: dec17Next,
        ownerUserTimestamp: dec17User,
        allowHealFromOwner: false,
      }),
    ).toEqual({ timestamp: undefined, corrupted: true });

    // Legitimate historical reply from Dec 16 followed by a Dec 17 turn (with Dec 16 owner user) stays intact
    expect(
      resolveModelStoredTimestamp({
        stored: dec16Stale,
        isFallback: false,
        inMessageList: true,
        prevTimestamp: dec16Stale - 2000,
        nextTimestamp: dec17Next,
        ownerUserTimestamp: dec16Stale - 1000,
        allowHealFromOwner: true,
      }),
    ).toEqual({ timestamp: dec16Stale, corrupted: false });
  });

  test("v0.2.263: rejects 18:42 repeated-prompt hash collision against 20:40 paired streaming reply even when prevTimestamp (18:41) is defined", () => {
    const t1841 = new Date(2026, 11, 27, 18, 41, 0, 0).getTime();
    const t1842 = new Date(2026, 11, 27, 18, 42, 0, 0).getTime();
    const t2040User = new Date(2026, 11, 27, 20, 40, 2, 0).getTime();
    const t2040Reply = new Date(2026, 11, 27, 20, 40, 4, 0).getTime();

    const prompt = "任务:\n在mini上,继续挖掘:\nZen侧边栏 与Arc侧边栏 的差别!";
    const baseKey = buildUserFallbackKey("conv-zen-arc", normalizePromptTextForHash(prompt), 0)!;

    // 1. Virtualized chat scrolled Turn 1 (18:42) out of DOM; baseKey has 18:42 and baseKey#1 has 20:40:02.
    // With pairedModelTimestamp = 20:40:04 and prevTimestamp = 18:41, must skip 18:42 and pick 20:40:02!
    const matched = resolveConsistentFallbackFromStamps({
      stamps: { [baseKey]: t1842, [`${baseKey}#1`]: t2040User },
      primaryKeys: [baseKey],
      baseKeys: [baseKey],
      prevTimestamp: t1841,
      nextTimestamp: t2040Reply,
      pairedModelTimestamp: t2040Reply,
      now: t2040Reply + 8 * 60_000,
    });
    expect(matched?.timestamp).toBe(t2040User);

    // 2. When only 18:42 exists in stamps, resolveConsistentFallbackFromStamps returns null (never steals 18:42!)
    const noSteal = resolveConsistentFallbackFromStamps({
      stamps: { [baseKey]: t1842 },
      primaryKeys: [baseKey],
      baseKeys: [baseKey],
      prevTimestamp: t1841,
      nextTimestamp: t2040Reply,
      pairedModelTimestamp: t2040Reply,
      now: t2040Reply + 8 * 60_000,
    });
    expect(noSteal).toBeNull();

    // 3. Previously poisoned fallback OR stable key at 18:42 with prevTimestamp = 18:41 and pairedModelTimestamp = 20:40
    // immediately self-heals to 20:40:03 (pairedModelTimestamp - 1000)!
    expect(
      resolveUserStoredTimestamp({
        stored: t1842,
        isFallback: true,
        inMessageList: true,
        prevTimestamp: t1841,
        nextTimestamp: t2040Reply,
        pairedModelTimestamp: t2040Reply,
      }),
    ).toEqual({ timestamp: t2040Reply - 1000, corrupted: true });

    expect(
      resolveUserStoredTimestamp({
        stored: t1842,
        isFallback: false,
        inMessageList: true,
        prevTimestamp: t1841,
        nextTimestamp: t2040Reply,
        pairedModelTimestamp: t2040Reply,
      }),
    ).toEqual({ timestamp: t2040Reply - 1000, corrupted: true });
  });

  test("aligns Legacy Angular centered <spark-thinking-steps> even when full-width .markdown starts at host left", () => {
    const host = {
      querySelectorAll(sel: string) {
        if (sel.includes("spark-thinking-steps")) {
          return [{ getBoundingClientRect: () => ({ left: 531, width: 708, height: 28 }) }];
        }
        if (sel.includes(".markdown")) {
          return [{ getBoundingClientRect: () => ({ left: 300, width: 1169, height: 24 }) }];
        }
        return [];
      },
    };
    const start = resolveModelTimestampStart(host, 300, {
      modelText: ".markdown",
      thoughts: "model-thoughts",
    });
    expect(start).toBe(231);
  });

  test("aligns centered structured-thinking-card / spark-thinking-steps even when a 0px screen-reader wrapper precedes it", () => {
    const srTextNode: any = {
      nodeType: 3,
      nodeValue: "Gemini said",
      parentElement: {
        closest: () => null,
        parentElement: null,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 1, height: 1 }),
      },
    };
    const host: any = {
      ownerDocument: {
        createTreeWalker: () => {
          let step = 0;
          return {
            nextNode: () => (step++ === 0 ? srTextNode : null),
          };
        },
        createRange: () => ({
          setStart() {},
          setEnd() {},
          getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 15, width: 8, height: 15 }),
        }),
      },
      querySelectorAll(sel: string) {
        if (sel.includes("structured-thinking-card")) {
          return [{ getBoundingClientRect: () => ({ left: 333, width: 708, height: 28 }) }];
        }
        return [];
      },
    };
    const start = resolveModelTimestampStart(host, 0, {
      modelText: ".markdown",
      thoughts: "model-thoughts",
    });
    expect(start).toBe(333);
  });

  test("aligns Finished thinking header at 0px drift when aria-hidden label lives inside Neon Island structured-thinking-card-toggle and collapsed +36px step list has height 0 with overflow hidden", () => {
    const origGetCS = (globalThis as any).getComputedStyle;
    try {
      const cardToggle: any = {
        getBoundingClientRect: () => ({ left: 633, top: 80, bottom: 112, width: 708, height: 32 }),
      };
      const finishedSpan: any = {
        parentElement: cardToggle,
        closest: (sel: string) => {
          if (sel.includes("aria-hidden")) return finishedSpan;
          if (sel.includes("structured-thinking-card-toggle") || sel.includes("structured-thinking-card")) return cardToggle;
          return null;
        },
        getBoundingClientRect: () => ({ left: 633, top: 86, bottom: 106, width: 128, height: 20 }),
      };
      const collapsedContainer: any = {
        parentElement: null,
        __collapsed: true,
        getBoundingClientRect: () => ({ left: 633, top: 112, bottom: 112, width: 708, height: 0 }),
      };
      const stepSpan: any = {
        parentElement: collapsedContainer,
        closest: () => null,
        getBoundingClientRect: () => ({ left: 669, top: 112, bottom: 132, width: 320, height: 20 }),
      };
      (globalThis as any).getComputedStyle = (el: any) => ({
        display: "block",
        visibility: "visible",
        opacity: "1",
        fontFamily: "Google Sans",
        clip: "auto",
        clipPath: "none",
        overflow: el?.__collapsed ? "hidden" : "visible",
        overflowX: el?.__collapsed ? "hidden" : "visible",
        overflowY: el?.__collapsed ? "hidden" : "visible",
        maxHeight: el?.__collapsed ? "0px" : "none",
        paddingLeft: "0px",
      });

      const nodes = [
        { nodeValue: "Finished thinking", parentElement: finishedSpan },
        { nodeValue: "Step 1: Inspecting subagent alignment", parentElement: stepSpan },
      ];
      let idx = 0;
      let active: any = null;
      const host: any = {
        ownerDocument: {
          createTreeWalker: () => ({
            nextNode: () => (idx < nodes.length ? nodes[idx++] : null),
          }),
          createRange: () => ({
            setStart(n: any) {
              active = n;
            },
            setEnd() {},
            getBoundingClientRect: () =>
              active === nodes[0]
                ? { left: 633, right: 643, top: 86, bottom: 106, width: 10, height: 20 }
                : { left: 669, right: 679, top: 112, bottom: 132, width: 10, height: 20 },
          }),
        },
        querySelectorAll: (sel: string) =>
          sel.includes("structured-thinking-card") ? [cardToggle] : [],
      };

      expect(
        resolveModelTimestampStart(host, 300, {
          modelText: ".markdown",
          thoughts: "model-thoughts",
        }),
      ).toBe(333);

      // Even if only the collapsed +36px step node were present in DOM, it is ignored and falls back to cardToggle (333, NOT 369).
      const collapsedOnlyNodes = [{ nodeValue: "Step 1: Inspecting subagent alignment", parentElement: stepSpan }];
      let idx2 = 0;
      const hostCollapsedOnly: any = {
        ...host,
        ownerDocument: {
          createTreeWalker: () => ({
            nextNode: () => (idx2 < collapsedOnlyNodes.length ? collapsedOnlyNodes[idx2++] : null),
          }),
          createRange: () => ({
            setStart() {},
            setEnd() {},
            getBoundingClientRect: () => ({ left: 669, right: 679, top: 112, bottom: 132, width: 10, height: 20 }),
          }),
        },
      };
      expect(
        resolveModelTimestampStart(hostCollapsedOnly, 300, {
          modelText: ".markdown",
          thoughts: "model-thoughts",
        }),
      ).toBe(333);
    } finally {
      (globalThis as any).getComputedStyle = origGetCS;
    }
  });

  test("snaps pure-StyleX thinking-dots-animation, subagents-status-row leading checkmark, and code-block / table first child back to outer column edge", () => {
    // 1. Subagent status row ("All subagents completed" preceded by leading checkmark SVG at left=333, text at left=361)
    const checkSvg = {
      getBoundingClientRect: () => ({ left: 333, right: 353, top: 40, bottom: 60, width: 20, height: 20 }),
    };
    const subagentRow = {
      querySelectorAll: () => [checkSvg],
      getBoundingClientRect: () => ({ left: 333, top: 36, bottom: 64, width: 708, height: 28 }),
    };
    const subagentTextParent = {
      closest: (sel: string) => (sel.includes("subagents-status-row") ? subagentRow : null),
      getBoundingClientRect: () => ({ left: 361, top: 40, bottom: 60, width: 180, height: 20 }),
    };
    let idx = 0;
    const subNodes = [{ nodeValue: "All subagents completed", parentElement: subagentTextParent }];
    const subHost: any = {
      querySelectorAll: (sel: string) => (sel.includes("subagents-status-row") ? [subagentRow] : []),
      ownerDocument: {
        createTreeWalker: () => ({ nextNode: () => (idx < subNodes.length ? subNodes[idx++] : null) }),
        createRange: () => ({
          setStart() {},
          setEnd() {},
          getBoundingClientRect: () => ({ left: 361, right: 371, top: 40, bottom: 60, width: 10, height: 20 }),
        }),
      },
    };
    expect(resolveModelTimestampStart(subHost, 0, { modelText: ".markdown", thoughts: "model-thoughts" })).toBe(333);

    // 2. First-child code-block with internal 20px padding/gutter snaps from 353 back to 333
    const codeBlock = {
      getBoundingClientRect: () => ({ left: 333, top: 40, bottom: 120, width: 708, height: 80 }),
    };
    const codeSpan = {
      closest: (sel: string) => (sel.includes("code-block") ? codeBlock : null),
      getBoundingClientRect: () => ({ left: 353, top: 52, bottom: 70, width: 120, height: 18 }),
    };
    let idxCode = 0;
    const codeNodes = [{ nodeValue: "const x = 1;", parentElement: codeSpan }];
    const codeHost: any = {
      querySelectorAll: () => [],
      ownerDocument: {
        createTreeWalker: () => ({ nextNode: () => (idxCode < codeNodes.length ? codeNodes[idxCode++] : null) }),
        createRange: () => ({
          setStart() {},
          setEnd() {},
          getBoundingClientRect: () => ({ left: 353, right: 361, top: 52, bottom: 70, width: 8, height: 18 }),
        }),
      },
    };
    expect(resolveModelTimestampStart(codeHost, 0, { modelText: ".markdown", thoughts: "model-thoughts" })).toBe(333);
  });

  test("snaps padded .attachment-container.action-card, nested <pre> inside card, and Neon Island vega-consent-bubble back to outer column edge while skipping unpadded full-width shells", () => {
    // 1. Exact Angular turn 9000e33c0b8670bd geometry before <spark-thinking-steps> mounts:
    // host boxLeft=300, width=1035; .action-card left=463.5 (relLeft=163.5), width=708; inner padded text "Webcodex" at left=483.5 (+20px)
    const actionCard: any = {
      parentElement: null,
      matches: (sel: string) => sel.includes(".action-card") || sel.includes(".attachment-container"),
      getBoundingClientRect: () => ({ left: 463.5, top: 90, bottom: 628, width: 708, height: 538 }),
    };
    const cardTitleSpan: any = {
      parentElement: actionCard,
      closest: (sel: string) =>
        sel.includes(".action-card") || sel.includes(".attachment-container") ? actionCard : null,
      getBoundingClientRect: () => ({ left: 483.5, top: 110, bottom: 132, width: 88, height: 22 }),
    };
    let idx1 = 0;
    const cardNodes = [{ nodeValue: "Webcodex", parentElement: cardTitleSpan }];
    const angularCardHost: any = {
      getBoundingClientRect: () => ({ left: 300, width: 1035, height: 664 }),
      querySelectorAll: () => [],
      ownerDocument: {
        createTreeWalker: () => ({ nextNode: () => (idx1 < cardNodes.length ? cardNodes[idx1++] : null) }),
        createRange: () => ({
          setStart() {},
          setEnd() {},
          getBoundingClientRect: () => ({ left: 483.5, right: 498, top: 110, bottom: 132, width: 14.5, height: 22 }),
        }),
      },
    };
    expect(resolveModelTimestampStart(angularCardHost, 300, { modelText: ".markdown", thoughts: "model-thoughts" })).toBe(164);

    // 2. Nested <pre> (left=483.5) inside .action-card (left=463.5) walks up both blocks to 164px (never stopping at 184px)
    const nestedPre: any = {
      parentElement: {
        closest: (sel: string) => (sel.includes(".action-card") ? actionCard : null),
      },
      matches: (sel: string) => sel.includes("pre"),
      getBoundingClientRect: () => ({ left: 483.5, top: 140, bottom: 220, width: 668, height: 80 }),
    };
    const nestedCodeTextParent: any = {
      parentElement: nestedPre,
      closest: (sel: string) => (sel.includes("pre") ? nestedPre : null),
      getBoundingClientRect: () => ({ left: 503.5, top: 152, bottom: 172, width: 160, height: 20 }),
    };
    let idx2 = 0;
    const nestedNodes = [{ nodeValue: "bun test", parentElement: nestedCodeTextParent }];
    const nestedHost: any = {
      ...angularCardHost,
      ownerDocument: {
        createTreeWalker: () => ({ nextNode: () => (idx2 < nestedNodes.length ? nestedNodes[idx2++] : null) }),
        createRange: () => ({
          setStart() {},
          setEnd() {},
          getBoundingClientRect: () => ({ left: 503.5, right: 512, top: 152, bottom: 172, width: 8.5, height: 20 }),
        }),
      },
    };
    expect(resolveModelTimestampStart(nestedHost, 300, { modelText: ".markdown", thoughts: "model-thoughts" })).toBe(164);

    // 3. Neon Island [data-testid="vega-consent-bubble"] flush with 708px host (boxLeft=464, text at 484) snaps to 0px (not 20px)
    const islandCard: any = {
      parentElement: null,
      matches: (sel: string) => sel.includes("vega-consent-bubble"),
      getBoundingClientRect: () => ({ left: 464, top: 40, bottom: 240, width: 708, height: 200 }),
    };
    const islandTextParent: any = {
      parentElement: islandCard,
      closest: (sel: string) => (sel.includes("vega-consent-bubble") ? islandCard : null),
      getBoundingClientRect: () => ({ left: 484, top: 60, bottom: 82, width: 200, height: 22 }),
    };
    let idx3 = 0;
    const islandNodes = [{ nodeValue: "Allow Webcodex?", parentElement: islandTextParent }];
    const islandHost: any = {
      getBoundingClientRect: () => ({ left: 464, width: 708, height: 240 }),
      querySelectorAll: () => [],
      ownerDocument: {
        createTreeWalker: () => ({ nextNode: () => (idx3 < islandNodes.length ? islandNodes[idx3++] : null) }),
        createRange: () => ({
          setStart() {},
          setEnd() {},
          getBoundingClientRect: () => ({ left: 484, right: 494, top: 60, bottom: 82, width: 10, height: 22 }),
        }),
      },
    };
    expect(resolveModelTimestampStart(islandHost, 464, { modelText: ".markdown", thoughts: "model-thoughts" })).toBe(0);

    // 4. Unpadded full-width centering shell <response-element> (left=0, width=760, paddingLeft=0) on narrow window never over-snaps 26px centered prose to 0px
    const fullWidthShell: any = {
      parentElement: null,
      matches: () => false, // matched only via `:is(.markdown) > *`, not an explicit padded card
      getBoundingClientRect: () => ({ left: 0, top: 40, bottom: 100, width: 760, height: 60 }),
    };
    const narrowParagraph: any = {
      parentElement: fullWidthShell,
      closest: (sel: string) => (sel.includes(".markdown") ? fullWidthShell : null),
      getBoundingClientRect: () => ({ left: 26, top: 40, bottom: 64, width: 708, height: 24 }),
    };
    let idx4 = 0;
    const narrowNodes = [{ nodeValue: "Centered prose", parentElement: narrowParagraph }];
    const narrowHost: any = {
      getBoundingClientRect: () => ({ left: 0, width: 760, height: 100 }),
      querySelectorAll: () => [],
      ownerDocument: {
        createTreeWalker: () => ({ nextNode: () => (idx4 < narrowNodes.length ? narrowNodes[idx4++] : null) }),
        createRange: () => ({
          setStart() {},
          setEnd() {},
          getBoundingClientRect: () => ({ left: 26, right: 36, top: 40, bottom: 64, width: 10, height: 24 }),
        }),
      },
    };
    const origGetCS = globalThis.getComputedStyle;
    (globalThis as any).getComputedStyle = () => ({ paddingLeft: "0px", borderLeftWidth: "0px", fontFamily: "Google Sans" });
    try {
      expect(resolveModelTimestampStart(narrowHost, 0, { modelText: ".markdown", thoughts: "model-thoughts" })).toBe(26);
    } finally {
      (globalThis as any).getComputedStyle = origGetCS;
    }
  });
});
