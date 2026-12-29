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

export function isQueueFileStoreSupported(): boolean {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null && typeof indexedDB.open === "function";
  } catch {
    return false;
  }
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (!isQueueFileStoreSupported()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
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
  let totalBytes = 0;
  for (const f of files) totalBytes += f.size || 0;
  if (totalBytes > MAX_ITEM_PERSIST_BYTES) return false;
  const db = await openDb();
  if (!db) return false;
  try {
    const serialized: StoredFileEntry[] = [];
    for (const f of files) {
      const data = await f.arrayBuffer();
      serialized.push({
        name: f.name || "attachment",
        type: f.type || "application/octet-stream",
        lastModified: typeof f.lastModified === "number" ? f.lastModified : Date.now(),
        data,
      });
    }
    const record: StoredQueueAttachmentRecord = {
      id: item.id,
      convKey,
      item,
      files: serialized,
      savedAt: Date.now(),
    };
    return await new Promise<boolean>((resolve) => {
      try {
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
}

export async function loadPersistedQueueAttachments(
  now = Date.now(),
): Promise<HydratedQueueAttachmentRecord[]> {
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
    void deletePersistedQueueAttachments(expiredIds);
  }
  return out;
}

export async function deletePersistedQueueAttachments(ids: Iterable<string>): Promise<void> {
  const list = Array.from(ids).filter(Boolean);
  if (!list.length || !isQueueFileStoreSupported()) return;
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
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

export async function syncPersistedQueueAttachmentIds(
  liveByConv: ReadonlyMap<string, Item>,
): Promise<void> {
  if (!isQueueFileStoreSupported()) return;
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
          const liveItem = liveByConv.get(row.id);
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
}

export async function clearAllPersistedQueueAttachments(): Promise<void> {
  if (!isQueueFileStoreSupported()) return;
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
}
