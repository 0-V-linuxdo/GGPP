import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  isTextEntryElement,
  MODAL_BUBBLE_ISOLATE_EVENTS,
  MODAL_CAPTURE_KEY_EVENTS,
  MODAL_CAPTURE_POINTER_EVENTS,
  OVERLAY_BUBBLE_ISOLATE_EVENTS,
  shouldBlockOutsideInputEvent,
  shouldSuppressOutsideFocusLoss,
} from "./modalIsolation";
import { isUsppOverlayTarget } from "./modalIsolation";

describe("modalIsolation", () => {
  test("isTextEntryElement identifies text inputs, textareas, and contenteditable only", () => {
    expect(isTextEntryElement({ tagName: "INPUT", type: "text" })).toBe(true);
    expect(isTextEntryElement({ tagName: "INPUT", type: "url" })).toBe(true);
    expect(isTextEntryElement({ tagName: "INPUT", type: "search" })).toBe(true);
    expect(isTextEntryElement({ tagName: "INPUT", type: "" })).toBe(true);
    expect(isTextEntryElement({ tagName: "TEXTAREA" })).toBe(true);
    expect(isTextEntryElement({ tagName: "DIV", isContentEditable: true })).toBe(true);

    expect(isTextEntryElement({ tagName: "BUTTON" })).toBe(false);
    expect(isTextEntryElement({ tagName: "INPUT", type: "checkbox" })).toBe(false);
    expect(isTextEntryElement({ tagName: "INPUT", type: "radio" })).toBe(false);
    expect(isTextEntryElement({ tagName: "INPUT", type: "file" })).toBe(false);
    expect(isTextEntryElement({ tagName: "INPUT", type: "range" })).toBe(false);
    expect(isTextEntryElement({ tagName: "DIV" })).toBe(false);
    expect(isTextEntryElement(null)).toBe(false);
  });

  test("shouldSuppressOutsideFocusLoss suppresses editor blur when focus moves into modal", () => {
    const input = { tagName: "INPUT" };
    const editor = { tagName: "DIV" };
    const backdrop = { contains: (n: unknown) => n === input || n === backdrop };

    expect(shouldSuppressOutsideFocusLoss(backdrop, editor, input, false)).toBe(true);
    expect(shouldSuppressOutsideFocusLoss(backdrop, editor, null, true)).toBe(true);
    expect(shouldSuppressOutsideFocusLoss(backdrop, editor, null, false)).toBe(false);
    expect(shouldSuppressOutsideFocusLoss(backdrop, input, editor, true)).toBe(false);
  });

  test("shouldBlockOutsideInputEvent blocks typing targeted outside the open modal", () => {
    const input = { tagName: "INPUT" };
    const editor = { tagName: "DIV" };
    const backdrop = { contains: (n: unknown) => n === input || n === backdrop };

    expect(shouldBlockOutsideInputEvent(backdrop, editor)).toBe(true);
    expect(shouldBlockOutsideInputEvent(backdrop, null)).toBe(true);
    expect(shouldBlockOutsideInputEvent(backdrop, input)).toBe(false);
  });

  test("event isolation lists cover pointer, keyboard, IME, clipboard, and focus events", () => {
    for (const ev of ["pointerdown", "mousedown", "click", "keydown", "input", "paste", "compositionend", "focusin", "focusout"]) {
      expect(MODAL_BUBBLE_ISOLATE_EVENTS).toContain(ev as (typeof MODAL_BUBBLE_ISOLATE_EVENTS)[number]);
    }
    for (const ev of ["keydown", "beforeinput", "input", "paste", "compositionstart"]) {
      expect(MODAL_CAPTURE_KEY_EVENTS).toContain(ev as (typeof MODAL_CAPTURE_KEY_EVENTS)[number]);
    }
    for (const ev of ["pointerdown", "mousedown", "click"]) {
      expect(MODAL_CAPTURE_POINTER_EVENTS).toContain(ev as (typeof MODAL_CAPTURE_POINTER_EVENTS)[number]);
      expect(OVERLAY_BUBBLE_ISOLATE_EVENTS).toContain(ev as (typeof OVERLAY_BUBBLE_ISOLATE_EVENTS)[number]);
    }
  });

  test("ui/index.ts wires modal, menu, and toast isolation guards", () => {
    const uiSrc = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    expect(uiSrc).toContain("stopBubbleEvents(backdrop, MODAL_BUBBLE_ISOLATE_EVENTS)");
    expect(uiSrc).toContain("shouldSuppressOutsideFocusLoss");
    expect(uiSrc).toContain("shouldBlockOutsideInputEvent");
    expect(uiSrc).toContain("isTextEntryElement");
    expect(uiSrc).toContain("stopBubbleEvents(menu, OVERLAY_BUBBLE_ISOLATE_EVENTS)");
    expect(uiSrc).toContain("stopBubbleEvents(el, OVERLAY_BUBBLE_ISOLATE_EVENTS)");
  });
});

describe("isUsppOverlayTarget", () => {
  test("recognizes uspp-ggpp-root and its descendants without matching regular nodes", () => {
    const root = { tagName: "USPP-GGPP-ROOT", parentNode: null };
    const shadowChild = { tagName: "BUTTON", parentNode: { host: root } };
    const regular = { tagName: "DIV", parentNode: { tagName: "BODY", parentNode: null } };
    expect(isUsppOverlayTarget(root)).toBe(true);
    expect(isUsppOverlayTarget(shadowChild)).toBe(true);
    expect(isUsppOverlayTarget(regular)).toBe(false);
    expect(isUsppOverlayTarget(null)).toBe(false);
  });
});
