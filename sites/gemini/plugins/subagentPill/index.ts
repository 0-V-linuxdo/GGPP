import { definePlugin } from "../../shims/types";
import { h, icon, isVisible } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";

/**
 * Floating pill button above Gemini's composer showing how many subagents are
 * currently running in the active turn. Clicking it scrolls directly to the
 * live subagent status element.
 */

export interface SubagentRunningInfo {
  running: number;
  total?: number;
}

export interface ActiveSubagentStatus extends SubagentRunningInfo {
  sourceEl: HTMLElement;
}

export interface FindActiveSubagentOptions {
  modelSel?: string;
  turnSel?: string;
  userSel?: string;
  hasPromptContent?: (el: HTMLElement) => boolean;
}

/** Lucide "bot" icon (24x24 stroke paths) for subagent status. */
export const SUBAGENT_BOT_ICON = [
  "M12 8V4H8",
  "M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z",
  "M2 14h2",
  "M20 14h2",
  "M15 13v2",
  "M9 13v2",
];

const MAX_STATUS_TEXT_LEN = 80;

const EN_OF_RE = /\b(\d+)\s+of\s+(\d+)\s+subagents?\s+running\b/i;
const EN_SLASH_RE = /\b(\d+)\s*\/\s*(\d+)\s+subagents?\s+running\b/i;
const EN_COUNT_RE = /\b(\d+)\s+subagents?\s+running\b/i;

const EN_COMPLETED_OF_RE = /\b(\d+)\s+of\s+(\d+)\s+subagents?\s+(?:completed|finished|done)\b/i;
const EN_COMPLETED_SLASH_RE = /\b(\d+)\s*\/\s*(\d+)\s+subagents?\s+(?:completed|finished|done)\b/i;

const ZH_SLASH_RE = /(\d+)\s*\/\s*(\d+)\s*[个個]?子代理(?:程式|人)?(?:正在[运運]行|[运運]行中|正在執行|執行中)/;
const ZH_OF_RE = /(\d+)\s*[个個]?子代理(?:程式|人)?中有\s*(\d+)\s*[个個]?(?:正在[运運]行|[运運]行中|正在執行|執行中)/;
const ZH_COUNT_RE = /(\d+)\s*[个個]?子代理(?:程式|人)?(?:正在[运運]行|[运運]行中|正在執行|執行中)/;
const EN_PARALLEL_BG_RE = /\b(?:running\s+tasks?\s+in\s+parallel|working\s+in\s+the\s+background|background\s+tasks?\s+(?:running|in\s+progress))\b/i;
const ZH_BARE_RE = /(?:子代理(?:程式|人)?(?:正在[运運]行|[运運]行中|正在執行|執行中)|正在并行运行任务|正在並行執行任務|并行执行中|並行執行中|后台任务(?:正在运行|运行中)|背景任務(?:正在執行|執行中)|正在后台处理|正在背景處理)/;

const ZH_COMPLETED_SLASH_RE = /(\d+)\s*\/\s*(\d+)\s*[个個]?子代理(?:程式|人)?(?:已完成|完成)/;
const ZH_COMPLETED_OF_RE = /(\d+)\s*[个個]?子代理(?:程式|人)?中有\s*(\d+)\s*[个個]?(?:已完成|完成)/;

const SUBAGENT_CANDIDATE_SEL = [
  "model-thoughts",
  "[data-test-id*='subagent' i]",
  "[data-testid*='subagent' i]",
  "[data-testid='spark-thinking-steps']",
  "[data-testid='chat-turn-thinking']",
  "[class*='subagent' i]",
  "[class*='thought' i]",
  "[class*='thinking' i]",
  "[class*='status' i]",
  "button",
  "span",
  "div",
].join(", ");

/**
 * Parse English and Chinese running-subagent status lines.
 * Returns `null` when `running === 0`, text indicates completion, or text is
 * longer than 80 characters.
 */
export function parseSubagentRunningText(
  text: string | null | undefined,
): SubagentRunningInfo | null {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s || s.length > MAX_STATUS_TEXT_LEN) return null;

  let m = EN_OF_RE.exec(s);
  if (m) {
    const running = Number.parseInt(m[1], 10);
    const total = Number.parseInt(m[2], 10);
    if (!Number.isFinite(running) || running <= 0) return null;
    return Number.isFinite(total) && total > 0 ? { running, total } : { running };
  }

  m = EN_SLASH_RE.exec(s);
  if (m) {
    const running = Number.parseInt(m[1], 10);
    const total = Number.parseInt(m[2], 10);
    if (!Number.isFinite(running) || running <= 0) return null;
    return Number.isFinite(total) && total > 0 ? { running, total } : { running };
  }

  m = EN_COUNT_RE.exec(s);
  if (m) {
    const running = Number.parseInt(m[1], 10);
    if (!Number.isFinite(running) || running <= 0) return null;
    return { running };
  }

  m = ZH_SLASH_RE.exec(s);
  if (m) {
    const running = Number.parseInt(m[1], 10);
    const total = Number.parseInt(m[2], 10);
    if (!Number.isFinite(running) || running <= 0) return null;
    return Number.isFinite(total) && total > 0 ? { running, total } : { running };
  }

  m = ZH_OF_RE.exec(s);
  if (m) {
    const total = Number.parseInt(m[1], 10);
    const running = Number.parseInt(m[2], 10);
    if (!Number.isFinite(running) || running <= 0) return null;
    return Number.isFinite(total) && total > 0 ? { running, total } : { running };
  }

  m = ZH_COUNT_RE.exec(s);
  if (m) {
    const running = Number.parseInt(m[1], 10);
    if (!Number.isFinite(running) || running <= 0) return null;
    return { running };
  }

  if (EN_PARALLEL_BG_RE.test(s) || ZH_BARE_RE.test(s)) {
    return { running: 1 };
  }

  m = EN_COMPLETED_OF_RE.exec(s) ?? EN_COMPLETED_SLASH_RE.exec(s) ?? ZH_COMPLETED_SLASH_RE.exec(s);
  if (m) {
    const completed = Number.parseInt(m[1], 10);
    const total = Number.parseInt(m[2], 10);
    const running = total - completed;
    if (!Number.isFinite(completed) || !Number.isFinite(total) || total <= 0 || running <= 0) {
      return null;
    }
    return { running, total };
  }

  m = ZH_COMPLETED_OF_RE.exec(s);
  if (m) {
    const total = Number.parseInt(m[1], 10);
    const completed = Number.parseInt(m[2], 10);
    const running = total - completed;
    if (!Number.isFinite(completed) || !Number.isFinite(total) || total <= 0 || running <= 0) {
      return null;
    }
    return { running, total };
  }

  return null;
}

function resolveTurnScope(el: HTMLElement, turnSel: string): ParentNode {
  if (typeof el.closest === "function") {
    const turn = el.closest<HTMLElement>(turnSel);
    if (turn) return turn;
  }
  return el;
}

/**
 * Scan all `model-response` / `.conversation-container` scopes in the current
 * conversation from newest to oldest (not stopping at the latest `user-query`),
 * so subagents still running in an earlier turn remain visible after the user
 * sends a follow-up message. Once subagents finish, Gemini updates their status
 * text away from `running`, so completed older turns will not match.
 */
export function findActiveSubagentStatus(
  root: ParentNode,
  opts: FindActiveSubagentOptions = {},
): ActiveSubagentStatus | null {
  const {
    modelSel = "model-response",
    turnSel = ".conversation-container",
    userSel = "user-query",
  } = opts;

  const scopeSet = new Set<ParentNode>();
  try {
    const responses = [...root.querySelectorAll<HTMLElement>(modelSel)];
    if (responses.length > 0) {
      for (const resp of responses) {
        scopeSet.add(resolveTurnScope(resp, turnSel));
      }
    } else {
      const turns = [...root.querySelectorAll<HTMLElement>(turnSel)];
      if (turns.length > 0) {
        for (const turn of turns) {
          scopeSet.add(turn);
        }
      } else {
        scopeSet.add(root);
      }
    }
  } catch {
    scopeSet.add(root);
  }

  const scopes = [...scopeSet];
  for (let sIdx = scopes.length - 1; sIdx >= 0; sIdx--) {
    const scope = scopes[sIdx];
    let candidates: HTMLElement[] = [];
    try {
      candidates = [...scope.querySelectorAll<HTMLElement>(SUBAGENT_CANDIDATE_SEL)];
    } catch {
      continue;
    }

    // Walk in reverse pre-order so more specific (innermost) and later nodes match first.
    for (let i = candidates.length - 1; i >= 0; i--) {
      const el = candidates[i];
      if (
        typeof el.closest === "function" &&
        (el.closest("[data-ggpp-own], .ggpp-subagent-pill-wrap, .ggpp-subagent-pill, #ggpp-layer, .ggpp-queue, .ggpp-queue-tray, message-content, [data-model-response-turn-id], .markdown, .model-response-text, .thoughts-content, .thought-content, .thinking-content, .model-thoughts-content, pre, code, blockquote, input-container, input-area-v2, [data-chat-composer-dock], [data-lexical-editor='true'], rich-textarea") ||
          (userSel && el.closest(userSel)))
      ) {
        continue;
      }
      if ((el.childElementCount ?? 0) > 4) continue;
      const parsed = parseSubagentRunningText(el.textContent);
      if (!parsed) continue;
      if (typeof getComputedStyle === "function" && !isVisible(el)) continue;
      return { ...parsed, sourceEl: el };
    }
  }

  return null;
}

/** Format the pill label in English or Simplified Chinese. */
export function formatSubagentPillLabel(info: SubagentRunningInfo, isZh: boolean): string {
  if (isZh) {
    if (info.total !== undefined) {
      return `${info.running}/${info.total} 个子代理运行中`;
    }
    return `${info.running} 个子代理运行中`;
  }
  if (info.total !== undefined) {
    return `${info.running}/${info.total} subagents running`;
  }
  return info.running === 1 ? "1 subagent running" : `${info.running} subagents running`;
}

export function formatSubagentPillCompactLabel(
  info: SubagentRunningInfo,
  isZh: boolean,
): string {
  const { running, total } = info;
  if (typeof total === "number" && total > 0) {
    return isZh ? `${running}/${total} 子代理` : `${running}/${total} subagents`;
  }
  if (isZh) return `${running} 子代理`;
  return running === 1 ? "1 subagent" : `${running} subagents`;
}

function detectIsZh(): boolean {
  const lang = (document.documentElement?.lang || navigator.language || "").toLowerCase();
  return lang.startsWith("zh");
}

export interface PillMountTarget {
  /** Element to insert the pill wrapper before (inside `input-container`), or null to prepend to `composer`. */
  beforeEl: HTMLElement | null;
  /** Visible rounded composer input box whose left edge the pill should align with. */
  alignRef: HTMLElement;
}

export interface HorizontalRect {
  left: number;
  width: number;
}

const ALIGN_REF_SELECTORS = [
  "input-area-v2 .input-area",
  "input-area-v2 fieldset",
  ".input-area",
  "fieldset",
  "input-area-v2",
  ".text-input-field",
  ".input-area-container",
  "[data-chat-composer-dock] form",
  "form",
] as const;

/**
 * Resolve where to mount the subagent pill wrapper inside `composer` and which
 * inner rounded input box element defines its visible left edge.
 */
export function resolvePillMount(composer: HTMLElement): PillMountTarget {
  const areaContainer = composer.querySelector<HTMLElement>(".input-area-container");
  const inputAreaV2 = composer.querySelector<HTMLElement>("input-area-v2");
  const islandForm = composer.querySelector<HTMLElement>("form");
  const beforeEl = areaContainer ?? inputAreaV2 ?? islandForm ?? null;

  let firstMatch: HTMLElement | null = null;
  for (const sel of ALIGN_REF_SELECTORS) {
    const el = composer.querySelector<HTMLElement>(sel);
    if (!el) continue;
    if (!firstMatch) firstMatch = el;
    if (typeof el.getBoundingClientRect === "function") {
      const rect = el.getBoundingClientRect();
      if (rect && rect.width > 0) {
        return { beforeEl, alignRef: el };
      }
    }
  }

  return { beforeEl, alignRef: firstMatch ?? composer };
}

/**
 * Compute the left padding offset (in px) needed on the full-width pill wrapper
 * so the pill's left edge aligns strictly with the rounded composer input box.
 */
export function computePillAlignOffset(
  wrapRect: HorizontalRect | null | undefined,
  refRect: HorizontalRect | null | undefined,
): number {
  if (!wrapRect || !refRect) return 0;
  if (!Number.isFinite(wrapRect.left) || !Number.isFinite(refRect.left)) return 0;
  if (wrapRect.width <= 0 || refRect.width <= 0) return 0;
  const delta = Math.round(refRect.left - wrapRect.left);
  if (delta <= 0 || delta >= wrapRect.width) return 0;
  return delta;
}

export default definePlugin({
  id: "subagentPill",
  name: "SubagentPill",
  description:
    "Show a pill above the composer for running subagents; click to jump to them.",
  tags: ["Composer", "Notifications"],
  icon: SUBAGENT_BOT_ICON,
  enabledByDefault: true,
  updated: "2026-12-15",
  dependencies: ["gemini"],

  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");

    ctx.css(`
      .ggpp-subagent-pill-wrap {
        display: flex;
        justify-content: flex-start;
        align-items: center;
        width: 100%;
        margin: 0 0 8px;
        padding: 0;
        box-sizing: border-box;
        pointer-events: none;
        position: relative;
        z-index: 2;
      }
      .ggpp-subagent-pill {
        pointer-events: auto;
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding: 6px 14px;
        border-radius: 9999px;
        border: 1px solid var(--gem-sys-color--outline-variant, rgba(128, 128, 128, 0.28));
        background: var(--gem-sys-color--surface-container, var(--ggpp-surface, #f0f4f9));
        color: var(--gem-sys-color--on-surface, var(--ggpp-fg, #1f1f1f));
        font: 500 13px/1.2 var(--ggpp-font, "Google Sans", system-ui, -apple-system, sans-serif);
        cursor: pointer;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
        transition: transform 0.15s ease, box-shadow 0.15s ease, border-color 0.15s ease, background-color 0.15s ease;
      }
      .ggpp-subagent-pill:hover,
      .ggpp-subagent-pill:focus-visible {
        transform: translateY(-1px);
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.18);
        border-color: var(--gem-sys-color--primary, #1a73e8);
        outline: none;
      }
      .ggpp-subagent-pill:active {
        transform: translateY(0);
      }
      .ggpp-subagent-pill.ggpp-compact {
        padding: 3px 10px;
        gap: 0;
        font-size: 12px;
      }
      .ggpp-subagent-pill.ggpp-compact .ggpp-subagent-pill-dot,
      .ggpp-subagent-pill.ggpp-compact .ggpp-subagent-pill-icon {
        display: none;
      }
      .ggpp-subagent-pill-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: var(--gem-sys-color--primary, #1a73e8);
        flex-shrink: 0;
        animation: ggpp-subagent-pulse 1.4s ease-in-out infinite;
      }
      .ggpp-subagent-pill-icon {
        color: var(--gem-sys-color--primary, #1a73e8);
        flex-shrink: 0;
      }
      .ggpp-subagent-pill-text {
        white-space: nowrap;
      }
      @keyframes ggpp-subagent-pulse {
        0%, 100% {
          opacity: 1;
          transform: scale(1);
        }
        50% {
          opacity: 0.35;
          transform: scale(0.72);
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .ggpp-subagent-pill,
        .ggpp-subagent-pill-dot {
          animation: none;
          transition: none;
        }
      }
    `);

    let currentComposer: HTMLElement | null = gemini.composer();
    let activeStatus: ActiveSubagentStatus | null = null;
    let rafId: number | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let lastLabel = "";
    let collapsed = false;

    const dotEl = h("span", { class: "ggpp-subagent-pill-dot", "aria-hidden": "true" });
    const iconEl = icon(SUBAGENT_BOT_ICON, 15, { class: "ggpp-subagent-pill-icon" });
    const textEl = h("span", { class: "ggpp-subagent-pill-text" });

    function applyLabel(status: ActiveSubagentStatus) {
      const zh = detectIsZh();
      const label = collapsed
        ? formatSubagentPillCompactLabel(status, zh)
        : formatSubagentPillLabel(status, zh);
      buttonEl.classList.toggle("ggpp-compact", collapsed);
      buttonEl.setAttribute("aria-expanded", String(!collapsed));
      if (label !== lastLabel) {
        textEl.textContent = label;
        buttonEl.setAttribute("aria-label", label);
        lastLabel = label;
      }
    }

    const buttonEl = h(
      "button",
      {
        type: "button",
        class: "ggpp-subagent-pill",
        "aria-live": "polite",
        "aria-expanded": "true",
        onClick: (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          collapsed = !collapsed;
          if (activeStatus) applyLabel(activeStatus);
        },
      },
      dotEl,
      iconEl,
      textEl,
    );
    const wrapEl = h("div", { class: "ggpp-subagent-pill-wrap" }, buttonEl);

    let lastAlignOffset = -1;
    let observedComposer: HTMLElement | null = null;
    let observedAlignRef: HTMLElement | null = null;

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            if (wrapEl.isConnected && currentComposer?.isConnected) {
              syncAlignment(currentComposer);
            }
          })
        : null;

    function clearResizeTargets() {
      resizeObserver?.disconnect();
      observedComposer = null;
      observedAlignRef = null;
    }

    function syncResizeTargets(composer: HTMLElement, alignRef: HTMLElement) {
      if (!resizeObserver) return;
      if (observedComposer === composer && observedAlignRef === alignRef) return;
      resizeObserver.disconnect();
      resizeObserver.observe(composer);
      resizeObserver.observe(wrapEl);
      if (alignRef !== composer && alignRef !== wrapEl) {
        resizeObserver.observe(alignRef);
      }
      observedComposer = composer;
      observedAlignRef = alignRef;
    }

    function syncAlignment(composer: HTMLElement) {
      if (!wrapEl.isConnected) return;
      const { alignRef } = resolvePillMount(composer);
      syncResizeTargets(composer, alignRef);
      if (
        typeof wrapEl.getBoundingClientRect !== "function" ||
        typeof alignRef.getBoundingClientRect !== "function"
      ) {
        return;
      }
      const offset = computePillAlignOffset(
        wrapEl.getBoundingClientRect(),
        alignRef.getBoundingClientRect(),
      );
      if (offset !== lastAlignOffset) {
        lastAlignOffset = offset;
        wrapEl.style.paddingLeft = offset > 0 ? `${offset}px` : "";
      }
    }

    function unmountPill() {
      clearResizeTargets();
      if (wrapEl.isConnected) {
        wrapEl.remove();
      }
      wrapEl.style.paddingLeft = "";
      lastAlignOffset = -1;
      lastLabel = "";
    }

    function ensureMounted(composer: HTMLElement) {
      const { beforeEl } = resolvePillMount(composer);
      if (beforeEl) {
        if (wrapEl.parentElement !== beforeEl.parentElement || wrapEl.nextElementSibling !== beforeEl) {
          beforeEl.before(wrapEl);
        }
      } else if (wrapEl.parentElement !== composer) {
        composer.prepend(wrapEl);
      }
      syncAlignment(composer);
    }

    function refresh() {
      if (ctx.signal.aborted) return;

      const status = findActiveSubagentStatus(document, {
        modelSel: gemini.SEL.modelResponse,
        turnSel: gemini.SEL.conversationTurn,
        userSel: gemini.SEL.userQuery,
        hasPromptContent: gemini.hasUserPromptContent,
      });
      activeStatus = status;

      if (!status) {
        unmountPill();
        return;
      }

      const composer = currentComposer?.isConnected ? currentComposer : gemini.composer();
      currentComposer = composer;
      if (!composer || !composer.isConnected) {
        unmountPill();
        return;
      }

      applyLabel(status);
      ensureMounted(composer);
    }

    function scheduleRefresh() {
      if (ctx.signal.aborted) return;
      if (timerId !== null) return;
      timerId = setTimeout(() => {
        timerId = null;
        if (rafId !== null) return;
        rafId = requestAnimationFrame(() => {
          rafId = null;
          refresh();
        });
      }, 60);
    }

    const observer = new MutationObserver((records) => {
      for (const rec of records) {
        const target = rec.target;
        if (target instanceof Node && wrapEl.contains(target)) continue;
        scheduleRefresh();
        return;
      }
    });
    if (document.body) {
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }

    const stopComposerWatch = gemini.watch(gemini.SEL.composer, (composer) => {
      currentComposer = composer;
      scheduleRefresh();
    });

    const stopResponseWatch = gemini.watch(gemini.SEL.modelResponse, () => {
      scheduleRefresh();
    });

    const onWindowResize = () => {
      if (wrapEl.isConnected && currentComposer?.isConnected) {
        syncAlignment(currentComposer);
      }
    };
    window.addEventListener("resize", onWindowResize);

    ctx.on("gemini:route", scheduleRefresh);
    ctx.on("gemini:response-start", scheduleRefresh);
    ctx.on("gemini:response-end", scheduleRefresh);
    ctx.on("gemini:generating", scheduleRefresh);

    ctx.cleanup(() => {
      window.removeEventListener("resize", onWindowResize);
      observer.disconnect();
      stopComposerWatch();
      stopResponseWatch();
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      activeStatus = null;
      unmountPill();
    });

    refresh();
  },
});
