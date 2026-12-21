import { definePlugin } from "../../shims/types";
import { h, icon } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { preview, truncate } from "../../../../src/lib/text";
import type { GeminiApi, ResponseEvent } from "../gemini";
import {
  findSidebarRowForConversation,
  hasCompletedSubagentsAwaitingReply,
  hasRunningSubagents,
  responseHasFinalChrome,
  rowShowsNativeSpinner,
  sameConversationId,
} from "../gemini/generationState";

/**
 * A toast when a reply finishes somewhere you are not looking: in a chat you
 * left while it was still answering, or in this tab while it was hidden.
 */


export default definePlugin({
  id: "completeToast",
  name: "CompleteToast",
  description: "Show a toast when a reply finishes in a chat you left or while the tab was hidden. Click it to open the chat.",
  tags: ["Notifications"],
  icon: I.check,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-10-14",
  dependencies: ["gemini", "ui"],
  settings: {
    keepUntilDismissed: { type: "boolean", label: "Keep until dismissed", description: "Don't auto-close the toast. Dismiss with ×, or by opening the chat.", default: false },
    duration: {
      type: "number",
      label: "Duration",
      description: "Seconds before the toast closes.",
      default: 6,
      min: 1,
      max: 20,
      slider: true,
      unit: "s",
      showIf: (v) => !v.keepUntilDismissed,
    },
    showPreview: { type: "boolean", label: "Show preview", description: "Show a short preview of the finished reply.", default: true },
    whenHidden: { type: "boolean", label: "Hidden tab", description: "Also toast when the open chat finishes while this tab is in the background.", default: true },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    let card: { el: HTMLElement; id: string | null; timer?: ReturnType<typeof setTimeout>; remaining: number; started: number } | null = null;

    ctx.css(`
      .ggpp-ct {
        position: fixed; top: 3.5rem; right: 1rem; z-index: 2147482500; width: min(22rem, calc(100vw - 1.5rem));
        display: flex; align-items: stretch; border: 1px solid var(--ggpp-border-soft); border-radius: .75rem;
        background: var(--ggpp-bg); color: var(--ggpp-fg); box-shadow: var(--ggpp-shadow); font-family: var(--ggpp-font);
        animation: ggpp-ct-in .18s ease-out;
      }
      .ggpp-ct:hover, .ggpp-ct:focus-within { background: var(--ggpp-surface); }
      .ggpp-ct-main { all: unset; flex: 1; min-width: 0; display: flex; gap: 10px; padding: 12px 4px 12px 14px; cursor: pointer; }
      .ggpp-ct-main .ggpp-icon { color: var(--ggpp-ok); margin-top: 2px; }
      .ggpp-ct-text { min-width: 0; flex: 1; }
      .ggpp-ct-title { font: 600 .875rem/1.25rem var(--ggpp-font); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ggpp-ct-body { font-size: .75rem; line-height: 1rem; color: var(--ggpp-fg-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ggpp-ct-x { all: unset; padding: 8px; cursor: pointer; opacity: .55; align-self: flex-start; }
      .ggpp-ct-x:hover { opacity: 1; }
      @keyframes ggpp-ct-in { from { opacity: 0; transform: translateY(-.4rem); } }
      @media (prefers-reduced-motion: reduce) { .ggpp-ct { animation: none; } }
    `);

    function hide() {
      if (!card) return;
      clearTimeout(card.timer);
      card.el.remove();
      card = null;
    }
    ctx.cleanup(hide);

    function arm() {
      if (!card) return;
      clearTimeout(card.timer);
      if (ctx.settings.keepUntilDismissed) return;
      card.started = Date.now();
      card.timer = setTimeout(hide, card.remaining);
    }

    function show(id: string | null, title: string, text: string) {
      const body = (ctx.settings.showPreview && preview(text)) || "Response ready";
      const name = truncate(title.replace(/\s+/g, " ").trim(), 48) || "Chat";
      if (card && card.id === id) {
        card.el.querySelector(".ggpp-ct-title")!.textContent = name;
        card.el.querySelector(".ggpp-ct-body")!.textContent = body;
        return;
      }
      hide();
      const el = h(
        "div",
        { class: "ggpp-ct", role: "status", "aria-live": "polite" },
        h(
          "button",
          {
            class: "ggpp-ct-main",
            type: "button",
            onclick: () => {
              hide();
              if (id) gemini.navigate(`${gemini.newChatUrl()}/${id}`);
            },
          },
          icon(I.check, 16),
          h("span", { class: "ggpp-ct-text" }, h("div", { class: "ggpp-ct-title" }, name), h("div", { class: "ggpp-ct-body" }, body)),
        ),
        h("button", { class: "ggpp-ct-x", type: "button", "aria-label": "Dismiss", onclick: hide }, icon(I.x, 14)),
      );
      el.addEventListener("mouseenter", () => {
        if (!card?.timer) return;
        clearTimeout(card.timer);
        card.remaining -= Date.now() - card.started;
      });
      el.addEventListener("mouseleave", () => {
        if (!card || ctx.settings.keepUntilDismissed) return;
        if (card.remaining <= 0) hide();
        else arm();
      });
      document.body.append(el);
      card = { el, id, remaining: ctx.settings.duration * 1000, started: Date.now() };
      arm();
    }

    const seenReplies = new Set<string>();
    const claimReply = (e: ResponseEvent) => {
      const textSample = (e.text ?? "").trim().slice(0, 48);
      const normCid = e.conversationId ? e.conversationId.trim().replace(/^c_/i, "").toLowerCase() : null;
      const key =
        e.responseId ??
        (normCid
          ? textSample
            ? `${normCid}:${textSample}`
            : e.startedAt
              ? `${normCid}:t:${e.startedAt}`
              : null
          : null);
      if (!key) return true;
      if (seenReplies.has(key)) return false;
      if (seenReplies.size >= 80) {
        const oldest = seenReplies.values().next().value;
        if (oldest !== undefined) seenReplies.delete(oldest);
      }
      seenReplies.add(key);
      return true;
    };

    const findSidebarRow = (id: string | null | undefined): Element | null => {
      if (!id || typeof gemini.qa !== "function" || !gemini.SEL?.conversationRow) return null;
      return findSidebarRowForConversation(
        gemini.qa(gemini.SEL.conversationRow),
        id,
        gemini.SEL.conversationLink,
      );
    };

    const isActiveConversation = (e: ResponseEvent & { away?: boolean }): boolean => {
      if (e.away) return false;
      const cur = gemini.route().conversationId;
      return e.conversationId == null ? true : sameConversationId(e.conversationId, cur);
    };

    const pendingRetries = new Map<string, ReturnType<typeof setTimeout>>();
    const pendingDeliverers = new Map<string, () => boolean>();
    let retryMo: MutationObserver | null = null;
    let retryMoTimer: ReturnType<typeof setTimeout> | undefined;
    let retryMoObservingBody = false;
    let observedRetryRows = new WeakSet<Node>();

    const stopRetryObserverIfIdle = () => {
      if (pendingDeliverers.size === 0) {
        if (retryMoTimer !== undefined) {
          clearTimeout(retryMoTimer);
          retryMoTimer = undefined;
        }
        if (retryMo) {
          retryMo.disconnect();
          retryMo = null;
          retryMoObservingBody = false;
          observedRetryRows = new WeakSet<Node>();
        }
      }
    };

    const clearPendingRetry = (convId: string | null | undefined) => {
      if (!convId) return;
      const t = pendingRetries.get(convId);
      if (t !== undefined) {
        clearTimeout(t);
        pendingRetries.delete(convId);
      }
      pendingDeliverers.delete(convId);
      stopRetryObserverIfIdle();
    };

    const flushPendingDeliverers = () => {
      retryMoTimer = undefined;
      if (ctx.signal.aborted || pendingDeliverers.size === 0) {
        stopRetryObserverIfIdle();
        return;
      }
      for (const [convId, deliver] of [...pendingDeliverers]) {
        if (deliver()) {
          clearPendingRetry(convId);
        }
      }
      stopRetryObserverIfIdle();
    };

    const isSidebarMutation = (mutations: MutationRecord[]): boolean => {
      const rowSel = gemini.SEL?.conversationRow;
      if (!rowSel) return true;
      for (const m of mutations) {
        const t = m.target;
        if (t instanceof Element && (t.matches(rowSel) || t.closest(rowSel) || t.querySelector?.(rowSel))) {
          return true;
        }
        for (const n of m.addedNodes) {
          if (n instanceof Element && (n.matches(rowSel) || n.closest(rowSel) || n.querySelector?.(rowSel))) {
            return true;
          }
        }
        for (const n of m.removedNodes) {
          if (n instanceof Element && (n.matches(rowSel) || n.querySelector?.(rowSel))) {
            return true;
          }
        }
      }
      return false;
    };

    const ensureRetryObserver = (convId?: string) => {
      if (typeof MutationObserver === "undefined") return;
      const targetRow = convId ? findSidebarRow(convId) : null;
      const canObserveRow = !!targetRow && typeof Node !== "undefined" && targetRow instanceof Node;
      if (!canObserveRow && !document.body) return;

      if (!retryMo) {
        retryMo = new MutationObserver((mutations) => {
          if (ctx.signal.aborted || pendingDeliverers.size === 0) {
            stopRetryObserverIfIdle();
            return;
          }
          if (retryMoObservingBody && !isSidebarMutation(mutations)) return;
          if (retryMoTimer !== undefined) return;
          retryMoTimer = setTimeout(flushPendingDeliverers, 180);
          (retryMoTimer as { unref?: () => void }).unref?.();
        });
      }

      const opts: MutationObserverInit = {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "aria-hidden", "hidden", "aria-busy"],
      };
      try {
        if (canObserveRow) {
          if (!retryMoObservingBody && !observedRetryRows.has(targetRow)) {
            retryMo.observe(targetRow, opts);
            observedRetryRows.add(targetRow);
          }
        } else if (!retryMoObservingBody && document.body) {
          retryMo.observe(document.body, opts);
          retryMoObservingBody = true;
        }
      } catch {
        retryMo?.disconnect();
        retryMo = null;
        retryMoObservingBody = false;
        observedRetryRows = new WeakSet<Node>();
      }
    };

    const scheduleSpinnerRetry = (convId: string, deliver: () => boolean, attempt = 0) => {
      const prevTimer = pendingRetries.get(convId);
      if (prevTimer !== undefined) {
        clearTimeout(prevTimer);
        pendingRetries.delete(convId);
      }
      if (attempt >= 50) {
        pendingDeliverers.delete(convId);
        stopRetryObserverIfIdle();
        return;
      }
      pendingDeliverers.set(convId, deliver);
      ensureRetryObserver(convId);
      const timer = setTimeout(() => {
        pendingRetries.delete(convId);
        if (ctx.signal.aborted) return;
        if (deliver()) {
          clearPendingRetry(convId);
        } else {
          scheduleSpinnerRetry(convId, deliver, attempt + 1);
        }
      }, 300);
      (timer as { unref?: () => void }).unref?.();
      pendingRetries.set(convId, timer);
    };

    ctx.cleanup(() => {
      for (const t of pendingRetries.values()) clearTimeout(t);
      pendingRetries.clear();
      pendingDeliverers.clear();
      stopRetryObserverIfIdle();
    });

    const tryToastElsewhere = (e: ResponseEvent & { away?: boolean }, allowRetry: boolean): boolean => {
      if (e.error || e.interrupted || !e.conversationId) return true;
      const isCurrent = !e.away && sameConversationId(e.conversationId, gemini.route().conversationId);
      if (isCurrent && (!document.hidden || gemini.isGenerating() || !ctx.settings.whenHidden)) return true;
      if (rowShowsNativeSpinner(findSidebarRow(e.conversationId))) {
        if (allowRetry) {
          scheduleSpinnerRetry(e.conversationId, () => tryToastElsewhere(e, false));
        }
        return false;
      }
      clearPendingRetry(e.conversationId);
      if (!claimReply(e)) return true;
      show(e.conversationId, e.title, "");
      return true;
    };

    // Replies that finish in a chat you are not viewing (reported from the network by the extension).
    ctx.on("gemini:response-elsewhere", (e: ResponseEvent) => {
      tryToastElsewhere(e, true);
    });

    const hasFinalizedActiveResponseDom = (): boolean => {
      if (typeof gemini.qa !== "function" || !gemini.SEL?.modelResponse) return false;
      const responses = gemini.qa(gemini.SEL.modelResponse);
      const last = responses[responses.length - 1];
      if (!last || typeof last.querySelector !== "function") return false;
      const actionsSel = gemini.SEL.responseActions;
      const errorSel = gemini.SEL.error;
      return Boolean(
        responseHasFinalChrome(last, actionsSel, errorSel, gemini.SEL.conversationTurn) ||
        last.getAttribute?.("data-turn-status") === "settled",
      );
    };

    const tryToastResponseEnd = (e: ResponseEvent & { away?: boolean }, allowRetry: boolean): boolean => {
      if (!ctx.settings.whenHidden || !e.hidden || e.error || e.interrupted) return true;
      const active = isActiveConversation(e);
      if (active && gemini.isGenerating()) return true;
      const rowSpinning = !!e.conversationId && rowShowsNativeSpinner(findSidebarRow(e.conversationId));
      if (active) {
        const subagentsRunning = hasRunningSubagents(document, gemini.SEL?.modelResponse, {
          turnSel: gemini.SEL?.conversationTurn,
          userSel: gemini.SEL?.userQuery,
          hasPromptContent: gemini.hasUserPromptContent,
        });
        if (subagentsRunning) return true;
        const subagentsAwaiting = hasCompletedSubagentsAwaitingReply(document, {
          modelSel: gemini.SEL?.modelResponse,
          turnSel: gemini.SEL?.conversationTurn,
          actionsSel: gemini.SEL?.responseActions,
          errorSel: gemini.SEL?.error,
          rowHasNativeSpinner: rowSpinning,
        });
        if (subagentsAwaiting) return true;
      }
      // Foreground DOM actions only apply to the active conversation — never let a finalized
      // foreground chat bypass a still-spinning background conversation's sidebar spinner.
      const finalizedOnScreen = active && hasFinalizedActiveResponseDom();
      if (!finalizedOnScreen && rowSpinning) {
        if (allowRetry && e.conversationId) {
          scheduleSpinnerRetry(e.conversationId, () => tryToastResponseEnd(e, false));
        }
        return false;
      }
      clearPendingRetry(e.conversationId);
      if (!claimReply(e)) return true;
      show(e.conversationId, e.title, e.text ?? "");
      return true;
    };

    ctx.on("gemini:response-end", (e: ResponseEvent) => {
      tryToastResponseEnd(e, true);
    });

    ctx.on("gemini:response-start", (e?: ResponseEvent) => {
      const id = e?.conversationId ?? gemini.route().conversationId;
      clearPendingRetry(id);
      if (!card) return;
      if (sameConversationId(card.id, id) || (card.id === null && sameConversationId(id, gemini.route().conversationId))) hide();
    });

    ctx.on("gemini:generating", (on: boolean) => {
      if (!on) return;
      clearPendingRetry(gemini.route().conversationId);
      if (!card) return;
      if (sameConversationId(card.id, gemini.route().conversationId) || card.id === null) hide();
    });

    ctx.on("gemini:stream-start", (e?: ResponseEvent) => {
      clearPendingRetry(e?.conversationId);
      if (card && e?.conversationId && sameConversationId(card.id, e.conversationId)) hide();
    });

    document.addEventListener(
      "visibilitychange",
      () => {
        if (!document.hidden && card && !card.timer && !ctx.settings.keepUntilDismissed) {
          if (card.remaining <= 0) hide();
          else arm();
        }
      },
      { signal: ctx.signal },
    );

    ctx.on("gemini:route", () => {
      const id = gemini.route().conversationId;
      clearPendingRetry(id);
      if (card && sameConversationId(card.id, id)) hide();
    });
  },
});
