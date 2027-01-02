import { normalizeConversationId } from "../gemini/generationState";
import { createMultiTabId } from "../completeToast/multiTabBus";

export const CHAT_STATUS_XTAB_CHANNEL = "ggpp:cls:bus:v1";
export const CHAT_STATUS_XTAB_STORAGE_KEY = "ggpp:cls:xtab:v1";
export const CHAT_STATUS_XTAB_MSG_STORAGE_KEY = "ggpp:cls:bus-msg:v1";

export const LIVE_STATUS_LEASE_MS = 22_000;
export const LIVE_STATUS_HEARTBEAT_MS = 4_000;
export const RESTING_STATUS_TTL_MS = 30 * 60_000;
export const FOREGROUND_AUTHORITY_SHIELD_MS = 4_500;
export const ACTION_TRANSITION_SHIELD_MS = 12_000;
export const BOOT_RESTING_OVERRIDE_MAX_AGE_MS = 15_000;
const MAX_STORED_CONVERSATIONS = 48;
const MAX_SEEN_MSG_IDS = 160;
const MAX_FUTURE_SKEW_MS = 60_000;

export type ResolvedConvStatus = "live" | "flag" | "error" | "done" | "idle";
export type CrossTabAuthority = "foreground" | "away-owner" | "relay";

export interface CrossTabConvStatusRecord {
  convId: string;
  state: ResolvedConvStatus;
  unread: boolean;
  authority: CrossTabAuthority;
  awaitingSynthesis?: boolean;
  actionShieldUntil?: number;
  readAt?: number;
  hydratedAtBoot?: boolean;
  sourceTabId: string;
  seq: number;
  updatedAt: number;
  leaseUntil: number;
}

interface CrossTabEnvelope {
  v: 1;
  msgId: string;
  type: "cls:upsert";
  sourceTabId: string;
  records: CrossTabConvStatusRecord[];
}

function authorityRank(a: CrossTabAuthority): number {
  if (a === "foreground") return 3;
  if (a === "away-owner") return 2;
  return 1;
}

function isValidResolvedStatus(v: unknown): v is ResolvedConvStatus {
  return v === "live" || v === "flag" || v === "error" || v === "done" || v === "idle";
}

function isValidAuthority(v: unknown): v is CrossTabAuthority {
  return v === "foreground" || v === "away-owner" || v === "relay";
}

function resolveLocalStorage(): Storage | null {
  try {
    const st = typeof window !== "undefined" ? window.localStorage : typeof localStorage !== "undefined" ? localStorage : null;
    if (!st || typeof st.getItem !== "function" || typeof st.setItem !== "function") return null;
    return st;
  } catch {
    return null;
  }
}

function resolveBroadcastChannelCtor(): (new (name: string) => BroadcastChannel) | null {
  try {
    const winCtor =
      typeof window !== "undefined"
        ? (window as unknown as { BroadcastChannel?: new (name: string) => BroadcastChannel }).BroadcastChannel
        : undefined;
    if (typeof winCtor === "function") return winCtor;
    const hasHttpLocation =
      typeof location !== "undefined" && typeof location?.href === "string" && /^https?:/i.test(location.href);
    if (hasHttpLocation && typeof BroadcastChannel === "function") {
      return BroadcastChannel;
    }
    return null;
  } catch {
    return null;
  }
}

export function sanitizeCrossTabRecord(raw: unknown, nowMs = Date.now()): CrossTabConvStatusRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<CrossTabConvStatusRecord>;
  const convId = normalizeConversationId(typeof r.convId === "string" ? r.convId : null);
  if (!convId || convId === "home") return null;
  if (!isValidResolvedStatus(r.state) || !isValidAuthority(r.authority)) return null;
  if (typeof r.sourceTabId !== "string" || !r.sourceTabId) return null;
  if (typeof r.seq !== "number" || !Number.isFinite(r.seq)) return null;
  if (typeof r.updatedAt !== "number" || !Number.isFinite(r.updatedAt) || r.updatedAt > nowMs + MAX_FUTURE_SKEW_MS) {
    return null;
  }
  if (typeof r.leaseUntil !== "number" || !Number.isFinite(r.leaseUntil) || r.leaseUntil <= nowMs) {
    return null;
  }
  const actionShieldUntil =
    typeof r.actionShieldUntil === "number" && Number.isFinite(r.actionShieldUntil) && r.actionShieldUntil > 0
      ? Math.min(r.actionShieldUntil, nowMs + MAX_FUTURE_SKEW_MS)
      : undefined;
  const readAt =
    typeof r.readAt === "number" && Number.isFinite(r.readAt) && r.readAt > 0
      ? Math.min(r.readAt, nowMs + MAX_FUTURE_SKEW_MS)
      : undefined;
  return {
    convId,
    state: r.state,
    unread: Boolean(r.unread),
    authority: r.authority,
    ...(r.awaitingSynthesis === true ? { awaitingSynthesis: true } : {}),
    ...(actionShieldUntil !== undefined ? { actionShieldUntil } : {}),
    ...(readAt !== undefined ? { readAt } : {}),
    sourceTabId: r.sourceTabId,
    seq: r.seq,
    updatedAt: r.updatedAt,
    leaseUntil: r.leaseUntil,
  };
}

function stripTransientFieldsForWire(rec: CrossTabConvStatusRecord): CrossTabConvStatusRecord {
  if (!rec.hydratedAtBoot) return rec;
  const { hydratedAtBoot: _omit, ...rest } = rec;
  return rest;
}

export function shouldAcceptCrossTabRecord(
  prev: CrossTabConvStatusRecord | undefined,
  next: CrossTabConvStatusRecord,
  nowMs = Date.now(),
): boolean {
  if (next.leaseUntil <= nowMs || next.updatedAt > nowMs + MAX_FUTURE_SKEW_MS) return false;
  if (!prev || prev.leaseUntil <= nowMs) return true;

  // Never let an older or equal `done` (`unread: true`) record resurrect a chat already read at `prev.readAt`.
  if (
    next.state === "done" &&
    next.unread &&
    typeof prev.readAt === "number" &&
    prev.readAt > 0 &&
    next.updatedAt <= prev.readAt + 250
  ) {
    return false;
  }

  if (prev.sourceTabId === next.sourceTabId) {
    if (next.seq !== prev.seq) return next.seq > prev.seq;
    return next.updatedAt >= prev.updatedAt;
  }

  const prevRank = authorityRank(prev.authority);
  const nextRank = authorityRank(next.authority);

  // Explicit user-action transition shield (`flag` -> `live`, `done` -> `idle`, send/click) blocks lagging passive Relay polls.
  const prevShieldUntil = Math.max(
    prev.actionShieldUntil ?? 0,
    prev.updatedAt + FOREGROUND_AUTHORITY_SHIELD_MS,
  );
  if (prevRank > nextRank && next.authority === "relay" && next.updatedAt < prevShieldUntil) {
    return false;
  }

  // An active higher-authority tab asserting a state beats an older or near-simultaneous lower-authority claim.
  if (nextRank > prevRank && prev.updatedAt - next.updatedAt < FOREGROUND_AUTHORITY_SHIELD_MS) {
    return true;
  }

  if (Math.abs(next.updatedAt - prev.updatedAt) <= 350 && nextRank !== prevRank) {
    return nextRank > prevRank;
  }

  return next.updatedAt >= prev.updatedAt;
}

/**
 * Prevents stale resting records (`idle` / `done` / `flag` / `error`) left in `localStorage`
 * from minutes earlier from clobbering a brand-new server Relay snapshot on fresh page load/reload,
 * while still honoring active `live` leases, active `actionShieldUntil` windows, and all live
 * post-boot `BroadcastChannel` / `storage` updates.
 */
export function isCrossTabRecordEligibleAgainstServer(
  rec: CrossTabConvStatusRecord | null | undefined,
  opts: {
    hasPrevServerSample: boolean;
    tabBootAt: number;
    nowMs?: number;
  },
): boolean {
  if (!rec) return false;
  const nowMs = opts.nowMs ?? Date.now();
  if (rec.leaseUntil <= nowMs) return false;
  if (rec.state === "live") return true;
  if (opts.hasPrevServerSample) return true;
  if (!rec.hydratedAtBoot && rec.updatedAt >= opts.tabBootAt - 500) return true;
  if ((rec.actionShieldUntil ?? 0) > nowMs) return true;
  return opts.tabBootAt - rec.updatedAt <= BOOT_RESTING_OVERRIDE_MAX_AGE_MS;
}

export interface CrossTabChatStatusBus {
  readonly tabId: string;
  readonly bootedAt: number;
  get(convId: string | null | undefined, nowMs?: number): CrossTabConvStatusRecord | null;
  getAll(nowMs?: number): CrossTabConvStatusRecord[];
  publish(input: {
    convId: string | null | undefined;
    state: ResolvedConvStatus;
    unread?: boolean;
    authority: CrossTabAuthority;
    awaitingSynthesis?: boolean;
    actionTransition?: boolean;
    markRead?: boolean;
    force?: boolean;
    nowMs?: number;
  }): CrossTabConvStatusRecord | null;
  heartbeatLive(
    items: Array<{ convId: string; authority: CrossTabAuthority; awaitingSynthesis?: boolean }>,
    nowMs?: number,
  ): CrossTabConvStatusRecord[];
  pruneExpired(nowMs?: number): string[];
  close(): void;
}

const activeBusInstances = new Set<CrossTabChatStatusBus>();
const localOwnerBusInstances = new Set<CrossTabChatStatusBus>();

/**
 * Fast O(1) in-memory lookup of cross-tab conversation status for sibling plugins
 * (`gemini`, `responseNotification`, `completeToast`) without per-call `localStorage` parsing.
 */
export function readCrossTabConvStatusSnapshot(
  convId: string | null | undefined,
  nowMs = Date.now(),
  opts?: { excludeOwnTab?: boolean; excludeHydratedBoot?: boolean; excludeTabId?: string },
): CrossTabConvStatusRecord | null {
  const norm = normalizeConversationId(convId);
  if (!norm || norm === "home") return null;
  const excludeOwnTab = opts?.excludeOwnTab === true;
  const excludeHydratedBoot = opts?.excludeHydratedBoot === true;
  const ownTabIds = excludeOwnTab || opts?.excludeTabId ? new Set<string>() : null;
  if (ownTabIds) {
    if (excludeOwnTab) {
      for (const bus of localOwnerBusInstances) ownTabIds.add(bus.tabId);
    }
    if (opts?.excludeTabId) ownTabIds.add(opts.excludeTabId);
  }
  for (const bus of activeBusInstances) {
    const hit = bus.get(norm, nowMs);
    if (!hit) continue;
    if (ownTabIds && ownTabIds.has(hit.sourceTabId)) continue;
    if (excludeHydratedBoot && hit.hydratedAtBoot) continue;
    return hit;
  }
  if (excludeHydratedBoot && activeBusInstances.size > 0) return null;
  const st = resolveLocalStorage();
  if (!st) return null;
  try {
    const raw = st.getItem(CHAT_STATUS_XTAB_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    let best: CrossTabConvStatusRecord | undefined;
    for (const item of parsed) {
      const clean = sanitizeCrossTabRecord(item, nowMs);
      if (!clean || clean.convId !== norm) continue;
      if (ownTabIds && ownTabIds.has(clean.sourceTabId)) continue;
      if (shouldAcceptCrossTabRecord(best, clean, nowMs)) {
        best = clean;
      }
    }
    return best ?? null;
  } catch {
    return null;
  }
}

export function createCrossTabChatStatusBus(opts: {
  tabId?: string;
  bootedAt?: number;
  channelName?: string;
  isLocalTabOwner?: boolean;
  signal?: { aborted?: boolean; addEventListener?: (type: string, fn: () => void, opts?: any) => void };
  onRemoteUpdate?: (records: CrossTabConvStatusRecord[]) => void;
  onLeaseExpired?: (expiredRecords: CrossTabConvStatusRecord[]) => void;
}): CrossTabChatStatusBus {
  const tabId = opts.tabId ?? createMultiTabId();
  const bootedAt = opts.bootedAt ?? Date.now();
  const channelName = opts.channelName ?? CHAT_STATUS_XTAB_CHANNEL;
  const records = new Map<string, CrossTabConvStatusRecord>();
  const seenMsgIds = new Set<string>();
  let bc: BroadcastChannel | null = null;
  let closed = false;
  let seq = 0;

  const mergeReadWatermark = (
    prev: CrossTabConvStatusRecord | undefined,
    next: CrossTabConvStatusRecord,
  ): CrossTabConvStatusRecord => {
    const prevReadAt = prev?.readAt ?? 0;
    const nextReadAt = next.readAt ?? 0;
    const maxReadAt = Math.max(prevReadAt, nextReadAt);
    if (maxReadAt > 0 && maxReadAt !== next.readAt) {
      return { ...next, readAt: maxReadAt };
    }
    return next;
  };

  const rememberMsgId = (id: string): boolean => {
    if (seenMsgIds.has(id)) return false;
    if (seenMsgIds.size >= MAX_SEEN_MSG_IDS) {
      const oldest = seenMsgIds.values().next().value;
      if (oldest !== undefined) seenMsgIds.delete(oldest);
    }
    seenMsgIds.add(id);
    return true;
  };

  const readStoredSnapshot = (nowMs = Date.now()): CrossTabConvStatusRecord[] => {
    const st = resolveLocalStorage();
    if (!st) return [];
    try {
      const raw = st.getItem(CHAT_STATUS_XTAB_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const out: CrossTabConvStatusRecord[] = [];
      for (const item of parsed) {
        const clean = sanitizeCrossTabRecord(item, nowMs);
        if (clean) out.push(clean);
      }
      return out;
    } catch {
      return [];
    }
  };

  const persistSnapshot = (upserts: CrossTabConvStatusRecord[], nowMs = Date.now()) => {
    const st = resolveLocalStorage();
    if (!st) return;
    try {
      const merged = new Map<string, CrossTabConvStatusRecord>();
      for (const item of readStoredSnapshot(nowMs)) {
        merged.set(item.convId, item);
      }
      for (const [k, v] of records) {
        if (v.leaseUntil <= nowMs) continue;
        const cur = merged.get(k);
        const cleanV = stripTransientFieldsForWire(v);
        if (shouldAcceptCrossTabRecord(cur, cleanV, nowMs)) {
          merged.set(k, mergeReadWatermark(cur, cleanV));
        } else if (cur && shouldAcceptCrossTabRecord(cleanV, cur, nowMs)) {
          records.set(k, mergeReadWatermark(v, cur));
        }
      }
      for (const up of upserts) {
        if (up.leaseUntil <= nowMs) continue;
        const cur = merged.get(up.convId);
        const cleanUp = stripTransientFieldsForWire(up);
        if (shouldAcceptCrossTabRecord(cur, cleanUp, nowMs)) {
          merged.set(up.convId, mergeReadWatermark(cur, cleanUp));
        }
      }
      const sorted = [...merged.values()]
        .filter((r) => r.leaseUntil > nowMs)
        .sort((a, b) => a.updatedAt - b.updatedAt)
        .slice(-MAX_STORED_CONVERSATIONS);
      if (sorted.length === 0) {
        st.removeItem(CHAT_STATUS_XTAB_STORAGE_KEY);
      } else {
        st.setItem(CHAT_STATUS_XTAB_STORAGE_KEY, JSON.stringify(sorted));
      }
    } catch {
      /* ignore storage quota / privacy mode errors */
    }
  };

  const ingestRemoteRecords = (incomingList: unknown[], nowMs = Date.now()) => {
    if (closed || opts.signal?.aborted) return;
    const accepted: CrossTabConvStatusRecord[] = [];
    for (const rawItem of incomingList) {
      const next = sanitizeCrossTabRecord(rawItem, nowMs);
      if (!next || next.sourceTabId === tabId) continue;
      const prev = records.get(next.convId);
      if (shouldAcceptCrossTabRecord(prev, next, nowMs)) {
        const merged = mergeReadWatermark(prev, next);
        records.set(next.convId, merged);
        accepted.push(merged);
      }
    }
    if (accepted.length > 0) {
      try {
        opts.onRemoteUpdate?.(accepted);
      } catch {
        /* isolate listener failures */
      }
    }
  };

  const handleRawEnvelope = (raw: unknown) => {
    if (closed || opts.signal?.aborted) return;
    let parsed: CrossTabEnvelope | null = null;
    try {
      if (typeof raw === "string") {
        parsed = JSON.parse(raw) as CrossTabEnvelope;
      } else if (raw && typeof raw === "object") {
        parsed = raw as CrossTabEnvelope;
      }
    } catch {
      return;
    }
    if (
      !parsed ||
      parsed.v !== 1 ||
      parsed.type !== "cls:upsert" ||
      typeof parsed.msgId !== "string" ||
      typeof parsed.sourceTabId !== "string" ||
      parsed.sourceTabId === tabId ||
      !Array.isArray(parsed.records)
    ) {
      return;
    }
    if (!rememberMsgId(parsed.msgId)) return;
    ingestRemoteRecords(parsed.records);
  };

  const openBc = () => {
    if (closed || opts.signal?.aborted || bc) return;
    const Ctor = resolveBroadcastChannelCtor();
    if (!Ctor) return;
    try {
      const ch = new Ctor(channelName);
      (ch as unknown as { unref?: () => void }).unref?.();
      ch.onmessage = (ev: MessageEvent) => handleRawEnvelope(ev?.data);
      bc = ch;
    } catch {
      bc = null;
    }
  };

  const closeBc = () => {
    if (!bc) return;
    try {
      bc.onmessage = null;
      bc.close();
    } catch {
      /* ignore */
    }
    bc = null;
  };

  // Hydrate initial cross-tab state snapshot on startup, tagging pre-boot entries for boot-freshness checks.
  for (const item of readStoredSnapshot(bootedAt)) {
    const prev = records.get(item.convId);
    if (shouldAcceptCrossTabRecord(prev, item, bootedAt)) {
      records.set(item.convId, mergeReadWatermark(prev, { ...item, hydratedAtBoot: true }));
    }
  }

  openBc();

  const onStorage = (ev: StorageEvent) => {
    if (closed || opts.signal?.aborted) return;
    if (ev?.key === CHAT_STATUS_XTAB_MSG_STORAGE_KEY && ev.newValue) {
      handleRawEnvelope(ev.newValue);
      return;
    }
    if (ev?.key === CHAT_STATUS_XTAB_STORAGE_KEY && ev.newValue) {
      try {
        const parsed = JSON.parse(ev.newValue);
        if (Array.isArray(parsed)) ingestRemoteRecords(parsed);
      } catch {
        /* ignore malformed JSON */
      }
    }
  };

  const onPageHide = () => closeBc();
  const onPageShow = (ev: PageTransitionEvent) => {
    if (closed || opts.signal?.aborted) return;
    if (ev?.persisted || !bc) openBc();
    ingestRemoteRecords(readStoredSnapshot());
  };

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    try {
      window.addEventListener("storage", onStorage);
      window.addEventListener("pagehide", onPageHide);
      window.addEventListener("pageshow", onPageShow as EventListener);
    } catch {
      /* ignore mock window errors */
    }
  }

  const sendRecords = (batch: CrossTabConvStatusRecord[], nowMs: number) => {
    if (batch.length === 0 || closed || opts.signal?.aborted) return;
    const wireBatch = batch.map(stripTransientFieldsForWire);
    persistSnapshot(wireBatch, nowMs);
    const env: CrossTabEnvelope = {
      v: 1,
      msgId: `${tabId}:${++seq}:${nowMs.toString(36)}`,
      type: "cls:upsert",
      sourceTabId: tabId,
      records: wireBatch,
    };
    rememberMsgId(env.msgId);
    let serialized = "";
    try {
      serialized = JSON.stringify(env);
    } catch {
      return;
    }
    let sentOverBc = false;
    if (!bc) openBc();
    if (bc) {
      try {
        bc.postMessage(serialized);
        sentOverBc = true;
      } catch {
        closeBc();
      }
    }
    const st = resolveLocalStorage();
    if (st && (!sentOverBc || typeof window !== "undefined")) {
      try {
        st.setItem(CHAT_STATUS_XTAB_MSG_STORAGE_KEY, serialized);
      } catch {
        /* ignore */
      }
    }
  };

  let busInstance: CrossTabChatStatusBus | null = null;
  const close = () => {
    if (closed) return;
    closed = true;
    if (busInstance) {
      activeBusInstances.delete(busInstance);
      localOwnerBusInstances.delete(busInstance);
    }
    closeBc();
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      try {
        window.removeEventListener("storage", onStorage);
        window.removeEventListener("pagehide", onPageHide);
        window.removeEventListener("pageshow", onPageShow as EventListener);
      } catch {
        /* ignore */
      }
    }
    seenMsgIds.clear();
  };

  if (typeof opts.signal?.addEventListener === "function") {
    try {
      opts.signal.addEventListener("abort", close, { once: true });
    } catch {
      /* ignore */
    }
  }

  busInstance = {
    tabId,
    bootedAt,
    get(convId, nowMs = Date.now()) {
      const k = normalizeConversationId(convId);
      if (!k || k === "home") return null;
      const rec = records.get(k);
      if (!rec) return null;
      if (rec.leaseUntil <= nowMs) {
        records.delete(k);
        try {
          opts.onLeaseExpired?.([rec]);
        } catch {
          /* ignore */
        }
        return null;
      }
      return rec;
    },
    getAll(nowMs = Date.now()) {
      const out: CrossTabConvStatusRecord[] = [];
      const expired: CrossTabConvStatusRecord[] = [];
      for (const [k, rec] of records) {
        if (rec.leaseUntil <= nowMs) {
          records.delete(k);
          expired.push(rec);
        } else {
          out.push(rec);
        }
      }
      if (expired.length > 0) {
        try {
          opts.onLeaseExpired?.(expired);
        } catch {
          /* ignore */
        }
      }
      return out;
    },
    publish(input) {
      if (closed || opts.signal?.aborted) return null;
      const convId = normalizeConversationId(input.convId);
      if (!convId || convId === "home") return null;
      const nowMs = input.nowMs ?? Date.now();
      const unread = input.unread ?? input.state === "done";
      const awaitingSynthesis = input.state === "live" && input.awaitingSynthesis === true;
      const prev = records.get(convId);
      const isActionTransition =
        input.actionTransition === true ||
        (input.authority === "foreground" &&
          ((prev && prev.state === "flag" && input.state === "live") ||
            (prev && prev.state === "done" && input.state === "idle" && !unread)));
      if (
        !input.force &&
        !isActionTransition &&
        prev &&
        prev.leaseUntil > nowMs &&
        prev.state === input.state &&
        prev.unread === unread &&
        Boolean(prev.awaitingSynthesis) === awaitingSynthesis &&
        (prev.sourceTabId === tabId || authorityRank(prev.authority) >= authorityRank(input.authority))
      ) {
        if (input.state !== "live" || prev.sourceTabId !== tabId || nowMs - prev.updatedAt < LIVE_STATUS_HEARTBEAT_MS - 250) {
          return prev;
        }
      }
      const nextActionShieldUntil = isActionTransition
        ? nowMs + ACTION_TRANSITION_SHIELD_MS
        : prev && (prev.actionShieldUntil ?? 0) > nowMs && prev.state === input.state
          ? prev.actionShieldUntil
          : undefined;
      const nextReadAt =
        input.markRead || (input.state === "idle" && !unread && input.authority === "foreground")
          ? Math.max(nowMs, prev?.readAt ?? 0)
          : prev?.readAt;
      const next: CrossTabConvStatusRecord = {
        convId,
        state: input.state,
        unread,
        authority: input.authority,
        ...(awaitingSynthesis ? { awaitingSynthesis: true } : {}),
        ...(nextActionShieldUntil !== undefined ? { actionShieldUntil: nextActionShieldUntil } : {}),
        ...(nextReadAt !== undefined && nextReadAt > 0 ? { readAt: nextReadAt } : {}),
        sourceTabId: tabId,
        seq: ++seq,
        updatedAt: nowMs,
        leaseUntil: nowMs + (input.state === "live" ? LIVE_STATUS_LEASE_MS : RESTING_STATUS_TTL_MS),
      };
      if (prev && prev.leaseUntil > nowMs && !shouldAcceptCrossTabRecord(prev, next, nowMs)) {
        return prev;
      }
      const merged = mergeReadWatermark(prev, next);
      records.set(convId, merged);
      sendRecords([merged], nowMs);
      return merged;
    },
    heartbeatLive(items, nowMs = Date.now()) {
      if (closed || opts.signal?.aborted || items.length === 0) return [];
      const renewed: CrossTabConvStatusRecord[] = [];
      for (const item of items) {
        const convId = normalizeConversationId(item.convId);
        if (!convId || convId === "home") continue;
        const prev = records.get(convId);
        const awaitingSynthesis = item.awaitingSynthesis === true;
        if (
          prev &&
          prev.sourceTabId === tabId &&
          prev.state === "live" &&
          Boolean(prev.awaitingSynthesis) === awaitingSynthesis &&
          prev.leaseUntil > nowMs &&
          nowMs - prev.updatedAt < LIVE_STATUS_HEARTBEAT_MS - 250
        ) {
          continue;
        }
        const next: CrossTabConvStatusRecord = {
          convId,
          state: "live",
          unread: false,
          authority: item.authority,
          ...(awaitingSynthesis ? { awaitingSynthesis: true } : {}),
          ...(prev && (prev.actionShieldUntil ?? 0) > nowMs ? { actionShieldUntil: prev.actionShieldUntil } : {}),
          ...(prev?.readAt ? { readAt: prev.readAt } : {}),
          sourceTabId: tabId,
          seq: ++seq,
          updatedAt: nowMs,
          leaseUntil: nowMs + LIVE_STATUS_LEASE_MS,
        };
        if (prev && prev.leaseUntil > nowMs && !shouldAcceptCrossTabRecord(prev, next, nowMs)) {
          continue;
        }
        const merged = mergeReadWatermark(prev, next);
        records.set(convId, merged);
        renewed.push(merged);
      }
      if (renewed.length > 0) {
        sendRecords(renewed, nowMs);
      }
      return renewed;
    },
    pruneExpired(nowMs = Date.now()) {
      const expired: CrossTabConvStatusRecord[] = [];
      for (const [k, rec] of records) {
        if (rec.leaseUntil <= nowMs) {
          records.delete(k);
          expired.push(rec);
        }
      }
      if (expired.length > 0) {
        try {
          opts.onLeaseExpired?.(expired);
        } catch {
          /* ignore */
        }
      }
      return expired.map((e) => e.convId);
    },
    close,
  };
  activeBusInstances.add(busInstance);
  if (opts.isLocalTabOwner) {
    localOwnerBusInstances.add(busInstance);
  }
  return busInstance;
}
