import { definePlugin } from "../../shims/types";
import { h } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { readableText, type GeminiApi } from "../gemini";
import type { MenusApi } from "../menus";
import {
  extractIdsFromGrf1,
  getModelCatalog,
  getReplyModel,
  normalizeResponseId,
  normalizeThinkingLevel,
  recordModelCapture,
  resolveModelLabel,
  type ModelCaptureResult,
  type ModelLabelFormat,
  type ReplyModelInfo,
} from "./parseModelInfo";

const BADGE_CLASS = "ggpp-reply-model";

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
    ".conversation-container, [data-testid='latest-turn-exchange'], article",
  );
  if (turn && turn !== message) {
    const siblingTurnId =
      turn.querySelector<HTMLElement>("[data-model-response-turn-id]")?.getAttribute?.("data-model-response-turn-id") ??
      turn.querySelector<HTMLElement>("[data-response-id]")?.getAttribute?.("data-response-id") ??
      turn.querySelector<HTMLElement>("[data-message-id]")?.getAttribute?.("data-message-id") ??
      turn.querySelector<HTMLElement>("message-content[id]")?.id;
    const rid = normalizeResponseId(siblingTurnId);
    if (rid) return rid;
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
const relayThinkingTitlesCache = new WeakMap<object, { len: number; byModeAndLevel: Map<string, string> }>();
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
  try {
    const ids = source.getRecordIDs();
    const idsLen = typeof ids?.length === "number" ? ids.length : 0;
    let cached = relayThinkingTitlesCache.get(source);
    if (!cached || cached.len !== idsLen) {
      const byModeAndLevel = new Map<string, string>();
      for (let i = 0; i < idsLen; i++) {
        const id = ids[i];
        if (typeof id !== "string") continue;
        const rec = source.get(id);
        if (!rec || typeof rec !== "object") continue;
        if (rec.__typename !== "assistant_lamda_ClientGeminiModePolicy_Configs") continue;
        const modeRec = rec.modeConfig?.__ref ? source.get(rec.modeConfig.__ref) : null;
        const cat = typeof modeRec?.modeCategory === "string" ? modeRec.modeCategory.trim().toUpperCase() : "";
        // Use indexed length check instead of Array.isArray so Firefox/Zen Xray-waived Arrays work cleanly.
        const rawRefs = rec.thinkingLevelConfigs?.__refs;
        const refsLen = typeof rawRefs?.length === "number" ? rawRefs.length : 0;
        for (let j = 0; j < refsLen; j++) {
          const ref = rawRefs[j];
          if (typeof ref !== "string") continue;
          const tlRec = source.get(ref);
          if (!tlRec || typeof tlRec !== "object") continue;
          const lvl = normalizeThinkingLevel(tlRec.thinkingLevel);
          const title = typeof tlRec.title === "string" ? tlRec.title.trim() : "";
          if (!lvl || !title || title.length > 40) continue;
          if (cat && !byModeAndLevel.has(`${cat}:${lvl}`)) {
            byModeAndLevel.set(`${cat}:${lvl}`, title);
          }
        }
      }
      cached = { len: idsLen, byModeAndLevel };
      relayThinkingTitlesCache.set(source, cached);
    }
    if (modeCategory) {
      return cached.byModeAndLevel.get(`${modeCategory.trim().toUpperCase()}:${thinkingLevel}`);
    }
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
        if (thinkingLevel) {
          thinkingLevelLabel = resolveRelayThinkingTitle(source, resolvedModeCategory, thinkingLevel);
        }
      }
    } catch {
      /* ignore Relay store read errors */
    }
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
    ".conversation-container, [data-testid='latest-turn-exchange'], article",
  );
  const badge =
    message.querySelector?.<HTMLElement>(`.${BADGE_CLASS}`) ??
    turn?.querySelector?.<HTMLElement>(`.${BADGE_CLASS}`);
  if (badge) {
    const titleStr = (badge.getAttribute?.("data-ggpp-tooltip") || badge.title || badge.getAttribute?.("title") || "").trim();
    const titleMatch = titleStr.match(/^used\s+(.+?)\s+model$/i);
    const raw = (titleMatch?.[1] ?? badge.textContent ?? "").trim();
    if (raw && raw.length <= 60) {
      return { responseId: responseIdOfElement(message) ?? "", modelName: raw, inferred: true };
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

/** Extract clean model name from the model picker trigger, stripping Material Symbols ligatures. */
export function extractPickerModelName(btn: Element | null | undefined): string | null {
  if (!btn) return null;
  const clean = (s: string) =>
    s
      .replace(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const aria = (btn.getAttribute?.("aria-label") ?? "").trim();
  for (const re of PICKER_ARIA_PATTERNS) {
    const m = aria.match(re);
    if (m?.[1]) {
      const cleanedAria = clean(m[1]);
      if (cleanedAria && cleanedAria.length <= 40) return cleanedAria;
    }
  }
  let raw = "";
  if (typeof btn.cloneNode === "function") {
    const clone = btn.cloneNode(true) as Element;
    try {
      clone.querySelectorAll?.(PICKER_ICON_NOISE_SEL).forEach((n) => n.remove());
    } catch {
      /* ignore minimal test DOMs */
    }
    raw = (clone.textContent ?? "").trim();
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
  updated: "2026-12-07",
  dependencies: ["gemini", "menus"],
  settings: {
    showInMenu: {
      type: "boolean",
      label: "Show in More (…) menu",
      description: "Show 'Used <model> model' at the bottom of each reply's More (…) menu, like Gemini Desktop.",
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
        { value: "name", label: "Model name (e.g. 4 Neon)" },
        { value: "used", label: "Desktop style (Used 4 Neon model)" },
        { value: "slug", label: "Model ID slug (e.g. gemini-4-neon)" },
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
      body.ggpp-immersive-open .${BADGE_CLASS} { display: none !important; }
      model-response message-actions.hide-action-bar,
      .message-actions-hover-boundary message-actions.hide-action-bar,
      .message-actions-hover-boundary .hide-action-bar,
      [data-testid="chat-response-action-bar"]:not([data-test-id="user-query"] *, [data-testid="user-query"] *) {
        opacity: 1 !important;
        visibility: visible !important;
        pointer-events: auto !important;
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
    const readPickerModel = () => extractPickerModelName(gemini.q(gemini.SEL.modeButton));

    const findActionBarForResponse = (response: Element): HTMLElement | null => {
      const inner = response.querySelector?.<HTMLElement>(gemini.SEL.responseActions) ?? null;
      if (inner) return inner;
      const turnWrap = response.closest?.<HTMLElement>(
        "[data-testid='latest-turn-exchange'], [data-turn-id], .conversation-container",
      );
      if (!turnWrap || turnWrap === response) return null;
      const siblingResponses = turnWrap.querySelectorAll?.(gemini.SEL.modelResponse);
      if (siblingResponses && siblingResponses.length > 1) return null;
      const bar = turnWrap.querySelector?.<HTMLElement>(gemini.SEL.responseActions) ?? null;
      if (bar && bar.closest?.("user-query, [data-test-id='user-query'], [data-testid='user-query']")) {
        return null;
      }
      return bar;
    };

    const resolveOwnerResponseForBar = (bar: HTMLElement): HTMLElement | null => {
      if (bar.closest?.("user-query, [data-test-id='user-query'], [data-testid='user-query']")) return null;
      const direct = bar.closest?.<HTMLElement>(gemini.SEL.modelResponse);
      if (direct) return direct;
      const turnWrap = bar.closest?.<HTMLElement>(
        "[data-testid='latest-turn-exchange'], [data-turn-id], .conversation-container",
      );
      return turnWrap?.querySelector?.<HTMLElement>(gemini.SEL.modelResponse) ?? null;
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
        activePickerConvId === curConvId || (activePickerConvId === null && !!curConvId);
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
      const showThinking = ctx.settings.showThinkingLevel !== false;
      const rid = responseIdOfElement(message);
      const isSettled = !gemini.isGenerating?.() && Boolean(findActionBarForResponse(message));

      if (rid) {
        const cached = getReplyModel(rid);
        if (cached && !cached.inferred) {
          inferredByElement.delete(message);
          if (!showThinking || cached.thinkingLevel || settledRelayCheckedRids.has(rid)) {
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
      const showThinking = ctx.settings.showThinkingLevel !== false;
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

    const syncOne = (response: HTMLElement, explicitBar?: HTMLElement | null) => {
      const actions = explicitBar ?? findActionBarForResponse(response);
      const existing =
        response.querySelector<HTMLElement>(`.${BADGE_CLASS}`) ??
        actions?.querySelector<HTMLElement>(`.${BADGE_CLASS}`) ??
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
      const showThinking = ctx.settings.showThinkingLevel !== false;
      const info = resolveInfoFor(response, true, false);
      const catalog = getModelCatalog();
      const text = resolveModelLabel(info, catalog, fmt, showThinking);
      if (!text) {
        existing?.remove();
        return;
      }
      const firstChild = actions.matches("[data-testid='chat-response-action-bar']")
        ? (actions.firstElementChild as HTMLElement | null)
        : null;
      const islandHost =
        firstChild &&
        !firstChild.matches("button, [role='button'], svg") &&
        firstChild.querySelectorAll("button, [role='button']").length >= 2
          ? firstChild
          : null;
      const host =
        actions.querySelector<HTMLElement>(".buttons-container-v2") ??
        actions.querySelector<HTMLElement>(".actions-container-v2, .response-actions") ??
        islandHost ??
        actions;
      if (!host) return;
      const usedTitle = resolveModelLabel(info, catalog, "used", showThinking) ?? text;
      if (existing) {
        if (existing.textContent !== text) existing.textContent = text;
        if (existing.hasAttribute?.("title")) existing.removeAttribute?.("title");
        if (existing.getAttribute("data-ggpp-tooltip") !== usedTitle) {
          existing.setAttribute("data-ggpp-tooltip", usedTitle);
          existing.setAttribute("data-ggpp-tooltip-pos", "above");
        }
        placeModelBadge(host, existing);
        return;
      }
      const badge = h(
        "span",
        { class: BADGE_CLASS, "data-ggpp-tooltip": usedTitle, "data-ggpp-tooltip-pos": "above" },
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

    ctx.on("gemini:generating", (on: boolean) => {
      if (on) {
        activePickerModel = readPickerModel() ?? activePickerModel;
        activePickerConvId = gemini.route().conversationId;
        syncAll();
        return;
      }
      const curConvId = gemini.route().conversationId;
      const sameConv =
        activePickerConvId === curConvId || (activePickerConvId === null && !!curConvId);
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
          attributeFilter: ["id", "data-model-response-turn-id", "data-response-id", "data-message-id", "data-turn-id"],
        });
        return () => {
          clearTimeout(timer);
          mo.disconnect();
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

    syncAll();
  },
} satisfies Parameters<typeof definePlugin>[0];

export default definePlugin(responseModelDef);
