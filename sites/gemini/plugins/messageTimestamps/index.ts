import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi, ResponseEvent } from "../gemini";
import { immersiveTimestampHideCss } from "../gemini/taskLayout";
import { resolveModelTimestampStart } from "./anchor";

/**
 * Gemini shows no message times, so GG++ records them: when you send a prompt
 * and when each reply starts. Messages from before the plugin was on stay unlabeled.
 */

const MAX = 5000;

export function hashMessageText(text: string): number {
  let hash = 0;
  for (const ch of text) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return hash;
}

/**
 * Fallback storage key for user prompts when Gemini does not assign a turn ID.
 * Keeps the first occurrence (`occ === 0`) backwards-compatible and appends `#occ`
 * for repeated identical prompts (e.g. multiple "重试" messages in one chat).
 */
export function buildUserFallbackKey(
  conversationId: string | null | undefined,
  text: string,
  occurrence = 0,
): string | null {
  const trimmed = text.slice(0, 240);
  if (!trimmed) return null;
  const base = `${conversationId}:u:${hashMessageText(trimmed)}`;
  return occurrence > 0 ? `${base}#${occurrence}` : base;
}

export default definePlugin({
  id: "messageTimestamps",
  name: "MessageTimestamps",
  description: "Show when each message was sent. Gemini doesn't keep times, so only messages sent while this is on get one.",
  tags: ["Messages"],
  icon: I.clock,
  updated: "2026-12-12",
  dependencies: ["gemini"],
  settings: {
    showDate: { type: "boolean", label: "Show date", description: "Show the full date for messages older than today.", default: true },
    hideOwnMessages: { type: "boolean", label: "Hide on my messages", description: "Hide timestamps on your own messages.", default: false },
  },
  async start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const stamps = await ctx.data.get<Record<string, number>>("stamps", {});
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        const keys = Object.keys(stamps);
        if (keys.length > MAX) keys.sort((a, b) => stamps[a] - stamps[b]).slice(0, keys.length - MAX).forEach((k) => delete stamps[k]);
        void ctx.data.set("stamps", stamps);
      }, 400);
    };

    // Drawn from an attribute on the message host, so Gemini re-rendering the message content can't wipe it.
    ctx.css(`
      :is(user-query, model-response)[data-ggpp-ts]::before {
        content: attr(data-ggpp-ts); display: block; font: 400 11px/16px var(--ggpp-font);
        color: var(--gem-sys-color--on-surface-variant, #888); opacity: .8; margin-bottom: .125rem;
      }
      /* Prompts: pinned just above the right edge of the bubble (or attached image), whatever layout the host uses. */
      user-query[data-ggpp-ts] { position: relative; }
      user-query[data-ggpp-ts]::before { position: absolute; right: var(--ggpp-ts-end, 0px); top: var(--ggpp-ts-top, -16px); margin: 0; white-space: nowrap; z-index: 2; pointer-events: none; }
      model-response[data-ggpp-ts]::before { padding-inline-start: var(--ggpp-ts-start, 0px); }
      @media print { :is(user-query, model-response)[data-ggpp-ts]::before { display: none; } }
      ${immersiveTimestampHideCss()} { display: none !important; }
    `);

    /** Stable keys: the reply's id for replies; turn/response id (or occurrence-indexed text hash fallback) for prompts. */
    const keyOf = (el: HTMLElement) => {
      const turnEl = el.closest<HTMLElement>(gemini.SEL.conversationTurn);
      const turn = turnEl?.id || turnEl?.getAttribute("data-turn-id") || el.id || el.getAttribute("data-turn-id") || "";
      if (el.matches(gemini.SEL.modelResponse)) return turn ? `${turn}:m` : gemini.responseId(el);
      if (turn) return `${turn}:u`;
      const siblingResp = turnEl?.querySelector<HTMLElement>(gemini.SEL.modelResponse);
      const siblingRespId = siblingResp ? gemini.responseId(siblingResp) : null;
      if (siblingRespId) return `${siblingRespId}:u`;
      const text = gemini.messageText(el, "user").slice(0, 240);
      if (!text) return null;
      let occurrence = 0;
      for (const other of gemini.qa(gemini.SEL.userQuery)) {
        if (other === el) break;
        if (gemini.messageText(other, "user").slice(0, 240) === text) occurrence++;
      }
      return buildUserFallbackKey(gemini.route().conversationId, text, occurrence);
    };

    const fmt = (t: number) => {
      const d = new Date(t);
      const today = new Date().toDateString() === d.toDateString();
      const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
      return today || !ctx.settings.showDate ? time : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${time}`;
    };

    function label(el: HTMLElement) {
      const key = keyOf(el);
      const t = key ? stamps[key] : undefined;
      if (!t || (ctx.settings.hideOwnMessages && el.matches(gemini.SEL.userQuery))) {
        el.removeAttribute("data-ggpp-ts");
        return;
      }
      const text = fmt(t);
      if (el.dataset.ggppTs !== text) el.dataset.ggppTs = text;
      // Line the label up with the visible text column (Gemini centres reply blocks and right-aligns prompts).
      const box = el.getBoundingClientRect();
      if (el.matches(gemini.SEL.modelResponse)) {
        const start = resolveModelTimestampStart(el, box.left, {
          modelText: gemini.SEL.modelText,
          thoughts: gemini.SEL.thoughts,
        });
        if (start !== null) {
          el.style.setProperty("--ggpp-ts-start", `${start}px`);
        }
      } else {
        const bubble = el.querySelector<HTMLElement>(gemini.SEL.userBubble);
        if (bubble) {
          const b = bubble.getBoundingClientRect();
          let topMost = b.top;
          let rightMost = b.right;
          for (const media of el.querySelectorAll<HTMLElement>(
            "img, user-query-file-preview, .file-preview-container, .uploaded-file-preview, .query-content > *",
          )) {
            const r = media.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) continue;
            if (r.top < topMost) topMost = r.top;
            if (r.right > rightMost) rightMost = r.right;
          }
          el.style.setProperty("--ggpp-ts-end", `${Math.max(0, box.right - rightMost + 4)}px`);
          el.style.setProperty("--ggpp-ts-top", `${topMost - box.top - 17}px`);
        }
      }
    }
    /** A reply that started but was never stamped (e.g. the end event was missed during a long reply). */
    let unstampedReplyAt = 0;
    let unstampedIn: string | null = null;
    const relabel = () => {
      const msgs = gemini.messages();
      if (unstampedReplyAt && !gemini.isGenerating() && gemini.route().conversationId === unstampedIn) {
        stamp(msgs.findLast((m) => m.role === "model")?.el, unstampedReplyAt);
        unstampedReplyAt = 0;
      }
      msgs.forEach((m) => label(m.el));
    };

    const stamp = (el: HTMLElement | undefined, t: number) => {
      const key = el && keyOf(el);
      if (!el || !key || stamps[key]) return;
      stamps[key] = t;
      label(el);
      save();
    };

    // Your prompt: the moment you send it, applied to the prompt that appears next.
    let sentAt = 0;
    const onSend = () => (sentAt = Date.now());
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing && gemini.editor()?.contains(e.target as Node)) onSend();
      },
      { capture: true, signal: ctx.signal },
    );
    document.addEventListener(
      "click",
      (e) => {
        if ((e.target as HTMLElement).closest?.("[data-test-id='send-button-container'] button")) onSend();
      },
      { capture: true, signal: ctx.signal },
    );

    let replyStart = 0;
    ctx.on("gemini:response-start", () => {
      replyStart = Date.now();
      unstampedReplyAt = replyStart;
      unstampedIn = gemini.route().conversationId;
      if (!sentAt) sentAt = replyStart - 1000;
    });
    // Ids settle while the reply streams, so stamp at the end using the real start time.
    ctx.on("gemini:response-end", (e: ResponseEvent) => {
      const start = replyStart || Date.now() - (e.duration ?? 0);
      const sent = sentAt || start - 1000;
      sentAt = 0;
      replyStart = 0;
      setTimeout(() => {
        const msgs = gemini.messages();
        stamp(msgs.findLast((m) => m.role === "model")?.el, start);
        unstampedReplyAt = 0;
        stamp(msgs.findLast((m) => m.role === "user")?.el, sent);
      }, 300);
    });

    ctx.cleanup(
      gemini.watch(gemini.SEL.userQuery, (el) => {
        if (sentAt && Date.now() - sentAt < 15_000) {
          const all = gemini.qa(gemini.SEL.userQuery);
          if (all.length === 0 || all[all.length - 1] === el) {
            stamp(el, sentAt);
            sentAt = 0;
          }
        }
        label(el);
      }),
    );
    ctx.cleanup(gemini.watch(gemini.SEL.modelResponse, (el) => label(el)));
    // Re-apply after navigation and layout changes (and in case Gemini replaced a host).
    ctx.on("gemini:route", () => ctx.setTimeout(relabel, 600));
    ctx.setInterval(relabel, 2000);
    window.addEventListener("resize", relabel, { signal: ctx.signal });
    ctx.cleanup(() => {
      clearTimeout(saveTimer);
      document.querySelectorAll("[data-ggpp-ts]").forEach((n) => {
        n.removeAttribute("data-ggpp-ts");
        (n as HTMLElement).style.removeProperty("--ggpp-ts-start");
        (n as HTMLElement).style.removeProperty("--ggpp-ts-end");
        (n as HTMLElement).style.removeProperty("--ggpp-ts-top");
      });
    });
  },
});
