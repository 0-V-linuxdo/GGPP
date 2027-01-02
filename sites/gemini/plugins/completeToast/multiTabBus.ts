import { normalizeConversationId } from "../gemini/generationState";

export const MULTI_TAB_NOTIFY_CHANNEL = "ggpp:multi-tab-notify:v1";
export const MULTI_TAB_BUS_STORAGE_KEY = "ggpp:ct:bus:v1";
export const MULTI_TAB_PENDING_TOASTS_KEY = "ggpp:ct:pending:v1";
export const PENDING_TOAST_TTL_MS = 10 * 60 * 1000;
export const DEDUP_MSG_RING_LIMIT = 200;
export const MAX_PENDING_TOASTS = 10;
export const FOCUSED_TAB_YIELD_MS = 40;

export type MultiTabNotifyMessage =
  | {
      v: 1;
      msgId: string;
      type: "toast:show";
      sourceTabId: string;
      ts: number;
      toastId: string;
      conversationId: string;
      title: string;
      text: string;
      mode: "full" | "turn";
    }
  | {
      v: 1;
      msgId: string;
      type: "toast:ack-visible";
      sourceTabId: string;
      ts: number;
      toastId: string;
      conversationId: string;
      action: "rendered" | "already-viewing";
      focused: boolean;
    }
  | {
      v: 1;
      msgId: string;
      type: "toast:dismiss";
      sourceTabId: string;
      ts: number;
      conversationId: string;
      toastId?: string;
      reason: "user-close" | "user-click" | "viewed-conv" | "new-reply-started";
    }
  | {
      v: 1;
      msgId: string;
      type: "toast:dismiss-all";
      sourceTabId: string;
      ts: number;
    }
  | {
      v: 1;
      msgId: string;
      type: "notif:complete";
      sourceTabId: string;
      ts: number;
      dedupKey: string;
      turnKey: string | null;
      conversationId: string | null;
      title: string;
      text: string;
      needsAudio: boolean;
    }
  | {
      v: 1;
      msgId: string;
      type: "notif:audio-played";
      sourceTabId: string;
      ts: number;
      dedupKey: string;
      turnKey?: string | null;
    }
  | {
      v: 1;
      msgId: string;
      type: "notif:cancel";
      sourceTabId: string;
      ts: number;
      conversationId: string;
    };

export type MultiTabNotifyPayload =
  | Omit<Extract<MultiTabNotifyMessage, { type: "toast:show" }>, "v" | "msgId" | "sourceTabId" | "ts">
  | Omit<Extract<MultiTabNotifyMessage, { type: "toast:ack-visible" }>, "v" | "msgId" | "sourceTabId" | "ts">
  | Omit<Extract<MultiTabNotifyMessage, { type: "toast:dismiss" }>, "v" | "msgId" | "sourceTabId" | "ts">
  | Omit<Extract<MultiTabNotifyMessage, { type: "toast:dismiss-all" }>, "v" | "msgId" | "sourceTabId" | "ts">
  | Omit<Extract<MultiTabNotifyMessage, { type: "notif:complete" }>, "v" | "msgId" | "sourceTabId" | "ts">
  | Omit<Extract<MultiTabNotifyMessage, { type: "notif:audio-played" }>, "v" | "msgId" | "sourceTabId" | "ts">
  | Omit<Extract<MultiTabNotifyMessage, { type: "notif:cancel" }>, "v" | "msgId" | "sourceTabId" | "ts">;

export interface PendingCrossTabToastRecord {
  toastId: string;
  conversationId: string;
  title: string;
  text: string;
  mode: "full" | "turn";
  originTabId: string;
  createdAt: number;
}

export function createMultiTabId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    /* fallback below */
  }
  return `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function isCurrentTabVisible(doc: Document | undefined = typeof document !== "undefined" ? document : undefined): boolean {
  if (!doc) return false;
  if (doc.hidden === true) return false;
  const vs = (doc as { visibilityState?: string }).visibilityState;
  if (typeof vs === "string" && vs === "hidden") return false;
  return true;
}

export function isCurrentTabFocused(doc: Document | undefined = typeof document !== "undefined" ? document : undefined): boolean {
  if (!isCurrentTabVisible(doc)) return false;
  if (typeof doc?.hasFocus === "function") {
    try {
      return Boolean(doc.hasFocus());
    } catch {
      return true;
    }
  }
  return true;
}

function resolveLocalStorage(): Storage | null {
  try {
    if (typeof window !== "undefined" && (window as { localStorage?: Storage }).localStorage) {
      return (window as { localStorage: Storage }).localStorage;
    }
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    /* ignore restricted storage */
  }
  return null;
}

function resolveBroadcastChannelCtor(): (new (name: string) => BroadcastChannel) | null {
  try {
    const winBc =
      typeof window !== "undefined"
        ? (window as unknown as { BroadcastChannel?: new (name: string) => BroadcastChannel }).BroadcastChannel
        : undefined;
    if (typeof winBc === "function") return winBc;
    const hasHttpLocation =
      typeof location !== "undefined" &&
      typeof location?.href === "string" &&
      /^https?:/i.test(location.href);
    if (hasHttpLocation && typeof BroadcastChannel === "function") {
      return BroadcastChannel;
    }
  } catch {
    /* ignore */
  }
  return null;
}

export interface MultiTabNotifyBus {
  readonly tabId: string;
  publish(payload: MultiTabNotifyPayload): MultiTabNotifyMessage | null;
  close(): void;
}

export function createMultiTabNotifyBus(opts: {
  tabId?: string;
  channelName?: string;
  signal?: { aborted?: boolean; addEventListener?: (type: string, fn: () => void, opts?: any) => void };
  onMessage: (msg: MultiTabNotifyMessage) => void;
}): MultiTabNotifyBus {
  const tabId = opts.tabId ?? createMultiTabId();
  const channelName = opts.channelName ?? MULTI_TAB_NOTIFY_CHANNEL;
  const seenMsgIds = new Set<string>();
  let bc: BroadcastChannel | null = null;
  let closed = false;
  let seq = 0;

  const rememberMsgId = (id: string): boolean => {
    if (seenMsgIds.has(id)) return false;
    if (seenMsgIds.size >= DEDUP_MSG_RING_LIMIT) {
      const oldest = seenMsgIds.values().next().value;
      if (oldest !== undefined) seenMsgIds.delete(oldest);
    }
    seenMsgIds.add(id);
    return true;
  };

  const handleRawEnvelope = (raw: unknown) => {
    if (closed || opts.signal?.aborted) return;
    let parsed: MultiTabNotifyMessage | null = null;
    try {
      if (typeof raw === "string") {
        parsed = JSON.parse(raw) as MultiTabNotifyMessage;
      } else if (raw && typeof raw === "object") {
        parsed = raw as MultiTabNotifyMessage;
      }
    } catch {
      return;
    }
    if (
      !parsed ||
      parsed.v !== 1 ||
      typeof parsed.msgId !== "string" ||
      typeof parsed.sourceTabId !== "string" ||
      parsed.sourceTabId === tabId ||
      typeof parsed.type !== "string"
    ) {
      return;
    }
    if (!rememberMsgId(parsed.msgId)) return;
    try {
      opts.onMessage(parsed);
    } catch {
      /* isolate handler failures */
    }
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

  openBc();

  const onStorage = (ev: StorageEvent) => {
    if (closed || opts.signal?.aborted) return;
    if (ev?.key !== MULTI_TAB_BUS_STORAGE_KEY || !ev.newValue) return;
    handleRawEnvelope(ev.newValue);
  };

  const onPageHide = () => {
    closeBc();
  };

  const onPageShow = (ev: PageTransitionEvent) => {
    if (closed || opts.signal?.aborted) return;
    if (ev?.persisted || !bc) openBc();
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

  const close = () => {
    if (closed) return;
    closed = true;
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

  return {
    tabId,
    publish(payload: MultiTabNotifyPayload): MultiTabNotifyMessage | null {
      if (closed || opts.signal?.aborted) return null;
      const msg = {
        ...payload,
        v: 1 as const,
        msgId: `${tabId}:${++seq}:${Date.now().toString(36)}`,
        sourceTabId: tabId,
        ts: Date.now(),
      } as MultiTabNotifyMessage;
      rememberMsgId(msg.msgId);

      let serialized = "";
      try {
        serialized = JSON.stringify(msg);
      } catch {
        return null;
      }

      let sentOverBc = false;
      if (!bc) openBc();
      if (bc) {
        try {
          // Send JSON string over BroadcastChannel to guarantee zero DataCloneError across Firefox/Zen Gecko Xray wrappers.
          bc.postMessage(serialized);
          sentOverBc = true;
        } catch {
          closeBc();
        }
      }

      // Dual-write storage bus whenever localStorage is available so cross-sandbox userscript realms
      // always deliver even if BroadcastChannel is partitioned; seenMsgIds prevents double processing.
      const st = resolveLocalStorage();
      if (st && (!sentOverBc || typeof window !== "undefined")) {
        try {
          st.setItem(MULTI_TAB_BUS_STORAGE_KEY, serialized);
        } catch {
          /* ignore quota / privacy errors */
        }
      }
      return msg;
    },
    close,
  };
}

export function readPendingCrossTabToasts(nowMs = Date.now()): PendingCrossTabToastRecord[] {
  const st = resolveLocalStorage();
  if (!st) return [];
  try {
    const raw = st.getItem(MULTI_TAB_PENDING_TOASTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      st.removeItem(MULTI_TAB_PENDING_TOASTS_KEY);
      return [];
    }
    const valid = parsed.filter(
      (it): it is PendingCrossTabToastRecord =>
        Boolean(
          it &&
            typeof it === "object" &&
            typeof it.toastId === "string" &&
            typeof it.conversationId === "string" &&
            typeof it.title === "string" &&
            typeof it.text === "string" &&
            (it.mode === "full" || it.mode === "turn") &&
            typeof it.originTabId === "string" &&
            typeof it.createdAt === "number" &&
            Number.isFinite(it.createdAt) &&
            it.createdAt <= nowMs + 60_000 &&
            nowMs - it.createdAt <= PENDING_TOAST_TTL_MS,
        ),
    );
    if (valid.length !== parsed.length) {
      writePendingCrossTabToasts(valid);
    }
    return valid;
  } catch {
    return [];
  }
}

function writePendingCrossTabToasts(list: PendingCrossTabToastRecord[]): void {
  const st = resolveLocalStorage();
  if (!st) return;
  try {
    if (list.length === 0) {
      st.removeItem(MULTI_TAB_PENDING_TOASTS_KEY);
    } else {
      st.setItem(MULTI_TAB_PENDING_TOASTS_KEY, JSON.stringify(list.slice(-MAX_PENDING_TOASTS)));
    }
  } catch {
    /* ignore */
  }
}

export function upsertPendingCrossTabToast(record: PendingCrossTabToastRecord, nowMs = Date.now()): void {
  const normCid = normalizeConversationId(record.conversationId) ?? record.conversationId.trim();
  if (!normCid) return;
  const list = readPendingCrossTabToasts(nowMs).filter(
    (it) => it.toastId !== record.toastId && (normalizeConversationId(it.conversationId) ?? it.conversationId) !== normCid,
  );
  list.push({
    ...record,
    conversationId: normCid,
    title: record.title.slice(0, 120),
    text: record.text.slice(0, 280),
  });
  writePendingCrossTabToasts(list);
}

export function removePendingCrossTabToast(
  opts: { toastId?: string | null; conversationId?: string | null },
  nowMs = Date.now(),
): void {
  const normCid = opts.conversationId
    ? (normalizeConversationId(opts.conversationId) ?? opts.conversationId.trim())
    : null;
  const tid = opts.toastId?.trim() || null;
  if (!normCid && !tid) return;
  const cur = readPendingCrossTabToasts(nowMs);
  const next = cur.filter((it) => {
    if (tid && it.toastId === tid) return false;
    if (normCid && (normalizeConversationId(it.conversationId) ?? it.conversationId) === normCid) return false;
    return true;
  });
  if (next.length !== cur.length) {
    writePendingCrossTabToasts(next);
  }
}

export function clearAllPendingCrossTabToasts(): void {
  const st = resolveLocalStorage();
  if (!st) return;
  try {
    st.removeItem(MULTI_TAB_PENDING_TOASTS_KEY);
  } catch {
    /* ignore */
  }
}
