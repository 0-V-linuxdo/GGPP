import { definePlugin } from "../../shims/types";
import { eventElement } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { elementHasUserPromptContent, isMainComposerSendButton, type GeminiApi, type ResponseEvent, type Route } from "../gemini";
import { normalizeConversationId, responseHasFinalChrome, sameConversationId } from "../gemini/generationState";
import { preserveBottomPin } from "../gemini/scrollPin";
import { readSidebarConversations } from "../gemini/sidebarSync";
import { immersiveTimestampHideCss } from "../gemini/taskLayout";
import { resolveModelTimestampStart } from "./anchor";

export { elementHasUserPromptContent };

/**
 * Gemini shows no message times, so GG++ records them: when you send a prompt
 * and when each reply starts and finishes. Messages from before the plugin was on stay unlabeled.
 */

const MAX = 5000;
const SESSION_RECENT_KEY = "ggpp:messageTimestamps:recent";
const SESSION_RECENT_END_KEY = "ggpp:messageTimestamps:recentEnd";
const SESSION_RECENT_MAX = 240;
const INFLIGHT_MAX_AGE_MS = 60 * 60_000;
export const MAX_RESPONSE_DURATION_MS = 60 * 60_000;
export const NEW_CONV_BUCKET = "__new__";

export function resolveTimestampLocale(opts?: {
  htmlLang?: string | null;
  navigatorLang?: string | null;
}): string | undefined {
  const html = (opts?.htmlLang ?? "").trim();
  if (html) {
    const low = html.toLowerCase();
    if (low === "en") return "en-US";
    if (low === "zh") return "zh-CN";
    return html;
  }
  const nav = (opts?.navigatorLang ?? "").trim();
  return nav || undefined;
}

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function getCachedDateTimeFormat(
  locale: string | undefined,
  kind: "day" | "time" | "date",
  timeZone?: string,
): Intl.DateTimeFormat {
  const key = `${locale ?? ""}|${kind}|${timeZone ?? ""}`;
  let fmt = dtfCache.get(key);
  if (!fmt) {
    const tzOpt = timeZone ? { timeZone } : {};
    if (kind === "day") {
      fmt = new Intl.DateTimeFormat("en-CA", tzOpt);
    } else if (kind === "time") {
      fmt = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hour12: false, ...tzOpt });
    } else {
      fmt = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", ...tzOpt });
    }
    if (dtfCache.size > 64) dtfCache.clear();
    dtfCache.set(key, fmt);
  }
  return fmt;
}

export function formatMessageTimestamp(
  t: number,
  opts: { showDate: boolean; now?: number; htmlLang?: string | null; navigatorLang?: string | null; timeZone?: string },
): string {
  const d = new Date(t);
  const nowDate = new Date(opts.now ?? Date.now());
  const today = opts.timeZone
    ? getCachedDateTimeFormat("en-CA", "day", opts.timeZone).format(nowDate) ===
      getCachedDateTimeFormat("en-CA", "day", opts.timeZone).format(d)
    : nowDate.toDateString() === d.toDateString();
  const locale = resolveTimestampLocale({
    htmlLang:
      opts.htmlLang !== undefined
        ? opts.htmlLang
        : typeof document !== "undefined"
          ? (document.documentElement?.getAttribute?.("lang") ?? document.documentElement?.lang ?? "")
          : "",
    navigatorLang: opts.navigatorLang !== undefined ? opts.navigatorLang : typeof navigator !== "undefined" ? navigator.language : "",
  });
  const time = getCachedDateTimeFormat(locale, "time", opts.timeZone).format(d);
  if (today || !opts.showDate) return time;
  const date = getCachedDateTimeFormat(locale, "date", opts.timeZone).format(d);
  return `${date} ${time}`;
}

export function formatMessageTimestampRange(
  start: number,
  end: number | undefined,
  opts: {
    showDate: boolean;
    now?: number;
    htmlLang?: string | null;
    navigatorLang?: string | null;
    timeZone?: string;
    inProgress?: boolean;
  },
): string {
  const startText = formatMessageTimestamp(start, opts);
  if (end === undefined || !Number.isFinite(end) || end <= 0) {
    return startText;
  }
  const effectiveEnd = end < start ? start : end;
  const startDate = new Date(start);
  const endDate = new Date(effectiveEnd);
  const sameDay = opts.timeZone
    ? getCachedDateTimeFormat("en-CA", "day", opts.timeZone).format(startDate) ===
      getCachedDateTimeFormat("en-CA", "day", opts.timeZone).format(endDate)
    : startDate.toDateString() === endDate.toDateString();
  const locale = resolveTimestampLocale({
    htmlLang:
      opts.htmlLang !== undefined
        ? opts.htmlLang
        : typeof document !== "undefined"
          ? (document.documentElement?.getAttribute?.("lang") ?? document.documentElement?.lang ?? "")
          : "",
    navigatorLang: opts.navigatorLang !== undefined ? opts.navigatorLang : typeof navigator !== "undefined" ? navigator.language : "",
  });
  const endTime = getCachedDateTimeFormat(locale, "time", opts.timeZone).format(endDate);
  if (sameDay || !opts.showDate) {
    return `${startText} - ${endTime}`;
  }
  const endDateStr = getCachedDateTimeFormat(locale, "date", opts.timeZone).format(endDate);
  return `${startText} - ${endDateStr} ${endTime}`;
}

export function normalizePromptTextForHash(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function normalizeTurnOrResponseHex(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const rMatch = s.match(/(?:^|[^a-z0-9])(?:r|rc)_([0-9a-f]{8,})(?:$|[^0-9a-f])/i) ?? s.match(/r_([0-9a-f]{8,})/i);
  if (rMatch) return rMatch[1].toLowerCase();
  const bare = s.match(/^([0-9a-f]{12,})$/i);
  if (bare) return bare[1].toLowerCase();
  return null;
}

export function resolveConsistentFallbackFromStamps(opts: {
  stamps: Readonly<Record<string, number>>;
  primaryKeys: readonly string[];
  baseKeys: readonly string[];
  newChatAltKeys?: readonly string[];
  prevTimestamp: number | undefined;
  nextTimestamp: number | undefined;
  now?: number;
}): { timestamp: number; matchedKey: string; fromNewBucket: boolean } | null {
  const {
    stamps,
    primaryKeys,
    baseKeys,
    newChatAltKeys = [],
    prevTimestamp,
    nextTimestamp,
    now = Date.now(),
  } = opts;

  for (const k of primaryKeys) {
    const v = stamps[k];
    if (v !== undefined && isFallbackTimestampConsistent(v, prevTimestamp, nextTimestamp)) {
      return { timestamp: v, matchedKey: k, fromNewBucket: false };
    }
  }

  let best: { timestamp: number; matchedKey: string } | null = null;
  for (const base of baseKeys) {
    // Never scan occurrences strictly below the DOM occurrence already in `primaryKeys`
    // (virtualization only scrolls earlier items out, shifting DOM occurrence down, never up;
    // scanning `occ = 0` for `base#1` would steal occurrence 0's older timestamp).
    let minOcc = 0;
    for (const pk of primaryKeys) {
      if (pk.startsWith(`${base}#`)) {
        const parsed = Number(pk.slice(base.length + 1));
        if (Number.isInteger(parsed) && parsed > minOcc) minOcc = parsed;
      }
    }
    for (let occ = minOcc; occ <= 15; occ++) {
      const candidateKey = occ === 0 ? base : `${base}#${occ}`;
      if (primaryKeys.includes(candidateKey)) continue;
      const v = stamps[candidateKey];
      if (v === undefined || !isFallbackTimestampConsistent(v, prevTimestamp, nextTimestamp)) continue;
      if (!best || (prevTimestamp !== undefined ? Math.abs(v - prevTimestamp) < Math.abs(best.timestamp - prevTimestamp) : v > best.timestamp)) {
        best = { timestamp: v, matchedKey: candidateKey };
      }
    }
  }
  if (best) return { ...best, fromNewBucket: false };

  for (const nk of newChatAltKeys) {
    const v = stamps[nk];
    if (
      v !== undefined &&
      now - v <= 24 * 60 * 60_000 &&
      isFallbackTimestampConsistent(v, prevTimestamp, nextTimestamp)
    ) {
      return { timestamp: v, matchedKey: nk, fromNewBucket: true };
    }
  }

  return null;
}

/**
 * Persist a fallback timestamp without letting an older identical prompt's
 * occupied base key silently discard the new turn's timestamp. When a fallback
 * key already holds a timestamp >60s away (e.g. repeated prompt scrolled out of
 * a virtualized list), allocates the next free `#occ` slot (`#1..#15`) so
 * `resolveConsistentFallbackFromStamps` recovers it accurately across reloads.
 */
export function persistFallbackTimestamp(
  stamps: Record<string, number>,
  fallbackKeys: readonly string[],
  fallbackBases: readonly string[],
  t: number,
): boolean {
  let dirty = false;
  for (const fk of fallbackKeys) {
    if (stamps[fk] === undefined) {
      stamps[fk] = t;
      dirty = true;
    }
  }
  if (dirty) return true;
  for (const fk of fallbackKeys) {
    const existing = stamps[fk];
    if (existing !== undefined && Math.abs(existing - t) <= 60_000) return false;
  }
  for (const base of fallbackBases) {
    for (let occ = 1; occ <= 15; occ++) {
      const slot = `${base}#${occ}`;
      const existing = stamps[slot];
      if (existing !== undefined && Math.abs(existing - t) <= 60_000) return false;
      if (existing === undefined) {
        stamps[slot] = t;
        return true;
      }
    }
  }
  return false;
}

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
 * `user-query-content-0`, `model-response-0`, `cdk-overlay-0`, `mat-...`,
 * or React 19 / Base UI generated IDs like `base-ui-_r_1a_` and `:r1:`
 * that collide across turns and conversations.
 */
export function isStableDomId(id: string | null | undefined): boolean {
  if (!id) return false;
  const s = id.trim();
  if (!s) return false;
  if (/(?:^|[-_])(?:r|c|rc)_[0-9a-f]{8,}(?:$|[-_])/i.test(s)) return true;
  if (/^[0-9a-f]{12,}$/i.test(s)) return true;
  if (/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(s)) return true;
  if (/(?:^|[-_])_r_[0-9a-z]+_(?:$|[-_])/i.test(s) || /:r[0-9a-z]+:/i.test(s)) {
    return false;
  }
  if (
    /^(?:user-query|model-response|message-content|conversation-container|turn|cdk|mat|ng|mdc|base-ui|radix|floating-ui|react-aria|headlessui|mui|aria|spark|collapsible|accordion|popover|tooltip|dialog|menu|listbox|tab|panel|chat-turn|latest-turn)(?:[-_]|$)/i.test(
      s,
    )
  ) {
    return false;
  }
  if (/[-_]\d{1,4}$/.test(s)) return false;
  return s.length >= 16 && /^[a-z0-9_-]+$/i.test(s) && /[a-z0-9]{12,}/i.test(s) && /[a-z]/i.test(s) && /\d/.test(s);
}

/**
 * Validate a persisted storage key in `stamps` / `endStamps`. Keeps inflight
 * keys, conversation-scoped fallback keys (`:u:` / `:m:`), and stable server
 * DOM IDs (with optional `:u` / `:m` / `#N` suffixes), while rejecting leaked
 * framework IDs like `base-ui-_r_1a_`, `_r_1a_`, or `model-response-0`.
 */
export function isValidTimestampStorageKey(key: string): boolean {
  if (!key || typeof key !== "string") return false;
  if (/:__inflight_(?:u|m|me)__$/.test(key)) return true;
  if (/:(?:u|m):/.test(key)) return true;
  const baseId = key.replace(/(?::[um])?(?:#\d+)?$/, "");
  return isStableDomId(baseId);
}

/**
 * Sanitize persisted `stamps` and `endStamps` maps: drops invalid framework-ID
 * keys and non-positive/non-finite timestamps, and purges `endStamps` entries
 * whose implied duration exceeds `MAX_RESPONSE_DURATION_MS` or precedes start
 * by more than 5 seconds.
 */
export function sanitizePersistedTimestampMaps(
  rawStamps: Readonly<Record<string, unknown>> | null | undefined,
  rawEndStamps: Readonly<Record<string, unknown>> | null | undefined,
): {
  stamps: Record<string, number>;
  endStamps: Record<string, number>;
  purgedStamps: boolean;
  purgedEndStamps: boolean;
} {
  const stamps: Record<string, number> = {};
  const endStamps: Record<string, number> = {};
  let purgedStamps = false;
  let purgedEndStamps = false;

  if (rawStamps && typeof rawStamps === "object") {
    for (const [k, v] of Object.entries(rawStamps)) {
      if (isValidTimestampStorageKey(k) && typeof v === "number" && Number.isFinite(v) && v > 0) {
        stamps[k] = v;
      } else {
        purgedStamps = true;
      }
    }
  }
  if (rawEndStamps && typeof rawEndStamps === "object") {
    for (const [k, v] of Object.entries(rawEndStamps)) {
      if (!isValidTimestampStorageKey(k) || typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
        purgedEndStamps = true;
        continue;
      }
      const start = stamps[k];
      if (start !== undefined && (v - start > MAX_RESPONSE_DURATION_MS || v < start - 5_000)) {
        purgedEndStamps = true;
        continue;
      }
      endStamps[k] = v;
    }
  }
  return { stamps, endStamps, purgedStamps, purgedEndStamps };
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
  const violatesNext = nextTimestamp !== undefined && stored > nextTimestamp + 2 * 60_000;
  const violatesPairedReply = pairedModelTimestamp !== undefined && stored > pairedModelTimestamp + 5_000;
  const staleAgainstPairedReply =
    prevTimestamp === undefined &&
    pairedModelTimestamp !== undefined &&
    pairedModelTimestamp - stored > 60 * 60_000;

  if (violatesPrev || violatesNext || violatesPairedReply || staleAgainstPairedReply) {
    return { timestamp: fallbackFromReply, corrupted: true };
  }

  return { timestamp: stored, corrupted: false };
}

/**
 * Validate a stored model-response timestamp against neighboring stable timestamps
 * and its paired user query. Detects stale fallback collisions or previously poisoned
 * stable keys (e.g. from React/Base UI framework IDs or occurrence-0 collisions), and
 * optionally self-heals from the paired user prompt timestamp for the first reply in a turn.
 */
export function resolveModelStoredTimestamp(opts: {
  stored: number | undefined;
  isFallback: boolean;
  inMessageList: boolean;
  prevTimestamp: number | undefined;
  nextTimestamp: number | undefined;
  ownerUserTimestamp: number | undefined;
  allowHealFromOwner?: boolean;
}): { timestamp: number | undefined; corrupted: boolean } {
  const {
    stored,
    isFallback,
    inMessageList,
    prevTimestamp,
    nextTimestamp,
    ownerUserTimestamp,
    allowHealFromOwner = true,
  } = opts;

  if (stored === undefined || !Number.isFinite(stored) || stored <= 0) {
    return { timestamp: undefined, corrupted: false };
  }

  let healedFromOwner: number | undefined;
  if (allowHealFromOwner && ownerUserTimestamp !== undefined && Number.isFinite(ownerUserTimestamp) && ownerUserTimestamp > 0) {
    let candidate =
      prevTimestamp !== undefined ? Math.max(ownerUserTimestamp + 1000, prevTimestamp) : ownerUserTimestamp + 1000;
    if (nextTimestamp !== undefined && candidate > nextTimestamp) {
      candidate = nextTimestamp >= ownerUserTimestamp ? nextTimestamp : ownerUserTimestamp;
    }
    if (nextTimestamp === undefined || candidate <= nextTimestamp + 60_000) {
      healedFromOwner = candidate;
    }
  }

  if (isFallback) {
    if (
      !inMessageList ||
      !isFallbackTimestampConsistent(stored, prevTimestamp, nextTimestamp) ||
      (ownerUserTimestamp !== undefined && stored < ownerUserTimestamp - 5_000)
    ) {
      return { timestamp: healedFromOwner, corrupted: true };
    }
    return { timestamp: stored, corrupted: false };
  }

  const violatesPrev = prevTimestamp !== undefined && stored < prevTimestamp - 60_000;
  const violatesNext = nextTimestamp !== undefined && stored > nextTimestamp + 2 * 60_000;
  const violatesOwnerUser = ownerUserTimestamp !== undefined && stored < ownerUserTimestamp - 5_000;

  if (violatesPrev || violatesNext || violatesOwnerUser) {
    return { timestamp: healedFromOwner, corrupted: true };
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
  isAppendedBottomUser?: boolean;
  isPreExistingOnLoad?: boolean;
  graceMs?: number;
}): boolean {
  const {
    isLastUserQuery,
    isGenerating,
    now,
    routeLoadedAt,
    hasExistingStamp,
    hasPostLoadSend = false,
    isAppendedBottomUser = false,
    isPreExistingOnLoad = false,
    graceMs = 2500,
  } = opts;
  if (!isLastUserQuery || hasExistingStamp) return false;
  if (hasPostLoadSend) return true;
  if (isPreExistingOnLoad && !isAppendedBottomUser) return false;
  if (now - routeLoadedAt < graceMs) return false;
  return isGenerating || isAppendedBottomUser;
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
  isPreExistingOnLoad?: boolean;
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
    isPreExistingOnLoad = false,
    graceMs = 2500,
  } = opts;
  if (!isLastModelResponse || hasExistingStamp) return false;
  if (isPreExistingOnLoad && !hasPostLoadSend) return false;
  if (!hasPostLoadSend && now - routeLoadedAt < graceMs) return false;
  return hasPostLoadSend || isGenerating || hasRecentSendOrReply || pairedUserRecentlyStamped;
}

/**
 * True only when an already-stamped trailing message clearly corresponds to the
 * current in-flight send/reply (within `toleranceMs`), preventing `reconcileInflight`
 * from wiping a fresh in-flight timestamp when `relabel()` runs before the new turn mounts.
 */
export function shouldClearInflightOnExistingStamp(
  existingTimestamp: number | undefined,
  inflightTimestamp: number,
  toleranceMs = 15_000,
): boolean {
  if (existingTimestamp === undefined || !Number.isFinite(existingTimestamp) || existingTimestamp <= 0) {
    return false;
  }
  return existingTimestamp >= inflightTimestamp - toleranceMs;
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
  return fromId === currentId || sameConversationId(fromId, currentId) || (fromId === null && currentId !== null);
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
  description: "Show send and reply times for messages recorded while this is enabled.",
  tags: ["Messages"],
  icon: I.clock,
  updated: "2026-12-14",
  dependencies: ["gemini"],
  settings: {
    showDate: { type: "boolean", label: "Show date", description: "Show the full date for messages older than today.", default: true },
    hideOwnMessages: { type: "boolean", label: "Hide on my messages", description: "Hide timestamps on your own messages.", default: false },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const stamps: Record<string, number> = {};
    const endStamps: Record<string, number> = {};

    const hydrateSessionMap = (storageKey: string, target: Record<string, number>) => {
      try {
        const rawRecent = sessionStorage.getItem(storageKey);
        if (rawRecent) {
          const parsed = JSON.parse(rawRecent) as Record<string, unknown>;
          if (parsed && typeof parsed === "object") {
            for (const [k, v] of Object.entries(parsed)) {
              if (isValidTimestampStorageKey(k) && typeof v === "number" && Number.isFinite(v) && v > 0) target[k] = v;
            }
          }
        }
      } catch {
        /* ignore restricted sessionStorage */
      }
    };
    hydrateSessionMap(SESSION_RECENT_KEY, stamps);
    hydrateSessionMap(SESSION_RECENT_END_KEY, endStamps);
    for (const [k, end] of Object.entries(endStamps)) {
      const start = stamps[k];
      if (start !== undefined && (end - start > MAX_RESPONSE_DURATION_MS || end < start - 5_000)) {
        delete endStamps[k];
      }
    }

    const writeSessionMap = (storageKey: string, source: Record<string, number>) => {
      try {
        const entries = Object.entries(source).filter(([, v]) => Number.isFinite(v) && v > 0);
        entries.sort((a, b) => b[1] - a[1]);
        const recentObj: Record<string, number> = {};
        for (const [k, v] of entries.slice(0, SESSION_RECENT_MAX)) recentObj[k] = v;
        sessionStorage.setItem(storageKey, JSON.stringify(recentObj));
      } catch {
        /* ignore quota / privacy errors */
      }
    };

    const writeSessionRecent = () => {
      writeSessionMap(SESSION_RECENT_KEY, stamps);
      writeSessionMap(SESSION_RECENT_END_KEY, endStamps);
    };

    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    let saveDirty = false;
    let endSaveDirty = false;
    let idbHydrated = false;
    let lastSavedSnapshot: Record<string, number> | null = null;
    let lastSavedEndSnapshot: Record<string, number> | null = null;

    const pruneMap = (map: Record<string, number>) => {
      const keys = Object.keys(map);
      if (keys.length > MAX) {
        keys
          .sort((a, b) => map[a] - map[b])
          .slice(0, keys.length - MAX)
          .forEach((k) => delete map[k]);
      }
    };

    const flushSave = () => {
      if (!saveDirty && !endSaveDirty) return;
      clearTimeout(saveTimer);
      saveTimer = undefined;
      writeSessionRecent();
      if (!idbHydrated) return;
      if (saveDirty) {
        saveDirty = false;
        pruneMap(stamps);
        const snapshot = { ...stamps };
        lastSavedSnapshot = snapshot;
        void ctx.data.set("stamps", snapshot);
      }
      if (endSaveDirty) {
        endSaveDirty = false;
        pruneMap(endStamps);
        const endSnapshot = { ...endStamps };
        lastSavedEndSnapshot = endSnapshot;
        void ctx.data.set("endStamps", endSnapshot);
      }
    };

    const save = () => {
      saveDirty = true;
      if (activeBatch) activeBatch.mutatedStamps = true;
      writeSessionMap(SESSION_RECENT_KEY, stamps);
      clearTimeout(saveTimer);
      saveTimer = setTimeout(flushSave, 120);
    };

    const saveEnd = () => {
      endSaveDirty = true;
      writeSessionMap(SESSION_RECENT_END_KEY, endStamps);
      clearTimeout(saveTimer);
      saveTimer = setTimeout(flushSave, 120);
    };

    void Promise.all([
      Promise.resolve(ctx.data.get<Record<string, number>>("stamps", {})),
      Promise.resolve(ctx.data.get<Record<string, number>>("endStamps", {})),
    ])
      .then(([loaded, loadedEnd]) => {
        const sanitized = sanitizePersistedTimestampMaps(loaded, loadedEnd);
        for (const [k, v] of Object.entries(sanitized.stamps)) {
          if (stamps[k] === undefined) {
            stamps[k] = v;
          }
        }
        for (const [k, v] of Object.entries(sanitized.endStamps)) {
          if (endStamps[k] === undefined) {
            endStamps[k] = v;
          }
        }
        let purgedAfterMerge = false;
        for (const [k, end] of Object.entries(endStamps)) {
          const start = stamps[k];
          if (start !== undefined && (end - start > MAX_RESPONSE_DURATION_MS || end < start - 5_000)) {
            delete endStamps[k];
            purgedAfterMerge = true;
          }
        }
        if (sanitized.purgedStamps) saveDirty = true;
        if (sanitized.purgedEndStamps || purgedAfterMerge) endSaveDirty = true;
        idbHydrated = true;
        if (saveDirty || endSaveDirty) flushSave();
        relabel();
      })
      .catch(() => {
        idbHydrated = true;
        if (saveDirty || endSaveDirty) flushSave();
      });

    ctx.on("data:changed", ({ key: k, value }: { key: string; value: Record<string, number> }) => {
      if (!value || typeof value !== "object") return;
      if (k === "messageTimestamps:stamps" && value !== lastSavedSnapshot) {
        let changed = false;
        for (const [sk, sv] of Object.entries(value)) {
          if (stamps[sk] === undefined && isValidTimestampStorageKey(sk) && typeof sv === "number" && Number.isFinite(sv) && sv > 0) {
            stamps[sk] = sv;
            changed = true;
          }
        }
        if (changed) relabel();
      } else if (k === "messageTimestamps:endStamps" && value !== lastSavedEndSnapshot) {
        let changed = false;
        for (const [sk, sv] of Object.entries(value)) {
          if (endStamps[sk] === undefined && isValidTimestampStorageKey(sk) && typeof sv === "number" && Number.isFinite(sv) && sv > 0) {
            const start = stamps[sk];
            if (start !== undefined && (sv - start > MAX_RESPONSE_DURATION_MS || sv < start - 5_000)) continue;
            endStamps[sk] = sv;
            changed = true;
          }
        }
        if (changed) relabel();
      }
    });

    const onVisHide = () => {
      if (document.visibilityState === "hidden") flushSave();
    };
    window.addEventListener("beforeunload", flushSave, { signal: ctx.signal });
    window.addEventListener("pagehide", flushSave, { signal: ctx.signal });
    document.addEventListener("visibilitychange", onVisHide, { signal: ctx.signal });

    // Drawn from an attribute on the message host, so Gemini re-rendering the message content can't wipe it.
    ctx.css(`
      :is(user-query, [data-test-id="user-query"], [data-testid="user-query"], model-response, [data-test-id="model-response"], [data-testid="model-response"])[data-ggpp-ts]::before {
        content: attr(data-ggpp-ts); display: block; font: 400 11px/16px var(--ggpp-font);
        font-variant-numeric: tabular-nums;
        color: var(--gem-sys-color--on-surface-variant, var(--ggpp-fg-2, #444746)); opacity: .8; margin-bottom: .125rem;
      }
      /* Prompts: reserve 18px top headroom inside the host so ::before never protrudes into a clipping ancestor. */
      :is(user-query, [data-test-id="user-query"], [data-testid="user-query"])[data-ggpp-ts] { position: relative; padding-top: 18px !important; overflow: visible !important; }
      :is(user-query, [data-test-id="user-query"], [data-testid="user-query"])[data-ggpp-ts]::before { position: absolute; right: var(--ggpp-ts-end, 0px); top: var(--ggpp-ts-top, 0px); margin: 0; white-space: nowrap; z-index: 2; pointer-events: none; }
      :is(model-response, [data-test-id="model-response"], [data-testid="model-response"])[data-ggpp-ts]::before { padding-inline-start: var(--ggpp-ts-start, 0px); white-space: nowrap; }
      @media print { :is(user-query, [data-test-id="user-query"], [data-testid="user-query"], model-response, [data-test-id="model-response"], [data-testid="model-response"])[data-ggpp-ts]::before { display: none; } }
      ${immersiveTimestampHideCss()} { display: none !important; }
    `);

    /** Live timestamps for newly mounted prompts/replies before Gemini assigns a stable turn/response ID. */
    const pendingStamps = new WeakMap<HTMLElement, number>();
    /** Live end timestamps for model replies before Gemini assigns a stable turn/response ID. */
    const pendingEndStamps = new WeakMap<HTMLElement, number>();
    /** Model response elements observed while actively generating, used as a fallback if response-end is missed. */
    const seenGeneratingModels = new WeakSet<HTMLElement>();

    const extractResponseId = (respEl: HTMLElement | null | undefined): string | null => {
      if (!respEl) return null;
      const normalizeCandidate = (raw: string | null | undefined): string | null => {
        if (!raw) return null;
        const hex = normalizeTurnOrResponseHex(raw);
        if (hex) return `r_${hex}`;
        const cleaned = String(raw)
          .trim()
          .replace(/^(?:message-content-id-|model-response-message-content[-_]?)/, "");
        return isStableDomId(cleaned) ? cleaned : null;
      };

      const direct = normalizeCandidate(gemini.responseId(respEl));
      if (direct) return direct;

      for (const attr of ["data-model-response-turn-id", "data-response-id", "data-message-id", "data-turn-id"]) {
        const hit = normalizeCandidate(respEl.getAttribute(attr));
        if (hit) return hit;
      }

      // Query explicit server-ID attributes in strict priority order so an earlier React/Base UI
      // element (e.g. thinking accordion with id="base-ui-_r_...") never shadows a real turn ID.
      const turnAttrEl = respEl.querySelector<HTMLElement>("[data-model-response-turn-id]");
      const turnAttrHit = normalizeCandidate(turnAttrEl?.getAttribute("data-model-response-turn-id"));
      if (turnAttrHit) return turnAttrHit;

      const dataIdEl = respEl.querySelector<HTMLElement>("[data-response-id], [data-message-id]");
      const dataIdHit = normalizeCandidate(
        dataIdEl?.getAttribute("data-response-id") || dataIdEl?.getAttribute("data-message-id"),
      );
      if (dataIdHit) return dataIdHit;

      const mcEl = respEl.querySelector<HTMLElement>(
        "message-content[id], [id^='message-content-id-'], [id^='model-response-message-content']",
      );
      const mcHit = normalizeCandidate(mcEl?.id);
      if (mcHit) return mcHit;

      if (typeof respEl.querySelectorAll === "function") {
        for (const rEl of respEl.querySelectorAll<HTMLElement>("[id*='r_']")) {
          const rHex = normalizeTurnOrResponseHex(rEl.id);
          if (rHex) return `r_${rHex}`;
        }
      } else {
        const rEl = respEl.querySelector<HTMLElement>("[id*='r_']");
        const rHex = normalizeTurnOrResponseHex(rEl?.id);
        if (rHex) return `r_${rHex}`;
      }

      const directHit = normalizeCandidate(respEl.id);
      if (directHit) return directHit;

      // Neon Island React fiber fallback (`turnIdOverride` / `currentTurnIdentifiers.requestId`).
      try {
        const host: any = (respEl as any).wrappedJSObject ?? respEl;
        for (const k of Object.keys(host)) {
          if (!k.startsWith("__reactFiber$") && !k.startsWith("__reactInternalInstance$")) continue;
          let cur = host[k];
          let d = 0;
          while (cur && d < 20) {
            const mp = cur.memoizedProps;
            if (mp && typeof mp === "object") {
              const fiberHit =
                normalizeCandidate(mp.turnIdOverride) ??
                normalizeCandidate(mp.turnRef?.currentTurnIdentifiers?.requestId) ??
                normalizeCandidate(mp.turn?.identity?.requestId) ??
                normalizeCandidate(mp.turn?.identity?.responseId);
              if (fiberHit) return fiberHit;
            }
            cur = cur.return;
            d++;
          }
          break;
        }
      } catch {
        /* ignore Xray / test stubs */
      }
      return null;
    };

    const tsFiberEnvCache = new WeakMap<object, any>();
    const extractIslandFiberTurnTimestamp = (targetEl: HTMLElement): number | undefined => {
      try {
        const host: any = (targetEl as any).wrappedJSObject ?? targetEl;
        let fiber: any = null;
        for (const k of Object.keys(host)) {
          if (k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")) {
            fiber = host[k];
            break;
          }
        }
        if (!fiber) return undefined;
        let cur = fiber;
        let d = 0;
        let turnRefId = "";
        let relayEnv: any = null;
        const visited: object[] = [];
        while (cur && d < 400) {
          if (typeof cur === "object") {
            visited.push(cur);
            if (!relayEnv && tsFiberEnvCache.has(cur)) relayEnv = tsFiberEnvCache.get(cur);
          }
          const mp = cur.memoizedProps;
          if (mp && typeof mp === "object") {
            const rawIso =
              (typeof mp.turnRef?.timestamp === "string" && mp.turnRef.timestamp) ||
              (typeof mp.turn?.timestamp === "string" && mp.turn.timestamp) ||
              "";
            if (rawIso) {
              const parsed = Date.parse(rawIso);
              if (Number.isFinite(parsed) && parsed > 0) return parsed;
            }
            if (typeof mp.value?.timestampMs === "number" && Number.isFinite(mp.value.timestampMs) && mp.value.timestampMs > 0) {
              return mp.value.timestampMs;
            }
            if (!turnRefId && typeof mp.turnRef?.__id === "string") {
              turnRefId = mp.turnRef.__id;
            }
            if (!relayEnv) {
              const candidates = [
                mp.queryRef?.environment,
                mp.initialQueryRef?.environment,
                mp.environment,
                mp.relayEnvironment,
                mp.value?.environment,
                mp.value,
              ];
              for (const c of candidates) {
                if (c && typeof c === "object" && typeof c.getStore === "function") {
                  relayEnv = c;
                  break;
                }
              }
            }
          }
          if (turnRefId && relayEnv) break;
          cur = cur.return;
          d++;
        }
        if (relayEnv) {
          for (const f of visited) tsFiberEnvCache.set(f, relayEnv);
        }
        if (relayEnv && turnRefId) {
          const rec = relayEnv.getStore?.()?.getSource?.()?.get?.(turnRefId);
          if (rec && typeof rec.timestamp === "string") {
            const parsed = Date.parse(rec.timestamp);
            if (Number.isFinite(parsed) && parsed > 0) return parsed;
          }
        }
      } catch {
        /* ignore Xray / test stubs */
      }
      return undefined;
    };

    type FallbackBundle = {
      primary: string | null;
      all: string[];
      bases: string[];
      newChatAlts: string[];
    };

    type ResolvedKeyInfo = {
      key: string;
      isFallback: boolean;
      stableKeys: string[];
      readonly fallbackKey: string | null;
      readonly fallbackKeys: string[];
      readonly fallbackBases: string[];
      readonly newChatAltKeys: string[];
    };

    type RelabelBatchContext = {
      cid: string | null;
      msgs: ReturnType<GeminiApi["messages"]>;
      msgIndex: Map<HTMLElement, number>;
      allUsers: HTMLElement[];
      allModels: HTMLElement[] | null;
      rawUserText: WeakMap<HTMLElement, string>;
      cleanUserText: WeakMap<HTMLElement, string>;
      hasUserContent: WeakMap<HTMLElement, boolean>;
      modelText: WeakMap<HTMLElement, string>;
      userFallback: WeakMap<HTMLElement, FallbackBundle>;
      modelFallback: WeakMap<HTMLElement, FallbackBundle>;
      resolvedKeys: WeakMap<HTMLElement, ResolvedKeyInfo | null>;
      mutatedStamps: boolean;
      pendingAlignments: Array<{ el: HTMLElement; isUser: boolean; activelyGenerating: boolean }>;
    };

    let activeBatch: RelabelBatchContext | null = null;

    type AnchorLayoutCache = {
      width: number;
      layoutEpoch: number;
      stateKey: string;
      start?: number | null;
      endPx?: number;
      topPx?: number;
    };
    const anchorCache = new WeakMap<HTMLElement, AnchorLayoutCache>();
    let layoutEpoch = 0;

    const setStyleVar = (el: HTMLElement, prop: string, val: string) => {
      if (el.style.getPropertyValue?.(prop) !== val) {
        el.style.setProperty(prop, val);
      }
    };
    const removeStyleVar = (el: HTMLElement, prop: string) => {
      if (typeof el.style.getPropertyValue !== "function" || el.style.getPropertyValue(prop)) {
        el.style.removeProperty(prop);
      }
    };

    const indexOfMsg = (el: HTMLElement, msgs: ReturnType<GeminiApi["messages"]>): number => {
      if (activeBatch && activeBatch.msgs === msgs) {
        return activeBatch.msgIndex.get(el) ?? -1;
      }
      return msgs.findIndex((m) => m.el === el);
    };

    const getRawUserText = (userEl: HTMLElement): string => {
      if (activeBatch) {
        const cached = activeBatch.rawUserText.get(userEl);
        if (cached !== undefined) return cached;
        const text = gemini.messageText(userEl, "user");
        activeBatch.rawUserText.set(userEl, text);
        return text;
      }
      return gemini.messageText(userEl, "user");
    };

    const extractCleanUserText = (userEl: HTMLElement): string => {
      if (activeBatch) {
        const cached = activeBatch.cleanUserText.get(userEl);
        if (cached !== undefined) return cached;
      }
      const msgText = getRawUserText(userEl);
      const norm = normalizePromptTextForHash(msgText);
      if (norm) {
        activeBatch?.cleanUserText.set(userEl, norm);
        return norm;
      }
      if (typeof userEl.cloneNode === "function") {
        const clone = userEl.cloneNode(true) as HTMLElement;
        clone
          .querySelectorAll?.(
            ".cdk-visually-hidden, .sr-only, .visually-hidden, message-actions, .luminous-actions-container, .query-content-actions, [data-testid='user-turn-actions'], [data-testid='user-submitted-quotes'], button, svg, mat-icon, gem-icon, script, style, [class*='ggpp-'], [id^='ggpp-']",
          )
          .forEach((n) => n.remove());
        const fallback = normalizePromptTextForHash(clone.textContent ?? "");
        if (fallback) {
          activeBatch?.cleanUserText.set(userEl, fallback);
          return fallback;
        }
      }
      activeBatch?.cleanUserText.set(userEl, "");
      return "";
    };

    const hasUserPromptContent = (userEl: HTMLElement): boolean => {
      if (activeBatch) {
        const cached = activeBatch.hasUserContent.get(userEl);
        if (cached !== undefined) return cached;
        const res = elementHasUserPromptContent(userEl, extractCleanUserText(userEl));
        activeBatch.hasUserContent.set(userEl, res);
        return res;
      }
      return elementHasUserPromptContent(userEl, extractCleanUserText(userEl));
    };

    const getNormalizedModelText = (modelEl: HTMLElement): string => {
      if (activeBatch) {
        const cached = activeBatch.modelText.get(modelEl);
        if (cached !== undefined) return cached;
        const text = normalizePromptTextForHash(gemini.messageText(modelEl, "model")).slice(0, 240);
        activeBatch.modelText.set(modelEl, text);
        return text;
      }
      return normalizePromptTextForHash(gemini.messageText(modelEl, "model")).slice(0, 240);
    };

    const rawMessages = () => gemini.messages({ includeSynthetic: true });

    const pairedModelResponse = (userEl: HTMLElement, msgs = rawMessages()): HTMLElement | null => {
      const turnEl = userEl.closest<HTMLElement>(gemini.SEL.conversationTurn);
      const idx = indexOfMsg(userEl, msgs);
      if (idx >= 0 && msgs[idx + 1]?.role === "model") {
        const nextEl = msgs[idx + 1].el;
        if (!turnEl || turnEl.contains(nextEl)) return nextEl;
      }
      const inTurn = turnEl?.querySelector<HTMLElement>(gemini.SEL.modelResponse);
      if (inTurn) return inTurn;
      if (idx >= 0 && msgs[idx + 1]?.role === "model") return msgs[idx + 1].el;
      return null;
    };

    const pairedUserQuery = (modelEl: HTMLElement, msgs = rawMessages()): HTMLElement | null => {
      const turnEl = modelEl.closest<HTMLElement>(gemini.SEL.conversationTurn);
      const turnContentUsers = turnEl
        ? [...turnEl.querySelectorAll<HTMLElement>(gemini.SEL.userQuery)].filter(hasUserPromptContent)
        : [];
      const idx = indexOfMsg(modelEl, msgs);
      if (idx >= 0) {
        for (let i = idx - 1; i >= 0; i--) {
          if (msgs[i].role === "user" && hasUserPromptContent(msgs[i].el)) {
            if (turnContentUsers.length && turnEl && !turnEl.contains(msgs[i].el)) break;
            return msgs[i].el;
          }
        }
      }
      if (turnContentUsers.length) return turnContentUsers[turnContentUsers.length - 1];
      return null;
    };

    const computeUserFallbackBundle = (
      userEl: HTMLElement,
      cid = activeBatch ? activeBatch.cid : gemini.route().conversationId,
    ): FallbackBundle => {
      if (activeBatch && cid === activeBatch.cid) {
        const cached = activeBatch.userFallback.get(userEl);
        if (cached) return cached;
      }
      const rawText = getRawUserText(userEl).slice(0, 240);
      const cleanText = extractCleanUserText(userEl).slice(0, 240);
      const variants = [...new Set([cleanText, rawText].filter(Boolean))];
      const all: string[] = [];
      const bases: string[] = [];
      const newChatAlts: string[] = [];
      const allUsers = activeBatch ? activeBatch.allUsers : gemini.qa(gemini.SEL.userQuery);

      if (variants.length) {
        for (const vText of variants) {
          const isClean = vText === cleanText;
          let occurrence = 0;
          for (const other of allUsers) {
            if (other === userEl) break;
            const otherText = (isClean ? extractCleanUserText(other) : getRawUserText(other)).slice(0, 240);
            if (otherText === vText) occurrence++;
          }
          const k = buildUserFallbackKey(cid, vText, occurrence);
          const base = buildUserFallbackKey(cid, vText, 0);
          if (k && !all.includes(k)) all.push(k);
          if (base && !bases.includes(base)) bases.push(base);
          if (cid) {
            const nk = buildUserFallbackKey(null, vText, 0);
            if (nk && !newChatAlts.includes(nk)) newChatAlts.push(nk);
            const legacyNullKey = `null:u:${hashMessageText(vText.slice(0, 240))}`;
            if (!newChatAlts.includes(legacyNullKey)) newChatAlts.push(legacyNullKey);
          }
        }
        const res = { primary: all[0] ?? null, all, bases, newChatAlts };
        if (activeBatch && cid === activeBatch.cid) activeBatch.userFallback.set(userEl, res);
        return res;
      }

      if (!hasUserPromptContent(userEl)) {
        const empty = { primary: null, all: [], bases: [], newChatAlts: [] };
        if (activeBatch && cid === activeBatch.cid) activeBatch.userFallback.set(userEl, empty);
        return empty;
      }
      let mediaIdx = 0;
      for (const other of allUsers) {
        if (other === userEl) break;
        if (!extractCleanUserText(other) && hasUserPromptContent(other)) mediaIdx++;
      }
      const mk = buildUserFallbackKey(cid, "[media]", mediaIdx);
      const mBase = buildUserFallbackKey(cid, "[media]", 0);
      if (mk) all.push(mk);
      if (mBase) bases.push(mBase);
      if (cid) {
        const mnk = buildUserFallbackKey(null, "[media]", 0);
        if (mnk) newChatAlts.push(mnk);
      }
      const res = { primary: mk, all, bases, newChatAlts };
      if (activeBatch && cid === activeBatch.cid) activeBatch.userFallback.set(userEl, res);
      return res;
    };

    const computeModelFallbackBundle = (
      modelEl: HTMLElement,
      msgs = rawMessages(),
      cid = activeBatch ? activeBatch.cid : gemini.route().conversationId,
    ): FallbackBundle => {
      if (activeBatch && activeBatch.msgs === msgs && cid === activeBatch.cid) {
        const cached = activeBatch.modelFallback.get(modelEl);
        if (cached) return cached;
      }
      const all: string[] = [];
      const bases: string[] = [];
      const newChatAlts: string[] = [];
      const idx = indexOfMsg(modelEl, msgs);
      if (idx >= 0) {
        let subModelIndex = 0;
        for (let i = idx - 1; i >= 0; i--) {
          if (msgs[i].role === "model") {
            subModelIndex++;
            continue;
          }
          if (msgs[i].role === "user") {
            const uBundle = computeUserFallbackBundle(msgs[i].el, cid);
            if (uBundle.all.length) {
              for (const uk of uBundle.all) {
                const mk = buildModelFallbackKey({ conversationId: cid, pairedUserFallbackKey: uk, subModelIndex });
                if (mk && !all.includes(mk)) all.push(mk);
                if (subModelIndex === 0) {
                  const m0 = buildModelFallbackKey({ conversationId: cid, pairedUserFallbackKey: uk, subModelIndex: 0 });
                  if (m0 && !bases.includes(m0)) bases.push(m0);
                }
              }
              for (const unk of uBundle.newChatAlts) {
                const mnk = buildModelFallbackKey({ conversationId: null, pairedUserFallbackKey: unk, subModelIndex });
                if (mnk && !newChatAlts.includes(mnk)) newChatAlts.push(mnk);
              }
              const res = { primary: all[0] ?? null, all, bases, newChatAlts };
              if (activeBatch && activeBatch.msgs === msgs && cid === activeBatch.cid) {
                activeBatch.modelFallback.set(modelEl, res);
              }
              return res;
            }
          }
        }
      }
      const mText = getNormalizedModelText(modelEl);
      if (!mText) {
        const empty = { primary: null, all: [], bases: [], newChatAlts: [] };
        if (activeBatch && activeBatch.msgs === msgs && cid === activeBatch.cid) {
          activeBatch.modelFallback.set(modelEl, empty);
        }
        return empty;
      }
      const allModels = activeBatch
        ? (activeBatch.allModels ??= gemini.qa(gemini.SEL.modelResponse))
        : gemini.qa(gemini.SEL.modelResponse);
      let occ = 0;
      for (const other of allModels) {
        if (other === modelEl) break;
        if (getNormalizedModelText(other) === mText) occ++;
      }
      const mk = buildModelFallbackKey({ conversationId: cid, modelText: mText, occurrence: occ });
      const mb = buildModelFallbackKey({ conversationId: cid, modelText: mText, occurrence: 0 });
      if (mk) all.push(mk);
      if (mb) bases.push(mb);
      if (cid) {
        const mnk = buildModelFallbackKey({ conversationId: null, modelText: mText, occurrence: 0 });
        if (mnk) newChatAlts.push(mnk);
      }
      const res = { primary: mk, all, bases, newChatAlts };
      if (activeBatch && activeBatch.msgs === msgs && cid === activeBatch.cid) {
        activeBatch.modelFallback.set(modelEl, res);
      }
      return res;
    };

    const pushUnique = (arr: string[], key: string | null | undefined) => {
      if (key && !arr.includes(key)) arr.push(key);
    };

    const makeLazyStableKeyInfo = (stableKeys: string[], computeFb: () => FallbackBundle): ResolvedKeyInfo => {
      let fbCache: FallbackBundle | null = null;
      const getFb = (): FallbackBundle => (fbCache ??= computeFb());
      return {
        key: stableKeys[0],
        isFallback: false,
        stableKeys,
        get fallbackKey() {
          return getFb().primary;
        },
        get fallbackKeys() {
          return getFb().all;
        },
        get fallbackBases() {
          return getFb().bases;
        },
        get newChatAltKeys() {
          return getFb().newChatAlts;
        },
      };
    };

    const resolveKey = (
      el: HTMLElement,
      msgs = rawMessages(),
    ): ResolvedKeyInfo | null => {
      if (activeBatch && activeBatch.msgs === msgs && activeBatch.resolvedKeys.has(el)) {
        return activeBatch.resolvedKeys.get(el) ?? null;
      }
      const cacheAndReturn = (res: ResolvedKeyInfo | null): ResolvedKeyInfo | null => {
        if (activeBatch && activeBatch.msgs === msgs) {
          activeBatch.resolvedKeys.set(el, res);
        }
        return res;
      };
      const turnEl = el.closest<HTMLElement>(gemini.SEL.conversationTurn);
      const rawTurn = turnEl?.id || turnEl?.getAttribute("data-turn-id") || el.id || el.getAttribute("data-turn-id") || "";
      const turn = isStableDomId(rawTurn) ? rawTurn.trim() : "";
      const turnHex = normalizeTurnOrResponseHex(turn);
      const stableKeys: string[] = [];

      if (el.matches(gemini.SEL.modelResponse)) {
        const inTurnModels = turnEl ? [...turnEl.querySelectorAll<HTMLElement>(gemini.SEL.modelResponse)] : [];
        const inTurnIdx = Math.max(0, inTurnModels.indexOf(el));
        let logicalModelIdx = inTurnIdx;
        let logicalModelCount = inTurnModels.length;
        if (msgs && msgs.length > 1) {
          const elMsgIdx = indexOfMsg(el, msgs);
          if (elMsgIdx >= 0) {
            const ownerU = pairedUserQuery(el, msgs);
            const ownerUIdx = ownerU ? indexOfMsg(ownerU, msgs) : -1;
            const logicalModels: HTMLElement[] = [];
            for (let mi = ownerUIdx + 1; mi < msgs.length; mi++) {
              if (msgs[mi]?.role === "user" && hasUserPromptContent(msgs[mi].el)) break;
              if (msgs[mi]?.role === "model") logicalModels.push(msgs[mi].el);
            }
            if (logicalModels.length > logicalModelCount) {
              logicalModelCount = logicalModels.length;
              const lIdx = logicalModels.indexOf(el);
              if (lIdx >= 0) logicalModelIdx = lIdx;
            }
          }
        }
        const suffix = logicalModelIdx > 0 ? `#${logicalModelIdx}` : "";

        const respId = extractResponseId(el);
        const respHex = normalizeTurnOrResponseHex(respId);
        const sharedRespId =
          !!respId &&
          logicalModelCount > 1 &&
          (inTurnModels.some((other) => other !== el && extractResponseId(other) === respId) ||
            (logicalModelIdx > 0 &&
              !!msgs &&
              msgs.some((m) => m.role === "model" && m.el !== el && extractResponseId(m.el) === respId)) ||
            (!!turn && (respId === turn || (!!respHex && !!turnHex && respHex === turnHex))));
        const respSuffix = sharedRespId ? suffix : "";
        if (respId) {
          pushUnique(stableKeys, `${respId}${respSuffix}`);
          if (respHex) {
            pushUnique(stableKeys, `r_${respHex}${respSuffix}`);
            pushUnique(stableKeys, `${respHex}:m${respSuffix}`);
          }
        }
        if (turn) {
          pushUnique(stableKeys, `${turn}:m${suffix}`);
          if (turnHex) {
            pushUnique(stableKeys, `${turnHex}:m${suffix}`);
            if (logicalModelIdx === 0) pushUnique(stableKeys, `r_${turnHex}`);
            else pushUnique(stableKeys, `r_${turnHex}#${logicalModelIdx}`);
          }
        }
        if (stableKeys.length) {
          return cacheAndReturn(makeLazyStableKeyInfo(stableKeys, () => computeModelFallbackBundle(el, msgs)));
        }
        const fb = computeModelFallbackBundle(el, msgs);
        return cacheAndReturn(
          fb.primary
            ? {
                key: fb.primary,
                isFallback: true,
                stableKeys: [],
                fallbackKey: fb.primary,
                fallbackKeys: fb.all,
                fallbackBases: fb.bases,
                newChatAltKeys: fb.newChatAlts,
              }
            : null,
        );
      }

      const inTurnUsers = turnEl ? [...turnEl.querySelectorAll<HTMLElement>(gemini.SEL.userQuery)].filter(hasUserPromptContent) : [];
      const inTurnIdx = Math.max(0, inTurnUsers.indexOf(el));
      const suffix = inTurnIdx > 0 ? `#${inTurnIdx}` : "";

      if (turn) {
        pushUnique(stableKeys, `${turn}:u${suffix}`);
        if (turnHex) {
          pushUnique(stableKeys, `${turnHex}:u${suffix}`);
          pushUnique(stableKeys, `r_${turnHex}:u${suffix}`);
        }
      }
      const respId = extractResponseId(pairedModelResponse(el, msgs));
      const respHex = normalizeTurnOrResponseHex(respId);
      if (respId) {
        pushUnique(stableKeys, `${respId}:u${suffix}`);
        if (respHex) {
          pushUnique(stableKeys, `r_${respHex}:u${suffix}`);
          pushUnique(stableKeys, `${respHex}:u${suffix}`);
        }
      }
      if (stableKeys.length) {
        return cacheAndReturn(makeLazyStableKeyInfo(stableKeys, () => computeUserFallbackBundle(el)));
      }
      const fb = computeUserFallbackBundle(el);
      return cacheAndReturn(
        fb.primary
          ? {
              key: fb.primary,
              isFallback: true,
              stableKeys: [],
              fallbackKey: fb.primary,
              fallbackKeys: fb.all,
              fallbackBases: fb.bases,
              newChatAltKeys: fb.newChatAlts,
            }
          : null,
      );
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

    const lookupStableEnd = (info: NonNullable<ReturnType<typeof resolveKey>>): number | undefined => {
      let found: number | undefined;
      for (const k of info.stableKeys) {
        if (endStamps[k] !== undefined) {
          found = endStamps[k];
          break;
        }
      }
      if (found !== undefined) {
        let dirty = false;
        for (const k of info.stableKeys) {
          if (endStamps[k] === undefined) {
            endStamps[k] = found;
            dirty = true;
          }
        }
        if (dirty) saveEnd();
      }
      return found;
    };

    const hasValidStamp = (el: HTMLElement, msgs = rawMessages()): boolean =>
      pendingStamps.has(el) || verifiedStampOf(el, msgs) !== undefined;

    const hasExistingEndStamp = (el: HTMLElement, msgs = rawMessages()): boolean => {
      if (pendingEndStamps.has(el)) return true;
      const info = resolveKey(el, msgs);
      if (!info) return false;
      const modelStart = pendingStamps.get(el) ?? verifiedStampOf(el, msgs);
      const isConsistentEnd = (val: number | undefined): boolean =>
        val !== undefined && (modelStart === undefined || val >= modelStart - 5_000);
      if (!info.isFallback && isConsistentEnd(lookupStableEnd(info))) return true;
      for (const k of info.fallbackKeys) {
        if (isConsistentEnd(endStamps[k])) return true;
      }
      return false;
    };

    const stableStampOf = (el: HTMLElement, msgs: ReturnType<GeminiApi["messages"]>): number | undefined => {
      const pending = pendingStamps.get(el);
      if (pending) return pending;
      const info = resolveKey(el, msgs);
      if (!info || info.isFallback) return undefined;
      return lookupStable(info);
    };

    const verifiedStampOf = (
      el: HTMLElement,
      msgs: ReturnType<GeminiApi["messages"]>,
    ): number | undefined => {
      const pending = pendingStamps.get(el);
      if (pending) return pending;
      const info = resolveKey(el, msgs);
      if (!info) return undefined;
      const idx = indexOfMsg(el, msgs);
      const { prevT, nextT } = neighborStableTimestamps(idx, msgs);
      if (!info.isFallback) {
        const stable = lookupStable(info);
        if (stable !== undefined) {
          const violatesPrev = prevT !== undefined && stable < prevT - 60_000;
          const violatesNext = nextT !== undefined && stable > nextT + 2 * 60_000;
          if (!violatesPrev && !violatesNext) return stable;
          return undefined;
        }
      }
      const fb = resolveConsistentFallbackFromStamps({
        stamps,
        primaryKeys: info.fallbackKeys,
        baseKeys: info.fallbackBases,
        newChatAltKeys: idx >= 0 && idx <= 2 ? info.newChatAltKeys : [],
        prevTimestamp: prevT,
        nextTimestamp: nextT,
      });
      return fb?.timestamp;
    };

    const anyRecentStampOf = (
      el: HTMLElement,
      msgs: ReturnType<GeminiApi["messages"]>,
      now: number,
      maxAgeMs = INFLIGHT_MAX_AGE_MS,
    ): number | undefined => {
      const verified = verifiedStampOf(el, msgs);
      if (verified !== undefined && now >= verified - 5_000 && now - verified <= maxAgeMs) {
        return verified;
      }
      const info = resolveKey(el, msgs);
      if (!info) return undefined;
      const candidate =
        lookupStable(info) ??
        stamps[info.key] ??
        info.fallbackKeys.map((k) => stamps[k]).find((v) => v !== undefined);
      if (candidate !== undefined && now >= candidate - 5_000 && now - candidate <= maxAgeMs) {
        return candidate;
      }
      return undefined;
    };

    const fmt = (t: number) => formatMessageTimestamp(t, { showDate: !!ctx.settings.showDate });
    const fmtRange = (start: number, end: number | undefined, inProgress: boolean) =>
      formatMessageTimestampRange(start, end, { showDate: !!ctx.settings.showDate, inProgress });

    const settledByReplyTurnEnd = new WeakSet<HTMLElement>();

    const isModelInProgress = (el: HTMLElement, msgs: ReturnType<GeminiApi["messages"]>): boolean => {
      const lastUserIdx = msgs.findLastIndex((m) => m.role === "user" && hasUserPromptContent(m.el));
      const elIdx = indexOfMsg(el, msgs);
      if (elIdx < 0 || elIdx < lastUserIdx) return false;
      for (let i = elIdx + 1; i < msgs.length; i++) {
        if (msgs[i].role === "model") return false;
      }
      const turnStatus = (el.getAttribute?.("data-turn-status") ?? "").trim().toLowerCase();
      if (turnStatus === "pending" || turnStatus === "streaming") return true;
      if (settledByReplyTurnEnd.has(el)) return false;
      if (typeof gemini.isReplyStreaming === "function") return gemini.isReplyStreaming();
      return gemini.isGenerating();
    };

    const purgePrematureEndForElement = (
      el: HTMLElement | undefined,
      msgs?: ReturnType<GeminiApi["messages"]>,
    ) => {
      if (!el) return;
      pendingEndStamps.delete(el);
      if (el.dataset?.ggppDurationMs) {
        delete el.dataset.ggppDurationMs;
      }
      const info = resolveKey(el, msgs ?? rawMessages());
      if (!info) return;
      let dirty = false;
      for (const k of [...info.stableKeys, info.key, ...info.fallbackKeys]) {
        if (k && endStamps[k] !== undefined) {
          delete endStamps[k];
          dirty = true;
        }
      }
      if (dirty) saveEnd();
    };

    function neighborStableTimestamps(idx: number, msgs: ReturnType<GeminiApi["messages"]>) {
      let prevT: number | undefined;
      let nextT: number | undefined;
      if (idx >= 0) {
        for (let i = idx - 1; i >= 0; i--) {
          if (msgs[i].role === "user" && !hasUserPromptContent(msgs[i].el)) continue;
          prevT = stableStampOf(msgs[i].el, msgs);
          if (prevT !== undefined) break;
        }
        for (let i = idx + 1; i < msgs.length; i++) {
          if (msgs[i].role === "user" && !hasUserPromptContent(msgs[i].el)) continue;
          nextT = stableStampOf(msgs[i].el, msgs);
          if (nextT !== undefined) break;
        }
      }
      return { prevT, nextT };
    }

    /**
     * Collect timestamp evidence across all containers belonging to one logical user turn
     * (from `userIdx + 1` up to the next contentful `<user-query>`), covering multi-container
     * subagent runs where Gemini inserts an empty synthetic `<user-query>` before the final
     * synthesis `<model-response>`.
     */
    function resolveLogicalTurnEvidence(
      userIdx: number,
      msgs: ReturnType<GeminiApi["messages"]>,
      prevT: number | undefined,
      nextT: number | undefined,
    ): { firstModelT: number | undefined; ghostUserT: number | undefined } {
      let firstModelT: number | undefined;
      let ghostUserT: number | undefined;
      let sawFirstModel = false;
      for (let i = userIdx + 1; i < msgs.length; i++) {
        if (msgs[i].role === "user") {
          if (hasUserPromptContent(msgs[i].el)) break;
          if (ghostUserT === undefined) {
            const ghostInfo = resolveKey(msgs[i].el, msgs);
            const candidate = ghostInfo && !ghostInfo.isFallback ? lookupStable(ghostInfo) : undefined;
            if (
              candidate !== undefined &&
              (prevT === undefined || candidate >= prevT - 60_000) &&
              (nextT === undefined || candidate <= nextT + 60_000)
            ) {
              ghostUserT = candidate;
            }
          }
          continue;
        }
        if (!sawFirstModel) {
          sawFirstModel = true;
          const mt = verifiedStampOf(msgs[i].el, msgs);
          if (mt !== undefined) firstModelT = mt;
        }
      }
      return { firstModelT, ghostUserT };
    }

    function computeAnchorAlignment(
      el: HTMLElement,
      isUser: boolean,
      activelyGenerating: boolean,
    ): Array<{ el: HTMLElement; prop: string; val: string }> {
      const writes: Array<{ el: HTMLElement; prop: string; val: string }> = [];
      if (!isUser) {
        const thoughtBtn = el.querySelector<HTMLElement>(
          "button[aria-expanded], .thoughts-header-button, [data-test-id='thoughts-header-button'], [data-testid='spark-thinking-steps-header']",
        );
        const thoughtState = thoughtBtn
          ? `${thoughtBtn.getAttribute("aria-expanded") ?? ""}:${thoughtBtn.previousElementSibling?.classList?.contains("ggpp-response-timer") ? "1" : "0"}`
          : "none";
        const hasModelText = el.querySelector(gemini.SEL.modelText) ? "1" : "0";
        const stateKey = `${activelyGenerating ? "1" : "0"}|${hasModelText}|${thoughtState}`;
        const width = el.offsetWidth ?? 0;
        const cached = width > 0 ? anchorCache.get(el) : undefined;
        if (
          cached &&
          cached.width === width &&
          cached.layoutEpoch === layoutEpoch &&
          cached.stateKey === stateKey &&
          cached.start !== null &&
          cached.start !== undefined &&
          !activelyGenerating
        ) {
          writes.push({ el, prop: "--ggpp-ts-start", val: `${cached.start}px` });
        } else {
          const box = el.getBoundingClientRect();
          const start = resolveModelTimestampStart(el, box.left, {
            modelText: gemini.SEL.modelText,
            thoughts: gemini.SEL.thoughts,
          });
          if (start !== null) {
            writes.push({ el, prop: "--ggpp-ts-start", val: `${start}px` });
          }
          if (width > 0) {
            anchorCache.set(el, { width, layoutEpoch, stateKey, start });
          }
        }
      } else {
        const mediaNodes = el.querySelectorAll<HTMLElement>(
          "img, user-query-file-preview, .file-preview-container, .uploaded-file-preview, .query-content > *, [data-testid='user-submitted-quotes']",
        );
        const width = el.offsetWidth ?? 0;
        const stateKey = `u|${mediaNodes.length}`;
        const cached = width > 0 ? anchorCache.get(el) : undefined;
        if (
          cached &&
          cached.width === width &&
          cached.layoutEpoch === layoutEpoch &&
          cached.stateKey === stateKey &&
          cached.endPx !== undefined &&
          cached.topPx !== undefined
        ) {
          writes.push(
            { el, prop: "--ggpp-ts-end", val: `${cached.endPx}px` },
            { el, prop: "--ggpp-ts-top", val: `${cached.topPx}px` },
          );
        } else {
          const box = el.getBoundingClientRect();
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
          for (const media of mediaNodes) {
            const r = media.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) continue;
            if (r.top < topMost) topMost = r.top;
            if (r.right > rightMost) rightMost = r.right;
          }
          if (Number.isFinite(topMost) && Number.isFinite(rightMost)) {
            const { endPx, topPx } = computeUserTimestampOffsets(box, topMost, rightMost);
            writes.push(
              { el, prop: "--ggpp-ts-end", val: `${endPx}px` },
              { el, prop: "--ggpp-ts-top", val: `${topPx}px` },
            );
            if (width > 0) {
              anchorCache.set(el, { width, layoutEpoch, stateKey, endPx, topPx });
            }
          }
        }
      }
      return writes;
    }

    function label(el: HTMLElement, msgs = rawMessages(), explicitRole?: "user" | "model") {
      const isUser = explicitRole ? explicitRole === "user" : el.matches(gemini.SEL.userQuery);
      if (isUser && !hasUserPromptContent(el)) {
        // Hidden/empty subagent wakeup placeholder: never display a floating ghost timestamp.
        if (el.hasAttribute("data-ggpp-ts")) el.removeAttribute("data-ggpp-ts");
        removeStyleVar(el, "--ggpp-ts-end");
        removeStyleVar(el, "--ggpp-ts-top");
        return;
      }

      const info = resolveKey(el, msgs);
      const persistToInfo = (val: number) => {
        if (!info) return;
        let dirty = false;
        for (const k of info.stableKeys) {
          if (stamps[k] === undefined) {
            stamps[k] = val;
            dirty = true;
          }
        }
        if (persistFallbackTimestamp(stamps, info.fallbackKeys, info.fallbackBases, val)) {
          dirty = true;
        }
        if (dirty) save();
      };

      let t: number | undefined = pendingStamps.get(el);
      if (t && info) {
        persistToInfo(t);
      }
      const idx = indexOfMsg(el, msgs);
      if (!t && info) {
        let stored = info.isFallback ? undefined : lookupStable(info);
        let neighbors: { prevT: number | undefined; nextT: number | undefined } | null = null;
        const getNeighbors = () => (neighbors ??= neighborStableTimestamps(idx, msgs));

        if (stored === undefined) {
          const { prevT, nextT } = getNeighbors();
          const fbMatch = resolveConsistentFallbackFromStamps({
            stamps,
            primaryKeys: info.fallbackKeys,
            baseKeys: info.fallbackBases,
            newChatAltKeys: idx >= 0 && idx <= 2 ? info.newChatAltKeys : [],
            prevTimestamp: prevT,
            nextTimestamp: nextT,
          });
          if (fbMatch) {
            stored = fbMatch.timestamp;
            if (fbMatch.fromNewBucket) {
              delete stamps[fbMatch.matchedKey];
            }
            persistToInfo(fbMatch.timestamp);
          }
        }

        if (!isUser) {
          const { prevT, nextT } = getNeighbors();
          const ownerUser = pairedUserQuery(el, msgs);
          const ownerIdx = ownerUser ? indexOfMsg(ownerUser, msgs) : -1;
          let isFirstModelAfterOwner = false;
          if (ownerIdx >= 0 && idx > ownerIdx) {
            isFirstModelAfterOwner = true;
            for (let i = ownerIdx + 1; i < idx; i++) {
              if (msgs[i].role === "model") {
                isFirstModelAfterOwner = false;
                break;
              }
            }
          }
          const ownerUserT = ownerUser ? verifiedStampOf(ownerUser, msgs) : undefined;
          const ownModelFiberTs = isFirstModelAfterOwner ? extractIslandFiberTurnTimestamp(el) : undefined;
          if (stored !== undefined) {
            const poisonedLateByReload =
              ownModelFiberTs !== undefined &&
              (prevT === undefined || ownModelFiberTs >= prevT - 5_000) &&
              (nextT === undefined || ownModelFiberTs <= nextT + 60_000) &&
              stored - ownModelFiberTs > 60_000;
            if (poisonedLateByReload) {
              t = ownModelFiberTs;
              for (const k of info.stableKeys) {
                stamps[k] = ownModelFiberTs;
              }
              if (!info.stableKeys.length) {
                stamps[info.key] = ownModelFiberTs;
              }
              persistFallbackTimestamp(stamps, info.fallbackKeys, info.fallbackBases, ownModelFiberTs);
              save();
            } else {
              const resolved = resolveModelStoredTimestamp({
                stored,
                isFallback: info.isFallback,
                inMessageList: idx >= 0,
                prevTimestamp: prevT,
                nextTimestamp: nextT,
                ownerUserTimestamp: ownerUserT,
                allowHealFromOwner: isFirstModelAfterOwner,
              });
              t = resolved.timestamp;
              if (resolved.corrupted && !info.isFallback) {
                let dirtyStart = false;
                let dirtyEnd = false;
                for (const k of info.stableKeys) {
                  if (resolved.timestamp !== undefined) {
                    if (stamps[k] !== resolved.timestamp) {
                      stamps[k] = resolved.timestamp;
                      dirtyStart = true;
                    }
                  } else if (stamps[k] !== undefined) {
                    delete stamps[k];
                    dirtyStart = true;
                  }
                  if (
                    endStamps[k] !== undefined &&
                    (resolved.timestamp === undefined || endStamps[k] < resolved.timestamp - 5_000)
                  ) {
                    delete endStamps[k];
                    dirtyEnd = true;
                  }
                }
                if (dirtyStart) save();
                if (dirtyEnd) saveEnd();
              }
            }
          } else if (
            ownModelFiberTs !== undefined &&
            (prevT === undefined || ownModelFiberTs >= prevT - 5_000) &&
            (nextT === undefined || ownModelFiberTs <= nextT + 60_000)
          ) {
            t = ownModelFiberTs;
            persistToInfo(t);
          } else if (isFirstModelAfterOwner && ownerUserT !== undefined) {
            let candidateT = prevT !== undefined ? Math.max(ownerUserT + 1000, prevT) : ownerUserT + 1000;
            if (nextT !== undefined && candidateT > nextT) {
              candidateT = nextT >= ownerUserT ? nextT : ownerUserT;
            }
            if (nextT === undefined || candidateT <= nextT + 60_000) {
              t = candidateT;
              persistToInfo(t);
            }
          }
        } else {
          const { prevT, nextT } = getNeighbors();
          const pairedEl = pairedModelResponse(el, msgs);
          const logicalEvidence =
            idx >= 0 ? resolveLogicalTurnEvidence(idx, msgs, prevT, nextT) : { firstModelT: undefined, ghostUserT: undefined };
          const pairedModelT = (pairedEl ? verifiedStampOf(pairedEl, msgs) : undefined) ?? logicalEvidence.firstModelT;
          const ownUserFiberTs = extractIslandFiberTurnTimestamp(el);
          if (stored) {
            const poisonedUserLateByReload =
              ownUserFiberTs !== undefined &&
              (prevT === undefined || ownUserFiberTs >= prevT - 5_000) &&
              (nextT === undefined || ownUserFiberTs <= nextT + 60_000) &&
              stored - ownUserFiberTs > 60_000;
            if (poisonedUserLateByReload) {
              t = ownUserFiberTs;
              for (const k of info.stableKeys) {
                stamps[k] = ownUserFiberTs;
              }
              if (!info.stableKeys.length) {
                stamps[info.key] = ownUserFiberTs;
              }
              persistFallbackTimestamp(stamps, info.fallbackKeys, info.fallbackBases, ownUserFiberTs);
              save();
            } else {
              const resolved = resolveUserStoredTimestamp({
                stored,
                isFallback: info.isFallback,
                inMessageList: idx >= 0,
                prevTimestamp: prevT,
                nextTimestamp: nextT,
                pairedModelTimestamp: pairedModelT,
              });
              t = resolved.timestamp;
              if (resolved.corrupted && !info.isFallback && resolved.timestamp !== undefined) {
                for (const k of info.stableKeys) {
                  stamps[k] = resolved.timestamp;
                }
                save();
              }
            }
          } else if (
            ownUserFiberTs !== undefined &&
            (prevT === undefined || ownUserFiberTs >= prevT - 5_000) &&
            (nextT === undefined || ownUserFiberTs <= nextT + 60_000)
          ) {
            t = ownUserFiberTs;
            persistToInfo(t);
          } else if (logicalEvidence.ghostUserT !== undefined) {
            t =
              pairedModelT !== undefined
                ? Math.min(logicalEvidence.ghostUserT, pairedModelT)
                : logicalEvidence.ghostUserT;
            persistToInfo(t);
          } else if (pairedModelT !== undefined) {
            t = pairedModelT - 1000;
            persistToInfo(t);
          }
        }
      }
      if (!t) {
        let allowFiberTurnTs = isUser;
        if (!allowFiberTurnTs) {
          allowFiberTurnTs = true;
          if (idx > 0) {
            for (let fi = idx - 1; fi >= 0; fi--) {
              if (msgs[fi]?.role === "user" && hasUserPromptContent(msgs[fi].el)) break;
              if (msgs[fi]?.role === "model") {
                allowFiberTurnTs = false;
                break;
              }
            }
          }
        }
        if (allowFiberTurnTs) {
          t = extractIslandFiberTurnTimestamp(el);
        }
      }
      if (!t || (ctx.settings.hideOwnMessages && isUser)) {
        if (el.hasAttribute("data-ggpp-ts")) el.removeAttribute("data-ggpp-ts");
        return;
      }

      let text: string;
      let activelyGenerating = false;
      if (isUser) {
        text = fmt(t);
      } else {
        const persistEndToInfo = (val: number) => {
          if (!info) return;
          let dirty = false;
          for (const k of info.stableKeys) {
            if (endStamps[k] === undefined) {
              endStamps[k] = val;
              dirty = true;
            }
          }
          if (!info.stableKeys.length && endStamps[info.key] === undefined) {
            endStamps[info.key] = val;
            dirty = true;
          }
          if (persistFallbackTimestamp(endStamps, info.fallbackKeys, info.fallbackBases, val)) {
            dirty = true;
          }
          if (dirty) saveEnd();
        };

        let endT: number | undefined = pendingEndStamps.get(el);
        if (endT && info) {
          persistEndToInfo(endT);
        }
        if (!endT && info) {
          let storedEnd = info.isFallback ? undefined : lookupStableEnd(info);
          if (storedEnd === undefined) {
            const { nextT } = neighborStableTimestamps(idx, msgs);
            const fbEndMatch = resolveConsistentFallbackFromStamps({
              stamps: endStamps,
              primaryKeys: info.fallbackKeys,
              baseKeys: info.fallbackBases,
              newChatAltKeys: idx >= 0 && idx <= 2 ? info.newChatAltKeys : [],
              prevTimestamp: t - 5_000,
              nextTimestamp: nextT,
            });
            if (fbEndMatch) {
              storedEnd = fbEndMatch.timestamp;
              if (fbEndMatch.fromNewBucket) {
                delete endStamps[fbEndMatch.matchedKey];
              }
              persistEndToInfo(fbEndMatch.timestamp);
            }
          }
          if (storedEnd !== undefined) {
            endT = storedEnd;
          }
        }
        if (endT !== undefined) {
          if (t - endT > 5_000 || endT - t > MAX_RESPONSE_DURATION_MS) {
            endT = undefined;
            if (info) {
              let purgedAnyEnd = false;
              for (const k of [...info.stableKeys, ...info.fallbackKeys]) {
                const ev = endStamps[k];
                if (ev !== undefined && (t - ev > 5_000 || ev - t > MAX_RESPONSE_DURATION_MS)) {
                  delete endStamps[k];
                  purgedAnyEnd = true;
                }
              }
              if (purgedAnyEnd) saveEnd();
            }
          } else if (endT < t) {
            endT = t;
          }
        }

        activelyGenerating = isModelInProgress(el, msgs);
        if (activelyGenerating) {
          seenGeneratingModels.add(el);
          // Never display or retain a premature end timestamp while the response is still actively generating.
          endT = undefined;
          purgePrematureEndForElement(el, msgs);
        } else if (endT === undefined && t > 0 && typeof el.querySelector === "function") {
          const doneBadge = el.querySelector<HTMLElement>(".ggpp-response-timer[data-state='done']");
          const badgeTurnMs = Number(doneBadge?.dataset?.turnElapsedMs ?? doneBadge?.dataset?.elapsedMs);
          if (Number.isFinite(badgeTurnMs) && badgeTurnMs > 0 && badgeTurnMs <= MAX_RESPONSE_DURATION_MS) {
            const candidateEnd = t + badgeTurnMs;
            const { nextT } = neighborStableTimestamps(idx, msgs);
            if (
              candidateEnd <= Date.now() + 5_000 &&
              (nextT === undefined || candidateEnd <= nextT + 60_000)
            ) {
              endT = candidateEnd;
              persistEndToInfo(candidateEnd);
            }
          }
        }
        const inProgress = activelyGenerating;
        text = fmtRange(t, endT, inProgress);
        if (endT !== undefined && endT > t && endT - t <= MAX_RESPONSE_DURATION_MS) {
          const durStr = String(endT - t);
          if (el.dataset.ggppDurationMs !== durStr) {
            el.dataset.ggppDurationMs = durStr;
            ctx.emit?.("ggpp:response-duration", { el, durationMs: endT - t });
          }
        } else if (el.dataset.ggppDurationMs) {
          delete el.dataset.ggppDurationMs;
        }
      }
      if (el.dataset.ggppTs !== text) {
        if (activeBatch) {
          if (!el.dataset.ggppTs) activeBatch.mutatedStamps = true;
          el.dataset.ggppTs = text;
        } else {
          preserveBottomPin(
            gemini.scroller?.(),
            () => {
              el.dataset.ggppTs = text;
            },
            { thresholdPx: 160, userScrolled: userScrolledSinceRoute },
          );
        }
      }
      // Line the label up with the visible text column (Gemini centres reply blocks and right-aligns prompts).
      if (activeBatch) {
        activeBatch.pendingAlignments.push({ el, isUser, activelyGenerating });
      } else {
        const writes = computeAnchorAlignment(el, isUser, activelyGenerating);
        for (let i = 0; i < writes.length; i++) {
          setStyleVar(writes[i].el, writes[i].prop, writes[i].val);
        }
      }
    }
    /** Per-conversation in-flight reply start times preserved across chat switches and reloads. */
    const unstampedReplyByConv = new Map<string, number>();
    const knownSidebarConvIds = new Set<string>();
    const refreshKnownSidebarIds = () => {
      try {
        const snap = readSidebarConversations(document, gemini.SEL);
        for (const id of snap.byId.keys()) {
          const norm = normalizeConversationId(id);
          if (norm) knownSidebarConvIds.add(norm);
        }
      } catch {
        /* ignore test stubs */
      }
    };
    const convBucket = (cid: string | null | undefined) => normalizeConversationId(cid) || cid || NEW_CONV_BUCKET;
    const inflightUserKey = (bKey: string) => `${bKey}:__inflight_u__`;
    const inflightModelKey = (bKey: string) => `${bKey}:__inflight_m__`;
    const inflightModelEndKey = (bKey: string) => `${bKey}:__inflight_me__`;
    const unstampedEndByConv = new Map<string, number>();

    const setInflightEnd = (bKey: string, endAt: number) => {
      if (!endAt || endAt <= 0) return;
      unstampedEndByConv.set(bKey, endAt);
      endStamps[inflightModelEndKey(bKey)] = endAt;
      saveEnd();
    };

    const clearInflightModelEnd = (bKey: string) => {
      unstampedEndByConv.delete(bKey);
      const k = inflightModelEndKey(bKey);
      if (endStamps[k] !== undefined) {
        delete endStamps[k];
        saveEnd();
      }
    };

    const setInflight = (bKey: string, userAt?: number, modelAt?: number) => {
      let dirty = false;
      if (userAt && userAt > 0) {
        stamps[inflightUserKey(bKey)] = userAt;
        dirty = true;
      }
      if (modelAt && modelAt > 0) {
        stamps[inflightModelKey(bKey)] = modelAt;
        unstampedReplyByConv.set(bKey, modelAt);
        dirty = true;
      }
      if (dirty) save();
    };

    const clearInflightUser = (bKey: string) => {
      const k = inflightUserKey(bKey);
      if (stamps[k] !== undefined) {
        delete stamps[k];
        save();
      }
    };

    const clearInflightModel = (bKey: string) => {
      unstampedReplyByConv.delete(bKey);
      const k = inflightModelKey(bKey);
      if (stamps[k] !== undefined) {
        delete stamps[k];
        save();
      }
    };

    const reconcileInflight = (msgs: ReturnType<GeminiApi["messages"]>) => {
      const now = Date.now();
      const bKey = convBucket(gemini.route().conversationId);
      const inU = stamps[inflightUserKey(bKey)];
      const inM = unstampedReplyByConv.get(bKey) ?? stamps[inflightModelKey(bKey)];
      const inME = unstampedEndByConv.get(bKey) ?? endStamps[inflightModelEndKey(bKey)];

      if (inU !== undefined && now - inU > INFLIGHT_MAX_AGE_MS) clearInflightUser(bKey);
      if (inM !== undefined && now - inM > INFLIGHT_MAX_AGE_MS) clearInflightModel(bKey);
      if (inME !== undefined && now - inME > INFLIGHT_MAX_AGE_MS) clearInflightModelEnd(bKey);

      const validInU = inU !== undefined && now - inU <= INFLIGHT_MAX_AGE_MS ? inU : undefined;
      const validInM = inM !== undefined && now - inM <= INFLIGHT_MAX_AGE_MS ? inM : undefined;
      const validInME = inME !== undefined && now - inME <= INFLIGHT_MAX_AGE_MS ? inME : undefined;
      if (validInU === undefined && validInM === undefined && validInME === undefined) return;
      if (!msgs.length) return;

      const lastUserIdx = msgs.findLastIndex((m) => m.role === "user" && hasUserPromptContent(m.el));
      let prevTurnT: number | undefined;
      const searchBefore = lastUserIdx >= 0 ? lastUserIdx : msgs.length - 1;
      for (let i = searchBefore - 1; i >= 0; i--) {
        prevTurnT = verifiedStampOf(msgs[i].el, msgs);
        if (prevTurnT !== undefined) break;
      }

      if (validInU !== undefined && lastUserIdx >= 0) {
        const lastUserEl = msgs[lastUserIdx].el;
        if (!hasValidStamp(lastUserEl, msgs)) {
          if (prevTurnT === undefined || validInU >= prevTurnT - 5_000) {
            stamp(lastUserEl, validInU);
            clearInflightUser(bKey);
          }
        } else if (lastUserEl !== lastUserElAtSend) {
          const existingU = verifiedStampOf(lastUserEl, msgs) ?? pendingStamps.get(lastUserEl);
          if (shouldClearInflightOnExistingStamp(existingU, validInU)) {
            clearInflightUser(bKey);
          }
        }
      }

      if (validInM !== undefined) {
        const modelStartIdx = lastUserIdx >= 0 ? lastUserIdx + 1 : 0;
        let lastModelIdx = -1;
        let latestEarlierSettledEnd = 0;
        for (let i = modelStartIdx; i < msgs.length; i++) {
          if (msgs[i].role === "model") lastModelIdx = i;
        }
        for (let i = modelStartIdx; i < lastModelIdx; i++) {
          if (msgs[i].role !== "model") continue;
          const earlierEl = msgs[i].el;
          if (hasExistingEndStamp(earlierEl, msgs)) {
            const earlierStart = pendingStamps.get(earlierEl) ?? verifiedStampOf(earlierEl, msgs) ?? 0;
            const earlierDur = Number(earlierEl.dataset?.ggppDurationMs) || 0;
            latestEarlierSettledEnd = Math.max(latestEarlierSettledEnd, earlierStart + Math.max(0, earlierDur));
          }
        }
        let stampedAnyModel = false;
        let hasModelInTurn = false;
        for (let i = modelStartIdx; i < msgs.length; i++) {
          if (msgs[i].role !== "model") continue;
          hasModelInTurn = true;
          const mEl = msgs[i].el;
          if (!hasValidStamp(mEl, msgs)) {
            const blockedByEarlierSettled =
              i > modelStartIdx && latestEarlierSettledEnd > 0 && validInM <= latestEarlierSettledEnd + 2_000;
            if (i === lastModelIdx && !blockedByEarlierSettled && (prevTurnT === undefined || validInM >= prevTurnT - 5_000)) {
              stamp(mEl, validInM);
              stampedAnyModel = true;
            }
          } else {
            const existingM = verifiedStampOf(mEl, msgs) ?? pendingStamps.get(mEl);
            if (shouldClearInflightOnExistingStamp(existingM, validInM)) {
              stampedAnyModel = true;
            }
          }
        }
        if (hasModelInTurn && stampedAnyModel && !gemini.isGenerating()) {
          clearInflightModel(bKey);
        clearInflightModelEnd(bKey);
        }
      }

      if (validInME !== undefined && !gemini.isGenerating()) {
        const modelStartIdx = lastUserIdx >= 0 ? lastUserIdx + 1 : 0;
        let lastModelIdx = -1;
        for (let i = modelStartIdx; i < msgs.length; i++) {
          if (msgs[i].role === "model") lastModelIdx = i;
        }
        let stampedAnyEnd = false;
        for (let i = modelStartIdx; i < msgs.length; i++) {
          if (msgs[i].role !== "model") continue;
          const mEl = msgs[i].el;
          if (i < lastModelIdx && hasExistingEndStamp(mEl, msgs)) continue;
          const mStart = pendingStamps.get(mEl) ?? verifiedStampOf(mEl, msgs) ?? validInM;
          if (mStart !== undefined && validInME >= mStart - 5_000) {
            stampEnd(mEl, Math.max(mStart, validInME));
            stampedAnyEnd = true;
          }
        }
        if (stampedAnyEnd) {
          clearInflightModelEnd(bKey);
        }
      }
    };

    let lastKnownBottomUserEl: HTMLElement | null = null;
    let lastUserElAtSend: HTMLElement | null = null;

    const reconcileLiveTail = (msgs: ReturnType<GeminiApi["messages"]>) => {
      if (!msgs.length) return;
      const now = Date.now();
      const cid = gemini.route().conversationId;
      const bKey = convBucket(cid);
      const generating = gemini.isGenerating();
      let postLoadSend = hasPostLoadSendActivity(now);

      const lastUserIdx = msgs.findLastIndex((m) => m.role === "user" && hasUserPromptContent(m.el));
      if (lastUserIdx >= 0) {
        const lastUserEl = msgs[lastUserIdx].el;
        const isAppendedBottomUser = lastKnownBottomUserEl !== null && lastKnownBottomUserEl !== lastUserEl;
        markIfPreExistingOnLoad(lastUserEl, now, isAppendedBottomUser);
        if (
          !hasValidStamp(lastUserEl, msgs) &&
          (postLoadSend || extractIslandFiberTurnTimestamp(lastUserEl) === undefined) &&
          shouldAutoStampLiveUserQuery({
            isLastUserQuery: true,
            isGenerating: generating,
            now,
            routeLoadedAt,
            hasExistingStamp: false,
            hasPostLoadSend: postLoadSend,
            isAppendedBottomUser,
            isPreExistingOnLoad: preExistingOnLoadEls.has(lastUserEl),
          })
        ) {
          const freshSent = validSentAt(now, 60_000);
          const stampTime = freshSent || now;
          stamp(lastUserEl, stampTime);
          clearInflightUser(bKey);
          if (!postLoadSend) {
            lastSendActivityAt = stampTime;
            lastSendActivityIn = cid;
            postLoadSend = true;
          }
        }
        lastKnownBottomUserEl = lastUserEl;
      }

      const modelStartIdx = lastUserIdx >= 0 ? lastUserIdx + 1 : Math.max(0, msgs.length - 1);
      const lastModelIdx = msgs.findLastIndex((m) => m.role === "model");
      const prevUserEl = lastUserIdx >= 0 ? msgs[lastUserIdx].el : undefined;
      const prevUserStamp = prevUserEl ? anyRecentStampOf(prevUserEl, msgs, now) : undefined;
      const pairedUserRecentlyStamped =
        prevUserStamp !== undefined && now >= prevUserStamp - 5_000 && now - prevUserStamp <= INFLIGHT_MAX_AGE_MS;
      const convReplyStart = unstampedReplyByConv.get(bKey) ?? stamps[inflightModelKey(bKey)] ?? 0;
      const hasRecentReply =
        hasRecentSendActivity(now, 60_000) ||
        (replyStart > 0 && now - replyStart <= 120_000) ||
        (convReplyStart > 0 && now - convReplyStart <= 120_000);

      let seenEarlierModel = false;
      for (let i = modelStartIdx; i < msgs.length; i++) {
        if (msgs[i].role !== "model") continue;
        const mEl = msgs[i].el;
        const mTurnStatus = (mEl.getAttribute?.("data-turn-status") ?? "").trim().toLowerCase();
        const mAlreadySettled =
          mTurnStatus === "settled" ||
          mTurnStatus === "failed" ||
          mTurnStatus === "cancelled" ||
          mTurnStatus === "stopped" ||
          settledByReplyTurnEnd.has(mEl);
        markIfPreExistingOnLoad(mEl, now, false);
        const mActivelyStreaming = !mAlreadySettled && i === lastModelIdx && isModelInProgress(mEl, msgs);
        if (
          !mAlreadySettled &&
          !hasValidStamp(mEl, msgs) &&
          shouldAutoStampLiveModelResponse({
            isLastModelResponse: i === lastModelIdx,
            isGenerating: generating,
            hasRecentSendOrReply: hasRecentReply,
            pairedUserRecentlyStamped,
            now,
            routeLoadedAt,
            hasExistingStamp: false,
            hasPostLoadSend: postLoadSend,
            isPreExistingOnLoad: !mActivelyStreaming && preExistingOnLoadEls.has(mEl),
          })
        ) {
          const candidateStart = !seenEarlierModel ? (replyStart || convReplyStart) : 0;
          const liveStart = candidateStart > 0 && now - candidateStart <= 15_000 ? candidateStart : now;
          if (!seenEarlierModel) replyStart = liveStart;
          setInflight(bKey, undefined, liveStart);
          stamp(mEl, liveStart);
        }
        seenEarlierModel = true;
      }
    };

    let userScrolledSinceRoute = false;
    const markUserScroll = (e: Event) => {
      if (userScrolledSinceRoute) return;
      if (e.type === "keydown") {
        const key = (e as KeyboardEvent).key;
        if (key !== "ArrowUp" && key !== "PageUp" && key !== "Home") return;
        if (gemini.scroller?.()) userScrolledSinceRoute = true;
        return;
      }
      const scroller = gemini.scroller?.();
      if (!scroller) return;
      const t = e.target as Node | null;
      if (t && (t === scroller || scroller.contains(t))) userScrolledSinceRoute = true;
    };
    for (const ev of ["wheel", "touchstart", "pointerdown", "keydown"]) {
      document.addEventListener(ev, markUserScroll, { capture: true, passive: true, signal: ctx.signal });
    }

    let relabelScheduled = false;
    let lastSettledSnap = "";
    let lastSettledEls: HTMLElement[] = [];
    let lastSettledModelCount = -1;

    const relabel = () => {
      relabelScheduled = false;
      preserveBottomPin(
        gemini.scroller?.(),
        () => {
          const msgs = rawMessages();
          const msgIndex = new Map<HTMLElement, number>();
          const allUsers: HTMLElement[] = [];
          for (let i = 0; i < msgs.length; i++) {
            msgIndex.set(msgs[i].el, i);
            if (msgs[i].role === "user") allUsers.push(msgs[i].el);
          }
          const prevBatch = activeBatch;
          const batch: RelabelBatchContext = {
            cid: gemini.route().conversationId,
            msgs,
            msgIndex,
            allUsers,
            allModels: null,
            rawUserText: new WeakMap(),
            cleanUserText: new WeakMap(),
            hasUserContent: new WeakMap(),
            modelText: new WeakMap(),
            userFallback: new WeakMap(),
            modelFallback: new WeakMap(),
            resolvedKeys: new WeakMap(),
            mutatedStamps: false,
            pendingAlignments: [],
          };
          activeBatch = batch;
          try {
            reconcileInflight(msgs);
            reconcileLiveTail(msgs);
            for (let i = 0; i < msgs.length; i++) {
              label(msgs[i].el, msgs, msgs[i].role);
            }
            if (batch.mutatedStamps) {
              for (let i = 0; i < msgs.length; i++) {
                const m = msgs[i];
                if (!m.el.dataset.ggppTs && (m.role === "model" || hasUserPromptContent(m.el))) {
                  label(m.el, msgs, m.role);
                }
              }
            }
            // Phase 2: Batch all geometry reads together before any CSS variable writes (zero forced reflows).
            if (batch.pendingAlignments.length > 0) {
              const seenAlign = new Set<HTMLElement>();
              const styleWrites: Array<{ el: HTMLElement; prop: string; val: string }> = [];
              for (let i = batch.pendingAlignments.length - 1; i >= 0; i--) {
                const item = batch.pendingAlignments[i];
                if (seenAlign.has(item.el)) continue;
                seenAlign.add(item.el);
                styleWrites.push(...computeAnchorAlignment(item.el, item.isUser, item.activelyGenerating));
              }
              for (let i = 0; i < styleWrites.length; i++) {
                setStyleVar(styleWrites[i].el, styleWrites[i].prop, styleWrites[i].val);
              }
            }
            lastSettledSnap = `${batch.cid ?? ""}|${layoutEpoch}|${ctx.settings.showDate ? 1 : 0}|${ctx.settings.hideOwnMessages ? 1 : 0}`;
            lastSettledEls = msgs.map((m) => m.el);
            lastSettledModelCount = msgs.reduce((n, m) => n + (m.role === "model" ? 1 : 0), 0);
          } finally {
            activeBatch = prevBatch;
          }
        },
        { thresholdPx: 140, userScrolled: userScrolledSinceRoute },
      );
    };
    const scheduleRelabel = () => {
      lastSettledSnap = "";
      if (relabelScheduled) return;
      relabelScheduled = true;
      ctx.setTimeout(relabel, 60);
    };

    const stamp = (el: HTMLElement | undefined, t: number) => {
      if (!el || !Number.isFinite(t) || t <= 0) return;
      if (el.matches(gemini.SEL.userQuery) && !hasUserPromptContent(el)) return;
      if (!pendingStamps.has(el)) {
        pendingStamps.set(el, t);
      }
      const msgs = rawMessages();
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
      if (persistFallbackTimestamp(stamps, info.fallbackKeys, info.fallbackBases, t)) {
        dirty = true;
      }
      if (dirty) save();
      label(el, msgs);
    };

    const stampEnd = (el: HTMLElement | undefined, t: number) => {
      if (!el || !Number.isFinite(t) || t <= 0) return;
      if (el.matches(gemini.SEL.userQuery)) return;
      const prevPending = pendingEndStamps.get(el);
      if (prevPending === undefined || t > prevPending) {
        pendingEndStamps.set(el, t);
      }
      const msgs = rawMessages();
      const info = resolveKey(el, msgs);
      if (!info) {
        label(el, msgs);
        return;
      }
      let dirty = false;
      for (const k of info.stableKeys) {
        if (endStamps[k] === undefined || t > endStamps[k]) {
          endStamps[k] = t;
          dirty = true;
        }
      }
      if (!info.stableKeys.length && (endStamps[info.key] === undefined || t > endStamps[info.key])) {
        endStamps[info.key] = t;
        dirty = true;
      }
      if (persistFallbackTimestamp(endStamps, info.fallbackKeys, info.fallbackBases, t)) {
        dirty = true;
      }
      if (dirty) saveEnd();
      label(el, msgs);
    };

    let pendingApplyEndTimer: ReturnType<typeof setTimeout> | undefined;
    const cancelPendingApplyEnd = () => {
      if (pendingApplyEndTimer !== undefined) {
        clearTimeout(pendingApplyEndTimer);
        pendingApplyEndTimer = undefined;
      }
    };

    // Your prompt: the moment you send it, applied to the prompt that appears next.
    let sentAt = 0;
    let sentIn: string | null = null;
    let lastSendActivityAt = 0;
    let lastSendActivityIn: string | null = null;
    let routeLoadedAt = Date.now();
    let preExistingOnLoadEls = new WeakSet<HTMLElement>();
    const markIfPreExistingOnLoad = (el: HTMLElement, now: number, isAppended = false) => {
      if (
        !isAppended &&
        now - routeLoadedAt < 2500 &&
        lastSendActivityAt < routeLoadedAt &&
        (!sentAt || sentAt < routeLoadedAt)
      ) {
        preExistingOnLoadEls.add(el);
      }
    };
    const onSend = () => {
      cancelPendingApplyEnd();
      refreshKnownSidebarIds();
      const now = Date.now();
      const cid = gemini.route().conversationId;
      const existingUsers = gemini.qa(gemini.SEL.userQuery).filter(hasUserPromptContent);
      lastUserElAtSend = existingUsers.length ? existingUsers[existingUsers.length - 1] : null;
      sentAt = now;
      sentIn = cid;
      lastSendActivityAt = now;
      lastSendActivityIn = cid;
      setInflight(convBucket(cid), now, now + 1000);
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
      "[data-testid='send-button-container'] button",
      "[data-test-id*='send' i] button",
      "[data-testid*='send' i] button",
      "[data-test-id*='steer' i] button",
      "[data-testid*='steer' i] button",
      "button.send-button",
      "button.submit",
      "button[aria-label*='Send' i]",
      "button[aria-label*='Submit' i]",
      "button[aria-label*='Steer' i]",
      "button[aria-label*='发送']",
      "button[aria-label*='傳送']",
      "button[aria-label*='提交']",
      "button[aria-label*='引导']",
      "button[aria-label*='引導']",
    ].join(", ");
    document.addEventListener(
      "keydown",
      (e) => {
        if (
          e.key === "Enter" &&
          !e.shiftKey &&
          !e.altKey &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.isComposing &&
          e.keyCode !== 229 &&
          gemini.editor()?.contains(e.target as Node)
        ) {
          onSend();
        }
      },
      { capture: true, signal: ctx.signal },
    );
    document.addEventListener(
      "click",
      (e) => {
        const btn = eventElement(e.target)?.closest?.<HTMLElement>(SEND_OR_STEER_BTN_SEL);
        if (btn && !btn.className?.toString().includes("ggpp-") && isMainComposerSendButton(btn)) onSend();
      },
      { capture: true, signal: ctx.signal },
    );

    ctx.on("gemini:send", onSend);

    let replyStart = 0;
    ctx.on("gemini:response-start", (e?: ResponseEvent) => {
      cancelPendingApplyEnd();
      const now = Date.now();
      const cid = gemini.route().conversationId;
      const bKey = convBucket(cid);
      let effectiveResumed = Boolean(e?.resumed);
      let start =
        typeof e?.turnStartedAt === "number" && e.turnStartedAt > 0 && (!effectiveResumed || e.turnStartedAt >= (e.startedAt ?? 0))
          ? e.turnStartedAt
          : effectiveResumed && typeof e?.startedAt === "number" && e.startedAt > 0
            ? e.startedAt
            : now;
      const msgs = rawMessages();
      const lastUserIdx = msgs.findLastIndex((m) => m.role === "user" && hasUserPromptContent(m.el));
      let tailModelEl: HTMLElement | undefined;
      for (let i = msgs.length - 1; i > lastUserIdx; i--) {
        if (msgs[i]?.role === "model") {
          tailModelEl = msgs[i].el;
          break;
        }
      }
      if (!effectiveResumed && tailModelEl && !validSentAt(now, 8_000) && !hasRecentSendActivity(now, 30_000)) {
        const tailStatus = (tailModelEl.getAttribute?.("data-turn-status") ?? "").trim().toLowerCase();
        const tailFinalized =
          hasExistingEndStamp(tailModelEl, msgs) ||
          tailStatus === "settled" ||
          tailStatus === "failed" ||
          tailStatus === "cancelled" ||
          tailStatus === "stopped" ||
          responseHasFinalChrome(
            tailModelEl,
            gemini.SEL.responseActions,
            gemini.SEL.error,
            gemini.SEL.conversationTurn,
          );
        if (!tailFinalized) {
          const existingStart = pendingStamps.get(tailModelEl) ?? anyRecentStampOf(tailModelEl, msgs, now);
          if (existingStart !== undefined && now >= existingStart - 5_000 && now - existingStart <= INFLIGHT_MAX_AGE_MS) {
            effectiveResumed = true;
            start = existingStart;
          }
        }
      }
      clearInflightModelEnd(bKey);
      if (tailModelEl) {
        const tailStatus = (tailModelEl.getAttribute?.("data-turn-status") ?? "").trim().toLowerCase();
        const tailFinalized =
          !effectiveResumed &&
          (tailStatus === "settled" ||
            tailStatus === "failed" ||
            tailStatus === "cancelled" ||
            tailStatus === "stopped" ||
            responseHasFinalChrome(
              tailModelEl,
              gemini.SEL.responseActions,
              gemini.SEL.error,
              gemini.SEL.conversationTurn,
            ));
        if (!tailFinalized) {
          settledByReplyTurnEnd.delete(tailModelEl);
          purgePrematureEndForElement(tailModelEl, msgs);
        }
      }
      replyStart = start;
      setInflight(bKey, undefined, start);
      if (!effectiveResumed) {
        lastSendActivityAt = start;
        lastSendActivityIn = cid;
        if (!validSentAt(start)) {
          sentAt = start - 1000;
          sentIn = cid;
          if (stamps[inflightUserKey(bKey)] === undefined) {
            setInflight(bKey, start - 1000, undefined);
          }
        }
      }
      scheduleRelabel();
    });
    ctx.on("gemini:response-left", (e: ResponseEvent) => {
      if (e?.conversationId) {
        const start = typeof e.startedAt === "number" && e.startedAt > 0 ? e.startedAt : replyStart;
        if (start > 0) setInflight(convBucket(e.conversationId), undefined, start);
      }
      replyStart = 0;
    });
    ctx.on("gemini:response-elsewhere", (e: ResponseEvent) => {
      if (!e?.conversationId) return;
      const bKey = convBucket(e.conversationId);
      if (typeof e.startedAt === "number" && e.startedAt > 0) {
        setInflight(bKey, undefined, e.startedAt);
      }
      const endAt =
        typeof e.startedAt === "number" && e.startedAt > 0 && typeof e.duration === "number" && e.duration > 0
          ? e.startedAt + e.duration
          : Date.now();
      setInflightEnd(bKey, endAt);
    });
    // Ids settle while the reply streams, so stamp at the end using the real start and end times.
    ctx.on("gemini:response-end", (e: ResponseEvent) => {
      cancelPendingApplyEnd();
      const wallEndAt = Date.now();
      const effectiveEvDur =
        typeof e.turnDuration === "number" && e.turnDuration > 0 ? e.turnDuration : e.duration;
      const effectiveEvStart =
        typeof e.turnStartedAt === "number" && e.turnStartedAt > 0 ? e.turnStartedAt : e.startedAt;
      const endAt =
        e.clampedStall &&
        typeof effectiveEvStart === "number" &&
        effectiveEvStart > 0 &&
        typeof effectiveEvDur === "number" &&
        effectiveEvDur > 0
          ? Math.min(wallEndAt, effectiveEvStart + effectiveEvDur)
          : wallEndAt;
      const targetCid = e.conversationId ?? gemini.route().conversationId;
      const bKey = convBucket(targetCid);
      const rawSavedStart = unstampedReplyByConv.get(bKey) ?? stamps[inflightModelKey(bKey)];
      const savedStart =
        rawSavedStart !== undefined && endAt >= rawSavedStart - 5_000 && endAt - rawSavedStart <= INFLIGHT_MAX_AGE_MS
          ? rawSavedStart
          : undefined;
      const start =
        replyStart ||
        savedStart ||
        (typeof effectiveEvStart === "number" && effectiveEvStart > 0
          ? effectiveEvStart
          : endAt - (effectiveEvDur ?? 0));
      const rawInflightUser = stamps[inflightUserKey(bKey)];
      const validInflightUser =
        rawInflightUser !== undefined && start >= rawInflightUser - 5_000 && start - rawInflightUser <= INFLIGHT_MAX_AGE_MS
          ? rawInflightUser
          : undefined;
      const sent = validSentAt(start) || validInflightUser || start - 1000;
      sentAt = 0;
      sentIn = null;
      replyStart = 0;

      const applyEnd = () => {
        if (ctx.signal?.aborted) return;
        const currentCid = gemini.route().conversationId;
        if (targetCid && currentCid && !sameConversationId(targetCid, currentCid)) return;
        if (!e.error && !e.interrupted && gemini.isGenerating()) return;
        const msgs = rawMessages();
        const lastUserIdx = msgs.findLastIndex((m) => m.role === "user" && hasUserPromptContent(m.el));
        const modelStartIdx = lastUserIdx >= 0 ? lastUserIdx + 1 : Math.max(0, msgs.findLastIndex((m) => m.role === "model"));
        let firstModelIdx = -1;
        let lastModelIdx = -1;
        for (let i = modelStartIdx; i < msgs.length; i++) {
          if (msgs[i]?.role !== "model") continue;
          if (firstModelIdx < 0) firstModelIdx = i;
          lastModelIdx = i;
        }
        let stepOffset = 0;
        for (let i = modelStartIdx; i < msgs.length; i++) {
          if (msgs[i]?.role !== "model") continue;
          const modelEl = msgs[i].el;
          if (i === lastModelIdx && !e.error && !e.interrupted) {
            const turnStatus = (modelEl.getAttribute?.("data-turn-status") ?? "").trim().toLowerCase();
            if (turnStatus === "pending" || turnStatus === "streaming") {
              continue;
            }
          }
          seenGeneratingModels.delete(modelEl);
          if (i < lastModelIdx && hasExistingEndStamp(modelEl, msgs)) {
            continue;
          }
          const subStartFallback =
            i > firstModelIdx
              ? typeof effectiveEvDur === "number" && effectiveEvDur > 0
                ? Math.max(0, endAt - effectiveEvDur)
                : endAt
              : start + stepOffset;
          if (!hasValidStamp(modelEl, msgs)) {
            stamp(modelEl, subStartFallback);
          }
          const modelStart = pendingStamps.get(modelEl) ?? verifiedStampOf(modelEl, msgs) ?? subStartFallback;
          stampEnd(modelEl, Math.max(modelStart, endAt));
          stepOffset += 500;
        }
        clearInflightModel(bKey);
        if (lastUserIdx >= 0) {
          const userEl = msgs[lastUserIdx]?.el;
          if (userEl && !hasValidStamp(userEl, msgs)) {
            stamp(userEl, sent);
          } else if (userEl) {
            label(userEl, msgs);
          }
          clearInflightUser(bKey);
        }
      };

      applyEnd();
      pendingApplyEndTimer = setTimeout(() => {
        pendingApplyEndTimer = undefined;
        applyEnd();
      }, 300);
    });
    ctx.on("gemini:reply-turn-start", (e?: ResponseEvent) => {
      const now = Date.now();
      const cid = e?.conversationId ?? gemini.route().conversationId;
      const bKey = convBucket(cid);
      const tStart =
        typeof e?.turnStartedAt === "number" && e.turnStartedAt > 0
          ? e.turnStartedAt
          : typeof e?.startedAt === "number" && e.startedAt > 0
            ? e.startedAt
            : now;
      replyStart = tStart;
      clearInflightModelEnd(bKey);
      setInflight(bKey, undefined, tStart);
      scheduleRelabel();
    });
    ctx.on("gemini:reply-turn-end", (e: ResponseEvent) => {
      const targetCid = e.conversationId ?? gemini.route().conversationId;
      const currentCid = gemini.route().conversationId;
      if (targetCid && currentCid && !sameConversationId(targetCid, currentCid)) return;
      const msgs = rawMessages();
      const lastUserIdx = msgs.findLastIndex((m) => m.role === "user" && hasUserPromptContent(m.el));
      const modelStartIdx = lastUserIdx >= 0 ? lastUserIdx + 1 : Math.max(0, msgs.findLastIndex((m) => m.role === "model"));
      const lastModelInMsgs = msgs.findLast((m) => m.role === "model")?.el ?? null;
      const explicitEl =
        e.responseEl &&
        e.responseEl.isConnected &&
        msgs.some((m, idx) => idx >= modelStartIdx && m.role === "model" && m.el === e.responseEl)
          ? e.responseEl
          : null;
      const isSwitchedEarlierModel = Boolean(explicitEl && lastModelInMsgs && explicitEl !== lastModelInMsgs);
      if (e.workflowComplete !== false && !isSwitchedEarlierModel) return;
      const endAt = Date.now();
      const dur = typeof e.turnDuration === "number" && e.turnDuration > 0 ? e.turnDuration : (e.duration ?? 0);
      const tStart =
        (typeof e.turnStartedAt === "number" && e.turnStartedAt > 0 ? e.turnStartedAt : undefined) ??
        (!isSwitchedEarlierModel && replyStart > 0 ? replyStart : undefined) ??
        (dur > 0 ? Math.max(0, endAt - dur) : endAt);

      let targetModelEl: HTMLElement | null = explicitEl;
      if (!targetModelEl) {
        for (let i = msgs.length - 1; i >= modelStartIdx; i--) {
          if (msgs[i]?.role !== "model") continue;
          const cand = msgs[i].el;
          const st = (cand.getAttribute?.("data-turn-status") ?? "").trim().toLowerCase();
          if (i > modelStartIdx && (st === "pending" || st === "streaming")) continue;
          targetModelEl = cand;
          break;
        }
        if (!targetModelEl) {
          for (let i = msgs.length - 1; i >= modelStartIdx; i--) {
            if (msgs[i]?.role === "model") {
              targetModelEl = msgs[i].el;
              break;
            }
          }
        }
      }
      if (targetModelEl) {
        settledByReplyTurnEnd.add(targetModelEl);
        seenGeneratingModels.delete(targetModelEl);
        if (!hasValidStamp(targetModelEl, msgs)) {
          stamp(targetModelEl, tStart);
        }
        const modelStart = pendingStamps.get(targetModelEl) ?? verifiedStampOf(targetModelEl, msgs) ?? tStart;
        stampEnd(targetModelEl, Math.max(modelStart, endAt));
      }
      if (!isSwitchedEarlierModel) {
        replyStart = 0;
        clearInflightModel(convBucket(targetCid));
      }
      scheduleRelabel();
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
      const cid = gemini.route().conversationId;
      const all = gemini.qa(gemini.SEL.userQuery).filter(hasUserPromptContent);
      const isLast = all.length === 0 || all[all.length - 1] === el;
      const isAppendedBottomUser = isLast && lastKnownBottomUserEl !== null && lastKnownBottomUserEl !== el;
      markIfPreExistingOnLoad(el, now, isAppendedBottomUser);
      const freshSent = validSentAt(now, 60_000);
      if (freshSent && isLast) {
        stamp(el, freshSent);
        clearInflightUser(convBucket(cid));
        sentAt = 0;
        sentIn = null;
      } else {
        const msgs = rawMessages();
        const hasExistingStamp = hasValidStamp(el, msgs);
        const postLoad = hasPostLoadSendActivity(now);
        if (
          (postLoad || extractIslandFiberTurnTimestamp(el) === undefined) &&
          shouldAutoStampLiveUserQuery({
            isLastUserQuery: isLast,
            isGenerating: gemini.isGenerating(),
            now,
            routeLoadedAt,
            hasExistingStamp,
            hasPostLoadSend: postLoad,
            isAppendedBottomUser,
            isPreExistingOnLoad: preExistingOnLoadEls.has(el),
          })
        ) {
          stamp(el, now);
          clearInflightUser(convBucket(cid));
          lastSendActivityAt = now;
          lastSendActivityIn = cid;
        }
      }
      if (isLast) lastKnownBottomUserEl = el;
      label(el);
    };

    ctx.cleanup(
      gemini.watch(gemini.SEL.userQuery, (el) => {
        handleUserQueryMount(el, 0);
        scheduleRelabel();
      }),
    );
    ctx.cleanup(
      gemini.watch(gemini.SEL.modelResponse, (el) => {
        const now = Date.now();
        const all = gemini.qa(gemini.SEL.modelResponse);
        const isLast = all.length === 0 || all[all.length - 1] === el;
        markIfPreExistingOnLoad(el, now, false);
        const msgs = rawMessages();
        const hasExistingStamp = hasValidStamp(el, msgs);
        const idx = msgs.findIndex((m) => m.el === el);
        let prevUser: HTMLElement | undefined;
        let hasEarlierModelInTurn = false;
        for (let i = idx - 1; i >= 0; i--) {
          if (msgs[i]?.role === "user" && hasUserPromptContent(msgs[i].el)) {
            prevUser = msgs[i].el;
            break;
          }
          if (msgs[i]?.role === "model") {
            hasEarlierModelInTurn = true;
          }
        }
        const prevUserStamp = prevUser ? anyRecentStampOf(prevUser, msgs, now) : undefined;
        const pairedUserRecentlyStamped =
          prevUserStamp !== undefined && now >= prevUserStamp - 5_000 && now - prevUserStamp <= INFLIGHT_MAX_AGE_MS;
        const bKey = convBucket(gemini.route().conversationId);
        const convReplyStart = unstampedReplyByConv.get(bKey) ?? stamps[inflightModelKey(bKey)] ?? 0;
        const hasRecentReply =
          hasRecentSendActivity(now, 60_000) ||
          (replyStart > 0 && now - replyStart <= 120_000) ||
          (convReplyStart > 0 && now - convReplyStart <= 120_000);
        const elTurnStatus = (el.getAttribute?.("data-turn-status") ?? "").trim().toLowerCase();
        const elAlreadySettled =
          elTurnStatus === "settled" ||
          elTurnStatus === "failed" ||
          elTurnStatus === "cancelled" ||
          elTurnStatus === "stopped" ||
          settledByReplyTurnEnd.has(el);
        if (
          !elAlreadySettled &&
          shouldAutoStampLiveModelResponse({
            isLastModelResponse: isLast,
            isGenerating: gemini.isGenerating(),
            hasRecentSendOrReply: hasRecentReply,
            pairedUserRecentlyStamped,
            now,
            routeLoadedAt,
            hasExistingStamp,
            hasPostLoadSend: hasPostLoadSendActivity(now),
            isPreExistingOnLoad: preExistingOnLoadEls.has(el),
          })
        ) {
          const candidateStart = !hasEarlierModelInTurn ? (replyStart || convReplyStart) : 0;
          const liveStart = candidateStart > 0 && now - candidateStart <= 15_000 ? candidateStart : now;
          if (!hasEarlierModelInTurn) replyStart = liveStart;
          setInflight(bKey, undefined, liveStart);
          stamp(el, liveStart);
        }
        reconcileInflight(msgs);
        label(el, msgs);
        scheduleRelabel();
      }),
    );
    // Re-apply after navigation and layout changes (and in case Gemini replaced a host).
    ctx.on("gemini:route", ({ route, prev }: { route?: Route; prev?: Route } = {}) => {
      const rawNextId = route?.conversationId ?? null;
      const nextId = normalizeConversationId(rawNextId) ?? rawNextId;
      const isAdoptedNewChat =
        prev?.conversationId === null &&
        !!nextId &&
        !knownSidebarConvIds.has(nextId) &&
        (lastSendActivityIn === null || unstampedReplyByConv.has(NEW_CONV_BUCKET) || stamps[inflightUserKey(NEW_CONV_BUCKET)] !== undefined);

      if (isAdoptedNewChat && nextId) {
        if (sentIn === null) sentIn = nextId;
        if (lastSendActivityIn === null) lastSendActivityIn = nextId;
        const pendingNew = unstampedReplyByConv.get(NEW_CONV_BUCKET);
        if (pendingNew !== undefined) {
          unstampedReplyByConv.set(nextId, pendingNew);
          unstampedReplyByConv.delete(NEW_CONV_BUCKET);
        }
        const pendingNewEnd = unstampedEndByConv.get(NEW_CONV_BUCKET);
        if (pendingNewEnd !== undefined) {
          unstampedEndByConv.set(nextId, pendingNewEnd);
          unstampedEndByConv.delete(NEW_CONV_BUCKET);
        }
        let migrated = false;
        let migratedEnd = false;
        const prefix = `${NEW_CONV_BUCKET}:`;
        for (const k of Object.keys(stamps)) {
          if (k.startsWith(prefix)) {
            const targetKey = `${nextId}:${k.slice(prefix.length)}`;
            if (stamps[targetKey] === undefined) stamps[targetKey] = stamps[k];
            delete stamps[k];
            migrated = true;
          }
        }
        for (const k of Object.keys(endStamps)) {
          if (k.startsWith(prefix)) {
            const targetKey = `${nextId}:${k.slice(prefix.length)}`;
            if (endStamps[targetKey] === undefined) endStamps[targetKey] = endStamps[k];
            delete endStamps[k];
            migratedEnd = true;
          }
        }
        if (migrated) save();
        if (migratedEnd) saveEnd();
        knownSidebarConvIds.add(nextId);
      } else {
        routeLoadedAt = Date.now();
        if (!sameConversationId(prev?.conversationId, nextId) && prev?.conversationId !== nextId) {
          cancelPendingApplyEnd();
          replyStart = 0;
          lastKnownBottomUserEl = null;
          lastUserElAtSend = null;
          preExistingOnLoadEls = new WeakSet<HTMLElement>();
        }
      }
      userScrolledSinceRoute = false;
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(relabel);
      ctx.setTimeout(relabel, 120);
      ctx.setTimeout(relabel, 600);
      ctx.setTimeout(relabel, 1500);
    });
    refreshKnownSidebarIds();
    document.addEventListener(
      "click",
      (e) => {
        const el = eventElement(e.target);
        if (el?.closest?.(gemini.SEL.modelResponse)) {
          lastSettledSnap = "";
        }
      },
      { capture: true, signal: ctx.signal },
    );
    const idleRelabelTick = () => {
      if (document.hidden || relabelScheduled) return;
      const now = Date.now();
      const cid = gemini.route().conversationId;
      const bKey = convBucket(cid);
      const hasInflight =
        stamps[inflightUserKey(bKey)] !== undefined ||
        unstampedReplyByConv.has(bKey) ||
        stamps[inflightModelKey(bKey)] !== undefined ||
        unstampedEndByConv.has(bKey) ||
        endStamps[inflightModelEndKey(bKey)] !== undefined;
      if (!hasInflight && !gemini.isGenerating() && now - routeLoadedAt > 6_000 && !hasRecentSendActivity(now, 15_000)) {
        const curSnap = `${cid ?? ""}|${layoutEpoch}|${ctx.settings.showDate ? 1 : 0}|${ctx.settings.hideOwnMessages ? 1 : 0}`;
        if (
          lastSettledSnap === curSnap &&
          lastSettledEls.every((el) => el.isConnected) &&
          gemini.qa(gemini.SEL.modelResponse).length === lastSettledModelCount
        ) {
          return;
        }
      }
      relabel();
    };
    ctx.setInterval(idleRelabelTick, 2000);
    let resizeRaf = 0;
    const onResize = () => {
      layoutEpoch++;
      if (resizeRaf) return;
      if (typeof requestAnimationFrame === "function") {
        resizeRaf = requestAnimationFrame(() => {
          resizeRaf = 0;
          relabel();
        });
      } else {
        scheduleRelabel();
      }
    };
    window.addEventListener("resize", onResize, { signal: ctx.signal });
    ctx.cleanup(() => {
      cancelPendingApplyEnd();
      clearTimeout(saveTimer);
      if (resizeRaf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(resizeRaf);
      document.querySelectorAll("[data-ggpp-ts]").forEach((n) => {
        n.removeAttribute("data-ggpp-ts");
        (n as HTMLElement).style.removeProperty("--ggpp-ts-start");
        (n as HTMLElement).style.removeProperty("--ggpp-ts-end");
        (n as HTMLElement).style.removeProperty("--ggpp-ts-top");
      });
    });
  },
});
