import { definePlugin } from "../../shims/types";
import { isStreamingOrEditorNode } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";

export const ANSWER_NOW_ATTR = "data-ggpp-hide-answer-now";
export const ANSWER_NOW_WRAP_ATTR = "data-ggpp-hide-answer-now-wrap";

export const ANSWER_NOW_RE =
  /^(?:answer\s+now|skip\s+thinking|立即回复|立即回覆|立即回答|马上回复|馬上回覆|马上回答|跳过思考|跳過思考)$/i;

export const HIDE_ANSWER_NOW_CSS = `
[${ANSWER_NOW_ATTR}="1"],
[${ANSWER_NOW_WRAP_ATTR}="1"],
button[data-test-id="answer-now-button"],
[data-test-id="answer-now-button"],
button[data-testid="answer-now-button"],
[data-testid="answer-now-button"],
button[data-test-id="skip-thinking-button"],
[data-test-id="skip-thinking-button"],
button[data-testid="skip-thinking-button"],
[data-testid="skip-thinking-button"],
.answer-now-button,
.skip-thinking-button {
  display: none !important;
}
`;

const BUTTON_SEL = 'button, [role="button"]';
const EXCLUDED_ANCESTOR_SEL = '#ggpp-layer, .markdown, .response-content, message-content, pre, code, user-query, user-query-content, [data-test-id="user-query"], [data-testid="user-query"], [data-testid="user-prompt-content"], [data-testid="user-prompt-bubble"], [data-model-response-turn-id]';
const IGNORED_MUTATION_ANCESTOR_SEL = [
  "[data-chat-composer-dock]",
  "[data-lexical-editor]",
  "input-container",
  "#ggpp-layer",
  "[data-sidenav-island-root]",
  "side-navigation-content",
  "nav",
  "aside",
].join(", ");

function normalizeLabel(text: string | null | undefined): string {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

const ANSWER_NOW_ICON_NOISE_SEL =
  "mat-icon, gem-icon, svg, [aria-hidden='true'], [style*='font-variation-settings'], .google-symbols, .lumi-symbols, .material-icons, .material-symbols-outlined, .material-symbols-rounded";

function extractCleanButtonText(el: Element): string {
  if (typeof el.cloneNode === "function" && el.querySelector?.(ANSWER_NOW_ICON_NOISE_SEL)) {
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll?.(ANSWER_NOW_ICON_NOISE_SEL).forEach((n) => n.remove());
    return normalizeLabel(clone.textContent);
  }
  return normalizeLabel(el.textContent);
}

/** Check whether an interactive button element is Gemini's floating "Answer now" / "立即回复" button. */
export function isAnswerNowButton(el: Element | null | undefined): boolean {
  if (!el || typeof el.matches !== "function") return false;
  if (!el.matches(BUTTON_SEL)) return false;
  if (el.closest?.(EXCLUDED_ANCESTOR_SEL)) return false;
  const cls = typeof el.className === "string" ? el.className : "";
  if (/\bggpp-/.test(cls)) return false;

  const testId = (el.getAttribute("data-test-id") ?? el.getAttribute("data-testid") ?? "").trim().toLowerCase();
  if (testId === "answer-now-button" || testId === "skip-thinking-button") return true;

  const text = extractCleanButtonText(el);
  if (text && ANSWER_NOW_RE.test(text)) return true;

  const aria = normalizeLabel(el.getAttribute("aria-label"));
  if (aria && ANSWER_NOW_RE.test(aria)) return true;

  return false;
}

function isGuardedSingleChildWrapper(parent: Element | null | undefined): boolean {
  if (!parent) return false;
  const tag = parent.tagName?.toUpperCase();
  if (tag !== "DIV" && tag !== "SPAN") return false;
  if (
    parent.getAttribute?.("data-chat-composer-dock") !== null ||
    parent.getAttribute?.("data-chat-island-root") !== null ||
    parent.getAttribute?.("data-test-id") === "model-response" ||
    parent.getAttribute?.("data-testid") === "model-response"
  ) {
    return false;
  }
  if (parent.closest?.(EXCLUDED_ANCESTOR_SEL)) return false;
  const childCount =
    typeof parent.childElementCount === "number"
      ? parent.childElementCount
      : parent.children?.length;
  return childCount === 1;
}

/** Mark all matching "Answer now" / "立即回复" buttons under `root` so CSS hides them cleanly. */
export function hideAnswerNowButtons(root: ParentNode = document): number {
  if (!root || typeof root.querySelectorAll !== "function") return 0;
  let count = 0;
  const activeWrappers = new Set<Element>();
  const buttons = Array.from(root.querySelectorAll<HTMLElement>(BUTTON_SEL));
  for (const btn of buttons) {
    const parent = btn.parentElement;
    if (isAnswerNowButton(btn)) {
      if (btn.getAttribute(ANSWER_NOW_ATTR) !== "1") {
        btn.setAttribute(ANSWER_NOW_ATTR, "1");
      }
      if (parent && isGuardedSingleChildWrapper(parent)) {
        if (parent.getAttribute(ANSWER_NOW_WRAP_ATTR) !== "1") {
          parent.setAttribute(ANSWER_NOW_WRAP_ATTR, "1");
        }
        activeWrappers.add(parent);
      } else if (parent?.getAttribute?.(ANSWER_NOW_WRAP_ATTR) === "1") {
        parent.removeAttribute(ANSWER_NOW_WRAP_ATTR);
      }
      count++;
    } else if (btn.getAttribute(ANSWER_NOW_ATTR) === "1") {
      btn.removeAttribute(ANSWER_NOW_ATTR);
      if (parent?.getAttribute?.(ANSWER_NOW_WRAP_ATTR) === "1") {
        parent.removeAttribute(ANSWER_NOW_WRAP_ATTR);
      }
    }
  }
  for (const wrap of Array.from(root.querySelectorAll<HTMLElement>(`[${ANSWER_NOW_WRAP_ATTR}]`))) {
    if (!activeWrappers.has(wrap) && wrap.getAttribute(ANSWER_NOW_WRAP_ATTR) === "1") {
      wrap.removeAttribute(ANSWER_NOW_WRAP_ATTR);
    }
  }
  return count;
}

export function clearHiddenAnswerNowButtons(root: ParentNode = document): void {
  if (!root || typeof root.querySelectorAll !== "function") return;
  for (const el of Array.from(
    root.querySelectorAll<HTMLElement>(`[${ANSWER_NOW_ATTR}], [${ANSWER_NOW_WRAP_ATTR}]`),
  )) {
    el.removeAttribute(ANSWER_NOW_ATTR);
    el.removeAttribute(ANSWER_NOW_WRAP_ATTR);
  }
}

function mutationAddsButton(rec: MutationRecord): boolean {
  if (rec.type !== "childList" || rec.addedNodes.length === 0) return false;
  for (let i = 0; i < rec.addedNodes.length; i++) {
    const node = rec.addedNodes[i];
    if (!(node instanceof Element)) continue;
    if (node.matches(BUTTON_SEL) || node.querySelector(BUTTON_SEL)) {
      return true;
    }
  }
  return false;
}

export default definePlugin({
  id: "hideAnswerNow",
  name: "HideAnswerNow",
  description: "Hide Gemini's floating \"Answer now\" / \"立即回复\" button above the composer while thinking.",
  tags: ["Composer", "Appearance"],
  icon: I.eyeOff,
  enabledByDefault: true,
  updated: "2026-12-15",
  dependencies: ["gemini"],

  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    ctx.css(HIDE_ANSWER_NOW_CSS);

    let rafId: number | null = null;
    const scan = () => {
      rafId = null;
      hideAnswerNowButtons(document);
    };
    const schedule = () => {
      if (rafId !== null) return;
      rafId = typeof requestAnimationFrame === "function"
        ? requestAnimationFrame(scan)
        : window.setTimeout(scan, 16);
    };

    scan();

    const mo = new MutationObserver((records) => {
      let checkedGen = false;
      let generating = false;
      let lastTarget: Node | null = null;
      let lastSkip = false;
      for (let i = 0; i < records.length; i++) {
        const rec = records[i];
        const target = rec.target;
        if (target !== lastTarget) {
          lastTarget = target;
          if (isStreamingOrEditorNode(target)) {
            lastSkip = true;
          } else {
            const targetEl = target instanceof Element ? target : target.parentElement;
            lastSkip = Boolean(
              targetEl?.closest?.(IGNORED_MUTATION_ANCESTOR_SEL) ||
              targetEl?.closest?.("user-query, [data-test-id='user-query'], [data-testid='user-query']"),
            );
          }
        }
        if (lastSkip) continue;
        if (rec.type === "characterData") {
          const targetEl = target instanceof Element ? target : target.parentElement;
          if (!targetEl?.closest?.(BUTTON_SEL)) continue;
          schedule();
          return;
        }
        if (!checkedGen) {
          checkedGen = true;
          generating = gemini.isGenerating();
        }
        if (!generating && !mutationAddsButton(rec)) continue;
        if (generating && !mutationAddsButton(rec)) {
          const targetEl = target instanceof Element ? target : target.parentElement;
          if (targetEl?.closest?.("[data-model-response-turn-id]")) continue;
        }
        schedule();
        return;
      }
    });
    const observeRoot = document.body ?? document.documentElement;
    if (observeRoot) mo.observe(observeRoot, { childList: true, subtree: true });

    ctx.on("gemini:route", schedule);
    ctx.on("gemini:response-start", schedule);
    ctx.on("gemini:generating", schedule);

    ctx.cleanup(() => {
      mo.disconnect();
      if (rafId !== null) {
        if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
        else clearTimeout(rafId);
        rafId = null;
      }
      clearHiddenAnswerNowButtons(document);
    });
  },
});
