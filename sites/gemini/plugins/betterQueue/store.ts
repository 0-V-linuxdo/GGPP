/** Queued messages per conversation ("new" for a chat that has no id yet). */

export interface AttachmentMeta {
  name: string;
  type: string;
  size: number;
}

export interface Item {
  id: string;
  text: string;
  /** Captured Gemini native quote text (from the composer's `↳ ...` quote pill), if any. */
  quote?: string;
  /** Model name selected when it was queued; empty when unknown. */
  model: string;
  at: number;
  /** Metadata for local files/images attached in memory (not restorable across page reload). */
  attachments?: AttachmentMeta[];
}

export type Queues = Record<string, Item[]>;

export const MAX_ITEMS = 30;
export const MAX_AGE = 24 * 60 * 60_000;
export const MAX_TEXT = 100_000;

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

/** Drop stale items, cap each queue, preserve valid quotes, and drop empty queues and the unsaved "new" chat. */
export function prune(q: Queues, now: number): Queues {
  const out: Queues = {};
  for (const [key, items] of Object.entries(q)) {
    if (key === "new" || !Array.isArray(items)) continue;
    const fresh: Item[] = [];
    for (const i of items) {
      if (!i || typeof i.text !== "string" || now - i.at >= MAX_AGE) continue;
      const quote = normalizeQuote(i.quote);
      if (quote !== undefined) {
        fresh.push(quote === i.quote ? i : { ...i, quote });
      } else if ("quote" in i) {
        const { quote: _drop, ...rest } = i;
        fresh.push(rest);
      } else {
        fresh.push(i);
      }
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
