import { describe, expect, test } from "bun:test";
import { isManualStopEvent, isManualStopTarget, STOP_FALLBACK_SEL, STOP_ICON_SEL } from "./stopPauseHelper";

interface MockNodeInit {
  tag: string;
  id?: string;
  classes?: string[];
  attrs?: Record<string, string>;
  children?: MockEl[];
}

/**
 * Zero-dependency lightweight DOM element mock supporting `matches`, `closest`,
 * `querySelector`, `getAttribute`, and parent/child traversal for unit tests.
 */
class MockEl {
  tag: string;
  id: string;
  classes: Set<string>;
  attrs: Record<string, string>;
  parentElement: MockEl | null = null;
  children: MockEl[] = [];

  constructor(init: MockNodeInit) {
    this.tag = init.tag.toLowerCase();
    this.id = init.id ?? "";
    this.classes = new Set(init.classes ?? []);
    this.attrs = { ...(init.attrs ?? {}) };
    for (const child of init.children ?? []) {
      child.parentElement = this;
      this.children.push(child);
    }
  }

  getAttribute(name: string): string | null {
    if (name === "id") return this.id || null;
    if (name === "class") return [...this.classes].join(" ") || null;
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }

  matches(selector: string): boolean {
    return splitTopLevel(selector, ",").some((part) => this.matchesSingle(part.trim()));
  }

  private matchesSingle(raw: string): boolean {
    if (!raw) return false;
    // Handle `:is(...)` wrapper
    if (raw.startsWith(":is(") && raw.endsWith(")")) {
      return this.matches(raw.slice(4, -1));
    }
    // Descendant combinator: rightmost simple selector must match `this`,
    // and preceding parts must match ancestors in order.
    const chain = splitTopLevelWhitespace(raw);
    if (chain.length > 1) {
      if (!this.matchesCompound(chain[chain.length - 1])) return false;
      let idx = chain.length - 2;
      let cur = this.parentElement;
      while (cur && idx >= 0) {
        if (cur.matchesCompound(chain[idx])) idx--;
        cur = cur.parentElement;
      }
      return idx < 0;
    }
    return this.matchesCompound(chain[0]);
  }

  private matchesCompound(sel: string): boolean {
    let rest = sel;

    // Handle `:has(...)` pseudo-class
    const hasMatch = rest.match(/:has\((.+)\)$/);
    if (hasMatch) {
      const innerSel = hasMatch[1];
      rest = rest.slice(0, hasMatch.index);
      if (!this.querySelector(innerSel)) return false;
    }

    // Parse tag name (optional leading identifier)
    const tagMatch = rest.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
    if (tagMatch) {
      if (this.tag !== tagMatch[0].toLowerCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }

    // Parse remaining `#id`, `.class`, `[attr...]` tokens
    while (rest.length > 0) {
      if (rest[0] === "#") {
        const m = rest.match(/^#([a-zA-Z0-9_-]+)/);
        if (!m || this.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === ".") {
        const m = rest.match(/^\.([a-zA-Z0-9_-]+)/);
        if (!m || !this.classes.has(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === "[") {
        const closeIdx = rest.indexOf("]");
        if (closeIdx === -1) return false;
        const body = rest.slice(1, closeIdx).trim();
        rest = rest.slice(closeIdx + 1);
        const attrMatch = body.match(/^([a-zA-Z0-9_-]+)\s*(\*=|=)\s*['"]([^'"]*)['"](?:\s+(i))?$/);
        if (!attrMatch) return false;
        const [, attrName, op, expected, caseInsensitive] = attrMatch;
        const actual = this.getAttribute(attrName);
        if (actual === null) return false;
        const lhs = caseInsensitive ? actual.toLowerCase() : actual;
        const rhs = caseInsensitive ? expected.toLowerCase() : expected;
        if (op === "=" && lhs !== rhs) return false;
        if (op === "*=" && !lhs.includes(rhs)) return false;
      } else {
        return false;
      }
    }
    return true;
  }

  closest(selector: string): MockEl | null {
    let cur: MockEl | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelector(selector: string): MockEl | null {
    for (const child of this.children) {
      if (child.matches(selector)) return child;
      const nested = child.querySelector(selector);
      if (nested) return nested;
    }
    return null;
  }
}

function splitTopLevel(input: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === "(" || ch === "[") {
      depth++;
    } else if (ch === ")" || ch === "]") {
      depth--;
    } else if (ch === sep && depth === 0) {
      parts.push(input.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(input.slice(start));
  return parts;
}

function splitTopLevelWhitespace(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = -1;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      if (start === -1) start = i;
      quote = ch;
    } else if (ch === "(" || ch === "[") {
      if (start === -1) start = i;
      depth++;
    } else if (ch === ")" || ch === "]") {
      depth--;
    } else if (/\s/.test(ch) && depth === 0) {
      if (start !== -1) {
        parts.push(input.slice(start, i));
        start = -1;
      }
    } else if (start === -1) {
      start = i;
    }
  }
  if (start !== -1) parts.push(input.slice(start));
  return parts;
}

const GEMINI_STOP_SEL =
  ":is([data-test-id='send-button-container'] gem-icon-button.send-button.stop, .send-button-container gem-icon-button.send-button.stop, button[aria-label='Stop response'], button[aria-label*='停止'])";
const IMMERSIVE_SEL = "immersive-entry-chip, immersive-panel, code-immersive-panel, inline-preview";

const asTarget = (el: MockEl | { parentElement: MockEl | null } | null) =>
  el as unknown as EventTarget | null;

describe("STOP_FALLBACK_SEL & STOP_ICON_SEL", () => {
  test("includes all required Gemini stop button fallback selectors", () => {
    expect(STOP_FALLBACK_SEL).toContain("button.stop");
    expect(STOP_FALLBACK_SEL).toContain('[data-test-id="stop-button"]');
    expect(STOP_FALLBACK_SEL).toContain('button[aria-label*="Stop" i]');
    expect(STOP_FALLBACK_SEL).toContain('button[aria-label*="停止"]');
    expect(STOP_ICON_SEL).toContain('mat-icon[fonticon="stop"]');
    expect(STOP_ICON_SEL).toContain('[data-mat-icon-name="stop"]');
    expect(STOP_ICON_SEL).toContain(".stop-icon");
  });
});

describe("isManualStopEvent — native Stop button variants (EN, ZH, icon, data-test-id, .stop)", () => {
  test("matches trusted click and pointerdown on EN 'Stop response' button and child icon", () => {
    const icon = new MockEl({ tag: "mat-icon", attrs: { fonticon: "stop" } });
    const btn = new MockEl({
      tag: "button",
      attrs: { "aria-label": "Stop response" },
      children: [icon],
    });
    const opts = { stopSel: GEMINI_STOP_SEL, immersiveSel: IMMERSIVE_SEL };

    expect(isManualStopEvent({ isTrusted: true, button: 0, target: asTarget(btn) }, opts)).toBe(true);
    expect(isManualStopEvent({ isTrusted: true, button: 0, target: asTarget(icon) }, opts)).toBe(true);
  });

  test("matches trusted click on EN case-insensitive 'Stop generating' aria-label", () => {
    const btn = new MockEl({
      tag: "button",
      attrs: { "aria-label": "stop generating" },
    });
    expect(
      isManualStopEvent(
        { isTrusted: true, target: asTarget(btn) },
        { stopSel: GEMINI_STOP_SEL, immersiveSel: IMMERSIVE_SEL },
      ),
    ).toBe(true);
  });

  test("matches trusted click on ZH '停止回答' / '停止生成' button", () => {
    const span = new MockEl({ tag: "span" });
    const btn = new MockEl({
      tag: "button",
      attrs: { "aria-label": "停止回答" },
      children: [span],
    });
    const textNode = { parentElement: span };

    expect(
      isManualStopEvent(
        { isTrusted: true, target: asTarget(textNode) },
        { stopSel: GEMINI_STOP_SEL, immersiveSel: IMMERSIVE_SEL },
      ),
    ).toBe(true);
  });

  test("matches trusted click on localized (non-EN/ZH) button containing mat-icon[fonticon='stop'], [data-mat-icon-name='stop'], or .stop-icon", () => {
    const matIcon = new MockEl({ tag: "mat-icon", attrs: { fonticon: "stop" } });
    const jpBtn = new MockEl({
      tag: "button",
      attrs: { "aria-label": "回答を停止" },
      children: [matIcon],
    });

    const dataIcon = new MockEl({ tag: "span", attrs: { "data-mat-icon-name": "stop" } });
    const frBtn = new MockEl({
      tag: "button",
      attrs: { "aria-label": "Arrêter la réponse" },
      children: [dataIcon],
    });

    const classIcon = new MockEl({ tag: "div", classes: ["stop-icon"] });
    const deBtn = new MockEl({
      tag: "button",
      attrs: { "aria-label": "Antwort anhalten" },
      children: [classIcon],
    });

    const opts = { stopSel: GEMINI_STOP_SEL, immersiveSel: IMMERSIVE_SEL };
    expect(isManualStopEvent({ isTrusted: true, target: asTarget(jpBtn) }, opts)).toBe(true);
    expect(isManualStopEvent({ isTrusted: true, target: asTarget(matIcon) }, opts)).toBe(true);
    expect(isManualStopEvent({ isTrusted: true, target: asTarget(frBtn) }, opts)).toBe(true);
    expect(isManualStopEvent({ isTrusted: true, target: asTarget(dataIcon) }, opts)).toBe(true);
    expect(isManualStopEvent({ isTrusted: true, target: asTarget(deBtn) }, opts)).toBe(true);
    expect(isManualStopEvent({ isTrusted: true, target: asTarget(classIcon) }, opts)).toBe(true);
  });

  test("matches button.stop and [data-test-id='stop-button'] even when primary stopSel does not match", () => {
    const dotStop = new MockEl({ tag: "button", classes: ["stop"] });
    const testIdStop = new MockEl({ tag: "button", attrs: { "data-test-id": "stop-button" } });
    const opts = { stopSel: ".non-matching-legacy-stop", immersiveSel: IMMERSIVE_SEL };

    expect(isManualStopEvent({ isTrusted: true, target: asTarget(dotStop) }, opts)).toBe(true);
    expect(isManualStopEvent({ isTrusted: true, target: asTarget(testIdStop) }, opts)).toBe(true);
  });

  test("matches gem-icon-button.send-button.stop inside [data-test-id='send-button-container']", () => {
    const innerBtn = new MockEl({ tag: "button" });
    const gemBtn = new MockEl({
      tag: "gem-icon-button",
      classes: ["send-button", "stop"],
      children: [innerBtn],
    });
    new MockEl({
      tag: "div",
      attrs: { "data-test-id": "send-button-container" },
      children: [gemBtn],
    });

    expect(
      isManualStopEvent(
        { isTrusted: true, target: asTarget(innerBtn) },
        { stopSel: GEMINI_STOP_SEL, immersiveSel: IMMERSIVE_SEL },
      ),
    ).toBe(true);
  });
});

describe("isManualStopEvent — internalStopActive & trust handling", () => {
  const stopBtn = new MockEl({ tag: "button", attrs: { "aria-label": "Stop response" } });

  test("ignores untrusted synthetic click when internalStopActive is true", () => {
    expect(
      isManualStopEvent(
        { isTrusted: false, target: asTarget(stopBtn) },
        { stopSel: GEMINI_STOP_SEL, immersiveSel: IMMERSIVE_SEL, internalStopActive: true },
      ),
    ).toBe(false);
  });

  test("ignores untrusted synthetic click even when internalStopActive is false", () => {
    expect(
      isManualStopEvent(
        { isTrusted: false, target: asTarget(stopBtn) },
        { stopSel: GEMINI_STOP_SEL, immersiveSel: IMMERSIVE_SEL, internalStopActive: false },
      ),
    ).toBe(false);
  });

  test("honors real trusted user click/pointerdown even when internalStopActive is true", () => {
    expect(
      isManualStopEvent(
        { isTrusted: true, button: 0, target: asTarget(stopBtn) },
        { stopSel: GEMINI_STOP_SEL, immersiveSel: IMMERSIVE_SEL, internalStopActive: true },
      ),
    ).toBe(true);
  });

  test("ignores non-primary mouse button (e.g. right-click) on Stop button", () => {
    expect(
      isManualStopEvent(
        { isTrusted: true, button: 2, target: asTarget(stopBtn) },
        { stopSel: GEMINI_STOP_SEL, immersiveSel: IMMERSIVE_SEL },
      ),
    ).toBe(false);
  });
});

describe("isManualStopEvent — exclusions (immersive/canvas, #ggpp-layer, non-stop buttons)", () => {
  test("ignores Stop buttons inside immersive/canvas host", () => {
    const canvasStop = new MockEl({
      tag: "button",
      classes: ["stop"],
      attrs: { "aria-label": "Stop response" },
    });
    new MockEl({ tag: "immersive-panel", children: [canvasStop] });

    const previewStop = new MockEl({
      tag: "button",
      attrs: { "data-test-id": "stop-button" },
    });
    new MockEl({ tag: "code-immersive-panel", children: [previewStop] });

    const opts = { stopSel: GEMINI_STOP_SEL, immersiveSel: IMMERSIVE_SEL };
    expect(isManualStopEvent({ isTrusted: true, target: asTarget(canvasStop) }, opts)).toBe(false);
    expect(isManualStopEvent({ isTrusted: true, target: asTarget(previewStop) }, opts)).toBe(false);
  });

  test("ignores Stop buttons inside #ggpp-layer", () => {
    const ggppIcon = new MockEl({ tag: "mat-icon", attrs: { fonticon: "stop" } });
    const ggppBtn = new MockEl({
      tag: "button",
      classes: ["stop"],
      attrs: { "aria-label": "Stop queue" },
      children: [ggppIcon],
    });
    new MockEl({ tag: "div", id: "ggpp-layer", children: [ggppBtn] });

    const opts = { stopSel: GEMINI_STOP_SEL, immersiveSel: IMMERSIVE_SEL };
    expect(isManualStopEvent({ isTrusted: true, target: asTarget(ggppBtn) }, opts)).toBe(false);
    expect(isManualStopEvent({ isTrusted: true, target: asTarget(ggppIcon) }, opts)).toBe(false);
  });

  test("ignores normal Send button and unrelated buttons / null targets", () => {
    const sendBtn = new MockEl({
      tag: "button",
      classes: ["send-button"],
      attrs: { "aria-label": "Send message" },
    });
    const opts = { stopSel: GEMINI_STOP_SEL, immersiveSel: IMMERSIVE_SEL };

    expect(isManualStopEvent({ isTrusted: true, target: asTarget(sendBtn) }, opts)).toBe(false);
    expect(isManualStopEvent({ isTrusted: true, target: null }, opts)).toBe(false);
    expect(isManualStopTarget(null, GEMINI_STOP_SEL, IMMERSIVE_SEL)).toBe(false);
  });
});
