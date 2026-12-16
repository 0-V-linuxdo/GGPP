import { describe, expect, test } from "bun:test";
import { isNearScrollBottom, preserveBottomPin } from "./scrollPin";

describe("scrollPin", () => {
  test("isNearScrollBottom detects bottom-pinned scrollers within threshold", () => {
    expect(isNearScrollBottom({ scrollHeight: 2000, scrollTop: 1200, clientHeight: 800 })).toBe(true);
    expect(isNearScrollBottom({ scrollHeight: 2000, scrollTop: 1120, clientHeight: 800 }, 96)).toBe(true);
    expect(isNearScrollBottom({ scrollHeight: 2000, scrollTop: 900, clientHeight: 800 }, 96)).toBe(false);
    expect(isNearScrollBottom({ scrollHeight: 600, scrollTop: 0, clientHeight: 800 })).toBe(false);
  });

  test("preserveBottomPin keeps scroller pinned to bottom when DOM mutation grows scrollHeight", () => {
    const scroller = { scrollHeight: 2000, scrollTop: 1200, clientHeight: 800 };
    preserveBottomPin(scroller, () => {
      scroller.scrollHeight = 2540;
    });
    expect(scroller.scrollTop).toBe(2540);
  });

  test("preserveBottomPin does not yank viewport when user scrolled up or away from bottom", () => {
    const scroller = { scrollHeight: 2000, scrollTop: 400, clientHeight: 800 };
    preserveBottomPin(scroller, () => {
      scroller.scrollHeight = 2540;
    });
    expect(scroller.scrollTop).toBe(400);

    const pinnedButUserScrolled = { scrollHeight: 2000, scrollTop: 1200, clientHeight: 800 };
    preserveBottomPin(
      pinnedButUserScrolled,
      () => {
        pinnedButUserScrolled.scrollHeight = 2540;
      },
      { userScrolled: true },
    );
    expect(pinnedButUserScrolled.scrollTop).toBe(1200);
  });
});
