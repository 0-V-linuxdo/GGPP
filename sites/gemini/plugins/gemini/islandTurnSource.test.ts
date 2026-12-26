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
});
