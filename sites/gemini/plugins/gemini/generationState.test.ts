import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMPLETED_SUBAGENT_MAX_WAIT_MS,
  computeSettleDelayMs,
  DEFAULT_SETTLE_MS,
  evaluateAwayCompletion,
  findSidebarRowForConversation,
  FULL_SUBAGENT_SYNTHESIS_WAIT_MS,
  hasActiveThinkingOrToolCall,
  hasCompletedSubagentsAwaitingReply,
  hasLiveSteerOrPendingContinuation,
  hasRunningSubagents,
  PRE_SUBAGENT_ROW_SETTLE_MS,
  probeAndHealStalledIslandTurn,
  readIslandChatSessionActivity,
  readIslandTurnTimestampMs,
  responseHasCompletedSubagentsBanner,
  responseHasFinalChrome,
  responseHasTerminalFollowUpChips,
  responseIsTrulyFinalized,
  responseLooksLikePreSubagentParkingReply,
  readRelayConversationState,
  resetRelayConversationStateCache,
  rowShowsGeneratingActivity,
  rowShowsNativeSpinner,
  sameConversationId,
  scopeHasCompletedSubagentsBanner,
  SUBAGENT_SETTLE_MS,
  textIndicatesActiveThinking,
  textIndicatesSubagentsCompleted,
  textIndicatesSubagentsRunning,
  THINKING_GAP_SETTLE_MS,
  type AwayEntry,
} from "./generationState";
import { readIslandElementTurnSnapshot } from "./islandTurnSource";
import { hasLiveSubagentLaunchInWireChunk, SUBAGENT_LAUNCH_WIRE_RE } from "../../netHook";

const HERE = dirname(fileURLToPath(import.meta.url));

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
  it("recognizes English and Chinese subagent running labels including partial completion", () => {
    expect(textIndicatesSubagentsRunning("1 of 2 subagents running")).toBe(true);
    expect(textIndicatesSubagentsRunning("1/2 subagents running")).toBe(true);
    expect(textIndicatesSubagentsRunning("2 subagents running")).toBe(true);
    expect(textIndicatesSubagentsRunning("3 subagents running")).toBe(true);
    expect(textIndicatesSubagentsRunning("1 subagent running")).toBe(true);
    expect(textIndicatesSubagentsRunning("subagents running")).toBe(true);
    expect(textIndicatesSubagentsRunning("10 of 20 subagents running")).toBe(true);
    expect(textIndicatesSubagentsRunning("2 个子代理正在运行")).toBe(true);
    expect(textIndicatesSubagentsRunning("1/2 个子代理正在运行")).toBe(true);
    expect(textIndicatesSubagentsRunning("2 个子代理中有 1 个正在运行")).toBe(true);
    expect(textIndicatesSubagentsRunning("子代理运行中")).toBe(true);
    expect(textIndicatesSubagentsRunning("1 个子代理运行中")).toBe(true);

    // Partial-completion status text (completed < total)
    expect(textIndicatesSubagentsRunning("1 of 3 subagents completed")).toBe(true);
    expect(textIndicatesSubagentsRunning("1/3 subagents completed")).toBe(true);
    expect(textIndicatesSubagentsRunning("2 of 3 subagents done")).toBe(true);
    expect(textIndicatesSubagentsRunning("1 of 3 subagents finished")).toBe(true);
    expect(textIndicatesSubagentsRunning("1/3 subagents")).toBe(true);
    expect(textIndicatesSubagentsRunning("0 of 3 subagents completed")).toBe(true);
    expect(textIndicatesSubagentsRunning("Completed 1 of 3 subagents")).toBe(true);
    expect(textIndicatesSubagentsRunning("3个子代理中已完成1个")).toBe(true);
    expect(textIndicatesSubagentsRunning("3 个子代理中已完成 2 个")).toBe(true);
    expect(textIndicatesSubagentsRunning("1/3 个子代理已完成")).toBe(true);
    expect(textIndicatesSubagentsRunning("已完成 1/3 个子代理")).toBe(true);

    // Negative cases: 0 running or all completed
    expect(textIndicatesSubagentsRunning("0 of 2 subagents running")).toBe(false);
    expect(textIndicatesSubagentsRunning("0/2 subagents running")).toBe(false);
    expect(textIndicatesSubagentsRunning("0 subagents running")).toBe(false);
    expect(textIndicatesSubagentsRunning("0/2 个子代理正在运行")).toBe(false);
    expect(textIndicatesSubagentsRunning("0 个子代理正在运行")).toBe(false);
    expect(textIndicatesSubagentsRunning("2 个子代理中有 0 个正在运行")).toBe(false);
    expect(textIndicatesSubagentsRunning("2 of 2 subagents completed")).toBe(false);
    expect(textIndicatesSubagentsRunning("3 of 3 subagents completed")).toBe(false);
    expect(textIndicatesSubagentsRunning("3/3 subagents completed")).toBe(false);
    expect(textIndicatesSubagentsRunning("3/3 subagents")).toBe(false);
    expect(textIndicatesSubagentsRunning("3个子代理中已完成3个")).toBe(false);
    expect(textIndicatesSubagentsRunning("3/3 个子代理已完成")).toBe(false);
    expect(textIndicatesSubagentsRunning("1 of 3 steps completed")).toBe(false);
    expect(textIndicatesSubagentsRunning("Thinking it through...")).toBe(false);
    expect(textIndicatesSubagentsRunning("")).toBe(false);
  });

  it("hasRunningSubagents detects partial subagent running in parent response before synthetic continuation turn", () => {
    const statusEl = { childElementCount: 0, textContent: "1 of 3 subagents completed" };
    const parentResp = {
      closest: () => null,
      querySelectorAll: () => [statusEl],
    };
    const syntheticActions = { childElementCount: 0, textContent: "Gemini initiated the subagent execution process." };
    const syntheticResp = {
      closest: () => null,
      querySelector: (sel: string) => (sel === "message-actions" ? {} : null),
      querySelectorAll: () => [syntheticActions],
    };

    const root = {
      querySelectorAll: (sel: string) => {
        if (sel === "model-response") return [parentResp, syntheticResp];
        return [];
      },
    } as unknown as ParentNode;

    expect(
      hasRunningSubagents(root, "model-response", {
        turnSel: ".conversation-container",
        userSel: "user-query",
        hasPromptContent: (el) => Boolean((el.textContent ?? "").trim()),
      }),
    ).toBe(true);
  });

  it("hasRunningSubagents scans backwards across earlier turns when a follow-up user message was sent while subagents still run", () => {
    const turnNStatusEl = {
      childElementCount: 0,
      textContent: "3 subagents running",
      closest: () => null,
    };
    const turnNResp = {
      closest: () => null,
      querySelector: (sel: string) => (sel === "message-actions" ? {} : null),
      querySelectorAll: () => [turnNStatusEl],
    };
    const turnNPlus1Resp = {
      closest: () => null,
      querySelector: (sel: string) => (sel === "message-actions" ? {} : null),
      querySelectorAll: () => [{ childElementCount: 0, textContent: "Follow-up reply done.", closest: () => null }],
    };

    const root = {
      querySelectorAll: (sel: string) => {
        if (sel === "model-response") return [turnNResp, turnNPlus1Resp];
        return [];
      },
    } as unknown as ParentNode;

    expect(
      hasRunningSubagents(root, "model-response", {
        turnSel: ".conversation-container",
        userSel: "user-query",
        hasPromptContent: (el) => Boolean((el.textContent ?? "").trim()),
      }),
    ).toBe(true);
  });

  it("hasRunningSubagents ignores .ggpp-subagent-pill, #ggpp-layer, and hidden nodes", () => {
    const pillEl = {
      childElementCount: 0,
      textContent: "3 subagents running",
      closest: (sel: string) => (sel.includes(".ggpp-subagent-pill") ? {} : null),
    };
    const hiddenEl = {
      childElementCount: 0,
      textContent: "2 subagents running",
      closest: () => null,
      getAttribute: (name: string) => (name === "aria-hidden" ? "true" : null),
    };
    const displayNoneEl = {
      childElementCount: 0,
      textContent: "1/3 subagents completed",
      closest: () => null,
      style: { display: "none" },
    };
    const resp = {
      closest: () => null,
      querySelectorAll: () => [pillEl, hiddenEl, displayNoneEl],
    };
    const root = {
      querySelectorAll: (sel: string) => (sel === "model-response" ? [resp] : []),
    } as unknown as ParentNode;

    expect(hasRunningSubagents(root, "model-response")).toBe(false);
  });

  it("hasRunningSubagents detects active spinner/progressbar inside subagent cards even when status text briefly changes", () => {
    const spinnerEl = {
      tagName: "MAT-PROGRESS-SPINNER",
      closest: () => null,
      getAttribute: () => null,
    };
    const hiddenSpinner = {
      tagName: "PROGRESS",
      closest: () => null,
      style: { display: "none" },
      getAttribute: () => null,
    };
    const activeResp = {
      closest: () => null,
      querySelectorAll: (sel: string) => (sel.includes("progressbar") ? [spinnerEl] : [{ childElementCount: 0, textContent: "Updating..." }]),
    };
    const hiddenSpinnerResp = {
      closest: () => null,
      querySelectorAll: (sel: string) => (sel.includes("progressbar") ? [hiddenSpinner] : [{ childElementCount: 0, textContent: "All done." }]),
    };

    expect(
      hasRunningSubagents(
        { querySelectorAll: (sel: string) => (sel === "model-response" ? [activeResp] : []) } as unknown as ParentNode,
        "model-response",
      ),
    ).toBe(true);
    expect(
      hasRunningSubagents(
        { querySelectorAll: (sel: string) => (sel === "model-response" ? [hiddenSpinnerResp] : []) } as unknown as ParentNode,
        "model-response",
      ),
    ).toBe(false);
  });

  it("hasLiveSteerOrPendingContinuation stays true for in-progress synthetic continuation even after partial text appears", () => {
    const emptyUser = { textContent: "" };
    const streamingTailModel = {
      querySelector: () => null,
      textContent: "Synthesizing subagent findings...",
    };
    const finishedTailModel = {
      querySelector: (sel: string) => (sel === "message-actions" ? {} : null),
      textContent: "Final answer ready.",
    };
    const makeRoot = (tailModel: unknown) => {
      const turn1 = { querySelectorAll: () => [] };
      const turn2 = {
        querySelectorAll: (sel: string) => {
          if (sel === "user-query") return [emptyUser];
          if (sel === "model-response") return [tailModel];
          return [];
        },
      };
      return {
        querySelectorAll: (sel: string) => {
          if (sel === "model-response") return [tailModel];
          if (sel === ".conversation-container") return [turn1, turn2];
          return [];
        },
      } as unknown as ParentNode;
    };

    expect(
      hasLiveSteerOrPendingContinuation(makeRoot(streamingTailModel), {
        hasPromptContent: (el) => Boolean((el.textContent ?? "").trim()),
      }),
    ).toBe(true);
    expect(
      hasLiveSteerOrPendingContinuation(makeRoot(finishedTailModel), {
        hasPromptContent: (el) => Boolean((el.textContent ?? "").trim()),
      }),
    ).toBe(false);
  });

  it("computeSettleDelayMs extends grace window during subagent-to-final-reply handoff and shortens once final response finishes", () => {
    const launchResp = {
      querySelector: (sel: string) => (sel === "message-actions" ? {} : null),
    } as unknown as Element;
    const finalStreamingResp = {
      querySelector: () => null,
    } as unknown as Element;
    const finalDoneResp = {
      querySelector: (sel: string) => (sel === "message-actions" ? {} : null),
    } as unknown as Element;

    // Normal turn without subagents -> default 700ms
    expect(
      computeSettleDelayMs({
        sawSubagentsInTurn: false,
        subagentLaunchResp: null,
        lastResp: launchResp,
      }),
    ).toBe(DEFAULT_SETTLE_MS);

    // Subagents just finished, no brand-new model-response yet -> 2500ms handoff grace
    expect(
      computeSettleDelayMs({
        sawSubagentsInTurn: true,
        subagentLaunchResp: launchResp,
        lastResp: launchResp,
      }),
    ).toBe(SUBAGENT_SETTLE_MS);

    // Brand-new model-response mounted but no message-actions yet -> still 2500ms
    expect(
      computeSettleDelayMs({
        sawSubagentsInTurn: true,
        subagentLaunchResp: launchResp,
        lastResp: finalStreamingResp,
      }),
    ).toBe(SUBAGENT_SETTLE_MS);

    // Brand-new final model-response finished with message-actions -> back to 700ms
    expect(
      computeSettleDelayMs({
        sawSubagentsInTurn: true,
        subagentLaunchResp: launchResp,
        lastResp: finalDoneResp,
      }),
    ).toBe(DEFAULT_SETTLE_MS);

    // Explicitly stopped by user -> back to 700ms
    expect(
      computeSettleDelayMs({
        sawSubagentsInTurn: true,
        subagentLaunchResp: launchResp,
        lastResp: launchResp,
        explicitlyStopped: true,
      }),
    ).toBe(DEFAULT_SETTLE_MS);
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
    const entry = makeEntry({ leftAt: 1000, endedAt: 5000 });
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
    expect(entry.endedAt).toBe(0);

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

  it("waits longer after spinner clears when a background chat had subagents", () => {
    const entry = makeEntry({ leftAt: 1000, sawNativeSpinner: true, hadSubagents: true });
    expect(
      evaluateAwayCompletion({
        entry,
        now: 10000,
        inFlight: false,
        rowHasNativeSpinner: false,
        lastAnyData: 0,
        lastAnyStart: 0,
      }),
    ).toBe("wait");
    // 1600ms and 2600ms are not enough for subagent handoff (6000ms)
    expect(
      evaluateAwayCompletion({
        entry,
        now: 11600,
        inFlight: false,
        rowHasNativeSpinner: false,
        lastAnyData: 0,
        lastAnyStart: 0,
      }),
    ).toBe("wait");
    expect(
      evaluateAwayCompletion({
        entry,
        now: 12600,
        inFlight: false,
        rowHasNativeSpinner: false,
        lastAnyData: 0,
        lastAnyStart: 0,
      }),
    ).toBe("wait");
    expect(
      evaluateAwayCompletion({
        entry,
        now: 16100,
        inFlight: false,
        rowHasNativeSpinner: false,
        lastAnyData: 0,
        lastAnyStart: 0,
      }),
    ).toBe("emit");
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

  it("gemini/index.ts guards endTimer finish() and net:stream-end against premature subagent completion", () => {
    const indexSrc = readFileSync(resolve(HERE, "index.ts"), "utf8");
    expect(indexSrc).toContain("const recheck = isGeneratingState();");
    expect(indexSrc).toContain("if (generating || recheck.active)");
    expect(indexSrc).toContain("subagentSettleMs: SUBAGENT_SETTLE_MS");
    expect(indexSrc).toContain("if (sameConversationId(sid, id)) streams.delete(sid);");
    expect(indexSrc).toContain("if (!a || hasOtherActiveRequests || hasInFlightFor(id)) return;");
    expect(indexSrc).toContain("if (rowShowsGeneratingActivity(findConversationRow(awayKey!), awayKey!))");
    expect(indexSrc).toContain("const inFlight = hasInFlightFor(id);");
  });
});

describe("hasRunningSubagents ignores chat prose and user queries", () => {
  it("ignores subagent running text inside message-content, .markdown, code, and user-query", () => {
    const makeNode = (text: string, ancestorMatch: string | null) => ({
      tagName: "SPAN",
      childElementCount: 0,
      textContent: text,
      getAttribute: () => null,
      hasAttribute: () => false,
      closest: (sel: string) => (ancestorMatch && sel.includes(ancestorMatch) ? {} : null),
    });

    const proseNodes = [
      makeNode("3 subagents running", "message-content"),
      makeNode("1 of 3 subagents completed", ".markdown"),
      makeNode("2 个子代理运行中", "user-query"),
      makeNode("3 subagents running", "code"),
    ];

    const fakeResp = {
      closest: () => null,
      querySelectorAll: (sel: string) => (sel.includes("span") ? proseNodes : []),
    };

    const fakeRoot = {
      querySelectorAll: (sel: string) => (sel === "model-response" ? [fakeResp] : []),
    } as unknown as ParentNode;

    expect(hasRunningSubagents(fakeRoot)).toBe(false);
  });

  it("gemini/index.ts avoids rAF stall in hidden tabs, checks on visibilitychange, and schedules check on current-chat net:stream-end", () => {
    const fs = require("node:fs");
    const src = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    expect(src).toContain("if (document.hidden) {");
    expect(src).toContain('"visibilitychange"');
    expect(src).toContain("if (!hasOtherActiveRequests) schedule();");
  });

  it("evaluateAwayCompletion does not stall when user is active in another chat after background stream ends", () => {
    const entry = makeEntry({ leftAt: 1000, endedAt: 5000, lastData: 4900 });
    // User sent a new prompt in Chat B at t=5500 and received Chat B chunks at t=6200.
    // Chat A's own stream ended at t=5000 and is not inFlight -> must emit once confirmMs elapses.
    const d = evaluateAwayCompletion({
      entry,
      now: 6300,
      inFlight: false,
      rowHasNativeSpinner: false,
      lastAnyData: 6200,
      lastAnyStart: 5500,
    });
    expect(d).toBe("emit");
  });

  it("rowShowsNativeSpinner ignores ancestor flag/completed badges and does not match arbitrary remy-goal-status-badge svg", () => {
    const fs = require("node:fs");
    const gsSrc = fs.readFileSync(new URL("./generationState.ts", import.meta.url), "utf8");
    expect(gsSrc).not.toContain('"remy-goal-status-badge svg"');

    const badgeSvg = {
      closest: (sel: string) =>
        sel.includes("remy-goal-status-badge")
          ? { getAttribute: (name: string) => (name === "aria-label" ? "Task complete" : null) }
          : null,
      getAttribute: () => null,
    };
    const makeRow = (els: unknown[]) => ({ querySelectorAll: () => els }) as unknown as ParentNode;
    expect(rowShowsNativeSpinner(makeRow([badgeSvg]))).toBe(false);
  });

  it("gemini/index.ts and netHook.ts eliminate notification lag on attribute mutations, away checks, and fetch stream EOF", () => {
    const fs = require("node:fs");
    const indexSrc = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    expect(indexSrc).toContain("attributes: true");
    expect(indexSrc).toContain("sawNativeSpinner: initialSpinner");
    expect(indexSrc).toContain("checkAwayFn?.();");
    expect(indexSrc).toContain("if (!hasOtherActiveRequests) checkGenerating();");
    expect(indexSrc).toContain("ctx.setTimeout(checkAway, CONFIRM_MS + 25);");
    expect(indexSrc).toContain("if (!e.conversationId && !generating) {");

    const netSrc = fs.readFileSync(new URL("../../netHook.ts", import.meta.url), "utf8");
    expect(netSrc).toContain("if (requestId && res.ok) deferredReplyEnd = true;");
    expect(netSrc).toContain("if (rid) onReplyEnd(rid, readError);");
  });

  it("hasLiveSteerOrPendingContinuation stays true when typing swaps .stop to .send-button.has-input.submit mid-reply", () => {
    const submitBtn = {
      isConnected: true,
      getBoundingClientRect: () => ({ width: 36, height: 36 }),
    };
    const streamingResp = { querySelector: () => null };
    const finishedResp = { querySelector: (sel: string) => (sel === "message-actions" ? {} : null) };

    const streamingRoot = {
      querySelectorAll: (sel: string) => {
        if (sel === "model-response") return [streamingResp];
        if (sel.includes("has-input")) return [submitBtn];
        return [];
      },
    } as unknown as ParentNode;
    const finishedRoot = {
      querySelectorAll: (sel: string) => {
        if (sel === "model-response") return [finishedResp];
        if (sel.includes("has-input")) return [submitBtn];
        return [];
      },
    } as unknown as ParentNode;

    expect(hasLiveSteerOrPendingContinuation(streamingRoot)).toBe(true);
    expect(hasLiveSteerOrPendingContinuation(finishedRoot)).toBe(false);
  });
});


describe("v0.2.174 intermediate-state completion guards", () => {
  const makeFakeBanner = (text: string) => ({
    tagName: "SPAN",
    childElementCount: 0,
    textContent: text,
    closest: () => null,
    getAttribute: () => null,
    hasAttribute: () => false,
  });

  const makeFakeResp = (opts: {
    banners?: string[];
    hasActions?: boolean;
    bodyText?: string;
    turnBanners?: string[];
  }) => {
    const bannerEls = (opts.banners ?? []).map(makeFakeBanner);
    const turnBannerEls = (opts.turnBanners ?? []).map(makeFakeBanner);
    const turnEl =
      turnBannerEls.length > 0
        ? {
            querySelectorAll: () => turnBannerEls,
          }
        : null;
    const bodyEl = opts.bodyText
      ? {
          textContent: opts.bodyText,
          closest: () => null,
        }
      : null;
    return {
      textContent: opts.bodyText ?? (opts.banners ?? []).join(" "),
      closest: (sel: string) => (sel.includes("conversation-container") ? turnEl : null),
      querySelector: (sel: string) => {
        if (sel.includes("message-actions") && opts.hasActions) return {};
        return null;
      },
      querySelectorAll: (sel: string) => {
        if (sel.includes("message-content") || sel.includes(".markdown")) {
          return bodyEl ? [bodyEl] : [];
        }
        return bannerEls;
      },
    } as unknown as Element;
  };

  it("matches expanded background/parallel task labels in textIndicatesSubagentsRunning", () => {
    expect(textIndicatesSubagentsRunning("Running tasks in parallel")).toBe(true);
    expect(textIndicatesSubagentsRunning("Working in the background")).toBe(true);
    expect(textIndicatesSubagentsRunning("Background tasks running")).toBe(true);
    expect(textIndicatesSubagentsRunning("正在并行运行任务")).toBe(true);
    expect(textIndicatesSubagentsRunning("并行执行中")).toBe(true);
    expect(textIndicatesSubagentsRunning("后台任务运行中")).toBe(true);
    expect(textIndicatesSubagentsRunning("正在后台处理")).toBe(true);
  });

  it("matches All subagents completed variants in textIndicatesSubagentsCompleted", () => {
    expect(textIndicatesSubagentsCompleted("All subagents completed")).toBe(true);
    expect(textIndicatesSubagentsCompleted("Subagents completed")).toBe(true);
    expect(textIndicatesSubagentsCompleted("3 of 3 subagents completed")).toBe(true);
    expect(textIndicatesSubagentsCompleted("所有子代理已完成")).toBe(true);
    expect(textIndicatesSubagentsCompleted("全部子任务完成")).toBe(true);
    expect(textIndicatesSubagentsCompleted("所有子代理程式已完成")).toBe(true);
    expect(textIndicatesSubagentsCompleted("1 of 3 subagents completed")).toBe(false);
  });

  it("treats All subagents completed as awaiting reply while avoiding historical hangs", () => {
    expect(COMPLETED_SUBAGENT_MAX_WAIT_MS).toBe(20_000);

    // (a) Latest model-response has All subagents completed and no final reply body / actions
    const pendingResp = makeFakeResp({ banners: ["All subagents completed"], hasActions: false, bodyText: "" });
    const rootPending = {
      querySelectorAll: (sel: string) => (sel === "model-response" ? [pendingResp] : []),
    } as unknown as ParentNode;
    expect(hasCompletedSubagentsAwaitingReply(rootPending)).toBe(true);

    // (b) Launch response with actions + brief intro still awaits follow-up synthesis
    const launchResp = makeFakeResp({
      banners: ["All subagents completed"],
      hasActions: true,
      bodyText: "Launching background agents to check.",
    });
    const rootLaunch = {
      querySelectorAll: (sel: string) => (sel === "model-response" ? [launchResp] : []),
    } as unknown as ParentNode;
    expect(hasCompletedSubagentsAwaitingReply(rootLaunch, { subagentLaunchResp: launchResp })).toBe(true);

    // (c) Historical completed turn (older response had All subagents completed, latest response finalized) -> false
    const finalResp = makeFakeResp({
      banners: [],
      hasActions: true,
      bodyText: "Here is the final synthesized answer.",
    });
    const rootFinal = {
      querySelectorAll: (sel: string) => (sel === "model-response" ? [launchResp, finalResp] : []),
    } as unknown as ParentNode;
    expect(hasCompletedSubagentsAwaitingReply(rootFinal, { subagentLaunchResp: launchResp })).toBe(false);

    // (d) Explicitly stopped by user -> false
    expect(hasCompletedSubagentsAwaitingReply(rootPending, { explicitlyStopped: true })).toBe(false);
  });

  it("extends settle delay during Finished thinking gap (no body/chrome) and uses 6000ms for subagents", () => {
    expect(THINKING_GAP_SETTLE_MS).toBe(2000);
    expect(SUBAGENT_SETTLE_MS).toBe(6000);

    const thinkingOnlyResp = makeFakeResp({ hasActions: false, bodyText: "" });
    expect(
      computeSettleDelayMs({
        sawSubagentsInTurn: false,
        subagentLaunchResp: null,
        lastResp: thinkingOnlyResp,
      }),
    ).toBe(THINKING_GAP_SETTLE_MS);

    const finalizedResp = makeFakeResp({ hasActions: true, bodyText: "Done." });
    expect(
      computeSettleDelayMs({
        sawSubagentsInTurn: false,
        subagentLaunchResp: null,
        lastResp: finalizedResp,
      }),
    ).toBe(DEFAULT_SETTLE_MS);

    expect(
      computeSettleDelayMs({
        sawSubagentsInTurn: true,
        subagentLaunchResp: thinkingOnlyResp,
        lastResp: thinkingOnlyResp,
      }),
    ).toBe(SUBAGENT_SETTLE_MS);

    expect(
      computeSettleDelayMs({
        sawSubagentsInTurn: false,
        subagentLaunchResp: null,
        lastResp: thinkingOnlyResp,
        explicitlyStopped: true,
      }),
    ).toBe(DEFAULT_SETTLE_MS);
  });

  it("wires settle-safe isGenerating, background-tab guards, betterQueue continuation, and notification guards", () => {
    const readPlugin = (rel: string) => readFileSync(resolve(HERE, "..", rel), "utf-8");

    const geminiSrc = readPlugin("gemini/index.ts");
    expect(geminiSrc).toContain("isGenerating: () => generating || endTimer !== undefined");
    expect(geminiSrc).toContain("hasCompletedSubagentsAwaitingReply");
    expect(geminiSrc).toContain("!armedCompletedAwaiting");

    const queueSrc = readPlugin("betterQueue/index.ts");
    expect(queueSrc).toContain("hasPromptContent: gemini.hasUserPromptContent");

    const notifSrc = readPlugin("responseNotification/index.ts");
    expect(notifSrc).toContain("hasRunningSubagents");
    expect(notifSrc).toContain("hasCompletedSubagentsAwaitingReply");

    const toastSrc = readPlugin("completeToast/index.ts");
    expect(toastSrc).toContain("hasRunningSubagents");
    expect(toastSrc).toContain("hasCompletedSubagentsAwaitingReply");
  });
});

describe("v0.2.178 sweep: false-match and stale-state regression guards", () => {
  it("textIndicatesSubagentsRunning rejects negated and finished background/subagent phrases", () => {
    expect(textIndicatesSubagentsRunning("No subagents running")).toBe(false);
    expect(textIndicatesSubagentsRunning("No background tasks running")).toBe(false);
    expect(textIndicatesSubagentsRunning("Not running tasks in parallel")).toBe(false);
    expect(textIndicatesSubagentsRunning("Finished working in the background")).toBe(false);
    expect(textIndicatesSubagentsRunning("Stopped working in the background")).toBe(false);
    expect(textIndicatesSubagentsRunning("没有子代理正在运行")).toBe(false);
    expect(textIndicatesSubagentsRunning("无子代理运行中")).toBe(false);
    expect(textIndicatesSubagentsRunning("已停止后台任务运行中")).toBe(false);
    // Partial completion still counts as running
    expect(textIndicatesSubagentsRunning("Completed 1 of 3 subagents")).toBe(true);
    expect(textIndicatesSubagentsRunning("已完成 1/3 个子代理")).toBe(true);
  });

  it("ignores Island UI user prompts and sidebar conversation titles in hasRunningSubagents and hasActiveThinkingOrToolCall", () => {
    const islandPromptSubagent = {
      childElementCount: 0,
      textContent: "1 subagent running",
      closest: (sel: string) =>
        sel.includes("[data-testid='user-prompt-content']") ? {} : null,
    };
    const islandPromptThinking = {
      childElementCount: 0,
      textContent: "Thinking it through...",
      closest: (sel: string) =>
        sel.includes("[data-testid='user-query']") ? {} : null,
    };
    const sidebarTitle = {
      childElementCount: 0,
      textContent: "Fix 2 subagents running bug",
      closest: (sel: string) =>
        sel.includes("[data-test-id='conversation']") ? {} : null,
    };

    const zeroStateDoc = {
      querySelectorAll: (sel: string) => {
        if (sel === "model-response") return [];
        if (sel.includes("progress")) return [];
        return [sidebarTitle, islandPromptSubagent];
      },
    } as unknown as ParentNode;
    expect(hasRunningSubagents(zeroStateDoc, "model-response")).toBe(false);

    const turnContainer = {
      querySelectorAll: (sel: string) => {
        if (sel.includes("progress")) return [];
        return [islandPromptSubagent, islandPromptThinking];
      },
    };
    const lastResp = {
      closest: () => turnContainer,
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    const activeTurnDoc = {
      querySelectorAll: (sel: string) => (sel === "model-response" ? [lastResp] : []),
    } as unknown as ParentNode;

    expect(hasRunningSubagents(activeTurnDoc, "model-response")).toBe(false);
    expect(hasActiveThinkingOrToolCall(activeTurnDoc, "model-response")).toBe(false);
  });

  it("hasCompletedSubagentsAwaitingReply returns false when latest response has terminal error or stopped .info-content", () => {
    const makeTerminalResp = (kind: "error" | "stopped") => ({
      closest: () => null,
      querySelector: (sel: string) => {
        if (kind === "error" && sel.includes("error")) return {};
        if (kind === "stopped" && sel === ".info-content") return {};
        return null;
      },
      querySelectorAll: (sel: string) => {
        if (sel.includes("message-content")) return [];
        return [{ childElementCount: 0, textContent: "All subagents completed", closest: () => null }];
      },
      children: [],
      textContent: "All subagents completed",
    });

    const errRoot = {
      querySelectorAll: (sel: string) => (sel === "model-response" ? [makeTerminalResp("error")] : []),
    } as unknown as ParentNode;
    const stopRoot = {
      querySelectorAll: (sel: string) => (sel === "model-response" ? [makeTerminalResp("stopped")] : []),
    } as unknown as ParentNode;

    expect(hasCompletedSubagentsAwaitingReply(errRoot)).toBe(false);
    expect(hasCompletedSubagentsAwaitingReply(stopRoot)).toBe(false);
  });

  it("P0 perf guards: hasRunningSubagents skips empty root, caps at 2 recent turns, and avoids parent+child double scan", () => {
    let rootScannedForCandidates = false;
    const emptyRoot = {
      querySelectorAll: (sel: string) => {
        if (sel === "model-response") return [];
        rootScannedForCandidates = true;
        return [{ childElementCount: 0, textContent: "2 subagents running", closest: () => null }];
      },
    } as unknown as ParentNode;
    expect(hasRunningSubagents(emptyRoot, "model-response")).toBe(false);
    expect(rootScannedForCandidates).toBe(false);

    let oldTurnScanned = false;
    let respDoubleScanned = false;
    const oldResp = {
      closest: () => null,
      querySelectorAll: () => {
        oldTurnScanned = true;
        return [{ childElementCount: 0, textContent: "2 subagents running", closest: () => null }];
      },
    };
    const recentTurn = {
      querySelectorAll: () => [{ childElementCount: 0, textContent: "Normal finished reply", closest: () => null }],
    };
    const resp2 = {
      closest: () => recentTurn,
      querySelectorAll: () => {
        respDoubleScanned = true;
        return [];
      },
    };
    const resp3 = {
      closest: () => null,
      querySelectorAll: () => [{ childElementCount: 0, textContent: "Done", closest: () => null }],
    };
    const threeTurnRoot = {
      querySelectorAll: (sel: string) => (sel === "model-response" ? [oldResp, resp2, resp3] : []),
    } as unknown as ParentNode;
    expect(hasRunningSubagents(threeTurnRoot, "model-response")).toBe(false);
    expect(oldTurnScanned).toBe(false);
    expect(respDoubleScanned).toBe(false);
  });

  it("rowShowsNativeSpinner detects Neon Island UI ligature, animated SVG, and StyleX circular rings while rejecting chrome", () => {
    const lumiLigature = {
      tagName: "SPAN",
      childElementCount: 0,
      textContent: "progress_activity",
      isConnected: true,
      closest: () => null,
      getAttribute: () => null,
      hasAttribute: () => false,
      getBoundingClientRect: () => ({ width: 16, height: 16 }),
    };
    const titleNamedProgress = {
      tagName: "SPAN",
      childElementCount: 0,
      textContent: "progress_activity",
      isConnected: true,
      closest: (sel: string) => (sel.includes("conversation-title") ? {} : null),
      getAttribute: () => null,
      hasAttribute: () => false,
      getBoundingClientRect: () => ({ width: 80, height: 16 }),
    };
    const pinIcon = {
      tagName: "SPAN",
      childElementCount: 0,
      textContent: "push_pin",
      isConnected: true,
      closest: () => null,
      getAttribute: (k: string) => (k === "aria-label" ? "Pinned" : null),
      hasAttribute: () => false,
      getBoundingClientRect: () => ({ width: 16, height: 16 }),
    };
    const ggppOwnSpinner = {
      tagName: "SPAN",
      childElementCount: 0,
      textContent: "progress_activity",
      isConnected: true,
      closest: (sel: string) => (sel.includes(".ggpp-cls") ? {} : null),
      getAttribute: () => null,
      hasAttribute: () => false,
      getBoundingClientRect: () => ({ width: 16, height: 16 }),
    };
    const makeRow = (fallbackEls: unknown[], primaryEls: unknown[] = []) =>
      ({
        querySelectorAll: (sel: string) => (sel.includes(".lumi-symbols") ? fallbackEls : primaryEls),
      }) as unknown as ParentNode;

    expect(rowShowsNativeSpinner(makeRow([lumiLigature]))).toBe(true);
    expect(rowShowsNativeSpinner(makeRow([titleNamedProgress]))).toBe(false);
    expect(rowShowsNativeSpinner(makeRow([pinIcon]))).toBe(false);
    expect(rowShowsNativeSpinner(makeRow([ggppOwnSpinner]))).toBe(false);

    // StyleX-hashed animated SVG and pure-CSS circular border ring (via getComputedStyle)
    const prevGCS = (globalThis as { getComputedStyle?: unknown }).getComputedStyle;
    const styleMap = new Map<unknown, Record<string, string>>();
    (globalThis as { getComputedStyle?: unknown }).getComputedStyle = (el: unknown) =>
      styleMap.get(el) ?? { display: "block", visibility: "visible", opacity: "1", animationName: "none" };
    try {
      const animatedSvg = {
        tagName: "SVG",
        childElementCount: 1,
        textContent: "",
        isConnected: true,
        closest: () => null,
        getAttribute: () => null,
        hasAttribute: () => false,
        querySelector: () => null,
        querySelectorAll: () => [],
        getBoundingClientRect: () => ({ width: 16, height: 16 }),
      };
      styleMap.set(animatedSvg, {
        display: "block",
        visibility: "visible",
        opacity: "1",
        animationName: "x1spin23",
      });
      const staticSvg = {
        tagName: "SVG",
        childElementCount: 1,
        textContent: "",
        isConnected: true,
        closest: () => null,
        getAttribute: () => null,
        hasAttribute: () => false,
        querySelector: () => null,
        querySelectorAll: () => [],
        getBoundingClientRect: () => ({ width: 16, height: 16 }),
      };
      const borderRing = {
        tagName: "DIV",
        childElementCount: 0,
        textContent: "",
        isConnected: true,
        closest: () => null,
        getAttribute: () => null,
        hasAttribute: () => false,
        getBoundingClientRect: () => ({ width: 16, height: 16 }),
      };
      styleMap.set(borderRing, {
        display: "block",
        visibility: "visible",
        opacity: "1",
        animationName: "none",
        borderRadius: "50%",
        borderTopColor: "rgb(255, 255, 255)",
        borderRightColor: "transparent",
        borderBottomColor: "rgb(255, 255, 255)",
        borderLeftColor: "rgb(255, 255, 255)",
        borderTopWidth: "2px",
      });

      expect(rowShowsNativeSpinner(makeRow([animatedSvg]))).toBe(true);
      expect(rowShowsNativeSpinner(makeRow([staticSvg]))).toBe(false);
      expect(rowShowsNativeSpinner(makeRow([borderRing]))).toBe(true);
    } finally {
      if (prevGCS === undefined) delete (globalThis as { getComputedStyle?: unknown }).getComputedStyle;
      else (globalThis as { getComputedStyle?: unknown }).getComputedStyle = prevGCS;
    }
  });

  it("findSidebarRowForConversation handles nested links, direct <a> rows, /chat/ paths, and c_ prefix mismatch", () => {
    const nestedRow = {
      querySelector: () => ({ getAttribute: () => "/app/abcdef123456" }),
      getAttribute: () => null,
    } as unknown as Element;
    const directAnchorRow = {
      querySelector: () => null,
      getAttribute: (k: string) => (k === "href" ? "/chat/99887766aabb" : null),
    } as unknown as Element;

    expect(findSidebarRowForConversation([nestedRow, directAnchorRow], "c_abcdef123456")).toBe(nestedRow);
    expect(findSidebarRowForConversation([nestedRow, directAnchorRow], "99887766aabb")).toBe(directAnchorRow);
    expect(sameConversationId("c_abcdef123456", "abcdef123456")).toBe(true);
    expect(sameConversationId("abcdef123456", "99887766aabb")).toBe(false);
  });

  it("textIndicatesActiveThinking accepts trailing chevron glyphs, ligatures, and elapsed timer tokens without matching finished thinking", () => {
    expect(textIndicatesActiveThinking("Thinking it through...")).toBe(true);
    expect(textIndicatesActiveThinking("Thinking it through... >")).toBe(true);
    expect(textIndicatesActiveThinking("Thinking it through... chevron_right")).toBe(true);
    expect(textIndicatesActiveThinking("Thinking it through... > 1m 20s")).toBe(true);
    expect(textIndicatesActiveThinking("正在思考 > 12.4s")).toBe(true);
    expect(textIndicatesActiveThinking("Finished thinking")).toBe(false);
    expect(textIndicatesActiveThinking("Thought for 1m 20s")).toBe(false);
  });

  it("hasLiveSteerOrPendingContinuation ignores enabled Send button when typing after a settled _s === false reply, while still detecting explicit Steer buttons", () => {
    const makeResp = (status: string) =>
      ({
        getAttribute: (k: string) => (k === "data-turn-status" ? status : null),
        querySelector: () => null,
        nextElementSibling: {
          hasAttribute: (k: string) => k === "data-ggpp-own",
          matches: () => false,
          querySelector: () => null,
        },
        closest: () => null,
      }) as unknown as HTMLElement;

    const settledNoBarResp = makeResp("settled");

    // Fallback action bar ([data-ggpp-own="1"]) is NOT native final chrome
    expect(
      responseHasFinalChrome(settledNoBarResp, ":is(message-actions, [data-testid='chat-response-action-bar'])"),
    ).toBe(false);

    const sendBtnEnabled = {
      disabled: false,
      textContent: "",
      getAttribute: (k: string) => (k === "aria-label" ? "傳送訊息" : k === "data-test-id" ? "send-button" : null),
      hasAttribute: () => false,
      matches: () => false,
      closest: () => null,
      querySelector: () => null,
    };
    const steerBtnEnabled = {
      disabled: false,
      textContent: "引導",
      getAttribute: (k: string) => (k === "aria-label" ? "引導回覆" : null),
      hasAttribute: () => false,
      matches: () => false,
      closest: () => null,
      querySelector: () => null,
    };

    const makeRoot = (resp: HTMLElement, btns: unknown[]) =>
      ({
        querySelectorAll: (sel: string) => {
          if (sel === "[data-test-id='model-response']") return [resp];
          if (sel.includes("send-button-container") || sel.includes("data-chat-composer-dock")) return btns;
          return [];
        },
      }) as unknown as ParentNode;

    const opts = {
      modelSel: "[data-test-id='model-response']",
      actionsSel: ":is(message-actions, [data-testid='chat-response-action-bar'])",
    };

    // Typing in idle composer enables Send ("傳送訊息"): must NOT flip isGenerating() to true on settled turn!
    expect(hasLiveSteerOrPendingContinuation(makeRoot(settledNoBarResp, [sendBtnEnabled]), opts)).toBe(false);

    // Explicit Steer control still counts as active continuation
    expect(hasLiveSteerOrPendingContinuation(makeRoot(settledNoBarResp, [steerBtnEnabled]), opts)).toBe(true);

    // Streaming turn (data-turn-status="streaming") with enabled submit button still counts
    const streamingResp = makeResp("streaming");
    expect(hasLiveSteerOrPendingContinuation(makeRoot(streamingResp, [sendBtnEnabled]), opts)).toBe(true);
  });
});

describe("v0.2.247: Neon Island Relay conversation state & premature CompleteToast / freeze guards", () => {
  it("detects background streaming via Relay clientIsPending even when Neon Island unmounts DOM spinner, supports wrappedJSObject & O(1) env cache", () => {
    resetRelayConversationStateCache();
    const records = new Map<string, any>([
      ["client:assistant_lamda_ClientConversation:c_aaaa1111bbbb2222", { clientIsPending: true, conversationState: "CLIENT_CONVERSATION_STATE_IDLE" }],
      ["client:assistant_lamda_ClientConversation:c_cccc3333dddd4444", { clientIsPending: false, conversationState: "CLIENT_CONVERSATION_STATE_FAILED" }],
    ]);
    const env = { getStore: () => ({ getSource: () => ({ get: (id: string) => records.get(id) }) }) };
    const unwrappedRow: any = {
      __reactFiber$xyz: {
        memoizedProps: { conversation: { __id: "client:assistant_lamda_ClientConversation:c_aaaa1111bbbb2222" } },
        dependencies: { firstContext: { memoizedValue: { environment: env }, next: null } },
        return: null,
      },
    };
    const xrayRow: any = { wrappedJSObject: unwrappedRow, querySelectorAll: () => [] };
    expect(rowShowsNativeSpinner(xrayRow)).toBe(false);
    expect(readRelayConversationState(xrayRow, "aaaa1111bbbb2222")).toBe("running");
    expect(rowShowsGeneratingActivity(xrayRow, "aaaa1111bbbb2222")).toBe(true);
    // Second row without fibers resolves in O(1) via cached Relay environment!
    expect(readRelayConversationState(null, "c_cccc3333dddd4444")).toBe("failed");
    records.set("client:assistant_lamda_ClientConversation:c_aaaa1111bbbb2222", { clientIsPending: false, conversationState: "CLIENT_CONVERSATION_STATE_IDLE" });
    expect(rowShowsGeneratingActivity(xrayRow, "aaaa1111bbbb2222")).toBe(false);
    resetRelayConversationStateCache();
  });

  it("keeps generation active on Neon Island HANDED_OFF / dynamic thinking steps without Stop button, avoids stale double-buffered agentBusy fiber, blocks stopped composer typing, and seeds Relay when sidebar is collapsed", () => {
    resetRelayConversationStateCache();
    const now = Date.now();

    // 1. Dynamic SparkThinkingSteps header ("Identified button hover display issues requiring adjustment.") with role="status" and zero Stop/Send buttons
    const dynamicThinkingEl: any = {
      textContent: "Identified button hover display issues requiring adjustment.",
      hidden: false,
      style: {},
      getAttribute: (k: string) => (k === "role" ? "status" : k === "data-testid" ? "chat-turn-thinking" : null),
      hasAttribute: () => false,
      closest: () => null,
      getBoundingClientRect: () => ({ width: 320, height: 28 }),
    };
    const handedOffResp: any = {
      getAttribute: (k: string) => (k === "data-turn-status" ? "pending" : null),
      hasAttribute: () => false,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: (sel: string) =>
        sel.includes("chat-turn-thinking") && sel.includes("role='status'") ? [dynamicThinkingEl] : [],
      nextElementSibling: null,
      parentElement: null,
    };
    const emptyComposerRoot: any = {
      querySelector: () => null,
      querySelectorAll: (sel: string) => (sel === "[data-test-id='model-response']" ? [handedOffResp] : []),
    };
    expect(
      hasActiveThinkingOrToolCall(
        emptyComposerRoot,
        "[data-test-id='model-response']",
        "[data-testid='chat-response-action-bar']",
      ),
    ).toBe(true);

    // 2. Turn fiber Xo with isAwaitingTurnPunctualRefresh: true stays active even when data-turn-status flipped to "settled"
    const records = new Map<string, any>([
      ["client:assistant_lamda_ClientConversation:c_feedface12345678", { clientIsPending: true, conversationState: "CLIENT_CONVERSATION_STATE_RUNNING" }],
    ]);
    const relayEnv = { getStore: () => ({ getSource: () => ({ get: (id: string) => records.get(id) }) }) };
    const punctualRefreshResp: any = {
      __reactFiber$xo: {
        memoizedProps: {},
        return: {
          memoizedProps: {
            value: {
              isSettled: true,
              isFailed: false,
              isStopped: false,
              isAwaitingTurnPunctualRefresh: true,
              timestampMs: now - 12_000,
            },
          },
          dependencies: { firstContext: { memoizedValue: { environment: relayEnv }, next: null } },
          return: null,
        },
      },
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      hasAttribute: () => false,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      nextElementSibling: null,
      parentElement: null,
    };
    const punctualRoot: any = {
      querySelector: (sel: string) => (sel.includes("model-response") ? punctualRefreshResp : null),
      querySelectorAll: (sel: string) => (sel === "[data-test-id='model-response']" ? [punctualRefreshResp] : []),
    };
    expect(
      hasActiveThinkingOrToolCall(
        punctualRoot,
        "[data-test-id='model-response']",
        "[data-testid='chat-response-action-bar']",
      ),
    ).toBe(true);
    // Also seeded Relay environment when sidebar was collapsed!
    expect(readRelayConversationState(null, "feedface12345678")).toBe("running");

    // 3. React 18/19 double-buffered composer agentBusy fiber swap: swapping __reactFiber$ on editor immediately reads new alternate's agentBusy=false
    const editorHost: any = {
      __reactFiber$ed: {
        memoizedProps: {},
        return: { memoizedProps: { agentBusy: true }, return: null },
      },
    };
    const dockEl: any = {
      querySelector: () => editorHost,
    };
    const bareResp: any = {
      getAttribute: () => null,
      hasAttribute: () => false,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      nextElementSibling: null,
      parentElement: null,
    };
    const busyRoot: any = {
      querySelector: (sel: string) => (sel === "[data-chat-composer-dock]" ? dockEl : null),
      querySelectorAll: (sel: string) => (sel === "[data-test-id='model-response']" ? [bareResp] : []),
    };
    expect(
      hasActiveThinkingOrToolCall(busyRoot, "[data-test-id='model-response']", "[data-testid='chat-response-action-bar']"),
    ).toBe(true);
    // Simulate React committing alternate fiber with agentBusy: false while old fiber object still holds agentBusy: true
    editorHost.__reactFiber$ed = {
      memoizedProps: {},
      return: { memoizedProps: { agentBusy: false }, return: null },
    };
    expect(
      hasActiveThinkingOrToolCall(busyRoot, "[data-test-id='model-response']", "[data-testid='chat-response-action-bar']"),
    ).toBe(false);

    // 4. Stopped turn (data-turn-status="stopped" or fiber isStopped: true) ignores composer typing Send button
    const sendBtn: any = {
      disabled: false,
      getAttribute: (k: string) => (k === "aria-label" ? "Send message" : null),
      hasAttribute: () => false,
      matches: () => false,
      closest: () => null,
      querySelector: () => null,
      getBoundingClientRect: () => ({ width: 32, height: 32 }),
    };
    const stoppedResp: any = {
      __reactFiber$st: {
        memoizedProps: { value: { isSettled: false, isStopped: true } },
        return: null,
      },
      getAttribute: (k: string) => (k === "data-turn-status" ? "stopped" : null),
      hasAttribute: () => false,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      nextElementSibling: null,
      parentElement: null,
    };
    const stoppedRoot: any = {
      querySelectorAll: (sel: string) => {
        if (sel === "[data-test-id='model-response']") return [stoppedResp];
        if (sel.includes("data-chat-composer-dock")) return [sendBtn];
        return [];
      },
    };
    expect(
      hasLiveSteerOrPendingContinuation(stoppedRoot, {
        modelSel: "[data-test-id='model-response']",
        actionsSel: "[data-testid='chat-response-action-bar']",
      }),
    ).toBe(false);

    resetRelayConversationStateCache();
  });

  it("v0.2.252: stops false-positive thinking latches on fiber-settled turns and self-heals stuck Neon Island thinking turns via refetchTurn + refreshTurns", () => {
    resetRelayConversationStateCache();

    // 1. A turn whose Turn Fiber says isSettled: true (even with empty data-turn-status="" and residual thinking-dots-animation) is NOT generating
    const residualDots: any = {
      hidden: false,
      getAttribute: (k: string) => (k === "data-testid" ? "thinking-dots-animation" : null),
      hasAttribute: () => false,
      matches: (s: string) => s.includes("thinking-dots-animation"),
      closest: () => null,
      getBoundingClientRect: () => ({ width: 20, height: 20 }),
    };
    const settledFiberResp: any = {
      __reactFiber$settled: {
        memoizedProps: { value: { isSettled: true, timestampMs: 1798188000000 } },
        return: null,
      },
      getAttribute: () => null, // data-turn-status absent ("")
      hasAttribute: () => false,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: (sel: string) =>
        sel.includes("thinking-dots-animation") || sel.includes("subagent") ? [residualDots] : [],
      nextElementSibling: null,
      parentElement: null,
    };
    const settledRoot: any = {
      querySelectorAll: (sel: string) => (sel.includes("model-response") ? [settledFiberResp] : []),
    };
    expect(
      hasActiveThinkingOrToolCall(settledRoot, "[data-test-id='model-response']", "[data-testid='chat-response-action-bar']"),
    ).toBe(false);
    expect(hasRunningSubagents(settledRoot, "[data-test-id='model-response']")).toBe(false);
    expect(readIslandTurnTimestampMs(settledFiberResp)).toBe(1798188000000);

    // 2. Stalled HANDED_OFF / stream-ended turn: waits during 3s grace, then at >=6s triggers refetchTurn + refreshTurns and clears Relay clientIsPending + clientGenerationState
    const records = new Map<string, any>([
      [
        "turn:1",
        {
          __id: "turn:1",
          clientGenerationState: "HANDED_OFF",
          response: { __ref: "resp:1" },
        },
      ],
      [
        "resp:1",
        {
          __id: "resp:1",
          finalResponse: false,
          selectedResponseId: "mr:1",
          modelResponses: { __refs: ["mr:1"] },
        },
      ],
      [
        "mr:1",
        {
          __id: "mr:1",
          responseId: "mr:1",
          completeness: { state: "STATE_PARTIAL" },
        },
      ],
      [
        "client:assistant_lamda_ClientConversation:c_deadbeef12345678",
        {
          __id: "client:assistant_lamda_ClientConversation:c_deadbeef12345678",
          clientIsPending: true,
          conversationState: "CLIENT_CONVERSATION_STATE_RUNNING",
        },
      ],
    ]);
    const relayEnv = {
      getStore: () => ({
        getSource: () => ({
          get: (id: string) => records.get(id),
        }),
      }),
      commitUpdate: (updater: (store: any) => void) => {
        updater({
          get: (id: string) => {
            const rec = records.get(id);
            if (!rec) return null;
            return {
              getValue: (k: string) => rec[k],
              setValue: (v: any, k: string) => {
                rec[k] = v;
              },
            };
          },
        });
      },
    };

    let refetchTurnCalls = 0;
    let refreshTurnsCalls = 0;
    let refetchPreserveOnNull = false;
    const turnVal: any = {
      turnId: "turn:1",
      isSettled: false,
      isAwaitingTurnPunctualRefresh: true,
      refetchTurn: (onDone?: () => void, opts?: { preserveOnNull?: boolean }) => {
        refetchTurnCalls++;
        refetchPreserveOnNull = opts?.preserveOnNull === true;
        // Simulate server already having finished the turn when network-only refetch completes
        records.get("resp:1")!.finalResponse = true;
        records.get("mr:1")!.completeness.state = "STATE_COMPLETE";
        turnVal.isSettled = true;
        onDone?.();
      },
    };
    const convViewFiber: any = {
      memoizedProps: {},
      dependencies: {
        firstContext: {
          memoizedValue: { environment: relayEnv },
          next: {
            memoizedValue: { hasActiveStream: false, isStreaming: false },
            next: null,
          },
        },
      },
      updateQueue: {
        memoCache: {
          data: [
            [
              {
                conversationId: "c_deadbeef12345678",
                refreshTurns: (onDone?: () => void) => {
                  refreshTurnsCalls++;
                  onDone?.();
                },
              },
            ],
          ],
        },
      },
      return: null,
    };
    const stalledResp: any = {
      __reactFiber$stall: {
        memoizedProps: { value: turnVal },
        return: convViewFiber,
      },
      getAttribute: (k: string) => (k === "data-turn-status" ? "pending" : null),
      hasAttribute: () => false,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      nextElementSibling: null,
      parentElement: null,
    };
    const stalledRoot: any = {
      querySelectorAll: (sel: string) => (sel.includes("model-response") ? [stalledResp] : []),
    };

    // At 3s idle (< 6s threshold), does not spam network refetch
    const early = probeAndHealStalledIslandTurn(stalledRoot, "deadbeef12345678", "[data-test-id='model-response']", {
      idleMs: 3_000,
    });
    expect(early.triggeredNetworkRefetch).toBe(false);
    expect(refetchTurnCalls).toBe(0);

    // At 6.5s idle with streamInactive === true, triggers native refetchTurn + refreshTurns and reconciles Relay store!
    let completedSettled: boolean | null = null;
    const healed = probeAndHealStalledIslandTurn(stalledRoot, "deadbeef12345678", "[data-test-id='model-response']", {
      idleMs: 6_500,
      onComplete: (settled) => {
        completedSettled = settled;
      },
    });
    expect(healed.triggeredNetworkRefetch).toBe(true);
    expect(refetchTurnCalls).toBe(1);
    expect(refreshTurnsCalls).toBe(1);
    expect(refetchPreserveOnNull).toBe(true);
    expect(completedSettled).toBe(true);
    expect(records.get("turn:1")?.clientGenerationState).toBeNull();
    expect(records.get("client:assistant_lamda_ClientConversation:c_deadbeef12345678")?.clientIsPending).toBe(false);
    expect(records.get("client:assistant_lamda_ClientConversation:c_deadbeef12345678")?.conversationState).toBe(
      "CLIENT_CONVERSATION_STATE_IDLE",
    );

    resetRelayConversationStateCache();
  });

  it("v0.2.253: keeps detecting running subagents on parked settled launch turns, stops on All subagents completed, and reads ChatSession fiber activity", () => {
    expect(FULL_SUBAGENT_SYNTHESIS_WAIT_MS).toBe(180_000);

    let subagentStatusText = "1 of 3 subagents completed";
    const statusLabelEl: any = {
      childElementCount: 0,
      hidden: false,
      get textContent() {
        return subagentStatusText;
      },
      hasAttribute: () => false,
      getAttribute: () => null,
      closest: () => null,
      getBoundingClientRect: () => ({ width: 180, height: 22 }),
    };

    // Turn 1a printed its parking reply and settled its own stream while subagents continue running
    const parkedLaunchResp: any = {
      __reactFiber$parked: {
        memoizedProps: { value: { isSettled: true, timestampMs: 1798250000000 } },
        return: {
          memoizedProps: {},
          dependencies: {
            firstContext: {
              memoizedValue: {
                hasActiveStream: false,
                isStreaming: false,
                hasWatchingTurn: true,
                hasRunningAgenticTask: true,
                isSubagentAwaitingInput: false,
              },
              next: null,
            },
          },
          return: null,
        },
      },
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      hasAttribute: () => false,
      closest: () => null,
      querySelector: (sel: string) => (sel.includes("chat-response-action-bar") ? {} : null),
      querySelectorAll: (sel: string) => {
        if (sel.includes("subagents-status-row-thinking-indicator") || sel.includes("progressbar")) return [];
        return [statusLabelEl];
      },
      nextElementSibling: null,
      parentElement: null,
    };

    const root: any = {
      querySelectorAll: (sel: string) => (sel.includes("model-response") ? [parkedLaunchResp] : []),
    };

    // 1. Even though Turn 1a is data-turn-status="settled" + fiber isSettled: true, its subagents are still running
    expect(hasRunningSubagents(root, "[data-test-id='model-response']")).toBe(true);
    expect(scopeHasCompletedSubagentsBanner(parkedLaunchResp)).toBe(false);
    expect(responseHasCompletedSubagentsBanner(parkedLaunchResp)).toBe(false);

    // 2. ChatSession fiber context exposes active background agentic task / watching turn flags
    const cs = readIslandChatSessionActivity(root, "[data-test-id='model-response']");
    expect(cs).toEqual({
      hasActiveStream: false,
      isStreaming: false,
      hasWatchingTurn: true,
      hasRunningAgenticTask: true,
      isSubagentAwaitingInput: false,
    });

    // 3. Once "All subagents completed" mounts, hasRunningSubagents drops to false and completed banner is detected
    subagentStatusText = "All subagents completed";
    expect(hasRunningSubagents(root, "[data-test-id='model-response']")).toBe(false);
    expect(scopeHasCompletedSubagentsBanner(parkedLaunchResp)).toBe(true);
    expect(responseHasCompletedSubagentsBanner(parkedLaunchResp)).toBe(true);

    // 4. Terminal stopped/failed turns never report running subagents even if stale status text lingers
    subagentStatusText = "2 subagents running";
    const stoppedSubagentResp: any = {
      ...parkedLaunchResp,
      getAttribute: (k: string) => (k === "data-turn-status" ? "stopped" : null),
    };
    const stoppedRoot: any = {
      querySelectorAll: (sel: string) => (sel.includes("model-response") ? [stoppedSubagentResp] : []),
    };
    expect(hasRunningSubagents(stoppedRoot, "[data-test-id='model-response']")).toBe(false);
  });

  it("v0.2.266: probeAndHealStalledIslandTurn preserves HANDED_OFF and clientIsPending when step-1 completeness is STATE_COMPLETE while finalResponse is false", () => {
    resetRelayConversationStateCache();
    const records = new Map<string, Record<string, any>>([
      [
        "turn:handoff",
        {
          __id: "turn:handoff",
          clientGenerationState: "HANDED_OFF",
          response: { __ref: "resp:handoff" },
        },
      ],
      [
        "resp:handoff",
        {
          __id: "resp:handoff",
          finalResponse: false,
          selectedResponseId: "mr:handoff",
          modelResponses: { __refs: ["mr:handoff"] },
        },
      ],
      [
        "mr:handoff",
        {
          __id: "mr:handoff",
          responseId: "mr:handoff",
          completeness: { state: "STATE_COMPLETE" },
        },
      ],
      [
        "client:assistant_lamda_ClientConversation:c_deadbeef12345678",
        {
          __id: "client:assistant_lamda_ClientConversation:c_deadbeef12345678",
          clientIsPending: true,
          conversationState: "CLIENT_CONVERSATION_STATE_RUNNING",
        },
      ],
    ]);
    const relayEnv = {
      getStore: () => ({
        getSource: () => ({
          get: (id: string) => records.get(id),
        }),
      }),
      commitUpdate: (updater: (store: any) => void) => {
        updater({
          get: (id: string) => {
            const rec = records.get(id);
            if (!rec) return null;
            return {
              getValue: (k: string) => rec[k],
              setValue: (v: any, k: string) => {
                rec[k] = v;
              },
            };
          },
        });
      },
    };
    let refetchCalls = 0;
    const turnVal: any = {
      turnId: "turn:handoff",
      isSettled: true, // Xn("HANDED_OFF") === "settled"
      refetchTurn: (onDone?: () => void) => {
        refetchCalls++;
        onDone?.();
      },
    };
    const handoffResp: any = {
      __reactFiber$handoff: {
        memoizedProps: { value: turnVal },
        return: {
          memoizedProps: {},
          dependencies: {
            firstContext: {
              memoizedValue: { environment: relayEnv },
              next: {
                memoizedValue: { hasActiveStream: false, isStreaming: false },
                next: null,
              },
            },
          },
          updateQueue: { memoCache: { data: [[records.get("turn:handoff")]] } },
          return: null,
        },
      },
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      hasAttribute: () => false,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      nextElementSibling: null,
      parentElement: null,
    };
    const root: any = {
      querySelectorAll: (sel: string) => (sel.includes("model-response") ? [handoffResp] : []),
    };

    let cbSettled: boolean | null = null;
    const res = probeAndHealStalledIslandTurn(root, "deadbeef12345678", "[data-test-id='model-response']", {
      idleMs: 8_000,
      onComplete: (s) => {
        cbSettled = s;
      },
    });
    // Must NOT treat step-1 STATE_COMPLETE + Xn("HANDED_OFF")="settled" as alreadySettled or wipe HANDED_OFF!
    expect(res.healedStore).toBe(false);
    expect(res.settled).toBe(false);
    expect(refetchCalls).toBe(1);
    expect(cbSettled).toBe(false);
    expect(records.get("turn:handoff")?.clientGenerationState).toBe("HANDED_OFF");
    expect(records.get("client:assistant_lamda_ClientConversation:c_deadbeef12345678")?.clientIsPending).toBe(true);
    resetRelayConversationStateCache();
  });

  it("v0.2.275: responseIsTrulyFinalized rejects settled thinking-only ('思考完毕') handoff turns without action bar/body and rowShowsNativeSpinner detects aria-describedby hidden '通话中'", () => {
    const thinkingBtn: any = {
      textContent: "思考完毕",
      getAttribute: () => null,
    };
    const thinkingOnlySettledResp: any = {
      textContent: "思考完毕",
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      hasAttribute: () => false,
      closest: () => null,
      querySelector: (sel: string) => {
        if (sel.includes("structured-thinking-card-toggle")) return thinkingBtn;
        return null;
      },
      querySelectorAll: (sel: string) => (sel.includes("structured-thinking-card-toggle") ? [thinkingBtn] : []),
    };
    // Neither responseHasFinalChrome nor responseIsTrulyFinalized treats a settled thinking-only
    // ("思考完毕", zero action bar, zero markdown body) handoff leg as a finalized response!
    expect(responseHasFinalChrome(thinkingOnlySettledResp)).toBe(false);
    expect(responseIsTrulyFinalized(thinkingOnlySettledResp)).toBe(false);

    // Settled response with substantive markdown body (even if _s === false omits action bar) IS finalized:
    const bodyWithoutBarSettledResp: any = {
      ...thinkingOnlySettledResp,
      textContent: "思考完毕\n最终完整回复正文内容。",
    };
    expect(responseHasFinalChrome(bodyWithoutBarSettledResp)).toBe(false);
    expect(responseIsTrulyFinalized(bodyWithoutBarSettledResp)).toBe(true);

    const actionBar: any = {};
    const finalSettledResp: any = {
      ...thinkingOnlySettledResp,
      textContent: "思考完毕\n最终完整回复正文内容。",
      querySelector: (sel: string) => {
        if (sel.includes("chat-response-action-bar") || sel.includes("message-actions")) return actionBar;
        if (sel.includes("structured-thinking-card-toggle")) return thinkingBtn;
        return null;
      },
    };
    expect(responseIsTrulyFinalized(finalSettledResp)).toBe(true);

    // Neon Island sidebar row with <a aria-describedby="_r_12_"> + <span hidden id="_r_12_">通话中</span> + progress_activity ligature
    const progressGlyph: any = {
      tagName: "SPAN",
      textContent: "progress_activity",
      getAttribute: (k: string) => (k === "aria-hidden" ? "true" : null),
      closest: () => null,
    };
    const hiddenStatusSpan: any = {
      id: "_r_12_",
      textContent: "通话中",
      getAttribute: (k: string) => (k === "hidden" ? "" : null),
    };
    const anchorEl: any = {
      tagName: "A",
      getAttribute: (k: string) => (k === "aria-describedby" ? "_r_12_" : k === "href" ? "/app/966856e08ed81caf" : null),
    };
    const prevDoc = (globalThis as any).document;
    (globalThis as any).document = {
      getElementById: (id: string) => (id === "_r_12_" ? hiddenStatusSpan : null),
    };
    try {
      const sidebarRow: any = {
        getAttribute: () => null,
        matches: () => false,
        querySelector: (sel: string) => (sel.includes("aria-describedby") ? anchorEl : null),
        querySelectorAll: (sel: string) => {
          if (sel.includes("aria-describedby")) return [anchorEl];
          if (sel === "span, i") return [progressGlyph];
          return [];
        },
      };
      expect(rowShowsNativeSpinner(sidebarRow)).toBe(true);
    } finally {
      (globalThis as any).document = prevDoc;
    }
  });

  it("ignores historical .step-row.is-history / .thinking-collapsible.collapsed / .thinking-header.done steps in Legacy Angular spark-thinking-steps while preserving active steps", () => {
    const makeStep = (opts: { doneHeader: boolean; collapsedDrawer: boolean; isHistoryStep: boolean; text: string }) => {
      const doneHeaderEl: any = {
        tagName: "DIV",
        className: opts.doneHeader ? "thinking-header clickable done" : "thinking-header clickable",
        classList: {
          contains: (c: string) => (c === "done" ? opts.doneHeader : c === "thinking-header"),
        },
        textContent: opts.doneHeader ? "查找并修复系统潜在问题" : "Thinking it through...",
      };
      const sparkStepsEl: any = {
        tagName: "SPARK-THINKING-STEPS",
        querySelector: (sel: string) => {
          if (sel === ".thinking-header.done") return opts.doneHeader ? doneHeaderEl : null;
          if (sel === ".thinking-header:not(.done)") return !opts.doneHeader ? doneHeaderEl : null;
          return null;
        },
      };
      const stepEl: any = {
        tagName: "DIV",
        childElementCount: 0,
        textContent: opts.text,
        classList: {
          contains: (c: string) => (c === "is-history" ? opts.isHistoryStep : c === "step-row"),
        },
        getAttribute: () => null,
        hasAttribute: () => false,
        getBoundingClientRect: () => ({ width: 708, height: 22 }),
        closest: (sel: string) => {
          if (opts.collapsedDrawer && (sel.includes(".thinking-collapsible.collapsed") || sel.includes("[inert]"))) {
            return {};
          }
          if (opts.isHistoryStep && sel.includes(".step-row.is-history")) return stepEl;
          if (sel.includes("spark-thinking-steps")) return sparkStepsEl;
          return null;
        },
      };
      return { stepEl, doneHeaderEl, sparkStepsEl };
    };

    // Case 1: Completed Turn N-1 (collapsed + .is-history + .thinking-header.done) + finalized Turn N -> false
    const hist = makeStep({
      doneHeader: true,
      collapsedDrawer: true,
      isHistoryStep: true,
      text: "Running tasks in parallel",
    });
    const turnNMinus1: any = {
      getAttribute: () => null,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [hist.stepEl],
    };
    const turnN: any = {
      getAttribute: () => null,
      closest: () => null,
      querySelector: (sel: string) => (sel === "message-actions" ? {} : null),
      querySelectorAll: () => [],
    };
    const settledRoot: any = {
      querySelectorAll: (sel: string) => (sel === "model-response" ? [turnNMinus1, turnN] : []),
    };
    expect(hasRunningSubagents(settledRoot, "model-response")).toBe(false);

    // Case 2: User manually expands Turn N-1's thinking drawer (collapsedDrawer: false), still .is-history + .thinking-header.done -> false
    const expandedHist = makeStep({
      doneHeader: true,
      collapsedDrawer: false,
      isHistoryStep: true,
      text: "Running tasks in parallel",
    });
    const expandedTurnNMinus1: any = {
      getAttribute: () => null,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [expandedHist.stepEl],
    };
    const expandedRoot: any = {
      querySelectorAll: (sel: string) => (sel === "model-response" ? [expandedTurnNMinus1, turnN] : []),
    };
    expect(hasRunningSubagents(expandedRoot, "model-response")).toBe(false);

    // Case 3: Live active Turn (doneHeader: false, collapsedDrawer: false, isHistoryStep: false) -> true
    const liveStep = makeStep({
      doneHeader: false,
      collapsedDrawer: false,
      isHistoryStep: false,
      text: "Running tasks in parallel",
    });
    const liveTurn: any = {
      getAttribute: () => null,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [liveStep.stepEl],
    };
    const liveRoot: any = {
      querySelectorAll: (sel: string) => (sel === "model-response" ? [liveTurn] : []),
    };
    expect(hasRunningSubagents(liveRoot, "model-response")).toBe(true);

    // Static check: gemini/index.ts gates rawActive activeRowSpinner on !tailRespFinalized and purges stale active-starts
    const indexSrc = readFileSync(resolve(HERE, "index.ts"), "utf8");
    expect(indexSrc).toContain("(activeRowSpinner && !tailRespFinalized)");
    expect(indexSrc).toContain("startedAtByConv.delete(route.conversationId)");
  });

  it("enforces zero undeclared identifiers (TS2304/TS2552) and zero TDZ before-declaration accesses (TS2448/TS2454) across all runtime source files, and executes gemini plugin start() + generation probes without ReferenceError", async () => {
    const ts = await import("typescript");
    const repoRoot = resolve(HERE, "../../../..");
    const configPath = resolve(repoRoot, "tsconfig.json");
    const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, repoRoot);
    const runtimeFiles = parsed.fileNames.filter(
      (f) => !f.endsWith(".test.ts") && !f.endsWith(".test.tsx") && !f.includes("/scripts/"),
    );
    const program = ts.createProgram(runtimeFiles, { ...parsed.options, noEmit: true });
    const allowedUserscriptGlobals = new Set([
      "GM",
      "GM_mcp",
      "GM_log",
      "GM_info",
      "unsafeWindow",
      "exportFunction",
      "cloneInto",
    ]);
    const fatalCodes = new Set([2304, 2552, 2448, 2454]);
    const violations: string[] = [];
    for (const sf of program.getSourceFiles()) {
      if (sf.isDeclarationFile || sf.fileName.endsWith(".test.ts") || sf.fileName.endsWith(".test.tsx")) continue;
      const diags = ts.getPreEmitDiagnostics(program, sf);
      for (const d of diags) {
        if (!fatalCodes.has(d.code)) continue;
        const msg = ts.flattenDiagnosticMessageText(d.messageText, "\n");
        const m = msg.match(/Cannot find name '([^']+)'/);
        if (m && allowedUserscriptGlobals.has(m[1])) continue;
        const pos = d.file && typeof d.start === "number" ? d.file.getLineAndCharacterOfPosition(d.start) : null;
        const loc = pos ? `${sf.fileName}:${pos.line + 1}:${pos.character + 1}` : sf.fileName;
        violations.push(`${loc} [TS${d.code}] ${msg}`);
      }
    }
    expect(violations).toEqual([]);

    // Runtime execution check of gemini/index.ts start(ctx) + isGenerating / isReplyStreaming / isAwaitingSubagentSynthesis
    // in an isolated subprocess so globalThis.window/document mocks never race parallel test files.
    const runtimeDriver = `
      const mockLoc = { pathname: "/app/0f371bf16d2d0898", href: "https://gemini.google.com/app/0f371bf16d2d0898?hl=en", search: "?hl=en" };
      const mockBody = {
        classList: { contains: () => false, toggle: () => {} },
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      const mockDoc = {
        readyState: "complete",
        hidden: false,
        visibilityState: "visible",
        title: "test",
        body: mockBody,
        documentElement: {
          dataset: {},
          getAttribute: () => "dark",
          classList: { contains: () => true, toggle: () => {} },
          querySelector: () => null,
          querySelectorAll: () => [],
        },
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {},
        removeEventListener: () => {},
        createElement: () => ({
          style: {},
          classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false },
          setAttribute: () => {},
          getAttribute: () => null,
          hasAttribute: () => false,
          appendChild: () => {},
          remove: () => {},
          querySelector: () => null,
          querySelectorAll: () => [],
        }),
      };
      globalThis.location = mockLoc;
      globalThis.document = mockDoc;
      globalThis.window = {
        location: mockLoc,
        document: mockDoc,
        addEventListener: () => {},
        removeEventListener: () => {},
        getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
      };
      globalThis.MutationObserver = class { observe() {} disconnect() {} takeRecords() { return []; } };
      globalThis.requestAnimationFrame = () => 1;
      globalThis.cancelAnimationFrame = () => {};
      const geminiMod = await import("./sites/gemini/plugins/gemini/index.ts");
      const plugin = geminiMod.default;
      let providedApi = null;
      const ac = new AbortController();
      plugin.ggDef.start({
        signal: ac.signal,
        settings: {},
        on: () => () => {},
        emit: () => {},
        cleanup: () => {},
        css: () => () => {},
        provide: (_name, api) => { providedApi = api; },
        setInterval: () => 1,
        setTimeout: () => 1,
        clearTimeout: () => {},
        clearInterval: () => {},
      });
      const out = {
        ok: Boolean(providedApi),
        gen: providedApi.isGenerating(),
        curGen: providedApi.isCurrentTurnGenerating(),
        stream: providedApi.isReplyStreaming(),
        awaitSynth: providedApi.isAwaitingSubagentSynthesis(),
      };
      ac.abort();
      console.log(JSON.stringify(out));
      process.exit(0);
    `;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", runtimeDriver],
      cwd: repoRoot,
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const runtimeOut = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(runtimeOut).toEqual({
      ok: true,
      gen: false,
      curGen: false,
      stream: false,
      awaitSynth: false,
    });
  });

  it("v0.2.336: detects subagent status rows nested inside [data-model-response-turn-id] / <message-content>, and holds across >20s All subagents completed & React <section> swaps until synthesis finalizes", () => {
    let statusText = "3 subagents running";
    let showDots = true;
    const makeNestedSubagentResp = (turnId: string) => {
      const dotsEl: any = {
        tagName: "DIV",
        isConnected: true,
        childElementCount: 3,
        hidden: false,
        style: {},
        textContent: "",
        getBoundingClientRect: () => ({ width: 24, height: 16 }),
        getAttribute: (k: string) => (k === "data-testid" ? "subagents-status-row-thinking-indicator" : null),
        hasAttribute: (k: string) => k === "data-testid",
        matches: (sel: string) => sel.includes("subagents-status-row-thinking-indicator"),
        closest: (sel: string) => {
          if (sel.includes("subagent-card") || sel.includes("subagents-status")) return statusRowEl;
          if (sel.includes(".markdown") || sel.includes(".model-response-text")) return null;
          if (sel.includes("data-model-response-turn-id") || sel.includes("message-content")) return wrapperEl;
          return null;
        },
      };
      const statusRowEl: any = {
        tagName: "DIV",
        isConnected: true,
        childElementCount: 6, // > 4 children (icon, dots, text, badges)
        hidden: false,
        style: {},
        get textContent() {
          return statusText;
        },
        getBoundingClientRect: () => ({ width: 180, height: 22 }),
        getAttribute: (k: string) => (k === "data-testid" ? "subagents-status-row" : null),
        hasAttribute: (k: string) => k === "data-testid",
        matches: (sel: string) => sel.includes("subagent"),
        closest: (sel: string) => {
          if (sel.includes("subagent-card") || sel.includes("subagents-status")) return statusRowEl;
          if (sel.includes(".markdown") || sel.includes(".model-response-text")) return null;
          if (sel.includes("data-model-response-turn-id") || sel.includes("message-content")) return wrapperEl;
          return null;
        },
      };
      const mdBodyEl: any = {
        tagName: "DIV",
        classList: { contains: (c: string) => c === "markdown" },
        textContent: "Parking prose while three parallel subagents analyze the 6 documents.",
        closest: (sel: string) => (sel.includes("subagent") || sel.includes("thinking") ? null : null),
      };
      const actionBarEl: any = {
        tagName: "DIV",
        getAttribute: (k: string) => (k === "data-testid" ? "chat-response-action-bar" : null),
      };
      const wrapperEl: any = {
        tagName: "MESSAGE-CONTENT",
        localName: "message-content",
        getAttribute: (k: string) => (k === "data-model-response-turn-id" ? turnId : null),
      };
      const resp: any = {
        tagName: "SECTION",
        isConnected: true,
        getAttribute: (k: string) =>
          k === "data-test-id" ? "model-response" : k === "data-turn-status" ? "settled" : null,
        closest: () => null,
        querySelector: (sel: string) => {
          if (sel.includes("chat-response-action-bar") || sel.includes("message-actions")) return actionBarEl;
          return null;
        },
        querySelectorAll: (sel: string) => {
          if (sel.includes("subagents-status-row-thinking-indicator")) return showDots ? [dotsEl] : [];
          if (sel.includes("subagent")) return [statusRowEl];
          if (sel.includes("data-model-response-turn-id") || sel.includes("markdown")) return [mdBodyEl];
          return [];
        },
      };
      return resp;
    };

    const launchResp1 = makeNestedSubagentResp("client:turn_parking_1");
    let currentResponses = [launchResp1];
    const root: any = {
      querySelectorAll: (sel: string) => (sel.includes("model-response") ? currentResponses : []),
    };

    // Screenshot 1: "3 subagents running" nested inside <message-content data-model-response-turn-id> with 6 children + action bar
    expect(hasRunningSubagents(root, "[data-test-id='model-response']")).toBe(true);
    expect(scopeHasCompletedSubagentsBanner(launchResp1)).toBe(false);

    // Screenshot 2 (21s later): React punctualRefresh swaps <section> & upgrades ID to r_server_1 with "All subagents completed"
    statusText = "All subagents completed";
    showDots = false;
    launchResp1.isConnected = false;
    const launchResp1Swapped = makeNestedSubagentResp("r_server_parking_1");
    currentResponses = [launchResp1Swapped];

    expect(hasRunningSubagents(root, "[data-test-id='model-response']")).toBe(false);
    expect(scopeHasCompletedSubagentsBanner(launchResp1Swapped)).toBe(true);
    // Even after 25s (> 20s default cap) and <section> replacement, launchModelCount=1 + FULL_SUBAGENT_SYNTHESIS_WAIT_MS holds awaiting=true!
    expect(
      hasCompletedSubagentsAwaitingReply(root, {
        modelSel: "[data-test-id='model-response']",
        actionsSel: "[data-testid='chat-response-action-bar']",
        subagentLaunchResp: launchResp1,
        launchModelCount: 1,
        recentTransition: true,
        completedSeenAt: 1_000,
        now: 26_000,
        maxWaitMs: FULL_SUBAGENT_SYNTHESIS_WAIT_MS,
      }),
    ).toBe(true);

    // Once Turn 2 (actual synthesis <model-response>) mounts and finalizes -> awaiting drops to false!
    const synthResp = makeNestedSubagentResp("r_server_synth_2");
    synthResp.querySelectorAll = (sel: string) =>
      sel.includes("markdown")
        ? [{ tagName: "DIV", classList: { contains: () => true }, textContent: "Complete synthesized report.", closest: () => null }]
        : [];
    currentResponses = [launchResp1Swapped, synthResp];
    expect(
      hasCompletedSubagentsAwaitingReply(root, {
        modelSel: "[data-test-id='model-response']",
        actionsSel: "[data-testid='chat-response-action-bar']",
        subagentLaunchResp: launchResp1Swapped,
        launchModelCount: 1,
        recentTransition: true,
        completedSeenAt: 1_000,
        now: 45_000,
        maxWaitMs: FULL_SUBAGENT_SYNTHESIS_WAIT_MS,
      }),
    ).toBe(false);
  });

  it("v0.2.338: absorbs WAITING_FOR_SUBAGENTS and stripped thinking-only intermediate wakeup turns while Turn A displays All subagents completed + action bar, holding awaitingSynthesis until Turn C finalizes", async () => {
    const {
      isSubagentWaitSentinelText,
      isSubagentWaitSentinelResponse,
      isSubagentIntermediateWakeupResponse,
      responseHasSubstantiveBody,
    } = await import("./generationState");

    expect(isSubagentWaitSentinelText("WAITING_FOR_SUBAGENTS")).toBe(true);
    expect(isSubagentWaitSentinelText("Finished thinking 1.4s chevron_right WAITING_FOR_SUBAGENTS")).toBe(true);
    expect(isSubagentWaitSentinelText("已完成思考 2.1s WAITING_FOR_SUBAGENTS.")).toBe(true);
    expect(isSubagentWaitSentinelText("Here is the final synthesized report.")).toBe(false);

    // Build a realistic 3-turn exchange under 1 contentful <user-query>:
    // Turn A (parking prose + subagents-status-row + premature action bar once runningCount hits 0)
    // Turn B (<Automated subagent execution update> outputting WAITING_FOR_SUBAGENTS + settled + action bar)
    // Turn B2 (stripped thinking-only wakeup turn running conversations:read)
    // Turn C (actual final synthesis prose — intentionally shorter than Turn A's parking prose!)
    let docOrder = 0;
    const makeOrderedNode = (base: any) => {
      const ord = ++docOrder;
      base._ord = ord;
      base.compareDocumentPosition = (other: any) => (other && other._ord > ord ? 4 : 2);
      return base;
    };

    const userPrompt = makeOrderedNode({
      tagName: "SECTION",
      textContent: "@Webcodex @Ego (Lite) Mcp 使用agents并行处理任务!",
    });

    let turnAStatusText = "1 of 3 subagents running";
    let turnAShowActionBar = false;
    const turnA = makeOrderedNode({
      tagName: "SECTION",
      isConnected: true,
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      closest: () => null,
      querySelector: (sel: string) => {
        if (sel.includes("chat-response-action-bar") && turnAShowActionBar) return { tagName: "DIV" };
        return null;
      },
      querySelectorAll: (sel: string) => {
        if (sel.includes("message-content") || sel.includes("markdown")) {
          return [
            {
              tagName: "DIV",
              textContent:
                "正在并行深入核查以下三个关键维度：1) 侧边栏原生徽章 DOM 与 Relay 状态；2) 跨标签页广播与租约；3) 子代理防误响提示音链路。",
              closest: () => null,
            },
          ];
        }
        if (sel.includes("subagent")) {
          return [
            {
              tagName: "DIV",
              childElementCount: 1,
              textContent: turnAStatusText,
              matches: (s: string) => s.includes("subagent"),
              closest: () => null,
              getAttribute: () => null,
              hasAttribute: () => false,
            },
          ];
        }
        return [];
      },
    });

    const turnBSentinel = makeOrderedNode({
      tagName: "SECTION",
      isConnected: true,
      textContent: "Finished thinking 1.2s WAITING_FOR_SUBAGENTS",
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      closest: () => null,
      querySelector: (sel: string) => (sel.includes("chat-response-action-bar") ? { tagName: "DIV" } : null),
      querySelectorAll: (sel: string) => {
        if (sel.includes("markdown") || sel.includes("message-content")) {
          return [{ tagName: "DIV", textContent: "WAITING_FOR_SUBAGENTS", closest: () => null }];
        }
        return [];
      },
    });

    const turnB2ThinkingOnly = makeOrderedNode({
      tagName: "SECTION",
      isConnected: true,
      textContent: "Finished thinking 2.4s",
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      closest: () => null,
      querySelector: (sel: string) => (sel.includes("chat-response-action-bar") ? { tagName: "DIV" } : null),
      querySelectorAll: (sel: string) => {
        if (sel.includes("markdown") || sel.includes("message-content")) {
          return [{ tagName: "DIV", textContent: "Finished thinking 2.4s", closest: () => null }];
        }
        return [];
      },
    });

    expect(isSubagentWaitSentinelResponse(turnBSentinel)).toBe(true);
    expect(responseHasSubstantiveBody(turnBSentinel)).toBe(false);
    // Even with chat-response-action-bar mounted, WAITING_FOR_SUBAGENTS MUST NOT be considered truly finalized!
    expect(responseIsTrulyFinalized(turnBSentinel, "[data-testid='chat-response-action-bar']")).toBe(false);
    expect(isSubagentIntermediateWakeupResponse(turnB2ThinkingOnly, { inSubagentExchange: true })).toBe(true);
    expect(isSubagentIntermediateWakeupResponse(turnB2ThinkingOnly, { inSubagentExchange: false })).toBe(false);

    let currentResponses: any[] = [turnA, turnBSentinel, turnB2ThinkingOnly];
    const root = {
      querySelector: () => null,
      querySelectorAll: (sel: string) => {
        if (sel === "[data-test-id='model-response']") return currentResponses;
        if (sel.includes("user-query")) return [userPrompt];
        return [];
      },
    } as unknown as ParentNode;

    // 1) Even after 2 intermediate wakeup turns mounted after Turn A, hasRunningSubagents STILL finds Turn A's running banner!
    expect(
      hasRunningSubagents(root, "[data-test-id='model-response']", {
        userSel: "[data-test-id='user-query']",
      }),
    ).toBe(true);

    // 2) Subagent 3 finishes -> Turn A flips to "All subagents completed" AND mounts chat-response-action-bar immediately,
    //    while Turn B / Turn B2 are still the tail before Turn C mounts (at t=35s > 20s): MUST STILL HOLD awaiting=true!
    turnAStatusText = "All subagents completed";
    turnAShowActionBar = true;
    expect(
      hasCompletedSubagentsAwaitingReply(root, {
        modelSel: "[data-test-id='model-response']",
        userSel: "[data-test-id='user-query']",
        actionsSel: "[data-testid='chat-response-action-bar']",
        subagentLaunchResp: turnA,
        launchModelCount: 1,
        absorbedModelCount: 3,
        awaitingSynthesis: true,
        recentTransition: true,
        completedSeenAt: 1_000,
        now: 36_000,
        maxWaitMs: FULL_SUBAGENT_SYNTHESIS_WAIT_MS,
      }),
    ).toBe(true);

    // 3) Turn C mounts with finalized synthesis (shorter than Turn A's parking prose!) -> awaiting cleanly releases to false!
    const turnCSynthesis = makeOrderedNode({
      tagName: "SECTION",
      isConnected: true,
      textContent: "全部修复并验收通过。",
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      closest: () => null,
      querySelector: (sel: string) => (sel.includes("chat-response-action-bar") ? { tagName: "DIV" } : null),
      querySelectorAll: (sel: string) =>
        sel.includes("markdown")
          ? [{ tagName: "DIV", textContent: "全部修复并验收通过。", closest: () => null }]
          : [],
    });
    currentResponses = [turnA, turnBSentinel, turnB2ThinkingOnly, turnCSynthesis];
    expect(
      hasCompletedSubagentsAwaitingReply(root, {
        modelSel: "[data-test-id='model-response']",
        userSel: "[data-test-id='user-query']",
        actionsSel: "[data-testid='chat-response-action-bar']",
        subagentLaunchResp: turnA,
        launchModelCount: 1,
        absorbedModelCount: 3,
        awaitingSynthesis: true,
        recentTransition: true,
        completedSeenAt: 1_000,
        now: 42_000,
        maxWaitMs: FULL_SUBAGENT_SYNTHESIS_WAIT_MS,
      }),
    ).toBe(false);
  });

  it("v0.2.340/v0.2.344: detects live invoke_subagent wire launches without matching historical Turn History / lmPrefixBlocks echoes or markdown prose and holds pre-subagent parking replies for PRE_SUBAGENT_ROW_SETTLE_MS", () => {
    // 1. Wire matcher matches active tool dispatches / structured running counts, NOT historical Turn History / lmPrefixBlocks echoes or markdown mentions
    expect(hasLiveSubagentLaunchInWireChunk('\\"toolName\\":\\"default_api:invoke_subagent\\"')).toBe(true);
    expect(hasLiveSubagentLaunchInWireChunk('"functionName":"invoke_subagent"')).toBe(true);
    expect(hasLiveSubagentLaunchInWireChunk('"dispatchedSubagentRunningCount":2')).toBe(true);
    expect(hasLiveSubagentLaunchInWireChunk('"suppressCompleteForSubagents":true')).toBe(true);
    expect(
      hasLiveSubagentLaunchInWireChunk(
        '["Turn History","Tool response for default_api:invoke_subagent:\\nCreated internal conversation in channel GEMINI_APP with ID: c_815141333e99bc09"]',
      ),
    ).toBe(false);
    expect(
      hasLiveSubagentLaunchInWireChunk(
        '{"dispatchedSubagentTotalCount":2,"dispatchedSubagentRunningCount":0,"suppressCompleteForSubagents":false}',
      ),
    ).toBe(false);
    expect(
      SUBAGENT_LAUNCH_WIRE_RE.test(
        "You can call `default_api:invoke_subagent` in your skill when >= 2 independent angles need research.",
      ),
    ).toBe(false);

    // 2. Collapsed-thinking + short parking prose + action bar mounted BEFORE subagents-status-row mounts
    const thinkingNode = { tagName: "DIV", textContent: "Investigated root causes for update log display issues. 2m 46s" };
    const markdownNode = {
      tagName: "DIV",
      textContent: "正在从版本水位与多标签 GM 存储对账链路、Shadow DOM 弹窗挂载与更新日志渲染管线两个维度并行深挖更新日志 Toast。",
      closest: () => null,
    };
    const parkingResp: any = {
      tagName: "SECTION",
      isConnected: true,
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      closest: () => null,
      querySelector: (sel: string) => {
        if (sel.includes("subagent")) return null; // subagents-status-row not mounted yet at t=0ms!
        if (sel.includes("chat-turn-thinking") || sel.includes("spark-thinking-steps")) return thinkingNode;
        if (sel.includes("chat-response-action-bar") || sel.includes("message-actions")) return { tagName: "DIV" };
        return null;
      },
      querySelectorAll: (sel: string) => (sel.includes("markdown") ? [markdownNode] : []),
    };

    expect(responseLooksLikePreSubagentParkingReply(parkingResp)).toBe(true);
    expect(
      computeSettleDelayMs({
        sawSubagentsInTurn: false,
        subagentLaunchResp: null,
        lastResp: parkingResp,
        responseActionsSel: "[data-testid='chat-response-action-bar']",
      }),
    ).toBe(PRE_SUBAGENT_ROW_SETTLE_MS);
    expect(PRE_SUBAGENT_ROW_SETTLE_MS).toBeGreaterThanOrEqual(1200);

    // Long regular replies (> 320 chars) keep normal 200ms DEFAULT_SETTLE_MS so normal chats are never delayed
    markdownNode.textContent = "详细分析结论：".repeat(60);
    expect(responseLooksLikePreSubagentParkingReply(parkingResp)).toBe(false);
    expect(
      computeSettleDelayMs({
        sawSubagentsInTurn: false,
        subagentLaunchResp: null,
        lastResp: parkingResp,
        responseActionsSel: "[data-testid='chat-response-action-bar']",
      }),
    ).toBe(DEFAULT_SETTLE_MS);

    // Source contract: hidden-tab queueMicrotask 0ms path only fires when delayMs <= SETTLE_MS
    const geminiIdxSrc = readFileSync(resolve(HERE, "./index.ts"), "utf8");
    expect(geminiIdxSrc).toContain("delayMs <= SETTLE_MS");
    expect(geminiIdxSrc).toContain('ctx.on("net:subagent-launch"');
    expect(geminiIdxSrc).toContain("tailSubSnap?.hasDispatchedSubagentToolCall === true");
  });

  it("v0.2.343: resolves background completion from live Relay RecordSource even when React 19 defers Fiber re-render and DOM action-bar paint in a hidden tab", () => {
    const turnId = "assistant_lamda_Turn:c_19ccd96177ff5a78:r_bg_settled";
    const relayStoreMap = new Map<string, any>([
      [
        turnId,
        {
          id: turnId,
          conversationId: "c_19ccd96177ff5a78",
          clientGenerationState: null,
          requestTimestampMicros: 1798883300000000,
          response: { __ref: "resp:bg_1" },
        },
      ],
      [
        "resp:bg_1",
        {
          finalResponse: undefined,
          responseTimestampMicros: 1798883312000000,
          selectedResponseId: "rc_bg_1",
          modelResponses: { __refs: ["mr:bg_1"] },
          debugInfo: { toolsDebugOutput: JSON.stringify({ e2eMs: 12000, steps: 1 }) },
        },
      ],
      [
        "mr:bg_1",
        {
          responseId: "rc_bg_1",
          completeness: { state: "STATE_COMPLETE" },
        },
      ],
    ]);
    const relayEnv = {
      getStore: () => ({
        getSource: () => ({
          get: (k: string) => relayStoreMap.get(k) ?? null,
        }),
      }),
    };

    // Stale uncommitted React Fiber props/memoCache from BEFORE StreamGenerate ended while hidden:
    // xo still claims isSettled=false & isAwaitingTurnPunctualRefresh=true, and memoCache turnPropObj
    // still claims clientGenerationState="STREAMING" with finalResponse=false!
    const staleXo = {
      conversationId: "c_19ccd96177ff5a78",
      turnId,
      requestId: "r_bg_settled",
      isSettled: false,
      isFailed: false,
      isStopped: false,
      isAwaitingTurnPunctualRefresh: true,
      hasStreamedInMount: true,
      timestampMs: 1798883300000,
    };
    const staleTurnPropObj = {
      id: turnId,
      clientGenerationState: "STREAMING",
      requestTimestampMicros: 1798883300000000,
      response: { finalResponse: false },
    };
    const fiberNode = {
      memoizedProps: { value: staleXo },
      dependencies: { firstContext: { memoizedValue: { environment: relayEnv }, next: null } },
      updateQueue: { memoCache: { data: [[staleTurnPropObj]] } },
      return: null,
    };

    const markdownBody = {
      tagName: "DIV",
      textContent: "后台标签页回复已完成，即使 React 尚未挂载底部按钮也能立即被 Relay Store 识别。",
      closest: () => null,
    };
    const staleDots = {
      tagName: "DIV",
      isConnected: true,
      getAttribute: (k: string) => (k === "data-testid" ? "thinking-dots-animation" : null),
      hasAttribute: () => false,
      closest: () => null,
      getBoundingClientRect: () => ({ width: 16, height: 16 }),
    };
    const hiddenResp: any = {
      tagName: "SECTION",
      isConnected: true,
      __reactFiber$bgtest: fiberNode,
      // DOM data-turn-status is still "streaming" and ChatResponseActionBar has NOT painted yet!
      getAttribute: (k: string) => (k === "data-turn-status" ? "streaming" : null),
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: (sel: string) => {
        if (sel.includes("markdown")) return [markdownBody];
        if (sel.includes("thinking-dots-animation")) return [staleDots];
        return [];
      },
    };
    const fakeRoot: any = {
      querySelector: () => null,
      querySelectorAll: (sel: string) => (sel.includes("model-response") ? [hiddenResp] : []),
    };

    const snap = readIslandElementTurnSnapshot(hiddenResp);
    expect(snap).not.toBeNull();
    expect(snap?.isSettled).toBe(true);
    expect(snap?.isHandedOff).toBe(false);
    expect(snap?.isActivelyStreaming).toBe(false);
    expect(snap?.isTerminal).toBe(true);
    expect(responseIsTrulyFinalized(hiddenResp, "[data-testid='chat-response-action-bar']")).toBe(true);
    expect(
      hasActiveThinkingOrToolCall(
        fakeRoot,
        "[data-test-id='model-response']",
        "[data-testid='chat-response-action-bar']",
      ),
    ).toBe(false);
    // Short Relay-settled non-subagent reply keeps 200ms DEFAULT_SETTLE_MS so hidden 0ms microtask runs!
    expect(responseLooksLikePreSubagentParkingReply(hiddenResp)).toBe(false);
    expect(
      computeSettleDelayMs({
        sawSubagentsInTurn: false,
        subagentLaunchResp: null,
        lastResp: hiddenResp,
        responseActionsSel: "[data-testid='chat-response-action-bar']",
      }),
    ).toBe(DEFAULT_SETTLE_MS);

    // Conversely, if Relay RecordSource ITSELF says HANDED_OFF (active client MCP tool call), it stays live!
    relayStoreMap.set(turnId, {
      ...relayStoreMap.get(turnId),
      clientGenerationState: "HANDED_OFF",
    });
    relayStoreMap.set("resp:bg_1", {
      ...relayStoreMap.get("resp:bg_1"),
      finalResponse: false,
    });
    const handoffSnap = readIslandElementTurnSnapshot(hiddenResp);
    expect(handoffSnap?.isHandedOff).toBe(true);
    expect(handoffSnap?.isSettled).toBe(false);
    expect(responseIsTrulyFinalized(hiddenResp, "[data-testid='chat-response-action-bar']")).toBe(false);
  });

  it("v0.2.344: recognizes terminal <follow-up> / <elicitations> chips as settled final replies and excludes own-tab / pre-reload hydrated cross-tab synthesis echoes", () => {
    const followUpChip = { tagName: "FOLLOW-UP", textContent: "Yes" };
    const thinkingNode = { tagName: "MODEL-THOUGHTS", textContent: "分析了插件挂载差异 27m 54s" };
    const shortBody = {
      tagName: "DIV",
      textContent: "已定位角标原因，需要一并升级清理逻辑吗？",
      closest: () => null,
    };
    const finalRespWithFollowUp: any = {
      tagName: "MODEL-RESPONSE",
      isConnected: true,
      getAttribute: () => null,
      closest: () => null,
      querySelector: (sel: string) => {
        if (sel.includes("follow-up")) return followUpChip;
        if (sel.includes("model-thoughts")) return thinkingNode;
        if (sel.includes("message-actions")) return { tagName: "MESSAGE-ACTIONS" };
        return null;
      },
      querySelectorAll: (sel: string) => (sel.includes("markdown") ? [shortBody] : []),
    };

    expect(responseHasTerminalFollowUpChips(finalRespWithFollowUp)).toBe(true);
    expect(responseLooksLikePreSubagentParkingReply(finalRespWithFollowUp)).toBe(false);
    expect(
      computeSettleDelayMs({
        sawSubagentsInTurn: false,
        subagentLaunchResp: null,
        lastResp: finalRespWithFollowUp,
        responseActionsSel: "message-actions",
      }),
    ).toBe(DEFAULT_SETTLE_MS);

    const geminiIdxSrc = readFileSync(resolve(HERE, "./index.ts"), "utf8");
    const bqIdxSrc = readFileSync(resolve(HERE, "../betterQueue/index.ts"), "utf8");
    expect(geminiIdxSrc).toContain("excludeOwnTab: true");
    expect(geminiIdxSrc).toContain("excludeHydratedBoot: true");
    expect(geminiIdxSrc).toContain("subagentWorkflowByConv.delete(uKey)");
    expect(bqIdxSrc).toContain("isTailSettledWithFollowUpChips()");
  });
});
