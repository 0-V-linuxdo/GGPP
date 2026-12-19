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

export interface Item {
  id: string;
  text: string;
  /** Captured Gemini native quote text (from the composer's `↳ ...` quote pill), if any. */
  quote?: string;
  /** Structured Gemini native quote payload(s) for restoring `[data-testid="composer-quote-banner"]` natively on send. */
  quoteMeta?: NativeQuotePayload[];
  /** Model name selected when it was queued; empty when unknown. */
  model: string;
  at: number;
  /** Optional epoch ms timestamp when this message should be sent immediately. */
  sendAt?: number;
  /** Metadata for local files/images attached in memory (not restorable across page reload). */
  attachments?: AttachmentMeta[];
}

export type Queues = Record<string, Item[]>;

export const MAX_ITEMS = 30;
export const MAX_AGE = 24 * 60 * 60_000;
export const MAX_TEXT = 100_000;
export const MAX_COUNTDOWN_MS = 24 * 60 * 60_000;

function isValidSendAt(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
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

/** Set or clear `sendAt` on a matching queued item. */
export function setItemCountdown(items: Item[], id: string, sendAt?: number): Item[] {
  const valid = isValidSendAt(sendAt);
  return items.map((x) => {
    if (x.id !== id) return x;
    if (valid) return { ...x, sendAt };
    if (!("sendAt" in x)) return x;
    const { sendAt: _drop, ...rest } = x;
    return rest;
  });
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

/** Drop stale items, cap each queue, preserve valid quotes/sendAt, and drop empty queues and the unsaved "new" chat. */
export function prune(q: Queues, now: number): Queues {
  const out: Queues = {};
  for (const [key, items] of Object.entries(q)) {
    if (key === "new" || !Array.isArray(items)) continue;
    const fresh: Item[] = [];
    for (const i of items) {
      if (!i || typeof i.text !== "string" || now - i.at >= MAX_AGE) continue;
      const quote = normalizeQuote(i.quote);
      const quoteMeta = normalizeQuoteMeta(i.quoteMeta);
      const validSendAt = isValidSendAt(i.sendAt);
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

/** Drop items whose binary attachments cannot survive a browser reload before persisting. */
export function stripUnpersistable(q: Queues): Queues {
  const out: Queues = {};
  for (const [key, items] of Object.entries(q)) {
    if (!Array.isArray(items)) continue;
    const persistable = items.filter((i) => i && !(i.attachments && i.attachments.length));
    if (persistable.length) out[key] = persistable;
  }
  return out;
}

/** The first reply in a new chat gives it an id: its queue follows. */
export function adopt(q: Queues, id: string): Queues {
  if (!q.new?.length) return q;
  const { new: fresh, ...rest } = q;
  return { ...rest, [id]: [...(rest[id] ?? []), ...fresh] };
}
