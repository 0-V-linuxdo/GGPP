import { definePlugin } from "../../shims/types";
import { h, icon } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { preview, truncate } from "../../../../src/lib/text";
import type { GeminiApi, ResponseEvent } from "../gemini";
import {
  findSidebarRowForConversation,
  hasActiveThinkingOrToolCall,
  hasCompletedSubagentsAwaitingReply,
  hasRunningSubagents,
  isSubagentWaitSentinelText,
  normalizeConversationId,
  responseHasFinalChrome,
  responseIsTrulyFinalized,
  readRelayConversationState,
  rowShowsGeneratingActivity,
  rowShowsNativeSpinner,
  sameConversationId,
} from "../gemini/generationState";
import { sanitizeTopicPreviewText } from "../recentTopics";
import { readCrossTabConvStatusSnapshot } from "../chatListStatus/crossTabStatusBus";
import type { UiApi } from "../ui";
import {
  clearAllPendingCrossTabToasts,
  createMultiTabNotifyBus,
  FOCUSED_TAB_YIELD_MS,
  isCurrentTabFocused,
  isCurrentTabVisible,
  readPendingCrossTabToasts,
  removePendingCrossTabToast,
  upsertPendingCrossTabToast,
} from "./multiTabBus";

/**
 * A toast when a reply finishes somewhere you are not looking: in a chat you
 * left while it was still answering, or in this tab while it was hidden.
 */

export type ToastWaitMode = "full" | "turn";

export function normalizeToastWaitMode(v: unknown): ToastWaitMode {
  return v === "turn" ? "turn" : "full";
}

export function getToastWaitModeCopy(localeRaw?: string): {
  chipFull: string;
  chipTurn: string;
  menuFull: string;
  menuTurn: string;
  tooltipFull: string;
  tooltipTurn: string;
} {
  const raw = (
    localeRaw ??
    (typeof document !== "undefined" ? document.documentElement?.lang : "") ??
    (typeof navigator !== "undefined" ? navigator.language : "") ??
    "en"
  ).toLowerCase();
  if (raw.startsWith("zh")) {
    if (raw.includes("tw") || raw.includes("hk") || raw.includes("mo") || raw.includes("hant")) {
      return {
        chipFull: "等完全結束",
        chipTurn: "等本次回覆結束",
        menuFull: "等完全結束（含子代理彙整回覆）",
        menuTurn: "等本次回覆結束（不等待後續彙整）",
        tooltipFull: "通知時機：等完全結束（等待子代理及彙整回覆全部完成）。點擊切換",
        tooltipTurn: "通知時機：等本次回覆結束（目前回覆完成後立即通知）。點擊切換",
      };
    }
    return {
      chipFull: "等完全结束",
      chipTurn: "等本次回复结束",
      menuFull: "等完全结束（含子代理汇总回复）",
      menuTurn: "等本次回复结束（不等待后续汇总）",
      tooltipFull: "通知时机：等完全结束（等待子代理及汇总回复全部完成）。点击切换",
      tooltipTurn: "通知时机：等本次回复结束（当前回复完成后立即通知）。点击切换",
    };
  }
  return {
    chipFull: "Full finish",
    chipTurn: "This reply",
    menuFull: "Wait for full completion (incl. subagent synthesis)",
    menuTurn: "Notify after current reply only",
    tooltipFull: "Notify mode: Wait for full completion (including post-subagent synthesis). Click to switch.",
    tooltipTurn: "Notify mode: Notify right after the current reply finishes. Click to switch.",
  };
}

export default definePlugin({
  id: "completeToast",
  name: "CompleteToast",
  description: "Show a toast when a reply finishes in a chat you left or while the tab was hidden. Click it to open the chat.",
  tags: ["Notifications"],
  icon: I.check,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-12-27",
  dependencies: ["gemini", "ui"],
  settings: {
    waitMode: {
      type: "select",
      label: "Notify timing",
      description:
        "Choose whether completion toasts wait for full multi-step subagent synthesis completion or fire right after each reply ends.",
      default: "full",
      options: [
        { label: "Wait for full completion (incl. subagent synthesis)", value: "full" },
        { label: "Notify after current reply only", value: "turn" },
      ],
    },
    keepUntilDismissed: {
      type: "boolean",
      label: "Keep until dismissed",
      description: "Don't auto-close the toast. Dismiss manually with × or by jumping to the chat.",
      default: true,
    },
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
    const rawUi =
      typeof ctx.tryUse === "function"
        ? ctx.tryUse<UiApi>("ui")
        : (() => {
            try {
              return ctx.use<UiApi>("ui");
            } catch {
              return undefined;
            }
          })();
    const ui = rawUi && typeof rawUi.menu === "function" ? rawUi : undefined;
    const waitMode = (): ToastWaitMode => normalizeToastWaitMode(ctx.settings.waitMode);
    interface ToastCard {
      key: string;
      el: HTMLElement;
      id: string | null;
      normId: string | null;
      toastId?: string;
      fromRemoteTab?: boolean;
      timer?: ReturnType<typeof setTimeout>;
      remaining: number;
      started: number;
      hovered: boolean;
    }
    const cards = new Map<string, ToastCard>();
    const remoteAckedConvs = new Set<string>();
    const focusedAckedToastIds = new Set<string>();
    const pendingTier2Timers = new Map<string, ReturnType<typeof setTimeout>>();
    const stack = h("div", { class: "ggpp-ct-stack" });
    let clearAllBar: HTMLElement | null = null;

    ctx.css(`
      .ggpp-ct-stack {
        position: fixed; top: 3.5rem; right: 1rem; z-index: 2147482500;
        width: min(22rem, calc(100vw - 1.5rem));
        max-height: calc(100vh - 9.5rem - var(--ggpp-notify-stack-offset, 0px));
        display: flex; flex-direction: column; gap: 8px;
        overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none; pointer-events: none;
      }
      :is(body.ggpp-overlay-open, body.ggpp-snackbar-open) .ggpp-ct-stack {
        opacity: 0 !important; visibility: hidden !important; pointer-events: none !important;
      }
      .ggpp-ct-stack::-webkit-scrollbar { display: none; }
      .ggpp-ct-clear-row {
        pointer-events: auto; align-self: flex-end; position: sticky; top: 0; z-index: 2; flex: none;
      }
      .ggpp-ct-clear-btn {
        all: unset; cursor: pointer; padding: 3px 10px; border-radius: 999px;
        font: 500 11px/16px var(--ggpp-font);
        background: var(--ggpp-surface); color: var(--ggpp-fg-2);
        border: 1px solid var(--ggpp-border-soft); box-shadow: var(--ggpp-shadow);
      }
      .ggpp-ct-clear-btn:hover { color: var(--ggpp-fg); background: var(--ggpp-surface-2, var(--ggpp-surface)); }
      .ggpp-ct {
        pointer-events: auto; width: 100%; box-sizing: border-box; flex: none;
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
      .ggpp-ct-actions { display: flex; align-items: center; gap: 2px; padding-right: 4px; align-self: flex-start; padding-top: 6px; flex-shrink: 0; }
      .ggpp-ct-mode-chip {
        all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 3px;
        padding: 2px 7px; border-radius: 999px; font: 500 11px/16px var(--ggpp-font);
        color: var(--ggpp-fg-2); background: color-mix(in srgb, currentColor 9%, transparent);
        white-space: nowrap; user-select: none;
      }
      .ggpp-ct-mode-chip:hover { color: var(--ggpp-fg); background: color-mix(in srgb, currentColor 16%, transparent); }
      .ggpp-ct-x { all: unset; padding: 4px 6px; cursor: pointer; opacity: .55; display: inline-flex; align-items: center; }
      .ggpp-ct-x:hover { opacity: 1; }
      @keyframes ggpp-ct-in { from { opacity: 0; transform: translateY(-.4rem); } }
      @media (prefers-reduced-motion: reduce) { .ggpp-ct { animation: none; } }
    `);

    const cardKeyOf = (id: string | null | undefined): string =>
      normalizeConversationId(id) ?? (id && id.trim() ? id.trim() : "__current__");

    function syncStackChrome() {
      if (cards.size === 0) {
        clearAllBar?.remove();
        clearAllBar = null;
        if (stack.parentElement) stack.remove();
        return;
      }
      if (!stack.parentElement && document.body) {
        document.body.append(stack);
      }
      if (cards.size >= 2) {
        if (!clearAllBar) {
          const lang = (typeof document !== "undefined" ? document.documentElement?.lang || "" : "").toLowerCase();
          const clearLabel = /^zh[-_](?:tw|hk|mo|hant)/.test(lang)
            ? "全部關閉"
            : lang.startsWith("zh")
              ? "全部关闭"
              : "Dismiss all";
          clearAllBar = h(
            "div",
            { class: "ggpp-ct-clear-row" },
            h(
              "button",
              {
                class: "ggpp-ct-clear-btn",
                type: "button",
                onclick: (ev: Event) => {
                  ev.stopPropagation();
                  hideAll({ broadcast: true });
                },
              },
              clearLabel,
            ),
          );
          if (typeof stack.prepend === "function") stack.prepend(clearAllBar);
          else stack.append(clearAllBar);
        }
      } else if (clearAllBar) {
        clearAllBar.remove();
        clearAllBar = null;
      }
    }

    function dismissCard(
      key: string,
      opts: { broadcast?: boolean; reason?: "user-close" | "user-click" | "viewed-conv" | "new-reply-started" } = {},
    ) {
      const c = cards.get(key);
      if (!c) return;
      clearTimeout(c.timer);
      cards.delete(key);
      c.el.remove();
      syncStackChrome();
      const targetConv = c.normId ?? (c.id ? c.id.trim() : "");
      if (targetConv || c.toastId) {
        removePendingCrossTabToast({ toastId: c.toastId, conversationId: targetConv || null });
      }
      if (opts.broadcast && targetConv) {
        multiTabBus.publish({
          type: "toast:dismiss",
          conversationId: targetConv,
          ...(c.toastId ? { toastId: c.toastId } : {}),
          reason: opts.reason ?? "user-close",
        });
      }
    }

    function dismissForConversation(
      id: string | null | undefined,
      includeNullCard = false,
      opts: { broadcast?: boolean; reason?: "user-close" | "user-click" | "viewed-conv" | "new-reply-started" } = {},
    ) {
      if (id) {
        const key = cardKeyOf(id);
        let dismissedLocal = false;
        if (cards.has(key)) {
          dismissCard(key, { broadcast: false });
          dismissedLocal = true;
        }
        for (const [k, c] of [...cards]) {
          if (c.id && sameConversationId(c.id, id)) {
            dismissCard(k, { broadcast: false });
            dismissedLocal = true;
          }
        }
        const norm = normalizeConversationId(id) ?? id.trim();
        removePendingCrossTabToast({ conversationId: norm });
        if (opts.broadcast && norm && (dismissedLocal || remoteAckedConvs.delete(norm))) {
          multiTabBus.publish({
            type: "toast:dismiss",
            conversationId: norm,
            reason: opts.reason ?? "viewed-conv",
          });
        }
      }
      if (includeNullCard && cards.has("__current__")) {
        dismissCard("__current__", { broadcast: false });
      }
    }

    function hideAll(opts: { broadcast?: boolean } = {}) {
      for (const c of cards.values()) {
        clearTimeout(c.timer);
        c.el.remove();
      }
      cards.clear();
      syncStackChrome();
      if (opts.broadcast) {
        clearAllPendingCrossTabToasts();
        multiTabBus.publish({ type: "toast:dismiss-all" });
      }
    }
    ctx.cleanup(() => {
      for (const t of pendingTier2Timers.values()) clearTimeout(t);
      pendingTier2Timers.clear();
      multiTabBus.close();
      hideAll({ broadcast: false });
    });

    function armCard(c: ToastCard) {
      clearTimeout(c.timer);
      c.timer = undefined;
      if (ctx.settings.keepUntilDismissed || c.hovered) return;
      c.started = Date.now();
      c.timer = setTimeout(() => dismissCard(c.key), Math.max(250, c.remaining));
    }

    const syncCardModeChips = () => {
      const mode = waitMode();
      const copy = getToastWaitModeCopy();
      const label = mode === "full" ? copy.chipFull : copy.chipTurn;
      const tip = mode === "full" ? copy.tooltipFull : copy.tooltipTurn;
      for (const c of cards.values()) {
        const chip = c.el.querySelector?.<HTMLElement>(".ggpp-ct-mode-chip");
        if (!chip) continue;
        chip.setAttribute?.("data-mode", mode);
        chip.setAttribute?.("data-ggpp-tooltip", tip);
        chip.setAttribute?.("data-ggpp-tooltip-pos", "below");
        chip.setAttribute?.("aria-label", tip);
        const labelEl = chip.querySelector?.(".ggpp-ct-mode-label");
        if (labelEl) labelEl.textContent = label;
      }
    };

    const setToastWaitMode = (nextMode: ToastWaitMode) => {
      if (typeof ctx.setSetting === "function") {
        ctx.setSetting("waitMode", nextMode);
      } else {
        (ctx.settings as Record<string, unknown>).waitMode = nextMode;
      }
      syncCardModeChips();
    };

    ctx.on?.("settings:completeToast", () => {
      const persistent = Boolean(ctx.settings.keepUntilDismissed);
      const durMs = Math.max(1, Number(ctx.settings.duration) || 6) * 1000;
      syncCardModeChips();
      for (const c of cards.values()) {
        c.el.setAttribute("data-persistent", String(persistent));
        if (persistent) {
          clearTimeout(c.timer);
          c.timer = undefined;
        } else {
          if (c.remaining <= 0) c.remaining = durMs;
          armCard(c);
        }
      }
    });

    function show(
      id: string | null,
      title: string,
      text: string,
      meta: { toastId?: string; fromRemoteTab?: boolean } = {},
    ) {
      const cleanedPreview = ctx.settings.showPreview
        ? sanitizeTopicPreviewText(text, 120) || preview(text)
        : "";
      const body = cleanedPreview || "Response ready";
      const name = truncate(title.replace(/\s+/g, " ").trim(), 48) || "Chat";
      const normId = normalizeConversationId(id);
      const key = cardKeyOf(id);
      const durMs = Math.max(1, Number(ctx.settings.duration) || 6) * 1000;

      const existing = cards.get(key);
      if (existing) {
        existing.id = id;
        existing.normId = normId;
        if (meta.toastId) existing.toastId = meta.toastId;
        if (meta.fromRemoteTab !== undefined) existing.fromRemoteTab = meta.fromRemoteTab;
        const titleEl = existing.el.querySelector(".ggpp-ct-title");
        const bodyEl = existing.el.querySelector(".ggpp-ct-body");
        if (titleEl) titleEl.textContent = name;
        if (bodyEl) bodyEl.textContent = body;
        existing.remaining = durMs;
        armCard(existing);
        return;
      }

      // In timed mode only, cap stack at 3 so short-lived toasts don't overflow; in persistent mode NEVER auto-evict!
      if (!ctx.settings.keepUntilDismissed && cards.size >= 3) {
        const oldestKey = cards.keys().next().value;
        if (oldestKey !== undefined) dismissCard(oldestKey, { broadcast: false });
      }

      const mode = waitMode();
      const modeCopy = getToastWaitModeCopy();
      const chipLabel = mode === "full" ? modeCopy.chipFull : modeCopy.chipTurn;
      const chipTip = mode === "full" ? modeCopy.tooltipFull : modeCopy.tooltipTurn;

      const el = h(
        "div",
        {
          class: "ggpp-ct",
          role: "status",
          "aria-live": "polite",
          "data-persistent": String(Boolean(ctx.settings.keepUntilDismissed)),
          ...(normId ? { "data-conversation-id": normId } : {}),
        },
        h(
          "button",
          {
            class: "ggpp-ct-main",
            type: "button",
            onclick: () => {
              const targetId = normId ?? (id ? id.trim() : null);
              dismissCard(key, { broadcast: true, reason: "user-click" });
              if (targetId) gemini.navigate(`${gemini.newChatUrl()}/${targetId}`);
            },
          },
          icon(I.check, 16),
          h("span", { class: "ggpp-ct-text" }, h("div", { class: "ggpp-ct-title" }, name), h("div", { class: "ggpp-ct-body" }, body)),
        ),
        h(
          "div",
          { class: "ggpp-ct-actions" },
          ...(ui
            ? [
                h(
                  "button",
                  {
                    class: "ggpp-ct-mode-chip",
                    type: "button",
                    "data-mode": mode,
                    "data-ggpp-tooltip": chipTip,
                    "data-ggpp-tooltip-pos": "below",
                    "aria-label": chipTip,
                    onclick: (ev: MouseEvent) => {
                      ev?.preventDefault?.();
                      ev?.stopPropagation?.();
                      const curMode = waitMode();
                      const curCopy = getToastWaitModeCopy();
                      ui.menu(ev.currentTarget as HTMLElement, [
                        {
                          label: curCopy.menuFull,
                          checked: curMode === "full",
                          onClick: () => setToastWaitMode("full"),
                        },
                        {
                          label: curCopy.menuTurn,
                          checked: curMode === "turn",
                          onClick: () => setToastWaitMode("turn"),
                        },
                      ]);
                    },
                  },
                  h("span", { class: "ggpp-ct-mode-label" }, chipLabel),
                  h("span", { "aria-hidden": "true" }, "▾"),
                ),
              ]
            : []),
          h(
            "button",
            {
              class: "ggpp-ct-x",
              type: "button",
              "aria-label": "Dismiss",
              onclick: (ev: Event) => {
                ev?.stopPropagation?.();
                dismissCard(key, { broadcast: true, reason: "user-close" });
              },
            },
            icon(I.x, 14),
          ),
        ),
      );

      const entry: ToastCard = {
        key,
        el,
        id,
        normId,
        toastId: meta.toastId,
        fromRemoteTab: meta.fromRemoteTab,
        remaining: durMs,
        started: Date.now(),
        hovered: false,
      };

      el.addEventListener("mouseenter", () => {
        entry.hovered = true;
        if (!entry.timer) return;
        clearTimeout(entry.timer);
        entry.timer = undefined;
        entry.remaining -= Date.now() - entry.started;
      });
      el.addEventListener("mouseleave", () => {
        entry.hovered = false;
        if (!cards.has(key) || ctx.settings.keepUntilDismissed) return;
        if (entry.remaining <= 0) dismissCard(key);
        else armCard(entry);
      });

      cards.set(key, entry);
      stack.append(el);
      syncStackChrome();
      armCard(entry);
    }

    const seenReplies = new Set<string>();
    const rememberSeenKey = (key: string) => {
      if (!key) return;
      if (seenReplies.size >= 120) {
        const oldest = seenReplies.values().next().value;
        if (oldest !== undefined) seenReplies.delete(oldest);
      }
      seenReplies.add(key);
    };
    const SUBAGENT_TOAST_NOISE_RE =
      /(?:\b\d+(?:\s*(?:of|\/)\s*\d+)?\s+subagents?\s+(?:running|in\s+progress|completed|complete|done|finished)\b|\ball\s+subagents?\s+(?:completed|complete|done|finished)\b|(?:所有|全部|\d+\s*(?:\/\s*\d+)?\s*[个個]?)?子(?:代理|任务|任務)(?:程式|人)?(?:正在[运運]行|[运運]行中|已?完成|全部完成))/gi;
    const computeReplyDedupKeys = (
      e: ResponseEvent,
      phase: ToastWaitMode = waitMode(),
    ): { primary: string | null; aliases: string[] } => {
      const textSample = (e.text ?? "")
        .replace(SUBAGENT_TOAST_NOISE_RE, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 48);
      const normCid = e.conversationId ? e.conversationId.trim().replace(/^c_/i, "").toLowerCase() : null;
      const anchorTs =
        phase === "full"
          ? (e.workflowStartedAt ?? e.startedAt)
          : (e.turnStartedAt ?? e.startedAt);
      const rawKey =
        e.responseId && textSample
          ? `${e.responseId}:${textSample}`
          : (e.responseId ??
            (normCid
              ? textSample
                ? `${normCid}:${textSample}`
                : anchorTs
                  ? `${normCid}:t:${anchorTs}`
                  : null
              : null));
      const primary = rawKey ? `${phase}:${rawKey}` : null;
      const aliases: string[] = [];
      if (normCid && anchorTs) aliases.push(`${phase}:${normCid}:t:${anchorTs}`);
      if (normCid && textSample.length >= 8) aliases.push(`${phase}:ct:${normCid}:${textSample}`);
      return { primary, aliases };
    };
    const claimReply = (e: ResponseEvent, phase: ToastWaitMode = waitMode()): string | null => {
      const { primary: key, aliases } = computeReplyDedupKeys(e, phase);
      if (!key) return `${phase}:anon:${Date.now().toString(36)}`;
      if (seenReplies.has(key) || aliases.some((a) => seenReplies.has(a))) return null;
      rememberSeenKey(key);
      for (const a of aliases) rememberSeenKey(a);
      return key;
    };

    const publishBackgroundCompletionIfNeeded = (
      e: ResponseEvent,
      mode: ToastWaitMode,
      toastId: string,
      text: string,
    ) => {
      if (isCurrentTabVisible()) return;
      const normCid = normalizeConversationId(e.conversationId) ?? (e.conversationId?.trim() || "");
      const title = e.title || "Chat";
      if (normCid) {
        upsertPendingCrossTabToast({
          toastId,
          conversationId: normCid,
          title,
          text,
          mode,
          originTabId: multiTabBus.tabId,
          createdAt: Date.now(),
        });
      }
      multiTabBus.publish({
        type: "toast:show",
        toastId,
        conversationId: normCid,
        title,
        text: text.slice(0, 280),
        mode,
      });
    };

    const multiTabBus = createMultiTabNotifyBus({
      signal: ctx.signal,
      onMessage: (msg) => {
        if (ctx.signal?.aborted) return;
        if (msg.type === "toast:show") {
          if (!ctx.settings.whenHidden || !isCurrentTabVisible()) return;
          if (seenReplies.has(msg.toastId)) return;
          const curId = gemini.route().conversationId;
          if (msg.conversationId && curId && sameConversationId(msg.conversationId, curId)) {
            rememberSeenKey(msg.toastId);
            removePendingCrossTabToast({ toastId: msg.toastId, conversationId: msg.conversationId });
            multiTabBus.publish({
              type: "toast:ack-visible",
              toastId: msg.toastId,
              conversationId: msg.conversationId,
              action: "already-viewing",
              focused: isCurrentTabFocused(),
            });
            return;
          }
          const deliverRemoteToast = (focusedNow: boolean) => {
            if (ctx.signal?.aborted || !isCurrentTabVisible()) return;
            if (seenReplies.has(msg.toastId)) return;
            if (!focusedNow && focusedAckedToastIds.has(msg.toastId)) return;
            rememberSeenKey(msg.toastId);
            removePendingCrossTabToast({ toastId: msg.toastId, conversationId: msg.conversationId });
            show(msg.conversationId || null, msg.title, msg.text, {
              toastId: msg.toastId,
              fromRemoteTab: true,
            });
            multiTabBus.publish({
              type: "toast:ack-visible",
              toastId: msg.toastId,
              conversationId: msg.conversationId,
              action: "rendered",
              focused: focusedNow,
            });
          };
          if (isCurrentTabFocused()) {
            deliverRemoteToast(true);
          } else if (!pendingTier2Timers.has(msg.toastId)) {
            const t = setTimeout(() => {
              pendingTier2Timers.delete(msg.toastId);
              deliverRemoteToast(isCurrentTabFocused());
            }, FOCUSED_TAB_YIELD_MS);
            (t as { unref?: () => void }).unref?.();
            pendingTier2Timers.set(msg.toastId, t);
          }
          return;
        }

        if (msg.type === "toast:ack-visible") {
          if (msg.focused) {
            focusedAckedToastIds.add(msg.toastId);
            if (focusedAckedToastIds.size > 120) {
              const oldest = focusedAckedToastIds.values().next().value;
              if (oldest !== undefined) focusedAckedToastIds.delete(oldest);
            }
          }
          const tier2Timer = pendingTier2Timers.get(msg.toastId);
          if (tier2Timer !== undefined && msg.focused) {
            clearTimeout(tier2Timer);
            pendingTier2Timers.delete(msg.toastId);
          }
          removePendingCrossTabToast({ toastId: msg.toastId, conversationId: msg.conversationId });
          const normAckCid = normalizeConversationId(msg.conversationId) ?? msg.conversationId;
          // Hidden source tab yields its unseen duplicate card once an active visible Gemini tab took over display!
          if (!isCurrentTabVisible()) {
            if (normAckCid) remoteAckedConvs.add(normAckCid);
            for (const [k, c] of [...cards]) {
              if (
                (c.toastId && c.toastId === msg.toastId) ||
                (normAckCid && c.id && sameConversationId(c.id, normAckCid))
              ) {
                dismissCard(k, { broadcast: false });
              }
            }
          } else if (msg.focused && !isCurrentTabFocused()) {
            // Dual-window split tie-break: unfocused visible window yields if a focused Gemini window rendered it
            for (const [k, c] of [...cards]) {
              if (c.fromRemoteTab && c.toastId === msg.toastId) {
                dismissCard(k, { broadcast: false });
              }
            }
          }
          return;
        }

        if (msg.type === "toast:dismiss") {
          removePendingCrossTabToast({ toastId: msg.toastId, conversationId: msg.conversationId });
          if (msg.conversationId) {
            remoteAckedConvs.delete(normalizeConversationId(msg.conversationId) ?? msg.conversationId);
            dismissForConversation(msg.conversationId, false, { broadcast: false });
          }
          if (msg.toastId) {
            for (const [k, c] of [...cards]) {
              if (c.toastId === msg.toastId) dismissCard(k, { broadcast: false });
            }
          }
          return;
        }

        if (msg.type === "toast:dismiss-all") {
          clearAllPendingCrossTabToasts();
          remoteAckedConvs.clear();
          hideAll({ broadcast: false });
        }
      },
    });

    const flushPendingCrossTabToastsOnVisible = () => {
      if (!isCurrentTabVisible() || !ctx.settings.whenHidden) return;
      const curId = gemini.route().conversationId;
      const normCur = normalizeConversationId(curId) ?? (curId?.trim() || "");
      // If user saw the toast on Tab B and switched directly to Tab A where that chat is already open,
      // clear Tab B's remote toast now that the user is looking directly at the conversation!
      if (normCur && remoteAckedConvs.delete(normCur)) {
        removePendingCrossTabToast({ conversationId: normCur });
        multiTabBus.publish({
          type: "toast:dismiss",
          conversationId: normCur,
          reason: "viewed-conv",
        });
      }
      const pending = readPendingCrossTabToasts();
      for (const rec of pending) {
        if (rec.originTabId === multiTabBus.tabId) continue;
        if (seenReplies.has(rec.toastId)) {
          removePendingCrossTabToast({ toastId: rec.toastId, conversationId: rec.conversationId });
          continue;
        }
        if (normCur && sameConversationId(rec.conversationId, normCur)) {
          rememberSeenKey(rec.toastId);
          removePendingCrossTabToast({ toastId: rec.toastId, conversationId: rec.conversationId });
          multiTabBus.publish({
            type: "toast:ack-visible",
            toastId: rec.toastId,
            conversationId: rec.conversationId,
            action: "already-viewing",
            focused: isCurrentTabFocused(),
          });
          continue;
        }
        rememberSeenKey(rec.toastId);
        removePendingCrossTabToast({ toastId: rec.toastId, conversationId: rec.conversationId });
        show(rec.conversationId, rec.title, rec.text, {
          toastId: rec.toastId,
          fromRemoteTab: true,
        });
        multiTabBus.publish({
          type: "toast:ack-visible",
          toastId: rec.toastId,
          conversationId: rec.conversationId,
          action: "rendered",
          focused: isCurrentTabFocused(),
        });
      }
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
      const rKey = cardKeyOf(convId);
      const t = pendingRetries.get(rKey);
      if (t !== undefined) {
        clearTimeout(t);
        pendingRetries.delete(rKey);
      }
      pendingDeliverers.delete(rKey);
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

    const scheduleSpinnerRetry = (rawConvId: string, deliver: () => boolean, attempt = 0) => {
      const convId = cardKeyOf(rawConvId);
      const prevTimer = pendingRetries.get(convId);
      if (prevTimer !== undefined) {
        clearTimeout(prevTimer);
        pendingRetries.delete(convId);
      }
      const stillActivelyRunning =
        rowShowsGeneratingActivity(findSidebarRow(rawConvId), rawConvId) ||
        Boolean(gemini.isAwaitingSubagentSynthesis?.(rawConvId));
      const maxAttempts = stillActivelyRunning ? 6000 : 600;
      if (attempt >= maxAttempts) {
        pendingDeliverers.delete(convId);
        stopRetryObserverIfIdle();
        return;
      }
      pendingDeliverers.set(convId, deliver);
      ensureRetryObserver(rawConvId);
      const timer = setTimeout(() => {
        pendingRetries.delete(convId);
        if (ctx.signal.aborted) return;
        if (deliver()) {
          clearPendingRetry(convId);
        } else {
          scheduleSpinnerRetry(rawConvId, deliver, attempt + 1);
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
      const mode = waitMode();
      if (mode === "full" && e.workflowComplete === false) return true;
      const isCurrent = !e.away && sameConversationId(e.conversationId, gemini.route().conversationId);
      const isBusyForMode =
        mode === "turn"
          ? (typeof gemini.isReplyStreaming === "function" ? gemini.isReplyStreaming() : gemini.isGenerating())
          : (gemini.isGenerating() || Boolean(gemini.isAwaitingSubagentSynthesis?.()));
      if (isCurrent && (!document.hidden || isBusyForMode || !ctx.settings.whenHidden)) return true;
      if (mode === "full") {
        const queueSvc = ctx.tryUse?.<{ hasPendingAutoSend?: (cid?: string | null) => boolean }>("betterQueue");
        if (queueSvc?.hasPendingAutoSend?.(e.conversationId)) return true;
      }
      const _row = findSidebarRow(e.conversationId);
      const _rs = readRelayConversationState(_row, e.conversationId);
      if (_rs === "failed") { clearPendingRetry(e.conversationId); return true; }
      const _xtab = readCrossTabConvStatusSnapshot(e.conversationId, Date.now(), { excludeOwnTab: true });
      if (
        (_rs === "running" ||
          rowShowsGeneratingActivity(_row, e.conversationId) ||
          Boolean(gemini.isAwaitingSubagentSynthesis?.(e.conversationId)) ||
          Boolean(_xtab && (_xtab.state === "live" || _xtab.awaitingSynthesis))) &&
        mode === "full"
      ) {
        if (allowRetry) {
          scheduleSpinnerRetry(e.conversationId, () => tryToastElsewhere(e, false));
        }
        return false;
      }
      clearPendingRetry(e.conversationId);
      const toastId = claimReply(e, mode);
      if (!toastId) return true;
      show(e.conversationId, e.title, "", { toastId });
      publishBackgroundCompletionIfNeeded(e, mode, toastId, "");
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
      return responseIsTrulyFinalized(
        last,
        gemini.SEL.responseActions,
        gemini.SEL.error,
        gemini.SEL.conversationTurn,
      );
    };

    const readLatestActiveResponseText = (): string => {
      if (typeof gemini.qa !== "function" || !gemini.SEL?.modelResponse) return "";
      const responses = gemini.qa(gemini.SEL.modelResponse);
      const last = responses[responses.length - 1];
      if (!last) return "";
      return (gemini.messageText?.(last, "model") ?? last.textContent ?? "").trim();
    };

    const tryToastResponseEnd = (e: ResponseEvent & { away?: boolean }, allowRetry: boolean): boolean => {
      if (!ctx.settings.whenHidden || !e.hidden || e.error || e.interrupted) return true;
      const mode = waitMode();
      if (mode === "full" && e.workflowComplete === false) return true;
      if (mode === "turn" && e.replyTurnAlreadyEnded) return true;
      const active = isActiveConversation(e);
      if (mode === "full") {
        if (active && (gemini.isGenerating() || Boolean(gemini.isAwaitingSubagentSynthesis?.()))) return true;
        if (!active && e.conversationId && Boolean(gemini.isAwaitingSubagentSynthesis?.(e.conversationId))) {
          if (allowRetry) {
            scheduleSpinnerRetry(e.conversationId, () => tryToastResponseEnd(e, false));
          }
          return false;
        }
        const queueSvc = ctx.tryUse?.<{ hasPendingAutoSend?: (cid?: string | null) => boolean }>("betterQueue");
        if (queueSvc?.hasPendingAutoSend?.(e.conversationId ?? gemini.route().conversationId)) return true;
      } else {
        const turnStillStreaming =
          typeof gemini.isReplyStreaming === "function" ? gemini.isReplyStreaming() : gemini.isGenerating();
        if (active && turnStillStreaming) return true;
      }
      if (isSubagentWaitSentinelText((e.text ?? "").trim())) return true;
      const peerXtabForEnd = e.conversationId
        ? readCrossTabConvStatusSnapshot(e.conversationId, Date.now(), { excludeOwnTab: true })
        : null;
      const rowSpinning =
        (!!e.conversationId && rowShowsGeneratingActivity(findSidebarRow(e.conversationId), e.conversationId)) ||
        Boolean(mode === "full" && !active && peerXtabForEnd && (peerXtabForEnd.state === "live" || peerXtabForEnd.awaitingSynthesis));
      if (active && mode === "full") {
        const subagentsRunning = hasRunningSubagents(document, gemini.SEL?.modelResponse, {
          turnSel: gemini.SEL?.conversationTurn,
          userSel: gemini.SEL?.userQuery,
          hasPromptContent: gemini.hasUserPromptContent,
        });
        if (subagentsRunning) return true;
        const subagentsAwaiting = hasCompletedSubagentsAwaitingReply(document, {
          modelSel: gemini.SEL?.modelResponse,
          turnSel: gemini.SEL?.conversationTurn,
          userSel: gemini.SEL?.userQuery,
          hasPromptContent: gemini.hasUserPromptContent,
          actionsSel: gemini.SEL?.responseActions,
          errorSel: gemini.SEL?.error,
          awaitingSynthesis: Boolean(gemini.isAwaitingSubagentSynthesis?.()),
          rowHasNativeSpinner: rowSpinning,
        });
        if (subagentsAwaiting) return true;
      }
      if (
        !(e.text ?? "").trim() &&
        active &&
        hasActiveThinkingOrToolCall(
          document,
          gemini.SEL?.modelResponse,
          gemini.SEL?.responseActions,
          gemini.SEL?.error,
          gemini.SEL?.conversationTurn,
        )
      ) {
        return true;
      }
      // Foreground DOM actions only apply to the active conversation — never let a finalized
      // foreground chat bypass a still-spinning background conversation's sidebar spinner.
      const finalizedOnScreen = active && hasFinalizedActiveResponseDom();
      if (!finalizedOnScreen && rowSpinning && mode === "full") {
        if (allowRetry && e.conversationId) {
          scheduleSpinnerRetry(e.conversationId, () => tryToastResponseEnd(e, false));
        }
        return false;
      }
      clearPendingRetry(e.conversationId);
      const toastId = claimReply(e, mode);
      if (!toastId) return true;
      const textBody = e.text ?? "";
      show(e.conversationId, e.title, textBody, { toastId });
      publishBackgroundCompletionIfNeeded(e, mode, toastId, textBody);
      return true;
    };

    ctx.on("gemini:response-end", (e: ResponseEvent) => {
      tryToastResponseEnd(e, true);
    });

    ctx.on("gemini:reply-turn-end", (e: ResponseEvent & { away?: boolean }) => {
      if (waitMode() !== "turn" || e.workflowComplete !== false) return;
      if (e.away) {
        tryToastElsewhere(e, false);
        return;
      }
      const text = e.text ?? readLatestActiveResponseText();
      tryToastResponseEnd({ ...e, hidden: Boolean(e.hidden || document.hidden), text }, false);
    });

    ctx.on("gemini:workflow-complete", (e?: ResponseEvent) => {
      if (waitMode() !== "full") return;
      const cid = e?.conversationId ?? gemini.route().conversationId;
      const text = e?.text ?? readLatestActiveResponseText();
      tryToastResponseEnd(
        {
          conversationId: cid,
          title: e?.title || gemini.title?.() || "Chat",
          hidden: Boolean(e?.hidden ?? document.hidden),
          responseId: e?.responseId ?? null,
          responseEl: e?.responseEl ?? null,
          text,
          startedAt: e?.startedAt,
          workflowStartedAt: e?.workflowStartedAt ?? e?.startedAt,
          workflowComplete: true,
        },
        true,
      );
    });

    ctx.on("gemini:response-start", (e?: ResponseEvent) => {
      const id = e?.conversationId ?? gemini.route().conversationId;
      clearPendingRetry(id);
      dismissForConversation(id, Boolean(id && sameConversationId(id, gemini.route().conversationId)), {
        broadcast: true,
        reason: "new-reply-started",
      });
    });

    ctx.on("gemini:generating", (on: boolean) => {
      if (!on) return;
      const curId = gemini.route().conversationId;
      clearPendingRetry(curId);
      dismissForConversation(curId, true, { broadcast: true, reason: "new-reply-started" });
    });

    ctx.on("gemini:stream-start", (e?: ResponseEvent) => {
      clearPendingRetry(e?.conversationId);
      if (e?.conversationId) {
        dismissForConversation(e.conversationId, false, { broadcast: true, reason: "new-reply-started" });
      }
    });

    ctx.on("net:subagent-launch", (e?: { conversationId?: string | null }) => {
      const cid = e?.conversationId ?? gemini.route().conversationId;
      clearPendingRetry(cid);
      if (cid && waitMode() === "full") {
        dismissForConversation(cid, Boolean(sameConversationId(cid, gemini.route().conversationId)), {
          broadcast: true,
          reason: "new-reply-started",
        });
      }
    });

    document.addEventListener(
      "visibilitychange",
      () => {
        if (!document.hidden) {
          flushPendingCrossTabToastsOnVisible();
          if (cards.size && !ctx.settings.keepUntilDismissed) {
            for (const c of [...cards.values()]) {
              if (!c.timer && !c.hovered) {
                if (c.remaining <= 0) dismissCard(c.key, { broadcast: false });
                else armCard(c);
              }
            }
          }
        }
      },
      { signal: ctx.signal as AbortSignal },
    );

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      const onWinFocus = () => {
        if (!ctx.signal?.aborted) flushPendingCrossTabToastsOnVisible();
      };
      try {
        window.addEventListener("focus", onWinFocus);
        ctx.cleanup(() => {
          try {
            window.removeEventListener("focus", onWinFocus);
          } catch {
            /* ignore */
          }
        });
      } catch {
        /* ignore */
      }
    }

    ctx.on("gemini:route", () => {
      const id = gemini.route().conversationId;
      clearPendingRetry(id);
      if (id) {
        dismissForConversation(id, false, {
          broadcast: isCurrentTabVisible(),
          reason: "viewed-conv",
        });
      }
    });
  },
});
