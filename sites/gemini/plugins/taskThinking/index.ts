/* global exportFunction */
import { definePlugin } from "../../shims/types";
import { resolveNetHookWindow } from "../../netHook";
import { I } from "../../../../src/lib/icons";
import {
  decodeRequestBodyToText,
  DEFAULT_TARGET_THINKING_LEVEL,
  isContinuationOrReconnectDescriptor,
  isEligibleTaskModelDescriptor,
  isGraphqlTaskTransportUrl,
  isProcessSessionUrl,
  isStreamGenerateUrl,
  isTaskModeDescriptor,
  patchExt525Base64,
  patchGraphqlJsonPayloadString,
  patchProcessSessionUrl,
  patchStreamGraphqlWebChannelBody,
  patchWebChannelBody,
  reconcileExt525ModeCategory,
  reconcileProcessSessionUrlModeCategory,
  reencodePatchedBody,
  resolveComposerModeCategoryFromLabel,
  resolveEffectiveThinkingLevel,
  resolveTaskModelScope,
  thinkingLevelToEnumName,
  type ModeCategoryReconcileOptions,
  type TaskModelScope,
  type TaskPatchOptions,
  type ThinkingOverrideMode,
} from "./codec";
import { findRelayEnvironmentFromDom, syncRelayTaskThinkingSubmenu } from "./taskThinkingSubmenu";
import {
  cleanupLegacyTaskThinkingUi,
  syncLegacyTaskThinkingSubmenu,
  type LegacyThinkingLevelNum,
} from "./legacyTaskThinkingSubmenu";
import { migrateNeonTaskHighToTaskThinking } from "../../migrate";

declare const exportFunction: undefined | ((fn: any, targetScope: any, options?: any) => any);

const GLOBAL_STATE_KEY = "__GeminiTaskThinking";
const LEGACY_GLOBAL_STATE_KEY = "__GeminiNeonTaskHigh";
const HOOK_CONTROLLER_KEY = "__ggppTaskThinkingController";
const LEGACY_HOOK_CONTROLLER_KEY = "__ggppNeonTaskHighController";
const BARD_WEB_HOST_KEY = "__bbxboq-bard-web";

export interface TaskThinkingController {
  active: boolean;
  targetLevel: number;
  /** Temporary per-message thinking level override (`1 = Low`, `2 = High`, `4 = Medium`) set by BetterQueue while dispatching a queued message. */
  queueOverrideLevel?: number | null;
  /** User-chosen thinking level from the restored Legacy Angular Task submenu (`1 = Low`, `2 = High`, `4 = Medium`). */
  legacySelectedLevel?: LegacyThinkingLevelNum | null;
  modelScope: TaskModelScope;
  includeCarbon: boolean;
  restoreTaskSubmenu: boolean;
  overrideMode: ThinkingOverrideMode;
  relaySubmenuActive: boolean;
  includeGraphqlTaskTransport: boolean;
  headerPatched: number;
  bodyPatched: number;
  ensureBridges?: () => void;
  syncSubmenu?: (forceDomScan?: boolean) => boolean;
}

export type NeonTaskHighController = TaskThinkingController;

function toPageFn(page: any, fn: any): any {
  try {
    if (typeof exportFunction === "function" && page && page !== (typeof window !== "undefined" ? window : null)) {
      return exportFunction(fn, page);
    }
  } catch {
    /* ignore compartment helper absence */
  }
  return fn;
}

function parseThinkingLevelSetting(raw: unknown): number {
  const n = Number(raw);
  if (n === 1 || n === 2 || n === 3 || n === 4) return n;
  return DEFAULT_TARGET_THINKING_LEVEL;
}

function parseOverrideModeSetting(raw: unknown): ThinkingOverrideMode {
  return raw === "force" ? "force" : "submenu";
}

function parseModelScopeSetting(raw: unknown, legacyIncludeCarbon?: unknown): TaskModelScope {
  if (raw === "all" || raw === "pro_only" || raw === "pro_ultra") return raw;
  if (legacyIncludeCarbon === false) return "pro_only";
  return "pro_ultra";
}

export function installTaskThinkingHooks(w: any): TaskThinkingController {
  const existing = (w?.[HOOK_CONTROLLER_KEY] ?? w?.[LEGACY_HOOK_CONTROLLER_KEY]) as
    | TaskThinkingController
    | undefined;
  if (existing) {
    existing.ensureBridges?.();
    existing.syncSubmenu?.();
    return existing;
  }

  // If a standalone userscript already ran before GG++, respect its installed state without double-wrapping.
  const foreignStandalone = Boolean(
    (w?.[GLOBAL_STATE_KEY]?.installed && w?.[GLOBAL_STATE_KEY]?.source !== "ggpp") ||
      (w?.[LEGACY_GLOBAL_STATE_KEY]?.installed && w?.[LEGACY_GLOBAL_STATE_KEY]?.source !== "ggpp"),
  );

  const ctrl: TaskThinkingController = {
    active: false,
    targetLevel: DEFAULT_TARGET_THINKING_LEVEL,
    modelScope: "pro_ultra",
    includeCarbon: true,
    restoreTaskSubmenu: true,
    overrideMode: "submenu",
    relaySubmenuActive: false,
    includeGraphqlTaskTransport: true,
    headerPatched: 0,
    bodyPatched: 0,
  };

  const hasQueueOverride = (): boolean =>
    ctrl.queueOverrideLevel === 1 || ctrl.queueOverrideLevel === 2 || ctrl.queueOverrideLevel === 4;

  const hasLegacyManualLevel = (): boolean =>
    ctrl.overrideMode !== "force" &&
    (ctrl.legacySelectedLevel === 1 || ctrl.legacySelectedLevel === 2 || ctrl.legacySelectedLevel === 4);

  const effectiveTargetLevel = (): number =>
    hasQueueOverride()
      ? (ctrl.queueOverrideLevel as number)
      : hasLegacyManualLevel()
        ? (ctrl.legacySelectedLevel as number)
        : ctrl.targetLevel;

  const currentPatchOpts = (extra?: Partial<TaskPatchOptions>): TaskPatchOptions => {
    if (hasQueueOverride()) {
      return {
        includeCarbon: true,
        modelScope: "all",
        overrideMode: "force",
        relaySubmenuActive: ctrl.relaySubmenuActive,
        ...extra,
      };
    }
    if (hasLegacyManualLevel()) {
      return {
        includeCarbon: true,
        modelScope: "all",
        overrideMode: "force",
        relaySubmenuActive: false,
        ...extra,
      };
    }
    const effectiveScope: TaskModelScope =
      ctrl.modelScope !== "pro_ultra"
        ? ctrl.modelScope
        : ctrl.includeCarbon === false
          ? "pro_only"
          : "pro_ultra";
    return {
      includeCarbon: effectiveScope !== "pro_only",
      modelScope: effectiveScope,
      overrideMode: ctrl.overrideMode,
      relaySubmenuActive: ctrl.relaySubmenuActive,
      ...extra,
    };
  };

  let cachedRelayEnv: any = null;
  const isLiveRelayEnv = (candidate: any): boolean => {
    try {
      return Boolean(
        candidate &&
          typeof candidate.getStore === "function" &&
          typeof candidate.commitUpdate === "function" &&
          candidate.getStore()?.getSource?.(),
      );
    } catch {
      return false;
    }
  };

  const syncSubmenu = (forceDomScan = false): boolean => {
    try {
      const doc = w?.document ?? (typeof document !== "undefined" ? document : null);
      let env = !forceDomScan && isLiveRelayEnv(cachedRelayEnv) ? cachedRelayEnv : null;
      if (!env) {
        env = findRelayEnvironmentFromDom(doc) ?? (isLiveRelayEnv(cachedRelayEnv) ? cachedRelayEnv : null);
      }
      const uiDoc = typeof document !== "undefined" ? document : w?.document ?? null;
      const shouldEnable = ctrl.active && ctrl.restoreTaskSubmenu;
      if (!env) {
        ctrl.relaySubmenuActive = false;
        syncLegacyTaskThinkingSubmenu(uiDoc, {
          enabled: shouldEnable,
          activeLevel: effectiveTargetLevel(),
          onSelectLevel: (lvl) => {
            ctrl.legacySelectedLevel = lvl;
            syncLegacyTaskThinkingSubmenu(uiDoc, {
              enabled: ctrl.active && ctrl.restoreTaskSubmenu,
              activeLevel: effectiveTargetLevel(),
              onSelectLevel: () => {},
              windowObj: typeof window !== "undefined" ? window : w,
            });
          },
          windowObj: typeof window !== "undefined" ? window : w,
        });
        return false;
      }
      cachedRelayEnv = env;
      const effectiveScope: TaskModelScope =
        ctrl.modelScope !== "pro_ultra"
          ? ctrl.modelScope
          : ctrl.includeCarbon === false
            ? "pro_only"
            : "pro_ultra";
      const res = syncRelayTaskThinkingSubmenu(env, {
        enabled: shouldEnable,
        defaultTargetLevel: ctrl.targetLevel,
        includeCarbon: effectiveScope !== "pro_only",
        modelScope: effectiveScope,
        unlockAllTaskModels: true,
        windowObj: w,
      });
      ctrl.relaySubmenuActive = shouldEnable && res.active;
      return res.active;
    } catch {
      return false;
    }
  };
  ctrl.syncSubmenu = syncSubmenu;

  try {
    Object.defineProperty(w, HOOK_CONTROLLER_KEY, { value: ctrl, configurable: true });
    Object.defineProperty(w, LEGACY_HOOK_CONTROLLER_KEY, { value: ctrl, configurable: true });
  } catch {
    try {
      w[HOOK_CONTROLLER_KEY] = ctrl;
      w[LEGACY_HOOK_CONTROLLER_KEY] = ctrl;
    } catch {
      return ctrl;
    }
  }

  if (!foreignStandalone) {
    try {
      const publicState = {
        installed: true,
        source: "ggpp",
        version: "2.0.0",
        get enabled() {
          return ctrl.active;
        },
        setEnabled(v: unknown) {
          ctrl.active = Boolean(v);
          return ctrl.active;
        },
        get headerPatched() {
          return ctrl.headerPatched;
        },
        get bodyPatched() {
          return ctrl.bodyPatched;
        },
      };
      w[GLOBAL_STATE_KEY] = publicState;
      w[LEGACY_GLOBAL_STATE_KEY] = publicState;
    } catch {
      /* ignore Firefox Xray descriptor limits on debug state */
    }
  }

  if (foreignStandalone) {
    return ctrl;
  }

  const matchesTargetUrl = (urlStr: string): "process" | "graphql" | "stream" | null => {
    if (isProcessSessionUrl(urlStr)) return "process";
    if (isStreamGenerateUrl(urlStr)) return "stream";
    if (ctrl.includeGraphqlTaskTransport && isGraphqlTaskTransportUrl(urlStr)) return "graphql";
    return null;
  };

  interface InlineEditModeSnapshot {
    expectedModeCategory: number;
    expectedModeId?: string;
    at: number;
  }

  let activeEditSnapshot: InlineEditModeSnapshot | null = null;

  const extractModeIdFromJslog = (jslog: string | null | undefined): string => {
    if (!jslog) return "";
    const m = jslog.match(/BardVeMetadataKey:([A-Za-z0-9+/_=-]+)/);
    if (!m?.[1]) return "";
    try {
      const norm = m[1].replace(/-/g, "+").replace(/_/g, "/");
      const pad = norm.length % 4 === 0 ? norm : norm + "=".repeat(4 - (norm.length % 4));
      const decoded = atob(pad);
      const hex = decoded.match(/"([0-9a-f]{16})"/i);
      return hex?.[1]?.toLowerCase() ?? "";
    } catch {
      return "";
    }
  };

  const captureInlineEditModeSnapshot = () => {
    const uiDoc = typeof document !== "undefined" ? document : w?.document ?? null;
    if (!uiDoc || typeof uiDoc.querySelector !== "function") return;
    const btn = uiDoc.querySelector<HTMLElement>(
      "[data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button']",
    );
    if (!btn) return;
    const primaryText = btn.querySelector<HTMLElement>(".picker-primary-text")?.textContent?.trim() ?? "";
    const aria = (btn.getAttribute("aria-label") ?? "").trim();
    const ariaMatch = aria.match(/(?:currently|selected\s+model|当前模型|所選模型|目前模型|当前为|目前為)\s*[:：]?\s*(.+)$/i);
    const labelText = primaryText || ariaMatch?.[1] || btn.textContent || "";
    const expectedModeCategory = resolveComposerModeCategoryFromLabel(labelText);
    if (expectedModeCategory === undefined) return;
    const expectedModeId = extractModeIdFromJslog(btn.getAttribute("jslog")) || undefined;
    activeEditSnapshot = {
      expectedModeCategory,
      expectedModeId,
      at: Date.now(),
    };
  };

  const readActiveEditReconcileOpts = (): ModeCategoryReconcileOptions | null => {
    if (!activeEditSnapshot) return null;
    if (Date.now() - activeEditSnapshot.at > 4000) {
      activeEditSnapshot = null;
      return null;
    }
    return {
      expectedModeCategory: activeEditSnapshot.expectedModeCategory,
      expectedModeId: activeEditSnapshot.expectedModeId,
    };
  };

  try {
    const uiDoc = typeof document !== "undefined" ? document : null;
    if (uiDoc && typeof uiDoc.addEventListener === "function") {
      const onInlineEditSubmitClick = (ev: Event) => {
        const t = ev?.target as Element | null;
        if (!t || typeof t.closest !== "function") return;
        const btn = t.closest("button");
        if (
          btn &&
          btn.closest("user-query, [data-test-id='user-query'], [data-testid='user-query']") &&
          /^(?:update|save|send|更新|保存|儲存|发送|傳送)$/i.test(
            (btn.textContent ?? btn.getAttribute("aria-label") ?? "").trim(),
          )
        ) {
          captureInlineEditModeSnapshot();
        }
      };
      uiDoc.addEventListener("pointerdown", onInlineEditSubmitClick, true);
      uiDoc.addEventListener("click", onInlineEditSubmitClick, true);
      uiDoc.addEventListener(
        "keydown",
        (ev: Event) => {
          const ke = ev as KeyboardEvent;
          if (ke.key !== "Enter" || (!ke.ctrlKey && !ke.metaKey)) return;
          const t = ke.target as Element | null;
          if (t?.closest?.("user-query, [data-test-id='user-query'], [data-testid='user-query']")) {
            captureInlineEditModeSnapshot();
          }
        },
        true,
      );
    }
  } catch {
    /* ignore in minimal test environments */
  }

  // ---------------- 0. Neon Island `__bbxboq-bard-web` Host Bridges ----------------
  const wrappedApiBridges = new WeakSet<object>();
  const wrappedWcBridges = new WeakSet<object>();
  const graphqlSessionPaths = new Map<string, string>();

  const ensureBardWebBridges = () => {
    try {
      const bbx = w?.[BARD_WEB_HOST_KEY];
      if (!bbx || typeof bbx !== "object") return false;

      const apiBridge = bbx.googleApiBridge;
      if (apiBridge && typeof apiBridge === "object" && !wrappedApiBridges.has(apiBridge)) {
        wrappedApiBridges.add(apiBridge);
        for (const methodName of ["getBardBidiSessionMetadata", "getBardApplicationMetadataHeader"] as const) {
          const origFn = apiBridge[methodName];
          if (typeof origFn !== "function") continue;
          apiBridge[methodName] = toPageFn(w, function (this: any, opts: any, ...rest: any[]) {
            syncSubmenu();
            const pOpts = currentPatchOpts();
            if (
              ctrl.active &&
              ctrl.includeGraphqlTaskTransport &&
              opts &&
              typeof opts === "object" &&
              !isContinuationOrReconnectDescriptor(opts) &&
              isTaskModeDescriptor(opts) &&
              isEligibleTaskModelDescriptor(opts, pOpts)
            ) {
              try {
                const curLevel = opts.requestedThinkingLevel ?? opts.thinkingLevel;
                const nextNum = resolveEffectiveThinkingLevel(curLevel, effectiveTargetLevel(), pOpts);
                if (nextNum !== null) {
                  const targetEnum = thinkingLevelToEnumName(nextNum);
                  if (curLevel !== targetEnum) {
                    const PageObject = w?.Object ?? Object;
                    const cloned = PageObject.assign(new PageObject(), opts);
                    if ("requestedThinkingLevel" in opts) cloned.requestedThinkingLevel = targetEnum;
                    else cloned.thinkingLevel = targetEnum;
                    ctrl.headerPatched += 1;
                    return origFn.call(this ?? apiBridge, cloned, ...rest);
                  }
                }
              } catch {
                /* fall back to original options */
              }
            }
            return origFn.call(this ?? apiBridge, opts, ...rest);
          });
        }
      }

      const wcBridge = bbx.webChannelBridge;
      if (wcBridge && typeof wcBridge === "object" && !wrappedWcBridges.has(wcBridge)) {
        wrappedWcBridges.add(wcBridge);
        const origOpen = wcBridge.openSession;
        if (typeof origOpen === "function") {
          wcBridge.openSession = toPageFn(w, function (this: any, cfg: any, ...rest: any[]) {
            const pathStr = typeof cfg?.path === "string" ? cfg.path : "";
            const res = origOpen.call(this ?? wcBridge, cfg, ...rest);
            if (pathStr && res && typeof res.then === "function") {
              res.then(
                toPageFn(w, (sid: unknown) => {
                  if (sid != null) {
                    if (graphqlSessionPaths.size > 128) graphqlSessionPaths.clear();
                    graphqlSessionPaths.set(String(sid), pathStr);
                  }
                }),
                toPageFn(w, () => {}),
              );
            }
            return res;
          });
        }

        const origSendMsg = wcBridge.sendMessage;
        if (typeof origSendMsg === "function") {
          wcBridge.sendMessage = toPageFn(w, function (this: any, sessionId: any, message: any, ...rest: any[]) {
            if (ctrl.active && ctrl.includeGraphqlTaskTransport && typeof message === "string") {
              syncSubmenu();
              const trackedPath = sessionId != null ? graphqlSessionPaths.get(String(sessionId)) : undefined;
              if (!trackedPath || isGraphqlTaskTransportUrl(trackedPath)) {
                try {
                  const patched = patchGraphqlJsonPayloadString(
                    message,
                    effectiveTargetLevel(),
                    () => {
                      ctrl.bodyPatched += 1;
                    },
                    currentPatchOpts(),
                  );
                  if (patched.modified) {
                    return origSendMsg.call(this ?? wcBridge, sessionId, patched.json, ...rest);
                  }
                } catch {
                  /* fall through unmodified */
                }
              }
            }
            return origSendMsg.call(this ?? wcBridge, sessionId, message, ...rest);
          });
        }
      }

      return Boolean(
        apiBridge &&
          wrappedApiBridges.has(apiBridge) &&
          wcBridge &&
          wrappedWcBridges.has(wcBridge),
      );
    } catch {
      return false;
    }
  };

  ctrl.ensureBridges = ensureBardWebBridges;
  const isLegacyAngularPage = () => {
    try {
      const d = w?.document ?? (typeof document !== "undefined" ? document : null);
      if (!d || typeof d.querySelector !== "function") return false;
      return Boolean(d.querySelector("input-area-v2, .ql-editor")) && !d.querySelector("[data-chat-island-root]");
    } catch {
      return false;
    }
  };
  if (!ensureBardWebBridges() && typeof setInterval === "function") {
    let attempts = 0;
    const pollId = setInterval(() => {
      attempts += 1;
      if (ensureBardWebBridges() || attempts >= 240 || (attempts >= 6 && isLegacyAngularPage())) {
        clearInterval(pollId);
      }
    }, 50);
  }

  // ---------------- 1. XMLHttpRequest Transport Hook ----------------
  const XO = w.XMLHttpRequest;
  if (XO?.prototype) {
    const xhrUrlMap = new WeakMap<object, string>();
    const xhrPendingExtHeader = new WeakMap<object, { name: string; value: string }>();
    const origOpen = XO.prototype.open;
    const origSetHeader = XO.prototype.setRequestHeader;
    const origSend = XO.prototype.send;

    XO.prototype.open = toPageFn(w, function (this: XMLHttpRequest, method: string, url: any, ...rest: any[]) {
      ensureBardWebBridges();
      let finalUrl = url;
      const rawUrlStr = typeof url === "string" ? url : typeof url?.href === "string" ? url.href : String(url ?? "");
      if (ctrl.active && rawUrlStr) {
        const kind = matchesTargetUrl(rawUrlStr);
        // Never blindly patch x-goog-ext-525001261-bin on shared GraphQL URLs before verifying Task mode in the body/bridge
        if (kind === "process" || kind === "stream") {
          const editOpts = readActiveEditReconcileOpts();
          let nextUrl = editOpts ? reconcileProcessSessionUrlModeCategory(rawUrlStr, editOpts) : rawUrlStr;
          if (kind === "process") {
            nextUrl = patchProcessSessionUrl(
              nextUrl,
              effectiveTargetLevel(),
              currentPatchOpts({
                onPatched: () => {
                  ctrl.headerPatched += 1;
                },
              }),
            );
          }
          if (nextUrl !== rawUrlStr) {
            finalUrl = nextUrl;
          }
        }
      }
      try {
        const stored = typeof finalUrl === "string" ? finalUrl : typeof finalUrl?.href === "string" ? finalUrl.href : rawUrlStr;
        xhrUrlMap.set(this, stored);
        xhrPendingExtHeader.delete(this);
      } catch {
        /* ignore */
      }
      return origOpen.call(this, method, finalUrl, ...rest);
    });

    if (typeof origSetHeader === "function") {
      XO.prototype.setRequestHeader = toPageFn(w, function (this: XMLHttpRequest, name: string, value: string) {
        if (
          ctrl.active &&
          typeof name === "string" &&
          name.toLowerCase() === "x-goog-ext-525001261-bin" &&
          typeof value === "string"
        ) {
          const trackedUrl = xhrUrlMap.get(this) || "";
          const kind = matchesTargetUrl(trackedUrl);
          if (kind === "process" || kind === "stream") {
            try {
              const editOpts = readActiveEditReconcileOpts();
              let curVal = value;
              let changed = false;
              if (editOpts) {
                const rec = reconcileExt525ModeCategory(curVal, editOpts);
                if (rec.modified) {
                  curVal = rec.b64;
                  changed = true;
                }
              }
              if (kind === "process") {
                const res = patchExt525Base64(curVal, effectiveTargetLevel(), currentPatchOpts());
                if (res.modified) {
                  ctrl.headerPatched += 1;
                  curVal = res.b64;
                  changed = true;
                }
              }
              if (changed) {
                return origSetHeader.call(this, name, curVal);
              }
            } catch {
              /* fall through unmodified */
            }
          } else if (kind === "graphql") {
            // Defer until send(body) confirms this GraphQL request is a primary Task Neon turn
            try {
              xhrPendingExtHeader.set(this, { name, value });
              return;
            } catch {
              /* fall through */
            }
          }
        }
        return origSetHeader.call(this, name, value);
      });
    }

    XO.prototype.send = toPageFn(w, function (this: XMLHttpRequest, body?: any) {
      const pendingHdr = xhrPendingExtHeader.get(this);
      if (pendingHdr) xhrPendingExtHeader.delete(this);
      let confirmedGraphqlNeonTask = false;
      let resolvedGraphqlLevel: number | undefined;
      let nextBody = body;
      let bodyModified = false;
      const pOpts = currentPatchOpts();

      if (ctrl.active && body != null) {
        syncSubmenu();
        const trackedUrl = xhrUrlMap.get(this) || "";
        const kind = matchesTargetUrl(trackedUrl);
        if (kind === "process" || kind === "graphql") {
          try {
            const decoded = decodeRequestBodyToText(body, w.URLSearchParams ?? URLSearchParams);
            if (typeof decoded.text === "string" && decoded.text.length > 0) {
              const patchedText =
                kind === "process"
                  ? patchWebChannelBody(
                      decoded.text,
                      effectiveTargetLevel(),
                      () => {
                        ctrl.bodyPatched += 1;
                      },
                      pOpts,
                    )
                  : patchStreamGraphqlWebChannelBody(
                      decoded.text,
                      effectiveTargetLevel(),
                      () => {
                        ctrl.bodyPatched += 1;
                      },
                      (lvl) => {
                        confirmedGraphqlNeonTask = true;
                        resolvedGraphqlLevel = lvl;
                      },
                      pOpts,
                    );
              if (patchedText !== decoded.text) {
                nextBody = reencodePatchedBody(patchedText, decoded.kind);
                bodyModified = true;
              }
            }
          } catch {
            /* fall through unmodified */
          }
        }
      }

      if (pendingHdr && typeof origSetHeader === "function") {
        let finalHdrVal = pendingHdr.value;
        if (ctrl.active && confirmedGraphqlNeonTask) {
          try {
            const hdrTarget = resolvedGraphqlLevel ?? effectiveTargetLevel();
            const res = patchExt525Base64(
              pendingHdr.value,
              hdrTarget,
              currentPatchOpts({ requireExplicitNeonModel: true }),
            );
            if (res.modified) {
              ctrl.headerPatched += 1;
              finalHdrVal = res.b64;
            }
          } catch {
            /* keep original header */
          }
        }
        try {
          origSetHeader.call(this, pendingHdr.name, finalHdrVal);
        } catch {
          /* ignore invalid XHR readyState */
        }
      }

      if (bodyModified) {
        return origSend.call(this, nextBody);
      }
      return origSend.apply(this, arguments as any);
    });
  }

  // ---------------- 2. Synchronous fetch Transport Hook (Zone.js-safe) ----------------
  const origFetch = w.fetch;
  if (typeof origFetch === "function") {
    w.fetch = toPageFn(w, function (this: any, input: any, init?: any) {
      ensureBardWebBridges();
      if (!ctrl.active) return origFetch.apply(this ?? w, arguments as any);
      try {
        const reqUrl =
          typeof input === "string"
            ? input
            : typeof input?.href === "string"
              ? input.href
              : typeof input?.url === "string"
                ? input.url
                : "";
        const kind = matchesTargetUrl(reqUrl);
        if (kind) {
          syncSubmenu();
          const pOpts = currentPatchOpts();
          let nextInput = input;
          let nextInit = init;
          let touched = false;
          let confirmedGraphqlNeonTask = false;
          let resolvedGraphqlLevel: number | undefined;

          const decoded =
            kind === "process" || kind === "graphql"
              ? decodeRequestBodyToText(nextInit?.body, w.URLSearchParams ?? URLSearchParams)
              : { text: null, kind: "unknown" as const };
          if ((kind === "process" || kind === "graphql") && typeof decoded.text === "string" && decoded.text.length > 0) {
            const patchedBodyText =
              kind === "process"
                ? patchWebChannelBody(
                    decoded.text,
                    effectiveTargetLevel(),
                    () => {
                      ctrl.bodyPatched += 1;
                    },
                    pOpts,
                  )
                : patchStreamGraphqlWebChannelBody(
                    decoded.text,
                    effectiveTargetLevel(),
                    () => {
                      ctrl.bodyPatched += 1;
                    },
                    (lvl) => {
                      confirmedGraphqlNeonTask = true;
                      resolvedGraphqlLevel = lvl;
                    },
                    pOpts,
                  );
            if (patchedBodyText !== decoded.text) {
              nextInit = { ...nextInit, body: reencodePatchedBody(patchedBodyText, decoded.kind) };
              touched = true;
            }
          }

          const hdrTarget = resolvedGraphqlLevel ?? effectiveTargetLevel();
          if (
            reqUrl.toLowerCase().includes("x-goog-ext-525001261-bin") &&
            (kind === "process" || kind === "stream" || confirmedGraphqlNeonTask)
          ) {
            const editOpts = kind === "process" || kind === "stream" ? readActiveEditReconcileOpts() : null;
            let patchedUrl = editOpts ? reconcileProcessSessionUrlModeCategory(reqUrl, editOpts) : reqUrl;
            if (kind === "process" || confirmedGraphqlNeonTask) {
              patchedUrl = patchProcessSessionUrl(
                patchedUrl,
                hdrTarget,
                currentPatchOpts({
                  requireExplicitNeonModel: kind === "graphql",
                  onPatched: () => {
                    ctrl.headerPatched += 1;
                  },
                }),
              );
            }
            if (patchedUrl !== reqUrl) {
              if (typeof input === "string" || typeof input?.href === "string") {
                nextInput = patchedUrl;
                touched = true;
              } else if (typeof (w.Request ?? Request) === "function") {
                try {
                  nextInput = new (w.Request ?? Request)(patchedUrl, input);
                  touched = true;
                } catch {
                  /* keep original Request if stream body cannot be cloned without duplex */
                }
              }
            }
          }

          const HeadersCtor = w.Headers ?? Headers;
          const rawHeadersSource = nextInit?.headers ?? (typeof input === "object" && input?.headers ? input.headers : null);
          if (
            rawHeadersSource &&
            typeof HeadersCtor === "function" &&
            (kind === "process" || kind === "stream" || confirmedGraphqlNeonTask)
          ) {
            const hdrs = new HeadersCtor(rawHeadersSource);
            const rawExt = hdrs.get("x-goog-ext-525001261-bin");
            if (rawExt) {
              let nextExt = rawExt;
              let extChanged = false;
              const editOpts = kind === "process" || kind === "stream" ? readActiveEditReconcileOpts() : null;
              if (editOpts) {
                const rec = reconcileExt525ModeCategory(nextExt, editOpts);
                if (rec.modified) {
                  nextExt = rec.b64;
                  extChanged = true;
                }
              }
              if (kind === "process" || confirmedGraphqlNeonTask) {
                const res = patchExt525Base64(
                  nextExt,
                  hdrTarget,
                  currentPatchOpts({
                    requireExplicitNeonModel: kind === "graphql",
                  }),
                );
                if (res.modified) {
                  ctrl.headerPatched += 1;
                  nextExt = res.b64;
                  extChanged = true;
                }
              }
              if (extChanged) {
                hdrs.set("x-goog-ext-525001261-bin", nextExt);
                nextInit = { ...nextInit, headers: hdrs };
                touched = true;
              }
            }
          }

          if (touched) {
            return origFetch.call(this ?? w, nextInput, nextInit);
          }
        }
      } catch {
        /* fall through unmodified */
      }
      return origFetch.apply(this ?? w, arguments as any);
    });
  }

  return ctrl;
}

export const installNeonTaskHighHooks = installTaskThinkingHooks;

export const taskThinkingDef = {
  id: "taskThinking",
  name: "TaskThinking",
  description:
    "Unlock the Thinking level submenu in Task mode and customize default thinking effort across models.",
  tags: ["Composer", "Developer"] as const,
  icon: I.brain,
  enabledByDefault: true,
  startAt: "Init" as const,
  liveSettings: true,
  updated: "2026-12-21",
  settings: {
    restoreTaskSubmenu: {
      type: "boolean" as const,
      label: "Unlock Task Thinking level submenu",
      description:
        "Show Gemini's native Thinking level submenu in Task mode for all unlocked models.",
      default: true,
    },
    overrideMode: {
      type: "select" as const,
      label: "Effort selection mode",
      description:
        "Respect manual Thinking level selections from the submenu, or force the target effort on every new Task turn.",
      default: "submenu",
      options: [
        { value: "submenu", label: "Submenu (use default effort below until changed)" },
        { value: "force", label: "Force target effort on every new Task turn" },
      ],
    },
    thinkingLevel: {
      type: "select" as const,
      label: "Default / target effort",
      description: "Thinking effort applied by default (or forced) in Task mode.",
      default: "2",
      options: [
        { value: "2", label: "High" },
        { value: "4", label: "Medium" },
        { value: "1", label: "Low" },
        { value: "3", label: "Deep Think (falls back to High if unavailable)" },
      ],
    },
    modelScope: {
      type: "select" as const,
      label: "Default effort model scope",
      description:
        "Which Task models receive the default/forced effort above (the Thinking level submenu unlocks on all available Task models).",
      default: "pro_ultra",
      options: [
        { value: "pro_ultra", label: "Reasoning models (Neon & Carbon)" },
        { value: "all", label: "All Task models (Helium, Neon & Carbon)" },
        { value: "pro_only", label: "Neon (Pro) only" },
      ],
    },
  },
  start(ctx: any) {
    // Migrate legacy `neonTaskHigh` settings/disabled-state immediately at StartAt.Init before activating hooks.
    const migrated = migrateNeonTaskHighToTaskThinking();
    if (migrated.explicitlyDisabled) {
      return;
    }

    const w = resolveNetHookWindow();
    const ctrl = installTaskThinkingHooks(w);

    const syncConfig = () => {
      ctrl.targetLevel = parseThinkingLevelSetting(ctx.settings.thinkingLevel);
      ctrl.restoreTaskSubmenu = ctx.settings.restoreTaskSubmenu !== false;
      ctrl.overrideMode = parseOverrideModeSetting(ctx.settings.overrideMode);
      ctrl.modelScope = parseModelScopeSetting(ctx.settings.modelScope, ctx.settings.includeCarbon);
      ctrl.includeCarbon = ctrl.modelScope !== "pro_only";
      ctrl.includeGraphqlTaskTransport = true;
      ctrl.active = true;
      ctrl.ensureBridges?.();
      ctrl.syncSubmenu?.();
    };

    syncConfig();
    ctx.on("settings:taskThinking", syncConfig);

    let pollTimer: any = null;
    let domMo: MutationObserver | null = null;
    if (typeof setInterval === "function") {
      let ticks = 0;
      pollTimer = setInterval(() => {
        ticks += 1;
        const syncedRelay = ctrl.syncSubmenu?.();
        const settledLegacy =
          ticks >= 5 &&
          typeof document !== "undefined" &&
          Boolean(document.querySelector?.("input-area-v2, .ql-editor")) &&
          !document.querySelector?.("[data-chat-island-root]");
        if (syncedRelay || settledLegacy || ticks >= 160) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
      }, 100);
    }

    // Reconcile Relay store or Legacy Angular Task submenu when interacting with the model picker or Chat/Task toggle.
    const onPickerInteract = (ev: Event) => {
      if (!ctrl.active || !ctrl.restoreTaskSubmenu) return;
      const t = ev?.target as Element | null;
      if (
        t &&
        typeof t.closest === "function" &&
        t.closest("[data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button'], chat-spark-toggle")
      ) {
        ctrl.syncSubmenu?.();
        for (const delay of [40, 110, 240, 420]) {
          setTimeout(() => {
            if (ctrl.active) ctrl.syncSubmenu?.();
          }, delay);
        }
      }
    };
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("pointerdown", onPickerInteract, true);
      document.addEventListener("click", onPickerInteract, true);
    }

    const SKIP_MO_TAGS = new Set(["SCRIPT", "STYLE", "LINK", "META", "PATH", "SVG", "BR", "IMG", "P", "SPAN", "CODE", "PRE"]);
    const attachDomWatcher = () => {
      if (domMo || typeof MutationObserver !== "function" || typeof document === "undefined") return;
      const target = document.body;
      if (!target) return;
      let scheduled = false;
      domMo = new MutationObserver((records) => {
        if (!ctrl.active || !ctrl.restoreTaskSubmenu) return;
        let sawPickerOrDock = false;
        let sawLegacyMenu = false;
        let sawMenuRemoval = false;
        for (const r of records) {
          for (let i = 0; i < r.addedNodes.length; i++) {
            const n = r.addedNodes[i] as Element;
            if (n && n.nodeType === 1) {
              const tag = n.tagName;
              const hasKids = (n.childElementCount ?? 1) > 0;
              if (!hasKids && SKIP_MO_TAGS.has(tag)) continue;
              if (
                n.matches?.("gem-menu, gem-menu-item, .popover-menu, .cdk-overlay-pane, [data-test-id^='bard-mode-option-'], [data-testid^='bard-mode-option-']") ||
                (hasKids && n.querySelector?.("gem-menu, [data-test-id^='bard-mode-option-'], [data-testid^='bard-mode-option-']"))
              ) {
                sawLegacyMenu = true;
                sawPickerOrDock = true;
                break;
              }
              if (
                !sawPickerOrDock &&
                (n.matches?.("[data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button'], [data-chat-composer-dock], input-container, input-area-v2, chat-spark-toggle, spark-thinking-steps") ||
                  (hasKids && n.querySelector?.("[data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button'], [data-chat-composer-dock], input-container, input-area-v2, chat-spark-toggle, spark-thinking-steps")))
              ) {
                sawPickerOrDock = true;
              }
            }
          }
          if (!sawMenuRemoval && r.removedNodes.length > 0) {
            for (let i = 0; i < r.removedNodes.length; i++) {
              const rn = r.removedNodes[i] as Element;
              if (rn && rn.nodeType === 1) {
                const hasKids = (rn.childElementCount ?? 1) > 0;
                if (!hasKids && SKIP_MO_TAGS.has(rn.tagName)) continue;
                if (
                  rn.matches?.("gem-menu, .cdk-overlay-pane, .popover-menu") ||
                  (hasKids && rn.querySelector?.("[data-ggpp-task-thinking-item='1']"))
                ) {
                  sawMenuRemoval = true;
                  break;
                }
              }
            }
          }
          if (sawLegacyMenu) break;
        }
        if (sawLegacyMenu || sawMenuRemoval) {
          ctrl.syncSubmenu?.(false);
        }
        if ((!sawPickerOrDock && !sawMenuRemoval) || scheduled) return;
        scheduled = true;
        setTimeout(() => {
          scheduled = false;
          if (ctrl.active) ctrl.syncSubmenu?.(true);
        }, 50);
      });
      domMo.observe(target, { childList: true, subtree: true });
    };
    if (typeof document !== "undefined" && document.readyState !== "loading" && document.body) {
      attachDomWatcher();
    }
    if (!domMo && typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("DOMContentLoaded", () => {
        attachDomWatcher();
        ctrl.syncSubmenu?.(true);
      }, { once: true });
    }

    ctx.cleanup(() => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
        document.removeEventListener("pointerdown", onPickerInteract, true);
        document.removeEventListener("click", onPickerInteract, true);
      }
      domMo?.disconnect();
      domMo = null;
      ctrl.active = false;
      ctrl.syncSubmenu?.();
      cleanupLegacyTaskThinkingUi(typeof document !== "undefined" ? document : w?.document ?? null);
    });
  },
};

export const neonTaskHighDef = taskThinkingDef;

export default definePlugin(taskThinkingDef as any);
