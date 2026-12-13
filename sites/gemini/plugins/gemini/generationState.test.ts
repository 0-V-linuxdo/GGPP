import { describe, expect, it } from "bun:test";
import {
  evaluateAwayCompletion,
  hasActiveThinkingOrToolCall,
  rowShowsNativeSpinner,
  textIndicatesActiveThinking,
  textIndicatesSubagentsRunning,
  type AwayEntry,
} from "./generationState";

function makeEntry(overrides: Partial<AwayEntry> = {}): AwayEntry {
  return {
    title: "GG++",
    leftAt: 1000,
    lastData: 0,
    endedAt: 0,
    sawNativeSpinner: false,
    spinnerClearedAt: 0,
    ...overrides,
  };
}

describe("generationState", () => {
  it("recognizes English and Chinese subagent running labels", () => {
    expect(textIndicatesSubagentsRunning("2 subagents running")).toBe(true);
    expect(textIndicatesSubagentsRunning("1 subagent running")).toBe(true);
    expect(textIndicatesSubagentsRunning("subagents running")).toBe(true);
    expect(textIndicatesSubagentsRunning("2 个子代理正在运行")).toBe(true);
    expect(textIndicatesSubagentsRunning("Thinking it through...")).toBe(false);
    expect(textIndicatesSubagentsRunning("")).toBe(false);
  });

  it("recognizes active thinking headers during tool calls and rejects finished summaries", () => {
    expect(textIndicatesActiveThinking("Thinking...")).toBe(true);
    expect(textIndicatesActiveThinking("Thinking it through...")).toBe(true);
    expect(textIndicatesActiveThinking("Thinking about the repository…")).toBe(true);
    expect(textIndicatesActiveThinking("正在思考...")).toBe(true);
    expect(textIndicatesActiveThinking("思考中…")).toBe(true);
    expect(textIndicatesActiveThinking("Show thinking")).toBe(false);
    expect(textIndicatesActiveThinking("Identified redundant code and obsolete file references after cleanup.")).toBe(false);
    expect(textIndicatesActiveThinking("分析 Steer 消息中缺失时间戳的原因")).toBe(false);

    const activeBtn = { childElementCount: 0, textContent: "Thinking it through..." };
    const activeResp = {
      querySelector: () => null,
      querySelectorAll: (sel: string) => (sel.includes("thought-header") ? [activeBtn] : []),
    };
    const activeRoot = {
      querySelectorAll: (sel: string) => (sel === "model-response" ? [activeResp] : []),
    };
    expect(hasActiveThinkingOrToolCall(activeRoot as unknown as ParentNode)).toBe(true);

    // Once message-actions footer mounts, the response is finished even if old text remains
    const finishedResp = {
      querySelector: (sel: string) => (sel === "message-actions" ? {} : null),
      querySelectorAll: () => [activeBtn],
    };
    const finishedRoot = {
      querySelectorAll: () => [finishedResp],
    };
    expect(hasActiveThinkingOrToolCall(finishedRoot as unknown as ParentNode)).toBe(false);
  });

  it("never emits completion while the background chat row is still spinning", () => {
    const entry = makeEntry({ leftAt: 1000 });
    const d1 = evaluateAwayCompletion({
      entry,
      now: 12000,
      inFlight: false,
      rowHasNativeSpinner: true,
      lastAnyData: 0,
      lastAnyStart: 0,
    });
    expect(d1).toBe("wait");
    expect(entry.sawNativeSpinner).toBe(true);

    // Spinner stops at t=15000 -> waits for settle before emitting
    const d2 = evaluateAwayCompletion({
      entry,
      now: 15000,
      inFlight: false,
      rowHasNativeSpinner: false,
      lastAnyData: 0,
      lastAnyStart: 0,
    });
    expect(d2).toBe("wait");

    const d3 = evaluateAwayCompletion({
      entry,
      now: 16600,
      inFlight: false,
      rowHasNativeSpinner: false,
      lastAnyData: 0,
      lastAnyStart: 0,
    });
    expect(d3).toBe("emit");
  });

  it("does not falsely emit on quiet timeout when no chunks or spinner were ever observed", () => {
    const entry = makeEntry({ leftAt: 1000 });
    const d = evaluateAwayCompletion({
      entry,
      now: 10000,
      inFlight: false,
      rowHasNativeSpinner: false,
      lastAnyData: 0,
      lastAnyStart: 0,
    });
    expect(d).toBe("wait");
  });

  it("emits when real network stream chunks were observed and then settled", () => {
    const entry = makeEntry({ leftAt: 1000, lastData: 4000 });
    const d = evaluateAwayCompletion({
      entry,
      now: 9500,
      inFlight: false,
      rowHasNativeSpinner: false,
      lastAnyData: 4000,
      lastAnyStart: 0,
    });
    expect(d).toBe("emit");
  });

  it("emits when network stream explicitly ended and settled", () => {
    const entry = makeEntry({ leftAt: 1000, endedAt: 5000 });
    const d = evaluateAwayCompletion({
      entry,
      now: 8500,
      inFlight: false,
      rowHasNativeSpinner: false,
      lastAnyData: 5000,
      lastAnyStart: 1000,
    });
    expect(d).toBe("emit");
  });

  it("rowShowsNativeSpinner ignores flag/unread icons and hidden spinners", () => {
    const flagSvg = {
      closest: () => null,
      getAttribute: (name: string) => (name === "data-mat-icon-name" ? "flag" : null),
    };
    const unreadEl = {
      closest: () => null,
      getAttribute: (name: string) => (name === "aria-label" ? "Unread reply" : null),
    };
    const spinnerEl = {
      closest: () => null,
      getAttribute: (name: string) => (name === "data-mat-icon-name" ? "progress_activity" : null),
    };
    const makeRow = (els: unknown[]) => ({ querySelectorAll: () => els }) as unknown as ParentNode;
    expect(rowShowsNativeSpinner(makeRow([flagSvg]))).toBe(false);
    expect(rowShowsNativeSpinner(makeRow([unreadEl]))).toBe(false);
    expect(rowShowsNativeSpinner(makeRow([spinnerEl]))).toBe(true);
  });
});
