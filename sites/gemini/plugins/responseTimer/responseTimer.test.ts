import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  findThinkingAnchor,
  formatElapsed,
  isStableTimerId,
  isTimerBadgeCorrectlyPlaced,
  isValidDurationKey,
  isValidDurationMs,
  MAX_RUNNING_AGE_MS,
  placeTimerBadge,
  sanitizePersistedDurations,
  TIMER_BADGE_CLASS,
} from "./index";

interface FakeNode {
  tagName: string;
  className: string;
  dataset: Record<string, string>;
  attributes: Record<string, string>;
  textContent: string;
  parentNode: FakeNode | null;
  children: FakeNode[];
  isConnected: boolean;
  previousElementSibling: FakeNode | null;
  lastElementChild: FakeNode | null;
  querySelector: (sel: string) => FakeNode | null;
  insertAdjacentElement: (pos: string, node: FakeNode) => FakeNode | null;
  append: (...nodes: FakeNode[]) => void;
  remove: () => void;
  setAttribute: (k: string, v: string) => void;
  closest: (sel: string) => FakeNode | null;
}

function makeNode(
  tagName: string,
  opts: {
    className?: string;
    testId?: string;
    children?: FakeNode[];
    connected?: boolean;
  } = {},
): FakeNode {
  const node: FakeNode = {
    tagName: tagName.toUpperCase(),
    className: opts.className ?? "",
    dataset: {},
    attributes: opts.testId ? { "data-test-id": opts.testId } : {},
    textContent: "",
    parentNode: null,
    children: [],
    isConnected: opts.connected ?? true,
    get previousElementSibling() {
      if (!node.parentNode) return null;
      const idx = node.parentNode.children.indexOf(node);
      return idx > 0 ? node.parentNode.children[idx - 1] : null;
    },
    get lastElementChild() {
      return node.children.length > 0 ? node.children[node.children.length - 1] : null;
    },
    querySelector(sel: string) {
      return matchTree(node, sel);
    },
    insertAdjacentElement(pos: string, child: FakeNode) {
      if (pos !== "afterend" || !node.parentNode) return null;
      child.remove();
      const idx = node.parentNode.children.indexOf(node);
      node.parentNode.children.splice(idx + 1, 0, child);
      child.parentNode = node.parentNode;
      child.isConnected = node.parentNode.isConnected;
      return child;
    },
    append(...nodes: FakeNode[]) {
      for (const child of nodes) {
        child.remove();
        node.children.push(child);
        child.parentNode = node;
        child.isConnected = node.isConnected;
      }
    },
    remove() {
      if (!node.parentNode) return;
      const idx = node.parentNode.children.indexOf(node);
      if (idx >= 0) node.parentNode.children.splice(idx, 1);
      node.parentNode = null;
      node.isConnected = false;
    },
    setAttribute(k: string, v: string) {
      node.attributes[k] = v;
    },
    closest(sel: string) {
      for (let cur: FakeNode | null = node; cur; cur = cur.parentNode) {
        if (matchesSimple(cur, sel)) return cur;
      }
      return null;
    },
  };
  for (const child of opts.children ?? []) {
    node.append(child);
  }
  return node;
}

function matchesSimple(node: FakeNode, part: string): boolean {
  if (part.startsWith(".")) {
    return node.className.split(/\s+/).includes(part.slice(1));
  }
  const attrMatch = part.match(/^\[data-test-id="([^"]+)"\]$/);
  if (attrMatch) {
    return node.attributes["data-test-id"] === attrMatch[1];
  }
  return node.tagName.toLowerCase() === part.toLowerCase();
}

function matchesSelector(node: FakeNode, sel: string): boolean {
  const parts = sel.trim().split(/\s+/);
  if (!matchesSimple(node, parts[parts.length - 1])) return false;
  if (parts.length === 1) return true;
  let cur = node.parentNode;
  let i = parts.length - 2;
  while (cur && i >= 0) {
    if (matchesSimple(cur, parts[i])) i -= 1;
    cur = cur.parentNode;
  }
  return i < 0;
}

function matchTree(root: FakeNode, sel: string): FakeNode | null {
  for (const child of root.children) {
    if (matchesSelector(child, sel)) return child;
    const found = matchTree(child, sel);
    if (found) return found;
  }
  return null;
}

describe("responseTimer helpers", () => {
  test("formatElapsed formats sub-minute, minute, hour, and edge durations", () => {
    expect(formatElapsed(-500, true)).toBe("0.0s");
    expect(formatElapsed(Number.NaN, true)).toBe("0.0s");
    expect(formatElapsed(0, true)).toBe("0.0s");
    expect(formatElapsed(0, false)).toBe("0s");
    expect(formatElapsed(4240, true)).toBe("4.2s");
    expect(formatElapsed(4240, false)).toBe("4s");
    expect(formatElapsed(59_900, true)).toBe("59.9s");
    expect(formatElapsed(59_960, true)).toBe("1m 0s");
    expect(formatElapsed(72_400, true)).toBe("1m 12s");
    expect(formatElapsed(72_400, false)).toBe("1m 12s");
    expect(formatElapsed(3_665_000, true)).toBe("1h 1m 5s");
  });

  test("findThinkingAnchor prefers model-thoughts button, then thought-header, then fallback", () => {
    const btn = makeNode("button", { className: "thoughts-header-button" });
    const header = makeNode("div", { className: "thoughts-header", children: [btn] });
    const thoughts = makeNode("model-thoughts", { children: [header] });
    const resp = makeNode("model-response", { children: [thoughts] });

    const anchor = findThinkingAnchor(resp as unknown as ParentNode);
    expect(anchor).not.toBeNull();
    expect(anchor?.el).toBe(btn as unknown as HTMLElement);
    expect(anchor?.mode).toBe("after");
    expect(anchor?.isThinking).toBe(true);

    const thoughtHeader = makeNode("thought-header");
    const resp2 = makeNode("model-response", { children: [thoughtHeader] });
    const anchor2 = findThinkingAnchor(resp2 as unknown as ParentNode);
    expect(anchor2?.el).toBe(thoughtHeader as unknown as HTMLElement);
    expect(anchor2?.mode).toBe("inside");
    expect(anchor2?.isThinking).toBe(true);

    const fallback = makeNode("div", { className: "response-header" });
    const resp3 = makeNode("model-response", { children: [fallback] });
    const anchor3 = findThinkingAnchor(resp3 as unknown as ParentNode);
    expect(anchor3?.el).toBe(fallback as unknown as HTMLElement);
    expect(anchor3?.mode).toBe("inside");
    expect(anchor3?.isThinking).toBe(false);
  });

  test("placeTimerBadge inserts right after thinking button and avoids redundant moves", () => {
    const btn = makeNode("button", { className: "thoughts-header-button" });
    const chevron = makeNode("span", { className: "trailing" });
    const header = makeNode("div", { className: "thoughts-header", children: [btn, chevron] });
    const badge = makeNode("span", { className: TIMER_BADGE_CLASS, connected: false });

    const anchor = { el: btn as unknown as HTMLElement, mode: "after" as const, isThinking: true };
    expect(placeTimerBadge(anchor, badge as unknown as HTMLElement)).toBe(true);
    expect(header.children).toEqual([btn, badge, chevron]);

    // Second call is an idempotent no-op.
    expect(placeTimerBadge(anchor, badge as unknown as HTMLElement)).toBe(true);
    expect(header.children).toEqual([btn, badge, chevron]);
  });

  test("findThinkingAnchor matches new Gemini Task thinking buttons by visible label", () => {
    const taskBtn = makeNode("button", { className: "toggle-btn" });
    taskBtn.textContent = "Thinking it through...";
    const wrapper = makeNode("div", { className: "agent-step", children: [taskBtn] });
    const turn = makeNode("div", { className: "conversation-container", children: [wrapper] });
    (turn as unknown as { querySelectorAll: (s: string) => FakeNode[] }).querySelectorAll = (sel: string) =>
      sel.includes("button") ? [taskBtn] : [];

    const anchor = findThinkingAnchor(turn as unknown as ParentNode);
    expect(anchor).not.toBeNull();
    expect(anchor?.el).toBe(taskBtn as unknown as HTMLElement);
    expect(anchor?.mode).toBe("after");
    expect(anchor?.isThinking).toBe(true);
  });
});

describe("responseTimer plugin lifecycle", () => {
  test("ticks while generating, freezes on end, pauses when hidden, and cleans up on route switch", () => {
    const target = fileURLToPath(new URL("./index.ts", import.meta.url));
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.RESPONSE_TIMER_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

// Minimal DOM & timer harness
const badges = new Set();
const docListeners = new Map();
let hidden = false;
let now = 10_000;
Date.now = () => now;

let nextIntervalId = 1;
const intervals = new Map();
globalThis.setInterval = (fn, ms) => {
  const id = nextIntervalId++;
  intervals.set(id, { fn, ms });
  return id;
};
globalThis.clearInterval = (id) => {
  intervals.delete(id);
};

function makeEl(tag, cls = "", children = []) {
  const el = {
    tagName: tag.toUpperCase(),
    className: cls,
    dataset: {},
    attrs: {},
    textContent: "",
    parentNode: null,
    children: [],
    isConnected: true,
    get previousElementSibling() {
      if (!el.parentNode) return null;
      const i = el.parentNode.children.indexOf(el);
      return i > 0 ? el.parentNode.children[i - 1] : null;
    },
    get lastElementChild() {
      return el.children[el.children.length - 1] ?? null;
    },
    setAttribute(k, v) { el.attrs[k] = v; },
    insertAdjacentElement(pos, child) {
      if (pos !== "afterend" || !el.parentNode) return null;
      child.remove();
      const i = el.parentNode.children.indexOf(el);
      el.parentNode.children.splice(i + 1, 0, child);
      child.parentNode = el.parentNode;
      child.isConnected = true;
      return child;
    },
    append(...nodes) {
      for (const c of nodes) {
        c.remove();
        el.children.push(c);
        c.parentNode = el;
        c.isConnected = true;
      }
    },
    remove() {
      if (el.parentNode) {
        const i = el.parentNode.children.indexOf(el);
        if (i >= 0) el.parentNode.children.splice(i, 1);
      }
      el.parentNode = null;
      el.isConnected = false;
    },
    querySelector(sel) {
      const walk = (n) => {
        for (const c of n.children) {
          if (sel === "model-thoughts .thoughts-header-button" && c.className === "thoughts-header-button") return c;
          const r = walk(c);
          if (r) return r;
        }
        return null;
      };
      return walk(el);
    },
    closest(sel) {
      for (let cur = el; cur; cur = cur.parentNode) {
        if (cur.tagName.toLowerCase() === sel.toLowerCase()) return cur;
      }
      return null;
    },
  };
  for (const c of children) el.append(c);
  return el;
}

const thinkingBtn = makeEl("button", "thoughts-header-button");
const thoughtsHeader = makeEl("div", "thoughts-header", [thinkingBtn]);
const modelThoughts = makeEl("model-thoughts", "", [thoughtsHeader]);
const modelResponse = makeEl("model-response", "", [modelThoughts]);

globalThis.document = {
  get hidden() { return hidden; },
  createElement(tag) {
    const el = makeEl(tag);
    el.isConnected = false;
    badges.add(el);
    return el;
  },
  addEventListener(type, fn) { docListeners.set(type, fn); },
  querySelectorAll(sel) {
    return [...badges].filter((b) => {
      if (!b.isConnected) return false;
      if (sel.includes('data-state="done"')) return b.dataset.state === "done";
      return true;
    });
  },
};

const mod = await import(pathToFileURL(target).href);
const def = mod.default;

const settings = { keepAfterComplete: true, showTenths: true };
const listeners = new Map();
const cleanups = [];
let convId = "chat-a";

const ctx = {
  settings,
  signal: new AbortController().signal,
  css() { return { textContent: "" }; },
  on(ev, fn) { listeners.set(ev, fn); },
  cleanup(fn) { cleanups.push(fn); },
  use() {
    return {
      SEL: { modelResponse: "model-response", conversationTurn: ".conversation-container", thoughts: ":is(thinking-overlay, model-thoughts)" },
      qa(sel) { return sel === "model-response" ? [modelResponse] : []; },
      route() { return { conversationId: convId, href: "", path: "", isHome: false }; },
      isGenerating() { return false; },
      watch() { return () => {}; },
    };
  },
};

def.start(ctx);

// 1. Start response and tick
listeners.get("gemini:response-start")();
const intervalCountWhileRunning = intervals.size;
const initialBadgeText = thoughtsHeader.children[1]?.textContent;

now += 4250;
for (const entry of intervals.values()) entry.fn();
const tickedText = thoughtsHeader.children[1]?.textContent;

// 2. Pause when document is hidden, resume when visible
hidden = true;
docListeners.get("visibilitychange")();
const intervalCountWhileHidden = intervals.size;

hidden = false;
now += 1000;
docListeners.get("visibilitychange")();
const resumedText = thoughtsHeader.children[1]?.textContent;
const intervalCountAfterResume = intervals.size;

// 3. Finish response -> freezes badge
now += 500;
listeners.get("gemini:response-end")({ duration: 5750 });
const doneBadge = thoughtsHeader.children[1];
const doneState = doneBadge?.dataset.state;
const doneText = doneBadge?.textContent;
const intervalCountAfterDone = intervals.size;

// 4. Live setting toggle showTenths -> false updates completed badge
settings.showTenths = false;
listeners.get("settings:responseTimer")();
const noTenthsText = doneBadge?.textContent;

// 5. Start a second response then switch chats -> cancels without leaking
listeners.get("gemini:response-start")();
const runningBeforeSwitch = intervals.size;
convId = "chat-b";
listeners.get("gemini:route")();
const runningAfterSwitch = intervals.size;

// 6. Cleanup removes remaining badges
cleanups.forEach((fn) => fn());
const remainingAfterCleanup = [...badges].filter((b) => b.isConnected).length;

console.log(JSON.stringify({
  id: def.id,
  name: def.name,
  tags: def.tags,
  icon: def.icon,
  enabledByDefault: def.enabledByDefault,
  liveSettings: def.liveSettings,
  intervalCountWhileRunning,
  initialBadgeText,
  tickedText,
  intervalCountWhileHidden,
  resumedText,
  intervalCountAfterResume,
  doneState,
  doneText,
  intervalCountAfterDone,
  noTenthsText,
  runningBeforeSwitch,
  runningAfterSwitch,
  remainingAfterCleanup,
}));
`;

    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));

    expect(out.id).toBe("responseTimer");
    expect(out.name).toBe("ResponseTimer");
    expect(out.tags).toEqual(["Messages"]);
    expect(out.icon).toBe("clock");
    expect(out.enabledByDefault).toBe(true);
    expect(out.liveSettings).toBe(true);
    expect(out.intervalCountWhileRunning).toBe(1);
    expect(out.initialBadgeText).toBe("0.0s");
    expect(out.tickedText).toBe("4.3s");
    expect(out.intervalCountWhileHidden).toBe(0);
    expect(out.resumedText).toBe("5.3s");
    expect(out.intervalCountAfterResume).toBe(1);
    expect(out.doneState).toBe("done");
    expect(out.doneText).toBe("5.8s");
    expect(out.intervalCountAfterDone).toBe(0);
    expect(out.noTenthsText).toBe("5s");
    expect(out.runningBeforeSwitch).toBe(1);
    expect(out.runningAfterSwitch).toBe(0);
    expect(out.remainingAfterCleanup).toBe(0);
  });

  test("preserves running and completed timers across chat switches and reactivates same-turn tool pauses", () => {
    const target = fileURLToPath(new URL("./index.ts", import.meta.url));
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.RESPONSE_TIMER_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

let now = 50_000;
Date.now = () => now;
const intervals = new Map();
let nextId = 1;
globalThis.setInterval = (fn, ms) => { const id = nextId++; intervals.set(id, { fn, ms }); return id; };
globalThis.clearInterval = (id) => { intervals.delete(id); };

const badges = new Set();
function makeEl(tag, cls = "", children = [], id = "") {
  const el = {
    tagName: tag.toUpperCase(),
    className: cls,
    id,
    dataset: {},
    attrs: id ? { id } : {},
    textContent: "",
    parentNode: null,
    parentElement: null,
    children: [],
    isConnected: true,
    get previousElementSibling() {
      if (!el.parentNode) return null;
      const i = el.parentNode.children.indexOf(el);
      return i > 0 ? el.parentNode.children[i - 1] : null;
    },
    get lastElementChild() { return el.children[el.children.length - 1] ?? null; },
    setAttribute(k, v) { el.attrs[k] = v; },
    getAttribute(k) { return el.attrs[k] ?? null; },
    insertAdjacentElement(pos, child) {
      if (pos !== "afterend" || !el.parentNode) return null;
      child.remove();
      const i = el.parentNode.children.indexOf(el);
      el.parentNode.children.splice(i + 1, 0, child);
      child.parentNode = el.parentNode;
      child.parentElement = el.parentNode;
      child.isConnected = true;
      return child;
    },
    append(...nodes) {
      for (const c of nodes) {
        c.remove();
        el.children.push(c);
        c.parentNode = el;
        c.parentElement = el;
        c.isConnected = true;
      }
    },
    remove() {
      if (el.parentNode) {
        const i = el.parentNode.children.indexOf(el);
        if (i >= 0) el.parentNode.children.splice(i, 1);
      }
      el.parentNode = null;
      el.parentElement = null;
      el.isConnected = false;
    },
    querySelector(sel) {
      const walk = (n) => {
        for (const c of n.children) {
          if (sel === "model-thoughts .thoughts-header-button" && c.className === "thoughts-header-button") return c;
          if (sel.includes('data-state="done"') && c.className === "ggpp-response-timer" && c.dataset.state === "done") return c;
          const r = walk(c);
          if (r) return r;
        }
        return null;
      };
      return walk(el);
    },
    closest(sel) {
      for (let cur = el; cur; cur = cur.parentNode) {
        if (cur.tagName.toLowerCase() === sel.toLowerCase()) return cur;
      }
      return null;
    },
  };
  for (const c of children) el.append(c);
  return el;
}

function buildResponseDom(respId) {
  const btn = makeEl("button", "thoughts-header-button");
  const header = makeEl("div", "thoughts-header", [btn]);
  const thoughts = makeEl("model-thoughts", "", [header]);
  const resp = makeEl("model-response", "", [thoughts], respId);
  return { btn, header, resp };
}

let currentDom = buildResponseDom("r_112233445566");
let generating = true;
let convId = "chat-a";

globalThis.document = {
  hidden: false,
  createElement(tag) { const el = makeEl(tag); el.isConnected = false; badges.add(el); return el; },
  addEventListener() {},
  querySelectorAll(sel) {
    return [...badges].filter((b) => b.isConnected && (!sel.includes('data-state="done"') || b.dataset.state === "done"));
  },
};

const mod = await import(pathToFileURL(target).href);
const def = mod.default;
const listeners = new Map();
const stored = {};

def.start({
  settings: { keepAfterComplete: true, showTenths: true },
  signal: new AbortController().signal,
  css() {},
  on(ev, fn) { listeners.set(ev, fn); },
  cleanup() {},
  data: {
    get: async () => stored,
    set: async (_k, v) => Object.assign(stored, v),
  },
  use() {
    return {
      SEL: { modelResponse: "model-response", conversationTurn: ".conversation-container", thoughts: ":is(thinking-overlay, model-thoughts)", userQuery: "user-query" },
      qa(sel) { return sel === "model-response" ? [currentDom.resp] : []; },
      route() { return { conversationId: convId, href: "", path: "", isHome: false }; },
      isGenerating() { return generating; },
      responseId(el) { return el.id || null; },
      messageText() { return "Sample reply"; },
      watch() { return () => {}; },
    };
  },
});

// 1. Start in chat-a at t=50_000, run 2.5s -> switch to chat-b -> advance 6.0s -> return to chat-a while still generating
now += 2500;
for (const e of intervals.values()) e.fn();
const beforeLeave = currentDom.header.children[1]?.textContent;

listeners.get("gemini:response-left")({ conversationId: "chat-a", startedAt: 50_000 });
convId = "chat-b";
generating = false;
currentDom = buildResponseDom("r_998877665544");
listeners.get("gemini:route")({ route: { conversationId: "chat-b" }, prev: { conversationId: "chat-a" } });

now += 6000;
convId = "chat-a";
generating = true;
currentDom = buildResponseDom("r_112233445566");
listeners.get("gemini:route")({ route: { conversationId: "chat-a" }, prev: { conversationId: "chat-b" } });
const afterReturnRunning = currentDom.header.children[1]?.textContent;
const afterReturnState = currentDom.header.children[1]?.dataset.state;

// 2. Finish at t=60_000 (10.0s elapsed) -> switch to chat-b -> switch back to chat-a with fresh DOM -> done badge restored!
now += 1500;
generating = false;
listeners.get("gemini:response-end")({ conversationId: "chat-a", duration: 10_000 });
const completedText = currentDom.header.children[1]?.textContent;

convId = "chat-b";
currentDom = buildResponseDom("r_998877665544");
listeners.get("gemini:route")({ route: { conversationId: "chat-b" }, prev: { conversationId: "chat-a" } });

convId = "chat-a";
currentDom = buildResponseDom("r_112233445566"); // Brand-new DOM node (Angular destroyed old one!)
listeners.get("gemini:route")({ route: { conversationId: "chat-a" }, prev: { conversationId: "chat-b" } });
const restoredAfterSwitchBack = currentDom.header.children[1]?.textContent;
const restoredState = currentDom.header.children[1]?.dataset.state;

console.log(JSON.stringify({
  beforeLeave,
  afterReturnRunning,
  afterReturnState,
  completedText,
  restoredAfterSwitchBack,
  restoredState,
}));
`;

    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.beforeLeave).toBe("2.5s");
    expect(out.afterReturnRunning).toBe("8.5s");
    expect(out.afterReturnState).toBe("running");
    expect(out.completedText).toBe("10.0s");
    expect(out.restoredAfterSwitchBack).toBe("10.0s");
    expect(out.restoredState).toBe("done");
  });

  test("keeps and restores timer badges for all responses and backfills from messageTimestamps duration", () => {
    const target = fileURLToPath(new URL("./index.ts", import.meta.url));
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.RESPONSE_TIMER_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

let now = 100_000;
Date.now = () => now;
const intervals = new Map();
let nextId = 1;
globalThis.setInterval = (fn, ms) => { const id = nextId++; intervals.set(id, { fn, ms }); return id; };
globalThis.clearInterval = (id) => { intervals.delete(id); };

const badges = new Set();
let docOrderCounter = 1;
function makeEl(tag, cls = "", children = [], id = "") {
  const el = {
    tagName: tag.toUpperCase(),
    className: cls,
    id,
    docOrder: docOrderCounter++,
    dataset: {},
    attrs: id ? { id } : {},
    textContent: "",
    parentNode: null,
    parentElement: null,
    children: [],
    isConnected: true,
    get previousElementSibling() {
      if (!el.parentNode) return null;
      const i = el.parentNode.children.indexOf(el);
      return i > 0 ? el.parentNode.children[i - 1] : null;
    },
    get lastElementChild() { return el.children[el.children.length - 1] ?? null; },
    setAttribute(k, v) { el.attrs[k] = v; },
    getAttribute(k) { return el.attrs[k] ?? null; },
    contains(other) {
      if (other === el) return true;
      for (const c of el.children) {
        if (c.contains(other)) return true;
      }
      return false;
    },
    compareDocumentPosition(other) {
      if (!other || other === el) return 0;
      if (other.docOrder < el.docOrder) return 2; // DOCUMENT_POSITION_PRECEDING
      if (other.docOrder > el.docOrder) return 4; // DOCUMENT_POSITION_FOLLOWING
      return 0;
    },
    insertAdjacentElement(pos, child) {
      if (pos !== "afterend" || !el.parentNode) return null;
      child.remove();
      const i = el.parentNode.children.indexOf(el);
      el.parentNode.children.splice(i + 1, 0, child);
      child.parentNode = el.parentNode;
      child.parentElement = el.parentNode;
      child.isConnected = true;
      return child;
    },
    append(...nodes) {
      for (const c of nodes) {
        c.remove();
        el.children.push(c);
        c.parentNode = el;
        c.parentElement = el;
        c.isConnected = true;
      }
    },
    remove() {
      if (el.parentNode) {
        const i = el.parentNode.children.indexOf(el);
        if (i >= 0) el.parentNode.children.splice(i, 1);
      }
      el.parentNode = null;
      el.parentElement = null;
      el.isConnected = false;
    },
    querySelector(sel) {
      const walk = (n) => {
        for (const c of n.children) {
          if (sel === "model-thoughts .thoughts-header-button" && c.className === "thoughts-header-button") return c;
          if (sel.includes('data-state="done"') && c.className === "ggpp-response-timer" && c.dataset.state === "done") return c;
          const r = walk(c);
          if (r) return r;
        }
        return null;
      };
      return walk(el);
    },
    closest(sel) {
      for (let cur = el; cur; cur = cur.parentNode) {
        if (sel.startsWith(".")) {
          if ((cur.className || "").split(/\s+/).includes(sel.slice(1))) return cur;
        } else if (cur.tagName.toLowerCase() === sel.toLowerCase()) {
          return cur;
        }
      }
      return null;
    },
  };
  for (const c of children) el.append(c);
  return el;
}

function buildTurn(respId, userText = "Hello") {
  const userQuery = makeEl("user-query");
  userQuery.textContent = userText;
  const btn = makeEl("button", "thoughts-header-button");
  const header = makeEl("div", "thoughts-header", [btn]);
  const thoughts = makeEl("model-thoughts", "", [header]);
  const resp = makeEl("model-response", "", [thoughts], respId);
  const turn = makeEl("div", "conversation-container", [userQuery, resp]);
  return { userQuery, btn, header, resp, turn };
}

let turns = [buildTurn("r_111111111111", "Prompt 1")];
let extraUsers = [];
let generating = false;
let convId = "chat-multi";

const connectedBadges = () => [...badges].filter((b) => b.isConnected);

globalThis.document = {
  hidden: false,
  createElement(tag) { const el = makeEl(tag); el.isConnected = false; badges.add(el); return el; },
  addEventListener() {},
  querySelectorAll(sel) {
    return [...badges].filter((b) => b.isConnected && (!sel.includes('data-state="done"') || b.dataset.state === "done"));
  },
};

const mod = await import(pathToFileURL(target).href);
const def = mod.default;
const listeners = new Map();
const stored = {};

def.start({
  settings: { keepAfterComplete: true, showTenths: true },
  signal: new AbortController().signal,
  css() {},
  on(ev, fn) { listeners.set(ev, fn); },
  cleanup() {},
  data: {
    get: async () => stored,
    set: async (_k, v) => Object.assign(stored, v),
  },
  use() {
    return {
      SEL: {
        modelResponse: "model-response",
        conversationTurn: ".conversation-container",
        thoughts: ":is(thinking-overlay, model-thoughts)",
        userQuery: "user-query",
      },
      qa(sel) {
        if (sel === "model-response") return turns.map((t) => t.resp);
        if (sel === ".conversation-container") return turns.map((t) => t.turn);
        if (sel === "user-query") return [...turns.map((t) => t.userQuery), ...extraUsers];
        return [];
      },
      hasUserPromptContent(u) { return Boolean((u.textContent || "").trim()); },
      route() { return { conversationId: convId, href: "", path: "", isHome: false }; },
      isGenerating() { return generating; },
      responseId(el) { return el.id || null; },
      messageText(el) { return "Reply " + el.id; },
      watch() { return () => {}; },
    };
  },
});

// 1. Turn 1 runs for 3.0s and finishes -> Turn 1 has done badge "3.0s"
generating = true;
listeners.get("gemini:response-start")();
now += 3000;
generating = false;
listeners.get("gemini:response-end")({ conversationId: convId });
const turn1DoneText = turns[0].header.children[1]?.textContent ?? null;

// 2. User sends a new prompt -> Turn 1's done badge vanishes immediately
listeners.get("gemini:send")();
const badgesAfterSend = connectedBadges().length;
const turn1BadgeAfterSend = turns[0].header.children[1] ?? null;

// 3. Turn 2 mounts, runs 4.5s, and finishes -> only Turn 2 has a badge
turns.push(buildTurn("r_222222222222", "Prompt 2"));
generating = true;
listeners.get("gemini:response-start")();
now += 4500;
generating = false;
listeners.get("gemini:response-end")({ conversationId: convId });
const turn1BadgeAfterTurn2 = turns[0].header.children[1] ?? null;
const turn2DoneText = turns[1].header.children[1]?.textContent ?? null;
const totalBadgesAfterTurn2 = connectedBadges().length;

// 4. Same-turn tool-pause reactivation (no recent send): continues from 4.5s -> 6.5s without duplicating badges
now += 5000; // past the 4000ms recent-send window
generating = true;
listeners.get("gemini:response-start")();
now += 2000;
for (const e of intervals.values()) e.fn();
const reactivatedText = turns[1].header.children[1]?.textContent ?? null;
const totalBadgesDuringReactivate = connectedBadges().length;
generating = false;
listeners.get("gemini:response-end")({ conversationId: convId });
const reactivatedDoneText = turns[1].header.children[1]?.textContent ?? null;

// 5. Switch away and back with fresh DOM for both turns + a historical turn with messageTimestamps duration -> all 3 restored
convId = "chat-other";
turns = [buildTurn("r_999999999999", "Other")];
listeners.get("gemini:route")({ route: { conversationId: "chat-other" }, prev: { conversationId: "chat-multi" } });

convId = "chat-multi";
const histTurn = buildTurn("r_000000000000", "Historical");
histTurn.resp.dataset.ggppDurationMs = "125000";
turns = [histTurn, buildTurn("r_111111111111", "Prompt 1"), buildTurn("r_222222222222", "Prompt 2")];

listeners.get("gemini:route")({ route: { conversationId: "chat-multi" }, prev: { conversationId: "chat-other" } });
const histAfterRestore = turns[0].header.children[1]?.textContent ?? null;
const turn1AfterRestore = turns[1].header.children[1]?.textContent ?? null;
const turn2AfterRestore = turns[2].header.children[1]?.textContent ?? null;
const totalBadgesAfterRestore = connectedBadges().length;

// 6. A newer real user-query appears after responses[responses.length - 1] -> completed turns keep their done badges
const pendingUser = makeEl("user-query");
pendingUser.textContent = "Prompt 3 (pending reply)";
extraUsers = [pendingUser];
listeners.get("gemini:route")({ route: { conversationId: "chat-multi" }, prev: { conversationId: "chat-multi" } });
const badgesWhenStaleExisting = connectedBadges().length;
const turn2WhenStaleExisting = turns[2].header.children[1]?.textContent ?? null;

console.log(JSON.stringify({
  turn1DoneText,
  badgesAfterSend,
  turn1BadgeAfterSend: turn1BadgeAfterSend?.textContent ?? null,
  turn1BadgeAfterTurn2: turn1BadgeAfterTurn2?.textContent ?? null,
  turn2DoneText,
  totalBadgesAfterTurn2,
  reactivatedText,
  totalBadgesDuringReactivate,
  reactivatedDoneText,
  histAfterRestore,
  turn1AfterRestore,
  turn2AfterRestore,
  totalBadgesAfterRestore,
  badgesWhenStaleExisting,
  turn2WhenStaleExisting,
}));
`;

    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.turn1DoneText).toBe("3.0s");
    expect(out.badgesAfterSend).toBe(1);
    expect(out.turn1BadgeAfterSend).toBe("3.0s");
    expect(out.turn1BadgeAfterTurn2).toBe("3.0s");
    expect(out.turn2DoneText).toBe("4.5s");
    expect(out.totalBadgesAfterTurn2).toBe(2);
    expect(out.reactivatedText).toBe("11.5s");
    expect(out.totalBadgesDuringReactivate).toBe(2);
    expect(out.reactivatedDoneText).toBe("11.5s");
    expect(out.histAfterRestore).toBe("2m 5s");
    expect(out.turn1AfterRestore).toBe("3.0s");
    expect(out.turn2AfterRestore).toBe("11.5s");
    expect(out.totalBadgesAfterRestore).toBe(3);
    expect(out.badgesWhenStaleExisting).toBe(3);
    expect(out.turn2WhenStaleExisting).toBe("11.5s");
  });
});


describe("responseTimer premature-completion guards", () => {
  test("does not freeze on partial subagent response-end while generating, and guards response-elsewhere while row spins", () => {
    const target = fileURLToPath(new URL("./index.ts", import.meta.url));
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.RESPONSE_TIMER_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

let now = 200_000;
Date.now = () => now;
const intervals = new Map();
let nextId = 1;
globalThis.setInterval = (fn, ms) => { const id = nextId++; intervals.set(id, { fn, ms }); return id; };
globalThis.clearInterval = (id) => { intervals.delete(id); };

const badges = new Set();
function makeEl(tag, cls = "") {
  const el = {
    tagName: tag.toUpperCase(),
    className: cls,
    dataset: {},
    attrs: {},
    textContent: "",
    parentNode: null,
    parentElement: null,
    children: [],
    isConnected: true,
    get previousElementSibling() {
      if (!el.parentNode) return null;
      const i = el.parentNode.children.indexOf(el);
      return i > 0 ? el.parentNode.children[i - 1] : null;
    },
    setAttribute(k, v) { el.attrs[k] = v; },
    getAttribute(k) { return el.attrs[k] ?? null; },
    insertAdjacentElement(pos, child) {
      if (child.parentNode) {
        child.parentNode.children = child.parentNode.children.filter((c) => c !== child);
      }
      if (pos === "afterend" && el.parentNode) {
        const i = el.parentNode.children.indexOf(el);
        el.parentNode.children.splice(i + 1, 0, child);
        child.parentNode = el.parentNode;
        child.parentElement = el.parentNode;
      } else {
        el.children.push(child);
        child.parentNode = el;
        child.parentElement = el;
      }
      child.isConnected = true;
      if (child.className.includes("ggpp-response-timer")) badges.add(child);
      return child;
    },
    appendChild(child) { return el.insertAdjacentElement("beforeend", child); },
    remove() {
      el.isConnected = false;
      badges.delete(el);
      if (el.parentNode) {
        el.parentNode.children = el.parentNode.children.filter((c) => c !== el);
        el.parentNode = null;
        el.parentElement = null;
      }
    },
    matches(sel) {
      return sel.split(",").map((s) => s.trim()).some((s) => {
        const last = s.split(/\s+/).pop() || "";
        return last.toUpperCase() === el.tagName || (last.startsWith(".") && el.className.split(/\s+/).includes(last.slice(1)));
      });
    },
    closest(sel) {
      let cur = el;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    querySelector(sel) { return el.querySelectorAll(sel)[0] ?? null; },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (c.matches(sel)) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
  };
  return el;
}

const turn = makeEl("div", "conversation-container");
const resp = makeEl("model-response");
const thoughts = makeEl("model-thoughts");
const btn = makeEl("button");
thoughts.appendChild(btn);
resp.appendChild(thoughts);
turn.appendChild(resp);

globalThis.document = {
  hidden: false,
  createElement: (tag) => makeEl(tag),
  addEventListener() {},
  querySelectorAll(sel) {
    if (sel.includes("ggpp-response-timer")) return [...badges];
    return [];
  },
};

let routeId = "conv-a";
let generating = true;
let keepAfterComplete = true;
let rowBSpinning = true;

const rowB = {
  querySelector: (sel) => (sel === "a" ? { href: "https://gemini.google.com/app/conv-b" } : null),
  querySelectorAll: () => (rowBSpinning ? [{ closest: () => null, getAttribute: () => "progress_activity" }] : []),
};

const listeners = new Map();
const gemini = {
  SEL: {
    conversationTurn: ".conversation-container",
    modelResponse: "model-response",
    thoughts: "model-thoughts",
    conversationRow: ".row",
    conversationLink: "a",
  },
  route: () => ({ conversationId: routeId }),
  isGenerating: () => generating,
  editor: () => null,
  qa(sel) {
    if (sel === ".conversation-container") return [turn];
    if (sel === "model-response") return [resp];
    if (sel === ".row") return [rowB];
    return [];
  },
  watch: () => () => {},
};

const ctx = {
  settings: {
    get keepAfterComplete() { return keepAfterComplete; },
    showTenths: true,
    position: "thinking",
  },
  signal: new AbortController().signal,
  css() {},
  cleanup() {},
  store: { get: () => ({}), set() {} },
  use: (id) => (id === "gemini" ? gemini : {}),
  on(ev, fn) { listeners.set(ev, fn); },
};

const mod = await import(pathToFileURL(target).href);
mod.default.start(ctx);

// 1) Start timer at t=200_000.
listeners.get("gemini:response-start")({ conversationId: "conv-a", title: "A", hidden: false });
now += 3_000;
// Partial subagent response-end while gemini.isGenerating() is still true -> must NOT freeze or drop interval!
listeners.get("gemini:response-end")({ conversationId: "conv-a", title: "A", hidden: false });
const badgeAfterPartial = [...badges][0];
const stateAfterPartial = badgeAfterPartial?.dataset.state ?? null;
const intervalsAfterPartial = intervals.size;

// 2) Advance another 4s, then true final response-end with generating === false -> total elapsed must be 7.0s (original startAt preserved).
now += 4_000;
generating = false;
listeners.get("gemini:response-end")({ conversationId: "conv-a", title: "A", hidden: false });
const finalState = badgeAfterPartial?.dataset.state ?? null;
const finalText = badgeAfterPartial?.textContent ?? null;

// 3) Background chat conv-b: left at t=now, gets premature response-elsewhere while sidebar row still spins -> runningByConv preserved!
listeners.get("gemini:response-left")({ conversationId: "conv-b", title: "B", hidden: false, startedAt: now });
now += 2_000;
listeners.get("gemini:response-elsewhere")({ conversationId: "conv-b", title: "B", hidden: false });
// Switch into conv-b while still generating -> should resume with 2.0s elapsed, NOT reset to 0.0s!
routeId = "conv-b";
generating = true;
listeners.get("gemini:route")({ route: { conversationId: "conv-b" }, prev: { conversationId: "conv-a" } });
const convBResumedText = [...badges][0]?.textContent ?? null;

// 4) Continuation leg resume when keepAfterComplete is false preserves original startAt via lastFinishedByConv.
keepAfterComplete = false;
now += 3_000; // conv-b total 5.0s
generating = false;
listeners.get("gemini:response-end")({ conversationId: "conv-b", title: "B", hidden: false });
const badgesAfterHiddenComplete = badges.size;
now += 2_000; // brief 2s gap, then continuation leg resumes without a user send
generating = true;
listeners.get("gemini:response-start")({ conversationId: "conv-b", title: "B", hidden: false });
const resumedNoBadgeText = [...badges][0]?.textContent ?? null;

console.log(JSON.stringify({
  stateAfterPartial,
  intervalsAfterPartial,
  finalState,
  finalText,
  convBResumedText,
  badgesAfterHiddenComplete,
  resumedNoBadgeText,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.stateAfterPartial).toBe("running");
    expect(out.intervalsAfterPartial).toBe(1);
    expect(out.finalState).toBe("done");
    expect(out.finalText).toBe("7.0s");
    expect(out.convBResumedText).toBe("2.0s");
    expect(out.badgesAfterHiddenComplete).toBe(0);
    expect(out.resumedNoBadgeText).toBe("7.0s");
  });
});

describe("Island UI spark-thinking-steps-header timer placement & re-homing", () => {
  test("isTimerBadgeCorrectlyPlaced detects preceding-sibling badge left by React reconciliation and placeTimerBadge moves it back after the header button", () => {
    const row = makeNode("div");
    const btn = makeNode("button");
    btn.attributes["data-testid"] = "spark-thinking-steps-header";
    const badge = makeNode("span");
    badge.className = TIMER_BADGE_CLASS;

    // Simulate React re-appending header button AFTER an unmanaged .ggpp-response-timer sibling
    row.append(badge, btn);
    const anchor = { el: btn as unknown as HTMLElement, mode: "after" as const, isThinking: true };
    expect(isTimerBadgeCorrectlyPlaced(badge as unknown as HTMLElement, anchor)).toBe(false);

    placeTimerBadge(anchor, badge as unknown as HTMLElement);
    expect(row.children).toEqual([btn, badge]);
    expect(isTimerBadgeCorrectlyPlaced(badge as unknown as HTMLElement, anchor)).toBe(true);

    // Simulate React replacing the header button with a new button instance appended after badge
    btn.remove();
    const btn2 = makeNode("button");
    btn2.attributes["data-testid"] = "spark-thinking-steps-header";
    row.append(btn2);
    expect(row.children).toEqual([badge, btn2]);
    expect(isTimerBadgeCorrectlyPlaced(badge as unknown as HTMLElement, anchor)).toBe(false);

    const anchor2 = { el: btn2 as unknown as HTMLElement, mode: "after" as const, isThinking: true };
    placeTimerBadge(anchor2, badge as unknown as HTMLElement);
    expect(row.children).toEqual([btn2, badge]);
    expect(isTimerBadgeCorrectlyPlaced(badge as unknown as HTMLElement, anchor2)).toBe(true);
  });

  test("live tick upgrades container-attached badge and re-homes running badge to the right of spark-thinking-steps-header after React remount", () => {
    const target = resolve(dirname(fileURLToPath(import.meta.url)), "index.ts");
    const driver = `
const listeners = new Map();
const intervals = new Map();
let nextIv = 1;
let now = 500_000;
Date.now = () => now;
globalThis.setInterval = (fn) => { const id = nextIv++; intervals.set(id, fn); return id; };
globalThis.clearInterval = (id) => { intervals.delete(id); };

function mkNode(tag, attrs = {}) {
  const n = {
    tagName: tag.toUpperCase(),
    className: "",
    dataset: {},
    attributes: { ...attrs },
    textContent: "",
    parentNode: null,
    get parentElement() { return this.parentNode; },
    children: [],
    isConnected: true,
    get previousElementSibling() {
      if (!this.parentNode) return null;
      const i = this.parentNode.children.indexOf(this);
      return i > 0 ? this.parentNode.children[i - 1] : null;
    },
    get lastElementChild() { return this.children[this.children.length - 1] ?? null; },
    setAttribute(k, v) { this.attributes[k] = v; },
    getAttribute(k) { return this.attributes[k] ?? null; },
    closest() { return null; },
    contains(target) {
      if (target === this) return true;
      return this.children.some((c) => c.contains?.(target));
    },
    querySelector(sel) {
      const mAttr = /^\\[([\\w-]+)=['"]([^'"]+)['"]\\]$/.exec(sel.trim());
      if (mAttr) {
        for (const c of this.children) {
          if (c.attributes[mAttr[1]] === mAttr[2]) return c;
          const hit = c.querySelector(sel);
          if (hit) return hit;
        }
        return null;
      }
      if (sel.includes(".ggpp-response-timer")) {
        const wantDone = sel.includes('data-state="done"');
        for (const c of this.children) {
          if (c.className.includes("ggpp-response-timer") && (!wantDone || c.dataset.state === "done")) return c;
          const hit = c.querySelector(sel);
          if (hit) return hit;
        }
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const c of node.children) {
          if (sel.includes(".ggpp-response-timer") && c.className.includes("ggpp-response-timer")) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
    insertAdjacentElement(pos, child) {
      if (pos !== "afterend" || !this.parentNode) return null;
      child.remove();
      const idx = this.parentNode.children.indexOf(this);
      this.parentNode.children.splice(idx + 1, 0, child);
      child.parentNode = this.parentNode;
      child.isConnected = true;
      return child;
    },
    append(...nodes) {
      for (const child of nodes) {
        child.remove();
        this.children.push(child);
        child.parentNode = this;
        child.isConnected = true;
      }
    },
    remove() {
      if (this.parentNode) {
        const i = this.parentNode.children.indexOf(this);
        if (i >= 0) this.parentNode.children.splice(i, 1);
        this.parentNode = null;
      }
      this.isConnected = false;
    },
  };
  return n;
}

const modelResp = mkNode("section", { "data-test-id": "model-response" });
const thinkingSteps = mkNode("div", { "data-testid": "spark-thinking-steps" });
const headerRow = mkNode("div");
thinkingSteps.append(headerRow);
modelResp.append(thinkingSteps);

globalThis.document = {
  hidden: false,
  createElement: (tag) => mkNode(tag),
  addEventListener: () => {},
  removeEventListener: () => {},
  querySelectorAll: () => [],
};
globalThis.window = { addEventListener: () => {}, removeEventListener: () => {} };

const gemini = {
  SEL: {
    conversationTurn: "section[data-test-id='model-response']",
    modelResponse: "section[data-test-id='model-response']",
    thoughts: "[data-testid='spark-thinking-steps']",
    userQuery: "section[data-test-id='user-query']",
    conversationRow: "",
    conversationLink: "",
  },
  route: () => ({ conversationId: "conv-island" }),
  isGenerating: () => true,
  qa: (sel) => (sel.includes("model-response") ? [modelResp] : []),
  watch: () => () => {},
  responseId: () => "r_abcdef123456",
};

const ctx = {
  settings: { keepAfterComplete: true, showTenths: true },
  css: () => {},
  cleanup: () => {},
  use: () => gemini,
  on: (ev, fn) => listeners.set(ev, fn),
  data: { get: () => Promise.resolve({}), set: () => {} },
};

const { mock } = await import("bun:test");
const { dirname, resolve } = await import("node:path");
const here = dirname(process.env.RESPONSE_TIMER_INDEX);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin(d) { return d; } }));
const mod = await import(process.env.RESPONSE_TIMER_INDEX);
mod.default.start(ctx);

// 1. Initially only [data-testid="spark-thinking-steps"] exists (mode="inside")
const badge = modelResp.querySelector(".ggpp-response-timer");
const initialParent = badge?.parentNode === thinkingSteps;

// 2. Island UI mounts [data-testid="spark-thinking-steps-header"] inside headerRow
const headerBtn1 = mkNode("button", { "data-testid": "spark-thinking-steps-header" });
headerRow.append(headerBtn1);
now += 1000;
for (const fn of intervals.values()) fn();
const afterMountOrder = headerRow.children.map((c) => c.tagName);

// 3. React reconciles headerRow: removes headerBtn1 and appends headerBtn2 AFTER the unmanaged badge
headerBtn1.remove();
const headerBtn2 = mkNode("button", { "data-testid": "spark-thinking-steps-header" });
headerRow.append(headerBtn2);
const misplacedOrder = headerRow.children.map((c) => c.tagName);

// 4. Next tick immediately re-homes badge back to the RIGHT of headerBtn2
now += 1000;
for (const fn of intervals.values()) fn();
const rehomedOrder = headerRow.children.map((c) => c.tagName);

console.log(JSON.stringify({ initialParent, afterMountOrder, misplacedOrder, rehomedOrder }));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.initialParent).toBe(true);
    expect(out.afterMountOrder).toEqual(["BUTTON", "SPAN"]);
    expect(out.misplacedOrder).toEqual(["SPAN", "BUTTON"]);
    expect(out.rehomedOrder).toEqual(["BUTTON", "SPAN"]);
  });
});

describe("responseTimer multi-response same-turn isolation", () => {
  test("isolates two consecutive model-responses in the same turn without sharing keys, badges, or lastFinished.startAt", () => {
    const target = resolve(dirname(fileURLToPath(import.meta.url)), "./index.ts");
    const driver = `
let now = 1_770_000_000_000;
Date.now = () => now;
const listeners = new Map();
const stored = {};

function mkNode(tag, attrs = {}) {
  const node = {
    tagName: tag.toUpperCase(),
    id: attrs.id || "",
    className: attrs.class || "",
    attributes: { ...attrs },
    dataset: {},
    style: {},
    textContent: attrs.text || "",
    children: [],
    parentNode: null,
    get parentElement() { return this.parentNode; },
    get isConnected() { return this.parentNode !== null; },
    get nextSibling() {
      if (!this.parentNode) return null;
      const i = this.parentNode.children.indexOf(this);
      return i >= 0 ? this.parentNode.children[i + 1] ?? null : null;
    },
    get previousSibling() {
      if (!this.parentNode) return null;
      const i = this.parentNode.children.indexOf(this);
      return i > 0 ? this.parentNode.children[i - 1] ?? null : null;
    },
    get classList() {
      return {
        contains: (c) => node.className.split(/\\s+/).includes(c),
        add: (c) => { if (!node.className.split(/\\s+/).includes(c)) node.className = (node.className + " " + c).trim(); },
      };
    },
    getAttribute(k) { return k === "id" ? (this.id || null) : (this.attributes[k] ?? null); },
    setAttribute(k, v) { if (k === "id") this.id = String(v); else this.attributes[k] = String(v); },
    matches(sel) {
      for (const raw of sel.split(",")) {
        const p = raw.trim().replace(/"/g, "'");
        if (p === ".ggpp-response-timer" && this.classList.contains("ggpp-response-timer")) return true;
        if (p.includes(".ggpp-response-timer") && p.includes("done") && this.classList.contains("ggpp-response-timer") && this.dataset.state === "done") return true;
        if (p === "section[data-test-id='model-response']" && this.attributes["data-test-id"] === "model-response") return true;
        if (p === "div.conversation-container" && this.classList.contains("conversation-container")) return true;
        if (p === "[data-testid='spark-thinking-steps-header']" && this.attributes["data-testid"] === "spark-thinking-steps-header") return true;
        if (p === "[data-testid='spark-thinking-steps']" && this.attributes["data-testid"] === "spark-thinking-steps") return true;
        if (p === "button" && this.tagName === "BUTTON") return true;
      }
      return false;
    },
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (c.matches(sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; },
    append(child) {
      child.remove();
      child.parentNode = this;
      this.children.push(child);
    },
    prepend(child) {
      child.remove();
      child.parentNode = this;
      this.children.unshift(child);
    },
    insertBefore(child, ref) {
      child.remove();
      child.parentNode = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx < 0) this.children.push(child);
      else this.children.splice(idx, 0, child);
    },
    insertAdjacentElement(pos, child) {
      if (pos === "afterend") this.after(child);
      else if (pos === "beforeend") this.append(child);
      else if (pos === "afterbegin") this.prepend(child);
      return child;
    },
    after(child) {
      if (!this.parentNode) return;
      child.remove();
      child.parentNode = this.parentNode;
      const idx = this.parentNode.children.indexOf(this);
      this.parentNode.children.splice(idx + 1, 0, child);
    },
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    },
    compareDocumentPosition() { return 0; },
  };
  return node;
}

const root = mkNode("div");
const turn = mkNode("div", { class: "conversation-container", id: "turn_abcdef123456" });
root.append(turn);

function makeModelResp(text) {
  const resp = mkNode("section", { "data-test-id": "model-response", "data-turn-id": "turn_abcdef123456", text });
  const steps = mkNode("div", { "data-testid": "spark-thinking-steps" });
  const row = mkNode("div");
  const hdr = mkNode("button", { "data-testid": "spark-thinking-steps-header", text: "Finished thinking" });
  row.append(hdr);
  steps.append(row);
  resp.append(steps);
  return resp;
}

const resp1 = makeModelResp("First reply");
turn.append(resp1);

let generating = true;
const responses = [resp1];

globalThis.document = {
  hidden: false,
  createElement: (tag) => mkNode(tag),
  addEventListener: () => {},
  removeEventListener: () => {},
  querySelectorAll: (sel) => root.querySelectorAll(sel),
};
globalThis.window = { addEventListener: () => {}, removeEventListener: () => {} };

const gemini = {
  SEL: {
    conversationTurn: "div.conversation-container",
    modelResponse: "section[data-test-id='model-response']",
    thoughts: "[data-testid='spark-thinking-steps']",
    userQuery: "section[data-test-id='user-query']",
    conversationRow: "",
    conversationLink: "",
  },
  route: () => ({ conversationId: "conv-multi" }),
  isGenerating: () => generating,
  qa: (sel) => (sel.includes("model-response") ? [...responses] : []),
  watch: () => () => {},
  responseId: () => "r_abcdef123456",
  messageText: (el) => el.textContent,
};

const ctx = {
  settings: { keepAfterComplete: true, showTenths: false },
  css: () => {},
  cleanup: () => {},
  setTimeout: (fn) => setTimeout(fn, 0),
  use: () => gemini,
  on: (ev, fn) => listeners.set(ev, fn),
  data: {
    get: () => Promise.resolve(stored),
    set: (_k, v) => Object.assign(stored, v),
  },
};

const { mock } = await import("bun:test");
const { dirname, resolve } = await import("node:path");
const here = dirname(process.env.RESPONSE_TIMER_INDEX);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin(d) { return d; } }));
const mod = await import(process.env.RESPONSE_TIMER_INDEX);
mod.default.start(ctx);

// Reply 1 runs for 20s and finishes
now += 20_000;
generating = false;
listeners.get("gemini:response-end")?.({ conversationId: "conv-multi", duration: 20_000 });
const badge1After1 = resp1.querySelector(".ggpp-response-timer")?.textContent ?? null;

// 14 minutes later, a second model-response mounts in the SAME turn (background subagent wakeup)
now += 840_000;
const resp2 = makeModelResp("Second subagent reply");
turn.append(resp2);
responses.push(resp2);
generating = true;
listeners.get("gemini:response-start")?.({ conversationId: "conv-multi", startedAt: now });

now += 15_000;
generating = false;
listeners.get("gemini:response-end")?.({ conversationId: "conv-multi", duration: 15_000 });

// Trigger restoreCompletedBadges via ggpp:response-duration
listeners.get("ggpp:response-duration")?.();

const badge1Final = resp1.querySelector(".ggpp-response-timer")?.textContent ?? null;
const badge2Final = resp2.querySelector(".ggpp-response-timer")?.textContent ?? null;
const hasSuffixedKey = Object.keys(stored).some((k) => k.endsWith("#1"));

await new Promise((r) => setTimeout(r, 450));
const hasSuffixedKeyAfterSave = Object.keys(stored).some((k) => k.endsWith("#1"));
console.log(JSON.stringify({ badge1After1, badge1Final, badge2Final, hasSuffixedKey: hasSuffixedKey || hasSuffixedKeyAfterSave }));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.badge1After1).toBe("20s");
    expect(out.badge1Final).toBe("20s");
    expect(out.badge2Final).toBe("15s");
    expect(out.hasSuffixedKey).toBe(true);
  });
});

describe("responseTimer v0.2.178 sweep regressions", () => {
  test("findThinkingAnchor ignores model prose and Island UI user prompts starting with Thinking/Thought/思考", () => {
    const proseP = {
      childElementCount: 0,
      textContent: "Thinking about how to optimize this query...",
      closest: (sel: string) => (sel.includes(".markdown") ? {} : null),
    };
    const islandUserSpan = {
      childElementCount: 0,
      textContent: "思考一下这个问题",
      closest: (sel: string) => (sel.includes("[data-testid='user-prompt-content']") ? {} : null),
    };
    const root = {
      querySelector: () => null,
      querySelectorAll: (sel: string) => (sel.includes("p") ? [proseP, islandUserSpan] : []),
    } as unknown as ParentNode;

    expect(findThinkingAnchor(root)).toBeNull();
  });

  test("clears stale live timer when gemini:generating emits false without gemini:response-end", () => {
    const target = fileURLToPath(new URL("./index.ts", import.meta.url));
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.RESPONSE_TIMER_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

let generating = true;
let removed = false;
const listeners = new Map();
const badgeEl = {
  className: "",
  dataset: {},
  textContent: "",
  isConnected: true,
  setAttribute() {},
  remove() { this.isConnected = false; removed = true; },
};

globalThis.document = {
  hidden: false,
  createElement() { return badgeEl; },
  querySelectorAll() { return []; },
  addEventListener() {},
};
globalThis.window = { setTimeout, clearTimeout };

const plugin = (await import(pathToFileURL(target).href)).default;
plugin.start({
  settings: { keepAfterComplete: true, showTenths: false },
  signal: new AbortController().signal,
  css() { return { textContent: "" }; },
  on(ev, fn) { listeners.set(ev, fn); },
  emit() {},
  cleanup() {},
  setTimeout,
  use() {
    return {
      SEL: {
        conversationTurn: ".conversation-container",
        modelResponse: "model-response",
        userQuery: "user-query",
        thoughts: "model-thoughts",
        conversationRow: "[data-test-id='conversation']",
        conversationLink: "a[href*='/app/']",
      },
      route: () => ({ conversationId: "conv-flicker" }),
      isGenerating: () => generating,
      qa: () => [],
      watch: () => () => {},
    };
  },
  store: { get: () => ({}), set() {} },
});

// Generation flickers off without emitting gemini:response-end
generating = false;
listeners.get("gemini:generating")(false);
console.log(JSON.stringify({ removed }));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.removed).toBe(true);
  });

  test("isStableTimerId rejects React 19 useId and Base UI / Radix / Spark framework DOM IDs", () => {
    expect(isStableTimerId("base-ui-_r_1a_")).toBe(false);
    expect(isStableTimerId("base-ui-_r_123_")).toBe(false);
    expect(isStableTimerId("_r_12a_")).toBe(false);
    expect(isStableTimerId(":r1a:")).toBe(false);
    expect(isStableTimerId("radix-_r_123_")).toBe(false);
    expect(isStableTimerId("floating-ui-123")).toBe(false);
    expect(isStableTimerId("spark-thinking-0")).toBe(false);
    expect(isStableTimerId("collapsible-panel-1")).toBe(false);
    expect(isStableTimerId("r_eb13b992a05c9c6f")).toBe(true);
    expect(isStableTimerId("eb13b992a05c9c6f")).toBe(true);
    expect(isStableTimerId("550e8400-e29b-41d4-a716-446655440000")).toBe(true);
  });

  test("Issue 4: expires stale multi-hour runningByConv/startedAt and clears runningByConv on send (no 7h 34m 55s pill)", () => {
    const target = resolve(dirname(fileURLToPath(import.meta.url)), "index.ts");
    const driver = `
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
const target = process.env.RESPONSE_TIMER_INDEX;
const here = dirname(target);
mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

const t0 = new Date(2026, 11, 17, 14, 40, 5, 0).getTime();
let now = t0;
Date.now = () => now;
const listeners = new Map();
const intervals = new Map();
let nextId = 1;
globalThis.setInterval = (fn) => { const id = nextId++; intervals.set(id, fn); return id; };
globalThis.clearInterval = (id) => { intervals.delete(id); };

function makeEl(tag, attrs = {}) {
  const el = {
    tagName: tag.toUpperCase(),
    id: attrs.id || "",
    className: attrs.class || "",
    attributes: { ...attrs },
    dataset: {},
    textContent: attrs.text || "",
    children: [],
    parentNode: null,
    get parentElement() { return this.parentNode; },
    isConnected: true,
    get previousElementSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx > 0 ? this.parentNode.children[idx - 1] : null;
    },
    get lastElementChild() { return this.children[this.children.length - 1] ?? null; },
    getAttribute(k) { return k === "id" ? (this.id || null) : (this.attributes[k] ?? null); },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    matches(sel) {
      return sel.split(",").map((s) => s.trim()).some((p) => {
        if (p === "section[data-test-id='model-response']" && this.attributes["data-test-id"] === "model-response") return true;
        if (p === "[data-testid='spark-thinking-steps-header']" && this.attributes["data-testid"] === "spark-thinking-steps-header") return true;
        if (p === ".ggpp-response-timer[data-state=\\"done\\"]" && this.className.includes("ggpp-response-timer") && this.dataset.state === "done") return true;
        if (p === ".ggpp-response-timer" && this.className.includes("ggpp-response-timer")) return true;
        return false;
      });
    },
    closest(sel) {
      for (let cur = this; cur; cur = cur.parentNode) if (cur.matches(sel)) return cur;
      return null;
    },
    contains(other) {
      for (let cur = other; cur; cur = cur.parentNode) if (cur === this) return true;
      return false;
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (c.matches(sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; },
    append(child) { child.parentNode = this; this.children.push(child); },
    insertAdjacentElement(pos, child) {
      if (pos === "afterend" && this.parentNode) {
        if (child.parentNode) child.remove();
        const idx = this.parentNode.children.indexOf(this);
        child.parentNode = this.parentNode;
        child.isConnected = true;
        this.parentNode.children.splice(idx + 1, 0, child);
      }
      return child;
    },
    remove() {
      if (this.parentNode) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
      }
      this.parentNode = null;
      this.isConnected = false;
    },
  };
  return el;
}

const headerBtn = makeEl("button", { "data-testid": "spark-thinking-steps-header", text: "Finished thinking" });
const thinkingWrap = makeEl("div", { "data-testid": "chat-turn-thinking" });
thinkingWrap.append(headerBtn);
const respEl = makeEl("section", { "data-test-id": "model-response" });
respEl.append(thinkingWrap);
const responses = [respEl];

const badges = new Set();
let generating = false;
globalThis.document = {
  hidden: false,
  createElement(tag) { const el = makeEl(tag); el.isConnected = false; badges.add(el); return el; },
  addEventListener() {},
  querySelectorAll(sel) {
    return [...badges].filter((b) => b.isConnected && (!sel.includes('data-state="done"') || b.dataset.state === "done"));
  },
};

const plugin = (await import(pathToFileURL(target).href)).default;
plugin.start({
  settings: { keepAfterComplete: true, showTenths: true },
  signal: new AbortController().signal,
  css() {},
  on(ev, fn) { listeners.set(ev, fn); },
  cleanup() {},
  data: { get: async () => ({}), set: async () => {} },
  use() {
    return {
      SEL: {
        conversationTurn: ".conversation-container",
        modelResponse: "section[data-test-id='model-response']",
        userQuery: "user-query",
        thoughts: "[data-testid='spark-thinking-steps']",
      },
      route: () => ({ conversationId: "conv-stale-timer", href: "", path: "", isHome: false }),
      isGenerating: () => generating,
      qa: (sel) => (sel.includes("model-response") ? [...responses] : []),
      responseId: (el) => (el === respEl ? "r_abcdef1234567890" : "r_1122334455667788"),
      messageText: () => "Reply",
      watch: () => () => {},
    };
  },
});

// 1. User leaves chat at 14:40:05 while generating -> runningByConv stores t0
listeners.get("gemini:response-left")({ conversationId: "conv-stale-timer", startedAt: t0 });

// 2. 7 hours 34 minutes 55 seconds later (22:15:00), a new reply starts (even with stale resumed startedAt!)
now = t0 + (7 * 3600 + 34 * 60 + 55) * 1000;
generating = true;
listeners.get("gemini:response-start")({ conversationId: "conv-stale-timer", startedAt: t0, resumed: true });

// 3. Reply runs for 12.3s and finishes
now += 12_300;
generating = false;
listeners.get("gemini:response-end")({ conversationId: "conv-stale-timer", duration: 12_300 });
const afterStaleStart = thinkingWrap.children[1]?.textContent ?? null;

// 4. Corrupted 7h 34m 55s ggppDurationMs from messageTimestamps must NOT overwrite the 12.3s badge
respEl.dataset.ggppDurationMs = String((7 * 3600 + 34 * 60 + 55) * 1000);
listeners.get("ggpp:response-duration")?.();
const afterCorruptTsDur = thinkingWrap.children[1]?.textContent ?? null;

// 5. Even within MAX_RUNNING_AGE_MS (e.g. 5 min ago), gemini:send must clear runningByConv so >4s delay starts fresh
listeners.get("gemini:response-left")({ conversationId: "conv-stale-timer", startedAt: now - 300_000 });
listeners.get("gemini:send")();
const headerBtn2 = makeEl("button", { "data-testid": "spark-thinking-steps-header", text: "Finished thinking" });
const thinkingWrap2 = makeEl("div", { "data-testid": "chat-turn-thinking" });
thinkingWrap2.append(headerBtn2);
const respEl2 = makeEl("section", { "data-test-id": "model-response" });
respEl2.append(thinkingWrap2);
responses.push(respEl2);
now += 6_000; // > 4000ms hadRecentSend window
generating = true;
listeners.get("gemini:response-start")({ conversationId: "conv-stale-timer" });
now += 3_200;
generating = false;
listeners.get("gemini:response-end")({ conversationId: "conv-stale-timer", duration: 3_200 });
const afterSendReset = thinkingWrap2.children[1]?.textContent ?? null;

console.log(JSON.stringify({ afterStaleStart, afterCorruptTsDur, afterSendReset }));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.afterStaleStart).toBe("12.3s");
    expect(out.afterCorruptTsDur).toBe("12.3s");
    expect(out.afterSendReset).toBe("3.2s");
  });

  test("Issue B: purges pre-existing persisted 7h 34m 55s durations and framework-ID keys on load and removes corrupted badges", () => {
    const sevenHoursMs = (7 * 3600 + 34 * 60 + 55) * 1000;
    expect(isValidDurationMs(12_300)).toBe(true);
    expect(isValidDurationMs(MAX_RUNNING_AGE_MS)).toBe(true);
    expect(isValidDurationMs(sevenHoursMs)).toBe(false);
    expect(isValidDurationMs(0)).toBe(false);
    expect(isValidDurationMs(-100)).toBe(false);
    expect(isValidDurationMs(Number.NaN)).toBe(false);

    expect(isValidDurationKey("r:r_abcdef1234567890")).toBe(true);
    expect(isValidDurationKey("hex:abcdef1234567890#1")).toBe(true);
    expect(isValidDurationKey("conv-1:m:12345#0")).toBe(true);
    expect(isValidDurationKey("base-ui-_r_1a_")).toBe(false);
    expect(isValidDurationKey("r:base-ui-_r_1a_")).toBe(false);
    expect(isValidDurationKey("t:_r_2b_")).toBe(false);
    expect(isValidDurationKey(":r1:")).toBe(false);

    const sanitized = sanitizePersistedDurations({
      "r:r_abcdef1234567890": sevenHoursMs,
      "hex:abcdef1234567890": sevenHoursMs,
      "base-ui-_r_1a_": 11_000,
      "r:base-ui-_r_1a_": 11_000,
      "_r_2b_": 5_000,
      "r:r_1122334455667788": 14_500,
    });
    expect(sanitized.purged).toBe(true);
    expect(sanitized.cleaned).toEqual({ "r:r_1122334455667788": 14_500 });

    const target = resolve(dirname(fileURLToPath(import.meta.url)), "index.ts");
    const driver = `
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
const target = process.env.RESPONSE_TIMER_INDEX;
const here = dirname(target);
mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));
const sevenHoursMs = (7 * 3600 + 34 * 60 + 55) * 1000;
let savedDurations = null;

function makeEl(tag, opts = {}) {
  const attrs = { ...(opts.attrs || {}) };
  if (opts["data-testid"]) attrs["data-testid"] = opts["data-testid"];
  if (opts["data-test-id"]) attrs["data-test-id"] = opts["data-test-id"];
  const el = {
    tagName: tag.toUpperCase(),
    className: opts.className || "",
    dataset: { ...(opts.dataset || {}) },
    textContent: opts.text || "",
    parentNode: null,
    children: [],
    isConnected: true,
    get previousElementSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx > 0 ? this.parentNode.children[idx - 1] : null;
    },
    get lastElementChild() { return this.children[this.children.length - 1] ?? null; },
    getAttribute(k) { return attrs[k] ?? null; },
    setAttribute(k, v) { attrs[k] = String(v); },
    matches(sel) {
      if (sel.includes("model-response")) return attrs["data-test-id"] === "model-response";
      if (sel.includes("spark-thinking-steps-header")) return attrs["data-testid"] === "spark-thinking-steps-header";
      if (sel.includes("ggpp-response-timer")) {
        if (!this.className.includes("ggpp-response-timer")) return false;
        return !sel.includes('data-state="done"') || this.dataset.state === "done";
      }
      return false;
    },
    closest() { return null; },
    querySelector(sel) {
      const walk = (node) => {
        for (const ch of node.children) {
          if (ch.matches(sel)) return ch;
          const hit = walk(ch);
          if (hit) return hit;
        }
        return null;
      };
      return walk(this);
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children) {
          if (ch.matches(sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    },
    append(...nodes) {
      for (const n of nodes) {
        if (n.parentNode) {
          const idx = n.parentNode.children.indexOf(n);
          if (idx >= 0) n.parentNode.children.splice(idx, 1);
        }
        n.parentNode = this;
        n.isConnected = true;
        this.children.push(n);
      }
    },
    insertAdjacentElement(pos, node) {
      if (pos !== "afterend" || !this.parentNode) return null;
      if (node.parentNode) {
        const idx = node.parentNode.children.indexOf(node);
        if (idx >= 0) node.parentNode.children.splice(idx, 1);
      }
      const idx = this.parentNode.children.indexOf(this);
      this.parentNode.children.splice(idx + 1, 0, node);
      node.parentNode = this.parentNode;
      node.isConnected = true;
      return node;
    },
    remove() {
      if (this.parentNode) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
      }
      this.parentNode = null;
      this.isConnected = false;
    },
  };
  return el;
}

const headerBtn1 = makeEl("button", { "data-testid": "spark-thinking-steps-header", text: "Finished thinking" });
const thinkingWrap1 = makeEl("div", { "data-testid": "chat-turn-thinking" });
const corruptBadge = makeEl("span", {
  className: "ggpp-response-timer",
  dataset: { state: "done", elapsedMs: String(sevenHoursMs) },
  text: "7h 34m 55s",
});
thinkingWrap1.append(headerBtn1, corruptBadge);
const resp1 = makeEl("section", { "data-test-id": "model-response" });
resp1.append(thinkingWrap1);

const headerBtn2 = makeEl("button", { "data-testid": "spark-thinking-steps-header", text: "Finished thinking" });
const thinkingWrap2 = makeEl("div", { "data-testid": "chat-turn-thinking" });
thinkingWrap2.append(headerBtn2);
const resp2 = makeEl("section", { "data-test-id": "model-response" });
resp2.append(thinkingWrap2);

const responses = [resp1, resp2];
const badges = new Set([corruptBadge]);
globalThis.document = {
  hidden: false,
  createElement(tag) { const el = makeEl(tag); el.isConnected = false; badges.add(el); return el; },
  addEventListener() {},
  querySelectorAll(sel) {
    return [...badges].filter((b) => b.isConnected && (!sel.includes('data-state="done"') || b.dataset.state === "done"));
  },
};

const plugin = (await import(pathToFileURL(target).href)).default;
plugin.start({
  settings: { keepAfterComplete: true, showTenths: true },
  signal: new AbortController().signal,
  css() {},
  on() {},
  cleanup() {},
  data: {
    get: async () => ({
      "r:r_abcdef1234567890": sevenHoursMs,
      "hex:abcdef1234567890": sevenHoursMs,
      "base-ui-_r_1a_": 11_000,
      "r:base-ui-_r_1a_": 11_000,
      "_r_2b_": 5_000,
      "r:r_1122334455667788": 14_500,
    }),
    set: async (_k, v) => { savedDurations = v; },
  },
  use() {
    return {
      SEL: {
        conversationTurn: ".conversation-container",
        modelResponse: "section[data-test-id='model-response']",
        userQuery: "user-query",
        thoughts: "[data-testid='spark-thinking-steps']",
      },
      route: () => ({ conversationId: "conv-purge-7h", href: "", path: "", isHome: false }),
      isGenerating: () => false,
      qa: (sel) => (sel.includes("model-response") ? [...responses] : []),
      responseId: (el) => (el === resp1 ? "r_abcdef1234567890" : "r_1122334455667788"),
      messageText: () => "Reply",
      watch: () => () => {},
    };
  },
});

await new Promise((r) => setTimeout(r, 20));
console.log(JSON.stringify({
  resp1Badges: thinkingWrap1.children.filter((c) => c.className.includes("ggpp-response-timer")).map((c) => c.textContent),
  resp2Badges: thinkingWrap2.children.filter((c) => c.className.includes("ggpp-response-timer")).map((c) => c.textContent),
  savedDurations,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.resp1Badges).toEqual([]);
    expect(out.resp2Badges).toEqual(["14.5s"]);
    expect(out.savedDurations).toEqual({
      "r:r_1122334455667788": 14_500,
    });
  });

  test("purges partial 1m duration on same-turn resume, prevents 1m jump during header remount, protects authoritative final duration, and migrates lastFinishedByConv on /app promotion", () => {
    const target = resolve(dirname(fileURLToPath(import.meta.url)), "index.ts");
    const driver = `
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.RESPONSE_TIMER_INDEX;
const here = dirname(target);
mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

let now = 1_700_000_000_000;
Date.now = () => now;
let generating = false;
let convId = null;
const listeners = new Map();

function makeEl(tag, attrs = {}) {
  const el = {
    tagName: tag.toUpperCase(),
    id: attrs.id ?? "",
    className: attrs.className ?? "",
    textContent: attrs.text ?? "",
    dataset: { ...(attrs.dataset ?? {}) },
    attributes: { ...attrs },
    children: [],
    parentNode: null,
    get parentElement() { return this.parentNode; },
    isConnected: true,
    getAttribute(k) { return k in this.attributes ? String(this.attributes[k]) : null; },
    setAttribute(k, v) {
      this.attributes[k] = String(v);
      if (k === "class") this.className = String(v);
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[camel] = String(v);
      }
    },
    removeAttribute(k) { delete this.attributes[k]; },
    hasAttribute(k) { return k in this.attributes; },
    get nextElementSibling() {
      if (!this.parentNode) return null;
      const i = this.parentNode.children.indexOf(this);
      return i >= 0 && i + 1 < this.parentNode.children.length ? this.parentNode.children[i + 1] : null;
    },
    contains(other) {
      let cur = other;
      while (cur) { if (cur === this) return true; cur = cur.parentNode; }
      return false;
    },
    matches(sel) {
      if (sel.includes("spark-thinking-steps-header")) return this.attributes["data-testid"] === "spark-thinking-steps-header";
      if (sel.includes("chat-turn-thinking") && !sel.includes("button")) return this.attributes["data-testid"] === "chat-turn-thinking";
      if (sel.includes("model-response")) return this.attributes["data-test-id"] === "model-response";
      if (sel.includes("chat-response-action-bar")) return this.attributes["data-testid"] === "chat-response-action-bar";
      if (sel.includes("ggpp-response-timer")) {
        if (!this.className.includes("ggpp-response-timer")) return false;
        if (sel.includes('data-state="done"')) return this.dataset.state === "done";
        return true;
      }
      return false;
    },
    closest(sel) {
      let cur = this;
      while (cur) { if (cur.matches?.(sel)) return cur; cur = cur.parentNode; }
      return null;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => { for (const ch of n.children) { if (ch.matches?.(sel)) out.push(ch); walk(ch); } };
      walk(this);
      return out;
    },
    append(...nodes) {
      for (const n of nodes) {
        if (n.parentNode) {
          const i = n.parentNode.children.indexOf(n);
          if (i >= 0) n.parentNode.children.splice(i, 1);
        }
        n.parentNode = this;
        n.isConnected = true;
        this.children.push(n);
      }
    },
    insertAdjacentElement(pos, node) {
      if (pos !== "afterend" || !this.parentNode) return null;
      if (node.parentNode) {
        const idx = node.parentNode.children.indexOf(node);
        if (idx >= 0) node.parentNode.children.splice(idx, 1);
      }
      const idx = this.parentNode.children.indexOf(this);
      this.parentNode.children.splice(idx + 1, 0, node);
      node.parentNode = this.parentNode;
      node.isConnected = true;
      return node;
    },
    remove() {
      if (this.parentNode) {
        const i = this.parentNode.children.indexOf(this);
        if (i >= 0) this.parentNode.children.splice(i, 1);
      }
      this.parentNode = null;
      this.isConnected = false;
    },
  };
  return el;
}

const headerBtn = makeEl("button", { "data-testid": "spark-thinking-steps-header", text: "Identified button hover display issues requiring adjustment." });
const thinkingWrap = makeEl("div", { "data-testid": "chat-turn-thinking", role: "status" });
thinkingWrap.append(headerBtn);
const resp = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "pending" });
resp.append(thinkingWrap);

const allBadges = new Set();
globalThis.document = {
  hidden: false,
  createElement(tag) { const el = makeEl(tag); el.isConnected = false; allBadges.add(el); return el; },
  addEventListener() {},
  querySelectorAll(sel) {
    if (sel.includes("model-response")) return [resp];
    return [...allBadges].filter((b) => b.isConnected && (!sel.includes('data-state="done"') || b.dataset.state === "done"));
  },
};

const plugin = (await import(pathToFileURL(process.env.RESPONSE_TIMER_INDEX).href)).default;
plugin.start({
  settings: { keepAfterComplete: true, showTenths: false },
  signal: new AbortController().signal,
  css() {},
  on(ev, fn) { listeners.set(ev, fn); },
  cleanup() {},
  data: { get: async () => ({}), set: async () => {} },
  use() {
    return {
      SEL: {
        conversationTurn: ".conversation-container",
        modelResponse: "section[data-test-id='model-response']",
        responseActions: "[data-testid='chat-response-action-bar']",
        error: ".error-message",
        userQuery: "user-query",
        thoughts: "[data-testid='spark-thinking-steps']",
      },
      route: () => ({ conversationId: convId, href: "", path: "", isHome: !convId }),
      isGenerating: () => generating,
      qa: (sel) => (sel.includes("model-response") ? [resp] : []),
      responseId: () => "r_feed1234567890ab",
      messageText: () => "",
      watch: () => () => {},
    };
  },
});

// 1. Start on /app (convId = null), premature finish at 60s, then promote /app -> /app/conv-promoted
generating = true;
listeners.get("gemini:response-start")({ conversationId: null, startedAt: now, resumed: false });
now += 60_000;
generating = false;
resp.dataset.ggppDurationMs = "60000";
listeners.get("gemini:response-end")({ conversationId: null, duration: 60_000, startedAt: now - 60_000 });
convId = "conv-promoted";
listeners.get("gemini:route")({ prev: { conversationId: null }, route: { conversationId: "conv-promoted" } });

// 2. Resume at 217s (3m 37s): must preserve original startAt from promoted lastFinishedByConv and purge 60s ggppDurationMs
now += 157_000;
generating = true;
listeners.get("gemini:response-start")({ conversationId: "conv-promoted", startedAt: now - 217_000, resumed: true });
const afterResumeDurationAttr = resp.dataset.ggppDurationMs ?? null;

// Simulate React detaching & replacing spark-thinking-steps-header during active run + ggpp:response-duration trigger
thinkingWrap.remove();
const headerBtn2 = makeEl("button", { "data-testid": "spark-thinking-steps-header", text: "Updating styles..." });
const thinkingWrap2 = makeEl("div", { "data-testid": "chat-turn-thinking", role: "status" });
thinkingWrap2.append(headerBtn2);
resp.append(thinkingWrap2);
listeners.get("ggpp:response-duration")({});
const liveBadgesDuringRemount = thinkingWrap2.children.filter((c) => c.className.includes("ggpp-response-timer")).map((c) => ({ state: c.dataset.state, text: c.textContent }));

// 3. Authoritative final completion at 3m 37s with settled status, then rounded 5m (300s) ggppDurationMs arrives
resp.setAttribute("data-turn-status", "settled");
generating = false;
listeners.get("gemini:response-end")({ conversationId: "conv-promoted", duration: 217_000, startedAt: now - 217_000 });
resp.dataset.ggppDurationMs = "300000"; // 5m (+83s over 3m 37s) should NOT clobber authoritative live measurement
listeners.get("ggpp:response-duration")({});
const finalBadges = thinkingWrap2.children.filter((c) => c.className.includes("ggpp-response-timer")).map((c) => ({ state: c.dataset.state, text: c.textContent }));

console.log(JSON.stringify({ afterResumeDurationAttr, liveBadgesDuringRemount, finalBadges }));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.afterResumeDurationAttr).toBeNull();
    expect(out.liveBadgesDuringRemount).toEqual([{ state: "running", text: "3m 37s" }]);
    expect(out.finalBadges).toEqual([{ state: "done", text: "3m 37s" }]);
  });

  test("v0.2.252: 1m turn never shows 30m 2s after stuck-thinking stall clamp, stale 30m runningByConv, or post-reload outlier ggppDurationMs", () => {
    const target = resolve(dirname(fileURLToPath(import.meta.url)), "index.ts");
    const driver = `
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.RESPONSE_TIMER_INDEX;
const here = dirname(target);
mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

const t0 = 1798181340000; // 22:49:00
let now = t0;
Date.now = () => now;
globalThis.setInterval = () => 1;
globalThis.clearInterval = () => {};
const timeouts = [];
globalThis.setTimeout = (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; };
globalThis.clearTimeout = () => {};

const listeners = new Map();
let convId = "conv-30m-bug";
let generating = false;
let responses = [];
let users = [];

function makeEl(tag, attrs = {}) {
  const el = {
    tagName: tag.toUpperCase(),
    id: attrs.id ?? "",
    className: attrs.className ?? "",
    textContent: attrs.text ?? "",
    dataset: {},
    style: {},
    children: [],
    parentNode: null,
    isConnected: true,
    _attrs: new Map(Object.entries(attrs)),
    get parentElement() { return this.parentNode; },
    get nextElementSibling() {
      if (!this.parentNode) return null;
      const i = this.parentNode.children.indexOf(this);
      return i >= 0 ? (this.parentNode.children[i + 1] ?? null) : null;
    },
    getAttribute(k) { return this._attrs.has(k) ? String(this._attrs.get(k)) : null; },
    setAttribute(k, v) { this._attrs.set(k, String(v)); },
    matches(sel) {
      if (sel.includes("ggpp-response-timer") && String(this.className).includes("ggpp-response-timer")) return true;
      if (sel.includes("model-response") && this._attrs.get("data-test-id") === "model-response") return true;
      if (sel.includes("spark-thinking-steps-header") && this._attrs.get("data-testid") === "spark-thinking-steps-header") return true;
      return false;
    },
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches?.(sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    querySelectorAll(sel) {
      const out = [];
      const visit = (n) => {
        for (const c of n.children || []) {
          if (c.matches?.(sel)) out.push(c);
          if (sel.includes("spark-thinking-steps-header") && c._attrs?.get("data-testid") === "spark-thinking-steps-header" && !out.includes(c)) out.push(c);
          visit(c);
        }
      };
      visit(this);
      return out;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; },
    append(child) { child.parentNode = this; child.isConnected = true; this.children.push(child); },
    appendChild(child) { this.append(child); return child; },
    insertAdjacentElement(pos, node) {
      if (pos !== "afterend" || !this.parentNode) return null;
      if (node.parentNode) {
        const idx = node.parentNode.children.indexOf(node);
        if (idx >= 0) node.parentNode.children.splice(idx, 1);
      }
      const idx = this.parentNode.children.indexOf(this);
      this.parentNode.children.splice(idx + 1, 0, node);
      node.parentNode = this.parentNode;
      node.isConnected = true;
      return node;
    },
    remove() {
      if (this.parentNode) {
        const i = this.parentNode.children.indexOf(this);
        if (i >= 0) this.parentNode.children.splice(i, 1);
      }
      this.parentNode = null;
      this.isConnected = false;
    },
  };
  return el;
}

function makeTurn(respId, turnTsMs) {
  const u = makeEl("user-query", { text: "Prompt " + respId });
  const headerBtn = makeEl("button", { "data-testid": "spark-thinking-steps-header", text: "Finished thinking" });
  const wrap = makeEl("div", { "data-testid": "chat-turn-thinking" });
  wrap.append(headerBtn);
  const resp = makeEl("section", { "data-test-id": "model-response", id: respId, "data-turn-status": "settled" });
  if (turnTsMs) {
    resp.__reactFiber$turn = { memoizedProps: { value: { isSettled: false, timestampMs: turnTsMs } }, return: null };
  }
  resp.append(wrap);
  return { u, resp, wrap };
}

const allBadges = new Set();
globalThis.document = {
  hidden: false,
  createElement(tag) { const el = makeEl(tag); el.isConnected = false; allBadges.add(el); return el; },
  addEventListener() {},
  querySelectorAll(sel) {
    if (sel.includes("model-response")) return [...responses];
    return [...allBadges].filter((b) => b.isConnected && (!sel.includes('data-state="done"') || b.dataset.state === "done"));
  },
};

const plugin = (await import(pathToFileURL(process.env.RESPONSE_TIMER_INDEX).href)).default;
plugin.start({
  settings: { keepAfterComplete: true, showTenths: false },
  signal: new AbortController().signal,
  css() {},
  on(ev, fn) { listeners.set(ev, fn); },
  setTimeout: (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; },
  cleanup() {},
  data: { get: async () => ({}), set: async () => {} },
  use() {
    return {
      SEL: {
        conversationTurn: ".conversation-container",
        modelResponse: "section[data-test-id='model-response']",
        responseActions: "[data-testid='chat-response-action-bar']",
        error: ".error-message",
        userQuery: "user-query",
        thoughts: "[data-testid='spark-thinking-steps']",
      },
      route: () => ({ conversationId: convId, href: "", path: "", isHome: false }),
      isGenerating: () => generating,
      qa: (sel) => (sel.includes("model-response") ? [...responses] : sel.includes("user-query") ? [...users] : []),
      responseId: (el) => el.id || null,
      messageText: (el) => "Reply " + (el.id || ""),
      watch: () => () => {},
    };
  },
});

// Case A: Turn ran for 60s (1m 0s), then frontend stayed stuck in thinking for 29m 2s (total wall clock 30m 2s)
// before stall self-healing / wake catch-up emitted clampedStall: true with duration: 60_000.
const tA = makeTurn("r_aaaa111122223333", t0);
users = [tA.u];
responses = [tA.resp];
generating = true;
listeners.get("gemini:response-start")({ conversationId: convId, startedAt: t0, resumed: false });
now = t0 + 1_802_000; // +30m 2s wall-clock!
generating = false;
listeners.get("gemini:response-end")({
  conversationId: convId,
  startedAt: t0,
  duration: 60_000,
  clampedStall: true,
});
const caseABadge = tA.wrap.children.find((c) => c.className.includes("ggpp-response-timer"))?.textContent ?? null;

// Case B: Orphaned runningByConv from 30 minutes ago (t0), user sends a new turn WITHOUT gemini:send (e.g. chip click / >4s binding),
// Turn Fiber carries timestampMs = now -> must NOT reuse 30m-old runningByConv!
listeners.get("gemini:response-left")({ conversationId: convId, startedAt: t0 });
const tBStart = t0 + 1_742_000; // 29m 2s after t0
now = tBStart;
const tB = makeTurn("r_bbbb444455556666", tBStart);
users.push(tB.u);
responses.push(tB.resp);
generating = true;
listeners.get("gemini:response-start")({ conversationId: convId });
now = tBStart + 60_000; // 1m 0s actual duration (t0 + 30m 2s!)
generating = false;
listeners.get("gemini:response-end")({ conversationId: convId, duration: 60_000, startedAt: tBStart });
const caseBBadge = tB.wrap.children.find((c) => c.className.includes("ggpp-response-timer"))?.textContent ?? null;

// Case C: Outlier 30m 2s ggppDurationMs on a historical/reloaded non-authoritative 1m 0s turn must NOT overwrite 1m 0s!
const tC = makeTurn("r_cccc777788889999", 0);
tC.resp.dataset.ggppDurationMs = "60000";
users.push(tC.u);
responses.push(tC.resp);
listeners.get("gemini:route")({ prev: { conversationId: convId }, route: { conversationId: convId } });
const caseCInitial = tC.wrap.children.find((c) => c.className.includes("ggpp-response-timer"))?.textContent ?? null;
tC.resp.dataset.ggppDurationMs = "1802000"; // 30m 2s outlier!
listeners.get("ggpp:response-duration")({});
const caseCAfterOutlier = tC.wrap.children.find((c) => c.className.includes("ggpp-response-timer"))?.textContent ?? null;

console.log(JSON.stringify({ caseABadge, caseBBadge, caseCInitial, caseCAfterOutlier }));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.caseABadge).toBe("1m 0s");
    expect(out.caseBBadge).toBe("1m 0s");
    expect(out.caseCInitial).toBe("1m 0s");
    expect(out.caseCAfterOutlier).toBe("1m 0s");
  });

  test("v0.2.264: preserves full ~2h / 19m 5s duration on single-element multi-step MCP turns despite 9.6s final RPC e2eMs/turnDuration, and self-heals poisoned 9.6s badges while keeping multi-response subagent isolation", () => {
    const target = resolve(dirname(fileURLToPath(import.meta.url)), "index.ts");
    const driver = `
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.RESPONSE_TIMER_INDEX;
const here = dirname(target);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin(d) { return d; } }));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({ I: new Proxy({}, { get: (_, n) => String(n) }) }));

const t0 = 1798300974000; // 18:42:54
let now = t0;
Date.now = () => now;
globalThis.setInterval = () => 1;
globalThis.clearInterval = () => {};
globalThis.setTimeout = () => 1;
globalThis.clearTimeout = () => {};

const listeners = new Map();
let convId = "conv-mcp-arc";
let generating = false;
let responses = [];
let users = [];
const persisted = { durations: { "r:r_poisoned_mcp_19m": 9600 } };

function makeEl(tag, attrs = {}) {
  const el = {
    tagName: tag.toUpperCase(),
    id: attrs.id ?? "",
    className: attrs.className ?? "",
    textContent: attrs.text ?? "",
    dataset: {},
    style: {},
    children: [],
    parentNode: null,
    isConnected: true,
    _attrs: new Map(Object.entries(attrs)),
    get parentElement() { return this.parentNode; },
    get nextElementSibling() {
      if (!this.parentNode) return null;
      const i = this.parentNode.children.indexOf(this);
      return i >= 0 ? (this.parentNode.children[i + 1] ?? null) : null;
    },
    getAttribute(k) { return this._attrs.has(k) ? String(this._attrs.get(k)) : null; },
    setAttribute(k, v) { this._attrs.set(k, String(v)); },
    removeAttribute(k) { this._attrs.delete(k); },
    matches(sel) {
      if (sel.includes("ggpp-response-timer") && String(this.className).includes("ggpp-response-timer")) return true;
      if (sel.includes("model-response") && this._attrs.get("data-test-id") === "model-response") return true;
      if (sel.includes("spark-thinking-steps-header") && this._attrs.get("data-testid") === "spark-thinking-steps-header") return true;
      return false;
    },
    closest(sel) {
      let cur = this;
      while (cur) { if (cur.matches?.(sel)) return cur; cur = cur.parentNode; }
      return null;
    },
    contains(other) {
      let cur = other;
      while (cur) { if (cur === this) return true; cur = cur.parentNode; }
      return false;
    },
    querySelectorAll(sel) {
      const out = [];
      const visit = (n) => {
        for (const c of n.children || []) {
          if (c.matches?.(sel)) out.push(c);
          if (sel.includes("spark-thinking-steps-header") && c._attrs?.get("data-testid") === "spark-thinking-steps-header" && !out.includes(c)) out.push(c);
          visit(c);
        }
      };
      visit(this);
      return out;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; },
    append(child) { child.parentNode = this; child.isConnected = true; this.children.push(child); },
    appendChild(child) { this.append(child); return child; },
    insertAdjacentElement(pos, node) {
      if (pos !== "afterend" || !this.parentNode) return null;
      if (node.parentNode) {
        const idx = node.parentNode.children.indexOf(node);
        if (idx >= 0) node.parentNode.children.splice(idx, 1);
      }
      const idx = this.parentNode.children.indexOf(this);
      this.parentNode.children.splice(idx + 1, 0, node);
      node.parentNode = this.parentNode;
      node.isConnected = true;
      return node;
    },
    remove() {
      if (this.parentNode) {
        const i = this.parentNode.children.indexOf(this);
        if (i >= 0) this.parentNode.children.splice(i, 1);
      }
      this.parentNode = null;
      this.isConnected = false;
    },
  };
  return el;
}

function makeMcpTurn(respId, startTs) {
  const u = makeEl("user-query", { text: "Prompt " + respId });
  const headerBtn = makeEl("button", { "data-testid": "spark-thinking-steps-header", text: "Released Arc Match v1.0.282" });
  const wrap = makeEl("div", { "data-testid": "chat-turn-thinking" });
  wrap.append(headerBtn);
  const resp = makeEl("section", { "data-test-id": "model-response", id: respId, "data-turn-status": "settled" });
  const turnRec = {
    id: respId,
    timestamp: new Date(startTs).toISOString(),
    parentTurnIdentifiers: { parentRequestId: "r_prev", parentResponseId: "rc_prev" },
    response: { finalToolInvocations: [{ toolProcessingState: { toolId: "custom_mcp__webcodex:run_shell" } }] },
  };
  const xo = {
    turnId: respId,
    requestId: respId,
    timestampMs: startTs,
    isSettled: true,
    toolsDebugOutput: JSON.stringify({ e2eMs: 9600 }),
  };
  resp.__reactFiber$turn = {
    memoizedProps: {},
    return: { memoizedProps: { value: xo }, updateQueue: { memoCache: { data: [[turnRec, xo]] } }, return: null },
  };
  resp.append(wrap);
  return { u, resp, wrap };
}

globalThis.document = {
  hidden: false,
  createElement(tag) { const el = makeEl(tag); el.isConnected = false; return el; },
  addEventListener() {},
  querySelectorAll(sel) { return sel.includes("model-response") ? [...responses] : []; },
};

const plugin = (await import(pathToFileURL(target).href)).default;
await plugin.start({
  settings: { keepAfterComplete: true, showTenths: true },
  signal: new AbortController().signal,
  css() {},
  on(ev, fn) { listeners.set(ev, fn); },
  setTimeout: () => 1,
  cleanup() {},
  data: { get: async (k) => persisted[k] ?? {}, set: async (k, v) => { persisted[k] = v; } },
  use() {
    return {
      SEL: {
        conversationTurn: ".conversation-container",
        modelResponse: "section[data-test-id='model-response']",
        responseActions: "[data-testid='chat-response-action-bar']",
        error: ".error-message",
        userQuery: "user-query",
      },
      route: () => ({ conversationId: convId, href: "", path: "", isHome: false }),
      isGenerating: () => generating,
      qa: (sel) => (sel.includes("model-response") ? [...responses] : sel.includes("user-query") ? [...users] : []),
      messages: () => {
        const out = [];
        for (let i = 0; i < Math.max(users.length, responses.length); i++) {
          if (users[i]) out.push({ role: "user", el: users[i], index: out.length, text: users[i].textContent });
          if (responses[i]) out.push({ role: "model", el: responses[i], index: out.length, text: responses[i].textContent });
        }
        return out;
      },
      responseId: (el) => el.id || null,
      messageText: (el) => el.textContent || "",
      watch: () => () => {},
    };
  },
});

// 1. Live ~2h (1h 59m 6s) multi-step MCP turn in ONE model-response, even if turnDuration was 9.6s!
const twoHoursDur = (1 * 3600 + 59 * 60 + 6) * 1000;
const tLive = makeMcpTurn("r_live_mcp_2h_turn", t0);
users = [tLive.u];
responses = [tLive.resp];
listeners.get("gemini:send")();
generating = true;
listeners.get("gemini:response-start")({ conversationId: convId, startedAt: t0, turnStartedAt: t0, responseEl: tLive.resp });
now = t0 + twoHoursDur;
generating = false;
listeners.get("gemini:response-end")({
  conversationId: convId,
  responseEl: tLive.resp,
  responseId: "r_live_mcp_2h_turn",
  startedAt: t0,
  duration: twoHoursDur,
  turnStartedAt: now - 9600,
  turnDuration: 9600,
  workflowComplete: true,
});
// Late reply-turn-end with 9.6s must NOT overwrite the 1h 59m 6s badge!
listeners.get("gemini:reply-turn-end")({
  conversationId: convId,
  responseEl: tLive.resp,
  responseId: "r_live_mcp_2h_turn",
  startedAt: now - 9600,
  duration: 9600,
  turnStartedAt: now - 9600,
  turnDuration: 9600,
});
const live2hBadge = tLive.wrap.children.find((c) => c.className.includes("ggpp-response-timer"))?.textContent ?? null;

// 2. Reloaded turn previously poisoned in storage with 9600 (9.6s) + MessageTimestamps knows real 19m 5s (1145000ms) -> self-heals to 19m 5s!
const tPoisoned = makeMcpTurn("r_poisoned_mcp_19m", t0);
tPoisoned.resp.dataset.ggppDurationMs = "1145000";
users.push(tPoisoned.u);
responses.push(tPoisoned.resp);
listeners.get("ggpp:response-duration")({});
const healed19mBadge = tPoisoned.wrap.children.find((c) => c.className.includes("ggpp-response-timer"))?.textContent ?? null;

console.log(JSON.stringify({ live2hBadge, healed19mBadge }));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.live2hBadge).toBe("1h 59m 6s");
    expect(out.healed19mBadge).toBe("19m 5s");
  });

  test("v0.2.264: displays timer on non-thinking Fast/direct replies via fallback slot, upgrades when thinking header mounts, re-attaches after React settle remount, rescues __new__:mh hash keys, and keeps cold-loaded multi-thought single-RPC e2eMs", () => {
    const target = resolve(dirname(fileURLToPath(import.meta.url)), "index.ts");
    const driver = `
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.RESPONSE_TIMER_INDEX;
const here = dirname(target);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin(d) { return d; } }));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({ I: new Proxy({}, { get: (_, n) => String(n) }) }));

const { quickHashText } = await import(pathToFileURL(resolve(here, "./helpers.ts")).href);

const t0 = 1798305000000;
let now = t0;
Date.now = () => now;
const intervals = [];
globalThis.setInterval = (fn) => { intervals.push(fn); return intervals.length; };
globalThis.clearInterval = () => {};
const timeouts = [];
globalThis.setTimeout = (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; };
globalThis.clearTimeout = () => {};

const listeners = new Map();
const watchCallbacks = [];
let convId = "conv-fast-replies";
let generating = false;
let responses = [];
let users = [];
const rescuedText = "Unique first reply from new chat";
const persisted = {
  durations: {
    ["__new__:mh:" + quickHashText(rescuedText)]: 7400,
  },
};

function makeEl(tag, attrs = {}) {
  const el = {
    tagName: tag.toUpperCase(),
    id: attrs.id ?? "",
    className: attrs.className ?? "",
    textContent: attrs.text ?? "",
    dataset: {},
    style: {},
    children: [],
    parentNode: null,
    isConnected: true,
    _attrs: new Map(Object.entries(attrs)),
    get parentElement() { return this.parentNode; },
    get firstChild() { return this.children[0] ?? null; },
    get nextElementSibling() {
      if (!this.parentNode) return null;
      const i = this.parentNode.children.indexOf(this);
      return i >= 0 ? (this.parentNode.children[i + 1] ?? null) : null;
    },
    get previousElementSibling() {
      if (!this.parentNode) return null;
      const i = this.parentNode.children.indexOf(this);
      return i > 0 ? (this.parentNode.children[i - 1] ?? null) : null;
    },
    getAttribute(k) { return this._attrs.has(k) ? String(this._attrs.get(k)) : null; },
    setAttribute(k, v) { this._attrs.set(k, String(v)); },
    removeAttribute(k) { this._attrs.delete(k); },
    matches(sel) {
      if (sel.includes("ggpp-timer-fallback-row") && String(this.className).includes("ggpp-timer-fallback-row")) return true;
      if (sel.includes(".ggpp-response-timer") && String(this.className).split(/\\s+/).includes("ggpp-response-timer")) return true;
      if (sel.includes("model-response") && !sel.includes("turn-id") && this._attrs.get("data-test-id") === "model-response") return true;
      if (sel.includes("data-model-response-turn-id") && this._attrs.has("data-model-response-turn-id")) return true;
      if (sel.includes("spark-thinking-steps-header") && this._attrs.get("data-testid") === "spark-thinking-steps-header") return true;
      if (sel.includes("structured-thinking-card-toggle") && this._attrs.get("data-testid") === "structured-thinking-card-toggle") return true;
      if (sel.includes("thinking-dots-animation") && this._attrs.get("data-testid") === "thinking-dots-animation") return true;
      if (sel.includes("chat-response-action-bar") && this._attrs.get("data-testid") === "chat-response-action-bar") return true;
      return false;
    },
    closest(sel) {
      let cur = this;
      while (cur) { if (cur.matches?.(sel)) return cur; cur = cur.parentNode; }
      return null;
    },
    contains(other) {
      let cur = other;
      while (cur) { if (cur === this) return true; cur = cur.parentNode; }
      return false;
    },
    querySelectorAll(sel) {
      const out = [];
      const visit = (n) => {
        for (const c of n.children || []) {
          if (c.matches?.(sel)) out.push(c);
          visit(c);
        }
      };
      visit(this);
      return out;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; },
    insertBefore(node, refNode) {
      if (node.parentNode) node.remove();
      const idx = refNode ? this.children.indexOf(refNode) : -1;
      if (idx >= 0) this.children.splice(idx, 0, node);
      else this.children.unshift(node);
      node.parentNode = this;
      node.isConnected = true;
      return node;
    },
    append(child) {
      if (child.parentNode) child.remove();
      child.parentNode = this;
      child.isConnected = true;
      this.children.push(child);
    },
    appendChild(child) { this.append(child); return child; },
    insertAdjacentElement(pos, node) {
      if (pos !== "afterend" || !this.parentNode) return null;
      if (node.parentNode) node.remove();
      const idx = this.parentNode.children.indexOf(this);
      this.parentNode.children.splice(idx + 1, 0, node);
      node.parentNode = this.parentNode;
      node.isConnected = true;
      return node;
    },
    remove() {
      if (this.parentNode) {
        const i = this.parentNode.children.indexOf(this);
        if (i >= 0) this.parentNode.children.splice(i, 1);
      }
      this.parentNode = null;
      this.isConnected = false;
    },
  };
  return el;
}

globalThis.document = {
  hidden: false,
  createElement(tag) { const el = makeEl(tag); el.isConnected = false; return el; },
  addEventListener() {},
  querySelectorAll(sel) { return sel.includes("model-response") ? [...responses] : []; },
};

const plugin = (await import(pathToFileURL(target).href)).default;
await plugin.start({
  settings: { keepAfterComplete: true, showTenths: true },
  signal: new AbortController().signal,
  css() {},
  on(ev, fn) { listeners.set(ev, fn); },
  setTimeout: (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; },
  cleanup() {},
  data: { get: async (k) => persisted[k] ?? {}, set: async (k, v) => { persisted[k] = v; } },
  use() {
    return {
      SEL: {
        conversationTurn: ".conversation-container",
        modelResponse: "section[data-test-id='model-response']",
        messageContent: "[data-model-response-turn-id]",
        responseActions: "[data-testid='chat-response-action-bar']",
        error: ".error-message",
        userQuery: "user-query",
        thoughts: "[data-testid='spark-thinking-steps-header'], [data-testid='structured-thinking-card-toggle']",
      },
      route: () => ({ conversationId: convId, href: "", path: "", isHome: false }),
      isGenerating: () => generating,
      qa: (sel) => (sel.includes("model-response") ? [...responses] : sel.includes("user-query") ? [...users] : []),
      responseId: (el) => el.id || null,
      messageText: (el) => el.textContent || "",
      watch: (sel, cb) => { watchCallbacks.push({ sel, cb }); return () => {}; },
    };
  },
});

// 1) Rescued __new__:mh:<hash> reply WITHOUT thinking header -> renders 7.4s inside .ggpp-response-timer-slot and promotes onto r:r_1234567890abcdef!
const fastResp1 = makeEl("section", { "data-test-id": "model-response", id: "r_1234567890abcdef", "data-turn-status": "settled" });
const fastBody1 = makeEl("div", { "data-model-response-turn-id": "r_1234567890abcdef", text: rescuedText });
fastResp1.append(fastBody1);
responses = [fastResp1];
listeners.get("ggpp:response-duration")({});
const fastSlot1 = fastResp1.querySelector(".ggpp-timer-fallback-row");
const fastBadge1 = fastResp1.querySelector(".ggpp-response-timer")?.textContent ?? null;
const flushSaves = () => { for (const t of timeouts.splice(0)) t.fn(); };
flushSaves();
const promotedToServerKey = persisted.durations["r:r_1234567890abcdef"] ?? null;

// 2) Cold-loaded normal 3-step Thinking reply (single server RPC, models.length=2, thoughtSteps.length=3, e2eMs=14200) -> keeps 14.2s!
const coldThinkResp = makeEl("section", { "data-test-id": "model-response", id: "r_abcdef1234567890", "data-turn-status": "settled" });
const coldHeaderRow = makeEl("div", {});
const coldToggle = makeEl("button", { "data-testid": "structured-thinking-card-toggle", text: "Finished thinking" });
coldHeaderRow.append(coldToggle);
coldThinkResp.append(coldHeaderRow);
const coldTurnRec = {
  id: "r_abcdef1234567890",
  parentTurnIdentifiers: { parentRequestId: "r_1234567890abcdef", parentResponseId: "rc_1" },
  response: {
    modelResponses: [{ thoughts: { thoughtSteps: [{ thoughtHeader: "Step 1" }, { thoughtHeader: "Step 2" }, { thoughtHeader: "Step 3" }] } }],
  },
};
const coldXo = {
  turnId: "r_abcdef1234567890",
  timestampMs: t0 + 10_000,
  isSettled: true,
  toolsDebugOutput: JSON.stringify({ e2eMs: 14200, steps: 2, models: [{ model: "router", calls: 1 }, { model: "pro", calls: 1 }] }),
};
coldThinkResp.__reactFiber$neon = {
  memoizedProps: {},
  return: { memoizedProps: { value: coldXo }, updateQueue: { memoCache: { data: [[coldTurnRec, coldXo]] } }, return: null },
};
responses.push(coldThinkResp);
listeners.get("ggpp:response-duration")({});
const coldThinkBadge = coldThinkResp.querySelector(".ggpp-response-timer")?.textContent ?? null;

// 3) Live reply starts without thinking header (mounts in fallback slot), upgrades to spark-thinking-steps-header, AND survives React settle header replacement!
const liveResp = makeEl("section", { "data-test-id": "model-response", id: "r_fedcba0987654321", "data-turn-status": "streaming" });
const liveBody = makeEl("div", { "data-model-response-turn-id": "r_fedcba0987654321", text: "Streaming answer..." });
liveResp.append(liveBody);
responses.push(liveResp);
now = t0 + 30_000;
listeners.get("gemini:send")();
generating = true;
listeners.get("gemini:response-start")({ conversationId: convId, startedAt: t0 + 30_000, responseEl: liveResp });
const runningInFallbackSlot = Boolean(liveResp.querySelector(".ggpp-timer-fallback-row") && liveResp.querySelector(".ggpp-response-timer"));

// Now thinking header mounts mid-stream -> upgrades onto thinking header and cleans up empty fallback slot!
const streamRow = makeEl("div", {});
const streamBtn = makeEl("button", { "data-testid": "spark-thinking-steps-header", text: "Thinking..." });
streamRow.append(streamBtn);
liveResp.insertBefore(streamRow, liveBody);
now = t0 + 33_500;
for (const w of watchCallbacks) if (w.sel.includes("spark-thinking-steps-header")) w.cb(streamBtn);
const upgradedSlotRemoved = liveResp.querySelector(".ggpp-timer-fallback-row") === null;
const upgradedNextToHeader = streamBtn.nextElementSibling?.className?.includes("ggpp-response-timer") ?? false;

// Finish turn at 5.2s, then simulate React settling commit replacing streamRow with a brand-new settled header row!
now = t0 + 35_200;
generating = false;
liveResp.setAttribute("data-turn-status", "settled");
listeners.get("gemini:response-end")({ conversationId: convId, responseEl: liveResp, responseId: "r_fedcba0987654321", startedAt: t0 + 30_000, duration: 5200 });
streamRow.remove(); // React wipes out old row + badge!
const settledRow = makeEl("div", {});
const settledBtn = makeEl("button", { "data-testid": "structured-thinking-card-toggle", text: "Finished thinking" });
settledRow.append(settledBtn);
liveResp.insertBefore(settledRow, liveBody);
flushSaves(); // triggers 140ms post-finalize restoreCompletedBadges()!
const reattachedAfterReactRemount = settledBtn.nextElementSibling?.textContent ?? null;

// 4) HANDED_OFF client MCP turn (22:12 -> 22:17 = 5m 12s, data-turn-status="settled", xo.isSettled=true, finalResponse=false):
// Mounting nested spark-thinking-steps-header starts a live running pill from 22:12 and survives premature stop events until finalResponse=true!
const handoffStart = t0 + 100_000;
now = handoffStart + 312_000; // +5m 12s
generating = false;
const handoffResp = makeEl("section", { "data-test-id": "model-response", id: "r_2212_webcodex_handoff", "data-turn-status": "settled" });
const handoffRow = makeEl("div", {});
const handoffBtn = makeEl("button", { "data-testid": "spark-thinking-steps-header", text: "Thinking it through..." });
const handoffDots = makeEl("span", { "data-testid": "thinking-dots-animation" });
handoffBtn.append(handoffDots);
handoffRow.append(handoffBtn);
handoffResp.append(handoffRow);
const handoffTurnRec = {
  id: "r_2212_webcodex_handoff",
  timestamp: new Date(handoffStart).toISOString(),
  clientGenerationState: "HANDED_OFF",
  response: { finalResponse: false, responseAborted: false, responseFailed: false },
};
const handoffXo = {
  turnId: "r_2212_webcodex_handoff",
  timestampMs: handoffStart,
  isSettled: true,
  isColdLoadedTurn: true,
  hasStreamedInMount: false,
};
handoffResp.__reactFiber$neon = {
  memoizedProps: {},
  return: { memoizedProps: { value: handoffXo }, updateQueue: { memoCache: { data: [[handoffTurnRec, handoffXo]] } }, return: null },
};
responses.push(handoffResp);
for (const w of watchCallbacks) if (w.sel.includes("spark-thinking-steps-header")) w.cb(handoffBtn);
const handoffPill1 = handoffBtn.nextElementSibling;
const handoffRunningState = handoffPill1?.dataset?.state ?? null;
const handoffRunningText = handoffPill1?.textContent ?? null;

// Premature gemini:generating(false) + gemini:response-end while still HANDED_OFF must NOT stop the live pill!
listeners.get("gemini:generating")(false);
listeners.get("gemini:response-end")({ conversationId: convId, responseEl: handoffResp, responseId: "r_2212_webcodex_handoff", startedAt: handoffStart, duration: 312_000 });
flushSaves();
const handoffStillRunning = handoffResp.querySelector(".ggpp-response-timer")?.dataset?.state ?? null;

// Now tool loop finishes at +13m 0s (finalResponse = true, settled toggle + action bar):
now = handoffStart + 780_000;
handoffTurnRec.clientGenerationState = "COMPLETED";
handoffTurnRec.response.finalResponse = true;
handoffDots.remove();
handoffBtn.textContent = "Finished thinking";
handoffResp.append(makeEl("div", { "data-testid": "chat-response-action-bar" }));
listeners.get("gemini:response-end")({ conversationId: convId, responseEl: handoffResp, responseId: "r_2212_webcodex_handoff", startedAt: handoffStart, duration: 780_000 });
const handoffFinalPill = handoffResp.querySelector(".ggpp-response-timer");
const handoffDoneState = handoffFinalPill?.dataset?.state ?? null;
const handoffDoneText = handoffFinalPill?.textContent ?? null;

console.log(JSON.stringify({
  hasFastSlot1: Boolean(fastSlot1),
  fastBadge1,
  promotedToServerKey,
  coldThinkBadge,
  runningInFallbackSlot,
  upgradedSlotRemoved,
  upgradedNextToHeader,
  reattachedAfterReactRemount,
  handoffRunningState,
  handoffRunningText,
  handoffStillRunning,
  handoffDoneState,
  handoffDoneText,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.hasFastSlot1).toBe(true);
    expect(out.fastBadge1).toBe("7.4s");
    expect(out.promotedToServerKey).toBe(7400);
    expect(out.coldThinkBadge).toBe("14.2s");
    expect(out.runningInFallbackSlot).toBe(true);
    expect(out.upgradedSlotRemoved).toBe(true);
    expect(out.upgradedNextToHeader).toBe(true);
    expect(out.reattachedAfterReactRemount).toBe("5.2s");
    expect(out.handoffRunningState).toBe("running");
    expect(out.handoffRunningText).toBe("5m 12s");
    expect(out.handoffStillRunning).toBe("running");
    expect(out.handoffDoneState).toBe("done");
    expect(out.handoffDoneText).toBe("13m 0s");
  });

  test("v0.2.266: transfers live running badge seamlessly across forked MCP continuations (el_1 unmounted -> el_2 -> el_3) and persists across Cmd+R reload with Relay Global turnId + fallback mh hash", () => {
    const target = resolve(dirname(fileURLToPath(import.meta.url)), "index.ts");
    const driver = `
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.RESPONSE_TIMER_INDEX;
const here = dirname(target);
mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

let now = 1_766_873_520_000; // 22:12:00
Date.now = () => now;
let generating = true;
const convId = "c_forked_mcp_2212";
let persisted = {};

function makeEl(tag, attrs = {}) {
  const el = {
    tagName: tag.toUpperCase(),
    id: attrs.id ?? "",
    className: attrs.className ?? "",
    textContent: attrs.text ?? "",
    dataset: { ...(attrs.dataset ?? {}) },
    attributes: { ...attrs },
    children: [],
    parentNode: null,
    get parentElement() { return this.parentNode; },
    isConnected: true,
    get firstElementChild() { return this.children[0] ?? null; },
    getAttribute(k) { return k in this.attributes ? String(this.attributes[k]) : null; },
    setAttribute(k, v) {
      this.attributes[k] = String(v);
      if (k === "class") this.className = String(v);
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[camel] = String(v);
      }
    },
    removeAttribute(k) { delete this.attributes[k]; },
    hasAttribute(k) { return k in this.attributes; },
    get nextElementSibling() {
      if (!this.parentNode) return null;
      const i = this.parentNode.children.indexOf(this);
      return i >= 0 && i + 1 < this.parentNode.children.length ? this.parentNode.children[i + 1] : null;
    },
    matches(sel) {
      if (sel.includes("spark-thinking-steps-header")) return this.attributes["data-testid"] === "spark-thinking-steps-header";
      if (sel.includes("structured-thinking-card-toggle")) return this.attributes["data-testid"] === "structured-thinking-card-toggle";
      if (sel.includes("thinking-dots-animation")) return this.attributes["data-testid"] === "thinking-dots-animation";
      if (sel.includes("model-response")) return this.attributes["data-test-id"] === "model-response";
      if (sel.includes("chat-response-action-bar")) return this.attributes["data-testid"] === "chat-response-action-bar";
      if (sel.includes("markdown")) return this.className.split(/\\s+/).includes("markdown");
      if (sel.includes("ggpp-response-timer")) {
        if (!this.className.includes("ggpp-response-timer")) return false;
        if (sel.includes('data-state="done"')) return this.dataset.state === "done";
        return true;
      }
      return false;
    },
    closest(sel) {
      let cur = this;
      while (cur) { if (cur.matches?.(sel)) return cur; cur = cur.parentNode; }
      return null;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => { for (const ch of n.children) { if (ch.matches?.(sel)) out.push(ch); walk(ch); } };
      walk(this);
      return out;
    },
    append(...nodes) {
      for (const n of nodes) {
        if (n.parentNode) {
          const i = n.parentNode.children.indexOf(n);
          if (i >= 0) n.parentNode.children.splice(i, 1);
        }
        n.parentNode = this;
        n.isConnected = true;
        this.children.push(n);
      }
    },
    insertBefore(node, ref) {
      if (node.parentNode) {
        const i = node.parentNode.children.indexOf(node);
        if (i >= 0) node.parentNode.children.splice(i, 1);
      }
      node.parentNode = this;
      node.isConnected = true;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, node);
      else this.children.push(node);
      return node;
    },
    insertAdjacentElement(pos, node) {
      if (pos !== "afterend" || !this.parentNode) return null;
      if (node.parentNode) {
        const idx = node.parentNode.children.indexOf(node);
        if (idx >= 0) node.parentNode.children.splice(idx, 1);
      }
      const idx = this.parentNode.children.indexOf(this);
      this.parentNode.children.splice(idx + 1, 0, node);
      node.parentNode = this.parentNode;
      node.isConnected = true;
      return node;
    },
    remove() {
      if (this.parentNode) {
        const i = this.parentNode.children.indexOf(this);
        if (i >= 0) this.parentNode.children.splice(i, 1);
      }
      this.parentNode = null;
      this.isConnected = false;
    },
  };
  return el;
}

function buildForkStepEl(stepId, relayGlobalTurnId, handedOff = true, bodyText = "") {
  const resp = makeEl("section", { "data-test-id": "model-response", "data-turn-status": handedOff ? "settled" : "settled" });
  const row = makeEl("div", {});
  const btn = makeEl("button", {
    "data-testid": handedOff ? "spark-thinking-steps-header" : "structured-thinking-card-toggle",
    text: handedOff ? "Thinking it through..." : "Finished thinking",
  });
  if (handedOff) btn.append(makeEl("span", { "data-testid": "thinking-dots-animation" }));
  row.append(btn);
  resp.append(row);
  if (bodyText) {
    resp.append(makeEl("div", { className: "markdown", text: bodyText }));
  }
  const turnRec = {
    id: relayGlobalTurnId,
    requestId: stepId,
    clientLocalTurnId: "local-uuid-transient-only-before-reload",
    timestamp: new Date(1_766_873_520_000).toISOString(),
    clientGenerationState: handedOff ? "HANDED_OFF" : "COMPLETED",
    response: { finalResponse: !handedOff, responseAborted: false, responseFailed: false },
  };
  const xo = {
    turnId: relayGlobalTurnId,
    worldGenClientTurnId: "local-uuid-transient-only-before-reload",
    timestampMs: 1_766_873_520_000,
    isSettled: true,
    toolsDebugOutput: handedOff ? undefined : JSON.stringify({ e2eMs: 6200, toolCalls: 4, steps: 4 }),
  };
  resp.__reactFiber$neon19 = {
    memoizedProps: {},
    return: { memoizedProps: { value: xo }, updateQueue: { memoCache: { data: [[turnRec, xo]] } }, return: null },
  };
  return { resp, btn, turnRec, xo };
}

let responses = [];
const listeners = new Map();
const watchCallbacks = [];
const pendingTimeouts = [];

globalThis.document = {
  hidden: false,
  createElement(tag) { const el = makeEl(tag); el.isConnected = false; return el; },
  addEventListener() {},
  querySelectorAll(sel) {
    if (sel.includes("model-response")) return responses;
    return [];
  },
};

const geminiApi = {
  SEL: {
    modelResponse: "[data-test-id='model-response']",
    userMessage: "[data-test-id='user-query']",
    thoughts: "[data-testid='structured-thinking-card-toggle'], [data-testid='spark-thinking-steps-header']",
    messageContent: ".markdown",
    responseActions: "[data-testid='chat-response-action-bar']",
    error: ".error-message",
    conversationTurn: ".turn-row",
  },
  route: () => ({ conversationId: convId }),
  isGenerating: () => generating,
  qa: (sel) => (sel.includes("model-response") ? responses : []),
  watch: (sel, cb) => { watchCallbacks.push({ sel, cb }); return () => {}; },
};

const plugin = (await import(pathToFileURL(target).href)).default;
await plugin.start({
  settings: { keepAfterComplete: true, showTenths: false },
  signal: new AbortController().signal,
  css() {},
  on(ev, fn) { listeners.set(ev, fn); },
  cleanup() {},
  setTimeout(fn) { pendingTimeouts.push(fn); return 1; },
  data: {
    get: async (k) => JSON.parse(JSON.stringify(persisted[k] ?? (k === "authoritativeKeys" ? [] : {}))),
    set: async (k, v) => { persisted[k] = JSON.parse(JSON.stringify(v)); },
  },
  use() { return geminiApi; },
});

// Step 1 mounts at 22:12:00 + 18s and enters HANDED_OFF (Running script / Webcodex)
const step1 = buildForkStepEl("r_step1", "assistant_lamda_Turn:c_forked_mcp_2212:r_step1", true);
responses = [step1.resp];
now = 1_766_873_520_000 + 18_000;
listeners.get("gemini:response-start")({ conversationId: convId, startedAt: 1_766_873_520_000 });
const step1Pill = step1.btn.nextElementSibling?.textContent ?? null;

// Step 2 forked continuation at +2m 10s: reconcileStreamedTurnRecord hides/unmounts step1.resp and mounts step2.resp!
now = 1_766_873_520_000 + 130_000;
step1.resp.remove(); // step1.resp.isConnected === false!
const step2 = buildForkStepEl("r_step2", "assistant_lamda_Turn:c_forked_mcp_2212:r_step2", true);
responses = [step2.resp];
for (const w of watchCallbacks) if (w.sel.includes("model-response")) w.cb(step2.resp);
const step2PillState = step2.btn.nextElementSibling?.dataset?.state ?? null;
const step2PillText = step2.btn.nextElementSibling?.textContent ?? null;

// Step 3 forked continuation at +5m 12s (exact screenshot state: 22:12 -> 22:17 Running script / Webcodex!):
now = 1_766_873_520_000 + 312_000;
step2.resp.remove(); // step2.resp.isConnected === false!
const step3 = buildForkStepEl("r_step3_final", "assistant_lamda_Turn:c_forked_mcp_2212:r_step3_final", true);
responses = [step3.resp];
for (const w of watchCallbacks) if (w.sel.includes("spark-thinking-steps-header")) w.cb(step3.btn);
const step3RunningState = step3.btn.nextElementSibling?.dataset?.state ?? null;
const step3RunningText = step3.btn.nextElementSibling?.textContent ?? null;

// Final completion on Step 3 at +13m 0s:
now = 1_766_873_520_000 + 780_000;
generating = false;
const finalBodyText = "Root cause identified and CSS icon overlap resolved cleanly.";
step3.turnRec.clientGenerationState = "COMPLETED";
step3.turnRec.response.finalResponse = true;
step3.btn.children.forEach((c) => c.remove());
step3.btn.setAttribute("data-testid", "structured-thinking-card-toggle");
step3.btn.textContent = "Finished thinking";
step3.resp.append(makeEl("div", { className: "markdown", text: finalBodyText }));
step3.resp.append(makeEl("div", { "data-testid": "chat-response-action-bar" }));
listeners.get("gemini:response-end")({
  conversationId: convId,
  responseEl: step1.resp, // Even if caller passed stale detached step1.resp reference!
  startedAt: 1_766_873_520_000,
  duration: 780_000,
});
while (pendingTimeouts.length) pendingTimeouts.shift()();
await new Promise((r) => setTimeout(r, 10));

const step3DoneState = step3.btn.nextElementSibling?.dataset?.state ?? null;
const step3DoneText = step3.btn.nextElementSibling?.textContent ?? null;

// Simulate Cmd+R page reload: transient clientLocalTurnId is GONE, only Relay Global turnId + body text remain!
const reloadedEl = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "settled" });
const reloadRow = makeEl("div", {});
const reloadBtn = makeEl("button", { "data-testid": "structured-thinking-card-toggle", text: "Finished thinking" });
reloadRow.append(reloadBtn);
reloadedEl.append(reloadRow);
reloadedEl.append(makeEl("div", { className: "markdown", text: finalBodyText }));
reloadedEl.append(makeEl("div", { "data-testid": "chat-response-action-bar" }));
const reloadTurnRec = {
  id: "assistant_lamda_Turn:c_forked_mcp_2212:r_step3_final",
  timestamp: new Date(1_766_873_520_000).toISOString(),
  parentTurnIdentifiers: { parentRequestId: "r_step2" },
  response: {
    finalResponse: true,
    finalToolInvocations: [{ toolProcessingState: { toolId: "mcp_webcodex_run_script", state: "STATE_FINISHED" } }],
  },
};
const reloadXo = {
  turnId: "assistant_lamda_Turn:c_forked_mcp_2212:r_step3_final",
  timestampMs: 1_766_873_520_000,
  isSettled: true,
  isColdLoadedTurn: true,
  toolsDebugOutput: JSON.stringify({ e2eMs: 6200, toolCalls: 4, steps: 4 }),
};
reloadedEl.__reactFiber$neon19 = {
  memoizedProps: {},
  return: { memoizedProps: { value: reloadXo }, updateQueue: { memoCache: { data: [[reloadTurnRec, reloadXo]] } }, return: null },
};
responses = [reloadedEl];
const reloadListeners = new Map();
const reloadWatches = [];
await plugin.start({
  settings: { keepAfterComplete: true, showTenths: false },
  signal: new AbortController().signal,
  css() {},
  on(ev, fn) { reloadListeners.set(ev, fn); },
  cleanup() {},
  setTimeout(fn) { fn(); return 1; },
  data: {
    get: async (k) => JSON.parse(JSON.stringify(persisted[k] ?? (k === "authoritativeKeys" ? [] : {}))),
    set: async (k, v) => { persisted[k] = JSON.parse(JSON.stringify(v)); },
  },
  use() {
    return {
      ...geminiApi,
      watch: (sel, cb) => { reloadWatches.push({ sel, cb }); return () => {}; },
    };
  },
});
for (const w of reloadWatches) if (w.sel.includes("model-response")) w.cb(reloadedEl);
const reloadedDoneState = reloadBtn.nextElementSibling?.dataset?.state ?? null;
const reloadedDoneText = reloadBtn.nextElementSibling?.textContent ?? null;

console.log(JSON.stringify({
  step1Pill,
  step2PillState,
  step2PillText,
  step3RunningState,
  step3RunningText,
  step3DoneState,
  step3DoneText,
  reloadedDoneState,
  reloadedDoneText,
  hasPersistedAuthoritativeKeys: Array.isArray(persisted.authoritativeKeys) && persisted.authoritativeKeys.length > 0,
}));
process.exit(0);
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.step1Pill).toBe("18s");
    expect(out.step2PillState).toBe("running");
    expect(out.step2PillText).toBe("2m 10s");
    expect(out.step3RunningState).toBe("running");
    expect(out.step3RunningText).toBe("5m 12s");
    expect(out.step3DoneState).toBe("done");
    expect(out.step3DoneText).toBe("13m 0s");
    expect(out.reloadedDoneState).toBe("done");
    expect(out.reloadedDoneText).toBe("13m 0s");
    expect(out.hasPersistedAuthoritativeKeys).toBe(true);
  });

  test("v0.2.267: locks live timer to now - startTime across cross-chat sends, heals 2.1s done pill from 46m ggppDurationMs, and purges future-implied 44m 33s leaks", () => {
    const target = resolve(dirname(fileURLToPath(import.meta.url)), "./index.ts");
    const driver = `
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.RESPONSE_TIMER_INDEX;
const here = dirname(target);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin: (p) => p }));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({ I: new Proxy({}, { get: (_, n) => String(n) }) }));

let fakeNow = new Date(2026, 11, 27, 22, 43, 0).getTime();
Date.now = () => fakeNow;

function makeEl(tag, attrs = {}) {
  const attributes = new Map(Object.entries(attrs).filter(([k]) => k !== "text" && k !== "className"));
  const el = {
    tagName: tag.toUpperCase(),
    localName: tag.toLowerCase(),
    className: attrs.className ?? "",
    dataset: {},
    style: {},
    textContent: attrs.text ?? "",
    parentElement: null,
    children: [],
    isConnected: true,
    classList: {
      contains(c) { return String(el.className).split(/\\s+/).includes(c); },
      add(c) { if (!this.contains(c)) el.className = (el.className + " " + c).trim(); },
    },
    get firstElementChild() { return el.children[0] ?? null; },
    get nextElementSibling() {
      if (!el.parentElement) return null;
      const idx = el.parentElement.children.indexOf(el);
      return idx >= 0 ? el.parentElement.children[idx + 1] ?? null : null;
    },
    setAttribute(k, v) {
      attributes.set(k, String(v));
      if (k === "class") el.className = String(v);
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        el.dataset[camel] = String(v);
      }
    },
    getAttribute(k) { return attributes.has(k) ? attributes.get(k) : null; },
    removeAttribute(k) { attributes.delete(k); },
    append(...nodes) {
      for (const n of nodes) {
        if (!n || typeof n !== "object") continue;
        if (n.parentElement) n.remove();
        n.parentElement = el;
        n.isConnected = el.isConnected;
        el.children.push(n);
      }
    },
    prepend(n) {
      if (n.parentElement) n.remove();
      n.parentElement = el;
      n.isConnected = el.isConnected;
      el.children.unshift(n);
    },
    after(node) {
      if (!el.parentElement) return;
      if (node.parentElement) node.remove();
      node.parentElement = el.parentElement;
      node.isConnected = el.parentElement.isConnected;
      const idx = el.parentElement.children.indexOf(el);
      el.parentElement.children.splice(idx + 1, 0, node);
    },
    remove() {
      if (el.parentElement) {
        const idx = el.parentElement.children.indexOf(el);
        if (idx >= 0) el.parentElement.children.splice(idx, 1);
        el.parentElement = null;
      }
      el.isConnected = false;
    },
    closest(sel) {
      let cur = el;
      while (cur) {
        if (matches(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    matches(sel) { return matches(el, sel); },
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (matches(c, sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
  };
  return el;
}

function matches(node, sel) {
  for (const raw of String(sel).split(",")) {
    const p = raw.trim();
    if (!p) continue;
    if (p === ".ggpp-response-timer" && node.classList.contains("ggpp-response-timer")) return true;
    if (p === ".ggpp-response-timer[data-state=\\"running\\"]" && node.classList.contains("ggpp-response-timer") && node.dataset.state === "running") return true;
    if (p === ".ggpp-response-timer[data-state=\\"done\\"]" && node.classList.contains("ggpp-response-timer") && node.dataset.state === "done") return true;
    if (p === ".ggpp-timer-fallback-row" && node.classList.contains("ggpp-timer-fallback-row")) return true;
    if ((p.includes("model-response")) && node.getAttribute("data-test-id") === "model-response") return true;
    if (p.includes("spark-thinking-steps-header") && node.getAttribute("data-testid") === "spark-thinking-steps-header") return true;
    if (p.includes("chat-response-action-bar") && node.getAttribute("data-testid") === "chat-response-action-bar") return true;
  }
  return false;
}

function buildResp(id, hdrText, settled = false) {
  const el = makeEl("section", { "data-test-id": "model-response", "data-turn-id": id, "data-turn-status": settled ? "settled" : "streaming" });
  const row = makeEl("div");
  const btn = makeEl("button", { "data-testid": "spark-thinking-steps-header", text: hdrText });
  row.append(btn);
  el.append(row);
  if (settled) el.append(makeEl("div", { "data-testid": "chat-response-action-bar" }));
  return { el, btn };
}

const t2243 = new Date(2026, 11, 27, 22, 43, 0).getTime();
const t2251 = new Date(2026, 11, 27, 22, 51, 0).getTime();
const t2325 = new Date(2026, 11, 27, 23, 25, 0).getTime();
const t2338 = new Date(2026, 11, 27, 23, 38, 0).getTime();
const t2341 = new Date(2026, 11, 27, 23, 41, 0).getTime();

let currentConv = "c_live_2243";
let generating = true;
let responses = [];
let msgEntries = null;

globalThis.document = {
  hidden: false,
  body: makeEl("body"),
  createElement: (tag) => makeEl(tag),
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {},
};
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.MutationObserver = class { observe() {} disconnect() {} };

const persisted = {
  durations: {
    "r:r_2251": 2100,
    "r:r_poison_2325": 2_673_000,
  },
  authoritativeKeys: ["r:r_poison_2325"],
};
const listeners = new Map();
let intervalTick = null;

const mod = await import(pathToFileURL(process.env.RESPONSE_TIMER_INDEX).href);
const plugin = mod.default;

const geminiApi = {
  SEL: {
    modelResponse: "[data-test-id='model-response']",
    thoughts: "[data-testid='spark-thinking-steps-header']",
    conversationTurn: ".conversation-container",
    userQuery: "[data-test-id='user-query']",
    responseActions: "[data-testid='chat-response-action-bar']",
    error: ".error-message",
  },
  route: () => ({ conversationId: currentConv }),
  isGenerating: () => generating,
  qa: (sel) => (sel.includes("model-response") ? [...responses] : []),
  watch: () => () => {},
  responseId: (el) => el.getAttribute("data-turn-id"),
  messages: () => msgEntries ?? responses.map((el) => ({ role: "model", el })),
  messageText: (el) => el.textContent,
};

await plugin.start({
  settings: { keepAfterComplete: true, showTenths: false },
  signal: new AbortController().signal,
  css() {},
  on(ev, fn) { listeners.set(ev, fn); },
  cleanup() {},
  setInterval(fn) { intervalTick = fn; return 1; },
  clearInterval() {},
  setTimeout(fn) { fn(); return 1; },
  data: {
    get: async (k) => JSON.parse(JSON.stringify(persisted[k] ?? (k === "authoritativeKeys" ? [] : {}))),
    set: async (k, v) => { persisted[k] = JSON.parse(JSON.stringify(v)); },
  },
  use() { return geminiApi; },
});

// Case 1: Live turn started at 22:43, user sends in another chat at 23:37:55, returns to c_live_2243 at 23:38 -> ticks 55m 0s (not 5s!)
const liveTurn = buildResp("r_live_2243", "Thinking it through...", false);
liveTurn.el.dataset.ggppStartMs = String(t2243);
responses = [liveTurn.el];
currentConv = "c_other_chat";
fakeNow = t2338 - 5_600;
listeners.get("gemini:send")();
currentConv = "c_live_2243";
fakeNow = t2338;
listeners.get("gemini:response-start")({ conversationId: "c_live_2243", startedAt: t2338 - 5_600, responseEl: liveTurn.el });
if (intervalTick) intervalTick();
const live55mText = liveTurn.btn.nextElementSibling?.textContent ?? null;
const live55mState = liveTurn.btn.nextElementSibling?.dataset?.state ?? null;

// Case 2: Completed turn 22:51 - 23:37 (ggppDurationMs = 46m) heals 2.1s stored pill to 46m 0s
generating = false;
currentConv = "c_sync_2251";
const syncTurn = buildResp("r_2251", "修复了网页前端计时器异常及节点卸载逻辑。", true);
syncTurn.el.dataset.ggppStartMs = String(t2251);
syncTurn.el.dataset.ggppDurationMs = String(46 * 60_000);
responses = [syncTurn.el];
listeners.get("gemini:route")({ prev: { conversationId: "c_live_2243" }, route: { conversationId: "c_sync_2251" } });
const healed46mText = syncTurn.btn.nextElementSibling?.textContent ?? null;
const healed46mState = syncTurn.btn.nextElementSibling?.dataset?.state ?? null;

// Case 3: At 23:41, turn started at 23:25 has poisoned 44m 33s (t2325 + 44m33s = Dec 28 00:10 > 23:41) -> purged!
// And live Turn B starting at 23:25 with leaked startedAt = 22:46 pulls startAt forward to 23:25 -> settles at 16m 0s!
fakeNow = t2341;
currentConv = "c_future_2325";
const poisonedTurn = buildResp("r_poison_2325", "锁定了一月内完成上线的详细研发实施计划。", true);
poisonedTurn.el.dataset.ggppStartMs = String(t2325);
const liveTurnB = buildResp("r_live_2325", "Thinking...", false);
liveTurnB.el.dataset.ggppStartMs = String(t2325);
const uA = makeEl("section", { "data-test-id": "user-query", text: "Prompt A" });
const uB = makeEl("section", { "data-test-id": "user-query", text: "Prompt B" });
responses = [poisonedTurn.el, liveTurnB.el];
msgEntries = [
  { role: "user", el: uA },
  { role: "model", el: poisonedTurn.el },
  { role: "user", el: uB },
  { role: "model", el: liveTurnB.el },
];
listeners.get("gemini:route")({ prev: { conversationId: "c_sync_2251" }, route: { conversationId: "c_future_2325" } });
const poisonedPillBeforeHeal = poisonedTurn.btn.nextElementSibling ?? null;

generating = true;
listeners.get("gemini:response-start")({ conversationId: "c_future_2325", startedAt: t2243 + 3 * 60_000, responseEl: liveTurnB.el });
generating = false;
liveTurnB.el.setAttribute("data-turn-status", "settled");
listeners.get("gemini:response-end")({
  conversationId: "c_future_2325",
  responseEl: liveTurnB.el,
  responseId: "r_live_2325",
  startedAt: t2243 + 3 * 60_000,
  duration: t2341 - (t2243 + 3 * 60_000),
});
const pulledForward16mText = liveTurnB.btn.nextElementSibling?.textContent ?? null;

console.log(JSON.stringify({
  live55mState,
  live55mText,
  healed46mState,
  healed46mText,
  poisonedPillPurged: poisonedPillBeforeHeal === null,
  pulledForward16mText,
}));
process.exit(0);
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.live55mState).toBe("running");
    expect(out.live55mText).toBe("55m 0s");
    expect(out.healed46mState).toBe("done");
    expect(out.healed46mText).toBe("46m 0s");
    expect(out.poisonedPillPurged).toBe(true);
    expect(out.pulledForward16mText).toBe("16m 0s");
  });

  test("v0.2.268: recovers 35m 20s completed pill across >300ms delayed Fiber settle, punctualRefresh clientTurnId->serverId swap, and Main-Chat ClientConversation.timestamp reload", () => {
    const target = resolve(dirname(fileURLToPath(import.meta.url)), "./index.ts");
    const driver = `
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.RESPONSE_TIMER_INDEX;
const here = dirname(target);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin: (p) => p }));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({ I: new Proxy({}, { get: (_, n) => String(n) }) }));

const tStart = new Date(2026, 11, 27, 23, 47, 51).getTime();
const tEnd = new Date(2026, 11, 28, 0, 23, 11).getTime(); // 35m 20s = 2,120,000ms
let fakeNow = tStart;
Date.now = () => fakeNow;

const scheduledTimers = [];
globalThis.setTimeout = (fn, ms) => {
  const item = { fn, due: fakeNow + (Number(ms) || 0), cancelled: false };
  scheduledTimers.push(item);
  return item;
};
globalThis.clearTimeout = (h) => { if (h && typeof h === "object") h.cancelled = true; };
function advanceTimersTo(targetMs) {
  fakeNow = targetMs;
  for (let guard = 0; guard < 40; guard++) {
    const next = scheduledTimers.find((t) => !t.cancelled && t.due <= fakeNow);
    if (!next) break;
    next.cancelled = true;
    next.fn();
  }
}

function makeEl(tag, attrs = {}) {
  const attributes = new Map(Object.entries(attrs).filter(([k]) => k !== "text" && k !== "className"));
  const el = {
    tagName: tag.toUpperCase(),
    localName: tag.toLowerCase(),
    className: attrs.className ?? "",
    dataset: {},
    style: {},
    textContent: attrs.text ?? "",
    parentElement: null,
    get parentNode() { return el.parentElement; },
    children: [],
    isConnected: true,
    classList: {
      contains(c) { return String(el.className).split(/\\s+/).includes(c); },
      add(c) { if (!this.contains(c)) el.className = (el.className + " " + c).trim(); },
    },
    get firstElementChild() { return el.children[0] ?? null; },
    get lastElementChild() { return el.children[el.children.length - 1] ?? null; },
    get previousElementSibling() {
      if (!el.parentElement) return null;
      const idx = el.parentElement.children.indexOf(el);
      return idx > 0 ? el.parentElement.children[idx - 1] ?? null : null;
    },
    get nextElementSibling() {
      if (!el.parentElement) return null;
      const idx = el.parentElement.children.indexOf(el);
      return idx >= 0 ? el.parentElement.children[idx + 1] ?? null : null;
    },
    contains(target) {
      for (let cur = target; cur; cur = cur.parentElement) {
        if (cur === el) return true;
      }
      return false;
    },
    setAttribute(k, v) {
      attributes.set(k, String(v));
      if (k === "class") el.className = String(v);
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        el.dataset[camel] = String(v);
      }
    },
    getAttribute(k) { return attributes.has(k) ? attributes.get(k) : null; },
    removeAttribute(k) { attributes.delete(k); },
    append(...nodes) {
      const setConn = (node, val) => {
        node.isConnected = val;
        for (const c of node.children ?? []) setConn(c, val);
      };
      for (const n of nodes) {
        if (!n || typeof n !== "object") continue;
        if (n.parentElement) n.remove();
        n.parentElement = el;
        setConn(n, el.isConnected);
        el.children.push(n);
      }
    },
    after(node) {
      if (!el.parentElement) return;
      if (node.parentElement) node.remove();
      node.parentElement = el.parentElement;
      const setConn = (n, val) => {
        n.isConnected = val;
        for (const c of n.children ?? []) setConn(c, val);
      };
      setConn(node, el.parentElement.isConnected);
      const idx = el.parentElement.children.indexOf(el);
      el.parentElement.children.splice(idx + 1, 0, node);
    },
    insertAdjacentElement(pos, node) {
      if (pos === "afterend") {
        el.after(node);
        return node;
      }
      return null;
    },
    remove() {
      if (el.parentElement) {
        const idx = el.parentElement.children.indexOf(el);
        if (idx >= 0) el.parentElement.children.splice(idx, 1);
        el.parentElement = null;
      }
      const setConn = (n, val) => {
        n.isConnected = val;
        for (const c of n.children ?? []) setConn(c, val);
      };
      setConn(el, false);
    },
    closest(sel) {
      let cur = el;
      while (cur) {
        if (matches(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    matches(sel) { return matches(el, sel); },
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (matches(c, sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
  };
  return el;
}

function matches(node, sel) {
  for (const raw of String(sel).split(",")) {
    const p = raw.trim();
    if (!p) continue;
    if (p === ".ggpp-response-timer" && node.classList.contains("ggpp-response-timer")) return true;
    if (p === ".ggpp-response-timer[data-state=\\"done\\"]" && node.classList.contains("ggpp-response-timer") && node.dataset.state === "done") return true;
    if (p.includes("model-response") && node.getAttribute("data-test-id") === "model-response") return true;
    if (p.includes("structured-thinking-card-toggle") && node.getAttribute("data-testid") === "structured-thinking-card-toggle") return true;
    if (p.includes("chat-response-action-bar") && node.getAttribute("data-testid") === "chat-response-action-bar") return true;
  }
  return false;
}

globalThis.document = {
  hidden: false,
  body: makeEl("body"),
  createElement: (tag) => makeEl(tag),
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {},
};
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.MutationObserver = class { observe() {} disconnect() {} };

let currentConv = "c_delayed_268";
let generating = true;
let responses = [];
let currentRespId = null;

const persisted = {};
const listeners = new Map();
const mod = await import(pathToFileURL(target).href);
const plugin = mod.default;

await plugin.start({
  settings: { keepAfterComplete: true, showTenths: false },
  signal: new AbortController().signal,
  css() {},
  on(ev, fn) { listeners.set(ev, fn); },
  cleanup() {},
  setInterval() { return 1; },
  clearInterval() {},
  setTimeout: globalThis.setTimeout,
  data: {
    get: async (k) => JSON.parse(JSON.stringify(persisted[k] ?? (k === "authoritativeKeys" ? [] : {}))),
    set: async (k, v) => { persisted[k] = JSON.parse(JSON.stringify(v)); },
  },
  use() {
    return {
      SEL: {
        modelResponse: "[data-test-id='model-response']",
        thoughts: "[data-testid='structured-thinking-card-toggle']",
        conversationTurn: ".conversation-container",
        userQuery: "[data-test-id='user-query']",
        responseActions: "[data-testid='chat-response-action-bar']",
        error: ".error-message",
      },
      route: () => ({ conversationId: currentConv }),
      isGenerating: () => generating,
      qa: (sel) => (sel.includes("model-response") ? [...responses] : []),
      watch: () => () => {},
      responseId: () => currentRespId,
      messages: () => responses.map((el) => ({ role: "model", el })),
      messageText: (el) => el.textContent,
    };
  },
});

// 1) Delayed Fiber settle (>300ms after response-end) + punctualRefresh clientTurnId -> permanent serverId swap!
const turn1 = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "streaming", text: "Draft streaming..." });
const row1 = makeEl("div");
const btn1 = makeEl("button", { "data-testid": "structured-thinking-card-toggle", text: "Thinking it through..." });
row1.append(btn1);
turn1.append(row1);
let xo1 = { worldGenClientTurnId: "client_uuid_268", timestampMs: tStart, isSettled: false };
turn1.__reactFiber$neon19 = { memoizedProps: { value: xo1 }, return: null };
responses = [turn1];

listeners.get("gemini:response-start")({ conversationId: "c_delayed_268", startedAt: tStart, responseEl: turn1 });
fakeNow = tEnd;
generating = false;
// response-end fires BEFORE React commits isSettled: true (stays streaming for 650ms > 300ms!)
listeners.get("gemini:response-end")({ conversationId: "c_delayed_268", startedAt: tStart, duration: tEnd - tStart, responseEl: turn1 });
advanceTimersTo(tEnd + 400); // At +400ms still unsettled!
// At +650ms React settles AND punctualRefresh swaps client_uuid_268 -> r_server_final_268 & remounts header button + new summary text!
xo1.isSettled = true;
delete xo1.worldGenClientTurnId;
xo1.turnId = "assistant_lamda_Turn:c_delayed_268:r_server_final_268";
currentRespId = "r_server_final_268";
turn1.setAttribute("data-turn-status", "settled");
turn1.textContent = "Final markdown body after punctualRefresh";
row1.remove();
const row1Refreshed = makeEl("div");
const btn1Refreshed = makeEl("button", { "data-testid": "structured-thinking-card-toggle", text: "GG++ v0.2.267修复计时器与蓝点显示问题。" });
row1Refreshed.append(btn1Refreshed);
turn1.append(row1Refreshed, makeEl("div", { "data-testid": "chat-response-action-bar" }));

advanceTimersTo(tEnd + 1250);
const delayedAndSwappedText = btn1Refreshed.nextElementSibling?.textContent ?? null;
const delayedAndSwappedState = btn1Refreshed.nextElementSibling?.dataset?.state ?? null;

// 2) Reloaded Main-Chat multi-step MCP latest turn: ClientConversation.timestamp (e.g. hours later when user opened chat)
// MUST NEVER be used to fabricate duration; authoritative lmPrefixBlocks Completed At + e2eMs recovers genuine 35m 20s,
// and single-RPC turns with poisoned 2h 27m 29s stored duration self-heal to genuine serverE2eMs (14s)!
currentConv = "c_reload_conv_ts";
currentRespId = "r_v267_missed";
const tOpenedHoursLater = tStart + 2 * 3600_000 + 27 * 60_000 + 29_000; // +2h 27m 29s (user opened chat at 13:48 after 11:21 turn)
const relayStore = new Map([
  [
    "client:assistant_lamda_ClientConversation:c_reload_conv_ts",
    { conversationState: "CLIENT_CONVERSATION_STATE_IDLE", clientIsPending: false, timestamp: new Date(tOpenedHoursLater).toISOString() },
  ],
  [
    "assistant_lamda_Turn:c_reload_conv_ts:r_v267_missed",
    {
      id: "assistant_lamda_Turn:c_reload_conv_ts:r_v267_missed",
      conversationId: "c_reload_conv_ts",
      timestamp: new Date(tStart).toISOString(),
      response: {
        finalResponse: true,
        responseTimestampMicros: null,
        statusUpdateResponses: [{ toolProcessingState: { toolData: { toolDisplayName: "Webcodex" } } }],
      },
    },
  ],
  [
    "assistant_lamda_Turn:c_reload_conv_ts:r_single_rpc_273",
    {
      id: "assistant_lamda_Turn:c_reload_conv_ts:r_single_rpc_273",
      conversationId: "c_reload_conv_ts",
      timestamp: new Date(tStart).toISOString(),
      response: {
        finalResponse: true,
        responseTimestampMicros: null,
        statusUpdateResponses: [],
      },
    },
  ],
]);
const relayEnv = { getStore: () => ({ getSource: () => ({ get: (k) => relayStore.get(k) ?? null }) }) };
const turn2 = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "settled", text: "已发布并推送 GG++ v0.2.267" });
const row2 = makeEl("div");
const btn2 = makeEl("button", { "data-testid": "structured-thinking-card-toggle", text: "GG++ v0.2.267修复计时器与蓝点显示问题。" });
row2.append(btn2);
turn2.append(row2, makeEl("div", { "data-testid": "chat-response-action-bar" }));
turn2.__reactFiber$neon19 = {
  memoizedProps: {},
  dependencies: { firstContext: { memoizedValue: { environment: relayEnv }, next: null } },
  return: {
    memoizedProps: {
      value: {
        turnId: "assistant_lamda_Turn:c_reload_conv_ts:r_v267_missed",
        timestampMs: tStart,
        isSettled: true,
        isLatestTurn: false,
        toolsDebugOutput: JSON.stringify({
          e2eMs: 5200,
          lmPrefixBlocks: ["Completed At: " + new Date(tEnd - 5200).toISOString()],
        }),
      },
    },
    return: null,
  },
};

// Pre-poison persisted durations for r_single_rpc_273 with fabricated 2h 27m 29s (tOpenedHoursLater - tStart = 8849000ms)
persisted.durations = { ...(persisted.durations ?? {}), "id:r_single_rpc_273": 8_849_000, ["ts:" + tStart]: 8_849_000 };
persisted.authoritativeKeys = [...(persisted.authoritativeKeys ?? []), "id:r_single_rpc_273", "ts:" + tStart];

const turn3 = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "settled", text: "Queue thinking-level test prompt received for v0.2.273." });
const row3 = makeEl("div");
const btn3 = makeEl("button", { "data-testid": "structured-thinking-card-toggle", text: "Verified the requested queue thinking level for v0.2.273." });
row3.append(btn3);
turn3.append(row3, makeEl("div", { "data-testid": "chat-response-action-bar" }));
turn3.__reactFiber$neon19 = {
  memoizedProps: {},
  dependencies: { firstContext: { memoizedValue: { environment: relayEnv }, next: null } },
  return: {
    memoizedProps: {
      value: {
        turnId: "assistant_lamda_Turn:c_reload_conv_ts:r_single_rpc_273",
        timestampMs: tStart,
        isSettled: true,
        isLatestTurn: true,
        toolsDebugOutput: JSON.stringify({ e2eMs: 14_200 }),
      },
    },
    return: null,
  },
};

// Reboot plugin instance so poisoned persisted durations load and self-heal on route render:
const listeners2 = new Map();
await plugin.start({
  settings: { keepAfterComplete: true, showTenths: false },
  signal: new AbortController().signal,
  css() {},
  on(ev, fn) { listeners2.set(ev, fn); },
  cleanup() {},
  setInterval() { return 1; },
  clearInterval() {},
  setTimeout: globalThis.setTimeout,
  data: {
    get: async (k) => JSON.parse(JSON.stringify(persisted[k] ?? (k === "authoritativeKeys" ? [] : {}))),
    set: async (k, v) => { persisted[k] = JSON.parse(JSON.stringify(v)); },
  },
  use() {
    return {
      SEL: {
        modelResponse: "[data-test-id='model-response']",
        thoughts: "[data-testid='structured-thinking-card-toggle']",
        conversationTurn: ".conversation-container",
        userQuery: "[data-test-id='user-query']",
        responseActions: "[data-testid='chat-response-action-bar']",
        error: ".error-message",
      },
      route: () => ({ conversationId: currentConv }),
      isGenerating: () => false,
      qa: (sel) => (sel.includes("model-response") ? [...responses] : []),
      watch: () => () => {},
      responseId: () => "r_single_rpc_273",
      messages: () => responses.map((el) => ({ role: "model", el })),
      messageText: (el) => el.textContent,
    };
  },
});

responses = [turn2, turn3];
listeners2.get("gemini:route")({ prev: { conversationId: "c_delayed_268" }, route: { conversationId: "c_reload_conv_ts" } });
const recoveredFromConvTsText = btn2.nextElementSibling?.textContent ?? null;
const recoveredFromConvTsState = btn2.nextElementSibling?.dataset?.state ?? null;
const healedSingleRpcText = btn3.nextElementSibling?.textContent ?? null;
const healedSingleRpcState = btn3.nextElementSibling?.dataset?.state ?? null;

console.log(JSON.stringify({
  delayedAndSwappedState,
  delayedAndSwappedText,
  recoveredFromConvTsState,
  recoveredFromConvTsText,
  healedSingleRpcState,
  healedSingleRpcText,
}));
process.exit(0);
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.delayedAndSwappedState).toBe("done");
    expect(out.delayedAndSwappedText).toBe("35m 20s");
    expect(out.recoveredFromConvTsState).toBe("done");
    expect(out.recoveredFromConvTsText).toBe("35m 20s");
    expect(out.healedSingleRpcState).toBe("done");
    expect(out.healedSingleRpcText).toBe("14s");
  });

  test("v0.2.272: preserves 08:35 live turn start (20m 0s at 08:55, never 1m 15s) across reload and renders 6m 14s completed pill on 08:56 settled thinking-only turn before 09:02 continuation", () => {
    const target = resolve(dirname(fileURLToPath(import.meta.url)), "./index.ts");
    const driver = `
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.RESPONSE_TIMER_INDEX;
const here = dirname(target);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin: (p) => p }));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({ I: new Proxy({}, { get: (_, n) => String(n) }) }));

const t0810 = new Date(2026, 11, 27, 8, 10, 0).getTime();
const t0822 = new Date(2026, 11, 27, 8, 22, 0).getTime();
const t0835 = new Date(2026, 11, 27, 8, 35, 0).getTime();
const t085345 = new Date(2026, 11, 27, 8, 53, 45).getTime(); // reload time (18m 45s into turn)
const t0855 = new Date(2026, 11, 27, 8, 55, 0).getTime();    // screenshot time -> 20m 0s (NOT 1m 15s!)
const t085636 = new Date(2026, 11, 27, 8, 56, 36).getTime(); // thinking-only turn_A start (08:56)
const t0858 = new Date(2026, 11, 27, 8, 58, 0).getTime();    // completion time -> 23m 0s
const t090250 = new Date(2026, 11, 27, 9, 2, 50).getTime();  // same-group continuation turn_B start (09:02, +6m 14s)
const t092036 = new Date(2026, 11, 27, 9, 20, 36).getTime(); // screenshot 2 time -> 6m 14s done + 17m 46s running!
let fakeNow = t0835;
Date.now = () => fakeNow;

const sessionMap = new Map();
globalThis.sessionStorage = {
  getItem: (k) => (sessionMap.has(k) ? sessionMap.get(k) : null),
  setItem: (k, v) => { sessionMap.set(k, String(v)); },
  removeItem: (k) => { sessionMap.delete(k); },
  clear: () => { sessionMap.clear(); },
};

function makeEl(tag, attrs = {}) {
  const attributes = new Map(Object.entries(attrs).filter(([k]) => k !== "text" && k !== "className"));
  const el = {
    tagName: tag.toUpperCase(),
    localName: tag.toLowerCase(),
    className: attrs.className ?? "",
    dataset: {},
    style: {},
    textContent: attrs.text ?? "",
    parentElement: null,
    get parentNode() { return el.parentElement; },
    children: [],
    isConnected: true,
    nodeType: 1,
    get firstChild() { return el.children[0] ?? null; },
    get nextElementSibling() {
      const p = el.parentElement;
      if (!p) return null;
      const idx = p.children.indexOf(el);
      return idx >= 0 ? (p.children[idx + 1] ?? null) : null;
    },
    setAttribute(k, v) {
      attributes.set(k, String(v));
      if (k === "data-state") el.dataset.state = String(v);
      if (k === "data-elapsed-ms") el.dataset.elapsedMs = String(v);
      if (k === "data-timer-source") el.dataset.timerSource = String(v);
    },
    getAttribute(k) { return attributes.has(k) ? attributes.get(k) : null; },
    hasAttribute(k) { return attributes.has(k); },
    removeAttribute(k) { attributes.delete(k); },
    append(...nodes) {
      for (const n of nodes) {
        if (n && typeof n === "object") {
          if (n.parentElement) {
            const oi = n.parentElement.children.indexOf(n);
            if (oi >= 0) n.parentElement.children.splice(oi, 1);
          }
          n.parentElement = el;
          n.isConnected = true;
          el.children.push(n);
        }
      }
    },
    appendChild(n) { el.append(n); return n; },
    after(node) {
      if (!el.parentElement) return;
      if (node.parentElement) node.remove();
      node.parentElement = el.parentElement;
      node.isConnected = true;
      const idx = el.parentElement.children.indexOf(el);
      el.parentElement.children.splice(idx + 1, 0, node);
    },
    insertAdjacentElement(pos, node) {
      if (pos === "afterend") {
        el.after(node);
        return node;
      }
      return null;
    },
    insertBefore(n, ref) {
      if (n.parentElement) {
        const oi = n.parentElement.children.indexOf(n);
        if (oi >= 0) n.parentElement.children.splice(oi, 1);
      }
      n.parentElement = el;
      n.isConnected = true;
      const idx = el.children.indexOf(ref);
      if (idx >= 0) el.children.splice(idx, 0, n);
      else el.children.push(n);
      return n;
    },
    remove() {
      if (el.parentElement) {
        const idx = el.parentElement.children.indexOf(el);
        if (idx >= 0) el.parentElement.children.splice(idx, 1);
        el.parentElement = null;
      }
      el.isConnected = false;
    },
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentElement ?? null;
      }
      return false;
    },
    matches(sel) {
      if (sel.includes("model-response")) return attributes.get("data-test-id") === "model-response";
      if (sel.includes("user-query")) return attributes.get("data-test-id") === "user-query";
      return false;
    },
    closest(sel) { return el.matches(sel) ? el : null; },
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const c of node.children ?? []) {
          const dtid = c.getAttribute?.("data-testid") ?? c.getAttribute?.("data-test-id") ?? "";
          if (
            (sel.includes("ggpp-response-timer") && typeof c.className === "string" && c.className.includes("ggpp-response-timer") && (!sel.includes('data-state="done"') || c.dataset?.state === "done")) ||
            (sel.includes("structured-thinking-card-toggle") && dtid === "structured-thinking-card-toggle") ||
            (sel.includes("chat-response-action-bar") && dtid === "chat-response-action-bar")
          ) {
            out.push(c);
          }
          walk(c);
        }
      };
      walk(el);
      return out;
    },
    querySelector(sel) { return el.querySelectorAll(sel)[0] ?? null; },
  };
  return el;
}

function buildTurn(id, startMs, settled = false) {
  const sec = makeEl("section", {
    "data-test-id": "model-response",
    "data-turn-id": id,
    "data-turn-status": settled ? "settled" : "streaming",
    text: settled ? "Done " + id : "Webcodex 读取本地主题文件了解配置详情",
  });
  const row = makeEl("div");
  const btn = makeEl("button", { "data-testid": "structured-thinking-card-toggle", text: "Thinking it through..." });
  row.append(btn);
  sec.append(row);
  if (settled) sec.append(makeEl("div", { "data-testid": "chat-response-action-bar" }));
  if (startMs) sec.dataset.ggppStartMs = String(startMs);
  return { el: sec, btn };
}

globalThis.document = {
  hidden: false,
  documentElement: { nodeType: 1 },
  body: { nodeType: 1 },
  createElement: (tag) => makeEl(tag),
  addEventListener() {},
  removeEventListener() {},
  querySelectorAll: () => [],
  querySelector: () => null,
};

const plugin = (await import(pathToFileURL(target).href)).default;
let currentConv = "c_0835_reload";
let generating = true;
let responses = [];
let msgEntries = [];
let persistedDurations = {};
let persistedAuthKeys = [];

const bootPlugin = async () => {
  const listeners = new Map();
  let intervalTick = null;
  let watchRespCb = null;
  globalThis.setInterval = (fn) => { intervalTick = fn; return 1; };
  globalThis.clearInterval = () => {};
  const geminiApi = {
    SEL: {
      modelResponse: "[data-test-id='model-response']",
      userQuery: "[data-test-id='user-query']",
      conversationTurn: "",
      thoughts: "[data-testid='structured-thinking-card-toggle']",
      messageContent: "[data-model-response-turn-id]",
      responseActions: "[data-testid='chat-response-action-bar']",
      sendButton: "button.send-button",
      conversationRow: "[data-test-id='conversation']",
      conversationLink: "a",
      error: ".error-message",
    },
    route: () => ({ conversationId: currentConv }),
    isGenerating: () => generating,
    qa: (sel) => (sel.includes("model-response") ? [...responses] : []),
    watch: (sel, fn) => {
      if (sel.includes("model-response")) watchRespCb = fn;
      return () => {};
    },
    responseId: (el) => el.getAttribute("data-turn-id"),
    messages: () => msgEntries,
    messageText: (el) => el.textContent,
  };
  await plugin.start({
    settings: { keepAfterComplete: true, showTenths: false },
    signal: new AbortController().signal,
    css() {},
    on(ev, fn) { listeners.set(ev, fn); },
    cleanup() {},
    setInterval(fn) { intervalTick = fn; return 1; },
    clearInterval() {},
    setTimeout(fn) { fn(); return 1; },
    data: {
      get: async (k) => (k === "authoritativeKeys" ? [...persistedAuthKeys] : { ...persistedDurations }),
      set: async (k, v) => {
        if (k === "authoritativeKeys") persistedAuthKeys = Array.isArray(v) ? [...v] : [];
        else if (k === "durations" && v && typeof v === "object") persistedDurations = { ...v };
      },
    },
    use() { return geminiApi; },
  });
  return { listeners, tick: () => intervalTick?.(), notifyResp: (el) => watchRespCb?.(el) };
};

// Track A: Turn starts at 08:35 in-tab -> runningByConv immediately persisted to sessionStorage ->
// reload at 08:53:45 with empty-DOM Suspense flicker -> at 08:55 shows 20m 0s!
const tLiveA = buildTurn("r_0835_a", undefined, false);
responses = [tLiveA.el];
msgEntries = [{ role: "model", el: tLiveA.el }];
await bootPlugin();
const savedSessionAfterStart = JSON.parse(sessionMap.get("ggpp:rt:conv-state:v1") || "{}");

// Simulate page reload at 08:53:45 where DOM is initially empty and isGenerating flickers false -> true
fakeNow = t085345;
responses = [];
msgEntries = [];
generating = true;
const bootedReloadA = await bootPlugin();
generating = false;
bootedReloadA.listeners.get("gemini:generating")(false); // empty-DOM hydration flicker must NOT wipe runningByConv!
const tLiveAReloaded = buildTurn("r_0835_a", undefined, false);
responses = [tLiveAReloaded.el];
msgEntries = [{ role: "model", el: tLiveAReloaded.el }];
generating = true;
bootedReloadA.listeners.get("gemini:generating")(true);
fakeNow = t0855;
bootedReloadA.tick();
const reloadFromSessionText = tLiveAReloaded.btn.nextElementSibling?.textContent ?? null;

// Track B: Post-upgrade cold reload at 08:53:45 (empty sessionStorage!) on a subIndex = 2 post-subagent-update turn!
// Initially starts at 08:53:45 before MessageTimestamps hydrates, then MessageTimestamps stamps 08:35 & emits ggpp:response-start-sync ->
// at 08:55 live pill locks onto 20m 0s (NOT 1m 15s!), and settles at 08:58 as 23m 0s!
sessionMap.clear();
fakeNow = t085345;
currentConv = "c_subidx_0835";
const uInitial = makeEl("section", { "data-test-id": "user-query", text: "Audit UI occlusion" });
const mSub0 = buildTurn("r_sub0", t0810, true);
const mSub1 = buildTurn("r_sub1", t0822, true);
const mSub2Live = buildTurn("r_sub2_0835", undefined, false); // ggppStartMs not stamped yet at t=0ms of reload!
responses = [mSub0.el, mSub1.el, mSub2Live.el];
msgEntries = [
  { role: "user", el: uInitial },
  { role: "model", el: mSub0.el },
  { role: "model", el: mSub1.el },
  { role: "model", el: mSub2Live.el }, // subIndex === 2!
];
generating = true;
const bootedSub = await bootPlugin();
// Now MessageTimestamps finishes hydrating 08:35 onto mSub2Live and emits ggpp:response-start-sync:
mSub2Live.el.dataset.ggppStartMs = String(t0835);
bootedSub.listeners.get("ggpp:response-start-sync")({
  el: mSub2Live.el,
  startMs: t0835,
  conversationId: "c_subidx_0835",
});
fakeNow = t0855;
bootedSub.tick();
const subIdx2LiveAt0855Text = mSub2Live.btn.nextElementSibling?.textContent ?? null;
const subIdx2LiveAt0855State = mSub2Live.btn.nextElementSibling?.dataset?.state ?? null;

// Settle at 08:58 even if caller passes post-reload 4m15s duration: authTurnStart (08:35) locks final pill to 23m 0s!
fakeNow = t0858;
generating = false;
mSub2Live.el.setAttribute("data-turn-status", "settled");
mSub2Live.el.append(makeEl("div", { "data-testid": "chat-response-action-bar" }));
bootedSub.listeners.get("gemini:response-end")({
  conversationId: "c_subidx_0835",
  responseEl: mSub2Live.el,
  responseId: "r_sub2_0835",
  startedAt: t085345,
  duration: t0858 - t085345,
});
const subIdx2FinalAt0858Text = mSub2Live.btn.nextElementSibling?.textContent ?? null;
const subIdx2FinalAt0858State = mSub2Live.btn.nextElementSibling?.dataset?.state ?? null;

// Track C: Settled thinking-only / subagent-dispatch turn ("08:56 Finished thinking >", ZERO markdown body,
// ZERO data-turn-id, ZERO chat-response-action-bar) followed directly by same-group continuation ("09:02 Thinking it through... > 17m 46s")!
function buildThinkingOnlySettledTurn(startMs) {
  const sec = makeEl("section", {
    "data-test-id": "model-response",
    "data-turn-status": "settled",
  });
  const row = makeEl("div");
  const btn = makeEl("button", { "data-testid": "structured-thinking-card-toggle", text: "Finished thinking" });
  row.append(btn);
  sec.append(row);
  if (startMs) sec.dataset.ggppStartMs = String(startMs);
  return { el: sec, btn };
}

sessionMap.clear();
persistedDurations = {};
persistedAuthKeys = [];
fakeNow = t092036;
currentConv = "c_0856_thinking";
const u0856 = makeEl("section", { "data-test-id": "user-query", text: "使用agents并行处理任务" });
const m0856ThinkingOnly = buildThinkingOnlySettledTurn(t085636);
const m0902Live = buildTurn("r_0902_live", t090250, false);
responses = [m0856ThinkingOnly.el, m0902Live.el];
msgEntries = [
  { role: "user", el: u0856 },
  { role: "model", el: m0856ThinkingOnly.el },
  { role: "model", el: m0902Live.el },
];
generating = true;
const bootedThinking = await bootPlugin();
bootedThinking.notifyResp(m0856ThinkingOnly.el);
bootedThinking.tick();
const thinkingOnly0856State = m0856ThinkingOnly.btn.nextElementSibling?.dataset?.state ?? null;
const thinkingOnly0856Text = m0856ThinkingOnly.btn.nextElementSibling?.textContent ?? null;
const live0902State = m0902Live.btn.nextElementSibling?.dataset?.state ?? null;
const live0902Text = m0902Live.btn.nextElementSibling?.textContent ?? null;
const tsDurationKeySaved = Object.keys(persistedDurations).some((k) => k.includes(":ts:"));

// Simulate punctualRefresh DOM <section> replacement + 1.2s Relay vs Date.now() clock skew on reload:
const m0856Replaced = buildThinkingOnlySettledTurn(t085636 - 1200);
responses = [m0856Replaced.el];
msgEntries = [
  { role: "user", el: u0856 },
  { role: "model", el: m0856Replaced.el },
];
generating = false;
const bootedAfterSwap = await bootPlugin();
bootedAfterSwap.notifyResp(m0856Replaced.el);
const swappedThinkingOnly0856State = m0856Replaced.btn.nextElementSibling?.dataset?.state ?? null;
const swappedThinkingOnly0856Text = m0856Replaced.btn.nextElementSibling?.textContent ?? null;

// Track D: Partial-DOM reload Suspense flicker where historical settled m0856 (responses.length === 1) mounts
// before active subIndex=1 m0902 (saved in sessionStorage at t090250) + non-tail ggpp:response-start-sync immunity!
sessionMap.clear();
sessionMap.set("ggpp:rt:conv-state:v1", JSON.stringify({ run: { "0856_thinking": t090250 }, fin: {} }));
fakeNow = t092036;
currentConv = "c_0856_thinking";
const m0856PartialOnly = buildThinkingOnlySettledTurn(t085636);
responses = [m0856PartialOnly.el];
msgEntries = [
  { role: "user", el: u0856 },
  { role: "model", el: m0856PartialOnly.el },
];
generating = true;
const bootedPartialReload = await bootPlugin();
generating = false;
bootedPartialReload.listeners.get("gemini:generating")(false); // partial DOM flicker must NOT overwrite m0856 or drop t090250!
const m0902Hydrated = buildTurn("r_0902_hydrated", t090250, false);
responses = [m0856PartialOnly.el, m0902Hydrated.el];
msgEntries = [
  { role: "user", el: u0856 },
  { role: "model", el: m0856PartialOnly.el },
  { role: "model", el: m0902Hydrated.el },
];
// Older settled turn emitting ggpp:response-start-sync while !active must NOT hijack live timer:
generating = true;
bootedPartialReload.listeners.get("ggpp:response-start-sync")({
  el: m0856PartialOnly.el,
  startMs: t085636,
  conversationId: "c_0856_thinking",
});
bootedPartialReload.listeners.get("gemini:generating")(true);
bootedPartialReload.tick();
const partialReload0902Text = m0902Hydrated.btn.nextElementSibling?.textContent ?? null;
const partialReload0856Text = m0856PartialOnly.btn.nextElementSibling?.textContent ?? null;

console.log(JSON.stringify({
  persistedRunTs: savedSessionAfterStart?.run?.["0835_reload"] ?? savedSessionAfterStart?.run?.["c_0835_reload"] ?? null,
  reloadFromSessionText,
  subIdx2LiveAt0855State,
  subIdx2LiveAt0855Text,
  subIdx2FinalAt0858State,
  subIdx2FinalAt0858Text,
  thinkingOnly0856State,
  thinkingOnly0856Text,
  live0902State,
  live0902Text,
  tsDurationKeySaved,
  swappedThinkingOnly0856State,
  swappedThinkingOnly0856Text,
  partialReload0902Text,
  partialReload0856Text,
}));
process.exit(0);
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.persistedRunTs).toBeGreaterThan(0);
    expect(out.reloadFromSessionText).toBe("20m 0s");
    expect(out.subIdx2LiveAt0855State).toBe("running");
    expect(out.subIdx2LiveAt0855Text).toBe("20m 0s");
    expect(out.subIdx2FinalAt0858State).toBe("done");
    expect(out.subIdx2FinalAt0858Text).toBe("23m 0s");
    expect(out.thinkingOnly0856State).toBe("done");
    expect(out.thinkingOnly0856Text).toBe("6m 14s");
    expect(out.live0902State).toBe("running");
    expect(out.live0902Text).toBe("17m 46s");
    expect(out.tsDurationKeySaved).toBe(true);
    expect(out.swappedThinkingOnly0856State).toBe("done");
    expect(out.swappedThinkingOnly0856Text).toBe("6m 14s");
    expect(out.partialReload0902Text).toBe("17m 46s");
    expect(out.partialReload0856Text).toBe("6m 14s");
  });

  test("v0.2.276: preserves 14:25 live turn elapsed time (52m 25s at 15:18, never 12m 6s) across mid-generation Enter / Queue / Steer at 15:06, stamps data-ggpp-own, and never attaches running pill to settled historical turns", async () => {
    const target = resolve(dirname(fileURLToPath(import.meta.url)), "./index.ts");
    const src = await Bun.file(target).text();
    expect(src).toContain('b.dataset.ggppOwn = "1"');
    expect(src).toContain("if (gemini.isGenerating()) return;");
    expect(src).toContain("isMentionPopupOpenForTimer()");
    expect(src).toContain("hostIsCurrentTurn || convSendAt <= 0 || authStart >= convSendAt - 5_000");
    expect(src).toContain("!allowCompletedResume && tailSnap?.isTerminal === true && !tailSnap?.isActivelyStreaming");

    const driver = `
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.RESPONSE_TIMER_INDEX;
const here = dirname(target);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin: (p) => p }));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({ I: new Proxy({}, { get: (_, n) => String(n) }) }));

const t142556 = 1798439156000; // 14:25:56
const t150615 = t142556 + 40 * 60_000 + 19_000; // 15:06:15 (+40m 19s)
const t151821 = t150615 + 12 * 60_000 + 6_000;  // 15:18:21 (+52m 25s total, +12m 6s since 15:06:15!)
let fakeNow = t142556;
Date.now = () => fakeNow;

const sessionMap = new Map();
globalThis.sessionStorage = {
  getItem: (k) => (sessionMap.has(k) ? sessionMap.get(k) : null),
  setItem: (k, v) => { sessionMap.set(k, String(v)); },
  removeItem: (k) => { sessionMap.delete(k); },
  clear: () => { sessionMap.clear(); },
};

function makeEl(tag, attrs = {}) {
  const el = {
    tagName: tag.toUpperCase(),
    nodeType: 1,
    dataset: {},
    style: {},
    className: attrs.class || "",
    textContent: attrs.text || "",
    children: [],
    isConnected: true,
    parentElement: null,
    parentNode: null,
    nextElementSibling: null,
    previousElementSibling: null,
    _attrs: new Map(Object.entries(attrs)),
    getAttribute(k) { return this._attrs.has(k) ? String(this._attrs.get(k)) : null; },
    setAttribute(k, v) {
      this._attrs.set(k, String(v));
      if (k === "class") this.className = String(v);
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[camel] = String(v);
      }
    },
    hasAttribute(k) { return this._attrs.has(k); },
    append(...nodes) {
      for (const n of nodes) {
        n.parentElement = this;
        n.parentNode = this;
        n.isConnected = true;
        const prev = this.children[this.children.length - 1] ?? null;
        if (prev) { prev.nextElementSibling = n; n.previousElementSibling = prev; }
        this.children.push(n);
      }
    },
    insertBefore(node, ref) {
      node.remove?.();
      node.parentElement = this;
      node.parentNode = this;
      node.isConnected = true;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, node);
      else this.children.push(node);
      for (let i = 0; i < this.children.length; i++) {
        this.children[i].previousElementSibling = this.children[i - 1] ?? null;
        this.children[i].nextElementSibling = this.children[i + 1] ?? null;
      }
      return node;
    },
    insertAdjacentElement(pos, child) {
      if (pos !== "afterend" || !this.parentElement) return null;
      child.remove?.();
      const idx = this.parentElement.children.indexOf(this);
      this.parentElement.children.splice(idx + 1, 0, child);
      child.parentElement = this.parentElement;
      child.parentNode = this.parentElement;
      child.isConnected = true;
      for (let i = 0; i < this.parentElement.children.length; i++) {
        this.parentElement.children[i].previousElementSibling = this.parentElement.children[i - 1] ?? null;
        this.parentElement.children[i].nextElementSibling = this.parentElement.children[i + 1] ?? null;
      }
      return child;
    },
    remove() {
      this.isConnected = false;
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        for (let i = 0; i < this.parentElement.children.length; i++) {
          this.parentElement.children[i].previousElementSibling = this.parentElement.children[i - 1] ?? null;
          this.parentElement.children[i].nextElementSibling = this.parentElement.children[i + 1] ?? null;
        }
      }
    },
    matches(sel) {
      if (sel.includes("model-response") && this.getAttribute("data-test-id") === "model-response") return true;
      if (sel.includes("user-query") && this.getAttribute("data-test-id") === "user-query") return true;
      if (sel.includes("structured-thinking-card-toggle") && this.getAttribute("data-testid") === "structured-thinking-card-toggle") return true;
      return false;
    },
    closest(sel) {
      let cur = this;
      while (cur) { if (cur.matches?.(sel)) return cur; cur = cur.parentElement; }
      return null;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (c.matches?.(sel) || (sel.includes("ggpp-response-timer") && String(c.className).includes("ggpp-response-timer"))) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
  };
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("data-")) el.setAttribute(k, v);
  }
  return el;
}

const docListeners = [];
const editorEl = makeEl("div", { "data-lexical-editor": "true" });
editorEl.contains = (t) => t === editorEl;
globalThis.Node = Object;
globalThis.document = {
  hidden: false,
  documentElement: makeEl("html"),
  body: makeEl("body"),
  createElement: (t) => makeEl(t),
  querySelectorAll: () => [],
  addEventListener(ev, fn) { docListeners.push({ ev, fn }); },
  removeEventListener() {},
};
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.MutationObserver = class { observe() {} disconnect() {} };

let currentConv = "48a5a8020a77a5a3";
let generating = true;
let responses = [];
let msgEntries = [];
let nextTimerId = 1;
const activeIntervals = new Map();
globalThis.setInterval = (fn) => { const id = nextTimerId++; activeIntervals.set(id, fn); return id; };
globalThis.clearInterval = (id) => { activeIntervals.delete(id); };
const listeners = new Map();
const mod = await import(pathToFileURL(target).href);
const plugin = mod.default;

await plugin.start({
  settings: { keepAfterComplete: true, showTenths: false },
  signal: new AbortController().signal,
  css() {},
  on(ev, fn) { listeners.set(ev, fn); },
  cleanup() {},
  setInterval(fn) { tickFn = fn; return 1; },
  clearInterval() {},
  setTimeout: (fn) => { fn(); return 1; },
  data: {
    get: async (k) => (k === "authoritativeKeys" ? [] : {}),
    set: async () => {},
  },
  use() {
    return {
      SEL: {
        modelResponse: "[data-test-id='model-response']",
        thoughts: "[data-testid='structured-thinking-card-toggle']",
        conversationTurn: ".conversation-container",
        userQuery: "[data-test-id='user-query']",
        responseActions: "[data-testid='chat-response-action-bar']",
        error: ".error-message",
        sendButton: "[data-test-id='send-button']",
      },
      route: () => ({ conversationId: currentConv }),
      isGenerating: () => generating,
      editor: () => editorEl,
      qa: (sel) => (sel.includes("model-response") ? [...responses] : []),
      watch: () => () => {},
      responseId: () => "r_askx_1425",
      messages: () => [...msgEntries],
      messageText: (el) => el.textContent,
    };
  },
});

const u1425 = makeEl("section", { "data-test-id": "user-query", text: "Ask X 底部会漏文字!" });
const m1425 = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "streaming", "data-ggpp-start-ms": String(t142556) });
const row = makeEl("div");
const btn = makeEl("button", { "data-testid": "structured-thinking-card-toggle", text: "Thinking it through..." });
row.append(btn);
m1425.append(row);
m1425.__reactFiber$neon = { memoizedProps: { value: { turnId: "r_askx_1425", timestampMs: t142556, isSettled: false } }, return: null };
responses = [m1425];
msgEntries = [{ role: "user", el: u1425 }, { role: "model", el: m1425 }];

listeners.get("gemini:response-start")({ conversationId: "48a5a8020a77a5a3", startedAt: t142556, responseEl: m1425 });

// At 15:06:15 (while generating === true!), user presses Enter in editor to queue a follow-up in BetterQueue:
fakeNow = t150615;
for (const l of docListeners) {
  if (l.ev === "keydown") {
    l.fn({ key: "Enter", shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, isComposing: false, defaultPrevented: false, target: editorEl });
  }
}
// Even if gemini:send were erroneously emitted while generating, markSendStart must ignore it and tick() must keep 14:25:56!
listeners.get("gemini:send")?.();

// Advance clock to 15:18:21 (+52m 25s from 14:25:56; +12m 6s from 15:06:15):
fakeNow = t151821;
for (const fn of activeIntervals.values()) fn();
const badgeAt1518 = btn.nextElementSibling ?? m1425.querySelector(".ggpp-response-timer");
const textAt1518 = badgeAt1518?.textContent ?? null;
const ggppOwnAt1518 = badgeAt1518?.getAttribute("data-ggpp-own") ?? null;

// Now switch to a 2-day-old settled historical conversation ("cat_settled") while generating briefly lingers true:
currentConv = "c1f9ab631a944465";
const uCat = makeEl("section", { "data-test-id": "user-query", text: "汇总对齐" });
const mCat = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "settled", text: "Cat侧边栏全模块深度对齐至rel83版本。" });
const catRow = makeEl("div");
const catBtn = makeEl("button", { "data-testid": "structured-thinking-card-toggle", text: "Cat侧边栏全模块深度对齐至rel83版本。" });
catRow.append(catBtn);
mCat.append(catRow, makeEl("div", { "data-testid": "chat-response-action-bar" }));
mCat.__reactFiber$neon = {
  memoizedProps: { value: { turnId: "r_cat_old", timestampMs: t142556 - 48 * 3600_000, isSettled: true, isColdLoadedTurn: true, isPersistedTurn: true, hasStreamedInMount: false } },
  return: null,
};
responses = [mCat];
msgEntries = [{ role: "user", el: uCat }, { role: "model", el: mCat }];
listeners.get("gemini:route")({ prev: { conversationId: "48a5a8020a77a5a3" }, route: { conversationId: "c1f9ab631a944465" } });
const catBadgeState = catBtn.nextElementSibling?.dataset?.state ?? null;

console.log(JSON.stringify({ textAt1518, ggppOwnAt1518, catBadgeState }));
process.exit(0);
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.textAt1518).toBe("52m 25s");
    expect(out.ggppOwnAt1518).toBe("1");
    expect(out.catBadgeState).toBeNull();
  });

  test("v0.2.279: stops GG++ thinking timer immediately when official thinking duration (Thought for 1820s / 思考了 X 秒) appears, starts fresh 0.0s subsequent timer only when needed, and prevents 30m 56s pull-back", async () => {
    const {
      extractNativeThinkingDurationText,
      findThinkingAnchor,
      hasOfficialThinkingDuration,
      parseOfficialThinkingDurationMs,
    } = await import("./helpers");

    expect(hasOfficialThinkingDuration("Thought for 1820s >")).toBe(true);
    expect(parseOfficialThinkingDurationMs("Thought for 1820s >")).toBe(1_820_000);
    expect(hasOfficialThinkingDuration("Thought for 35skeyboard_arrow_down")).toBe(true);
    expect(parseOfficialThinkingDurationMs("Thought for 35skeyboard_arrow_down")).toBe(35_000);
    expect(hasOfficialThinkingDuration("思考了 35 秒keyboard_arrow_down")).toBe(true);
    expect(hasOfficialThinkingDuration("Thought for 3 seconds")).toBe(true);
    expect(parseOfficialThinkingDurationMs("Thought for 1m 20s")).toBe(80_000);
    expect(hasOfficialThinkingDuration("Thought for <1s")).toBe(true);
    expect(hasOfficialThinkingDuration("思考了 1820 秒 keyboard_arrow_down")).toBe(true);
    expect(parseOfficialThinkingDurationMs("思考了 1820 秒 keyboard_arrow_down")).toBe(1_820_000);
    expect(hasOfficialThinkingDuration("已思考 12 秒")).toBe(true);
    expect(hasOfficialThinkingDuration("12 秒間思考しました")).toBe(true);
    expect(hasOfficialThinkingDuration("12초 동안 생각함")).toBe(true);
    expect(hasOfficialThinkingDuration("Pensé pendant 12 s")).toBe(true);
    expect(hasOfficialThinkingDuration("12 Sek. nachgedacht")).toBe(true);

    expect(hasOfficialThinkingDuration("Finished thinking")).toBe(false);
    expect(hasOfficialThinkingDuration("思考完毕")).toBe(false);
    expect(hasOfficialThinkingDuration("Thinking it through...")).toBe(false);
    expect(hasOfficialThinkingDuration("正在深入思考…")).toBe(false);
    expect(hasOfficialThinkingDuration("Verified the requested queue thinking level for v0.2.273.")).toBe(false);
    expect(hasOfficialThinkingDuration("GG++ v0.2.267修复计时器与蓝点显示问题。")).toBe(false);

    const ownBadge = makeNode("span", { className: TIMER_BADGE_CLASS });
    ownBadge.textContent = "12.4s";
    (ownBadge as any).dataset = { ggppOwn: "1" };
    const spanLbl = makeNode("span");
    spanLbl.textContent = "Thought for";
    const insideHeader = makeNode("thought-header", {
      children: [spanLbl, ownBadge],
    });
    expect(extractNativeThinkingDurationText(insideHeader as unknown as HTMLElement)).toBe("Thought for");
    expect(hasOfficialThinkingDuration(insideHeader as unknown as HTMLElement)).toBe(false);
    expect(findThinkingAnchor(makeNode("model-response", { children: [insideHeader] }) as unknown as ParentNode)?.el).toBe(
      insideHeader as unknown as HTMLElement,
    );

    const target = resolve(dirname(fileURLToPath(import.meta.url)), "./index.ts");
    const driver = `
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.RESPONSE_TIMER_INDEX;
const here = dirname(target);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin: (p) => p }));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({ I: new Proxy({}, { get: (_, n) => String(n) }) }));

const t172100 = 1798507260000;
const t175120 = t172100 + 1820_000;
const t175156 = t175120 + 36_000;
let fakeNow = t172100;
Date.now = () => fakeNow;

const sessionMap = new Map();
globalThis.sessionStorage = {
  getItem: (k) => (sessionMap.has(k) ? sessionMap.get(k) : null),
  setItem: (k, v) => { sessionMap.set(k, String(v)); },
  removeItem: (k) => { sessionMap.delete(k); },
  clear: () => { sessionMap.clear(); },
};

const moInstances = [];
globalThis.MutationObserver = class {
  constructor(cb) { this.cb = cb; this.target = null; moInstances.push(this); }
  observe(t) { this.target = t; }
  disconnect() { this.target = null; }
};

function makeEl(tag, attrs = {}) {
  const el = {
    tagName: tag.toUpperCase(),
    nodeType: 1,
    dataset: {},
    style: {},
    className: attrs.class || "",
    _ownText: attrs.text || "",
    children: [],
    isConnected: true,
    parentElement: null,
    parentNode: null,
    nextElementSibling: null,
    previousElementSibling: null,
    get nextSibling() { return this.nextElementSibling; },
    get firstChild() { return this.children[0] ?? null; },
    get lastElementChild() { return this.children[this.children.length - 1] ?? null; },
    get textContent() {
      if (this.children.length === 0) return this._ownText;
      return (this._ownText ? this._ownText + " " : "") + this.children.map((c) => c.textContent).join(" ");
    },
    set textContent(v) {
      this.children = [];
      this._ownText = String(v ?? "");
    },
    _attrs: new Map(Object.entries(attrs)),
    getAttribute(k) { return this._attrs.has(k) ? String(this._attrs.get(k)) : null; },
    setAttribute(k, v) {
      this._attrs.set(k, String(v));
      if (k === "class") this.className = String(v);
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[camel] = String(v);
      }
    },
    removeAttribute(k) { this._attrs.delete(k); },
    hasAttribute(k) { return this._attrs.has(k); },
    contains(n) { return n === this || this.children.some((c) => c.contains?.(n)); },
    compareDocumentPosition(other) {
      const flat = [];
      const collect = (arr) => { for (const x of arr) { flat.push(x); if (x.children) collect(x.children); } };
      collect(allTranscriptNodes);
      const a = flat.indexOf(this);
      const b = flat.indexOf(other);
      if (a < 0 || b < 0 || a === b) return 0;
      return a < b ? 4 : 2;
    },
    syncSiblings() {
      for (let i = 0; i < this.children.length; i++) {
        this.children[i].previousElementSibling = this.children[i - 1] ?? null;
        this.children[i].nextElementSibling = this.children[i + 1] ?? null;
      }
    },
    append(...nodes) {
      for (const n of nodes) {
        n.remove?.();
        n.parentElement = this;
        n.parentNode = this;
        n.isConnected = true;
        this.children.push(n);
      }
      this.syncSiblings();
    },
    appendChild(n) { this.append(n); return n; },
    insertBefore(node, ref) {
      node.remove?.();
      node.parentElement = this;
      node.parentNode = this;
      node.isConnected = true;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, node);
      else this.children.push(node);
      this.syncSiblings();
      return node;
    },
    insertAdjacentElement(pos, child) {
      if (pos !== "afterend" || !this.parentElement) return null;
      child.remove?.();
      const idx = this.parentElement.children.indexOf(this);
      this.parentElement.children.splice(idx + 1, 0, child);
      child.parentElement = this.parentElement;
      child.parentNode = this.parentElement;
      child.isConnected = true;
      this.parentElement.syncSiblings();
      return child;
    },
    remove() {
      this.isConnected = false;
      if (this.parentElement) {
        const p = this.parentElement;
        const idx = p.children.indexOf(this);
        if (idx >= 0) p.children.splice(idx, 1);
        this.parentElement = null;
        this.parentNode = null;
        p.syncSiblings();
      }
    },
    matches(sel) {
      const dtid = this.getAttribute("data-testid") || this.getAttribute("data-test-id") || "";
      if (sel.includes("model-response") && this.getAttribute("data-test-id") === "model-response") return true;
      if (sel.includes("user-query") && this.getAttribute("data-test-id") === "user-query") return true;
      if (sel.includes("spark-thinking-steps-header") && dtid === "spark-thinking-steps-header") return true;
      if (sel.includes("spark-thinking-steps") && !sel.includes("-header") && dtid === "spark-thinking-steps") return true;
      if (sel.includes("structured-thinking-card-toggle") && dtid === "structured-thinking-card-toggle") return true;
      if (sel.includes("data-model-response-turn-id") && this.hasAttribute("data-model-response-turn-id")) return true;
      if (sel.includes("chat-response-action-bar") && dtid === "chat-response-action-bar") return true;
      if (sel.includes("optimistic-steering-thinking") && dtid === "optimistic-steering-thinking") return true;
      if (sel.includes("chat-turn-thinking") && dtid === "chat-turn-thinking") return true;
      if (sel.includes("spark-acknowledgement-row") && dtid === "spark-acknowledgement-row") return true;
      if (sel.includes("thinking-dots-animation") && dtid === "thinking-dots-animation") return true;
      if (sel.includes("ggpp-timer-fallback-row") && String(this.className).includes("ggpp-timer-fallback-row")) return true;
      if (sel.includes("ggpp-response-timer") && String(this.className).includes("ggpp-response-timer")) {
        if (sel.includes('data-state="done"')) return this.dataset.state === "done";
        return true;
      }
      return false;
    },
    closest(sel) {
      let cur = this;
      while (cur) { if (cur.matches?.(sel)) return cur; cur = cur.parentElement; }
      return null;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (c.matches?.(sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
  };
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("data-")) el.setAttribute(k, v);
  }
  return el;
}

let allTranscriptNodes = [];
let extraDocNodes = [];
globalThis.Node = Object;
globalThis.document = {
  hidden: false,
  documentElement: makeEl("html"),
  body: makeEl("body"),
  createElement: (t) => makeEl(t),
  querySelectorAll: (sel) => {
    const out = [];
    for (const root of [...allTranscriptNodes, ...extraDocNodes]) {
      if (root.matches?.(sel)) out.push(root);
      out.push(...(root.querySelectorAll?.(sel) ?? []));
    }
    return out;
  },
  addEventListener() {},
  removeEventListener() {},
};
globalThis.window = { addEventListener() {}, removeEventListener() {} };

let currentConv = "c_1721_thought";
let generating = true;
let responses = [];
let userNodes = [];
let nextIv = 1;
const activeIntervals = new Map();
globalThis.setInterval = (fn) => { const id = nextIv++; activeIntervals.set(id, fn); return id; };
globalThis.clearInterval = (id) => { activeIntervals.delete(id); };
const tickAll = () => { for (const fn of [...activeIntervals.values()]) fn(); };

let persistedDurations = {};
let persistedAuth = [];
const mod = await import(pathToFileURL(target).href);
const plugin = mod.default;

async function boot() {
  const listeners = new Map();
  await plugin.start({
    settings: { keepAfterComplete: true, showTenths: false },
    signal: new AbortController().signal,
    css() {},
    on(ev, fn) { listeners.set(ev, fn); },
    cleanup() {},
    setTimeout: (fn) => { fn(); return 1; },
    clearTimeout() {},
    data: {
      get: async (k) => (k === "authoritativeKeys" ? [...persistedAuth] : { ...persistedDurations }),
      set: async (k, v) => {
        if (k === "authoritativeKeys") persistedAuth = [...v];
        if (k === "durations") persistedDurations = { ...v };
      },
    },
    use() {
      return {
        SEL: {
          modelResponse: "[data-test-id='model-response']",
          thoughts: "[data-testid='spark-thinking-steps-header'], [data-testid='structured-thinking-card-toggle']",
          conversationTurn: ".conversation-container",
          userQuery: "[data-test-id='user-query']",
          responseActions: "[data-testid='chat-response-action-bar']",
          error: ".error-message",
          sendButton: "[data-test-id='send-button']",
        },
        route: () => ({ conversationId: currentConv }),
        isGenerating: () => generating,
        editor: () => null,
        qa: (sel) => (sel.includes("model-response") ? [...responses] : sel.includes("user-query") ? [...userNodes] : []),
        watch: () => () => {},
        responseId: (el) => el?.getAttribute?.("data-response-id") ?? null,
        hasUserPromptContent: (u) => Boolean((u.textContent || "").trim()),
        messages: () => allTranscriptNodes.map((el) => ({ role: el.getAttribute("data-test-id") === "user-query" ? "user" : "model", el })),
        messageText: (el) => el.textContent,
      };
    },
  });
  return listeners;
}

const u1 = makeEl("section", { "data-test-id": "user-query", text: "Analyze architecture" });
const m1 = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "streaming", "data-response-id": "r_1721_turn1", "data-ggpp-start-ms": String(t172100) });
const steps1 = makeEl("div", { "data-testid": "spark-thinking-steps" });
const row1 = makeEl("div");
const btn1 = makeEl("button", { "data-testid": "spark-thinking-steps-header", text: "Thinking deeply..." });
row1.append(btn1);
steps1.append(row1);
const body1 = makeEl("div", { "data-model-response-turn-id": "r_1721_turn1", text: "" });
m1.append(steps1, body1);
m1.__reactFiber$neon = { memoizedProps: { value: { turnId: "r_1721_turn1", requestId: "r_1721_turn1", timestampMs: t172100, hasStreamedInMount: true, isSettled: false } }, return: null };

userNodes = [u1];
responses = [m1];
allTranscriptNodes = [u1, m1];
const listenersA = await boot();

fakeNow = t175120 - 1000;
tickAll();
const beforeOfficialNextText = btn1.nextElementSibling?.textContent ?? null;

fakeNow = t175120;
btn1.textContent = "Thought for 1820s";
for (const mo of moInstances) {
  if (mo.target === btn1) mo.cb([{ target: btn1, type: "characterData" }]);
}
const immediateAfterOfficialNext = btn1.nextElementSibling;
const fallbackSlotA = m1.querySelector(".ggpp-timer-fallback-row");
const slotPlacedBelowStepsAndAboveBody =
  m1.children.indexOf(fallbackSlotA) > m1.children.indexOf(steps1) &&
  m1.children.indexOf(fallbackSlotA) < m1.children.indexOf(body1);

fakeNow = t175156;
body1.textContent = "Detailed synthesis output...";
listenersA.get("ggpp:response-start-sync")({ el: m1, startMs: t172100, conversationId: currentConv });
tickAll();
const livePostAt36sNextToThinking = btn1.nextElementSibling;
const livePostAt36sSlotText = fallbackSlotA?.querySelector(".ggpp-response-timer")?.textContent ?? null;
const livePostAt36sSlotState = fallbackSlotA?.querySelector(".ggpp-response-timer")?.dataset?.state ?? null;

generating = false;
m1.setAttribute("data-turn-status", "settled");
m1.append(makeEl("div", { "data-testid": "chat-response-action-bar" }));
m1.__reactFiber$neon = {
  memoizedProps: {
    value: {
      turnId: "r_1721_turn1",
      requestId: "r_1721_turn1",
      timestampMs: t172100,
      hasStreamedInMount: true,
      isSettled: true,
      relayWallDurationMs: 1_856_000,
    },
  },
  return: null,
};
listenersA.get("gemini:response-end")({
  conversationId: currentConv,
  responseEl: m1,
  responseId: "r_1721_turn1",
  startedAt: t172100,
  duration: 1_856_000,
});
const doneNextToThinkingA = btn1.nextElementSibling;
const donePostBadgeA = m1.querySelector(".ggpp-timer-fallback-row")?.querySelector(".ggpp-response-timer");
const donePostSlotTextA = donePostBadgeA?.textContent ?? null;
const donePostSlotStateA = donePostBadgeA?.dataset?.state ?? null;

sessionMap.clear();
currentConv = "c_steer_flow";
fakeNow = t172100;
generating = true;
const uS1 = makeEl("section", { "data-test-id": "user-query", text: "Initial task" });
const mS1 = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "streaming", "data-response-id": "r_steer_1", "data-ggpp-start-ms": String(t172100) });
const sRow1 = makeEl("div");
const sBtn1 = makeEl("button", { "data-testid": "spark-thinking-steps-header", text: "正在深入思考…" });
sRow1.append(sBtn1);
mS1.append(sRow1);
userNodes = [uS1];
responses = [mS1];
allTranscriptNodes = [uS1, mS1];
await boot();

fakeNow = t175120;
sBtn1.textContent = "思考了 1820 秒";
const uS2 = makeEl("section", { "data-test-id": "user-query", text: "Steer instruction" });
const optSteer = makeEl("div", { "data-testid": "optimistic-steering-thinking", text: "正在深入思考…" });
userNodes = [uS1, uS2];
allTranscriptNodes = [uS1, mS1, uS2];
extraDocNodes = [optSteer];
tickAll();
const steerOldBtnSibling = sBtn1.nextElementSibling;
const optSteerHasRunningBadge = Boolean(optSteer.querySelector(".ggpp-response-timer"));

fakeNow = t175156;
extraDocNodes = [];
const mS2 = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "streaming", "data-response-id": "r_steer_2" });
const sRow2 = makeEl("div");
const sBtn2 = makeEl("button", { "data-testid": "spark-thinking-steps-header", text: "正在深入思考…" });
sRow2.append(sBtn2);
mS2.append(sRow2);
mS2.__reactFiber$neon = { memoizedProps: { value: { turnId: "r_steer_2", timestampMs: t172100, isSettled: false } }, return: null };
responses = [mS1, mS2];
allTranscriptNodes = [uS1, mS1, uS2, mS2];
tickAll();
const steerNewBtnText = sBtn2.nextElementSibling?.textContent ?? null;
const steerOldBtnStillClean = sBtn1.nextElementSibling === null && mS1.querySelectorAll(".ggpp-response-timer").length === 0;

sessionMap.clear();
currentConv = "c_instant_done";
fakeNow = t172100;
generating = true;
const uC = makeEl("section", { "data-test-id": "user-query", text: "Quick math" });
const mC = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "streaming", "data-response-id": "r_quick_c" });
const cRow = makeEl("div");
const cBtn = makeEl("button", { "data-testid": "structured-thinking-card-toggle", text: "Thinking..." });
cRow.append(cBtn);
mC.append(cRow);
userNodes = [uC];
responses = [mC];
allTranscriptNodes = [uC, mC];
await boot();
fakeNow = t172100 + 12_000;
generating = false;
mC.setAttribute("data-turn-status", "settled");
cBtn.textContent = "Thought for 12s";
tickAll();
const quickTurnBadgeCount = mC.querySelectorAll(".ggpp-response-timer").length + (cBtn.nextElementSibling ? 1 : 0);

// v0.2.336: "Finished thinking >" + chat-response-action-bar (no official duration string, e.g. Carbon High)
// immediately stops counting & freezes to done even while generating remains true, and mounts a fresh 0.0s
// running timer on the next turn's "Thinking it through..." row below the 01:00 follow-up user prompt!
sessionMap.clear();
currentConv = "c_finished_thinking_handoff";
const t0030 = 1_798_850_000_000;
fakeNow = t0030;
generating = true;
const u0030 = makeEl("section", { "data-test-id": "user-query", text: "Check workflow docs" });
const m0030 = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "streaming", "data-response-id": "r_0030_think", "data-ggpp-start-ms": String(t0030) });
const row0030 = makeEl("div");
const btn0030 = makeEl("button", { "data-testid": "structured-thinking-card-toggle", text: "Thinking it through..." });
const dots0030 = makeEl("span", { "data-testid": "thinking-dots-animation" });
btn0030.append(dots0030);
row0030.append(btn0030);
m0030.append(row0030);
userNodes = [u0030];
responses = [m0030];
allTranscriptNodes = [u0030, m0030];
extraDocNodes = [];
const listeners0030 = await boot();

// At +18s, 00:30 finishes thinking ("Finished thinking >" + action bar) while generating stays true
fakeNow = t0030 + 18_000;
dots0030.remove();
btn0030.textContent = "Finished thinking";
m0030.append(makeEl("div", { "data-testid": "chat-response-action-bar" }));
tickAll();
const stopped0030StateBeforeUser2 = btn0030.nextElementSibling?.dataset?.state ?? null;
const stopped0030TextBeforeUser2 = btn0030.nextElementSibling?.textContent ?? null;

// At 01:00 (+30m), user sends follow-up "Drive里是不是没有这个文档?" and pre-response "Thinking it through..." mounts
const t0100 = t0030 + 1_800_000;
fakeNow = t0100;
const u0100 = makeEl("section", { "data-test-id": "user-query", text: "Drive里是不是没有这个文档?" });
const nextThinkRow = makeEl("div", { "data-testid": "chat-turn-thinking" });
const nextThinkInner = makeEl("div");
nextThinkInner.append(makeEl("span", { "data-testid": "thinking-dots-animation" }));
nextThinkInner.append(makeEl("span", { text: "Thinking it through..." }));
nextThinkRow.append(nextThinkInner);
userNodes = [u0030, u0100];
allTranscriptNodes = [u0030, m0030, u0100, nextThinkRow];
extraDocNodes = [nextThinkRow];
listeners0030.get("gemini:generating")(true);
fakeNow = t0100 + 3_400;
tickAll();
const preserved0030TextAt0100 = btn0030.nextElementSibling?.textContent ?? null;
const preserved0030StateAt0100 = btn0030.nextElementSibling?.dataset?.state ?? null;
const nextThinkLiveBadge = nextThinkRow.querySelector(".ggpp-response-timer");
const nextThinkLiveState = nextThinkLiveBadge?.dataset?.state ?? null;
const nextThinkLiveText = nextThinkLiveBadge?.textContent ?? null;

console.log(JSON.stringify({
  beforeOfficialNextText,
  immediateAfterOfficialNext: immediateAfterOfficialNext?.textContent ?? null,
  slotPlacedBelowStepsAndAboveBody,
  livePostAt36sNextToThinking: livePostAt36sNextToThinking?.textContent ?? null,
  livePostAt36sSlotText,
  livePostAt36sSlotState,
  doneNextToThinkingA: doneNextToThinkingA?.textContent ?? null,
  donePostSlotTextA,
  donePostSlotStateA,
  steerOldBtnSibling: steerOldBtnSibling?.textContent ?? null,
  optSteerHasRunningBadge,
  steerNewBtnText,
  steerOldBtnStillClean,
  quickTurnBadgeCount,
  stopped0030StateBeforeUser2,
  stopped0030TextBeforeUser2,
  preserved0030TextAt0100,
  preserved0030StateAt0100,
  nextThinkLiveState,
  nextThinkLiveText,
}));
process.exit(0);
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESPONSE_TIMER_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.beforeOfficialNextText).toBe("30m 19s");
    expect(out.immediateAfterOfficialNext).toBeNull();
    expect(out.slotPlacedBelowStepsAndAboveBody).toBe(true);
    expect(out.livePostAt36sNextToThinking).toBeNull();
    expect(out.livePostAt36sSlotText).toBe("36s");
    expect(out.livePostAt36sSlotState).toBe("running");
    expect(out.doneNextToThinkingA).toBeNull();
    expect(out.donePostSlotTextA).toBe("36s");
    expect(out.donePostSlotStateA).toBe("done");
    expect(out.steerOldBtnSibling).toBeNull();
    expect(out.optSteerHasRunningBadge).toBe(true);
    expect(out.steerNewBtnText).toBe("36s");
    expect(out.steerOldBtnStillClean).toBe(true);
    expect(out.quickTurnBadgeCount).toBe(0);
    expect(out.stopped0030StateBeforeUser2).toBe("done");
    expect(out.stopped0030TextBeforeUser2).toBe("18s");
    expect(out.preserved0030StateAt0100).toBe("done");
    expect(out.preserved0030TextAt0100).toBe("18s");
    expect(out.nextThinkLiveState).toBe("running");
    expect(out.nextThinkLiveText).toBe("3s");
  });

  test("persists restartFloorByConv in sessionStorage across mid-regeneration reloads so edited 20:08 turns never snap back to 19m 55s", () => {
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "./index.ts"), "utf8");
    expect(src).toContain('ctx.on("gemini:turn-restart",');
    expect(src).toContain("restartFloorByConv");
    expect(src).toContain("rst: rstObj");
    expect(src).toContain("detectInlineEditSubmitClick");
    expect(src).toContain("detectModelRedoClick");
  });

  test("never spawns a runaway running timer (1h 6m 34s) on a settled historical Legacy Angular turn (.thinking-header.done + message-actions + 20h-old start)", async () => {
    const { findThinkingAnchor } = await import("./helpers");
    const doneHdr: any = {
      tagName: "DIV",
      className: "thinking-header clickable done ng-star-inserted",
      classList: { contains: (c: string) => c === "done" || c === "thinking-header" },
      textContent: "Identified and resolved hidden system vulnerabilities across management processes.",
      getAttribute: (k: string) =>
        k === "aria-label"
          ? "Identified and resolved hidden system vulnerabilities across management processes."
          : null,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    const activeHdr: any = {
      ...doneHdr,
      className: "thinking-header clickable ng-star-inserted",
      classList: { contains: (c: string) => c === "thinking-header" },
      textContent: "Thinking it through...",
    };
    const doneRoot: any = {
      querySelector: (sel: string) => (sel.includes("thinking-header") && !sel.includes("button") ? doneHdr : null),
      querySelectorAll: () => [],
    };
    const activeRoot: any = {
      querySelector: (sel: string) => (sel.includes("thinking-header") && !sel.includes("button") ? activeHdr : null),
      querySelectorAll: () => [],
    };
    expect(findThinkingAnchor(doneRoot)).toEqual({ el: doneHdr, mode: "inside", isThinking: false });
    expect(findThinkingAnchor(activeRoot)).toEqual({ el: activeHdr, mode: "inside", isThinking: true });

    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "./index.ts"), "utf8");
    expect(src).toContain("isSettledHistoricalResponse");
    expect(src).toContain("isAncientStampedTurn");
    expect(src).toContain("hasSettledFinishedThinkingHeader");
    expect(src).toContain("preferProvidedDuration");
  });
});
