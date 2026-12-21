import {
  isConnectorsSection,
  isStylesSection,
} from "../betterMentions/dom";
import {
  isFixedFooterLabel,
  normalizeMentionKey,
  sortSectionItems,
  type MentionState,
} from "../betterMentions/store";

export interface MentionCatalogEntry {
  key: string;
  label: string;
  sectionKey: string;
  sectionLabel: string;
  iconUrl?: string;
}

export interface ActiveAtMentionToken {
  start: number;
  end: number;
  query: string;
}

export interface EditMentionGroup {
  sectionKey: string;
  sectionLabel: string;
  items: MentionCatalogEntry[];
}

export interface FilterEditMentionsOptions {
  hideStylesSection?: boolean;
  pinMode?: "section" | "top";
  pinnedSectionLabel?: string;
}

export type EditMessageInput = HTMLTextAreaElement | HTMLElement;

const MAX_QUERY_LEN = 48;
const MAX_QUERY_SPACES = 2;
const EMAIL_LOCAL_BEFORE_AT_RE = /[0-9A-Za-z._%+-]/;

const EXCLUDED_INPUT_ANCESTOR_SEL = [
  "#ggpp-layer",
  ".ggpp-modal",
  ".ggpp-backdrop",
  "[data-ggpp-own]",
  "input-container",
  "input-area-v2",
  "[data-test-id='input-area']",
  "[data-chat-composer-dock]",
  "[data-test-id='prompt-input']",
  "[data-testid='prompt-input']",
  "side-navigation-content",
  "bard-sidenav",
  "[data-sidenav-island-root]",
  ".ql-clipboard",
].join(", ");

const EDIT_HOST_ANCESTOR_SEL = [
  "user-query",
  "[data-test-id='user-query']",
  "[data-testid='user-query']",
  "[data-testid='user-prompt-bubble']",
  "[data-testid='latest-turn-exchange']",
  "article[aria-label='Conversation'] [role='region']",
  "article > div > div[id] [role='region']",
  "user-query-content",
  ".edit-rich-textarea",
  ".edit-container",
  ".edit-form",
  ".user-query-container",
  ".query-edit-container",
].join(", ");

const CONTENTEDITABLE_SEL =
  '.ql-editor[contenteditable="true"], [contenteditable="true"]:not(.ql-clipboard), [contenteditable=""]:not(.ql-clipboard), [contenteditable="plaintext-only"]:not(.ql-clipboard)';

/**
 * Detect an active `@query` token ending at `caret` inside a plain-text edit box
 * or the current paragraph block of a Quill / contenteditable edit box.
 * Normalizes `\u00a0` (`&nbsp;`) to ASCII space while preserving 1:1 indices.
 */
export function findActiveAtMentionToken(rawText: string, caret: number): ActiveAtMentionToken | null {
  if (!rawText || caret <= 0 || caret > rawText.length) return null;
  const text = rawText.replace(/\u00a0/g, " ");
  const minScan = Math.max(0, caret - MAX_QUERY_LEN - 1);
  let atIdx = -1;
  for (let i = caret - 1; i >= minScan; i--) {
    const ch = text[i];
    if (ch === "\n" || ch === "\r") return null;
    if (ch === "@") {
      atIdx = i;
      break;
    }
  }
  if (atIdx < 0) return null;

  if (atIdx > 0 && EMAIL_LOCAL_BEFORE_AT_RE.test(text[atIdx - 1])) {
    return null;
  }

  const query = text.slice(atIdx + 1, caret);
  if (query.length > MAX_QUERY_LEN) return null;
  if (/[\n\r]/.test(query)) return null;

  const spaces = (query.match(/\s/g) ?? []).length;
  if (spaces > MAX_QUERY_SPACES) return null;
  if (query.length > 0 && /^\s/.test(query)) return null;

  return {
    start: atIdx,
    end: caret,
    query,
  };
}

/**
 * Replace the active `@query` token with `@${label} ` (without double-spacing
 * if the character immediately after the caret is already whitespace).
 */
export function applyMentionCompletion(
  text: string,
  token: ActiveAtMentionToken,
  label: string,
): { nextText: string; nextCaret: number } {
  const cleanLabel = label.trim();
  const before = text.slice(0, token.start);
  const after = text.slice(token.end);
  const needsSpace = after.length === 0 || !/^\s/.test(after);
  const inserted = `@${cleanLabel}${needsSpace ? " " : ""}`;
  return {
    nextText: `${before}${inserted}${after}`,
    nextCaret: before.length + inserted.length,
  };
}

/**
 * Normalize and deduplicate a list of mention catalog entries by normalized key.
 * Later incoming entries refresh labels/sections and non-empty iconUrls while
 * preserving existing iconUrls when the incoming entry omits one.
 */
export function mergeMentionCatalog(
  existing: readonly MentionCatalogEntry[],
  incoming: readonly MentionCatalogEntry[],
): MentionCatalogEntry[] {
  const byKey = new Map<string, MentionCatalogEntry>();
  const order: string[] = [];

  const upsert = (raw: MentionCatalogEntry, isIncoming: boolean) => {
    const label = (raw.label ?? "").trim();
    if (!label || isFixedFooterLabel(label)) return;
    const key = normalizeMentionKey(raw.key || label);
    if (!key) return;
    const sectionLabel = (raw.sectionLabel ?? "").trim() || "Connectors";
    const sectionKey = normalizeMentionKey(raw.sectionKey || sectionLabel) || "connectors";
    const iconUrl = typeof raw.iconUrl === "string" && raw.iconUrl.trim() ? raw.iconUrl.trim() : undefined;

    const prev = byKey.get(key);
    if (!prev) {
      order.push(key);
      byKey.set(key, { key, label, sectionKey, sectionLabel, ...(iconUrl ? { iconUrl } : {}) });
      return;
    }

    if (isIncoming) {
      byKey.set(key, {
        key,
        label,
        sectionKey: sectionKey || prev.sectionKey,
        sectionLabel: sectionLabel || prev.sectionLabel,
        ...(iconUrl || prev.iconUrl ? { iconUrl: iconUrl || prev.iconUrl } : {}),
      });
    }
  };

  for (const e of existing) upsert(e, false);
  for (const e of incoming) upsert(e, true);

  return order.map((k) => byKey.get(k)!);
}

export function normalizeCatalogData(raw: unknown): MentionCatalogEntry[] {
  if (!Array.isArray(raw)) return [];
  const valid: MentionCatalogEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.label !== "string" || !rec.label.trim()) continue;
    valid.push({
      key: typeof rec.key === "string" ? rec.key : normalizeMentionKey(rec.label),
      label: rec.label.trim(),
      sectionKey: typeof rec.sectionKey === "string" ? rec.sectionKey : "connectors",
      sectionLabel: typeof rec.sectionLabel === "string" ? rec.sectionLabel : "Connectors",
      iconUrl: typeof rec.iconUrl === "string" && rec.iconUrl.trim() ? rec.iconUrl.trim() : undefined,
    });
  }
  return mergeMentionCatalog([], valid);
}

function matchesMentionQuery(entry: MentionCatalogEntry, queryLower: string, hasTrailingSpace = false): boolean {
  if (!queryLower) return true;
  const labelLower = entry.label.toLowerCase();
  if (hasTrailingSpace) {
    const prefixWithSpace = `${queryLower} `;
    return labelLower.includes(prefixWithSpace) || entry.key.includes(prefixWithSpace);
  }
  if (labelLower.includes(queryLower) || entry.key.includes(queryLower)) return true;
  const compactQuery = queryLower.replace(/\s+/g, "");
  if (compactQuery && labelLower.replace(/\s+/g, "").includes(compactQuery)) return true;
  return false;
}

function matchRank(entry: MentionCatalogEntry, queryLower: string): number {
  if (!queryLower) return 0;
  const labelLower = entry.label.toLowerCase();
  if (labelLower === queryLower) return 0;
  if (labelLower.startsWith(queryLower)) return 1;
  if (labelLower.includes(queryLower)) return 2;
  return 3;
}

/**
 * Filter, hide, sort, and group catalog entries for the edit-message `@` popup,
 * mirroring BetterMentions' pinned, custom order, hidden items, and hidden sections.
 */
export function filterAndGroupEditMentions(
  catalog: readonly MentionCatalogEntry[],
  query: string,
  bmState: MentionState,
  opts: FilterEditMentionsOptions = {},
): EditMentionGroup[] {
  const hiddenSet = new Set(bmState.hidden ?? []);
  const hiddenSectionSet = new Set(bmState.hiddenSections ?? []);
  const pinnedSet = new Set(bmState.pinned ?? []);
  const normQuery = query.replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ");
  const hasTrailingSpace = normQuery.length > 0 && /\s$/.test(normQuery);
  const queryLower = normQuery.trim().toLowerCase();
  const pinMode = opts.pinMode ?? "section";

  const visible = catalog.filter((entry) => {
    if (hiddenSet.has(entry.key)) return false;
    if (hiddenSectionSet.has(entry.sectionKey)) return false;
    if (opts.hideStylesSection && isStylesSection(entry.sectionKey)) return false;
    return matchesMentionQuery(entry, queryLower, hasTrailingSpace);
  });

  if (!visible.length) return [];

  const groupsByKey = new Map<string, { sectionKey: string; sectionLabel: string; items: MentionCatalogEntry[] }>();
  const pinnedTopItems: MentionCatalogEntry[] = [];

  for (const entry of visible) {
    if (pinMode === "top" && pinnedSet.has(entry.key)) {
      pinnedTopItems.push(entry);
      continue;
    }
    let group = groupsByKey.get(entry.sectionKey);
    if (!group) {
      group = { sectionKey: entry.sectionKey, sectionLabel: entry.sectionLabel, items: [] };
      groupsByKey.set(entry.sectionKey, group);
    }
    group.items.push(entry);
  }

  const sortEntries = (entries: MentionCatalogEntry[], sectionKey: string): MentionCatalogEntry[] => {
    const sorted = sortSectionItems(
      entries.map((e) => ({ key: e.key, label: e.label, ref: e })),
      bmState,
      sectionKey,
    ).map((x) => x.ref);

    if (!queryLower) return sorted;
    return sorted
      .map((item, idx) => ({ item, idx, rank: matchRank(item, queryLower) }))
      .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.idx - b.idx))
      .map((x) => x.item);
  };

  const out: EditMentionGroup[] = [];

  if (pinnedTopItems.length > 0) {
    const pinRank = new Map(bmState.pinned.map((k, i) => [k, i]));
    const sortedPinned = [...pinnedTopItems].sort((a, b) => {
      if (queryLower) {
        const ra = matchRank(a, queryLower);
        const rb = matchRank(b, queryLower);
        if (ra !== rb) return ra - rb;
      }
      const pa = pinRank.get(a.key) ?? Number.MAX_SAFE_INTEGER;
      const pb = pinRank.get(b.key) ?? Number.MAX_SAFE_INTEGER;
      return pa - pb;
    });
    out.push({
      sectionKey: "pinned",
      sectionLabel: opts.pinnedSectionLabel ?? "Pinned",
      items: sortedPinned,
    });
  }

  const sectionRank = (sk: string) => {
    if (isConnectorsSection(sk)) return 0;
    if (isStylesSection(sk)) return 2;
    return 1;
  };

  const sections = Array.from(groupsByKey.values()).sort((a, b) => sectionRank(a.sectionKey) - sectionRank(b.sectionKey));
  for (const sec of sections) {
    const items = sortEntries(sec.items, sec.sectionKey);
    if (items.length > 0) {
      out.push({
        sectionKey: sec.sectionKey,
        sectionLabel: sec.sectionLabel,
        items,
      });
    }
  }

  return out;
}

/**
 * Resolve an event target inside `<user-query>` / `<user-query-content>` to Gemini's
 * sent-message edit box — supporting BOTH Gemini's `<rich-textarea class="edit-rich-textarea">`
 * Quill `.ql-editor[contenteditable="true"]` (`enable-rich-query-formatting`) AND the
 * fallback `<textarea cdkTextareaAutosize matInput aria-label="Edit prompt">`.
 * Never relies on `gemini.editor()` (which could collide in DOM order), and strictly
 * excludes `#ggpp-layer`, `.ql-clipboard`, `input-container`, `input-area-v2`, and sidebars.
 */
export function resolveEditMessageInput(el: Element | null | undefined): EditMessageInput | null {
  if (!el) return null;
  if (el.closest?.(EXCLUDED_INPUT_ANCESTOR_SEL)) return null;

  let candidate: HTMLElement | null = null;
  if (el.tagName === "TEXTAREA") {
    const ta = el as HTMLTextAreaElement;
    if (ta.disabled || ta.readOnly) return null;
    candidate = ta;
  } else if (el.tagName === "RICH-TEXTAREA") {
    candidate = el.querySelector?.<HTMLElement>('.ql-editor[contenteditable="true"]') ?? null;
  } else {
    const editable = el.closest?.<HTMLElement>(CONTENTEDITABLE_SEL) ?? null;
    if (!editable) return null;
    let root = editable;
    while (root.parentElement) {
      const parentEditable = root.parentElement.closest?.<HTMLElement>(CONTENTEDITABLE_SEL);
      if (!parentEditable) break;
      root = parentEditable;
    }
    candidate = root;
  }

  if (!candidate) return null;
  if (candidate.closest?.(EXCLUDED_INPUT_ANCESTOR_SEL)) return null;
  if (candidate.closest?.(EDIT_HOST_ANCESTOR_SEL)) return candidate;
  return null;
}
