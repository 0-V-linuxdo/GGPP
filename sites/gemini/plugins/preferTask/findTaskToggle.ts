import { classString } from "../../../../src/lib/dom";

/** Find Gemini's new-chat Chat|Task segmented control. Not the Neon model picker. */

export const CHAT_VE_JSLOG_PREFIX = "370079;";
export const TASK_VE_JSLOG_PREFIX = "370080;";

export const TASK_TOGGLE_NAME = /^(?:chat|task|tasks|assign|assign a task|聊天|對話|对话|任务|任務)$/i;
export const TASK_TOGGLE_TASK = /^(?:task|tasks|assign|assign a task|任务|任務)$/i;
export const TASK_TOGGLE_CHAT = /^(?:chat|聊天|對話|对话)$/i;
export const TASK_TOGGLE_EXCLUDE = [
  "bard-mode-switcher",
  ".model-picker-container",
  "[data-test-id='bard-mode-menu-button']",
  "[data-testid='bard-mode-menu-button']",
  "temp-chat-button",
  "[data-test-id*='temp-chat' i]",
  "[data-testid*='temp-chat' i]",
  "side-navigation-content",
  "[data-sidenav-island-root]",
  "[data-test-id='side-nav']",
  ".cdk-overlay-container",
  "[data-base-ui-portal]",
  "[data-floating-ui-portal]",
  "gem-menu",
  "[role='menu']",
  "[role='dialog']",
  "#ggpp-layer",
  "user-query",
  "[data-test-id='user-query']",
  "[data-testid='user-query']",
  "model-response",
  "[data-test-id='model-response']",
  "[data-testid='model-response']",
  "[data-model-response-turn-id]",
].join(", ");

const CLICKABLE = "button, [role='button'], [role='tab'], [role='radio']";
const ICON_OR_SR_NOISE_SEL =
  "mat-icon, gem-icon, svg, .google-symbols, .lumi-symbols, .material-icons, .material-symbols-outlined, .material-symbols-rounded, [fonticon], [data-mat-icon-name], [style*='font-variation-settings'], [aria-hidden='true'], .cdk-visually-hidden, .sr-only, .visually-hidden";
const SELECTED_CLASS =
  /(?:^|\s)(?:selected|gem-segmented-button-selected|mdc-segmented-button\S*selected|mat-button-toggle-checked|mdc-tab--active)(?:\s|$)/i;

function normalizeWhitespace(raw: string | null | undefined): string {
  return String(raw ?? "").replace(/\s+/g, " ").trim();
}

function extractCleanedVisibleText(el: Element): string {
  try {
    if (typeof el.cloneNode === "function") {
      const clone = el.cloneNode(true) as Element;
      if (typeof clone.querySelectorAll === "function") {
        for (const noise of Array.from(clone.querySelectorAll(ICON_OR_SR_NOISE_SEL))) {
          noise.remove?.();
        }
      }
      return normalizeWhitespace(clone.textContent);
    }
  } catch {
    /* minimal mock DOM fallback */
  }
  return normalizeWhitespace(el.textContent || (el as HTMLElement).innerText || "");
}

export function taskToggleName(el: Element): string {
  const visible = extractCleanedVisibleText(el);
  const aria = normalizeWhitespace(el.getAttribute("aria-label"));
  if (visible && TASK_TOGGLE_NAME.test(visible)) return visible;
  if (aria && TASK_TOGGLE_NAME.test(aria)) return aria;
  return aria || visible;
}

function hasTruthyFlagAttr(el: Element, attr: string): boolean {
  const val = el.getAttribute(attr);
  return val !== null && val !== "false" && val !== "0";
}

function hasPositiveSelection(el: Element): boolean {
  for (const attr of ["aria-pressed", "aria-checked", "aria-selected"] as const) {
    if (el.getAttribute(attr) === "true") return true;
  }
  if (
    hasTruthyFlagAttr(el, "data-active") ||
    hasTruthyFlagAttr(el, "data-composite-item-active") ||
    hasTruthyFlagAttr(el, "data-selected")
  ) {
    return true;
  }
  const dataState = (el.getAttribute("data-state") ?? "").trim().toLowerCase();
  if (dataState === "active" || dataState === "on" || dataState === "checked") return true;
  if (SELECTED_CLASS.test(classString(el)) || el.classList?.contains?.("selected")) return true;
  return false;
}

export function isTaskToggleSelected(el: Element): boolean {
  if (hasPositiveSelection(el)) return true;
  const wrap = el.parentElement?.closest?.(
    "gem-segmented-button, [role='tab'], [role='radio'], [aria-pressed], [aria-checked], [aria-selected], [data-active], [data-composite-item-active], [data-selected], [data-state], [class*='selected'], [class*='checked']",
  );
  if (wrap && hasPositiveSelection(wrap)) return true;
  return false;
}

function isExcluded(el: Element): boolean {
  try {
    return !!el.closest(TASK_TOGGLE_EXCLUDE);
  } catch {
    return false;
  }
}

function hasVeJslog(el: Element, prefix: string): boolean {
  const jslog = (el.getAttribute("jslog") ?? "").trim();
  return jslog.startsWith(prefix);
}

function leafClickablesIn(root: ParentNode): HTMLElement[] {
  const all = [...root.querySelectorAll<HTMLElement>(CLICKABLE)].filter((el) => !isExcluded(el));
  if (all.length <= 1) return all;
  return all.filter((el) => !all.some((other) => other !== el && el.contains(other)));
}

function sharesNearbyParent(a: Element, b: Element, root: ParentNode, maxDepth = 7): boolean {
  let parent: Element | null = a.parentElement;
  for (let depth = 0; depth < maxDepth && parent; depth++, parent = parent.parentElement) {
    if (parent.contains(b)) return true;
    if (parent === root) break;
  }
  return false;
}

export interface TaskTogglePair {
  chat: HTMLElement | null;
  task: HTMLElement;
}

/** Locate both Chat and Task controls across Island UI (`[data-zero-state-composer-foot]` / VE `370080`) and Legacy Angular (`chat-spark-toggle`). */
export function findTaskTogglePair(root: ParentNode = document): TaskTogglePair | null {
  // Fast path: direct VE jslog attribute query avoids scanning all buttons in the document.
  try {
    const directVeTasks = [...root.querySelectorAll<HTMLElement>(`[jslog^='${TASK_VE_JSLOG_PREFIX}']`)].filter(
      (el) => !isExcluded(el),
    );
    if (directVeTasks.length > 0) {
      const directVeChats = [...root.querySelectorAll<HTMLElement>(`[jslog^='${CHAT_VE_JSLOG_PREFIX}']`)].filter(
        (el) => !isExcluded(el),
      );
      for (const task of directVeTasks) {
        const pairedChat = directVeChats.find((chat) => sharesNearbyParent(task, chat, root, 7)) ?? null;
        if (pairedChat || task.closest?.("[data-zero-state-composer-foot], chat-spark-toggle")) {
          return { chat: pairedChat, task };
        }
      }
    }
  } catch {
    /* fallback to full leafClickablesIn scan */
  }

  const clickables = leafClickablesIn(root);
  if (!clickables.length) return null;

  // 1. Locale-invariant VE IDs (`370079` = Chat, `370080` = Task) shared by Island UI and Legacy Angular UI.
  const veTasks = clickables.filter((el) => hasVeJslog(el, TASK_VE_JSLOG_PREFIX));
  if (veTasks.length > 0) {
    const veChats = clickables.filter((el) => hasVeJslog(el, CHAT_VE_JSLOG_PREFIX));
    for (const task of veTasks) {
      const pairedChat = veChats.find((chat) => sharesNearbyParent(task, chat, root, 7)) ?? null;
      if (pairedChat || task.closest?.("[data-zero-state-composer-foot], chat-spark-toggle")) {
        return { chat: pairedChat, task };
      }
    }
  }

  // 2. Multilingual Chat | Task sibling pill pair (`Chat`/`聊天`/`對話`/`对话` + `Task`/`任務`/`任务`).
  const pills = clickables.filter((el) => TASK_TOGGLE_NAME.test(taskToggleName(el)));
  if (pills.length < 2) return null;
  const tasks = pills.filter((el) => TASK_TOGGLE_TASK.test(taskToggleName(el)));
  for (const task of tasks) {
    let parent: Element | null = task.parentElement;
    for (let depth = 0; depth < 7 && parent; depth++, parent = parent.parentElement) {
      const named = pills.filter((el) => parent!.contains(el));
      const chats = named.filter((el) => TASK_TOGGLE_CHAT.test(taskToggleName(el)));
      const taskCount = named.filter((el) => TASK_TOGGLE_TASK.test(taskToggleName(el))).length;
      if (chats.length >= 1 && taskCount >= 1 && named.length <= 4) {
        return { chat: chats[0] ?? null, task };
      }
      if (parent === root) break;
    }
  }
  return null;
}

/** Return the Task pill only when paired with a Chat sibling or verified VE/composer-foot toggle. */
export function findTaskToggle(root: ParentNode = document): HTMLElement | null {
  return findTaskTogglePair(root)?.task ?? null;
}

export function shouldClickTask(task: HTMLElement | null): task is HTMLElement {
  return !!task && !isTaskToggleSelected(task);
}
