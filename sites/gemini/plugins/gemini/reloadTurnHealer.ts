import {
  normalizeConversationId,
  readRelayConversationTurnsWindow,
  triggerIslandRefreshTurns,
  type RelayTurnWindowEntry,
} from "./generationState";

export const RECENT_SENDS_STORAGE_KEY = "ggpp:recent-sends:v1";
export const PENDING_REWRITE_DRAFT_KEY = "ggpp:pending-rewrite-draft:v1";
export const RECENT_SEND_TTL_MS = 120_000;
export const NEW_CHAT_PROMOTE_TTL_MS = 30_000;
export const PENDING_REWRITE_DRAFT_TTL_MS = 90_000;
export const RELOAD_HEAL_RETRY_DELAYS_MS = [450, 1500, 3000, 5500, 9000] as const;
const MAX_BREADCRUMBS = 12;
const DEDUP_WINDOW_MS = 1_200;

export interface RecentSendBreadcrumb {
  id: string;
  convId: string;
  sentAt: number;
  promptNorm: string;
  promptCore: string;
  prevTopRequestId: string | null;
  prevUserCount: number;
}

export interface PendingRewriteDraftRecord {
  convKey: string;
  rawDraft: string;
  savedAt: number;
}

export function normalizeSendPromptText(raw: string | null | undefined): string {
  return String(raw ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .trim()
    .slice(0, 240);
}

/**
 * Strips leading `@Connector` mention tokens / lines injected by AutoConnectors so a raw user
 * prompt like `"继续"` matches the server-persisted `"@Mini Rdc @Webcodex\n继续"` payload reliably.
 */
export function extractPromptCoreText(raw: string | null | undefined): string {
  const norm = normalizeSendPromptText(raw);
  if (!norm) return "";
  const lines = norm.split("\n");
  let idx = 0;
  while (idx < lines.length) {
    const line = lines[idx].trim();
    if (!line) {
      idx++;
      continue;
    }
    if (/^(?:@[A-Za-z0-9_()[\].+\-\u4e00-\u9fff]+(?:\s+[A-Za-z0-9_()[\].+\-\u4e00-\u9fff]+){0,3}\s*)+$/.test(line) && idx < lines.length - 1) {
      idx++;
      continue;
    }
    break;
  }
  const rest = lines.slice(idx).join("\n").trim();
  const inlineStripped = rest.replace(/^(?:@\S+\s+)+/, "").trim();
  return (inlineStripped || rest || norm).slice(0, 240);
}

function cleanTurnRequestId(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim().replace(/^(?:req_|rc_|r_)/i, "");
  return t || null;
}

function resolveSessionStorage(override?: Storage | null): Storage | null {
  if (override !== undefined) return override;
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch {
    return null;
  }
}

export function readRecentSendBreadcrumbs(
  nowMs = Date.now(),
  storage?: Storage | null,
): RecentSendBreadcrumb[] {
  const st = resolveSessionStorage(storage);
  if (!st) return [];
  try {
    const raw = st.getItem(RECENT_SENDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (it): it is RecentSendBreadcrumb =>
        Boolean(
          it &&
            typeof it === "object" &&
            typeof it.id === "string" &&
            typeof it.convId === "string" &&
            typeof it.sentAt === "number" &&
            Number.isFinite(it.sentAt) &&
            nowMs - it.sentAt >= -5_000 &&
            nowMs - it.sentAt <= RECENT_SEND_TTL_MS &&
            typeof it.promptNorm === "string" &&
            typeof it.promptCore === "string" &&
            (it.prevTopRequestId === null || typeof it.prevTopRequestId === "string") &&
            typeof it.prevUserCount === "number",
        ),
    );
  } catch {
    return [];
  }
}

function writeRecentSendBreadcrumbs(list: RecentSendBreadcrumb[], storage?: Storage | null): void {
  const st = resolveSessionStorage(storage);
  if (!st) return;
  try {
    if (list.length === 0) {
      st.removeItem(RECENT_SENDS_STORAGE_KEY);
    } else {
      st.setItem(RECENT_SENDS_STORAGE_KEY, JSON.stringify(list.slice(-MAX_BREADCRUMBS)));
    }
  } catch {
    /* ignore storage quota / privacy errors */
  }
}

function canonicalConvKey(convId: string | null | undefined): string {
  if (!convId || convId === "new" || convId === "__new_chat__") return "__new_chat__";
  return normalizeConversationId(convId) ?? convId.trim();
}

export function recordRecentSendBreadcrumb(opts: {
  convId: string | null | undefined;
  promptText: string | null | undefined;
  rawText?: string | null;
  prevTopRequestId: string | null;
  prevUserCount: number;
  nowMs?: number;
  storage?: Storage | null;
}): RecentSendBreadcrumb {
  const nowMs = opts.nowMs ?? Date.now();
  const convKey = canonicalConvKey(opts.convId);
  const promptNorm = normalizeSendPromptText(opts.promptText);
  const rawCore = opts.rawText ? extractPromptCoreText(opts.rawText) : "";
  const promptCore = rawCore || extractPromptCoreText(opts.promptText);
  const existing = readRecentSendBreadcrumbs(nowMs, opts.storage);

  for (let i = existing.length - 1; i >= 0; i--) {
    const prev = existing[i];
    if (
      prev.convId === convKey &&
      Math.abs(nowMs - prev.sentAt) <= DEDUP_WINDOW_MS &&
      (prev.promptCore === promptCore || prev.promptNorm === promptNorm || !prev.promptNorm || !promptNorm)
    ) {
      const merged: RecentSendBreadcrumb = {
        ...prev,
        sentAt: nowMs,
        promptNorm: promptNorm.length >= prev.promptNorm.length ? promptNorm : prev.promptNorm,
        promptCore: promptCore || prev.promptCore,
      };
      existing[i] = merged;
      writeRecentSendBreadcrumbs(existing, opts.storage);
      return merged;
    }
  }

  const created: RecentSendBreadcrumb = {
    id: `rs_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    convId: convKey,
    sentAt: nowMs,
    promptNorm,
    promptCore,
    prevTopRequestId: opts.prevTopRequestId,
    prevUserCount: Math.max(0, Math.floor(opts.prevUserCount || 0)),
  };
  existing.push(created);
  writeRecentSendBreadcrumbs(existing, opts.storage);
  return created;
}

export function promoteRecentSendBreadcrumbs(
  realConvId: string | null | undefined,
  nowMs = Date.now(),
  storage?: Storage | null,
): boolean {
  const normId = normalizeConversationId(realConvId);
  if (!normId) return false;
  const list = readRecentSendBreadcrumbs(nowMs, storage);
  let changed = false;
  for (const item of list) {
    if (item.convId === "__new_chat__" && nowMs - item.sentAt <= NEW_CHAT_PROMOTE_TTL_MS) {
      item.convId = normId;
      changed = true;
    }
  }
  if (changed) writeRecentSendBreadcrumbs(list, storage);
  return changed;
}

export function removeRecentSendBreadcrumbsById(
  idsToRemove: Iterable<string>,
  nowMs = Date.now(),
  storage?: Storage | null,
): void {
  const drop = new Set(idsToRemove);
  if (drop.size === 0) return;
  const next = readRecentSendBreadcrumbs(nowMs, storage).filter((it) => !drop.has(it.id));
  writeRecentSendBreadcrumbs(next, storage);
}

function promptMatchesTurnText(entry: RecentSendBreadcrumb, candidateRaw: string): boolean {
  const candNorm = normalizeSendPromptText(candidateRaw);
  if (!entry.promptNorm && !entry.promptCore) {
    // Attachment-only prompt with empty text
    return true;
  }
  if (!candNorm) return false;
  if (entry.promptNorm && (candNorm === entry.promptNorm || candNorm.includes(entry.promptNorm))) {
    return true;
  }
  const candCore = extractPromptCoreText(candidateRaw);
  if (entry.promptCore && (candCore === entry.promptCore || candNorm.endsWith(entry.promptCore))) {
    return true;
  }
  return false;
}

export function isBreadcrumbTurnPresent(
  entry: RecentSendBreadcrumb,
  relayTurns: readonly RelayTurnWindowEntry[],
  domUserTexts: readonly string[],
): boolean {
  if (relayTurns.length > 0) {
    const prevClean = cleanTurnRequestId(entry.prevTopRequestId);
    if (prevClean) {
      const anchorIdx = relayTurns.findIndex((t) => cleanTurnRequestId(t.requestId) === prevClean);
      // If Relay's newest persisted edge is STILL the pre-send top turn, the newly sent turn is absent!
      if (anchorIdx === 0) return false;
      const newerSlice = anchorIdx > 0 ? relayTurns.slice(0, anchorIdx) : relayTurns;
      for (const t of newerSlice) {
        if (typeof t.timestampMs === "number" && t.timestampMs >= entry.sentAt - 5_000) {
          return true;
        }
        if (!t.isRequestHidden && promptMatchesTurnText(entry, t.queryText)) {
          return true;
        }
      }
      return false;
    }

    const visibleRelayUsers = relayTurns.filter((t) => !t.isRequestHidden);
    for (const t of relayTurns) {
      if (typeof t.timestampMs === "number" && t.timestampMs >= entry.sentAt - 5_000) {
        return true;
      }
    }
    if (visibleRelayUsers.length > entry.prevUserCount && visibleRelayUsers.length > 0) {
      if (promptMatchesTurnText(entry, visibleRelayUsers[0].queryText)) return true;
    }
    return false;
  }

  // Fallback when Relay Store has not yet hydrated or on classic non-Relay views
  if (domUserTexts.length > entry.prevUserCount && domUserTexts.length > 0) {
    const tailText = domUserTexts[domUserTexts.length - 1] ?? "";
    if (promptMatchesTurnText(entry, tailText)) return true;
  }
  return false;
}

export interface PreSendRewriteGuardHandle {
  markDispatched(expandedPrompt?: string, dispatchedRawText?: string): void;
  release(): void;
}

export function beginPreSendRewriteGuard(opts: {
  convKey: string | null | undefined;
  rawDraft: string;
  prevTopRequestId: string | null;
  prevUserCount: number;
  win?: Pick<Window, "addEventListener" | "removeEventListener"> | null;
  storage?: Storage | null;
  nowMs?: number;
}): PreSendRewriteGuardHandle {
  const convKey = canonicalConvKey(opts.convKey);
  const rawDraft = String(opts.rawDraft ?? "");
  const st = resolveSessionStorage(opts.storage);
  const win =
    opts.win !== undefined
      ? opts.win
      : typeof window !== "undefined"
        ? window
        : null;

  let active = true;
  let dispatched = false;

  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (!active || dispatched) return;
    e.preventDefault();
    e.returnValue = "";
  };

  if (win && typeof win.addEventListener === "function") {
    try {
      win.addEventListener("beforeunload", onBeforeUnload);
    } catch {
      /* ignore */
    }
  }

  if (st && rawDraft.trim().length > 0) {
    try {
      const rec: PendingRewriteDraftRecord = {
        convKey,
        rawDraft: rawDraft.slice(0, 20_000),
        savedAt: opts.nowMs ?? Date.now(),
      };
      st.setItem(PENDING_REWRITE_DRAFT_KEY, JSON.stringify(rec));
    } catch {
      /* ignore */
    }
  }

  const detachAndClearPendingDraft = () => {
    if (!active) return;
    active = false;
    clearTimeout(safetyTimer);
    if (win && typeof win.removeEventListener === "function") {
      try {
        win.removeEventListener("beforeunload", onBeforeUnload);
      } catch {
        /* ignore */
      }
    }
    if (st) {
      try {
        const curRaw = st.getItem(PENDING_REWRITE_DRAFT_KEY);
        if (curRaw) {
          const cur = JSON.parse(curRaw) as Partial<PendingRewriteDraftRecord>;
          if (cur?.convKey === convKey) st.removeItem(PENDING_REWRITE_DRAFT_KEY);
        }
      } catch {
        try {
          st.removeItem(PENDING_REWRITE_DRAFT_KEY);
        } catch {
          /* ignore */
        }
      }
    }
  };

  const safetyTimer = setTimeout(detachAndClearPendingDraft, 15_000);

  return {
    markDispatched(expandedPrompt?: string, dispatchedRawText?: string) {
      if (dispatched) return;
      dispatched = true;
      detachAndClearPendingDraft();
      const effectiveRaw = dispatchedRawText ?? rawDraft;
      recordRecentSendBreadcrumb({
        convId: convKey,
        promptText: expandedPrompt ?? effectiveRaw,
        rawText: effectiveRaw,
        prevTopRequestId: opts.prevTopRequestId,
        prevUserCount: opts.prevUserCount,
        storage: st,
      });
    },
    release() {
      detachAndClearPendingDraft();
    },
  };
}

export function consumeInterruptedRewriteDraft(
  convKey: string | null | undefined,
  nowMs = Date.now(),
  storage?: Storage | null,
): string | null {
  const st = resolveSessionStorage(storage);
  if (!st) return null;
  const targetKey = canonicalConvKey(convKey);
  try {
    const raw = st.getItem(PENDING_REWRITE_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingRewriteDraftRecord>;
    if (!parsed || typeof parsed.rawDraft !== "string" || typeof parsed.savedAt !== "number") {
      st.removeItem(PENDING_REWRITE_DRAFT_KEY);
      return null;
    }
    if (nowMs - parsed.savedAt > PENDING_REWRITE_DRAFT_TTL_MS) {
      st.removeItem(PENDING_REWRITE_DRAFT_KEY);
      return null;
    }
    if (parsed.convKey !== targetKey) return null;
    st.removeItem(PENDING_REWRITE_DRAFT_KEY);
    return parsed.rawDraft.trim() ? parsed.rawDraft : null;
  } catch {
    return null;
  }
}

export interface ReloadMissingTurnHealerController {
  scheduleForConversation(convId: string | null | undefined): void;
  cancel(): void;
}

export function createReloadMissingTurnHealer(deps: {
  getRoot: () => ParentNode;
  getCurrentConvId: () => string | null;
  isBusyOrRewriting: () => boolean;
  readDomUserTexts: () => string[];
  modelResponseSel?: string;
  retryDelaysMs?: readonly number[];
  refreshTurns?: (
    root: ParentNode,
    convId: string,
    modelResponseSel: string,
    onComplete: () => void,
  ) => boolean;
  readRelayWindow?: (
    root: ParentNode,
    convId: string,
    modelResponseSel: string,
  ) => RelayTurnWindowEntry[];
  storage?: Storage | null;
}): ReloadMissingTurnHealerController {
  const delays = deps.retryDelaysMs ?? RELOAD_HEAL_RETRY_DELAYS_MS;
  const doRefresh = deps.refreshTurns ?? triggerIslandRefreshTurns;
  const doReadRelay = deps.readRelayWindow ?? readRelayConversationTurnsWindow;
  const modelSel = deps.modelResponseSel ?? "model-response";

  let activeEpoch = 0;
  let activeConvNorm: string | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let refreshInFlight = false;

  const cancel = () => {
    activeEpoch++;
    activeConvNorm = null;
    refreshInFlight = false;
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer);
      retryTimer = undefined;
    }
  };

  const evaluateUnresolved = (normConvId: string): RecentSendBreadcrumb[] => {
    const now = Date.now();
    const entries = readRecentSendBreadcrumbs(now, deps.storage).filter(
      (it) => normalizeConversationId(it.convId) === normConvId,
    );
    if (entries.length === 0) return [];

    const relayTurns = doReadRelay(deps.getRoot(), normConvId, modelSel);
    const domUsers = deps.readDomUserTexts();
    const resolvedIds: string[] = [];
    const unresolved: RecentSendBreadcrumb[] = [];

    for (const entry of entries) {
      if (isBreadcrumbTurnPresent(entry, relayTurns, domUsers)) {
        resolvedIds.push(entry.id);
      } else {
        unresolved.push(entry);
      }
    }
    if (resolvedIds.length > 0) {
      removeRecentSendBreadcrumbsById(resolvedIds, now, deps.storage);
    }
    return unresolved;
  };

  const scheduleStep = (normConvId: string, epoch: number, attemptIdx: number) => {
    if (epoch !== activeEpoch || attemptIdx >= delays.length) return;
    if (retryTimer !== undefined) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      if (epoch !== activeEpoch) return;
      const curConv = normalizeConversationId(deps.getCurrentConvId());
      if (curConv !== normConvId) {
        cancel();
        return;
      }
      const unresolved = evaluateUnresolved(normConvId);
      if (unresolved.length === 0) {
        cancel();
        return;
      }
      if (refreshInFlight || deps.isBusyOrRewriting()) {
        scheduleStep(normConvId, epoch, attemptIdx + 1);
        return;
      }
      refreshInFlight = true;
      const triggered = doRefresh(deps.getRoot(), normConvId, modelSel, () => {
        if (epoch !== activeEpoch) return;
        refreshInFlight = false;
        const remaining = evaluateUnresolved(normConvId);
        if (remaining.length === 0) {
          cancel();
          return;
        }
        scheduleStep(normConvId, epoch, attemptIdx + 1);
      });
      if (!triggered) {
        refreshInFlight = false;
        scheduleStep(normConvId, epoch, attemptIdx + 1);
      }
    }, delays[attemptIdx]);
  };

  return {
    scheduleForConversation(convId: string | null | undefined) {
      const normConvId = normalizeConversationId(convId);
      if (!normConvId) {
        cancel();
        return;
      }
      if (activeConvNorm === normConvId && (retryTimer !== undefined || refreshInFlight)) {
        return;
      }
      cancel();
      const unresolved = evaluateUnresolved(normConvId);
      if (unresolved.length === 0) return;
      activeConvNorm = normConvId;
      const myEpoch = ++activeEpoch;
      scheduleStep(normConvId, myEpoch, 0);
    },
    cancel,
  };
}
