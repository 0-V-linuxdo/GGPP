import { describe, expect, test } from "bun:test";
import { SEL, cleanModelName, extractEditorText, extractModelTriggerName, isActionableSendButton, setEditorElementText } from "../gemini/index";
import { hasActiveThinkingOrToolCall, hasLiveSteerOrPendingContinuation } from "../gemini/generationState";
import { hasQueueSendBeenAccepted } from "./index";

class MockDataTransfer {
  private store = new Map<string, string>();
  setData(type: string, value: string) {
    this.store.set(type, value);
  }
  getData(type: string): string {
    return this.store.get(type) ?? "";
  }
}

class MockEvent {
  type: string;
  bubbles: boolean;
  cancelable: boolean;
  defaultPrevented = false;
  inputType?: string;
  data?: string | null;
  key?: string;
  code?: string;
  clipboardData?: MockDataTransfer;

  constructor(
    type: string,
    init: {
      bubbles?: boolean;
      cancelable?: boolean;
      inputType?: string;
      data?: string | null;
      key?: string;
      code?: string;
      clipboardData?: MockDataTransfer;
    } = {},
  ) {
    this.type = type;
    this.bubbles = !!init.bubbles;
    this.cancelable = !!init.cancelable;
    this.inputType = init.inputType;
    this.data = init.data;
    this.key = init.key;
    this.code = init.code;
    this.clipboardData = init.clipboardData;
  }

  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }
}

class MockNode {
  tagName: string;
  attrs: Record<string, string>;
  children: MockNode[] = [];
  parentElement: MockNode | null = null;
  ownerDocument: MockDocument | null = null;
  focused = false;
  replaceChildrenCalls = 0;
  textContentWrites = 0;
  dispatchedEvents: MockEvent[] = [];
  listeners = new Map<string, Array<(evt: MockEvent) => void>>();
  private _text = "";

  constructor(tag: string, attrs: Record<string, string> = {}, children: MockNode[] = []) {
    this.tagName = tag.toUpperCase();
    this.attrs = { ...attrs };
    for (const ch of children) this.append(ch);
  }

  get childNodes(): Array<MockNode | { nodeType: number; textContent: string }> {
    if (this.children.length === 0 && this._text) {
      return [{ nodeType: 3, textContent: this._text }];
    }
    return this.children;
  }

  get childElementCount(): number {
    return this.children.length;
  }

  get nodeType(): number {
    return 1;
  }

  get textContent(): string {
    if (this.children.length === 0) return this._text;
    return this.children.map((c) => c.textContent).join("");
  }

  set textContent(val: string) {
    this.textContentWrites += 1;
    this._text = val;
    this.children = [];
  }

  /** Internal test helper to mutate paragraphs as Lexical's own reconciler would. */
  setLexicalLines(lines: string[]) {
    this.children = [];
    this._text = "";
    for (const line of lines) {
      const p = new MockNode("p");
      p.ownerDocument = this.ownerDocument;
      if (line) {
        p._text = line;
      } else {
        const br = new MockNode("br");
        br.ownerDocument = this.ownerDocument;
        p.append(br);
      }
      this.append(p);
    }
  }

  focus() {
    this.focused = true;
  }

  addEventListener(type: string, fn: (evt: MockEvent) => void) {
    const arr = this.listeners.get(type) ?? [];
    arr.push(fn);
    this.listeners.set(type, arr);
  }

  dispatchEvent(evt: MockEvent): boolean {
    this.dispatchedEvents.push(evt);
    for (const fn of this.listeners.get(evt.type) ?? []) {
      fn(evt);
    }
    return !evt.defaultPrevented;
  }

  append(...nodes: MockNode[]) {
    for (const n of nodes) {
      n.parentElement = this;
      if (this.ownerDocument) n.setOwnerDocument(this.ownerDocument);
      this.children.push(n);
    }
  }

  setOwnerDocument(doc: MockDocument) {
    this.ownerDocument = doc;
    for (const ch of this.children) ch.setOwnerDocument(doc);
  }

  replaceChildren(...nodes: MockNode[]) {
    this.replaceChildrenCalls += 1;
    this.children = [];
    this._text = "";
    this.append(...nodes);
  }

  getAttribute(name: string): string | null {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }

  hasAttribute(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.attrs, name);
  }

  setAttribute(name: string, val: string) {
    this.attrs[name] = val;
  }

  removeAttribute(name: string) {
    delete this.attrs[name];
  }

  get disabled(): boolean {
    return this.hasAttribute("disabled");
  }

  set disabled(val: boolean) {
    if (val) this.setAttribute("disabled", "");
    else this.removeAttribute("disabled");
  }

  matches(sel: string): boolean {
    const parts = splitTopLevelCommas(sel);
    return parts.some((part) => matchSimpleOrCompound(this, part.trim()));
  }

  closest(sel: string): MockNode | null {
    for (let cur: MockNode | null = this; cur; cur = cur.parentElement) {
      if (cur.matches(sel)) return cur;
    }
    return null;
  }

  querySelector(sel: string): MockNode | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }

  querySelectorAll(sel: string): MockNode[] {
    const out: MockNode[] = [];
    const walk = (node: MockNode) => {
      for (const ch of node.children) {
        if (ch.matches(sel)) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }
}

function splitTopLevelCommas(sel: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let cur = "";
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i];
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
    } else if (ch === "(" || ch === "[") {
      depth++;
      cur += ch;
    } else if (ch === ")" || ch === "]") {
      depth--;
      cur += ch;
    } else if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur);
  return out;
}

function splitTopLevelSpaces(sel: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let cur = "";
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i];
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
    } else if (ch === "(" || ch === "[") {
      depth++;
      cur += ch;
    } else if (ch === ")" || ch === "]") {
      depth--;
      cur += ch;
    } else if (/\s/.test(ch) && depth === 0) {
      if (cur) {
        out.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function matchSingleAtom(node: MockNode, atom: string): boolean {
  if (!atom) return true;
  if (atom.startsWith(":is(") && atom.endsWith(")")) {
    const inner = atom.slice(4, -1);
    return splitTopLevelCommas(inner).some((sub) => matchSimpleOrCompound(node, sub.trim()));
  }
  let rest = atom;
  // Handle trailing :not(...)
  const notRegex = /:not\(([^()]+)\)/g;
  const notChecks: string[] = [];
  rest = rest.replace(notRegex, (_, inner) => {
    notChecks.push(inner.trim());
    return "";
  });
  for (const neg of notChecks) {
    if (matchSingleAtom(node, neg)) return false;
  }

  // Extract tag, classes, attributes
  const tagMatch = rest.match(/^([a-z0-9-]+)/i);
  if (tagMatch) {
    if (node.tagName !== tagMatch[1].toUpperCase()) return false;
    rest = rest.slice(tagMatch[1].length);
  }
  while (rest.length > 0) {
    if (rest[0] === ".") {
      const m = rest.match(/^\.([a-z0-9_-]+)/i);
      if (!m) return false;
      const classes = (node.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
      if (!classes.includes(m[1])) return false;
      rest = rest.slice(m[0].length);
    } else if (rest[0] === "[") {
      const end = rest.indexOf("]");
      if (end === -1) return false;
      const body = rest.slice(1, end).trim();
      rest = rest.slice(end + 1);
      const m = body.match(/^([^\s*=~|^$]+)(?:(\*?=)['"]([^'"]*)['"](\s+i)?)?$/i);
      if (!m) return false;
      const [, attr, op, val, ci] = m;
      if (!node.hasAttribute(attr)) return false;
      if (op) {
        const actual = node.getAttribute(attr) ?? "";
        const a = ci ? actual.toLowerCase() : actual;
        const v = ci ? val.toLowerCase() : val;
        if (op === "=" && a !== v) return false;
        if (op === "*=" && !a.includes(v)) return false;
      }
    } else {
      return false;
    }
  }
  return true;
}

function matchSimpleOrCompound(node: MockNode, selector: string): boolean {
  const parts = splitTopLevelSpaces(selector);
  if (parts.length === 0) return false;
  if (!matchSingleAtom(node, parts[parts.length - 1])) return false;
  if (parts.length === 1) return true;
  let ancestor = node.parentElement;
  let idx = parts.length - 2;
  while (ancestor && idx >= 0) {
    if (matchSingleAtom(ancestor, parts[idx])) {
      idx--;
    }
    ancestor = ancestor.parentElement;
  }
  return idx < 0;
}

class MockDocument {
  execCalls: Array<{ cmd: string; val?: string }> = [];
  events: MockEvent[] = [];
  ranges: Array<{ collapsed: boolean; node: unknown }> = [];
  execHandler: (cmd: string, val?: string) => boolean = () => false;
  defaultView: {
    getSelection: () => { removeAllRanges: () => void; addRange: (r: unknown) => void };
    Event: typeof MockEvent;
    InputEvent: typeof MockEvent;
    ClipboardEvent: typeof MockEvent;
    KeyboardEvent: typeof MockEvent;
    DataTransfer: typeof MockDataTransfer;
  };

  constructor() {
    this.defaultView = {
      getSelection: () => ({
        removeAllRanges: () => {},
        addRange: () => {},
      }),
      Event: MockEvent,
      InputEvent: MockEvent,
      ClipboardEvent: MockEvent,
      KeyboardEvent: MockEvent,
      DataTransfer: MockDataTransfer,
    };
  }

  createElement(tag: string): MockNode {
    const el = new MockNode(tag);
    el.ownerDocument = this;
    return el;
  }

  createRange() {
    const rec = { collapsed: false, node: null as unknown };
    this.ranges.push(rec);
    return {
      selectNodeContents(node: unknown) {
        rec.node = node;
      },
      collapse(toStart: boolean) {
        rec.collapsed = !toStart;
      },
    };
  }

  execCommand(cmd: string, _ui?: boolean, val?: string): boolean {
    this.execCalls.push({ cmd, val });
    return this.execHandler(cmd, val);
  }

  dispatchEvent(evt: MockEvent): boolean {
    this.events.push(evt);
    return true;
  }
}

describe("Lexical & Quill setEditorElementText", () => {
  test("Lexical paste/multiline insertion selects all, clears existing text, and pastes without replaceChildren or textContent mutation", () => {
    const doc = new MockDocument();
    const ed = new MockNode("div", {
      "data-lexical-editor": "true",
      "data-test-id": "prompt-input",
      contenteditable: "true",
    });
    ed.setOwnerDocument(doc);
    ed.setLexicalLines(["stale draft"]);

    doc.execHandler = (cmd) => {
      if (cmd === "delete") {
        ed.setLexicalLines([]);
        return true;
      }
      return false;
    };

    const pasted: string[] = [];
    ed.addEventListener("paste", (evt) => {
      const text = evt.clipboardData?.getData("text/plain") ?? "";
      pasted.push(text);
      evt.preventDefault();
      ed.setLexicalLines(text.split("\n"));
    });

    const ok = setEditorElementText(ed as unknown as HTMLElement, "Line 1\r\n\r\nLine 3");
    expect(ok).toBe(true);
    expect(ed.focused).toBe(true);
    expect(doc.execCalls.some((c) => c.cmd === "selectAll")).toBe(true);
    expect(doc.events.some((e) => e.type === "selectionchange")).toBe(true);
    expect(doc.execCalls.some((c) => c.cmd === "delete")).toBe(true);
    expect(pasted).toEqual(["Line 1\n\nLine 3"]);
    expect(extractEditorText(ed as unknown as Element)).toBe("Line 1\n\nLine 3");
    // Must not fall back to execCommand("insertText"), beforeinput, replaceChildren, or textContent
    expect(doc.execCalls.some((c) => c.cmd === "insertText")).toBe(false);
    expect(ed.dispatchedEvents.some((e) => e.type === "beforeinput" && e.inputType === "insertText")).toBe(false);
    expect(ed.replaceChildrenCalls).toBe(0);
    expect(ed.textContentWrites).toBe(0);
  });

  test("Lexical clearing is a no-op when already empty and falls back to beforeinput/Backspace without replaceChildren when non-empty", () => {
    const doc = new MockDocument();
    const emptyEd = new MockNode("div", { "data-lexical-editor": "true", contenteditable: "true" });
    emptyEd.setOwnerDocument(doc);

    expect(setEditorElementText(emptyEd as unknown as HTMLElement, "")).toBe(true);
    expect(doc.execCalls.length).toBe(0);
    expect(emptyEd.dispatchedEvents.length).toBe(0);
    expect(emptyEd.replaceChildrenCalls).toBe(0);
    expect(emptyEd.textContentWrites).toBe(0);

    const nonEmptyEd = new MockNode("div", { "data-lexical-editor": "true", contenteditable: "true" });
    nonEmptyEd.setOwnerDocument(doc);
    nonEmptyEd.setLexicalLines(["existing"]);

    // execCommand("delete") fails, beforeinput fails, Backspace clears it
    nonEmptyEd.addEventListener("keydown", (evt) => {
      if (evt.key === "Backspace") {
        nonEmptyEd.setLexicalLines([]);
      }
    });

    expect(setEditorElementText(nonEmptyEd as unknown as HTMLElement, "")).toBe(true);
    expect(doc.execCalls.some((c) => c.cmd === "selectAll")).toBe(true);
    expect(doc.execCalls.some((c) => c.cmd === "delete")).toBe(true);
    expect(
      nonEmptyEd.dispatchedEvents.some(
        (e) => e.type === "beforeinput" && e.inputType === "deleteContentBackward",
      ),
    ).toBe(true);
    expect(
      nonEmptyEd.dispatchedEvents.some((e) => e.type === "keydown" && e.key === "Backspace"),
    ).toBe(true);
    expect(extractEditorText(nonEmptyEd as unknown as Element)).toBe("");
    expect(nonEmptyEd.replaceChildrenCalls).toBe(0);
    expect(nonEmptyEd.textContentWrites).toBe(0);
  });

  test("Lexical falls back to beforeinput('insertText') first when paste is not defaultPrevented and stops without firing execCommand or input (preventing 3x duplication)", () => {
    const doc = new MockDocument();
    const ed = new MockNode("div", { "data-lexical-editor": "", contenteditable: "true" });
    ed.setOwnerDocument(doc);

    // Paste listener does NOT preventDefault; beforeinput handles insertion and calls preventDefault()
    ed.addEventListener("beforeinput", (evt) => {
      if (evt.inputType === "insertText" && evt.data) {
        evt.preventDefault();
        ed.setLexicalLines(evt.data.split("\n"));
      }
    });

    expect(setEditorElementText(ed as unknown as HTMLElement, "Fallback text")).toBe(true);
    expect(ed.dispatchedEvents.some((e) => e.type === "paste")).toBe(true);
    expect(
      ed.dispatchedEvents.some(
        (e) => e.type === "beforeinput" && e.inputType === "insertText" && e.data === "Fallback text",
      ),
    ).toBe(true);
    // Must NOT also invoke execCommand("insertText") or InputEvent("input") once beforeinput handled it
    expect(doc.execCalls.some((c) => c.cmd === "insertText")).toBe(false);
    expect(ed.dispatchedEvents.some((e) => e.type === "input" && e.inputType === "insertText")).toBe(false);
    expect(extractEditorText(ed as unknown as Element)).toBe("Fallback text");
    expect(ed.replaceChildrenCalls).toBe(0);
    expect(ed.textContentWrites).toBe(0);
  });

  test("Lexical async microtask-deferred editor never inserts text 3x when skipPaste is true", async () => {
    const doc = new MockDocument();
    const ed = new MockNode("div", { "data-lexical-editor": "true", contenteditable: "true" });
    ed.setOwnerDocument(doc);
    ed.setLexicalLines([""]);

    let queuedText = "";
    const queueInsert = (chunk: string) => {
      queueMicrotask(() => {
        queuedText += chunk;
        ed.setLexicalLines(queuedText.split("\n"));
      });
    };

    // Mirrors live Neon Island UI Lexical: beforeinput, execCommand("insertText"), and input("insertText")
    // ALL schedule deferred microtask updates rather than mutating DOM synchronously.
    doc.execHandler = (cmd, val) => {
      if (cmd === "insertText") {
        queueInsert(val ?? "");
        return true;
      }
      return false;
    };
    ed.addEventListener("beforeinput", (evt) => {
      if (evt.inputType === "insertText" && evt.data) {
        evt.preventDefault();
        queueInsert(evt.data);
      }
    });
    ed.addEventListener("input", (evt) => {
      if (evt.inputType === "insertText" && evt.data) {
        queueInsert(evt.data);
      }
    });

    expect(setEditorElementText(ed as unknown as HTMLElement, "第一行\n第二行", false, { skipPaste: true })).toBe(true);
    // Synchronously still empty before microtasks flush
    expect(extractEditorText(ed as unknown as Element)).toBe("");
    await Promise.resolve();
    // Must commit strictly ONCE (never repeated 3x!) with multiline newlines intact
    expect(extractEditorText(ed as unknown as Element)).toBe("第一行\n第二行");
    expect(doc.execCalls.some((c) => c.cmd === "insertText")).toBe(false);
    expect(ed.dispatchedEvents.filter((e) => e.type === "input").length).toBe(0);
  });

  test("Classic Quill .ql-editor fallback path preserves replaceChildren <p>/<br> and input event", () => {
    const doc = new MockDocument();
    const ed = new MockNode("div", { class: "ql-editor", contenteditable: "true" });
    ed.setOwnerDocument(doc);

    expect(setEditorElementText(ed as unknown as HTMLElement, "First\n\nThird")).toBe(true);
    expect(ed.replaceChildrenCalls).toBe(1);
    expect(ed.children.map((c) => c.tagName)).toEqual(["P", "P", "P"]);
    expect(extractEditorText(ed as unknown as Element)).toBe("First\n\nThird");
    expect(
      ed.dispatchedEvents.some((e) => e.type === "input" && e.inputType === "insertText"),
    ).toBe(true);

    expect(setEditorElementText(ed as unknown as HTMLElement, "")).toBe(true);
    expect(ed.replaceChildrenCalls).toBe(2);
    expect(extractEditorText(ed as unknown as Element)).toBe("");
    expect(
      ed.dispatchedEvents.some((e) => e.type === "input" && e.inputType === "deleteContentBackward"),
    ).toBe(true);
  });
});

describe("Island UI send/stop selectors and isActionableSendButton", () => {
  test("SEL.sendButton and SEL.stop include Island UI submit, steer, send-button, and stop-button variants", () => {
    expect(SEL.sendButton).toContain("[data-test-id='send-button']");
    expect(SEL.sendButton).toContain("[data-testid='send-button']");
    expect(SEL.sendButton).toContain("[data-chat-composer-dock] button[aria-label*='Submit' i]");
    expect(SEL.sendButton).toContain("[data-chat-composer-dock] button[aria-label*='Steer' i]");

    expect(SEL.stop).toContain("button[data-testid='stop-button']");
    expect(SEL.stop).toContain("button[aria-label='Stop generating' i]");
    expect(SEL.stop).toContain("[data-chat-composer-dock] button[aria-label='Stop' i]");
  });

  test("isActionableSendButton accepts Island UI Send/Submit/Steer buttons and rejects stop/disabled buttons", () => {
    const submitBtn = new MockNode("button", { type: "submit", "aria-label": "Submit" });
    const steerBtn = new MockNode("button", { type: "button", "aria-label": "Steer" });
    const testIdSend = new MockNode("button", { "data-testid": "send-button", "aria-label": "Send" });
    const stopTestId = new MockNode("button", { "data-testid": "stop-button", "aria-label": "Cancel" });
    const stopGenerating = new MockNode("button", { "aria-label": "Stop generating" });
    const stopPlain = new MockNode("button", { "aria-label": "Stop" });
    const disabledSubmit = new MockNode("button", { type: "submit", disabled: "" });
    const ariaDisabledSubmit = new MockNode("button", { type: "submit", "aria-disabled": "true" });

    expect(isActionableSendButton(submitBtn)).toBe(true);
    expect(isActionableSendButton(steerBtn)).toBe(true);
    expect(isActionableSendButton(testIdSend)).toBe(true);
    expect(isActionableSendButton(stopTestId)).toBe(false);
    expect(isActionableSendButton(stopGenerating)).toBe(false);
    expect(isActionableSendButton(stopPlain)).toBe(false);
    expect(isActionableSendButton(disabledSubmit)).toBe(false);
    expect(isActionableSendButton(ariaDisabledSubmit)).toBe(false);
  });
});

describe("Island UI generationState thinking, steer, and action-bar transitions", () => {
  test("hasActiveThinkingOrToolCall scopes to latest-turn-exchange and clears once chat-response-action-bar mounts", () => {
    const thinkingHeader = new MockNode("button", { "data-testid": "spark-thinking-steps-header" });
    thinkingHeader.textContent = "Thinking...";
    const modelResp = new MockNode("section", { "data-test-id": "model-response" });
    const exchange = new MockNode("div", { "data-testid": "latest-turn-exchange" }, [
      thinkingHeader,
      modelResp,
    ]);
    const root = new MockNode("div", {}, [exchange]);

    expect(
      hasActiveThinkingOrToolCall(
        root as unknown as ParentNode,
        SEL.modelResponse,
        SEL.responseActions,
        SEL.error,
      ),
    ).toBe(true);

    // Once Island UI mounts chat-response-action-bar, thinking is complete
    modelResp.append(new MockNode("div", { "data-testid": "chat-response-action-bar" }));
    expect(
      hasActiveThinkingOrToolCall(
        root as unknown as ParentNode,
        SEL.modelResponse,
        SEL.responseActions,
        SEL.error,
      ),
    ).toBe(false);
  });

  test("hasLiveSteerOrPendingContinuation detects live composer-dock Submit/Steer while excluding disabled and stop buttons", () => {
    const modelResp = new MockNode("section", { "data-test-id": "model-response" });
    const dock = new MockNode("div", { "data-chat-composer-dock": "" });
    const root = new MockNode("div", {}, [modelResp, dock]);
    const opts = {
      turnSel: SEL.conversationTurn,
      userSel: SEL.userQuery,
      modelSel: SEL.modelResponse,
      actionsSel: SEL.responseActions,
      errorSel: SEL.error,
    };

    // Stop button inside dock must NOT count as live steer
    const stopBtn = new MockNode("button", { "data-testid": "stop-button", "aria-label": "Stop generating" });
    dock.append(stopBtn);
    expect(hasLiveSteerOrPendingContinuation(root as unknown as ParentNode, opts)).toBe(false);

    // Disabled / aria-disabled submit buttons must NOT count as live steer
    dock.replaceChildren(
      new MockNode("button", { type: "submit", disabled: "", "aria-label": "Submit" }),
      new MockNode("button", { type: "submit", "aria-disabled": "true", "aria-label": "Steer" }),
    );
    expect(hasLiveSteerOrPendingContinuation(root as unknown as ParentNode, opts)).toBe(false);

    // Live enabled Steer button counts as active continuation while response has no action bar
    dock.replaceChildren(new MockNode("button", { type: "button", "aria-label": "Steer" }));
    expect(hasLiveSteerOrPendingContinuation(root as unknown as ParentNode, opts)).toBe(true);

    // Live enabled Submit button also counts while response has no action bar
    dock.replaceChildren(new MockNode("button", { type: "submit", "aria-label": "Submit" }));
    expect(hasLiveSteerOrPendingContinuation(root as unknown as ParentNode, opts)).toBe(true);

    // Once action bar mounts, response is finished
    modelResp.append(new MockNode("div", { "data-testid": "chat-response-action-bar" }));
    expect(hasLiveSteerOrPendingContinuation(root as unknown as ParentNode, opts)).toBe(false);
  });
});

describe("End-to-end async Lexical paste -> submit -> hasQueueSendBeenAccepted flush", () => {
  test("waits for async Lexical reconciliation and actionable Submit button before submitting and flushing queue", async () => {
    const doc = new MockDocument();
    const editor = new MockNode("div", {
      "data-lexical-editor": "true",
      "data-test-id": "prompt-input",
      contenteditable: "true",
    });
    const submitBtn = new MockNode("button", {
      type: "submit",
      "data-testid": "send-button",
      "aria-label": "Submit",
      disabled: "",
    });
    const dock = new MockNode("div", { "data-chat-composer-dock": "" }, [editor, submitBtn]);
    const thread = new MockNode("div", {}, [
      new MockNode("div", { "data-test-id": "user-query" }),
    ]);
    const root = new MockNode("div", {}, [thread, dock]);
    root.setOwnerDocument(doc);

    // Simulate Lexical handling paste asynchronously (e.g. next microtask/tick) and enabling Submit
    editor.addEventListener("paste", (evt) => {
      const text = evt.clipboardData?.getData("text/plain") ?? "";
      evt.preventDefault();
      setTimeout(() => {
        editor.setLexicalLines(text.split("\n"));
        submitBtn.disabled = false;
      }, 15);
    });

    const queue = [{ id: "q1", text: "Queued line 1\r\nQueued line 2" }];
    const sendText = queue[0].text;
    const norm = (s: string) => s.replace(/\r\n?/g, "\n").trim();
    const expected = norm(sendText);

    setEditorElementText(editor as unknown as HTMLElement, sendText);

    // Immediately after setEditorElementText, Lexical has not reconciled yet
    expect(norm(extractEditorText(editor as unknown as Element))).toBe("");
    expect(isActionableSendButton(submitBtn)).toBe(false);

    const ready = () =>
      norm(extractEditorText(editor as unknown as Element)) === expected &&
      isActionableSendButton(root.querySelector(SEL.sendButton));

    // Poll until ready (mirrors betterQueue sendItem ready() wait)
    const deadline = Date.now() + 500;
    while (!ready() && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(ready()).toBe(true);

    const prevUsers = root.querySelectorAll(SEL.userQuery);
    const prevCount = prevUsers.length;
    const prevLastUser = prevUsers[prevUsers.length - 1] ?? null;
    const hadEditorText = !!extractEditorText(editor as unknown as Element).trim();

    // Simulate clicking Submit: Island UI clears Lexical editor and appends the new user-query
    editor.setLexicalLines([]);
    submitBtn.disabled = true;
    const newUserQuery = new MockNode("div", { "data-test-id": "user-query" });
    thread.append(newUserQuery);

    const curUsers = root.querySelectorAll(SEL.userQuery);
    const accepted = hasQueueSendBeenAccepted({
      prevUserCount: prevCount,
      prevLastUser,
      curUsers,
      editorCleared: hadEditorText && !extractEditorText(editor as unknown as Element).trim(),
      wasReplying: false,
      isReplying: true,
    });
    expect(accepted).toBe(true);

    if (accepted) queue.shift();
    expect(queue.length).toBe(0);
    expect(editor.replaceChildrenCalls).toBe(0);
    expect(editor.textContentWrites).toBe(0);
  });
});


describe("Island UI model name sanitization and Lexical skipPaste fallback (v0.2.173)", () => {
  test("cleanModelName strips Material Symbols ligatures like keyboard_arrow_down", () => {
    expect(cleanModelName("Neon keyboard_arrow_down")).toBe("Neon");
    expect(cleanModelName("自動\nkeyboard_arrow_down")).toBe("自動");
    expect(cleanModelName("2.5 Pro expand_more arrow_drop_down chevron_right")).toBe("2.5 Pro");
    expect(cleanModelName("")).toBe("");
  });

  test("extractModelTriggerName reads clean model from Island UI aria-label and icon-bearing spans", () => {
    const enBtn = {
      getAttribute: (name: string) => (name === "aria-label" ? "Selected model: Neon" : null),
      textContent: "Neonkeyboard_arrow_down",
    } as unknown as Element;
    expect(extractModelTriggerName(enBtn)).toBe("Neon");

    const zhTwBtn = {
      getAttribute: (name: string) => (name === "aria-label" ? "所選模型：自動" : null),
      textContent: "自動keyboard_arrow_down",
    } as unknown as Element;
    expect(extractModelTriggerName(zhTwBtn)).toBe("自動");

    const noAriaBtn = {
      getAttribute: () => null,
      cloneNode: () => ({
        querySelectorAll: () => [{ remove() {} }],
        textContent: "Neon keyboard_arrow_down",
      }),
      textContent: "Neon keyboard_arrow_down",
    } as unknown as Element;
    expect(extractModelTriggerName(noAriaBtn)).toBe("Neon");
  });

  test("setEditorElementText with skipPaste bypasses ClipboardEvent and falls back to execCommand/beforeinput/input", () => {
    const doc = new MockDocument();
    const ed = new MockNode("div", {
      "data-lexical-editor": "true",
      contenteditable: "true",
    });
    ed.setOwnerDocument(doc);
    ed.setLexicalLines([""]);

    let pasteCalled = false;
    ed.addEventListener("paste", (evt) => {
      pasteCalled = true;
      evt.preventDefault();
    });
    doc.execHandler = (cmd, val) => {
      if (cmd === "insertText") {
        ed.setLexicalLines([val ?? ""]);
        return true;
      }
      return false;
    };

    const ok = setEditorElementText(ed as unknown as HTMLElement, "当前进度?", false, { skipPaste: true });
    expect(ok).toBe(true);
    expect(pasteCalled).toBe(false);
    expect(extractEditorText(ed as unknown as HTMLElement)).toBe("当前进度?");
    expect(ed.replaceChildrenCalls).toBe(0);
  });

  test("betterQueue source sanitizes persisted/queued models and retries Lexical insertion with skipPaste", async () => {
    const { readFileSync } = await import("node:fs");
    const { dirname, resolve } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "index.ts"), "utf8");
    expect(src).toContain("cleanModelName");
    expect(src).toContain("skipPaste: true");
    expect(src).toContain("bypassEnterKey");
  });
});

describe("Island UI Lexical clearing, NBSP/multiline extraction, and userQuery parity", () => {
  test("extractEditorText normalizes Island Lexical multiline <p><span>, blank NBSP paragraphs, inline NBSP, and ZWSP", () => {
    const doc = new MockDocument();
    const makeSpanP = (txt: string) => {
      const span = new MockNode("span");
      span.textContent = txt;
      return new MockNode("p", {}, [span]);
    };
    const ed = new MockNode("div", { "data-lexical-editor": "true", contenteditable: "true" }, [
      makeSpanP("Line 1"),
      makeSpanP("Line\u00a0 2\u200b"),
      makeSpanP("\u00a0"),
      new MockNode("p", {}, [new MockNode("br")]),
      makeSpanP("Line 3"),
    ]);
    ed.setOwnerDocument(doc);
    expect(extractEditorText(ed as unknown as Element)).toBe("Line 1\nLine  2\n\n\nLine 3");

    const emptyNbspEd = new MockNode("div", { "data-lexical-editor": "true", contenteditable: "true" }, [
      makeSpanP("\u00a0\u200b"),
    ]);
    emptyNbspEd.setOwnerDocument(doc);
    expect(extractEditorText(emptyNbspEd as unknown as Element)).toBe("");
  });

  test("Lexical clearing dispatches beforeinput(deleteContentBackward) before execCommand(delete) and skips execCommand when handled", () => {
    const doc = new MockDocument();
    const ed = new MockNode("div", {
      "data-lexical-editor": "true",
      "data-test-id": "prompt-input",
      contenteditable: "true",
    });
    ed.setOwnerDocument(doc);
    ed.setLexicalLines(["@stale draft"]);

    ed.addEventListener("beforeinput", (evt) => {
      if (evt.inputType === "deleteContentBackward") {
        evt.preventDefault();
        ed.setLexicalLines([]);
      }
    });
    ed.addEventListener("paste", (evt) => {
      const text = evt.clipboardData?.getData("text/plain") ?? "";
      evt.preventDefault();
      ed.setLexicalLines(text.split("\n"));
    });

    expect(setEditorElementText(ed as unknown as HTMLElement, "queue-insert-456")).toBe(true);
    expect(extractEditorText(ed as unknown as Element)).toBe("queue-insert-456");
    expect(doc.execCalls.some((c) => c.cmd === "delete")).toBe(false);
    expect(
      ed.dispatchedEvents.some((e) => e.type === "beforeinput" && e.inputType === "deleteContentBackward"),
    ).toBe(true);
  });

  test("SEL.userQuery and SEL.modelResponse cover data-testid and Island region user turns", () => {
    expect(SEL.userQuery).toContain("[data-testid='user-query']");
    expect(SEL.userQuery).toContain("[role='region']");
    expect(SEL.userQuery).toContain("[data-testid='user-prompt-content']");
    expect(SEL.modelResponse).toContain("[data-testid='model-response']");
  });

  test("betterQueue fillComposerText clears asynchronously before paste/skipPaste and retries Lexical Enter fallback", async () => {
    const { readFileSync } = await import("node:fs");
    const { dirname, resolve } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "index.ts"), "utf8");
    expect(src).toContain("isLexicalEditor()");
    expect(src).toContain("await until(() => !normEditorText(gemini.editorText()), 500)");
    expect(src).toContain("await until(() => !normEditorText(gemini.editorText()), 400)");
    expect(src).toContain("if (immediate && isReplyingNow())");
    expect(src).toContain("await until(checkAccepted, 1500)");
  });
});
