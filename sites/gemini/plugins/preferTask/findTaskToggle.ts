import { classString } from "../../../../src/lib/dom";

/** Find Gemini's new-chat Chat|Task segmented control. Not the Neon model picker. */

export const TASK_TOGGLE_NAME = /^(chat|task|tasks|聊天|任务|任務)$/i;
export const TASK_TOGGLE_TASK = /^(task|tasks|任务|任務)$/i;
export const TASK_TOGGLE_CHAT = /^(chat|聊天)$/i;
export const TASK_TOGGLE_EXCLUDE =
  "bard-mode-switcher, .model-picker-container, [data-test-id='bard-mode-menu-button'], temp-chat-button, side-navigation-content, [data-sidenav-island-root], .cdk-overlay-container, gem-menu, [role='menu']";

const CLICKABLE = "button, [role='button'], [role='tab'], [role='radio']";
const SELECTED_CLASS =
  /(?:^|\s)(?:selected|mdc-segmented-button\S*selected|mat-button-toggle-checked|mdc-tab--active)(?:\s|$)/i;

export function taskToggleName(el: Element): string {
  return (el.getAttribute("aria-label") || (el as HTMLElement).innerText || el.textContent || "")
    .replace(/\s+/g, " ")
    .trim();
}

function selectionState(el: Element): boolean | null {
  for (const attr of ["aria-pressed", "aria-checked", "aria-selected"] as const) {
    const value = el.getAttribute(attr);
    if (value === "true") return true;
    if (value === "false") return false;
  }
  return null;
}

export function isTaskToggleSelected(el: Element): boolean {
  const own = selectionState(el);
  if (own === true) return true;
  if (own === false) return false;
  const wrap = el.closest("[aria-pressed], [aria-checked], [aria-selected]");
  if (wrap && wrap !== el) {
    const nested = selectionState(wrap);
    if (nested === true) return true;
    if (nested === false) return false;
  }
  if (SELECTED_CLASS.test(classString(el)) || el.classList.contains("selected")) return true;
  const selectedWrap = el.closest("[class*='selected'], [class*='checked']");
  return !!selectedWrap && selectedWrap !== el && SELECTED_CLASS.test(classString(selectedWrap));
}

function isExcluded(el: Element): boolean {
  try {
    return !!el.closest(TASK_TOGGLE_EXCLUDE);
  } catch {
    return false;
  }
}

function pillsIn(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(CLICKABLE)].filter((el) => {
    if (isExcluded(el)) return false;
    return TASK_TOGGLE_NAME.test(taskToggleName(el));
  });
}

/** Return the Task pill only when a Chat sibling shares a nearby parent. */
export function findTaskToggle(root: ParentNode = document): HTMLElement | null {
  const pills = pillsIn(root);
  if (pills.length < 2) return null;
  const tasks = pills.filter((el) => TASK_TOGGLE_TASK.test(taskToggleName(el)));
  for (const task of tasks) {
    let parent: Element | null = task.parentElement;
    for (let depth = 0; depth < 4 && parent; depth++, parent = parent.parentElement) {
      const named = pills.filter((el) => parent!.contains(el));
      const chats = named.filter((el) => TASK_TOGGLE_CHAT.test(taskToggleName(el)));
      const taskCount = named.filter((el) => TASK_TOGGLE_TASK.test(taskToggleName(el))).length;
      if (chats.length >= 1 && taskCount >= 1 && named.length <= 4) return task;
    }
  }
  return null;
}

export function shouldClickTask(task: HTMLElement | null): task is HTMLElement {
  return !!task && !isTaskToggleSelected(task);
}
