import { definePlugin } from "../../shims/types";
import { h } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { toMarkdown } from "../../../../src/lib/markdown";
import { readableText, type GeminiApi } from "../gemini";
import { sameConversationId } from "../gemini/generationState";
import type { MenusApi } from "../menus";
import { getRelayThinkingPatchEpoch } from "../taskThinking/taskThinkingSubmenu";
import { resolveModelTimestampStart } from "../messageTimestamps/anchor";
import {
  extractIdsFromGrf1,
  getModelCatalog,
  getReplyModel,
  isNonThinkingStandardSuppression,
  normalizeResponseId,
  normalizeThinkingLevel,
  recordModelCapture,
  resolveModelLabel,
  stripModelThinkingSuffix,
  type ModelCaptureResult,
  type ModelLabelFormat,
  type ReplyModelInfo,
} from "./parseModelInfo";

const BADGE_CLASS = "ggpp-reply-model";
export const FALLBACK_ACTION_BAR_CLASS = "ggpp-fallback-action-bar";

const COPY_STRIP_NOISE_SEL = [
  "[data-ggpp-own]",
  "[class*='ggpp-']",
  "[id^='ggpp-']",
  "model-thoughts",
  "thinking-overlay",
  "spark-thinking-steps",
  "[data-testid^='spark-thinking-steps']",
  "[data-testid='chat-turn-thinking']",
  "[data-testid='subagent-status']",
  "message-actions",
  "[data-testid='chat-response-action-bar']",
  "button",
  "mat-icon",
  "gem-icon",
  "svg",
  ".google-symbols",
  ".lumi-symbols",
  ".material-icons",
  ".material-symbols-outlined",
  ".material-symbols-rounded",
  "script",
  "style",
  ".sr-only",
  ".cdk-visually-hidden",
  ".visually-hidden",
  "[hidden]",
  "[aria-hidden='true']",
  "[style*='font-variation-settings']",
  "sources-carousel-inline",
  "source-footnote",
].join(", ");

const RICH_REPLY_CONTENT_SEL = [
  "img",
  "video",
  "audio",
  "canvas",
  "iframe",
  "table",
  "pre",
  "inline-preview",
  "immersive-entry-chip",
  "[data-testid*='immersive' i]",
  "[data-test-id*='immersive' i]",
  "[data-testid*='attachment' i]",
  "[data-testid*='artifact' i]",
  "gem-banner",
  "tool-call-confirmation",
  "tool-confirmation",
  "mcp-tool-confirmation",
  "extension-confirmation",
  "mcp-tool-consent-card",
  "[data-testid*='consent-card' i]",
  "[data-test-id*='consent-card' i]",
  "[data-testid*='tool-confirmation' i]",
  "[data-test-id*='tool-confirmation' i]",
  "[data-testid='vega-consent-bubble']",
  "[data-vega-card-slot='consent-card']",
  "[data-testid='subagents-status-row']",
  "[data-test-id='subagents-status-row']",
  "[data-testid='subagent-status']",
  "spark-thinking-steps .thinking-header.done",
  "spark-thinking-steps",
  "model-thoughts",
  "[data-testid='structured-thinking-card']",
  "[data-test-id='structured-thinking-card']",
  "[data-testid='chat-turn-thinking']",
  "[data-test-id='chat-turn-thinking']",
  ".error-message",
  ".response-error",
  "[data-test-id='error-message']",
  "[data-testid='error-message']",
].join(", ");

function countNativeActionButtons(
  container: { querySelectorAll?(selectors: string): ArrayLike<unknown> } | null | undefined,
): number {
  if (!container || typeof container.querySelectorAll !== "function") return 0;
  const list = container.querySelectorAll("button, [role='button']");
  let count = 0;
  for (let i = 0; i < list.length; i++) {
    const btn = list[i] as {
      classList?: { contains?(c: string): boolean };
      getAttribute?(k: string): string | null;
    } | null;
    const cls = btn?.getAttribute?.("class") ?? "";
    if (
      btn?.classList?.contains?.("ggpp-star-btn") ||
      (btn as { hasAttribute?(k: string): boolean } | null)?.hasAttribute?.("data-ggpp-own") ||
      /\bggpp-(?:star-btn|fallback-(?:copy|like|dislike|feedback)-btn|rmc-empty-trigger)\b/.test(cls)
    ) {
      continue;
    }
    count++;
  }
  return count;
}

/** Extract clean Markdown/plain text from a settled reply, stripping thinking chrome, GG++ nodes, and duplicate KaTeX trees. */
export function extractCleanReplyCopyText(response: Element | null | undefined): string {
  if (!response) return "";
  const contentRoot =
    response.querySelector?.("[data-model-response-turn-id]") ??
    response.querySelector?.("message-content .markdown-main-panel") ??
    response.querySelector?.("message-content .markdown") ??
    response.querySelector?.("message-content") ??
    null;

  if (!contentRoot) return "";

  if (typeof contentRoot.cloneNode === "function") {
    try {
      const clone = contentRoot.cloneNode(true) as HTMLElement;
      clone.querySelectorAll?.(COPY_STRIP_NOISE_SEL).forEach((n) => n.remove());
      const md = toMarkdown(clone);
      if (md) return md;
      clone.querySelectorAll?.(".code-block-decoration, [data-suppress-highlight-to-ask]").forEach((n) => n.remove());
      return (clone.textContent ?? "").trim();
    } catch {
      /* fall back to lightweight extraction for minimal test stubs */
    }
  }

  return (contentRoot.textContent ?? "").trim();
}

async function writeReplyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall back to execCommand */
  }
  try {
    if (typeof document === "undefined" || !document.body) return false;
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;top:-9999px;left:-9999px;opacity:0;pointer-events:none;";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand?.("copy") ?? false;
    ta.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

/** Place the model badge consistently at the trailing end of the action host (after any inline Star button, before `.spacer` when present). */
export function placeModelBadge(host: HTMLElement, badge: HTMLElement): void {
  const spacer = host.querySelector<HTMLElement>(".spacer");
  if (spacer && spacer.parentElement === host) {
    if (badge.parentElement !== host || badge.nextElementSibling !== spacer) {
      spacer.before(badge);
    }
    return;
  }
  const star = host.querySelector<HTMLElement>(".ggpp-star-btn");
  if (star && star.parentElement === host) {
    if (badge.parentElement === host) {
      let cur = star.nextElementSibling;
      let isAfterStar = false;
      while (cur) {
        if (cur === badge) {
          isAfterStar = true;
          break;
        }
        cur = cur.nextElementSibling;
      }
      if (isAfterStar) return;
    }
    host.append(badge);
    return;
  }
  if (badge.parentElement !== host) {
    host.append(badge);
  }
}

export function responseIdOfElement(message: Element | null | undefined): string | null {
  if (!message) return null;
  const directCandidates = [
    message.getAttribute?.("data-model-response-turn-id"),
    message.getAttribute?.("data-response-id"),
    message.getAttribute?.("data-message-id"),
    message.getAttribute?.("data-turn-id"),
    (message as HTMLElement).id,
    message.querySelector<HTMLElement>("[data-model-response-turn-id]")?.getAttribute?.("data-model-response-turn-id"),
    message.closest<HTMLElement>("[data-model-response-turn-id]")?.getAttribute?.("data-model-response-turn-id"),
    message.querySelector<HTMLElement>("[data-response-id]")?.getAttribute?.("data-response-id"),
    message.querySelector<HTMLElement>("[data-message-id]")?.getAttribute?.("data-message-id"),
    message.querySelector<HTMLElement>("[data-turn-id]")?.getAttribute?.("data-turn-id"),
    message.closest<HTMLElement>("[data-turn-id]")?.getAttribute?.("data-turn-id"),
  ];
  for (const raw of directCandidates) {
    if (!raw) continue;
    const rid = normalizeResponseId(raw);
    if (rid) return rid;
  }
  const mc = message.querySelector<HTMLElement>("message-content[id]");
  if (mc?.id) {
    const rid = normalizeResponseId(mc.id);
    if (rid) return rid;
  }
  const inner = message.querySelector<HTMLElement>("[id*='r_']");
  if (inner?.id) {
    const rid = normalizeResponseId(inner.id);
    if (rid) return rid;
  }
  const conv = message.closest<HTMLElement>(
    ".conversation-container[id], [data-testid='latest-turn-exchange'][id], [id*='r_'], article > div > div[id]",
  );
  if (conv?.id) {
    const rid = normalizeResponseId(conv.id);
    if (rid) return rid;
  }
  const turn = message.closest<HTMLElement>(
    ".conversation-container, [data-testid='latest-turn-exchange'], [data-turn-id], article[aria-label='Conversation'] > div > div[id], article > div > div[id]",
  );
  if (turn && turn !== message) {
    const turnResponses = turn.querySelectorAll?.("[data-model-response-turn-id], model-response, [data-test-id='model-response'], [data-testid='model-response']");
    if (!turnResponses || turnResponses.length <= 1) {
      const siblingTurnId =
        turn.querySelector<HTMLElement>("[data-model-response-turn-id]")?.getAttribute?.("data-model-response-turn-id") ??
        turn.querySelector<HTMLElement>("[data-response-id]")?.getAttribute?.("data-response-id") ??
        turn.querySelector<HTMLElement>("[data-message-id]")?.getAttribute?.("data-message-id") ??
        turn.querySelector<HTMLElement>("message-content[id]")?.id;
      const rid = normalizeResponseId(siblingTurnId);
      if (rid) return rid;
    }
  }
  const jslogRaw =
    message.getAttribute?.("jslog") ??
    message.closest?.<HTMLElement>("[jslog*='BardVeMetadataKey']")?.getAttribute?.("jslog");
  if (jslogRaw) {
    const b64Match = jslogRaw.match(/BardVeMetadataKey:([A-Za-z0-9+/=_-]+)/);
    if (b64Match?.[1]) {
      try {
        const b64 = b64Match[1].replace(/-/g, "+").replace(/_/g, "/");
        const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
        const decoded = typeof atob === "function" ? atob(padded) : Buffer.from(padded, "base64").toString("latin1");
        const hit = decoded.match(/"((?:r|rc)_[0-9a-f]{8,})"/i)?.[1];
        const rid = normalizeResponseId(hit);
        if (rid) return rid;
      } catch {
        /* ignore malformed jslog */
      }
    }
  }
  return null;
}

const relayCatalogSyncedSources = new WeakMap<object, number>();
const relayThinkingTitlesCache = new WeakMap<
  object,
  { len: number; epoch: number; byModeAndLevel: Map<string, string>; byLevelFallback: Map<string, string> }
>();
const fiberRelayEnvCache = new WeakMap<object, any>();

function extractRelayEnvFromProps(mp: any): any {
  if (!mp || typeof mp !== "object") return null;
  const candidates = [
    mp.queryRef?.environment,
    mp.initialQueryRef?.environment,
    mp.environment,
    mp.relayEnvironment,
    mp.value?.environment,
    mp.value,
  ];
  for (const c of candidates) {
    if (c && typeof c === "object" && typeof c.getStore === "function") return c;
  }
  return null;
}

function unwrapHostElement(el: Element): any {
  try {
    const wrapped = (el as unknown as { wrappedJSObject?: unknown }).wrappedJSObject;
    if (wrapped && (typeof wrapped === "object" || typeof wrapped === "function")) return wrapped;
  } catch {
    /* ignore Xray errors */
  }
  return el;
}

function getReactFiberFromNode(el: Element | null | undefined): any {
  if (!el) return null;
  const host = unwrapHostElement(el);
  try {
    for (const k of Object.keys(host)) {
      if (k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")) {
        return host[k] ?? null;
      }
    }
  } catch {
    /* ignore cross-compartment errors */
  }
  return null;
}

function syncRelayBardModeCatalog(source: any): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  if (!source || typeof source.getRecordIDs !== "function" || typeof source.get !== "function") return out;
  try {
    const ids = source.getRecordIDs();
    const idsLen = typeof ids?.length === "number" ? ids.length : 0;
    const prevLen = relayCatalogSyncedSources.get(source) ?? -1;
    if (prevLen === idsLen) return out;
    relayCatalogSyncedSources.set(source, idsLen);
    for (let i = 0; i < idsLen; i++) {
      const id = ids[i];
      if (typeof id !== "string") continue;
      const rec = source.get(id);
      if (!rec || typeof rec !== "object") continue;
      if (
        rec.__typename !== "assistant_lamda_ClientBardModeConfig" &&
        typeof rec.fullModeName !== "string" &&
        typeof rec.titleForPicker !== "string"
      ) {
        continue;
      }
      const modeId = typeof rec.id === "string" ? rec.id.trim().toLowerCase() : "";
      if (!/^[0-9a-f]{12,}$/i.test(modeId)) continue;
      const rawName =
        (typeof rec.fullModeName === "string" && rec.fullModeName.trim()) ||
        (typeof rec.modeName === "string" && rec.modeName.trim()) ||
        (typeof rec.titleForPicker === "string" && rec.titleForPicker.trim()) ||
        (typeof rec.title === "string" && rec.title.trim()) ||
        "";
      if (rawName && rawName.length <= 80 && !/^[0-9a-f]{12,}$/i.test(rawName)) {
        out.push([modeId, rawName]);
      }
    }
  } catch {
    /* ignore Relay internal access errors */
  }
  return out;
}

function resolveRelayThinkingTitle(source: any, modeCategory: string | undefined, thinkingLevel: string | undefined): string | undefined {
  if (!source || !thinkingLevel || typeof source.getRecordIDs !== "function" || typeof source.get !== "function") return undefined;
  const normCat = modeCategory ? modeCategory.trim().toUpperCase() : "";
  if (normCat === "MODE_CATEGORY_FLASH_LITE" && thinkingLevel === "THINKING_LEVEL_STANDARD") return undefined;
  try {
    const ids = source.getRecordIDs();
    const idsLen = typeof ids?.length === "number" ? ids.length : 0;
    const epoch = getRelayThinkingPatchEpoch(source);
    let cached = relayThinkingTitlesCache.get(source);
    if (!cached || cached.len !== idsLen || cached.epoch !== epoch) {
      const byModeAndLevel = new Map<string, string>();
      const priorityByModeAndLevel = new Map<string, number>();
      const byLevelFallback = new Map<string, string>();
      const priorityByLevelFallback = new Map<string, number>();
      for (let i = 0; i < idsLen; i++) {
        const id = ids[i];
        if (typeof id !== "string") continue;
        const rec = source.get(id);
        if (!rec || typeof rec !== "object") continue;
        if (rec.__typename !== "assistant_lamda_ClientGeminiModePolicy_Configs") continue;
        const modeRec = rec.modeConfig?.__ref ? source.get(rec.modeConfig.__ref) : null;
        const cat = typeof modeRec?.modeCategory === "string" ? modeRec.modeCategory.trim().toUpperCase() : "";
        if (!cat) continue;
        // Use indexed length check instead of Array.isArray so Firefox/Zen Xray-waived Arrays work cleanly.
        const rawRefs = rec.thinkingLevelConfigs?.__refs;
        const refsLen = typeof rawRefs?.length === "number" ? rawRefs.length : 0;
        const priority = refsLen >= 2 ? 2 : 1;
        const fallbackPriority =
          refsLen >= 3 ? 4 : refsLen === 2 ? 3 : cat === "MODE_CATEGORY_PRO" || cat === "MODE_CATEGORY_FAST" ? 2 : 1;
        for (let j = 0; j < refsLen; j++) {
          const ref = rawRefs[j];
          if (typeof ref !== "string") continue;
          const tlRec = source.get(ref);
          if (!tlRec || typeof tlRec !== "object") continue;
          const lvl = normalizeThinkingLevel(tlRec.thinkingLevel);
          const title = typeof tlRec.title === "string" ? tlRec.title.trim() : "";
          if (!lvl || !title || title.length > 40) continue;
          const mapKey = `${cat}:${lvl}`;
          const prevPrio = priorityByModeAndLevel.get(mapKey) ?? 0;
          if (priority > prevPrio) {
            byModeAndLevel.set(mapKey, title);
            priorityByModeAndLevel.set(mapKey, priority);
          }
          const prevFallbackPrio = priorityByLevelFallback.get(lvl) ?? 0;
          if (fallbackPriority > prevFallbackPrio) {
            byLevelFallback.set(lvl, title);
            priorityByLevelFallback.set(lvl, fallbackPriority);
          }
        }
      }
      cached = { len: idsLen, epoch, byModeAndLevel, byLevelFallback };
      relayThinkingTitlesCache.set(source, cached);
    }
    if (normCat) {
      return cached.byModeAndLevel.get(`${normCat}:${thinkingLevel}`) ?? cached.byLevelFallback.get(thinkingLevel);
    }
    return cached.byLevelFallback.get(thinkingLevel);
  } catch {
    /* ignore Relay internal access errors */
  }
  return undefined;
}

/**
 * Extract authoritative per-turn model attribution directly from Neon Island's React fiber
 * (`turn.thinking.modelName` / `turnRef` + Relay `RecordSource` `assistant_lamda_ClientSavedGenerateResponse.modelAttributionName`).
 * Covers SSR-hydrated, GraphQL-loaded, and SPA-cached conversations even when zero legacy `batchexecute` RPCs fired.
 */
export function extractIslandRelayModelInfo(message: Element | null | undefined): ReplyModelInfo | null {
  if (!message) return null;
  let bar: Element | null = null;
  try {
    bar =
      (typeof (message as HTMLElement).matches === "function" &&
      (message as HTMLElement).matches("[data-testid='chat-response-action-bar']")
        ? message
        : message.querySelector?.("[data-testid='chat-response-action-bar']")) ?? null;
  } catch {
    /* minimal test stub */
  }
  const startFiber = getReactFiberFromNode(bar) ?? getReactFiberFromNode(message);
  if (!startFiber) return null;

  let cur = startFiber;
  let depth = 0;
  let turnObj: any = null;
  let turnRefObj: any = null;
  let turnIdOverride: string | null = null;
  let relayEnv: any = null;
  const visitedFibers: object[] = [];

  while (cur && depth < 400) {
    if (typeof cur === "object") {
      visitedFibers.push(cur);
      if (!relayEnv && fiberRelayEnvCache.has(cur)) {
        relayEnv = fiberRelayEnvCache.get(cur);
      }
    }
    const mp = cur.memoizedProps;
    if (mp && typeof mp === "object") {
      if (!turnObj && mp.turn && typeof mp.turn === "object") turnObj = mp.turn;
      if (!turnRefObj && mp.turnRef && typeof mp.turnRef === "object") turnRefObj = mp.turnRef;
      if (!turnIdOverride && typeof mp.turnIdOverride === "string") turnIdOverride = mp.turnIdOverride;
      if (!relayEnv) {
        relayEnv = extractRelayEnvFromProps(mp);
      }
    }
    if (turnRefObj && turnIdOverride && relayEnv) break;
    cur = cur.return;
    depth++;
  }
  if (relayEnv) {
    for (const f of visitedFibers) fiberRelayEnvCache.set(f, relayEnv);
  }

  const candidateIds = new Set<string>();
  const addId = (raw: unknown) => {
    if (typeof raw !== "string" || !raw) return;
    const norm = normalizeResponseId(raw);
    if (norm) candidateIds.add(norm);
  };
  addId(responseIdOfElement(message));
  addId(turnIdOverride);
  addId(turnObj?.identity?.responseId);
  addId(turnObj?.identity?.requestId);
  addId(turnObj?.id);
  addId(turnRefObj?.currentTurnIdentifiers?.requestId);
  addId(turnRefObj?.oxygenTurn?.__id);
  addId(turnRefObj?.response?.selectedResponseId);

  const tid =
    (typeof turnRefObj?.__id === "string" && turnRefObj.__id) ||
    (typeof turnRefObj?.id === "string" && turnRefObj.id) ||
    "";
  if (tid) {
    for (const gid of extractIdsFromGrf1(tid)) candidateIds.add(gid);
  }

  let modelName: string | undefined;
  let modelId: string | undefined;
  let thinkingLevel: string | undefined;
  let thinkingLevelLabel: string | undefined;
  let resolvedModeCategory: string | undefined;
  const pickStr = (v: unknown) => (typeof v === "string" && v.trim() && v.trim().length <= 80 ? v.trim() : undefined);
  const pickHex = (v: unknown) =>
    typeof v === "string" && /^[0-9a-f]{12,}$/i.test(v.trim()) ? v.trim().toLowerCase() : undefined;

  modelName =
    pickStr(turnObj?.thinking?.modelName) ??
    pickStr(turnObj?.response?.modelAttributionName) ??
    pickStr(turnObj?.modelAttributionName) ??
    pickStr(turnObj?.modelName) ??
    pickStr(turnRefObj?.response?.modelAttributionName);
  modelId = pickHex(turnRefObj?.response?.responseBardModeId) ?? pickHex(turnRefObj?.request?.bardModeId);
  thinkingLevel =
    normalizeThinkingLevel(turnObj?.thinking?.thinkingLevel) ??
    normalizeThinkingLevel(turnObj?.response?.thinkingLevel) ??
    normalizeThinkingLevel(turnRefObj?.response?.thinkingLevel) ??
    normalizeThinkingLevel(turnRefObj?.request?.thinkingLevel);
  resolvedModeCategory =
    pickStr(turnObj?.response?.resolvedModeCategory) ?? pickStr(turnRefObj?.response?.resolvedModeCategory);

  const respDirectStoreId =
    typeof turnRefObj?.response?.__id === "string" ? turnRefObj.response.__id : "";
  let catalog: Array<[string, string]> = [];
  if (relayEnv && (tid || respDirectStoreId)) {
    try {
      const source = relayEnv.getStore?.()?.getSource?.();
      if (source && typeof source.get === "function") {
        catalog = syncRelayBardModeCatalog(source);
        const rec = tid ? source.get(tid) : null;
        if (rec && typeof rec === "object") {
          const oxRef = rec.oxygenTurn?.__ref;
          addId(oxRef);
          const ctRec = rec.currentTurnIdentifiers?.__ref ? source.get(rec.currentTurnIdentifiers.__ref) : null;
          addId(ctRec?.requestId);
        }
        const respRefId = rec?.response?.__ref || respDirectStoreId;
        const reqRefId = rec?.request?.__ref || (typeof turnRefObj?.request?.__id === "string" ? turnRefObj.request.__id : "");
        const respRec = respRefId ? source.get(respRefId) : null;
        const reqRec = reqRefId ? source.get(reqRefId) : null;
        if (respRec && typeof respRec === "object") {
          addId(respRec.selectedResponseId);
          modelName = modelName ?? pickStr(respRec.modelAttributionName);
          modelId = modelId ?? pickHex(respRec.responseBardModeId);
          thinkingLevel = thinkingLevel ?? normalizeThinkingLevel(respRec.thinkingLevel ?? respRec.appliedThinkingLevel);
          resolvedModeCategory = resolvedModeCategory ?? pickStr(respRec.resolvedModeCategory);
        }
        if (reqRec && typeof reqRec === "object") {
          modelId = modelId ?? pickHex(reqRec.bardModeId);
          thinkingLevel = thinkingLevel ?? normalizeThinkingLevel(reqRec.thinkingLevel);
        }
        if (
          isNonThinkingStandardSuppression({
            modelName,
            resolvedModeCategory,
            thinkingLevel,
          })
        ) {
          thinkingLevel = undefined;
          thinkingLevelLabel = undefined;
        } else if (thinkingLevel) {
          thinkingLevelLabel = resolveRelayThinkingTitle(source, resolvedModeCategory, thinkingLevel);
        }
      }
    } catch {
      /* ignore Relay store read errors */
    }
  }

  if (
    isNonThinkingStandardSuppression({
      modelName,
      resolvedModeCategory,
      thinkingLevel,
    })
  ) {
    thinkingLevel = undefined;
    thinkingLevelLabel = undefined;
  }

  if (!modelName && !modelId) {
    if (catalog.length) recordModelCapture({ replies: [], catalog });
    return null;
  }

  const primaryId = [...candidateIds][0] ?? "";
  const replies: ReplyModelInfo[] = [...candidateIds].map((responseId) => ({
    responseId,
    modelName,
    modelId,
    thinkingLevel,
    thinkingLevelLabel,
    inferred: false,
  }));
  if (replies.length || catalog.length) {
    recordModelCapture({ replies, catalog });
  }
  return (
    (primaryId ? getReplyModel(primaryId) : undefined) ?? {
      responseId: primaryId,
      modelName,
      modelId,
      thinkingLevel,
      thinkingLevelLabel,
      inferred: false,
    }
  );
}

/** Extract model metadata from an already-rendered badge or native data-model-* attributes on the response DOM. */
export function extractDomModelInfo(message: Element | null | undefined): ReplyModelInfo | null {
  if (!message) return null;
  const turn = message.closest?.<HTMLElement>(
    ".conversation-container, [data-testid='latest-turn-exchange'], [data-turn-id], article[aria-label='Conversation'] > div > div[id], article > div > div[id]",
  );
  const turnResponses = turn?.querySelectorAll?.("model-response, [data-test-id='model-response'], [data-testid='model-response']");
  const singleTurn = !turnResponses || turnResponses.length <= 1 ? turn : null;
  const badge =
    message.querySelector?.<HTMLElement>(`.${BADGE_CLASS}`) ??
    (message.nextElementSibling?.classList?.contains?.(FALLBACK_ACTION_BAR_CLASS)
      ? message.nextElementSibling.querySelector?.<HTMLElement>(`.${BADGE_CLASS}`)
      : null) ??
    singleTurn?.querySelector?.<HTMLElement>(`.${BADGE_CLASS}`);
  if (badge) {
    const titleStr = (badge.getAttribute?.("data-ggpp-tooltip") || badge.title || badge.getAttribute?.("title") || "").trim();
    const titleMatch = titleStr.match(/^used\s+(.+?)\s+model$/i) ?? titleStr.match(/^(?:已使用|使用)\s*(.+?)\s*模型$/);
    const raw = (titleMatch?.[1] ?? badge.textContent ?? "").trim();
    if (raw && raw.length <= 60) {
      const { baseName, extractedLabel } = stripModelThinkingSuffix(raw);
      return {
        responseId: responseIdOfElement(message) ?? "",
        modelName: baseName || raw,
        ...(extractedLabel ? { thinkingLevelLabel: extractedLabel } : {}),
        inferred: true,
      };
    }
  }
  const attrSel = "[data-model-name], [data-model-display-name], [data-model-slug], [data-model-id]";
  const hasAttr =
    message.getAttribute?.("data-model-name") ||
    message.getAttribute?.("data-model-display-name") ||
    message.getAttribute?.("data-model-slug") ||
    message.getAttribute?.("data-model-id");
  const attrHost = hasAttr
    ? message
    : message.querySelector?.<HTMLElement>(attrSel) ?? message.closest?.<HTMLElement>(attrSel);
  if (attrHost) {
    const modelName =
      (attrHost.getAttribute?.("data-model-display-name") || attrHost.getAttribute?.("data-model-name") || "").trim() ||
      undefined;
    const modelSlug = (attrHost.getAttribute?.("data-model-slug") || "").trim() || undefined;
    const modelId = (attrHost.getAttribute?.("data-model-id") || "").trim().toLowerCase() || undefined;
    if (modelName || modelSlug || modelId) {
      return { responseId: responseIdOfElement(message) ?? "", modelName, modelSlug, modelId };
    }
  }
  return null;
}

const PICKER_ICON_NOISE_SEL = [
  "mat-icon",
  "gem-icon",
  "svg",
  ".google-symbols",
  ".lumi-symbols",
  ".material-icons",
  ".material-symbols-outlined",
  ".material-symbols-rounded",
  "[aria-hidden='true']",
  "[data-ggpp-ms-chevron]",
  ".cdk-visually-hidden",
  ".sr-only",
  "script",
  "style",
  "[class*='ggpp-']",
  "[id^='ggpp-']",
].join(", ");

const PICKER_ARIA_PATTERNS = [
  /currently\s+(.+)$/i,
  /^(?:selected\s+model|model|mode)\s*[:：]\s*(.+)$/i,
  /^(?:所選模型|当前模型|目前模型|已选模型|模型)\s*[:：]\s*(.+)$/i,
];

/** Extract clean model name from the model picker trigger, stripping Material Symbols ligatures and thinking-level badges. */
export function extractPickerModelName(btn: Element | null | undefined): string | null {
  if (!btn) return null;
  const clean = (s: string) =>
    stripModelThinkingSuffix(
      s
        .replace(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/gi, " ")
        .replace(/[\u200b-\u200d\ufeff]/g, "")
        .replace(/\s+/g, " ")
        .trim(),
      { stripBareToken: true },
    ).baseName;

  let clone: Element | null = null;
  if (typeof btn.cloneNode === "function") {
    clone = btn.cloneNode(true) as Element;
    try {
      clone.querySelectorAll?.(PICKER_ICON_NOISE_SEL).forEach((n) => n.remove());
    } catch {
      /* ignore minimal test DOMs */
    }
    try {
      const bdis = clone.querySelectorAll ? Array.from(clone.querySelectorAll("bdi")) : [];
      if (bdis.length >= 2) {
        const primaryBdi = clean(bdis[0].textContent ?? "");
        if (primaryBdi && primaryBdi.length <= 40) return primaryBdi;
      }
    } catch {
      /* ignore minimal test DOMs */
    }
  }

  const aria = (btn.getAttribute?.("aria-label") ?? "").trim();
  for (const re of PICKER_ARIA_PATTERNS) {
    const m = aria.match(re);
    if (m?.[1]) {
      const cleanedAria = clean(m[1]);
      if (cleanedAria && cleanedAria.length <= 40) return cleanedAria;
    }
  }

  let raw = "";
  if (clone) {
    const parts: string[] = [];
    const walk = (n: Node) => {
      if (n.nodeType === 3) {
        const t = (n.textContent ?? "").trim();
        if (t) parts.push(t);
        return;
      }
      if (n.nodeType !== 1) return;
      const kids = (n as Element).childNodes;
      if (kids && typeof kids.length === "number") {
        for (let i = 0; i < kids.length; i++) walk(kids[i]);
        return;
      }
      const fb = (n.textContent ?? "").trim();
      if (fb) parts.push(fb);
    };
    walk(clone);
    raw = (parts.length ? parts.join(" ") : (clone.textContent ?? "")).trim();
  }
  if (!raw) raw = readableText(btn);
  const cleaned = clean(raw);
  return cleaned && cleaned.length <= 40 ? cleaned : null;
}

export const responseModelDef = {
  id: "responseModel",
  name: "ResponseModel",
  description: "Show which Gemini model generated each reply in the reply actions bar and its More (…) menu.",
  tags: ["Messages"],
  icon: I.brain,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-12-25",
  dependencies: ["gemini", "menus"],
  settings: {
    showInMenu: {
      type: "boolean",
      label: "Show in More (…) menu",
      description: "Show 'Used <model> model' at the bottom of each reply's More (…) menu.",
      default: true,
    },
    showInline: {
      type: "boolean",
      label: "Show in reply actions bar",
      description: "Display a subtle model badge next to each reply's action buttons.",
      default: true,
    },
    showThinkingLevel: {
      type: "boolean",
      label: "Show thinking level",
      description: "Append the reply's thinking level (e.g. Standard, Low, Medium, High, Deep Think) when reported by Gemini.",
      default: true,
    },
    format: {
      type: "select",
      label: "Inline label format",
      description: "How the inline badge formats the model name.",
      default: "name",
      options: [
        { value: "name", label: "Model name (e.g. Carbon · High)" },
        { value: "used", label: "Full phrase (Used Carbon (High) model)" },
        { value: "slug", label: "Model ID (e.g. gemini-4-carbon · High)" },
      ],
      showIf: (v) => !!v.showInline,
    },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const menus = ctx.use<MenusApi>("menus");

    ctx.css(`
      .${BADGE_CLASS} {
        display: inline-flex;
        align-items: center;
        margin-inline-start: 6px;
        padding: 2px 8px;
        border-radius: 999px;
        font: 400 12px/16px var(--ggpp-font, "Google Sans Text", sans-serif);
        color: var(--gem-sys-color--on-surface-variant, var(--ggpp-fg-2, #9aa0a6));
        background: color-mix(in srgb, currentColor 8%, transparent);
        white-space: nowrap;
        user-select: text;
        align-self: center;
      }
      body.ggpp-immersive-open .${BADGE_CLASS},
      body.ggpp-immersive-open .${FALLBACK_ACTION_BAR_CLASS} { display: none !important; }
      @media print { .${FALLBACK_ACTION_BAR_CLASS} { display: none !important; } }
      .enable-lr26-response-chrome-updates model-response message-actions,
      .enable-lr26-response-chrome-updates .message-actions-hover-boundary message-actions,
      .enable-lr26-response-chrome-updates .message-actions-hover-boundary .hide-action-bar,
      model-response message-actions,
      model-response .response-container-footer,
      model-response .actions-container-v2,
      model-response .buttons-container-v2,
      model-response message-actions.hide-action-bar,
      .message-actions-hover-boundary message-actions,
      .message-actions-hover-boundary .response-container-footer,
      .message-actions-hover-boundary .actions-container-v2,
      .message-actions-hover-boundary .buttons-container-v2,
      .message-actions-hover-boundary message-actions.hide-action-bar,
      .message-actions-hover-boundary .hide-action-bar,
      [data-testid="chat-response-action-bar"]:not([data-test-id="user-query"] *, [data-testid="user-query"] *),
      [data-test-id="chat-response-action-bar"]:not([data-test-id="user-query"] *, [data-testid="user-query"] *) {
        opacity: 1 !important;
        visibility: visible !important;
        pointer-events: auto !important;
      }
      .${FALLBACK_ACTION_BAR_CLASS} {
        display: flex;
        align-items: center;
        justify-content: flex-start;
        align-self: stretch;
        width: 100%;
        flex-wrap: wrap;
        gap: 0;
        min-height: 32px;
        margin-top: 4px;
        margin-inline-start: var(--ggpp-fb-optical, -6px);
        padding-inline-start: var(--ggpp-fb-start, 0px);
        box-sizing: border-box;
        opacity: 1;
        visibility: visible;
        pointer-events: auto;
      }
      .ggpp-fallback-copy-btn,
      .ggpp-fallback-feedback-btn {
        all: unset;
        pointer-events: auto;
        box-sizing: border-box;
        display: inline-grid;
        place-items: center;
        flex-shrink: 0;
        align-self: center;
        width: 32px;
        height: 32px;
        border-radius: 9999px;
        cursor: pointer;
        color: rgb(31, 31, 31);
        transition: opacity 0.15s ease, color 0.15s ease, background-color 0.15s ease;
      }
      .ggpp-fallback-feedback-btn[hidden] {
        display: none !important;
      }
      :where(body.dark-theme, html.dark-theme, html[data-color-scheme="dark"], :root[data-ggpp-theme="dark"], [data-root-style="dark"]) :is(.ggpp-fallback-copy-btn, .ggpp-fallback-feedback-btn),
      :where(declared-route-island-page[data-root-style="dark"], [data-chat-island-root][data-root-style="dark"]) :is(.ggpp-fallback-copy-btn, .ggpp-fallback-feedback-btn) {
        color: rgb(230, 230, 230);
      }
      :where(body.light-theme, html.light-theme, html[data-color-scheme="light"], :root[data-ggpp-theme="light"], [data-root-style="light"]) :is(.ggpp-fallback-copy-btn, .ggpp-fallback-feedback-btn),
      :where(declared-route-island-page[data-root-style="light"], [data-chat-island-root][data-root-style="light"]) :is(.ggpp-fallback-copy-btn, .ggpp-fallback-feedback-btn) {
        color: rgb(31, 31, 31);
      }
      .ggpp-fallback-copy-btn:hover,
      .ggpp-fallback-copy-btn:focus-visible,
      .ggpp-fallback-feedback-btn:hover,
      .ggpp-fallback-feedback-btn:focus-visible {
        color: var(--gem-sys-color--on-surface, var(--ggpp-fg, currentColor));
        background: var(--ggpp-hover, rgb(127 127 127 / 14%));
      }
      .ggpp-fallback-feedback-btn[aria-pressed="true"] {
        color: var(--gem-sys-color--primary, #1a73e8);
        background: color-mix(in srgb, var(--gem-sys-color--primary, #1a73e8) 14%, transparent);
      }
      :where(body.dark-theme, html.dark-theme, html[data-color-scheme="dark"], :root[data-ggpp-theme="dark"], [data-root-style="dark"]) .ggpp-fallback-feedback-btn[aria-pressed="true"],
      :where(declared-route-island-page[data-root-style="dark"], [data-chat-island-root][data-root-style="dark"]) .ggpp-fallback-feedback-btn[aria-pressed="true"] {
        color: var(--gem-sys-color--primary, #a8c7fa);
        background: color-mix(in srgb, var(--gem-sys-color--primary, #a8c7fa) 16%, transparent);
      }
      .ggpp-fallback-copy-glyph,
      .ggpp-fallback-feedback-glyph {
        font-family: "Luminous Symbols", "Google Symbols", "Material Symbols Outlined", "Material Symbols Rounded", "lumi-symbols", sans-serif !important;
        font-size: 20px;
        width: 20px;
        height: 20px;
        line-height: 20px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: currentColor;
        font-feature-settings: "liga";
        font-variation-settings: "FILL" 0, "GRAD" 0, "ROND" 100, "opsz" 20, "wght" 320;
        -webkit-font-smoothing: antialiased;
        user-select: none;
        pointer-events: none;
      }
      .ggpp-fallback-feedback-btn[aria-pressed="true"] .ggpp-fallback-feedback-glyph {
        font-variation-settings: "FILL" 1, "GRAD" 0, "ROND" 100, "opsz" 20, "wght" 400;
      }
      .ggpp-fallback-copy-glyph::before,
      .ggpp-fallback-feedback-glyph::before { content: attr(fonticon); }
      @media (prefers-reduced-motion: reduce) {
        .ggpp-fallback-copy-btn,
        .ggpp-fallback-feedback-btn { transition: none; }
      }
    `);

    // Soft fallback for brand-new or still-running replies (e.g. subagents running)
    // before StreamGenerate / hNvQHb delivers server-confirmed model metadata.
    let activePickerModel: string | null = null;
    let activePickerConvId: string | null = null;
    const inferredByElement = new WeakMap<Element, ReplyModelInfo>();
    // Prevent unbounded 400-fiber + Relay scans on replies where thinkingLevel is permanently absent/unspecified.
    const settledRelayCheckedRids = new Set<string>();
    const relayLookupAtByElement = new WeakMap<Element, number>();
    const fallbackBarByResponse = new WeakMap<Element, HTMLElement>();
    const mountedFallbackBars = new Set<HTMLElement>();
    const fallbackSettleTimers = new Map<Element, ReturnType<typeof setTimeout>>();
    const fallbackScheduling = new WeakSet<Element>();
    const readPickerModel = () => extractPickerModelName(gemini.q(gemini.SEL.modeButton));

    const USER_QUERY_SCOPE_SEL = "user-query, [data-test-id='user-query'], [data-testid='user-query']";

    const hasUsableNativeActionButtons = (bar: HTMLElement | null | undefined): bar is HTMLElement => {
      if (!bar) return false;
      if (countNativeActionButtons(bar) < 1) return false;
      if (typeof bar.querySelectorAll !== "function") return true;
      const list = bar.querySelectorAll<HTMLElement>("button, [role='button']");
      for (let i = 0; i < list.length; i++) {
        const btn = list[i];
        const cls = btn?.getAttribute?.("class") ?? "";
        if (
          btn?.classList?.contains?.("ggpp-star-btn") ||
          btn?.hasAttribute?.("data-ggpp-own") ||
          /\bggpp-(?:star-btn|fallback-(?:copy|like|dislike|feedback)-btn|rmc-empty-trigger|rmc-moved-inline)\b/.test(cls)
        ) {
          continue;
        }
        if ((btn as HTMLButtonElement).hidden || btn?.hasAttribute?.("hidden")) continue;
        if (typeof getComputedStyle === "function" && bar.isConnected === true) {
          try {
            if (getComputedStyle(btn).display === "none") continue;
          } catch {
            /* ignore synthetic test stubs */
          }
        }
        return true;
      }
      return false;
    };

    const findNativeActionBarForResponse = (response: Element): HTMLElement | null => {
      const inner = response.querySelector?.<HTMLElement>(gemini.SEL.responseActions) ?? null;
      if (hasUsableNativeActionButtons(inner)) return inner;
      let sib = (response as HTMLElement).nextElementSibling as HTMLElement | null;
      while (sib) {
        if (sib.matches?.(gemini.SEL.modelResponse) || sib.matches?.(USER_QUERY_SCOPE_SEL)) break;
        if (!sib.hasAttribute?.("data-ggpp-own") && !sib.classList?.contains?.(FALLBACK_ACTION_BAR_CLASS)) {
          if (sib.matches?.(gemini.SEL.responseActions) && hasUsableNativeActionButtons(sib)) return sib;
          const nested = sib.querySelector?.<HTMLElement>(gemini.SEL.responseActions) ?? null;
          if (nested && !nested.closest?.(USER_QUERY_SCOPE_SEL) && hasUsableNativeActionButtons(nested)) return nested;
        }
        sib = sib.nextElementSibling as HTMLElement | null;
      }
      const turnSel =
        gemini.SEL.conversationTurn || "[data-testid='latest-turn-exchange'], [data-turn-id], .conversation-container";
      const turnWrap = response.closest?.<HTMLElement>(turnSel) ?? response.parentElement;
      if (!turnWrap || turnWrap === response) return null;
      const siblingResponses = Array.from(turnWrap.querySelectorAll?.<HTMLElement>(gemini.SEL.modelResponse) ?? []);
      if (siblingResponses.length > 1) {
        if (typeof response.compareDocumentPosition !== "function") return null;
        const myIdx = siblingResponses.indexOf(response as HTMLElement);
        const nextResp = myIdx >= 0 ? siblingResponses[myIdx + 1] ?? null : null;
        const bars = Array.from(turnWrap.querySelectorAll?.<HTMLElement>(gemini.SEL.responseActions) ?? []);
        for (const cand of bars) {
          if (cand.closest?.(USER_QUERY_SCOPE_SEL) || !hasUsableNativeActionButtons(cand)) continue;
          const afterResp = Boolean(response.compareDocumentPosition(cand) & 4 /* DOCUMENT_POSITION_FOLLOWING */);
          const beforeNext =
            !nextResp || Boolean(cand.compareDocumentPosition(nextResp) & 4 /* DOCUMENT_POSITION_FOLLOWING */);
          if (afterResp && beforeNext) return cand;
        }
        return null;
      }
      const bar = turnWrap.querySelector?.<HTMLElement>(gemini.SEL.responseActions) ?? null;
      if (bar && bar.closest?.(USER_QUERY_SCOPE_SEL)) {
        return null;
      }
      return hasUsableNativeActionButtons(bar) ? bar : null;
    };

    const getFallbackBarForResponse = (response: Element): HTMLElement | null => {
      const tracked = fallbackBarByResponse.get(response);
      if (tracked && tracked.isConnected !== false && tracked.parentElement) return tracked;
      const innerFb = response.querySelector?.<HTMLElement>(`.${FALLBACK_ACTION_BAR_CLASS}`) ?? null;
      if (innerFb) {
        fallbackBarByResponse.set(response, innerFb);
        return innerFb;
      }
      const nextSib = (response as HTMLElement).nextElementSibling as HTMLElement | null;
      if (nextSib?.classList?.contains?.(FALLBACK_ACTION_BAR_CLASS)) {
        fallbackBarByResponse.set(response, nextSib);
        return nextSib;
      }
      return null;
    };

    const clearFallbackTimer = (response: Element) => {
      const t = fallbackSettleTimers.get(response);
      if (t !== undefined) {
        clearTimeout(t);
        fallbackSettleTimers.delete(response);
      }
    };

    const pickActionHost = (actions: HTMLElement): HTMLElement => {
      const firstChild = actions.matches?.("[data-testid='chat-response-action-bar']")
        ? (actions.firstElementChild as HTMLElement | null)
        : null;
      const islandHost =
        firstChild &&
        !firstChild.matches?.("button, [role='button'], svg") &&
        countNativeActionButtons(firstChild) >= 1
          ? firstChild
          : null;
      return (
        actions.querySelector?.<HTMLElement>(".buttons-container-v2") ??
        actions.querySelector?.<HTMLElement>(".actions-container-v2, .response-actions") ??
        islandHost ??
        actions
      );
    };

    const removeFallbackBar = (response: Element, nativeBar?: HTMLElement | null) => {
      clearFallbackTimer(response);
      const fb = getFallbackBarForResponse(response);
      fallbackBarByResponse.delete(response);
      if (!fb) return;
      mountedFallbackBars.delete(fb);
      unobserveFallbackAlignment(response, fb);
      if (nativeBar) {
        const nativeHost = pickActionHost(nativeBar);
        const starBtn = fb.querySelector?.<HTMLElement>(".ggpp-star-btn");
        if (starBtn) {
          const badge = nativeHost.querySelector?.<HTMLElement>(`.${BADGE_CLASS}`);
          const spacer = nativeHost.querySelector?.<HTMLElement>(".spacer");
          if (badge && badge.parentElement === nativeHost && typeof badge.before === "function") {
            badge.before(starBtn);
          } else if (spacer && spacer.parentElement === nativeHost && typeof spacer.before === "function") {
            spacer.before(starBtn);
          } else {
            nativeHost.append(starBtn);
          }
        }
        const badgeInFb = fb.querySelector?.<HTMLElement>(`.${BADGE_CLASS}`);
        if (badgeInFb) {
          placeModelBadge(nativeHost, badgeInFb);
        }
      }
      fb.remove();
    };

    const createFallbackCopyButton = (response: HTMLElement): HTMLElement => {
      const lang =
        (typeof document !== "undefined" ? document.documentElement?.lang : "") ||
        (typeof navigator !== "undefined" ? navigator.language : "") ||
        "";
      const isZh = /^zh\b/i.test(lang);
      const isZhTw = /^zh[-_](?:tw|hk|mo|hant)\b/i.test(lang);
      const copyLabel = isZh ? (isZhTw ? "複製回覆" : "复制回复") : "Copy response";
      const copiedLabel = isZh ? (isZhTw ? "已複製" : "已复制") : "Copied";
      const glyph = h("span", {
        class: "ggpp-fallback-copy-glyph notranslate lumi-symbols",
        "aria-hidden": "true",
        fonticon: "content_copy",
        "data-mat-icon-name": "content_copy",
      });
      let resetTimer: ReturnType<typeof setTimeout> | undefined;
      const copyBtn = h(
        "button",
        {
          class: "ggpp-fallback-copy-btn",
          type: "button",
          "aria-label": copyLabel,
          "data-ggpp-tooltip": copyLabel,
          "data-ggpp-tooltip-pos": "below",
          onclick: (e: Event) => {
            e.stopPropagation();
            const text = extractCleanReplyCopyText(response);
            if (!text) return;
            void writeReplyTextToClipboard(text).then((ok) => {
              if (!ok) return;
              clearTimeout(resetTimer);
              glyph.setAttribute("fonticon", "check");
              glyph.setAttribute("data-mat-icon-name", "check");
              copyBtn.setAttribute("aria-label", copiedLabel);
              copyBtn.setAttribute("data-ggpp-tooltip", copiedLabel);
              resetTimer = setTimeout(() => {
                glyph.setAttribute("fonticon", "content_copy");
                glyph.setAttribute("data-mat-icon-name", "content_copy");
                copyBtn.setAttribute("aria-label", copyLabel);
                copyBtn.setAttribute("data-ggpp-tooltip", copyLabel);
              }, 1600);
            });
          },
        },
        glyph,
      );
      return copyBtn;
    };

    const fallbackFeedbackByRid = new Map<string, "like" | "dislike">();
    const fallbackFeedbackByElement = new WeakMap<Element, "like" | "dislike">();

    const shouldShowFallbackLikeInline = (): boolean => {
      const kernel = ctx.tryUse?.<{
        isEnabled?: (id: string) => boolean;
        values?: (id: string) => Record<string, unknown>;
      }>("kernel");
      if (!kernel || typeof kernel.isEnabled !== "function") return false;
      if (!kernel.isEnabled("responseMenuCleaner")) return true;
      const vals = kernel.values?.("responseMenuCleaner") ?? {};
      const action =
        vals.likeAction === "keep" || vals.likeAction === "hide" || vals.likeAction === "menu"
          ? vals.likeAction
          : vals.moveLikeToMenu === false
            ? "keep"
            : "menu";
      return action === "keep";
    };

    const syncFallbackLikeVisibility = () => {
      const showLike = shouldShowFallbackLikeInline();
      const applyBtn = (likeBtn: HTMLElement) => {
        if ((likeBtn as HTMLButtonElement).hidden !== !showLike) {
          (likeBtn as HTMLButtonElement).hidden = !showLike;
        }
        if (!showLike) likeBtn.setAttribute("hidden", "");
        else likeBtn.removeAttribute("hidden");
      };
      for (const fb of mountedFallbackBars) {
        if (fb.isConnected === false) {
          mountedFallbackBars.delete(fb);
          continue;
        }
        const btn = fb.querySelector?.<HTMLElement>(".ggpp-fallback-like-btn");
        if (btn) applyBtn(btn);
      }
      if (typeof document !== "undefined") {
        for (const likeBtn of document.querySelectorAll?.<HTMLElement>(`.${FALLBACK_ACTION_BAR_CLASS} .ggpp-fallback-like-btn`) ?? []) {
          applyBtn(likeBtn);
        }
      }
    };

    ctx.on?.("settings:responseMenuCleaner", syncFallbackLikeVisibility);
    ctx.on?.("plugin:started", syncFallbackLikeVisibility);
    ctx.on?.("plugin:stopped", syncFallbackLikeVisibility);

    const createFallbackFeedbackButtons = (response: HTMLElement): [HTMLElement, HTMLElement] => {
      const lang =
        (typeof document !== "undefined" ? document.documentElement?.lang : "") ||
        (typeof navigator !== "undefined" ? navigator.language : "") ||
        "";
      const isZh = /^zh\b/i.test(lang);
      const isZhTw = /^zh[-_](?:tw|hk|mo|hant)\b/i.test(lang);
      const likeLabel = isZh ? (isZhTw ? "答得好" : "好回答") : "Good response";
      const dislikeLabel = isZh ? (isZhTw ? "有待加強" : "回应不好") : "Bad response";

      const getSavedVote = (): "like" | "dislike" | null => {
        const rid = responseIdOfElement(response);
        return (rid ? fallbackFeedbackByRid.get(rid) : undefined) ?? fallbackFeedbackByElement.get(response) ?? null;
      };
      const setSavedVote = (next: "like" | "dislike" | null) => {
        const rid = responseIdOfElement(response);
        if (next) {
          if (rid) fallbackFeedbackByRid.set(rid, next);
          fallbackFeedbackByElement.set(response, next);
        } else {
          if (rid) fallbackFeedbackByRid.delete(rid);
          fallbackFeedbackByElement.delete(response);
        }
      };

      const initialVote = getSavedVote();
      const showLike = shouldShowFallbackLikeInline();

      const likeGlyph = h("span", {
        class: "ggpp-fallback-feedback-glyph notranslate lumi-symbols",
        "aria-hidden": "true",
        fonticon: "thumb_up",
        "data-mat-icon-name": "thumb_up",
      });
      const dislikeGlyph = h("span", {
        class: "ggpp-fallback-feedback-glyph notranslate lumi-symbols",
        "aria-hidden": "true",
        fonticon: "thumb_down",
        "data-mat-icon-name": "thumb_down",
      });

      const likeBtn = h(
        "button",
        {
          class: "ggpp-fallback-feedback-btn ggpp-fallback-like-btn",
          type: "button",
          "data-ggpp-own": "1",
          "aria-label": likeLabel,
          "aria-pressed": initialVote === "like" ? "true" : "false",
          "data-ggpp-tooltip": likeLabel,
          "data-ggpp-tooltip-pos": "below",
          ...(showLike ? {} : { hidden: true }),
          onclick: (e: Event) => {
            e.stopPropagation();
            const next = getSavedVote() === "like" ? null : "like";
            setSavedVote(next);
            likeBtn.setAttribute("aria-pressed", next === "like" ? "true" : "false");
            dislikeBtn.setAttribute("aria-pressed", "false");
          },
        },
        likeGlyph,
      );
      if (!showLike) {
        (likeBtn as HTMLButtonElement).hidden = true;
        likeBtn.setAttribute("hidden", "");
      }

      const dislikeBtn = h(
        "button",
        {
          class: "ggpp-fallback-feedback-btn ggpp-fallback-dislike-btn",
          type: "button",
          "data-ggpp-own": "1",
          "aria-label": dislikeLabel,
          "aria-pressed": initialVote === "dislike" ? "true" : "false",
          "data-ggpp-tooltip": dislikeLabel,
          "data-ggpp-tooltip-pos": "below",
          onclick: (e: Event) => {
            e.stopPropagation();
            const next = getSavedVote() === "dislike" ? null : "dislike";
            setSavedVote(next);
            dislikeBtn.setAttribute("aria-pressed", next === "dislike" ? "true" : "false");
            likeBtn.setAttribute("aria-pressed", "false");
          },
        },
        dislikeGlyph,
      );

      return [likeBtn, dislikeBtn];
    };

    const createFallbackBar = (response: HTMLElement, includeCopyBtn = true): HTMLElement => {
      const rid = responseIdOfElement(response);
      const [likeBtn, dislikeBtn] = createFallbackFeedbackButtons(response);
      const bar = h(
        "div",
        {
          class: FALLBACK_ACTION_BAR_CLASS,
          "data-ggpp-own": "1",
          "data-ggpp-fallback-action-bar": "1",
          ...(rid ? { "data-ggpp-for-response": rid } : {}),
        },
        likeBtn,
        dislikeBtn,
        ...(includeCopyBtn ? [createFallbackCopyButton(response)] : []),
      );
      return bar;
    };

    const fallbackObservedEls = new Set<Element>();
    const syncFallbackBarAlignment = (response: Element, bar: HTMLElement) => {
      try {
        if (
          typeof response.getBoundingClientRect !== "function" ||
          typeof bar.getBoundingClientRect !== "function"
        ) {
          return;
        }
        const respRect = response.getBoundingClientRect();
        const barRect = bar.getBoundingClientRect();
        if (respRect.width <= 0 || barRect.width <= 0) return;

        const isRtl =
          typeof getComputedStyle === "function" &&
          (() => {
            try {
              return getComputedStyle(bar).direction === "rtl";
            } catch {
              return false;
            }
          })();
        if (isRtl) {
          bar.style?.removeProperty?.("--ggpp-fb-start");
          bar.style?.removeProperty?.("--ggpp-fb-optical");
          return;
        }
        const curOpticalRaw = bar.style?.getPropertyValue?.("--ggpp-fb-optical")?.trim() ?? "";
        const parsedOptical = curOpticalRaw !== "" ? parseFloat(curOpticalRaw) : Number.NaN;
        const effectiveOptical = Number.isFinite(parsedOptical) ? parsedOptical : -6;
        const barBaseLeft = barRect.left - effectiveOptical;

        const tsRaw = (response as HTMLElement).style?.getPropertyValue?.("--ggpp-ts-start")?.trim() ?? "";
        const parsedTs = tsRaw !== "" ? parseFloat(tsRaw) : Number.NaN;
        let innerOffset = Number.isFinite(parsedTs) && parsedTs > 0 ? parsedTs : null;
        if (innerOffset === null) {
          innerOffset =
            resolveModelTimestampStart(response as unknown as Parameters<typeof resolveModelTimestampStart>[0], respRect.left, {
              modelText: gemini.SEL?.modelText ?? ".markdown",
              thoughts: gemini.SEL?.thoughts ?? "model-thoughts",
            }) ?? (Number.isFinite(parsedTs) ? parsedTs : 0);
        }

        // First visible 32x32 icon button centers a 20x20 glyph ((32 - 20) / 2 = 6px).
        // Place the button box 6px left of the column start so the glyph edge sits flush at `respRect.left + innerOffset`.
        const targetBtnLeft = Math.round(respRect.left + innerOffset - 6);
        const delta = targetBtnLeft - Math.round(barBaseLeft);
        if (delta >= 0 && delta < barRect.width) {
          bar.style?.setProperty?.("--ggpp-fb-start", `${delta}px`);
          bar.style?.setProperty?.("--ggpp-fb-optical", "0px");
        } else {
          bar.style?.setProperty?.("--ggpp-fb-start", "0px");
          bar.style?.setProperty?.("--ggpp-fb-optical", `${Math.max(-12, Math.min(0, delta))}px`);
        }
      } catch {
        /* detached / stubbed test node */
      }
    };

    const syncAllFallbackBarAlignments = () => {
      for (const bar of mountedFallbackBars) {
        if (bar.isConnected === false) {
          mountedFallbackBars.delete(bar);
          continue;
        }
        const owner = resolveOwnerResponseForBar(bar);
        if (owner) syncFallbackBarAlignment(owner, bar);
      }
    };

    let fbAlignRaf = 0;
    const scheduleFallbackBarAlignments = () => {
      if (fbAlignRaf) return;
      if (typeof requestAnimationFrame === "function") {
        fbAlignRaf = requestAnimationFrame(() => {
          fbAlignRaf = 0;
          syncAllFallbackBarAlignments();
        });
      } else {
        syncAllFallbackBarAlignments();
      }
    };

    const fallbackAlignRo =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            scheduleFallbackBarAlignments();
          })
        : null;

    const observeFallbackAlignment = (response: Element, bar: HTMLElement) => {
      if (!fallbackAlignRo) return;
      try {
        if (!fallbackObservedEls.has(response)) {
          fallbackAlignRo.observe(response);
          fallbackObservedEls.add(response);
        }
        if (!fallbackObservedEls.has(bar)) {
          fallbackAlignRo.observe(bar);
          fallbackObservedEls.add(bar);
        }
      } catch {
        /* ignore non-DOM test stubs */
      }
    };

    const unobserveFallbackAlignment = (response: Element, bar: HTMLElement) => {
      if (!fallbackAlignRo) return;
      try {
        if (fallbackObservedEls.delete(response)) fallbackAlignRo.unobserve(response);
        if (fallbackObservedEls.delete(bar)) fallbackAlignRo.unobserve(bar);
      } catch {
        /* ignore */
      }
    };

    const ensureFallbackCopyMounted = (fb: HTMLElement, response: HTMLElement) => {
      if (fb.querySelector?.(".ggpp-fallback-copy-btn")) return;
      const copyBtn = createFallbackCopyButton(response);
      const dislikeBtn = fb.querySelector?.<HTMLElement>(".ggpp-fallback-dislike-btn");
      if (dislikeBtn && dislikeBtn.parentElement === fb && typeof dislikeBtn.after === "function") {
        dislikeBtn.after(copyBtn);
      } else {
        const anchor = fb.querySelector?.<HTMLElement>(`.ggpp-star-btn, .${BADGE_CLASS}`);
        if (anchor && anchor.parentElement === fb && typeof anchor.before === "function") {
          anchor.before(copyBtn);
        } else {
          fb.append(copyBtn);
        }
      }
    };

    const ensureActionBarForResponse = (
      response: HTMLElement,
      explicitNativeBar?: HTMLElement | null,
      settleDelayElapsed = false,
    ): HTMLElement | null => {
      const nativeCandidate =
        explicitNativeBar && !explicitNativeBar.classList?.contains?.(FALLBACK_ACTION_BAR_CLASS)
          ? explicitNativeBar
          : null;
      const nativeBar = hasUsableNativeActionButtons(nativeCandidate)
        ? nativeCandidate
        : findNativeActionBarForResponse(response);
      if (nativeBar) {
        removeFallbackBar(response, nativeBar);
        return nativeBar;
      }
      if (response.isConnected === false || !response.parentElement) {
        removeFallbackBar(response);
        return null;
      }
      const msgs = gemini.messages?.() ?? [];
      const lastMsg = msgs[msgs.length - 1];
      const allModels = gemini.qa?.(gemini.SEL.modelResponse) ?? [];
      const lastModelEl = allModels.length > 0 ? allModels[allModels.length - 1] : null;
      const hasFollowingTranscriptTurn = (() => {
        const turnSel =
          gemini.SEL.conversationTurn || "[data-testid='latest-turn-exchange'], [data-turn-id], .conversation-container";
        const turnWrap = response.closest?.<HTMLElement>(turnSel);
        let sib = (response as HTMLElement).nextElementSibling as HTMLElement | null;
        while (sib) {
          if (sib.matches?.(USER_QUERY_SCOPE_SEL) || sib.matches?.(gemini.SEL.modelResponse)) return true;
          sib = sib.nextElementSibling as HTMLElement | null;
        }
        let turnSib = turnWrap?.nextElementSibling as HTMLElement | null;
        while (turnSib) {
          if (
            turnSib.matches?.(USER_QUERY_SCOPE_SEL) ||
            turnSib.matches?.(gemini.SEL.modelResponse) ||
            turnSib.querySelector?.(`${USER_QUERY_SCOPE_SEL}, ${gemini.SEL.modelResponse}`)
          ) {
            return true;
          }
          turnSib = turnSib.nextElementSibling as HTMLElement | null;
        }
        return false;
      })();
      const isLatestTranscriptMessage =
        !hasFollowingTranscriptTurn &&
        (msgs.length > 0
          ? (lastMsg?.el as unknown) === response
          : !lastModelEl || (lastModelEl as unknown) === response);

      const hasActiveInnerThinking = Boolean(
        response.querySelector?.(
          "thinking-dots-animation, [data-testid*='thinking-dots' i], [data-test-id*='thinking-dots' i], [data-thinking-variant], [data-snowflake-stage], mat-spinner, lottie-animation",
        ),
      );
      const turnStatus = response.getAttribute?.("data-turn-status");
      const isSettledTurn =
        turnStatus !== null
          ? turnStatus === "settled"
          : response.tagName?.toLowerCase() === "model-response" &&
            !hasActiveInnerThinking &&
            (!isLatestTranscriptMessage || !gemini.isGenerating?.());
      const hasCopyText = Boolean(extractCleanReplyCopyText(response));
      const hasRichContent = !hasCopyText && Boolean(response.querySelector?.(RICH_REPLY_CONTENT_SEL));
      if (!isSettledTurn || (!hasCopyText && !hasRichContent)) {
        removeFallbackBar(response);
        return null;
      }

      const existingFb = getFallbackBarForResponse(response);
      if (existingFb && turnStatus === "settled") {
        if (hasCopyText) ensureFallbackCopyMounted(existingFb, response);
        syncFallbackBarAlignment(response, existingFb);
        clearFallbackTimer(response);
        return existingFb;
      }

      if (isLatestTranscriptMessage && gemini.isGenerating?.()) {
        removeFallbackBar(response);
        return null;
      }

      if (existingFb) {
        if (hasCopyText) ensureFallbackCopyMounted(existingFb, response);
        syncFallbackBarAlignment(response, existingFb);
        clearFallbackTimer(response);
        return existingFb;
      }

      if (isLatestTranscriptMessage && !settleDelayElapsed) {
        if (!fallbackSettleTimers.has(response) && !fallbackScheduling.has(response)) {
          fallbackScheduling.add(response);
          const scheduleFn = typeof ctx.setTimeout === "function" ? ctx.setTimeout.bind(ctx) : setTimeout;
          const handle = scheduleFn(() => {
            fallbackScheduling.delete(response);
            fallbackSettleTimers.delete(response);
            if (response.isConnected !== false) syncOne(response, undefined, true);
          }, 250);
          if (fallbackScheduling.has(response)) {
            fallbackScheduling.delete(response);
            fallbackSettleTimers.set(response, handle as ReturnType<typeof setTimeout>);
          }
        }
        return getFallbackBarForResponse(response);
      }

      clearFallbackTimer(response);
      const bar = createFallbackBar(response, hasCopyText);
      const legacyFooter = response.querySelector?.<HTMLElement>(".response-container-footer") ?? null;
      if (legacyFooter && typeof legacyFooter.append === "function") {
        legacyFooter.append(bar);
      } else if (typeof (response as any).after === "function") {
        (response as any).after(bar);
      } else {
        response.parentElement.append(bar);
      }
      fallbackBarByResponse.set(response, bar);
      mountedFallbackBars.add(bar);
      syncFallbackBarAlignment(response, bar);
      observeFallbackAlignment(response, bar);
      return bar;
    };

    const findActionBarForResponse = (response: Element): HTMLElement | null => {
      return findNativeActionBarForResponse(response) ?? getFallbackBarForResponse(response);
    };

    const resolveOwnerResponseForBar = (bar: HTMLElement): HTMLElement | null => {
      if (bar.closest?.(USER_QUERY_SCOPE_SEL)) return null;
      const direct = bar.closest?.<HTMLElement>(gemini.SEL.modelResponse);
      if (direct) return direct;
      let prev = bar.previousElementSibling as HTMLElement | null;
      while (prev) {
        if (prev.matches?.(gemini.SEL.modelResponse)) return prev;
        if (prev.matches?.(USER_QUERY_SCOPE_SEL)) return null;
        prev = prev.previousElementSibling as HTMLElement | null;
      }
      const turnSel =
        gemini.SEL.conversationTurn || "[data-testid='latest-turn-exchange'], [data-turn-id], .conversation-container";
      const turnWrap = bar.closest?.<HTMLElement>(turnSel) ?? bar.parentElement;
      if (!turnWrap) return null;
      const allInTurn = Array.from(turnWrap.querySelectorAll?.<HTMLElement>(gemini.SEL.modelResponse) ?? []);
      if (allInTurn.length > 1) {
        if (typeof bar.compareDocumentPosition === "function") {
          for (let i = allInTurn.length - 1; i >= 0; i--) {
            if (allInTurn[i].compareDocumentPosition(bar) & 4 /* DOCUMENT_POSITION_FOLLOWING */) {
              return allInTurn[i];
            }
          }
        }
        return null;
      }
      return allInTurn[0] ?? turnWrap.querySelector?.<HTMLElement>(gemini.SEL.modelResponse) ?? null;
    };

    const latestTurnModelResponses = (): HTMLElement[] => {
      const msgs = gemini.messages();
      const lastUserIdx = msgs.findLastIndex((m) => m.role === "user");
      return lastUserIdx >= 0
        ? msgs.slice(lastUserIdx + 1).filter((m) => m.role === "model").map((m) => m.el)
        : gemini.qa(gemini.SEL.modelResponse).slice(-1);
    };

    const currentInferredPickerModel = (): string | null => {
      const curConvId = gemini.route().conversationId;
      const sameConv =
        activePickerConvId === curConvId ||
        sameConversationId(activePickerConvId, curConvId) ||
        (activePickerConvId === null && !!curConvId);
      if (activePickerModel && sameConv) return activePickerModel;
      if (gemini.isGenerating?.()) return readPickerModel();
      return null;
    };

    const recordInferredForResponse = (el: Element, modelName: string): ReplyModelInfo => {
      const rid = responseIdOfElement(el);
      if (rid) {
        inferredByElement.delete(el);
        if (!getReplyModel(rid)) {
          recordModelCapture({ replies: [{ responseId: rid, modelName, inferred: true }], catalog: [] });
        }
        return getReplyModel(rid) ?? { responseId: rid, modelName, inferred: true };
      }
      const existing = inferredByElement.get(el);
      if (existing) return existing;
      const info: ReplyModelInfo = { responseId: "", modelName, inferred: true };
      inferredByElement.set(el, info);
      return info;
    };

    const resolveInfoFor = (
      message: Element | null | undefined,
      allowInfer = false,
      forMenu = false,
    ): ReplyModelInfo | null => {
      if (!message) return null;
      const showThinking = Boolean(ctx.settings.showThinkingLevel ?? true);
      const rid = responseIdOfElement(message);
      const isSettled =
        (!gemini.isGenerating?.() && Boolean(findActionBarForResponse(message))) ||
        message.getAttribute?.("data-turn-status") === "settled";

      if (rid) {
        const cached = getReplyModel(rid);
        if (cached && !cached.inferred) {
          inferredByElement.delete(message);
          if (!showThinking || (cached.thinkingLevel && cached.thinkingLevelLabel) || settledRelayCheckedRids.has(rid)) {
            return cached;
          }
          // Backfill missing thinkingLevel from Relay at most once when settled (and throttled while streaming).
          const now = Date.now();
          const lastAttempt = relayLookupAtByElement.get(message) ?? 0;
          if (!isSettled && lastAttempt > 0 && now - lastAttempt < 800) {
            return cached;
          }
          relayLookupAtByElement.set(message, now);
          const backfilled = extractIslandRelayModelInfo(message);
          if (isSettled) {
            if (settledRelayCheckedRids.size > 1024) settledRelayCheckedRids.clear();
            settledRelayCheckedRids.add(rid);
          }
          return getReplyModel(rid) ?? backfilled ?? cached;
        }
      }

      const now = Date.now();
      const lastAttempt = relayLookupAtByElement.get(message) ?? 0;
      let relayInfo: ReplyModelInfo | null = null;
      if (lastAttempt === 0 || isSettled || now - lastAttempt >= 400) {
        relayLookupAtByElement.set(message, now);
        relayInfo = extractIslandRelayModelInfo(message);
      }
      if (relayInfo) {
        inferredByElement.delete(message);
        const resolvedRid = rid ?? normalizeResponseId(relayInfo.responseId);
        if (isSettled && resolvedRid) {
          if (settledRelayCheckedRids.size > 1024) settledRelayCheckedRids.clear();
          settledRelayCheckedRids.add(resolvedRid);
        }
        return relayInfo;
      }

      if (rid) {
        const cached = getReplyModel(rid);
        if (cached) {
          inferredByElement.delete(message);
          return cached;
        }
        const elFallback = inferredByElement.get(message);
        if (elFallback?.modelName) {
          inferredByElement.delete(message);
          recordModelCapture({
            replies: [{ responseId: rid, modelName: elFallback.modelName, inferred: true }],
            catalog: [],
          });
          return getReplyModel(rid) ?? elFallback;
        }
      } else {
        const elFallback = inferredByElement.get(message);
        if (elFallback) return elFallback;
      }
      const domFallback = extractDomModelInfo(message);
      if (domFallback) return domFallback;
      if (!allowInfer) return null;
      const pickerModel = currentInferredPickerModel();
      if (pickerModel && latestTurnModelResponses().includes(message as HTMLElement)) {
        return recordInferredForResponse(message, pickerModel);
      }
      // When opening a finished reply's (...) menu on Island UI where net:models has no
      // cached entry (e.g. SSR-hydrated chat or uncaptured RPC), fall back to the active
      // picker model without polluting the shared cache or passive inline badges.
      if (forMenu) {
        const fallbackPicker = readPickerModel();
        if (fallbackPicker) {
          return { responseId: rid ?? "", modelName: fallbackPicker, inferred: true };
        }
      }
      return null;
    };

    const labelFor = (
      message: Element | null | undefined,
      fmt: ModelLabelFormat,
      allowInfer = false,
      forMenu = false,
    ): string | null => {
      const info = resolveInfoFor(message, allowInfer, forMenu);
      if (!info) return null;
      const showThinking = Boolean(ctx.settings.showThinkingLevel ?? true);
      return resolveModelLabel(info, getModelCatalog(), fmt, showThinking);
    };

    const isOwnBadgeOrPluginNode = (node: Node | null | undefined): boolean => {
      if (!node || typeof node !== "object") return false;
      const el =
        (node as Element).nodeType === 3
          ? (node as Node).parentElement
          : (node as HTMLElement);
      if (!el || typeof el.matches !== "function") return false;
      if (
        el.matches(`.${BADGE_CLASS}, .ggpp-star-btn, .ggpp-rmc-moved-item`) ||
        el.closest?.(`.${BADGE_CLASS}, .ggpp-star-btn, .ggpp-rmc-moved-item`)
      ) {
        return true;
      }
      return false;
    };

    const isSelfOnlyMutationBatch = (records: MutationRecord[]): boolean => {
      if (!records.length) return false;
      for (const r of records) {
        if (r.type === "attributes") return false;
        if (r.type === "characterData") {
          if (!isOwnBadgeOrPluginNode(r.target)) return false;
          continue;
        }
        if (r.type === "childList") {
          if (isOwnBadgeOrPluginNode(r.target)) continue;
          const total = r.addedNodes.length + r.removedNodes.length;
          if (total === 0) return false;
          for (let i = 0; i < r.addedNodes.length; i++) {
            if (!isOwnBadgeOrPluginNode(r.addedNodes[i])) return false;
          }
          for (let i = 0; i < r.removedNodes.length; i++) {
            if (!isOwnBadgeOrPluginNode(r.removedNodes[i])) return false;
          }
        }
      }
      return true;
    };

    const syncOne = (
      response: HTMLElement,
      explicitBar?: HTMLElement | null,
      settleDelayElapsed = false,
    ) => {
      const actions = ensureActionBarForResponse(response, explicitBar, settleDelayElapsed);
      const existing =
        response.querySelector<HTMLElement>(`.${BADGE_CLASS}`) ??
        actions?.querySelector<HTMLElement>(`.${BADGE_CLASS}`) ??
        getFallbackBarForResponse(response)?.querySelector<HTMLElement>(`.${BADGE_CLASS}`) ??
        null;
      if (!ctx.settings.showInline) {
        existing?.remove();
        return;
      }
      if (!actions) {
        existing?.remove();
        return;
      }
      const fmt = (ctx.settings.format as ModelLabelFormat) || "name";
      const showThinking = Boolean(ctx.settings.showThinkingLevel ?? true);
      const info = resolveInfoFor(response, true, false);
      const catalog = getModelCatalog();
      const text = resolveModelLabel(info, catalog, fmt, showThinking);
      if (!text) {
        existing?.remove();
        return;
      }
      const host = pickActionHost(actions);
      if (!host) return;
      const usedTitle = resolveModelLabel(info, catalog, "used", showThinking) ?? text;
      if (existing) {
        if (existing.textContent !== text) existing.textContent = text;
        if (existing.hasAttribute?.("title")) existing.removeAttribute?.("title");
        if (existing.getAttribute("data-ggpp-tooltip") !== usedTitle) {
          existing.setAttribute("data-ggpp-tooltip", usedTitle);
        }
        if (existing.getAttribute("data-ggpp-tooltip-pos") !== "below") {
          existing.setAttribute("data-ggpp-tooltip-pos", "below");
        }
        placeModelBadge(host, existing);
        return;
      }
      const badge = h(
        "span",
        { class: BADGE_CLASS, "data-ggpp-tooltip": usedTitle, "data-ggpp-tooltip-pos": "below" },
        text,
      );
      placeModelBadge(host, badge);
    };

    const syncAll = () => {
      for (const el of gemini.qa(gemini.SEL.modelResponse)) syncOne(el);
    };

    ctx.on("gemini:send", () => {
      activePickerModel = readPickerModel();
      activePickerConvId = gemini.route().conversationId;
    });

    ctx.on(
      "gemini:turn-restart",
      (payload?: {
        conversationId?: string | null;
        reason?: "edit" | "redo";
        userEl?: HTMLElement | null;
        modelEl?: HTMLElement | null;
      }) => {
        activePickerModel = readPickerModel();
        activePickerConvId = payload?.conversationId ?? gemini.route().conversationId;
        const affected = new Set<HTMLElement>();
        if (payload?.modelEl) affected.add(payload.modelEl);
        if (payload?.userEl) {
          const msgs = gemini.messages();
          const uIdx = msgs.findIndex(
            (m) => m.el === payload.userEl || payload.userEl!.contains(m.el) || m.el.contains(payload.userEl!),
          );
          if (uIdx >= 0) {
            for (let i = uIdx + 1; i < msgs.length; i++) {
              if (msgs[i].role === "model") affected.add(msgs[i].el);
            }
          }
        }
        if (affected.size === 0) {
          for (const el of latestTurnModelResponses()) affected.add(el);
        }
        for (const el of affected) {
          inferredByElement.delete(el);
          relayLookupAtByElement.delete(el);
          const rid = responseIdOfElement(el);
          if (rid) settledRelayCheckedRids.delete(rid);
        }
        syncAll();
      },
    );

    ctx.on("gemini:generating", (on: boolean) => {
      if (on) {
        activePickerModel = readPickerModel() ?? activePickerModel;
        activePickerConvId = gemini.route().conversationId;
        syncAll();
        return;
      }
      const curConvId = gemini.route().conversationId;
      const sameConv =
        activePickerConvId === curConvId ||
        sameConversationId(activePickerConvId, curConvId) ||
        (activePickerConvId === null && !!curConvId);
      if (activePickerModel && sameConv) {
        for (const el of latestTurnModelResponses()) {
          recordInferredForResponse(el, activePickerModel);
        }
      }
      activePickerModel = null;
      activePickerConvId = null;
      syncAll();
    });

    ctx.on("net:models", (capture: ModelCaptureResult) => {
      if (capture) recordModelCapture(capture);
      syncAll();
    });

    ctx.on("settings:responseModel", syncAll);
    ctx.on?.("widerChat:layout", scheduleFallbackBarAlignments);
    ctx.on?.("settings:widerChat", scheduleFallbackBarAlignments);
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("resize", scheduleFallbackBarAlignments, ctx.signal ? { signal: ctx.signal } : undefined);
    }
    ctx.on("gemini:route", () => ctx.setTimeout(syncAll, 300));

    ctx.cleanup(
      gemini.watch(gemini.SEL.modelResponse, (response) => {
        syncOne(response);
        let timer: ReturnType<typeof setTimeout> | undefined;
        const mo = new MutationObserver((records) => {
          if (isSelfOnlyMutationBatch(records)) return;
          if (timer !== undefined) return;
          timer = setTimeout(() => {
            timer = undefined;
            if (response.isConnected) syncOne(response);
          }, 150);
        });
        mo.observe(response, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: [
            "id",
            "data-turn-status",
            "data-model-response-turn-id",
            "data-response-id",
            "data-message-id",
            "data-turn-id",
          ],
        });
        return () => {
          clearTimeout(timer);
          mo.disconnect();
          removeFallbackBar(response);
          inferredByElement.delete(response);
          relayLookupAtByElement.delete(response);
          response.querySelector(`.${BADGE_CLASS}`)?.remove();
        };
      }),
    );

    ctx.cleanup(
      gemini.watch(gemini.SEL.responseActions, (bar) => {
        if (!bar?.matches?.(gemini.SEL.responseActions)) return;
        const owner = resolveOwnerResponseForBar(bar);
        if (owner) syncOne(owner, bar);
        return () => {
          const target =
            owner && owner.isConnected !== false ? owner : resolveOwnerResponseForBar(bar);
          const scheduleFn = typeof ctx.setTimeout === "function" ? ctx.setTimeout.bind(ctx) : setTimeout;
          if (target) {
            scheduleFn(() => {
              if (target.isConnected !== false) syncOne(target);
            }, 0);
          } else {
            scheduleFn(() => syncAll(), 0);
          }
        };
      }),
    );

    ctx.cleanup(
      menus.register({
        id: "ggpp-response-model",
        location: "message",
        order: 999,
        disabled: true,
        when: (c) => !!ctx.settings.showInMenu && !!labelFor(c.message, "used", true, true),
        label: (c) => labelFor(c.message, "used", true, true) ?? "",
      }),
    );

    ctx.cleanup(() => {
      if (fbAlignRaf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(fbAlignRaf);
      fallbackAlignRo?.disconnect();
      fallbackObservedEls.clear();
      for (const t of fallbackSettleTimers.values()) clearTimeout(t);
      fallbackSettleTimers.clear();
      for (const bar of mountedFallbackBars) bar.remove();
      mountedFallbackBars.clear();
      if (typeof document !== "undefined") {
        for (const bar of document.querySelectorAll?.(`.${FALLBACK_ACTION_BAR_CLASS}`) ?? []) {
          bar.remove();
        }
      }
    });

    syncAll();
  },
} satisfies Parameters<typeof definePlugin>[0];

export default definePlugin(responseModelDef);
