import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi, ResponseEvent, Route } from "../gemini";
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

/**
 * True only for server-generated unique turn/response IDs (e.g. `r_eb13b992a05c9c6f`,
 * 12+ hex chars, UUIDs). Rejects positional or framework DOM IDs like
 * `user-query-content-0`, `model-response-0`, `cdk-overlay-0`, or `mat-...`
 * that collide across turns and conversations.
 */
export function isStableDomId(id: string | null | undefined): boolean {
  if (!id) return false;
  const s = id.trim();
  if (!s) return false;
  if (/(?:^|[-_])(?:r|c|rc)_[0-9a-f]{8,}(?:$|[-_])/i.test(s)) return true;
  if (/^[0-9a-f]{12,}$/i.test(s)) return true;
  if (/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(s)) return true;
  if (/^(?:user-query|model-response|message-content|conversation-container|turn|cdk|mat|ng|mdc)(?:[-_]|$)/i.test(s)) {
    return false;
  }
  return s.length >= 12 && /[a-z]/i.test(s) && /\d/.test(s);
}

/**
 * Guard against stale text-hash collisions in virtualized long chats (e.g. a
 * new "重试" at the bottom hitting an older "重试" scrolled out of the DOM).
 * Rejects any fallback timestamp that violates chronological order relative to
 * known neighboring timestamps in the same conversation.
 */
export function isFallbackTimestampConsistent(
  candidate: number,
  prevTimestamp: number | undefined,
  nextTimestamp: number | undefined,
): boolean {
  if (!Number.isFinite(candidate) || candidate <= 0) return false;
  if (prevTimestamp !== undefined && candidate < prevTimestamp - 60_000) return false;
  if (nextTimestamp !== undefined && candidate > nextTimestamp + 60_000) return false;
  if (nextTimestamp !== undefined && nextTimestamp - candidate > 10 * 60_000) return false;
  return true;
}

/**
 * Validate a stored user-prompt timestamp against neighboring stable timestamps
 * and its paired model response. Detects both fallback collisions and previously
 * poisoned stable keys (e.g. from a stale `sentAt` or positional DOM ID), and
 * self-heals to `pairedModelTimestamp - 1000` when the paired reply is known.
 */
export function resolveUserStoredTimestamp(opts: {
  stored: number | undefined;
  isFallback: boolean;
  inMessageList: boolean;
  prevTimestamp: number | undefined;
  nextTimestamp: number | undefined;
  pairedModelTimestamp: number | undefined;
}): { timestamp: number | undefined; corrupted: boolean } {
  const { stored, isFallback, inMessageList, prevTimestamp, nextTimestamp, pairedModelTimestamp } = opts;
  const fallbackFromReply = pairedModelTimestamp !== undefined ? pairedModelTimestamp - 1000 : undefined;

  if (stored === undefined || !Number.isFinite(stored) || stored <= 0) {
    return { timestamp: undefined, corrupted: false };
  }

  if (isFallback) {
    if (!inMessageList || !isFallbackTimestampConsistent(stored, prevTimestamp, nextTimestamp)) {
      return { timestamp: fallbackFromReply, corrupted: true };
    }
    return { timestamp: stored, corrupted: false };
  }

  const violatesPrev = prevTimestamp !== undefined && stored < prevTimestamp - 60_000;
  const violatesNext = nextTimestamp !== undefined && stored > nextTimestamp + 60_000;
  const staleAgainstPairedReply =
    prevTimestamp === undefined &&
    pairedModelTimestamp !== undefined &&
    pairedModelTimestamp - stored > 60 * 60_000;

  if (violatesPrev || violatesNext || staleAgainstPairedReply) {
    return { timestamp: fallbackFromReply, corrupted: true };
  }

  return { timestamp: stored, corrupted: false };
}

/**
 * Decide whether a newly mounted `user-query` at the bottom of the chat should be
 * auto-stamped immediately as a live steer/follow-up message (even if the send/steer
 * button didn't trigger `onSend`). Guards against stamping historical messages loaded
 * on route navigation or virtualized scroll-up.
 */
export function shouldAutoStampLiveUserQuery(opts: {
  isLastUserQuery: boolean;
  isGenerating: boolean;
  now: number;
  routeLoadedAt: number;
  hasExistingStamp: boolean;
  graceMs?: number;
}): boolean {
  const { isLastUserQuery, isGenerating, now, routeLoadedAt, hasExistingStamp, graceMs = 2500 } = opts;
  if (!isLastUserQuery || !isGenerating || hasExistingStamp) return false;
  return now - routeLoadedAt >= graceMs;
}

/**
 * Decide whether a newly mounted `model-response` at the bottom of the chat should
 * be stamped immediately (e.g. fast connector/tool cards that finish before
 * `gemini:response-end`, or steered replies where a follow-up `user-query` mounts
 * before generation ends). Guards against stamping historical replies on route load
 * or virtualized scroll-up.
 */
export function shouldAutoStampLiveModelResponse(opts: {
  isLastModelResponse: boolean;
  isGenerating: boolean;
  hasRecentSendOrReply: boolean;
  pairedUserRecentlyStamped: boolean;
  now: number;
  routeLoadedAt: number;
  hasExistingStamp: boolean;
  graceMs?: number;
}): boolean {
  const {
    isLastModelResponse,
    isGenerating,
    hasRecentSendOrReply,
    pairedUserRecentlyStamped,
    now,
    routeLoadedAt,
    hasExistingStamp,
    graceMs = 2500,
  } = opts;
  if (!isLastModelResponse || hasExistingStamp) return false;
  if (now - routeLoadedAt < graceMs) return false;
  return isGenerating || hasRecentSendOrReply || pairedUserRecentlyStamped;
}

/**
 * True when an in-flight send/reply belongs to the active conversation, including
 * a brand-new chat started from `/app` (`fromId === null`) that just adopted its
 * server-assigned `conversationId`.
 */
export function isSameOrAdoptedConversation(
  fromId: string | null,
  currentId: string | null,
): boolean {
  return fromId === currentId || (fromId === null && currentId !== null);
}

/**
 * Compute non-negative inset offsets for `user-query[data-ggpp-ts]::before`
 * inside `user-query`'s padded box (`padding-top: 18px`), so the timestamp never
 * protrudes above the host edge into a clipping ancestor (`overflow: hidden` /
 * `contain: paint`) on wide viewports, steer turns, or image-attached prompts.
 */
export function computeUserTimestampOffsets(
  box: { top: number; right: number },
  topMost: number,
  rightMost: number,
): { endPx: number; topPx: number } {
  return {
    endPx: Math.max(0, Math.round(box.right - rightMost + 4)),
    topPx: Math.max(0, Math.round(topMost - box.top - 17)),
  };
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
      /* Prompts: reserve 18px top headroom inside the host so ::before never protrudes into a clipping ancestor. */
      user-query[data-ggpp-ts] { position: relative; padding-top: 18px !important; overflow: visible !important; }
      user-query[data-ggpp-ts]::before { position: absolute; right: var(--ggpp-ts-end, 0px); top: var(--ggpp-ts-top, 0px); margin: 0; white-space: nowrap; z-index: 2; pointer-events: none; }
      model-response[data-ggpp-ts]::before { padding-inline-start: var(--ggpp-ts-start, 0px); }
      @media print { :is(user-query, model-response)[data-ggpp-ts]::before { display: none; } }
      ${immersiveTimestampHideCss()} { display: none !important; }
    `);

    /** Live timestamps for newly mounted prompts/replies before Gemini assigns a stable turn/response ID. */
    const pendingStamps = new WeakMap<HTMLElement, number>();

    const extractResponseId = (respEl: HTMLElement | null | undefined): string | null => {
      if (!respEl) return null;
      const direct = gemini.responseId(respEl);
      if (isStableDomId(direct)) return direct;
      const idEl = respEl.querySelector<HTMLElement>(
        "[id^='message-content-id-'], [id^='model-response-message-content']",
      );
      const raw = idEl?.id || respEl.id || "";
      const cleaned = raw.replace(/^(?:message-content-id-|model-response-message-content)/, "");
      return isStableDomId(cleaned) ? cleaned : null;
    };

    const pairedModelResponse = (userEl: HTMLElement, msgs = gemini.messages()): HTMLElement | null => {
      const turnEl = userEl.closest<HTMLElement>(gemini.SEL.conversationTurn);
      const inTurn = turnEl?.querySelector<HTMLElement>(gemini.SEL.modelResponse);
      if (inTurn) return inTurn;
      const idx = msgs.findIndex((m) => m.el === userEl);
      if (idx >= 0 && msgs[idx + 1]?.role === "model") return msgs[idx + 1].el;
      return null;
    };

    /** Stable keys: the reply's id for replies; turn/paired-response id (or occurrence-indexed text hash fallback) for prompts. */
    const resolveKey = (
      el: HTMLElement,
      msgs = gemini.messages(),
    ): { key: string; isFallback: boolean } | null => {
      const turnEl = el.closest<HTMLElement>(gemini.SEL.conversationTurn);
      const rawTurn = turnEl?.id || turnEl?.getAttribute("data-turn-id") || el.id || el.getAttribute("data-turn-id") || "";
      const turn = isStableDomId(rawTurn) ? rawTurn : "";
      if (el.matches(gemini.SEL.modelResponse)) {
        const k = turn ? `${turn}:m` : extractResponseId(el);
        return k ? { key: k, isFallback: false } : null;
      }
      if (turn) return { key: `${turn}:u`, isFallback: false };
      const respId = extractResponseId(pairedModelResponse(el, msgs));
      if (respId) return { key: `${respId}:u`, isFallback: false };
      const text = gemini.messageText(el, "user").slice(0, 240);
      if (!text) return null;
      let occurrence = 0;
      for (const other of gemini.qa(gemini.SEL.userQuery)) {
        if (other === el) break;
        if (gemini.messageText(other, "user").slice(0, 240) === text) occurrence++;
      }
      const key = buildUserFallbackKey(gemini.route().conversationId, text, occurrence);
      return key ? { key, isFallback: true } : null;
    };

    const stableStampOf = (el: HTMLElement, msgs: ReturnType<GeminiApi["messages"]>): number | undefined => {
      const pending = pendingStamps.get(el);
      if (pending) return pending;
      const info = resolveKey(el, msgs);
      if (!info || info.isFallback) return undefined;
      return stamps[info.key];
    };

    const fmt = (t: number) => {
      const d = new Date(t);
      const today = new Date().toDateString() === d.toDateString();
      const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
      return today || !ctx.settings.showDate ? time : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${time}`;
    };

    function label(el: HTMLElement, msgs = gemini.messages()) {
      const info = resolveKey(el, msgs);
      let t: number | undefined = pendingStamps.get(el);
      if (t && info && !info.isFallback && !stamps[info.key]) {
        stamps[info.key] = t;
        save();
      }
      if (!t && info) {
        const stored = stamps[info.key];
        if (el.matches(gemini.SEL.modelResponse)) {
          t = stored;
        } else if (stored) {
          const idx = msgs.findIndex((m) => m.el === el);
          let prevT: number | undefined;
          let nextT: number | undefined;
          if (idx >= 0) {
            for (let i = idx - 1; i >= 0; i--) {
              prevT = stableStampOf(msgs[i].el, msgs);
              if (prevT !== undefined) break;
            }
            for (let i = idx + 1; i < msgs.length; i++) {
              nextT = stableStampOf(msgs[i].el, msgs);
              if (nextT !== undefined) break;
            }
          }
          const pairedEl = pairedModelResponse(el, msgs);
          const pairedModelT = pairedEl ? stableStampOf(pairedEl, msgs) : undefined;
          const resolved = resolveUserStoredTimestamp({
            stored,
            isFallback: info.isFallback,
            inMessageList: idx >= 0,
            prevTimestamp: prevT,
            nextTimestamp: nextT,
            pairedModelTimestamp: pairedModelT,
          });
          t = resolved.timestamp;
          if (resolved.corrupted && !info.isFallback) {
            if (resolved.timestamp !== undefined) stamps[info.key] = resolved.timestamp;
            else delete stamps[info.key];
            save();
          }
        }
      }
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
        let topMost = Number.POSITIVE_INFINITY;
        let rightMost = Number.NEGATIVE_INFINITY;
        if (bubble) {
          const b = bubble.getBoundingClientRect();
          if (b.width > 0 && b.height > 0) {
            topMost = b.top;
            rightMost = b.right;
          }
        }
        for (const media of el.querySelectorAll<HTMLElement>(
          "img, user-query-file-preview, .file-preview-container, .uploaded-file-preview, .query-content > *",
        )) {
          const r = media.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) continue;
          if (r.top < topMost) topMost = r.top;
          if (r.right > rightMost) rightMost = r.right;
        }
        if (Number.isFinite(topMost) && Number.isFinite(rightMost)) {
          const { endPx, topPx } = computeUserTimestampOffsets(box, topMost, rightMost);
          el.style.setProperty("--ggpp-ts-end", `${endPx}px`);
          el.style.setProperty("--ggpp-ts-top", `${topPx}px`);
        } else {
          // Empty/hidden user-query (e.g. internal subagent wakeup turn with no bubble or media): don't show a floating timestamp.
          el.removeAttribute("data-ggpp-ts");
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
      msgs.forEach((m) => label(m.el, msgs));
    };

    const stamp = (el: HTMLElement | undefined, t: number) => {
      if (!el) return;
      if (!pendingStamps.has(el)) {
        pendingStamps.set(el, t);
      }
      const msgs = gemini.messages();
      const info = resolveKey(el, msgs);
      if (!info) {
        label(el, msgs);
        return;
      }
      if (!stamps[info.key]) {
        stamps[info.key] = t;
        save();
      }
      label(el, msgs);
    };

    // Your prompt: the moment you send it, applied to the prompt that appears next.
    let sentAt = 0;
    let sentIn: string | null = null;
    let lastSendActivityAt = 0;
    let lastSendActivityIn: string | null = null;
    let routeLoadedAt = Date.now();
    const onSend = () => {
      const now = Date.now();
      const cid = gemini.route().conversationId;
      sentAt = now;
      sentIn = cid;
      lastSendActivityAt = now;
      lastSendActivityIn = cid;
    };
    const hasVisibleUserBox = (el: HTMLElement): boolean => {
      const bubble = el.querySelector<HTMLElement>(gemini.SEL.userBubble);
      if (bubble) {
        const b = bubble.getBoundingClientRect();
        if (b.width > 0 && b.height > 0) return true;
      }
      for (const media of el.querySelectorAll<HTMLElement>(
        "img, user-query-file-preview, .file-preview-container, .uploaded-file-preview, .query-content > *",
      )) {
        const r = media.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return true;
      }
      return false;
    };

    const validSentAt = (refTime = Date.now(), maxAgeMs = 60_000): number => {
      if (!sentAt) return 0;
      if (!isSameOrAdoptedConversation(sentIn, gemini.route().conversationId)) return 0;
      if (refTime < sentAt - 5_000 || refTime - sentAt > maxAgeMs) return 0;
      return sentAt;
    };
    const hasRecentSendActivity = (now = Date.now(), maxAgeMs = 60_000): boolean =>
      lastSendActivityAt > 0 &&
      isSameOrAdoptedConversation(lastSendActivityIn, gemini.route().conversationId) &&
      now >= lastSendActivityAt - 5_000 &&
      now - lastSendActivityAt <= maxAgeMs;
    const SEND_OR_STEER_BTN_SEL = [
      "[data-test-id='send-button-container'] button",
      "[data-test-id*='send' i] button",
      "[data-test-id*='steer' i] button",
      "button.send-button",
      "button[aria-label*='Send' i]",
      "button[aria-label*='Steer' i]",
      "button[aria-label*='发送']",
    ].join(", ");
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
        const btn = (e.target as HTMLElement).closest?.<HTMLElement>(SEND_OR_STEER_BTN_SEL);
        if (btn && !btn.matches(".stop, [disabled]") && !btn.closest(".stop")) onSend();
      },
      { capture: true, signal: ctx.signal },
    );

    let replyStart = 0;
    ctx.on("gemini:response-start", () => {
      replyStart = Date.now();
      unstampedReplyAt = replyStart;
      unstampedIn = gemini.route().conversationId;
      if (!validSentAt(replyStart)) {
        sentAt = replyStart - 1000;
        sentIn = unstampedIn;
      }
    });
    // Ids settle while the reply streams, so stamp at the end using the real start time.
    ctx.on("gemini:response-end", (e: ResponseEvent) => {
      const start = replyStart || Date.now() - (e.duration ?? 0);
      const sent = validSentAt(start) || start - 1000;
      sentAt = 0;
      sentIn = null;
      replyStart = 0;
      setTimeout(() => {
        const msgs = gemini.messages();
        const lastUserIdx = msgs.findLastIndex((m) => m.role === "user");
        const lastModelIdx = msgs.findLastIndex((m) => m.role === "model");
        if (lastModelIdx >= 0) {
          const modelEl = msgs[lastModelIdx]?.el;
          const modelInfo = modelEl ? resolveKey(modelEl, msgs) : null;
          const modelAlreadyStamped = !!modelEl && (pendingStamps.has(modelEl) || !!(modelInfo && stamps[modelInfo.key]));
          if (!modelAlreadyStamped) {
            stamp(modelEl, start);
          }
        }
        unstampedReplyAt = 0;
        if (lastUserIdx >= 0) {
          const userEl = msgs[lastUserIdx]?.el;
          const userInfo = userEl ? resolveKey(userEl, msgs) : null;
          const userAlreadyStamped = !!userEl && (pendingStamps.has(userEl) || !!(userInfo && !userInfo.isFallback && stamps[userInfo.key]));
          if (userEl && !userAlreadyStamped && hasVisibleUserBox(userEl)) {
            stamp(userEl, sent);
          }
        }
      }, 300);
    });

    ctx.cleanup(
      gemini.watch(gemini.SEL.userQuery, (el) => {
        if (!hasVisibleUserBox(el)) {
          label(el);
          return;
        }
        const now = Date.now();
        const all = gemini.qa(gemini.SEL.userQuery);
        const isLast = all.length === 0 || all[all.length - 1] === el;
        const freshSent = validSentAt(now, 15_000);
        if (freshSent && isLast) {
          stamp(el, freshSent);
          sentAt = 0;
          sentIn = null;
        } else {
          const info = resolveKey(el);
          const hasExistingStamp = pendingStamps.has(el) || !!(info && !info.isFallback && stamps[info.key]);
          if (
            shouldAutoStampLiveUserQuery({
              isLastUserQuery: isLast,
              isGenerating: gemini.isGenerating(),
              now,
              routeLoadedAt,
              hasExistingStamp,
            })
          ) {
            stamp(el, now);
          }
        }
        label(el);
      }),
    );
    ctx.cleanup(
      gemini.watch(gemini.SEL.modelResponse, (el) => {
        const now = Date.now();
        const all = gemini.qa(gemini.SEL.modelResponse);
        const isLast = all.length === 0 || all[all.length - 1] === el;
        const msgs = gemini.messages();
        const info = resolveKey(el, msgs);
        const hasExistingStamp = pendingStamps.has(el) || !!(info && stamps[info.key]);
        const idx = msgs.findIndex((m) => m.el === el);
        const prevUser = idx > 0 && msgs[idx - 1]?.role === "user" ? msgs[idx - 1].el : undefined;
        const prevUserStamp = prevUser ? stableStampOf(prevUser, msgs) : undefined;
        const pairedUserRecentlyStamped = prevUserStamp !== undefined && now >= prevUserStamp - 5_000 && now - prevUserStamp <= 120_000;
        const hasRecentReply =
          hasRecentSendActivity(now, 60_000) ||
          (replyStart > 0 && now - replyStart <= 120_000);
        if (
          shouldAutoStampLiveModelResponse({
            isLastModelResponse: isLast,
            isGenerating: gemini.isGenerating(),
            hasRecentSendOrReply: hasRecentReply,
            pairedUserRecentlyStamped,
            now,
            routeLoadedAt,
            hasExistingStamp,
          })
        ) {
          const liveStart = replyStart > 0 && now - replyStart <= 15_000 ? replyStart : now;
          stamp(el, liveStart);
        }
        label(el, msgs);
      }),
    );
    // Re-apply after navigation and layout changes (and in case Gemini replaced a host).
    ctx.on("gemini:route", ({ route, prev }: { route?: Route; prev?: Route } = {}) => {
      if (prev?.conversationId === null && route?.conversationId) {
        // Brand-new chat created from /app: adopt its new ID without blocking Turn 1 auto-stamping.
        if (sentIn === null) sentIn = route.conversationId;
        if (lastSendActivityIn === null) lastSendActivityIn = route.conversationId;
        if (unstampedIn === null) unstampedIn = route.conversationId;
      } else {
        routeLoadedAt = Date.now();
      }
      ctx.setTimeout(relabel, 600);
    });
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
