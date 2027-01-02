/** Queued messages per conversation ("new" for a chat that has no id yet). */

export interface AttachmentMeta {
  name: string;
  type: string;
  size: number;
}

export interface NativeQuotePayload {
  quotedText: string;
  prefixContext?: string;
  suffixContext?: string;
  requestId?: string;
  conversationId?: string;
  targetBubbleId?: string;
  allowMultiple?: boolean;
}

export type LoopCount = number | "inf";

export type ThinkingLevel = "low" | "medium" | "high";
export const DEFAULT_THINKING_LEVEL: ThinkingLevel = "high";
export const THINKING_LEVELS: readonly ThinkingLevel[] = ["low", "medium", "high"];

export interface QueueLoopState {
  remaining: LoopCount;
  pendingIds?: string[];
}

export type QueueLoops = Record<string, QueueLoopState>;

export interface Item {
  id: string;
  text: string;
  /** Captured Gemini native quote text (from the composer's `↳ ...` quote pill), if any. */
  quote?: string;
  /** Structured Gemini native quote payload(s) for restoring `[data-testid="composer-quote-banner"]` natively on send. */
  quoteMeta?: NativeQuotePayload[];
  /** Model name selected when it was queued; empty when unknown. */
  model: string;
  /** Model thinking level applied when sending; defaults to `"high"`. */
  thinkingLevel?: ThinkingLevel;
  at: number;
  /** Optional epoch ms timestamp when this message should be sent immediately. */
  sendAt?: number;
  /** Optional configured countdown interval in ms so looped items rearm their interval across iterations. */
  countdownMs?: number;
  /** Remaining sends for per-item loop (`"inf"` or integer `>= 1` while looping; omitted for single-send). */
  loop?: LoopCount;
  /** Initial finite loop count (`>= 2`) so whole-queue loop passes can reset per-item loops cleanly. */
  loopTotal?: number;
  /** Metadata for local files/images attached in memory (not restorable across page reload). */
  attachments?: AttachmentMeta[];
  /** Canonical conversation key where this item was originally queued (`"new"` or normalized hex conversation ID). */
  originConvKey?: string;
  /** Tab writer identifier (`bqw-...`) that queued this item, used to isolate live `/app` `"new"` queues across tabs. */
  originWriterId?: string;
}

export type Queues = Record<string, Item[]>;

export const MAX_ITEMS = 30;
export const MAX_AGE = 30 * 24 * 60 * 60_000;
export const MAX_TEXT = 100_000;
export const MAX_COUNTDOWN_MS = 24 * 60 * 60_000;
export const MAX_LOOP_COUNT = 999;

function isValidSendAt(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

function isValidCountdownMs(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 && v <= MAX_COUNTDOWN_MS;
}

export function normalizeLoopCount(v: unknown, allowOne = false): LoopCount | undefined {
  if (v === "inf") return "inf";
  if (typeof v === "number" && Number.isInteger(v) && v >= (allowOne ? 1 : 2) && v <= MAX_LOOP_COUNT) {
    return v;
  }
  return undefined;
}

/**
 * Parse a user-entered loop count string.
 * - `"2"` .. `"999"`, `"4x"`, `"4×"`, `"×4"`, `"4 times"`, `"4次"`, `"4轮"` -> finite integer `2..999`
 * - `"inf"`, `"infinite"`, `"forever"`, `"∞"`, `"无限"`, `"一直"` -> `"inf"`
 * - `"1"`, `"1x"`, `"off"`, `"关闭"` -> `1` (turn off loop / single send)
 * - Invalid / `<= 0` / `> 999` -> `null`
 */
export function parseLoopInput(raw: string): LoopCount | 1 | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (
    s === "∞" ||
    s === "inf" ||
    s === "infinite" ||
    s === "infinity" ||
    s === "forever" ||
    s === "loop" ||
    s === "无限" ||
    s === "無限" ||
    s === "一直" ||
    s === "持续" ||
    s === "持續"
  ) {
    return "inf";
  }
  if (s === "off" || s === "none" || s === "once" || s === "关闭" || s === "關閉" || s === "单次" || s === "單次") {
    return 1;
  }
  const m = /^(?:[x×]\s*)?(\d+)(?:\s*(?:[x×]|times?|runs?|loops?|次|遍|轮|輪))?$/i.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isInteger(n) || n < 1 || n > MAX_LOOP_COUNT) return null;
  return n === 1 ? 1 : n;
}

/** Format an active loop count for compact pill display (`"4×"`, `"∞"`). */
export function formatLoopBadge(loop: LoopCount): string {
  return loop === "inf" ? "∞" : `${loop}×`;
}

/** Normalize raw/localized thinking level strings to `"low" | "medium" | "high"`. */
export function normalizeThinkingLevel(raw: unknown): ThinkingLevel | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim().toLowerCase();
  if (!s) return undefined;
  if (
    s === "high" ||
    s === "extended" ||
    s === "deep think" ||
    s === "deep_think" ||
    s === "deepthink" ||
    s === "thinking_level_extended" ||
    s === "thinking_level_deep_think" ||
    s === "高" ||
    s === "深度思考" ||
    s === "높음"
  ) {
    return "high";
  }
  if (
    s === "medium" ||
    s === "med" ||
    s === "thinking_level_medium" ||
    s === "中" ||
    s === "중간"
  ) {
    return "medium";
  }
  if (
    s === "low" ||
    s === "standard" ||
    s === "minimal" ||
    s === "thinking_level_standard" ||
    s === "低" ||
    s === "标准" ||
    s === "標準" ||
    s === "极低" ||
    s === "極低" ||
    s === "낮음"
  ) {
    return "low";
  }
  return undefined;
}

/** Format canonical thinking level as display label (`"Low"`, `"Medium"`, `"High"`). */
export function formatThinkingLevelLabel(level: ThinkingLevel): string {
  if (level === "low") return "Low";
  if (level === "medium") return "Medium";
  return "High";
}

/** True for Gemini's Auto router option, which has no thinking level selector. */
export function isAutoModelLabel(name: string | null | undefined): boolean {
  const s = String(name ?? "").trim();
  return /^(?:auto|自動|自动|自動選択|자동)$/i.test(s);
}

export function setItemThinkingLevel(items: Item[], id: string, level: ThinkingLevel): Item[] {
  const norm = normalizeThinkingLevel(level) ?? DEFAULT_THINKING_LEVEL;
  return items.map((x) => (x.id === id ? { ...x, thinkingLevel: norm } : x));
}

export function setItemModelAndThinking(
  items: Item[],
  id: string,
  model: string,
  level?: ThinkingLevel,
): Item[] {
  return items.map((x) => {
    if (x.id !== id) return x;
    const nextLevel =
      level !== undefined
        ? normalizeThinkingLevel(level) ?? DEFAULT_THINKING_LEVEL
        : normalizeThinkingLevel(x.thinkingLevel) ?? DEFAULT_THINKING_LEVEL;
    return { ...x, model, thinkingLevel: nextLevel };
  });
}

/** Normalize a captured native quote string, returning undefined when empty. */
export function normalizeQuote(quote?: unknown): string | undefined {
  if (typeof quote !== "string") return undefined;
  const cleaned = quote
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .trim()
    .slice(0, MAX_TEXT);
  return cleaned || undefined;
}

/** Normalize an array of structured native quote payloads for safe JSON persistence. */
export function normalizeQuoteMeta(meta?: unknown): NativeQuotePayload[] | undefined {
  if (!Array.isArray(meta)) return undefined;
  const out: NativeQuotePayload[] = [];
  for (const entry of meta) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Record<string, unknown>;
    const quotedText = normalizeQuote(raw.quotedText);
    if (!quotedText) continue;
    const cleanStr = (v: unknown) => (typeof v === "string" && v.trim() ? v.slice(0, MAX_TEXT) : undefined);
    const prefixContext = cleanStr(raw.prefixContext);
    const suffixContext = cleanStr(raw.suffixContext);
    const requestId = cleanStr(raw.requestId)?.trim();
    const conversationId = cleanStr(raw.conversationId)?.trim();
    const targetBubbleId = cleanStr(raw.targetBubbleId)?.trim();
    out.push({
      quotedText,
      ...(prefixContext ? { prefixContext } : {}),
      ...(suffixContext ? { suffixContext } : {}),
      ...(requestId ? { requestId } : {}),
      ...(conversationId ? { conversationId } : {}),
      ...(targetBubbleId ? { targetBubbleId } : {}),
      ...(raw.allowMultiple === true ? { allowMultiple: true } : {}),
    });
    if (out.length >= 5) break;
  }
  return out.length ? out : undefined;
}

/** Combine a queued message's captured native quote and body text into markdown quote format. */
export function formatQuotedSendText(text: string, quote?: string): string {
  const q = normalizeQuote(quote) ?? "";
  const body = text
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .trim();
  if (!q) return body;
  const quoted = q
    .split("\n")
    .map((line) => {
      if (!line.trim()) return ">";
      return /^\s*>/.test(line) ? line : `> ${line}`;
    })
    .join("\n");
  return body ? `${quoted}\n\n${body}` : quoted;
}

/**
 * Parse a user-entered countdown duration string into milliseconds.
 * Supports plain seconds ("30"), English/Chinese units ("30s", "2m", "1m30s", "1h2m3s",
 * "30秒", "2分", "2分钟", "1小时"), and colon notation ("1:30", "1:05:00").
 * Returns null for invalid input, <= 0, or > 24h.
 */
export function parseCountdownInput(raw: string): number | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;

  let totalMs: number | null = null;

  if (/^\d+(?:\.\d+)?$/.test(s)) {
    totalMs = Number(s) * 1000;
  } else if (/^\d+(?:[:：]\d+){1,2}$/.test(s)) {
    const parts = s.split(/[:：]/).map((p) => Number(p));
    if (parts.length === 2) {
      const [m, sec] = parts;
      if (sec >= 60) return null;
      totalMs = (m * 60 + sec) * 1000;
    } else if (parts.length === 3) {
      const [h, m, sec] = parts;
      if (m >= 60 || sec >= 60) return null;
      totalMs = (h * 3600 + m * 60 + sec) * 1000;
    }
  } else {
    const tokenRe = /^(\d+(?:\.\d+)?)\s*(小时|分钟|秒钟|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s|时|分|秒)\s*/i;
    let rest = s;
    let sum = 0;
    let matched = false;
    while (rest.length > 0) {
      const m = tokenRe.exec(rest);
      if (!m) return null;
      matched = true;
      const val = Number(m[1]);
      const unit = m[2].toLowerCase();
      if (unit === "h" || unit === "hr" || unit === "hrs" || unit === "hour" || unit === "hours" || unit === "小时" || unit === "时") {
        sum += val * 3_600_000;
      } else if (unit === "m" || unit === "min" || unit === "mins" || unit === "minute" || unit === "minutes" || unit === "分钟" || unit === "分") {
        sum += val * 60_000;
      } else {
        sum += val * 1_000;
      }
      rest = rest.slice(m[0].length);
    }
    if (matched) totalMs = sum;
  }

  if (totalMs === null || !Number.isFinite(totalMs) || totalMs <= 0 || totalMs > MAX_COUNTDOWN_MS) {
    return null;
  }
  return Math.round(totalMs);
}

/** Format remaining countdown milliseconds compactly (e.g. "0s", "45s", "02:30", "1:05:00"). */
export function formatCountdown(ms: number): string {
  const totalSec = Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 1000) : 0;
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (h > 0) return `${h}:${pad(m)}:${pad(s)}`;
  if (m > 0) return `${pad(m)}:${pad(s)}`;
  return `${s}s`;
}

/** Set or clear `sendAt` (and optional repeating `countdownMs`) on a matching queued item. */
export function setItemCountdown(
  items: Item[],
  id: string,
  sendAt?: number,
  countdownMs?: number | null,
): Item[] {
  const valid = isValidSendAt(sendAt);
  const validDur = isValidCountdownMs(countdownMs);
  return items.map((x) => {
    if (x.id !== id) return x;
    if (valid) {
      return {
        ...x,
        sendAt,
        ...(validDur ? { countdownMs: Math.round(countdownMs) } : {}),
      };
    }
    const next: Item = { ...x };
    delete next.sendAt;
    if (countdownMs === null) {
      delete next.countdownMs;
    } else if (validDur) {
      next.countdownMs = Math.round(countdownMs);
    }
    return next;
  });
}

/** Set or clear per-item `loop` (`"inf"` or integer `2..MAX_LOOP_COUNT`; `undefined` / `1` clears loop). */
export function setItemLoop(items: Item[], id: string, loop?: LoopCount | 1): Item[] {
  const norm = loop === 1 ? undefined : normalizeLoopCount(loop, false);
  return items.map((x) => {
    if (x.id !== id) return x;
    const { loop: _dropLoop, loopTotal: _dropTotal, ...rest } = x;
    if (norm === undefined) return rest;
    return {
      ...rest,
      loop: norm,
      ...(typeof norm === "number" ? { loopTotal: norm } : {}),
    };
  });
}

/**
 * Advance queue & whole-queue loop state right after item `sentId` is accepted by Gemini:
 * - Per-item loop (`it.loop === "inf"` or `it.loop > 1`) keeps the item in place and decrements remaining count.
 * - Whole-queue loop (`queueLoop.remaining === "inf"` or `> 1`) rotates finished items to the tail and tracks full-pass completion.
 * - Rearms `sendAt = now + countdownMs` automatically when a looped item has a configured countdown interval.
 */
export function advanceQueueAfterSend(
  items: Item[],
  sentId: string,
  queueLoop: QueueLoopState | undefined,
  now: number,
): { items: Item[]; queueLoop: QueueLoopState | undefined; keepFiles: boolean } {
  const idx = items.findIndex((x) => x.id === sentId);
  if (idx < 0) return { items, queueLoop, keepFiles: false };
  const cur = items[idx];

  const rearmTiming = (base: Item): Item => {
    const { sendAt: _dropSendAt, ...rest } = base;
    if (isValidCountdownMs(rest.countdownMs)) {
      return { ...rest, at: now, sendAt: now + rest.countdownMs };
    }
    return { ...rest, at: now };
  };

  // 1) Per-item loop still has remaining iterations in place
  if (cur.loop === "inf") {
    const updated = rearmTiming({ ...cur, loop: "inf" });
    const nextItems = [...items];
    nextItems[idx] = updated;
    return { items: nextItems, queueLoop, keepFiles: true };
  }
  if (typeof cur.loop === "number" && cur.loop > 1) {
    const total = typeof cur.loopTotal === "number" && cur.loopTotal >= cur.loop ? cur.loopTotal : cur.loop;
    const updated = rearmTiming({ ...cur, loop: cur.loop - 1, loopTotal: total });
    const nextItems = [...items];
    nextItems[idx] = updated;
    return { items: nextItems, queueLoop, keepFiles: true };
  }

  // 2) Per-item iterations completed; check whole-queue cycle loop
  const activeQueueWrap =
    queueLoop &&
    (queueLoop.remaining === "inf" ||
      (typeof queueLoop.remaining === "number" && queueLoop.remaining > 1));

  if (activeQueueWrap && queueLoop) {
    const { loop: _dropL, loopTotal: prevTotal, ...cleanCur } = cur;
    const resetLoopProps =
      typeof prevTotal === "number" && prevTotal >= 2
        ? { loop: prevTotal, loopTotal: prevTotal }
        : {};
    const rotated = rearmTiming({ ...cleanCur, ...resetLoopProps });
    const withoutCur = items.filter((x) => x.id !== sentId);
    const nextItems = [...withoutCur, rotated];

    const liveIds = new Set(items.map((x) => x.id));
    const basePending =
      queueLoop.pendingIds && queueLoop.pendingIds.length > 0
        ? queueLoop.pendingIds.filter((id) => liveIds.has(id))
        : items.map((x) => x.id);
    const afterPending = basePending.filter((id) => id !== sentId);

    if (afterPending.length === 0) {
      const nextRemaining: LoopCount =
        queueLoop.remaining === "inf" ? "inf" : (queueLoop.remaining as number) - 1;
      return {
        items: nextItems,
        queueLoop: { remaining: nextRemaining, pendingIds: nextItems.map((x) => x.id) },
        keepFiles: true,
      };
    }
    return {
      items: nextItems,
      queueLoop: { remaining: queueLoop.remaining, pendingIds: afterPending },
      keepFiles: true,
    };
  }

  // 3) Final pass / normal single-send drain
  const nextItems = items.filter((x) => x.id !== sentId);
  if (nextItems.length === 0) {
    return { items: nextItems, queueLoop: undefined, keepFiles: false };
  }
  const nextQueueLoop =
    queueLoop && queueLoop.remaining === 1
      ? {
          remaining: 1,
          pendingIds: (queueLoop.pendingIds ?? []).filter((id) => id !== sentId && nextItems.some((x) => x.id === id)),
        }
      : undefined;
  return { items: nextItems, queueLoop: nextQueueLoop, keepFiles: false };
}

/** Return the first item that is not waiting on a future countdown (`!it.sendAt || it.sendAt <= now`). */
export function findNextImmediateCandidate(items: Item[], now: number): Item | undefined {
  return items.find((it) => !isValidSendAt(it.sendAt) || it.sendAt <= now);
}

/** Return the next item eligible for auto-send when a reply finishes. */
export function findNextAutoSendCandidate(
  items: Item[],
  now: number,
  includeCountdown = false,
): Item | undefined {
  return includeCountdown ? items[0] : findNextImmediateCandidate(items, now);
}

/** Return the earliest-due item whose countdown has expired (`typeof it.sendAt === "number" && it.sendAt <= now`). */
export function findDueCountdownItem(items: Item[], now: number): Item | undefined {
  let best: Item | undefined;
  for (const it of items) {
    if (!isValidSendAt(it.sendAt) || it.sendAt > now) continue;
    if (!best || it.sendAt < best.sendAt!) best = it;
  }
  return best;
}

export interface PruneOptions {
  /** Retain `key === "new"` home-route queued messages across reload/restart persistence. Default: `false`. */
  keepNew?: boolean;
  /** Override maximum item age in ms. Default: `MAX_AGE` (30 days). */
  maxAgeMs?: number;
}

/** Drop stale items, cap each queue, preserve valid quotes/sendAt, and drop empty queues (and `"new"` unless `opts.keepNew`). */
export function prune(q: Queues, now: number, opts?: PruneOptions): Queues {
  const keepNew = Boolean(opts?.keepNew);
  const maxAgeMs = typeof opts?.maxAgeMs === "number" && opts.maxAgeMs > 0 ? opts.maxAgeMs : MAX_AGE;
  const out: Queues = {};
  for (const [key, items] of Object.entries(q)) {
    if ((!keepNew && key === "new") || !Array.isArray(items)) continue;
    const fresh: Item[] = [];
    for (const i of items) {
      if (!i || typeof i.text !== "string" || now - i.at >= maxAgeMs) continue;
      const quote = normalizeQuote(i.quote);
      const quoteMeta = normalizeQuoteMeta(i.quoteMeta);
      const validSendAt = isValidSendAt(i.sendAt);
      const validCountdownMs = isValidCountdownMs(i.countdownMs);
      const normLoop = normalizeLoopCount(i.loop, true);
      const normLoopTotal =
        typeof normLoop === "number" &&
        typeof i.loopTotal === "number" &&
        Number.isInteger(i.loopTotal) &&
        i.loopTotal >= Math.max(2, normLoop) &&
        i.loopTotal <= MAX_LOOP_COUNT
          ? i.loopTotal
          : typeof normLoop === "number" && normLoop >= 2
            ? normLoop
            : undefined;
      if (normLoop === 1 && normLoopTotal === undefined) {
        // An isolated `loop: 1` without `loopTotal >= 2` is just a normal single-send item.
      }
      let cleaned: Item = i;
      if (quote !== undefined) {
        if (quote !== i.quote) cleaned = { ...cleaned, quote };
      } else if ("quote" in cleaned) {
        const { quote: _dropQuote, ...rest } = cleaned;
        cleaned = rest;
      }
      if (quoteMeta !== undefined) {
        cleaned = { ...cleaned, quoteMeta };
      } else if ("quoteMeta" in cleaned) {
        const { quoteMeta: _dropMeta, ...rest } = cleaned;
        cleaned = rest;
      }
      if (!validSendAt && "sendAt" in cleaned) {
        const { sendAt: _dropSendAt, ...rest } = cleaned;
        cleaned = rest;
      }
      if (!validCountdownMs && "countdownMs" in cleaned) {
        const { countdownMs: _dropCountdownMs, ...rest } = cleaned;
        cleaned = rest;
      }
      const effectiveLoop = normLoop === 1 && normLoopTotal === undefined ? undefined : normLoop;
      if (effectiveLoop !== undefined) {
        cleaned = { ...cleaned, loop: effectiveLoop };
      } else if ("loop" in cleaned) {
        const { loop: _dropLoop, ...rest } = cleaned;
        cleaned = rest;
      }
      if (normLoopTotal !== undefined) {
        cleaned = { ...cleaned, loopTotal: normLoopTotal };
      } else if ("loopTotal" in cleaned) {
        const { loopTotal: _dropLoopTotal, ...rest } = cleaned;
        cleaned = rest;
      }
      if ("thinkingLevel" in cleaned) {
        const normThinking = normalizeThinkingLevel(i.thinkingLevel);
        if (normThinking !== undefined) {
          if (cleaned.thinkingLevel !== normThinking) {
            cleaned = { ...cleaned, thinkingLevel: normThinking };
          }
        } else {
          const { thinkingLevel: _dropThinking, ...rest } = cleaned;
          cleaned = rest;
        }
      }
      fresh.push(cleaned);
      if (fresh.length >= MAX_ITEMS) break;
    }
    if (fresh.length) out[key] = fresh;
  }
  return out;
}

/** Update a queued item's body text while preserving its quote/attachments; drop only if all content is empty. */
export function updateItemText(items: Item[], id: string, nextText: string): Item[] {
  const t = nextText.trim().slice(0, MAX_TEXT);
  const out: Item[] = [];
  for (const x of items) {
    if (x.id !== id) {
      out.push(x);
      continue;
    }
    if (t || x.attachments?.length || normalizeQuote(x.quote)) {
      out.push({ ...x, text: t });
    }
  }
  return out;
}

/** Move the item with this id to a new index within its queue. */
export function move(items: Item[], id: string, to: number): Item[] {
  const from = items.findIndex((i) => i.id === id);
  if (from < 0) return items;
  const next = [...items];
  const [it] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, it);
  return next;
}

/**
 * Drop items whose binary attachments cannot survive a browser reload before persisting.
 * When `backedAttachmentIds` is provided (e.g. v2 envelope backed by IndexedDB / L1 GM blobs),
 * attachment items present in `backedAttachmentIds` are retained in the persisted queue metadata.
 */
export function stripUnpersistable(
  q: Queues,
  backedAttachmentIds?: { has(id: string): boolean },
): Queues {
  const out: Queues = {};
  for (const [key, items] of Object.entries(q)) {
    if (!Array.isArray(items)) continue;
    const persistable = items.filter(
      (i) =>
        i &&
        (!(i.attachments && i.attachments.length) ||
          Boolean(backedAttachmentIds?.has(i.id))),
    );
    if (persistable.length) out[key] = persistable;
  }
  return out;
}

/** The first reply in a new chat gives it an id: its queue follows (never stealing items bound to a different concrete conversation). */
export function adopt(q: Queues, id: string): Queues {
  if (!q.new?.length) return q;
  const { new: fresh, ...rest } = q;
  const out: Queues = { ...rest };
  const promoted: Item[] = [];
  for (const it of fresh) {
    if (it.originConvKey && it.originConvKey !== "new" && it.originConvKey !== id) {
      out[it.originConvKey] = [...(out[it.originConvKey] ?? []), it];
      continue;
    }
    promoted.push(it.originConvKey === "new" ? { ...it, originConvKey: id } : it);
  }
  if (promoted.length) {
    out[id] = [...(out[id] ?? []), ...promoted];
  }
  return out;
}

/** Sanitize persisted `QueueLoops`, keeping only conversations that still have queued items. */
export function pruneQueueLoops(
  loops: unknown,
  activeQueues: Queues,
  opts?: { keepNew?: boolean },
): QueueLoops {
  if (!loops || typeof loops !== "object") return {};
  const keepNew = Boolean(opts?.keepNew);
  const out: QueueLoops = {};
  for (const [key, raw] of Object.entries(loops as Record<string, unknown>)) {
    if ((!keepNew && key === "new") || !activeQueues[key]?.length || !raw || typeof raw !== "object") continue;
    const st = raw as Record<string, unknown>;
    const rem = normalizeLoopCount(st.remaining, true);
    if (rem === undefined) continue;
    const validIds = new Set(activeQueues[key].map((x) => x.id));
    const pendingIds = Array.isArray(st.pendingIds)
      ? st.pendingIds.filter((id): id is string => typeof id === "string" && validIds.has(id))
      : undefined;
    out[key] = pendingIds?.length ? { remaining: rem, pendingIds } : { remaining: rem };
  }
  return out;
}

/** Migrate whole-queue loop state when `"new"` adopts a permanent conversation `id`. */
export function adoptQueueLoops(loops: QueueLoops, id: string): QueueLoops {
  if (!loops.new) return loops;
  const { new: fresh, ...rest } = loops;
  return { ...rest, [id]: rest[id] ?? fresh };
}
