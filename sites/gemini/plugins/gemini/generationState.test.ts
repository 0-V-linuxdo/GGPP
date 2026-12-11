import { describe, expect, it } from "bun:test";
import {
  evaluateAwayCompletion,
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
});
