/**
 * Event and focus isolation helpers for GG++ modals, menus, and toasts.
 *
 * Gemini's Angular/CDK overlays (such as the `@` mentions popup) dismiss on
 * outside pointer/click events or `.ql-editor` `focusout`/`blur`, and Gemini's
 * global keyboard/paste listeners can capture events that bubble out of
 * `#ggpp-layer`. Keeping these rules in a small pure module makes both the
 * runtime guards and their unit tests straightforward.
 */

export const MODAL_BUBBLE_ISOLATE_EVENTS = [
  "pointerdown",
  "pointerup",
  "mousedown",
  "mouseup",
  "click",
  "dblclick",
  "auxclick",
  "contextmenu",
  "touchstart",
  "touchend",
  "wheel",
  "keydown",
  "keyup",
  "keypress",
  "beforeinput",
  "input",
  "compositionstart",
  "compositionupdate",
  "compositionend",
  "paste",
  "cut",
  "copy",
  "focusin",
  "focusout",
] as const;

export const OVERLAY_BUBBLE_ISOLATE_EVENTS = [
  "pointerdown",
  "pointerup",
  "mousedown",
  "mouseup",
  "click",
  "dblclick",
  "auxclick",
  "contextmenu",
  "touchstart",
  "touchend",
] as const;

export const MODAL_CAPTURE_KEY_EVENTS = [
  "keydown",
  "keypress",
  "keyup",
  "beforeinput",
  "input",
  "compositionstart",
  "compositionupdate",
  "compositionend",
  "paste",
] as const;

export const MODAL_CAPTURE_POINTER_EVENTS = [
  "pointerdown",
  "mousedown",
  "pointerup",
  "mouseup",
  "click",
  "auxclick",
  "contextmenu",
] as const;

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "submit",
  "reset",
  "checkbox",
  "radio",
  "file",
  "image",
  "range",
  "color",
  "hidden",
]);

export interface ContainsLike {
  contains(node: unknown): boolean;
}

/**
 * True for editable text fields (`<textarea>`, text-like `<input>`, or
 * `contenteditable`) whose native focus/caret/selection behavior works via the
 * browser's default action even when pointer/click propagation is stopped at
 * `window` capture (preventing `document` capture outside-click dispatchers
 * like Angular CDK from dismissing underlying popups).
 */
export function isTextEntryElement(node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  const el = node as {
    tagName?: unknown;
    type?: unknown;
    isContentEditable?: unknown;
    getAttribute?: (name: string) => string | null;
  };
  const tag = typeof el.tagName === "string" ? el.tagName.toLowerCase() : "";
  if (tag === "textarea") return true;
  if (tag === "input") {
    const rawType = typeof el.type === "string" ? el.type : (el.getAttribute?.("type") ?? "text");
    const type = rawType.trim().toLowerCase() || "text";
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return el.isContentEditable === true;
}

/**
 * True when a `focusout`/`blur` event leaving an element outside the modal
 * should be suppressed at `window` capture because focus is moving into the
 * modal (or within the active modal focus transition window).
 */
export function shouldSuppressOutsideFocusLoss(
  backdrop: ContainsLike,
  target: unknown,
  relatedTarget: unknown,
  withinTransitionWindow: boolean,
): boolean {
  if (target && backdrop.contains(target)) return false;
  if (relatedTarget && backdrop.contains(relatedTarget)) return true;
  return withinTransitionWindow;
}

/**
 * True when a keyboard/input/paste event fired while a modal is open targets
 * an element outside the modal (such as Gemini's `.ql-editor`) and must be
 * blocked so keystrokes never leak into the underlying composer.
 */
export function shouldBlockOutsideInputEvent(backdrop: ContainsLike, target: unknown): boolean {
  if (!target) return true;
  return !backdrop.contains(target);
}

/**
 * True when an event target is (or sits inside) Userscript++'s own shadow-DOM
 * host (`<uspp-ggpp-root>`). Never swallow pointer events targeting it, so any
 * framework toast/dialog above `#ggpp-layer` remains clickable and closeable.
 */
export function isUsppOverlayTarget(node: unknown): boolean {
  let cur = node as { tagName?: unknown; parentNode?: unknown; host?: unknown } | null;
  while (cur && typeof cur === "object") {
    const tag = typeof cur.tagName === "string" ? cur.tagName.toLowerCase() : "";
    if (tag === "uspp-ggpp-root" || tag.startsWith("uspp-ggpp-")) return true;
    cur = (cur.parentNode ?? cur.host ?? null) as typeof cur;
  }
  return false;
}

export function stopBubbleEvents(target: EventTarget, events: readonly string[]): void {
  const stop = (e: Event) => {
    e.stopPropagation();
  };
  for (const name of events) {
    target.addEventListener(name, stop);
  }
}
