/**
 * Pure, testable auto-send scheduler for `betterQueue`.
 *
 * Replaces the brittle one-shot `setTimeout(() => next(k), 800)` pattern so that:
 * - Multiple queued messages reliably auto-drain one after another.
 * - Transient `replying()` / `sending` states trigger bounded retries instead of silently dropping the send.
 * - Pending timers are deduplicated per conversation key (including `"new"` -> adopted conversation ID).
 * - Manual stop, pause, route switch, or empty queue cleanly cancels pending auto-sends.
 */

export const DEFAULT_AUTO_SEND_DELAY_MS = 800;
export const DEFAULT_RETRY_DELAY_MS = 500;
export const DEFAULT_MAX_RETRIES = 30;
export const DEFAULT_MANUAL_STOP_WINDOW_MS = 5000;

export interface AutoSendSchedulerDeps {
  /** Normalize a conversation key (e.g. map `"new"` to `adoptedNewKey`). */
  resolveKey: (k: string) => string;
  /** Return the currently active conversation key, or null when not in a chat. */
  getActiveKey: () => string | null;
  /** Return true if the conversation key still has queued items. */
  hasItems: (k: string) => boolean;
  /** Return true if the conversation key is currently paused. */
  isPaused: (k: string) => boolean;
  /** Return true while `sendItem` is actively executing. */
  isSending: () => boolean;
  /** Return true while Gemini is still generating a response (or holding in full-completion mode). */
  isReplying: () => boolean;
  /** Optional predicate returning true when a turn ended mid-workflow (e.g. awaiting post-subagent synthesis in "full" wait mode) so `onResponseEnd` holds instead of arming a drain timer. */
  shouldHoldResponseEnd?: (event: ResponseEndInput, resolvedKey: string) => boolean;
  /** Trigger sending the next queued item for the normalized conversation key. */
  triggerSend: (k: string) => void;
  /** Optional callback to mark a conversation key paused (e.g. on interrupted/error/manual stop). */
  pauseKey?: (k: string) => void;
  /** Initial delay before attempting to send after a trigger (ms). Default: 800. */
  defaultDelayMs?: number;
  /** Backoff interval between retries when `isSending()` or `isReplying()` is still true (ms). Default: 500. */
  retryDelayMs?: number;
  /** Maximum retry attempts when busy before stopping cleanly. Default: 30. */
  maxRetries?: number;
  /** Window after a manual Stop click that counts as user-initiated stop (ms). Default: 5000. */
  manualStopWindowMs?: number;
  /** Injectable clock for deterministic tests. Default: `() => Date.now()`. */
  now?: () => number;
  /** Optional predicate returning true when the tab is hidden in the background so initial idle drain uses an unthrottled macrotask instead of a 60s-clamped `setTimeout`. */
  isHidden?: () => boolean;
  /** Injectable unthrottled immediate task scheduler for background-tab sends (defaults to `MessageChannel`). */
  scheduleImmediateFn?: (fn: () => void) => () => void;
  /** Injectable timer scheduler for deterministic tests. */
  setTimeoutFn?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  /** Injectable timer canceller for deterministic tests. */
  clearTimeoutFn?: (id: ReturnType<typeof setTimeout>) => void;
}

export interface ResponseEndInput {
  conversationId: string | null;
  interrupted?: boolean;
  error?: boolean;
  /** Whether the completed turn represents full workflow completion (false when still awaiting post-subagent synthesis). */
  workflowComplete?: boolean;
  /** Timestamp (ms) when the user clicked Stop (0 if none). */
  stoppedAt?: number;
  /** Timestamp (ms) until which Stop clicks are treated as internal (immediate-send). */
  internalStopUntil?: number;
  /** Optional hook invoked when `stoppedAt` triggers a manual pause so caller can reset `stoppedAt = 0`. */
  onManualStopConsumed?: () => void;
}

export interface AutoSendController {
  /** Schedule (or reschedule) a retryable auto-drain check for conversation key `k`. */
  schedule: (k: string, delayMs?: number) => void;
  /** Cancel pending auto-send timer for `k` (or all timers if `k` is omitted). */
  cancel: (k?: string) => void;
  /** Cancel all pending auto-send timers across all conversations. */
  cancelAll: () => void;
  /** Whether a pending timer currently exists for `k` (or any key if omitted). */
  hasPending: (k?: string) => boolean;
  /** Handle `gemini:response-end` without dropping sends when `sending` or `internalStopUntil` is active. */
  onResponseEnd: (event: ResponseEndInput) => void;
  /** Handle `gemini:generating` transitions (`true` cancels stale timers; `false` schedules drain if idle/unpaused). */
  onGeneratingChange: (isGenerating: boolean) => void;
  /** Handle `sendItem` completion (`finally` block after `sending = false`) to drain remaining items if already idle. */
  onSendComplete: (k: string) => void;
  /** Handle `gemini:route` transitions, including `"new"` -> real conversation ID adoption and entering idle queues. */
  onRouteChange: (routeKey: string | null, opts?: { adoptedFromNew?: boolean }) => void;
  /** Cancel any pending auto-send timer when the user manually pauses or stops a conversation. */
  onManualPauseOrStop: (k?: string) => void;
}

export function createAutoSendScheduler(deps: AutoSendSchedulerDeps): AutoSendController {
  const defaultDelayMs = deps.defaultDelayMs ?? DEFAULT_AUTO_SEND_DELAY_MS;
  const retryDelayMs = deps.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const maxRetries = deps.maxRetries ?? DEFAULT_MAX_RETRIES;
  const manualStopWindowMs = deps.manualStopWindowMs ?? DEFAULT_MANUAL_STOP_WINDOW_MS;
  const now = deps.now ?? (() => Date.now());
  const setTimeoutFn = deps.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimeoutFn = deps.clearTimeoutFn ?? ((id) => clearTimeout(id));
  const scheduleImmediateFn =
    deps.scheduleImmediateFn ??
    ((fn: () => void) => {
      let cancelled = false;
      if (typeof MessageChannel === "function") {
        try {
          const ch = new MessageChannel();
          ch.port1.onmessage = () => {
            ch.port1.onmessage = null;
            if (!cancelled) fn();
          };
          ch.port2.postMessage(0);
          return () => {
            cancelled = true;
            ch.port1.onmessage = null;
          };
        } catch {
          /* fallback below */
        }
      }
      queueMicrotask(() => {
        if (!cancelled) fn();
      });
      return () => {
        cancelled = true;
      };
    });

  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const immediateCancels = new Map<string, () => void>();

  const clearTimerKey = (key: string) => {
    const cancelImm = immediateCancels.get(key);
    if (cancelImm !== undefined) {
      cancelImm();
      immediateCancels.delete(key);
    }
    const id = timers.get(key);
    if (id !== undefined) {
      clearTimeoutFn(id);
      timers.delete(key);
    }
  };

  const cancel = (k?: string) => {
    if (k === undefined) {
      cancelAll();
      return;
    }
    clearTimerKey(k);
    const rk = deps.resolveKey(k);
    if (rk && rk !== k) clearTimerKey(rk);
  };

  const cancelAll = () => {
    for (const cancelImm of immediateCancels.values()) cancelImm();
    immediateCancels.clear();
    for (const id of timers.values()) clearTimeoutFn(id);
    timers.clear();
  };

  const hasPending = (k?: string): boolean => {
    if (k === undefined) return timers.size > 0 || immediateCancels.size > 0;
    if (timers.has(k) || immediateCancels.has(k)) return true;
    const rk = deps.resolveKey(k);
    return !!rk && (timers.has(rk) || immediateCancels.has(rk));
  };

  const arm = (rawKey: string, delayMs: number, attempt: number) => {
    const rk = deps.resolveKey(rawKey);
    if (!rk) return;

    // Deduplicate timers for both raw and resolved keys (e.g. "new" -> adopted ID).
    clearTimerKey(rawKey);
    clearTimerKey(rk);

    if (deps.isPaused(rk) || !deps.hasItems(rk) || deps.getActiveKey() !== rk) {
      return;
    }

    const useUnthrottledImmediate =
      Boolean(deps.isHidden?.()) &&
      attempt === 0 &&
      delayMs <= defaultDelayMs &&
      !deps.isSending() &&
      !deps.isReplying();

    if (useUnthrottledImmediate) {
      const cancelImm = scheduleImmediateFn(() => {
        if (immediateCancels.get(rk) === cancelImm) immediateCancels.delete(rk);
        const ak = deps.resolveKey(rk);
        if (ak !== rk && immediateCancels.get(ak) === cancelImm) immediateCancels.delete(ak);
        if (!ak || deps.isPaused(ak) || !deps.hasItems(ak) || deps.getActiveKey() !== ak) {
          return;
        }
        if (deps.isSending() || deps.isReplying()) {
          if (attempt < maxRetries) {
            arm(ak, retryDelayMs, attempt + 1);
          }
          return;
        }
        deps.triggerSend(ak);
      });
      immediateCancels.set(rk, cancelImm);
      return;
    }

    const timerId = setTimeoutFn(() => {
      // Remove whichever key this timer was stored under.
      if (timers.get(rk) === timerId) timers.delete(rk);

      // Re-resolve in case "new" was adopted into a real conversation ID while waiting.
      const ak = deps.resolveKey(rk);
      if (ak !== rk && timers.get(ak) === timerId) timers.delete(ak);

      if (!ak || deps.isPaused(ak) || !deps.hasItems(ak) || deps.getActiveKey() !== ak) {
        return;
      }

      if (deps.isSending() || deps.isReplying()) {
        if (attempt < maxRetries) {
          arm(ak, retryDelayMs, attempt + 1);
        }
        return;
      }

      deps.triggerSend(ak);
    }, Math.max(0, delayMs));

    timers.set(rk, timerId);
  };

  const schedule = (k: string, delayMs = defaultDelayMs) => {
    if (!k) return;
    arm(k, delayMs, 0);
  };

  const onResponseEnd = (event: ResponseEndInput) => {
    const activeNow = deps.getActiveKey();
    const rawKey =
      event.conversationId ??
      (activeNow && (activeNow === "new" || deps.resolveKey("new") === activeNow) ? activeNow : null);
    if (!rawKey) return;
    const ak = deps.resolveKey(rawKey);
    if (!ak || !deps.hasItems(ak)) {
      cancel(rawKey);
      return;
    }

    const t = now();
    const isInternalStop = (event.internalStopUntil ?? 0) > t;
    const isManualStop =
      !isInternalStop &&
      (event.stoppedAt ?? 0) > 0 &&
      t - (event.stoppedAt ?? 0) < manualStopWindowMs;

    if (!isInternalStop && (event.interrupted || event.error || isManualStop)) {
      cancel(ak);
      if (isManualStop) event.onManualStopConsumed?.();
      deps.pauseKey?.(ak);
      return;
    }

    if (deps.isPaused(ak)) {
      cancel(ak);
      return;
    }

    if (deps.shouldHoldResponseEnd?.(event, ak)) {
      cancel(ak);
      return;
    }

    // Schedule even if `isSending()` or `isInternalStop` is currently true:
    // `arm()` will retry with bounded backoff until sending & replying settle.
    schedule(ak, defaultDelayMs);
  };

  const onGeneratingChange = (isGenerating: boolean) => {
    const active = deps.getActiveKey();
    if (!active) return;
    const ak = deps.resolveKey(active);
    if (!ak) return;

    if (isGenerating) {
      // A new reply is actively generating; cancel stale timers from an earlier turn.
      cancel(ak);
      return;
    }

    if (!deps.isPaused(ak) && deps.hasItems(ak) && !deps.isReplying()) {
      schedule(ak, defaultDelayMs);
    }
  };

  const onSendComplete = (k: string) => {
    const ak = deps.resolveKey(k);
    if (!ak || deps.isPaused(ak) || !deps.hasItems(ak) || deps.getActiveKey() !== ak) {
      return;
    }
    if (!deps.isReplying() && !deps.isSending()) {
      schedule(ak, defaultDelayMs);
    }
  };

  const onRouteChange = (routeKey: string | null, opts?: { adoptedFromNew?: boolean }) => {
    const hadPendingNew = !!opts?.adoptedFromNew && (timers.has("new") || immediateCancels.has("new"));
    if (opts?.adoptedFromNew) {
      clearTimerKey("new");
    }
    if (!routeKey) return;
    const ak = deps.resolveKey(routeKey);
    if (!ak || deps.isPaused(ak) || !deps.hasItems(ak) || deps.getActiveKey() !== ak) {
      return;
    }
    if (hadPendingNew || (!deps.isReplying() && !deps.isSending())) {
      schedule(ak, defaultDelayMs);
    }
  };

  const onManualPauseOrStop = (k?: string) => {
    const target = k ?? deps.getActiveKey() ?? undefined;
    if (target) cancel(target);
  };

  return {
    schedule,
    cancel,
    cancelAll,
    hasPending,
    onResponseEnd,
    onGeneratingChange,
    onSendComplete,
    onRouteChange,
    onManualPauseOrStop,
  };
}
