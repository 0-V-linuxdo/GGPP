export type TurnRestartReason = "edit" | "redo";

export interface TurnRestartPayload {
  conversationId: string | null;
  reason: TurnRestartReason;
  userEl: HTMLElement | null;
  modelEl: HTMLElement | null;
  startedAt: number;
}

export const INLINE_EDIT_CONTAINER_SEL = [
  "user-query",
  "user-query-content",
  "[data-test-id='user-query']",
  "[data-testid='user-query']",
  "[data-testid='user-prompt-bubble']",
  "[data-test-id='user-prompt-bubble']",
  ".user-query-container",
  ".query-edit-container",
  ".edit-rich-textarea",
  ".edit-container",
  ".edit-form",
].join(", ");

const INLINE_EDIT_EXPLICIT_SCOPE_SEL = [
  ".query-edit-container",
  ".edit-rich-textarea",
  ".edit-container",
  ".edit-form",
  "[data-test-id*='edit' i]",
  "[data-testid*='edit' i]",
].join(", ");

const INLINE_EDIT_INPUT_SEL =
  "textarea, rich-textarea.edit-rich-textarea, [contenteditable='true']:not(.ql-clipboard), [contenteditable='']:not(.ql-clipboard), [contenteditable='plaintext-only']:not(.ql-clipboard)";

const MAIN_COMPOSER_EXCLUDE_SEL = [
  "#ggpp-layer",
  ".ggpp-modal",
  ".ggpp-backdrop",
  "[data-ggpp-own]",
  "[data-ggpp-silent-mask]",
  "input-container",
  "input-area-v2",
  "[data-test-id='input-area']",
  "[data-chat-composer-dock]",
  "side-navigation-content",
  "bard-sidenav",
  "[data-sidenav-island-root]",
].join(", ");

const EDIT_SUBMIT_HINT_RE =
  /\b(?:update|save(?:\s+and\s+submit)?|submit|send|confirm|apply)\b|更新|保存(?:并提交|並提交)?|提交|发送|傳送|确认|確認/i;
const EDIT_CANCEL_OR_NON_SUBMIT_RE =
  /\b(?:cancel|close|discard|edit(?:\s+prompt)?|copy(?:\s+prompt)?|star|unstar|more|expand|collapse|show\s+more|show\s+less)\b|取消|关闭|關閉|放弃|放棄|修改|编辑|編輯|复制|複製|收藏|取消收藏|展开|展開|收起/i;

const REDO_BUTTON_HINT_RE =
  /\b(?:regenerate(?:\s+drafts|\s+response)?|redo|try\s*again|retry(?:\s+response)?)\b|重新生成|再试一次|再試一次|重试|重試|重新回答/i;
const REDO_EXCLUDE_RE = /\b(?:cancel|stop|copy|share|good|bad|like|dislike|star|unstar)\b|取消|停止|复制|複製|分享|收藏/i;

function readButtonControlHint(btn: Element): string {
  const aria = btn.getAttribute?.("aria-label") ?? "";
  const testId = btn.getAttribute?.("data-test-id") ?? btn.getAttribute?.("data-testid") ?? "";
  const matIcon =
    btn.querySelector?.("[fonticon], [data-mat-icon-name]")?.getAttribute?.("fonticon") ??
    btn.querySelector?.("[data-mat-icon-name]")?.getAttribute?.("data-mat-icon-name") ??
    "";
  const text = (btn.textContent ?? "").replace(/\s+/g, " ").trim();
  return `${aria} ${testId} ${matIcon} ${text}`.trim();
}

function isDisabledButton(btn: Element): boolean {
  return (
    (btn as HTMLButtonElement).disabled === true ||
    Boolean(btn.hasAttribute?.("disabled")) ||
    btn.getAttribute?.("aria-disabled") === "true"
  );
}

export function isInlineUserEditInput(
  target: Element | null | undefined,
  userQuerySel = "user-query, [data-test-id='user-query'], [data-testid='user-query']",
): HTMLElement | null {
  if (!target || typeof target.closest !== "function") return null;
  if (target.closest(MAIN_COMPOSER_EXCLUDE_SEL)) return null;
  const input = target.closest<HTMLElement>(INLINE_EDIT_INPUT_SEL);
  if (!input || input.closest(MAIN_COMPOSER_EXCLUDE_SEL)) return null;
  const userEl = input.closest<HTMLElement>(userQuerySel) ?? input.closest<HTMLElement>(INLINE_EDIT_CONTAINER_SEL);
  if (!userEl) return null;
  return userEl;
}

export function isInlineUserEditCancelButton(
  target: Element | null | undefined,
  userQuerySel = "user-query, [data-test-id='user-query'], [data-testid='user-query']",
): HTMLElement | null {
  if (!target || typeof target.closest !== "function") return null;
  const btn = target.closest<HTMLElement>("button, [role='button']");
  if (!btn || btn.closest(MAIN_COMPOSER_EXCLUDE_SEL)) return null;
  const userEl = btn.closest<HTMLElement>(userQuerySel) ?? btn.closest<HTMLElement>(INLINE_EDIT_CONTAINER_SEL);
  if (!userEl) return null;
  const hint = readButtonControlHint(btn);
  if (/\b(?:cancel|discard)\b|取消|放弃|放棄/i.test(hint)) return userEl;
  return null;
}

/**
 * Detect a click on an inline user-message Edit "Update / Save / Submit" button
 * across both Legacy Angular (`<user-query>`) and Neon Island (`[data-test-id="user-query"]`).
 */
export function detectInlineEditSubmitClick(
  target: Element | null | undefined,
  userQuerySel = "user-query, [data-test-id='user-query'], [data-testid='user-query']",
): HTMLElement | null {
  if (!target || typeof target.closest !== "function") return null;
  const btn = target.closest<HTMLElement>("button, [role='button']");
  if (!btn || isDisabledButton(btn)) return null;
  if (btn.closest(MAIN_COMPOSER_EXCLUDE_SEL)) return null;
  if (btn.classList?.contains?.("ggpp-star-btn")) return null;

  const userEl = btn.closest<HTMLElement>(userQuerySel) ?? btn.closest<HTMLElement>(INLINE_EDIT_CONTAINER_SEL);
  if (!userEl) return null;

  const hint = readButtonControlHint(btn);
  if (EDIT_CANCEL_OR_NON_SUBMIT_RE.test(hint)) return null;

  const inExplicitEditScope = Boolean(
    btn.closest(INLINE_EDIT_EXPLICIT_SCOPE_SEL) || userEl.querySelector?.(INLINE_EDIT_INPUT_SEL),
  );
  if (!inExplicitEditScope) return null;

  const isSubmitType = btn.getAttribute?.("type")?.toLowerCase() === "submit";
  if (isSubmitType || EDIT_SUBMIT_HINT_RE.test(hint)) {
    return userEl;
  }
  return null;
}

/**
 * Detect a click on a model response "Redo / Regenerate / Try again" control
 * (inline action bar button or detached overlay menu item).
 */
export function detectModelRedoClick(
  target: Element | null | undefined,
  opts: {
    modelResponseSel?: string;
    lastInteractedModelEl?: HTMLElement | null;
    getAllModels?: () => HTMLElement[];
  } = {},
): { matched: true; modelEl: HTMLElement | null } | null {
  if (!target || typeof target.closest !== "function") return null;
  const btn = target.closest<HTMLElement>("button, [role='button'], [role='menuitem'], mat-option, gem-menu-item");
  if (!btn || isDisabledButton(btn)) return null;
  if (btn.closest("#ggpp-layer, .ggpp-modal, .ggpp-backdrop, [data-ggpp-own], [data-chat-composer-dock], input-container, input-area-v2")) {
    return null;
  }

  const modelSel =
    opts.modelResponseSel ?? "model-response, [data-test-id='model-response'], [data-testid='model-response']";
  const directModel = btn.closest<HTMLElement>(modelSel);
  const inOverlayMenu =
    !directModel &&
    Boolean(
      btn.closest(
        ".cdk-overlay-container, [data-base-ui-portal], [data-floating-ui-portal], [role='menu'], mat-menu",
      ),
    );
  if (!directModel && !inOverlayMenu) return null;

  const hint = readButtonControlHint(btn);
  if (!hint || REDO_EXCLUDE_RE.test(hint)) return null;
  if (!REDO_BUTTON_HINT_RE.test(hint)) return null;

  if (directModel) {
    return { matched: true, modelEl: directModel };
  }
  if (opts.lastInteractedModelEl?.isConnected) {
    return { matched: true, modelEl: opts.lastInteractedModelEl };
  }
  const all = opts.getAllModels?.() ?? [];
  return { matched: true, modelEl: all.length > 0 ? all[all.length - 1] : null };
}
