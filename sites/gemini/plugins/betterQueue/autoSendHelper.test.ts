import { describe, expect, test } from "bun:test";
import {
  createAutoSendScheduler,
  DEFAULT_AUTO_SEND_DELAY_MS,
  DEFAULT_RETRY_DELAY_MS,
  type AutoSendController,
} from "./autoSendHelper";

interface FakeTimer {
  id: number;
  runAt: number;
  fn: () => void;
}

function createFakeClock(startMs = 10_000) {
  let currentMs = startMs;
  let nextId = 1;
  const scheduled = new Map<number, FakeTimer>();

  const setTimeoutFn = (fn: () => void, ms: number): ReturnType<typeof setTimeout> => {
    const id = nextId++;
    scheduled.set(id, { id, runAt: currentMs + Math.max(0, ms), fn });
    return id as unknown as ReturnType<typeof setTimeout>;
  };

  const clearTimeoutFn = (id: ReturnType<typeof setTimeout>) => {
    scheduled.delete(id as unknown as number);
  };

  const advance = (ms: number) => {
    const target = currentMs + ms;
    while (true) {
      let next: FakeTimer | undefined;
      for (const t of scheduled.values()) {
        if (t.runAt <= target && (!next || t.runAt < next.runAt || (t.runAt === next.runAt && t.id < next.id))) {
          next = t;
        }
      }
      if (!next) break;
      currentMs = next.runAt;
      scheduled.delete(next.id);
      next.fn();
    }
    currentMs = target;
  };

  return {
    now: () => currentMs,
    setTimeoutFn,
    clearTimeoutFn,
    advance,
    pendingCount: () => scheduled.size,
  };
}

function createHarness(opts?: { maxRetries?: number; defaultDelayMs?: number; retryDelayMs?: number }) {
  const clock = createFakeClock();
  const queues = new Map<string, string[]>();
  const paused = new Set<string>();
  let activeKey: string | null = "c1";
  let adoptedNewKey: string | null = null;
  let sending = false;
  let replying = false;
  const sent: Array<{ key: string; item: string; at: number }> = [];

  const resolveKey = (k: string) => (k === "new" && adoptedNewKey ? adoptedNewKey : k);

  const scheduler: AutoSendController = createAutoSendScheduler({
    resolveKey,
    getActiveKey: () => activeKey,
    hasItems: (k) => (queues.get(k)?.length ?? 0) > 0,
    isPaused: (k) => paused.has(k),
    isSending: () => sending,
    isReplying: () => replying,
    pauseKey: (k) => {
      paused.add(k);
    },
    triggerSend: (k) => {
      const items = queues.get(k);
      if (!items?.length) return;
      const item = items.shift()!;
      sent.push({ key: k, item, at: clock.now() });
    },
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    ...opts,
  });

  return {
    clock,
    queues,
    paused,
    sent,
    scheduler,
    get activeKey() {
      return activeKey;
    },
    set activeKey(v: string | null) {
      activeKey = v;
    },
    get adoptedNewKey() {
      return adoptedNewKey;
    },
    set adoptedNewKey(v: string | null) {
      adoptedNewKey = v;
    },
    get sending() {
      return sending;
    },
    set sending(v: boolean) {
      sending = v;
    },
    get replying() {
      return replying;
    },
    set replying(v: boolean) {
      replying = v;
    },
  };
}

describe("createAutoSendScheduler", () => {
  test("auto-drains multiple queued messages sequentially across reply cycles", () => {
    const h = createHarness();
    h.queues.set("c1", ["msg-1", "msg-2", "msg-3"]);

    // Turn 0 ends -> should send msg-1 after 800ms
    h.scheduler.onResponseEnd({ conversationId: "c1" });
    h.clock.advance(DEFAULT_AUTO_SEND_DELAY_MS - 1);
    expect(h.sent).toHaveLength(0);

    h.clock.advance(1);
    expect(h.sent.map((s) => s.item)).toEqual(["msg-1"]);
    expect(h.queues.get("c1")).toEqual(["msg-2", "msg-3"]);

    // Simulate Gemini replying to msg-1, then finishing
    h.replying = true;
    h.scheduler.onGeneratingChange(true);
    h.clock.advance(2000);
    h.replying = false;
    h.scheduler.onResponseEnd({ conversationId: "c1" });
    h.clock.advance(DEFAULT_AUTO_SEND_DELAY_MS);
    expect(h.sent.map((s) => s.item)).toEqual(["msg-1", "msg-2"]);

    // Simulate Gemini replying to msg-2, then finishing
    h.replying = true;
    h.scheduler.onGeneratingChange(true);
    h.clock.advance(1500);
    h.replying = false;
    h.scheduler.onResponseEnd({ conversationId: "c1" });
    h.clock.advance(DEFAULT_AUTO_SEND_DELAY_MS);
    expect(h.sent.map((s) => s.item)).toEqual(["msg-1", "msg-2", "msg-3"]);
    expect(h.queues.get("c1")).toEqual([]);
    expect(h.clock.pendingCount()).toBe(0);
  });

  test("retries with backoff instead of dropping when replying() is still true at 800ms", () => {
    const h = createHarness();
    h.queues.set("c1", ["msg-1", "msg-2"]);
    h.replying = true;

    h.scheduler.onResponseEnd({ conversationId: "c1" });

    // At 800ms: replying() is still true -> should NOT send, should schedule retry
    h.clock.advance(DEFAULT_AUTO_SEND_DELAY_MS);
    expect(h.sent).toHaveLength(0);
    expect(h.scheduler.hasPending("c1")).toBe(true);

    // At 1300ms (retry #1): still replying
    h.clock.advance(DEFAULT_RETRY_DELAY_MS);
    expect(h.sent).toHaveLength(0);
    expect(h.scheduler.hasPending("c1")).toBe(true);

    // Stop button teardown finishes at 1500ms
    h.clock.advance(200);
    h.replying = false;

    // At 1800ms (retry #2): now idle -> sends msg-1
    h.clock.advance(300);
    expect(h.sent.map((s) => s.item)).toEqual(["msg-1"]);
  });

  test("stops cleanly after maxRetries if replying() never clears", () => {
    const h = createHarness({ maxRetries: 3 });
    h.queues.set("c1", ["msg-1"]);
    h.replying = true;

    h.scheduler.schedule("c1", 800);
    // Initial check (attempt 0) + 3 retries (attempts 1, 2, 3)
    h.clock.advance(800 + 3 * DEFAULT_RETRY_DELAY_MS + 1000);
    expect(h.sent).toHaveLength(0);
    expect(h.scheduler.hasPending("c1")).toBe(false);
    expect(h.clock.pendingCount()).toBe(0);
  });

  test("does not drop auto-send when response-end fires early while sending === true or internalStopUntil is active", () => {
    const h = createHarness();
    h.queues.set("c1", ["msg-2", "msg-3"]);
    h.sending = true;

    // Early response-end while sendItem is still in flight and internalStopUntil is active
    h.scheduler.onResponseEnd({
      conversationId: "c1",
      interrupted: true, // caused by our own immediate-send stop click
      internalStopUntil: h.clock.now() + 2000,
    });
    expect(h.paused.has("c1")).toBe(false);
    expect(h.scheduler.hasPending("c1")).toBe(true);

    // Still sending at 800ms -> retries instead of dropping
    h.clock.advance(DEFAULT_AUTO_SEND_DELAY_MS);
    expect(h.sent).toHaveLength(0);

    // sendItem finishes at 1000ms
    h.clock.advance(200);
    h.sending = false;
    h.scheduler.onSendComplete("c1");

    // Drains msg-2 cleanly once idle
    h.clock.advance(DEFAULT_AUTO_SEND_DELAY_MS);
    expect(h.sent.map((s) => s.item)).toEqual(["msg-2"]);
  });

  test("onSendComplete drains remaining items if response-end was missed and Gemini is already idle", () => {
    const h = createHarness();
    h.queues.set("c1", ["msg-2"]);
    h.sending = false;
    h.replying = false;

    h.scheduler.onSendComplete("c1");
    h.clock.advance(DEFAULT_AUTO_SEND_DELAY_MS);
    expect(h.sent.map((s) => s.item)).toEqual(["msg-2"]);
  });

  test("onGeneratingChange(false) triggers drain and onGeneratingChange(true) cancels stale timer", () => {
    const h = createHarness();
    h.queues.set("c1", ["msg-1"]);

    // Generating transitions to false -> schedules drain
    h.scheduler.onGeneratingChange(false);
    expect(h.scheduler.hasPending("c1")).toBe(true);

    // Before 800ms, Gemini starts generating again -> cancels stale timer
    h.clock.advance(400);
    h.replying = true;
    h.scheduler.onGeneratingChange(true);
    expect(h.scheduler.hasPending("c1")).toBe(false);

    h.clock.advance(2000);
    expect(h.sent).toHaveLength(0);

    // Generating finishes again -> schedules and sends
    h.replying = false;
    h.scheduler.onGeneratingChange(false);
    h.clock.advance(DEFAULT_AUTO_SEND_DELAY_MS);
    expect(h.sent.map((s) => s.item)).toEqual(["msg-1"]);
  });

  test("onRouteChange triggers auto-drain when entering an idle conversation with unpaused queued items", () => {
    const h = createHarness();
    h.queues.set("c2", ["queued-in-c2"]);
    h.activeKey = "c2";
    h.replying = false;

    h.scheduler.onRouteChange("c2");
    h.clock.advance(DEFAULT_AUTO_SEND_DELAY_MS);
    expect(h.sent).toEqual([{ key: "c2", item: "queued-in-c2", at: 10_800 }]);
  });

  test("handles 'new' adopting a real conversation ID while timer is pending", () => {
    const h = createHarness();
    h.activeKey = "new";
    h.queues.set("new", ["msg-after-first"]);

    // response-end fires with null conversationId while still on "new"
    h.scheduler.onResponseEnd({ conversationId: null });
    expect(h.scheduler.hasPending("new")).toBe(true);

    // Mid-delay, route promotes "new" -> "conv-real"
    h.clock.advance(300);
    h.queues.set("conv-real", h.queues.get("new")!);
    h.queues.delete("new");
    h.adoptedNewKey = "conv-real";
    h.activeKey = "conv-real";
    h.scheduler.onRouteChange("conv-real", { adoptedFromNew: true });

    // Advance full delay -> sends under normalized "conv-real" key
    h.clock.advance(DEFAULT_AUTO_SEND_DELAY_MS);
    expect(h.sent.map((s) => ({ key: s.key, item: s.item }))).toEqual([
      { key: "conv-real", item: "msg-after-first" },
    ]);
  });

  test("cancels and pauses on manual stop, interrupted, error, or explicit pause/cancel", () => {
    const h = createHarness();
    h.queues.set("c1", ["msg-1", "msg-2"]);

    // 1) Manual stop within 5s window pauses and cancels
    let consumed = false;
    h.scheduler.schedule("c1");
    expect(h.scheduler.hasPending("c1")).toBe(true);
    h.scheduler.onResponseEnd({
      conversationId: "c1",
      stoppedAt: h.clock.now() - 1000,
      onManualStopConsumed: () => {
        consumed = true;
      },
    });
    expect(consumed).toBe(true);
    expect(h.paused.has("c1")).toBe(true);
    expect(h.scheduler.hasPending("c1")).toBe(false);
    h.clock.advance(5000);
    expect(h.sent).toHaveLength(0);

    // 2) Unpause, then error pauses again
    h.paused.delete("c1");
    h.scheduler.onResponseEnd({ conversationId: "c1", error: true });
    expect(h.paused.has("c1")).toBe(true);
    h.clock.advance(5000);
    expect(h.sent).toHaveLength(0);

    // 3) Unpause, schedule, then explicit manual pause cancels pending timer
    h.paused.delete("c1");
    h.scheduler.schedule("c1");
    expect(h.scheduler.hasPending("c1")).toBe(true);
    h.paused.add("c1");
    h.scheduler.onManualPauseOrStop("c1");
    expect(h.scheduler.hasPending("c1")).toBe(false);
    h.clock.advance(5000);
    expect(h.sent).toHaveLength(0);
  });

  test("deduplicates overlapping triggers and prevents duplicate concurrent sends", () => {
    let triggerCount = 0;
    const clock = createFakeClock();
    const items = ["m1", "m2"];
    let sending = false;

    const scheduler = createAutoSendScheduler({
      resolveKey: (k) => k,
      getActiveKey: () => "c1",
      hasItems: () => items.length > 0,
      isPaused: () => false,
      isSending: () => sending,
      isReplying: () => false,
      triggerSend: () => {
        triggerCount++;
        sending = true; // simulate sendItem entering in-flight state
        items.shift();
      },
      now: clock.now,
      setTimeoutFn: clock.setTimeoutFn,
      clearTimeoutFn: clock.clearTimeoutFn,
    });

    // Fire multiple overlapping triggers rapidly
    scheduler.onResponseEnd({ conversationId: "c1" });
    scheduler.onGeneratingChange(false);
    scheduler.onSendComplete("c1");
    scheduler.schedule("c1", DEFAULT_AUTO_SEND_DELAY_MS);
    scheduler.schedule("c1", DEFAULT_AUTO_SEND_DELAY_MS);

    expect(clock.pendingCount()).toBe(1);

    clock.advance(DEFAULT_AUTO_SEND_DELAY_MS);
    expect(triggerCount).toBe(1);
    expect(items).toEqual(["m2"]);

    // While sending === true, additional schedule calls must NOT trigger a concurrent send
    scheduler.schedule("c1", 100);
    clock.advance(100);
    expect(triggerCount).toBe(1);
    expect(items).toEqual(["m2"]);

    // Once sending completes, next retry sends m2
    sending = false;
    clock.advance(DEFAULT_RETRY_DELAY_MS);
    expect(triggerCount).toBe(2);
    expect(items).toEqual([]);
  });

  test("does not send if user switched to another conversation before timer fires", () => {
    const h = createHarness();
    h.queues.set("c1", ["msg-1"]);

    h.scheduler.onResponseEnd({ conversationId: "c1" });
    h.clock.advance(400);
    h.activeKey = "c2"; // user navigated away

    h.clock.advance(DEFAULT_AUTO_SEND_DELAY_MS);
    expect(h.sent).toHaveLength(0);
    expect(h.queues.get("c1")).toEqual(["msg-1"]);
  });
});
