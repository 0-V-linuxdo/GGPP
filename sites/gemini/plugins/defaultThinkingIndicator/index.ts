import { I } from "../../../../src/lib/icons";
import { resolveNetHookWindow } from "../../netHook";
import { definePlugin } from "../../shims/types";
import type { GeminiApi } from "../gemini";

/**
 * DefaultThinkingIndicator (`defaultThinkingIndicator`):
 * Replaces Gemini's seasonal holiday snowflake thinking animation (`SnowflakeThinkingIndicator`,
 * `data-thinking-variant="snowflake"` across `chat-turn-thinking`, `spark-thinking-steps-header`,
 * `structured-thinking-card-toggle`, `subagents-status-row-thinking-indicator`, `spark-acknowledgement`,
 * and `optimistic-steering-thinking`) with Gemini's native default three-dot indicator (`thinkingDots`).
 *
 * Dual-layer live-reversible architecture (zero page reload needed):
 * 1. Native React 19 Context Neutralizer (`syncSnowflakeThinkingContext`): clears Neon Island's
 *    `SnowflakeThinkingIndicator` React Context (`$p._currentValue` + double-buffered Provider fibers
 *    `current` / `alternate` + `Ar` `memoCache`) while storing the original lazy renderer in a
 *    `WeakMap<object, Function>()` keyed by the singleton Context object so every new thinking state
 *    mounts Google's genuine native `<Q>` Lottie three-dot indicator (`thinkingDots`), and restores
 *    the original snowflake renderer cleanly if the plugin is disabled.
 * 2. Zero-Frame CSS Inverse Morph (`DEFAULT_THINKING_INDICATOR_CSS`): immediately morphs any
 *    already-mounted mid-stream `[data-thinking-variant="snowflake"]` instance into the exact `4/28`
 *    (`14.29%`) default `on-surface` three-dot geometry (`scale: 0.7937` inverse of Google's `1.26×`
 *    snowflake slot expansion, `18%` circular solid `currentColor` dots, `--x13pcbat` color token,
 *    and 3D tumble suppression while preserving the 3-slot WAAPI bounce + triangle orbit).
 */

export const ISLAND_ROOT_SELECTOR =
  "[data-chat-island-root], [data-sidenav-island-root], [data-top-bar-island-root], [data-canvas-island-root], [data-immersive-island-root], [data-artifact-island-root], [data-dialog-island-root], [data-lcp-region], [njisland], [lcpregion], declared-route-island-page";

export const THINKING_DOTS_SELECTOR =
  '[data-testid="thinking-dots-animation"], [data-test-id="thinking-dots-animation"]';

export const SNOWFLAKE_INDICATOR_SELECTOR =
  '[data-testid="thinking-dots-animation"][data-thinking-variant="snowflake"], [data-test-id="thinking-dots-animation"][data-thinking-variant="snowflake"]';

export const LEGACY_SNOWFLAKE_INDICATOR_SELECTOR =
  "thinking-dots-animation .snowflake-thinking-indicator, .snowflake-thinking-indicator";

export const DEFAULT_THINKING_INDICATOR_CSS = `
${SNOWFLAKE_INDICATOR_SELECTOR},
:is(${SNOWFLAKE_INDICATOR_SELECTOR}).xzttl6h.xzttl6h,
${LEGACY_SNOWFLAKE_INDICATOR_SELECTOR} {
  color: var(--x13pcbat, var(--gem-sys-color--on-surface, currentColor)) !important;
}
:is(${SNOWFLAKE_INDICATOR_SELECTOR}) [data-snowflake-stage="true"],
:is(${LEGACY_SNOWFLAKE_INDICATOR_SELECTOR}) .snowflake-stage {
  scale: 0.7937 !important;
}
:is(${SNOWFLAKE_INDICATOR_SELECTOR}) [data-snowflake-glyph] {
  display: block !important;
  box-sizing: border-box !important;
  width: 18% !important;
  height: 18% !important;
  aspect-ratio: 1 / 1 !important;
  flex-shrink: 0 !important;
  border: 0 !important;
  border-radius: 9999px !important;
  background-color: currentColor !important;
  transform: none !important;
  opacity: 1 !important;
}
:is(${LEGACY_SNOWFLAKE_INDICATOR_SELECTOR}) .snowflake-glyph-wrapper {
  display: block !important;
  box-sizing: border-box !important;
  width: 4.5px !important;
  height: 4.5px !important;
  min-width: 4.5px !important;
  min-height: 4.5px !important;
  aspect-ratio: 1 / 1 !important;
  flex-shrink: 0 !important;
  border: 0 !important;
  border-radius: 9999px !important;
  background-color: currentColor !important;
  transform: none !important;
  animation: none !important;
  opacity: 1 !important;
}
:is(${SNOWFLAKE_INDICATOR_SELECTOR}) [data-snowflake-glyph] > svg,
:is(${LEGACY_SNOWFLAKE_INDICATOR_SELECTOR}) .snowflake-glyph-wrapper > svg,
:is(${LEGACY_SNOWFLAKE_INDICATOR_SELECTOR}) svg.snowflake-glyph {
  display: none !important;
}
@media (forced-colors: active) {
  :is(${SNOWFLAKE_INDICATOR_SELECTOR}) [data-snowflake-glyph],
  :is(${LEGACY_SNOWFLAKE_INDICATOR_SELECTOR}) .snowflake-glyph-wrapper {
    forced-color-adjust: none !important;
    background-color: CanvasText !important;
  }
}
`;

const UNSAFE_HOOK_OR_SIDE_EFFECT_RE =
  /\buse(?:State|Effect|LayoutEffect|Context|Memo|Callback|Ref|Reducer|SyncExternalStore|Transition)\b|trackElement|__owner|toggleAttribute|logBeforeDestroy|addEventListener|dispatchEvent/;

const SNOWFLAKE_SOURCE_HINT_RE =
  /SnowflakeThinkingIndicator|HolidayThinkingIndicator|data-thinking-variant|data-snowflake-stage|data-snowflake-glyph|`snowflake`|"snowflake"/;

interface ContextTrapState {
  active: boolean;
  storedValue: unknown;
  storedValue2: unknown;
  hasValue2: boolean;
  trapped: boolean;
}

const savedSnowflakeRenderers = new WeakMap<object, Function>();
const contextTrapStates = new WeakMap<object, ContextTrapState>();
const trackedSnowflakeContexts = new Set<object>();

function unwrapXray<T>(obj: T): T {
  if (!obj || (typeof obj !== "object" && typeof obj !== "function")) return obj;
  try {
    const wrapped = (obj as any).wrappedJSObject;
    if (wrapped) return wrapped as T;
  } catch {
    /* ignore Xray compartment errors */
  }
  return obj;
}

function safeFnSource(fn: unknown): string {
  if (typeof fn !== "function") return "";
  try {
    return Function.prototype.toString.call(fn);
  } catch {
    return "";
  }
}

/**
 * Detect Neon Island's `kr(props) => createElement(lazy(() => import("./SnowflakeThinkingIndicator-...")), props)`
 * context callback without relying on minified identifier names or invoking React hooks.
 */
export function isSnowflakeRenderCallback(fn: unknown): fn is Function {
  const rawFn = unwrapXray(fn);
  if (typeof rawFn !== "function") return false;
  try {
    if (typeof rawFn.length === "number" && rawFn.length > 2) return false;
  } catch {
    /* ignore */
  }

  const src = safeFnSource(rawFn);
  if (!src || UNSAFE_HOOK_OR_SIDE_EFFECT_RE.test(src)) return false;
  if (SNOWFLAKE_SOURCE_HINT_RE.test(src)) return true;
  if (!/createElement|\.jsx\b/.test(src)) return false;

  try {
    const probeEl = unwrapXray((rawFn as (props: { size: number }) => any)({ size: 24 }));
    if (!probeEl || typeof probeEl !== "object") return false;
    const elType = unwrapXray((probeEl as any).type);
    if (!elType) return false;

    if (typeof elType === "function") {
      return SNOWFLAKE_SOURCE_HINT_RE.test(safeFnSource(elType));
    }

    if (typeof elType === "object") {
      const typeofTag = String((elType as any).$$typeof ?? "");
      if (!typeofTag.includes("lazy")) return false;
      const payload = unwrapXray((elType as any)._payload);
      const result = unwrapXray(payload?._result ?? payload);
      if (typeof result === "function") {
        return /Snowflake|HolidayThinking/i.test(safeFnSource(result));
      }
      if (result && typeof result === "object") {
        const defaultExport = unwrapXray((result as any).default);
        if (typeof defaultExport === "function") {
          return SNOWFLAKE_SOURCE_HINT_RE.test(safeFnSource(defaultExport));
        }
      }
    }
  } catch {
    return false;
  }

  return false;
}

function isReactContextObject(candidate: unknown): candidate is Record<string, any> {
  const obj = unwrapXray(candidate);
  if (!obj || typeof obj !== "object") return false;
  try {
    return "_currentValue" in obj || String((obj as any).$$typeof ?? "").includes("context");
  } catch {
    return false;
  }
}

function extractContextFromFiber(fiber: any): Record<string, any> | null {
  if (!fiber || typeof fiber !== "object") return null;
  const rawType = unwrapXray(fiber.type);
  if (isReactContextObject(rawType)) return rawType;
  if (rawType && typeof rawType === "object" && isReactContextObject((rawType as any)._context)) {
    return unwrapXray((rawType as any)._context);
  }
  return null;
}

function findNodeEntryFibers(el: Element): any[] {
  const target = unwrapXray(el) as any;
  if (!target || (typeof target !== "object" && typeof target !== "function")) return [];
  const fibers: any[] = [];
  let keys: string[] = [];
  try {
    keys = Object.keys(target);
  } catch {
    return [];
  }
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k.startsWith("__reactContainer$") || k.startsWith("__reactFiber$")) {
      try {
        const f = unwrapXray(target[k]);
        if (f && typeof f === "object") fibers.push(f);
      } catch {
        /* ignore */
      }
    }
  }
  return fibers;
}

function syncContextValueTrap(ctxObj: Record<string, any>, origFn: Function, enabled: boolean): void {
  let state = contextTrapStates.get(ctxObj);
  if (!state) {
    const hasValue2 = "_currentValue2" in ctxObj;
    const initVal = ctxObj._currentValue !== undefined ? unwrapXray(ctxObj._currentValue) : origFn;
    const initVal2 = hasValue2 && ctxObj._currentValue2 !== undefined ? unwrapXray(ctxObj._currentValue2) : origFn;
    state = {
      active: enabled,
      storedValue: initVal,
      storedValue2: initVal2,
      hasValue2,
      trapped: false,
    };
    contextTrapStates.set(ctxObj, state);
  }

  state.active = enabled;
  if (origFn && state.storedValue === undefined) state.storedValue = origFn;
  if (origFn && state.storedValue2 === undefined) state.storedValue2 = origFn;

  if (enabled) {
    if (!state.trapped) {
      try {
        const trapRef = state;
        Object.defineProperty(ctxObj, "_currentValue", {
          configurable: true,
          enumerable: true,
          get() {
            return trapRef.active ? undefined : trapRef.storedValue;
          },
          set(v: unknown) {
            const raw = unwrapXray(v);
            if (raw !== undefined) {
              trapRef.storedValue = raw;
              if (!savedSnowflakeRenderers.has(ctxObj) && isSnowflakeRenderCallback(raw)) {
                savedSnowflakeRenderers.set(ctxObj, raw);
              }
            } else if (!trapRef.active) {
              trapRef.storedValue = undefined;
            }
          },
        });
        if (state.hasValue2) {
          Object.defineProperty(ctxObj, "_currentValue2", {
            configurable: true,
            enumerable: true,
            get() {
              return trapRef.active ? undefined : trapRef.storedValue2;
            },
            set(v: unknown) {
              const raw = unwrapXray(v);
              if (raw !== undefined) {
                trapRef.storedValue2 = raw;
              } else if (!trapRef.active) {
                trapRef.storedValue2 = undefined;
              }
            },
          });
        }
        state.trapped = true;
        return;
      } catch {
        state.trapped = false;
      }
    }
    if (!state.trapped) {
      try {
        if ("_currentValue" in ctxObj) ctxObj._currentValue = undefined;
        if (state.hasValue2) ctxObj._currentValue2 = undefined;
      } catch {
        /* ignore */
      }
    }
  } else {
    const restoredVal = state.storedValue ?? origFn;
    const restoredVal2 = state.storedValue2 ?? origFn;
    if (state.trapped) {
      try {
        Object.defineProperty(ctxObj, "_currentValue", {
          configurable: true,
          enumerable: true,
          writable: true,
          value: restoredVal,
        });
        if (state.hasValue2) {
          Object.defineProperty(ctxObj, "_currentValue2", {
            configurable: true,
            enumerable: true,
            writable: true,
            value: restoredVal2,
          });
        }
        state.trapped = false;
        return;
      } catch {
        /* fall through to direct assignment */
      }
    }
    try {
      if ("_currentValue" in ctxObj) ctxObj._currentValue = restoredVal;
      if (state.hasValue2) ctxObj._currentValue2 = restoredVal2;
    } catch {
      /* ignore */
    }
  }
}

function patchMemoCacheForContext(parentFiber: any, ctxObj: object, nextValue: unknown): void {
  for (const pf of [unwrapXray(parentFiber), unwrapXray(parentFiber?.alternate)]) {
    if (!pf || typeof pf !== "object") continue;
    try {
      const data = unwrapXray(pf.updateQueue?.memoCache?.data);
      if (!Array.isArray(data)) continue;
      for (let i = 0; i < data.length; i++) {
        const row = unwrapXray(data[i]);
        if (!Array.isArray(row)) continue;
        for (let j = 0; j < row.length; j++) {
          const slot = unwrapXray(row[j]);
          if (!slot || typeof slot !== "object") continue;
          if (unwrapXray((slot as any).type) === ctxObj) {
            const props = unwrapXray((slot as any).props);
            if (props && typeof props === "object" && "value" in props && !Object.isFrozen(props)) {
              props.value = nextValue;
            }
          }
        }
      }
    } catch {
      /* ignore read-only memoCache slots */
    }
  }
}

function patchProviderFiberPair(fiber: any, ctxObj: Record<string, any>, origFn: Function, enabled: boolean): void {
  syncContextValueTrap(ctxObj, origFn, enabled);
  const resolvedFn = (contextTrapStates.get(ctxObj)?.storedValue as Function | undefined) ?? origFn;
  const nextValue = enabled ? undefined : resolvedFn;

  for (const targetFiber of [unwrapXray(fiber), unwrapXray(fiber?.alternate)]) {
    if (!targetFiber || typeof targetFiber !== "object") continue;
    for (const propBagKey of ["memoizedProps", "pendingProps"] as const) {
      try {
        const props = unwrapXray(targetFiber[propBagKey]);
        if (props && typeof props === "object" && "value" in props && !Object.isFrozen(props)) {
          props.value = nextValue;
        }
      } catch {
        /* ignore */
      }
    }
    patchMemoCacheForContext(targetFiber.return, ctxObj, nextValue);
  }
}

function trySyncProviderFiber(fiber: any, enabled: boolean): boolean {
  const ctxCandidate = extractContextFromFiber(fiber);
  if (!ctxCandidate) return false;

  const props = unwrapXray(fiber.memoizedProps) ?? unwrapXray(fiber.pendingProps);
  const currentPropVal = props && typeof props === "object" ? unwrapXray(props.value) : undefined;
  let origFn = savedSnowflakeRenderers.get(ctxCandidate);

  if (!origFn) {
    if (isSnowflakeRenderCallback(currentPropVal)) {
      origFn = currentPropVal;
    } else if (isSnowflakeRenderCallback(ctxCandidate._currentValue)) {
      origFn = unwrapXray(ctxCandidate._currentValue);
    }
    if (origFn) {
      savedSnowflakeRenderers.set(ctxCandidate, origFn);
      trackedSnowflakeContexts.add(ctxCandidate);
    }
  }

  if (!origFn) return false;
  patchProviderFiberPair(fiber, ctxCandidate, origFn, enabled);
  return true;
}

function resolveTargetRoot(root?: ParentNode | null, win?: any): ParentNode | null {
  if (root && typeof document !== "undefined" && root !== document) {
    return unwrapXray(root);
  }
  const pageWin = win ?? resolveNetHookWindow();
  const pageDoc = unwrapXray(pageWin?.document);
  if (pageDoc && typeof pageDoc.querySelectorAll === "function") {
    return pageDoc;
  }
  if (root && typeof root.querySelectorAll === "function") {
    return unwrapXray(root);
  }
  if (typeof document !== "undefined") {
    return unwrapXray(document);
  }
  return null;
}

/**
 * Neutralize (`enabled = true`) or restore (`enabled = false`) Neon Island's
 * `SnowflakeThinkingIndicator` React Context across all mounted Island roots
 * and any live thinking-indicator ancestor chains.
 */
export function syncSnowflakeThinkingContext(
  root?: ParentNode | null,
  enabled = true,
  win?: any,
): number {
  let touched = 0;

  if (!enabled) {
    for (const ctxObj of Array.from(trackedSnowflakeContexts)) {
      const orig = savedSnowflakeRenderers.get(ctxObj);
      if (!orig) continue;
      syncContextValueTrap(ctxObj as Record<string, any>, orig, false);
      touched += 1;
    }
  }

  const targetRoot = resolveTargetRoot(root, win);
  if (!targetRoot || typeof targetRoot.querySelectorAll !== "function") return touched;

  const hosts: Element[] = [];
  if ("matches" in targetRoot && typeof (targetRoot as Element).matches === "function") {
    if ((targetRoot as Element).matches(ISLAND_ROOT_SELECTOR)) {
      hosts.push(targetRoot as Element);
    }
  }
  for (const el of Array.from(targetRoot.querySelectorAll(ISLAND_ROOT_SELECTOR))) {
    hosts.push(el);
  }

  for (let hIdx = 0; hIdx < hosts.length; hIdx++) {
    const entryFibers = findNodeEntryFibers(hosts[hIdx]);
    if (!entryFibers.length) continue;

    const queue = [...entryFibers];
    const visited = new Set<any>();
    let steps = 0;

    while (queue.length > 0 && steps < 400) {
      const rawFiber = queue.shift();
      const fiber = unwrapXray(rawFiber);
      if (!fiber || typeof fiber !== "object" || visited.has(fiber)) continue;
      visited.add(fiber);
      steps += 1;

      if (trySyncProviderFiber(fiber, enabled)) {
        touched += 1;
        break;
      }

      if (fiber.child) queue.push(fiber.child);
      if (fiber.sibling) queue.push(fiber.sibling);
    }
  }

  for (const indicatorEl of Array.from(targetRoot.querySelectorAll(THINKING_DOTS_SELECTOR))) {
    const entryFibers = findNodeEntryFibers(indicatorEl);
    for (let i = 0; i < entryFibers.length; i++) {
      let cur = unwrapXray(entryFibers[i]);
      let depth = 0;
      while (cur && typeof cur === "object" && depth < 90) {
        depth += 1;
        if (trySyncProviderFiber(cur, enabled)) {
          touched += 1;
          break;
        }
        cur = unwrapXray(cur.return);
      }
    }
  }

  return touched;
}

export const defaultThinkingIndicatorDef = {
  id: "defaultThinkingIndicator",
  name: "DefaultThinkingIndicator",
  description:
    "Replace Gemini's seasonal snowflake thinking animation (雪花) with the default three-dot indicator.",
  tags: ["Messages", "Appearance"] as const,
  icon: I.snowflakeOff,
  enabledByDefault: true,
  updated: "2026-12-22",
  dependencies: ["gemini"],
  start(ctx: any) {
    const gemini = ctx.use("gemini") as GeminiApi;
    ctx.css(DEFAULT_THINKING_INDICATOR_CSS);

    const sync = () => {
      syncSnowflakeThinkingContext(undefined, true);
    };

    sync();

    ctx.cleanup(
      gemini.watch(ISLAND_ROOT_SELECTOR, (host) => {
        syncSnowflakeThinkingContext(host, true);
      }),
    );

    ctx.cleanup(
      gemini.watch(SNOWFLAKE_INDICATOR_SELECTOR, () => {
        sync();
      }),
    );

    ctx.on("gemini:route", sync);
    ctx.on("gemini:new-chat", sync);
    ctx.on("gemini:response-start", sync);

    for (const ms of [120, 600]) {
      ctx.setTimeout(sync, ms);
    }

    ctx.cleanup(() => {
      syncSnowflakeThinkingContext(undefined, false);
    });
  },
};

export default definePlugin({
  id: "defaultThinkingIndicator",
  ...defaultThinkingIndicatorDef,
} as any);
