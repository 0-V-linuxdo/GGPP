import { definePlugin } from "../../shims/types";
import { debounce, eventElement, h, icon, isVisible, sleep, uid } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import {
  repairSavedModelLabel,
  resolveDefaultThinkingMenuCopy,
  resolveFallbackModelTierHint,
  resolvePickerLocale,
  type ModelsApi,
} from "../betterModeSelect";
import {
  bindLexicalConnectors,
  hasConnectorMention,
  readEditorChipNames,
  type AutoConnectorsApi,
} from "../autoConnectors";
import { isMentionPopup, MENTION_POPUP_SEL } from "../betterMentions/dom";
import type { CustomInstructionsApi } from "../customInstructions";
import {
  cleanModelName,
  clearComposerStagedAttachments,
  collapseIslandComposerPill,
  composerHasPendingAttachmentUpload,
  composerHasStagedAttachments,
  isActionableSendButton,
  isMainComposerSendButton,
  purgePersistedGeminiChatDraft,
  stripThinkingLevelSuffix,
  syncEmptyComposerPostSend,
  type GeminiApi,
  type ResponseEvent,
  type Route,
} from "../gemini";
import {
  hasLiveSteerOrPendingContinuation,
  hasRunningSubagents,
  normalizeConversationId,
  readIslandChatSessionActivity,
  readRelayConversationState,
  responseHasTerminalFollowUpChips,
  responseIsTrulyFinalized,
} from "../gemini/generationState";
import { resolveQuickReplyClick } from "../gemini/quickReplyPrompt";
import { readSidebarConversations } from "../gemini/sidebarSync";
import { readCrossTabConvStatusSnapshot } from "../chatListStatus/crossTabStatusBus";
import type { UiApi } from "../ui";
import {
  adopt,
  adoptQueueLoops,
  advanceQueueAfterSend,
  DEFAULT_THINKING_LEVEL,
  findDueCountdownItem,
  findNextAutoSendCandidate,
  findNextImmediateCandidate,
  formatCountdown,
  formatLoopBadge,
  formatQuotedSendText,
  formatThinkingLevelLabel,
  isAutoModelLabel,
  MAX_ITEMS,
  MAX_LOOP_COUNT,
  MAX_TEXT,
  move,
  normalizeThinkingLevel,
  parseCountdownInput,
  parseLoopInput,
  prune,
  pruneQueueLoops,
  setItemCountdown,
  setItemLoop,
  setItemModelAndThinking,
  setItemThinkingLevel,
  stripUnpersistable,
  THINKING_LEVELS,
  updateItemText,
  type Item,
  type LoopCount,
  type QueueLoops,
  type QueueLoopState,
  type Queues,
  type ThinkingLevel,
} from "./store";
import { resolveNetHookWindow } from "../../netHook";
import {
  areComposerQuotesSubsetOf,
  clearComposerNativeQuote,
  findComposerNativeQuoteEl,
  readComposerNativeQuote,
  readComposerNativeQuotePayloads,
  restoreComposerNativeQuotes,
} from "./quoteHelper";
import { createAutoSendScheduler } from "./autoSendHelper";
import {
  createAttachmentStagingTracker,
  extractRemovedFilename,
  getTopLevelAttachmentTiles,
  runPostEnqueueAttachmentClear,
} from "./attachmentStaging";
import {
  buildEnvelopeFromLegacyV1,
  canonicalPersistConvKey,
  createColdBootAutoDrainGuard,
  fromFileStoreConvKey,
  hydrateCompactAttachmentBackups,
  parseQueueEnvelope,
  pruneTombstones,
  QUEUE_COMPACT_BLOBS_GLOBAL_KEY,
  QUEUE_ENVELOPE_DATA_KEY,
  QUEUE_ENVELOPE_GLOBAL_KEY,
  QUEUE_ENVELOPE_LS_KEY,
  readSyncLocalStorageEnvelope,
  reconcileQueueEnvelopes,
  sanitizeQueueAttachmentManifest,
  serializeCompactAttachmentBackups,
  toFileStoreConvKey,
  writeSyncLocalStorageEnvelope,
  type CompactAttachmentBackupMap,
  type PersistedQueueEnvelope,
} from "./persistence";
import {
  clearAllPersistedQueueAttachments,
  clearInFlightQueueSend,
  deletePersistedQueueAttachments,
  loadPersistedQueueAttachments,
  markQueueAttachmentIdsDeleted,
  readInFlightQueueSends,
  recordInFlightQueueSend,
  savePersistedQueueAttachment,
  syncPersistedQueueAttachmentIds,
} from "./fileStore";
import { isManualStopEvent } from "./stopPauseHelper";

export { clearComposerNativeQuote, findComposerNativeQuoteEl, readComposerNativeQuote };

export interface BetterQueueApi {
  hasPendingAutoSend: (targetConvId?: string | null) => boolean;
  shouldInterceptSubmit: (opts?: { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }) => boolean;
  shouldQueueQuickReply?: (opts?: { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }) => boolean;
}

/**
 * A message queue for Gemini, which has none: press Enter while a reply is being written and the
 * message waits in a tray above the message box. Each time a reply finishes, the next one is sent,
 * with the model that was selected when it was queued.
 */


export interface QueueMountTarget {
  /** Element to insert the tray before (inside `input-container`), or null to prepend to `composer`. */
  beforeEl: HTMLElement | null;
  /** Element whose width matches the visible composer pill. */
  widthRef: HTMLElement;
}

/**
 * Mount the queue tray INSIDE `input-container` directly above `.input-area-container`
 * or `input-area-v2` so sticky/overlay composer layouts (e.g. Gemini Task follow-up pill)
 * never overlap the tray, and match the tray width to the actual visible input pill.
 */
export function resolveQueueMount(composer: HTMLElement): QueueMountTarget {
  const areaContainer = composer.querySelector<HTMLElement>(".input-area-container");
  const inputAreaV2 = composer.querySelector<HTMLElement>("input-area-v2");
  const islandForm = composer.querySelector<HTMLElement>("form");
  let beforeEl = areaContainer ?? inputAreaV2 ?? islandForm ?? null;
  if (composer.matches?.("[data-chat-composer-dock]")) {
    while (beforeEl && beforeEl.parentElement && beforeEl.parentElement !== composer) {
      beforeEl = beforeEl.parentElement;
    }
  }
  const widthRef =
    composer.querySelector<HTMLElement>("input-area-v2 .input-area") ??
    inputAreaV2 ??
    areaContainer ??
    islandForm ??
    composer;
  return { beforeEl, widthRef };
}

/**
 * Compute fixed viewport `top` for the queue tray so it stays flush above the composer pill
 * even when a native quote bar (`↳ ...`) expands the composer upward.
 */
export function computeTrayTop(slotTop: number, refTop: number, trayHeight: number): number {
  const gap = 8;
  let top = Math.round(slotTop);
  if (trayHeight > 0 && refTop > 0 && top + trayHeight > refTop - 4) {
    top = Math.round(refTop - trayHeight - gap);
  }
  return Math.max(8, top);
}

/**
 * Detect whether Gemini accepted a submitted queued prompt across normal turns,
 * mid-generation Task/Steer sends (`wasReplying === true`), and virtualized
 * 10-turn `infinite-scroller` windows where total `user-query` count stays capped.
 */
export function hasQueueSendBeenAccepted(opts: {
  prevUserCount: number;
  prevLastUser: unknown;
  curUsers: readonly unknown[];
  editorCleared: boolean;
  attachmentsCleared?: boolean;
  quoteCleared?: boolean;
  wasReplying: boolean;
  isReplying: boolean;
}): boolean {
  const { prevUserCount, prevLastUser, curUsers, editorCleared, attachmentsCleared, quoteCleared, wasReplying, isReplying } = opts;
  if (curUsers.length > prevUserCount) return true;
  if (curUsers.length > 0 && curUsers[curUsers.length - 1] !== prevLastUser) return true;
  if (editorCleared || attachmentsCleared || quoteCleared) return true;
  if (!wasReplying && isReplying) return true;
  return false;
}

function isAnyMentionPopupVisible(root: ParentNode = document): boolean {
  const popups = Array.from(root.querySelectorAll<HTMLElement>(MENTION_POPUP_SEL));
  return popups.some((p) => isVisible(p) && isMentionPopup(p, false));
}

export type QueueWaitMode = "full" | "turn";

export function normalizeQueueWaitMode(v: unknown): QueueWaitMode {
  return v === "turn" ? "turn" : "full";
}

export function getQueueWaitModeCopy(localeRaw?: string): {
  chipFull: string;
  chipTurn: string;
  menuFull: string;
  menuTurn: string;
  tooltipFull: string;
  tooltipTurn: string;
  holdingSynthesisState: string;
} {
  const raw = (
    localeRaw ??
    (typeof document !== "undefined" ? document.documentElement?.lang : "") ??
    (typeof navigator !== "undefined" ? navigator.language : "") ??
    "en"
  ).toLowerCase();
  if (raw.startsWith("zh")) {
    if (raw.includes("tw") || raw.includes("hk") || raw.includes("mo") || raw.includes("hant")) {
      return {
        chipFull: "等完全結束",
        chipTurn: "等本次回覆結束",
        menuFull: "等完全結束（含子代理彙整回覆）",
        menuTurn: "等本次回覆結束（不等待後續彙整）",
        tooltipFull: "傳送時機：等完全結束（等待子代理及彙整回覆全部完成）。點擊切換",
        tooltipTurn: "傳送時機：等本次回覆結束（目前回覆或子代理完成後立即傳送）。點擊切換",
        holdingSynthesisState: "等待完全結束（子代理彙整中）…",
      };
    }
    return {
      chipFull: "等完全结束",
      chipTurn: "等本次回复结束",
      menuFull: "等完全结束（含子代理汇总回复）",
      menuTurn: "等本次回复结束（不等待后续汇总）",
      tooltipFull: "发送时机：等完全结束（等待子代理及汇总回复全部完成）。点击切换",
      tooltipTurn: "发送时机：等本次回复结束（当前回复或子代理完成后立即发送）。点击切换",
      holdingSynthesisState: "等待完全结束（子代理汇总中）…",
    };
  }
  return {
    chipFull: "Full finish",
    chipTurn: "This reply",
    menuFull: "Wait for full completion (incl. subagent synthesis)",
    menuTurn: "Wait for current reply only",
    tooltipFull: "Send mode: Wait for full completion (including post-subagent synthesis). Click to switch.",
    tooltipTurn: "Send mode: Wait for current reply only. Click to switch.",
    holdingSynthesisState: "Waiting for full completion…",
  };
}

export default definePlugin({
  id: "betterQueue",
  name: "BetterQueue",
  description: "Press Enter while Gemini is replying to queue messages, loop repeated prompts, and send them in order.",
  tags: ["Composer"],
  icon: I.list,
  enabledByDefault: true,
  startAt: "Init",
  updated: "2027-01-01",
  dependencies: ["gemini", "ui"],
  liveSettings: true,
  settings: {
    waitMode: {
      type: "select",
      label: "Send timing",
      description:
        "Choose whether queued messages wait for full multi-step subagent synthesis completion or send right after the current reply ends.",
      default: "full",
      options: [
        { label: "Wait for full completion (incl. subagent synthesis)", value: "full" },
        { label: "Wait for current reply only", value: "turn" },
      ],
    },
    showQueueMode: {
      type: "boolean",
      label: "Model per message",
      description: "Remember and restore the selected model and thinking level for each queued message (requires BetterModeSelect).",
      default: true,
    },
    defaultThinkingLevel: {
      type: "select",
      label: "Default thinking level",
      description: "Default thinking level assigned to newly queued messages.",
      default: "high",
      options: [
        { label: "High", value: "high" },
        { label: "Medium", value: "medium" },
        { label: "Low", value: "low" },
        { label: "Match composer", value: "composer" },
      ],
    },
    persistAcrossRefresh: {
      type: "boolean",
      label: "Keep after refresh",
      description: "Restore unsent queued messages across page reloads and browser restarts (for 30 days).",
      default: true,
    },
    sendCountdownOnReplyEnd: {
      type: "boolean",
      label: "Send countdown when reply finishes",
      description:
        "Send a countdown-scheduled message immediately if the active reply or full subagent workflow (per Send timing) finishes early.",
      default: true,
    },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const ui = ctx.use<UiApi>("ui");
    const models = () => (ctx.settings.showQueueMode ? ctx.tryUse<ModelsApi>("models") : undefined);

    const resolveEnqueueThinkingLevel = (): ThinkingLevel => {
      if (ctx.settings.defaultThinkingLevel === "composer") {
        return normalizeThinkingLevel(models()?.currentThinkingLevel?.()) ?? DEFAULT_THINKING_LEVEL;
      }
      return normalizeThinkingLevel(ctx.settings.defaultThinkingLevel) ?? DEFAULT_THINKING_LEVEL;
    };

    const setTaskThinkingQueueOverride = (level: ThinkingLevel | null) => {
      try {
        const netWin = resolveNetHookWindow() as any;
        const ctrl = netWin?.__ggppTaskThinkingController ?? (window as any)?.__ggppTaskThinkingController;
        if (!ctrl || typeof ctrl !== "object") return;
        if (!level) {
          ctrl.queueOverrideLevel = null;
          return;
        }
        ctrl.queueOverrideLevel = level === "low" ? 1 : level === "medium" ? 4 : 2;
      } catch {
        /* ignore compartment access errors */
      }
    };

    const canonicalQueueKey = (rawKey: string): string => canonicalPersistConvKey(rawKey);

    const sanitizeAttachmentManifest = (raw: unknown): Record<string, string[]> =>
      sanitizeQueueAttachmentManifest(raw);

    const sanitizeQueues = (raw: Queues): Queues => {
      const out: Queues = {};
      const cat = models()?.list();
      for (const [k, items] of Object.entries(raw)) {
        if (!Array.isArray(items)) continue;
        const ck = canonicalQueueKey(k);
        if (!ck) continue;
        for (const it of items) {
          const repairedModel = it.model ? repairSavedModelLabel(it.model, cat) : it.model;
          const normLevel = normalizeThinkingLevel(it.thinkingLevel) ?? DEFAULT_THINKING_LEVEL;
          const originCk =
            typeof it.originConvKey === "string" && it.originConvKey.length > 0
              ? canonicalQueueKey(it.originConvKey)
              : "";
          const targetCk = originCk && originCk !== "new" && originCk !== ck ? originCk : ck;
          const normalizedItem: Item = {
            ...it,
            model: repairedModel,
            thinkingLevel: normLevel,
            ...(originCk ? { originConvKey: originCk } : {}),
          };
          if (!out[targetCk]) {
            out[targetCk] = [normalizedItem];
          } else if (!out[targetCk].some((x) => x.id === normalizedItem.id)) {
            out[targetCk] = [...out[targetCk], normalizedItem].sort((a, b) => (a.at || 0) - (b.at || 0));
          }
        }
      }
      return out;
    };
    const writerId = uid("bqw");
    const coldBootGuard = createColdBootAutoDrainGuard();
    const userReleasedColdKeys = new Set<string>();
    const markColdKeyReleasedByUser = (rawKey: string | null | undefined) => {
      if (!rawKey) return;
      const ck = canonicalQueueKey(rawKey);
      if (!ck) return;
      userReleasedColdKeys.add(ck);
      coldBootGuard.releaseByUserAction(ck);
    };

    // Frame-0 synchronous L2 hydration so event listeners & `ctx.provide("betterQueue")`
    // register at `0ms` before any async IndexedDB / GM RPC resolves.
    const syncBootEnv = ctx.settings.persistAcrossRefresh
      ? readSyncLocalStorageEnvelope(Date.now())
      : null;
    let persistedRev = syncBootEnv?.rev ?? 0;
    let persistedTombstones: Record<string, number> = syncBootEnv
      ? pruneTombstones(syncBootEnv.tombstones, Date.now())
      : {};
    let queues: Queues = syncBootEnv ? sanitizeQueues(syncBootEnv.queues) : {};
    let queueLoops: QueueLoops = syncBootEnv
      ? pruneQueueLoops(syncBootEnv.queueLoops, queues, { keepNew: true })
      : {};
    let persistedAttManifest: Record<string, string[]> = syncBootEnv
      ? sanitizeAttachmentManifest(syncBootEnv.queueAttachmentIds)
      : {};
    let localMutationCount = 0;
    if (Object.keys(queues).length > 0) {
      coldBootGuard.addRestoredKeys(Object.keys(queues));
    }

    /** Chats whose queue stopped because a reply was stopped or failed. */
    const paused = new Set<string>();
    const tabBootAt = Date.now();
    const COLD_BOOT_HYDRATION_WINDOW_MS = 20_000;
    const deferredHiddenKeys = new Set<string>();
    const hiddenRetryCounts = new Map<string, number>();
    let wakeBackgroundQueueOnVisible: (() => void) | null = null;
    let scheduleExactCountdownWake: (() => void) | null = null;
    const knownSidebarIds = new Set<string>();
    const refreshSidebarIds = () => {
      for (const id of readSidebarConversations(document, gemini.SEL).byId.keys()) {
        const norm = normalizeConversationId(id);
        if (norm) knownSidebarIds.add(norm);
      }
    };
    refreshSidebarIds();
    let adoptedNewKey: string | null = null;
    let lastLocalHomeSendAt = 0;
    let pendingImmediate: { k: string; id: string } | null = null;
    let sending = false;
    let collapsed = false;
    type TrayMount = {
      tray: HTMLElement;
      slot: HTMLElement;
      syncPos: () => void;
    };
    const trays = new Set<TrayMount>();

    /** In-memory binary File objects for queued items with attachments, keyed by Item.id. */
    const itemFiles = new Map<string, File[]>();
    /** Preview object URLs for queued image attachments, keyed by Item.id. */
    const itemThumbUrls = new Map<string, string>();
    /** Preview DOM nodes already claimed by an in-flight attachment enqueue teardown. */
    let claimedPreviewNodes = new WeakSet<Element>();
    let internalAttach = false;
    let clearingAttachmentClicks = 0;
    let enqueueingAttachment = false;
    let pendingAttachmentEnqueueClear: Promise<void> | null = null;
    let selfSaveDepth = 0;

    const ensureItemThumbUrl = (id: string, files: readonly File[]): string | undefined => {
      const existing = itemThumbUrls.get(id);
      if (existing) return existing;
      if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return undefined;
      const imgFile = files.find((f) => typeof f?.type === "string" && f.type.startsWith("image/"));
      if (!imgFile) return undefined;
      try {
        const url = URL.createObjectURL(imgFile);
        itemThumbUrls.set(id, url);
        return url;
      } catch {
        return undefined;
      }
    };

    const revokeAllThumbUrls = () => {
      if (!itemThumbUrls.size) return;
      if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        for (const u of itemThumbUrls.values()) {
          try {
            URL.revokeObjectURL(u);
          } catch {
            /* ignore */
          }
        }
      }
      itemThumbUrls.clear();
    };
    ctx.cleanup(revokeAllThumbUrls);

    const pruneOrphanFiles = () => {
      if (!itemFiles.size && !itemThumbUrls.size) return;
      const liveIds = new Set<string>();
      for (const items of Object.values(queues)) for (const it of items) liveIds.add(it.id);
      for (const id of itemFiles.keys()) if (!liveIds.has(id)) itemFiles.delete(id);
      for (const [id, u] of itemThumbUrls.entries()) {
        if (!liveIds.has(id)) {
          if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
            try {
              URL.revokeObjectURL(u);
            } catch {
              /* ignore */
            }
          }
          itemThumbUrls.delete(id);
        }
      }
    };

    const resolveKey = (k: string) => (k === "new" && adoptedNewKey ? adoptedNewKey : k);
    const keyOf = (r: Route) => normalizeConversationId(r.conversationId) ?? r.conversationId ?? (r.isHome ? "new" : null);
    const key = () => keyOf(gemini.route());
    const list = (k = key()) => {
      if (!k) return [];
      const ck = canonicalQueueKey(resolveKey(k));
      return queues[ck] ?? queues[`c_${ck}`] ?? [];
    };
    const getQueueLoop = (k = key()): QueueLoopState | undefined => {
      if (!k) return undefined;
      const ck = canonicalQueueKey(resolveKey(k));
      return queueLoops[ck] ?? queueLoops[`c_${ck}`];
    };
    const clearQueueLoopKey = (k: string) => {
      const ck = canonicalQueueKey(resolveKey(k));
      if (!(ck in queueLoops) && !(`c_${ck}` in queueLoops)) return;
      const { [ck]: _d1, [`c_${ck}`]: _d2, ...rest } = queueLoops;
      queueLoops = rest;
    };
    const syncLocalAttachmentManifestForKey = (ck: string, items: readonly Item[]) => {
      if (!ck) return;
      const attIds = items
        .filter((it) => Boolean(it?.attachments?.length && itemFiles.has(it.id)))
        .map((it) => it.id);
      if (attIds.length) {
        persistedAttManifest = { ...persistedAttManifest, [ck]: attIds };
      } else if (ck in persistedAttManifest) {
        const { [ck]: _drop, ...rest } = persistedAttManifest;
        persistedAttManifest = rest;
      }
    };
    const setList = (k: string, items: Item[], opts: { keepColdHold?: boolean } = {}) => {
      const ck = canonicalQueueKey(resolveKey(k));
      const prevItems = [...(queues[ck] ?? []), ...(queues[`c_${ck}`] ?? [])];
      const nextIds = new Set(items.map((x) => x.id));
      const removedIds = prevItems.map((x) => x.id).filter((id) => !nextIds.has(id));
      const nowTs = Date.now();
      for (const it of items) {
        if (it?.id && it.id in persistedTombstones) {
          delete persistedTombstones[it.id];
        }
      }
      if (removedIds.length) {
        for (const rid of removedIds) {
          persistedTombstones[rid] = nowTs;
        }
        markQueueAttachmentIdsDeleted(removedIds);
        clearInFlightQueueSend(removedIds);
        void deletePersistedQueueAttachments(removedIds);
      }
      localMutationCount++;
      if (!opts.keepColdHold) {
        markColdKeyReleasedByUser(k);
        markColdKeyReleasedByUser(ck);
      }
      const { [`c_${ck}`]: _dropPrefixed, ...baseQueues } = queues;
      if (items.length) queues = { ...baseQueues, [ck]: items };
      else {
        const { [ck]: _, ...rest } = baseQueues;
        queues = rest;
        clearQueueLoopKey(ck);
        paused.delete(ck);
      }
      syncLocalAttachmentManifestForKey(ck, items);
      pruneOrphanFiles();
      persistQueuesNow();
      render();
      scheduleExactCountdownWake?.();
    };
    const setQueueLoop = (k: string, nextLoop: LoopCount | 1 | undefined) => {
      const ak = canonicalQueueKey(resolveKey(k));
      const curItems = list(ak);
      localMutationCount++;
      markColdKeyReleasedByUser(ak);
      if (nextLoop === undefined || nextLoop === 1 || !curItems.length) {
        clearQueueLoopKey(ak);
      } else {
        const { [`c_${ak}`]: _dropPrefixed, ...baseLoops } = queueLoops;
        queueLoops = {
          ...baseLoops,
          [ak]: { remaining: nextLoop, pendingIds: curItems.map((x) => x.id) },
        };
      }
      persistQueuesNow();
      render();
      if (
        nextLoop !== undefined &&
        nextLoop !== 1 &&
        key() === ak &&
        curItems.length > 0 &&
        !paused.has(ak) &&
        !sending &&
        !isReplyingNow() &&
        !autoSend.hasPending(ak)
      ) {
        autoSend.schedule(ak, 120);
      }
    };

    const buildCurrentPersistenceSnapshot = (now = Date.now(), bumpRev = true): {
      envelope: PersistedQueueEnvelope;
      legacyV1Queues: Queues;
      prunedAll: Queues;
      liveAttItems: Map<string, Item>;
      liveCompactEntries: Array<{ id: string; convKey: string; files: readonly File[]; at: number }>;
    } => {
      persistedTombstones = pruneTombstones(persistedTombstones, now);
      const prunedAll = prune(queues, now, { keepNew: true });
      const nextManifest: Record<string, string[]> = {};
      for (const [mk, mids] of Object.entries(persistedAttManifest)) {
        const ck = canonicalQueueKey(mk);
        if (!ck) continue;
        const kept = mids.filter((id) => !(id in persistedTombstones));
        if (kept.length) nextManifest[ck] = kept;
      }
      const liveAttItems = new Map<string, Item>();
      const liveCompactEntries: Array<{ id: string; convKey: string; files: readonly File[]; at: number }> = [];
      for (const [rawCk, items] of Object.entries(prunedAll)) {
        if (!Array.isArray(items)) continue;
        const ck = canonicalQueueKey(rawCk);
        if (!ck) continue;
        const localAttIds: string[] = [];
        for (const it of items) {
          const files = itemFiles.get(it.id);
          if (it?.attachments?.length && files?.length) {
            liveAttItems.set(it.id, it);
            localAttIds.push(it.id);
            liveCompactEntries.push({ id: it.id, convKey: ck, files, at: it.at || now });
          } else if (it?.attachments?.length && (nextManifest[ck]?.includes(it.id) ?? false)) {
            localAttIds.push(it.id);
          }
        }
        if (localAttIds.length) {
          nextManifest[ck] = Array.from(new Set(localAttIds));
        } else if (ck in queues || `c_${ck}` in queues) {
          delete nextManifest[ck];
        }
      }
      persistedAttManifest = nextManifest;
      const backedAttSet = new Set<string>([
        ...itemFiles.keys(),
        ...Object.values(nextManifest).flat(),
      ]);
      const persistedQueues = stripUnpersistable(prunedAll, backedAttSet);
      const legacyV1Queues = stripUnpersistable(prune(queues, now));
      const persistedLoops = pruneQueueLoops(queueLoops, persistedQueues, { keepNew: true });
      if (bumpRev) persistedRev += 1;
      return {
        envelope: {
          schemaVersion: 2,
          rev: persistedRev,
          updatedAt: now,
          writerId,
          queues: persistedQueues,
          queueLoops: persistedLoops,
          queueAttachmentIds: nextManifest,
          tombstones: persistedTombstones,
        },
        legacyV1Queues,
        prunedAll,
        liveAttItems,
        liveCompactEntries,
      };
    };

    let persistSeq = 0;
    let persistChain: Promise<void> = Promise.resolve();
    const persistQueuesNow = () => {
      save.cancel();
      // Synchronous L2 (`localStorage`) write BEFORE async microtasks so abrupt browser exits
      // (`Cmd+Q`, window close, tab discard) never lose the latest queue state.
      if (!ctx.settings.persistAcrossRefresh) {
        writeSyncLocalStorageEnvelope(null);
      } else {
        const syncSnap = buildCurrentPersistenceSnapshot(Date.now(), true);
        writeSyncLocalStorageEnvelope(syncSnap.envelope);
      }
      const mySeq = ++persistSeq;
      persistChain = persistChain
        .catch(() => {})
        .then(async () => {
          if (mySeq !== persistSeq) return;
          selfSaveDepth++;
          try {
            if (!ctx.settings.persistAcrossRefresh) {
              persistedAttManifest = {};
              persistedTombstones = {};
              writeSyncLocalStorageEnvelope(null);
              await ctx.data.global?.set(QUEUE_ENVELOPE_GLOBAL_KEY, null);
              await ctx.data.global?.set(QUEUE_COMPACT_BLOBS_GLOBAL_KEY, {});
              await ctx.data.set(QUEUE_ENVELOPE_DATA_KEY, null);
              await ctx.data.set("queueAttachmentIds", {});
              await ctx.data.set("queues", {});
              await ctx.data.set("queueLoops", {});
              await clearAllPersistedQueueAttachments();
              return;
            }
            const now = Date.now();
            const { envelope, legacyV1Queues, prunedAll, liveAttItems, liveCompactEntries } =
              buildCurrentPersistenceSnapshot(now, false);
            writeSyncLocalStorageEnvelope(envelope);
            await Promise.all([
              ctx.data.global?.set(QUEUE_ENVELOPE_GLOBAL_KEY, envelope) ?? Promise.resolve(),
              ctx.data.set(QUEUE_ENVELOPE_DATA_KEY, envelope),
              ctx.data.set("queueAttachmentIds", envelope.queueAttachmentIds),
              ctx.data.set("queues", legacyV1Queues),
              ctx.data.set("queueLoops", envelope.queueLoops),
            ]);
            if (ctx.data.global) {
              const existingCompact = await ctx.data.global.get<CompactAttachmentBackupMap>(
                QUEUE_COMPACT_BLOBS_GLOBAL_KEY,
                {},
              );
              const nextCompact = await serializeCompactAttachmentBackups(
                liveCompactEntries,
                existingCompact && typeof existingCompact === "object" ? existingCompact : {},
                envelope.tombstones,
                undefined,
                now,
              );
              await ctx.data.global.set(QUEUE_COMPACT_BLOBS_GLOBAL_KEY, nextCompact);
            }
            // Only purge IDB rows for conversations NOT tracked in another tab's manifest
            for (const [ck, ids] of Object.entries(envelope.queueAttachmentIds)) {
              for (const id of ids) {
                if (!liveAttItems.has(id)) {
                  const inMem = (prunedAll[ck] ?? []).find((x) => x.id === id);
                  if (inMem) liveAttItems.set(id, inMem);
                }
              }
            }
            if (Object.keys(envelope.queueAttachmentIds).length === 0) {
              await syncPersistedQueueAttachmentIds(liveAttItems);
            } else if (liveAttItems.size > 0) {
              // Keep remote-tab manifest IDs intact if they are not hydrated in this tab's memory
              const remoteProtectedIds = new Set(Object.values(envelope.queueAttachmentIds).flat());
              if (remoteProtectedIds.size === liveAttItems.size) {
                await syncPersistedQueueAttachmentIds(liveAttItems);
              }
            }
          } finally {
            selfSaveDepth = Math.max(0, selfSaveDepth - 1);
          }
        });
    };
    const save = debounce(() => {
      persistQueuesNow();
    }, 300);
    const flushPendingSaveOnUnload = () => {
      if (save.pending()) {
        persistQueuesNow();
      }
    };
    window.addEventListener("pagehide", flushPendingSaveOnUnload, { signal: ctx.signal });
    window.addEventListener("beforeunload", flushPendingSaveOnUnload, { signal: ctx.signal });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") flushPendingSaveOnUnload();
        else wakeBackgroundQueueOnVisible?.();
      },
      { signal: ctx.signal },
    );
    window.addEventListener(
      "focus",
      () => {
        wakeBackgroundQueueOnVisible?.();
      },
      { signal: ctx.signal },
    );
    ctx.cleanup(() => {
      if (save.pending()) persistQueuesNow();
      else save.cancel();
    });

    const applyReconciledExternalEnvelope = (incomingEnv: PersistedQueueEnvelope | null) => {
      if (!incomingEnv || incomingEnv.writerId === writerId) return;
      const now = Date.now();
      const prevKeys = new Set(Object.keys(queues));
      const localNewItems = (queues.new ?? []).filter((it) => !(it.id in incomingEnv.tombstones));
      const localNewLoop = queueLoops.new;
      const sanitizedIncoming: PersistedQueueEnvelope = (() => {
        if (!incomingEnv.queues.new && !incomingEnv.queueLoops.new) return incomingEnv;
        const { new: _remoteNew, ...remoteRestQueues } = incomingEnv.queues;
        const { new: _remoteNewLoop, ...remoteRestLoops } = incomingEnv.queueLoops;
        return {
          ...incomingEnv,
          queues: remoteRestQueues,
          queueLoops: remoteRestLoops,
        };
      })();
      const localSnap = buildCurrentPersistenceSnapshot(now, false).envelope;
      const reconciled = reconcileQueueEnvelopes([sanitizedIncoming, localSnap], now);
      persistedRev = Math.max(persistedRev, reconciled.rev);
      persistedTombstones = reconciled.tombstones;
      persistedAttManifest = sanitizeAttachmentManifest(reconciled.queueAttachmentIds);
      const nextQueues = sanitizeQueues(reconciled.queues);
      if (localNewItems.length) {
        nextQueues.new = localNewItems;
      } else {
        delete nextQueues.new;
      }
      const inColdBootWindow = now - tabBootAt <= COLD_BOOT_HYDRATION_WINDOW_MS;
      for (const rk of Object.keys(nextQueues)) {
        if (rk !== "new" && !prevKeys.has(rk) && !userReleasedColdKeys.has(rk)) {
          const rkItems = nextQueues[rk] ?? [];
          const hasPreBootRestoredItem =
            inColdBootWindow &&
            rkItems.some((it) => typeof it?.at !== "number" || it.at < tabBootAt - 2_000);
          if (hasPreBootRestoredItem) {
            coldBootGuard.addRestoredKeys([rk]);
          }
        }
      }
      queues = nextQueues;
      queueLoops = pruneQueueLoops(
        {
          ...reconciled.queueLoops,
          ...(localNewLoop && localNewItems.length ? { new: localNewLoop } : {}),
        },
        queues,
        { keepNew: true },
      );
      pruneOrphanFiles();
      render();
      scheduleExactCountdownWake?.();
      wakeBackgroundQueueOnVisible?.();
    };

    window.addEventListener(
      "storage",
      (ev: StorageEvent) => {
        if (sending || selfSaveDepth > 0) return;
        if (ev.key !== QUEUE_ENVELOPE_LS_KEY || !ev.newValue) return;
        try {
          applyReconciledExternalEnvelope(parseQueueEnvelope(JSON.parse(ev.newValue), Date.now()));
        } catch {
          /* ignore malformed storage event */
        }
      },
      { signal: ctx.signal },
    );

    // Queued in another tab, or restored via Backup import (never self-echoed from `save()`).
    ctx.on("data:changed", ({ key: k, value }: { key: string; value: unknown }) => {
      if (sending || selfSaveDepth > 0) return;
      if (
        k === `betterQueue:${QUEUE_ENVELOPE_DATA_KEY}` ||
        k === `betterQueue:${QUEUE_ENVELOPE_GLOBAL_KEY}`
      ) {
        applyReconciledExternalEnvelope(parseQueueEnvelope(value, Date.now()));
        return;
      }
      if (k === "betterQueue:queueAttachmentIds") {
        const hasUnsavedLocal = save.pending();
        const incomingManifest = sanitizeAttachmentManifest(value);
        persistedAttManifest = incomingManifest;
        if (!hasUnsavedLocal) {
          const allowed = new Set(Object.values(incomingManifest).flat());
          let changed = false;
          const nextQueues: Queues = {};
          for (const [ck, curItems] of Object.entries(queues)) {
            if (!Array.isArray(curItems)) continue;
            const filtered = curItems.filter((it) => {
              if (it?.attachments?.length && !(it.id in persistedTombstones)) {
                const keep = allowed.has(it.id);
                if (!keep) changed = true;
                return keep;
              }
              return true;
            });
            if (filtered.length) nextQueues[ck] = filtered;
            else if (curItems.length) changed = true;
          }
          if (changed) {
            queues = sanitizeQueues(nextQueues);
            pruneOrphanFiles();
            render();
          }
        }
      } else if (k === "betterQueue:queues") {
        const hasUnsavedLocal = save.pending();
        const allowedRemoteAtts = new Set(Object.values(persistedAttManifest).flat());
        const incoming = sanitizeQueues(value && typeof value === "object" ? (value as Queues) : {});
        const incomingIds = new Set<string>();
        for (const items of Object.values(incoming)) {
          if (Array.isArray(items)) {
            for (const it of items) if (it?.id) incomingIds.add(it.id);
          }
        }
        let addedLegacyTombstones = false;
        if (!hasUnsavedLocal) {
          const nowTs = Date.now();
          for (const [rawCk, curItems] of Object.entries(queues)) {
            if (!Array.isArray(curItems) || rawCk === "new") continue;
            for (const it of curItems) {
              if (!it?.id || incomingIds.has(it.id)) continue;
              if (it.attachments?.length && itemFiles.has(it.id) && allowedRemoteAtts.has(it.id)) continue;
              if (!(it.id in persistedTombstones)) {
                persistedTombstones[it.id] = nowTs;
                addedLegacyTombstones = true;
              }
            }
          }
        }
        const prevKeys = new Set(Object.keys(queues));
        const merged: Queues = {};
        for (const [ck, items] of Object.entries(incoming)) {
          if (ck === "new" || !Array.isArray(items)) continue;
          const kept = items.filter((it) => it?.id && !(it.id in persistedTombstones));
          if (kept.length) merged[ck] = kept;
        }
        // Preserve in-memory attachment-bearing items that are STILL live in `persistedAttManifest`
        // (or unsaved local items) so cross-tab text edits keep live attachments without resurrecting deleted ones.
        for (const [rawCk, curItems] of Object.entries(queues)) {
          if (!Array.isArray(curItems) || rawCk === "new") continue;
          const ck = canonicalQueueKey(rawCk);
          const localAtts = curItems.filter(
            (it) => it?.attachments?.length && itemFiles.has(it.id) && allowedRemoteAtts.has(it.id),
          );
          const localProtected = hasUnsavedLocal ? curItems : localAtts;
          if (!localProtected.length) continue;
          const base = merged[ck] ?? [];
          const existingIds = new Set(base.map((x) => x.id));
          const combined = [...base, ...localProtected.filter((x) => !existingIds.has(x.id) && !(x.id in persistedTombstones))].sort(
            (a, b) => (a.at || 0) - (b.at || 0),
          );
          if (combined.length) merged[ck] = combined;
        }
        if (queues.new?.length) {
          const keptLocalNew = queues.new.filter((x) => x?.id && !(x.id in persistedTombstones));
          if (keptLocalNew.length) merged.new = keptLocalNew;
        }
        queues = sanitizeQueues(merged);
        const inColdBootWindowLegacy = Date.now() - tabBootAt <= COLD_BOOT_HYDRATION_WINDOW_MS;
        for (const rk of Object.keys(queues)) {
          if (rk !== "new" && !prevKeys.has(rk) && !userReleasedColdKeys.has(rk)) {
            const rkItems = queues[rk] ?? [];
            const hasPreBootItem =
              inColdBootWindowLegacy &&
              rkItems.some((it) => typeof it?.at !== "number" || it.at < tabBootAt - 2_000);
            if (hasPreBootItem) {
              coldBootGuard.addRestoredKeys([rk]);
            }
          }
        }
        pruneOrphanFiles();
        if (addedLegacyTombstones) save();
        render();
        scheduleExactCountdownWake?.();
        wakeBackgroundQueueOnVisible?.();
      } else if (k === "betterQueue:queueLoops") {
        const incoming = value && typeof value === "object" ? value : {};
        queueLoops = pruneQueueLoops(
          {
            ...(incoming as Record<string, unknown>),
            ...(queueLoops.new && queues.new?.length ? { new: queueLoops.new } : {}),
          },
          queues,
          { keepNew: true },
        );
        render();
      }
    });

    const waitMode = (): QueueWaitMode => normalizeQueueWaitMode(ctx.settings.waitMode);
    const replying = () => gemini.isGenerating();
    const currentTurnReplying = () =>
      typeof gemini.isCurrentTurnGenerating === "function" ? gemini.isCurrentTurnGenerating() : gemini.isGenerating();
    const awaitingSubagentSynthesis = () =>
      typeof gemini.isAwaitingSubagentSynthesis === "function" ? gemini.isAwaitingSubagentSynthesis() : false;
    const visibleStopButton = (): HTMLElement | null => {
      for (const el of gemini.qa(gemini.SEL.stop)) {
        if (el.closest(gemini.SEL.immersiveHost ?? gemini.SEL.immersiveChip)) continue;
        const btn = el.matches("button") ? el : el.querySelector<HTMLElement>("button") ?? el;
        const r = btn.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && isVisible(btn)) return btn;
      }
      return null;
    };
    const visibleSteerButton = (): HTMLElement | null => {
      const steerSel = (gemini.SEL as Record<string, string | undefined>).steer;
      if (!steerSel) return null;
      for (const el of gemini.qa(steerSel)) {
        if (el.closest(gemini.SEL.immersiveHost ?? gemini.SEL.immersiveChip)) continue;
        const btn = el.matches("button") ? el : el.querySelector<HTMLElement>("button") ?? el;
        const r = btn.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && isVisible(btn)) return btn;
      }
      return null;
    };
    const isPeerCrossTabGenerating = (): boolean => {
      const curConvId = normalizeConversationId(gemini.route().conversationId);
      if (!curConvId) return false;
      const snap = readCrossTabConvStatusSnapshot(curConvId, Date.now(), {
        excludeOwnTab: true,
        excludeHydratedBoot: true,
      });
      if (snap?.state !== "live") return false;
      return (
        gemini.qa(gemini.SEL.conversationTurn).length > 0 ||
        gemini.qa(gemini.SEL.modelResponse).length > 0 ||
        gemini.qa(gemini.SEL.thoughts).length > 0
      );
    };
    const isLiveTurnBusyNow = () => {
      if (currentTurnReplying() || !!visibleStopButton() || !!visibleSteerButton()) return true;
      if (
        hasLiveSteerOrPendingContinuation(document, {
          turnSel: gemini.SEL.conversationTurn,
          userSel: gemini.SEL.userQuery,
          modelSel: gemini.SEL.modelResponse,
          actionsSel: gemini.SEL.responseActions,
          errorSel: gemini.SEL.error,
          hasPromptContent: gemini.hasUserPromptContent,
        })
      ) {
        return true;
      }
      const chatSessionNow = readIslandChatSessionActivity(document, gemini.SEL.modelResponse);
      if (
        chatSessionNow &&
        !chatSessionNow.isSubagentAwaitingInput &&
        (chatSessionNow.hasActiveStream ||
          chatSessionNow.isStreaming ||
          chatSessionNow.hasRunningAgenticTask)
      ) {
        return true;
      }
      const tailResp = gemini.qa(gemini.SEL.modelResponse).pop() ?? null;
      const tailHasActions = Boolean(tailResp?.querySelector?.(gemini.SEL.responseActions));
      if (tailHasActions) return false;
      const curConvId = normalizeConversationId(gemini.route().conversationId);
      if (curConvId && readRelayConversationState(document, curConvId) === "running") return true;
      return isPeerCrossTabGenerating();
    };
    const isTailSettledWithFollowUpChips = (): boolean => {
      const tailResp = gemini.qa(gemini.SEL.modelResponse).pop() ?? null;
      if (!tailResp) return false;
      if (!responseHasTerminalFollowUpChips(tailResp, gemini.SEL.conversationTurn)) return false;
      if (
        hasRunningSubagents(document, gemini.SEL.modelResponse, {
          turnSel: gemini.SEL.conversationTurn,
          userSel: gemini.SEL.userQuery,
          hasPromptContent: gemini.hasUserPromptContent,
        })
      ) {
        return false;
      }
      const users = gemini.qa(gemini.SEL.userQuery).filter(
        (u) => (typeof gemini.hasUserPromptContent === "function" ? gemini.hasUserPromptContent(u) : (u.textContent ?? "").trim().length > 0),
      );
      const lastUser = users[users.length - 1] ?? null;
      if (
        lastUser &&
        typeof tailResp.compareDocumentPosition === "function" &&
        (tailResp.compareDocumentPosition(lastUser) & 4) !== 0
      ) {
        return false;
      }
      return responseIsTrulyFinalized(
        tailResp,
        gemini.SEL.responseActions,
        gemini.SEL.error,
        gemini.SEL.conversationTurn,
      );
    };
    const isHoldingForFullSynthesis = () =>
      waitMode() === "full" &&
      !isLiveTurnBusyNow() &&
      !isTailSettledWithFollowUpChips() &&
      awaitingSubagentSynthesis();
    const isReplyingNow = () => {
      const liveBusy = isLiveTurnBusyNow();
      if (waitMode() === "turn") return liveBusy;
      if (liveBusy) return true;
      if (isTailSettledWithFollowUpChips()) return false;
      return replying() || awaitingSubagentSynthesis();
    };
    let bypassSendClick = false;
    let bypassEnterKey = false;
    const ATTACHMENT_PREVIEW_SEL =
      "uploader-file-preview, user-query-file-preview, .uploaded-file-preview, .file-preview-container, [data-test-id*='attachment' i], [data-test-id*='file-preview' i], [data-testid*='attachment' i], [data-testid*='file-preview' i]";

    const findIslandPreviewImages = (comp: Element): HTMLImageElement[] => {
      const dock = comp.matches("[data-chat-composer-dock]")
        ? comp
        : comp.querySelector("[data-chat-composer-dock]");
      if (!dock) return [];
      const out: HTMLImageElement[] = [];
      for (const img of dock.querySelectorAll<HTMLImageElement>(
        "[data-testid='attachment-tile'] img, [data-test-id='attachment-tile'] img, img[src^='blob:'], img[src^='data:image/']",
      )) {
        if (
          img.closest(
            "[data-ggpp-silent-mask], .ggpp-chatbar, [data-ggpp-own], [data-lexical-editor='true'], [data-test-id='prompt-input'], [data-testid='prompt-input'], button[aria-label*='Avatar' i], a[href*='SignOutOptions']",
          )
        ) {
          continue;
        }
        out.push(img);
      }
      return out;
    };

    const composerHasAttachments = (): boolean => composerHasStagedAttachments(gemini.composer());
    const collectLivePreviewElements = (comp: Element | null | undefined): Element[] => {
      if (!comp) return [];
      const topTiles = getTopLevelAttachmentTiles(comp);
      if (topTiles.length > 0) return topTiles;
      return findIslandPreviewImages(comp);
    };
    const composerHasUnclaimedAttachments = (): boolean => {
      const comp = gemini.composer();
      if (!comp || !composerHasStagedAttachments(comp)) return false;
      const liveNodes = collectLivePreviewElements(comp);
      if (liveNodes.length === 0) return !pendingAttachmentEnqueueClear;
      return liveNodes.some((node) => !claimedPreviewNodes.has(node));
    };

    const attachmentStaging = createAttachmentStagingTracker({
      composerHasAttachments: composerHasUnclaimedAttachments,
    });
    const hasPendingOrMountedAttachments = (): boolean => attachmentStaging.hasPendingOrMounted();
    const stageFiles = (incoming: File[]) => {
      attachmentStaging.stageFiles(incoming);
    };

    const extractTransferFiles = (dt: DataTransfer | null | undefined): File[] => {
      if (!dt) return [];
      const out: File[] = [];
      if (dt.files?.length) {
        for (const f of Array.from(dt.files)) if (f) out.push(f);
        return out;
      }
      if (dt.items?.length) {
        for (const it of Array.from(dt.items)) {
          if (it.kind === "file") {
            const f = it.getAsFile();
            if (f) out.push(f);
          }
        }
      }
      return out;
    };

    document.addEventListener(
      "paste",
      (e) => {
        if (internalAttach) return;
        const t = eventElement(e.target);
        if (t?.closest?.("#ggpp-layer")) return;
        const comp = gemini.composer();
        if (comp && t && !comp.contains(t) && !comp.contains(document.activeElement)) return;
        stageFiles(extractTransferFiles(e.clipboardData));
      },
      { capture: true, signal: ctx.signal },
    );

    document.addEventListener(
      "drop",
      (e) => {
        if (internalAttach) return;
        if (eventElement(e.target)?.closest?.("#ggpp-layer")) return;
        stageFiles(extractTransferFiles(e.dataTransfer));
      },
      { capture: true, signal: ctx.signal },
    );

    document.addEventListener(
      "change",
      (e) => {
        if (internalAttach) return;
        const t = e.target;
        if (eventElement(t)?.closest?.("#ggpp-layer")) return;
        if (t instanceof HTMLInputElement && t.type === "file" && t.files?.length) {
          stageFiles(Array.from(t.files));
        }
      },
      { capture: true, signal: ctx.signal },
    );

    document.addEventListener(
      "click",
      (e) => {
        if (internalAttach || clearingAttachmentClicks > 0 || !attachmentStaging.hasEntries()) return;
        const comp = gemini.composer();
        const t = eventElement(e.target);
        if (!comp || !t || !comp.contains(t)) return;
        const btn = t.closest?.("button");
        const tileContainer =
          btn?.closest?.("li, uploader-file-preview, user-query-file-preview, .uploaded-file-preview, .file-preview-container") ??
          btn?.parentElement ??
          null;
        const inAttachmentTileItem = Boolean(
          tileContainer?.querySelector?.(
            "[data-testid='attachment-tile'], [data-test-id='attachment-tile'], img[src^='blob:'], img[src^='data:image/']",
          ),
        );
        if (btn && (t.closest?.(ATTACHMENT_PREVIEW_SEL) || inAttachmentTileItem)) {
          const aria = (btn.getAttribute("aria-label") || "").trim();
          const removedName = extractRemovedFilename(aria);
          const allTileEls = getTopLevelAttachmentTiles(comp);
          const clickedTile =
            allTileEls.find((tile) => tile.contains(btn)) ??
            tileContainer?.querySelector?.("[data-testid='attachment-tile'], [data-test-id='attachment-tile']") ??
            tileContainer;
          const clickedIdx = clickedTile ? allTileEls.indexOf(clickedTile as Element) : -1;
          setTimeout(() => {
            attachmentStaging.removeManualFile({ removedName, clickedIdx });
          }, 150);
        }
      },
      { capture: true, signal: ctx.signal },
    );

    ctx.on("gemini:response-start", () => {
      setTimeout(() => {
        attachmentStaging.clearIfUnmounted();
      }, 200);
    });

    async function captureComposerFiles(snapshotStaged?: readonly File[]): Promise<File[]> {
      if (snapshotStaged?.length) return [...snapshotStaged];
      const freshStaged = attachmentStaging.getFreshFiles();
      if (freshStaged.length) return freshStaged;
      // If an upload is in-flight before its blob preview mounted, wait briefly for the preview tile.
      if (composerHasPendingAttachmentUpload(gemini.composer())) {
        await until(() => attachmentStaging.hasEntries() || !composerHasPendingAttachmentUpload(gemini.composer()), 1500);
        const afterWait = attachmentStaging.getFreshFiles();
        if (afterWait.length) return afterWait;
      }
      if (!composerHasAttachments()) {
        attachmentStaging.clearIfUnmounted();
        return [];
      }
      // Fallback: reconstruct blob/data preview images already mounted in the composer.
      const comp = gemini.composer();
      if (!comp) return [];
      const recovered: File[] = [];
      const imgs = new Set<HTMLImageElement>(
        comp.querySelectorAll<HTMLImageElement>(
          "uploader-file-preview img, .file-preview-container img, .uploaded-file-preview img, [data-test-id*='file-preview' i] img, [data-testid*='file-preview' i] img, [data-test-id='attachment-tile'] img, [data-testid='attachment-tile'] img, ul li img",
        ),
      );
      for (const img of findIslandPreviewImages(comp)) imgs.add(img);
      let idx = 1;
      for (const img of imgs) {
        if (
          img.closest(
            "[data-ggpp-silent-mask], .ggpp-chatbar, [data-ggpp-own], [data-lexical-editor='true'], .ql-editor, rich-textarea, [data-test-id='prompt-input'], [data-testid='prompt-input'], button[aria-label*='Avatar' i], a[href*='SignOutOptions']",
          )
        ) {
          continue;
        }
        const src = img.currentSrc || img.src || "";
        if (!src.startsWith("blob:") && !src.startsWith("data:")) continue;
        try {
          const blob = await fetch(src).then((r) => r.blob());
          const ext = (blob.type.split("/")[1] || "png").replace(/[^a-z0-9]/gi, "") || "png";
          const name = img.alt?.trim() || `image-${idx++}.${ext}`;
          recovered.push(new File([blob], name, { type: blob.type || "image/png" }));
        } catch {
          /* ignore unreadable preview */
        }
      }
      return recovered;
    }

    function clearComposerAttachments(preferRemoveButtons = true) {
      const comp = gemini.composer();
      if (!comp) return;
      clearingAttachmentClicks++;
      try {
        clearComposerStagedAttachments(comp, gemini.editor(), { preferRemoveButtons });
      } finally {
        clearingAttachmentClicks--;
      }
    }

    async function attachFilesToComposer(files: File[]): Promise<boolean> {
      if (!files.length) return true;
      const pageWin = (resolveNetHookWindow() ?? (typeof window !== "undefined" ? window : null)) as
        | (Window & typeof globalThis)
        | null;
      const DataTransferCtor = pageWin?.DataTransfer ?? (typeof DataTransfer !== "undefined" ? DataTransfer : undefined);
      if (!DataTransferCtor) return false;
      const comp = gemini.composer();
      const target = gemini.editor() ?? comp;
      if (!target) return false;
      let dt: DataTransfer;
      try {
        dt = new DataTransferCtor();
        for (const f of files) dt.items.add(f);
      } catch {
        if (typeof DataTransfer === "undefined") return false;
        dt = new DataTransfer();
        for (const f of files) dt.items.add(f);
      }
      const ClipboardEventCtor =
        pageWin?.ClipboardEvent ?? (typeof ClipboardEvent === "function" ? ClipboardEvent : undefined);
      const DragEventCtor = pageWin?.DragEvent ?? (typeof DragEvent === "function" ? DragEvent : undefined);
      const EventCtor = pageWin?.Event ?? Event;
      internalAttach = true;
      try {
        // 1) Native paste event on the editor (supported for images and files in Gemini).
        if (typeof ClipboardEventCtor === "function") {
          target.focus?.();
          let pasteEv: ClipboardEvent;
          try {
            pasteEv = new ClipboardEventCtor("paste", { bubbles: true, cancelable: true, clipboardData: dt });
          } catch {
            pasteEv = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt });
          }
          target.dispatchEvent(pasteEv);
          if (await until(composerHasAttachments, 700)) return true;
        }
        // 2) Fallback: drop event on editor / composer.
        if (typeof DragEventCtor === "function") {
          let dropEv: DragEvent;
          try {
            dropEv = new DragEventCtor("drop", { bubbles: true, cancelable: true, dataTransfer: dt });
          } catch {
            dropEv = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt });
          }
          target.dispatchEvent(dropEv);
          if (comp && comp !== target && !composerHasAttachments()) {
            comp.dispatchEvent(dropEv);
          }
          if (await until(composerHasAttachments, 700)) return true;
        }
        // 3) Fallback: hidden <input type="file"> inside composer or document.
        const input = comp?.querySelector<HTMLInputElement>('input[type="file"]') ?? document.querySelector<HTMLInputElement>('input[type="file"]');
        if (input) {
          input.files = dt.files;
          input.dispatchEvent(new EventCtor("change", { bubbles: true }));
          if (await until(composerHasAttachments, 700)) return true;
        }
        return composerHasAttachments();
      } catch (e) {
        ctx.log.warn("re-attaching queued files failed", e);
        return false;
      } finally {
        internalAttach = false;
      }
    }

    // ---------- queueing ----------

    const normQueueText = (s: string) =>
      s
        .replace(/\r\n?/g, "\n")
        .replace(/\u00a0/g, " ")
        .replace(/[\u200b-\u200d\ufeff]/g, "")
        .replace(/^[ \t]+$/gm, "")
        .trim();

    const composerHasTextOrChips = () => {
      if (normQueueText(gemini.editorText()).length > 0) return true;
      const ed = gemini.editor();
      return Boolean(
        ed?.querySelector?.(
          "[data-at-mention-chip], [data-mention-tool-name], .query-mention-chip, [data-mention-name], .mention-chip, .ql-mention, span.mention[data-denotation-char='@'], .extension-mention, .inline-chip, [data-chip-raw-text], [data-doc-chip-title]",
        ),
      );
    };

    let pendingEnqueueClear: Promise<void> | null = null;
    let lastQueuedTextNorm = "";
    let lastQueuedAt = 0;

    const clearComposerAfterEnqueue = (blurAfter: boolean) => {
      const ek = key();
      const enqueueEpoch = attachmentStaging.epoch;
      gemini.setEditorText("");
      const schedulePostEnqueueDraftFinalize = () => {
        const finalizeDelays = [120, 260, 420, 700, 1100];
        const step = (idx: number) => {
          if (sending) return;
          if (key() !== ek) {
            purgePersistedGeminiChatDraft(gemini.editor(), ek, { clearAttachments: true });
            return;
          }
          if (attachmentStaging.epoch !== enqueueEpoch) return;
          if (!composerHasTextOrChips() && !composerHasAttachments()) {
            syncEmptyComposerPostSend(gemini.editor(), ek);
            return;
          }
          if (idx < finalizeDelays.length) {
            const delayMs = idx === 0 ? finalizeDelays[0]! : finalizeDelays[idx]! - finalizeDelays[idx - 1]!;
            setTimeout(() => step(idx + 1), delayMs);
          }
        };
        setTimeout(() => step(0), finalizeDelays[0]);
      };
      if (!composerHasTextOrChips()) {
        if (!composerHasAttachments() && !attachmentStaging.hasEntries()) {
          syncEmptyComposerPostSend(gemini.editor(), ek);
        }
        if (blurAfter) gemini.blurComposer?.();
        schedulePostEnqueueDraftFinalize();
        return;
      }
      const task = (async () => {
        let retried = false;
        const deadline = Date.now() + 360;
        while (Date.now() < deadline && composerHasTextOrChips()) {
          await sleep(25);
          if (!retried && composerHasTextOrChips() && deadline - Date.now() <= 240) {
            retried = true;
            gemini.setEditorText("");
          }
        }
        if (blurAfter && !composerHasTextOrChips()) {
          gemini.blurComposer?.();
        }
        schedulePostEnqueueDraftFinalize();
      })();
      pendingEnqueueClear = task.finally(() => {
        if (pendingEnqueueClear === task) pendingEnqueueClear = null;
      });
    };

    const resolveEffectiveComposerDraftText = (): string => {
      const rawText = gemini.editorText().trim();
      if (rawText) return rawText;
      const ed = gemini.editor();
      if (!ed) return "";
      const chips = readEditorChipNames(ed);
      if (!chips.length) return "";
      return chips.map((c) => (c.startsWith("@") ? c : `@${c}`)).join(" ");
    };

    function enqueueComposerDraft(e: Event, opts: { openCountdown?: boolean; openLoop?: boolean } = {}) {
      if (sending || enqueueingAttachment) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      const k = key();
      const text = resolveEffectiveComposerDraftText();
      const quote = readComposerNativeQuote(gemini.composer());
      const quoteMeta = quote ? readComposerNativeQuotePayloads(gemini.composer()) : [];
      const hasAtt = hasPendingOrMountedAttachments();
      if (!k || (!text && !hasAtt && !quote)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (list(k).length >= MAX_ITEMS) {
        ui.toast({ title: "Queue is full", body: `At most ${MAX_ITEMS} messages can wait in one chat.`, icon: I.list });
        return;
      }
      lastQueuedTextNorm = normQueueText(text);
      lastQueuedAt = Date.now();
      if (!hasAtt) {
        const id = uid("q");
        const originCk = canonicalQueueKey(resolveKey(k));
        setList(k, [
          ...list(k),
          {
            id,
            text: text.slice(0, MAX_TEXT),
            ...(quote ? { quote: quote.slice(0, MAX_TEXT) } : {}),
            ...(quoteMeta.length ? { quoteMeta } : {}),
            model: stripThinkingLevelSuffix(models()?.current()),
            thinkingLevel: resolveEnqueueThinkingLevel(),
            at: Date.now(),
            originConvKey: originCk,
            originWriterId: writerId,
          },
        ]);
        if (quote) clearComposerNativeQuote(gemini.composer());
        if (opts.openCountdown) {
          clearComposerAfterEnqueue(false);
          openCountdownModal(k, id);
        } else if (opts.openLoop) {
          clearComposerAfterEnqueue(false);
          openLoopModal(k, id);
        } else {
          clearComposerAfterEnqueue(true);
        }
        return;
      }
      const { files: snapshotStaged, epoch: capturedEpoch } = attachmentStaging.consumeFreshFiles();
      const hadPendingUploadAtEnqueue = composerHasPendingAttachmentUpload(gemini.composer());
      const blurAfterClear = !opts.openCountdown && !opts.openLoop;
      for (const node of collectLivePreviewElements(gemini.composer())) {
        claimedPreviewNodes.add(node);
      }
      enqueueingAttachment = true;
      const clearTask = (async () => {
        let releasedEnqueueLock = false;
        const releaseEnqueueLock = () => {
          if (releasedEnqueueLock) return;
          releasedEnqueueLock = true;
          enqueueingAttachment = false;
        };
        try {
          const files = await captureComposerFiles(snapshotStaged);
          if (!files.length) {
            claimedPreviewNodes = new WeakSet<Element>();
            ui.toast({ title: "Attachment couldn't be queued", body: "Only local files and pasted/dropped images can be queued.", icon: I.list });
            return;
          }
          const id = uid("q");
          const originCk = canonicalQueueKey(resolveKey(k));
          const queuedItem: Item = {
            id,
            text: text.slice(0, MAX_TEXT),
            ...(quote ? { quote: quote.slice(0, MAX_TEXT) } : {}),
            ...(quoteMeta.length ? { quoteMeta } : {}),
            model: stripThinkingLevelSuffix(models()?.current()),
            thinkingLevel: resolveEnqueueThinkingLevel(),
            at: Date.now(),
            attachments: files.map((f) => ({ name: f.name || "attachment", type: f.type, size: f.size })),
            originConvKey: originCk,
            originWriterId: writerId,
          };
          itemFiles.set(id, files);
          ensureItemThumbUrl(id, files);
          if (ctx.settings.persistAcrossRefresh) {
            void savePersistedQueueAttachment(toFileStoreConvKey(resolveKey(k)), queuedItem, files);
          }
          setList(k, [...list(k), queuedItem]);
          const mountedAtClearStart = composerHasAttachments();
          for (const node of collectLivePreviewElements(gemini.composer())) {
            claimedPreviewNodes.add(node);
          }
          if (mountedAtClearStart) {
            clearComposerAttachments(true);
          }
          if (quote) clearComposerNativeQuote(gemini.composer());
          if (opts.openCountdown) {
            clearComposerAfterEnqueue(false);
            openCountdownModal(k, id);
          } else if (opts.openLoop) {
            clearComposerAfterEnqueue(false);
            openLoopModal(k, id);
          } else {
            clearComposerAfterEnqueue(true);
          }
          // Release `enqueueingAttachment` right after the item is queued and initial composer clear
          // is dispatched so immediate follow-up typed messages can queue on `Enter` without blocking,
          // while `pendingAttachmentEnqueueClear` still guards `sendItem` until DOM teardown finishes!
          releaseEnqueueLock();
          if (mountedAtClearStart) {
            await until(() => !composerHasAttachments(), 360);
          }
          await runPostEnqueueAttachmentClear({
            capturedKey: k,
            capturedEpoch,
            hadSnapshotFiles: snapshotStaged.length > 0,
            hadPendingUploadAtEnqueue,
            alreadyRanInitialWave: mountedAtClearStart,
            getCurrentKey: key,
            getCurrentEpoch: () => attachmentStaging.epoch,
            composerHasAttachments,
            composerHasPendingUpload: () => composerHasPendingAttachmentUpload(gemini.composer()),
            composerHasTextOrChips,
            clearComposerAttachments,
            until,
            sleep,
            onVerifiedEmptySameKey: () => {
              syncEmptyComposerPostSend(gemini.editor(), k);
              if (blurAfterClear) gemini.blurComposer?.();
            },
            onSwitchedKeyPurge: () => {
              purgePersistedGeminiChatDraft(gemini.editor(), k, { clearAttachments: true });
            },
          });
        } finally {
          releaseEnqueueLock();
        }
      })();
      pendingAttachmentEnqueueClear = clearTask.finally(() => {
        if (pendingAttachmentEnqueueClear === clearTask) {
          pendingAttachmentEnqueueClear = null;
        }
      });
    }

    const isEligibleQueueEnterTarget = (evOrTarget: Event | EventTarget | null): boolean => {
      const isEventObj = Boolean(evOrTarget && typeof (evOrTarget as Event).composedPath === "function");
      const target = isEventObj ? ((evOrTarget as Event).target ?? null) : (evOrTarget as EventTarget | null);
      const pathNodes = isEventObj ? (evOrTarget as Event).composedPath() : target ? [target] : [];
      const ed = gemini.editor();
      if (ed && (pathNodes.includes(ed) || (target instanceof Node && ed.contains(target)))) return true;
      const comp = gemini.composer();
      const el =
        eventElement(target) ??
        (pathNodes.find((n): n is Element => n instanceof Element) ?? null);
      if (
        el?.closest?.(
          "button, a, input, select, textarea, [role='menu'], [role='listbox'], [role='dialog'], [role='alertdialog'], #ggpp-layer",
        )
      ) {
        return false;
      }
      const inOtherEditable = Boolean(
        el?.closest?.("[contenteditable='true'], [contenteditable='plaintext-only'], [contenteditable='']") &&
          (!comp || !comp.contains(el)),
      );
      if (inOtherEditable) return false;
      const inComposerShell = Boolean(
        (comp && (pathNodes.includes(comp) || (target instanceof Node && comp.contains(target)))) ||
          el?.closest?.("[data-chat-composer-dock], input-container, input-area-v2, rich-textarea"),
      );
      if (
        inComposerShell &&
        (composerHasTextOrChips() ||
          hasPendingOrMountedAttachments() ||
          Boolean(readComposerNativeQuote(comp)))
      ) {
        return true;
      }
      if (!hasPendingOrMountedAttachments()) return false;
      if (target === document.body || target === document.documentElement || target === document || target === window) {
        const hasVisibleModalOrMenu = Array.from(
          document.querySelectorAll<HTMLElement>(
            "[role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox'], .ggpp-modal, .ggpp-backdrop",
          ),
        ).some((m) => isVisible(m) && m.getAttribute("data-closed") === null && m.getAttribute("aria-hidden") !== "true");
        if (hasVisibleModalOrMenu) {
          return false;
        }
        return true;
      }
      return false;
    };

    window.addEventListener(
      "keydown",
      (e) => {
        if (
          bypassEnterKey ||
          document.documentElement.dataset.ggppAcSending === "1" ||
          document.documentElement.dataset.ggppCiSending === "1" ||
          document.documentElement.dataset.ggppRewriting === "1" ||
          e.key !== "Enter" ||
          (e.shiftKey && !e.altKey) ||
          e.ctrlKey ||
          e.metaKey ||
          e.repeat ||
          e.isComposing ||
          e.keyCode === 229
        ) {
          return;
        }
        if (!isEligibleQueueEnterTarget(e) || isAnyMentionPopupVisible(document)) return;
        if (e.altKey) {
          enqueueComposerDraft(e, e.shiftKey ? { openLoop: true } : { openCountdown: true });
          return;
        }
        if (!isReplyingNow()) return;
        enqueueComposerDraft(e);
      },
      { capture: true, signal: ctx.signal },
    );

    const suppressQueueSendPointer = (e: Event) => {
      if (
        !e.isTrusted ||
        ("button" in e && typeof (e as MouseEvent).button === "number" && (e as MouseEvent).button !== 0) ||
        (e as MouseEvent).ctrlKey ||
        (e as MouseEvent).metaKey ||
        e.defaultPrevented ||
        bypassSendClick ||
        document.documentElement.dataset.ggppAcSending === "1" ||
        document.documentElement.dataset.ggppCiSending === "1" ||
        document.documentElement.dataset.ggppRewriting === "1" ||
        !isReplyingNow()
      ) {
        return;
      }
      const btn = eventElement(e.target)?.closest?.<HTMLElement>(gemini.SEL.sendButton);
      if (!btn || !isMainComposerSendButton(btn)) return;
      e.stopPropagation();
      e.stopImmediatePropagation();
    };
    window.addEventListener("pointerdown", suppressQueueSendPointer, { capture: true, signal: ctx.signal });
    window.addEventListener("mousedown", suppressQueueSendPointer, { capture: true, signal: ctx.signal });
    window.addEventListener("touchstart", suppressQueueSendPointer, { capture: true, signal: ctx.signal });

    function enqueueQuickReplyPrompt(
      e: Event,
      quickText: string,
      opts: { openCountdown?: boolean; openLoop?: boolean } = {},
    ) {
      const text = quickText.trim();
      if (!text) return;
      if (sending || enqueueingAttachment) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        return;
      }
      const k = key();
      if (!k) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (list(k).length >= MAX_ITEMS) {
        ui.toast({
          title: "Queue is full",
          body: `At most ${MAX_ITEMS} messages can wait in one chat.`,
          icon: I.list,
        });
        return;
      }
      lastQueuedTextNorm = normQueueText(text);
      lastQueuedAt = Date.now();
      const id = uid("q");
      const originCk = canonicalQueueKey(resolveKey(k));
      setList(k, [
        ...list(k),
        {
          id,
          text: text.slice(0, MAX_TEXT),
          model: stripThinkingLevelSuffix(models()?.current()),
          thinkingLevel: resolveEnqueueThinkingLevel(),
          at: Date.now(),
          originConvKey: originCk,
          originWriterId: writerId,
        },
      ]);
      if (opts.openCountdown) {
        openCountdownModal(k, id);
      } else if (opts.openLoop) {
        openLoopModal(k, id);
      }
    }

    window.addEventListener(
      "click",
      (e) => {
        if (
          e.defaultPrevented ||
          bypassSendClick ||
          ("button" in e && typeof (e as MouseEvent).button === "number" && (e as MouseEvent).button !== 0) ||
          (e as MouseEvent).ctrlKey ||
          (e as MouseEvent).metaKey ||
          document.documentElement.dataset.ggppAcSending === "1" ||
          document.documentElement.dataset.ggppCiSending === "1" ||
          document.documentElement.dataset.ggppRewriting === "1"
        ) {
          return;
        }
        const altHeld = Boolean((e as MouseEvent).altKey);
        const replying = isReplyingNow();
        if (!altHeld && !replying) return;
        const quickMatch = resolveQuickReplyClick(e.target);
        if (quickMatch) {
          enqueueQuickReplyPrompt(
            e,
            quickMatch.query,
            altHeld ? ((e as MouseEvent).shiftKey ? { openLoop: true } : { openCountdown: true }) : {},
          );
          return;
        }
        if (!replying) return;
        const btn = eventElement(e.target)?.closest?.<HTMLElement>(gemini.SEL.sendButton);
        if (!btn || !isMainComposerSendButton(btn)) return;
        enqueueComposerDraft(e);
      },
      { capture: true, signal: ctx.signal },
    );

    // ---------- sending ----------

    const postQueueMacroYield = (): Promise<void> =>
      new Promise<void>((resolve) => {
        if (typeof MessageChannel === "function") {
          try {
            const ch = new MessageChannel();
            ch.port1.onmessage = () => {
              ch.port1.onmessage = null;
              resolve();
            };
            ch.port2.postMessage(0);
            return;
          } catch {
            /* fallback below */
          }
        }
        queueMicrotask(resolve);
      });

    const fastQueueYield = async (ms: number): Promise<void> => {
      if (document.hidden) {
        await postQueueMacroYield();
        await postQueueMacroYield();
        return;
      }
      await sleep(ms);
    };

    async function until(test: () => boolean, ms: number) {
      if (test()) return true;
      if (document.hidden) {
        for (let m = 0; m < 3; m++) {
          await postQueueMacroYield();
          if (test()) return true;
        }
      }
      const end = Date.now() + ms;
      const minPolls = 4;
      let polls = 0;
      const rootTarget: Node | null = (() => {
        if (typeof MutationObserver !== "function" || typeof Node === "undefined") return null;
        const cand = document.documentElement ?? document.body;
        return cand instanceof Node ? cand : null;
      })();
      while (Date.now() < end || polls < minPolls) {
        polls++;
        if (rootTarget) {
          await new Promise<void>((resolve) => {
            let done = false;
            let tid: ReturnType<typeof setTimeout> | undefined;
            const finish = () => {
              if (done) return;
              done = true;
              mo.disconnect();
              if (tid !== undefined) clearTimeout(tid);
              resolve();
            };
            const mo = new MutationObserver(() => {
              if (test()) finish();
            });
            try {
              mo.observe(rootTarget, {
                childList: true,
                subtree: true,
                attributes: true,
                characterData: true,
              });
            } catch {
              /* ignore non-DOM test stubs */
            }
            tid = setTimeout(finish, 80);
          });
        } else {
          await sleep(80);
        }
        if (test()) return true;
      }
      return test();
    }

    let internalStopUntil = 0;

    const canClickSend = () => isActionableSendButton(gemini.sendButton());
    const contentUsers = () => gemini.qa(gemini.SEL.userQuery).filter((u) => gemini.hasUserPromptContent(u));

    async function sendItem(k: string, it: Item, opts: { immediate?: boolean } = {}) {
      const immediate = !!opts.immediate;
      const targetKey = canonicalQueueKey(resolveKey(k));
      const isStillTargetRoute = (): boolean => {
        const cur = key();
        return Boolean(cur && targetKey && canonicalQueueKey(resolveKey(cur)) === targetKey);
      };
      const itemOriginCk =
        typeof it.originConvKey === "string" && it.originConvKey.length > 0
          ? canonicalQueueKey(it.originConvKey)
          : "";
      if (itemOriginCk && itemOriginCk !== "new" && itemOriginCk !== targetKey) {
        const curBucket = list(targetKey).filter((x) => x.id !== it.id);
        setList(targetKey, curBucket, { keepColdHold: true });
        const trueBucket = list(itemOriginCk);
        if (!trueBucket.some((x) => x.id === it.id)) {
          setList(itemOriginCk, [...trueBucket, it], { keepColdHold: true });
        }
        return;
      }
      if (sending) {
        if (immediate && isStillTargetRoute()) pendingImmediate = { k: targetKey, id: it.id };
        return;
      }
      if (pendingAttachmentEnqueueClear) {
        await pendingAttachmentEnqueueClear;
        if (sending || paused.has(targetKey) || !isStillTargetRoute()) return;
        if (!list(targetKey).some((x) => x.id === it.id)) return;
      }
      if (!isStillTargetRoute()) return;
      if (composerHasAttachments()) {
        paused.add(targetKey);
        render();
        ui.toast({ title: "Queue paused", body: "Clear or send your draft attachment in the composer, then press Resume.", icon: I.list });
        return;
      }
      if (readComposerNativeQuote(gemini.composer())) {
        paused.add(targetKey);
        render();
        ui.toast({ title: "Queue paused", body: "Clear or send your quoted draft in the composer, then press Resume.", icon: I.list });
        return;
      }
      if (k === "new" && targetKey === "new") adoptedNewKey = null;
      sending = true;
      stoppedAt = 0;
      paused.delete(targetKey);
      render();
      if (pendingEnqueueClear) {
        await pendingEnqueueClear;
        if (!isStillTargetRoute()) {
          sending = false;
          render();
          return;
        }
      }
      const rawDraftSnapshot = gemini.editorText().trim();
      const rawDraftNorm = normQueueText(rawDraftSnapshot);
      const isStaleQueuedResidue =
        Boolean(rawDraftNorm) &&
        (rawDraftNorm === normQueueText(it.text) ||
          (Boolean(lastQueuedTextNorm) &&
            Date.now() - lastQueuedAt < 4000 &&
            (rawDraftNorm === lastQueuedTextNorm || lastQueuedTextNorm.startsWith(rawDraftNorm))));
      const draft = isStaleQueuedResidue ? "" : rawDraftSnapshot;
      const m = models();
      const before = stripThinkingLevelSuffix(m?.current());
      let beforeLevel = normalizeThinkingLevel(m?.currentThinkingLevel?.());
      const wantedModel = repairSavedModelLabel(it.model, m?.list());
      const wantedLevel: ThinkingLevel = normalizeThinkingLevel(it.thinkingLevel) ?? DEFAULT_THINKING_LEVEL;
      let switchedModel = false;
      const switchModelAndThinking = async (targetModel: string, targetLevel: ThinkingLevel) => {
        if (!m || !targetModel) return false;
        const curModelNow = stripThinkingLevelSuffix(m.current());
        const curLevelNow = normalizeThinkingLevel(m.currentThinkingLevel?.());
        const needsLevel = !isAutoModelLabel(targetModel);
        if (
          targetModel.toLowerCase() === curModelNow.toLowerCase() &&
          (!needsLevel || curLevelNow === targetLevel)
        ) {
          return false;
        }
        if (typeof m.pickModelAndThinking === "function") {
          const res = await m.pickModelAndThinking(targetModel, needsLevel ? targetLevel : undefined);
          if (beforeLevel === undefined && res.previousThinkingLevel) {
            beforeLevel = res.previousThinkingLevel;
          }
          return res.ok && res.switched;
        }
        return await m.pickByName(targetModel, needsLevel ? targetLevel : undefined);
      };
      let endSilent: (() => void) | undefined;
      const releaseSilent = () => {
        const fn = endSilent;
        endSilent = undefined;
        fn?.();
      };
      const waitPaintFrame = () =>
        new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            resolve();
          };
          if (document.hidden) {
            void postQueueMacroYield().then(finish);
            return;
          }
          if (typeof requestAnimationFrame === "function") {
            requestAnimationFrame(() => finish());
          }
          window.setTimeout(finish, 34);
        });
      const deferOrPauseQueueFailure = (
        failKey: string,
        toastOpts: { title: string; body: string },
      ) => {
        if (document.hidden && !immediate) {
          deferredHiddenKeys.add(failKey);
          const tries = (hiddenRetryCounts.get(failKey) ?? 0) + 1;
          hiddenRetryCounts.set(failKey, tries);
          if (tries <= 2) {
            setTimeout(() => {
              if (!ctx.signal.aborted && !paused.has(failKey) && list(failKey).length > 0 && !sending && !isReplyingNow()) {
                autoSend.schedule(failKey, 0);
              }
            }, tries === 1 ? 1_500 : 4_500);
          }
          return;
        }
        paused.add(failKey);
        ui.toast({ title: toastOpts.title, body: toastOpts.body, icon: I.list });
      };
      try {
        if (!isReplyingNow() && m && wantedModel) {
          switchedModel = await switchModelAndThinking(wantedModel, wantedLevel);
          if (switchedModel) await fastQueueYield(250);
        }
        if (!isStillTargetRoute()) return;
        const curItem = list(targetKey).find((x) => x.id === it.id) ?? it;
        const curOriginCk =
          typeof curItem.originConvKey === "string" && curItem.originConvKey.length > 0
            ? canonicalQueueKey(curItem.originConvKey)
            : "";
        if (curOriginCk && curOriginCk !== "new" && curOriginCk !== targetKey) {
          return;
        }
        const files = itemFiles.get(curItem.id) ?? [];
        if (curItem.attachments?.length && !files.length) {
          paused.add(targetKey);
          ui.toast({ title: "Queued attachment unavailable", body: "Files cannot be restored after a reload. Remove or re-attach it.", icon: I.list });
          return;
        }
        const convKey = targetKey;
        const quotesToRestore = curItem.quoteMeta?.length
          ? curItem.quoteMeta
          : curItem.quote?.trim()
            ? [{ quotedText: curItem.quote.trim() }]
            : [];

        const normEditorText = (s: string) =>
          s
            .replace(/\r\n?/g, "\n")
            .replace(/\u00a0/g, " ")
            .replace(/[\u200b-\u200d\ufeff]/g, "")
            .replace(/^[ \t]+$/gm, "")
            .trim();
        const isLexicalEditor = () => !!gemini.editor()?.hasAttribute?.("data-lexical-editor");
        const isRichComposerEditor = () => isLexicalEditor() || !!gemini.editor()?.matches?.(".ql-editor");

        endSilent = gemini.beginSilentComposer?.("send");
        // Clear any pre-existing draft/chips before restoring a native quote banner so clearing
        // the editor never interacts with the newly staged native quote state.
        if (quotesToRestore.length > 0 && composerHasTextOrChips()) {
          document.documentElement.dataset.ggppRewriting = "1";
          try {
            gemini.setEditorText("");
            await until(() => !composerHasTextOrChips(), 500);
          } finally {
            delete document.documentElement.dataset.ggppRewriting;
          }
        }

        let nativeQuoteRestored =
          quotesToRestore.length > 0 ? await restoreComposerNativeQuotes(quotesToRestore, gemini.composer()) : false;
        const rollbackRestoredQuote = () => {
          if (nativeQuoteRestored) {
            clearComposerNativeQuote(gemini.composer());
            nativeQuoteRestored = false;
          }
        };
        if (!isStillTargetRoute()) {
          rollbackRestoredQuote();
          return;
        }

        const rawSendText = nativeQuoteRestored ? curItem.text : formatQuotedSendText(curItem.text, curItem.quote);
        const withInstructions = rawSendText
          ? (ctx.tryUse<CustomInstructionsApi>("customInstructions")?.apply(rawSendText, convKey) ?? rawSendText)
          : "";
        const acSelected =
          withInstructions || files.length > 0 || nativeQuoteRestored
            ? (ctx.tryUse<AutoConnectorsApi>("autoConnectors")?.getForConversation(convKey) ?? [])
            : [];
        const acMissingForQueue = acSelected.filter((c) => !hasConnectorMention(withInstructions, c, []));
        const sendText =
          withInstructions || files.length > 0 || nativeQuoteRestored
            ? (ctx.tryUse<AutoConnectorsApi>("autoConnectors")?.apply(withInstructions, convKey, []) ?? withInstructions)
            : "";

        const expectedSendText = normEditorText(sendText);
        const expectedBodyText = normEditorText(withInstructions);
        const editorHasExpectedText = () => {
          if (!expectedSendText) return !composerHasTextOrChips();
          const curNorm = normEditorText(gemini.editorText());
          if (curNorm === expectedSendText) return true;
          if (acMissingForQueue.length > 0) {
            const chipsNow = readEditorChipNames(gemini.editor());
            if (
              acMissingForQueue.every((c) => hasConnectorMention(curNorm, c, chipsNow)) &&
              (!expectedBodyText || curNorm.includes(expectedBodyText))
            ) {
              return true;
            }
          }
          return false;
        };
        const fillComposerText = async () => {
          if (expectedSendText && editorHasExpectedText()) return;
          if (!expectedSendText && !composerHasTextOrChips()) return;
          const edNow = gemini.editor();
          if (
            acMissingForQueue.length > 0 &&
            edNow &&
            Boolean(
              edNow.hasAttribute?.("data-lexical-editor") ||
                edNow.classList?.contains?.("ql-editor") ||
                edNow.closest?.("rich-textarea") ||
                ((edNow.getAttribute?.("data-test-id") === "prompt-input" ||
                  edNow.getAttribute?.("data-testid") === "prompt-input") &&
                  Boolean(edNow.closest?.("[data-chat-composer-dock]"))),
            )
          ) {
            const bindRes = await bindLexicalConnectors({
              editor: edNow,
              raw: withInstructions,
              missing: acMissingForQueue,
              existingChips: [],
              knownConnectors: acSelected,
              gemini,
              shouldAbort: () => key() !== resolveKey(k),
            });
            const chipsSatisfied =
              bindRes.usedChips &&
              bindRes.boundCount >= acMissingForQueue.length &&
              (!expectedBodyText || normEditorText(gemini.editorText()).includes(expectedBodyText));
            if (editorHasExpectedText() || chipsSatisfied) {
              if (isRichComposerEditor()) await fastQueueYield(60);
              return;
            }
          }
          // Clear any existing draft/chips in its own step so Lexical finishes reconciling the
          // deletion before we dispatch paste (preventing old+new text or chip concatenation).
          if (composerHasTextOrChips()) {
            gemini.setEditorText("");
            await until(() => !composerHasTextOrChips(), 500);
          }
          if (!expectedSendText) return;
          gemini.setEditorText(sendText);
          if (await until(editorHasExpectedText, 600)) {
            if (isRichComposerEditor()) await fastQueueYield(60);
            return;
          }
          // Clear any residual/mismatched text or chips before skipPaste fallback so Lexical never double-inserts.
          if (composerHasTextOrChips()) {
            gemini.setEditorText("");
            await until(() => !composerHasTextOrChips(), 400);
          }
          gemini.setEditorText(sendText, false, { skipPaste: true });
          if ((await until(editorHasExpectedText, 400)) && isRichComposerEditor()) {
            await fastQueueYield(60);
          }
        };

        if (files.length && !(await attachFilesToComposer(files))) {
          if (isStillTargetRoute()) {
            rollbackRestoredQuote();
            gemini.setEditorText(draft);
          }
          await waitPaintFrame();
          releaseSilent();
          deferOrPauseQueueFailure(targetKey, {
            title: "Could not re-attach queued file",
            body: "The queue is paused; press Resume to retry.",
          });
          return;
        }
        if (!isStillTargetRoute()) {
          rollbackRestoredQuote();
          return;
        }
        document.documentElement.dataset.ggppRewriting = "1";
        try {
          await fillComposerText();
        } finally {
          delete document.documentElement.dataset.ggppRewriting;
        }
        if (!isStillTargetRoute()) {
          rollbackRestoredQuote();
          return;
        }
        if (files.length && !composerHasAttachments() && !(await attachFilesToComposer(files))) {
          if (isStillTargetRoute()) {
            rollbackRestoredQuote();
            gemini.setEditorText(draft);
          }
          await waitPaintFrame();
          releaseSilent();
          deferOrPauseQueueFailure(targetKey, {
            title: "Could not re-attach queued file",
            body: "The queue is paused; press Resume to retry.",
          });
          return;
        }
        if (!isStillTargetRoute()) {
          rollbackRestoredQuote();
          return;
        }

        if (immediate && isReplyingNow()) {
          // 1) In Task/Agent mode, Gemini exposes an active Steer/Send button once text/files enter the editor.
          const canSteerLive = await until(canClickSend, files.length ? 3000 : 550);
          if (key() !== resolveKey(k)) {
            rollbackRestoredQuote();
            return;
          }
          if (!canSteerLive) {
            // 2) In standard Chat mode, stop the active reply without pausing the queue, then send immediately.
            const stopBtn = visibleStopButton();
            if (stopBtn) {
              releaseSilent();
              internalStopUntil = Date.now() + 8000;
              stopBtn.click();
              await until(() => !visibleStopButton() && !replying(), 5000);
              await sleep(120);
              if (key() !== resolveKey(k)) {
                rollbackRestoredQuote();
                return;
              }
            } else if (!canClickSend()) {
              // Active tool/subagent step where Gemini temporarily hides Stop: promote to #1 without pausing queue.
              const ak = resolveKey(k);
              rollbackRestoredQuote();
              if (files.length) clearComposerAttachments();
              gemini.setEditorText(draft, false, composerHasAttachments() ? { skipPaste: true } : undefined);
              await waitPaintFrame();
              releaseSilent();
              setList(ak, move(list(ak), curItem.id, 0));
              ui.toast({ title: "Moved to top of queue", body: "Sends automatically as soon as this tool step finishes.", icon: I.list });
              return;
            }
            const curWantedModel = repairSavedModelLabel(curItem.model, m?.list());
            const curWantedLevel: ThinkingLevel =
              normalizeThinkingLevel(curItem.thinkingLevel) ?? DEFAULT_THINKING_LEVEL;
            if (!switchedModel && m && curWantedModel) {
              switchedModel = await switchModelAndThinking(curWantedModel, curWantedLevel);
              if (switchedModel) await fastQueueYield(250);
            }
            if (key() !== resolveKey(k)) {
              rollbackRestoredQuote();
              return;
            }
            if (!endSilent) endSilent = gemini.beginSilentComposer?.("send");
            if (nativeQuoteRestored && !readComposerNativeQuote(gemini.composer())) {
              nativeQuoteRestored = await restoreComposerNativeQuotes(quotesToRestore, gemini.composer());
            }
            await fillComposerText();
            if (files.length && !composerHasAttachments()) await attachFilesToComposer(files);
          }
        }

        const attachmentsReady = () =>
          !files.length || (composerHasAttachments() && !composerHasPendingAttachmentUpload(gemini.composer()));
        const ready = () =>
          editorHasExpectedText() &&
          attachmentsReady() &&
          (immediate ? canClickSend() : canClickSend() && !isReplyingNow());
        let clicked = false;
        let queueAdvanced = false;
        let hadEditorText = false;
        let hadAttachments = false;
        let hadNativeQuote = false;
        let restoredQuotePayloads: import("./store").NativeQuotePayload[] = [];
        let prevCount = 0;
        let prevLastUser: HTMLElement | null = null;
        let wasReplying = isReplyingNow();

        const isReady = await until(ready, files.length ? 15000 : 3500);
        const canEnterFallback =
          !isReady &&
          editorHasExpectedText() &&
          (immediate || !isReplyingNow()) &&
          !!gemini.editor()?.matches?.("[data-lexical-editor='true'], [enterkeyhint='send'], .ql-editor");

        if (isReady || canEnterFallback) {
          if (!isStillTargetRoute()) {
            rollbackRestoredQuote();
            return;
          }
          if (!list(targetKey).some((x) => x.id === curItem.id)) {
            if (isStillTargetRoute()) {
              rollbackRestoredQuote();
              if (files.length) clearComposerAttachments();
              gemini.setEditorText(draft, false);
            }
            return;
          }
          if (!editorHasExpectedText()) {
            await fillComposerText();
            if (!isStillTargetRoute()) {
              rollbackRestoredQuote();
              return;
            }
            if (!(await until(ready, 1200))) {
              if (isStillTargetRoute()) {
                rollbackRestoredQuote();
                if (files.length) clearComposerAttachments();
                gemini.setEditorText(draft, false);
              }
              deferOrPauseQueueFailure(targetKey, {
                title: "Queued message not sent",
                body: "Send button did not stay ready. Press Resume to try again.",
              });
              return;
            }
          }
          if (!isStillTargetRoute() || !editorHasExpectedText()) {
            rollbackRestoredQuote();
            return;
          }
          const prevUsers = contentUsers();
          prevCount = prevUsers.length;
          prevLastUser = prevUsers[prevUsers.length - 1] ?? null;
          wasReplying = isReplyingNow();
          hadEditorText = !!gemini.editorText().trim();
          hadAttachments = files.length > 0 && composerHasAttachments();
          restoredQuotePayloads = nativeQuoteRestored ? readComposerNativeQuotePayloads(gemini.composer()) : [];
          hadNativeQuote = restoredQuotePayloads.length > 0 || (nativeQuoteRestored && !!findComposerNativeQuoteEl(gemini.composer()));
          const effectiveSendLevel: ThinkingLevel =
            normalizeThinkingLevel(curItem.thinkingLevel) ?? DEFAULT_THINKING_LEVEL;
          if (!isAutoModelLabel(curItem.model)) {
            setTaskThinkingQueueOverride(effectiveSendLevel);
          }
          const akPreSend = canonicalQueueKey(resolveKey(k));
          const previewAdv = advanceQueueAfterSend(list(akPreSend), curItem.id, getQueueLoop(akPreSend), Date.now());
          if (!previewAdv.keepFiles && akPreSend !== "new") {
            recordInFlightQueueSend({
              id: curItem.id,
              convKey: akPreSend,
              text: curItem.text,
              at: Date.now(),
            });
          }
          bypassSendClick = true;
          document.documentElement.dataset.ggppAcSending = "1";
          try {
            clicked = gemini.send();
          } finally {
            bypassSendClick = false;
            delete document.documentElement.dataset.ggppAcSending;
          }
          if (!clicked && canEnterFallback) {
            const ed = gemini.editor();
            if (ed) {
              bypassEnterKey = true;
              try {
                ed.focus();
                ed.dispatchEvent(
                  new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }),
                );
                clicked = true;
              } finally {
                bypassEnterKey = false;
              }
            }
          }
        }

        const checkAccepted = () => {
          const curUsers = contentUsers();
          return hasQueueSendBeenAccepted({
            prevUserCount: prevCount,
            prevLastUser,
            curUsers,
            editorCleared: hadEditorText && !normEditorText(gemini.editorText()),
            attachmentsCleared: hadAttachments && !composerHasAttachments(),
            quoteCleared: hadNativeQuote && !readComposerNativeQuote(gemini.composer()),
            wasReplying,
            isReplying: isReplyingNow(),
          });
        };

        let started = clicked && (await until(checkAccepted, hadAttachments ? 8000 : 1500));
        if (
          !started &&
          clicked &&
          isStillTargetRoute() &&
          !hadAttachments &&
          isRichComposerEditor() &&
          editorHasExpectedText() &&
          (immediate || !isReplyingNow())
        ) {
          // One-shot Lexical Enter fallback if initial send-button click fired before React synced prompt state.
          // Never dispatch synthetic Enter when attachments are staged: Neon Island's deferred upload guard aborts pending uploads on duplicate submit.
          const ed = gemini.editor();
          if (ed) {
            bypassEnterKey = true;
            try {
              ed.focus();
              ed.dispatchEvent(
                new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }),
              );
            } finally {
              bypassEnterKey = false;
            }
          }
        }
        if (!started && clicked) {
          started = await until(checkAccepted, hadAttachments ? 6000 : 4500);
        }
        while (!started && clicked && hadAttachments && composerHasPendingAttachmentUpload(gemini.composer())) {
          started = await until(checkAccepted, 1500);
        }

        const ak = canonicalQueueKey(resolveKey(k));
        const commitQueueAdvance = () => {
          if (queueAdvanced) return;
          queueAdvanced = true;
          deferredHiddenKeys.delete(ak);
          hiddenRetryCounts.delete(ak);
          clearInFlightQueueSend(curItem.id);
          const advanced = advanceQueueAfterSend(list(ak), curItem.id, getQueueLoop(ak), Date.now());
          if (!advanced.keepFiles) {
            itemFiles.delete(curItem.id);
          }
          if (advanced.queueLoop) {
            const { [`c_${ak}`]: _dropPrefixed, ...baseLoops } = queueLoops;
            queueLoops = { ...baseLoops, [ak]: advanced.queueLoop };
          } else {
            clearQueueLoopKey(ak);
          }
          setList(ak, advanced.items);
        };
        if (!started) {
          clearInFlightQueueSend(curItem.id);
          if (key() === ak) {
            rollbackRestoredQuote();
            if (files.length) clearComposerAttachments();
            gemini.setEditorText(draft, false);
          }
          await waitPaintFrame();
          releaseSilent();
          deferOrPauseQueueFailure(ak, {
            title: "Queued message not sent",
            body: "Gemini didn't accept it. The queue is paused; press Resume to try again.",
          });
          return;
        }
        // Immediately dequeue & persist as soon as Gemini accepts the send so no post-send
        // cleanup error or page refresh can ever leave an already-sent ghost item behind.
        commitQueueAdvance();
        let quotesClearedOnce = !hadNativeQuote;
        const dismissResidualQuote = () => {
          if (sending || key() !== ak) return;
          const compNow = gemini.composer();
          if (!findComposerNativeQuoteEl(compNow)) {
            quotesClearedOnce = true;
            return;
          }
          if (quotesClearedOnce) return;
          if (restoredQuotePayloads.length > 0 && !areComposerQuotesSubsetOf(compNow, restoredQuotePayloads)) return;
          clearComposerNativeQuote(compNow);
          if (!findComposerNativeQuoteEl(compNow)) quotesClearedOnce = true;
        };
        if (hadNativeQuote) {
          const compNow = gemini.composer();
          if (!findComposerNativeQuoteEl(compNow)) {
            quotesClearedOnce = true;
          } else if (restoredQuotePayloads.length === 0 || areComposerQuotesSubsetOf(compNow, restoredQuotePayloads)) {
            clearComposerNativeQuote(compNow);
            if (!findComposerNativeQuoteEl(compNow)) quotesClearedOnce = true;
          }
        }
        const clearWaitEnd = Date.now() + (hadAttachments ? 2400 : 500);
        while (
          Date.now() < clearWaitEnd &&
          (composerHasTextOrChips() || (hadAttachments && composerHasAttachments()))
        ) {
          await sleep(25);
        }
        if (hadAttachments && isStillTargetRoute() && composerHasAttachments()) {
          clearComposerAttachments(false);
        }
        const draftNorm = normEditorText(draft);
        const shouldRestoreDraft =
          Boolean(draftNorm) &&
          draftNorm !== expectedSendText &&
          draftNorm !== normEditorText(curItem.text);
        // Gemini empties the box asynchronously when it sends (including live Steer & deferred attachment uploads); wait for both text and staged attachments to clear before restoring the user's draft.
        if (shouldRestoreDraft) {
          if (key() === ak && !composerHasTextOrChips() && !composerHasAttachments()) {
            gemini.setEditorText(draft);
            if (isRichComposerEditor()) {
              await until(() => normEditorText(gemini.editorText()) === draftNorm, 260);
            }
          } else {
            void (async () => {
              await until(() => key() !== ak || (!composerHasTextOrChips() && !composerHasAttachments()), 3500);
              await sleep(120);
              if (!sending && key() === ak && !composerHasTextOrChips() && !composerHasAttachments()) {
                gemini.setEditorText(draft);
              }
            })();
          }
        } else {
          if (key() === ak && composerHasTextOrChips()) {
            for (let attempt = 0; attempt < 3 && key() === ak && composerHasTextOrChips(); attempt++) {
              gemini.setEditorText("");
              await until(() => !composerHasTextOrChips(), 200);
            }
          }
          if (!composerHasTextOrChips()) {
            collapseIslandComposerPill(gemini.editor());
          }
          const collapseEnd = Date.now() + 420;
          while (Date.now() < collapseEnd && !composerHasTextOrChips() && gemini.isComposerExpandedEmpty?.()) {
            collapseIslandComposerPill(gemini.editor());
            await sleep(20);
          }
          if (key() === ak) {
            if (!composerHasTextOrChips() && !composerHasAttachments()) syncEmptyComposerPostSend(gemini.editor(), ak);
            gemini.blurComposer?.();
          } else purgePersistedGeminiChatDraft(gemini.editor(), ak, { clearAttachments: true });
          setTimeout(() => { if (!sending) { if (key() === ak) { if (hadNativeQuote) dismissResidualQuote(); if (!composerHasTextOrChips() && !composerHasAttachments()) syncEmptyComposerPostSend(gemini.editor(), ak); } else purgePersistedGeminiChatDraft(gemini.editor(), ak, { clearAttachments: true }); } }, 380);
          if (hadNativeQuote) {
            setTimeout(() => {
              if (!sending && key() === ak) {
                dismissResidualQuote();
                if (!composerHasTextOrChips() && !composerHasAttachments()) collapseIslandComposerPill(gemini.editor());
              }
            }, 900);
          }
        }
        await waitPaintFrame();
        releaseSilent();
        setTaskThinkingQueueOverride(null);
        if (switchedModel && m && before && key() === ak) {
          const curAfterSend = stripThinkingLevelSuffix(m.current());
          const curLvlAfterSend = normalizeThinkingLevel(m.currentThinkingLevel?.());
          const needRestoreModel = before.toLowerCase() !== curAfterSend.toLowerCase();
          const needRestoreLevel =
            !isAutoModelLabel(before) && beforeLevel !== undefined && beforeLevel !== curLvlAfterSend;
          if (needRestoreModel || needRestoreLevel) {
            if (typeof m.pickModelAndThinking === "function") {
              await m.pickModelAndThinking(before, !isAutoModelLabel(before) ? beforeLevel : undefined);
            } else {
              await m.pickByName(before, !isAutoModelLabel(before) ? beforeLevel : undefined);
            }
          }
        }
      } catch (e) {
        ctx.log.error("sending a queued message failed", e);
        paused.add(resolveKey(k));
      } finally {
        setTaskThinkingQueueOverride(null);
        releaseSilent();
        if (internalStopUntil > Date.now()) {
          internalStopUntil = Math.min(internalStopUntil, Date.now() + 2000);
        }
        sending = false;
        render();
        if (pendingImmediate) {
          const nextReq = pendingImmediate;
          pendingImmediate = null;
          const ak = resolveKey(nextReq.k);
          const target = list(ak).find((x) => x.id === nextReq.id);
          if (target && key() === ak) {
            setTimeout(() => void sendItem(ak, target, { immediate: true }), 80);
          }
        } else {
          autoSend.onSendComplete(k);
        }
      }
    }

    function next(k: string) {
      const ak = resolveKey(k);
      const allowEarlyCountdown = ctx.settings.sendCountdownOnReplyEnd !== false;
      const first = findNextAutoSendCandidate(list(ak), Date.now(), allowEarlyCountdown);
      if (!first || paused.has(ak) || isReplyingNow() || sending) return;
      if (typeof first.sendAt === "number") {
        setList(ak, setItemCountdown(list(ak), first.id, undefined));
        void sendItem(ak, { ...first, sendAt: undefined });
        return;
      }
      void sendItem(ak, first);
    }

    const autoSend = createAutoSendScheduler({
      resolveKey,
      getActiveKey: key,
      hasItems: (k) =>
        !!findNextAutoSendCandidate(list(k), Date.now(), ctx.settings.sendCountdownOnReplyEnd !== false),
      isPaused: (k) => paused.has(k),
      isSending: () => sending,
      isReplying: isReplyingNow,
      isHidden: () => Boolean(document.hidden),
      shouldHoldResponseEnd: (ev) =>
        waitMode() === "full" && (ev.workflowComplete === false || awaitingSubagentSynthesis()),
      pauseKey: (k) => {
        paused.add(k);
        render();
      },
      triggerSend: (k) => next(k),
    });
    ctx.provide("betterQueue", {
      hasPendingAutoSend: (targetConvId?: string | null): boolean => {
        const rawKey =
          targetConvId === undefined
            ? key()
            : targetConvId === null || targetConvId === ""
              ? "new"
              : (normalizeConversationId(targetConvId) ?? targetConvId);
        if (!rawKey) return false;
        const ak = resolveKey(rawKey);
        if (!ak || paused.has(ak)) return false;
        if (sending && key() === ak) return true;
        return Boolean(
          findNextAutoSendCandidate(list(ak), Date.now(), ctx.settings.sendCountdownOnReplyEnd !== false),
        );
      },
      shouldInterceptSubmit: (opts?: { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }): boolean => {
        if (opts?.ctrlKey || opts?.metaKey) return false;
        if (sending || bypassEnterKey || bypassSendClick) return false;
        const ds = document.documentElement?.dataset;
        if (ds?.ggppAcSending === "1" || ds?.ggppCiSending === "1" || ds?.ggppRewriting === "1") return false;
        if (!key()) return false;
        if (!opts?.altKey && !isReplyingNow()) return false;
        if (enqueueingAttachment) return true;
        return Boolean(
          composerHasTextOrChips() ||
            hasPendingOrMountedAttachments() ||
            readComposerNativeQuote(gemini.composer()),
        );
      },
      shouldQueueQuickReply: (opts?: { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }): boolean => {
        if (opts?.ctrlKey || opts?.metaKey) return false;
        if (sending || enqueueingAttachment || bypassEnterKey || bypassSendClick) return false;
        const ds = document.documentElement?.dataset;
        if (ds?.ggppAcSending === "1" || ds?.ggppCiSending === "1" || ds?.ggppRewriting === "1") return false;
        if (!key()) return false;
        return Boolean(opts?.altKey || isReplyingNow());
      },
    } satisfies BetterQueueApi);
    ctx.cleanup(() => autoSend.cancelAll());

    // Stopping a reply pauses the queue immediately so you can step in before the next message goes out.
    let stoppedAt = 0;
    const onManualStop = (e: Event) => {
      if (
        !isManualStopEvent(e as MouseEvent, {
          stopSel: gemini.SEL.stop,
          immersiveSel: gemini.SEL.immersiveHost ?? gemini.SEL.immersiveChip,
          internalStopActive: Date.now() < internalStopUntil,
        })
      ) {
        return;
      }
      internalStopUntil = 0;
      stoppedAt = Date.now();
      pendingImmediate = null;
      autoSend.onManualPauseOrStop();
      const k = key();
      if (k && list(k).length) {
        paused.add(k);
        render();
      }
    };
    document.addEventListener("pointerdown", onManualStop, { capture: true, signal: ctx.signal });
    document.addEventListener("click", onManualStop, { capture: true, signal: ctx.signal });

    const readTranscriptTurnSnapshot = () => {
      const users = contentUsers();
      const resps = gemini.qa(gemini.SEL.modelResponse);
      const tailResp = resps[resps.length - 1] ?? null;
      const tailText = tailResp ? (gemini.messageText(tailResp, "model") || tailResp.textContent || "").trim() : "";
      return {
        userCount: users.length,
        modelCount: resps.length,
        tailModelTextLen: tailText.length,
        isGenerating: isLiveTurnBusyNow(),
      };
    };

    ctx.on("gemini:send", () => {
      if (gemini.route().conversationId === null || key() === "new") {
        lastLocalHomeSendAt = Date.now();
      }
    });

    ctx.on("gemini:new-chat", () => {
      adoptedNewKey = null;
      lastLocalHomeSendAt = 0;
      render();
    });

    ctx.on("net:stream-start", (payload?: { conversationId?: string | null }) => {
      const activeKey = key();
      const streamConv = normalizeConversationId(payload?.conversationId ?? null);
      if (!streamConv && activeKey === "new") {
        lastLocalHomeSendAt = Date.now();
      }
      if (streamConv && activeKey && activeKey !== "new" && streamConv !== canonicalQueueKey(resolveKey(activeKey))) {
        return;
      }
      coldBootGuard.recordLiveStreamStart(streamConv ?? activeKey);
    });

    ctx.on("gemini:response-end", (e: ResponseEvent) => {
      const endKey = normalizeConversationId(e.conversationId) ?? e.conversationId ?? key();
      const resolvedEndKey = endKey ? resolveKey(endKey) : null;
      if (
        resolvedEndKey &&
        coldBootGuard.isHeld(resolvedEndKey) &&
        !coldBootGuard.shouldAllowAutoDrainOnCompletion(resolvedEndKey, readTranscriptTurnSnapshot())
      ) {
        render();
        return;
      }
      autoSend.onResponseEnd({
        conversationId: e.conversationId,
        interrupted: e.interrupted,
        error: e.error,
        workflowComplete: e.workflowComplete,
        stoppedAt,
        internalStopUntil,
        onManualStopConsumed: () => {
          stoppedAt = 0;
        },
      });
      render();
    });

    ctx.on("gemini:turn-idle", (e?: ResponseEvent) => {
      render();
      if (waitMode() !== "turn") return;
      const ak = key();
      if (!ak) return;
      const eventCid = normalizeConversationId(e?.conversationId ?? null);
      if (eventCid && eventCid !== canonicalQueueKey(resolveKey(ak))) return;
      if (
        coldBootGuard.isHeld(resolveKey(ak)) &&
        !coldBootGuard.shouldAllowAutoDrainOnCompletion(resolveKey(ak), readTranscriptTurnSnapshot())
      ) {
        return;
      }
      if (!paused.has(ak) && list(ak).length && !sending && !isReplyingNow()) {
        autoSend.schedule(ak);
      }
    });

    ctx.on("gemini:workflow-complete", (e?: ResponseEvent) => {
      const ak = key();
      render();
      if (!ak) return;
      const eventCid = normalizeConversationId(e?.conversationId ?? null);
      if (eventCid && eventCid !== canonicalQueueKey(resolveKey(ak))) return;
      if (
        coldBootGuard.isHeld(resolveKey(ak)) &&
        !coldBootGuard.shouldAllowAutoDrainOnCompletion(resolveKey(ak), readTranscriptTurnSnapshot())
      ) {
        return;
      }
      if (!paused.has(ak) && list(ak).length && !sending && !isReplyingNow()) {
        autoSend.schedule(ak);
      }
    });

    const reconcileColdInFlightSends = (rawKey: string | null): boolean => {
      if (!rawKey || rawKey === "new" || sending) return false;
      const ck = canonicalQueueKey(resolveKey(rawKey));
      if (!ck || ck === "new") return false;
      const curItems = list(ck);
      if (!curItems.length) return false;
      const inFlightMap = readInFlightQueueSends(Date.now());
      if (!inFlightMap.size) return false;
      const matchingItems = curItems.filter((it) => {
        const rec = inFlightMap.get(it.id);
        return Boolean(rec && canonicalQueueKey(rec.convKey) === ck && !it.loop && !getQueueLoop(ck));
      });
      if (!matchingItems.length) return false;
      const users = contentUsers();
      if (!users.length) return false;
      const tailTexts = users
        .slice(-3)
        .map((u) => normQueueText(gemini.messageText(u, "user") || u.textContent || ""))
        .filter(Boolean);
      const sentIds = new Set<string>();
      const unsettledIds: string[] = [];
      for (const it of matchingItems) {
        const rec = inFlightMap.get(it.id)!;
        const bodyNorm = normQueueText(it.text || rec.text);
        const matchedTranscript = bodyNorm
          ? tailTexts.some((t) => t === bodyNorm || t.includes(bodyNorm))
          : Date.now() - rec.at <= 120_000 && users.length > 0;
        if (matchedTranscript) {
          sentIds.add(it.id);
        } else {
          unsettledIds.push(it.id);
        }
      }
      if (unsettledIds.length) {
        clearInFlightQueueSend(unsettledIds);
        paused.add(ck);
      }
      if (!sentIds.size) return false;
      setList(
        ck,
        curItems.filter((x) => !sentIds.has(x.id)),
      );
      return true;
    };

    reconcileColdInFlightSends(key());

    ctx.on("gemini:route", ({ route, prev, isNewPromotion }: { route: Route; prev: Route; isNewPromotion?: boolean }) => {
      let adoptedFromNew = false;
      const normConvId = normalizeConversationId(route.conversationId);
      const hasProvenLocalHomeSend =
        (lastLocalHomeSendAt > 0 && Date.now() - lastLocalHomeSendAt <= 120_000) ||
        (sending && adoptedNewKey === null);
      const canSafelyPromoteHomeQueue =
        prev.conversationId === null &&
        Boolean(normConvId) &&
        Boolean(queues.new?.length) &&
        !knownSidebarIds.has(normConvId!) &&
        isNewPromotion !== false &&
        (isNewPromotion === true || hasProvenLocalHomeSend) &&
        contentUsers().length <= 1;
      if (canSafelyPromoteHomeQueue && normConvId) {
        queues = adopt(queues, normConvId);
        queueLoops = adoptQueueLoops(queueLoops, normConvId);
        adoptedNewKey = normConvId;
        adoptedFromNew = true;
        lastLocalHomeSendAt = 0;
        if (paused.delete("new")) paused.add(normConvId);
        markColdKeyReleasedByUser("new");
        markColdKeyReleasedByUser(normConvId);
        for (const it of list(normConvId)) {
          const files = itemFiles.get(it.id);
          if (files?.length && ctx.settings.persistAcrossRefresh) {
            void savePersistedQueueAttachment(normConvId, it, files);
          }
        }
        syncLocalAttachmentManifestForKey(normConvId, list(normConvId));
        persistQueuesNow();
      } else {
        if (!normConvId || normConvId !== adoptedNewKey) {
          adoptedNewKey = null;
        }
        if (normConvId) {
          lastLocalHomeSendAt = 0;
        }
      }
      refreshSidebarIds();
      if (normConvId) knownSidebarIds.add(normConvId);
      render();
      const rk = keyOf(route);
      const prevRk = keyOf(prev);
      if (!adoptedFromNew && rk !== prevRk) {
        attachmentStaging.resetOnNavigation();
      }
      reconcileColdInFlightSends(rk);
      if (adoptedFromNew || !rk || !coldBootGuard.isHeld(resolveKey(rk))) {
        autoSend.onRouteChange(rk, { adoptedFromNew });
      }
    });

    // ---------- tray ----------

    ctx.css(`
      .ggpp-q-slot { flex: 0 0 auto; align-self: center; box-sizing: border-box; width: 100%; margin: 0 auto 8px; pointer-events: none; }
      .ggpp-q-slot[hidden] { display: none !important; }
      body.ggpp-immersive-open:not([data-ggpp-composer-clear="1"]) .ggpp-q-slot, body.ggpp-immersive-open:not([data-ggpp-composer-clear="1"]) .ggpp-q { display: none !important; }
      .ggpp-q { position: fixed; z-index: 3; pointer-events: auto !important; box-sizing: border-box; margin: 0; border-radius: 20px; background: var(--ggpp-surface); color: var(--ggpp-fg); font: 400 14px/20px var(--ggpp-font); box-shadow: 0 0 0 1px var(--ggpp-border-soft); }
      .ggpp-q[hidden] { display: none !important; }
      .ggpp-q button { pointer-events: auto !important; user-select: none; -webkit-user-drag: none; }
      .ggpp-q button * { pointer-events: none; }
      .ggpp-q-head { display: flex; align-items: center; gap: 8px; padding: 6px 8px 6px 16px; }
      .ggpp-q-title { font-weight: 500; }
      .ggpp-q-state { color: var(--ggpp-fg-2); font-size: 13px; }
      .ggpp-q-head .ggpp-spacer { flex: 1; }
      .ggpp-q-list { display: grid; grid-template-columns: var(--ggpp-q-cols, auto minmax(0, 1fr) auto auto auto auto auto); row-gap: 2px; column-gap: 4px; padding: 0 8px 8px; max-height: 40vh; overflow-y: auto; overflow-x: hidden; }
      .ggpp-q-row { display: flex; align-items: center; gap: 4px; min-width: 0; padding: 4px 4px 4px 12px; border-radius: 14px; background: var(--ggpp-bg); cursor: grab; }
      @supports (grid-template-columns: subgrid) {
        .ggpp-q-row { grid-column: 1 / -1; display: grid; grid-template-columns: subgrid; gap: 0; column-gap: 4px; }
      }
      .ggpp-q-row.ggpp-drag { opacity: .4; }
      .ggpp-q-row.ggpp-over { box-shadow: inset 0 2px 0 var(--ggpp-accent); }
      .ggpp-q-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; overflow: hidden; }
      .ggpp-q-empty-cell { display: block; width: 0; height: 0; pointer-events: none; }
      .ggpp-q-quote { display: block; max-width: 100%; font-size: 12px; line-height: 16px; color: var(--ggpp-fg-2); padding: 1px 6px; border-left: 2px solid var(--ggpp-accent); border-radius: 0 6px 6px 0; background: color-mix(in srgb, var(--ggpp-fg) 6%, transparent); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .ggpp-q-text { min-width: 0; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; white-space: pre-wrap; word-break: break-word; }
      .ggpp-q-num { color: var(--ggpp-fg-3); font-size: 12px; font-variant-numeric: tabular-nums; min-width: 1.5em; }
      .ggpp-q-chip { all: unset; box-sizing: border-box; height: 24px; padding: 0 8px; border-radius: 12px; font-size: 12px; color: var(--ggpp-fg-2); box-shadow: inset 0 0 0 1px var(--ggpp-border); cursor: pointer; white-space: nowrap; max-width: 9rem; overflow: hidden; text-overflow: ellipsis; }
      .ggpp-q-chip:hover { background: var(--ggpp-hover); }
      .ggpp-q-model-chip { display: inline-flex; align-items: center; justify-content: center; justify-self: stretch; text-align: center; gap: 4px; max-width: 12rem; }
      .ggpp-q-model-name { color: var(--ggpp-fg); font-weight: 500; }
      .ggpp-q-model-level { color: var(--ggpp-fg-3); font-weight: 400; }
      .ggpp-q-mode-chip { display: inline-flex; align-items: center; gap: 4px; flex: none; max-width: 11.5rem; font-weight: 500; }
      .ggpp-q-mode-chip[data-mode="full"] { color: var(--ggpp-accent); background: color-mix(in srgb, var(--ggpp-accent) 10%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ggpp-accent) 28%, transparent); }
      .ggpp-q-mode-chip[data-mode="full"]:hover { background: color-mix(in srgb, var(--ggpp-accent) 18%, transparent); }
      .ggpp-q-loop-chip { display: inline-flex; align-items: center; gap: 4px; flex: none; font-weight: 500; font-variant-numeric: tabular-nums; }
      .ggpp-q-loop-chip[data-active="true"] { color: var(--ggpp-accent); background: color-mix(in srgb, var(--ggpp-accent) 10%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ggpp-accent) 28%, transparent); }
      .ggpp-q-loop-chip[data-active="true"]:hover { background: color-mix(in srgb, var(--ggpp-accent) 18%, transparent); }
      .ggpp-q-mode-caret { font-size: 10px; opacity: 0.78; line-height: 1; }
      .ggpp-q-att { display: inline-flex; align-items: center; justify-content: center; justify-self: center; gap: 4px; flex: none; height: 24px; padding: 0 7px 0 5px; border-radius: 12px; font-size: 12px; color: var(--ggpp-fg-2); background: color-mix(in srgb, var(--ggpp-fg) 8%, transparent); white-space: nowrap; max-width: 8rem; overflow: hidden; text-overflow: ellipsis; }
      .ggpp-q-att-thumb { width: 16px; height: 16px; border-radius: 4px; object-fit: cover; flex: none; display: block; }
      .ggpp-q .ggpp-icon-btn { width: 32px; height: 32px; flex: none; justify-self: center; }
      .ggpp-q .ggpp-q-btn-disabled { opacity: 0.24 !important; pointer-events: none !important; cursor: default !important; }
      .ggpp-q-timer, .ggpp-q-loop { all: unset; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; justify-self: center; gap: 4px; flex: none; height: 24px; padding: 0 8px; border-radius: 12px; font-size: 12px; font-variant-numeric: tabular-nums; font-weight: 500; color: var(--ggpp-accent); background: color-mix(in srgb, var(--ggpp-accent) 12%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ggpp-accent) 30%, transparent); cursor: pointer; white-space: nowrap; }
      .ggpp-q-timer:hover, .ggpp-q-loop:hover { background: color-mix(in srgb, var(--ggpp-accent) 20%, transparent); }
      .ggpp-q-timer-presets { display: flex; flex-wrap: wrap; gap: 6px; }
      .ggpp-q-timer-preset { all: unset; box-sizing: border-box; height: 28px; padding: 0 10px; border-radius: 14px; font-size: 12px; font-weight: 500; color: var(--ggpp-fg); background: var(--ggpp-bg); box-shadow: inset 0 0 0 1px var(--ggpp-border); cursor: pointer; }
      .ggpp-q-timer-preset:hover { background: var(--ggpp-hover); }
      .ggpp-q-timer-preset[data-active="true"] { color: var(--ggpp-accent); background: color-mix(in srgb, var(--ggpp-accent) 12%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ggpp-accent) 35%, transparent); }
      .ggpp-q-timer-error { color: var(--ggpp-danger, #d93025); font-size: 12px; min-height: 16px; }
      .ggpp-q-timer-error:empty { display: none; }
    `);

    const COUNTDOWN_PRESETS = ["30s", "1m", "3m", "5m", "10m", "30m"] as const;

    function openCountdownModal(k: string, itemId: string) {
      const ak = resolveKey(k);
      const cur = list(ak).find((x) => x.id === itemId);
      if (!cur) return;

      const input = h("input", {
        class: "ggpp-input",
        type: "text",
        placeholder: "30s, 2m, 1:30, 1h",
        "aria-label": "Countdown duration",
      }) as HTMLInputElement;
      const errEl = h("div", { class: "ggpp-q-timer-error", role: "alert" });

      const applyMs = (ms: number) => {
        const liveKey = resolveKey(ak);
        setList(liveKey, setItemCountdown(list(liveKey), itemId, Date.now() + ms, ms));
        m.close();
      };

      const applyCustom = () => {
        const ms = parseCountdownInput(input.value);
        if (ms === null) {
          errEl.textContent = "Invalid duration. Use e.g. 30s, 2m, 1:30, 1h (max 24h).";
          input.focus();
          return;
        }
        applyMs(ms);
      };

      input.addEventListener("input", () => {
        if (errEl.textContent) errEl.textContent = "";
      });
      input.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" && !ev.isComposing) {
          ev.preventDefault();
          applyCustom();
        }
      });

      const presetsRow = h(
        "div",
        { class: "ggpp-q-timer-presets" },
        ...COUNTDOWN_PRESETS.map((label) =>
          h(
            "button",
            {
              class: "ggpp-q-timer-preset",
              type: "button",
              onclick: () => {
                const ms = parseCountdownInput(label);
                if (ms !== null) applyMs(ms);
              },
            },
            label,
          ),
        ),
      );

      const content = h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: "10px" } },
        h(
          "div",
          { style: { fontSize: "13px", color: "var(--ggpp-fg-2)" } },
          ctx.settings.sendCountdownOnReplyEnd !== false
            ? waitMode() === "full"
              ? "Send when the countdown reaches zero (or immediately upon full completion incl. subagent synthesis):"
              : "Send when the countdown reaches zero (or immediately if the current reply finishes):"
            : "Send when the countdown reaches zero:",
        ),
        presetsRow,
        input,
        errEl,
      );

      const footer: Node[] = [];
      if (typeof cur.sendAt === "number" && Number.isFinite(cur.sendAt)) {
        footer.push(
          ui.button(
            "Clear timer",
            () => {
              const liveKey = resolveKey(ak);
              setList(liveKey, setItemCountdown(list(liveKey), itemId, undefined, null));
              m.close();
            },
            "danger",
          ),
        );
      }
      footer.push(ui.button("Cancel", () => m.close(), "ghost"));
      footer.push(ui.button("Apply", applyCustom, "primary"));

      const m = ui.modal({
        title: "Countdown timer",
        icon: I.clock,
        width: 380,
        content,
        footer,
      });
      requestAnimationFrame(() => input.focus());
    }

    const LOOP_PRESETS: ReadonlyArray<{ label: string; value: LoopCount }> = [
      { label: "2×", value: 2 },
      { label: "3×", value: 3 },
      { label: "4×", value: 4 },
      { label: "5×", value: 5 },
      { label: "10×", value: 10 },
      { label: "∞", value: "inf" },
    ];

    function openLoopModal(k: string, itemId?: string) {
      const ak = resolveKey(k);
      const isQueueScope = !itemId;
      const curItem = itemId ? list(ak).find((x) => x.id === itemId) : undefined;
      if (itemId && !curItem) return;
      const currentLoop: LoopCount | undefined = isQueueScope ? getQueueLoop(ak)?.remaining : curItem?.loop;

      const input = h("input", {
        class: "ggpp-input",
        type: "text",
        value: typeof currentLoop === "number" ? String(currentLoop) : currentLoop === "inf" ? "∞" : "",
        placeholder: `Custom count (2–${MAX_LOOP_COUNT} or ∞)`,
        "aria-label": "Loop count",
      }) as HTMLInputElement;
      const errEl = h("div", { class: "ggpp-q-timer-error", role: "alert" });

      const applyLoop = (val: LoopCount | 1 | undefined) => {
        const liveKey = resolveKey(ak);
        if (isQueueScope) {
          setQueueLoop(liveKey, val);
        } else if (itemId) {
          setList(liveKey, setItemLoop(list(liveKey), itemId, val));
          if (
            val !== undefined &&
            val !== 1 &&
            key() === liveKey &&
            !paused.has(liveKey) &&
            !sending &&
            !isReplyingNow() &&
            !!findNextAutoSendCandidate(list(liveKey), Date.now(), ctx.settings.sendCountdownOnReplyEnd !== false) &&
            !autoSend.hasPending(liveKey)
          ) {
            autoSend.schedule(liveKey, 120);
          }
        }
        m.close();
      };

      const applyCustom = () => {
        const parsed = parseLoopInput(input.value);
        if (parsed === null) {
          errEl.textContent = `Invalid count. Enter 2–${MAX_LOOP_COUNT}, ∞ (infinite), or 1 to turn off.`;
          input.focus();
          return;
        }
        applyLoop(parsed);
      };

      input.addEventListener("input", () => {
        if (errEl.textContent) errEl.textContent = "";
      });
      input.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" && !ev.isComposing) {
          ev.preventDefault();
          applyCustom();
        }
      });

      const presetsRow = h(
        "div",
        { class: "ggpp-q-timer-presets" },
        ...LOOP_PRESETS.map((preset) =>
          h(
            "button",
            {
              class: "ggpp-q-timer-preset",
              type: "button",
              dataset: { active: currentLoop === preset.value ? "true" : "false" },
              onclick: () => applyLoop(preset.value),
            },
            preset.label,
          ),
        ),
      );

      const content = h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: "10px" } },
        h(
          "div",
          { style: { fontSize: "13px", color: "var(--ggpp-fg-2)" } },
          isQueueScope
            ? "Cycle the entire queue repeatedly after each full pass finishes (pauses automatically on Stop or error):"
            : "Repeat this prompt automatically after each reply finishes (pauses automatically on Stop or error):",
        ),
        presetsRow,
        input,
        errEl,
      );

      const footer: Node[] = [];
      if (currentLoop !== undefined) {
        footer.push(
          ui.button(
            "Turn off loop",
            () => applyLoop(undefined),
            "danger",
          ),
        );
      }
      footer.push(ui.button("Cancel", () => m.close(), "ghost"));
      footer.push(ui.button("Apply", applyCustom, "primary"));

      const m = ui.modal({
        title: isQueueScope ? "Loop queue" : "Loop message",
        icon: I.repeat,
        width: 380,
        content,
        footer,
      });
      requestAnimationFrame(() => {
        input.focus();
        input.select();
      });
    }

    const qIconBtn = (paths: string[], label: string, onClick: (e: MouseEvent) => void) => {
      const btn = ui.iconButton(paths, label, onClick);
      btn.setAttribute("data-ggpp-tooltip-pos", "above");
      return btn;
    };

    const qDisabledIconSlot = (paths: string[], label: string) => {
      const btn = h("button", {
        class: "ggpp-icon-btn ggpp-q-btn-disabled",
        type: "button",
        disabled: true,
        tabindex: -1,
        "aria-disabled": "true",
        "aria-label": label,
      }, icon(paths, 16)) as HTMLButtonElement;
      return btn;
    };

    interface RowColumnLayout {
      hasAnyAtt: boolean;
      hasAnyModel: boolean;
      showMoveTop: boolean;
    }

    function row(k: string, it: Item, i: number, items: Item[], layout: RowColumnLayout) {
      const m = models();
      const attNames = (it.attachments ?? []).map((a) => a.name).filter(Boolean);
      const displayText = it.text || (attNames.length ? attNames.join(", ") : it.quote ? "" : "Attachment");
      const choices = m?.list() ?? [];
      const itemModel = m ? cleanModelName(repairSavedModelLabel(it.model, choices)) : "";

      const thumbUrl = it.attachments?.length
        ? (itemThumbUrls.get(it.id) ?? ensureItemThumbUrl(it.id, itemFiles.get(it.id) ?? []))
        : undefined;
      const attCell = layout.hasAnyAtt
        ? it.attachments?.length
          ? h(
              "span",
              {
                class: "ggpp-q-att",
                "data-ggpp-tooltip": attNames.length ? attNames.join(", ") : `${it.attachments.length} attachment(s)`,
                "data-ggpp-tooltip-pos": "above",
              },
              thumbUrl
                ? h("img", { class: "ggpp-q-att-thumb", src: thumbUrl, alt: "", draggable: false })
                : "📎",
              ` ${it.attachments.length}`,
            )
          : h("span", { class: "ggpp-q-empty-cell", "aria-hidden": "true" })
        : false;

      const itemLevel: ThinkingLevel = normalizeThinkingLevel(it.thinkingLevel) ?? DEFAULT_THINKING_LEVEL;
      const showThinking = Boolean(itemModel) && !isAutoModelLabel(itemModel);
      const fallbackLocale = resolvePickerLocale({
        hints: choices.map((c) => c.hint),
        docLang: typeof document !== "undefined" ? document.documentElement.lang : "en",
      });
      const thinkingCopy = m?.thinkingMenuCopy?.() ?? resolveDefaultThinkingMenuCopy(fallbackLocale);
      const displayLevelBadge = thinkingCopy.levels[itemLevel]?.title || formatThinkingLevelLabel(itemLevel);
      const modelChipTip = showThinking
        ? `Sent with ${itemModel} ${displayLevelBadge}. Click to change.`
        : `Sent with ${itemModel}. Click to change.`;

      const modelCell = layout.hasAnyModel
        ? m && itemModel
          ? h(
              "button",
              {
                class: "ggpp-q-chip ggpp-q-model-chip",
                type: "button",
                dataset: showThinking ? { thinkingLevel: itemLevel } : undefined,
                "data-ggpp-tooltip": modelChipTip,
                "data-ggpp-tooltip-pos": "above",
                "aria-label": modelChipTip,
                onclick: (e: MouseEvent) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const liveChoices = m.list();
                  if (!liveChoices.length) return;
                  const activeItem = list(k).find((x) => x.id === it.id) ?? it;
                  const activeModel = cleanModelName(repairSavedModelLabel(activeItem.model, liveChoices));
                  const activeLevel: ThinkingLevel =
                    normalizeThinkingLevel(activeItem.thinkingLevel) ?? DEFAULT_THINKING_LEVEL;
                  const pickerLoc = resolvePickerLocale({
                    hints: liveChoices.map((c) => c.hint),
                    docLang: typeof document !== "undefined" ? document.documentElement.lang : "en",
                  });
                  const liveCopy = m.thinkingMenuCopy?.() ?? resolveDefaultThinkingMenuCopy(pickerLoc);
                  const menuEntries: import("../ui").MenuEntry[] = liveChoices.map((c) => {
                    const choiceName = cleanModelName(repairSavedModelLabel(c.name, liveChoices));
                    const tierDesc =
                      cleanModelName(c.hint) || resolveFallbackModelTierHint(choiceName, pickerLoc);
                    const hasTwoLines =
                      Boolean(tierDesc) && tierDesc.toLowerCase() !== choiceName.toLowerCase();
                    return {
                      label: hasTwoLines ? tierDesc : choiceName,
                      ...(hasTwoLines ? { subtitle: choiceName } : {}),
                      checked: choiceName.toLowerCase() === activeModel.toLowerCase(),
                      onClick: () =>
                        setList(k, setItemModelAndThinking(list(k), it.id, choiceName, activeLevel)),
                    };
                  });
                  if (!isAutoModelLabel(activeModel)) {
                    menuEntries.push({
                      label: liveCopy.headerTitle,
                      subtitle: liveCopy.levels[activeLevel]?.title || formatThinkingLevelLabel(activeLevel),
                      dividerBefore: true,
                      submenu: () =>
                        THINKING_LEVELS.map((lvl) => ({
                          label: liveCopy.levels[lvl]?.title || formatThinkingLevelLabel(lvl),
                          subtitle: liveCopy.levels[lvl]?.subtitle,
                          checked: lvl === activeLevel,
                          onClick: () => setList(k, setItemThinkingLevel(list(k), it.id, lvl)),
                        })),
                    });
                  }
                  ui.menu(e.currentTarget as HTMLElement, menuEntries, { variant: "native", side: "above" });
                },
              },
              h("span", { class: "ggpp-q-model-name" }, itemModel),
              showThinking && h("span", { class: "ggpp-q-model-level" }, displayLevelBadge),
            )
          : h("span", { class: "ggpp-q-empty-cell", "aria-hidden": "true" })
        : false;

      const loopTip =
        it.loop === "inf"
          ? "Looping infinitely — click to edit or turn off"
          : typeof it.loop === "number"
            ? `Loops ${it.loop} more time${it.loop === 1 ? "" : "s"}${it.loopTotal ? ` (of ${it.loopTotal})` : ""} — click to edit or turn off`
            : "Loop message (Alt+Shift+Enter)";

      const loopCell =
        it.loop !== undefined
          ? h(
              "button",
              {
                class: "ggpp-q-loop",
                type: "button",
                dataset: { loopId: it.id },
                "data-ggpp-tooltip": loopTip,
                "data-ggpp-tooltip-pos": "above",
                "aria-label": `Loop ${formatLoopBadge(it.loop)}`,
                onclick: (e: MouseEvent) => {
                  e.preventDefault();
                  e.stopPropagation();
                  openLoopModal(k, it.id);
                },
              },
              icon(I.repeat, 12),
              h("span", { class: "ggpp-q-loop-text" }, formatLoopBadge(it.loop)),
            )
          : qIconBtn(I.repeat, loopTip, (e) => {
              e.preventDefault();
              e.stopPropagation();
              openLoopModal(k, it.id);
            });

      const timerCell =
        typeof it.sendAt === "number" && Number.isFinite(it.sendAt)
          ? h(
              "button",
              {
                class: "ggpp-q-timer",
                type: "button",
                dataset: { timerId: it.id },
                "data-ggpp-tooltip": "Countdown timer — click to edit or clear",
                "data-ggpp-tooltip-pos": "above",
                "aria-label": `Countdown ${formatCountdown(Math.max(0, it.sendAt - Date.now()))}`,
                onclick: (e: MouseEvent) => {
                  e.preventDefault();
                  e.stopPropagation();
                  openCountdownModal(k, it.id);
                },
              },
              icon(I.clock, 12),
              h("span", { class: "ggpp-q-timer-text" }, formatCountdown(Math.max(0, it.sendAt - Date.now()))),
            )
          : qIconBtn(I.clock, "Set countdown timer (Alt+Enter)", (e) => {
              e.preventDefault();
              e.stopPropagation();
              openCountdownModal(k, it.id);
            });

      const moveTopPaths = ["M12 19V8", "M7 13l5-5 5 5", "M5 5h14"];
      const moveTopCell = layout.showMoveTop
        ? i > 0
          ? qIconBtn(moveTopPaths, "Move to top (send next)", (e) => {
              e.preventDefault();
              e.stopPropagation();
              paused.delete(k);
              setList(k, move(list(k), it.id, 0));
            })
          : qDisabledIconSlot(moveTopPaths, "Already at top of queue")
        : false;

      const el = h(
        "div",
        { class: "ggpp-q-row", dataset: { id: it.id } },
        h("span", { class: "ggpp-q-num" }, String(i + 1)),
        h(
          "div",
          { class: "ggpp-q-main" },
          it.quote && h("span", { class: "ggpp-q-quote", "data-ggpp-tooltip": it.quote, "data-ggpp-tooltip-pos": "above" }, `↳ ${it.quote}`),
          displayText && h("span", { class: "ggpp-q-text", "data-ggpp-tooltip": displayText, "data-ggpp-tooltip-pos": "above" }, displayText),
        ),
        attCell,
        modelCell,
        loopCell,
        timerCell,
        qIconBtn(I.edit, "Edit queued message", async (e) => {
          e.preventDefault();
          e.stopPropagation();
          const text = await ui.prompt({
            title: "Edit queued message",
            value: it.text,
            multiline: true,
            matchComposer: true,
          });
          if (text === null) return;
          setList(k, updateItemText(list(k), it.id, text));
        }),
        moveTopCell,
        qIconBtn(["M12 19V5", "M5 12l7-7 7 7"], "Send now", (e) => {
          e.preventDefault();
          e.stopPropagation();
          stoppedAt = 0;
          paused.delete(k);
          markColdKeyReleasedByUser(k);
          void sendItem(k, it, { immediate: true });
        }),
        qIconBtn(I.x, "Remove from queue", (e) => {
          e.preventDefault();
          e.stopPropagation();
          setList(k, list(k).filter((x) => x.id !== it.id));
        }),
      );
      // Keep row non-draggable by default so Gecko/Chromium HTML5 drag controllers can never swallow button clicks.
      el.draggable = false;
      for (const btn of el.querySelectorAll<HTMLButtonElement>("button")) {
        btn.draggable = false;
      }
      let cleanupDragListeners: (() => void) | null = null;
      const disarm = () => {
        el.draggable = false;
        cleanupDragListeners?.();
        cleanupDragListeners = null;
      };
      el.addEventListener(
        "pointerdown",
        (e: PointerEvent) => {
          disarm();
          if (e.button !== 0 || eventElement(e.target)?.closest?.("button")) {
            return;
          }
          el.draggable = true;
          const onUp = () => disarm();
          window.addEventListener("pointerup", onUp, true);
          window.addEventListener("mouseup", onUp, true);
          cleanupDragListeners = () => {
            window.removeEventListener("pointerup", onUp, true);
            window.removeEventListener("mouseup", onUp, true);
          };
        },
        { capture: true },
      );
      el.addEventListener("dragstart", (e) => {
        if (!el.draggable || eventElement(e.target)?.closest?.("button")) {
          e.preventDefault();
          return;
        }
        e.dataTransfer?.setData("text/x-ggpp-queue", it.id);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
        el.classList.add("ggpp-drag");
      });
      el.addEventListener("dragend", () => {
        disarm();
        el.classList.remove("ggpp-drag");
      });
      el.addEventListener("dragover", (e) => {
        if (!e.dataTransfer?.types.includes("text/x-ggpp-queue")) return;
        e.preventDefault();
        el.classList.add("ggpp-over");
      });
      el.addEventListener("dragleave", () => el.classList.remove("ggpp-over"));
      el.addEventListener("drop", (e) => {
        e.preventDefault();
        el.classList.remove("ggpp-over");
        const id = e.dataTransfer?.getData("text/x-ggpp-queue");
        if (id && id !== it.id) setList(k, move(list(k), id, items.findIndex((x) => x.id === it.id)));
      });
      return el;
    }

    const setQueueWaitMode = (nextMode: QueueWaitMode) => {
      if (typeof ctx.setSetting === "function") {
        ctx.setSetting("waitMode", nextMode);
      } else {
        (ctx.settings as Record<string, unknown>).waitMode = nextMode;
      }
      render();
      const ak = key();
      if (!ak) return;
      if (isReplyingNow()) {
        autoSend.cancel(ak);
      } else if (!paused.has(ak) && list(ak).length && !sending) {
        autoSend.schedule(ak);
      }
    };

    function render() {
      const k = key();
      const items = list(k);
      const mode = waitMode();
      const modeCopy = getQueueWaitModeCopy();
      const holdingSynthesis = isHoldingForFullSynthesis();
      const busy = isReplyingNow();
      const stalled = !!k && items.length > 0 && !busy && !sending;
      for (const { tray, slot, syncPos } of trays) {
        const empty = !items.length || !k;
        tray.hidden = empty;
        slot.hidden = empty;
        if (empty) {
          tray.replaceChildren();
          syncPos();
          continue;
        }
        const hasImmediate = !!findNextImmediateCandidate(items, Date.now());
        const state = sending
          ? "Sending…"
          : paused.has(k)
            ? "Paused"
            : holdingSynthesis
              ? modeCopy.holdingSynthesisState
              : busy
                ? mode === "full"
                  ? "Sends upon full completion"
                  : "Sends when this reply finishes"
                : hasImmediate
                  ? "Waiting"
                  : "Countdown scheduled";
        const modeChipLabel = mode === "full" ? modeCopy.chipFull : modeCopy.chipTurn;
        const modeChipTip = mode === "full" ? modeCopy.tooltipFull : modeCopy.tooltipTurn;
        const qLoop = getQueueLoop(k);
        const qLoopActive = Boolean(qLoop);
        const qLoopLabel = qLoop ? `Loop ${formatLoopBadge(qLoop.remaining)}` : "Loop";
        const qLoopTip = qLoop
          ? qLoop.remaining === "inf"
            ? "Queue loop: Infinite — cycles all queued messages continuously. Click to change or turn off."
            : `Queue loop: ${qLoop.remaining} pass${qLoop.remaining === 1 ? "" : "es"} left. Click to change or turn off.`
          : "Queue loop: Off. Click to repeat the entire queue.";

        const mInst = models();
        const modelChoices = mInst?.list() ?? [];
        const rowLayout: RowColumnLayout = {
          hasAnyAtt: items.some((it) => (it.attachments?.length ?? 0) > 0),
          hasAnyModel: Boolean(
            mInst && items.some((it) => Boolean(cleanModelName(repairSavedModelLabel(it.model, modelChoices)))),
          ),
          showMoveTop: items.length > 1,
        };
        const colTracks = [
          "auto",
          "minmax(0, 1fr)",
          ...(rowLayout.hasAnyAtt ? ["auto"] : []),
          ...(rowLayout.hasAnyModel ? ["auto"] : []),
          "auto",
          "auto",
          "auto",
          ...(rowLayout.showMoveTop ? ["auto"] : []),
          "auto",
          "auto",
        ].join(" ");

        tray.replaceChildren(
          h(
            "div",
            { class: "ggpp-q-head" },
            icon(I.list, 16),
            h("span", { class: "ggpp-q-title" }, `${items.length} queued`),
            h("span", { class: "ggpp-q-state" }, state),
            h("span", { class: "ggpp-spacer" }),
            h(
              "button",
              {
                class: "ggpp-q-chip ggpp-q-loop-chip",
                type: "button",
                dataset: { active: qLoopActive ? "true" : "false" },
                "data-ggpp-tooltip": qLoopTip,
                "data-ggpp-tooltip-pos": "above",
                "aria-label": qLoopTip,
                onclick: (e: MouseEvent) => {
                  e.preventDefault();
                  e.stopPropagation();
                  ui.menu(e.currentTarget as HTMLElement, [
                    {
                      label: "Off (run once)",
                      checked: !qLoop,
                      onClick: () => setQueueLoop(k, undefined),
                    },
                    ...LOOP_PRESETS.map((preset) => ({
                      label: preset.value === "inf" ? "Loop infinitely (∞)" : `Loop ${preset.label}`,
                      checked: qLoop?.remaining === preset.value,
                      onClick: () => setQueueLoop(k, preset.value),
                    })),
                    {
                      label: "Custom count…",
                      onClick: () => openLoopModal(k),
                    },
                  ]);
                },
              },
              icon(I.repeat, 12),
              h("span", { class: "ggpp-q-loop-label" }, qLoopLabel),
              h("span", { class: "ggpp-q-mode-caret", "aria-hidden": "true" }, "▾"),
            ),
            h(
              "button",
              {
                class: "ggpp-q-chip ggpp-q-mode-chip",
                type: "button",
                dataset: { mode },
                "data-ggpp-tooltip": modeChipTip,
                "data-ggpp-tooltip-pos": "above",
                "aria-label": modeChipTip,
                onclick: (e: MouseEvent) => {
                  e.preventDefault();
                  e.stopPropagation();
                  ui.menu(e.currentTarget as HTMLElement, [
                    {
                      label: modeCopy.menuFull,
                      checked: mode === "full",
                      onClick: () => setQueueWaitMode("full"),
                    },
                    {
                      label: modeCopy.menuTurn,
                      checked: mode === "turn",
                      onClick: () => setQueueWaitMode("turn"),
                    },
                  ]);
                },
              },
              h("span", { class: "ggpp-q-mode-label" }, modeChipLabel),
              h("span", { class: "ggpp-q-mode-caret", "aria-hidden": "true" }, "▾"),
            ),
            (stalled || (paused.has(k) && !sending) || (holdingSynthesis && !sending) || (collapsed && busy && !sending)) &&
              ui.button(
                stalled ? "Send next" : paused.has(k) ? "Resume" : "Send now",
                (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const forceImmediate =
                    !stalled && !paused.has(k) && (holdingSynthesis || (collapsed && busy));
                  stoppedAt = 0;
                  paused.delete(k);
                  markColdKeyReleasedByUser(k);
                  render();
                  const first = findNextImmediateCandidate(list(k), Date.now()) ?? list(k)[0];
                  if (first && (!isReplyingNow() || forceImmediate)) void sendItem(k, first, { immediate: true });
                  else next(k);
                },
                "primary",
              ),
            qIconBtn(I.trash, "Clear queue", async (e) => {
              e.preventDefault();
              e.stopPropagation();
              if (await ui.confirm({ title: "Clear queue", body: `Remove ${items.length} queued message(s)?`, confirm: "Clear", danger: true })) setList(k, []);
            }),
            qIconBtn(collapsed ? ["M18 15l-6-6-6 6"] : I.chevronDown, "Toggle queued messages", (e) => {
              e.preventDefault();
              e.stopPropagation();
              collapsed = !collapsed;
              render();
            }),
          ),
          ...(collapsed
            ? []
            : [
                h(
                  "div",
                  { class: "ggpp-q-list", style: { "--ggpp-q-cols": colTracks } },
                  items.map((it, i) => row(k, it, i, items, rowLayout)),
                ),
              ]),
        );
        syncPos();
        requestAnimationFrame(syncPos);
      }
    }

    ctx.cleanup(
      gemini.watch(gemini.SEL.composer, (composer) => {
        // Reserve exact in-flow height inside `input-container` while mounting the interactive tray in `#ggpp-layer`
        // so Gemini's composer stacking contexts, ::before/::after overlays, and pointer-events rules can never occlude it.
        const slot = h("div", { class: "ggpp-q-slot", hidden: true, "aria-hidden": "true" });
        let { beforeEl, widthRef } = resolveQueueMount(composer);
        if (beforeEl) beforeEl.before(slot);
        else composer.prepend(slot);

        const tray = h("div", { class: "ggpp-q", hidden: true, role: "region", "aria-label": "Queued messages" });
        tray.addEventListener("pointerdown", (e) => {
          if (eventElement(e.target)?.closest?.("button")) e.stopPropagation();
        });
        tray.addEventListener("mousedown", (e) => {
          if (eventElement(e.target)?.closest?.("button")) e.stopPropagation();
        });
        const layer = ui.ensureLayer?.() ?? document.getElementById("ggpp-layer") ?? document.body;
        // Prepend so modals, menus, toasts, and tooltips appended to #ggpp-layer always sit above the queue tray.
        layer.prepend(tray);

        let lastH = -1;
        let lastTop = -1;
        let lastLeft = -1;
        let lastWidth = -1;
        let ro: ResizeObserver | null = null;
        let observedWidthRef: HTMLElement | null = null;
        let posRaf = 0;
        let syncTimer: number | null = null;

        const scheduleSyncPos = () => {
          if (tray.hidden || posRaf) return;
          posRaf = requestAnimationFrame(() => {
            posRaf = 0;
            if (!tray.hidden) syncPos();
          });
        };

        let settleDone = false;
        const syncTimerState = () => {
          if (tray.hidden || !composer.isConnected) {
            settleDone = false;
            if (syncTimer !== null) {
              clearTimeout(syncTimer);
              syncTimer = null;
            }
          } else if (!settleDone && syncTimer === null) {
            syncTimer = window.setTimeout(() => {
              syncTimer = null;
              settleDone = true;
              onViewport();
            }, 200);
          }
        };

        const syncPos = () => {
          if (tray.hidden) {
            if (!slot.hidden) slot.hidden = true;
            lastH = lastTop = lastLeft = lastWidth = -1;
            syncTimerState();
            return;
          }
          const liveLayer = document.getElementById("ggpp-layer");
          if (liveLayer && tray.parentElement !== liveLayer) {
            liveLayer.prepend(tray);
          }
          if (!composer.isConnected) {
            if (!slot.hidden) slot.hidden = true;
            lastH = lastTop = lastLeft = lastWidth = -1;
            syncTimerState();
            return;
          }
          syncTimerState();
          const nextMount = resolveQueueMount(composer);
          const widthRefChanged = nextMount.widthRef !== widthRef;
          beforeEl = nextMount.beforeEl;
          if (!widthRef.isConnected || !slot.isConnected || widthRef === composer || widthRefChanged) {
            widthRef = nextMount.widthRef;
            if (widthRefChanged && ro) {
              if (observedWidthRef && observedWidthRef !== composer) ro.unobserve(observedWidthRef);
              if (widthRef !== composer) ro.observe(widthRef);
              observedWidthRef = widthRef !== composer ? widthRef : null;
            }
          }
          if (
            !slot.isConnected ||
            (beforeEl && beforeEl.isConnected && (slot.parentElement !== beforeEl.parentElement || slot.nextElementSibling !== beforeEl))
          ) {
            if (beforeEl && beforeEl.isConnected) beforeEl.before(slot);
            else if (!slot.isConnected) composer.prepend(slot);
          }
          if (slot.hidden) slot.hidden = false;

          // Pure read phase: collect all layout metrics before any style writes to avoid double reflow.
          const refRect = widthRef.getBoundingClientRect();
          const compRect = composer.getBoundingClientRect();
          const trayRect = tray.getBoundingClientRect();
          const slotRect = slot.getBoundingClientRect();
          const w = Math.round(refRect.width || compRect.width || composer.offsetWidth || 760);
          const left = Math.round(refRect.width > 0 ? refRect.left : compRect.left);
          const hPx = Math.round(trayRect.height || tray.offsetHeight);
          const top = computeTrayTop(slotRect.top, refRect.top || compRect.top, hPx);

          // Batch write phase: skip unchanged style values (preserve last valid geometry across silent-composer masks).
          const anchorTop = refRect.top || compRect.top;
          if (w <= 0 || compRect.height <= 0 || (slotRect.top <= 0 && anchorTop <= 0)) {
            const silentActive = document.documentElement?.hasAttribute?.("data-ggpp-silent-composer");
            if (!silentActive || lastWidth <= 0 || lastTop <= 0) {
              if (tray.style.visibility !== "hidden") tray.style.visibility = "hidden";
            }
            return;
          }
          if (tray.style.visibility !== "") tray.style.visibility = "";
          if (w !== lastWidth) {
            lastWidth = w;
            tray.style.width = `${w}px`;
          }
          if (left !== lastLeft) {
            lastLeft = left;
            tray.style.left = `${left}px`;
          }
          if (hPx > 0 && hPx !== lastH) {
            lastH = hPx;
            slot.style.height = `${hPx}px`;
          }
          if (top !== lastTop) {
            lastTop = top;
            tray.style.top = `${top}px`;
          }
        };

        const onViewport = () => {
          if (tray.hidden) {
            syncTimerState();
            return;
          }
          scheduleSyncPos();
        };

        const mount: TrayMount = { tray, slot, syncPos };
        trays.add(mount);
        render();
        ro = new ResizeObserver(scheduleSyncPos);
        ro.observe(composer);
        ro.observe(slot);
        ro.observe(tray);
        if (widthRef !== composer) {
          ro.observe(widthRef);
          observedWidthRef = widthRef;
        }
        const composerMo = new MutationObserver((records) => {
          if (tray.hidden) return;
          for (const r of records) {
            const target = r.target as Element | null;
            if (target?.closest?.("[data-lexical-editor='true'], .ql-editor, .ggpp-subagent-pill-wrap")) continue;
            scheduleSyncPos();
            return;
          }
        });
        composerMo.observe(composer, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["class", "style", "hidden"],
        });
        window.addEventListener("resize", onViewport);
        window.addEventListener("scroll", onViewport, true);
        syncTimerState();
        return () => {
          if (syncTimer !== null) {
            clearTimeout(syncTimer);
            syncTimer = null;
          }
          if (posRaf) {
            cancelAnimationFrame(posRaf);
            posRaf = 0;
          }
          composerMo.disconnect();
          window.removeEventListener("resize", onViewport);
          window.removeEventListener("scroll", onViewport, true);
          ro.disconnect();
          tray.remove();
          slot.remove();
          trays.delete(mount);
        };
      }),
    );
    // The state line and send buttons follow the reply starting and stopping.
    ctx.on("gemini:generating", (isGen: boolean) => {
      const ak = key();
      if (ak && coldBootGuard.isHeld(resolveKey(ak))) {
        coldBootGuard.observeChatSnapshot(resolveKey(ak), readTranscriptTurnSnapshot());
      }
      render();
      if (
        !isGen &&
        ak &&
        coldBootGuard.isHeld(resolveKey(ak)) &&
        !coldBootGuard.shouldAllowAutoDrainOnCompletion(resolveKey(ak), readTranscriptTurnSnapshot())
      ) {
        return;
      }
      autoSend.onGeneratingChange(isGen);
    });
    let lastObservedBusy = false;
    let exactCountdownTimer: ReturnType<typeof setTimeout> | undefined;
    const fireDueCountdownForActiveKey = (now = Date.now()): boolean => {
      const ak = key();
      if (!ak || sending) return false;
      const items = list(ak);
      if (!items.length) return false;
      const due = findDueCountdownItem(items, now);
      if (!due) return false;
      stoppedAt = 0;
      paused.delete(ak);
      deferredHiddenKeys.delete(canonicalQueueKey(resolveKey(ak)));
      hiddenRetryCounts.delete(canonicalQueueKey(resolveKey(ak)));
      markColdKeyReleasedByUser(ak);
      setList(ak, setItemCountdown(list(ak), due.id, undefined));
      void sendItem(ak, { ...due, sendAt: undefined }, { immediate: true });
      return true;
    };
    scheduleExactCountdownWake = () => {
      if (exactCountdownTimer !== undefined) {
        clearTimeout(exactCountdownTimer);
        exactCountdownTimer = undefined;
      }
      const ak = key();
      if (!ak) return;
      const items = list(ak);
      if (!items.length) return;
      const now = Date.now();
      let earliestSendAt = Infinity;
      for (const it of items) {
        if (typeof it.sendAt === "number" && Number.isFinite(it.sendAt) && it.sendAt < earliestSendAt) {
          earliestSendAt = it.sendAt;
        }
      }
      if (!Number.isFinite(earliestSendAt)) return;
      const waitMs = Math.max(0, Math.min(2_147_483_647, earliestSendAt - now));
      exactCountdownTimer = setTimeout(() => {
        exactCountdownTimer = undefined;
        if (ctx.signal.aborted) return;
        if (!fireDueCountdownForActiveKey(Date.now())) {
          scheduleExactCountdownWake?.();
        }
      }, waitMs);
    };
    ctx.cleanup(() => {
      if (exactCountdownTimer !== undefined) {
        clearTimeout(exactCountdownTimer);
        exactCountdownTimer = undefined;
      }
    });
    wakeBackgroundQueueOnVisible = () => {
      if (ctx.signal.aborted) return;
      const ak = key();
      if (!ak) return;
      reconcileColdInFlightSends(ak);
      if (fireDueCountdownForActiveKey(Date.now())) return;
      scheduleExactCountdownWake?.();
      const ck = canonicalQueueKey(resolveKey(ak));
      const items = list(ak);
      if (!items.length || sending) return;
      const busyNow = isReplyingNow();
      render();
      if (busyNow || paused.has(ak) || paused.has(ck)) return;
      const wasDeferredWhileHidden = deferredHiddenKeys.has(ck) || deferredHiddenKeys.has(ak);
      const allowColdDrain =
        wasDeferredWhileHidden ||
        !coldBootGuard.isHeld(resolveKey(ak)) ||
        coldBootGuard.shouldAllowAutoDrainOnCompletion(resolveKey(ak), readTranscriptTurnSnapshot());
      if (!allowColdDrain) return;
      if (wasDeferredWhileHidden) {
        deferredHiddenKeys.delete(ck);
        deferredHiddenKeys.delete(ak);
        hiddenRetryCounts.delete(ck);
        hiddenRetryCounts.delete(ak);
        autoSend.schedule(ak, 60);
        return;
      }
      if (!autoSend.hasPending(ak)) {
        autoSend.schedule(ak, document.hidden ? 0 : 120);
      }
    };
    ctx.on("net:stream-end", () => {
      if (fireDueCountdownForActiveKey(Date.now())) return;
      scheduleExactCountdownWake?.();
    });
    ctx.setInterval(() => {
      const ak = key();
      if (!ak) return;
      reconcileColdInFlightSends(ak);
      const items = list(ak);
      if (!items.length) {
        lastObservedBusy = false;
        return;
      }
      for (const { tray, syncPos } of trays) {
        if (!tray.hidden && tray.style.visibility === "hidden") syncPos();
      }
      const busyNow = isReplyingNow();
      if (coldBootGuard.isHeld(resolveKey(ak))) {
        coldBootGuard.observeChatSnapshot(resolveKey(ak), readTranscriptTurnSnapshot());
      }
      if (lastObservedBusy && !busyNow) {
        render();
        const allowColdDrain =
          !coldBootGuard.isHeld(resolveKey(ak)) ||
          coldBootGuard.shouldAllowAutoDrainOnCompletion(resolveKey(ak), readTranscriptTurnSnapshot());
        if (allowColdDrain && !paused.has(ak) && !sending && !autoSend.hasPending(ak)) {
          autoSend.schedule(ak);
        }
      }
      lastObservedBusy = busyNow;
      const now = Date.now();
      const byId = new Map<string, Item>();
      for (const it of items) {
        if (typeof it.sendAt === "number" && Number.isFinite(it.sendAt)) byId.set(it.id, it);
      }
      if (!byId.size) return;
      for (const { tray } of trays) {
        if (tray.hidden) continue;
        for (const badge of tray.querySelectorAll<HTMLElement>(".ggpp-q-timer[data-timer-id]")) {
          const it = byId.get(badge.dataset.timerId ?? "");
          if (!it || typeof it.sendAt !== "number") continue;
          const label = formatCountdown(Math.max(0, it.sendAt - now));
          const textEl = badge.querySelector<HTMLElement>(".ggpp-q-timer-text");
          if (textEl && textEl.textContent !== label) textEl.textContent = label;
        }
      }
      fireDueCountdownForActiveKey(now);
    }, 1000);
    scheduleExactCountdownWake();

    ctx.on("settings:betterQueue", () => {
      save();
      render();
      const ak = key();
      if (!ak) return;
      if (isReplyingNow()) {
        autoSend.cancel(ak);
      } else if (!coldBootGuard.isHeld(resolveKey(ak)) && !paused.has(ak) && list(ak).length && !sending && !autoSend.hasPending(ak)) {
        autoSend.schedule(ak);
      }
    });

    // Background multi-layer async reconciliation (L1 `ctx.data.global` GM storage +
    // L3 `ctx.data` IndexedDB + Legacy v1 keys + L4 binary attachment IndexedDB + L1 compact blobs).
    const hydrateAsyncPersistence = async () => {
      if (!ctx.settings.persistAcrossRefresh) return;
      try {
        const [rawGlobalEnv, rawGlobalBlobs, rawDataEnv, rawV1Queues, rawV1Loops, rawV1Manifest] =
          await Promise.all([
            ctx.data.global
              ? ctx.data.global.get<unknown>(QUEUE_ENVELOPE_GLOBAL_KEY, null)
              : Promise.resolve(null),
            ctx.data.global
              ? ctx.data.global.get<unknown>(QUEUE_COMPACT_BLOBS_GLOBAL_KEY, null)
              : Promise.resolve(null),
            ctx.data.get<unknown>(QUEUE_ENVELOPE_DATA_KEY, null),
            ctx.data.get<Queues>("queues", {}),
            ctx.data.get<QueueLoops>("queueLoops", {}),
            ctx.data.get<Record<string, string[]> | null>("queueAttachmentIds", null),
          ]);
        if (ctx.signal.aborted || !ctx.settings.persistAcrossRefresh) return;
        const now = Date.now();
        const l1Env = parseQueueEnvelope(rawGlobalEnv, now);
        const l2Env = readSyncLocalStorageEnvelope(now);
        const l3Env = parseQueueEnvelope(rawDataEnv, now);
        const v1Env = buildEnvelopeFromLegacyV1(
          {
            queues: rawV1Queues,
            queueLoops: rawV1Loops,
            queueAttachmentIds: rawV1Manifest,
          },
          now,
        );
        const liveSnap =
          localMutationCount > 0
            ? {
                ...buildCurrentPersistenceSnapshot(now, false).envelope,
                rev: Math.max(persistedRev + 1, (l1Env?.rev ?? 0) + 1, (l3Env?.rev ?? 0) + 1),
                updatedAt: now + 1,
              }
            : null;

        const reconciled = reconcileQueueEnvelopes([liveSnap, l1Env, l2Env, l3Env, v1Env], now);
        const hasAnyManifest = Boolean(
          l1Env ||
            l2Env ||
            l3Env ||
            (rawV1Manifest !== null && typeof rawV1Manifest === "object"),
        );
        const allowedAttIds = hasAnyManifest
          ? new Set(Object.values(reconciled.queueAttachmentIds).flat())
          : null;

        const hydratedIdb = await loadPersistedQueueAttachments(Date.now(), allowedAttIds);
        if (ctx.signal.aborted || !ctx.settings.persistAcrossRefresh) return;
        const hydratedCompact = hydrateCompactAttachmentBackups(
          rawGlobalBlobs,
          reconciled.tombstones,
          Date.now(),
        );

        const mergedQueues: Queues = { ...reconciled.queues };
        let recoveredFromCompactOnly = false;
        let needSealBack = Boolean(!l1Env || !l2Env || !l3Env || !hasAnyManifest);

        for (const rec of hydratedIdb) {
          if (!rec.id || rec.id in reconciled.tombstones) continue;
          const normK = fromFileStoreConvKey(rec.convKey);
          if (!normK) continue;
          if (!itemFiles.has(rec.id)) {
            itemFiles.set(rec.id, rec.files);
            ensureItemThumbUrl(rec.id, rec.files);
          }
          const curList = mergedQueues[normK] ?? [];
          if (!curList.some((x) => x.id === rec.id)) {
            mergedQueues[normK] = [...curList, rec.item].sort((a, b) => (a.at || 0) - (b.at || 0));
          }
          reconciled.queueAttachmentIds[normK] = Array.from(
            new Set([...(reconciled.queueAttachmentIds[normK] ?? []), rec.id]),
          );
        }

        for (const rec of hydratedCompact) {
          if (!rec.id || rec.id in reconciled.tombstones || itemFiles.has(rec.id)) continue;
          const normK = canonicalQueueKey(rec.convKey);
          if (!normK) continue;
          const matchingItem = (mergedQueues[normK] ?? []).find((x) => x.id === rec.id);
          if (!matchingItem) continue;
          itemFiles.set(rec.id, rec.files);
          ensureItemThumbUrl(rec.id, rec.files);
          recoveredFromCompactOnly = true;
          void savePersistedQueueAttachment(toFileStoreConvKey(normK), matchingItem, rec.files);
        }

        // Preserve any items enqueued locally while `loadPersistedQueueAttachments` was awaiting.
        const postIdbQueues: Queues = { ...mergedQueues };
        for (const [ck, curItems] of Object.entries(queues)) {
          if (!Array.isArray(curItems) || !curItems.length) continue;
          const base = postIdbQueues[ck] ?? [];
          const baseIds = new Set(base.map((x) => x.id));
          const extra = curItems.filter((x) => !baseIds.has(x.id) && !(x.id in persistedTombstones));
          if (extra.length) {
            postIdbQueues[ck] = [...base, ...extra].sort((a, b) => (a.at || 0) - (b.at || 0));
          }
        }

        const hydratedBackedAtts = new Set<string>([
          ...itemFiles.keys(),
          ...Object.values(reconciled.queueAttachmentIds).flat(),
        ]);
        const sanitizedFinal = sanitizeQueues(
          stripUnpersistable(prune(postIdbQueues, Date.now(), { keepNew: true }), hydratedBackedAtts),
        );
        for (const rk of Object.keys(sanitizedFinal)) {
          if (!userReleasedColdKeys.has(rk)) {
            coldBootGuard.addRestoredKeys([rk]);
          }
        }
        persistedRev = Math.max(persistedRev, reconciled.rev);
        persistedTombstones = pruneTombstones(
          { ...reconciled.tombstones, ...persistedTombstones },
          Date.now(),
        );
        persistedAttManifest = sanitizeAttachmentManifest(reconciled.queueAttachmentIds);
        queues = sanitizedFinal;
        queueLoops = pruneQueueLoops(
          { ...reconciled.queueLoops, ...queueLoops },
          queues,
          { keepNew: true },
        );
        reconcileColdInFlightSends(key());
        render();
        if (needSealBack || recoveredFromCompactOnly) {
          persistQueuesNow();
        }
      } catch (err) {
        ctx.log.warn("async queue persistence reconciliation failed", err);
      }
    };
    void hydrateAsyncPersistence();
  },
});
