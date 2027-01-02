import { definePlugin } from "../../shims/types";
import { eventElement } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { isMainComposerSendButton, type GeminiApi, type ResponseEvent, type Route } from "../gemini";
import {
  findSidebarRowForConversation,
  hasActiveThinkingOrToolCall,
  hasRunningSubagents,
  normalizeConversationId,
  responseHasFinalChrome,
  rowShowsGeneratingActivity,
  sameConversationId,
} from "../gemini/generationState";
import {
  promoteAliasedStorageKeys,
  readIslandElementTurnSnapshot,
  resolveLogicalModelGroup,
} from "../gemini/islandTurnSource";
import { readSidebarConversations } from "../gemini/sidebarSync";
import {
  detectInlineEditSubmitClick,
  detectModelRedoClick,
  isInlineUserEditCancelButton,
  isInlineUserEditInput,
  type TurnRestartPayload,
} from "../gemini/turnRestart";
import { resolveModelTimestampStart } from "../messageTimestamps/anchor";
import {
  canonicalizeRelayOrDomTimerId,
  extractModelBodyTextForHash,
  extractNativeThinkingDurationText,
  findOfficialThinkingDurationAnchor,
  findThinkingAnchor,
  formatElapsed,
  hasOfficialThinkingDuration,
  isStableTimerId,
  isTimerBadgeCorrectlyPlaced,
  isValidDurationKey,
  isValidDurationMs,
  MAX_RUNNING_AGE_MS,
  placeTimerBadge,
  quickHashText,
  sanitizePersistedDurations,
  TIMER_BADGE_CLASS,
  TIMER_SLOT_CLASS,
  type ThinkingAnchor,
} from "./helpers";

export * from "./helpers";

const MAX_STORED_DURATIONS = 5000;
const SESSION_RECENT_RT_LIMIT = 400;
const SESSION_RT_DURATIONS_KEY = "ggpp:rt:recent_durations:v1";
const SESSION_RT_AUTH_KEY = "ggpp:rt:recent_auth:v1";
const NEW_CONV_BUCKET = "__new__";
const REHOME_THROTTLE_MS = 650;
const MIN_POST_THINKING_DISPLAY_MS = 250;

interface ActiveTimer {
  startAt: number;
  turnStartAt: number;
  postThinking: boolean;
  postThinkingFloorMs: number;
  convKey: string;
  targetEl: HTMLElement | null;
  badge: HTMLElement;
  anchoredToThinking: boolean;
  anchor: ThinkingAnchor | null;
  lastRehomeAt: number;
  intervalId: ReturnType<typeof setInterval> | null;
}

interface ResolvedTurnKeys {
  permanentKeys: string[];
  allStableKeys: string[];
  fallbackKeys: string[];
  subIndex: number;
}

export default definePlugin({
  id: "responseTimer",
  name: "ResponseTimer",
  description:
    "Show a live elapsed timer to the right of Gemini's thinking header while generating a reply.",
  tags: ["Messages"],
  icon: I.clock,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-12-26",
  dependencies: ["gemini"],
  settings: {
    keepAfterComplete: {
      type: "boolean",
      label: "Keep elapsed time after completion",
      description:
        "Keep the final elapsed duration visible next to the thinking header once the reply finishes.",
      default: true,
    },
    showTenths: {
      type: "boolean",
      label: "Show tenths of a second",
      description: "Display one decimal place under one minute (e.g. 4.2s instead of 4s).",
      default: true,
    },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");

    ctx.css(`
      .${TIMER_BADGE_CLASS} {
        display: inline-flex;
        align-items: center;
        margin-inline-start: 8px;
        padding: 1px 7px;
        border-radius: 999px;
        font: 500 12px/18px var(--ggpp-font, "Google Sans Text", sans-serif);
        font-variant-numeric: tabular-nums;
        letter-spacing: 0.01em;
        color: var(--gem-sys-color--on-surface-variant, var(--ggpp-fg-2, #9aa0a6));
        background: color-mix(in srgb, currentColor 8%, transparent);
        white-space: nowrap;
        user-select: none;
        pointer-events: none;
        vertical-align: middle;
        flex-shrink: 0;
      }
      .${TIMER_BADGE_CLASS}[data-state="running"] {
        color: var(--gem-sys-color--primary, var(--ggpp-accent, #8ab4f8));
        background: color-mix(in srgb, currentColor 12%, transparent);
      }
      .${TIMER_SLOT_CLASS} {
        display: flex;
        align-items: center;
        justify-content: flex-start;
        align-self: stretch;
        width: 100%;
        min-height: 20px;
        padding-inline-start: var(--ggpp-rt-slot-start, var(--ggpp-ts-start, 0px));
        box-sizing: border-box;
      }
      .${TIMER_SLOT_CLASS} > .${TIMER_BADGE_CLASS} {
        margin-inline-start: 0;
      }
    `);

    const keepAfterComplete = () => ctx.settings?.keepAfterComplete !== false;
    const showTenths = () => ctx.settings?.showTenths !== false;
    const bucketOf = (cid: string | null | undefined) =>
      normalizeConversationId(cid) || cid || NEW_CONV_BUCKET;

    const durations: Record<string, number> = {};
    const authoritativeKeys = new Set<string>();
    const elDurations = new WeakMap<HTMLElement, { durationMs: number; authoritative: boolean }>();
    const elPostDurations = new WeakMap<HTMLElement, number>();
    const postThinkingFloorByConv = new Map<string, number>();
    const runningByConv = new Map<string, number>();
    const pendingCompletedByConv = new Map<string, number>();
    type RecentCompletedConvTurn = { startAt: number; durationMs: number; subIndex: number; sourceKeys?: string[] };
    const recentCompletedByConv = new Map<string, RecentCompletedConvTurn[]>();
    const SESSION_RT_CONV_STATE_KEY = "ggpp:rt:conv-state:v1";
    const lastFinishedByConv = new Map<
      string,
      {
        startAt: number;
        finishedAt: number;
        respEl: HTMLElement | null;
        userCount: number;
        keys: string[];
      }
    >();
    const knownSidebarIds = new Set<string>();

    let active: ActiveTimer | null = null;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    let generatingStopDebounce: ReturnType<typeof setTimeout> | undefined;
    let endSettleRetryTimer: ReturnType<typeof setTimeout> | undefined;
    const clearEndSettleRetry = () => {
      if (endSettleRetryTimer !== undefined) {
        ((ctx as any).clearTimeout ?? clearTimeout)(endSettleRetryTimer);
        endSettleRetryTimer = undefined;
      }
    };
    const lastSendAtByConv = new Map<string, number>();
    const sendAtFor = (cKey: string): number => lastSendAtByConv.get(cKey) ?? 0;
    const restartFloorByConv = new Map<string, number>();
    const restartFloorFor = (cKey: string): number => restartFloorByConv.get(cKey) ?? 0;
    let lastHandledRestartAt = 0;
    let lastInteractedModelEl: HTMLElement | null = null;
    let pendingInlineEditCandidate: {
      userEl: HTMLElement;
      inputEl: HTMLElement;
      touchedAt: number;
    } | null = null;

    const refreshKnownSidebarIds = () => {
      try {
        if (!gemini.SEL?.conversationRow) return;
        for (const id of readSidebarConversations(document, gemini.SEL).byId.keys()) {
          knownSidebarIds.add(id);
        }
      } catch {
        /* ignore synthetic DOMs without sidebar */
      }
    };
    refreshKnownSidebarIds();

    const writeSessionConvStateCache = () => {
      try {
        if (typeof sessionStorage === "undefined" || !sessionStorage) return;
        const now = Date.now();
        const runObj: Record<string, number> = {};
        for (const [ck, ts] of runningByConv.entries()) {
          if (typeof ts === "number" && Number.isFinite(ts) && ts > 0 && now - ts <= MAX_RUNNING_AGE_MS) {
            runObj[ck] = ts;
          }
        }
        const pendObj: Record<string, number> = {};
        for (const [ck, dur] of pendingCompletedByConv.entries()) {
          if (isValidDurationMs(dur)) pendObj[ck] = dur;
        }
        const recObj: Record<string, RecentCompletedConvTurn[]> = {};
        for (const [ck, list] of [...recentCompletedByConv.entries()].slice(-24)) {
          recObj[ck] = list.slice(-8);
        }
        const rstObj: Record<string, number> = {};
        for (const [ck, ts] of restartFloorByConv.entries()) {
          if (typeof ts === "number" && Number.isFinite(ts) && ts > 0 && now - ts <= MAX_RUNNING_AGE_MS) {
            rstObj[ck] = ts;
          }
        }
        sessionStorage.setItem(
          SESSION_RT_CONV_STATE_KEY,
          JSON.stringify({ run: runObj, pend: pendObj, rec: recObj, rst: rstObj }),
        );
      } catch {
        /* ignore */
      }
    };

    const recordRecentCompletedTurn = (
      cKey: string,
      startAt: number | undefined,
      durationMs: number,
      subIndex = 0,
      sourceKeys: string[] = [],
    ) => {
      if (typeof startAt !== "number" || !Number.isFinite(startAt) || startAt <= 0) return;
      if (!isValidDurationMs(durationMs)) return;
      const list = recentCompletedByConv.get(cKey) ?? [];
      const cleanKeys = sourceKeys.filter((k) => typeof k === "string" && k.length > 0).slice(0, 8);
      const idx = list.findIndex((it) => {
        if (it.subIndex !== subIndex || Math.abs(it.startAt - startAt) > 5_000) return false;
        if (cleanKeys.length > 0 && it.sourceKeys && it.sourceKeys.length > 0) {
          return cleanKeys.some((k) => it.sourceKeys!.includes(k));
        }
        return !it.sourceKeys || it.sourceKeys.length === 0 || cleanKeys.length === 0;
      });
      if (idx >= 0) {
        if (durationMs > list[idx].durationMs) list[idx].durationMs = durationMs;
        if (cleanKeys.length > 0) {
          list[idx].sourceKeys = Array.from(new Set([...(list[idx].sourceKeys ?? []), ...cleanKeys])).slice(0, 8);
        }
      } else {
        list.push({ startAt, durationMs, subIndex, ...(cleanKeys.length > 0 ? { sourceKeys: cleanKeys } : {}) });
        if (list.length > 8) list.splice(0, list.length - 8);
      }
      recentCompletedByConv.set(cKey, list);
      writeSessionConvStateCache();
    };

    const writeSessionRecentCache = () => {
      try {
        if (typeof sessionStorage === "undefined" || !sessionStorage) return;
        const keys = Object.keys(durations).slice(-SESSION_RECENT_RT_LIMIT);
        const recentDur: Record<string, number> = {};
        const recentAuth: string[] = [];
        for (const k of keys) {
          const v = durations[k];
          if (isValidDurationKey(k) && isValidDurationMs(v)) {
            recentDur[k] = v;
            if (authoritativeKeys.has(k)) recentAuth.push(k);
          }
        }
        sessionStorage.setItem(SESSION_RT_DURATIONS_KEY, JSON.stringify(recentDur));
        sessionStorage.setItem(SESSION_RT_AUTH_KEY, JSON.stringify(recentAuth));
        writeSessionConvStateCache();
      } catch {
        /* ignore storage quota / private mode */
      }
    };

    const hydrateSessionRecentCache = () => {
      try {
        if (typeof sessionStorage === "undefined" || !sessionStorage) return;
        const rawDur = sessionStorage.getItem(SESSION_RT_DURATIONS_KEY);
        if (rawDur) {
          const parsed = JSON.parse(rawDur) as Record<string, unknown>;
          if (parsed && typeof parsed === "object") {
            const { cleaned } = sanitizePersistedDurations(parsed);
            for (const [k, v] of Object.entries(cleaned)) {
              if (durations[k] === undefined) durations[k] = v;
            }
          }
        }
        const rawAuth = sessionStorage.getItem(SESSION_RT_AUTH_KEY);
        if (rawAuth) {
          const parsedAuth = JSON.parse(rawAuth);
          if (Array.isArray(parsedAuth)) {
            for (const k of parsedAuth) {
              if (typeof k === "string" && isValidDurationKey(k)) authoritativeKeys.add(k);
            }
          }
        }
        const rawConvState = sessionStorage.getItem(SESSION_RT_CONV_STATE_KEY);
        if (rawConvState) {
          const parsedState = JSON.parse(rawConvState) as {
            run?: Record<string, unknown>;
            pend?: Record<string, unknown>;
            rec?: Record<string, RecentCompletedConvTurn[]>;
            rst?: Record<string, unknown>;
          };
          const now = Date.now();
          if (parsedState?.rst && typeof parsedState.rst === "object") {
            for (const [ck, ts] of Object.entries(parsedState.rst)) {
              if (typeof ts === "number" && Number.isFinite(ts) && ts > 0 && now - ts <= MAX_RUNNING_AGE_MS) {
                restartFloorByConv.set(ck, ts);
              }
            }
          }
          if (parsedState?.run && typeof parsedState.run === "object") {
            for (const [ck, ts] of Object.entries(parsedState.run)) {
              if (typeof ts === "number" && Number.isFinite(ts) && ts > 0 && now - ts <= MAX_RUNNING_AGE_MS) {
                runningByConv.set(ck, ts);
              }
            }
          }
          if (parsedState?.pend && typeof parsedState.pend === "object") {
            for (const [ck, dur] of Object.entries(parsedState.pend)) {
              if (typeof dur === "number" && isValidDurationMs(dur)) {
                pendingCompletedByConv.set(ck, dur);
              }
            }
          }
          if (parsedState?.rec && typeof parsedState.rec === "object") {
            for (const [ck, list] of Object.entries(parsedState.rec)) {
              if (!Array.isArray(list)) continue;
              const clean = list.filter(
                (it) => it && typeof it.startAt === "number" && isValidDurationMs(it.durationMs),
              );
              if (clean.length > 0) recentCompletedByConv.set(ck, clean.slice(-8));
            }
          }
        }
      } catch {
        /* ignore */
      }
    };
    hydrateSessionRecentCache();

    const clearSaveTimer = () => {
      if (saveTimer !== undefined) {
        ((ctx as any).clearTimeout ?? clearTimeout)(saveTimer);
        saveTimer = undefined;
      }
    };

    let hadPersistedAuth = false;
    const persistNow = () => {
      clearSaveTimer();
      const keys = Object.keys(durations);
      if (keys.length > MAX_STORED_DURATIONS) {
        for (const k of keys.slice(0, keys.length - MAX_STORED_DURATIONS)) {
          delete durations[k];
          authoritativeKeys.delete(k);
        }
      }
      for (const ak of [...authoritativeKeys]) {
        if (durations[ak] === undefined) authoritativeKeys.delete(ak);
      }
      const snap = { ...durations };
      const authSnap = [...authoritativeKeys];
      writeSessionRecentCache();
      try {
        if (authSnap.length > 0 || hadPersistedAuth) {
          hadPersistedAuth = authSnap.length > 0;
          void (ctx as any).data?.set?.("authoritativeKeys", authSnap);
        }
        void (ctx as any).data?.set?.("durations", snap);
      } catch {
        /* ignore */
      }
      try {
        (ctx as any).store?.set?.("durations", snap);
      } catch {
        /* ignore */
      }
    };

    const scheduleSave = () => {
      writeSessionRecentCache();
      clearSaveTimer();
      const sched = (ctx as any).setTimeout ?? setTimeout;
      saveTimer = sched(persistNow, 150);
    };

    const sweepInvalidBadgesInDom = () => {
      try {
        document.querySelectorAll?.<HTMLElement>(`.${TIMER_BADGE_CLASS}[data-state="done"]`).forEach((b) => {
          const ms = Number(b.dataset?.elapsedMs);
          if (!isValidDurationMs(ms)) b.remove();
        });
      } catch {
        /* ignore */
      }
    };

    const ingestLoadedDurations = (raw: Record<string, unknown> | null | undefined) => {
      if (!raw || typeof raw !== "object") return;
      const { cleaned, purged } = sanitizePersistedDurations(raw);
      for (const [k, v] of Object.entries(cleaned)) {
        if (durations[k] === undefined) durations[k] = v;
      }
      sweepInvalidBadgesInDom();
      if (purged) persistNow();
    };

    try {
      const syncStore = (ctx as any).store?.get?.("durations");
      if (syncStore && typeof syncStore === "object") ingestLoadedDurations(syncStore);
    } catch {
      /* ignore */
    }

    void Promise.resolve((ctx as any).data?.get?.("authoritativeKeys", []) ?? [])
      .then((loadedAuth: unknown) => {
        if (Array.isArray(loadedAuth)) {
          if (loadedAuth.length > 0) hadPersistedAuth = true;
          for (const k of loadedAuth) {
            if (typeof k === "string" && isValidDurationKey(k)) authoritativeKeys.add(k);
          }
        }
      })
      .catch(() => {});

    void Promise.resolve((ctx as any).data?.get?.("durations", {}) ?? {})
      .then((loaded: Record<string, unknown>) => {
        ingestLoadedDurations(loaded);
        if (!active && keepAfterComplete()) restoreCompletedBadges();
      })
      .catch(() => {});

    const collectRawIdsForElement = (el: HTMLElement): { serverIds: string[]; clientIds: string[] } => {
      const snap = readIslandElementTurnSnapshot(el);
      const serverIds: string[] = [];
      const clientIds: string[] = [];
      const push = (preferred: "server" | "client", raw: string | null | undefined) => {
        const parsed = canonicalizeRelayOrDomTimerId(raw);
        if (!parsed) return;
        const target = preferred === "client" || parsed.isClientOnly ? clientIds : serverIds;
        if (!serverIds.includes(parsed.id) && !clientIds.includes(parsed.id)) {
          target.push(parsed.id);
        }
      };

      push("server", snap?.responseId);
      push("server", el.getAttribute?.("data-response-id"));
      push("server", el.querySelector?.("[data-response-id]")?.getAttribute?.("data-response-id"));
      push("server", gemini.responseId?.(el) ?? null);
      push("server", snap?.turnId);
      push(
        "server",
        el.getAttribute?.("data-highlight-to-ask-turn-id") ??
          el.querySelector?.("[data-highlight-to-ask-turn-id]")?.getAttribute?.("data-highlight-to-ask-turn-id"),
      );
      push("server", el.getAttribute?.("data-turn-id"));
      push("server", snap?.requestId);
      push(
        "server",
        el.getAttribute?.("data-model-response-turn-id") ??
          el.querySelector?.("[data-model-response-turn-id]")?.getAttribute?.("data-model-response-turn-id"),
      );
      push("server", (el as any).id || el.getAttribute?.("id"));
      if (gemini.SEL?.conversationTurn) {
        const turnContainer = el.closest?.<HTMLElement>(gemini.SEL.conversationTurn);
        push("server", (turnContainer as any)?.id || turnContainer?.getAttribute?.("id"));
      }
      if (snap?.clientTurnId) {
        push("client", snap.clientTurnId);
      }
      return { serverIds, clientIds };
    };

    const expandIdToStorageKeys = (id: string, suffix: string): string[] => {
      const out: string[] = [];
      const add = (k: string) => {
        if (isValidDurationKey(k) && !out.includes(k)) out.push(k);
      };
      add(`r:${id}${suffix}`);
      const hexMatch = /(?:^|[-_])(?:r|c|rc)_([0-9a-f]{8,})(?:$|[-_])/i.exec(id);
      if (hexMatch) add(`hex:${hexMatch[1].toLowerCase()}${suffix}`);
      else if (/^[0-9a-f]{12,}$/i.test(id)) add(`hex:${id.toLowerCase()}${suffix}`);
      return out;
    };

    const resolveKeys = (
      respEl: HTMLElement,
      cid: string | null | undefined,
      allResponses?: HTMLElement[],
    ): ResolvedTurnKeys => {
      const group = resolveLogicalModelGroup(respEl, gemini);
      const subIndex = group.subIndex;
      const subSuffix = subIndex > 0 ? `#${subIndex}` : "";

      const earlierSiblingIds = new Set<string>();
      if (subIndex > 0) {
        for (let i = 0; i < subIndex && i < group.groupModels.length; i++) {
          const sib = collectRawIdsForElement(group.groupModels[i]);
          for (const sid of sib.serverIds) earlierSiblingIds.add(sid);
          for (const cid2 of sib.clientIds) earlierSiblingIds.add(cid2);
        }
      }

      const { serverIds, clientIds } = collectRawIdsForElement(respEl);
      const permanentKeys: string[] = [];
      const allStableKeys: string[] = [];

      for (const id of serverIds) {
        const collidesWithSibling = subIndex > 0 && earlierSiblingIds.has(id);
        if (collidesWithSibling) {
          for (const k of expandIdToStorageKeys(id, subSuffix)) {
            if (!permanentKeys.includes(k)) permanentKeys.push(k);
            if (!allStableKeys.includes(k)) allStableKeys.push(k);
          }
        } else {
          for (const k of expandIdToStorageKeys(id, "")) {
            if (!permanentKeys.includes(k)) permanentKeys.push(k);
            if (!allStableKeys.includes(k)) allStableKeys.push(k);
          }
          if (subSuffix) {
            for (const k of expandIdToStorageKeys(id, subSuffix)) {
              if (!permanentKeys.includes(k)) permanentKeys.push(k);
              if (!allStableKeys.includes(k)) allStableKeys.push(k);
            }
          }
        }
      }

      for (const cidToken of clientIds) {
        const collides = subIndex > 0 && earlierSiblingIds.has(cidToken);
        const key = `t:${cidToken}${collides ? subSuffix : ""}`;
        if (isValidDurationKey(key) && !allStableKeys.includes(key)) {
          allStableKeys.push(key);
        }
      }

      const fallbackKeys: string[] = [];
      const bKey = bucketOf(cid);
      const list = allResponses ?? gemini.qa(gemini.SEL.modelResponse);
      const authTurnStartForKey = resolveAuthoritativeTurnStartMs(
        respEl,
        readIslandElementTurnSnapshot(respEl),
        subIndex,
      );
      if (typeof authTurnStartForKey === "number" && authTurnStartForKey > 100_000_000_000) {
        const tsSec = Math.round(authTurnStartForKey / 1000);
        const tsKey = `${bKey}:ts:${tsSec}${subSuffix}`;
        if (isValidDurationKey(tsKey)) {
          // Only promote `:ts:<sec>` to stable/permanent keys when `respEl` has ZERO server/client IDs
          // (Neon Island settled thinking-only `<section>` with no `Vd` / `data-model-response-turn-id`),
          // AND no other connected `<model-response>` shares the exact same `(tsSec, subIndex)` — so turns
          // that DO have distinct `r_*` IDs never cross-alias via `promoteAliasedStorageKeys`!
          if (allStableKeys.length === 0) {
            const collidesWithOtherResponse = list.some((other) => {
              if (other === respEl) return false;
              const otherSub = resolveLogicalModelGroup(other, gemini).subIndex;
              if (otherSub !== subIndex) return false;
              const otherStart = resolveAuthoritativeTurnStartMs(
                other,
                readIslandElementTurnSnapshot(other),
                otherSub,
              );
              return typeof otherStart === "number" && Math.round(otherStart / 1000) === tsSec;
            });
            if (!collidesWithOtherResponse) {
              permanentKeys.push(tsKey);
              allStableKeys.push(tsKey);
              // ±2s clock-skew / .500ms rounding read tolerance on ID-less thinking-only turns across reload
              for (const deltaSec of [-1, 1, -2, 2]) {
                const neighborSec = tsSec + deltaSec;
                const neighborOwnedBySibling = list.some((other) => {
                  if (other === respEl) return false;
                  const otherSub = resolveLogicalModelGroup(other, gemini).subIndex;
                  if (otherSub !== subIndex) return false;
                  const otherStart = resolveAuthoritativeTurnStartMs(
                    other,
                    readIslandElementTurnSnapshot(other),
                    otherSub,
                  );
                  return typeof otherStart === "number" && Math.round(otherStart / 1000) === neighborSec;
                });
                if (!neighborOwnedBySibling) {
                  const neighborKey = `${bKey}:ts:${neighborSec}${subSuffix}`;
                  if (isValidDurationKey(neighborKey) && !fallbackKeys.includes(neighborKey)) {
                    fallbackKeys.push(neighborKey);
                  }
                }
              }
            }
          } else {
            fallbackKeys.push(tsKey);
          }
        }
      }
      const bodyText = extractModelBodyTextForHash(respEl, gemini);
      if (bodyText) {
        const h = quickHashText(bodyText);
        fallbackKeys.push(`${bKey}:mh:${h}${subSuffix}`);
        const pos = list.indexOf(respEl);
        if (pos >= 0) fallbackKeys.push(`${bKey}:m:${pos}:${h}${subSuffix}`);
      } else if (subIndex > 0) {
        fallbackKeys.push(`${bKey}:mh:empty#${subIndex}`);
      }

      return { permanentKeys, allStableKeys, fallbackKeys, subIndex };
    };

    const lookupStoredDuration = (
      respEl: HTMLElement,
      cid: string | null | undefined,
      allResponses?: HTMLElement[],
    ): { durationMs: number | undefined; authoritative: boolean } => {
      const mem = elDurations.get(respEl);
      const rk = resolveKeys(respEl, cid, allResponses);
      const { value: promotedVal, promoted } = promoteAliasedStorageKeys(
        durations,
        rk.permanentKeys,
        rk.allStableKeys,
      );
      if (promoted) scheduleSave();

      if (isValidDurationMs(promotedVal)) {
        const isAuth = rk.allStableKeys.some((k) => authoritativeKeys.has(k));
        if (isAuth) {
          for (const pk of rk.permanentKeys) authoritativeKeys.add(pk);
        }
        return { durationMs: promotedVal, authoritative: isAuth };
      }
      if (mem && isValidDurationMs(mem.durationMs)) {
        return { durationMs: mem.durationMs, authoritative: mem.authoritative };
      }
      const list = allResponses ?? gemini.qa(gemini.SEL.modelResponse);
      const pos = list.indexOf(respEl);
      let allowHashFallback = rk.allStableKeys.length === 0;
      if (!allowHashFallback) {
        const myBody = extractModelBodyTextForHash(respEl, gemini);
        if (myBody) {
          allowHashFallback = !list.some(
            (other) => other !== respEl && extractModelBodyTextForHash(other, gemini) === myBody,
          );
        }
      }
      if (allowHashFallback) {
        const candidateFallbacks = [...rk.fallbackKeys];
        if (pos >= 0 && pos <= 1) {
          const myBody = extractModelBodyTextForHash(respEl, gemini);
          if (myBody) {
            const subSuffix = rk.subIndex > 0 ? `#${rk.subIndex}` : "";
            const newChatHashKey = `${NEW_CONV_BUCKET}:mh:${quickHashText(myBody)}${subSuffix}`;
            if (!candidateFallbacks.includes(newChatHashKey)) {
              candidateFallbacks.push(newChatHashKey);
            }
          }
        }
        for (const fk of candidateFallbacks) {
          const fv = durations[fk];
          if (isValidDurationMs(fv)) {
            const fbIsAuth = authoritativeKeys.has(fk);
            let dirty = false;
            for (const pk of rk.permanentKeys) {
              if (durations[pk] === undefined) {
                durations[pk] = fv;
                dirty = true;
              }
              if (fbIsAuth) authoritativeKeys.add(pk);
            }
            if (dirty) scheduleSave();
            return { durationMs: fv, authoritative: fbIsAuth };
          }
        }
      }
      return { durationMs: undefined, authoritative: false };
    };

    const storeDurationForElement = (
      respEl: HTMLElement | null | undefined,
      durationMs: number,
      cid: string | null | undefined,
      opts?: { authoritative?: boolean; overwrite?: boolean; extraResponseId?: string | null },
    ) => {
      if (!isValidDurationMs(durationMs)) return;
      const allResponses = gemini.qa(gemini.SEL.modelResponse);
      const target = respEl ?? allResponses[allResponses.length - 1] ?? null;
      let dirty = false;

      if (target) {
        const prevMem = elDurations.get(target);
        elDurations.set(target, {
          durationMs,
          authoritative: Boolean(opts?.authoritative || (prevMem?.authoritative && prevMem.durationMs === durationMs)),
        });
        const rk = resolveKeys(target, cid, allResponses);
        const writeKeys = [...rk.allStableKeys];
        if (rk.fallbackKeys.length > 0 && ! rk.fallbackKeys[0].endsWith(":mh:empty#" + rk.subIndex)) {
          const myBody = extractModelBodyTextForHash(target, gemini);
          const uniqueBody =
            !myBody ||
            !allResponses.some(
              (other) => other !== target && extractModelBodyTextForHash(other, gemini) === myBody,
            );
          if (uniqueBody || writeKeys.length === 0) {
            if (!writeKeys.includes(rk.fallbackKeys[0])) writeKeys.push(rk.fallbackKeys[0]);
          }
        }
        for (const k of writeKeys) {
          if (opts?.authoritative) authoritativeKeys.add(k);
          else if (opts?.overwrite) authoritativeKeys.delete(k);
          else if (authoritativeKeys.has(k)) continue;
          if (durations[k] !== durationMs) {
            durations[k] = durationMs;
            dirty = true;
          }
        }
      }

      if (opts?.extraResponseId && isStableTimerId(opts.extraResponseId)) {
        const subSuffix = target ? (resolveKeys(target, cid, allResponses).subIndex > 0 ? `#${resolveKeys(target, cid, allResponses).subIndex}` : "") : "";
        // Only write unsuffixed extraResponseId if target wasn't a colliding #1 sibling
        const hasCollidingSibling = target
          ? resolveKeys(target, cid, allResponses).allStableKeys.every((k) => k.includes("#"))
          : false;
        for (const k of expandIdToStorageKeys(opts.extraResponseId, hasCollidingSibling ? subSuffix : "")) {
          if (opts.authoritative) authoritativeKeys.add(k);
          else if (opts.overwrite) authoritativeKeys.delete(k);
          else if (authoritativeKeys.has(k)) continue;
          if (durations[k] !== durationMs) {
            durations[k] = durationMs;
            dirty = true;
          }
        }
      }

      if (dirty) scheduleSave();
    };

    const purgeStoredDurationForElement = (
      respEl: HTMLElement | null | undefined,
      cid: string | null | undefined,
    ) => {
      if (!respEl) return;
      elDurations.delete(respEl);
      elPostDurations.delete(respEl);
      if (respEl.dataset?.ggppDurationMs) delete respEl.dataset.ggppDurationMs;
      respEl.removeAttribute?.("data-ggpp-duration-ms");
      const rk = resolveKeys(respEl, cid);
      let dirty = false;
      for (const baseKey of [...rk.allStableKeys, ...rk.fallbackKeys]) {
        for (const k of [baseKey, `post:${baseKey}`]) {
          authoritativeKeys.delete(k);
          if (durations[k] !== undefined) {
            delete durations[k];
            dirty = true;
          }
        }
      }
      if (dirty) scheduleSave();
    };

    const lookupPostThinkingDuration = (
      respEl: HTMLElement,
      cid: string | null | undefined,
      allResponses?: HTMLElement[],
    ): number | undefined => {
      const mem = elPostDurations.get(respEl);
      const rk = resolveKeys(respEl, cid, allResponses);
      const postPerm = rk.permanentKeys.map((k) => `post:${k}`);
      const postStable = rk.allStableKeys.map((k) => `post:${k}`);
      const { value: promotedVal, promoted } = promoteAliasedStorageKeys(durations, postPerm, postStable);
      if (promoted) scheduleSave();
      if (isValidDurationMs(promotedVal)) return promotedVal;
      if (isValidDurationMs(mem)) return mem;
      for (const fk of rk.fallbackKeys) {
        const fv = durations[`post:${fk}`];
        if (isValidDurationMs(fv)) {
          let dirty = false;
          for (const pk of postPerm) {
            if (durations[pk] === undefined) {
              durations[pk] = fv;
              authoritativeKeys.add(pk);
              dirty = true;
            }
          }
          if (dirty) scheduleSave();
          return fv;
        }
      }
      return undefined;
    };

    const storePostThinkingDurationForElement = (
      respEl: HTMLElement | null | undefined,
      postDurationMs: number,
      cid: string | null | undefined,
    ) => {
      if (!respEl || !isValidDurationMs(postDurationMs)) return;
      elPostDurations.set(respEl, postDurationMs);
      const allResponses = gemini.qa(gemini.SEL.modelResponse);
      const rk = resolveKeys(respEl, cid, allResponses);
      const writeKeys = rk.allStableKeys.map((k) => `post:${k}`);
      if (rk.fallbackKeys.length > 0 && !rk.fallbackKeys[0].endsWith(":mh:empty#" + rk.subIndex)) {
        const fbKey = `post:${rk.fallbackKeys[0]}`;
        if (!writeKeys.includes(fbKey)) writeKeys.push(fbKey);
      }
      let dirty = false;
      for (const k of writeKeys) {
        authoritativeKeys.add(k);
        if (durations[k] !== postDurationMs) {
          durations[k] = postDurationMs;
          dirty = true;
        }
      }
      if (dirty) scheduleSave();
    };

    const countVisibleUsers = (): number => {
      if (!gemini.SEL?.userQuery) return 0;
      const users = gemini.qa(gemini.SEL.userQuery);
      if (typeof gemini.hasUserPromptContent !== "function") return users.length;
      let count = 0;
      for (let i = 0; i < users.length; i++) {
        if (gemini.hasUserPromptContent(users[i])) count++;
      }
      return count;
    };

    const isStaleBeforeLatestUser = (respEl: HTMLElement | null | undefined): boolean => {
      if (!respEl || !gemini.SEL?.userQuery || typeof respEl.compareDocumentPosition !== "function") {
        return false;
      }
      const users = gemini.qa(gemini.SEL.userQuery);
      for (let i = users.length - 1; i >= 0; i--) {
        if (typeof gemini.hasUserPromptContent === "function" && !gemini.hasUserPromptContent(users[i])) {
          continue;
        }
        const pos = respEl.compareDocumentPosition(users[i]);
        if (pos & 4) return true; // DOCUMENT_POSITION_FOLLOWING -> user query is below respEl
        break;
      }
      return false;
    };

    let thinkingAnchorMo: MutationObserver | null = null;
    let thinkingAnchorMoTarget: HTMLElement | null = null;
    const disconnectThinkingAnchorObserver = () => {
      if (thinkingAnchorMo) {
        try {
          thinkingAnchorMo.disconnect();
        } catch {
          /* ignore */
        }
        thinkingAnchorMo = null;
      }
      thinkingAnchorMoTarget = null;
    };

    const clearTimerInterval = (t: ActiveTimer | null) => {
      disconnectThinkingAnchorObserver();
      if (t && t.intervalId !== null) {
        clearInterval(t.intervalId);
        t.intervalId = null;
      }
    };

    const removeBadgesOnOfficialThinkingHeaders = (
      root: ParentNode | null | undefined,
      preserveBadge?: HTMLElement | null,
    ) => {
      if (!root || typeof root.querySelector !== "function") return;
      try {
        const checkBtn = (el: HTMLElement | null | undefined) => {
          if (!el || !hasOfficialThinkingDuration(el)) return;
          const next = el.nextElementSibling as HTMLElement | null;
          if (
            next &&
            next !== preserveBadge &&
            typeof next.className === "string" &&
            next.className.includes(TIMER_BADGE_CLASS)
          ) {
            next.remove?.();
          }
          const parent = el.parentElement ?? (el as any).parentNode;
          if (parent && Array.isArray(parent.children)) {
            for (const sib of [...parent.children]) {
              if (
                sib !== el &&
                sib !== preserveBadge &&
                typeof sib?.className === "string" &&
                sib.className.includes(TIMER_BADGE_CLASS)
              ) {
                sib.remove?.();
              }
            }
          }
          el.querySelectorAll?.<HTMLElement>(`.${TIMER_BADGE_CLASS}`).forEach((b) => {
            if (b !== preserveBadge) b.remove?.();
          });
        };
        if (typeof root.querySelectorAll === "function") {
          root
            .querySelectorAll<HTMLElement>(
              "button, [role='button'], thought-header, [data-testid='spark-thinking-steps-header'], [data-testid='structured-thinking-card-toggle'], .thoughts-header-button",
            )
            .forEach(checkBtn);
        } else {
          const hit = findOfficialThinkingDurationAnchor(root);
          if (hit) checkBtn(hit.el);
        }
      } catch {
        /* ignore minimal test mocks */
      }
    };

    const hasSettledFinishedThinkingHeader = (root: ParentNode | null | undefined): boolean => {
      if (!root || typeof root.querySelector !== "function") return false;
      try {
        if (
          root.querySelector(
            "[data-testid='thinking-dots-animation'], [data-test-id='thinking-dots-animation'], [data-testid='subagents-status-row-thinking-indicator'], [data-test-id='subagents-status-row-thinking-indicator'], thinking-dots-animation",
          )
        ) {
          return false;
        }
        const FINISHED_HDR_RE = /^(?:finished\s+thinking|thought\s+for\b|已完成思考|完成思考|思考完成|思考完[毕畢]|思考了\b)/i;
        const candidates =
          typeof root.querySelectorAll === "function"
            ? Array.from(
                root.querySelectorAll<HTMLElement>(
                  "[data-testid='structured-thinking-card-toggle'], [data-test-id='structured-thinking-card-toggle'], [data-testid='spark-thinking-steps-header'], [data-test-id='spark-thinking-steps-header'], [data-testid='chat-turn-thinking'], [data-test-id='chat-turn-thinking'], model-thoughts .thoughts-header-button, [data-test-id='thoughts-header-button'], .thinking-header.done",
                ),
              )
            : [];
        for (const el of candidates) {
          if (el.classList?.contains?.("done")) return true;
          const clean = extractNativeThinkingDurationText(el);
          if (clean && FINISHED_HDR_RE.test(clean)) return true;
        }
      } catch {
        /* ignore minimal mocks */
      }
      return false;
    };

    const findOptimisticSteeringAnchor = (): ThinkingAnchor | null => {
      try {
        if (typeof document?.querySelectorAll !== "function") return null;
        const users = gemini.SEL?.userQuery ? gemini.qa(gemini.SEL.userQuery) : [];
        let latestUser: HTMLElement | null = null;
        for (let i = users.length - 1; i >= 0; i--) {
          if (typeof gemini.hasUserPromptContent !== "function" || gemini.hasUserPromptContent(users[i])) {
            latestUser = users[i];
            break;
          }
        }
        const nodes = Array.from(
          document.querySelectorAll<HTMLElement>(
            "[data-testid='optimistic-steering-thinking'], [data-test-id='optimistic-steering-thinking'], [data-testid='chat-turn-thinking'], [data-test-id='chat-turn-thinking'], [data-testid='spark-acknowledgement-row'], [data-test-id='spark-acknowledgement-row'], [data-testid='steering-waiting-status'], [data-test-id='steering-waiting-status'], [data-testid='vega-typing-bubble'], [data-test-id='vega-typing-bubble']",
          ) ?? [],
        );
        for (let i = nodes.length - 1; i >= 0; i--) {
          const n = nodes[i];
          if (!n || n.hidden || n.getAttribute?.("aria-hidden") === "true") continue;
          if (gemini.SEL?.modelResponse && n.closest?.(gemini.SEL.modelResponse)) continue;
          if (
            latestUser &&
            typeof latestUser.compareDocumentPosition === "function" &&
            (latestUser.compareDocumentPosition(n) & 2) !== 0
          ) {
            continue;
          }
          if (!hasOfficialThinkingDuration(n) && !hasSettledFinishedThinkingHeader(n)) {
            const btn = n.querySelector?.<HTMLElement>("button, [role='button']");
            if (btn) return { el: btn, mode: "after", isThinking: true };
            // If `n` wraps an inline flex row (`div`) or trailing text `span` alongside `thinking-dots-animation`,
            // mount right inside that flex row (or after the text `span`) so the pill stays inline on the same row.
            const dotsEl = n.querySelector?.<HTMLElement>(
              "[data-testid='thinking-dots-animation'], [data-test-id='thinking-dots-animation'], thinking-dots-animation",
            );
            const dotsRow = dotsEl?.parentElement;
            if (dotsRow && dotsRow !== document.body && n.contains?.(dotsRow)) {
              return { el: dotsRow, mode: "inside", isThinking: true };
            }
            return { el: n, mode: "inside", isThinking: true };
          }
        }
      } catch {
        /* ignore */
      }
      return null;
    };

    const createBadge = (state: "running" | "done", elapsedMs: number): HTMLElement => {
      const b = document.createElement("span");
      b.className = TIMER_BADGE_CLASS;
      b.dataset.ggppOwn = "1";
      b.setAttribute?.("data-ggpp-own", "1");
      b.dataset.state = state;
      b.setAttribute?.("data-state", state);
      b.dataset.elapsedMs = String(Math.max(0, Math.round(elapsedMs)));
      b.setAttribute?.("data-elapsed-ms", String(Math.max(0, Math.round(elapsedMs))));
      b.textContent = formatElapsed(elapsedMs, showTenths());
      return b;
    };

    const findAnchorSearchRoot = (respEl: HTMLElement): ParentNode => {
      if (gemini.SEL?.conversationTurn) {
        const turnEl = respEl.closest?.<HTMLElement>(gemini.SEL.conversationTurn);
        if (turnEl) {
          try {
            const modelsInTurn = turnEl.querySelectorAll(gemini.SEL.modelResponse);
            if (modelsInTurn.length <= 1) return turnEl;
          } catch {
            return turnEl;
          }
        }
      }
      return respEl;
    };

    const cleanupEmptyFallbackSlot = (respEl: HTMLElement, keepSlot?: HTMLElement | null) => {
      try {
        respEl.querySelectorAll?.<HTMLElement>(`.${TIMER_SLOT_CLASS}`).forEach((slot) => {
          if (
            slot !== keepSlot &&
            typeof slot.className === "string" &&
            slot.className.includes(TIMER_SLOT_CLASS) &&
            (!slot.children || slot.children.length === 0)
          ) {
            slot.remove?.();
          }
        });
      } catch {
        /* ignore minimal mocks */
      }
    };

    const findLastDirectThinkingChild = (
      respEl: HTMLElement,
      bodyOrChrome: HTMLElement | null,
    ): HTMLElement | null => {
      try {
        const kids: any[] = Array.from((respEl as any).children ?? []);
        const thinkSel =
          "model-thoughts, thinking-overlay, spark-thinking-steps, [data-testid='spark-thinking-steps'], [data-test-id='spark-thinking-steps'], [data-testid='structured-thinking-card'], [data-test-id='structured-thinking-card'], [data-testid='chat-turn-thinking'], [data-test-id='chat-turn-thinking']";
        let last: HTMLElement | null = null;
        for (let i = 0; i < kids.length; i++) {
          const k = kids[i];
          if (!k || k === bodyOrChrome) continue;
          if (typeof k.className === "string" && k.className.includes(TIMER_SLOT_CLASS)) continue;
          if (bodyOrChrome && typeof k.contains === "function" && k.contains(bodyOrChrome)) continue;
          const matchesSelf = Boolean(k.matches?.(thinkSel));
          const matchesDesc = Boolean(!matchesSelf && k.querySelector?.(thinkSel));
          if (matchesSelf || matchesDesc) last = k as HTMLElement;
        }
        return last;
      } catch {
        return null;
      }
    };

    const syncFallbackTimerSlotAlignment = (respEl: HTMLElement, slot: HTMLElement) => {
      try {
        if (
          typeof respEl?.getBoundingClientRect !== "function" ||
          typeof slot?.getBoundingClientRect !== "function"
        ) {
          return;
        }
        const tsRaw = respEl.style?.getPropertyValue?.("--ggpp-ts-start")?.trim() ?? "";
        const parsedTs = tsRaw !== "" ? parseFloat(tsRaw) : Number.NaN;
        if (Number.isFinite(parsedTs) && parsedTs > 0 && slot.parentElement === respEl) {
          slot.style?.removeProperty?.("--ggpp-rt-slot-start");
          return;
        }
        const respRect = respEl.getBoundingClientRect();
        const slotRect = slot.getBoundingClientRect();
        if (respRect.width <= 0 || slotRect.width <= 0) return;
        const innerOffset =
          Number.isFinite(parsedTs) && parsedTs > 0
            ? parsedTs
            : (resolveModelTimestampStart(respEl as unknown as Parameters<typeof resolveModelTimestampStart>[0], respRect.left, {
                modelText: gemini.SEL?.modelText ?? ".markdown",
                thoughts: gemini.SEL?.thoughts ?? "model-thoughts",
              }) ?? 0);
        const delta = Math.max(0, Math.round(respRect.left + innerOffset - slotRect.left));
        if (delta > 0 && delta < slotRect.width) {
          slot.style?.setProperty?.("--ggpp-rt-slot-start", `${delta}px`);
        } else {
          slot.style?.removeProperty?.("--ggpp-rt-slot-start");
        }
      } catch {
        /* ignore synthetic test stubs */
      }
    };

    const syncAllFallbackTimerSlots = () => {
      if (typeof document?.querySelectorAll !== "function") return;
      for (const slot of document.querySelectorAll<HTMLElement>(`.${TIMER_SLOT_CLASS}`)) {
        const owner = slot.closest?.<HTMLElement>(gemini.SEL.modelResponse) ?? slot.parentElement;
        if (owner) syncFallbackTimerSlotAlignment(owner, slot);
      }
    };

    let rtSlotAlignRaf = 0;
    const scheduleAllFallbackTimerSlots = () => {
      if (rtSlotAlignRaf) return;
      if (typeof requestAnimationFrame === "function") {
        rtSlotAlignRaf = requestAnimationFrame(() => {
          rtSlotAlignRaf = 0;
          syncAllFallbackTimerSlots();
        });
      } else {
        syncAllFallbackTimerSlots();
      }
    };

    const ensureFallbackTimerAnchor = (respEl: HTMLElement, isLiveActive = false): ThinkingAnchor | null => {
      try {
        const bodyOrChrome =
          respEl.querySelector?.<HTMLElement>(
            "[data-model-response-turn-id], [data-testid='collapsible-response-content'], message-content, .markdown, .model-response-text, [data-testid='image-generation-shimmer'], [data-testid='chat-response-action-bar'], message-actions",
          ) ?? null;
        const lastThinkingChild = findLastDirectThinkingChild(respEl, bodyOrChrome);
        const existing = respEl.querySelector?.<HTMLElement>(`.${TIMER_SLOT_CLASS}`);
        if (existing) {
          if (
            lastThinkingChild &&
            (existing.parentElement === respEl || (existing as any).parentNode === respEl) &&
            typeof respEl.insertBefore === "function"
          ) {
            const kids: any[] = Array.from((respEl as any).children ?? []);
            const slotIdx = kids.indexOf(existing);
            const thinkIdx = kids.indexOf(lastThinkingChild);
            if (slotIdx >= 0 && thinkIdx >= 0 && slotIdx < thinkIdx) {
              const refNode =
                bodyOrChrome && (bodyOrChrome.parentElement === respEl || (bodyOrChrome as any).parentNode === respEl)
                  ? bodyOrChrome
                  : (lastThinkingChild as any).nextSibling ?? (lastThinkingChild as any).nextElementSibling ?? null;
              if (refNode) respEl.insertBefore(existing, refNode);
              else respEl.appendChild?.(existing);
            }
          }
          syncFallbackTimerSlotAlignment(respEl, existing);
          return { el: existing, mode: "inside", isThinking: false };
        }
        const hasText = (respEl.textContent ?? "").replace(/\s+/g, " ").trim().length > 0;
        if (!isLiveActive && !bodyOrChrome && !hasText) return null;
        if (typeof document?.createElement !== "function") return null;
        const slot = document.createElement("div");
        slot.className = TIMER_SLOT_CLASS;
        slot.dataset.ggppOwn = "1";
        slot.setAttribute?.("data-ggpp-own", "1");
        if (
          bodyOrChrome &&
          (bodyOrChrome.parentElement === respEl || (bodyOrChrome as any).parentNode === respEl) &&
          typeof respEl.insertBefore === "function"
        ) {
          respEl.insertBefore(slot, bodyOrChrome);
        } else if (lastThinkingChild && typeof respEl.insertBefore === "function") {
          const afterThink =
            (lastThinkingChild as any).nextSibling ?? (lastThinkingChild as any).nextElementSibling ?? null;
          if (afterThink) respEl.insertBefore(slot, afterThink);
          else if (typeof respEl.appendChild === "function") respEl.appendChild(slot);
          else (respEl as any).append?.(slot);
        } else if (typeof respEl.insertBefore === "function" && (respEl as any).firstChild) {
          respEl.insertBefore(slot, (respEl as any).firstChild);
        } else if (Array.isArray((respEl as any).children) && typeof respEl.insertBefore !== "function") {
          if (lastThinkingChild) {
            const idx = (respEl as any).children.indexOf(lastThinkingChild);
            (slot as any).parentNode = respEl;
            (slot as any).parentElement = respEl;
            (slot as any).isConnected = true;
            (respEl as any).children.splice(idx + 1, 0, slot);
          } else {
            (slot as any).parentNode = respEl;
            (slot as any).isConnected = true;
            (respEl as any).children.unshift(slot);
          }
        } else if (typeof respEl.appendChild === "function") {
          respEl.appendChild(slot);
        } else if (typeof (respEl as any).append === "function") {
          (respEl as any).append(slot);
        } else {
          return null;
        }
        syncFallbackTimerSlotAlignment(respEl, slot);
        return { el: slot, mode: "inside", isThinking: false };
      } catch {
        return null;
      }
    };

    const bootHydrationStartedAt = Date.now();
    const lastTsSyncByEl = new WeakMap<HTMLElement, { at: number; hadStart: boolean }>();
    let hydrationRetryScheduled = false;
    let syncingTsBeforePlace = false;

    type TimerBeforePlaceMeta = {
      startAt?: number;
      completedAt?: number;
      durationMs?: number;
      source: "live-running" | "live-completed" | "persisted" | "server-e2e";
      isHistorical?: boolean;
    };

    const ensureTimestampSyncedBeforePlace = (
      respEl: HTMLElement | null | undefined,
      meta: TimerBeforePlaceMeta,
    ): boolean => {
      if (!respEl || syncingTsBeforePlace) return true;
      if (respEl.hasAttribute?.("data-ggpp-ts")) return true;
      const nowSync = Date.now();
      const prevAttempt = lastTsSyncByEl.get(respEl);
      const hasStart = typeof meta.startAt === "number" && Number.isFinite(meta.startAt) && meta.startAt > 0;
      if (!prevAttempt || nowSync - prevAttempt.at >= 200 || (hasStart && !prevAttempt.hadStart)) {
        lastTsSyncByEl.set(respEl, { at: nowSync, hadStart: hasStart });
        syncingTsBeforePlace = true;
        try {
          (ctx as any).emit?.("ggpp:timer-before-place", {
            el: respEl,
            ...meta,
          });
        } finally {
          syncingTsBeforePlace = false;
        }
      }
      if (respEl.hasAttribute?.("data-ggpp-ts")) return true;
      if (meta.source !== "live-running") {
        const mtApi = ctx.tryUse?.<{ isHydrated?: () => boolean }>("messageTimestamps");
        if (mtApi?.isHydrated?.() === false && nowSync - bootHydrationStartedAt < 800) {
          if (!hydrationRetryScheduled) {
            hydrationRetryScheduled = true;
            ctx.setTimeout(() => {
              hydrationRetryScheduled = false;
              if (keepAfterComplete()) restoreCompletedBadges();
            }, 820);
          }
          return false;
        }
      }
      return true;
    };

    const paintCompletedBadgeOnResponse = (
      respEl: HTMLElement,
      durationMs: number,
      source: "live" | "fallback" = "live",
      timingMeta?: { startAt?: number; completedAt?: number; isHistorical?: boolean },
    ) => {
      if (!keepAfterComplete() || !isValidDurationMs(durationMs)) return;
      const canPlaceNow = ensureTimestampSyncedBeforePlace(respEl, {
        startAt: timingMeta?.startAt,
        completedAt: timingMeta?.completedAt,
        durationMs,
        source: timingMeta?.isHistorical
          ? (source === "fallback" ? "server-e2e" : "persisted")
          : (source === "fallback" ? "server-e2e" : "live-completed"),
        isHistorical: timingMeta?.isHistorical,
      });
      if (!canPlaceNow) return;
      const searchRoot = findAnchorSearchRoot(respEl);
      const nativeAnchor =
        findThinkingAnchor(respEl) ?? (searchRoot !== respEl ? findThinkingAnchor(searchRoot) : null);
      const anchor = nativeAnchor ?? ensureFallbackTimerAnchor(respEl, false);
      if (!anchor) return;

      const findExistingBadgeInAnchor = (a: ThinkingAnchor): HTMLElement | null => {
        const parent = a.el?.parentElement ?? (a.el as any)?.parentNode ?? null;
        const kids: any[] = Array.from(parent?.children ?? []);
        const hit = kids.find((c) => typeof c?.className === "string" && c.className.includes(TIMER_BADGE_CLASS));
        if (hit) return hit as HTMLElement;
        const ownKids: any[] = Array.from((a.el as any)?.children ?? []);
        const ownHit = ownKids.find((c) => typeof c?.className === "string" && c.className.includes(TIMER_BADGE_CLASS));
        return (ownHit as HTMLElement) ?? null;
      };
      let badge =
        findExistingBadgeInAnchor(anchor) ??
        respEl.querySelector?.<HTMLElement>(`.${TIMER_BADGE_CLASS}`) ??
        (searchRoot !== respEl ? (searchRoot as HTMLElement).querySelector?.<HTMLElement>(`.${TIMER_BADGE_CLASS}`) : null) ??
        null;
      if (badge && active && badge === active.badge) return;

      if (!badge) {
        badge = createBadge("done", durationMs);
      } else {
        badge.dataset.state = "done";
        badge.setAttribute?.("data-state", "done");
        badge.dataset.elapsedMs = String(Math.round(durationMs));
        badge.setAttribute?.("data-elapsed-ms", String(Math.round(durationMs)));
        badge.textContent = formatElapsed(durationMs, showTenths());
      }
      badge.dataset.timerSource = source;
      badge.setAttribute?.("data-timer-source", source);
      placeTimerBadge(anchor, badge);
      if (nativeAnchor) cleanupEmptyFallbackSlot(respEl, nativeAnchor.el);
    };

    const readDirectTurnStartMs = (
      el: HTMLElement | null | undefined,
      elSnap?: ReturnType<typeof readIslandElementTurnSnapshot> | null,
    ): number | undefined => {
      if (!el) return undefined;
      const s = elSnap !== undefined ? elSnap : readIslandElementTurnSnapshot(el);
      if (typeof s?.timestampMs === "number" && Number.isFinite(s.timestampMs) && s.timestampMs > 0) {
        return s.timestampMs;
      }
      if (
        typeof s?.requestTimestampMs === "number" &&
        Number.isFinite(s.requestTimestampMs) &&
        s.requestTimestampMs > 0
      ) {
        return s.requestTimestampMs;
      }
      const dsStart = Number(el.dataset?.ggppStartMs);
      const nowDs = Date.now();
      if (
        Number.isFinite(dsStart) &&
        dsStart > 100_000_000_000 &&
        dsStart <= nowDs + 5_000 &&
        nowDs - dsStart <= MAX_RUNNING_AGE_MS
      ) {
        return dsStart;
      }
      return undefined;
    };

    const readPrecedingModelFloorMs = (
      respEl: HTMLElement | null | undefined,
      allResps = gemini.qa(gemini.SEL.modelResponse),
    ): number | undefined => {
      const idx = respEl ? allResps.indexOf(respEl) : allResps.length;
      const limit = idx >= 0 ? idx : allResps.length;
      let maxPrev: number | undefined;
      for (let i = limit - 1; i >= 0; i--) {
        const prev = allResps[i];
        if (!prev || prev === respEl) continue;
        const prevSnap = readIslandElementTurnSnapshot(prev);
        const cand =
          (typeof prevSnap?.responseTimestampMs === "number" && prevSnap.responseTimestampMs > 0
            ? prevSnap.responseTimestampMs
            : undefined) ?? readDirectTurnStartMs(prev, prevSnap);
        if (cand !== undefined && (maxPrev === undefined || cand > maxPrev)) {
          maxPrev = cand;
          break;
        }
      }
      if (respEl) {
        const ownerUser = resolveLogicalModelGroup(respEl, gemini).ownerUserEl;
        const ownerDs = Number(ownerUser?.dataset?.ggppStartMs);
        if (
          Number.isFinite(ownerDs) &&
          ownerDs > 100_000_000_000 &&
          (maxPrev === undefined || ownerDs - 5_000 > maxPrev)
        ) {
          maxPrev = ownerDs - 5_000;
        }
      }
      return maxPrev;
    };

    const resolveAuthoritativeTurnStartMs = (
      respEl: HTMLElement | null | undefined,
      snap: ReturnType<typeof readIslandElementTurnSnapshot> | null | undefined,
      subIdx: number,
    ): number | undefined => {
      if (!respEl) return undefined;
      const curKey = bucketOf(gemini.route().conversationId);
      const rFloor = !isStaleBeforeLatestUser(respEl) ? restartFloorFor(curKey) : 0;
      const acceptStart = (ts: number | undefined): number | undefined =>
        typeof ts === "number" && (rFloor <= 0 || ts >= rFloor - 2_000) ? ts : undefined;
      const group = resolveLogicalModelGroup(respEl, gemini);
      const direct = acceptStart(readDirectTurnStartMs(respEl, snap));
      if (subIdx > 0) {
        if (direct === undefined) return undefined;
        // On consecutive model responses (e.g. post-subagent-update turns or multi-turn continuations),
        // accept `respEl`'s own Relay/MessageTimestamps start timestamp whenever it is distinct from
        // earlier siblings in the same group (rejecting only shared parent-turn timestamps).
        for (let i = 0; i < subIdx && i < group.groupModels.length; i++) {
          const sib = group.groupModels[i];
          if (!sib || sib === respEl) continue;
          const sibStart = readDirectTurnStartMs(sib);
          if (sibStart !== undefined && (Math.abs(direct - sibStart) <= 1_000 || direct < sibStart - 1_000)) {
            return undefined;
          }
        }
        return direct;
      }
      if (direct !== undefined) return direct;
      const ownerUserEl = group.ownerUserEl;
      if (ownerUserEl) {
        const userDirect = acceptStart(readDirectTurnStartMs(ownerUserEl));
        if (userDirect !== undefined) return userDirect;
      }
      return undefined;
    };

    function restoreCompletedBadges() {
      const now = Date.now();
      const cid = gemini.route().conversationId;
      const cKey = bucketOf(cid);
      const responses = gemini.qa(gemini.SEL.modelResponse);
      if (responses.length === 0) return;

      if (pendingCompletedByConv.has(cKey) && !gemini.isGenerating()) {
        const pendingDur = pendingCompletedByConv.get(cKey)!;
        pendingCompletedByConv.delete(cKey);
        runningByConv.delete(cKey);
        writeSessionConvStateCache();
        const lastResp = responses[responses.length - 1];
        if (lastResp && !isStaleBeforeLatestUser(lastResp) && isValidDurationMs(pendingDur)) {
          storeDurationForElement(lastResp, pendingDur, cid, { authoritative: true });
        }
      } else if (!active && !gemini.isGenerating() && runningByConv.has(cKey)) {
        const tailResp = responses[responses.length - 1];
        const tailSnap = tailResp ? readIslandElementTurnSnapshot(tailResp) : null;
        if (
          tailResp &&
          !tailSnap?.isActivelyStreaming &&
          (tailSnap?.isTerminal ||
            responseHasFinalChrome(
              tailResp,
              gemini.SEL?.responseActions ?? "message-actions",
              gemini.SEL?.error ?? ".error-message",
              gemini.SEL?.conversationTurn,
            ))
        ) {
          runningByConv.delete(cKey);
          writeSessionConvStateCache();
        }
      }

      if (!keepAfterComplete()) return;

      const groups = responses.map((r) => resolveLogicalModelGroup(r, gemini));
      const snaps = responses.map((r) => readIslandElementTurnSnapshot(r));
      const subIndices = groups.map((g) => g.subIndex);
      const turnStarts = responses.map((r, idx) => resolveAuthoritativeTurnStartMs(r, snaps[idx], subIndices[idx]));

      for (let i = 0; i < responses.length; i++) {
        const resp = responses[i];
        if (active && (resp === active.targetEl || (i === responses.length - 1 && !active.targetEl))) {
          continue;
        }
        const snap = snaps[i];
        if (cid && snap?.conversationId && !sameConversationId(snap.conversationId, cid)) continue;
        if (snap?.isActivelyStreaming) continue;

        const respSearchRoot = findAnchorSearchRoot(resp);
        const officialThinkingOnResp = findOfficialThinkingDurationAnchor(respSearchRoot);
        const unfinishedThinkingOnResp =
          findThinkingAnchor(resp) ?? (respSearchRoot !== resp ? findThinkingAnchor(respSearchRoot) : null);
        if (officialThinkingOnResp && !unfinishedThinkingOnResp?.isThinking) {
          removeBadgesOnOfficialThinkingHeaders(respSearchRoot, active?.badge ?? null);
          const postDur = lookupPostThinkingDuration(resp, cid, responses);
          if (isValidDurationMs(postDur) && postDur >= MIN_POST_THINKING_DISPLAY_MS) {
            paintCompletedBadgeOnResponse(resp, postDur, "live", {
              startAt: turnStarts[i],
              completedAt: snap?.debugCompletionTimestampMs,
              isHistorical: Boolean(snap?.isHistoricalColdLoad),
            });
          } else {
            (respSearchRoot as HTMLElement)
              .querySelectorAll?.<HTMLElement>(`.${TIMER_BADGE_CLASS}[data-state="done"]`)
              .forEach((b) => b.remove());
            cleanupEmptyFallbackSlot(resp);
          }
          continue;
        }

        const respSubIdx = subIndices[i];
        const authStart = turnStarts[i];
        let nextTurnStart: number | undefined;
        if (authStart !== undefined) {
          for (let j = i + 1; j < responses.length; j++) {
            const candNext = turnStarts[j];
            if (candNext !== undefined && candNext > authStart + 5_000) {
              nextTurnStart = candNext;
              break;
            }
          }
        }
        // Upper bound preventing future-implied durations (e.g. `23:25` + `44m 33s` = `Dec 28 00:10` > `now`!)
        const maxPhysicalDur =
          authStart !== undefined
            ? Math.min(
                now > authStart + 5_000 ? now + 5_000 - authStart : MAX_RUNNING_AGE_MS,
                nextTurnStart !== undefined ? nextTurnStart + 5_000 - authStart : MAX_RUNNING_AGE_MS,
              )
            : MAX_RUNNING_AGE_MS;

        let { durationMs, authoritative } = lookupStoredDuration(resp, cid, responses);
        let badgeSource: "live" | "fallback" = "live";

        // 1) Purge impossible future-implied durations caused by a previous turn's `startAt` leaking into this turn (`44m 33s` on `23:25`)
        if (isValidDurationMs(durationMs) && durationMs > maxPhysicalDur) {
          purgeStoredDurationForElement(resp, cid);
          durationMs = undefined;
          authoritative = false;
          const searchRoot = findAnchorSearchRoot(resp);
          for (const b of Array.from((searchRoot as HTMLElement).querySelectorAll?.<HTMLElement>(`.${TIMER_BADGE_CLASS}[data-state="done"]`) ?? [])) {
            b.remove();
          }
        }

        // 2) Self-heal previously poisoned partial single-RPC `rawServerE2eMs` (e.g. 9.6s / 2.1s on a multi-minute MCP actuation turn)
        const dsRawPre = Number(resp.dataset?.ggppDurationMs);
        if (
          snap?.isMultiStepActuationTurn &&
          typeof snap.rawServerE2eMs === "number" &&
          isValidDurationMs(durationMs) &&
          Math.abs(durationMs - snap.rawServerE2eMs) <= 50 &&
          (!authoritative || (isValidDurationMs(dsRawPre) && dsRawPre > durationMs + 15_000)) &&
          (!isValidDurationMs(snap.relayWallDurationMs) || snap.relayWallDurationMs > durationMs + 5_000)
        ) {
          purgeStoredDurationForElement(resp, cid);
          durationMs = undefined;
          authoritative = false;
        }

        // 2b) Self-heal durations previously fabricated from conversation-level `ClientConversation.timestamp`
        // (e.g. `11:21 - 13:48` / `2h 27m 29s` when an unread chat was opened hours later) or cold-load flickers on single-RPC turns.
        const isFabricatedConvTimestampDur =
          isValidDurationMs(durationMs) &&
          !isValidDurationMs(snap?.relayWallDurationMs) &&
          typeof authStart === "number" &&
          typeof snap?.conversationUpdatedTimestampMs === "number" &&
          durationMs! > 60_000 &&
          Math.abs(durationMs! - (snap.conversationUpdatedTimestampMs - authStart)) <= 50;
        const isInflatedSingleRpcDur =
          isValidDurationMs(durationMs) &&
          Boolean(snap?.hasFiberMeta) &&
          !snap?.isMultiStepActuationTurn &&
          !isValidDurationMs(snap?.relayWallDurationMs) &&
          isValidDurationMs(snap?.serverE2eMs) &&
          durationMs! > Math.max(snap!.serverE2eMs! * 4, snap!.serverE2eMs! + 60_000);
        if (isFabricatedConvTimestampDur || isInflatedSingleRpcDur) {
          purgeStoredDurationForElement(resp, cid);
          durationMs = undefined;
          authoritative = false;
          const searchRoot = findAnchorSearchRoot(resp);
          for (const b of Array.from((searchRoot as HTMLElement).querySelectorAll?.<HTMLElement>(`.${TIMER_BADGE_CLASS}[data-state="done"]`) ?? [])) {
            b.remove();
          }
        }

        // Fallback 0: authoritative Relay wall-clock duration (`(responseTimestampMicros - requestTimestampMicros) / 1000`)
        // Always takes precedence and self-heals stale/inflated persisted durations in BOTH directions.
        if (isValidDurationMs(snap?.relayWallDurationMs) && snap!.relayWallDurationMs! <= maxPhysicalDur) {
          if (!isValidDurationMs(durationMs) || Math.abs(snap!.relayWallDurationMs! - durationMs!) > 5_000) {
            durationMs = snap!.relayWallDurationMs;
            authoritative = true;
            storeDurationForElement(resp, durationMs, cid, { authoritative: true, overwrite: true });
          }
        }

        // Fallback 0b: bridge `(convKey, authStart)` across `punctualRefresh` ID swaps & `gemini:response-elsewhere` background completions
        const hasElementStampedDuration = isValidDurationMs(Number(resp.dataset?.ggppDurationMs));
        if (!isValidDurationMs(durationMs) && !hasElementStampedDuration && typeof authStart === "number") {
          const recentList = recentCompletedByConv.get(cKey);
          if (recentList) {
            const matched = recentList.find((it) => {
              if (it.subIndex !== respSubIdx || Math.abs(it.startAt - authStart) > 5_000 || it.durationMs > maxPhysicalDur) {
                return false;
              }
              if (it.sourceKeys && it.sourceKeys.length > 0) {
                const ownedByOtherConnectedTurn = responses.some((other) => {
                  if (other === resp || other.isConnected === false) return false;
                  const otherRk = resolveKeys(other, cid, responses);
                  return otherRk.allStableKeys.some((sk) => it.sourceKeys!.includes(sk));
                });
                if (ownedByOtherConnectedTurn) return false;
              } else {
                const claimedByLaterMatchingTurn = responses.slice(i + 1).some((_, offset) => {
                  const laterStart = turnStarts[i + 1 + offset];
                  return typeof laterStart === "number" && Math.abs(laterStart - it.startAt) <= 5_000;
                });
                if (claimedByLaterMatchingTurn) return false;
              }
              return true;
            });
            if (matched) {
              durationMs = matched.durationMs;
              storeDurationForElement(resp, durationMs, cid, { authoritative: true });
            }
          }
        }

        // Fallback 0c: debugInfo LM-prefix completion anchor (`Completed At: <ISO>` + final RPC `e2eMs`) for historical multi-step turns
        if (
          !isValidDurationMs(durationMs) &&
          typeof authStart === "number" &&
          typeof snap?.debugCompletionTimestampMs === "number" &&
          snap.debugCompletionTimestampMs > authStart
        ) {
          const dbgDur = snap.debugCompletionTimestampMs - authStart;
          if (isValidDurationMs(dbgDur) && dbgDur <= maxPhysicalDur) {
            durationMs = dbgDur;
            storeDurationForElement(resp, durationMs, cid, { authoritative: true });
          }
        }

        // Note: Never derive turn duration from `ClientConversation.timestamp` (`conversationUpdatedTimestampMs`),
        // which updates whenever a conversation is marked read, opened, pinned, or renamed hours later (`11:21 -> 13:48`).

        // Fallback 0e: Same-group automated continuation / subagent-wakeup boundary (e.g. `08:56` `Finished thinking >`
        // followed immediately by `09:02` with NO visible user prompt between them: `subIndices[i + 1] === respSubIdx + 1`).
        // Guarded by explicit `ownerUserEl` + non-distinct `conversationTurn` wrapper so orphan legacy model lists never merge.
        const turnSel0e = gemini.SEL?.conversationTurn ?? "";
        const wrapCur0e = turnSel0e && typeof resp.closest === "function" ? resp.closest(turnSel0e) : null;
        const wrapNext0e =
          turnSel0e && i + 1 < responses.length && typeof responses[i + 1]?.closest === "function"
            ? responses[i + 1].closest(turnSel0e)
            : null;
        const hasSameGroupAnchor0e =
          groups[i]?.ownerUserEl !== null &&
          groups[i + 1]?.ownerUserEl === groups[i]?.ownerUserEl &&
          (!wrapCur0e || !wrapNext0e || wrapCur0e === wrapNext0e);
        if (
          !isValidDurationMs(durationMs) &&
          i + 1 < responses.length &&
          hasSameGroupAnchor0e &&
          subIndices[i + 1] === respSubIdx + 1 &&
          typeof authStart === "number" &&
          typeof turnStarts[i + 1] === "number" &&
          turnStarts[i + 1]! > authStart + 500
        ) {
          const contDur = turnStarts[i + 1]! - authStart;
          if (isValidDurationMs(contDur) && contDur <= maxPhysicalDur) {
            durationMs = contDur;
            storeDurationForElement(resp, durationMs, cid, { authoritative: true });
          }
        }

        // Fallback 1: validated dataset.ggppDurationMs from MessageTimestamps (`endT - startT`, e.g. `22:51 - 23:37` = 46m vs `2.1s`)
        const dsRaw = Number(resp.dataset?.ggppDurationMs);
        const dsIsPoisonedPartialE2e =
          Boolean(snap?.isMultiStepActuationTurn) &&
          typeof snap?.rawServerE2eMs === "number" &&
          Math.abs(dsRaw - snap.rawServerE2eMs) <= 50 &&
          (!isValidDurationMs(snap?.relayWallDurationMs) || snap!.relayWallDurationMs! > dsRaw + 5_000);
        if (isValidDurationMs(dsRaw) && !dsIsPoisonedPartialE2e && dsRaw <= maxPhysicalDur) {
          const lateResetUnderCount =
            typeof authStart === "number" &&
            isValidDurationMs(durationMs) &&
            (!authoritative || durationMs < 30_000 || Boolean(snap?.isMultiStepActuationTurn)) &&
            dsRaw > durationMs + 15_000;
          if (!isValidDurationMs(durationMs) || lateResetUnderCount) {
            durationMs = dsRaw;
            storeDurationForElement(resp, dsRaw, cid, { authoritative: lateResetUnderCount });
          } else if (
            !authoritative &&
            dsRaw <= durationMs * 2 &&
            Math.abs(dsRaw - durationMs) <= 5_000
          ) {
            durationMs = dsRaw;
            storeDurationForElement(resp, dsRaw, cid, { authoritative: false });
          }
        }

        // Fallback 2: server-reported e2eMs (only exposed by `islandTurnSource` on genuine single-RPC turns or Relay wall-clock spans)
        if (
          !isValidDurationMs(durationMs) &&
          isValidDurationMs(snap?.serverE2eMs) &&
          snap!.serverE2eMs! <= maxPhysicalDur
        ) {
          durationMs = snap!.serverE2eMs;
          badgeSource = isValidDurationMs(snap?.relayWallDurationMs) ? "live" : "fallback";
          storeDurationForElement(resp, durationMs, cid, { authoritative: false });
        }

        // Fallback 2b: non-persisted last-resort `rawServerE2eMs` on a settled orphan multi-step turn (`Finished thinking >`)
        // when zero wall-clock or stored duration exists (upgrades automatically if MessageTimestamps supplies `ggppDurationMs`)
        if (
          !isValidDurationMs(durationMs) &&
          Boolean(snap?.isTerminal) &&
          (i < responses.length - 1 || !gemini.isGenerating()) &&
          isValidDurationMs(snap?.rawServerE2eMs) &&
          snap!.rawServerE2eMs! <= maxPhysicalDur
        ) {
          durationMs = snap!.rawServerE2eMs;
          badgeSource = "fallback";
        }

        if (isValidDurationMs(durationMs)) {
          paintCompletedBadgeOnResponse(resp, durationMs, badgeSource, {
            startAt: authStart,
            completedAt: snap?.debugCompletionTimestampMs,
            isHistorical: Boolean(snap?.isHistoricalColdLoad) || badgeSource === "fallback",
          });
        } else {
          const searchRoot = findAnchorSearchRoot(resp);
          for (const b of Array.from((searchRoot as HTMLElement).querySelectorAll?.<HTMLElement>(`.${TIMER_BADGE_CLASS}[data-state="done"]`) ?? [])) {
            const bDur = Number(b.dataset?.elapsedMs);
            if (
              (Number.isFinite(bDur) && bDur > maxPhysicalDur) ||
              (snap?.isMultiStepActuationTurn && typeof snap.rawServerE2eMs === "number" && Number.isFinite(bDur) && Math.abs(bDur - snap.rawServerE2eMs) <= 50)
            ) {
              b.remove();
            }
          }
        }
      }
    }

    const hasDoneBadgeOnResponse = (el: HTMLElement): boolean => {
      if (elDurations.has(el)) return true;
      const q = el.querySelector?.<HTMLElement>(`.${TIMER_BADGE_CLASS}`);
      if (q && (q.dataset?.state === "done" || q.getAttribute?.("data-state") === "done")) return true;
      const a = findThinkingAnchor(el);
      const kids: any[] = Array.from((a?.el?.parentElement ?? (a?.el as any)?.parentNode)?.children ?? []);
      return kids.some((c) => typeof c?.className === "string" && c.className.includes(TIMER_BADGE_CLASS) && (c.dataset?.state === "done" || c.getAttribute?.("data-state") === "done"));
    };

    const isAncientStampedTurn = (el: HTMLElement | null | undefined, now: number): boolean => {
      if (!el) return false;
      const rawDs = Number(el.dataset?.ggppStartMs);
      return (
        Number.isFinite(rawDs) &&
        rawDs > 100_000_000_000 &&
        rawDs <= now + 5_000 &&
        now - rawDs > MAX_RUNNING_AGE_MS
      );
    };

    const isSettledHistoricalResponse = (
      el: HTMLElement | null | undefined,
      convSendAt: number,
      now: number,
      cKey: string,
    ): boolean => {
      if (!el || isStaleBeforeLatestUser(el)) return false;
      const snap = readIslandElementTurnSnapshot(el);
      if (snap?.isActivelyStreaming) return false;
      const rFloor = restartFloorFor(cKey);
      if (
        (convSendAt > 0 && now - convSendAt <= 15_000) ||
        (rFloor > 0 && now - rFloor <= 15_000)
      ) {
        return false;
      }
      if (isAncientStampedTurn(el, now)) return true;
      if (snap?.isTerminal === false) return false;
      const hasFinal = responseHasFinalChrome(
        el,
        gemini.SEL?.responseActions ?? "message-actions",
        gemini.SEL?.error ?? ".error-message",
        gemini.SEL?.conversationTurn,
      );
      if (!hasFinal) return false;
      const searchRoot = findAnchorSearchRoot(el);
      if (hasSettledFinishedThinkingHeader(searchRoot) || findOfficialThinkingDurationAnchor(searchRoot)) {
        return true;
      }
      const anchor =
        findThinkingAnchor(el) ?? (searchRoot !== el ? findThinkingAnchor(searchRoot) : null);
      return !anchor?.isThinking;
    };

    const pickLiveTargetResponse = (responses: HTMLElement[], allowCompletedResume = false): HTMLElement | null => {
      const cid = gemini.route().conversationId;
      const cKey = bucketOf(cid);
      const now = Date.now();
      for (let i = responses.length - 1; i >= 0; i--) {
        if (isStaleBeforeLatestUser(responses[i])) continue;
        const snap = readIslandElementTurnSnapshot(responses[i]);
        if (cid && snap?.conversationId && !sameConversationId(snap.conversationId, cid)) continue;
        if (snap?.isActivelyStreaming) return responses[i];
      }
      const tail = responses[responses.length - 1] ?? null;
      if (!tail) return null;
      const tailSnap = readIslandElementTurnSnapshot(tail);
      if (cid && tailSnap?.conversationId && !sameConversationId(tailSnap.conversationId, cid)) return null;
      if (isStaleBeforeLatestUser(tail)) return null;
      if (!allowCompletedResume && tailSnap?.isTerminal === true && !tailSnap?.isActivelyStreaming) return null;
      if (!allowCompletedResume && isSettledHistoricalResponse(tail, sendAtFor(cKey), now, cKey)) return null;
      if (!allowCompletedResume && sendAtFor(cKey) > 0 && hasDoneBadgeOnResponse(tail)) return null;
      return tail;
    };

    const syncThinkingAnchorObserver = (anchorEl: HTMLElement | null) => {
      if (!active || active.postThinking || !anchorEl || typeof MutationObserver !== "function") {
        disconnectThinkingAnchorObserver();
        return;
      }
      if (thinkingAnchorMo && thinkingAnchorMoTarget === anchorEl) return;
      disconnectThinkingAnchorObserver();
      try {
        if (typeof (anchorEl as any).nodeType !== "number") return;
        const obs = new MutationObserver(() => {
          if (!active || active.postThinking) return;
          if (
            hasOfficialThinkingDuration(anchorEl) ||
            Boolean(active.targetEl && findOfficialThinkingDurationAnchor(findAnchorSearchRoot(active.targetEl)))
          ) {
            tick();
          }
        });
        obs.observe(anchorEl, { characterData: true, childList: true, subtree: true });
        thinkingAnchorMo = obs;
        thinkingAnchorMoTarget = anchorEl;
      } catch {
        disconnectThinkingAnchorObserver();
      }
    };

    const startInterval = () => {
      if (!active || document.hidden || active.intervalId !== null) return;
      const elapsed = Date.now() - active.startAt;
      const stepMs = showTenths() && elapsed < 60_000 ? 100 : 1000;
      active.intervalId = setInterval(tick, stepMs);
    };

    function tick() {
      if (!active) return;
      if (document.hidden) {
        clearTimerInterval(active);
        return;
      }
      const now = Date.now();
      let elapsed = Math.max(0, now - active.startAt);
      if (elapsed > MAX_RUNNING_AGE_MS) {
        clearTimerInterval(active);
        active.badge.remove();
        runningByConv.delete(active.convKey);
        writeSessionConvStateCache();
        active = null;
        return;
      }

      const responses = gemini.qa(gemini.SEL.modelResponse);
      const candidateTarget = pickLiveTargetResponse(responses);

      // Forked client MCP continuation (`reconcileStreamedTurnRecord` `isForkedContinuation`) or React key
      // promotion unmounts `el_1` (`!active.targetEl.isConnected`) and mounts `el_2` in its place for the SAME
      // logical turn: transfer `active.targetEl` seamlessly onto `candidateTarget` while preserving `active.startAt`!
      if (active.targetEl && !active.targetEl.isConnected) {
        active.anchor = null;
        active.anchoredToThinking = false;
        active.lastRehomeAt = 0;
        active.targetEl = candidateTarget ?? null;
        if (candidateTarget) {
          const prevFloorUnmount = readPrecedingModelFloorMs(candidateTarget, responses);
          const candSnapUnmount = readIslandElementTurnSnapshot(candidateTarget);
          if (
            !active.postThinking &&
            ((prevFloorUnmount !== undefined && active.startAt <= prevFloorUnmount + 1_000) ||
              (typeof candSnapUnmount?.timestampMs === "number" && candSnapUnmount.timestampMs - active.startAt > 15_000))
          ) {
            const floorMs = Math.max(prevFloorUnmount ?? 0, active.postThinkingFloorMs);
            const resetStart =
              typeof candSnapUnmount?.timestampMs === "number" &&
              candSnapUnmount.timestampMs >= floorMs - 1_000 &&
              now >= candSnapUnmount.timestampMs - 5_000 &&
              now - candSnapUnmount.timestampMs <= MAX_RUNNING_AGE_MS
                ? candSnapUnmount.timestampMs
                : now;
            active.startAt = resetStart;
            active.turnStartAt = resetStart;
            runningByConv.set(active.convKey, resetStart);
            writeSessionConvStateCache();
          }
        }
      }

      // Steer / follow-up user query landed below `active.targetEl` before the new `<model-response>` mounted (`candidateTarget === null`):
      // if `active.targetEl` displays official thinking duration (`Thought for 1820s >`) or settled, stop counting on `active.targetEl`
      // immediately and pivot to subsequent timing if generation continues!
      if (active.targetEl && active.targetEl.isConnected && !candidateTarget && isStaleBeforeLatestUser(active.targetEl)) {
        const staleTarget = active.targetEl;
        const staleSearchRoot = findAnchorSearchRoot(staleTarget);
        const staleOfficial = findOfficialThinkingDurationAnchor(staleSearchRoot);
        const staleSnap = readIslandElementTurnSnapshot(staleTarget);
        const staleHasFinalChrome = responseHasFinalChrome(
          staleTarget,
          gemini.SEL?.responseActions ?? "message-actions",
          gemini.SEL?.error ?? ".error-message",
          gemini.SEL?.conversationTurn,
        );
        const staleFinishedThinking = hasSettledFinishedThinkingHeader(staleSearchRoot);
        const nextLiveSteerAnchor = findOptimisticSteeringAnchor();
        if (
          staleOfficial ||
          staleSnap?.isTerminal === true ||
          staleHasFinalChrome ||
          staleFinishedThinking ||
          Boolean(nextLiveSteerAnchor)
        ) {
          const cidNow = gemini.route().conversationId;
          const steerAnchor = nextLiveSteerAnchor ?? findOptimisticSteeringAnchor();
          const needNextTimer = Boolean(steerAnchor || gemini.isGenerating());
          if (staleOfficial) {
            disconnectThinkingAnchorObserver();
            active.badge.remove();
            removeBadgesOnOfficialThinkingHeaders(staleSearchRoot);
            const baseTurnDur = Math.max(100, now - (active.turnStartAt || active.startAt));
            storeDurationForElement(staleTarget, baseTurnDur, cidNow, { authoritative: true });
            if (active.postThinking) {
              const postElapsed = Math.max(0, now - active.startAt);
              if (postElapsed >= MIN_POST_THINKING_DISPLAY_MS) {
                storePostThinkingDurationForElement(staleTarget, postElapsed, cidNow);
                if (keepAfterComplete()) paintCompletedBadgeOnResponse(staleTarget, postElapsed, "live");
              } else {
                cleanupEmptyFallbackSlot(staleTarget);
              }
            } else {
              cleanupEmptyFallbackSlot(staleTarget);
            }
          } else {
            const staleSubIdx = resolveLogicalModelGroup(staleTarget, gemini).subIndex;
            const staleAuthStart = resolveAuthoritativeTurnStartMs(staleTarget, staleSnap, staleSubIdx);
            const storedStale = lookupStoredDuration(staleTarget, cidNow, responses);
            const dsStale = Number(staleTarget.dataset?.ggppDurationMs);
            let verifiedStaleDur: number | undefined;
            if (isValidDurationMs(staleSnap?.relayWallDurationMs)) {
              verifiedStaleDur = staleSnap!.relayWallDurationMs;
            } else if (
              typeof staleAuthStart === "number" &&
              typeof staleSnap?.debugCompletionTimestampMs === "number" &&
              staleSnap.debugCompletionTimestampMs > staleAuthStart &&
              isValidDurationMs(staleSnap.debugCompletionTimestampMs - staleAuthStart)
            ) {
              verifiedStaleDur = staleSnap.debugCompletionTimestampMs - staleAuthStart;
            } else if (isValidDurationMs(storedStale.durationMs)) {
              verifiedStaleDur = storedStale.durationMs;
            } else if (
              isValidDurationMs(dsStale) &&
              !(
                Boolean(staleSnap?.isMultiStepActuationTurn) &&
                typeof staleSnap?.rawServerE2eMs === "number" &&
                Math.abs(dsStale - staleSnap.rawServerE2eMs) <= 50
              )
            ) {
              verifiedStaleDur = dsStale;
            } else if (
              staleSnap?.isTerminal === true &&
              isValidDurationMs(staleSnap?.serverE2eMs) &&
              now - active.startAt > staleSnap.serverE2eMs! + 15_000
            ) {
              verifiedStaleDur = staleSnap.serverE2eMs;
            }
            const prevDur = verifiedStaleDur ?? Math.max(100, now - active.startAt);
            finalizeActiveTimer({
              durationMs: prevDur,
              preferProvidedDuration: verifiedStaleDur !== undefined,
              targetOverride: staleTarget,
              authoritative: true,
            });
            if (needNextTimer) {
              postThinkingFloorByConv.set(bucketOf(cidNow), now);
              startTimer({ startedAt: now, targetEl: null });
            }
            return;
          }
          postThinkingFloorByConv.set(active.convKey, now);
          if (!needNextTimer) {
            clearTimerInterval(active);
            runningByConv.delete(active.convKey);
            writeSessionConvStateCache();
            active = null;
            return;
          }
          active.targetEl = null;
          active.startAt = now;
          active.turnStartAt = now;
          active.postThinking = false;
          active.postThinkingFloorMs = now;
          active.badge = createBadge("running", 0);
          active.anchor = null;
          active.anchoredToThinking = false;
          active.lastRehomeAt = 0;
          runningByConv.set(active.convKey, now);
          writeSessionConvStateCache();
          clearTimerInterval(active);
          startInterval();
        }
      }

      // Multi-response subagent handoff: if a NEW model-response mounted after active.targetEl while active.targetEl stays connected,
      // finalize the previous model-response at its own elapsed time and start fresh on the new one!
      if (
        active.targetEl &&
        candidateTarget &&
        candidateTarget !== active.targetEl &&
        active.targetEl.isConnected
      ) {
        const prevTarget = active.targetEl;
        const prevDur = Math.max(100, now - active.startAt);
        finalizeActiveTimer({
          durationMs: prevDur,
          targetOverride: prevTarget,
          authoritative: true,
        });
        const nextSnap = readIslandElementTurnSnapshot(candidateTarget);
        const convFloor = postThinkingFloorByConv.get(bucketOf(gemini.route().conversationId)) ?? 0;
        const nextStart =
          nextSnap?.timestampMs &&
          nextSnap.timestampMs >= convFloor - 1_000 &&
          now >= nextSnap.timestampMs - 2_000 &&
          now - nextSnap.timestampMs <= 120_000
            ? nextSnap.timestampMs
            : now;
        startTimer({ startedAt: nextStart, targetEl: candidateTarget });
        return;
      }

      if (candidateTarget && !active.targetEl) {
        active.targetEl = candidateTarget;
        active.anchor = null;
        active.anchoredToThinking = false;
        active.lastRehomeAt = 0;
      }

      // Re-anchor / mount badge onto the active response's thinking header (or post-thinking subsequent slot once official duration appears)
      const hostResp = active.targetEl;
      if (hostResp) {
        const searchRoot = findAnchorSearchRoot(hostResp);
        const hostSnapEarly = readIslandElementTurnSnapshot(hostResp);
        const hostHasFinalChrome = responseHasFinalChrome(
          hostResp,
          gemini.SEL?.responseActions ?? "message-actions",
          gemini.SEL?.error ?? ".error-message",
          gemini.SEL?.conversationTurn,
        );
        const hostHasRunningSubagents = hasRunningSubagents(
          searchRoot,
          gemini.SEL?.modelResponse ?? "model-response",
          {
            turnSel: gemini.SEL?.conversationTurn,
            userSel: gemini.SEL?.userQuery,
            hasPromptContent: gemini.hasUserPromptContent,
          },
        );
        if (
          !active.postThinking &&
          !hostHasRunningSubagents &&
          hostHasFinalChrome &&
          (hasSettledFinishedThinkingHeader(searchRoot) || Boolean(findOfficialThinkingDurationAnchor(searchRoot)))
        ) {
          const cidNow = gemini.route().conversationId;
          const nextSteer = findOptimisticSteeringAnchor();
          const existingStored = lookupStoredDuration(hostResp, cidNow, responses);
          if (isValidDurationMs(existingStored.durationMs) && existingStored.authoritative) {
            clearTimerInterval(active);
            active.badge.remove();
            cleanupEmptyFallbackSlot(hostResp);
            runningByConv.delete(active.convKey);
            writeSessionConvStateCache();
            active = null;
            restoreCompletedBadges();
          } else {
            finalizeActiveTimer({
              targetOverride: hostResp,
              authoritative: true,
            });
          }
          if (nextSteer) {
            postThinkingFloorByConv.set(bucketOf(cidNow), now);
            startTimer({ startedAt: now, targetEl: null });
          }
          return;
        }
        if (
          !active.postThinking &&
          isSettledHistoricalResponse(hostResp, sendAtFor(active.convKey), now, active.convKey) &&
          (isAncientStampedTurn(hostResp, now) || !gemini.isGenerating())
        ) {
          clearTimerInterval(active);
          active.badge.remove();
          cleanupEmptyFallbackSlot(hostResp);
          runningByConv.delete(active.convKey);
          writeSessionConvStateCache();
          active = null;
          restoreCompletedBadges();
          return;
        }
        const officialOnHost = findOfficialThinkingDurationAnchor(searchRoot);
        const unfinishedThinkingOnHost =
          findThinkingAnchor(hostResp) ?? (searchRoot !== hostResp ? findThinkingAnchor(searchRoot) : null);
        const activeAnchorTurnedOfficial = Boolean(
          active.anchor?.isThinking && hasOfficialThinkingDuration(active.anchor.el),
        );

        // Immediately stop the GG++ thinking timer as soon as Gemini's official thinking duration (`Thought for Xs` / `思考了 X 秒`) appears,
        // and start a fresh subsequent timer from 0.0s ONLY if generation/streaming is still ongoing!
        if (
          (!active.postThinking && officialOnHost && !unfinishedThinkingOnHost?.isThinking) ||
          (activeAnchorTurnedOfficial && !unfinishedThinkingOnHost?.isThinking)
        ) {
          const cidNow = gemini.route().conversationId;
          const origTurnStart = active.turnStartAt || active.startAt;
          disconnectThinkingAnchorObserver();
          active.badge.remove();
          removeBadgesOnOfficialThinkingHeaders(searchRoot);
          postThinkingFloorByConv.set(active.convKey, now);

          const hostSnapNow = readIslandElementTurnSnapshot(hostResp);
          const needSubsequentTimer =
            !hostSnapNow?.isTerminal &&
            (Boolean(hostSnapNow?.isActivelyStreaming) || gemini.isGenerating());

          if (!needSubsequentTimer) {
            const totalElapsed = Math.max(100, now - origTurnStart);
            storeDurationForElement(hostResp, totalElapsed, cidNow, { authoritative: true });
            cleanupEmptyFallbackSlot(hostResp);
            clearTimerInterval(active);
            runningByConv.delete(active.convKey);
            writeSessionConvStateCache();
            active = null;
            return;
          }

          active.turnStartAt = origTurnStart;
          active.startAt = now;
          active.postThinking = true;
          active.postThinkingFloorMs = now;
          active.badge = createBadge("running", 0);
          active.anchor = null;
          active.anchoredToThinking = false;
          active.lastRehomeAt = 0;
          runningByConv.set(active.convKey, now);
          writeSessionConvStateCache();
          clearTimerInterval(active);
          startInterval();
        } else if (officialOnHost) {
          removeBadgesOnOfficialThinkingHeaders(searchRoot, active.badge);
        } else if (active.postThinking && unfinishedThinkingOnHost?.isThinking && !officialOnHost) {
          // Multi-step MCP / agentic turns can briefly display an official thinking header between tool
          // rounds and then re-enter active `Thinking it through... >` on the SAME `<model-response>`
          // without any visible `Thought for Xs` header. Unlatch `postThinking` and restore `turnStartAt`
          // so the running timer never drifts behind the message timestamp (`00:17` vs `10m 0s` at `00:33`).
          const restoredTurnStart =
            active.turnStartAt > 0 &&
            active.turnStartAt <= now + 5_000 &&
            now - active.turnStartAt <= MAX_RUNNING_AGE_MS
              ? active.turnStartAt
              : active.startAt;
          active.postThinking = false;
          active.postThinkingFloorMs = 0;
          postThinkingFloorByConv.delete(active.convKey);
          active.startAt = restoredTurnStart;
          runningByConv.set(active.convKey, restoredTurnStart);
          writeSessionConvStateCache();
          clearTimerInterval(active);
          startInterval();
        }

        // Keep `active.startAt` bidirectionally locked to the authoritative turn start timestamp (`now - startAt`):
        // pulls back post-reload / late resets (`1m 15s` -> `08:35` = `20m`) AND pulls forward stale prior-turn leaks (`22:46` -> `23:25`)!
        // Guarded by `!active.postThinking` and `postThinkingFloorMs` so a subsequent post-thinking timer never snaps back to the thinking start!
        const hostSubIdx = resolveLogicalModelGroup(hostResp, gemini).subIndex;
        const hostSnap = readIslandElementTurnSnapshot(hostResp);
        const authStart = resolveAuthoritativeTurnStartMs(hostResp, hostSnap, hostSubIdx);
        const hostIsCurrentTurn = !isStaleBeforeLatestUser(hostResp);
        const convSendAt = sendAtFor(active.convKey);
        const rFloorTick = restartFloorFor(active.convKey);
        const hasFreshConvSend = convSendAt > 0 && now - convSendAt <= 120_000;
        const prevFloorTick = readPrecedingModelFloorMs(hostResp, responses);
        if (
          !active.postThinking &&
          hostIsCurrentTurn &&
          typeof authStart === "number" &&
          (hostIsCurrentTurn || convSendAt <= 0 || authStart >= convSendAt - 5_000) &&
          (rFloorTick <= 0 || authStart >= rFloorTick - 2_000) &&
          (active.postThinkingFloorMs <= 0 || authStart >= active.postThinkingFloorMs - 1_000) &&
          now >= authStart - 5_000 &&
          now - authStart <= MAX_RUNNING_AGE_MS &&
          (prevFloorTick === undefined || authStart > prevFloorTick + 1_000) &&
          (!hasFreshConvSend || authStart >= convSendAt - 30_000) &&
          Math.abs(active.startAt - authStart) > 2_000
        ) {
          active.startAt = authStart;
          active.turnStartAt = authStart;
          runningByConv.set(active.convKey, authStart);
          writeSessionConvStateCache();
        }

        const needLookup =
          !active.anchor ||
          !active.anchoredToThinking ||
          !isTimerBadgeCorrectlyPlaced(active.badge, active.anchor) ||
          now - active.lastRehomeAt >= REHOME_THROTTLE_MS;
        if (needLookup) {
          active.lastRehomeAt = now;
          ensureTimestampSyncedBeforePlace(hostResp, {
            startAt: active.startAt,
            durationMs: Math.max(0, now - active.startAt),
            source: "live-running",
            isHistorical: false,
          });
          const nativeAnchor =
            findThinkingAnchor(hostResp) ??
            (searchRoot !== hostResp ? findThinkingAnchor(searchRoot) : null);
          const nextAnchor = nativeAnchor ?? ensureFallbackTimerAnchor(hostResp, true);
          if (nextAnchor) {
            // Remove any duplicate done pill inside the same active host before placing running pill
            hostResp.querySelectorAll?.<HTMLElement>(`.${TIMER_BADGE_CLASS}`).forEach((b) => {
              if (b !== active!.badge) b.remove();
            });
            placeTimerBadge(nextAnchor, active.badge);
            if (nativeAnchor) cleanupEmptyFallbackSlot(hostResp, nativeAnchor.el);
            active.anchor = nextAnchor;
            active.anchoredToThinking = nextAnchor.isThinking;
          }
        }
        syncThinkingAnchorObserver(!active.postThinking && active.anchor?.isThinking ? active.anchor.el : null);
      } else {
        disconnectThinkingAnchorObserver();
        const steerAnchor = findOptimisticSteeringAnchor();
        if (steerAnchor && !isTimerBadgeCorrectlyPlaced(active.badge, steerAnchor)) {
          placeTimerBadge(steerAnchor, active.badge);
          active.anchor = steerAnchor;
          active.anchoredToThinking = true;
        }
      }

      elapsed = Math.max(0, now - active.startAt);
      active.badge.dataset.state = "running";
      active.badge.setAttribute?.("data-state", "running");
      active.badge.dataset.elapsedMs = String(Math.round(elapsed));
      active.badge.textContent = formatElapsed(elapsed, showTenths());

      // Switch from 100ms tenths interval to 1000ms once crossing 60s
      if (active.intervalId !== null && showTenths() && elapsed >= 60_000) {
        clearTimerInterval(active);
        startInterval();
      }
    }

    function startTimer(opts?: {
      startedAt?: number;
      resumed?: boolean;
      targetEl?: HTMLElement | null;
      conversationId?: string | null;
    }) {
      clearTimeout(generatingStopDebounce);
      generatingStopDebounce = undefined;
      clearEndSettleRetry();

      const now = Date.now();
      const cid = opts?.conversationId !== undefined ? opts.conversationId : gemini.route().conversationId;
      const cKey = bucketOf(cid);
      const convSendAt = sendAtFor(cKey);
      const responses = gemini.qa(gemini.SEL.modelResponse);
      const lastFinPre = lastFinishedByConv.get(cKey);
      const allowResumePre = Boolean(opts?.resumed === true || (lastFinPre && convSendAt < lastFinPre.finishedAt));
      const connectedOptTarget =
        opts?.targetEl &&
        opts.targetEl.isConnected !== false &&
        !isStaleBeforeLatestUser(opts.targetEl) &&
        (allowResumePre || !isSettledHistoricalResponse(opts.targetEl, convSendAt, now, cKey))
          ? opts.targetEl
          : null;
      const targetEl = connectedOptTarget ?? pickLiveTargetResponse(responses, allowResumePre);
      const rawTail = responses.length > 0 ? responses[responses.length - 1] : null;
      if (
        !targetEl &&
        rawTail &&
        !allowResumePre &&
        !isStaleBeforeLatestUser(rawTail)
      ) {
        const rawTailSnap = readIslandElementTurnSnapshot(rawTail);
        if (
          (rawTailSnap?.isTerminal === true &&
            !rawTailSnap?.isActivelyStreaming &&
            !(convSendAt > 0 && now - convSendAt <= 15_000)) ||
          isSettledHistoricalResponse(rawTail, convSendAt, now, cKey)
        ) {
          if (runningByConv.has(cKey)) {
            runningByConv.delete(cKey);
            writeSessionConvStateCache();
          }
          return;
        }
      }
      const snap = targetEl ? readIslandElementTurnSnapshot(targetEl) : null;
      const targetSearchRootForStart = targetEl ? findAnchorSearchRoot(targetEl) : null;
      const targetOfficialForStart = targetSearchRootForStart
        ? findOfficialThinkingDurationAnchor(targetSearchRootForStart)
        : null;
      const targetUnfinishedForStart = targetEl
        ? (findThinkingAnchor(targetEl) ??
            (targetSearchRootForStart && targetSearchRootForStart !== targetEl
              ? findThinkingAnchor(targetSearchRootForStart)
              : null))
        : null;
      const targetHasOfficialThinkingOnly = Boolean(
        targetOfficialForStart && !targetUnfinishedForStart?.isThinking,
      );
      if (targetHasOfficialThinkingOnly && targetSearchRootForStart) {
        removeBadgesOnOfficialThinkingHeaders(targetSearchRootForStart, active?.badge ?? null);
        if (snap?.isTerminal === true || (!snap?.isActivelyStreaming && !gemini.isGenerating())) {
          return;
        }
      }
      if (
        snap?.isHistoricalColdLoad === true &&
        !runningByConv.has(cKey) &&
        !(convSendAt > 0 && now - convSendAt <= 15_000)
      ) {
        return;
      }
      const targetSubIdx = targetEl ? resolveLogicalModelGroup(targetEl, gemini).subIndex : 0;
      const rawAuthTurnStart = resolveAuthoritativeTurnStartMs(targetEl, snap, targetSubIdx);
      const targetIsCurrentTurn = Boolean(targetEl && !isStaleBeforeLatestUser(targetEl));
      const prevModelFloor = readPrecedingModelFloorMs(targetEl, responses);
      const hasFreshSendForStart = convSendAt > 0 && now - convSendAt <= 120_000;
      const convPostFloor = postThinkingFloorByConv.get(cKey) ?? 0;
      const convRestartFloor = restartFloorFor(cKey);

      // Validate candidate start timestamp against fresh per-conversation sends, preceding-turn floor, max age, and authoritative turn start
      const isValidLiveStart = (ts: number | undefined): ts is number => {
        if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) return false;
        if (ts > now + 5_000 || now - ts > MAX_RUNNING_AGE_MS) return false;
        if (prevModelFloor !== undefined && ts <= prevModelFloor + 1_000) return false;
        if (convPostFloor > 0 && ts < convPostFloor - 1_000) return false;
        if (convRestartFloor > 0 && ts < convRestartFloor - 2_000) return false;
        if (
          targetHasOfficialThinkingOnly &&
          typeof rawAuthTurnStart === "number" &&
          Math.abs(ts - rawAuthTurnStart) <= 2_000 &&
          now - rawAuthTurnStart > 2_000
        ) {
          return false;
        }
        if (hasFreshSendForStart && ts < convSendAt - 30_000) return false;
        const isCurrentAuthTurnStart =
          !targetHasOfficialThinkingOnly &&
          targetIsCurrentTurn &&
          typeof rawAuthTurnStart === "number" &&
          Math.abs(ts - rawAuthTurnStart) <= 1_000;
        if (!isCurrentAuthTurnStart && convSendAt > 0 && ts < convSendAt - 2_000) return false;
        if (
          !targetHasOfficialThinkingOnly &&
          typeof rawAuthTurnStart === "number" &&
          (prevModelFloor === undefined || rawAuthTurnStart > prevModelFloor + 1_000) &&
          rawAuthTurnStart - ts > 15_000
        ) {
          return false;
        }
        return true;
      };

      const authoritativeFiberStart = isValidLiveStart(rawAuthTurnStart) ? rawAuthTurnStart : undefined;

      let resolvedStart: number | undefined;

      // 1. Check same-turn resume on the SAME response element
      const lastFin = lastFinishedByConv.get(cKey);
      const userCount = countVisibleUsers();
      const targetHasFinalChrome = Boolean(
        targetEl &&
          responseHasFinalChrome(
            targetEl,
            gemini.SEL?.responseActions ?? "message-actions",
            gemini.SEL?.error ?? ".error-message",
            gemini.SEL?.conversationTurn,
          ),
      );
      const maxResumeGapMs = targetEl && !targetHasFinalChrome && snap?.isTerminal !== true ? MAX_RUNNING_AGE_MS : 600_000;
      const canResumeLastFin = Boolean(
        lastFin &&
          isValidLiveStart(lastFin.startAt) &&
          now - lastFin.finishedAt <= maxResumeGapMs &&
          (opts?.resumed === true ||
            (convSendAt < lastFin.finishedAt &&
              userCount <= lastFin.userCount &&
              targetEl &&
              (lastFin.respEl === targetEl || !lastFin.respEl?.isConnected))),
      );

      if (canResumeLastFin && lastFin) {
        resolvedStart = isValidLiveStart(opts?.startedAt) ? Math.min(opts!.startedAt!, lastFin.startAt) : lastFin.startAt;
        if (authoritativeFiberStart !== undefined && authoritativeFiberStart < resolvedStart) {
          resolvedStart = authoritativeFiberStart;
        }
        if (targetEl) purgeStoredDurationForElement(targetEl, cid);
        lastFinishedByConv.delete(cKey);
      } else if (authoritativeFiberStart !== undefined) {
        // On `subIndex === 0` turns (including forked MCP continuations, chat switches, and reloads),
        // never let a late `Date.now()` `opts.startedAt` override the turn's true start timestamp (`22:43`)!
        resolvedStart =
          isValidLiveStart(opts?.startedAt) && opts!.startedAt! <= authoritativeFiberStart + 2_000
            ? opts!.startedAt!
            : authoritativeFiberStart;
      } else if (isValidLiveStart(opts?.startedAt)) {
        resolvedStart = opts!.startedAt;
      } else {
        const savedRun = runningByConv.get(cKey);
        if (isValidLiveStart(savedRun)) {
          resolvedStart = savedRun;
        } else {
          if (savedRun !== undefined) {
            runningByConv.delete(cKey);
            writeSessionConvStateCache();
          }
          if (isValidLiveStart(rawAuthTurnStart)) {
            resolvedStart = rawAuthTurnStart;
          } else if (convSendAt > 0 && now - convSendAt <= 4_000) {
            resolvedStart = convSendAt;
          } else {
            resolvedStart = now;
          }
        }
      }

      // If `active.targetEl` was unmounted by a forked MCP continuation or React key replacement, adopt `targetEl` seamlessly
      if (active && active.convKey === cKey && active.targetEl && !active.targetEl.isConnected) {
        active.targetEl = targetEl ?? null;
        active.anchor = null;
        active.anchoredToThinking = false;
        active.lastRehomeAt = 0;
      }

      // If already running on the same conversation & same target element, keep/adjust bidirectionally
      if (active && active.convKey === cKey && (!targetEl || !active.targetEl || active.targetEl === targetEl)) {
        const purgeTarget = targetEl ?? active.targetEl;
        if (opts?.resumed === true && purgeTarget) {
          purgeStoredDurationForElement(purgeTarget, cid);
        }
        if (
          !active.postThinking &&
          isValidLiveStart(resolvedStart) &&
          (active.postThinkingFloorMs <= 0 || resolvedStart >= active.postThinkingFloorMs - 1_000) &&
          (resolvedStart < active.startAt ||
            (authoritativeFiberStart !== undefined && authoritativeFiberStart - active.startAt > 15_000))
        ) {
          active.startAt = resolvedStart;
          active.turnStartAt = resolvedStart;
          runningByConv.set(cKey, resolvedStart);
          writeSessionConvStateCache();
        }
        if (targetEl && !active.targetEl) active.targetEl = targetEl;
        tick();
        startInterval();
        return;
      }

      // Finalize or detach any previous active timer before starting the new one
      if (active) {
        if (active.convKey === cKey && active.targetEl && targetEl && active.targetEl !== targetEl) {
          finalizeActiveTimer({
            durationMs: Math.max(100, now - active.startAt),
            targetOverride: active.targetEl,
            authoritative: false,
          });
        } else {
          clearTimerInterval(active);
          active.badge.remove();
          active = null;
        }
      }

      if (targetHasOfficialThinkingOnly && convPostFloor <= 0) {
        postThinkingFloorByConv.set(cKey, resolvedStart);
      }
      runningByConv.set(cKey, resolvedStart);
      writeSessionConvStateCache();
      const preAnchor = targetEl ? (findThinkingAnchor(targetEl) ?? (findAnchorSearchRoot(targetEl) !== targetEl ? findThinkingAnchor(findAnchorSearchRoot(targetEl)) : null)) : null;
      const preKids: any[] = Array.from((preAnchor?.el?.parentElement ?? (preAnchor?.el as any)?.parentNode)?.children ?? []);
      const existingDone =
        (preKids.find((c) => typeof c?.className === "string" && c.className.includes(TIMER_BADGE_CLASS)) as HTMLElement | undefined) ??
        targetEl?.querySelector?.<HTMLElement>(`.${TIMER_BADGE_CLASS}`) ??
        null;
      const badge = existingDone ?? createBadge("running", Math.max(0, now - resolvedStart));
      badge.dataset.state = "running";
      badge.setAttribute?.("data-state", "running");

      active = {
        startAt: resolvedStart,
        turnStartAt:
          targetHasOfficialThinkingOnly && typeof rawAuthTurnStart === "number" ? rawAuthTurnStart : resolvedStart,
        postThinking: targetHasOfficialThinkingOnly,
        postThinkingFloorMs: targetHasOfficialThinkingOnly
          ? Math.max(convPostFloor, resolvedStart)
          : convPostFloor,
        convKey: cKey,
        targetEl,
        badge,
        anchoredToThinking: false,
        anchor: null,
        lastRehomeAt: 0,
        intervalId: null,
      };
      tick();
      startInterval();
    }

    function finalizeActiveTimer(opts?: {
      durationMs?: number;
      preferProvidedDuration?: boolean;
      startedAt?: number;
      clampedStall?: boolean;
      responseId?: string | null;
      targetOverride?: HTMLElement | null;
      conversationId?: string | null;
      authoritative?: boolean;
    }) {
      const now = Date.now();
      const cid = opts?.conversationId !== undefined ? opts.conversationId : gemini.route().conversationId;
      const cKey = bucketOf(cid);
      const responses = gemini.qa(gemini.SEL.modelResponse);
      const connectedOverride =
        opts?.targetOverride && opts.targetOverride.isConnected !== false ? opts.targetOverride : null;
      const connectedActive =
        active?.targetEl && active.targetEl.isConnected !== false ? active.targetEl : null;
      const connectedBadgeHost = active?.badge?.isConnected
        ? (active.badge.parentElement?.closest?.<HTMLElement>(gemini.SEL.modelResponse) ?? null)
        : null;
      const targetResp =
        connectedOverride ??
        connectedActive ??
        connectedBadgeHost ??
        responses[responses.length - 1] ??
        opts?.targetOverride ??
        active?.targetEl ??
        null;

      const targetSnap = targetResp ? readIslandElementTurnSnapshot(targetResp) : null;
      const targetSubIdx = targetResp ? resolveLogicalModelGroup(targetResp, gemini).subIndex : 0;
      const authTurnStart = resolveAuthoritativeTurnStartMs(targetResp, targetSnap, targetSubIdx);

      const targetSearchRoot = targetResp ? findAnchorSearchRoot(targetResp) : null;
      const targetOfficialThinking = targetSearchRoot
        ? findOfficialThinkingDurationAnchor(targetSearchRoot)
        : null;
      const targetUnfinishedThinking = targetResp
        ? (findThinkingAnchor(targetResp) ??
            (targetSearchRoot && targetSearchRoot !== targetResp ? findThinkingAnchor(targetSearchRoot) : null))
        : null;
      const targetHasOfficialThinkingOnly = Boolean(
        targetOfficialThinking && !targetUnfinishedThinking?.isThinking,
      );
      const activeMatchesFinalizeTarget = Boolean(
        active &&
          active.convKey === cKey &&
          (!connectedOverride || !active.targetEl || !active.targetEl.isConnected || connectedOverride === active.targetEl),
      );
      const activeWasPostThinking = Boolean(activeMatchesFinalizeTarget && active?.postThinking);

      if (targetHasOfficialThinkingOnly || activeWasPostThinking) {
        const postDur = activeWasPostThinking
          ? Math.max(0, now - active!.startAt)
          : targetResp
            ? lookupPostThinkingDuration(targetResp, cid, responses)
            : undefined;
        const fullTurnStart =
          (activeMatchesFinalizeTarget ? active?.turnStartAt : undefined) ?? authTurnStart;
        const fullTurnDur =
          isValidDurationMs(targetSnap?.relayWallDurationMs)
            ? targetSnap!.relayWallDurationMs
            : typeof fullTurnStart === "number" && now > fullTurnStart && now - fullTurnStart <= MAX_RUNNING_AGE_MS
              ? now - fullTurnStart
              : undefined;

        runningByConv.delete(cKey);
        if (targetHasOfficialThinkingOnly && !postThinkingFloorByConv.has(cKey)) {
          postThinkingFloorByConv.set(cKey, now);
        }
        writeSessionConvStateCache();

        if (activeMatchesFinalizeTarget && active) {
          clearTimerInterval(active);
          active.badge.remove();
          active = null;
        }
        if (targetSearchRoot) {
          removeBadgesOnOfficialThinkingHeaders(targetSearchRoot);
        }

        if (isValidDurationMs(fullTurnDur)) {
          storeDurationForElement(targetResp, fullTurnDur, cid, {
            authoritative: true,
            extraResponseId: opts?.responseId ?? null,
          });
        }

        if (typeof postDur === "number" && isValidDurationMs(postDur) && postDur >= MIN_POST_THINKING_DISPLAY_MS) {
          storePostThinkingDurationForElement(targetResp, postDur, cid);
          if (keepAfterComplete() && targetResp) {
            paintCompletedBadgeOnResponse(targetResp, postDur, "live");
          }
        } else if (targetResp) {
          targetResp
            .querySelectorAll?.<HTMLElement>(`.${TIMER_BADGE_CLASS}[data-state="done"]`)
            .forEach((b) => b.remove());
          cleanupEmptyFallbackSlot(targetResp);
        }

        restoreCompletedBadges();
        (ctx as any).setTimeout?.(restoreCompletedBadges, 140);
        (ctx as any).setTimeout?.(restoreCompletedBadges, 600);
        return;
      }

      const savedRunStart = runningByConv.get(cKey);
      const hasVerifiedSessionAnchorForTurn =
        typeof authTurnStart === "number" &&
        (targetSnap?.hasStreamedInMount === true ||
          (active && active.convKey === cKey && Math.abs(active.startAt - authTurnStart) <= 60_000) ||
          (typeof opts?.startedAt === "number" && Math.abs(opts.startedAt - authTurnStart) <= 60_000) ||
          (typeof savedRunStart === "number" && Math.abs(savedRunStart - authTurnStart) <= 60_000));

      let dur: number | undefined;
      if (isValidDurationMs(targetSnap?.relayWallDurationMs)) {
        dur = targetSnap!.relayWallDurationMs;
      } else if (targetSnap?.isHistoricalColdLoad === true && !hasVerifiedSessionAnchorForTurn) {
        if (
          typeof authTurnStart === "number" &&
          typeof targetSnap.debugCompletionTimestampMs === "number" &&
          targetSnap.debugCompletionTimestampMs > authTurnStart &&
          isValidDurationMs(targetSnap.debugCompletionTimestampMs - authTurnStart)
        ) {
          dur = targetSnap.debugCompletionTimestampMs - authTurnStart;
        } else if (isValidDurationMs(targetSnap.serverE2eMs)) {
          dur = targetSnap.serverE2eMs;
        }
      } else if (opts?.clampedStall && isValidDurationMs(opts.durationMs)) {
        dur = opts.durationMs;
      } else if (active && active.convKey === cKey) {
        const anchorStart =
          typeof authTurnStart === "number" &&
          hasVerifiedSessionAnchorForTurn &&
          now >= authTurnStart - 5_000 &&
          now - authTurnStart <= MAX_RUNNING_AGE_MS &&
          (active.startAt - authTurnStart > 2_000 || authTurnStart - active.startAt > 15_000)
            ? authTurnStart
            : typeof opts?.startedAt === "number" &&
                opts.startedAt > 0 &&
                Math.abs(opts.startedAt - active.startAt) <= 5_000
              ? opts.startedAt
              : active.startAt;
        const wallDur = now - anchorStart;
        dur =
          isValidDurationMs(opts?.durationMs) &&
          (opts?.preferProvidedDuration || !isValidDurationMs(wallDur) || Math.abs(opts!.durationMs! - wallDur) <= 3_000)
            ? opts!.durationMs
            : wallDur;
      } else if (
        typeof authTurnStart === "number" &&
        hasVerifiedSessionAnchorForTurn &&
        now > authTurnStart &&
        now - authTurnStart <= MAX_RUNNING_AGE_MS &&
        (!isValidDurationMs(opts?.durationMs) ||
          now - authTurnStart > opts!.durationMs! + 15_000 ||
          authTurnStart + opts!.durationMs! > now + 5_000)
      ) {
        dur = now - authTurnStart;
      } else if (isValidDurationMs(opts?.durationMs)) {
        dur = opts!.durationMs;
      } else if (
        typeof savedRunStart === "number" &&
        targetSnap?.isHistoricalColdLoad !== true &&
        now > savedRunStart &&
        now - savedRunStart <= MAX_RUNNING_AGE_MS
      ) {
        dur = now - savedRunStart;
      }

      // Clamp/reject any duration whose `authTurnStart + dur` exceeds `now + 5_000` (prevents `23:25` + `44m 33s` = `Dec 28 00:10` future leak!)
      if (
        !opts?.clampedStall &&
        typeof authTurnStart === "number" &&
        isValidDurationMs(dur) &&
        now > authTurnStart + 100 &&
        authTurnStart + dur > now + 5_000
      ) {
        dur = Math.max(100, now - authTurnStart);
      }

      const startSnapshot =
        authTurnStart ?? active?.startAt ?? opts?.startedAt ?? runningByConv.get(cKey) ?? (dur ? now - dur : now);
      runningByConv.delete(cKey);
      writeSessionConvStateCache();

      const targetIdxInResponses = targetResp ? responses.indexOf(targetResp) : -1;
      const isSupersededTurn =
        (targetIdxInResponses >= 0 && targetIdxInResponses < responses.length - 1) ||
        isStaleBeforeLatestUser(targetResp);
      const isFinalChrome = Boolean(
        targetResp &&
          (isSupersededTurn ||
            readIslandElementTurnSnapshot(targetResp)?.isTerminal ||
            responseHasFinalChrome(
              targetResp,
              gemini.SEL?.responseActions ?? "message-actions",
              gemini.SEL?.error ?? ".error-message",
              gemini.SEL?.conversationTurn,
            )),
      );
      const isAuth = opts?.authoritative !== false && (isFinalChrome || opts?.clampedStall === true || !gemini.isGenerating());

      if (
        active &&
        (!connectedOverride ||
          !active.targetEl ||
          !active.targetEl.isConnected ||
          connectedOverride === active.targetEl)
      ) {
        clearTimerInterval(active);
        const finishedBadge = active.badge;
        active = null;
        if (!keepAfterComplete() || !isValidDurationMs(dur)) {
          finishedBadge.remove();
        } else {
          finishedBadge.dataset.state = "done";
          finishedBadge.setAttribute?.("data-state", "done");
          finishedBadge.dataset.elapsedMs = String(Math.round(dur));
          finishedBadge.setAttribute?.("data-elapsed-ms", String(Math.round(dur)));
          finishedBadge.dataset.timerSource = "live";
          finishedBadge.setAttribute?.("data-timer-source", "live");
          finishedBadge.textContent = formatElapsed(dur, showTenths());
          const curAnchor = targetResp
            ? (findThinkingAnchor(targetResp) ??
                (findAnchorSearchRoot(targetResp) !== targetResp ? findThinkingAnchor(findAnchorSearchRoot(targetResp)) : null))
            : null;
          const inTarget =
            finishedBadge.isConnected &&
            (!targetResp || typeof targetResp.contains !== "function" || targetResp.contains(finishedBadge)) &&
            (!curAnchor || isTimerBadgeCorrectlyPlaced(finishedBadge, curAnchor));
          if (targetResp && !inTarget) {
            finishedBadge.remove();
            paintCompletedBadgeOnResponse(targetResp, dur, "live", {
              startAt: startSnapshot,
              completedAt: now,
              isHistorical: false,
            });
          }
        }
      } else if (targetResp && isValidDurationMs(dur)) {
        if (keepAfterComplete()) {
          paintCompletedBadgeOnResponse(targetResp, dur, "live", {
            startAt: startSnapshot,
            completedAt: now,
            isHistorical: false,
          });
        }
      }

      if (isValidDurationMs(dur)) {
        const rk = targetResp ? resolveKeys(targetResp, cid, responses) : { allStableKeys: [] };
        storeDurationForElement(targetResp, dur, cid, {
          authoritative: isAuth,
          extraResponseId: opts?.responseId ?? null,
        });
        recordRecentCompletedTurn(cKey, startSnapshot, dur, targetSubIdx, rk.allStableKeys);
        lastFinishedByConv.set(cKey, {
          startAt: startSnapshot,
          finishedAt: now,
          respEl: targetResp,
          userCount: countVisibleUsers(),
          keys: rk.allStableKeys,
        });
      }

      restoreCompletedBadges();
      (ctx as any).setTimeout?.(restoreCompletedBadges, 140);
      (ctx as any).setTimeout?.(restoreCompletedBadges, 600);
    }

    const isMentionPopupOpenForTimer = (): boolean => {
      try {
        for (const el of Array.from(
          document.querySelectorAll<HTMLElement>(
            "#at-mentions-v2-panel, .at-mentions-v2-panel, .at-mentions-menu-redesign-panel, at-mentions-menu, at-mention-menu, mention-menu, .ggpp-bm-popup",
          ) ?? [],
        )) {
          if (el.hidden || el.getAttribute?.("aria-hidden") === "true") continue;
          if (el.closest?.("[hidden], [aria-hidden='true'], [data-closed], [data-ending-style]")) continue;
          const r = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
          if (!r || (r.width > 0 && r.height > 0)) return true;
        }
      } catch {
        /* ignore minimal mocks */
      }
      return false;
    };

    const markSendStart = () => {
      if (gemini.isGenerating()) return;
      pendingInlineEditCandidate = null;
      clearEndSettleRetry();
      const now = Date.now();
      const cid = gemini.route().conversationId;
      const cKey = bucketOf(cid);
      lastSendAtByConv.set(cKey, now);
      restartFloorByConv.delete(cKey);
      postThinkingFloorByConv.delete(cKey);
      runningByConv.delete(cKey);
      lastFinishedByConv.delete(cKey);
      pendingCompletedByConv.delete(cKey);
      writeSessionConvStateCache();
    };

    const handleTurnRestart = (payload: TurnRestartPayload) => {
      const nowRestart = payload?.startedAt && payload.startedAt > 0 ? payload.startedAt : Date.now();
      if (Math.abs(nowRestart - lastHandledRestartAt) < 250 && lastHandledRestartAt > 0) return;
      lastHandledRestartAt = nowRestart;
      pendingInlineEditCandidate = null;
      clearTimeout(generatingStopDebounce);
      generatingStopDebounce = undefined;
      clearEndSettleRetry();

      const cid = payload?.conversationId !== undefined ? payload.conversationId : gemini.route().conversationId;
      const cKey = bucketOf(cid);
      lastSendAtByConv.set(cKey, nowRestart);
      restartFloorByConv.set(cKey, nowRestart);
      postThinkingFloorByConv.delete(cKey);
      lastFinishedByConv.delete(cKey);
      pendingCompletedByConv.delete(cKey);

      const responses = gemini.qa(gemini.SEL.modelResponse);
      const affectedModels = new Set<HTMLElement>();
      if (payload?.reason === "redo") {
        let mIdx = payload.modelEl ? responses.indexOf(payload.modelEl) : -1;
        if (mIdx < 0 && payload.modelEl) {
          mIdx = responses.findIndex((r) => r.contains(payload.modelEl!) || payload.modelEl!.contains(r));
        }
        if (mIdx < 0 && responses.length > 0) mIdx = responses.length - 1;
        for (let i = Math.max(0, mIdx); i >= 0 && i < responses.length; i++) {
          affectedModels.add(responses[i]);
        }
      } else {
        const userEl = payload?.userEl ?? null;
        if (userEl && typeof userEl.compareDocumentPosition === "function") {
          for (const r of responses) {
            if ((userEl.compareDocumentPosition(r) & 4) !== 0) {
              affectedModels.add(r);
            }
          }
        }
        if (payload?.modelEl) affectedModels.add(payload.modelEl);
        if (affectedModels.size === 0 && responses.length > 0) {
          const tail = responses[responses.length - 1];
          if (!isStaleBeforeLatestUser(tail)) affectedModels.add(tail);
        }
      }
      if (active && active.convKey === cKey && active.targetEl) {
        affectedModels.add(active.targetEl);
      }

      let prevCutStartFloor = Number.POSITIVE_INFINITY;
      for (const resp of affectedModels) {
        const ds = Number(resp.dataset?.ggppStartMs);
        const snap = readIslandElementTurnSnapshot(resp);
        const cand =
          (typeof snap?.timestampMs === "number" && snap.timestampMs > 0 ? snap.timestampMs : undefined) ??
          (Number.isFinite(ds) && ds > 100_000_000_000 ? ds : undefined);
        if (cand !== undefined && cand < prevCutStartFloor) prevCutStartFloor = cand;
        purgeStoredDurationForElement(resp, cid);
        const root = findAnchorSearchRoot(resp);
        (root as HTMLElement).querySelectorAll?.<HTMLElement>(`.${TIMER_BADGE_CLASS}`).forEach((b) => {
          if (b !== active?.badge) b.remove();
        });
        cleanupEmptyFallbackSlot(resp);
      }

      const prevRec = recentCompletedByConv.get(cKey);
      if (prevRec && prevRec.length > 0) {
        const threshold = Number.isFinite(prevCutStartFloor) ? prevCutStartFloor - 5_000 : 0;
        const filtered = threshold > 0 ? prevRec.filter((it) => it.startAt < threshold) : prevRec.slice(0, -1);
        if (filtered.length > 0) recentCompletedByConv.set(cKey, filtered);
        else recentCompletedByConv.delete(cKey);
      }

      if (active && active.convKey === cKey) {
        const oldTarget = active.targetEl;
        clearTimerInterval(active);
        disconnectThinkingAnchorObserver();
        active.badge.remove();
        if (oldTarget) cleanupEmptyFallbackSlot(oldTarget);
        active = null;
      }

      runningByConv.set(cKey, nowRestart);
      writeSessionConvStateCache();

      const curKey = bucketOf(gemini.route().conversationId);
      if (curKey === cKey && gemini.isGenerating()) {
        const targetCandidate =
          payload?.modelEl && payload.modelEl.isConnected !== false ? payload.modelEl : undefined;
        startTimer({
          startedAt: nowRestart,
          targetEl: targetCandidate,
          conversationId: cid,
        });
      }
    };

    ctx.on("gemini:send", markSendStart);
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
        if (
          e.key !== "Enter" ||
          e.shiftKey ||
          e.altKey ||
          e.isComposing ||
          e.defaultPrevented ||
          gemini.isGenerating() ||
          isMentionPopupOpenForTimer()
        ) {
          return;
        }
        const ed = typeof gemini.editor === "function" ? gemini.editor() : null;
        if (ed && e.target instanceof Node && ed.contains(e.target)) {
          markSendStart();
        }
      },
      { capture: true, signal: ctx.signal },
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
        if (gemini.isGenerating() || !gemini.SEL?.sendButton) return;
        const btn = el.closest?.<HTMLElement>(
          `${gemini.SEL.sendButton}, [data-test-id='send-button-container'] button, [data-testid='send-button-container'] button, button.send-button, button[aria-label*='Send' i], button[aria-label*='发送'], button[aria-label*='傳送'], button[aria-label*='提交']`,
        );
        if (!btn) return;
        if ((btn as HTMLButtonElement).disabled || btn.getAttribute?.("aria-disabled") === "true") return;
        const hint = `${btn.getAttribute?.("aria-label") ?? ""} ${btn.getAttribute?.("data-test-id") ?? ""} ${btn.getAttribute?.("data-testid") ?? ""}`;
        if (/\bsteer\b|引导|引導/i.test(hint) || btn.closest?.("[data-test-id*='steer' i], [data-testid*='steer' i]")) {
          return;
        }
        if (isMainComposerSendButton(btn)) {
          markSendStart();
        }
      },
      { capture: true, signal: ctx.signal },
    );

    document.addEventListener(
      "visibilitychange",
      () => {
        if (!active) return;
        if (document.hidden) {
          clearTimerInterval(active);
        } else {
          tick();
          startInterval();
        }
      },
      { signal: ctx.signal },
    );

    ctx.on("gemini:response-start", (ev?: ResponseEvent) => {
      if (pendingInlineEditCandidate && Date.now() - pendingInlineEditCandidate.touchedAt <= 20_000) {
        const cand = pendingInlineEditCandidate;
        pendingInlineEditCandidate = null;
        handleTurnRestart({
          conversationId: ev?.conversationId ?? gemini.route().conversationId,
          reason: "edit",
          userEl: cand.userEl,
          modelEl: ev?.responseEl ?? null,
          startedAt: Date.now(),
        });
      }
      const evKey = bucketOf(ev?.conversationId ?? gemini.route().conversationId);
      const curKey = bucketOf(gemini.route().conversationId);
      if (evKey !== curKey) {
        const nowBg = Date.now();
        if (
          typeof ev?.startedAt === "number" &&
          Number.isFinite(ev.startedAt) &&
          ev.startedAt > 0 &&
          ev.startedAt <= nowBg + 5_000 &&
          nowBg - ev.startedAt <= MAX_RUNNING_AGE_MS
        ) {
          runningByConv.set(evKey, ev.startedAt);
          writeSessionConvStateCache();
        }
        return;
      }
      const respEl = ev?.responseEl && ev.responseEl.isConnected !== false ? ev.responseEl : null;
      const startSubIdx = respEl ? resolveLogicalModelGroup(respEl, gemini).subIndex : 0;
      startTimer({
        startedAt:
          startSubIdx > 0 && ev?.turnStartedAt && ev.turnStartedAt > (ev.startedAt ?? 0) && !ev?.resumed
            ? ev.turnStartedAt
            : ev?.startedAt,
        resumed: ev?.resumed,
        targetEl: respEl,
        conversationId: ev?.conversationId,
      });
    });

    ctx.on("gemini:reply-turn-start", (ev?: ResponseEvent) => {
      const evKey = bucketOf(ev?.conversationId ?? gemini.route().conversationId);
      const curKey = bucketOf(gemini.route().conversationId);
      if (evKey !== curKey) return;
      if (
        ev?.responseEl &&
        !isStaleBeforeLatestUser(ev.responseEl) &&
        active &&
        active.targetEl &&
        ev.responseEl !== active.targetEl
      ) {
        const nextSubIdx = resolveLogicalModelGroup(ev.responseEl, gemini).subIndex;
        const nextSnap = readIslandElementTurnSnapshot(ev.responseEl);
        if (nextSnap?.isTerminal === true && !nextSnap?.isActivelyStreaming) return;
        const nextAuthStartRaw = resolveAuthoritativeTurnStartMs(ev.responseEl, nextSnap, nextSubIdx);
        const prevFloorReply = readPrecedingModelFloorMs(ev.responseEl);
        const rFloorReply = restartFloorFor(curKey);
        const nextAuthStart =
          typeof nextAuthStartRaw === "number" &&
          (prevFloorReply === undefined || nextAuthStartRaw > prevFloorReply + 1_000) &&
          (rFloorReply <= 0 || nextAuthStartRaw >= rFloorReply - 2_000)
            ? nextAuthStartRaw
            : undefined;
        const activePredatesPrevTurn = prevFloorReply !== undefined && active.startAt <= prevFloorReply + 1_000;
        const sameForkedTurn =
          !activePredatesPrevTurn &&
          (!active.targetEl.isConnected ||
            (nextSubIdx === 0 &&
              typeof nextAuthStart === "number" &&
              Math.abs(nextAuthStart - active.startAt) <= 5_000));
        if (sameForkedTurn) {
          active.targetEl = ev.responseEl;
          active.anchor = null;
          active.anchoredToThinking = false;
          active.lastRehomeAt = 0;
          if (
            typeof nextAuthStart === "number" &&
            (active.startAt - nextAuthStart > 2_000 || nextAuthStart - active.startAt > 15_000)
          ) {
            active.startAt = nextAuthStart;
            runningByConv.set(active.convKey, nextAuthStart);
            writeSessionConvStateCache();
          }
          tick();
          return;
        }
        finalizeActiveTimer({
          durationMs: Math.max(100, Date.now() - active.startAt),
          targetOverride: active.targetEl,
          authoritative: true,
        });
        startTimer({
          startedAt: ev.turnStartedAt ?? ev.startedAt ?? Date.now(),
          targetEl: ev.responseEl,
          conversationId: ev.conversationId,
        });
      }
    });

    ctx.on("gemini:reply-turn-end", (ev: ResponseEvent) => {
      const evKey = bucketOf(ev?.conversationId ?? gemini.route().conversationId);
      const curKey = bucketOf(gemini.route().conversationId);
      if (evKey !== curKey) return;
      const connectedEvResp = ev?.responseEl && ev.responseEl.isConnected !== false ? ev.responseEl : null;
      const connectedActiveResp = active?.targetEl && active.targetEl.isConnected !== false ? active.targetEl : null;
      const target =
        connectedEvResp ??
        connectedActiveResp ??
        gemini.qa(gemini.SEL.modelResponse).pop() ??
        ev?.responseEl ??
        active?.targetEl ??
        null;
      const snap = target ? readIslandElementTurnSnapshot(target) : null;
      // Only freeze on intermediate reply-turn-end when Neon Island explicitly marks this turn settled/terminal
      if (target && snap?.isTerminal) {
        const subIdx = resolveLogicalModelGroup(target, gemini).subIndex;
        const useSubTurn =
          subIdx > 0 &&
          typeof ev.turnDuration === "number" &&
          ev.turnDuration > 0 &&
          typeof ev.turnStartedAt === "number" &&
          (ev.startedAt === undefined || ev.turnStartedAt > ev.startedAt + 2_000);
        const candDur = useSubTurn ? ev.turnDuration : (ev.duration ?? ev.turnDuration);
        if (!active) {
          const existing = lookupStoredDuration(
            target,
            ev?.conversationId ?? gemini.route().conversationId,
            gemini.qa(gemini.SEL.modelResponse),
          );
          if (
            existing.authoritative &&
            isValidDurationMs(existing.durationMs) &&
            (!isValidDurationMs(candDur) || existing.durationMs > candDur + 2_000)
          ) {
            return;
          }
        }
        finalizeActiveTimer({
          durationMs: candDur,
          startedAt: useSubTurn ? ev.turnStartedAt : (ev.startedAt ?? ev.turnStartedAt),
          responseId: ev.responseId ?? null,
          targetOverride: target,
          conversationId: ev.conversationId,
          authoritative: true,
        });
      }
    });

    const scheduleEndSettleRetry = (
      retryIdx: number,
      ev: ResponseEvent | undefined,
      fromResponseEnd: boolean,
    ) => {
      const RETRY_DELAYS = [250, 750, 1800, 4000, 8000];
      if (retryIdx >= RETRY_DELAYS.length) return;
      clearEndSettleRetry();
      const sched = (ctx as any).setTimeout ?? setTimeout;
      endSettleRetryTimer = sched(() => {
        endSettleRetryTimer = undefined;
        if (gemini.isGenerating()) return;
        const curCid = gemini.route().conversationId;
        if (ev?.conversationId && !sameConversationId(ev.conversationId, curCid)) return;
        const responses = gemini.qa(gemini.SEL.modelResponse);
        if (responses.length === 0) return;
        const target =
          (ev?.responseEl && ev.responseEl.isConnected !== false ? ev.responseEl : null) ??
          (active?.targetEl && active.targetEl.isConnected !== false ? active.targetEl : null) ??
          responses[responses.length - 1];
        const snap = target ? readIslandElementTurnSnapshot(target) : null;
        const busyThinking = hasActiveThinkingOrToolCall(
          document,
          gemini.SEL?.modelResponse ?? "model-response",
          gemini.SEL?.responseActions ?? "message-actions",
          gemini.SEL?.error ?? ".error-message",
          gemini.SEL?.conversationTurn,
        );
        if (snap?.isActivelyStreaming || (!snap?.isTerminal && busyThinking)) {
          scheduleEndSettleRetry(retryIdx + 1, ev, fromResponseEnd);
          return;
        }
        finalizeActiveTimer({
          durationMs: fromResponseEnd ? ev?.duration : undefined,
          startedAt: ev?.startedAt,
          responseId: ev?.responseId ?? null,
          targetOverride: target,
          conversationId: ev?.conversationId ?? curCid,
          authoritative: fromResponseEnd || Boolean(snap?.isTerminal),
        });
      }, RETRY_DELAYS[retryIdx]);
    };

    ctx.on("gemini:response-end", (ev: ResponseEvent) => {
      clearEndSettleRetry();
      const evKey = bucketOf(ev?.conversationId ?? gemini.route().conversationId);
      const curKey = bucketOf(gemini.route().conversationId);
      if (evKey !== curKey) {
        const savedStart = runningByConv.get(evKey);
        runningByConv.delete(evKey);
        if (isValidDurationMs(ev?.duration)) {
          pendingCompletedByConv.set(evKey, ev.duration!);
          recordRecentCompletedTurn(evKey, ev?.startedAt ?? savedStart, ev.duration!, 0);
        } else {
          writeSessionConvStateCache();
        }
        return;
      }

      const connectedEvResp = ev?.responseEl && ev.responseEl.isConnected !== false ? ev.responseEl : null;
      const connectedActiveResp = active?.targetEl && active.targetEl.isConnected !== false ? active.targetEl : null;
      const target =
        connectedEvResp ??
        connectedActiveResp ??
        gemini.qa(gemini.SEL.modelResponse).pop() ??
        ev?.responseEl ??
        active?.targetEl ??
        null;
      const snap = target ? readIslandElementTurnSnapshot(target) : null;
      // Premature-completion guard: if the same turn is actively streaming/handed-off (e.g. `Running script` / `Webcodex`)
      // or NOT explicitly settled while Gemini is still generating, keep ticking — and schedule bounded retries if Gemini already stopped generating!
      if (
        !ev?.error &&
        !ev?.interrupted &&
        !ev?.clampedStall &&
        (snap?.isActivelyStreaming || (!snap?.isTerminal && gemini.isGenerating()))
      ) {
        if (!active && gemini.isGenerating()) {
          startTimer({
            startedAt: ev?.startedAt ?? snap?.timestampMs,
            targetEl: target,
            conversationId: ev?.conversationId,
          });
        }
        if (!gemini.isGenerating()) {
          scheduleEndSettleRetry(0, ev, true);
        }
        return;
      }

      const targetSubIndex = target ? resolveLogicalModelGroup(target, gemini).subIndex : 0;
      const switchedTargetFromActive = Boolean(
        connectedActiveResp && target && connectedActiveResp !== target,
      );
      const useTurnTiming =
        (targetSubIndex > 0 || switchedTargetFromActive) &&
        typeof ev?.turnDuration === "number" &&
        ev.turnDuration > 0 &&
        typeof ev?.turnStartedAt === "number" &&
        typeof ev?.startedAt === "number" &&
        ev.turnStartedAt > ev.startedAt + 2_000;

      finalizeActiveTimer({
        durationMs: useTurnTiming ? ev.turnDuration : ev?.duration,
        startedAt: useTurnTiming ? ev.turnStartedAt : ev?.startedAt,
        clampedStall: ev?.clampedStall,
        responseId: ev?.responseId ?? null,
        targetOverride: connectedEvResp ?? null,
        conversationId: ev?.conversationId,
        authoritative: !ev?.error && !ev?.interrupted ? (ev?.workflowComplete !== false || Boolean(snap?.isTerminal)) : true,
      });
    });

    const pluginBootedAt = Date.now();
    ctx.on("gemini:generating", (on: boolean) => {
      clearTimeout(generatingStopDebounce);
      generatingStopDebounce = undefined;
      if (on) {
        clearEndSettleRetry();
        if (!active) startTimer();
        return;
      }
      if (!active) return;
      const nowResponses = gemini.qa(gemini.SEL.modelResponse);
      if (
        nowResponses.length === 0 &&
        !gemini.isGenerating() &&
        !hasActiveThinkingOrToolCall(
          document,
          gemini.SEL?.modelResponse ?? "model-response",
          gemini.SEL?.responseActions ?? "message-actions",
          gemini.SEL?.error ?? ".error-message",
          gemini.SEL?.conversationTurn,
        )
      ) {
        // Preserve `runningByConv` across empty-transcript React hydration/Suspense gaps on page reload
        runningByConv.set(active.convKey, active.startAt);
        writeSessionConvStateCache();
        clearTimerInterval(active);
        active.badge.remove();
        active = null;
        return;
      }
      generatingStopDebounce = setTimeout(() => {
        generatingStopDebounce = undefined;
        if (!active || gemini.isGenerating()) return;
        const responses = gemini.qa(gemini.SEL.modelResponse);
        const tailSnap =
          responses.length > 0 ? readIslandElementTurnSnapshot(responses[responses.length - 1]) : null;
        if (tailSnap?.isActivelyStreaming) {
          scheduleEndSettleRetry(0, undefined, false);
          return;
        }
        if (
          hasActiveThinkingOrToolCall(
            document,
            gemini.SEL?.modelResponse ?? "model-response",
            gemini.SEL?.responseActions ?? "message-actions",
            gemini.SEL?.error ?? ".error-message",
            gemini.SEL?.conversationTurn,
          )
        ) {
          scheduleEndSettleRetry(0, undefined, false);
          return;
        }
        if (responses.length === 0) {
          runningByConv.set(active.convKey, active.startAt);
          writeSessionConvStateCache();
          clearTimerInterval(active);
          active.badge.remove();
          active = null;
          return;
        }
        // Within 4s post-reload hydration grace, if `responses` only contains older settled turns whose
        // start timestamp predates `active.startAt` by >3s (active `subIndex > 0` tail hasn't mounted yet),
        // preserve `runningByConv` instead of finalizing onto the historical turn!
        const tailEl = responses[responses.length - 1];
        const tailSubIdx = resolveLogicalModelGroup(tailEl, gemini).subIndex;
        const tailStart = resolveAuthoritativeTurnStartMs(tailEl, tailSnap, tailSubIdx);
        if (
          Date.now() - pluginBootedAt < 4_000 &&
          tailSnap?.isTerminal === true &&
          typeof tailStart === "number" &&
          active.startAt > tailStart + 3_000
        ) {
          runningByConv.set(active.convKey, active.startAt);
          writeSessionConvStateCache();
          clearTimerInterval(active);
          active.badge.remove();
          active = null;
          return;
        }
        finalizeActiveTimer({ authoritative: false });
      }, 320);
    });

    ctx.on("gemini:response-left", (ev: ResponseEvent) => {
      const k = bucketOf(ev?.conversationId);
      if (typeof ev?.startedAt === "number" && ev.startedAt > 0 && Date.now() - ev.startedAt <= MAX_RUNNING_AGE_MS) {
        runningByConv.set(k, ev.startedAt);
        writeSessionConvStateCache();
      }
      if (active && active.convKey === k) {
        clearTimerInterval(active);
        active.badge.remove();
        active = null;
      }
    });

    ctx.on("gemini:response-elsewhere", (ev: ResponseEvent) => {
      const cid = ev?.conversationId;
      const k = bucketOf(cid);
      if (sameConversationId(cid, gemini.route().conversationId) && gemini.isGenerating()) {
        return;
      }
      if (cid && gemini.SEL?.conversationRow) {
        const row = findSidebarRowForConversation(
          gemini.qa(gemini.SEL.conversationRow),
          cid,
          gemini.SEL.conversationLink,
        );
        if (row && rowShowsGeneratingActivity(row, cid)) {
          return;
        }
      }
      const savedStart = runningByConv.get(k);
      runningByConv.delete(k);
      const dur = isValidDurationMs(ev?.duration) ? ev.duration! : undefined;
      if (isValidDurationMs(dur)) {
        pendingCompletedByConv.set(k, dur);
        recordRecentCompletedTurn(k, ev?.startedAt ?? savedStart, dur, 0);
        if (sameConversationId(cid, gemini.route().conversationId)) {
          restoreCompletedBadges();
        }
      } else {
        writeSessionConvStateCache();
      }
    });

    ctx.on("gemini:response-lost", (ev: ResponseEvent) => {
      const k = bucketOf(ev?.conversationId);
      const savedRun = runningByConv.get(k);
      if (savedRun !== undefined && Date.now() - savedRun > MAX_RUNNING_AGE_MS) {
        runningByConv.delete(k);
      }
      pendingCompletedByConv.delete(k);
      writeSessionConvStateCache();
    });

    ctx.on("ggpp:response-duration", () => {
      if (active) {
        active.lastRehomeAt = 0;
        tick();
      }
      restoreCompletedBadges();
    });

    ctx.on(
      "ggpp:response-start-sync",
      (payload?: { el?: HTMLElement | null; startMs?: number; conversationId?: string | null }) => {
        const curCid = gemini.route().conversationId;
        if (
          payload?.conversationId &&
          curCid &&
          !sameConversationId(payload.conversationId, curCid)
        ) {
          return;
        }
        if (active) {
          if (!active.targetEl && payload?.el && payload.el.isConnected !== false) {
            active.targetEl = payload.el;
          }
          const nowSync = Date.now();
          const prevFloorSync = payload?.el ? readPrecedingModelFloorMs(payload.el) : undefined;
          const convSendSync = sendAtFor(active.convKey);
          const rFloorSync = restartFloorFor(active.convKey);
          const freshSendSync = convSendSync > 0 && nowSync - convSendSync <= 120_000;
          if (
            payload?.el &&
            active.targetEl === payload.el &&
            !isStaleBeforeLatestUser(payload.el) &&
            typeof payload.startMs === "number" &&
            Number.isFinite(payload.startMs) &&
            payload.startMs > 0 &&
            nowSync >= payload.startMs - 5_000 &&
            nowSync - payload.startMs <= MAX_RUNNING_AGE_MS &&
            (prevFloorSync === undefined || payload.startMs > prevFloorSync + 1_000) &&
            (rFloorSync <= 0 || payload.startMs >= rFloorSync - 2_000) &&
            !active.postThinking &&
            (active.postThinkingFloorMs <= 0 || payload.startMs >= active.postThinkingFloorMs - 1_000) &&
            (!freshSendSync || payload.startMs >= convSendSync - 30_000) &&
            Math.abs(active.startAt - payload.startMs) > 2_000
          ) {
            active.startAt = payload.startMs;
            active.turnStartAt = payload.startMs;
            runningByConv.set(active.convKey, payload.startMs);
            writeSessionConvStateCache();
          }
          if (!syncingTsBeforePlace) tick();
          return;
        }
        const elSnap = payload?.el ? readIslandElementTurnSnapshot(payload.el) : null;
        if (elSnap?.isTerminal === true) return;
        const allResps = gemini.qa(gemini.SEL.modelResponse);
        const tailResp = allResps.length > 0 ? allResps[allResps.length - 1] : null;
        if (payload?.el && tailResp && payload.el !== tailResp) return;
        if (gemini.isGenerating() || elSnap?.isActivelyStreaming) {
          startTimer({
            startedAt: payload?.startMs,
            targetEl: payload?.el ?? undefined,
            conversationId: payload?.conversationId ?? curCid,
          });
        }
      },
    );

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("pagehide", writeSessionConvStateCache, { signal: ctx.signal });
    }

    let trackedConvId: string | null = gemini.route().conversationId;
    ctx.on("gemini:route", (payload?: { route?: Route; prev?: Route }) => {
      const prevId = payload?.prev !== undefined ? (payload.prev?.conversationId ?? null) : trackedConvId;
      const nextId = payload?.route !== undefined ? (payload.route?.conversationId ?? null) : ((payload as any)?.conversationId !== undefined ? (payload as any).conversationId : gemini.route().conversationId);
      trackedConvId = nextId;
      const prevKey = bucketOf(prevId);
      const nextKey = bucketOf(nextId);

      // Promote /app (__new__) state onto newly created /app/<id> conversation
      const isNewPromotion =
        prevId === null &&
        Boolean(nextId) &&
        (!active || active.convKey === NEW_CONV_BUCKET) &&
        !knownSidebarIds.has(normalizeConversationId(nextId) || nextId!);

      if (isNewPromotion && nextId) {
        const newSend = lastSendAtByConv.get(NEW_CONV_BUCKET);
        if (newSend !== undefined) {
          lastSendAtByConv.set(nextKey, newSend);
          lastSendAtByConv.delete(NEW_CONV_BUCKET);
        }
        const newRestartFloor = restartFloorByConv.get(NEW_CONV_BUCKET);
        if (newRestartFloor !== undefined) {
          restartFloorByConv.set(nextKey, newRestartFloor);
          restartFloorByConv.delete(NEW_CONV_BUCKET);
        }
        const newPostFloor = postThinkingFloorByConv.get(NEW_CONV_BUCKET);
        if (newPostFloor !== undefined) {
          postThinkingFloorByConv.set(nextKey, newPostFloor);
          postThinkingFloorByConv.delete(NEW_CONV_BUCKET);
        }
        const newRun = runningByConv.get(NEW_CONV_BUCKET);
        if (newRun !== undefined) {
          runningByConv.set(nextKey, newRun);
          runningByConv.delete(NEW_CONV_BUCKET);
        }
        const newFin = lastFinishedByConv.get(NEW_CONV_BUCKET);
        if (newFin !== undefined) {
          lastFinishedByConv.set(nextKey, newFin);
          lastFinishedByConv.delete(NEW_CONV_BUCKET);
        }
        const newPend = pendingCompletedByConv.get(NEW_CONV_BUCKET);
        if (newPend !== undefined) {
          pendingCompletedByConv.set(nextKey, newPend);
          pendingCompletedByConv.delete(NEW_CONV_BUCKET);
        }
        const newRec = recentCompletedByConv.get(NEW_CONV_BUCKET);
        if (newRec && newRec.length > 0) {
          recentCompletedByConv.set(nextKey, [...(recentCompletedByConv.get(nextKey) ?? []), ...newRec].slice(-8));
          recentCompletedByConv.delete(NEW_CONV_BUCKET);
        }
        // Migrate thinking-only `:ts:` and body-hash `:mh:`/`:m:` keys (and `post:` keys) from `__new__` onto promoted `nextKey`
        const newBucketPrefix = `${NEW_CONV_BUCKET}:`;
        const postNewBucketPrefix = `post:${NEW_CONV_BUCKET}:`;
        let migratedDurations = false;
        for (const [dk, dv] of Object.entries(durations)) {
          const isPost = dk.startsWith(postNewBucketPrefix);
          if (!isPost && !dk.startsWith(newBucketPrefix)) continue;
          const suffix = dk.slice(isPost ? postNewBucketPrefix.length : newBucketPrefix.length);
          if (!/^(?:ts|mh|m):/.test(suffix)) continue;
          const promotedKey = `${isPost ? "post:" : ""}${nextKey}:${suffix}`;
          if (durations[promotedKey] === undefined) {
            durations[promotedKey] = dv;
          }
          if (authoritativeKeys.has(dk)) {
            authoritativeKeys.add(promotedKey);
            authoritativeKeys.delete(dk);
          }
          delete durations[dk];
          migratedDurations = true;
        }
        if (migratedDurations) scheduleSave();
        writeSessionConvStateCache();
        if (active && active.convKey === NEW_CONV_BUCKET) {
          active.convKey = nextKey;
        }
        knownSidebarIds.add(normalizeConversationId(nextId) || nextId);
      } else {
        if (active && (prevKey !== nextKey || active.convKey !== nextKey)) {
          runningByConv.set(active.convKey, active.startAt);
          writeSessionConvStateCache();
          clearTimerInterval(active);
          active.badge.remove();
          active = null;
        }
        if (prevKey !== nextKey) {
          document.querySelectorAll?.(`.${TIMER_BADGE_CLASS}[data-state="done"]`).forEach((n) => n.remove());
        }
      }

      refreshKnownSidebarIds();

      const reconcileRouteTimers = () => {
        const curCid = gemini.route().conversationId;
        if (!sameConversationId(curCid, nextId) && curCid !== nextId) return;
        const savedRun = runningByConv.get(nextKey);
        const curResponses = gemini.qa(gemini.SEL.modelResponse);
        const curTail = curResponses.length > 0 ? curResponses[curResponses.length - 1] : null;
        const curTailSnap = curTail ? readIslandElementTurnSnapshot(curTail) : null;
        const tailBelongsToRoute =
          !curCid || !curTailSnap?.conversationId || sameConversationId(curTailSnap.conversationId, curCid);
        const curTailSubIdx = curTail ? resolveLogicalModelGroup(curTail, gemini).subIndex : 0;
        const curTailAuthStart = curTail ? resolveAuthoritativeTurnStartMs(curTail, curTailSnap, curTailSubIdx) : undefined;
        const tailUnsettledActive =
          tailBelongsToRoute &&
          curTailSnap?.isTerminal !== true &&
          hasActiveThinkingOrToolCall(
            document,
            gemini.SEL?.modelResponse ?? "model-response",
            gemini.SEL?.responseActions ?? "message-actions",
            gemini.SEL?.error ?? ".error-message",
            gemini.SEL?.conversationTurn,
          );
        if (
          !active &&
          ((tailBelongsToRoute && curTailSnap?.isActivelyStreaming === true) ||
            (savedRun !== undefined &&
              Date.now() - savedRun <= MAX_RUNNING_AGE_MS &&
              (gemini.isGenerating() || tailUnsettledActive)) ||
            (!switchedConv && gemini.isGenerating()))
        ) {
          startTimer({
            startedAt:
              curTailAuthStart !== undefined
                ? curTailAuthStart
                : savedRun !== undefined
                  ? savedRun
                  : tailBelongsToRoute && curTailSnap?.isActivelyStreaming
                    ? curTailSnap.timestampMs
                    : undefined,
            targetEl: tailBelongsToRoute && (curTailSnap?.isActivelyStreaming || gemini.isGenerating()) ? curTail : undefined,
            conversationId: nextId,
          });
        } else if (active && (!active.targetEl || !active.targetEl.isConnected || !active.badge.isConnected)) {
          active.lastRehomeAt = 0;
          tick();
        }
        restoreCompletedBadges();
      };

      const switchedConv = prevKey !== nextKey;
      reconcileRouteTimers();
      (ctx as any).setTimeout?.(reconcileRouteTimers, 180);
      (ctx as any).setTimeout?.(reconcileRouteTimers, 520);
    });

    const reconcileTimerDom = () => {
      if (active) {
        if (!active.targetEl || !active.targetEl.isConnected || !active.badge.isConnected) {
          active.lastRehomeAt = 0;
        }
        tick();
      } else {
        const cid = gemini.route().conversationId;
        const responses = gemini.qa(gemini.SEL.modelResponse);
        const tail = responses.length > 0 ? responses[responses.length - 1] : null;
        const tailIsStale = Boolean(tail && isStaleBeforeLatestUser(tail));
        const liveTail = tail && !tailIsStale ? tail : null;
        const liveTailSnap = liveTail ? readIslandElementTurnSnapshot(liveTail) : null;
        const liveTailSearchRoot = liveTail ? findAnchorSearchRoot(liveTail) : null;
        const liveTailAlreadySettled = Boolean(
          liveTail &&
            liveTailSearchRoot &&
            responseHasFinalChrome(
              liveTail,
              gemini.SEL?.responseActions ?? "message-actions",
              gemini.SEL?.error ?? ".error-message",
              gemini.SEL?.conversationTurn,
            ) &&
            (hasSettledFinishedThinkingHeader(liveTailSearchRoot) ||
              Boolean(findOfficialThinkingDurationAnchor(liveTailSearchRoot))) &&
            !hasRunningSubagents(liveTailSearchRoot, gemini.SEL?.modelResponse ?? "model-response", {
              turnSel: gemini.SEL?.conversationTurn,
              userSel: gemini.SEL?.userQuery,
              hasPromptContent: gemini.hasUserPromptContent,
            }),
        );
        const steerAnchorNow = findOptimisticSteeringAnchor();
        const belongsToCur =
          !cid || !liveTailSnap?.conversationId || sameConversationId(liveTailSnap.conversationId, cid);
        if (steerAnchorNow && (tailIsStale || !liveTail || liveTailAlreadySettled)) {
          const nowReconcile = Date.now();
          postThinkingFloorByConv.set(bucketOf(cid), nowReconcile);
          startTimer({ startedAt: nowReconcile, targetEl: null });
        } else if (
          belongsToCur &&
          !liveTailAlreadySettled &&
          (liveTailSnap?.isActivelyStreaming || gemini.isGenerating())
        ) {
          const tailSubIdx = liveTail ? resolveLogicalModelGroup(liveTail, gemini).subIndex : 0;
          const tailAuthStart = liveTail
            ? resolveAuthoritativeTurnStartMs(liveTail, liveTailSnap, tailSubIdx)
            : undefined;
          startTimer({
            startedAt: tailAuthStart ?? (liveTailSnap?.isActivelyStreaming ? liveTailSnap.timestampMs : undefined),
            targetEl: liveTail ?? undefined,
          });
        }
      }
      restoreCompletedBadges();
    };

    let restoreScheduled = false;
    const scheduleRestoreCompletedBadges = () => {
      if (restoreScheduled) return;
      restoreScheduled = true;
      const sched = (ctx as any).setTimeout ?? setTimeout;
      sched(() => {
        restoreScheduled = false;
        reconcileTimerDom();
      }, 60);
    };

    const onResponseMount = (el: HTMLElement) => {
      const hostResp =
        (gemini.SEL?.modelResponse ? el.closest?.<HTMLElement>(gemini.SEL.modelResponse) : null) ?? el;
      if (active) {
        active.lastRehomeAt = 0;
        tick();
      } else {
        const snap = readIslandElementTurnSnapshot(hostResp);
        if (snap?.isActivelyStreaming || gemini.isGenerating()) {
          const hostSubIdx = resolveLogicalModelGroup(hostResp, gemini).subIndex;
          const hostAuthStart = resolveAuthoritativeTurnStartMs(hostResp, snap, hostSubIdx);
          startTimer({
            startedAt: hostAuthStart ?? (snap?.isActivelyStreaming ? snap.timestampMs : undefined),
            targetEl: hostResp !== el || hostResp.matches?.(gemini.SEL.modelResponse) ? hostResp : undefined,
          });
        }
      }
      restoreCompletedBadges();
      scheduleRestoreCompletedBadges();
    };

    if (typeof gemini.watch === "function") {
      if (gemini.SEL?.thoughts) ctx.cleanup(gemini.watch(gemini.SEL.thoughts, onResponseMount));
      if (gemini.SEL?.modelResponse) ctx.cleanup(gemini.watch(gemini.SEL.modelResponse, onResponseMount));
      if (gemini.SEL?.messageContent) ctx.cleanup(gemini.watch(gemini.SEL.messageContent, scheduleRestoreCompletedBadges));
      if (gemini.SEL?.responseActions) ctx.cleanup(gemini.watch(gemini.SEL.responseActions, scheduleRestoreCompletedBadges));
    }

    const isOwnTimerDomNode = (node: Node | null | undefined): boolean => {
      let cur: any = node && (node as any).nodeType === 1 ? node : (node as any)?.parentElement ?? (node as any)?.parentNode ?? null;
      while (cur) {
        const cls = typeof cur.className === "string" ? cur.className : "";
        if (
          cur.id === "ggpp-layer" ||
          cls.includes(TIMER_BADGE_CLASS) ||
          cls.includes(TIMER_SLOT_CLASS) ||
          cur.hasAttribute?.("data-ggpp-own") ||
          cur.hasAttribute?.("data-ggpp-silent-mask")
        ) {
          return true;
        }
        cur = cur.parentElement ?? cur.parentNode ?? null;
      }
      return false;
    };

    if (typeof MutationObserver === "function") {
      const moRoot: any = (document as any).documentElement ?? (document as any).body ?? null;
      if (moRoot && typeof moRoot.nodeType === "number") {
        try {
          const timerMo = new MutationObserver((records) => {
            for (let i = 0; i < records.length; i++) {
              const r = records[i];
              if (isOwnTimerDomNode(r.target)) continue;
              if (r.type === "characterData") {
                const parentEl = (r.target as any)?.parentElement ?? (r.target as any)?.parentNode ?? null;
                if (
                  parentEl?.closest?.(
                    "spark-thinking-steps, .thinking-header, [data-testid='spark-thinking-steps-header'], [data-test-id='spark-thinking-steps-header'], [data-testid='structured-thinking-card-toggle'], [data-test-id='structured-thinking-card-toggle'], .thoughts-header-button, thought-header, model-thoughts",
                  )
                ) {
                  if (active) tick();
                  scheduleRestoreCompletedBadges();
                  return;
                }
                continue;
              }
              if (r.type === "attributes") {
                const attr = r.attributeName ?? "";
                if (attr.startsWith("data-ggpp-")) continue;
                scheduleRestoreCompletedBadges();
                return;
              }
              if (r.type === "childList") {
                let nonOwn = false;
                for (let j = 0; j < r.addedNodes.length && !nonOwn; j++) {
                  if (!isOwnTimerDomNode(r.addedNodes[j])) nonOwn = true;
                }
                for (let j = 0; j < r.removedNodes.length && !nonOwn; j++) {
                  if (!isOwnTimerDomNode(r.removedNodes[j])) nonOwn = true;
                }
                if (nonOwn) {
                  scheduleRestoreCompletedBadges();
                  return;
                }
              }
            }
          });
          timerMo.observe(moRoot, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
            attributeFilter: ["data-turn-status", "data-progressive-mode", "data-testid", "data-test-id", "aria-expanded"],
          });
          ctx.cleanup(() => timerMo.disconnect());
        } catch {
          /* ignore synthetic non-Node mocks */
        }
      }
    }

    ctx.on?.("widerChat:layout", scheduleAllFallbackTimerSlots);
    ctx.on?.("settings:widerChat", scheduleAllFallbackTimerSlots);
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("resize", scheduleAllFallbackTimerSlots, ctx.signal ? { signal: ctx.signal } : undefined);
    }

    ctx.on("ggpp:timestamps-hydrated", () => {
      if (keepAfterComplete()) restoreCompletedBadges();
    });

    ctx.on("settings:responseTimer", () => {
      if (active) {
        clearTimerInterval(active);
        tick();
        startInterval();
      }
      const keep = keepAfterComplete();
      const tenths = showTenths();
      document.querySelectorAll?.<HTMLElement>(`.${TIMER_BADGE_CLASS}[data-state="done"]`).forEach((el) => {
        if (!keep) {
          el.remove();
          return;
        }
        const saved = Number(el.dataset?.elapsedMs);
        if (isValidDurationMs(saved)) {
          el.textContent = formatElapsed(saved, tenths);
        } else {
          el.remove();
        }
      });
      if (keep) restoreCompletedBadges();
      else document.querySelectorAll?.(`.${TIMER_SLOT_CLASS}`).forEach((el) => el.remove());
    });

    const bootResponses = gemini.qa(gemini.SEL.modelResponse);
    const bootTail = bootResponses[bootResponses.length - 1] ?? null;
    const bootSnap = bootTail ? readIslandElementTurnSnapshot(bootTail) : null;
    const bootSubIdx = bootTail ? resolveLogicalModelGroup(bootTail, gemini).subIndex : 0;
    const bootAuthStart = bootTail ? resolveAuthoritativeTurnStartMs(bootTail, bootSnap, bootSubIdx) : undefined;
    if (gemini.isGenerating()) {
      startTimer({
        startedAt: bootAuthStart,
        targetEl: bootTail && !isStaleBeforeLatestUser(bootTail) ? bootTail : undefined,
      });
    } else if (bootTail && bootSnap?.isActivelyStreaming) {
      startTimer({ startedAt: bootAuthStart ?? bootSnap.timestampMs, targetEl: bootTail });
    } else {
      restoreCompletedBadges();
    }

    ctx.cleanup(() => {
      if (rtSlotAlignRaf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(rtSlotAlignRaf);
      clearTimeout(saveTimer);
      clearTimeout(generatingStopDebounce);
      clearTimerInterval(active);
      active = null;
      runningByConv.clear();
      postThinkingFloorByConv.clear();
      pendingCompletedByConv.clear();
      lastFinishedByConv.clear();
      lastSendAtByConv.clear();
      document.querySelectorAll?.(`.${TIMER_BADGE_CLASS}, .${TIMER_SLOT_CLASS}`).forEach((el) => el.remove());
    });
  },
});
