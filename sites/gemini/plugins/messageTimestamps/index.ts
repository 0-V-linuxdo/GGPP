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
export const NEW_CONV_BUCKET = "__new__";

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
  const bucket = conversationId && conversationId !== "null" ? conversationId : NEW_CONV_BUCKET;
  const trimmed = text.slice(0, 240);
  if (!trimmed) return null;
  const base = `${bucket}:u:${hashMessageText(trimmed)}`;
  return occurrence > 0 ? `${base}#${occurrence}` : base;
}

/**
 * Fallback storage key for `model-response` elements before Gemini assigns a
 * server `r_...` response ID (so switching chats mid-stream or receiving a
 * tool/subagent card without `message-content-id-*` never loses its timestamp).
 */
export function buildModelFallbackKey(opts: {
  conversationId: string | null | undefined;
  pairedUserFallbackKey?: string | null;
  subModelIndex?: number;
  modelText?: string;
  occurrence?: number;
}): string | null {
  const {
    conversationId,
    pairedUserFallbackKey,
    subModelIndex = 0,
    modelText = "",
    occurrence = 0,
  } = opts;
  if (pairedUserFallbackKey) {
    return subModelIndex > 0 ? `${pairedUserFallbackKey}:m#${subModelIndex}` : `${pairedUserFallbackKey}:m`;
  }
  const bucket = conversationId && conversationId !== "null" ? conversationId : NEW_CONV_BUCKET;
  const trimmed = modelText.slice(0, 240);
  if (!trimmed) return null;
  const base = `${bucket}:m:${hashMessageText(trimmed)}`;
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
  // Only guard against stale cross-day hash collisions at the top of a virtualized window (no prev anchor);
  // never drop valid fallback stamps just because the user paused >10 min between turns.
  if (prevTimestamp === undefined && nextTimestamp !== undefined && nextTimestamp - candidate > 60 * 60_000) {
    return false;
  }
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
  hasPostLoadSend?: boolean;
  graceMs?: number;
}): boolean {
  const {
    isLastUserQuery,
    isGenerating,
    now,
    routeLoadedAt,
    hasExistingStamp,
    hasPostLoadSend = false,
    graceMs = 2500,
  } = opts;
  if (!isLastUserQuery || hasExistingStamp) return false;
  if (hasPostLoadSend) return true;
  if (!isGenerating) return false;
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
  hasPostLoadSend?: boolean;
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
    hasPostLoadSend = false,
    graceMs = 2500,
  } = opts;
  if (!isLastModelResponse || hasExistingStamp) return false;
  if (!hasPostLoadSend && now - routeLoadedAt < graceMs) return false;
  return hasPostLoadSend || isGenerating || hasRecentSendOrReply || pairedUserRecentlyStamped;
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
    let saveDirty = false;
    const flushSave = () => {
      if (!saveDirty) return;
      clearTimeout(saveTimer);
      saveTimer = undefined;
      saveDirty = false;
      const keys = Object.keys(stamps);
      if (keys.length > MAX) keys.sort((a, b) => stamps[a] - stamps[b]).slice(0, keys.length - MAX).forEach((k) => delete stamps[k]);
      void ctx.data.set("stamps", stamps);
    };
    const save = () => {
      saveDirty = true;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(flushSave, 400);
    };
    const onVisHide = () => {
      if (document.visibilityState === "hidden") flushSave();
    };
    window.addEventListener("pagehide", flushSave, { signal: ctx.signal });
    document.addEventListener("visibilitychange", onVisHide, { signal: ctx.signal });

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
      const attrId =
        respEl.getAttribute("data-response-id") ||
        respEl.getAttribute("data-message-id") ||
        respEl.getAttribute("data-turn-id") ||
        "";
      if (isStableDomId(attrId)) return attrId.trim();
      const idEl = respEl.querySelector<HTMLElement>(
        "[id^='message-content-id-'], [id^='model-response-message-content'], [data-response-id], [data-message-id]",
      );
      const raw =
        idEl?.getAttribute("data-response-id") ||
        idEl?.getAttribute("data-message-id") ||
        idEl?.id ||
        respEl.id ||
        "";
      const cleaned = raw.replace(/^(?:message-content-id-|model-response-message-content)/, "");
      return isStableDomId(cleaned) ? cleaned : null;
    };

    const hasUserPromptContent = (userEl: HTMLElement): boolean => {
      if (gemini.messageText(userEl, "user").trim().length > 0) return true;
      return !!userEl.querySelector(
        "img, video, audio, canvas, user-query-file-preview, uploader-file-preview, .file-preview-container, .uploaded-file-preview, [data-test-id*='attachment' i], [data-test-id*='file' i]",
      );
    };

    const pairedModelResponse = (userEl: HTMLElement, msgs = gemini.messages()): HTMLElement | null => {
      const turnEl = userEl.closest<HTMLElement>(gemini.SEL.conversationTurn);
      const inTurn = turnEl?.querySelector<HTMLElement>(gemini.SEL.modelResponse);
      if (inTurn) return inTurn;
      const idx = msgs.findIndex((m) => m.el === userEl);
      if (idx >= 0 && msgs[idx + 1]?.role === "model") return msgs[idx + 1].el;
      return null;
    };

    const computeUserFallbackForEl = (userEl: HTMLElement): string | null => {
      const text = gemini.messageText(userEl, "user").slice(0, 240);
      if (text) {
        let occurrence = 0;
        for (const other of gemini.qa(gemini.SEL.userQuery)) {
          if (other === userEl) break;
          if (gemini.messageText(other, "user").slice(0, 240) === text) occurrence++;
        }
        return buildUserFallbackKey(gemini.route().conversationId, text, occurrence);
      }
      if (!hasUserPromptContent(userEl)) return null;
      let mediaIdx = 0;
      for (const other of gemini.qa(gemini.SEL.userQuery)) {
        if (other === userEl) break;
        if (!gemini.messageText(other, "user").trim() && hasUserPromptContent(other)) mediaIdx++;
      }
      return buildUserFallbackKey(gemini.route().conversationId, `[media]`, mediaIdx);
    };

    const computeModelFallbackForEl = (
      modelEl: HTMLElement,
      msgs = gemini.messages(),
    ): string | null => {
      const idx = msgs.findIndex((m) => m.el === modelEl);
      if (idx >= 0) {
        let subModelIndex = 0;
        for (let i = idx - 1; i >= 0; i--) {
          if (msgs[i].role === "model") {
            subModelIndex++;
            continue;
          }
          if (msgs[i].role === "user") {
            const uKey = computeUserFallbackForEl(msgs[i].el);
            if (uKey) {
              return buildModelFallbackKey({
                conversationId: gemini.route().conversationId,
                pairedUserFallbackKey: uKey,
                subModelIndex,
              });
            }
          }
        }
      }
      const mText = gemini.messageText(modelEl, "model").slice(0, 240);
      if (!mText) return null;
      let occ = 0;
      for (const other of gemini.qa(gemini.SEL.modelResponse)) {
        if (other === modelEl) break;
        if (gemini.messageText(other, "model").slice(0, 240) === mText) occ++;
      }
      return buildModelFallbackKey({
        conversationId: gemini.route().conversationId,
        modelText: mText,
        occurrence: occ,
      });
    };

    /** Stable keys: both turn and response IDs when present (so arrival of one later never orphans the other), plus occurrence-indexed fallback. */
    const resolveKey = (
      el: HTMLElement,
      msgs = gemini.messages(),
    ): { key: string; isFallback: boolean; stableKeys: string[]; fallbackKey: string | null } | null => {
      const turnEl = el.closest<HTMLElement>(gemini.SEL.conversationTurn);
      const rawTurn = turnEl?.id || turnEl?.getAttribute("data-turn-id") || el.id || el.getAttribute("data-turn-id") || "";
      const turn = isStableDomId(rawTurn) ? rawTurn : "";
      const stableKeys: string[] = [];
      if (el.matches(gemini.SEL.modelResponse)) {
        const fallbackKey = computeModelFallbackForEl(el, msgs);
        if (turn) stableKeys.push(`${turn}:m`);
        const respId = extractResponseId(el);
        if (respId && !stableKeys.includes(respId)) stableKeys.push(respId);
        if (stableKeys.length) return { key: stableKeys[0], isFallback: false, stableKeys, fallbackKey };
        return fallbackKey ? { key: fallbackKey, isFallback: true, stableKeys: [], fallbackKey } : null;
      }
      const fallbackKey = computeUserFallbackForEl(el);
      if (turn) stableKeys.push(`${turn}:u`);
      const respId = extractResponseId(pairedModelResponse(el, msgs));
      if (respId && !stableKeys.includes(`${respId}:u`)) stableKeys.push(`${respId}:u`);
      if (stableKeys.length) return { key: stableKeys[0], isFallback: false, stableKeys, fallbackKey };
      return fallbackKey ? { key: fallbackKey, isFallback: true, stableKeys: [], fallbackKey } : null;
    };

    const lookupStable = (info: NonNullable<ReturnType<typeof resolveKey>>): number | undefined => {
      let found: number | undefined;
      for (const k of info.stableKeys) {
        if (stamps[k] !== undefined) {
          found = stamps[k];
          break;
        }
      }
      if (found !== undefined) {
        let dirty = false;
        for (const k of info.stableKeys) {
          if (stamps[k] === undefined) {
            stamps[k] = found;
            dirty = true;
          }
        }
        if (dirty) save();
      }
      return found;
    };

    const hasStoredStamp = (el: HTMLElement, info: ReturnType<typeof resolveKey>): boolean =>
      pendingStamps.has(el) ||
      !!(
        info &&
        (info.stableKeys.some((k) => stamps[k] !== undefined) ||
          stamps[info.key] !== undefined ||
          (info.fallbackKey && stamps[info.fallbackKey] !== undefined))
      );

    const stableStampOf = (el: HTMLElement, msgs: ReturnType<GeminiApi["messages"]>): number | undefined => {
      const pending = pendingStamps.get(el);
      if (pending) return pending;
      const info = resolveKey(el, msgs);
      if (!info || info.isFallback) return undefined;
      return lookupStable(info);
    };

    const anyRecentStampOf = (
      el: HTMLElement,
      msgs: ReturnType<GeminiApi["messages"]>,
      now: number,
    ): number | undefined => {
      const stable = stableStampOf(el, msgs);
      if (stable !== undefined) return stable;
      const info = resolveKey(el, msgs);
      if (!info) return undefined;
      const candidate = lookupStable(info) ?? stamps[info.key] ?? (info.fallbackKey ? stamps[info.fallbackKey] : undefined);
      if (candidate !== undefined && now >= candidate - 5_000 && now - candidate <= 120_000) {
        return candidate;
      }
      return undefined;
    };

    const fmt = (t: number) => {
      const d = new Date(t);
      const today = new Date().toDateString() === d.toDateString();
      const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
      return today || !ctx.settings.showDate ? time : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${time}`;
    };

    function neighborStableTimestamps(idx: number, msgs: ReturnType<GeminiApi["messages"]>) {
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
      return { prevT, nextT };
    }

    function label(el: HTMLElement, msgs = gemini.messages()) {
      const isUser = el.matches(gemini.SEL.userQuery);
      if (isUser && !hasUserPromptContent(el)) {
        // Hidden/empty subagent wakeup placeholder: never display a floating ghost timestamp.
        el.removeAttribute("data-ggpp-ts");
        return;
      }

      const info = resolveKey(el, msgs);
      let t: number | undefined = pendingStamps.get(el);
      if (t && info) {
        let dirty = false;
        for (const k of info.stableKeys) {
          if (stamps[k] === undefined) {
            stamps[k] = t;
            dirty = true;
          }
        }
        if (info.fallbackKey && stamps[info.fallbackKey] === undefined) {
          stamps[info.fallbackKey] = t;
          dirty = true;
        }
        if (dirty) save();
      }
      if (!t && info) {
        const idx = msgs.findIndex((m) => m.el === el);
        const { prevT, nextT } = neighborStableTimestamps(idx, msgs);
        let stored = info.isFallback ? stamps[info.key] : lookupStable(info);

        // Promote a previously persisted fallback key once the server turn/response ID arrives
        // (e.g. after switching away mid-stream and returning when the reply finished).
        if (stored === undefined && !info.isFallback && info.fallbackKey && stamps[info.fallbackKey] !== undefined) {
          const fbVal = stamps[info.fallbackKey];
          if (isFallbackTimestampConsistent(fbVal, prevT, nextT)) {
            for (const k of info.stableKeys) stamps[k] = fbVal;
            stored = fbVal;
            save();
          }
        }

        if (!isUser) {
          if (stored !== undefined) {
            if (!info.isFallback || (idx >= 0 && isFallbackTimestampConsistent(stored, prevT, nextT))) {
              t = stored;
            }
          }
        } else {
          const pairedEl = pairedModelResponse(el, msgs);
          const pairedModelT = pairedEl ? stableStampOf(pairedEl, msgs) : undefined;
          if (stored) {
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
              for (const k of info.stableKeys) {
                if (resolved.timestamp !== undefined) stamps[k] = resolved.timestamp;
                else delete stamps[k];
              }
              save();
            }
          } else if (pairedModelT !== undefined) {
            // If the paired reply has a verified timestamp, backfill the prompt (~1s earlier) so prompts never lose stamps.
            t = pairedModelT - 1000;
            let dirty = false;
            for (const k of info.stableKeys) {
              if (stamps[k] === undefined) {
                stamps[k] = t;
                dirty = true;
              }
            }
            if (info.fallbackKey && stamps[info.fallbackKey] === undefined) {
              stamps[info.fallbackKey] = t;
              dirty = true;
            }
            if (dirty) save();
          }
        }
      }
      if (!t || (ctx.settings.hideOwnMessages && isUser)) {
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
        }
      }
    }
    /** Per-conversation in-flight reply start times preserved across chat switches. */
    const unstampedReplyByConv = new Map<string, number>();
    const convBucket = (cid: string | null | undefined) => cid || NEW_CONV_BUCKET;
    const relabel = () => {
      const msgs = gemini.messages();
      const bKey = convBucket(gemini.route().conversationId);
      const pendingReplyAt = unstampedReplyByConv.get(bKey);
      if (pendingReplyAt && !gemini.isGenerating()) {
        const lastModel = msgs.findLast((m) => m.role === "model")?.el;
        if (lastModel) {
          const mInfo = resolveKey(lastModel, msgs);
          if (!hasStoredStamp(lastModel, mInfo)) stamp(lastModel, pendingReplyAt);
          unstampedReplyByConv.delete(bKey);
        } else if (Date.now() - pendingReplyAt > 30 * 60_000) {
          unstampedReplyByConv.delete(bKey);
        }
      }
      msgs.forEach((m) => label(m.el, msgs));
    };

    const stamp = (el: HTMLElement | undefined, t: number) => {
      if (!el || !Number.isFinite(t) || t <= 0) return;
      if (el.matches(gemini.SEL.userQuery) && !hasUserPromptContent(el)) return;
      if (!pendingStamps.has(el)) {
        pendingStamps.set(el, t);
      }
      const msgs = gemini.messages();
      const info = resolveKey(el, msgs);
      if (!info) {
        label(el, msgs);
        return;
      }
      let dirty = false;
      for (const k of info.stableKeys) {
        if (stamps[k] === undefined) {
          stamps[k] = t;
          dirty = true;
        }
      }
      if (!info.stableKeys.length && stamps[info.key] === undefined) {
        stamps[info.key] = t;
        dirty = true;
      }
      if (info.fallbackKey && stamps[info.fallbackKey] === undefined) {
        stamps[info.fallbackKey] = t;
        dirty = true;
      }
      if (dirty) save();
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
    const hasPostLoadSendActivity = (now = Date.now()): boolean =>
      lastSendActivityAt >= routeLoadedAt && hasRecentSendActivity(now, 60_000);
    const SEND_OR_STEER_BTN_SEL = [
      gemini.SEL.sendButton,
      "[data-test-id='send-button-container'] button",
      "[data-test-id*='send' i] button",
      "[data-test-id*='steer' i] button",
      "button.send-button",
      "button.submit",
      "button[aria-label*='Send' i]",
      "button[aria-label*='Submit' i]",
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
    ctx.on("gemini:response-start", (e?: ResponseEvent) => {
      const cid = gemini.route().conversationId;
      const bKey = convBucket(cid);
      const start =
        e?.resumed && typeof e.startedAt === "number" && e.startedAt > 0
          ? e.startedAt
          : Date.now();
      replyStart = start;
      unstampedReplyByConv.set(bKey, start);
      if (!e?.resumed && !validSentAt(start)) {
        sentAt = start - 1000;
        sentIn = cid;
      }
    });
    ctx.on("gemini:response-left", (e: ResponseEvent) => {
      if (e?.conversationId) {
        const start = typeof e.startedAt === "number" && e.startedAt > 0 ? e.startedAt : replyStart;
        if (start > 0) unstampedReplyByConv.set(e.conversationId, start);
      }
    });
    // Ids settle while the reply streams, so stamp at the end using the real start time.
    ctx.on("gemini:response-end", (e: ResponseEvent) => {
      const bKey = convBucket(e.conversationId ?? gemini.route().conversationId);
      const savedStart = unstampedReplyByConv.get(bKey);
      const start = replyStart || savedStart || (typeof e.startedAt === "number" && e.startedAt > 0 ? e.startedAt : Date.now() - (e.duration ?? 0));
      const sent = validSentAt(start) || start - 1000;
      sentAt = 0;
      sentIn = null;
      replyStart = 0;
      setTimeout(() => {
        const msgs = gemini.messages();
        const lastUserIdx = msgs.findLastIndex((m) => m.role === "user" && hasUserPromptContent(m.el));
        const lastModelIdx = msgs.findLastIndex((m) => m.role === "model");
        if (lastModelIdx >= 0) {
          const modelEl = msgs[lastModelIdx]?.el;
          const modelInfo = modelEl ? resolveKey(modelEl, msgs) : null;
          const modelAlreadyStamped = !!modelEl && hasStoredStamp(modelEl, modelInfo);
          if (!modelAlreadyStamped) {
            stamp(modelEl, start);
          } else if (modelEl) {
            label(modelEl, msgs);
          }
        }
        unstampedReplyByConv.delete(bKey);
        if (lastUserIdx >= 0) {
          const userEl = msgs[lastUserIdx]?.el;
          const userInfo = userEl ? resolveKey(userEl, msgs) : null;
          const userAlreadyStamped = !!userEl && hasStoredStamp(userEl, userInfo);
          if (userEl && !userAlreadyStamped) {
            stamp(userEl, sent);
          } else if (userEl) {
            label(userEl, msgs);
          }
        }
      }, 300);
    });

    const MOUNT_RETRY_DELAYS = [150, 300, 600, 1200];
    const handleUserQueryMount = (el: HTMLElement, attempt = 0) => {
      if (!el.isConnected) return;
      if (!hasUserPromptContent(el)) {
        const delay = MOUNT_RETRY_DELAYS[attempt];
        if (delay !== undefined) {
          setTimeout(() => handleUserQueryMount(el, attempt + 1), delay);
        }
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
        const hasExistingStamp = hasStoredStamp(el, info);
        if (
          shouldAutoStampLiveUserQuery({
            isLastUserQuery: isLast,
            isGenerating: gemini.isGenerating(),
            now,
            routeLoadedAt,
            hasExistingStamp,
            hasPostLoadSend: hasPostLoadSendActivity(now),
          })
        ) {
          stamp(el, now);
        }
      }
      label(el);
    };

    ctx.cleanup(
      gemini.watch(gemini.SEL.userQuery, (el) => {
        handleUserQueryMount(el, 0);
      }),
    );
    ctx.cleanup(
      gemini.watch(gemini.SEL.modelResponse, (el) => {
        const now = Date.now();
        const all = gemini.qa(gemini.SEL.modelResponse);
        const isLast = all.length === 0 || all[all.length - 1] === el;
        const msgs = gemini.messages();
        const info = resolveKey(el, msgs);
        const hasExistingStamp = hasStoredStamp(el, info);
        const idx = msgs.findIndex((m) => m.el === el);
        let prevUser: HTMLElement | undefined;
        for (let i = idx - 1; i >= 0; i--) {
          if (msgs[i]?.role === "user" && hasUserPromptContent(msgs[i].el)) {
            prevUser = msgs[i].el;
            break;
          }
          if (msgs[i]?.role === "model") break;
        }
        const prevUserStamp = prevUser ? anyRecentStampOf(prevUser, msgs, now) : undefined;
        const pairedUserRecentlyStamped =
          prevUserStamp !== undefined && now >= prevUserStamp - 5_000 && now - prevUserStamp <= 120_000;
        const bKey = convBucket(gemini.route().conversationId);
        const convReplyStart = unstampedReplyByConv.get(bKey) ?? 0;
        const hasRecentReply =
          hasRecentSendActivity(now, 60_000) ||
          (replyStart > 0 && now - replyStart <= 120_000) ||
          (convReplyStart > 0 && now - convReplyStart <= 120_000);
        if (
          shouldAutoStampLiveModelResponse({
            isLastModelResponse: isLast,
            isGenerating: gemini.isGenerating(),
            hasRecentSendOrReply: hasRecentReply,
            pairedUserRecentlyStamped,
            now,
            routeLoadedAt,
            hasExistingStamp,
            hasPostLoadSend: hasPostLoadSendActivity(now),
          })
        ) {
          const candidateStart = replyStart || convReplyStart;
          const liveStart = candidateStart > 0 && now - candidateStart <= 15_000 ? candidateStart : now;
          replyStart = liveStart;
          unstampedReplyByConv.set(bKey, liveStart);
          stamp(el, liveStart);
        }
        label(el, msgs);
      }),
    );
    // Re-apply after navigation and layout changes (and in case Gemini replaced a host).
    ctx.on("gemini:route", ({ route, prev }: { route?: Route; prev?: Route } = {}) => {
      if (prev?.conversationId === null && route?.conversationId) {
        // Brand-new chat created from /app: adopt its new ID and migrate __new__ fallback keys without blocking Turn 1.
        const nextId = route.conversationId;
        if (sentIn === null) sentIn = nextId;
        if (lastSendActivityIn === null) lastSendActivityIn = nextId;
        const pendingNew = unstampedReplyByConv.get(NEW_CONV_BUCKET);
        if (pendingNew !== undefined) {
          unstampedReplyByConv.set(nextId, pendingNew);
          unstampedReplyByConv.delete(NEW_CONV_BUCKET);
        }
        let migrated = false;
        const prefix = `${NEW_CONV_BUCKET}:`;
        for (const k of Object.keys(stamps)) {
          if (k.startsWith(prefix)) {
            const targetKey = `${nextId}:${k.slice(prefix.length)}`;
            if (!stamps[targetKey]) stamps[targetKey] = stamps[k];
            delete stamps[k];
            migrated = true;
          }
        }
        if (migrated) save();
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
