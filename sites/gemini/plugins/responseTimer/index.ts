import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi, ResponseEvent } from "../gemini";

export const TIMER_BADGE_CLASS = "ggpp-response-timer";

export interface ThinkingAnchor {
  el: HTMLElement;
  mode: "after" | "inside";
  isThinking: boolean;
}

export const THINKING_BUTTON_SELECTORS = [
  "model-thoughts .thoughts-header-button",
  '[data-test-id="thoughts-header-button"]',
  "thinking-overlay .thoughts-header-button",
  "model-thoughts button",
  "thinking-overlay button",
  '[data-test-id*="thought" i] button',
  '[data-test-id*="thinking" i] button',
  '[class*="thoughts-header" i] button',
  '[class*="thought-header" i] button',
  '[class*="thinking-header" i] button',
  '[class*="thinking-toggle" i]',
] as const;

export const THINKING_HEADER_SELECTORS = [
  "thought-header",
  "model-thoughts .thoughts-header",
  "thinking-overlay .thoughts-header",
  '[class*="thoughts-header" i]',
  '[class*="thought-header" i]',
  '[class*="thinking-header" i]',
] as const;

export const THINKING_LABEL_RE =
  /^(?:thinking|thought|show thinking|hide thinking|finished thinking|思考|正在思考|思考过程|思考中|推理)/i;

export const FALLBACK_HEADER_SELECTORS = [
  ".response-header",
  ".model-response-header",
] as const;

/** Format an elapsed duration in milliseconds as a compact human-readable string. */
export function formatElapsed(ms: number, showTenths = true): string {
  const clamped = Number.isFinite(ms) && ms > 0 ? ms : 0;

  if (showTenths && clamped < 60_000) {
    const tenths = Math.round(clamped / 100);
    if (tenths < 600) {
      return `${(tenths / 10).toFixed(1)}s`;
    }
    const mins = Math.floor(tenths / 600);
    const secs = Math.floor((tenths % 600) / 10);
    return `${mins}m ${secs}s`;
  }

  const totalSec = Math.floor(clamped / 1000);
  if (totalSec < 60) return `${totalSec}s`;

  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return hrs > 0 ? `${hrs}h ${mins}m ${secs}s` : `${mins}m ${secs}s`;
}

/**
 * Find the best anchor inside a response/turn to place the timer badge directly
 * to the right of Gemini's thinking header (falling back to the response header
 * until the thinking block mounts).
 */
export function findThinkingAnchor(root: ParentNode | null | undefined): ThinkingAnchor | null {
  if (!root || typeof root.querySelector !== "function") return null;

  for (const sel of THINKING_BUTTON_SELECTORS) {
    const el = root.querySelector<HTMLElement>(sel);
    if (el) return { el, mode: "after", isThinking: true };
  }
  for (const sel of THINKING_HEADER_SELECTORS) {
    const el = root.querySelector<HTMLElement>(sel);
    if (el) return { el, mode: "inside", isThinking: true };
  }
  if (typeof root.querySelectorAll === "function") {
    try {
      for (const el of root.querySelectorAll<HTMLElement>("button, [role='button']")) {
        if (el.closest?.("user-query, message-actions, .ggpp-response-timer")) continue;
        const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
        if (text && text.length <= 80 && THINKING_LABEL_RE.test(text)) {
          return { el, mode: "after", isThinking: true };
        }
      }
      for (const el of root.querySelectorAll<HTMLElement>("span, div, p")) {
        if ((el.childElementCount ?? 0) > 2) continue;
        if (el.closest?.("user-query, message-actions, .ggpp-response-timer")) continue;
        const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
        if (text && text.length <= 80 && THINKING_LABEL_RE.test(text)) {
          return { el, mode: "after", isThinking: true };
        }
      }
    } catch {
      /* ignore test mocks without selector support */
    }
  }
  for (const sel of FALLBACK_HEADER_SELECTORS) {
    const el = root.querySelector<HTMLElement>(sel);
    if (el) return { el, mode: "inside", isThinking: false };
  }
  return null;
}

/** Place `badge` relative to `anchor` without redundant DOM moves. */
export function placeTimerBadge(anchor: ThinkingAnchor, badge: HTMLElement): boolean {
  if (!anchor?.el || !badge) return false;

  if (anchor.mode === "after") {
    if (badge.previousElementSibling === anchor.el && badge.parentNode === anchor.el.parentNode) {
      return true;
    }
    if (typeof anchor.el.insertAdjacentElement === "function") {
      anchor.el.insertAdjacentElement("afterend", badge);
      return true;
    }
    if (typeof anchor.el.after === "function") {
      anchor.el.after(badge);
      return true;
    }
    return false;
  }

  if (badge.parentNode === anchor.el && anchor.el.lastElementChild === badge) {
    return true;
  }
  anchor.el.append(badge);
  return true;
}

interface ActiveTimer {
  startAt: number;
  conversationId: string | null;
  badge: HTMLElement;
  anchoredToThinking: boolean;
  intervalId: ReturnType<typeof setInterval> | null;
}

export default definePlugin({
  id: "responseTimer",
  name: "ResponseTimer",
  description:
    "Show a live elapsed timer to the right of Gemini's thinking header while generating a reply.",
  tags: ["Chat"],
  icon: I.clock,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-12-12",
  dependencies: ["gemini"],
  settings: {
    keepAfterComplete: {
      type: "boolean",
      label: "Keep elapsed time after completion",
      description:
        "Keep the final elapsed duration visible next to the thinking header once the reply finishes.",
      default: true,
    },
    showTenths: {
      type: "boolean",
      label: "Show tenths of a second",
      description: "Display one decimal place under one minute (e.g. 4.2s instead of 4s).",
      default: true,
    },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");

    ctx.css(`
      .${TIMER_BADGE_CLASS} {
        display: inline-flex;
        align-items: center;
        margin-inline-start: 8px;
        padding: 1px 7px;
        border-radius: 999px;
        font: 500 12px/18px var(--ggpp-font, "Google Sans Text", sans-serif);
        font-variant-numeric: tabular-nums;
        letter-spacing: 0.01em;
        color: var(--gem-sys-color--on-surface-variant, var(--ggpp-fg-2, #9aa0a6));
        background: color-mix(in srgb, currentColor 8%, transparent);
        white-space: nowrap;
        user-select: none;
        pointer-events: none;
        vertical-align: middle;
        flex-shrink: 0;
      }
      .${TIMER_BADGE_CLASS}[data-state="running"] {
        color: var(--gem-sys-color--primary, var(--ggpp-accent, #8ab4f8));
        background: color-mix(in srgb, currentColor 11%, transparent);
      }
      body.ggpp-immersive-open .${TIMER_BADGE_CLASS} { display: none !important; }
    `);

    const showTenths = () => ctx.settings.showTenths !== false;
    const keepAfterComplete = () => ctx.settings.keepAfterComplete !== false;

    let active: ActiveTimer | null = null;

    const clearTimerInterval = (timer: ActiveTimer | null = active) => {
      if (timer?.intervalId !== null && timer?.intervalId !== undefined) {
        clearInterval(timer.intervalId);
        timer.intervalId = null;
      }
    };

    const hasDoneBadge = (root: ParentNode): boolean => {
      try {
        return !!root.querySelector?.(`.${TIMER_BADGE_CLASS}[data-state="done"]`);
      } catch {
        return false;
      }
    };

    const isStaleBeforeLatestUser = (node: ParentNode): boolean => {
      const users = gemini.qa(gemini.SEL.userQuery);
      const lastUser = users[users.length - 1];
      if (!lastUser || node === lastUser) return false;
      if (typeof (node as Node).contains === "function" && (node as Node).contains(lastUser)) return false;
      if (typeof lastUser.compareDocumentPosition === "function") {
        const pos = lastUser.compareDocumentPosition(node as Node);
        // Reject nodes that precede the latest user query in document order (previous turn).
        if (pos & 2 /* DOCUMENT_POSITION_PRECEDING */) return true;
      }
      return false;
    };

    const candidateRoots = (preferredRoot?: ParentNode | null): ParentNode[] => {
      const roots: ParentNode[] = [];
      const push = (node: ParentNode | null | undefined) => {
        if (!node || roots.includes(node)) return;
        if (isStaleBeforeLatestUser(node) || hasDoneBadge(node)) return;
        roots.push(node);
      };
      // Prefer the newest conversation turn first so a new timer never attaches to the previous turn's response.
      const turns = gemini.qa(gemini.SEL.conversationTurn);
      if (turns.length > 0) push(turns[turns.length - 1]);
      push(preferredRoot);
      const responses = gemini.qa(gemini.SEL.modelResponse);
      if (responses.length > 0) push(responses[responses.length - 1]);
      return roots;
    };

    const attachBadge = (timer: ActiveTimer, preferredRoot?: ParentNode | null): boolean => {
      for (const root of candidateRoots(preferredRoot)) {
        const anchor = findThinkingAnchor(root);
        if (!anchor) continue;
        if (placeTimerBadge(anchor, timer.badge)) {
          timer.anchoredToThinking = anchor.isThinking;
          return true;
        }
      }
      return false;
    };

    const cancelActive = () => {
      if (!active) return;
      clearTimerInterval(active);
      active.badge.remove();
      active = null;
    };

    const tick = () => {
      if (!active) return;
      if (gemini.route().conversationId !== active.conversationId) {
        cancelActive();
        return;
      }
      if (!active.badge.isConnected || !active.anchoredToThinking) {
        attachBadge(active);
      }
      const text = formatElapsed(Date.now() - active.startAt, showTenths());
      if (active.badge.textContent !== text) {
        active.badge.textContent = text;
      }
    };

    const startInterval = () => {
      if (!active || active.intervalId !== null || document.hidden) return;
      const stepMs = showTenths() ? 100 : 1000;
      active.intervalId = setInterval(tick, stepMs);
    };

    const startTimer = () => {
      if (active) cancelActive();

      const badge = document.createElement("span");
      badge.className = TIMER_BADGE_CLASS;
      badge.dataset.state = "running";
      badge.setAttribute("aria-live", "off");
      badge.textContent = formatElapsed(0, showTenths());

      active = {
        startAt: Date.now(),
        conversationId: gemini.route().conversationId,
        badge,
        anchoredToThinking: false,
        intervalId: null,
      };

      attachBadge(active);
      startInterval();
    };

    const finishTimer = (ev?: ResponseEvent) => {
      if (!active) return;
      const cur = active;
      clearTimerInterval(cur);
      active = null;

      if (gemini.route().conversationId !== cur.conversationId) {
        cur.badge.remove();
        return;
      }

      if (!keepAfterComplete()) {
        cur.badge.remove();
        return;
      }

      if (!cur.badge.isConnected || !cur.anchoredToThinking) {
        attachBadge(cur);
      }

      const elapsedMs = Math.max(
        0,
        Number.isFinite(ev?.duration) && cur.startAt <= 0
          ? Number(ev?.duration)
          : Date.now() - cur.startAt,
      );
      cur.badge.dataset.state = "done";
      cur.badge.dataset.elapsedMs = String(elapsedMs);
      cur.badge.textContent = formatElapsed(elapsedMs, showTenths());
    };

    const onVisibilityChange = () => {
      if (!active) return;
      if (document.hidden) {
        clearTimerInterval(active);
      } else {
        tick();
        startInterval();
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange, { signal: ctx.signal });

    ctx.on("gemini:response-start", () => startTimer());
    ctx.on("gemini:generating", (on: boolean) => {
      if (on && !active) startTimer();
    });
    ctx.on("gemini:response-end", (ev: ResponseEvent) => finishTimer(ev));
    ctx.on("gemini:route", () => {
      if (active && gemini.route().conversationId !== active.conversationId) {
        cancelActive();
      }
      if (!active && gemini.isGenerating()) {
        startTimer();
      }
    });

    const onResponseMount = (el: HTMLElement) => {
      if (!active && gemini.isGenerating()) startTimer();
      if (!active) return;
      if (gemini.route().conversationId !== active.conversationId) {
        cancelActive();
        return;
      }
      const root = el.closest?.(gemini.SEL.conversationTurn) ?? el.closest?.(gemini.SEL.modelResponse) ?? el;
      attachBadge(active, root);
    };

    ctx.cleanup(gemini.watch(gemini.SEL.thoughts, onResponseMount));
    ctx.cleanup(gemini.watch(gemini.SEL.modelResponse, onResponseMount));

    ctx.on("settings:responseTimer", () => {
      if (active) {
        clearTimerInterval(active);
        tick();
        startInterval();
      }
      const keep = keepAfterComplete();
      const tenths = showTenths();
      document.querySelectorAll<HTMLElement>(`.${TIMER_BADGE_CLASS}[data-state="done"]`).forEach((el) => {
        if (!keep) {
          el.remove();
          return;
        }
        const saved = Number(el.dataset.elapsedMs);
        if (Number.isFinite(saved)) {
          el.textContent = formatElapsed(saved, tenths);
        }
      });
    });

    if (gemini.isGenerating()) {
      startTimer();
    }

    ctx.cleanup(() => {
      clearTimerInterval(active);
      active = null;
      document.querySelectorAll(`.${TIMER_BADGE_CLASS}`).forEach((el) => el.remove());
    });
  },
});
