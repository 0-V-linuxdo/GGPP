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

export const MAX_STORED_TIMESTAMPS = 5000;
export const SESSION_RECENT_KEY = "ggpp:messageTimestamps:recent";
export const SESSION_RECENT_END_KEY = "ggpp:messageTimestamps:recentEnd";
export const SESSION_RECENT_MAX = 600;
export const LOCAL_RECENT_KEY = "ggpp:mt:recent:v1";
export const LOCAL_RECENT_END_KEY = "ggpp:mt:recentEnd:v1";
export const LOCAL_RECENT_MAX = 400;
export const INFLIGHT_MAX_AGE_MS = 6 * 60 * 60_000;
export const MAX_RESPONSE_DURATION_MS = 6 * 60 * 60_000;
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
  pairedModelTimestamp?: number;
  now?: number;
}): { timestamp: number; matchedKey: string; fromNewBucket: boolean } | null {
  const {
    stamps,
    primaryKeys,
    baseKeys,
    newChatAltKeys = [],
    prevTimestamp,
    nextTimestamp,
    pairedModelTimestamp,
    now = Date.now(),
  } = opts;

  const matchesPairedReply = (candidate: number): boolean =>
    pairedModelTimestamp === undefined ||
    (candidate <= pairedModelTimestamp + 5_000 && pairedModelTimestamp - candidate <= 5 * 60_000);

  for (const k of primaryKeys) {
    const v = stamps[k];
    if (v !== undefined && matchesPairedReply(v) && isFallbackTimestampConsistent(v, prevTimestamp, nextTimestamp)) {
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
      if (v === undefined || !matchesPairedReply(v) || !isFallbackTimestampConsistent(v, prevTimestamp, nextTimestamp)) {
        continue;
      }
      const isBetter =
        !best ||
        (pairedModelTimestamp !== undefined
          ? Math.abs(pairedModelTimestamp - v) < Math.abs(pairedModelTimestamp - best.timestamp)
          : prevTimestamp !== undefined
            ? Math.abs(v - prevTimestamp) < Math.abs(best.timestamp - prevTimestamp)
            : v > best.timestamp);
      if (isBetter) {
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
      matchesPairedReply(v) &&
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
  replacePoisonedValue?: number,
): boolean {
  let dirty = false;
  if (typeof replacePoisonedValue === "number" && Number.isFinite(replacePoisonedValue) && replacePoisonedValue > 0) {
    for (const fk of fallbackKeys) {
      const existing = stamps[fk];
      if (existing !== undefined && Math.abs(existing - replacePoisonedValue) <= 5_000 && existing !== t) {
        stamps[fk] = t;
        dirty = true;
      }
    }
    for (const base of fallbackBases) {
      const baseExisting = stamps[base];
      if (baseExisting !== undefined && Math.abs(baseExisting - replacePoisonedValue) <= 5_000 && baseExisting !== t) {
        stamps[base] = t;
        dirty = true;
      }
      for (let occ = 1; occ <= 15; occ++) {
        const slot = `${base}#${occ}`;
        const existing = stamps[slot];
        if (existing !== undefined && Math.abs(existing - replacePoisonedValue) <= 5_000 && existing !== t) {
          stamps[slot] = t;
          dirty = true;
        }
      }
    }
    if (dirty) return true;
  }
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
  // Never let a stale/poisoned paired reply timestamp (copied from or older than `prevTimestamp` while
  // `stored` is chronologically newer than `prevTimestamp`) drag a valid fresh user send timestamp backward!
  const replyCopiedOrPredatesPrev =
    pairedModelTimestamp !== undefined &&
    prevTimestamp !== undefined &&
    pairedModelTimestamp <= prevTimestamp + 1_500 &&
    stored !== undefined &&
    Number.isFinite(stored) &&
    stored > prevTimestamp + 5_000;
  const fallbackFromReply =
    pairedModelTimestamp !== undefined &&
    !replyCopiedOrPredatesPrev &&
    (prevTimestamp === undefined || pairedModelTimestamp >= prevTimestamp - 5_000)
      ? pairedModelTimestamp - 1000
      : undefined;

  if (stored === undefined || !Number.isFinite(stored) || stored <= 0) {
    return { timestamp: undefined, corrupted: false };
  }

  const violatesPairedReply =
    pairedModelTimestamp !== undefined &&
    !replyCopiedOrPredatesPrev &&
    (stored > pairedModelTimestamp + 5_000 || pairedModelTimestamp - stored > 5 * 60_000);

  if (isFallback) {
    if (
      !inMessageList ||
      violatesPairedReply ||
      !isFallbackTimestampConsistent(stored, prevTimestamp, nextTimestamp)
    ) {
      return { timestamp: fallbackFromReply, corrupted: true };
    }
    return { timestamp: stored, corrupted: false };
  }

  const violatesPrev = prevTimestamp !== undefined && stored < prevTimestamp - 60_000;
  const violatesNext = nextTimestamp !== undefined && stored > nextTimestamp + 2 * 60_000;

  if (violatesPrev || violatesNext || violatesPairedReply) {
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
    graceMs = 2500,
  } = opts;
  if (!isLastUserQuery || hasExistingStamp) return false;
  if (hasPostLoadSend) return true;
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

