import { normalizeConversationId, sameConversationId } from "./generationState";

const BAD_TITLES =
  /^(gemini|google gemini|new chat|recent|chats?|history|新[对對][话話]|新的[对對][话話]|最近|(?:最近|近期)[对對][话話]|[历歷]史[记記][录錄]|[记記][录錄])$/i;

/**
 * Gemini's sidebar initially loads a page of ~20–30 conversations. When fewer
 * rows than this threshold are rendered while the sidebar is mounted, the
 * visible rows represent the user's entire conversation list (no truncation),
 * so cached entries absent from the sidebar can safely be pruned as deleted.
 */
export const FULL_SIDEBAR_THRESHOLD = 20;

export interface SidebarConversationSnapshot {
  /** Conversation id -> latest non-empty title from the sidebar. */
  byId: Map<string, string>;
  /** Total conversation rows currently rendered in the sidebar. */
  rowCount: number;
  /** Whether the sidebar container is currently mounted in the DOM. */
  hasSidenav: boolean;
}

export interface SidebarSelectorSet {
  sidenav: string;
  conversationRow: string;
  conversationLink: string;
  conversationTitle: string;
}

export function extractConversationIdFromHref(href: string | null | undefined): string | null {
  if (!href) return null;
  const raw = String(href).trim();
  if (!raw || raw.includes("SignOutOptions")) return null;
  let pathOnly = raw.split(/[?#]/)[0] ?? "";
  if (/^https?:\/\//i.test(pathOnly)) {
    try {
      const u = new URL(pathOnly);
      if (u.hostname !== "gemini.google.com") return null;
      pathOnly = u.pathname;
    } catch {
      return null;
    }
  }
  const m = pathOnly.match(/\/(?:app|gem\/[^/]+|chat)\/((?:c_)?[0-9a-f]{8,})(?:\/|$)/i);
  return m ? normalizeConversationId(m[1]) : null;
}

export function readSidebarConversations(
  doc: ParentNode,
  sel: SidebarSelectorSet,
): SidebarConversationSnapshot {
  const sidenav = doc.querySelector(sel.sidenav);
  const rows = [...doc.querySelectorAll<HTMLElement>(sel.conversationRow)];
  const byId = new Map<string, string>();
  for (const row of rows) {
    const link = row.querySelector<HTMLAnchorElement>(sel.conversationLink);
    const id =
      extractConversationIdFromHref(link?.getAttribute("href") ?? link?.href) ??
      normalizeConversationId(
        link?.getAttribute?.("data-conversation-id") ?? row.getAttribute?.("data-conversation-id"),
      );
    if (!id) continue;
    const rawTitle =
      row.querySelector(sel.conversationTitle)?.textContent?.trim() ||
      link?.textContent?.trim() ||
      "";
    byId.set(id, rawTitle);
  }
  return { byId, rowCount: rows.length, hasSidenav: !!sidenav };
}

export function reconcileCachedConversations<T extends { title: string }>(
  items: readonly T[],
  opts: {
    getId: (item: T) => string | null;
    snapshot: SidebarConversationSnapshot;
    seenIds: Set<string>;
    currentConversationId?: string | null;
    fullSidebarThreshold?: number;
  },
): { items: T[]; changed: boolean } {
  const {
    getId,
    snapshot,
    seenIds,
    currentConversationId = null,
    fullSidebarThreshold = FULL_SIDEBAR_THRESHOLD,
  } = opts;

  for (const id of snapshot.byId.keys()) {
    const norm = normalizeConversationId(id) ?? id;
    seenIds.add(norm);
  }

  // Only prune when the sidebar is mounted and either we have the full unpaginated
  // list or the missing id was previously observed in the sidebar this session.
  const canPruneUnseen =
    snapshot.hasSidenav && snapshot.rowCount > 0 && snapshot.rowCount < fullSidebarThreshold;

  let changed = false;
  const out: T[] = [];

  for (const item of items) {
    const id = getId(item);
    if (!id) {
      out.push(item);
      continue;
    }
    const normId = normalizeConversationId(id) ?? id;

    const sidebarTitle = snapshot.byId.get(normId) ?? snapshot.byId.get(id);
    if (sidebarTitle !== undefined) {
      if (sidebarTitle && !BAD_TITLES.test(sidebarTitle) && sidebarTitle !== item.title) {
        out.push({ ...item, title: sidebarTitle });
        changed = true;
      } else {
        out.push(item);
      }
      continue;
    }

    // Missing from sidebar: prune if confirmed removed and not the active open chat.
    const confirmedRemoved =
      snapshot.hasSidenav &&
      !sameConversationId(normId, currentConversationId) &&
      (seenIds.has(normId) || seenIds.has(id) || canPruneUnseen);

    if (confirmedRemoved) {
      seenIds.delete(normId);
      seenIds.delete(id);
      changed = true;
      continue;
    }

    out.push(item);
  }

  return { items: changed ? out : [...items], changed };
}
