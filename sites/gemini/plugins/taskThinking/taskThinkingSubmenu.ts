/* global exportFunction, cloneInto */

declare const exportFunction: undefined | ((fn: any, targetScope: any, options?: any) => any);
declare const cloneInto: undefined | ((val: any, targetScope: any, options?: any) => any);

export const RELAY_VIEWER_STATUS_ID = "client:root:viewer:status";
export const RELAY_MODE_POLICY_ID = "client:root:viewer:status:geminiModePolicy";
export const RELAY_AVAILABLE_MODELS_RESOLVER_ID = "client:root:viewer:status:$r:availableModels";

const THINKING_PATCH_EPOCH_MAP = new WeakMap<object, number>();

export function getRelayThinkingPatchEpoch(source: any): number {
  if (!source || typeof source !== "object") return 0;
  const fromMap = THINKING_PATCH_EPOCH_MAP.get(source) ?? 0;
  let fromProp = 0;
  try {
    if (typeof source.__ggppThinkingPatchEpoch === "number") {
      fromProp = source.__ggppThinkingPatchEpoch;
    }
  } catch {
    /* ignore Xray/frozen access */
  }
  return Math.max(fromMap, fromProp);
}

export function bumpRelayThinkingPatchEpoch(source: any): number {
  if (!source || typeof source !== "object") return 0;
  const next = getRelayThinkingPatchEpoch(source) + 1;
  THINKING_PATCH_EPOCH_MAP.set(source, next);
  try {
    source.__ggppThinkingPatchEpoch = next;
  } catch {
    /* ignore frozen RecordSource */
  }
  return next;
}

import { resolveTaskModelScope, type TaskModelScope } from "./codec";

export interface TaskSubmenuSyncOptions {
  enabled: boolean;
  defaultTargetLevel: number; // 1 = Low (Standard), 2 = High (Extended), 3 = Deep Think, 4 = Medium
  includeCarbon?: boolean;
  modelScope?: TaskModelScope;
  unlockAllTaskModels?: boolean;
  windowObj?: any;
}

interface ConfigSnapshot {
  cfgId: string;
  modeConfigId: string;
  origImplicitThinkingLevel: unknown;
  origDisplayStyle: unknown;
  origHeaderTitle: unknown;
  origThinkingLevelIds: string[];
  createdRecordIds: string[];
}

interface SourcePatchState {
  signature: string;
  snapshots: Map<string, ConfigSnapshot>;
}

const sourcePatchStates = new WeakMap<object, SourcePatchState>();

function toPageCallback(win: any, fn: any): any {
  try {
    if (typeof exportFunction === "function" && win && win !== (typeof window !== "undefined" ? window : null)) {
      return exportFunction(fn, win);
    }
  } catch {
    /* ignore */
  }
  return fn;
}

function toPageData<T>(win: any, val: T): T {
  try {
    if (typeof cloneInto === "function" && win && win !== (typeof window !== "undefined" ? window : null)) {
      return cloneInto(val, win);
    }
  } catch {
    /* ignore */
  }
  return val;
}

function levelNumToEnum(level: number): string {
  if (level === 1) return "THINKING_LEVEL_STANDARD";
  if (level === 3) return "THINKING_LEVEL_DEEP_THINK";
  if (level === 4) return "THINKING_LEVEL_MEDIUM";
  return "THINKING_LEVEL_EXTENDED";
}

function unwrapHostElement(el: any): any {
  if (!el) return null;
  try {
    const wrapped = el.wrappedJSObject;
    if (wrapped && (typeof wrapped === "object" || typeof wrapped === "function")) return wrapped;
  } catch {
    /* ignore Xray errors */
  }
  return el;
}

function extractRelayEnvFromFiberProps(mp: any): any {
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
    if (c && typeof c === "object" && typeof c.getStore === "function" && typeof c.commitUpdate === "function") {
      return c;
    }
  }
  return null;
}

export function findRelayEnvironmentFromDom(root: ParentNode | null | undefined): any {
  const doc = root ?? (typeof document !== "undefined" ? document : null);
  if (!doc || typeof doc.querySelector !== "function") return null;
  const anchors = [
    doc.querySelector("[data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button']"),
    doc.querySelector("[data-chat-composer-dock]"),
    doc.querySelector("[data-chat-island-root]"),
    doc.querySelector("[data-test-id='chat-container'], [data-testid='chat-container']"),
  ];
  for (const anchor of anchors) {
    if (!anchor) continue;
    const host = unwrapHostElement(anchor);
    let fiber: any = null;
    try {
      for (const k of Object.keys(host)) {
        if (k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")) {
          fiber = host[k];
          break;
        }
      }
    } catch {
      continue;
    }
    let cur = fiber;
    let depth = 0;
    while (cur && depth < 320) {
      const env = extractRelayEnvFromFiberProps(cur.memoizedProps);
      if (env) return env;
      cur = cur.return;
      depth++;
    }
  }
  return null;
}

interface LocalizedThinkingPreset {
  headerTitle: string;
  levels: Array<{
    thinkingLevel: string;
    title: string;
    description: string;
  }>;
}

function detectUiLocale(win?: any): string {
  try {
    const docLang = win?.document?.documentElement?.lang || (typeof document !== "undefined" ? document.documentElement?.lang : "");
    if (typeof docLang === "string" && docLang.trim()) return docLang.trim();
    const navLang = win?.navigator?.language || (typeof navigator !== "undefined" ? navigator.language : "");
    if (typeof navLang === "string" && navLang.trim()) return navLang.trim();
  } catch {
    /* ignore */
  }
  return "en";
}

function buildLocalizedPreset(locale: string, serverHeaderTitle?: string): LocalizedThinkingPreset {
  const lower = locale.toLowerCase();
  const isZhHant =
    lower.includes("hant") ||
    lower.startsWith("zh-tw") ||
    lower.startsWith("zh-hk") ||
    lower.startsWith("zh-mo") ||
    serverHeaderTitle === "思考程度";
  const isZhHans = !isZhHant && lower.startsWith("zh");

  if (isZhHant) {
    return {
      headerTitle: serverHeaderTitle || "思考程度",
      levels: [
        { thinkingLevel: "THINKING_LEVEL_STANDARD", title: "低", description: "適合快速處理日常任務" },
        { thinkingLevel: "THINKING_LEVEL_MEDIUM", title: "中", description: "平衡思考深度與回應速度" },
        { thinkingLevel: "THINKING_LEVEL_EXTENDED", title: "高", description: "深入推理複雜多步驟任務" },
      ],
    };
  }
  if (isZhHans) {
    return {
      headerTitle: serverHeaderTitle || "思考程度",
      levels: [
        { thinkingLevel: "THINKING_LEVEL_STANDARD", title: "低", description: "适合快速处理日常任务" },
        { thinkingLevel: "THINKING_LEVEL_MEDIUM", title: "中", description: "平衡思考深度与响应速度" },
        { thinkingLevel: "THINKING_LEVEL_EXTENDED", title: "高", description: "深入推理复杂多步骤任务" },
      ],
    };
  }
  if (lower.startsWith("ja")) {
    return {
      headerTitle: serverHeaderTitle || "思考レベル",
      levels: [
        { thinkingLevel: "THINKING_LEVEL_STANDARD", title: "低", description: "日常のタスクに素早く回答" },
        { thinkingLevel: "THINKING_LEVEL_MEDIUM", title: "中", description: "思考の深さと速度のバランス" },
        { thinkingLevel: "THINKING_LEVEL_EXTENDED", title: "高", description: "複雑なタスクを深く推論" },
      ],
    };
  }
  if (lower.startsWith("ko")) {
    return {
      headerTitle: serverHeaderTitle || "사고 수준",
      levels: [
        { thinkingLevel: "THINKING_LEVEL_STANDARD", title: "낮음", description: "일상적인 작업에 빠른 응답" },
        { thinkingLevel: "THINKING_LEVEL_MEDIUM", title: "중간", description: "추론 깊이와 속도의 균형" },
        { thinkingLevel: "THINKING_LEVEL_EXTENDED", title: "높음", description: "복잡한 작업을 깊이 있게 추론" },
      ],
    };
  }
  return {
    headerTitle: serverHeaderTitle || "Thinking level",
    levels: [
      { thinkingLevel: "THINKING_LEVEL_STANDARD", title: "Low", description: "Faster responses for everyday tasks" },
      { thinkingLevel: "THINKING_LEVEL_MEDIUM", title: "Medium", description: "Balanced reasoning and speed" },
      { thinkingLevel: "THINKING_LEVEL_EXTENDED", title: "High", description: "Deeper reasoning for complex tasks" },
    ],
  };
}

function readIndexedStrings(arrLike: any): string[] {
  const out: string[] = [];
  const len = typeof arrLike?.length === "number" ? arrLike.length : 0;
  for (let i = 0; i < len; i++) {
    if (typeof arrLike[i] === "string") out.push(arrLike[i]);
  }
  return out;
}

function isModeConfigLockedOrUpsell(source: any, modeRec: any): boolean {
  if (!modeRec || typeof modeRec !== "object") return true;
  if (modeRec.isDisabled === true) return true;
  const upsellRef = modeRec.upsellConfig?.__ref;
  if (typeof upsellRef === "string" && upsellRef) {
    const upsellRec = source.get(upsellRef);
    if (upsellRec && upsellRec._isPresent !== false) return true;
  } else if (modeRec.upsellConfig && typeof modeRec.upsellConfig === "object") {
    return true;
  }
  return false;
}

function isAutoRouterCategory(cat: string): boolean {
  return cat === "MODE_CATEGORY_AUTO" || cat === "MODE_CATEGORY_FLASH_LITE" || cat === "MODE_CATEGORY_UNSPECIFIED";
}

function isPrimaryThinkingModelCategory(cat: string, scope: TaskModelScope): boolean {
  if (cat === "MODE_CATEGORY_PRO" || cat === "MODE_CATEGORY_THINKING") return true;
  if (scope !== "pro_only" && cat === "MODE_CATEGORY_ULTRA") return true;
  if (scope === "all" && cat === "MODE_CATEGORY_FAST") return true;
  return false;
}

const BUTTON_THINKING_SUFFIX_RE =
  /\s+(?:[·•—–-]\s*)?(?:deep\s+think|standard|extended|medium|med|high|low|minimal|標準|标准|極低|极低|深度思考|低|中|高|낮음|중간|높음)$/i;

function sanitizePrimaryPickerText(raw: unknown, secondaryText?: string): string {
  let text = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (!text) return "";
  const stripped = text.replace(BUTTON_THINKING_SUFFIX_RE, "").trim();
  if (stripped) text = stripped;
  const sec = typeof secondaryText === "string" ? secondaryText.trim() : "";
  if (sec && text.toLowerCase().endsWith(` ${sec.toLowerCase()}`)) {
    const withoutSec = text.slice(0, text.length - sec.length).trim();
    if (withoutSec) text = withoutSec;
  }
  return text;
}

/**
 * Synchronously patches or restores Gemini Neon Island's Relay `RecordSource` so Task mode
 * (`MODE_PICKER_HOST_REMY`) exposes the native "Thinking level" / "思考程度" submenu for
 * unlocked models and invalidates `client:root:viewer:status:$r:availableModels` cleanly.
 */
export function syncRelayTaskThinkingSubmenu(
  env: any,
  opts: TaskSubmenuSyncOptions,
): { patchedConfigs: number; active: boolean } {
  if (!env || typeof env.getStore !== "function" || typeof env.commitUpdate !== "function") {
    return { patchedConfigs: 0, active: false };
  }
  let store: any;
  let source: any;
  try {
    store = env.getStore();
    source = store?.getSource?.();
  } catch {
    return { patchedConfigs: 0, active: false };
  }
  if (!source || typeof source.get !== "function") {
    return { patchedConfigs: 0, active: false };
  }

  const win = opts.windowObj;
  const policyRec =
    source.get(RELAY_MODE_POLICY_ID) ??
    (source.get(RELAY_VIEWER_STATUS_ID)?.geminiModePolicy?.__ref
      ? source.get(source.get(RELAY_VIEWER_STATUS_ID).geminiModePolicy.__ref)
      : null);
  if (!policyRec || typeof policyRec !== "object") {
    return { patchedConfigs: 0, active: false };
  }

  const cfgIds = readIndexedStrings(policyRec.configs?.__refs);
  if (cfgIds.length === 0) {
    return { patchedConfigs: 0, active: false };
  }

  const existingState = sourcePatchStates.get(source);

  // ---------------- Rollback path when disabled ----------------
  if (!opts.enabled) {
    if (!existingState || existingState.snapshots.size === 0) {
      return { patchedConfigs: 0, active: false };
    }
    try {
      env.commitUpdate(
        toPageCallback(win, (storeProxy: any) => {
          for (const snap of existingState.snapshots.values()) {
            const cfgProxy = storeProxy.get(snap.cfgId);
            const mcProxy = storeProxy.get(snap.modeConfigId);
            if (cfgProxy) {
              cfgProxy.setValue(snap.origImplicitThinkingLevel ?? null, "implicitThinkingLevel");
              const origLinked = snap.origThinkingLevelIds
                .map((rid) => storeProxy.get(rid))
                .filter(Boolean);
              cfgProxy.setLinkedRecords(origLinked, "thinkingLevelConfigs");
            }
            if (mcProxy) {
              mcProxy.setValue(snap.origDisplayStyle ?? "THINKING_LEVEL_MENU_DISPLAY_STYLE_FLAT", "thinkingLevelMenuDisplayStyle");
              mcProxy.setValue(snap.origHeaderTitle ?? null, "thinkingLevelMenuHeaderTitle");
            }
            for (const createdId of snap.createdRecordIds) {
              if (!snap.origThinkingLevelIds.includes(createdId)) {
                storeProxy.delete(createdId);
              }
            }
          }
          const amProxy = storeProxy.get(RELAY_AVAILABLE_MODELS_RESOLVER_ID);
          if (amProxy) {
            amProxy.setValue(true, "__resolverValueMayBeInvalid");
          }
        }),
      );
      existingState.snapshots.clear();
      existingState.signature = "";
      bumpRelayThinkingPatchEpoch(source);
    } catch {
      /* ignore rollback error */
    }
    return { patchedConfigs: 0, active: false };
  }

  // ---------------- Enabled path ----------------
  const unlockAll = opts.unlockAllTaskModels !== false;
  const scope = resolveTaskModelScope(opts, "pro_ultra");
  const targetEnum = levelNumToEnum(opts.defaultTargetLevel);
  const desiredSig = `${opts.defaultTargetLevel}|${scope}|${unlockAll ? 1 : 0}|${cfgIds.join(",")}`;

  let serverHeaderTitle = "";
  let templateTlId = "";
  const chatMultiByKey = new Map<string, string[]>();
  const remyCandidates: Array<{
    cfgId: string;
    mcId: string;
    cat: string;
    variantKey: string;
    modelIdKey: string;
    primaryButtonText: string;
    isPrimaryThinking: boolean;
    alreadyExpandable: boolean;
    currentImplicit: unknown;
    currentTlIds: string[];
  }> = [];

  for (const cfgId of cfgIds) {
    const cfgRec = source.get(cfgId);
    if (!cfgRec || typeof cfgRec !== "object") continue;
    const mcId = typeof cfgRec.modeConfig?.__ref === "string" ? cfgRec.modeConfig.__ref : "";
    const mcRec = mcId ? source.get(mcId) : null;
    if (!mcRec || typeof mcRec !== "object") continue;

    if (!serverHeaderTitle && typeof mcRec.thinkingLevelMenuHeaderTitle === "string" && mcRec.thinkingLevelMenuHeaderTitle.trim()) {
      serverHeaderTitle = mcRec.thinkingLevelMenuHeaderTitle.trim();
    }

    const tlIds = readIndexedStrings(cfgRec.thinkingLevelConfigs?.__refs);
    for (const tid of tlIds) {
      if (!templateTlId && source.get(tid)) {
        templateTlId = tid;
      }
    }

    const hosts = readIndexedStrings(cfgRec.hosts);
    const cat = typeof mcRec.modeCategory === "string" ? mcRec.modeCategory.trim() : "";
    const variant = typeof mcRec.modeVariantId === "string" ? mcRec.modeVariantId.trim() : "";
    const rawModelId = typeof mcRec.id === "string" ? mcRec.id.trim() : "";
    const variantKey = `${cat}::${variant}`;
    const modelIdKey = rawModelId ? `id::${rawModelId}` : "";

    if (hosts.includes("MODE_PICKER_HOST_CHAT")) {
      const unlockedTlIds = tlIds.filter((tid) => {
        const r = source.get(tid);
        return r && r.isDisabled !== true && typeof r.thinkingLevel === "string";
      });
      if (unlockedTlIds.length >= 2) {
        chatMultiByKey.set(variantKey, unlockedTlIds);
        if (modelIdKey) chatMultiByKey.set(modelIdKey, unlockedTlIds);
      }
    }

    if (hosts.includes("MODE_PICKER_HOST_REMY")) {
      if (!cat || isAutoRouterCategory(cat) || isModeConfigLockedOrUpsell(source, mcRec)) {
        continue;
      }
      const isPrimaryThinking = isPrimaryThinkingModelCategory(cat, scope);
      if (!isPrimaryThinking && !unlockAll) {
        continue;
      }
      let primaryBtn = "";
      for (const tid of tlIds) {
        const tr = source.get(tid);
        if (typeof tr?.desktopWebPickerButtonPrimaryText === "string" && tr.desktopWebPickerButtonPrimaryText.trim()) {
          primaryBtn = tr.desktopWebPickerButtonPrimaryText.trim();
          break;
        }
      }
      if (!primaryBtn) {
        primaryBtn =
          (typeof mcRec.title === "string" && mcRec.title.trim()) ||
          (typeof mcRec.description === "string" && mcRec.description.trim()) ||
          "Gemini";
      }
      primaryBtn = sanitizePrimaryPickerText(primaryBtn) || primaryBtn;
      remyCandidates.push({
        cfgId,
        mcId,
        cat,
        variantKey,
        modelIdKey,
        primaryButtonText: primaryBtn,
        isPrimaryThinking,
        alreadyExpandable: mcRec.thinkingLevelMenuDisplayStyle === "THINKING_LEVEL_MENU_DISPLAY_STYLE_EXPANDABLE",
        currentImplicit: cfgRec.implicitThinkingLevel,
        currentTlIds: tlIds,
      });
    }
  }

  if (remyCandidates.length === 0) {
    return { patchedConfigs: 0, active: false };
  }

  if (
    existingState &&
    existingState.signature === desiredSig &&
    remyCandidates.every((c) => {
      const expectedImplicit = c.isPrimaryThinking
        ? targetEnum
        : existingState.snapshots.get(c.cfgId)?.origImplicitThinkingLevel ?? c.currentImplicit;
      return c.alreadyExpandable && c.currentTlIds.length >= 2 && c.currentImplicit === expectedImplicit;
    })
  ) {
    return { patchedConfigs: remyCandidates.length, active: true };
  }

  const state: SourcePatchState = existingState ?? {
    signature: "",
    snapshots: new Map<string, ConfigSnapshot>(),
  };
  if (!existingState) {
    sourcePatchStates.set(source, state);
  }

  const preset = buildLocalizedPreset(detectUiLocale(win), serverHeaderTitle || undefined);

  for (const cand of remyCandidates) {
    if (!state.snapshots.has(cand.cfgId)) {
      const cfgRec = source.get(cand.cfgId);
      const mcRec = source.get(cand.mcId);
      state.snapshots.set(cand.cfgId, {
        cfgId: cand.cfgId,
        modeConfigId: cand.mcId,
        origImplicitThinkingLevel: cfgRec?.implicitThinkingLevel ?? null,
        origDisplayStyle: mcRec?.thinkingLevelMenuDisplayStyle ?? "THINKING_LEVEL_MENU_DISPLAY_STYLE_FLAT",
        origHeaderTitle: mcRec?.thinkingLevelMenuHeaderTitle ?? null,
        origThinkingLevelIds: [...cand.currentTlIds],
        createdRecordIds: [],
      });
    }
  }

  let patchedCount = 0;
  try {
    env.commitUpdate(
      toPageCallback(win, (storeProxy: any) => {
        const templateProxy = templateTlId ? storeProxy.get(templateTlId) : null;

        for (const cand of remyCandidates) {
          const cfgProxy = storeProxy.get(cand.cfgId);
          const mcProxy = storeProxy.get(cand.mcId);
          const snap = state.snapshots.get(cand.cfgId);
          if (!cfgProxy || !mcProxy || !snap) continue;

          mcProxy.setValue("THINKING_LEVEL_MENU_DISPLAY_STYLE_EXPANDABLE", "thinkingLevelMenuDisplayStyle");
          mcProxy.setValue(preset.headerTitle, "thinkingLevelMenuHeaderTitle");

          const chatSourceTlIds =
            (cand.modelIdKey ? chatMultiByKey.get(cand.modelIdKey) : undefined) ??
            chatMultiByKey.get(cand.variantKey);

          const nextTlProxies: any[] = [];
          const availableLevels: string[] = [];

          if (chatSourceTlIds && chatSourceTlIds.length >= 2) {
            for (let idx = 0; idx < chatSourceTlIds.length; idx++) {
              const chatTlProxy = storeProxy.get(chatSourceTlIds[idx]);
              if (!chatTlProxy) continue;
              const synthId = `${cand.cfgId}:thinkingLevelConfigs:ggpp_chat_${idx}`;
              const rec =
                storeProxy.get(synthId) ??
                storeProxy.create(synthId, "assistant_lamda_ClientThinkingLevelConfig");
              if (!snap.createdRecordIds.includes(synthId)) snap.createdRecordIds.push(synthId);
              if (templateProxy && typeof rec.copyFieldsFrom === "function") {
                rec.copyFieldsFrom(templateProxy);
              }
              if (typeof rec.copyFieldsFrom === "function") {
                rec.copyFieldsFrom(chatTlProxy);
              }
              const lvl = String(chatTlProxy.getValue("thinkingLevel") ?? "THINKING_LEVEL_STANDARD");
              const title = String(chatTlProxy.getValue("title") ?? "");
              const existingSec = chatTlProxy.getValue("desktopWebPickerButtonSecondaryText");
              const resolvedSec =
                typeof existingSec === "string" && existingSec.trim() ? existingSec.trim() : title;
              const chatPrimary = chatTlProxy.getValue("desktopWebPickerButtonPrimaryText");
              const resolvedPrimary =
                sanitizePrimaryPickerText(
                  typeof chatPrimary === "string" && chatPrimary.trim() ? chatPrimary : cand.primaryButtonText,
                  resolvedSec,
                ) || cand.primaryButtonText;
              rec.setValue(lvl, "thinkingLevel");
              rec.setValue(title, "title");
              rec.setValue(chatTlProxy.getValue("description") ?? null, "description");
              rec.setValue(false, "isDisabled");
              rec.setValue(chatTlProxy.getValue("pickerButtonPrimaryText") ?? "Gemini", "pickerButtonPrimaryText");
              rec.setValue(
                sanitizePrimaryPickerText(chatTlProxy.getValue("pickerButtonSecondaryText"), resolvedSec) ||
                  resolvedPrimary,
                "pickerButtonSecondaryText",
              );
              rec.setValue(resolvedPrimary, "desktopWebPickerButtonPrimaryText");
              rec.setValue(resolvedSec, "desktopWebPickerButtonSecondaryText");
              const rawGates = chatTlProxy.getValue("disabledFeatureGates");
              rec.setValue(toPageData(win, readIndexedStrings(rawGates)), "disabledFeatureGates");
              rec.setValue(chatTlProxy.getValue("routingVariantId") ?? null, "routingVariantId");
              nextTlProxies.push(rec);
              availableLevels.push(lvl);
            }
          } else {
            const localTplId = snap.origThinkingLevelIds[0] || templateTlId;
            const localTplProxy = localTplId ? storeProxy.get(localTplId) : templateProxy;
            for (const item of preset.levels) {
              const suffix =
                item.thinkingLevel === "THINKING_LEVEL_STANDARD"
                  ? "ggpp_low"
                  : item.thinkingLevel === "THINKING_LEVEL_MEDIUM"
                    ? "ggpp_med"
                    : "ggpp_high";
              const synthId = `${cand.cfgId}:thinkingLevelConfigs:${suffix}`;
              const rec =
                storeProxy.get(synthId) ??
                storeProxy.create(synthId, "assistant_lamda_ClientThinkingLevelConfig");
              if (!snap.createdRecordIds.includes(synthId)) snap.createdRecordIds.push(synthId);
              if (localTplProxy && typeof rec.copyFieldsFrom === "function") {
                rec.copyFieldsFrom(localTplProxy);
              }
              const cleanPrimary = sanitizePrimaryPickerText(cand.primaryButtonText, item.title) || cand.primaryButtonText;
              rec.setValue(item.thinkingLevel, "thinkingLevel");
              rec.setValue(item.title, "title");
              rec.setValue(item.description, "description");
              rec.setValue(false, "isDisabled");
              rec.setValue("Gemini", "pickerButtonPrimaryText");
              rec.setValue(cleanPrimary, "pickerButtonSecondaryText");
              rec.setValue(cleanPrimary, "desktopWebPickerButtonPrimaryText");
              rec.setValue(item.title, "desktopWebPickerButtonSecondaryText");
              rec.setValue(toPageData(win, []), "disabledFeatureGates");
              rec.setValue(null, "routingVariantId");
              nextTlProxies.push(rec);
              availableLevels.push(item.thinkingLevel);
            }
          }

          if (nextTlProxies.length >= 2) {
            cfgProxy.setLinkedRecords(nextTlProxies, "thinkingLevelConfigs");
            const fallbackBest = availableLevels.includes("THINKING_LEVEL_EXTENDED")
              ? "THINKING_LEVEL_EXTENDED"
              : availableLevels[availableLevels.length - 1];
            const nextImplicit = cand.isPrimaryThinking
              ? availableLevels.includes(targetEnum)
                ? targetEnum
                : fallbackBest
              : snap.origImplicitThinkingLevel ?? "THINKING_LEVEL_STANDARD";
            cfgProxy.setValue(nextImplicit, "implicitThinkingLevel");
            patchedCount += 1;
          }
        }

        const amProxy = storeProxy.get(RELAY_AVAILABLE_MODELS_RESOLVER_ID);
        if (amProxy) {
          amProxy.setValue(true, "__resolverValueMayBeInvalid");
        }
      }),
    );

    if (patchedCount > 0) {
      state.signature = desiredSig;
      bumpRelayThinkingPatchEpoch(source);
    }
  } catch {
    return { patchedConfigs: 0, active: false };
  }

  return { patchedConfigs: patchedCount, active: patchedCount > 0 };
}
