import { definePlugin } from "../../shims/types";
import { eventElement } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import {
  elementHasUserPromptContent,
  isMainComposerSendButton,
  type GeminiApi,
  type ResponseEvent,
  type Route,
} from "../gemini";
import {
  normalizeConversationId,
  responseHasFinalChrome,
  sameConversationId,
} from "../gemini/generationState";
import {
  promoteAliasedStorageKeys,
  readIslandElementTurnSnapshot,
  resolveLogicalModelGroup,
} from "../gemini/islandTurnSource";
import { preserveBottomPin } from "../gemini/scrollPin";
import { readSidebarConversations } from "../gemini/sidebarSync";
import {
  detectInlineEditSubmitClick,
  detectModelRedoClick,
  isInlineUserEditCancelButton,
  isInlineUserEditInput,
  type TurnRestartPayload,
  type TurnRestartReason,
} from "../gemini/turnRestart";
import { getReplyModel, recordModelCapture, type ModelCaptureResult } from "../responseModel/parseModelInfo";
import { resolveModelTimestampStart } from "./anchor";
import {
  buildModelFallbackKey,
  buildUserFallbackKey,
  computeUserTimestampOffsets,
  formatMessageTimestamp,
  formatMessageTimestampRange,
  isSameOrAdoptedConversation,
  isStableDomId,
  isValidTimestampStorageKey,
  LOCAL_RECENT_END_KEY,
  LOCAL_RECENT_KEY,
  LOCAL_RECENT_MAX,
  MAX_RESPONSE_DURATION_MS,
  MAX_STORED_TIMESTAMPS,
  NEW_CONV_BUCKET,
  normalizePromptTextForHash,
  normalizeTurnOrResponseHex,
  persistFallbackTimestamp,
  resolveConsistentFallbackFromStamps,
  resolveModelStoredTimestamp,
  resolveUserStoredTimestamp,
  sanitizePersistedTimestampMaps,
  SESSION_RECENT_END_KEY,
  SESSION_RECENT_KEY,
  SESSION_RECENT_MAX,
  shouldAutoStampLiveModelResponse,
  shouldAutoStampLiveUserQuery,
} from "./helpers";
import { MESSAGE_TIMESTAMPS_CSS } from "./styles";

export * from "./helpers";

interface ResolvedMsgKeyInfo {
  permanentKeys: string[];
  stableKeys: string[];
  fallbackKeys: string[];
  fallbackBases: string[];
  newChatAltKeys: string[];
  key: string;
  isFallback: boolean;
  subIndex: number;
}

export default definePlugin({
  id: "messageTimestamps",
  name: "MessageTimestamps",
  description: "Record and show local send & reply completion times on messages.",
  tags: ["Messages"],
  icon: I.clock,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-12-26",
  dependencies: ["gemini"],
  settings: {
    showDate: {
      type: "boolean",
      label: "Show date",
      description: "Show the full date for messages older than today.",
      default: true,
    },
    hideOwnMessages: {
      type: "boolean",
      label: "Hide on my messages",
      description: "Hide timestamps on your own messages.",
      default: false,
    },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    ctx.css(MESSAGE_TIMESTAMPS_CSS);

    const stamps: Record<string, number> = {};
    const endStamps: Record<string, number> = {};
    const pendingStamps = new WeakMap<HTMLElement, number>();
    const pendingEndStamps = new WeakMap<HTMLElement, number>();
    const syncedLiveStartByEl = new WeakMap<HTMLElement, number>();
    const coldLoadedEls = new WeakSet<HTMLElement>();
    const knownSidebarConvIds = new Set<string>();
    const styleCache = new WeakMap<HTMLElement, Record<string, string>>();
    const anchorCache = new WeakMap<
      HTMLElement,
      { width: number; layoutEpoch: number; stateKey: string; start?: number | null; endPx?: number; topPx?: number }
    >();
    let lastAlignedColumn: { layoutEpoch: number; width: number; start: number } | null = null;

    const cleanUserText = (el: HTMLElement): string => {
      if (typeof el.cloneNode === "function") {
        const clone = el.cloneNode(true) as HTMLElement;
        if (gemini.SEL?.thoughts) {
          clone.querySelectorAll?.(gemini.SEL.thoughts).forEach((n) => n.remove?.());
        }
        return (clone.textContent ?? "").trim();
      }
      return (gemini.messageText(el, "user") ?? "").trim();
    };

    const hasUserPromptContent = (el: HTMLElement): boolean =>
      typeof gemini.hasUserPromptContent === "function"
        ? gemini.hasUserPromptContent(el)
        : elementHasUserPromptContent(el, cleanUserText(el));

    const convBucket = (cid: string | null | undefined) =>
      normalizeConversationId(cid) || cid || NEW_CONV_BUCKET;

    const hydrateStorageMap = (
      storage: Storage | undefined | null,
      storageKey: string,
      target: Record<string, number>,
    ) => {
      try {
        if (!storage) return;
        const raw = storage.getItem(storageKey);
        if (!raw) return;
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (!parsed || typeof parsed !== "object") return;
        for (const [k, v] of Object.entries(parsed)) {
          if (isValidTimestampStorageKey(k) && typeof v === "number" && Number.isFinite(v) && v > 0) {
            target[k] = v;
          }
        }
      } catch {
        /* ignore */
      }
    };
    hydrateStorageMap(typeof localStorage !== "undefined" ? localStorage : null, LOCAL_RECENT_KEY, stamps);
    hydrateStorageMap(typeof localStorage !== "undefined" ? localStorage : null, LOCAL_RECENT_END_KEY, endStamps);
    hydrateStorageMap(typeof sessionStorage !== "undefined" ? sessionStorage : null, SESSION_RECENT_KEY, stamps);
    hydrateStorageMap(typeof sessionStorage !== "undefined" ? sessionStorage : null, SESSION_RECENT_END_KEY, endStamps);
    for (const [k, end] of Object.entries(endStamps)) {
      const start = stamps[k];
      if (start !== undefined && (end - start > MAX_RESPONSE_DURATION_MS || end < start - 5_000)) {
        delete endStamps[k];
      }
    }

    const writeBoundedStorageMap = (
      storage: Storage | undefined | null,
      storageKey: string,
      source: Record<string, number>,
      maxEntries: number,
    ) => {
      try {
        if (!storage) return;
        const entries = Object.entries(source).filter(([, v]) => Number.isFinite(v) && v > 0);
        entries.sort((a, b) => b[1] - a[1]);
        const out: Record<string, number> = {};
        for (const [k, v] of entries.slice(0, maxEntries)) out[k] = v;
        storage.setItem(storageKey, JSON.stringify(out));
      } catch {
        /* ignore quota / privacy errors */
      }
    };

    const writeSessionMap = (storageKey: string, source: Record<string, number>) => {
      writeBoundedStorageMap(
        typeof sessionStorage !== "undefined" ? sessionStorage : null,
        storageKey,
        source,
        SESSION_RECENT_MAX,
      );
    };

    const writeLocalMap = (storageKey: string, source: Record<string, number>) => {
      writeBoundedStorageMap(
        typeof localStorage !== "undefined" ? localStorage : null,
        storageKey,
        source,
        LOCAL_RECENT_MAX,
      );
    };

    const SESSION_CONV_ENDS_KEY = "ggpp:mt:conv-ends:v1";
    type RecentConvEndEntry = { startAt: number; endAt: number; subIndex: number; sourceKeys?: string[] };
    const recentConvTurnEnds = new Map<string, RecentConvEndEntry[]>();
    const persistRecentConvEnds = () => {
      try {
        if (typeof sessionStorage === "undefined" || !sessionStorage) return;
        const obj: Record<string, RecentConvEndEntry[]> = {};
        const entries = [...recentConvTurnEnds.entries()].slice(-24);
        for (const [ck, list] of entries) {
          obj[ck] = list.slice(-8);
        }
        sessionStorage.setItem(SESSION_CONV_ENDS_KEY, JSON.stringify(obj));
      } catch {
        /* ignore */
      }
    };
    try {
      if (typeof sessionStorage !== "undefined" && sessionStorage) {
        const raw = sessionStorage.getItem(SESSION_CONV_ENDS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as Record<string, RecentConvEndEntry[]>;
          if (parsed && typeof parsed === "object") {
            for (const [ck, list] of Object.entries(parsed)) {
              if (!Array.isArray(list)) continue;
              const clean = list.filter(
                (it) =>
                  it &&
                  typeof it.startAt === "number" &&
                  typeof it.endAt === "number" &&
                  it.endAt >= it.startAt &&
                  it.endAt - it.startAt <= MAX_RESPONSE_DURATION_MS,
              );
              if (clean.length > 0) recentConvTurnEnds.set(ck, clean.slice(-8));
            }
          }
        }
      }
    } catch {
      /* ignore */
    }
    const recordRecentConvEnd = (
      cid: string | null | undefined,
      startAt: number,
      endAt: number,
      subIndex = 0,
      sourceKeys: string[] = [],
    ) => {
      if (!Number.isFinite(startAt) || !Number.isFinite(endAt) || startAt <= 0 || endAt < startAt) return;
      if (endAt - startAt > MAX_RESPONSE_DURATION_MS) return;
      const bKey = normalizeConversationId(cid) || cid || NEW_CONV_BUCKET;
      const list = recentConvTurnEnds.get(bKey) ?? [];
      const cleanKeys = sourceKeys.filter((k) => typeof k === "string" && k.length > 0).slice(0, 8);
      const existingIdx = list.findIndex((it) => {
        if (it.subIndex !== subIndex || Math.abs(it.startAt - startAt) > 5_000) return false;
        if (cleanKeys.length > 0 && it.sourceKeys && it.sourceKeys.length > 0) {
          return cleanKeys.some((k) => it.sourceKeys!.includes(k));
        }
        return !it.sourceKeys || it.sourceKeys.length === 0 || cleanKeys.length === 0;
      });
      if (existingIdx >= 0) {
        if (endAt > list[existingIdx].endAt) list[existingIdx].endAt = endAt;
        if (cleanKeys.length > 0) {
          list[existingIdx].sourceKeys = Array.from(
            new Set([...(list[existingIdx].sourceKeys ?? []), ...cleanKeys]),
          ).slice(0, 8);
        }
      } else {
        list.push({ startAt, endAt, subIndex, ...(cleanKeys.length > 0 ? { sourceKeys: cleanKeys } : {}) });
        if (list.length > 8) list.splice(0, list.length - 8);
      }
      recentConvTurnEnds.set(bKey, list);
      persistRecentConvEnds();
    };

    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    let saveDirty = false;
    let endSaveDirty = false;
    let idbHydrated = false;
    let layoutEpoch = 1;
    let userScrolledSinceRoute = false;
    let routeLoadedAt = Date.now();
    let lastSendAt = 0;
    let unconsumedSendAt = 0;
    let lastSendIn: string | null = null;
    let activeReplyStart = 0;
    let activeReplyIn: string | null = null;
    let activeReplyTargetEl: HTMLElement | null = null;
    let pendingEndTimer: ReturnType<typeof setTimeout> | undefined;
    let relabelScheduled = false;
    let immediateRelabelQueued = false;
    let isRelabeling = false;
    let lastSettledSnap = "";
    let lastSettledEls: HTMLElement[] = [];
    let lastSettledModelCount = -1;

    const SESSION_TURN_RESTARTS_KEY = "ggpp:mt:turn-restarts:v1";
    type TurnRestartState = { floorMs: number; reason: TurnRestartReason };
    const turnRestartByConv = new Map<string, TurnRestartState>();
    const restartedEls = new WeakSet<HTMLElement>();
    let lastHandledRestartAt = 0;
    let lastInteractedModelEl: HTMLElement | null = null;
    let pendingInlineEditCandidate: {
      userEl: HTMLElement;
      inputEl: HTMLElement;
      touchedAt: number;
    } | null = null;

    const persistTurnRestarts = () => {
      try {
        if (typeof sessionStorage === "undefined" || !sessionStorage) return;
        const now = Date.now();
        const obj: Record<string, TurnRestartState> = {};
        for (const [ck, st] of [...turnRestartByConv.entries()].slice(-24)) {
          if (st && Number.isFinite(st.floorMs) && st.floorMs > 0 && now - st.floorMs <= MAX_RESPONSE_DURATION_MS) {
            obj[ck] = st;
          }
        }
        sessionStorage.setItem(SESSION_TURN_RESTARTS_KEY, JSON.stringify(obj));
      } catch {
        /* ignore */
      }
    };
    try {
      if (typeof sessionStorage !== "undefined" && sessionStorage) {
        const raw = sessionStorage.getItem(SESSION_TURN_RESTARTS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as Record<string, TurnRestartState>;
          const now = Date.now();
          if (parsed && typeof parsed === "object") {
            for (const [ck, st] of Object.entries(parsed)) {
              if (
                st &&
                typeof st.floorMs === "number" &&
                Number.isFinite(st.floorMs) &&
                st.floorMs > 0 &&
                now - st.floorMs <= MAX_RESPONSE_DURATION_MS &&
                (st.reason === "edit" || st.reason === "redo")
              ) {
                turnRestartByConv.set(ck, { floorMs: st.floorMs, reason: st.reason });
              }
            }
          }
        }
      }
    } catch {
      /* ignore */
    }

    const pruneMap = (map: Record<string, number>) => {
      const keys = Object.keys(map);
      if (keys.length > MAX_STORED_TIMESTAMPS) {
        keys
          .sort((a, b) => map[a] - map[b])
          .slice(0, keys.length - MAX_STORED_TIMESTAMPS)
          .forEach((k) => delete map[k]);
      }
    };

    const flushSave = () => {
      if (!saveDirty && !endSaveDirty) return;
      clearTimeout(saveTimer);
      saveTimer = undefined;
      writeSessionMap(SESSION_RECENT_KEY, stamps);
      writeSessionMap(SESSION_RECENT_END_KEY, endStamps);
      writeLocalMap(LOCAL_RECENT_KEY, stamps);
      writeLocalMap(LOCAL_RECENT_END_KEY, endStamps);
      if (!idbHydrated) return;
      if (saveDirty) {
        saveDirty = false;
        pruneMap(stamps);
        void ctx.data?.set?.("stamps", { ...stamps });
      }
      if (endSaveDirty) {
        endSaveDirty = false;
        pruneMap(endStamps);
        void ctx.data?.set?.("endStamps", { ...endStamps });
      }
    };

    const save = () => {
      saveDirty = true;
      writeSessionMap(SESSION_RECENT_KEY, stamps);
      clearTimeout(saveTimer);
      saveTimer = setTimeout(flushSave, 120);
    };

    const saveEnd = () => {
      endSaveDirty = true;
      writeSessionMap(SESSION_RECENT_END_KEY, endStamps);
      clearTimeout(saveTimer);
      saveTimer = setTimeout(flushSave, 120);
    };

    const refreshKnownSidebarIds = () => {
      try {
        if (!gemini.SEL?.conversationRow) return;
        for (const id of readSidebarConversations(document, gemini.SEL).byId.keys()) {
          knownSidebarConvIds.add(id);
        }
      } catch {
        /* ignore */
      }
    };
    refreshKnownSidebarIds();

    const rawMessages = () => gemini.messages({ includeSynthetic: true });

    const markCurrentDomAsColdLoaded = () => {
      try {
        for (const m of rawMessages()) {
          const snap = readIslandElementTurnSnapshot(m.el);
          if (!snap?.isActivelyStreaming) {
            coldLoadedEls.add(m.el);
          }
        }
      } catch {
        /* ignore */
      }
    };
    markCurrentDomAsColdLoaded();

    ctx.provide?.("messageTimestamps", {
      isHydrated: () => idbHydrated,
    });

    void Promise.all([
      Promise.resolve(ctx.data?.get?.<Record<string, number>>("stamps", {}) ?? {}),
      Promise.resolve(ctx.data?.get?.<Record<string, number>>("endStamps", {}) ?? {}),
    ])
      .then(([loaded, loadedEnd]) => {
        const sanitized = sanitizePersistedTimestampMaps(loaded, loadedEnd);
        for (const [k, v] of Object.entries(sanitized.stamps)) {
          if (stamps[k] === undefined) stamps[k] = v;
        }
        for (const [k, v] of Object.entries(sanitized.endStamps)) {
          if (endStamps[k] === undefined) endStamps[k] = v;
        }
        let purgedAfterMerge = false;
        for (const [k, end] of Object.entries(endStamps)) {
          const start = stamps[k];
          if (start !== undefined && (end - start > MAX_RESPONSE_DURATION_MS || end < start - 5_000)) {
            delete endStamps[k];
            purgedAfterMerge = true;
          }
        }
        if (sanitized.purgedStamps) saveDirty = true;
        if (sanitized.purgedEndStamps || purgedAfterMerge) endSaveDirty = true;
        idbHydrated = true;
        if (saveDirty || endSaveDirty) flushSave();
        relabel();
        (ctx as any).emit?.("ggpp:timestamps-hydrated");
      })
      .catch(() => {
        idbHydrated = true;
        if (saveDirty || endSaveDirty) flushSave();
        relabel();
        (ctx as any).emit?.("ggpp:timestamps-hydrated");
      });

    ctx.on("data:changed", ({ key: k, value }: { key: string; value: Record<string, number> }) => {
      if (!value || typeof value !== "object") return;
      if (k === "stamps") {
        const s = sanitizePersistedTimestampMaps(value, {});
        for (const [sk, sv] of Object.entries(s.stamps)) stamps[sk] = sv;
        relabel();
      } else if (k === "endStamps") {
        const s = sanitizePersistedTimestampMaps({}, value);
        for (const [ek, ev] of Object.entries(s.endStamps)) endStamps[ek] = ev;
        relabel();
      }
    });

    const setStyleVar = (el: HTMLElement, prop: string, val: string) => {
      let rec = styleCache.get(el);
      if (!rec) {
        rec = {};
        styleCache.set(el, rec);
      }
      // Verify the live inline style wasn't cleared by Angular/React re-render before trusting cache.
      const liveVal = el.style?.getPropertyValue?.(prop);
      if (rec[prop] === val && (liveVal === undefined || liveVal === val)) return;
      rec[prop] = val;
      el.style?.setProperty?.(prop, val);
    };

    const removeStyleVar = (el: HTMLElement, prop: string) => {
      const rec = styleCache.get(el);
      if (rec) delete rec[prop];
      el.style?.removeProperty?.(prop);
    };

    const collectElementStableIds = (
      el: HTMLElement,
      isUser: boolean,
      pairedFirstModelEl?: HTMLElement | null,
    ): { serverIds: string[]; clientIds: string[] } => {
      const snap = readIslandElementTurnSnapshot(el);
      const serverIds: string[] = [];
      const clientIds: string[] = [];
      const push = (arr: string[], raw: string | null | undefined) => {
        if (!raw) return;
        const cleaned = raw
          .replace(/^(?:message-content-id-|model-response-message-content[-_]?)/i, "")
          .trim();
        if (cleaned && isStableDomId(cleaned) && !arr.includes(cleaned)) arr.push(cleaned);
      };

      if (!isUser) {
        push(serverIds, snap?.responseId);
        push(serverIds, el.getAttribute?.("data-response-id"));
        push(serverIds, el.querySelector?.("[data-response-id]")?.getAttribute?.("data-response-id"));
        push(serverIds, gemini.responseId?.(el) ?? null);
      }
      push(serverIds, snap?.turnId);
      push(
        serverIds,
        el.getAttribute?.("data-highlight-to-ask-turn-id") ??
          el.querySelector?.("[data-highlight-to-ask-turn-id]")?.getAttribute?.("data-highlight-to-ask-turn-id"),
      );
      push(serverIds, el.getAttribute?.("data-turn-id"));
      push(serverIds, snap?.requestId);
      push(
        serverIds,
        el.getAttribute?.("data-model-response-turn-id") ??
          el.querySelector?.("[data-model-response-turn-id]")?.getAttribute?.("data-model-response-turn-id"),
      );
      push(serverIds, (el as any).id || el.getAttribute?.("id"));
      if (gemini.SEL?.conversationTurn) {
        const turnEl = el.closest?.<HTMLElement>(gemini.SEL.conversationTurn);
        push(serverIds, (turnEl as any)?.id || turnEl?.getAttribute?.("id"));
      }
      if (snap?.clientTurnId && !serverIds.includes(snap.clientTurnId)) {
        push(clientIds, snap.clientTurnId);
      }

      // Neon Island flat DOM `<section data-test-id="user-query">` carries no DOM turn-ID attributes of its own;
      // inherit the turn/request ID from its paired first `<model-response>` (namespaced under `:u` by caller).
      if (isUser && serverIds.length === 0 && pairedFirstModelEl) {
        const pSnap = readIslandElementTurnSnapshot(pairedFirstModelEl);
        push(serverIds, pSnap?.turnId);
        push(
          serverIds,
          pairedFirstModelEl.getAttribute?.("data-highlight-to-ask-turn-id") ??
            pairedFirstModelEl.querySelector?.("[data-highlight-to-ask-turn-id]")?.getAttribute?.("data-highlight-to-ask-turn-id"),
        );
        push(serverIds, pairedFirstModelEl.getAttribute?.("data-turn-id"));
        push(serverIds, pSnap?.requestId);
        push(
          serverIds,
          pairedFirstModelEl.getAttribute?.("data-model-response-turn-id") ??
            pairedFirstModelEl.querySelector?.("[data-model-response-turn-id]")?.getAttribute?.("data-model-response-turn-id"),
        );
        if (pSnap?.clientTurnId && !serverIds.includes(pSnap.clientTurnId)) {
          push(clientIds, pSnap.clientTurnId);
        }
      }
      return { serverIds, clientIds };
    };

    const resolveKey = (
      el: HTMLElement,
      msgs = rawMessages(),
      explicitRole?: "user" | "model",
      userHasSet?: WeakSet<HTMLElement>,
    ): ResolvedMsgKeyInfo | null => {
      const cid = gemini.route().conversationId;
      const bKey = convBucket(cid);
      const isUser = explicitRole ? explicitRole === "user" : el.matches(gemini.SEL.userQuery);
      const roleTag = isUser ? "u" : "m";

      let subIndex = 0;
      let ownerUserEl: HTMLElement | null = null;
      const earlierSiblingIds = new Set<string>();

      if (!isUser) {
        const group = resolveLogicalModelGroup(el, gemini);
        subIndex = group.subIndex;
        ownerUserEl = group.ownerUserEl;
        if (subIndex > 0) {
          for (let i = 0; i < subIndex && i < group.groupModels.length; i++) {
            const sib = collectElementStableIds(group.groupModels[i], false);
            for (const sid of sib.serverIds) earlierSiblingIds.add(sid);
            for (const cid2 of sib.clientIds) earlierSiblingIds.add(cid2);
          }
        }
      }

      const subSuffix = !isUser && subIndex > 0 ? `#${subIndex}` : "";
      let pairedFirstModelEl: HTMLElement | null = null;
      if (isUser) {
        const pos = msgs.findIndex((m) => m.el === el);
        if (pos >= 0 && pos + 1 < msgs.length && msgs[pos + 1].role === "model") {
          pairedFirstModelEl = msgs[pos + 1].el;
        }
      }
      const { serverIds, clientIds } = collectElementStableIds(el, isUser, pairedFirstModelEl);
      const permanentKeys: string[] = [];
      const stableKeys: string[] = [];

      const pushStable = (k: string, permanent: boolean) => {
        if (!isValidTimestampStorageKey(k)) return;
        if (permanent && !permanentKeys.includes(k)) permanentKeys.push(k);
        if (!stableKeys.includes(k)) stableKeys.push(k);
      };

      for (const id of serverIds) {
        const collides = !isUser && subIndex > 0 && earlierSiblingIds.has(id);
        const sfx = collides ? subSuffix : "";
        if (!isUser) {
          pushStable(`${id}${sfx}`, true);
          pushStable(`${id}:m${sfx}`, true);
        } else {
          pushStable(`${id}:u${sfx}`, true);
        }
        pushStable(`${bKey}:${roleTag}:id:${id}${sfx}`, true);
        const hex = normalizeTurnOrResponseHex(id);
        if (hex) {
          pushStable(`${bKey}:${roleTag}:hex:${hex}${sfx}`, true);
        }
        if (!collides && subSuffix) {
          if (!isUser) {
            pushStable(`${id}${subSuffix}`, true);
            pushStable(`${id}:m${subSuffix}`, true);
          }
          pushStable(`${bKey}:${roleTag}:id:${id}${subSuffix}`, true);
        }
      }

      for (const cidTok of clientIds) {
        const collides = !isUser && subIndex > 0 && earlierSiblingIds.has(cidTok);
        const sfx = collides ? subSuffix : "";
        if (!isUser) {
          pushStable(`${cidTok}${sfx}`, false);
          pushStable(`${cidTok}:m${sfx}`, false);
        } else {
          pushStable(`${cidTok}:u${sfx}`, false);
        }
        pushStable(`${bKey}:${roleTag}:id:${cidTok}${sfx}`, false);
      }

      const fallbackKeys: string[] = [];
      const fallbackBases: string[] = [];
      const newChatAltKeys: string[] = [];

      const computeUserOcc = (targetUserEl: HTMLElement): { norm: string; occ: number } => {
        const checkUser = (u: HTMLElement) => (userHasSet ? userHasSet.has(u) : hasUserPromptContent(u));
        const allUsers = msgs.filter((m) => m.role === "user" && checkUser(m.el)).map((m) => m.el);
        const uPos = allUsers.indexOf(targetUserEl);
        const norm = normalizePromptTextForHash(gemini.messageText(targetUserEl, "user") ?? "");
        let occ = 0;
        for (let i = 0; i < uPos; i++) {
          if (normalizePromptTextForHash(gemini.messageText(allUsers[i], "user") ?? "") === norm) occ++;
        }
        return { norm, occ };
      };

      if (isUser) {
        const { norm, occ } = computeUserOcc(el);
        const primary = buildUserFallbackKey(bKey, norm, occ);
        const base = buildUserFallbackKey(bKey, norm, 0);
        if (primary) fallbackKeys.push(primary);
        if (base) fallbackBases.push(base);
        if (bKey !== NEW_CONV_BUCKET) {
          const altPrimary = buildUserFallbackKey(NEW_CONV_BUCKET, norm, occ);
          const altBase = buildUserFallbackKey(NEW_CONV_BUCKET, norm, 0);
          if (altPrimary) newChatAltKeys.push(altPrimary);
          if (altBase && altBase !== altPrimary) newChatAltKeys.push(altBase);
        }
      } else {
        const ownerOccInfo = ownerUserEl ? computeUserOcc(ownerUserEl) : null;
        const ownerFb =
          ownerOccInfo && ownerOccInfo.norm
            ? buildUserFallbackKey(bKey, ownerOccInfo.norm, ownerOccInfo.occ)
            : null;
        const mText = normalizePromptTextForHash(gemini.messageText(el, "model") ?? "").slice(0, 240);
        let modelOcc = 0;
        if (mText) {
          const allModels = msgs.filter((m) => m.role === "model").map((m) => m.el);
          const mPos = allModels.indexOf(el);
          for (let i = 0; i < mPos; i++) {
            if (normalizePromptTextForHash(gemini.messageText(allModels[i], "model") ?? "").slice(0, 240) === mText) {
              modelOcc++;
            }
          }
        }
        const pairedModelFb = ownerFb
          ? buildModelFallbackKey({
              conversationId: bKey,
              pairedUserFallbackKey: ownerFb,
              subModelIndex: subIndex,
              modelText: mText,
            })
          : null;
        const textModelFb = mText
          ? buildModelFallbackKey({
              conversationId: bKey,
              subModelIndex: subIndex,
              modelText: mText,
              occurrence: modelOcc,
            })
          : null;
        const textBaseFb = mText
          ? buildModelFallbackKey({
              conversationId: bKey,
              subModelIndex: subIndex,
              modelText: mText,
              occurrence: 0,
            })
          : null;
        if (pairedModelFb) fallbackKeys.push(pairedModelFb);
        if (textModelFb && !fallbackKeys.includes(textModelFb)) fallbackKeys.push(textModelFb);
        if (textBaseFb) fallbackBases.push(textBaseFb);
        if (bKey !== NEW_CONV_BUCKET) {
          const newOwnerFb =
            ownerOccInfo && ownerOccInfo.norm
              ? buildUserFallbackKey(NEW_CONV_BUCKET, ownerOccInfo.norm, ownerOccInfo.occ)
              : null;
          const altPaired = newOwnerFb
            ? buildModelFallbackKey({
                conversationId: NEW_CONV_BUCKET,
                pairedUserFallbackKey: newOwnerFb,
                subModelIndex: subIndex,
                modelText: mText,
              })
            : null;
          const altText = mText
            ? buildModelFallbackKey({
                conversationId: NEW_CONV_BUCKET,
                subModelIndex: subIndex,
                modelText: mText,
                occurrence: modelOcc,
              })
            : null;
          if (altPaired) newChatAltKeys.push(altPaired);
          if (altText && !newChatAltKeys.includes(altText)) newChatAltKeys.push(altText);
        }
      }

      const isFallback = stableKeys.length === 0;
      const key = stableKeys[0] ?? fallbackKeys[0] ?? "";
      if (!key) return null;

      return {
        permanentKeys,
        stableKeys,
        fallbackKeys,
        fallbackBases,
        newChatAltKeys,
        key,
        isFallback,
        subIndex,
      };
    };

    const isModelFinalized = (el: HTMLElement): boolean => {
      const snap = readIslandElementTurnSnapshot(el);
      if (snap?.isTerminal) return true;
      if (snap?.isActivelyStreaming) return false;
      return responseHasFinalChrome(
        el,
        gemini.SEL?.responseActions ?? "message-actions",
        gemini.SEL?.error ?? ".error-message",
        gemini.SEL?.conversationTurn,
      );
    };

    const isTailModelActivelyGenerating = (el: HTMLElement, msgs: ReturnType<GeminiApi["messages"]>): boolean => {
      const snap = readIslandElementTurnSnapshot(el);
      if (snap?.isTerminal) return false;
      if (snap?.isActivelyStreaming) return true;
      const models = msgs.filter((m) => m.role === "model");
      const tailModel = models[models.length - 1]?.el ?? null;
      if (el !== tailModel) return false;
      if (typeof gemini.isReplyStreaming === "function" && gemini.isReplyStreaming()) {
        return !isModelFinalized(el);
      }
      if (!gemini.isGenerating()) return false;
      return !isModelFinalized(el);
    };

    const persistStartToInfo = (info: ResolvedMsgKeyInfo, val: number, replacePoisonedValue?: number) => {
      let dirty = false;
      for (const k of info.stableKeys) {
        if (stamps[k] !== val) {
          stamps[k] = val;
          dirty = true;
        }
      }
      if (persistFallbackTimestamp(stamps, info.fallbackKeys, info.fallbackBases, val, replacePoisonedValue)) {
        dirty = true;
      }
      if (dirty) save();
    };

    const persistEndToInfo = (info: ResolvedMsgKeyInfo, val: number, maxAllowedEnd?: number, overwrite = false) => {
      if (!Number.isFinite(val) || val <= 0) return;
      if (maxAllowedEnd !== undefined && val > maxAllowedEnd) return;
      let dirty = false;
      for (const k of info.stableKeys) {
        if (overwrite ? endStamps[k] !== val : (endStamps[k] === undefined || val > endStamps[k])) {
          endStamps[k] = val;
          dirty = true;
        }
      }
      for (const fk of info.fallbackKeys) {
        if (fk && (overwrite ? endStamps[fk] !== val : (endStamps[fk] === undefined || val > endStamps[fk]))) {
          endStamps[fk] = val;
          dirty = true;
        }
      }
      if (
        info.isFallback &&
        info.key &&
        (overwrite ? endStamps[info.key] !== val : (endStamps[info.key] === undefined || val > endStamps[info.key]))
      ) {
        endStamps[info.key] = val;
        dirty = true;
      }
      if (dirty) saveEnd();
    };

    const purgePrematureEndForElement = (
      el: HTMLElement | null | undefined,
      msgs = rawMessages(),
    ) => {
      if (!el) return;
      pendingEndStamps.delete(el);
      if (el.dataset?.ggppDurationMs) delete el.dataset.ggppDurationMs;
      const info = resolveKey(el, msgs, "model");
      if (!info) return;
      let dirty = false;
      for (const k of [...info.stableKeys, info.key, ...info.fallbackKeys]) {
        if (k && endStamps[k] !== undefined) {
          delete endStamps[k];
          dirty = true;
        }
      }
      if (dirty) saveEnd();
    };

    const purgeAllTimestampsForElement = (
      el: HTMLElement | null | undefined,
      role: "user" | "model",
      msgs = rawMessages(),
      protectedKeys?: Set<string>,
    ) => {
      if (!el) return;
      coldLoadedEls.delete(el);
      pendingStamps.delete(el);
      pendingEndStamps.delete(el);
      syncedLiveStartByEl.delete(el);
      if (el.dataset?.ggppStartMs) delete el.dataset.ggppStartMs;
      if (el.dataset?.ggppDurationMs) delete el.dataset.ggppDurationMs;
      el.removeAttribute?.("data-ggpp-start-ms");
      el.removeAttribute?.("data-ggpp-duration-ms");
      const info = resolveKey(el, msgs, role);
      if (!info) return;
      let dirtyStart = false;
      let dirtyEnd = false;
      const allKeys = [
        ...info.permanentKeys,
        ...info.stableKeys,
        info.key,
        ...info.fallbackKeys,
        ...info.fallbackBases,
        ...info.newChatAltKeys,
      ];
      for (const k of allKeys) {
        if (!k || protectedKeys?.has(k)) continue;
        if (stamps[k] !== undefined) {
          delete stamps[k];
          dirtyStart = true;
        }
        if (endStamps[k] !== undefined) {
          delete endStamps[k];
          dirtyEnd = true;
        }
      }
      if (dirtyStart) save();
      if (dirtyEnd) saveEnd();
    };

    const THOUGHT_TOGGLE_SEL = [
      "spark-thinking-steps .thinking-header",
      "model-thoughts .thoughts-header",
      ".thoughts-header-button",
      "[data-test-id='thoughts-header-button']",
      "[data-testid='structured-thinking-card-toggle']",
      "[data-test-id='structured-thinking-card-toggle']",
      "[data-testid='spark-thinking-steps-header']",
      "[data-test-id='spark-thinking-steps-header']",
      "[data-testid='chat-turn-thinking'] button[aria-expanded]",
      "[data-test-id='chat-turn-thinking'] button[aria-expanded]",
      "[data-testid='chat-turn-thinking'] [role='button'][aria-expanded]",
      "[data-test-id='chat-turn-thinking'] [role='button'][aria-expanded]",
      "[data-testid='structured-thinking-card'] button[aria-expanded]",
      "[data-test-id='structured-thinking-card'] button[aria-expanded]",
      "model-thoughts button[aria-expanded]",
      "thinking-overlay button[aria-expanded]",
      "[data-testid='subagents-status-row']",
      "[data-test-id='subagents-status-row']",
      "[data-testid='spark-acknowledgement-row']",
      "[data-test-id='spark-acknowledgement-row']",
    ].join(", ");

    const THINKING_CONTAINER_SEL = [
      "spark-thinking-steps",
      "model-thoughts",
      "thinking-overlay",
      "[data-testid='structured-thinking-card']",
      "[data-test-id='structured-thinking-card']",
      "[data-testid='spark-thinking-steps']",
      "[data-test-id='spark-thinking-steps']",
      "[data-testid='chat-turn-thinking']",
      "[data-test-id='chat-turn-thinking']",
      "[data-testid='subagents-status-row']",
      "[data-test-id='subagents-status-row']",
      "[data-testid='spark-acknowledgement-row']",
      "[data-test-id='spark-acknowledgement-row']",
    ].join(", ");

    const USER_MEDIA_NODE_SEL =
      "img, user-query-file-preview, .file-preview-container, .uploaded-file-preview, [data-testid='attachment-tile'], [data-test-id='attachment-tile'], .query-content > *, [data-testid='user-submitted-quotes'], [data-test-id='user-submitted-quotes'], [data-testid='user-submitted-quote'], [data-test-id='user-submitted-quote'], [data-ggpp-ci-row], .ggpp-ci-badge";

    const VISUALLY_HIDDEN_USER_MEDIA_SEL =
      ".cdk-visually-hidden, .sr-only, .visually-hidden, [class*='screen-reader' i], [data-testid*='screen-reader' i], [data-test-id*='screen-reader' i], [hidden], .ggpp-ci-sr";

    const computeModelAnchorState = (
      el: HTMLElement,
      activelyGenerating: boolean,
    ): { hasThinkingContainer: boolean; stateKey: string } => {
      const thoughtBtn = el.querySelector?.<HTMLElement>(THOUGHT_TOGGLE_SEL) ?? null;
      const hasThinkingContainer = Boolean(thoughtBtn || el.querySelector?.(THINKING_CONTAINER_SEL));
      const thoughtState = thoughtBtn
        ? `${thoughtBtn.tagName ?? ""}:${thoughtBtn.getAttribute?.("aria-expanded") ?? ""}:${thoughtBtn.previousElementSibling?.classList?.contains("ggpp-response-timer") ? "1" : "0"}:${thoughtBtn.nextElementSibling?.classList?.contains("ggpp-response-timer") ? "1" : "0"}:${thoughtBtn.querySelector?.(".ggpp-response-timer") ? "1" : "0"}`
        : "none";
      const hasLeadingDots = el.querySelector?.(
        "[data-testid*='thinking-dots' i], [data-test-id*='thinking-dots' i], [data-thinking-variant], [data-snowflake-stage], thinking-overlay, lottie-animation, mat-spinner, [class*='spinner' i], .snowflake-thinking-indicator",
      )
        ? "1"
        : "0";
      const mdEl = gemini.SEL?.modelText ? (el.querySelector?.<HTMLElement>(gemini.SEL.modelText) ?? null) : null;
      const hasModelText = mdEl
        ? mdEl.firstElementChild
          ? `2:${mdEl.firstElementChild.tagName ?? ""}`
          : "1"
        : "0";
      const stateKey = `${activelyGenerating ? "1" : "0"}|${hasThinkingContainer ? "1" : "0"}|${hasModelText}|${thoughtState}|${hasLeadingDots}`;
      return { hasThinkingContainer, stateKey };
    };

    const collectVisibleUserMediaState = (
      el: HTMLElement,
    ): { visibleMediaNodes: HTMLElement[]; stateKey: string } => {
      const rawMediaNodes = el.querySelectorAll?.<HTMLElement>(USER_MEDIA_NODE_SEL) ?? [];
      const visibleMediaNodes: HTMLElement[] = [];
      let loadedImgCount = 0;
      for (const m of rawMediaNodes) {
        const srAncestor = m.closest?.(VISUALLY_HIDDEN_USER_MEDIA_SEL) ?? null;
        if (srAncestor && srAncestor !== el) continue;
        visibleMediaNodes.push(m);
        if (m.tagName === "IMG" && ((m as HTMLImageElement).complete || (m as HTMLImageElement).naturalWidth > 0)) {
          loadedImgCount++;
        }
      }
      return {
        visibleMediaNodes,
        stateKey: `u|${visibleMediaNodes.length}|${loadedImgCount}`,
      };
    };

    const computeAnchorAlignment = (
      el: HTMLElement,
      isUser: boolean,
      activelyGenerating: boolean,
      pairedUserEl?: HTMLElement | null,
    ): Array<{ el: HTMLElement; prop: string; val: string }> => {
      const writes: Array<{ el: HTMLElement; prop: string; val: string }> = [];
      if (!isUser) {
        const { hasThinkingContainer, stateKey } = computeModelAnchorState(el, activelyGenerating);
        const width = el.offsetWidth ?? 0;
        const cached = width > 0 ? anchorCache.get(el) : undefined;
        const liveStart = el.style?.getPropertyValue?.("--ggpp-ts-start");
        const staleZeroWithThinking = cached?.start === 0 && hasThinkingContainer;
        const missingLiveStart = cached?.start !== undefined && cached.start !== null && liveStart === "";
        if (
          cached &&
          !staleZeroWithThinking &&
          !missingLiveStart &&
          cached.width === width &&
          cached.layoutEpoch === layoutEpoch &&
          cached.stateKey === stateKey &&
          cached.start !== null &&
          cached.start !== undefined &&
          !activelyGenerating
        ) {
          if (cached.start > 0 && width > 0) {
            lastAlignedColumn = { layoutEpoch, width, start: cached.start };
          }
          writes.push({ el, prop: "--ggpp-ts-start", val: `${cached.start}px` });
        } else if (typeof el.getBoundingClientRect === "function") {
          const box = el.getBoundingClientRect();
          const start = resolveModelTimestampStart(el, box.left, {
            modelText: gemini.SEL?.modelText ?? ".markdown",
            thoughts: gemini.SEL?.thoughts ?? "model-thoughts",
          });
          if (start !== null && start > 0) {
            if (width > 0) {
              lastAlignedColumn = { layoutEpoch, width, start };
              anchorCache.set(el, { width, layoutEpoch, stateKey, start });
            }
            writes.push({ el, prop: "--ggpp-ts-start", val: `${start}px` });
          } else {
            let columnFallback: number | null =
              width > 0 &&
              lastAlignedColumn &&
              lastAlignedColumn.layoutEpoch === layoutEpoch &&
              Math.abs(lastAlignedColumn.width - width) <= 4 &&
              lastAlignedColumn.start > 0
                ? lastAlignedColumn.start
                : null;
            if (columnFallback === null && (start === null || activelyGenerating || hasThinkingContainer)) {
              const refUserEl =
                pairedUserEl ??
                (gemini.SEL?.userQuery
                  ? el.parentElement?.querySelector?.<HTMLElement>(gemini.SEL.userQuery) ?? null
                  : null);
              if (refUserEl && typeof refUserEl.getBoundingClientRect === "function") {
                const uBox = refUserEl.getBoundingClientRect();
                if (box.width > 0 && uBox.width > 0 && uBox.width < box.width - 16) {
                  const uOffset = Math.round(uBox.left - box.left);
                  if (uOffset > 0 && uOffset <= Math.round(box.width * 0.45)) {
                    columnFallback = uOffset;
                  }
                }
              }
            }
            if (columnFallback !== null && columnFallback > 0 && (start === null || activelyGenerating || hasThinkingContainer)) {
              writes.push({ el, prop: "--ggpp-ts-start", val: `${columnFallback}px` });
              if (width > 0) anchorCache.delete(el);
            } else if (start === 0) {
              writes.push({ el, prop: "--ggpp-ts-start", val: "0px" });
              if (width > 0) anchorCache.set(el, { width, layoutEpoch, stateKey, start: 0 });
            } else if (width > 0) {
              anchorCache.set(el, { width, layoutEpoch, stateKey, start: null });
            }
          }
        }
      } else if (typeof el.getBoundingClientRect === "function") {
        const { visibleMediaNodes, stateKey } = collectVisibleUserMediaState(el);
        const width = el.offsetWidth ?? 0;
        const cached = width > 0 ? anchorCache.get(el) : undefined;
        const missingLiveUser =
          el.style?.getPropertyValue?.("--ggpp-ts-end") === "" ||
          el.style?.getPropertyValue?.("--ggpp-ts-top") === "";
        if (
          cached &&
          !missingLiveUser &&
          cached.width === width &&
          cached.layoutEpoch === layoutEpoch &&
          cached.stateKey === stateKey &&
          cached.endPx !== undefined &&
          cached.topPx !== undefined
        ) {
          writes.push(
            { el, prop: "--ggpp-ts-end", val: `${cached.endPx}px` },
            { el, prop: "--ggpp-ts-top", val: `${cached.topPx}px` },
          );
        } else {
          const box = el.getBoundingClientRect();
          const bubble = gemini.SEL?.userBubble ? el.querySelector?.<HTMLElement>(gemini.SEL.userBubble) : null;
          let topMost = Number.POSITIVE_INFINITY;
          let rightMost = Number.NEGATIVE_INFINITY;
          if (bubble && typeof bubble.getBoundingClientRect === "function") {
            const b = bubble.getBoundingClientRect();
            if (b.width > 0 && b.height > 0) {
              topMost = b.top;
              rightMost = b.right;
            }
          }
          for (const media of visibleMediaNodes) {
            if (typeof media.getBoundingClientRect !== "function") continue;
            const r = media.getBoundingClientRect();
            if (r.width <= 2 && r.height <= 2) continue;
            if (r.width <= 0 || r.height <= 0) continue;
            if (r.top < topMost) topMost = r.top;
            if (r.right > rightMost) rightMost = r.right;
          }
          if (Number.isFinite(topMost) && Number.isFinite(rightMost)) {
            const { endPx, topPx } = computeUserTimestampOffsets(box, topMost, rightMost);
            writes.push(
              { el, prop: "--ggpp-ts-end", val: `${endPx}px` },
              { el, prop: "--ggpp-ts-top", val: `${topPx}px` },
            );
            if (width > 0) anchorCache.set(el, { width, layoutEpoch, stateKey, endPx, topPx });
          }
        }
      }
      return writes;
    };

    const neighborVerifiedTimestamps = (
      idx: number,
      resolvedStarts: Array<number | undefined>,
    ): { prevT: number | undefined; nextT: number | undefined } => {
      let prevT: number | undefined;
      let nextT: number | undefined;
      for (let i = idx - 1; i >= 0; i--) {
        if (resolvedStarts[i] !== undefined) {
          prevT = resolvedStarts[i];
          break;
        }
      }
      for (let i = idx + 1; i < resolvedStarts.length; i++) {
        if (resolvedStarts[i] !== undefined) {
          nextT = resolvedStarts[i];
          break;
        }
      }
      if (prevT !== undefined && nextT !== undefined && nextT < prevT - 60_000) {
        nextT = undefined;
      }
      return { prevT, nextT };
    };

    function relabel() {
      relabelScheduled = false;
      immediateRelabelQueued = false;
      if (isRelabeling) return;
      isRelabeling = true;
      try {
      const cid = gemini.route().conversationId;
      const msgs = rawMessages();
      if (msgs.length === 0) return;

      preserveBottomPin(
        gemini.scroller?.(),
        () => {
          const now = Date.now();
          const showDate = ctx.settings?.showDate !== false;
          const hideOwn = ctx.settings?.hideOwnMessages === true;
          const infos: Array<ResolvedMsgKeyInfo | null> = new Array(msgs.length).fill(null);
          const snaps = msgs.map((m) => readIslandElementTurnSnapshot(m.el));
          const userHasContent = msgs.map((m) => (m.role === "user" ? hasUserPromptContent(m.el) : false));
          const userHasSet = new WeakSet<HTMLElement>();
          for (let i = 0; i < msgs.length; i++) {
            if (userHasContent[i]) userHasSet.add(msgs[i].el);
          }
          const starts: Array<number | undefined> = new Array(msgs.length).fill(undefined);

          const effectiveFiberTimestamps: Array<number | undefined> = new Array(msgs.length).fill(undefined);
          let maxPrevVerifiedTs: number | undefined;

          for (let i = 0; i < msgs.length; i++) {
            const m = msgs[i];
            const isUser = m.role === "user";
            if (isUser && !userHasContent[i]) continue;

            const info = resolveKey(m.el, msgs, m.role, userHasSet);
            infos[i] = info;
            const snap = snaps[i];

            let startVal = pendingStamps.get(m.el);
            if (!startVal && info && !info.isFallback) {
              const promoted = promoteAliasedStorageKeys(stamps, info.permanentKeys, info.stableKeys);
              if (promoted.promoted) save();
              startVal = promoted.value;
              const endPromoted = promoteAliasedStorageKeys(endStamps, info.permanentKeys, info.stableKeys);
              if (endPromoted.promoted) saveEnd();
            }

            const bKeyForRestart = normalizeConversationId(cid) || cid || NEW_CONV_BUCKET;
            const restartState = turnRestartByConv.get(bKeyForRestart);
            let lastContentUserIdxInRelabel = -1;
            for (let u = msgs.length - 1; u >= 0; u--) {
              if (msgs[u].role === "user" && userHasContent[u]) {
                lastContentUserIdxInRelabel = u;
                break;
              }
            }
            const isRestartedSubject = Boolean(
              restartState &&
                now - restartState.floorMs <= MAX_RESPONSE_DURATION_MS &&
                (restartedEls.has(m.el) ||
                  (lastContentUserIdxInRelabel >= 0 &&
                    (restartState.reason === "edit"
                      ? i >= lastContentUserIdxInRelabel
                      : !isUser && i > lastContentUserIdxInRelabel))),
            );
            const preserveUserBeforeRedo = Boolean(
              isUser &&
                i === lastContentUserIdxInRelabel &&
                restartState?.reason === "redo" &&
                startVal !== undefined &&
                startVal < restartState.floorMs - 2_000,
            );

            // Neon Island `<section data-test-id="user-query">` sits outside `<Qa.Provider value={Xo}>` (`xo === null`,
            // `snap.isTerminal === false`); inherit its paired first `<model-response>`'s authoritative `timestampMs`
            // when `user` lacks its own `timestampMs`, and also consult Angular `batchexecute` (`hNvQHb`) `turn[4]`
            // server timestamps captured in `parseModelInfo` when React Fiber metadata is absent.
            let rawFiberTs = typeof snap?.timestampMs === "number" && snap.timestampMs > 0 ? snap.timestampMs : undefined;
            if (rawFiberTs === undefined && info && (!isUser || !preserveUserBeforeRedo)) {
              for (const pk of info.permanentKeys) {
                const baseId = pk.replace(/(?::[um])?(?:#\d+)?$/, "");
                const rpcTs = getReplyModel(baseId)?.timestampMs;
                if (typeof rpcTs === "number" && rpcTs > 0) {
                  rawFiberTs = rpcTs;
                  break;
                }
              }
            }
            if (!isUser && info && info.subIndex > 0) {
              let ownerUserForSub = -1;
              for (let u = i - 1; u >= 0; u--) {
                if (msgs[u].role === "user" && userHasContent[u]) {
                  ownerUserForSub = u;
                  break;
                }
              }
              let maxSibStart: number | undefined;
              let maxSibEnd: number | undefined;
              for (let j = ownerUserForSub + 1; j < i; j++) {
                if (msgs[j].role !== "model") continue;
                const sibTs =
                  starts[j] ??
                  (typeof snaps[j]?.timestampMs === "number" && snaps[j]!.timestampMs! > 0
                    ? snaps[j]!.timestampMs
                    : undefined);
                if (sibTs !== undefined) {
                  if (maxSibStart === undefined || sibTs > maxSibStart) maxSibStart = sibTs;
                  if (rawFiberTs !== undefined && (Math.abs(rawFiberTs - sibTs) <= 1_000 || rawFiberTs < sibTs - 1_000)) {
                    rawFiberTs = undefined;
                  }
                }
                let sibEnd = pendingEndStamps.get(msgs[j].el);
                if (sibEnd === undefined && infos[j]) {
                  for (const sk of [...infos[j]!.stableKeys, infos[j]!.key, ...infos[j]!.fallbackKeys]) {
                    if (sk && endStamps[sk] !== undefined) {
                      sibEnd = endStamps[sk];
                      break;
                    }
                  }
                }
                if (
                  sibEnd === undefined &&
                  typeof snaps[j]?.responseTimestampMs === "number" &&
                  snaps[j]!.responseTimestampMs! > 0
                ) {
                  sibEnd = snaps[j]!.responseTimestampMs;
                }
                if (
                  sibEnd === undefined &&
                  sibTs !== undefined &&
                  typeof snaps[j]?.serverE2eMs === "number" &&
                  snaps[j]!.serverE2eMs! > 0
                ) {
                  sibEnd = sibTs + snaps[j]!.serverE2eMs!;
                }
                if (sibEnd !== undefined && (maxSibEnd === undefined || sibEnd > maxSibEnd)) {
                  maxSibEnd = sibEnd;
                }
              }

              // Self-heal `subIndex > 0` continuation replies whose stored `startVal` was previously
              // poisoned by an earlier sibling's shared parent `TurnContext.timestampMs` (e.g. `23:30 - 23:57`
              // with `5m 17s` timer after `23:30 - 23:45`, or `00:17` timestamp with `10m 0s` live timer at `00:33`).
              const poisonedByParentSibling =
                startVal !== undefined &&
                ((maxSibStart !== undefined && startVal <= maxSibStart + 1_000) ||
                  (maxSibEnd !== undefined && startVal < maxSibEnd - 2_000));
              if (poisonedByParentSibling) {
                const prevPoisonedSub = startVal!;
                const sibFloor = Math.max(maxSibStart ?? 0, maxSibEnd ?? 0);
                const badgeEl = m.el.querySelector?.<HTMLElement>(".ggpp-response-timer") ?? null;
                const badgeElapsedRaw = Number(badgeEl?.dataset?.elapsedMs ?? badgeEl?.getAttribute?.("data-elapsed-ms"));
                const validBadgeDur =
                  Number.isFinite(badgeElapsedRaw) &&
                  badgeElapsedRaw > 0 &&
                  badgeElapsedRaw <= MAX_RESPONSE_DURATION_MS
                    ? badgeElapsedRaw
                    : typeof snap?.serverE2eMs === "number" &&
                        snap.serverE2eMs > 0 &&
                        snap.serverE2eMs <= MAX_RESPONSE_DURATION_MS
                      ? snap.serverE2eMs
                      : undefined;

                let healedSubStart: number | undefined;
                if (isTailModelActivelyGenerating(m.el, msgs)) {
                  if (
                    activeReplyStart > sibFloor &&
                    isSameOrAdoptedConversation(activeReplyIn, cid) &&
                    now - activeReplyStart <= MAX_RESPONSE_DURATION_MS
                  ) {
                    healedSubStart = activeReplyStart;
                  } else if (validBadgeDur !== undefined && now - validBadgeDur >= sibFloor - 2_000) {
                    healedSubStart = now - validBadgeDur;
                  }
                } else {
                  let ownEnd = pendingEndStamps.get(m.el);
                  if (ownEnd === undefined) {
                    for (const ok of [...info.stableKeys, info.key, ...info.fallbackKeys]) {
                      if (ok && endStamps[ok] !== undefined) {
                        ownEnd = endStamps[ok];
                        break;
                      }
                    }
                  }
                  if (
                    ownEnd === undefined &&
                    typeof snap?.responseTimestampMs === "number" &&
                    snap.responseTimestampMs > 0
                  ) {
                    ownEnd = snap.responseTimestampMs;
                  }
                  if (
                    ownEnd !== undefined &&
                    validBadgeDur !== undefined &&
                    ownEnd - validBadgeDur >= sibFloor - 5_000
                  ) {
                    healedSubStart = Math.max(sibFloor, ownEnd - validBadgeDur);
                  }
                }

                startVal = healedSubStart;
                if (healedSubStart !== undefined) {
                  pendingStamps.set(m.el, healedSubStart);
                  persistStartToInfo(info, healedSubStart, prevPoisonedSub);
                } else {
                  pendingStamps.delete(m.el);
                  for (const pk of [...info.stableKeys, ...info.fallbackKeys]) {
                    if (pk && stamps[pk] === prevPoisonedSub) {
                      delete stamps[pk];
                      save();
                    }
                  }
                }
              }
            }
            if (
              rawFiberTs === undefined &&
              isUser &&
              !preserveUserBeforeRedo &&
              i + 1 < msgs.length &&
              msgs[i + 1].role === "model"
            ) {
              const pairedSnap = snaps[i + 1];
              if (typeof pairedSnap?.timestampMs === "number" && pairedSnap.timestampMs > 0) {
                rawFiberTs = pairedSnap.timestampMs;
              }
            }
            if (
              isRestartedSubject &&
              restartState &&
              rawFiberTs !== undefined &&
              rawFiberTs < restartState.floorMs - 2_000
            ) {
              rawFiberTs = undefined;
            }
            const fiberTs =
              rawFiberTs !== undefined &&
              (maxPrevVerifiedTs === undefined || rawFiberTs >= maxPrevVerifiedTs - 60_000)
                ? rawFiberTs
                : undefined;
            effectiveFiberTimestamps[i] = fiberTs;

            if (typeof fiberTs === "number" && fiberTs > 0) {
              if (startVal === undefined) {
                startVal = fiberTs;
                if (info) persistStartToInfo(info, fiberTs);
              } else if (Math.abs(startVal - fiberTs) > 90_000) {
                // Heal poisoned `pendingStamps` / `stamps` unconditionally (including live turns before reload where
                // `user-query` has `isTerminal === false` and `!coldLoadedEls.has(m.el)`).
                const prevPoisoned = startVal;
                startVal = fiberTs;
                if (pendingStamps.has(m.el)) pendingStamps.set(m.el, fiberTs);
                if (info) persistStartToInfo(info, fiberTs, prevPoisoned);
              }
              if (maxPrevVerifiedTs === undefined || fiberTs > maxPrevVerifiedTs) {
                maxPrevVerifiedTs = fiberTs;
              }
            } else if (startVal === undefined) {
              const preStamped = Number(m.el.dataset?.ggppStartMs);
              if (
                Number.isFinite(preStamped) &&
                preStamped > 100_000_000_000 &&
                preStamped <= now + 5_000 &&
                now - preStamped <= MAX_RESPONSE_DURATION_MS &&
                (maxPrevVerifiedTs === undefined || preStamped >= maxPrevVerifiedTs - 60_000)
              ) {
                startVal = preStamped;
              }
            }

            if (startVal !== undefined && info) {
              persistStartToInfo(info, startVal);
            }
            starts[i] = startVal;
          }

          const recentSend =
            lastSendAt > 0 && isSameOrAdoptedConversation(lastSendIn, cid) && now - lastSendAt <= 15_000;
          const hasPostLoadSend =
            lastSendAt >= routeLoadedAt && lastSendAt > 0 && isSameOrAdoptedConversation(lastSendIn, cid);

          for (let i = 0; i < msgs.length; i++) {
            const m = msgs[i];
            const isUser = m.role === "user";
            if (isUser && !userHasContent[i]) continue;
            const info = infos[i];
            const snap = snaps[i];
            if (!info) continue;

            const { prevT, nextT } = neighborVerifiedTimestamps(i, starts);
            const isTailUser =
              isUser &&
              !msgs.slice(i + 1).some((x, idx) => x.role === "user" && userHasContent[i + 1 + idx]);
            const pairedFirstModelIdx =
              isUser && i + 1 < msgs.length && msgs[i + 1].role === "model" ? i + 1 : -1;

            // Live newly-sent tail user prompt priority: never let an older identical prompt's
            // fallback text hash (e.g. 18:42) preempt a brand-new live send / actively streaming turn (20:40)!
            if (
              starts[i] === undefined &&
              isTailUser &&
              !coldLoadedEls.has(m.el) &&
              !snap?.isHistoricalColdLoad &&
              !snap?.isTerminal
            ) {
              const hasFollowingFinalizedModel = msgs
                .slice(i + 1)
                .some((x) => x.role === "model" && isModelFinalized(x.el));
              const hasFreshUnconsumedSend =
                unconsumedSendAt > 0 &&
                isSameOrAdoptedConversation(lastSendIn, cid) &&
                now - unconsumedSendAt <= 120_000 &&
                !hasFollowingFinalizedModel;
              const pairedModelStreaming =
                pairedFirstModelIdx >= 0 &&
                isTailModelActivelyGenerating(msgs[pairedFirstModelIdx].el, msgs);

              if (hasFreshUnconsumedSend || pairedModelStreaming) {
                const pairedStart =
                  pairedFirstModelIdx >= 0 ? starts[pairedFirstModelIdx] : undefined;
                const tLive =
                  hasFreshUnconsumedSend &&
                  (prevT === undefined || unconsumedSendAt >= prevT - 2_000)
                    ? unconsumedSendAt
                    : pairedStart !== undefined &&
                        (prevT === undefined || pairedStart > prevT + 1_000)
                      ? pairedStart - 1000
                      : activeReplyStart > 0 &&
                          isSameOrAdoptedConversation(activeReplyIn, cid) &&
                          now - activeReplyStart <= MAX_RESPONSE_DURATION_MS &&
                          (prevT === undefined || activeReplyStart > prevT + 1_000)
                        ? activeReplyStart - 1000
                        : now;
                unconsumedSendAt = 0;
                starts[i] = tLive;
                pendingStamps.set(m.el, tLive);
                persistStartToInfo(info, tLive);
              }
            }

            if (starts[i] === undefined) {
              const fbMatch = resolveConsistentFallbackFromStamps({
                stamps,
                primaryKeys: info.fallbackKeys,
                baseKeys: info.fallbackBases,
                newChatAltKeys: i <= 2 ? info.newChatAltKeys : [],
                prevTimestamp: prevT,
                nextTimestamp: nextT,
                pairedModelTimestamp:
                  pairedFirstModelIdx >= 0 ? starts[pairedFirstModelIdx] : undefined,
              });
              if (fbMatch) {
                starts[i] = fbMatch.timestamp;
                pendingStamps.set(m.el, fbMatch.timestamp);
                if (fbMatch.fromNewBucket) delete stamps[fbMatch.matchedKey];
                persistStartToInfo(info, fbMatch.timestamp);
              }
            }

            const restartForCheck = turnRestartByConv.get(
              normalizeConversationId(cid) || cid || NEW_CONV_BUCKET,
            );
            const hasAuthoritativeMatch =
              effectiveFiberTimestamps[i] !== undefined &&
              starts[i] !== undefined &&
              Math.abs(starts[i]! - effectiveFiberTimestamps[i]!) <= 90_000;
            if (starts[i] !== undefined && !hasAuthoritativeMatch) {
              if (isUser) {
                const isPreservedRedoOwner = Boolean(
                  isTailUser &&
                    restartForCheck?.reason === "redo" &&
                    starts[i]! < restartForCheck.floorMs - 2_000,
                );
                const nextModelT =
                  !isPreservedRedoOwner && pairedFirstModelIdx >= 0 ? starts[pairedFirstModelIdx] : undefined;
                const res = resolveUserStoredTimestamp({
                  stored: starts[i]!,
                  isFallback: info.isFallback,
                  inMessageList: true,
                  prevTimestamp: prevT,
                  nextTimestamp: isPreservedRedoOwner ? undefined : nextT,
                  pairedModelTimestamp: nextModelT,
                });
                starts[i] = res.timestamp;
                if (res.corrupted) {
                  if (res.timestamp !== undefined) {
                    pendingStamps.set(m.el, res.timestamp);
                    persistStartToInfo(info, res.timestamp);
                  } else {
                    pendingStamps.delete(m.el);
                  }
                }
              } else {
                const ownerIdx = (() => {
                  for (let j = i - 1; j >= 0; j--) if (msgs[j].role === "user") return j;
                  return -1;
                })();
                const isFirstModel = ownerIdx >= 0 && i === ownerIdx + 1;
                const isRedoneModel = Boolean(
                  restartForCheck?.reason === "redo" &&
                    (restartedEls.has(m.el) || starts[i]! >= restartForCheck.floorMs - 2_000),
                );
                const res = resolveModelStoredTimestamp({
                  stored: starts[i]!,
                  isFallback: info.isFallback,
                  inMessageList: true,
                  prevTimestamp: prevT,
                  nextTimestamp: nextT,
                  ownerUserTimestamp: ownerIdx >= 0 ? starts[ownerIdx] : undefined,
                  allowHealFromOwner: isFirstModel && !isRedoneModel,
                });
                starts[i] = res.timestamp;
                if (res.corrupted) {
                  if (res.timestamp !== undefined) {
                    pendingStamps.set(m.el, res.timestamp);
                    persistStartToInfo(info, res.timestamp);
                  } else {
                    pendingStamps.delete(m.el);
                  }
                }
              }
            }

            if (
              starts[i] === undefined &&
              !coldLoadedEls.has(m.el) &&
              !snap?.isHistoricalColdLoad &&
              !snap?.isTerminal
            ) {
              const isTailUser =
                isUser &&
                !msgs.slice(i + 1).some((x, idx) => x.role === "user" && userHasContent[i + 1 + idx]);
              const isTailModel = !isUser && !msgs.slice(i + 1).some((x) => x.role === "model");

              if (
                isTailUser &&
                shouldAutoStampLiveUserQuery({
                  isLastUserQuery: true,
                  isGenerating: gemini.isGenerating(),
                  now,
                  routeLoadedAt,
                  hasExistingStamp: false,
                  hasPostLoadSend:
                    hasPostLoadSend &&
                    !msgs.slice(i + 1).some((x) => x.role === "model" && isModelFinalized(x.el)),
                })
              ) {
                const tLive =
                  (recentSend || hasPostLoadSend) &&
                  lastSendAt > 0 &&
                  (prevT === undefined || lastSendAt >= prevT - 2_000)
                    ? lastSendAt
                    : now;
                unconsumedSendAt = 0;
                starts[i] = tLive;
                pendingStamps.set(m.el, tLive);
                persistStartToInfo(info, tLive);
              } else if (isTailModel) {
                const ownerUserIdx = (() => {
                  for (let j = i - 1; j >= 0; j--) if (msgs[j].role === "user") return j;
                  return -1;
                })();
                const pairedUserRecentlyStamped =
                  ownerUserIdx >= 0 &&
                  starts[ownerUserIdx] !== undefined &&
                  now - starts[ownerUserIdx]! <= MAX_RESPONSE_DURATION_MS;
                if (
                  shouldAutoStampLiveModelResponse({
                    isLastModelResponse: true,
                    isGenerating: isTailModelActivelyGenerating(m.el, msgs),
                    hasRecentSendOrReply:
                      recentSend ||
                      (activeReplyStart > 0 && isSameOrAdoptedConversation(activeReplyIn, cid)),
                    pairedUserRecentlyStamped,
                    now,
                    routeLoadedAt,
                    hasExistingStamp: false,
                    hasPostLoadSend: hasPostLoadSend && !isModelFinalized(m.el),
                  })
                ) {
                  const ownerStart = ownerUserIdx >= 0 ? starts[ownerUserIdx] : undefined;
                  const tLive =
                    activeReplyStart > 0 &&
                    isSameOrAdoptedConversation(activeReplyIn, cid) &&
                    now - activeReplyStart <= MAX_RESPONSE_DURATION_MS &&
                    (prevT === undefined || activeReplyStart >= prevT - 2_000) &&
                    (ownerStart === undefined || activeReplyStart >= ownerStart - 5_000)
                      ? activeReplyStart
                      : ownerStart !== undefined && now - ownerStart <= 120_000
                        ? Math.max(ownerStart, Math.min(now, ownerStart + 1_000))
                        : now;
                  starts[i] = tLive;
                  pendingStamps.set(m.el, tLive);
                  persistStartToInfo(info, tLive);
                }
              }
            }
          }

          // Post-loop paired `user <-> first model` consistency pass: self-heals any user prompt
          // whose paired model reply received its timestamp later in Loop 2 (or was previously
          // poisoned by a repeated-prompt hash collision such as 18:42 user vs 20:40 streaming reply).
          const restartForPostLoop = turnRestartByConv.get(
            normalizeConversationId(cid) || cid || NEW_CONV_BUCKET,
          );
          for (let i = 0; i < msgs.length; i++) {
            if (msgs[i].role !== "user" || !userHasContent[i]) continue;
            const isTailUserPost = !msgs
              .slice(i + 1)
              .some((x, idx) => x.role === "user" && userHasContent[i + 1 + idx]);
            if (
              isTailUserPost &&
              restartForPostLoop?.reason === "redo" &&
              starts[i] !== undefined &&
              starts[i]! < restartForPostLoop.floorMs - 2_000
            ) {
              continue;
            }
            const userMatchesFiber =
              effectiveFiberTimestamps[i] !== undefined &&
              starts[i] !== undefined &&
              Math.abs(starts[i]! - effectiveFiberTimestamps[i]!) <= 90_000;
            if (starts[i] === undefined || userMatchesFiber) continue;
            const pairedIdx = i + 1 < msgs.length && msgs[i + 1].role === "model" ? i + 1 : -1;
            const pairedModelT = pairedIdx >= 0 ? starts[pairedIdx] : undefined;
            if (pairedModelT === undefined) continue;
            const info = infos[i];
            if (!info) continue;
            const { prevT, nextT } = neighborVerifiedTimestamps(i, starts);
            const prevBeforeHeal = starts[i]!;
            const res = resolveUserStoredTimestamp({
              stored: prevBeforeHeal,
              isFallback: info.isFallback,
              inMessageList: true,
              prevTimestamp: prevT,
              nextTimestamp: nextT,
              pairedModelTimestamp: pairedModelT,
            });
            if (res.corrupted && res.timestamp !== undefined) {
              starts[i] = res.timestamp;
              pendingStamps.set(msgs[i].el, res.timestamp);
              persistStartToInfo(info, res.timestamp, prevBeforeHeal);
            }
          }

          const pendingAlignments: Array<{
            el: HTMLElement;
            isUser: boolean;
            activelyGenerating: boolean;
            text: string;
            pairedUserEl: HTMLElement | null;
          }> = [];
          for (let i = 0; i < msgs.length; i++) {
            const m = msgs[i];
            const isUser = m.role === "user";
            const el = m.el;

            if ((isUser && (!userHasContent[i] || hideOwn)) || starts[i] === undefined) {
              if (el.hasAttribute?.("data-ggpp-ts")) el.removeAttribute("data-ggpp-ts");
              if (el.dataset?.ggppTs) delete el.dataset.ggppTs;
              if (el.dataset?.ggppStartMs) delete el.dataset.ggppStartMs;
              if (el.dataset?.ggppDurationMs) delete el.dataset.ggppDurationMs;
              if (isUser) {
                removeStyleVar(el, "--ggpp-ts-end");
                removeStyleVar(el, "--ggpp-ts-top");
              } else {
                removeStyleVar(el, "--ggpp-ts-start");
              }
              continue;
            }

            const t = starts[i]!;
            const roundedStartMs = Math.round(t);
            const startMsStr = String(roundedStartMs);
            const startMsChanged = el.dataset.ggppStartMs !== startMsStr;
            if (startMsChanged) {
              el.dataset.ggppStartMs = startMsStr;
            }
            const info = infos[i];
            const activelyGenerating = !isUser && isTailModelActivelyGenerating(el, msgs);
            if (
              !isUser &&
              activelyGenerating &&
              (startMsChanged || syncedLiveStartByEl.get(el) !== roundedStartMs)
            ) {
              syncedLiveStartByEl.set(el, roundedStartMs);
              (ctx as any).emit?.("ggpp:response-start-sync", {
                el,
                startMs: roundedStartMs,
                conversationId: cid,
              });
            }
            let text: string;

            if (isUser) {
              text = formatMessageTimestamp(t, { showDate, now });
            } else {
              const { nextT: nextVerifiedT } = neighborVerifiedTimestamps(i, starts);
              const futureCeiling = now > t + 5_000 ? now + 5_000 : Number.POSITIVE_INFINITY;
              const nextTurnCeiling =
                nextVerifiedT !== undefined && nextVerifiedT > t + 5_000
                  ? nextVerifiedT + 5_000
                  : Number.POSITIVE_INFINITY;
              const maxValidEnd = Math.min(futureCeiling, nextTurnCeiling);

              let endT = pendingEndStamps.get(el);
              if (endT === undefined && info) {
                for (const k of [
                  ...info.stableKeys,
                  info.key,
                  ...info.fallbackKeys,
                  ...(i <= 2 ? info.newChatAltKeys : []),
                ]) {
                  if (k && endStamps[k] !== undefined) {
                    endT = endStamps[k];
                    break;
                  }
                }
                if (endT !== undefined && endT <= maxValidEnd && info.permanentKeys.length > 0) {
                  let promotedEnd = false;
                  for (const pk of info.permanentKeys) {
                    if (endStamps[pk] === undefined) {
                      endStamps[pk] = endT;
                      promotedEnd = true;
                    }
                  }
                  if (promotedEnd) saveEnd();
                }
              }
              // Purge impossible or future end timestamps (e.g. `23:25 - Dec 28 00:10` caused by stale prior-turn 44m 33s badge sync)
              if (
                endT !== undefined &&
                (endT - t > MAX_RESPONSE_DURATION_MS || endT < t - 5_000 || endT > maxValidEnd)
              ) {
                purgePrematureEndForElement(el, msgs);
                endT = undefined;
              }

              if (!activelyGenerating) {
                const snapCur = snaps[i];
                // Self-heal previously poisoned partial single-RPC `rawServerE2eMs` endStamps (e.g. 18:42 + 9.6s = 18:43 on a multi-minute MCP actuation turn)
                if (
                  endT !== undefined &&
                  snapCur?.isMultiStepActuationTurn &&
                  typeof snapCur.rawServerE2eMs === "number" &&
                  Math.abs(endT - t - snapCur.rawServerE2eMs) <= 50 &&
                  (typeof snapCur.responseTimestampMs !== "number" ||
                    snapCur.responseTimestampMs > endT + 5_000)
                ) {
                  purgePrematureEndForElement(el, msgs);
                  endT = undefined;
                }

                // Self-heal endStamps previously fabricated from conversation-level `ClientConversation.timestamp`
                // (`11:21 - 13:48`) or inflated single-RPC cold-load timestamps.
                const isFabricatedConvEnd =
                  endT !== undefined &&
                  snapCur?.responseTimestampMs === undefined &&
                  typeof snapCur?.conversationUpdatedTimestampMs === "number" &&
                  endT - t > 60_000 &&
                  Math.abs(endT - snapCur.conversationUpdatedTimestampMs) <= 50;
                const isInflatedSingleRpcEnd =
                  endT !== undefined &&
                  Boolean(snapCur?.hasFiberMeta) &&
                  !snapCur?.isMultiStepActuationTurn &&
                  snapCur?.responseTimestampMs === undefined &&
                  typeof snapCur?.serverE2eMs === "number" &&
                  snapCur.serverE2eMs > 0 &&
                  endT - t > Math.max(snapCur.serverE2eMs * 4, snapCur.serverE2eMs + 60_000);
                if (isFabricatedConvEnd || isInflatedSingleRpcEnd) {
                  purgePrematureEndForElement(el, msgs);
                  endT = undefined;
                }

                // Authoritative Relay response completion timestamp (`response.responseTimestampMicros / 1000`)
                // Always takes precedence and self-heals stale/inflated persisted endStamps in BOTH directions.
                if (
                  typeof snapCur?.responseTimestampMs === "number" &&
                  snapCur.responseTimestampMs > t &&
                  snapCur.responseTimestampMs <= maxValidEnd &&
                  snapCur.responseTimestampMs - t <= MAX_RESPONSE_DURATION_MS &&
                  (endT === undefined || Math.abs(snapCur.responseTimestampMs - endT) > 5_000)
                ) {
                  endT = snapCur.responseTimestampMs;
                  if (info) persistEndToInfo(info, snapCur.responseTimestampMs, maxValidEnd, true);
                }

                // Bridge `(convId, startAt)` across `punctualRefresh` ID swaps & `gemini:response-elsewhere` background completions
                if (endT === undefined && info) {
                  const bKey = normalizeConversationId(cid) || cid || NEW_CONV_BUCKET;
                  const recentList = recentConvTurnEnds.get(bKey);
                  if (recentList) {
                    const matched = recentList.find((it) => {
                      if (
                        it.subIndex !== info.subIndex ||
                        Math.abs(it.startAt - t) > 5_000 ||
                        it.endAt <= t ||
                        it.endAt > maxValidEnd
                      ) {
                        return false;
                      }
                      if (it.sourceKeys && it.sourceKeys.length > 0) {
                        const ownedByOtherConnectedTurn = msgs.some((otherMsg, otherIdx) => {
                          if (otherIdx === i || otherMsg.role !== "model" || otherMsg.el.isConnected === false) {
                            return false;
                          }
                          return infos[otherIdx]?.stableKeys.some((sk) => it.sourceKeys!.includes(sk)) ?? false;
                        });
                        if (ownedByOtherConnectedTurn) return false;
                      } else {
                        const claimedByLaterMatchingTurn = msgs.slice(i + 1).some((laterMsg, offset) => {
                          if (laterMsg.role !== "model") return false;
                          const laterStart = starts[i + 1 + offset];
                          return laterStart !== undefined && Math.abs(laterStart - it.startAt) <= 5_000;
                        });
                        if (claimedByLaterMatchingTurn) return false;
                      }
                      return true;
                    });
                    if (matched) {
                      endT = matched.endAt;
                      persistEndToInfo(info, endT, maxValidEnd);
                    }
                  }
                }

                // Optional debugInfo LM-prefix anchor (`Completed At: <ISO>` + final RPC `e2eMs`) for historical multi-step turns
                if (
                  endT === undefined &&
                  typeof snapCur?.debugCompletionTimestampMs === "number" &&
                  snapCur.debugCompletionTimestampMs > t &&
                  snapCur.debugCompletionTimestampMs <= maxValidEnd &&
                  snapCur.debugCompletionTimestampMs - t <= MAX_RESPONSE_DURATION_MS
                ) {
                  endT = snapCur.debugCompletionTimestampMs;
                  if (info) persistEndToInfo(info, endT, maxValidEnd);
                }

                // Note: Never derive turn end timestamp from `ClientConversation.timestamp` (`conversationUpdatedTimestampMs`),
                // which updates whenever a conversation is marked read, opened, pinned, or renamed hours later (`11:21 -> 13:48`).

                // Automated same-group continuation / subagent-wakeup boundary (e.g. `08:56` `Finished thinking >`
                // followed immediately by `09:02` with NO real user prompt in between): `turn_A` completed right
                // when `turn_B` was triggered! Guarded by an explicit preceding user prompt in the group and
                // non-distinct `conversationTurn` containers so orphan/legacy `[model1, model2]` lists never merge.
                if (endT === undefined) {
                  let hasOwnerUserInGroup = false;
                  for (let u = i - 1; u >= 0; u--) {
                    if (msgs[u].role === "user" && userHasContent[u]) {
                      hasOwnerUserInGroup = true;
                      break;
                    }
                  }
                  if (hasOwnerUserInGroup) {
                    let nextSameGroupModelStart: number | undefined;
                    let nextSameGroupModelEl: HTMLElement | null = null;
                    for (let k = i + 1; k < msgs.length; k++) {
                      if (msgs[k].role === "user") {
                        if (userHasContent[k]) break;
                        continue;
                      }
                      if (msgs[k].role === "model") {
                        nextSameGroupModelStart = starts[k];
                        nextSameGroupModelEl = msgs[k].el;
                        break;
                      }
                    }
                    const turnSel = gemini.SEL?.conversationTurn ?? "";
                    const wrapCur = turnSel && typeof el.closest === "function" ? el.closest(turnSel) : null;
                    const wrapNext =
                      turnSel && nextSameGroupModelEl && typeof nextSameGroupModelEl.closest === "function"
                        ? nextSameGroupModelEl.closest(turnSel)
                        : null;
                    const sameTurnContainer = !wrapCur || !wrapNext || wrapCur === wrapNext;
                    if (
                      sameTurnContainer &&
                      typeof nextSameGroupModelStart === "number" &&
                      nextSameGroupModelStart > t + 500 &&
                      nextSameGroupModelStart <= maxValidEnd &&
                      nextSameGroupModelStart - t <= MAX_RESPONSE_DURATION_MS
                    ) {
                      endT = nextSameGroupModelStart;
                      if (info) persistEndToInfo(info, endT, maxValidEnd);
                    }
                  }
                }

                const doneBadge = el.querySelector?.<HTMLElement>('.ggpp-response-timer[data-state="done"]');
                const badgeElapsed = Number(doneBadge?.dataset?.elapsedMs);
                const badgeSource =
                  doneBadge?.dataset?.timerSource ?? doneBadge?.getAttribute?.("data-timer-source") ?? "";
                const badgeIsPoisonedPartialE2e =
                  Boolean(snapCur?.isMultiStepActuationTurn) &&
                  typeof snapCur?.rawServerE2eMs === "number" &&
                  Math.abs(badgeElapsed - snapCur.rawServerE2eMs) <= 50;
                const lockedEnd = Number.isFinite(badgeElapsed) ? t + badgeElapsed : Number.POSITIVE_INFINITY;
                const badgeImpliesFuture = lockedEnd > maxValidEnd;

                if (
                  Number.isFinite(badgeElapsed) &&
                  badgeElapsed > 0 &&
                  badgeElapsed <= MAX_RESPONSE_DURATION_MS &&
                  !badgeIsPoisonedPartialE2e &&
                  !badgeImpliesFuture
                ) {
                  // Never shrink a valid recorded `endT` downward to a late-reset short badge (e.g. `22:51 - 23:37` vs `2.1s`),
                  // and never stretch `endT` into the future (`lockedEnd <= maxValidEnd`)!
                  const canSyncWithBadge =
                    endT === undefined ||
                    (badgeSource !== "fallback" && lockedEnd > endT + 30_000);
                  if (canSyncWithBadge) {
                    endT = lockedEnd;
                    if (info) persistEndToInfo(info, lockedEnd, maxValidEnd);
                  }
                } else if (
                  endT === undefined &&
                  typeof snapCur?.serverE2eMs === "number" &&
                  snapCur.serverE2eMs > 0 &&
                  snapCur.serverE2eMs <= MAX_RESPONSE_DURATION_MS &&
                  t + snapCur.serverE2eMs <= maxValidEnd
                ) {
                  endT = t + snapCur.serverE2eMs;
                }
              } else {
                endT = undefined;
              }

              text = formatMessageTimestampRange(t, endT, {
                showDate,
                now,
                inProgress: activelyGenerating,
              });

              if (
                !activelyGenerating &&
                endT !== undefined &&
                endT > t &&
                endT <= maxValidEnd &&
                endT - t <= MAX_RESPONSE_DURATION_MS
              ) {
                const durStr = String(Math.round(endT - t));
                if (el.dataset.ggppDurationMs !== durStr) {
                  el.dataset.ggppDurationMs = durStr;
                  (ctx as any).emit?.("ggpp:response-duration", { el, durationMs: Math.round(endT - t) });
                }
              } else if (el.dataset?.ggppDurationMs) {
                delete el.dataset.ggppDurationMs;
              }
            }

            let pairedUserEl: HTMLElement | null = null;
            if (!isUser) {
              for (let u = i - 1; u >= 0; u--) {
                if (msgs[u].role === "user") {
                  pairedUserEl = msgs[u].el;
                  break;
                }
              }
            }
            pendingAlignments.push({ el, isUser, activelyGenerating, text, pairedUserEl });
          }

          // Pure layout-read phase before DOM attribute/style writes to prevent read-after-write reflows.
          // Always apply `--ggpp-ts-start` / `--ggpp-ts-end` / `--ggpp-ts-top` inline style vars BEFORE
          // setting `data-ggpp-ts` so `::before` lands at its aligned column directly on Frame 0.
          const styleWrites: Array<{ el: HTMLElement; prop: string; val: string }> = [];
          for (let i = 0; i < pendingAlignments.length; i++) {
            const item = pendingAlignments[i];
            styleWrites.push(
              ...computeAnchorAlignment(item.el, item.isUser, item.activelyGenerating, item.pairedUserEl),
            );
          }
          for (let i = 0; i < styleWrites.length; i++) {
            setStyleVar(styleWrites[i].el, styleWrites[i].prop, styleWrites[i].val);
          }
          for (let i = 0; i < pendingAlignments.length; i++) {
            const { el, text } = pendingAlignments[i];
            if (el.dataset.ggppTs !== text) {
              el.dataset.ggppTs = text;
              el.setAttribute?.("data-ggpp-ts", text);
            }
          }

          lastSettledSnap = `${cid ?? ""}|${layoutEpoch}|${showDate ? 1 : 0}|${hideOwn ? 1 : 0}`;
          lastSettledEls = msgs.map((m) => m.el);
          lastSettledModelCount = msgs.reduce((n, m) => n + (m.role === "model" ? 1 : 0), 0);
        },
        { thresholdPx: 140, userScrolled: userScrolledSinceRoute },
      );
      } finally {
        isRelabeling = false;
      }
    }

    const scheduleImmediateRelabel = () => {
      lastSettledSnap = "";
      if (immediateRelabelQueued || isRelabeling) return;
      immediateRelabelQueued = true;
      ctx.setTimeout(() => {
        if (!immediateRelabelQueued) return;
        relabel();
      }, 0);
    };

    const scheduleRelabel = () => {
      lastSettledSnap = "";
      if (relabelScheduled) return;
      relabelScheduled = true;
      ctx.setTimeout(relabel, 60);
    };

    const cancelPendingEnd = () => {
      if (pendingEndTimer !== undefined) {
        clearTimeout(pendingEndTimer);
        pendingEndTimer = undefined;
      }
    };

    const onSend = () => {
      const now = Date.now();
      const cid = gemini.route().conversationId;
      lastSendAt = now;
      unconsumedSendAt = now;
      lastSendIn = cid;
      activeReplyStart = 0;
      activeReplyTargetEl = null;
      pendingInlineEditCandidate = null;
      const bKeySend = normalizeConversationId(cid) || cid || NEW_CONV_BUCKET;
      if (turnRestartByConv.delete(bKeySend)) {
        persistTurnRestarts();
      }
      cancelPendingEnd();

      // Unfreeze tail unfinalized user query if pre-mounted right before send
      const msgs = rawMessages();
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i].role === "model" && isModelFinalized(msgs[i].el)) break;
        if (msgs[i].role === "user" && hasUserPromptContent(msgs[i].el)) {
          coldLoadedEls.delete(msgs[i].el);
          break;
        }
      }
      scheduleImmediateRelabel();
    };

    const handleTurnRestart = (payload: TurnRestartPayload) => {
      const nowRestart = payload?.startedAt && payload.startedAt > 0 ? payload.startedAt : Date.now();
      if (Math.abs(nowRestart - lastHandledRestartAt) < 250 && lastHandledRestartAt > 0) return;
      lastHandledRestartAt = nowRestart;
      pendingInlineEditCandidate = null;
      cancelPendingEnd();

      const cid = payload?.conversationId !== undefined ? payload.conversationId : gemini.route().conversationId;
      const bKey = normalizeConversationId(cid) || cid || NEW_CONV_BUCKET;
      const reason: TurnRestartReason = payload?.reason === "redo" ? "redo" : "edit";

      lastSendAt = nowRestart;
      unconsumedSendAt = reason === "edit" ? nowRestart : 0;
      lastSendIn = cid;
      activeReplyStart = nowRestart;
      activeReplyIn = cid;
      turnRestartByConv.set(bKey, { floorMs: nowRestart, reason });
      persistTurnRestarts();

      const msgs = rawMessages();
      const collectProtectedBefore = (cutIdx: number): Set<string> => {
        const prot = new Set<string>();
        for (let j = 0; j < cutIdx && j < msgs.length; j++) {
          const inf = resolveKey(msgs[j].el, msgs, msgs[j].role);
          if (!inf) continue;
          for (const k of [
            ...inf.permanentKeys,
            ...inf.stableKeys,
            inf.key,
            ...inf.fallbackKeys,
            ...inf.fallbackBases,
            ...inf.newChatAltKeys,
          ]) {
            if (k) prot.add(k);
          }
        }
        return prot;
      };

      if (reason === "edit") {
        let cutIdx = payload?.userEl
          ? msgs.findIndex(
              (m) =>
                m.role === "user" &&
                (m.el === payload.userEl || payload.userEl!.contains(m.el) || m.el.contains(payload.userEl!)),
            )
          : -1;
        if (cutIdx < 0) {
          for (let j = msgs.length - 1; j >= 0; j--) {
            if (msgs[j].role === "user" && hasUserPromptContent(msgs[j].el)) {
              cutIdx = j;
              break;
            }
          }
        }
        const prot = collectProtectedBefore(cutIdx >= 0 ? cutIdx : msgs.length);
        let prevCutStartFloor = Number.POSITIVE_INFINITY;
        if (cutIdx >= 0) {
          for (let j = cutIdx; j < msgs.length; j++) {
            const ds = Number(msgs[j].el.dataset?.ggppStartMs);
            const mem = pendingStamps.get(msgs[j].el);
            const cand = mem ?? (Number.isFinite(ds) && ds > 100_000_000_000 ? ds : undefined);
            if (cand !== undefined && cand < prevCutStartFloor) prevCutStartFloor = cand;
            purgeAllTimestampsForElement(msgs[j].el, msgs[j].role, msgs, prot);
          }
          const targetUser = msgs[cutIdx].el;
          restartedEls.add(targetUser);
          pendingStamps.set(targetUser, nowRestart);
          targetUser.dataset.ggppStartMs = String(Math.round(nowRestart));
          const uInfo = resolveKey(targetUser, msgs, "user");
          if (uInfo) persistStartToInfo(uInfo, nowRestart);

          if (cutIdx + 1 < msgs.length && msgs[cutIdx + 1].role === "model") {
            const pairedModel = msgs[cutIdx + 1].el;
            restartedEls.add(pairedModel);
            activeReplyTargetEl = pairedModel;
            pendingStamps.set(pairedModel, nowRestart);
            pairedModel.dataset.ggppStartMs = String(Math.round(nowRestart));
            const mInfo = resolveKey(pairedModel, msgs, "model");
            if (mInfo) persistStartToInfo(mInfo, nowRestart);
          } else {
            activeReplyTargetEl = null;
          }
        }
        const prevEnds = recentConvTurnEnds.get(bKey);
        if (prevEnds && prevEnds.length > 0) {
          const threshold = Number.isFinite(prevCutStartFloor) ? prevCutStartFloor - 5_000 : 0;
          const filtered = threshold > 0 ? prevEnds.filter((it) => it.startAt < threshold) : [];
          if (filtered.length > 0) recentConvTurnEnds.set(bKey, filtered);
          else recentConvTurnEnds.delete(bKey);
          persistRecentConvEnds();
        }
      } else {
        let cutIdx = payload?.modelEl
          ? msgs.findIndex(
              (m) =>
                m.role === "model" &&
                (m.el === payload.modelEl || payload.modelEl!.contains(m.el) || m.el.contains(payload.modelEl!)),
            )
          : -1;
        if (cutIdx < 0) {
          for (let j = msgs.length - 1; j >= 0; j--) {
            if (msgs[j].role === "model") {
              cutIdx = j;
              break;
            }
          }
        }
        const prot = collectProtectedBefore(cutIdx >= 0 ? cutIdx : msgs.length);
        let prevCutStartFloor = Number.POSITIVE_INFINITY;
        if (cutIdx >= 0) {
          for (let j = cutIdx; j < msgs.length; j++) {
            const ds = Number(msgs[j].el.dataset?.ggppStartMs);
            const mem = pendingStamps.get(msgs[j].el);
            const cand = mem ?? (Number.isFinite(ds) && ds > 100_000_000_000 ? ds : undefined);
            if (cand !== undefined && cand < prevCutStartFloor) prevCutStartFloor = cand;
            purgeAllTimestampsForElement(msgs[j].el, msgs[j].role, msgs, prot);
          }
          const targetModel = msgs[cutIdx].el;
          restartedEls.add(targetModel);
          activeReplyTargetEl = targetModel;
          pendingStamps.set(targetModel, nowRestart);
          targetModel.dataset.ggppStartMs = String(Math.round(nowRestart));
          const mInfo = resolveKey(targetModel, msgs, "model");
          if (mInfo) persistStartToInfo(mInfo, nowRestart);
        }
        const prevEnds = recentConvTurnEnds.get(bKey);
        if (prevEnds && prevEnds.length > 0) {
          const threshold = Number.isFinite(prevCutStartFloor) ? prevCutStartFloor - 5_000 : 0;
          const filtered = threshold > 0 ? prevEnds.filter((it) => it.startAt < threshold) : [];
          if (filtered.length > 0) recentConvTurnEnds.set(bKey, filtered);
          else recentConvTurnEnds.delete(bKey);
          persistRecentConvEnds();
        }
      }

      lastSettledSnap = "";
      relabel();
    };

    ctx.on("gemini:send", onSend);
    ctx.on("gemini:turn-restart", (p: TurnRestartPayload) => handleTurnRestart(p));

    document.addEventListener(
      "keydown",
      (e: KeyboardEvent) => {
        const target = e.target as HTMLElement | null;
        const inlineEditUserEl = isInlineUserEditInput(target, gemini.SEL?.userQuery);
        if (inlineEditUserEl && target) {
          if (e.key === "Escape") {
            pendingInlineEditCandidate = null;
          } else {
            const inlineInputEl =
              target.closest?.<HTMLElement>(
                "textarea, [contenteditable='true'], [contenteditable=''], [contenteditable='plaintext-only']",
              ) ?? target;
            pendingInlineEditCandidate = {
              userEl: inlineEditUserEl,
              inputEl: inlineInputEl,
              touchedAt: Date.now(),
            };
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && !e.isComposing) {
              ctx.setTimeout(() => {
                if (
                  pendingInlineEditCandidate?.userEl === inlineEditUserEl &&
                  (!inlineInputEl.isConnected || gemini.isGenerating())
                ) {
                  handleTurnRestart({
                    conversationId: gemini.route().conversationId,
                    reason: "edit",
                    userEl: inlineEditUserEl,
                    modelEl: null,
                    startedAt: Date.now(),
                  });
                }
              }, 60);
            }
          }
          return;
        }
        const ed = gemini.editor?.() ?? null;
        const inEditor = Boolean(
          (ed && target instanceof Node && ed.contains(target)) ||
            target?.isContentEditable ||
            target?.tagName === "TEXTAREA" ||
            target?.tagName === "INPUT",
        );
        if (inEditor) {
          if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
            onSend();
          }
          return;
        }
        if (
          e.key === "PageUp" ||
          e.key === "PageDown" ||
          e.key === "Home" ||
          e.key === "End" ||
          e.key === "ArrowUp" ||
          e.key === "ArrowDown"
        ) {
          if (gemini.scroller?.()) userScrolledSinceRoute = true;
        }
      },
      { capture: true, signal: ctx.signal },
    );

    document.addEventListener(
      "wheel",
      () => {
        userScrolledSinceRoute = true;
      },
      { capture: true, passive: true, signal: ctx.signal },
    );

    document.addEventListener(
      "click",
      (e: MouseEvent) => {
        const el = eventElement(e.target);
        if (!el) return;
        const clickedModel = gemini.SEL?.modelResponse ? el.closest?.<HTMLElement>(gemini.SEL.modelResponse) : null;
        if (clickedModel) lastInteractedModelEl = clickedModel;
        if (isInlineUserEditCancelButton(el, gemini.SEL?.userQuery)) {
          pendingInlineEditCandidate = null;
          return;
        }
        if (!e.defaultPrevented) {
          const editSubmitUser = detectInlineEditSubmitClick(el, gemini.SEL?.userQuery);
          if (editSubmitUser) {
            handleTurnRestart({
              conversationId: gemini.route().conversationId,
              reason: "edit",
              userEl: editSubmitUser,
              modelEl: null,
              startedAt: Date.now(),
            });
            return;
          }
          const redoHit = detectModelRedoClick(el, {
            modelResponseSel: gemini.SEL?.modelResponse,
            lastInteractedModelEl,
            getAllModels: () => (gemini.SEL?.modelResponse ? gemini.qa(gemini.SEL.modelResponse) : []),
          });
          if (redoHit) {
            handleTurnRestart({
              conversationId: gemini.route().conversationId,
              reason: "redo",
              userEl: null,
              modelEl: redoHit.modelEl,
              startedAt: Date.now(),
            });
            return;
          }
        }
        const dsClick = document.documentElement?.dataset;
        if (gemini.SEL?.sendButton && dsClick?.ggppAcSending !== "1" && dsClick?.ggppCiSending !== "1") {
          const btn = el.closest?.<HTMLElement>(
            `${gemini.SEL.sendButton}, [data-test-id='send-button-container'] button, [data-testid='send-button-container'] button, button.send-button, button[aria-label*='Send' i], button[aria-label*='Steer' i], button[aria-label*='发送'], button[aria-label*='傳送'], button[aria-label*='提交']`,
          );
          if (btn && isMainComposerSendButton(btn)) {
            onSend();
            return;
          }
        }
        if (gemini.SEL?.modelResponse && el.closest?.(gemini.SEL.modelResponse)) {
          lastSettledSnap = "";
        }
      },
      { capture: true, signal: ctx.signal },
    );

    ctx.on("gemini:response-start", (e?: ResponseEvent) => {
      if (pendingInlineEditCandidate && Date.now() - pendingInlineEditCandidate.touchedAt <= 20_000) {
        const cand = pendingInlineEditCandidate;
        pendingInlineEditCandidate = null;
        handleTurnRestart({
          conversationId: e?.conversationId ?? gemini.route().conversationId,
          reason: "edit",
          userEl: cand.userEl,
          modelEl: e?.responseEl ?? null,
          startedAt: Date.now(),
        });
      }
      cancelPendingEnd();
      const now = Date.now();
      const cid = e?.conversationId ?? gemini.route().conversationId;
      const msgs = rawMessages();
      const models = msgs.filter((m) => m.role === "model");
      const rawTailModel = e?.responseEl ?? models[models.length - 1]?.el ?? null;
      const tailModelIdx = rawTailModel ? msgs.findIndex((m) => m.el === rawTailModel) : -1;
      let lastContentUserIdx = -1;
      for (let u = msgs.length - 1; u >= 0; u--) {
        if (msgs[u].role === "user" && hasUserPromptContent(msgs[u].el)) {
          lastContentUserIdx = u;
          break;
        }
      }
      const rawSnap = rawTailModel ? readIslandElementTurnSnapshot(rawTailModel) : null;
      // Never read `authTailStart` from an earlier turn's settled `<model-response>` sitting BEFORE the latest
      // user prompt (e.g. right after send before the new `<model-response>` mounts in the DOM)!
      const tailIsStalePreviousTurn =
        !rawTailModel ||
        (tailModelIdx >= 0 && lastContentUserIdx > tailModelIdx) ||
        Boolean(!e?.resumed && (rawSnap?.isHistoricalColdLoad || rawSnap?.isTerminal || isModelFinalized(rawTailModel)));
      const tailModel = tailIsStalePreviousTurn ? null : rawTailModel;
      const snap = tailModel ? rawSnap : null;

      let prevModelFloorTs: number | undefined;
      const searchBeforeIdx = tailModelIdx >= 0 && !tailIsStalePreviousTurn ? tailModelIdx : msgs.length;
      for (let j = searchBeforeIdx - 1; j >= 0; j--) {
        if (msgs[j].role !== "model") continue;
        const pSnap = readIslandElementTurnSnapshot(msgs[j].el);
        const cand =
          (typeof pSnap?.timestampMs === "number" && pSnap.timestampMs > 0 ? pSnap.timestampMs : undefined) ??
          pendingStamps.get(msgs[j].el) ??
          (() => {
            const ds = Number(msgs[j].el.dataset?.ggppStartMs);
            return Number.isFinite(ds) && ds > 100_000_000_000 ? ds : undefined;
          })();
        if (cand !== undefined) {
          prevModelFloorTs = cand;
          break;
        }
      }

      if (tailModel && !snap?.isHistoricalColdLoad && !isModelFinalized(tailModel)) {
        coldLoadedEls.delete(tailModel);
      }

      if (e?.resumed && tailModel && (!activeReplyTargetEl || activeReplyTargetEl === tailModel)) {
        purgePrematureEndForElement(tailModel, msgs);
      }

      const rawStart =
        typeof e?.turnStartedAt === "number" &&
        e.turnStartedAt > 0 &&
        (!e?.resumed || e.turnStartedAt >= (e.startedAt ?? 0))
          ? e.turnStartedAt
          : typeof e?.startedAt === "number" && e.startedAt > 0
            ? e.startedAt
            : now;

      const preStampedTail = Number(tailModel?.dataset?.ggppStartMs);
      const rawAuthTailStart = !tailModel
        ? undefined
        : typeof snap?.timestampMs === "number" && snap.timestampMs > 0
          ? snap.timestampMs
          : typeof snap?.requestTimestampMs === "number" && snap.requestTimestampMs > 0
            ? snap.requestTimestampMs
            : Number.isFinite(preStampedTail) &&
                preStampedTail > 100_000_000_000 &&
                preStampedTail <= now + 5_000 &&
                now - preStampedTail <= MAX_RESPONSE_DURATION_MS
              ? preStampedTail
              : undefined;
      const hasFreshSendForStart =
        !e?.resumed &&
        lastSendAt > 0 &&
        isSameOrAdoptedConversation(lastSendIn, cid) &&
        now - lastSendAt <= 120_000;
      const restartFloorForStart =
        turnRestartByConv.get(normalizeConversationId(cid) || cid || NEW_CONV_BUCKET)?.floorMs ?? 0;
      const authTailStart =
        typeof rawAuthTailStart === "number" &&
        (prevModelFloorTs === undefined || rawAuthTailStart > prevModelFloorTs + 1_000) &&
        (!hasFreshSendForStart || rawAuthTailStart >= lastSendAt - 30_000) &&
        (restartFloorForStart <= 0 || rawAuthTailStart >= restartFloorForStart - 2_000)
          ? rawAuthTailStart
          : undefined;

      const safeRawStart =
        prevModelFloorTs !== undefined && rawStart <= prevModelFloorTs + 1_000
          ? (hasFreshSendForStart ? lastSendAt : now)
          : rawStart;
      const effectiveStart =
        typeof authTailStart === "number" &&
        (safeRawStart - authTailStart > 2_000 || authTailStart - safeRawStart > 15_000)
          ? authTailStart
          : safeRawStart;

      activeReplyStart = effectiveStart;
      activeReplyIn = cid;
      activeReplyTargetEl = tailModel;

      if (tailModel && !coldLoadedEls.has(tailModel) && !snap?.isHistoricalColdLoad && !snap?.isTerminal) {
        const info = resolveKey(tailModel, msgs, "model");
        if (info && !pendingStamps.has(tailModel)) {
          const existing = !info.isFallback
            ? promoteAliasedStorageKeys(stamps, info.permanentKeys, info.stableKeys).value
            : resolveConsistentFallbackFromStamps({
                stamps,
                primaryKeys: info.fallbackKeys,
                baseKeys: info.fallbackBases,
                newChatAltKeys: info.newChatAltKeys,
              })?.timestamp;
          if (existing === undefined) {
            pendingStamps.set(tailModel, effectiveStart);
            persistStartToInfo(info, effectiveStart);
          }
        }
      }
      scheduleImmediateRelabel();
    });

    ctx.on("gemini:reply-turn-start", (e?: ResponseEvent) => {
      cancelPendingEnd();
      const cid = e?.conversationId ?? gemini.route().conversationId;
      const nowTurn = Date.now();
      const msgsTurn = rawMessages();
      const respIdxTurn = e?.responseEl ? msgsTurn.findIndex((m) => m.el === e.responseEl) : -1;
      let lastUserIdxTurn = -1;
      for (let u = msgsTurn.length - 1; u >= 0; u--) {
        if (msgsTurn[u].role === "user" && hasUserPromptContent(msgsTurn[u].el)) {
          lastUserIdxTurn = u;
          break;
        }
      }
      const respSnapRaw = e?.responseEl ? readIslandElementTurnSnapshot(e.responseEl) : null;
      const respIsStaleTurn =
        !e?.responseEl ||
        (respIdxTurn >= 0 && lastUserIdxTurn > respIdxTurn) ||
        Boolean(respSnapRaw?.isHistoricalColdLoad || respSnapRaw?.isTerminal || isModelFinalized(e.responseEl));
      const respElValid = respIsStaleTurn ? null : (e?.responseEl ?? null);
      const respSnap = respElValid ? respSnapRaw : null;
      let prevFloorTurn: number | undefined;
      const scanFromTurn = respIdxTurn >= 0 && !respIsStaleTurn ? respIdxTurn : msgsTurn.length;
      for (let j = scanFromTurn - 1; j >= 0; j--) {
        if (msgsTurn[j].role !== "model") continue;
        const pSnap = readIslandElementTurnSnapshot(msgsTurn[j].el);
        const cand =
          (typeof pSnap?.timestampMs === "number" && pSnap.timestampMs > 0 ? pSnap.timestampMs : undefined) ??
          pendingStamps.get(msgsTurn[j].el);
        if (cand !== undefined) {
          prevFloorTurn = cand;
          break;
        }
      }
      const preStampedResp = Number(respElValid?.dataset?.ggppStartMs);
      const rawAuthRespStart = !respElValid
        ? undefined
        : typeof respSnap?.timestampMs === "number" && respSnap.timestampMs > 0
          ? respSnap.timestampMs
          : typeof respSnap?.requestTimestampMs === "number" && respSnap.requestTimestampMs > 0
            ? respSnap.requestTimestampMs
            : Number.isFinite(preStampedResp) &&
                preStampedResp > 100_000_000_000 &&
                preStampedResp <= nowTurn + 5_000 &&
                nowTurn - preStampedResp <= MAX_RESPONSE_DURATION_MS
              ? preStampedResp
              : undefined;
      const freshSendTurn =
        lastSendAt > 0 && isSameOrAdoptedConversation(lastSendIn, cid) && nowTurn - lastSendAt <= 120_000;
      const restartFloorForTurn =
        turnRestartByConv.get(normalizeConversationId(cid) || cid || NEW_CONV_BUCKET)?.floorMs ?? 0;
      const authRespStart =
        typeof rawAuthRespStart === "number" &&
        (prevFloorTurn === undefined || rawAuthRespStart > prevFloorTurn + 1_000) &&
        (!freshSendTurn || rawAuthRespStart >= lastSendAt - 30_000) &&
        (restartFloorForTurn <= 0 || rawAuthRespStart >= restartFloorForTurn - 2_000)
          ? rawAuthRespStart
          : undefined;
      const rawTurnStart = e?.turnStartedAt ?? e?.startedAt ?? nowTurn;
      const safeTurnStart =
        prevFloorTurn !== undefined && rawTurnStart <= prevFloorTurn + 1_000
          ? (freshSendTurn ? lastSendAt : nowTurn)
          : rawTurnStart;
      const startTs =
        typeof authRespStart === "number" && safeTurnStart - authRespStart > 2_000
          ? authRespStart
          : safeTurnStart;
      activeReplyStart = startTs;
      activeReplyIn = cid;
      if (respElValid) {
        activeReplyTargetEl = respElValid;
        coldLoadedEls.delete(respElValid);
        const infoTurn = resolveKey(respElValid, msgsTurn, "model");
        if (infoTurn && !pendingStamps.has(respElValid)) {
          const existingTurn = !infoTurn.isFallback
            ? promoteAliasedStorageKeys(stamps, infoTurn.permanentKeys, infoTurn.stableKeys).value
            : resolveConsistentFallbackFromStamps({
                stamps,
                primaryKeys: infoTurn.fallbackKeys,
                baseKeys: infoTurn.fallbackBases,
                newChatAltKeys: infoTurn.newChatAltKeys,
              })?.timestamp;
          if (existingTurn === undefined) {
            pendingStamps.set(respElValid, startTs);
            persistStartToInfo(infoTurn, startTs);
          }
        }
      }
      scheduleImmediateRelabel();
    });

    ctx.on(
      "ggpp:timer-before-place",
      (payload?: {
        el?: HTMLElement | null;
        startAt?: number;
        completedAt?: number;
        durationMs?: number;
        source?: "live-running" | "live-completed" | "persisted" | "server-e2e";
        isHistorical?: boolean;
      }) => {
        const targetEl = payload?.el;
        if (!targetEl) return;
        if (targetEl.hasAttribute?.("data-ggpp-ts")) {
          const cached = anchorCache.get(targetEl);
          if (cached && cached.stateKey !== computeModelAnchorState(targetEl, false).stateKey) {
            scheduleImmediateRelabel();
          }
          return;
        }
        const nowSync = Date.now();
        const isLiveSource = payload?.source === "live-running" || payload?.source === "live-completed";
        const dur =
          typeof payload?.durationMs === "number" &&
          Number.isFinite(payload.durationMs) &&
          payload.durationMs >= 0 &&
          payload.durationMs <= MAX_RESPONSE_DURATION_MS
            ? payload.durationMs
            : undefined;
        let seedStart: number | undefined;
        if (
          typeof payload?.startAt === "number" &&
          Number.isFinite(payload.startAt) &&
          payload.startAt > 100_000_000_000 &&
          payload.startAt <= nowSync + 5_000
        ) {
          seedStart = payload.startAt;
        } else if (
          typeof payload?.completedAt === "number" &&
          Number.isFinite(payload.completedAt) &&
          payload.completedAt > 100_000_000_000 &&
          payload.completedAt <= nowSync + 5_000 &&
          dur !== undefined &&
          payload.completedAt - dur > 100_000_000_000
        ) {
          seedStart = payload.completedAt - dur;
        } else if (payload?.source === "live-running" && !payload?.isHistorical) {
          const curCid = gemini.route().conversationId;
          seedStart =
            activeReplyStart > 0 &&
            isSameOrAdoptedConversation(activeReplyIn, curCid) &&
            nowSync - activeReplyStart <= MAX_RESPONSE_DURATION_MS
              ? activeReplyStart
              : dur !== undefined
                ? nowSync - dur
                : nowSync;
        } else if (dur !== undefined && dur > 0) {
          const msgsForEnd = rawMessages();
          const infoForEnd = resolveKey(targetEl, msgsForEnd, "model");
          let storedEnd = pendingEndStamps.get(targetEl);
          if (storedEnd === undefined && infoForEnd) {
            for (const ek of [...infoForEnd.stableKeys, infoForEnd.key, ...infoForEnd.fallbackKeys]) {
              if (ek && endStamps[ek] !== undefined) {
                storedEnd = endStamps[ek];
                break;
              }
            }
          }
          if (storedEnd === undefined) {
            const snapEnd = readIslandElementTurnSnapshot(targetEl)?.responseTimestampMs;
            if (typeof snapEnd === "number" && snapEnd > 100_000_000_000 && snapEnd <= nowSync + 5_000) {
              storedEnd = snapEnd;
            }
          }
          if (
            storedEnd !== undefined &&
            storedEnd > 100_000_000_000 &&
            storedEnd <= nowSync + 5_000 &&
            storedEnd - dur > 100_000_000_000
          ) {
            seedStart = storedEnd - dur;
          }
        }

        if (seedStart !== undefined && !pendingStamps.has(targetEl)) {
          if (isLiveSource) coldLoadedEls.delete(targetEl);
          const msgsNow = rawMessages();
          const infoNow = resolveKey(targetEl, msgsNow, "model");
          const existingNow =
            infoNow && !infoNow.isFallback
              ? promoteAliasedStorageKeys(stamps, infoNow.permanentKeys, infoNow.stableKeys).value
              : infoNow
                ? resolveConsistentFallbackFromStamps({
                    stamps,
                    primaryKeys: infoNow.fallbackKeys,
                    baseKeys: infoNow.fallbackBases,
                    newChatAltKeys: infoNow.newChatAltKeys,
                  })?.timestamp
                : undefined;
          if (existingNow === undefined) {
            pendingStamps.set(targetEl, seedStart);
            if (isLiveSource && infoNow) {
              persistStartToInfo(infoNow, seedStart);
            }
          }
        }
        if (
          isLiveSource &&
          dur !== undefined &&
          payload?.source === "live-completed" &&
          !pendingEndStamps.has(targetEl)
        ) {
          const baseStart = pendingStamps.get(targetEl) ?? seedStart;
          if (baseStart !== undefined && baseStart + dur <= nowSync + 5_000) {
            pendingEndStamps.set(targetEl, baseStart + dur);
          }
        }
        relabel();
      },
    );

    const finalizeModelTurnEnd = (e: ResponseEvent, targetModel: HTMLElement | null) => {
      if (!targetModel) return;
      const msgs = rawMessages();
      const info = resolveKey(targetModel, msgs, "model");
      const snap = readIslandElementTurnSnapshot(targetModel);
      const useSubTurnTiming =
        Boolean(info && info.subIndex > 0) &&
        typeof e.turnDuration === "number" &&
        e.turnDuration > 0 &&
        (e.turnStartedAt ?? 0) > (e.startedAt ?? 0) + 2_000;
      const dur = useSubTurnTiming
        ? e.turnDuration!
        : typeof e.duration === "number" && e.duration > 0
          ? e.duration
          : typeof e.turnDuration === "number" && e.turnDuration > 0
            ? e.turnDuration
            : 0;

      const eventFallbackStart = useSubTurnTiming
        ? (typeof e.turnStartedAt === "number" && e.turnStartedAt > 0 ? e.turnStartedAt : e.startedAt)
        : (typeof e.startedAt === "number" && e.startedAt > 0 ? e.startedAt : e.turnStartedAt);

      let startT =
        pendingStamps.get(targetModel) ??
        (info && !info.isFallback
          ? promoteAliasedStorageKeys(stamps, info.permanentKeys, info.stableKeys).value
          : undefined) ??
        (info && info.subIndex > 0 ? undefined : snap?.timestampMs) ??
        eventFallbackStart ??
        (dur > 0 ? Date.now() - dur : Date.now());

      if (
        (!info || info.subIndex === 0) &&
        typeof snap?.timestampMs === "number" &&
        snap.timestampMs - startT > 15_000
      ) {
        startT = snap.timestampMs;
      }

      if (info) {
        pendingStamps.set(targetModel, startT);
        persistStartToInfo(info, startT);
      }

      const nowEnd = Date.now();
      if (
        snap?.isHistoricalColdLoad === true &&
        typeof snap?.responseTimestampMs !== "number" &&
        !(typeof e.startedAt === "number" && Math.abs(e.startedAt - startT) <= 60_000)
      ) {
        relabel();
        return;
      }
      let endT =
        typeof snap?.responseTimestampMs === "number" &&
        snap.responseTimestampMs > startT &&
        snap.responseTimestampMs <= nowEnd + 5_000
          ? snap.responseTimestampMs
          : e.clampedStall && dur > 0
            ? startT + dur
            : dur > 0 && Math.abs(nowEnd - (startT + dur)) <= 5_000
              ? startT + dur
              : nowEnd;

      const maxEndNow = nowEnd + 5_000;
      const prevPendingEnd = pendingEndStamps.get(targetModel);
      if (!e.clampedStall && prevPendingEnd !== undefined && prevPendingEnd > endT && prevPendingEnd <= maxEndNow) {
        endT = prevPendingEnd;
      }
      if (endT > maxEndNow) {
        endT = nowEnd;
      }

      if (endT >= startT && endT - startT <= MAX_RESPONSE_DURATION_MS) {
        pendingEndStamps.set(targetModel, endT);
        if (info) persistEndToInfo(info, endT, maxEndNow);
        recordRecentConvEnd(
          e.conversationId ?? gemini.route().conversationId,
          startT,
          endT,
          info?.subIndex ?? 0,
          info?.stableKeys ?? [],
        );
      }
      relabel();
    };

    ctx.on("gemini:reply-turn-end", (e: ResponseEvent) => {
      const target = e?.responseEl ?? null;
      const snap = target ? readIslandElementTurnSnapshot(target) : null;
      if (!target || snap?.isActivelyStreaming) return;
      if (!snap?.isTerminal && gemini.isGenerating() && e.workflowComplete !== false) {
        return;
      }
      finalizeModelTurnEnd(e, target);
    });

    const recordBackgroundTurnEnd = (e: ResponseEvent) => {
      const targetCid = e?.conversationId;
      if (!targetCid) return;
      const nowBg = Date.now();
      const dur =
        typeof e.duration === "number" && Number.isFinite(e.duration) && e.duration > 0 && e.duration <= MAX_RESPONSE_DURATION_MS
          ? e.duration
          : undefined;
      if (dur === undefined) return;
      const startAt =
        typeof e.startedAt === "number" && Number.isFinite(e.startedAt) && e.startedAt > 0
          ? e.startedAt
          : nowBg - dur;
      const rawEnd = startAt + dur;
      const endAt = Math.min(rawEnd, nowBg + 5_000);
      if (endAt >= startAt) {
        recordRecentConvEnd(targetCid, startAt, endAt, 0);
      }
    };

    ctx.on("gemini:response-elsewhere", (e: ResponseEvent) => {
      if (sameConversationId(e?.conversationId, gemini.route().conversationId) && gemini.isGenerating()) {
        return;
      }
      recordBackgroundTurnEnd(e);
      if (sameConversationId(e?.conversationId, gemini.route().conversationId)) {
        scheduleRelabel();
      }
    });

    ctx.on("gemini:response-end", (e: ResponseEvent) => {
      cancelPendingEnd();
      const targetCid = e.conversationId ?? gemini.route().conversationId;
      if (!sameConversationId(targetCid, gemini.route().conversationId)) {
        recordBackgroundTurnEnd(e);
        return;
      }

      const resolveEndTarget = () => {
        const msgs = rawMessages();
        const models = msgs.filter((m) => m.role === "model");
        return (e.responseEl?.isConnected ? e.responseEl : null) ?? models[models.length - 1]?.el ?? e.responseEl ?? null;
      };

      const END_RETRY_DELAYS = [250, 750, 1800, 4000, 8000];
      const attemptFinalizeEnd = (retryIdx: number) => {
        if (!sameConversationId(targetCid, gemini.route().conversationId)) return;
        const targetModel = resolveEndTarget();
        const snap = targetModel ? readIslandElementTurnSnapshot(targetModel) : null;
        const stillStreaming =
          !e.error &&
          !e.interrupted &&
          (snap?.isActivelyStreaming || (!snap?.isTerminal && gemini.isGenerating()));
        if (stillStreaming) {
          if (retryIdx < END_RETRY_DELAYS.length) {
            pendingEndTimer = ctx.setTimeout(() => {
              pendingEndTimer = undefined;
              attemptFinalizeEnd(retryIdx + 1);
            }, END_RETRY_DELAYS[retryIdx]);
          }
          return;
        }
        const effectiveEvent = retryIdx > 0 ? { ...e, duration: undefined } : e;
        finalizeModelTurnEnd(effectiveEvent, targetModel);
        if (retryIdx === 0) {
          pendingEndTimer = ctx.setTimeout(() => {
            pendingEndTimer = undefined;
            if (!sameConversationId(targetCid, gemini.route().conversationId)) return;
            const nextTarget = resolveEndTarget();
            const nextSnap = nextTarget ? readIslandElementTurnSnapshot(nextTarget) : null;
            if (!e.error && !e.interrupted && (nextSnap?.isActivelyStreaming || (!nextSnap?.isTerminal && gemini.isGenerating()))) {
              attemptFinalizeEnd(1);
              return;
            }
            finalizeModelTurnEnd(e, nextTarget);
          }, 300);
        }
      };

      attemptFinalizeEnd(0);
    });

    ctx.on("gemini:route", ({ route, prev }: { route?: Route; prev?: Route } = {}) => {
      const nextId = route?.conversationId ?? gemini.route().conversationId;
      const prevId = prev?.conversationId ?? null;
      const isNewPromotion =
        prevId === null &&
        Boolean(nextId) &&
        !knownSidebarConvIds.has(normalizeConversationId(nextId) || nextId!);

      if (isNewPromotion && nextId) {
        const normNext = normalizeConversationId(nextId) || nextId;
        const newEnds = recentConvTurnEnds.get(NEW_CONV_BUCKET);
        if (newEnds && newEnds.length > 0) {
          recentConvTurnEnds.set(normNext, [...(recentConvTurnEnds.get(normNext) ?? []), ...newEnds].slice(-8));
          recentConvTurnEnds.delete(NEW_CONV_BUCKET);
          persistRecentConvEnds();
        }
        const newRestart = turnRestartByConv.get(NEW_CONV_BUCKET);
        if (newRestart) {
          turnRestartByConv.set(normNext, newRestart);
          turnRestartByConv.delete(NEW_CONV_BUCKET);
          persistTurnRestarts();
        }
        const prefix = `${NEW_CONV_BUCKET}:`;
        let migStart = false;
        let migEnd = false;
        for (const k of Object.keys(stamps)) {
          if (k.startsWith(prefix)) {
            const nk = `${normNext}:${k.slice(prefix.length)}`;
            if (stamps[nk] === undefined) stamps[nk] = stamps[k];
            delete stamps[k];
            migStart = true;
          }
        }
        for (const k of Object.keys(endStamps)) {
          if (k.startsWith(prefix)) {
            const nk = `${normNext}:${k.slice(prefix.length)}`;
            if (endStamps[nk] === undefined) endStamps[nk] = endStamps[k];
            delete endStamps[k];
            migEnd = true;
          }
        }
        if (migStart) save();
        if (migEnd) saveEnd();
        knownSidebarConvIds.add(normNext);
      } else {
        routeLoadedAt = Date.now();
        if (!sameConversationId(prevId, nextId) && prevId !== nextId) {
          cancelPendingEnd();
          unconsumedSendAt = 0;
          activeReplyStart = 0;
          activeReplyTargetEl = null;
          markCurrentDomAsColdLoaded();
        }
      }
      refreshKnownSidebarIds();
      syncScrollerObserver();
      userScrolledSinceRoute = false;
      relabel();
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(relabel);
      ctx.setTimeout(relabel, 120);
      ctx.setTimeout(relabel, 600);
    });

    if (typeof gemini.watch === "function") {
      if (gemini.SEL?.userQuery) {
        ctx.cleanup(
          gemini.watch(gemini.SEL.userQuery, (el) => {
            if (Date.now() - routeLoadedAt <= 2_500 && !(lastSendAt > 0 && Date.now() - lastSendAt <= 10_000)) {
              coldLoadedEls.add(el);
            }
            scheduleImmediateRelabel();
          }),
        );
      }
      if (gemini.SEL?.modelResponse) {
        ctx.cleanup(
          gemini.watch(gemini.SEL.modelResponse, (el) => {
            const snap = readIslandElementTurnSnapshot(el);
            if (
              snap?.isHistoricalColdLoad ||
              (Date.now() - routeLoadedAt <= 2_500 &&
                !snap?.isActivelyStreaming &&
                !(lastSendAt > 0 && Date.now() - lastSendAt <= 10_000))
            ) {
              coldLoadedEls.add(el);
            }
            scheduleImmediateRelabel();
          }),
        );
      }
      ctx.cleanup(
        gemini.watch(
          `${THINKING_CONTAINER_SEL}, spark-thinking-steps .thinking-header, model-thoughts .thoughts-header`,
          () => {
            scheduleImmediateRelabel();
          },
        ),
      );
    }

    ctx.on("settings:messageTimestamps", () => {
      lastSettledSnap = "";
      relabel();
    });

    ctx.setInterval(() => {
      if (document.hidden || relabelScheduled) return;
      const now = Date.now();
      const cid = gemini.route().conversationId;
      const recentSend = lastSendAt > 0 && now - lastSendAt <= 15_000;
      if (!gemini.isGenerating() && now - routeLoadedAt > 6_000 && !recentSend) {
        const curSnap = `${cid ?? ""}|${layoutEpoch}|${ctx.settings?.showDate !== false ? 1 : 0}|${ctx.settings?.hideOwnMessages === true ? 1 : 0}`;
        const modelEls = gemini.qa(gemini.SEL.modelResponse);
        const userEls = ctx.settings?.hideOwnMessages === true ? [] : gemini.qa(gemini.SEL.userQuery);
        const userDrifted = userEls.some((el) => {
          if (!el.hasAttribute?.("data-ggpp-ts")) return false;
          const cached = anchorCache.get(el);
          if (!cached || cached.endPx === undefined || cached.topPx === undefined) return true;
          if (
            el.style?.getPropertyValue?.("--ggpp-ts-end") === "" ||
            el.style?.getPropertyValue?.("--ggpp-ts-top") === ""
          ) {
            return true;
          }
          const uw = el.offsetWidth ?? 0;
          if (uw > 0 && cached.width !== uw) return true;
          if (cached.stateKey !== collectVisibleUserMediaState(el).stateKey) return true;
          return false;
        });
        const layoutDrifted =
          userDrifted ||
          modelEls.some((el) => {
            if (!el.hasAttribute?.("data-ggpp-ts")) return false;
            const cached = anchorCache.get(el);
            if (!cached || cached.start === null || cached.start === undefined) return true;
            if (el.style?.getPropertyValue?.("--ggpp-ts-start") === "") return true;
            const mw = el.offsetWidth ?? 0;
            if (mw > 0 && cached.width !== mw) return true;
            const { hasThinkingContainer, stateKey } = computeModelAnchorState(el, false);
            if (cached.start === 0 && hasThinkingContainer) return true;
            if (cached.stateKey !== stateKey) return true;
            return false;
          });
        if (
          !layoutDrifted &&
          lastSettledSnap === curSnap &&
          lastSettledEls.every((el) => el.isConnected) &&
          modelEls.length === lastSettledModelCount
        ) {
          return;
        }
      }
      relabel();
    }, 2000);

    let resizeRaf = 0;
    const onResize = () => {
      layoutEpoch++;
      if (resizeRaf) return;
      if (typeof requestAnimationFrame === "function") {
        resizeRaf = requestAnimationFrame(() => {
          resizeRaf = 0;
          relabel();
        });
      } else {
        scheduleRelabel();
      }
    };
    let observedScroller: HTMLElement | null = null;
    let lastObservedScrollerWidth = 0;
    const containerRo =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver((entries) => {
            const w = Math.round(entries[0]?.contentRect?.width ?? observedScroller?.offsetWidth ?? 0);
            if (w > 0 && w !== lastObservedScrollerWidth) {
              lastObservedScrollerWidth = w;
              onResize();
            }
          })
        : null;
    const syncScrollerObserver = () => {
      if (!containerRo || typeof gemini.scroller !== "function") return;
      const next = gemini.scroller();
      if (next === observedScroller) return;
      if (observedScroller) containerRo.unobserve(observedScroller);
      observedScroller = next;
      lastObservedScrollerWidth = next?.offsetWidth ?? 0;
      if (next) containerRo.observe(next);
    };
    window.addEventListener("resize", onResize, { signal: ctx.signal });
    ctx.on("widerChat:layout", onResize);
    ctx.on("net:models", (capture?: ModelCaptureResult) => {
      if (capture && typeof capture === "object") {
        recordModelCapture(capture);
      }
      scheduleImmediateRelabel();
    });
    syncScrollerObserver();

    relabel();

    ctx.cleanup(() => {
      containerRo?.disconnect();
      observedScroller = null;
      cancelPendingEnd();
      clearTimeout(saveTimer);
      if (resizeRaf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(resizeRaf);
      document.querySelectorAll?.("[data-ggpp-ts]").forEach((n) => {
        n.removeAttribute("data-ggpp-ts");
        (n as HTMLElement).style?.removeProperty?.("--ggpp-ts-start");
        (n as HTMLElement).style?.removeProperty?.("--ggpp-ts-end");
        (n as HTMLElement).style?.removeProperty?.("--ggpp-ts-top");
      });
    });
  },
});
