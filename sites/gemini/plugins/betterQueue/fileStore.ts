import { MAX_AGE, type Item } from "./store";

const DB_NAME = "ggpp_better_queue_files_v1";
const STORE_NAME = "items";
const DB_VERSION = 1;
/** Cap single queued item binary persistence at 25 MiB to avoid quota pressure. */
const MAX_ITEM_PERSIST_BYTES = 25 * 1024 * 1024;

interface StoredFileEntry {
  name: string;
  type: string;
  lastModified: number;
  data: ArrayBuffer;
}

interface StoredQueueAttachmentRecord {
  id: string;
  convKey: string;
  item: Item;
  files: StoredFileEntry[];
  savedAt: number;
}

export interface HydratedQueueAttachmentRecord {
  id: string;
  convKey: string;
  item: Item;
  files: File[];
}

export interface InFlightQueueSendRecord {
  id: string;
  convKey: string;
  text: string;
  at: number;
}

export const INFLIGHT_QUEUE_SENDS_KEY = "UserscriptPP:ggpp:betterQueue:inflight_v1";

export function isQueueFileStoreSupported(): boolean {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null && typeof indexedDB.open === "function";
  } catch {
    return false;
  }
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
let cachedIdbFactory: unknown = null;
let opChain: Promise<unknown> = Promise.resolve();
let clearGeneration = 0;
const tombstonedIds = new Set<string>();
const memoryInFlightFallback = new Map<string, InFlightQueueSendRecord>();

function enqueueOp<T>(fn: () => Promise<T>): Promise<T> {
  const next = opChain.catch(() => {}).then(fn);
  opChain = next.catch(() => {});
  return next;
}

/**
 * Synchronously mark attachment item IDs as deleted so any in-flight async
 * `savePersistedQueueAttachment` (e.g. awaiting `File.arrayBuffer()`) aborts
 * before writing a ghost record back into IndexedDB.
 */
export function markQueueAttachmentIdsDeleted(ids: Iterable<string>): void {
  for (const id of ids) {
    if (typeof id === "string" && id) tombstonedIds.add(id);
  }
}

const IDB_OPEN_TIMEOUT_MS = 2200;

function openDb(): Promise<IDBDatabase | null> {
  if (!isQueueFileStoreSupported()) {
    dbPromise = null;
    cachedIdbFactory = null;
    return Promise.resolve(null);
  }
  const curFactory = indexedDB;
  if (dbPromise && cachedIdbFactory === curFactory) return dbPromise;
  cachedIdbFactory = curFactory;
  tombstonedIds.clear();
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!db) dbPromise = null;
      resolve(db);
    };
    const timer = setTimeout(() => {
      finish(null);
    }, IDB_OPEN_TIMEOUT_MS);
    try {
      const req = curFactory.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      req.onsuccess = () => finish(req.result);
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
  return dbPromise;
}

export async function savePersistedQueueAttachment(
  convKey: string,
  item: Item,
  files: File[],
): Promise<boolean> {
  if (!convKey || convKey === "new" || !files.length || !isQueueFileStoreSupported()) return false;
  if (tombstonedIds.has(item.id)) return false;
  let totalBytes = 0;
  for (const f of files) totalBytes += f.size || 0;
  if (totalBytes > MAX_ITEM_PERSIST_BYTES) return false;
  const myGen = clearGeneration;
  return enqueueOp(async () => {
    if (myGen !== clearGeneration || tombstonedIds.has(item.id)) return false;
    const db = await openDb();
    if (!db || myGen !== clearGeneration || tombstonedIds.has(item.id)) return false;
    try {
      const serialized: StoredFileEntry[] = [];
      for (const f of files) {
        const data = await f.arrayBuffer();
        if (myGen !== clearGeneration || tombstonedIds.has(item.id)) return false;
        serialized.push({
          name: f.name || "attachment",
          type: f.type || "application/octet-stream",
          lastModified: typeof f.lastModified === "number" ? f.lastModified : Date.now(),
          data,
        });
      }
      if (myGen !== clearGeneration || tombstonedIds.has(item.id)) return false;
      const record: StoredQueueAttachmentRecord = {
        id: item.id,
        convKey,
        item,
        files: serialized,
        savedAt: Date.now(),
      };
      return await new Promise<boolean>((resolve) => {
        try {
          if (myGen !== clearGeneration || tombstonedIds.has(item.id)) {
            resolve(false);
            return;
          }
          const tx = db.transaction(STORE_NAME, "readwrite");
          tx.objectStore(STORE_NAME).put(record);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
        } catch {
          resolve(false);
        }
      });
    } catch {
      return false;
    }
  });
}

function deleteIdsFromDbDirect(db: IDBDatabase, list: string[]): Promise<void> {
  if (!list.length) return Promise.resolve();
  return new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      for (const id of list) store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadPersistedQueueAttachments(
  now = Date.now(),
  allowedIds?: ReadonlySet<string> | null,
): Promise<HydratedQueueAttachmentRecord[]> {
  return enqueueOp(async () => {
    const db = await openDb();
    if (!db) return [];
    const rawRecords = await new Promise<StoredQueueAttachmentRecord[]>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as StoredQueueAttachmentRecord[]) : []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
    if (!rawRecords.length) return [];

    const out: HydratedQueueAttachmentRecord[] = [];
    const expiredIds: string[] = [];
    for (const rec of rawRecords) {
      if (!rec || typeof rec.id !== "string" || typeof rec.convKey !== "string" || rec.convKey === "new" || !rec.item) {
        if (rec?.id) expiredIds.push(rec.id);
        continue;
      }
      if (tombstonedIds.has(rec.id) || (allowedIds != null && !allowedIds.has(rec.id))) {
        expiredIds.push(rec.id);
        continue;
      }
      const ageAnchor = typeof rec.item.at === "number" ? rec.item.at : rec.savedAt;
      if (!Number.isFinite(ageAnchor) || now - ageAnchor > MAX_AGE || !Array.isArray(rec.files) || !rec.files.length) {
        expiredIds.push(rec.id);
        continue;
      }
      try {
        const files = rec.files
          .filter((f) => f && f.data instanceof ArrayBuffer)
          .map(
            (f) =>
              new File([f.data], f.name || "attachment", {
                type: f.type || "application/octet-stream",
                lastModified: typeof f.lastModified === "number" ? f.lastModified : ageAnchor,
              }),
          );
        if (!files.length) {
          expiredIds.push(rec.id);
          continue;
        }
        out.push({
          id: rec.id,
          convKey: rec.convKey,
          item: rec.item,
          files,
        });
      } catch {
        expiredIds.push(rec.id);
      }
    }

    if (expiredIds.length) {
      await deleteIdsFromDbDirect(db, expiredIds);
    }
    return out;
  });
}

export async function deletePersistedQueueAttachments(ids: Iterable<string>): Promise<void> {
  const list = Array.from(ids).filter(Boolean);
  if (!list.length) return;
  markQueueAttachmentIdsDeleted(list);
  if (!isQueueFileStoreSupported()) return;
  await enqueueOp(async () => {
    const db = await openDb();
    if (!db) return;
    await deleteIdsFromDbDirect(db, list);
  });
}

export async function syncPersistedQueueAttachmentIds(
  liveByConv: ReadonlyMap<string, Item>,
): Promise<void> {
  if (!isQueueFileStoreSupported()) return;
  await enqueueOp(async () => {
    const db = await openDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        req.onsuccess = () => {
          const rows = Array.isArray(req.result) ? (req.result as StoredQueueAttachmentRecord[]) : [];
          for (const row of rows) {
            if (!row?.id) continue;
            const liveItem = tombstonedIds.has(row.id) ? undefined : liveByConv.get(row.id);
            if (!liveItem) {
              store.delete(row.id);
            } else if (JSON.stringify(row.item) !== JSON.stringify(liveItem)) {
              store.put({ ...row, item: liveItem, savedAt: Date.now() });
            }
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  });
}

export async function clearAllPersistedQueueAttachments(): Promise<void> {
  clearGeneration++;
  if (!isQueueFileStoreSupported()) return;
  await enqueueOp(async () => {
    const db = await openDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
    tombstonedIds.clear();
  });
}

export function readInFlightQueueSends(now = Date.now()): Map<string, InFlightQueueSendRecord> {
  const out = new Map<string, InFlightQueueSendRecord>();
  try {
    if (typeof localStorage !== "undefined" && typeof localStorage?.getItem === "function") {
      const raw = localStorage.getItem(INFLIGHT_QUEUE_SENDS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, InFlightQueueSendRecord>;
        let dirty = false;
        const clean: Record<string, InFlightQueueSendRecord> = {};
        if (parsed && typeof parsed === "object") {
          for (const [id, rec] of Object.entries(parsed)) {
            if (
              rec &&
              typeof rec.id === "string" &&
              typeof rec.convKey === "string" &&
              typeof rec.text === "string" &&
              typeof rec.at === "number" &&
              Number.isFinite(rec.at) &&
              now - rec.at <= MAX_AGE
            ) {
              out.set(id, rec);
              clean[id] = rec;
            } else {
              dirty = true;
            }
          }
        }
        if (dirty) {
          if (Object.keys(clean).length) localStorage.setItem(INFLIGHT_QUEUE_SENDS_KEY, JSON.stringify(clean));
          else localStorage.removeItem(INFLIGHT_QUEUE_SENDS_KEY);
        }
        return out;
      }
    }
  } catch {
    /* fallback to in-memory map */
  }
  for (const [id, rec] of memoryInFlightFallback.entries()) {
    if (now - rec.at <= MAX_AGE) out.set(id, rec);
    else memoryInFlightFallback.delete(id);
  }
  return out;
}

export function recordInFlightQueueSend(rec: InFlightQueueSendRecord): void {
  if (!rec?.id || !rec.convKey || rec.convKey === "new") return;
  memoryInFlightFallback.set(rec.id, rec);
  try {
    if (typeof localStorage !== "undefined" && typeof localStorage?.setItem === "function") {
      const cur = readInFlightQueueSends(rec.at);
      cur.set(rec.id, rec);
      const obj: Record<string, InFlightQueueSendRecord> = {};
      for (const [k, v] of cur.entries()) obj[k] = v;
      localStorage.setItem(INFLIGHT_QUEUE_SENDS_KEY, JSON.stringify(obj));
    }
  } catch {
    /* ignore quota / sandbox errors */
  }
}

export function clearInFlightQueueSend(ids: string | Iterable<string>): void {
  const list = typeof ids === "string" ? [ids] : Array.from(ids);
  const valid = list.filter(Boolean);
  if (!valid.length) return;
  for (const id of valid) memoryInFlightFallback.delete(id);
  try {
    if (typeof localStorage !== "undefined" && typeof localStorage?.getItem === "function") {
      const raw = localStorage.getItem(INFLIGHT_QUEUE_SENDS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, InFlightQueueSendRecord>;
      if (!parsed || typeof parsed !== "object") return;
      let changed = false;
      for (const id of valid) {
        if (id in parsed) {
          delete parsed[id];
          changed = true;
        }
      }
      if (changed) {
        if (Object.keys(parsed).length) localStorage.setItem(INFLIGHT_QUEUE_SENDS_KEY, JSON.stringify(parsed));
        else localStorage.removeItem(INFLIGHT_QUEUE_SENDS_KEY);
      }
    }
  } catch {
    /* ignore */
  }
}
