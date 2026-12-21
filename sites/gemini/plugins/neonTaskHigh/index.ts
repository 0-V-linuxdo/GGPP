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
  isTaskModeDescriptor,
  patchExt525Base64,
  patchGraphqlJsonPayloadString,
  patchProcessSessionUrl,
  patchStreamGraphqlWebChannelBody,
  patchWebChannelBody,
  reencodePatchedBody,
  resolveEffectiveThinkingLevel,
  thinkingLevelToEnumName,
  type TaskPatchOptions,
  type ThinkingOverrideMode,
} from "./codec";
import { findRelayEnvironmentFromDom, syncRelayTaskThinkingSubmenu } from "./taskThinkingSubmenu";

declare const exportFunction: undefined | ((fn: any, targetScope: any, options?: any) => any);

const GLOBAL_STATE_KEY = "__GeminiNeonTaskHigh";
const HOOK_CONTROLLER_KEY = "__ggppNeonTaskHighController";
const BARD_WEB_HOST_KEY = "__bbxboq-bard-web";

export interface NeonTaskHighController {
  active: boolean;
  targetLevel: number;
  includeCarbon: boolean;
  restoreTaskSubmenu: boolean;
  overrideMode: ThinkingOverrideMode;
  relaySubmenuActive: boolean;
  includeGraphqlTaskTransport: boolean;
  headerPatched: number;
  bodyPatched: number;
  ensureBridges?: () => void;
  syncSubmenu?: () => boolean;
}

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

export function installNeonTaskHighHooks(w: any): NeonTaskHighController {
  const existing = w?.[HOOK_CONTROLLER_KEY] as NeonTaskHighController | undefined;
  if (existing) {
    existing.ensureBridges?.();
    existing.syncSubmenu?.();
    return existing;
  }

  // If the user's standalone userscript already ran before GG++, respect its installed state without double-wrapping.
  const foreignStandalone = Boolean(w?.[GLOBAL_STATE_KEY]?.installed && w?.[GLOBAL_STATE_KEY]?.source !== "ggpp");

  const ctrl: NeonTaskHighController = {
    active: false,
    targetLevel: DEFAULT_TARGET_THINKING_LEVEL,
    includeCarbon: true,
    restoreTaskSubmenu: true,
    overrideMode: "submenu",
    relaySubmenuActive: false,
    includeGraphqlTaskTransport: true,
    headerPatched: 0,
    bodyPatched: 0,
  };

  const currentPatchOpts = (extra?: Partial<TaskPatchOptions>): TaskPatchOptions => ({
    includeCarbon: ctrl.includeCarbon,
    overrideMode: ctrl.overrideMode,
    relaySubmenuActive: ctrl.relaySubmenuActive,
    ...extra,
  });

  let cachedRelayEnv: any = null;
  const syncSubmenu = (): boolean => {
    try {
      const doc = w?.document ?? (typeof document !== "undefined" ? document : null);
      const env = findRelayEnvironmentFromDom(doc) ?? cachedRelayEnv;
      if (!env) return false;
      cachedRelayEnv = env;
      const shouldEnable = ctrl.active && ctrl.restoreTaskSubmenu;
      const res = syncRelayTaskThinkingSubmenu(env, {
        enabled: shouldEnable,
        defaultTargetLevel: ctrl.targetLevel,
        includeCarbon: ctrl.includeCarbon,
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
  } catch {
    try {
      w[HOOK_CONTROLLER_KEY] = ctrl;
    } catch {
      return ctrl;
    }
  }

  if (!foreignStandalone) {
    try {
      const publicState = {
        installed: true,
        source: "ggpp",
        version: "1.1.0",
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
    } catch {
      /* ignore Firefox Xray descriptor limits on debug state */
    }
  }

  if (foreignStandalone) {
    return ctrl;
  }

  const matchesTargetUrl = (urlStr: string): "process" | "graphql" | null => {
    if (isProcessSessionUrl(urlStr)) return "process";
    if (ctrl.includeGraphqlTaskTransport && isGraphqlTaskTransportUrl(urlStr)) return "graphql";
    return null;
  };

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
                const nextNum = resolveEffectiveThinkingLevel(curLevel, ctrl.targetLevel, pOpts);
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
                    ctrl.targetLevel,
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
  if (!ensureBardWebBridges() && typeof setInterval === "function") {
    let attempts = 0;
    const pollId = setInterval(() => {
      attempts += 1;
      if (ensureBardWebBridges() || attempts >= 240) {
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
        if (kind === "process") {
          const patched = patchProcessSessionUrl(
            rawUrlStr,
            ctrl.targetLevel,
            currentPatchOpts({
              onPatched: () => {
                ctrl.headerPatched += 1;
              },
            }),
          );
          if (patched !== rawUrlStr) {
            finalUrl = patched;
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
          if (kind === "process") {
            try {
              const res = patchExt525Base64(value, ctrl.targetLevel, currentPatchOpts());
              if (res.modified) {
                ctrl.headerPatched += 1;
                return origSetHeader.call(this, name, res.b64);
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
        if (kind) {
          try {
            const decoded = decodeRequestBodyToText(body, w.URLSearchParams ?? URLSearchParams);
            if (typeof decoded.text === "string" && decoded.text.length > 0) {
              const patchedText =
                kind === "process"
                  ? patchWebChannelBody(
                      decoded.text,
                      ctrl.targetLevel,
                      () => {
                        ctrl.bodyPatched += 1;
                      },
                      pOpts,
                    )
                  : patchStreamGraphqlWebChannelBody(
                      decoded.text,
                      ctrl.targetLevel,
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
            const hdrTarget = resolvedGraphqlLevel ?? ctrl.targetLevel;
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
        origSetHeader.call(this, pendingHdr.name, finalHdrVal);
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

          const decoded = decodeRequestBodyToText(nextInit?.body, w.URLSearchParams ?? URLSearchParams);
          if (typeof decoded.text === "string" && decoded.text.length > 0) {
            const patchedBodyText =
              kind === "process"
                ? patchWebChannelBody(
                    decoded.text,
                    ctrl.targetLevel,
                    () => {
                      ctrl.bodyPatched += 1;
                    },
                    pOpts,
                  )
                : patchStreamGraphqlWebChannelBody(
                    decoded.text,
                    ctrl.targetLevel,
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

          const hdrTarget = resolvedGraphqlLevel ?? ctrl.targetLevel;
          if (
            reqUrl.toLowerCase().includes("x-goog-ext-525001261-bin") &&
            (kind === "process" || confirmedGraphqlNeonTask)
          ) {
            const patchedUrl = patchProcessSessionUrl(
              reqUrl,
              hdrTarget,
              currentPatchOpts({
                requireExplicitNeonModel: kind === "graphql",
                onPatched: () => {
                  ctrl.headerPatched += 1;
                },
              }),
            );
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
            (kind === "process" || confirmedGraphqlNeonTask)
          ) {
            const hdrs = new HeadersCtor(rawHeadersSource);
            const rawExt = hdrs.get("x-goog-ext-525001261-bin");
            if (rawExt) {
              const res = patchExt525Base64(
                rawExt,
                hdrTarget,
                currentPatchOpts({
                  requireExplicitNeonModel: kind === "graphql",
                }),
              );
              if (res.modified) {
                ctrl.headerPatched += 1;
                hdrs.set("x-goog-ext-525001261-bin", res.b64);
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

export const neonTaskHighDef = {
  id: "neonTaskHigh",
  name: "NeonTaskHigh",
  description:
    "Restore the Thinking level submenu in Task mode and upgrade default thinking effort for Neon & Carbon.",
  tags: ["Composer", "Developer"] as const,
  icon: I.brain,
  enabledByDefault: true,
  startAt: "Init" as const,
  liveSettings: true,
  updated: "2026-12-21",
  settings: {
    restoreTaskSubmenu: {
      type: "boolean" as const,
      label: "Restore Task Thinking level submenu",
      description:
        "Unlock Gemini's native Thinking level submenu in Task mode so you can manually choose Low, Medium, or High.",
      default: true,
    },
    overrideMode: {
      type: "select" as const,
      label: "Selection behavior",
      description:
        "Respect manual Thinking level selections from the submenu, or force the target effort on every eligible Task turn.",
      default: "submenu",
      options: [
        { value: "submenu", label: "Respect manual submenu choice (use default below initially)" },
        { value: "force", label: "Always force target effort on eligible Task turns" },
      ],
    },
    thinkingLevel: {
      type: "select" as const,
      label: "Default / target effort",
      description: "Default thinking effort level in Task mode for Neon & Carbon (default High = 2).",
      default: "2",
      options: [
        { value: "2", label: "High (Extended — level 2)" },
        { value: "4", label: "Medium (level 4)" },
        { value: "1", label: "Low (Standard — level 1)" },
      ],
    },
    includeCarbon: {
      type: "boolean" as const,
      label: "Include Carbon (Ultra)",
      description: "Also apply default Task thinking effort to Carbon (MODE_CATEGORY_ULTRA) alongside Neon.",
      default: true,
    },
    includeGraphqlTaskTransport: {
      type: "boolean" as const,
      label: "Support Neon Island GraphQL Task stream",
      description:
        "Also support Task turns sent over Neon Island GraphQL streams (executeGraphqlStream / executeSubscription) in addition to ProcessSession.",
      default: true,
    },
  },
  start(ctx: any) {
    const w = resolveNetHookWindow();
    const ctrl = installNeonTaskHighHooks(w);

    const syncConfig = () => {
      ctrl.targetLevel = parseThinkingLevelSetting(ctx.settings.thinkingLevel);
      ctrl.restoreTaskSubmenu = ctx.settings.restoreTaskSubmenu !== false;
      ctrl.overrideMode = parseOverrideModeSetting(ctx.settings.overrideMode);
      ctrl.includeCarbon = ctx.settings.includeCarbon !== false;
      ctrl.includeGraphqlTaskTransport = ctx.settings.includeGraphqlTaskTransport !== false;
      ctrl.active = true;
      ctrl.ensureBridges?.();
      ctrl.syncSubmenu?.();
    };

    syncConfig();
    ctx.on("settings:neonTaskHigh", syncConfig);

    let pollTimer: any = null;
    let domMo: MutationObserver | null = null;
    if (typeof setInterval === "function") {
      let ticks = 0;
      pollTimer = setInterval(() => {
        ticks += 1;
        if (ctrl.syncSubmenu?.() || ticks >= 160) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
      }, 100);
    }

    const attachDomWatcher = () => {
      if (domMo || typeof MutationObserver !== "function" || typeof document === "undefined") return;
      const target = document.body ?? document.documentElement;
      if (!target) return;
      let scheduled = false;
      domMo = new MutationObserver((records) => {
        if (scheduled || !ctrl.active || !ctrl.restoreTaskSubmenu) return;
        let sawPickerOrDock = false;
        for (const r of records) {
          for (let i = 0; i < r.addedNodes.length; i++) {
            const n = r.addedNodes[i] as Element;
            if (n && n.nodeType === 1) {
              if (
                n.matches?.("[data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button'], [data-chat-composer-dock]") ||
                n.querySelector?.("[data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button'], [data-chat-composer-dock]")
              ) {
                sawPickerOrDock = true;
                break;
              }
            }
          }
          if (sawPickerOrDock) break;
        }
        if (!sawPickerOrDock) return;
        scheduled = true;
        setTimeout(() => {
          scheduled = false;
          if (ctrl.active) ctrl.syncSubmenu?.();
        }, 20);
      });
      domMo.observe(target, { childList: true, subtree: true });
    };
    attachDomWatcher();
    if (!domMo && typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("DOMContentLoaded", () => {
        attachDomWatcher();
        ctrl.syncSubmenu?.();
      }, { once: true });
    }

    ctx.cleanup(() => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      domMo?.disconnect();
      domMo = null;
      ctrl.active = false;
      ctrl.syncSubmenu?.();
    });
  },
};

export default definePlugin(neonTaskHighDef as any);
