import { describe, expect, test } from "bun:test";
import { resolveModelTimestampStart, type ModelAnchorRect } from "./anchor";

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
});
