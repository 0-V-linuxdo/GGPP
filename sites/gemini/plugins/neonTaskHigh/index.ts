/* global exportFunction */
import { definePlugin } from "../../shims/types";
import { resolveNetHookWindow } from "../../netHook";
import { I } from "../../../../src/lib/icons";
import {
  DEFAULT_TARGET_THINKING_LEVEL,
  isProcessSessionUrl,
  isStreamGraphqlConversationUrl,
  patchExt525Base64,
  patchProcessSessionUrl,
  patchStreamGraphqlWebChannelBody,
  patchWebChannelBody,
} from "./codec";

declare const exportFunction: undefined | ((fn: any, targetScope: any, options?: any) => any);

const GLOBAL_STATE_KEY = "__GeminiNeonTaskHigh";
const HOOK_CONTROLLER_KEY = "__ggppNeonTaskHighController";

interface NeonTaskHighController {
  active: boolean;
  targetLevel: number;
  includeGraphqlTaskTransport: boolean;
  headerPatched: number;
  bodyPatched: number;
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

export function installNeonTaskHighHooks(w: any): NeonTaskHighController {
  const existing = w?.[HOOK_CONTROLLER_KEY] as NeonTaskHighController | undefined;
  if (existing) return existing;

  // If the user's standalone userscript already ran before GG++, respect its installed state without double-wrapping.
  const foreignStandalone = Boolean(w?.[GLOBAL_STATE_KEY]?.installed && w?.[GLOBAL_STATE_KEY]?.source !== "ggpp");

  const ctrl: NeonTaskHighController = {
    active: false,
    targetLevel: DEFAULT_TARGET_THINKING_LEVEL,
    includeGraphqlTaskTransport: true,
    headerPatched: 0,
    bodyPatched: 0,
  };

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
        version: "1.0.0",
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
    if (ctrl.includeGraphqlTaskTransport && isStreamGraphqlConversationUrl(urlStr)) return "graphql";
    return null;
  };

  // ---------------- 1. XMLHttpRequest Transport Hook ----------------
  const XO = w.XMLHttpRequest;
  if (XO?.prototype) {
    const xhrUrlMap = new WeakMap<object, string>();
    const origOpen = XO.prototype.open;
    const origSetHeader = XO.prototype.setRequestHeader;
    const origSend = XO.prototype.send;

    XO.prototype.open = toPageFn(w, function (this: XMLHttpRequest, method: string, url: any, ...rest: any[]) {
      let finalUrl = url;
      const rawUrlStr = typeof url === "string" ? url : typeof url?.href === "string" ? url.href : String(url ?? "");
      if (ctrl.active && rawUrlStr) {
        const kind = matchesTargetUrl(rawUrlStr);
        if (kind) {
          const patched = patchProcessSessionUrl(rawUrlStr, ctrl.targetLevel, {
            requireExplicitNeonModel: kind === "graphql",
            onPatched: () => {
              ctrl.headerPatched += 1;
            },
          });
          if (patched !== rawUrlStr) {
            finalUrl = patched;
          }
        }
      }
      try {
        const stored = typeof finalUrl === "string" ? finalUrl : typeof finalUrl?.href === "string" ? finalUrl.href : rawUrlStr;
        xhrUrlMap.set(this, stored);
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
          if (kind) {
            try {
              const res = patchExt525Base64(value, ctrl.targetLevel, {
                requireExplicitNeonModel: kind === "graphql",
              });
              if (res.modified) {
                ctrl.headerPatched += 1;
                return origSetHeader.call(this, name, res.b64);
              }
            } catch {
              /* fall through unmodified */
            }
          }
        }
        return origSetHeader.call(this, name, value);
      });
    }

    XO.prototype.send = toPageFn(w, function (this: XMLHttpRequest, body?: any) {
      if (ctrl.active && body != null) {
        const trackedUrl = xhrUrlMap.get(this) || "";
        const kind = matchesTargetUrl(trackedUrl);
        if (kind) {
          try {
            const URLSearchParamsCtor = w.URLSearchParams ?? URLSearchParams;
            const isParams = typeof URLSearchParamsCtor === "function" && body instanceof URLSearchParamsCtor;
            const bodyStr = typeof body === "string" ? body : isParams ? body.toString() : null;
            if (typeof bodyStr === "string" && bodyStr.includes("___data__=")) {
              const patched =
                kind === "process"
                  ? patchWebChannelBody(bodyStr, ctrl.targetLevel, () => {
                      ctrl.bodyPatched += 1;
                    })
                  : patchStreamGraphqlWebChannelBody(bodyStr, ctrl.targetLevel, () => {
                      ctrl.bodyPatched += 1;
                    });
              if (patched !== bodyStr) {
                return origSend.call(this, patched);
              }
            }
          } catch {
            /* fall through unmodified */
          }
        }
      }
      return origSend.apply(this, arguments as any);
    });
  }

  // ---------------- 2. Synchronous fetch Transport Hook (Zone.js-safe) ----------------
  const origFetch = w.fetch;
  if (typeof origFetch === "function") {
    w.fetch = toPageFn(w, function (this: any, input: any, init?: any) {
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
          let nextInput = input;
          let nextInit = init;
          let touched = false;

          if (reqUrl.toLowerCase().includes("x-goog-ext-525001261-bin")) {
            const patchedUrl = patchProcessSessionUrl(reqUrl, ctrl.targetLevel, {
              requireExplicitNeonModel: kind === "graphql",
              onPatched: () => {
                ctrl.headerPatched += 1;
              },
            });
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
          if (rawHeadersSource && typeof HeadersCtor === "function") {
            const hdrs = new HeadersCtor(rawHeadersSource);
            const rawExt = hdrs.get("x-goog-ext-525001261-bin");
            if (rawExt) {
              const res = patchExt525Base64(rawExt, ctrl.targetLevel, {
                requireExplicitNeonModel: kind === "graphql",
              });
              if (res.modified) {
                ctrl.headerPatched += 1;
                hdrs.set("x-goog-ext-525001261-bin", res.b64);
                nextInit = { ...nextInit, headers: hdrs };
                touched = true;
              }
            }
          }

          const URLSearchParamsCtor = w.URLSearchParams ?? URLSearchParams;
          const rawBody = nextInit?.body;
          const isParams = typeof URLSearchParamsCtor === "function" && rawBody instanceof URLSearchParamsCtor;
          const bodyStr = typeof rawBody === "string" ? rawBody : isParams ? rawBody.toString() : null;
          if (typeof bodyStr === "string" && bodyStr.includes("___data__=")) {
            const patchedBody =
              kind === "process"
                ? patchWebChannelBody(bodyStr, ctrl.targetLevel, () => {
                    ctrl.bodyPatched += 1;
                  })
                : patchStreamGraphqlWebChannelBody(bodyStr, ctrl.targetLevel, () => {
                    ctrl.bodyPatched += 1;
                  });
            if (patchedBody !== bodyStr) {
              nextInit = { ...nextInit, body: patchedBody };
              touched = true;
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
    "Upgrade Neon's thinking effort from Low to High in Task mode without affecting Chat mode or subagent connections.",
  tags: ["Composer", "Developer"] as const,
  icon: I.brain,
  enabledByDefault: true,
  startAt: "Init" as const,
  liveSettings: true,
  updated: "2026-12-20",
  settings: {
    thinkingLevel: {
      type: "select" as const,
      label: "Target effort level",
      description: "Thinking effort level injected for Neon in Task mode (default High = 2).",
      default: "2",
      options: [
        { value: "2", label: "High (Extended — level 2)" },
        { value: "4", label: "Medium (level 4)" },
        { value: "1", label: "Low (Standard — level 1)" },
      ],
    },
    includeGraphqlTaskTransport: {
      type: "boolean" as const,
      label: "Support Neon Island GraphQL Task stream",
      description: "Also upgrade Neon Task turns sent over StreamGraphqlConversation in addition to ProcessSession.",
      default: true,
    },
  },
  start(ctx: any) {
    const w = resolveNetHookWindow();
    const ctrl = installNeonTaskHighHooks(w);

    const syncConfig = () => {
      ctrl.targetLevel = parseThinkingLevelSetting(ctx.settings.thinkingLevel);
      ctrl.includeGraphqlTaskTransport = ctx.settings.includeGraphqlTaskTransport !== false;
      ctrl.active = true;
    };

    syncConfig();
    ctx.on("settings:neonTaskHigh", syncConfig);

    ctx.cleanup(() => {
      ctrl.active = false;
    });
  },
};

export default definePlugin(neonTaskHighDef as any);
