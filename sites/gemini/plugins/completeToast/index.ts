import { definePlugin } from "../../shims/types";
import { h, icon } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { preview, truncate } from "../../../../src/lib/text";
import type { GeminiApi, ResponseEvent } from "../gemini";
import { hasCompletedSubagentsAwaitingReply, hasRunningSubagents, rowShowsNativeSpinner } from "../gemini/generationState";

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
      const key =
        e.responseId ??
        (e.conversationId
          ? textSample
            ? `${e.conversationId}:${textSample}`
            : e.startedAt
              ? `${e.conversationId}:t:${e.startedAt}`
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
      if (!id || typeof gemini.qa !== "function" || !gemini.SEL?.conversationRow || !gemini.SEL?.conversationLink) return null;
      return (
        gemini.qa(gemini.SEL.conversationRow).find((r) => r.querySelector<HTMLAnchorElement>(gemini.SEL.conversationLink)?.href.includes(id)) ??
        null
      );
    };

    const isActiveConversation = (id: string | null | undefined): boolean => {
      const cur = gemini.route().conversationId;
      return id == null ? true : id === cur;
    };

    // Replies that finish in a chat you are not viewing (reported from the network by the extension).
    ctx.on("gemini:response-elsewhere", (e: ResponseEvent) => {
      if (e.error || !e.conversationId) return;
      const isCurrent = e.conversationId === gemini.route().conversationId;
      if (isCurrent && (!document.hidden || gemini.isGenerating() || !ctx.settings.whenHidden)) return;
      if (rowShowsNativeSpinner(findSidebarRow(e.conversationId))) return;
      if (!claimReply(e)) return;
      show(e.conversationId, e.title, "");
    });

    const hasFinalizedActiveResponse = (rowSpinning = false): boolean => {
      if (typeof gemini.qa !== "function" || !gemini.SEL?.modelResponse) return false;
      if (hasRunningSubagents(document, gemini.SEL.modelResponse, { turnSel: gemini.SEL.conversationTurn, userSel: gemini.SEL.userQuery, hasPromptContent: gemini.hasUserPromptContent })) {
        return false;
      }
      if (hasCompletedSubagentsAwaitingReply(document, {
        modelSel: gemini.SEL.modelResponse,
        turnSel: gemini.SEL.conversationTurn,
        actionsSel: gemini.SEL.responseActions,
        errorSel: gemini.SEL.error,
        rowHasNativeSpinner: rowSpinning,
      })) {
        return false;
      }
      const responses = gemini.qa(gemini.SEL.modelResponse);
      const last = responses[responses.length - 1];
      if (!last || typeof last.querySelector !== "function") return false;
      const actionsSel = gemini.SEL.responseActions;
      const errorSel = gemini.SEL.error;
      return Boolean(
        (actionsSel && last.querySelector(actionsSel)) ||
        (errorSel && last.querySelector(errorSel)) ||
        last.querySelector(".info-content"),
      );
    };

    ctx.on("gemini:response-end", (e: ResponseEvent) => {
      if (!ctx.settings.whenHidden || !e.hidden || e.error || e.interrupted) return;
      const active = isActiveConversation(e.conversationId);
      if (active && gemini.isGenerating()) return;
      const rowSpinning = !!e.conversationId && rowShowsNativeSpinner(findSidebarRow(e.conversationId));
      if (active && hasRunningSubagents(document, gemini.SEL?.modelResponse, { turnSel: gemini.SEL?.conversationTurn, userSel: gemini.SEL?.userQuery, hasPromptContent: gemini.hasUserPromptContent })) return;
      if (active && hasCompletedSubagentsAwaitingReply(document, {
        modelSel: gemini.SEL?.modelResponse,
        turnSel: gemini.SEL?.conversationTurn,
        actionsSel: gemini.SEL?.responseActions,
        errorSel: gemini.SEL?.error,
        rowHasNativeSpinner: rowSpinning,
      })) return;
      const finalizedOnScreen = active && hasFinalizedActiveResponse(rowSpinning);
      if (!finalizedOnScreen && rowSpinning) return;
      if (!claimReply(e)) return;
      show(e.conversationId, e.title, e.text ?? "");
    });

    ctx.on("gemini:response-start", (e?: ResponseEvent) => {
      if (!card) return;
      const id = e?.conversationId ?? gemini.route().conversationId;
      if (card.id === id || (card.id === null && id === gemini.route().conversationId)) hide();
    });

    ctx.on("gemini:generating", (on: boolean) => {
      if (!on || !card) return;
      if (card.id === gemini.route().conversationId || card.id === null) hide();
    });

    ctx.on("gemini:stream-start", (e?: ResponseEvent) => {
      if (card && e?.conversationId && card.id === e.conversationId) hide();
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
      if (card && card.id === id) hide();
    });
  },
});
