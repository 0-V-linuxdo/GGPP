/**
 * Multi-layer durable persistence, cross-tab tombstone reconciliation, compact attachment backup,
 * and signal-grounded cold-boot auto-drain protection for `BetterQueue`.
 *
 * Storage tiers:
 * - L1 (`ctx.data.global` / Violentmonkey `GM_getValue` + `GM_setValue`): Extension-owned durable anchor.
 *   Survives browser restarts even under `Clear-Site-Data`, site-data-on-exit policies, origin eviction,
 *   or transient multi-tab IndexedDB `onblocked` startup contention.
 * - L2 (`localStorage["UserscriptPP:ggpp:betterQueue:envelope_v2"]`): Synchronous Frame-0 mirror so
 *   `BetterQueue` hydrates in `0ms` before any `await` and flushes synchronously on `visibilitychange` / `pagehide`.
 * - L3 (`ctx.data` / `UserscriptPP:ggpp:data` IndexedDB): Large-quota origin mirror + legacy v1 key bridge.
 */

import { normalizeConversationId } from "../gemini/generationState";
import {
  MAX_AGE,
  prune,
  pruneQueueLoops,
  type Item,
  type QueueLoops,
  type Queues,
} from "./store";

export const QUEUE_ENVELOPE_LS_KEY = "UserscriptPP:ggpp:betterQueue:envelope_v2";
export const QUEUE_ENVELOPE_DATA_KEY = "envelope_v2";
export const QUEUE_ENVELOPE_GLOBAL_KEY = "betterQueue:envelope_v2";
export const QUEUE_COMPACT_BLOBS_GLOBAL_KEY = "betterQueue:attachment_blobs_v2";
export const HOME_NEW_PERSIST_CONV_KEY = "__home_new__";
/** Cap compact GM base64 attachment backup at 512 KiB across queued items to keep GM storage lean. */
export const MAX_COMPACT_BLOB_TOTAL_BYTES = 512 * 1024;
const TOMBSTONE_TTL_MS = 7 * 24 * 60 * 60_000;

export interface PersistedQueueEnvelope {
  schemaVersion: 2;
  rev: number;
  updatedAt: number;
  writerId: string;
  queues: Queues;
  queueLoops: QueueLoops;
  queueAttachmentIds: Record<string, string[]>;
  tombstones: Record<string, number>;
}

export interface CompactAttachmentFileBackup {
  name: string;
  type: string;
  lastModified: number;
  b64: string;
}

export interface CompactAttachmentRecordBackup {
  id: string;
  convKey: string;
  savedAt: number;
  files: CompactAttachmentFileBackup[];
}

export type CompactAttachmentBackupMap = Record<string, CompactAttachmentRecordBackup>;

export function canonicalPersistConvKey(rawKey: string): string {
  if (!rawKey) return "";
  if (rawKey === "new" || rawKey === HOME_NEW_PERSIST_CONV_KEY) return "new";
  return normalizeConversationId(rawKey) ?? rawKey;
}

export function toFileStoreConvKey(convKey: string): string {
  const ck = canonicalPersistConvKey(convKey);
  return ck === "new" ? HOME_NEW_PERSIST_CONV_KEY : ck;
}

export function fromFileStoreConvKey(storedConvKey: string): string {
  if (storedConvKey === HOME_NEW_PERSIST_CONV_KEY) return "new";
  return canonicalPersistConvKey(storedConvKey);
}

export function sanitizeQueueAttachmentManifest(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!k || !Array.isArray(v)) continue;
    const ck = canonicalPersistConvKey(k);
    if (!ck) continue;
    const ids = v.filter((id): id is string => typeof id === "string" && id.length > 0);
    if (ids.length) {
      out[ck] = Array.from(new Set([...(out[ck] ?? []), ...ids]));
    }
  }
  return out;
}

export function pruneTombstones(
  raw: unknown,
  now = Date.now(),
  ttlMs = TOMBSTONE_TTL_MS,
): Record<string, number> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, number> = {};
  for (const [id, ts] of Object.entries(raw as Record<string, unknown>)) {
    if (
      id &&
      typeof ts === "number" &&
      Number.isFinite(ts) &&
      ts > 0 &&
      now - ts < ttlMs
    ) {
      out[id] = ts;
    }
  }
  return out;
}

export function parseQueueEnvelope(raw: unknown, now = Date.now()): PersistedQueueEnvelope | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== 2 || typeof obj.queues !== "object" || obj.queues === null) {
    return null;
  }
  const tombstones = pruneTombstones(obj.tombstones, now);
  const rawQueues = prune(obj.queues as Queues, now, { keepNew: true });
  const canonQueues: Queues = {};
  for (const [k, items] of Object.entries(rawQueues)) {
    const ck = canonicalPersistConvKey(k);
    if (!ck || !Array.isArray(items)) continue;
    for (const it of items) {
      if (!it || typeof it.id !== "string" || it.id in tombstones) continue;
      const originCk =
        typeof it.originConvKey === "string" && it.originConvKey.length > 0
          ? canonicalPersistConvKey(it.originConvKey)
          : "";
      const targetCk = originCk && originCk !== "new" && originCk !== ck ? originCk : ck;
      const cur = canonQueues[targetCk];
      if (!cur) {
        canonQueues[targetCk] = [it];
      } else if (!cur.some((x) => x.id === it.id)) {
        canonQueues[targetCk] = [...cur, it].sort((a, b) => (a.at || 0) - (b.at || 0));
      }
    }
  }
  const queueLoops = pruneQueueLoops(obj.queueLoops, canonQueues, { keepNew: true });
  const rawManifest = sanitizeQueueAttachmentManifest(obj.queueAttachmentIds);
  const cleanManifest: Record<string, string[]> = {};
  for (const [ck, ids] of Object.entries(rawManifest)) {
    const kept = ids.filter((id) => !(id in tombstones));
    if (kept.length) cleanManifest[ck] = kept;
  }
  return {
    schemaVersion: 2,
    rev: typeof obj.rev === "number" && Number.isFinite(obj.rev) && obj.rev >= 0 ? Math.floor(obj.rev) : 0,
    updatedAt: typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0,
    writerId: typeof obj.writerId === "string" ? obj.writerId : "",
    queues: canonQueues,
    queueLoops,
    queueAttachmentIds: cleanManifest,
    tombstones,
  };
}

export function buildEnvelopeFromLegacyV1(
  legacy: {
    queues?: unknown;
    queueLoops?: unknown;
    queueAttachmentIds?: unknown;
  },
  now = Date.now(),
): PersistedQueueEnvelope | null {
  const hasAny =
    (legacy.queues && typeof legacy.queues === "object" && Object.keys(legacy.queues as object).length > 0) ||
    (legacy.queueLoops && typeof legacy.queueLoops === "object" && Object.keys(legacy.queueLoops as object).length > 0) ||
    (legacy.queueAttachmentIds &&
      typeof legacy.queueAttachmentIds === "object" &&
      Object.keys(legacy.queueAttachmentIds as object).length > 0);
  if (!hasAny) return null;
  return parseQueueEnvelope(
    {
      schemaVersion: 2,
      rev: 1,
      updatedAt: 1,
      writerId: "legacy-v1",
      queues: legacy.queues && typeof legacy.queues === "object" ? legacy.queues : {},
      queueLoops: legacy.queueLoops && typeof legacy.queueLoops === "object" ? legacy.queueLoops : {},
      queueAttachmentIds:
        legacy.queueAttachmentIds && typeof legacy.queueAttachmentIds === "object"
          ? legacy.queueAttachmentIds
          : {},
      tombstones: {},
    },
    now,
  );
}

/**
 * Reconcile multiple persisted queue envelopes across L1 (`GM_getValue`), L2 (`localStorage`),
 * L3 (`IndexedDB`), and live in-memory mutations without losing non-tombstoned items or
 * clobbering cross-tab attachment manifests.
 */
export function reconcileQueueEnvelopes(
  candidates: ReadonlyArray<PersistedQueueEnvelope | null | undefined>,
  now = Date.now(),
): PersistedQueueEnvelope {
  const valid = candidates
    .map((c) => (c ? parseQueueEnvelope(c, now) : null))
    .filter((c): c is PersistedQueueEnvelope => c !== null)
    .sort((a, b) => (b.rev !== a.rev ? b.rev - a.rev : b.updatedAt - a.updatedAt));

  if (valid.length === 0) {
    return {
      schemaVersion: 2,
      rev: 0,
      updatedAt: 0,
      writerId: "",
      queues: {},
      queueLoops: {},
      queueAttachmentIds: {},
      tombstones: {},
    };
  }

  const mergedTombstones: Record<string, number> = {};
  for (const env of valid) {
    for (const [id, ts] of Object.entries(env.tombstones)) {
      if (!(id in mergedTombstones) || ts > mergedTombstones[id]) {
        mergedTombstones[id] = ts;
      }
    }
  }

  // `valid` is sorted newest-first (`rev` desc, `updatedAt` desc), so first-seen per item `id`
  // wins for edits (`text`, `model`, `thinkingLevel`, `sendAt`, `loop`), while items present
  // only in another layer/tab are unioned unless tombstoned!
  const itemByKeyAndId = new Map<string, Map<string, Item>>();
  const seenItemGlobal = new Set<string>();
  for (const env of valid) {
    for (const [rawCk, items] of Object.entries(env.queues)) {
      const ck = canonicalPersistConvKey(rawCk);
      if (!ck) continue;
      for (const it of items) {
        if (!it?.id || it.id in mergedTombstones) continue;
        if (seenItemGlobal.has(it.id)) continue;
        seenItemGlobal.add(it.id);
        const originCk =
          typeof it.originConvKey === "string" && it.originConvKey.length > 0
            ? canonicalPersistConvKey(it.originConvKey)
            : "";
        const targetCk = originCk && originCk !== "new" && originCk !== ck ? originCk : ck;
        let bucket = itemByKeyAndId.get(targetCk);
        if (!bucket) {
          bucket = new Map();
          itemByKeyAndId.set(targetCk, bucket);
        }
        bucket.set(it.id, it);
      }
    }
  }

  const mergedQueues: Queues = {};
  for (const [ck, bucket] of itemByKeyAndId.entries()) {
    const arr = Array.from(bucket.values()).sort((a, b) => (a.at || 0) - (b.at || 0));
    const pruned = prune({ [ck]: arr }, now, { keepNew: true })[ck];
    if (pruned?.length) {
      mergedQueues[ck] = pruned;
    }
  }

  // Merge `queueLoops`: prefer newest envelope that defines a loop for each active conversation key.
  const rawMergedLoops: Record<string, unknown> = {};
  for (const env of valid) {
    for (const [rawCk, st] of Object.entries(env.queueLoops)) {
      const ck = canonicalPersistConvKey(rawCk);
      if (!ck || ck in rawMergedLoops) continue;
      rawMergedLoops[ck] = st;
    }
  }
  const mergedLoops = pruneQueueLoops(rawMergedLoops, mergedQueues, { keepNew: true });

  // Merge `queueAttachmentIds`: union all non-tombstoned attachment IDs across envelopes + items with `attachments`.
  const manifestSets = new Map<string, Set<string>>();
  const addManifestId = (ck: string, id: string) => {
    if (!ck || !id || id in mergedTombstones) return;
    let s = manifestSets.get(ck);
    if (!s) {
      s = new Set();
      manifestSets.set(ck, s);
    }
    s.add(id);
  };
  for (const env of valid) {
    for (const [rawCk, ids] of Object.entries(env.queueAttachmentIds)) {
      const ck = canonicalPersistConvKey(rawCk);
      for (const id of ids) addManifestId(ck, id);
    }
  }
  for (const [ck, items] of Object.entries(mergedQueues)) {
    for (const it of items) {
      if (it.attachments?.length) addManifestId(ck, it.id);
    }
  }
  const mergedManifest: Record<string, string[]> = {};
  for (const [ck, s] of manifestSets.entries()) {
    if (s.size > 0) mergedManifest[ck] = Array.from(s);
  }

  const head = valid[0];
  return {
    schemaVersion: 2,
    rev: head.rev,
    updatedAt: head.updatedAt,
    writerId: head.writerId,
    queues: mergedQueues,
    queueLoops: mergedLoops,
    queueAttachmentIds: mergedManifest,
    tombstones: pruneTombstones(mergedTombstones, now),
  };
}

export function readSyncLocalStorageEnvelope(
  now = Date.now(),
  storage?: Pick<Storage, "getItem"> | null,
): PersistedQueueEnvelope | null {
  const ls =
    storage !== undefined
      ? storage
      : typeof localStorage !== "undefined"
        ? localStorage
        : null;
  if (!ls || typeof ls.getItem !== "function") return null;
  try {
    const raw = ls.getItem(QUEUE_ENVELOPE_LS_KEY);
    if (!raw) return null;
    return parseQueueEnvelope(JSON.parse(raw), now);
  } catch {
    return null;
  }
}

export function writeSyncLocalStorageEnvelope(
  envelope: PersistedQueueEnvelope | null,
  storage?: Pick<Storage, "setItem" | "removeItem"> | null,
): boolean {
  const ls =
    storage !== undefined
      ? storage
      : typeof localStorage !== "undefined"
        ? localStorage
        : null;
  if (!ls) return false;
  try {
    if (!envelope) {
      ls.removeItem(QUEUE_ENVELOPE_LS_KEY);
      return true;
    }
    ls.setItem(QUEUE_ENVELOPE_LS_KEY, JSON.stringify(envelope));
    return true;
  } catch {
    return false;
  }
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const Buf = (globalThis as Record<string, any>).Buffer;
  return typeof btoa === "function" ? btoa(binary) : Buf.from(bytes).toString("base64");
}

function base64ToUint8Array(b64: string): Uint8Array {
  if (typeof atob === "function") {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  const Buf = (globalThis as Record<string, any>).Buffer;
  return new Uint8Array(Buf.from(b64, "base64"));
}

export async function serializeCompactAttachmentBackups(
  liveEntries: ReadonlyArray<{ id: string; convKey: string; files: readonly File[]; at: number }>,
  existingMap: CompactAttachmentBackupMap = {},
  tombstones: Record<string, number> = {},
  maxTotalBytes = MAX_COMPACT_BLOB_TOTAL_BYTES,
  now = Date.now(),
): Promise<CompactAttachmentBackupMap> {
  const out: CompactAttachmentBackupMap = {};
  let usedBytes = 0;

  // 1. Serialize live in-memory files first (newest-last priority)
  for (const entry of liveEntries) {
    if (!entry.id || entry.id in tombstones || !entry.files.length) continue;
    let itemBytes = 0;
    for (const f of entry.files) itemBytes += f.size || 0;
    if (itemBytes <= 0 || usedBytes + itemBytes > maxTotalBytes) continue;
    try {
      const filesOut: CompactAttachmentFileBackup[] = [];
      for (const f of entry.files) {
        const buf = await f.arrayBuffer();
        filesOut.push({
          name: f.name || "attachment",
          type: f.type || "application/octet-stream",
          lastModified: typeof f.lastModified === "number" ? f.lastModified : entry.at,
          b64: arrayBufferToBase64(buf),
        });
      }
      out[entry.id] = {
        id: entry.id,
        convKey: canonicalPersistConvKey(entry.convKey),
        savedAt: entry.at || now,
        files: filesOut,
      };
      usedBytes += itemBytes;
    } catch {
      /* ignore unreadable file */
    }
  }

  // 2. Preserve existing remote-tab backups that aren't tombstoned or expired within remaining budget
  for (const [id, rec] of Object.entries(existingMap)) {
    if (!id || id in out || id in tombstones || !rec?.files?.length) continue;
    if (typeof rec.savedAt === "number" && now - rec.savedAt >= MAX_AGE) continue;
    const approxBytes = rec.files.reduce((sum, f) => sum + Math.floor(((f.b64?.length || 0) * 3) / 4), 0);
    if (approxBytes <= 0 || usedBytes + approxBytes > maxTotalBytes) continue;
    out[id] = rec;
    usedBytes += approxBytes;
  }

  return out;
}

export function hydrateCompactAttachmentBackups(
  raw: unknown,
  tombstones: Record<string, number> = {},
  now = Date.now(),
): Array<{ id: string; convKey: string; files: File[] }> {
  if (!raw || typeof raw !== "object") return [];
  const out: Array<{ id: string; convKey: string; files: File[] }> = [];
  for (const [id, rec] of Object.entries(raw as Record<string, CompactAttachmentRecordBackup>)) {
    if (!id || id in tombstones || !rec || typeof rec !== "object" || !Array.isArray(rec.files)) continue;
    if (typeof rec.savedAt === "number" && now - rec.savedAt >= MAX_AGE) continue;
    try {
      const files: File[] = [];
      for (const f of rec.files) {
        if (!f || typeof f.b64 !== "string" || !f.b64) continue;
        const bytes = base64ToUint8Array(f.b64);
        const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        files.push(
          new File([ab], f.name || "attachment", {
            type: f.type || "application/octet-stream",
            lastModified: typeof f.lastModified === "number" ? f.lastModified : now,
          }),
        );
      }
      if (files.length > 0) {
        out.push({
          id,
          convKey: canonicalPersistConvKey(rec.convKey || "new"),
          files,
        });
      }
    } catch {
      /* ignore corrupted b64 */
    }
  }
  return out;
}

export interface ColdBootAutoDrainGuard {
  addRestoredKeys: (keys: Iterable<string>) => void;
  isHeld: (rawKey: string | null | undefined) => boolean;
  releaseByUserAction: (rawKey: string | null | undefined) => void;
  recordLiveStreamStart: (rawKey: string | null | undefined) => void;
  observeChatSnapshot: (
    rawKey: string | null | undefined,
    snap: { userCount: number; modelCount: number; tailModelTextLen: number; isGenerating: boolean },
  ) => boolean;
  shouldAllowAutoDrainOnCompletion: (
    rawKey: string | null | undefined,
    snap: { userCount: number; modelCount: number; tailModelTextLen: number },
  ) => boolean;
}

/**
 * Signal-grounded cold-boot auto-drain guard.
 *
 * Prevents multi-tab browser restarts (where historical chat DOM hydration easily takes `3..15s`
 * and briefly mounts loading spinners / unsettled fibers before mounting `chat-response-action-bar`)
 * from falsely treating cold page hydration as a completed live turn and auto-draining restored queues.
 */
export function createColdBootAutoDrainGuard(): ColdBootAutoDrainGuard {
  interface KeyBootBaseline {
    settledBaseline: { userCount: number; modelCount: number; tailModelTextLen: number } | null;
    confirmedRealTurn: boolean;
  }

  const held = new Map<string, KeyBootBaseline>();
  const norm = (k: string | null | undefined): string => (k ? canonicalPersistConvKey(k) : "");

  return {
    addRestoredKeys(keys: Iterable<string>): void {
      for (const raw of keys) {
        const ck = norm(raw);
        if (ck && !held.has(ck)) {
          held.set(ck, { settledBaseline: null, confirmedRealTurn: false });
        }
      }
    },
    isHeld(rawKey: string | null | undefined): boolean {
      const ck = norm(rawKey);
      return Boolean(ck && held.has(ck));
    },
    releaseByUserAction(rawKey: string | null | undefined): void {
      const ck = norm(rawKey);
      if (ck) held.delete(ck);
    },
    recordLiveStreamStart(rawKey: string | null | undefined): void {
      const ck = norm(rawKey);
      if (!ck) return;
      const entry = held.get(ck);
      if (entry) {
        entry.confirmedRealTurn = true;
      }
    },
    observeChatSnapshot(rawKey, snap): boolean {
      const ck = norm(rawKey);
      const entry = ck ? held.get(ck) : undefined;
      if (!entry) return false;
      if (!entry.settledBaseline) {
        // Capture initial baseline only once historical turns have mounted & settled (or when idle).
        if (!snap.isGenerating && (snap.userCount > 0 || snap.modelCount > 0 || ck === "new")) {
          entry.settledBaseline = {
            userCount: snap.userCount,
            modelCount: snap.modelCount,
            tailModelTextLen: snap.tailModelTextLen,
          };
        }
        return false;
      }
      const b = entry.settledBaseline;
      if (
        snap.userCount > b.userCount ||
        snap.modelCount > b.modelCount ||
        (snap.isGenerating && snap.tailModelTextLen >= b.tailModelTextLen + 24)
      ) {
        entry.confirmedRealTurn = true;
        return true;
      }
      return entry.confirmedRealTurn;
    },
    shouldAllowAutoDrainOnCompletion(rawKey, snap): boolean {
      const ck = norm(rawKey);
      if (!ck) return false;
      const entry = held.get(ck);
      if (!entry) return true;
      if (entry.confirmedRealTurn) {
        held.delete(ck);
        return true;
      }
      if (entry.settledBaseline) {
        const b = entry.settledBaseline;
        if (
          snap.userCount > b.userCount ||
          snap.modelCount > b.modelCount ||
          snap.tailModelTextLen >= b.tailModelTextLen + 24
        ) {
          held.delete(ck);
          return true;
        }
      } else if (snap.userCount > 0 || snap.modelCount > 0) {
        // First idle completion was historical chat hydration finishing — lock in the baseline now!
        entry.settledBaseline = {
          userCount: snap.userCount,
          modelCount: snap.modelCount,
          tailModelTextLen: snap.tailModelTextLen,
        };
      }
      return false;
    },
  };
}
