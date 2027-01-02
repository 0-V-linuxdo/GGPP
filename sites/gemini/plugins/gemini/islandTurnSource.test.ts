import { describe, expect, test } from "bun:test";
import { promoteAliasedStorageKeys, readIslandElementTurnSnapshot, resolveLogicalModelGroup } from "./islandTurnSource";
import { findThinkingAnchor } from "../responseTimer/helpers";

describe("islandTurnSource webpage-source Neon Island TurnContext & Fiber timing", () => {
  test("extracts Xo TurnContext from Qa.Provider on model-response and ChatTurnView memoCache on user-query", () => {
    const xo = {
      conversationId: "c_abc123def456",
      turnId: "r_1122334455667788",
      requestId: "r_1122334455667788",
      identity: { requestId: "r_1122334455667788", responseId: "rc_9988776655443322" },
      worldGenClientTurnId: "4f2a8b10-1234-4abc-89de-001122334455",
      timestampMs: 1798280000123,
      hasStreamedInMount: false,
      isColdLoadedTurn: true,
      isPersistedTurn: true,
      isSettled: true,
      isFailed: false,
      isStopped: false,
      streamTelemetry: { e2eMs: 14500 },
    };

    const modelEl: any = {
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      querySelector: () => null,
      __reactFiber$neon19: {
        memoizedProps: {},
        return: { memoizedProps: { value: xo }, return: null },
      },
    };
    const mSnap = readIslandElementTurnSnapshot(modelEl);
    expect(mSnap?.turnId).toBe("r_1122334455667788");
    expect(mSnap?.responseId).toBe("rc_9988776655443322");
    expect(mSnap?.clientTurnId).toBe("4f2a8b10-1234-4abc-89de-001122334455");
    expect(mSnap?.timestampMs).toBe(1798280000123);
    expect(mSnap?.isHistoricalColdLoad).toBe(true);
    expect(mSnap?.isTerminal).toBe(true);
    expect(mSnap?.serverE2eMs).toBe(14500);

    const userEl: any = {
      getAttribute: () => null,
      querySelector: () => null,
      __reactFiber$neon19: {
        memoizedProps: {},
        return: {
          memoizedProps: {},
          updateQueue: { memoCache: { data: [[null, xo]] } },
          return: null,
        },
      },
    };
    const uSnap = readIslandElementTurnSnapshot(userEl);
    expect(uSnap?.turnId).toBe("r_1122334455667788");
    expect(uSnap?.timestampMs).toBe(1798280000123);
  });

  test("promotes optimistic clientLocalTurnId keys onto permanent server responseId/turnId keys and isolates flat subagent turns", () => {
    const store: Record<string, number> = { "conv:m:id:4f2a8b10-1234-4abc-89de-001122334455": 12400 };
    const res = promoteAliasedStorageKeys(
      store,
      ["rc_9988776655443322", "conv:m:id:rc_9988776655443322"],
      ["rc_9988776655443322", "conv:m:id:rc_9988776655443322", "conv:m:id:4f2a8b10-1234-4abc-89de-001122334455"],
    );
    expect(res.value).toBe(12400);
    expect(res.promoted).toBe(true);
    expect(store["rc_9988776655443322"]).toBe(12400);

    const u1 = {} as HTMLElement;
    const m1a = {} as HTMLElement;
    const m1b = {} as HTMLElement;
    const grp = resolveLogicalModelGroup(m1b, {
      SEL: { conversationTurn: "", modelResponse: "section", userQuery: "section" } as any,
      qa: () => [],
      messages: () => [
        { role: "user", el: u1 },
        { role: "model", el: m1a },
        { role: "model", el: m1b },
      ],
    });
    expect(grp.subIndex).toBe(1);
    expect(grp.ownerUserEl).toBe(u1);
    expect(grp.groupModels).toEqual([m1a, m1b]);
  });

  test("anchors ResponseTimer pill on Neon Island structured-thinking-card-toggle after chat-turn-thinking unmounts", () => {
    const toggleBtn: any = { tagName: "BUTTON", dataset: { testid: "structured-thinking-card-toggle" } };
    const root: any = {
      querySelector: (sel: string) => (sel.includes("structured-thinking-card-toggle") ? toggleBtn : null),
    };
    const anchor = findThinkingAnchor(root);
    expect(anchor?.el).toBe(toggleBtn);
    expect(anchor?.isThinking).toBe(true);
  });

  test("v0.2.264: suppresses partial single-RPC e2eMs (9.6s) on multi-step MCP actuation turns, extracts Relay microsecond wall duration, and keeps normal follow-up turn e2eMs", () => {
    const startMs = 1798300974000; // 18:42:54
    const endMs = startMs + (1 * 3600 + 59 * 60 + 6) * 1000; // 20:42:00 (~2h multi-step MCP turn)

    // 1. Multi-step @Ego(lite) MCP @Webcodex turn on ChatTranscript (no responseTimestampMicros, final RPC e2eMs = 9600)
    const mcpTurnRecord = {
      id: "r_mcp_arc_match_282",
      timestamp: new Date(startMs).toISOString(),
      parentTurnIdentifiers: { parentRequestId: "r_prev", parentResponseId: "rc_prev" },
      response: {
        finalToolInvocations: [
          { toolProcessingState: { toolId: "custom_mcp__webcodex:run_shell", state: "STATE_FINISHED" } },
        ],
        statusUpdateResponses: [],
      },
    };
    const mcpXo = {
      conversationId: "c_arc_zen",
      turnId: "r_mcp_arc_match_282",
      requestId: "r_mcp_arc_match_282",
      timestampMs: startMs,
      isSettled: true,
      isColdLoadedTurn: true,
      toolsDebugOutput: JSON.stringify({ ttftMs: 1200, e2eMs: 9600, steps: 1 }),
    };
    const mcpEl: any = {
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      querySelector: () => null,
      __reactFiber$neon19: {
        memoizedProps: {},
        return: {
          memoizedProps: { value: mcpXo },
          updateQueue: { memoCache: { data: [[mcpTurnRecord, mcpXo]] } },
          return: null,
        },
      },
    };
    const mcpSnap = readIslandElementTurnSnapshot(mcpEl);
    expect(mcpSnap?.isMultiStepActuationTurn).toBe(true);
    expect(mcpSnap?.rawServerE2eMs).toBe(9600);
    expect(mcpSnap?.serverE2eMs).toBeUndefined();

    // 2. Relay store with requestTimestampMicros + responseTimestampMicros recovers exact ~2h wall duration
    const storeMap = new Map<string, any>([
      [
        "r_mcp_relay_2h",
        {
          id: "r_mcp_relay_2h",
          requestTimestampMicros: String(startMs * 1000),
          parentTurnIdentifiers: { __ref: "r_mcp_relay_2h:parent" },
          response: { __ref: "r_mcp_relay_2h:resp" },
        },
      ],
      [
        "r_mcp_relay_2h:resp",
        {
          responseTimestampMicros: String(endMs * 1000),
          finalToolInvocations: { __refs: ["r_mcp_relay_2h:tool0"] },
        },
      ],
      [
        "r_mcp_relay_2h:tool0",
        {
          toolProcessingState: { toolId: "custom_mcp__ego:ego_run_script", state: "STATE_FINISHED" },
        },
      ],
    ]);
    const relayEnv = {
      getStore: () => ({
        getSource: () => ({ get: (id: string) => storeMap.get(id) }),
      }),
    };
    const relayEl: any = {
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      querySelector: () => null,
      __reactFiber$neon19: {
        memoizedProps: {},
        dependencies: { firstContext: { memoizedValue: { environment: relayEnv }, next: null } },
        return: {
          memoizedProps: {
            value: {
              turnId: "r_mcp_relay_2h",
              timestampMs: startMs,
              isSettled: true,
              toolsDebugOutput: JSON.stringify({ e2eMs: 9600 }),
            },
          },
          return: null,
        },
      },
    };
    const relaySnap = readIslandElementTurnSnapshot(relayEl);
    expect(relaySnap?.isMultiStepActuationTurn).toBe(true);
    expect(relaySnap?.responseTimestampMs).toBe(endMs);
    expect(relaySnap?.relayWallDurationMs).toBe(endMs - startMs);
    expect(relaySnap?.serverE2eMs).toBe(endMs - startMs);

    // 3. Normal Turn #2 single-RPC reply (has conversational parentTurnIdentifiers + google_search, steps: 1) keeps e2eMs!
    const normalTurn2 = {
      id: "r_normal_turn2",
      timestamp: new Date(startMs).toISOString(),
      parentTurnIdentifiers: { parentRequestId: "r_turn1", parentResponseId: "rc_turn1" },
      response: {
        finalToolInvocations: [{ toolProcessingState: { toolId: "google_search", state: "STATE_FINISHED" } }],
      },
    };
    const normalEl: any = {
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      querySelector: () => null,
      __reactFiber$neon19: {
        memoizedProps: {},
        return: {
          memoizedProps: {
            value: {
              turnId: "r_normal_turn2",
              timestampMs: startMs,
              isSettled: true,
              toolsDebugOutput: JSON.stringify({ e2eMs: 8400, toolCalls: 1, steps: 1 }),
            },
          },
          updateQueue: { memoCache: { data: [[normalTurn2]] } },
          return: null,
        },
      },
    };
    const normalSnap = readIslandElementTurnSnapshot(normalEl);
    expect(normalSnap?.isMultiStepActuationTurn).toBe(false);
    expect(normalSnap?.serverE2eMs).toBe(8400);
  });

  test("treats HANDED_OFF client MCP turns (Xn('HANDED_OFF') === 'settled') and mid-turn reloads as actively streaming", () => {
    const startMs = Date.now() - 312_000; // 5m 12s ago (e.g. 22:12 -> 22:17)
    const handedOffTurn = {
      id: "r_handed_off_webcodex",
      timestamp: new Date(startMs).toISOString(),
      clientGenerationState: "HANDED_OFF",
      response: {
        finalResponse: false,
        responseAborted: false,
        responseFailed: false,
      },
    };
    const handedOffEl: any = {
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      querySelector: (sel: string) => {
        if (sel.includes("chat-response-action-bar")) return null;
        if (sel.includes("thinking-dots-animation")) return { textContent: "" };
        if (sel.includes("spark-thinking-steps-header")) return { textContent: "Thinking it through..." };
        return null;
      },
      __reactFiber$neon19: {
        memoizedProps: {},
        return: {
          memoizedProps: {
            value: {
              turnId: "r_handed_off_webcodex",
              timestampMs: startMs,
              isSettled: true,
              isColdLoadedTurn: true,
              hasStreamedInMount: false,
            },
          },
          updateQueue: { memoCache: { data: [[handedOffTurn]] } },
          return: null,
        },
      },
    };
    const snap = readIslandElementTurnSnapshot(handedOffEl);
    expect(snap).not.toBeNull();
    expect(snap?.isHandedOff).toBe(true);
    expect(snap?.isSettled).toBe(false);
    expect(snap?.turnStatus).toBe("streaming");
    expect(snap?.isTerminal).toBe(false);
    expect(snap?.isHistoricalColdLoad).toBe(false);
    expect(snap?.isActivelyStreaming).toBe(true);
    expect(snap?.timestampMs).toBe(startMs);
  });

  test("v0.2.266: preserves serverE2eMs when StructuredThinkingCard_turn omits toolProcessingState.toolId and traverses past ChatTurnView turnRef to ChatTurnExchangeRow", () => {
    const startMs = Date.now() - 45_000;
    const searchTurnNoToolId = {
      id: "r_search_no_toolid",
      timestamp: new Date(startMs).toISOString(),
      statusUpdateResponses: [
        {
          toolProcessingState: {
            state: "STATE_FINISHED",
            toolData: {
              toolDisplayName: "Google Search",
              toolThoughtHeader: "Searching the web",
            },
          },
        },
      ],
      response: {
        finalResponse: true,
      },
    };
    const searchEl: any = {
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      querySelector: () => null,
      __reactFiber$neon19: {
        memoizedProps: {},
        return: {
          memoizedProps: {
            turnRef: {},
            value: {
              turnId: "assistant_lamda_Turn:c_abc:r_search_no_toolid",
              timestampMs: startMs,
              isSettled: true,
              toolsDebugOutput: JSON.stringify({ e2eMs: 11250, toolCalls: 2, steps: 2 }),
            },
          },
          updateQueue: { memoCache: { data: [[searchTurnNoToolId]] } },
          return: null,
        },
      },
    };
    const searchSnap = readIslandElementTurnSnapshot(searchEl);
    expect(searchSnap?.isMultiStepActuationTurn).toBe(false);
    expect(searchSnap?.serverE2eMs).toBe(11250);

    // ChatTurnView has `turnRef`, parent ChatTurnExchangeRow has `dispatchedSubagentRunningCount: 2` + `isAwaitingTurnPunctualRefresh: true`
    const subagentEl: any = {
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      querySelector: () => null,
      __reactFiber$neon19: {
        memoizedProps: {},
        return: {
          // ChatTurnView fiber (has turnRef!)
          memoizedProps: {
            turnRef: {},
            value: {
              turnId: "r_subagent_turn",
              timestampMs: startMs,
              isSettled: true,
              isAwaitingTurnPunctualRefresh: true,
            },
          },
          return: {
            // ChatTurnExchangeRow fiber
            memoizedProps: {
              exchange: { id: "ex_1" },
              dispatchedSubagentRunningCount: 2,
              dispatchedSubagentTotalCount: 3,
            },
            return: null,
          },
        },
      },
    };
    const subSnap = readIslandElementTurnSnapshot(subagentEl);
    expect(subSnap?.dispatchedSubagentRunningCount).toBe(2);
    expect(subSnap?.dispatchedSubagentTotalCount).toBe(3);
    expect(subSnap?.isAwaitingTurnPunctualRefresh).toBe(true);
    expect(subSnap?.isSettled).toBe(false);
    expect(subSnap?.isActivelyStreaming).toBe(true);
  });

  test("v0.2.267: survives Firefox Nightly Gecko Xray foreign arrays (Array.isArray === false, .map throws) and detects Webcodex via toolDisplayName", () => {
    const startMs = Date.now() - 55 * 60_000;
    const makeFirefoxWaivedArray = (items: any[]) => {
      const foreign: any = { length: items.length };
      for (let i = 0; i < items.length; i++) foreign[i] = items[i];
      foreign.slice = () => items.slice();
      foreign.map = () => {
        throw new Error('Permission denied to access property "call"');
      };
      return foreign;
    };

    const xrayTurn = {
      id: "assistant_lamda_Turn:c_ff_267:r_ff_2243",
      timestamp: new Date(startMs).toISOString(),
      clientGenerationState: "HANDED_OFF",
      response: {
        finalResponse: false,
        statusUpdateResponses: makeFirefoxWaivedArray([
          {
            toolProcessingState: {
              state: "STATE_IN_PROGRESS",
              toolData: {
                toolDisplayName: "Webcodex",
                toolThoughtHeader: "Running script",
              },
            },
          },
        ]),
      },
    };
    const xrayXo = {
      turnId: "assistant_lamda_Turn:c_ff_267:r_ff_2243",
      timestampMs: startMs,
      isSettled: true,
      toolsDebugOutput: JSON.stringify({ e2eMs: 5600, toolCalls: 1, steps: 1 }),
    };
    const xrayEl: any = {
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      querySelector: () => null,
      wrappedJSObject: {
        __reactFiber$ff135: {
          memoizedProps: {},
          return: {
            memoizedProps: { value: xrayXo },
            updateQueue: {
              memoCache: {
                data: makeFirefoxWaivedArray([makeFirefoxWaivedArray([xrayTurn, xrayXo])]),
              },
            },
            return: null,
          },
        },
      },
    };

    const snap = readIslandElementTurnSnapshot(xrayEl);
    expect(snap).not.toBeNull();
    expect(snap?.timestampMs).toBe(startMs);
    expect(snap?.isHandedOff).toBe(true);
    expect(snap?.isSettled).toBe(false);
    expect(snap?.isActivelyStreaming).toBe(true);
    expect(snap?.isMultiStepActuationTurn).toBe(true);
    expect(snap?.serverE2eMs).toBeUndefined();
  });

  test("v0.2.268: extracts Main-Chat ClientConversation.timestamp (conversationUpdatedTimestampMs) and debugInfo.lmPrefixBlocks Completed At (debugCompletionTimestampMs) when responseTimestampMicros is null", () => {
    const startMs = new Date("2026-12-27T15:47:51Z").getTime(); // Dec 27 23:47 UTC+8
    const convEndMs = new Date("2026-12-27T16:23:11Z").getTime(); // Dec 28 00:23 UTC+8 (35m 20s later)
    const toolCompletedMs = new Date("2026-12-27T16:23:06Z").getTime();
    const relayStore = new Map<string, any>([
      [
        "client:assistant_lamda_ClientConversation:c_51359461e5d644d4",
        {
          conversationId: "c_51359461e5d644d4",
          conversationState: "CLIENT_CONVERSATION_STATE_IDLE",
          clientIsPending: false,
          timestamp: new Date(convEndMs).toISOString(),
        },
      ],
      [
        "assistant_lamda_Turn:c_51359461e5d644d4:r_v267_reply",
        {
          id: "assistant_lamda_Turn:c_51359461e5d644d4:r_v267_reply",
          conversationId: "c_51359461e5d644d4",
          timestamp: new Date(startMs).toISOString(),
          response: {
            finalResponse: true,
            responseTimestampMicros: null,
            statusUpdateResponses: [
              {
                toolProcessingState: {
                  state: "STATE_FINISHED",
                  toolData: { toolDisplayName: "Webcodex", toolThoughtHeader: "Running script" },
                },
              },
            ],
            debugInfo: {
              toolsDebugOutput: JSON.stringify({ e2eMs: 5000, toolCalls: 12, steps: 12 }),
              lmPrefixBlocks: [
                {
                  title: "Turn History",
                  content: `Created At: 2026-12-27T16:23:03Z\nCompleted At: ${new Date(toolCompletedMs).toISOString()}\nTool response for memory_save`,
                },
              ],
            },
          },
        },
      ],
    ]);
    const relayEnv = {
      getStore: () => ({
        getSource: () => ({
          get: (id: string) => relayStore.get(id) ?? null,
        }),
      }),
    };
    const settledMcpEl: any = {
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      querySelector: () => null,
      __reactFiber$neon19: {
        memoizedProps: {},
        dependencies: { firstContext: { memoizedValue: { environment: relayEnv }, next: null } },
        return: {
          memoizedProps: {
            value: {
              turnId: "assistant_lamda_Turn:c_51359461e5d644d4:r_v267_reply",
              timestampMs: startMs,
              isSettled: true,
              isLatestTurn: true,
              toolsDebugOutput: JSON.stringify({ e2eMs: 5000, toolCalls: 12, steps: 12 }),
            },
          },
          return: null,
        },
      },
    };

    const snap = readIslandElementTurnSnapshot(settledMcpEl);
    expect(snap).not.toBeNull();
    expect(snap?.isTerminal).toBe(true);
    expect(snap?.isMultiStepActuationTurn).toBe(true);
    expect(snap?.responseTimestampMs).toBeUndefined();
    expect(snap?.conversationUpdatedTimestampMs).toBe(convEndMs);
    expect(snap?.debugCompletionTimestampMs).toBe(toolCompletedMs + 5000);
  });

  test("v0.2.340: detects hasDispatchedSubagentToolCall from finalToolInvocations and lmPrefixBlocks before ChatTurnExchangeRow counts update", () => {
    const relayStore = new Map<string, any>([
      [
        "assistant_lamda_Turn:c_b7fb282c66704160:r_b858459d004a52b3",
        {
          id: "assistant_lamda_Turn:c_b7fb282c66704160:r_b858459d004a52b3",
          conversationId: "c_b7fb282c66704160",
          response: {
            finalResponse: true,
            finalToolInvocations: [
              {
                toolProcessingState: {
                  state: "STATE_FINISHED",
                  toolName: "default_api:invoke_subagent",
                },
              },
            ],
            debugInfo: {
              lmPrefixBlocks: [
                {
                  title: "Turn History",
                  content:
                    "Tool response for invoke_subagent:\nCreated internal conversation in channel GEMINI_APP with ID: c_815141333e99bc09",
                },
              ],
            },
          },
        },
      ],
    ]);
    const relayEnv = {
      getStore: () => ({
        getSource: () => ({
          get: (id: string) => relayStore.get(id) ?? null,
        }),
      }),
    };
    const launchEl: any = {
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      querySelector: () => null,
      __reactFiber$neon19: {
        memoizedProps: {},
        dependencies: { firstContext: { memoizedValue: { environment: relayEnv }, next: null } },
        return: {
          memoizedProps: {
            value: {
              turnId: "assistant_lamda_Turn:c_b7fb282c66704160:r_b858459d004a52b3",
              requestId: "r_b858459d004a52b3",
              isSettled: true,
              hasStreamedInMount: true,
              isLatestTurn: true,
            },
          },
          return: {
            memoizedProps: {
              exchangeId: "ex_1",
              publicTurnId: "pt_1",
              turnIndex: 0,
              dispatchedSubagentRunningCount: 0,
              dispatchedSubagentTotalCount: 0,
              suppressCompleteForSubagents: false,
            },
            return: null,
          },
        },
      },
    };

    const snap = readIslandElementTurnSnapshot(launchEl);
    expect(snap?.hasDispatchedSubagentToolCall).toBe(true);

    // v0.2.344: Final synthesis Turn C and subsequent follow-up turns still carry historical
    // "Turn History" in `lmPrefixBlocks` and `dispatchedSubagentTotalCount: 2, dispatchedSubagentRunningCount: 0`
    // on `ChatTurnExchangeRow` — they MUST NOT report `hasDispatchedSubagentToolCall: true`!
    relayStore.set("assistant_lamda_Turn:c_b7fb282c66704160:r_final_synthesis", {
      id: "assistant_lamda_Turn:c_b7fb282c66704160:r_final_synthesis",
      conversationId: "c_b7fb282c66704160",
      response: {
        finalResponse: true,
        finalToolInvocations: [],
        debugInfo: {
          lmPrefixBlocks: [
            {
              title: "Turn History",
              content:
                "Tool response for default_api:invoke_subagent:\nCreated internal conversation in channel GEMINI_APP with ID: c_815141333e99bc09",
            },
          ],
        },
      },
    });
    const synthesisEl: any = {
      getAttribute: (k: string) => (k === "data-turn-status" ? "settled" : null),
      querySelector: () => null,
      __reactFiber$neon19: {
        memoizedProps: {},
        dependencies: { firstContext: { memoizedValue: { environment: relayEnv }, next: null } },
        return: {
          memoizedProps: {
            value: {
              turnId: "assistant_lamda_Turn:c_b7fb282c66704160:r_final_synthesis",
              requestId: "r_final_synthesis",
              isSettled: true,
              hasStreamedInMount: true,
              isLatestTurn: true,
            },
          },
          return: {
            memoizedProps: {
              exchangeId: "ex_1",
              publicTurnId: "pt_1",
              turnIndex: 2,
              dispatchedSubagentRunningCount: 0,
              dispatchedSubagentTotalCount: 2,
              suppressCompleteForSubagents: false,
            },
            return: null,
          },
        },
      },
    };
    const synthSnap = readIslandElementTurnSnapshot(synthesisEl);
    expect(synthSnap?.hasDispatchedSubagentToolCall).toBe(false);
  });
});
