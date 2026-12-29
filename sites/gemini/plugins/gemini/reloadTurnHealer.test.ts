import { describe, expect, it } from "bun:test";
import {
  readRelayConversationTurnsWindow,
  triggerIslandRefreshTurns,
  type RelayTurnWindowEntry,
} from "./generationState";
import {
  beginPreSendRewriteGuard,
  consumeInterruptedRewriteDraft,
  createReloadMissingTurnHealer,
  extractPromptCoreText,
  isBreadcrumbTurnPresent,
  PENDING_REWRITE_DRAFT_KEY,
  promoteRecentSendBreadcrumbs,
  readRecentSendBreadcrumbs,
  RECENT_SENDS_STORAGE_KEY,
  recordRecentSendBreadcrumb,
} from "./reloadTurnHealer";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe("reloadTurnHealer — post-send reload missing-turn self-healing & pre-send silent-mask guard", () => {
  it("strips leading AutoConnectors @mention lines so raw '继续' matches '@Mini Rdc @Webcodex\\n继续'", () => {
    expect(extractPromptCoreText("@Mini Rdc @Webcodex\n继续")).toBe("继续");
    expect(extractPromptCoreText("@Ego(lite) MCP @Webcodex\n请排查原因")).toBe("请排查原因");
    expect(extractPromptCoreText("普通消息")).toBe("普通消息");
  });

  it("reproduces 93dd5966caa5efc7: refuses false-positive match on older '继续' turn when prevTopRequestId is still at edges[0], then resolves once refreshTurns brings r_cbe3c8a1c12deaf8 in", async () => {
    const storage = createMemoryStorage();
    const t0 = Date.now() - 2_000;

    // User types "继续" while top persisted turn is r_b756bca9a1686e4a, and AutoConnectors expands to "@Mini Rdc @Webcodex\n继续"
    recordRecentSendBreadcrumb({
      convId: "93dd5966caa5efc7",
      promptText: "@Mini Rdc @Webcodex\n继续",
      rawText: "继续",
      prevTopRequestId: "r_b756bca9a1686e4a",
      prevUserCount: 5,
      nowMs: t0,
      storage,
    });

    // Reload happens 2s later: SSR returns stale BAS snapshot where edges[0] is STILL r_b756bca9a1686e4a,
    // AND an older historical turn r_1f18758a94805782 in edges[3] already has the exact same text "@Mini Rdc @Webcodex\n继续"!
    let relayWindow: RelayTurnWindowEntry[] = [
      {
        requestId: "r_b756bca9a1686e4a",
        clientLocalTurnId: null,
        queryText: "",
        timestampMs: t0 - 300_000,
        isRequestHidden: true,
      },
      {
        requestId: "r_648b65235b1d4b34",
        clientLocalTurnId: null,
        queryText: "使用agents并行处理任务!\n\n要求:一边查,一边修!",
        timestampMs: t0 - 420_000,
        isRequestHidden: false,
      },
      {
        requestId: "r_1f18758a94805782",
        clientLocalTurnId: null,
        queryText: "@Mini Rdc @Webcodex\n继续",
        timestampMs: t0 - 990_000,
        isRequestHidden: false,
      },
    ];

    const saved = readRecentSendBreadcrumbs(Date.now(), storage);
    expect(saved).toHaveLength(1);
    expect(isBreadcrumbTurnPresent(saved[0], relayWindow, ["继续", "使用agents并行处理任务!"])).toBe(false);

    let refreshCount = 0;
    const healer = createReloadMissingTurnHealer({
      getRoot: () => ({ querySelectorAll: () => [] } as unknown as ParentNode),
      getCurrentConvId: () => "93dd5966caa5efc7",
      isBusyOrRewriting: () => false,
      readDomUserTexts: () => ["继续", "使用agents并行处理任务!"],
      retryDelaysMs: [15, 25, 40],
      storage,
      readRelayWindow: () => relayWindow,
      refreshTurns: (_root, _cid, _sel, onComplete) => {
        refreshCount++;
        if (refreshCount === 2) {
          // On 2nd refresh, Oxygen has committed r_cbe3c8a1c12deaf8 to BAS!
          relayWindow = [
            {
              requestId: "r_cbe3c8a1c12deaf8",
              clientLocalTurnId: null,
              queryText: "@Mini Rdc @Webcodex\n继续",
              timestampMs: t0 + 85,
              isRequestHidden: false,
            },
            ...relayWindow,
          ];
        }
        onComplete();
        return true;
      },
    });

    healer.scheduleForConversation("93dd5966caa5efc7");
    await new Promise((r) => setTimeout(r, 110));

    expect(refreshCount).toBe(2);
    // Breadcrumb is automatically pruned once healed so later reloads make 0 extra requests
    expect(readRecentSendBreadcrumbs(Date.now(), storage)).toHaveLength(0);
  });

  it("promotes __new_chat__ breadcrumbs on /app -> /app/<id> route transition and deduplicates rapid send hooks", () => {
    const storage = createMemoryStorage();
    const now = Date.now();

    recordRecentSendBreadcrumb({
      convId: null,
      promptText: "继续",
      prevTopRequestId: null,
      prevUserCount: 0,
      nowMs: now,
      storage,
    });
    // AutoConnectors dispatch hook 150ms later upgrades promptNorm without creating a duplicate entry
    recordRecentSendBreadcrumb({
      convId: "new",
      promptText: "@Webcodex\n继续",
      rawText: "继续",
      prevTopRequestId: null,
      prevUserCount: 0,
      nowMs: now + 150,
      storage,
    });

    let list = readRecentSendBreadcrumbs(now + 200, storage);
    expect(list).toHaveLength(1);
    expect(list[0].convId).toBe("__new_chat__");
    expect(list[0].promptNorm).toBe("@Webcodex\n继续");
    expect(list[0].promptCore).toBe("继续");

    expect(promoteRecentSendBreadcrumbs("c_abcdef0123456789", now + 900, storage)).toBe(true);
    list = readRecentSendBreadcrumbs(now + 950, storage);
    expect(list[0].convId).toBe("abcdef0123456789");
  });

  it("guards pre-send silent-mask window with beforeunload + draft checkpoint and clears both immediately on markDispatched", () => {
    const storage = createMemoryStorage();
    const listeners = new Map<string, Set<(e: any) => void>>();
    const mockWin = {
      addEventListener(type: string, fn: any) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: any) {
        listeners.get(type)?.delete(fn);
      },
    };

    const guard = beginPreSendRewriteGuard({
      convKey: "93dd5966caa5efc7",
      rawDraft: "继续排查",
      prevTopRequestId: "r_b756bca9a1686e4a",
      prevUserCount: 4,
      win: mockWin,
      storage,
    });

    // While inFlight && !dispatched: beforeunload prevents accidental unload and pending draft is checkpointed
    expect(listeners.get("beforeunload")?.size).toBe(1);
    expect(storage.getItem(PENDING_REWRITE_DRAFT_KEY)).not.toBeNull();
    let prevented = false;
    const unloadEv: any = {
      preventDefault() {
        prevented = true;
      },
      returnValue: undefined,
    };
    for (const fn of listeners.get("beforeunload")!) fn(unloadEv);
    expect(prevented).toBe(true);
    expect(unloadEv.returnValue).toBe("");

    // Simulate interrupted reload BEFORE dispatch: draft is recoverable once for the matching conversation
    const storageCopy = createMemoryStorage();
    storageCopy.setItem(PENDING_REWRITE_DRAFT_KEY, storage.getItem(PENDING_REWRITE_DRAFT_KEY)!);
    expect(consumeInterruptedRewriteDraft("otherconv1234567", Date.now(), storageCopy)).toBeNull();
    expect(consumeInterruptedRewriteDraft("93dd5966caa5efc7", Date.now(), storageCopy)).toBe("继续排查");
    expect(consumeInterruptedRewriteDraft("93dd5966caa5efc7", Date.now(), storageCopy)).toBeNull();

    // Once gemini.send() dispatches: beforeunload detaches, pending draft clears, and recent-send breadcrumb is saved
    guard.markDispatched("@Mini Rdc @Webcodex\n继续排查");
    expect(listeners.get("beforeunload")?.size ?? 0).toBe(0);
    expect(storage.getItem(PENDING_REWRITE_DRAFT_KEY)).toBeNull();
    const crumbs = readRecentSendBreadcrumbs(Date.now(), storage);
    expect(crumbs).toHaveLength(1);
    expect(crumbs[0].prevTopRequestId).toBe("r_b756bca9a1686e4a");
    expect(crumbs[0].promptCore).toBe("继续排查");
    expect(storage.getItem(RECENT_SENDS_STORAGE_KEY)).not.toBeNull();
  });

  it("reads Relay usePersistedChatSession_conversationTurns window and prefers Rt.refreshTurns callback handle over non-callback refreshTurns", () => {
    const records: Record<string, any> = {
      'client:root:viewer:__usePersistedChatSession_conversationTurns_connection(conversationId:"c_93dd5966caa5efc7")': {
        edges: { __refs: ["edge:0", "edge:1"] },
      },
      "edge:0": { node: { __ref: "turn:0" } },
      "edge:1": { node: { __ref: "turn:1" } },
      "turn:0": {
        timestamp: "2026-12-29T10:33:02.086875Z",
        currentTurnIdentifiers: { __ref: "ident:0" },
        request: { __ref: "req:0" },
        visibilityOption: null,
      },
      "ident:0": { requestId: "r_cbe3c8a1c12deaf8" },
      "req:0": { query: { __ref: "q:0" } },
      "q:0": { text: "@Mini Rdc @Webcodex\n继续" },
      "turn:1": {
        timestamp: "2026-12-29T10:28:03.521341Z",
        currentTurnIdentifiers: { __ref: "ident:1" },
        request: { __ref: "req:1" },
        visibilityOption: { __ref: "vis:1" },
      },
      "ident:1": { requestId: "r_b756bca9a1686e4a" },
      "req:1": { query: { text: "" } },
      "vis:1": { hideRequestOnClient: true, hideRequestFromUser: true },
    };

    const relayEnv = {
      getStore: () => ({
        getSource: () => ({
          get: (id: string) => records[id] ?? null,
        }),
      }),
    };

    const wrongCalls: any[] = [];
    const rightCalls: any[] = [];
    const dockEl: any = {
      __reactFiber$test: {
        dependencies: {
          firstContext: {
            memoizedValue: { environment: relayEnv },
            next: null,
          },
        },
        updateQueue: {
          memoCache: {
            data: [
              // Slot with non-Rt refreshTurns (e.g. `he(convId)`)
              [{ refreshTurns: (arg?: any) => wrongCalls.push(arg) }],
              // Slot with `Rt` (`loadedTurnRequestIds` + `Lt(onComplete)`)
              [
                {
                  loadedTurnRequestIds: new Set(["r_b756bca9a1686e4a"]),
                  refreshTurns: (cb?: () => void) => {
                    rightCalls.push(typeof cb);
                    cb?.();
                  },
                },
              ],
            ],
          },
        },
        return: null,
      },
    };

    const fakeRoot: any = {
      querySelectorAll: () => [],
      querySelector: (sel: string) => (sel.includes("data-chat-composer-dock") ? dockEl : null),
    };

    const turns = readRelayConversationTurnsWindow(fakeRoot, "93dd5966caa5efc7");
    expect(turns).toHaveLength(2);
    expect(turns[0].requestId).toBe("r_cbe3c8a1c12deaf8");
    expect(turns[0].queryText).toBe("@Mini Rdc @Webcodex\n继续");
    expect(turns[0].isRequestHidden).toBe(false);
    expect(turns[1].requestId).toBe("r_b756bca9a1686e4a");
    expect(turns[1].isRequestHidden).toBe(true);

    let completed = false;
    const ok = triggerIslandRefreshTurns(fakeRoot, "93dd5966caa5efc7", "model-response", () => {
      completed = true;
    });
    expect(ok).toBe(true);
    expect(completed).toBe(true);
    expect(wrongCalls).toHaveLength(0);
    expect(rightCalls).toEqual(["function"]);
  });
});
