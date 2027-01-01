import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

describe("messageTimestamps multi-response same-turn isolation", () => {
  test("does not overwrite earlier model-response endAt or bleed earlier start into second subagent reply", () => {
    const target = resolve(here, "./index.ts");
    const driver = `
// 2026-12-16 22:17:00 local time
const baseDate = new Date(2026, 11, 16, 22, 17, 0, 0);
let now = baseDate.getTime();
Date.now = () => now;
const listeners = new Map();
const dataStore = new Map();

function mkNode(tag, attrs = {}) {
  const node = {
    tagName: tag.toUpperCase(),
    id: attrs.id || "",
    className: attrs.class || "",
    attributes: { ...attrs },
    dataset: {},
    style: {
      props: new Map(),
      setProperty(k, v) { this.props.set(k, v); },
      removeProperty(k) { this.props.delete(k); },
    },
    textContent: attrs.text || "",
    children: [],
    parentNode: null,
    get parentElement() { return this.parentNode; },
    get isConnected() { return true; },
    get classList() {
      return {
        contains: (c) => node.className.split(/\\s+/).includes(c),
        add: (c) => { if (!node.className.split(/\\s+/).includes(c)) node.className = (node.className + " " + c).trim(); },
        remove: (c) => { node.className = node.className.split(/\\s+/).filter((x) => x !== c).join(" "); },
        toggle: (c, f) => { if (f) node.classList.add(c); else node.classList.remove(c); },
      };
    },
    getAttribute(k) {
      if (k === "id") return this.id || null;
      if (k === "data-ggpp-ts") return this.dataset.ggppTs ?? null;
      if (k === "data-ggpp-duration-ms") return this.dataset.ggppDurationMs ?? null;
      return this.attributes[k] ?? null;
    },
    setAttribute(k, v) {
      if (k === "id") this.id = String(v);
      else if (k === "data-ggpp-ts") this.dataset.ggppTs = String(v);
      else if (k === "data-ggpp-duration-ms") this.dataset.ggppDurationMs = String(v);
      else this.attributes[k] = String(v);
    },
    removeAttribute(k) {
      if (k === "data-ggpp-ts") delete this.dataset.ggppTs;
      else if (k === "data-ggpp-duration-ms") delete this.dataset.ggppDurationMs;
      else delete this.attributes[k];
    },
    matches(sel) {
      for (const raw of sel.split(",")) {
        const p = raw.trim();
        if (p === "section[data-test-id='user-query']" && this.attributes["data-test-id"] === "user-query") return true;
        if (p === "section[data-test-id='model-response']" && this.attributes["data-test-id"] === "model-response") return true;
        if (p === "div.conversation-container" && this.classList.contains("conversation-container")) return true;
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
      child.parentNode = this;
      this.children.push(child);
    },
    getBoundingClientRect: () => ({ left: 0, right: 400, top: 0, bottom: 40, width: 400, height: 40 }),
  };
  return node;
}

const turn = mkNode("div", { class: "conversation-container", id: "turn_aabbccddeeff" });
const userEl = mkNode("section", { "data-test-id": "user-query", text: "Run Helium verification" });
const model1 = mkNode("section", { "data-test-id": "model-response", "data-response-id": "r_aabbccddeeff", text: "First reply" });
turn.append(userEl);
turn.append(model1);

const msgList = [
  { role: "user", el: userEl },
  { role: "model", el: model1 },
];
let generating = false;

globalThis.document = {
  hidden: false,
  documentElement: { lang: "en-US" },
  body: mkNode("body"),
  addEventListener: () => {},
  removeEventListener: () => {},
  querySelectorAll: () => [],
};
globalThis.window = {
  addEventListener: () => {},
  removeEventListener: () => {},
  setTimeout: (fn) => setTimeout(fn, 0),
};
globalThis.requestAnimationFrame = (fn) => { fn(0); return 0; };

const gemini = {
  SEL: {
    conversationTurn: "div.conversation-container",
    userQuery: "section[data-test-id='user-query']",
    modelResponse: "section[data-test-id='model-response']",
    conversationLink: "",
  },
  route: () => ({ conversationId: "conv-multi-ts" }),
  isGenerating: () => generating,
  messages: () => [...msgList],
  messageText: (el) => el.textContent,
  qa: (sel) => {
    if (sel.includes("user-query")) return msgList.filter((m) => m.role === "user").map((m) => m.el);
    if (sel.includes("model-response")) return msgList.filter((m) => m.role === "model").map((m) => m.el);
    return [];
  },
  q: () => null,
  scroller: () => null,
  watch: () => () => {},
  responseId: (el) => el.getAttribute("data-response-id"),
};

const ctx = {
  settings: { showDate: false },
  signal: new AbortController().signal,
  css: () => {},
  cleanup: () => {},
  setTimeout: (fn) => setTimeout(fn, 0),
  setInterval: () => 0,
  emit: () => {},
  use: () => gemini,
  on: (ev, fn) => listeners.set(ev, fn),
  data: {
    get: async (k, def) => (dataStore.has(k) ? dataStore.get(k) : def),
    set: async (k, v) => { dataStore.set(k, v); },
  },
};

const { mock } = await import("bun:test");
const { dirname, resolve } = await import("node:path");
const here = dirname(process.env.MT_INDEX);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin(d) { return d; } }));
const mod = await import(process.env.MT_INDEX);
await mod.default.start(ctx);

// 1. User sends at 22:17:00, reply 1 starts at 22:17:01 and finishes at 22:17:20
listeners.get("gemini:send")?.();
now += 1_000;
generating = true;
listeners.get("gemini:response-start")?.({ conversationId: "conv-multi-ts", startedAt: now });
now += 19_000;
generating = false;
listeners.get("gemini:response-end")?.({ conversationId: "conv-multi-ts", startedAt: now - 19_000, duration: 19_000 });

const m1TsAfter1 = model1.dataset.ggppTs ?? null;
const m1DurAfter1 = Number(model1.dataset.ggppDurationMs ?? 0);

// 2. 15 minutes later (22:32:00), a second model-response mounts in the SAME turn with shared responseId
now = new Date(2026, 11, 16, 22, 32, 0, 0).getTime();
const model2 = mkNode("section", { "data-test-id": "model-response", "data-response-id": "r_aabbccddeeff", text: "Second reply" });
turn.append(model2);
msgList.push({ role: "model", el: model2 });

now += 15_000; // 22:32:15
listeners.get("gemini:response-end")?.({ conversationId: "conv-multi-ts", duration: 15_000 });

const m1TsFinal = model1.dataset.ggppTs ?? null;
const m1DurFinal = Number(model1.dataset.ggppDurationMs ?? 0);
const m2TsFinal = model2.dataset.ggppTs ?? null;
const m2DurFinal = Number(model2.dataset.ggppDurationMs ?? 0);

console.log(JSON.stringify({ m1TsAfter1, m1DurAfter1, m1TsFinal, m1DurFinal, m2TsFinal, m2DurFinal }));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, MT_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.m1TsAfter1).toContain("22:17");
    expect(out.m1TsAfter1).not.toContain("22:32");
    expect(out.m1TsFinal).toBe(out.m1TsAfter1);
    expect(out.m1DurFinal).toBe(19_000);
    expect(out.m2TsFinal).toContain("22:32");
    expect(out.m2TsFinal).not.toContain("22:17");
    expect(out.m2DurFinal).toBe(15_000);
  });

  test("P0 perf: skips scroller() on typing keydown, skips redundant style writes and second relabel pass", () => {
    const target = resolve(here, "./index.ts");
    const driver = `
const baseDate = new Date(2026, 11, 16, 22, 17, 0, 0);
let now = baseDate.getTime();
Date.now = () => now;
const docListeners = new Map();
const winListeners = new Map();
let intervalFn = null;
let scrollerCalls = 0;
let styleWrites = 0;
let rectCalls = 0;
let cloneCalls = 0;

function mkNode(tag, attrs = {}) {
  const node = {
    tagName: tag.toUpperCase(),
    id: attrs.id || "",
    className: attrs.class || "",
    attributes: { ...attrs },
    dataset: {},
    offsetWidth: attrs.offsetWidth ?? 600,
    style: {
      props: new Map(),
      getPropertyValue(k) { return this.props.get(k) ?? ""; },
      setProperty(k, v) { styleWrites++; this.props.set(k, v); },
      removeProperty(k) { this.props.delete(k); },
    },
    textContent: attrs.text || "",
    children: [],
    parentNode: null,
    get parentElement() { return this.parentNode; },
    get isConnected() { return true; },
    get classList() {
      return {
        contains: (c) => node.className.split(/\\s+/).includes(c),
        add: () => {},
        remove: () => {},
        toggle: () => {},
      };
    },
    hasAttribute(k) {
      if (k === "data-ggpp-ts") return this.dataset.ggppTs !== undefined;
      return k in this.attributes;
    },
    getAttribute(k) {
      if (k === "id") return this.id || null;
      if (k === "data-ggpp-ts") return this.dataset.ggppTs ?? null;
      return this.attributes[k] ?? null;
    },
    setAttribute(k, v) {
      if (k === "id") this.id = String(v);
      else if (k === "data-ggpp-ts") this.dataset.ggppTs = String(v);
      else this.attributes[k] = String(v);
    },
    removeAttribute(k) {
      if (k === "data-ggpp-ts") delete this.dataset.ggppTs;
      else delete this.attributes[k];
    },
    matches(sel) {
      for (const raw of sel.split(",")) {
        const p = raw.trim();
        if (p === "section[data-test-id='user-query']" && this.attributes["data-test-id"] === "user-query") return true;
        if (p === "section[data-test-id='model-response']" && this.attributes["data-test-id"] === "model-response") return true;
        if (p === "div.conversation-container" && this.classList.contains("conversation-container")) return true;
        if (p === ".model-text" && this.classList.contains("model-text")) return true;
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
    append(child) { child.parentNode = this; this.children.push(child); },
    cloneNode() { cloneCalls++; return mkNode(tag, attrs); },
    getBoundingClientRect() { rectCalls++; return { left: attrs.left ?? 0, right: 400, top: 0, bottom: 40, width: 400, height: 40 }; },
  };
  return node;
}

const turn = mkNode("div", { class: "conversation-container", id: "turn_aabbccddeeff" });
const userEl = mkNode("section", { "data-test-id": "user-query", text: "" });
const modelEl = mkNode("section", { "data-test-id": "model-response", "data-response-id": "r_aabbccddeeff", text: "Reply" });
const modelText = mkNode("div", { class: "model-text", left: 48, text: "Reply" });
modelEl.append(modelText);
turn.append(userEl);
turn.append(modelEl);

const msgList = [
  { role: "user", el: userEl },
  { role: "model", el: modelEl },
];
const scrollerEl = mkNode("div", { class: "scroller" });

globalThis.document = {
  hidden: false,
  documentElement: { lang: "en-US" },
  body: mkNode("body"),
  addEventListener: (ev, fn) => {
    const arr = docListeners.get(ev) ?? [];
    arr.push(fn);
    docListeners.set(ev, arr);
  },
  removeEventListener: () => {},
  querySelectorAll: () => [],
};
globalThis.window = {
  addEventListener: (ev, fn) => winListeners.set(ev, fn),
  removeEventListener: () => {},
  setTimeout: (fn) => setTimeout(fn, 0),
};
globalThis.requestAnimationFrame = (fn) => { fn(0); return 1; };

const gemini = {
  SEL: {
    conversationTurn: "div.conversation-container",
    userQuery: "section[data-test-id='user-query']",
    modelResponse: "section[data-test-id='model-response']",
    modelText: ".model-text",
    thoughts: ".thoughts",
    userBubble: ".user-bubble",
    conversationLink: "",
  },
  route: () => ({ conversationId: "conv-perf" }),
  isGenerating: () => false,
  messages: () => [...msgList],
  messageText: (el) => el.textContent,
  qa: (sel) => {
    if (sel.includes("user-query")) return [userEl];
    if (sel.includes("model-response")) return [modelEl];
    return [];
  },
  q: () => null,
  scroller: () => { scrollerCalls++; return scrollerEl; },
  editor: () => null,
  watch: () => () => {},
  responseId: (el) => el.getAttribute("data-response-id"),
};

const ctx = {
  settings: { showDate: false },
  signal: new AbortController().signal,
  css: () => {},
  cleanup: () => {},
  setTimeout: (fn) => setTimeout(fn, 0),
  setInterval: (fn) => { intervalFn = fn; return 1; },
  emit: () => {},
  use: () => gemini,
  on: () => {},
  data: {
    get: async (k) => (k === "stamps" ? { r_aabbccddeeff: now - 5000 } : {}),
    set: async () => {},
  },
};

const { mock } = await import("bun:test");
const { dirname, resolve } = await import("node:path");
const here = dirname(process.env.MT_INDEX);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin(d) { return d; } }));
const mod = await import(process.env.MT_INDEX);
await mod.default.start(ctx);
await new Promise((r) => setTimeout(r, 10));

// 1. Typing keydown must not call gemini.scroller()
const scrollerBeforeTyping = scrollerCalls;
for (const fn of docListeners.get("keydown") ?? []) {
  fn({ type: "keydown", key: "a", target: document.body });
  fn({ type: "keydown", key: "b", target: document.body });
}
const scrollerAfterTyping = scrollerCalls;

// 2. First relabel measures layout and sets --ggpp-ts-start; second relabel hits cache with 0 styleWrites & 0 rectCalls
intervalFn();
const styleWritesAfterFirst = styleWrites;
const rectCallsAfterFirst = rectCalls;
const cloneCallsAfterFirst = cloneCalls;

intervalFn();
const styleWritesAfterSecond = styleWrites;
const rectCallsAfterSecond = rectCalls;
const cloneCallsAfterSecond = cloneCalls;

// 3. ArrowUp sets userScrolledSinceRoute, subsequent wheel does not call scroller()
const scrollerBeforeArrow = scrollerCalls;
for (const fn of docListeners.get("keydown") ?? []) {
  fn({ type: "keydown", key: "ArrowUp", target: document.body });
}
const scrollerAfterArrow = scrollerCalls;
for (const fn of docListeners.get("wheel") ?? []) {
  fn({ type: "wheel", target: scrollerEl });
}
const scrollerAfterWheel = scrollerCalls;

console.log(JSON.stringify({
  typingScrollerDelta: scrollerAfterTyping - scrollerBeforeTyping,
  secondRelabelStyleDelta: styleWritesAfterSecond - styleWritesAfterFirst,
  secondRelabelRectDelta: rectCallsAfterSecond - rectCallsAfterFirst,
  secondRelabelCloneDelta: cloneCallsAfterSecond - cloneCallsAfterFirst,
  arrowScrollerDelta: scrollerAfterArrow - scrollerBeforeArrow,
  wheelAfterScrollDelta: scrollerAfterWheel - scrollerAfterArrow,
  modelStartStyle: modelEl.style.getPropertyValue("--ggpp-ts-start"),
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, MT_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.typingScrollerDelta).toBe(0);
    expect(out.secondRelabelStyleDelta).toBe(0);
    expect(out.secondRelabelRectDelta).toBe(0);
    expect(out.secondRelabelCloneDelta).toBe(1); // single cleanText check on empty userEl, no second pass
    expect(out.arrowScrollerDelta).toBe(1);
    expect(out.wheelAfterScrollDelta).toBe(0);
    expect(out.modelStartStyle).toBe("48px");
  });

  test("Issue 4: rejects Base UI React useId collision, repeated-prompt occ-0 collision, and stale inflight start", () => {
    const target = resolve(here, "./index.ts");
    const driver = `
// Yesterday 2026-12-16 20:39:00 vs Today 2026-12-17 22:06:00 local time
const dec16 = new Date(2026, 11, 16, 20, 39, 0, 0).getTime();
let now = new Date(2026, 11, 17, 22, 6, 0, 0).getTime();
Date.now = () => now;
const listeners = new Map();
const dataStore = new Map();

function mkNode(tag, attrs = {}) {
  const node = {
    tagName: tag.toUpperCase(),
    id: attrs.id || "",
    className: attrs.class || "",
    attributes: { ...attrs },
    dataset: {},
    style: {
      props: new Map(),
      getPropertyValue(k) { return this.props.get(k) ?? ""; },
      setProperty(k, v) { this.props.set(k, v); },
      removeProperty(k) { this.props.delete(k); },
    },
    textContent: attrs.text || "",
    children: [],
    parentNode: null,
    get parentElement() { return this.parentNode; },
    get isConnected() { return true; },
    get classList() {
      return {
        contains: (c) => node.className.split(/\\s+/).includes(c),
        add: () => {},
        remove: () => {},
        toggle: () => {},
      };
    },
    getAttribute(k) {
      if (k === "id") return this.id || null;
      if (k === "data-ggpp-ts") return this.dataset.ggppTs ?? null;
      if (k === "data-ggpp-duration-ms") return this.dataset.ggppDurationMs ?? null;
      return this.attributes[k] ?? null;
    },
    setAttribute(k, v) {
      if (k === "id") this.id = String(v);
      else if (k === "data-ggpp-ts") this.dataset.ggppTs = String(v);
      else if (k === "data-ggpp-duration-ms") this.dataset.ggppDurationMs = String(v);
      else this.attributes[k] = String(v);
    },
    removeAttribute(k) {
      if (k === "data-ggpp-ts") delete this.dataset.ggppTs;
      else if (k === "data-ggpp-duration-ms") delete this.dataset.ggppDurationMs;
      else delete this.attributes[k];
    },
    matches(sel) {
      if (!sel) return false;
      for (const raw of sel.split(",")) {
        const p = raw.trim();
        if (p === "section[data-test-id='user-query']" && this.attributes["data-test-id"] === "user-query") return true;
        if (p === "section[data-test-id='model-response']" && this.attributes["data-test-id"] === "model-response") return true;
        if (p === "div.conversation-container" && this.classList.contains("conversation-container")) return true;
        if (p === "[data-model-response-turn-id]" && this.attributes["data-model-response-turn-id"] !== undefined) return true;
        if (p === "[id*='r_']" && this.id.includes("r_")) return true;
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
    append(child) { child.parentNode = this; this.children.push(child); },
    getBoundingClientRect: () => ({ left: 0, right: 400, top: 0, bottom: 40, width: 400, height: 40 }),
  };
  return node;
}

// Earlier Dec 16 turn with prompt "继续"
const turn1 = mkNode("div", { class: "conversation-container" });
const user1 = mkNode("section", { "data-test-id": "user-query", text: "继续" });
const model1 = mkNode("section", { "data-test-id": "model-response", text: "Old reply" });
turn1.append(user1);
turn1.append(model1);

// New Dec 17 turn with repeated prompt "继续", Base UI id="base-ui-_r_1a_" BEFORE real turn ID
const turn2 = mkNode("div", { class: "conversation-container" });
const user2 = mkNode("section", { "data-test-id": "user-query", text: "继续" });
const model2 = mkNode("section", { "data-test-id": "model-response", text: "Fresh reply" });
const baseUiThought = mkNode("button", { id: "base-ui-_r_1a_", text: "Thought for 11s" });
const realBody = mkNode("div", { "data-model-response-turn-id": "r_2233445566778899", text: "Fresh reply" });
model2.append(baseUiThought);
model2.append(realBody);
turn2.append(user2);
turn2.append(model2);

const msgList = [
  { role: "user", el: user1 },
  { role: "model", el: model1 },
  { role: "user", el: user2 },
  { role: "model", el: model2 },
];
let generating = false;

globalThis.document = {
  hidden: false,
  documentElement: { lang: "en-US" },
  body: mkNode("body"),
  addEventListener: () => {},
  removeEventListener: () => {},
  querySelectorAll: () => [],
};
globalThis.window = {
  addEventListener: () => {},
  removeEventListener: () => {},
  setTimeout: (fn) => setTimeout(fn, 0),
};
globalThis.requestAnimationFrame = (fn) => { fn(0); return 0; };

const gemini = {
  SEL: {
    conversationTurn: "div.conversation-container",
    userQuery: "section[data-test-id='user-query']",
    modelResponse: "section[data-test-id='model-response']",
    conversationLink: "",
  },
  route: () => ({ conversationId: "conv-island-ts" }),
  isGenerating: () => generating,
  messages: () => [...msgList],
  messageText: (el) => el.textContent,
  qa: (sel) => {
    if (sel.includes("user-query")) return msgList.filter((m) => m.role === "user").map((m) => m.el);
    if (sel.includes("model-response")) return msgList.filter((m) => m.role === "model").map((m) => m.el);
    return [];
  },
  q: () => null,
  scroller: () => null,
  watch: () => () => {},
  // Simulate gemini.responseId returning a Base UI useId when [data-model-response-turn-id] hadn't mounted yet
  responseId: (el) => (el === model2 ? "base-ui-_r_1a_" : null),
};

const { mock } = await import("bun:test");
const { dirname, resolve } = await import("node:path");
const here = dirname(process.env.MT_INDEX);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin(d) { return d; } }));
const mod = await import(process.env.MT_INDEX);

// Pre-seed Dec 16 timestamps under Base UI ID, occurrence-0 repeated prompt fallback, AND stale inflight key
const u0Key = mod.buildUserFallbackKey("conv-island-ts", "继续", 0);
const m0Key = mod.buildModelFallbackKey({ conversationId: "conv-island-ts", pairedUserFallbackKey: u0Key, subModelIndex: 0 });
dataStore.set("stamps", {
  "base-ui-_r_1a_": dec16,
  [u0Key]: dec16 - 1000,
  [m0Key]: dec16,
  "conv-island-ts:__inflight_m__": dec16,
  "conv-island-ts:__inflight_u__": dec16 - 1000,
});
dataStore.set("endStamps", {
  "base-ui-_r_1a_": dec16 + 20_000,
  [m0Key]: dec16 + 20_000,
});

const ctx = {
  settings: { showDate: true },
  signal: new AbortController().signal,
  css: () => {},
  cleanup: () => {},
  setTimeout: (fn) => setTimeout(fn, 0),
  setInterval: () => 0,
  emit: () => {},
  use: () => gemini,
  on: (ev, fn) => listeners.set(ev, fn),
  data: {
    get: async (k, def) => (dataStore.has(k) ? dataStore.get(k) : def),
    set: async (k, v) => { dataStore.set(k, v); },
  },
};

await mod.default.start(ctx);
await new Promise((r) => setTimeout(r, 20));

// Now finish reply 2 at 22:06:20 WITHOUT response-start (testing stale inflight_m guard!)
now += 20_000;
listeners.get("gemini:response-end")?.({ conversationId: "conv-island-ts", duration: 20_000 });
await new Promise((r) => setTimeout(r, 20));

console.log(JSON.stringify({
  m1Ts: model1.dataset.ggppTs ?? null,
  m2Ts: model2.dataset.ggppTs ?? null,
  m2Dur: Number(model2.dataset.ggppDurationMs ?? 0),
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, MT_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.m1Ts).toContain("20:39");
    expect(out.m2Ts).toContain("22:06");
    expect(out.m2Ts).not.toContain("20:39");
    expect(out.m2Ts).not.toContain("Dec 16");
    expect(out.m2Dur).toBe(20_000);
  });

  test("Issue B: purges persisted framework-ID keys and corrupted 7h endStamps on load and persists cleaned maps", () => {
    const target = resolve(dirname(fileURLToPath(import.meta.url)), "index.ts");
    const driver = `
const dataStore = new Map();
const t0 = new Date("2026-12-17T14:40:05.000Z").getTime();
const sevenHoursMs = (7 * 3600 + 34 * 60 + 55) * 1000;
Date.now = () => t0 + sevenHoursMs + 60_000;

function mkNode(tag, opts = {}) {
  const attrs = { ...opts };
  delete attrs.text;
  delete attrs.class;
  const node = {
    tagName: tag.toUpperCase(),
    id: opts.id || "",
    className: opts.class || "",
    textContent: opts.text || "",
    dataset: {},
    style: {
      _m: new Map(),
      getPropertyValue(k) { return this._m.get(k) ?? ""; },
      setProperty(k, v) { this._m.set(k, v); },
      removeProperty(k) { this._m.delete(k); },
    },
    children: [],
    parentNode: null,
    isConnected: true,
    getAttribute(k) { return attrs[k] ?? null; },
    matches(sel) {
      if (sel.includes("user-query")) return attrs["data-test-id"] === "user-query";
      if (sel.includes("model-response")) return attrs["data-test-id"] === "model-response";
      if (sel.includes("conversation-container")) return this.className.includes("conversation-container");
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
    append(child) { child.parentNode = this; this.children.push(child); },
    getBoundingClientRect: () => ({ left: 0, right: 400, top: 0, bottom: 40, width: 400, height: 40 }),
  };
  return node;
}

const turn1 = mkNode("div", { class: "conversation-container" });
const model1 = mkNode("section", { "data-test-id": "model-response", "data-model-response-turn-id": "r_abcdef1234567890", text: "Corrupt 7h reply" });
turn1.append(model1);

const turn2 = mkNode("div", { class: "conversation-container" });
const model2 = mkNode("section", { "data-test-id": "model-response", "data-model-response-turn-id": "r_1122334455667788", text: "Valid 15s reply" });
turn2.append(model2);

const msgList = [
  { role: "model", el: model1 },
  { role: "model", el: model2 },
];

globalThis.document = {
  hidden: false,
  documentElement: { lang: "en-US" },
  body: mkNode("body"),
  addEventListener: () => {},
  removeEventListener: () => {},
  querySelectorAll: () => [],
};
globalThis.window = {
  addEventListener: () => {},
  removeEventListener: () => {},
  setTimeout: (fn) => setTimeout(fn, 0),
};
globalThis.requestAnimationFrame = (fn) => { fn(0); return 0; };

const gemini = {
  SEL: {
    conversationTurn: "div.conversation-container",
    userQuery: "section[data-test-id='user-query']",
    modelResponse: "section[data-test-id='model-response']",
    conversationLink: "",
  },
  route: () => ({ conversationId: "conv-sanitize-ts" }),
  isGenerating: () => false,
  messages: () => [...msgList],
  messageText: (el) => el.textContent,
  qa: (sel) => (sel.includes("model-response") ? [model1, model2] : []),
  q: () => null,
  scroller: () => null,
  watch: () => () => {},
  responseId: (el) => (el === model1 ? "r_abcdef1234567890" : "r_1122334455667788"),
};

const { mock } = await import("bun:test");
const { dirname, resolve } = await import("node:path");
const here = dirname(process.env.MT_INDEX);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin(d) { return d; } }));
const mod = await import(process.env.MT_INDEX);

const saved = {};
dataStore.set("stamps", {
  "base-ui-_r_1a_": t0,
  "base-ui-_r_1a_:m": t0,
  "_r_2b_": t0,
  "model-response-0": t0,
  "r_abcdef1234567890": t0,
  "r_1122334455667788": t0 + 60_000,
  "r_9988776655443322": t0 + 120_000,
});
dataStore.set("endStamps", {
  "base-ui-_r_1a_": t0 + 10_000,
  "r_abcdef1234567890": t0 + sevenHoursMs,
  "r_1122334455667788": t0 + 75_000,
  "r_9988776655443322": t0 + 100_000,
});

const ctx = {
  settings: { showDate: true },
  signal: new AbortController().signal,
  css: () => {},
  cleanup: () => {},
  setTimeout: (fn) => setTimeout(fn, 0),
  setInterval: () => 0,
  emit: () => {},
  use: () => gemini,
  on: () => {},
  data: {
    get: async (k, def) => (dataStore.has(k) ? dataStore.get(k) : def),
    set: async (k, v) => { saved[k] = v; dataStore.set(k, v); },
  },
};

await mod.default.start(ctx);
await new Promise((r) => setTimeout(r, 30));

console.log(JSON.stringify({
  savedStampsKeys: Object.keys(saved.stamps || {}),
  savedEndStampsKeys: Object.keys(saved.endStamps || {}),
  m1Ts: model1.dataset.ggppTs ?? null,
  m1Dur: model1.dataset.ggppDurationMs ?? null,
  m2Ts: model2.dataset.ggppTs ?? null,
  m2Dur: model2.dataset.ggppDurationMs ?? null,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, MT_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.savedStampsKeys).not.toContain("base-ui-_r_1a_");
    expect(out.savedStampsKeys).not.toContain("base-ui-_r_1a_:m");
    expect(out.savedStampsKeys).not.toContain("_r_2b_");
    expect(out.savedStampsKeys).not.toContain("model-response-0");
    expect(out.savedStampsKeys).toContain("r_abcdef1234567890");
    expect(out.savedStampsKeys).toContain("r_1122334455667788");

    expect(out.savedEndStampsKeys).not.toContain("base-ui-_r_1a_");
    expect(out.savedEndStampsKeys).not.toContain("r_abcdef1234567890");
    expect(out.savedEndStampsKeys).not.toContain("r_9988776655443322");
    expect(out.savedEndStampsKeys).toContain("r_1122334455667788");

    expect(out.m1Ts).not.toContain(" - ");
    expect(out.m1Dur).toBeNull();
    expect(out.m2Ts).toContain(" - ");
    expect(out.m2Dur).toBe("15000");
  });

  test("cancels 300ms applyEnd and purges premature 17:54 - 17:58 endStamps when an unsettled turn resumes", () => {
    const target = resolve(dirname(fileURLToPath(import.meta.url)), "index.ts");
    const driver = `
let now = new Date(2026, 11, 22, 17, 54, 0, 0).getTime();
Date.now = () => now;
let generating = false;
const listeners = new Map();
const dataStore = new Map();

function makeEl(tag, attrs = {}) {
  const el = {
    tagName: tag.toUpperCase(),
    id: attrs.id || "",
    className: "",
    textContent: attrs.text || "",
    dataset: {},
    attributes: { ...attrs },
    style: { setProperty() {}, removeProperty() {} },
    isConnected: true,
    parentElement: null,
    children: [],
    getAttribute(k) { return k in this.attributes ? String(this.attributes[k]) : null; },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    removeAttribute(k) { delete this.attributes[k]; },
    hasAttribute(k) { return k in this.attributes; },
    matches(sel) {
      if (sel.includes("user-query")) return tag === "user-query";
      if (sel.includes("model-response")) return tag === "section";
      return false;
    },
    closest() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { left: 0, right: 600, top: 0, bottom: 40, width: 600, height: 40 }; },
    offsetWidth: 600,
  };
  return el;
}

const user1 = makeEl("user-query", { id: "u_1", text: "Fix button hover" });
const model1 = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "settled", text: "Working..." });
const msgList = [{ role: "user", el: user1 }, { role: "model", el: model1 }];

globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  getComputedStyle: () => ({ display: "block", visibility: "visible", paddingLeft: "0px", paddingRight: "0px" }),
};
globalThis.document = {
  hidden: false,
  documentElement: { clientWidth: 1000 },
  addEventListener() {},
  removeEventListener() {},
  querySelectorAll() { return []; },
  querySelector() { return null; },
};
globalThis.MutationObserver = class { observe() {} disconnect() {} };

const { mock } = await import("bun:test");
const { dirname, resolve } = await import("node:path");
const here = dirname(process.env.MT_INDEX);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin(d) { return d; } }));
const mod = await import(process.env.MT_INDEX);

const saved = {};
const gemini = {
  SEL: {
    userQuery: "user-query",
    userText: ".query-text",
    modelText: ".markdown",
    conversationTurn: ".conversation-container",
    conversationRow: ".conv-row",
    conversationLink: "a",
    modelResponse: "section[data-test-id='model-response']",
    responseActions: "[data-testid='chat-response-action-bar']",
    error: ".error-message",
    sendButton: "[data-test-id='send-button']",
  },
  route: () => ({ conversationId: "conv-handed-off" }),
  isGenerating: () => generating,
  messages: () => [...msgList],
  messageText: (el) => el.textContent,
  qa: (sel) => (sel.includes("user-query") ? [user1] : sel.includes("model-response") ? [model1] : []),
  q: () => null,
  scroller: () => null,
  watch: () => () => {},
  responseId: (el) => (el === model1 ? "r_aaaa111122223333" : null),
};

await mod.default.start({
  settings: { showDate: false },
  signal: new AbortController().signal,
  css: () => {},
  cleanup: () => {},
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  setInterval: () => 0,
  emit: () => {},
  use: () => gemini,
  on: (ev, fn) => { listeners.set(ev, fn); },
  data: {
    get: async (k, def) => (dataStore.has(k) ? dataStore.get(k) : def),
    set: async (k, v) => { saved[k] = v; dataStore.set(k, v); },
  },
});

const tStart = now;
listeners.get("gemini:send")();
generating = true;
model1.setAttribute("data-turn-status", "streaming");
listeners.get("gemini:response-start")({ conversationId: "conv-handed-off", startedAt: tStart, resumed: false });

// Premature response-end at 17:58 (e.g. HANDED_OFF briefly flipped data-turn-status="settled" without action bar)
now = tStart + 4 * 60_000;
generating = false;
model1.setAttribute("data-turn-status", "settled");
listeners.get("gemini:response-end")({ conversationId: "conv-handed-off", duration: 240_000, startedAt: tStart });
const prematureTs = model1.dataset.ggppTs;

// Resume within 100ms (< 300ms applyEnd retry!) and flip data-turn-status="pending"
now += 100;
generating = true;
model1.setAttribute("data-turn-status", "pending");
listeners.get("gemini:response-start")({ conversationId: "conv-handed-off", startedAt: tStart, resumed: true });

// Wait 360ms so the cancelled 300ms applyEnd would have fired if not cancelled, then simulate brief generating=false dip while data-turn-status="pending"
await new Promise((r) => setTimeout(r, 360));
generating = false;
await new Promise((r) => setTimeout(r, 140));

console.log(JSON.stringify({
  prematureTs,
  resumedTs: model1.dataset.ggppTs ?? null,
  resumedDur: model1.dataset.ggppDurationMs ?? null,
  savedEndKeys: Object.keys(saved.endStamps || {}),
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, MT_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.prematureTs).toContain("17:54 - 17:58");
    expect(out.resumedTs).toBe("17:54");
    expect(out.resumedDur).toBeNull();
    expect(out.savedEndKeys).not.toContain("r_aaaa111122223333");
  });

  test("v0.2.264: multi-step ~2h / 20m MCP turns render full 18:42 - 20:42 range despite 9.6s final RPC e2eMs/turnDuration/doneBadge, and self-heal poisoned 18:42 - 18:43 endStamps", () => {
    const target = resolve(dirname(fileURLToPath(import.meta.url)), "index.ts");
    const driver = `
const tStart = new Date(2026, 11, 26, 18, 42, 54, 0).getTime(); // 18:42:54 local
const tEnd2h = new Date(2026, 11, 26, 20, 42, 0, 0).getTime();  // 20:42:00 local (~2h!)
const tEnd20m = new Date(2026, 11, 26, 19, 2, 0, 0).getTime();  // 19:02:00 local (~19m 6s)
let now = tStart;
Date.now = () => now;
let generating = false;
const listeners = new Map();
const dataStore = new Map([
  ["stamps", { "r_1111222233334444": tStart, "r_2222333344445555": tStart }],
  ["endStamps", {
    "r_1111222233334444": tEnd20m,
    "r_2222333344445555": tStart + 9600, // previously poisoned 18:43:04!
  }],
]);

function makeEl(tag, attrs = {}) {
  const el = {
    tagName: tag.toUpperCase(),
    id: attrs.id || "",
    className: attrs.className || "",
    textContent: attrs.text || "",
    dataset: {},
    attributes: { ...attrs },
    style: { setProperty() {}, removeProperty() {} },
    isConnected: true,
    parentElement: null,
    children: [],
    _doneBadge: null,
    getAttribute(k) { return k in this.attributes ? String(this.attributes[k]) : null; },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    removeAttribute(k) { delete this.attributes[k]; },
    hasAttribute(k) { return k in this.attributes; },
    matches(sel) {
      if (sel.includes("user-query")) return tag === "user-query";
      if (sel.includes("model-response")) return tag === "section";
      return false;
    },
    closest() { return null; },
    querySelector(sel) {
      if (sel.includes("ggpp-response-timer")) return this._doneBadge;
      return null;
    },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { left: 0, right: 600, top: 0, bottom: 40, width: 600, height: 40 }; },
    offsetWidth: 600,
  };
  return el;
}

function attachMcpFiber(el, id, startMs, respMicrosStr = null) {
  const turnRec = {
    id,
    timestamp: new Date(startMs).toISOString(),
    parentTurnIdentifiers: { parentRequestId: "r_prev", parentResponseId: "rc_prev" },
    response: {
      ...(respMicrosStr ? { responseTimestampMicros: respMicrosStr } : {}),
      finalToolInvocations: [{ toolProcessingState: { toolId: "custom_mcp__webcodex:run_shell" } }],
    },
  };
  const xo = {
    turnId: id,
    requestId: id,
    timestampMs: startMs,
    isSettled: true,
    toolsDebugOutput: JSON.stringify({ e2eMs: 9600 }),
  };
  el.__reactFiber$neon = {
    memoizedProps: {},
    return: { memoizedProps: { value: xo }, updateQueue: { memoCache: { data: [[turnRec, xo]] } }, return: null },
  };
}

// 1) Reloaded turn where endStamps has real 19:02 while a poisoned 9.6s doneBadge is in DOM -> keeps 18:42 - 19:02 & emits 1146000ms!
const u1 = makeEl("user-query", { id: "u_keep_20m", text: "Prompt 1" });
const m1 = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "settled", text: "Released Arc Match" });
attachMcpFiber(m1, "r_1111222233334444", tStart);
m1._doneBadge = { dataset: { state: "done", elapsedMs: "9600", timerSource: "fallback" }, getAttribute: () => "fallback" };

// 2) Reloaded turn previously poisoned to 18:42 - 18:43 (tStart + 9600), with Relay responseTimestampMicros = 20:42 -> heals to 18:42 - 20:42!
const u2 = makeEl("user-query", { id: "u_relay_heal", text: "Prompt 2" });
const m2 = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "settled", text: "Relay 2h turn" });
attachMcpFiber(m2, "r_2222333344445555", tStart, String(tEnd2h * 1000));

// 3) Live ~2h MCP turn finishing with turnDuration: 9600 & duration: tEnd2h - tStart -> stamps 18:42 - 20:42 (never 18:42 - 18:43)!
const u3 = makeEl("user-query", { id: "u_live_2h", text: "Prompt 3" });
const m3 = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "streaming", text: "Live 2h turn" });
attachMcpFiber(m3, "r_3333444455556666", tStart);

const msgList = [
  { role: "user", el: u1 }, { role: "model", el: m1 },
  { role: "user", el: u2 }, { role: "model", el: m2 },
  { role: "user", el: u3 }, { role: "model", el: m3 },
];

globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  getComputedStyle: () => ({ display: "block", visibility: "visible", paddingLeft: "0px", paddingRight: "0px" }),
};
globalThis.document = {
  hidden: false,
  documentElement: { clientWidth: 1000 },
  addEventListener() {},
  removeEventListener() {},
  querySelectorAll() { return []; },
  querySelector() { return null; },
};
globalThis.MutationObserver = class { observe() {} disconnect() {} };

const { mock } = await import("bun:test");
const { dirname, resolve } = await import("node:path");
const here = dirname(process.env.MT_INDEX);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin(d) { return d; } }));
const mod = await import(process.env.MT_INDEX);

const gemini = {
  SEL: {
    userQuery: "user-query",
    userText: ".query-text",
    modelText: ".markdown",
    conversationTurn: ".conversation-container",
    conversationRow: ".conv-row",
    conversationLink: "a",
    modelResponse: "section[data-test-id='model-response']",
    responseActions: "[data-testid='chat-response-action-bar']",
    error: ".error-message",
    sendButton: "[data-test-id='send-button']",
  },
  route: () => ({ conversationId: "conv-mcp-264" }),
  isGenerating: () => generating,
  messages: () => [...msgList],
  messageText: (el) => el.textContent,
  qa: (sel) => (sel.includes("user-query") ? [u1, u2, u3] : sel.includes("model-response") ? [m1, m2, m3] : []),
  q: () => null,
  scroller: () => null,
  watch: () => () => {},
  responseId: (el) => (el === m1 ? "r_1111222233334444" : el === m2 ? "r_2222333344445555" : el === m3 ? "r_3333444455556666" : null),
};

await mod.default.start({
  settings: { showDate: false },
  signal: new AbortController().signal,
  css: () => {},
  cleanup: () => {},
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  setInterval: () => 0,
  emit: () => {},
  use: () => gemini,
  on: (ev, fn) => { listeners.set(ev, fn); },
  data: {
    get: async (k, def) => (dataStore.has(k) ? dataStore.get(k) : def),
    set: async (k, v) => { dataStore.set(k, v); },
  },
});

await new Promise((r) => setTimeout(r, 90));

listeners.get("gemini:send")();
generating = true;
listeners.get("gemini:response-start")({ conversationId: "conv-mcp-264", startedAt: tStart, turnStartedAt: tStart, responseEl: m3 });
now = tEnd2h;
generating = false;
m3.setAttribute("data-turn-status", "settled");
listeners.get("gemini:response-end")({
  conversationId: "conv-mcp-264",
  responseEl: m3,
  responseId: "r_3333444455556666",
  startedAt: tStart,
  duration: tEnd2h - tStart,
  turnStartedAt: tEnd2h - 9600,
  turnDuration: 9600,
});

console.log(JSON.stringify({
  m1Ts: m1.dataset.ggppTs,
  m1Dur: m1.dataset.ggppDurationMs,
  m2Ts: m2.dataset.ggppTs,
  m3Ts: m3.dataset.ggppTs,
  m3Dur: m3.dataset.ggppDurationMs,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, MT_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.m1Ts).toBe("18:42 - 19:02");
    expect(Number(out.m1Dur)).toBe(tEndDiff(18, 42, 54, 19, 2, 0));
    expect(out.m2Ts).toBe("18:42 - 20:42");
    expect(out.m3Ts).toBe("18:42 - 20:42");
    expect(Number(out.m3Dur)).toBe(tEndDiff(18, 42, 54, 20, 42, 0));

    function tEndDiff(h1: number, m1: number, s1: number, h2: number, m2: number, s2: number) {
      return ((h2 - h1) * 3600 + (m2 - m1) * 60 + (s2 - s1)) * 1000;
    }
  });

  test("v0.2.267: purges future end timestamps (23:25 - Dec 28 00:10 at 23:41) and clamps leaked prior-turn durations to now", () => {
    const target = resolve(here, "./index.ts");
    const driver = `
const t2325 = new Date(2026, 11, 27, 23, 25, 0).getTime();
const t2341 = new Date(2026, 11, 27, 23, 41, 0).getTime();
const tFuture0010 = new Date(2026, 11, 28, 0, 10, 0).getTime();
let now = t2341;
Date.now = () => now;

const dataStore = new Map([
  ["stamps", { "conv-future-267:t:r_future_poison": t2325 }],
  ["endStamps", { "conv-future-267:t:r_future_poison": tFuture0010 }],
]);
const listeners = new Map();

function makeEl(tag, attrs = {}) {
  const attrMap = new Map(Object.entries(attrs).filter(([k]) => k !== "text"));
  const el = {
    tagName: tag.toUpperCase(),
    id: attrs.id || "",
    className: "",
    textContent: attrs.text || "",
    dataset: {},
    style: {},
    parentElement: null,
    isConnected: true,
    classList: { add() {}, remove() {}, contains() { return false; } },
    getAttribute: (n) => attrMap.get(n) ?? null,
    setAttribute: (n, v) => {
      attrMap.set(n, String(v));
      if (n.startsWith("data-")) {
        const camel = n.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        el.dataset[camel] = String(v);
      }
    },
    removeAttribute: (n) => { attrMap.delete(n); },
    getBoundingClientRect: () => ({ top: 80, left: 40, right: 640, bottom: 160, width: 600, height: 80 }),
    querySelector: (sel) => {
      if (sel.includes("chat-response-action-bar")) return { isConnected: true };
      return null;
    },
    querySelectorAll: () => [],
    closest: () => null,
  };
  return el;
}

function attachFiber(el, id, startMs) {
  const turnRec = {
    id,
    timestamp: new Date(startMs).toISOString(),
    response: { finalResponse: true },
  };
  const xo = { turnId: id, requestId: id, timestampMs: startMs, isSettled: true };
  el.__reactFiber$neon = {
    memoizedProps: {},
    return: { memoizedProps: { value: xo }, updateQueue: { memoCache: { data: [[turnRec, xo]] } }, return: null },
  };
}

const u1 = makeEl("user-query", { id: "u_2325", text: "Plan Q1 launch" });
const m1 = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "settled", text: "锁定了一月内完成上线的详细研发实施计划。" });
attachFiber(m1, "r_future_poison", t2325);

const u2 = makeEl("user-query", { id: "u_live_2325", text: "Follow-up" });
const m2 = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "settled", text: "Live turn finishing at 23:41" });
attachFiber(m2, "r_live_clamp", t2325);

const msgList = [
  { role: "user", el: u1 }, { role: "model", el: m1 },
  { role: "user", el: u2 }, { role: "model", el: m2 },
];

globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  getComputedStyle: () => ({ display: "block", visibility: "visible", paddingLeft: "0px", paddingRight: "0px" }),
};
globalThis.document = {
  hidden: false,
  documentElement: { clientWidth: 1000 },
  addEventListener() {},
  removeEventListener() {},
  querySelectorAll() { return []; },
  querySelector() { return null; },
};
globalThis.MutationObserver = class { observe() {} disconnect() {} };

const { mock } = await import("bun:test");
const { dirname, resolve } = await import("node:path");
const here = dirname(process.env.MT_INDEX);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin(d) { return d; } }));
const mod = await import(process.env.MT_INDEX);

const gemini = {
  SEL: {
    userQuery: "user-query",
    userText: ".query-text",
    modelText: ".markdown",
    conversationTurn: ".conversation-container",
    conversationRow: ".conv-row",
    conversationLink: "a",
    modelResponse: "section[data-test-id='model-response']",
    responseActions: "[data-testid='chat-response-action-bar']",
    error: ".error-message",
    sendButton: "[data-test-id='send-button']",
  },
  route: () => ({ conversationId: "conv-future-267" }),
  isGenerating: () => false,
  messages: () => [...msgList],
  messageText: (el) => el.textContent,
  qa: (sel) => (sel.includes("user-query") ? [u1, u2] : sel.includes("model-response") ? [m1, m2] : []),
  q: () => null,
  scroller: () => null,
  watch: () => () => {},
  responseId: (el) => (el === m1 ? "r_future_poison" : el === m2 ? "r_live_clamp" : null),
};

await mod.default.start({
  settings: { showDate: false },
  signal: new AbortController().signal,
  css: () => {},
  cleanup: () => {},
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  setInterval: () => 0,
  emit: () => {},
  use: () => gemini,
  on: (ev, fn) => { listeners.set(ev, fn); },
  data: {
    get: async (k, def) => (dataStore.has(k) ? dataStore.get(k) : def),
    set: async (k, v) => { dataStore.set(k, v); },
  },
});

await new Promise((r) => setTimeout(r, 90));

// Emit a leaked 44m 33s duration on m2 (t2325 + 44m 33s = Dec 28 00:10, 29m in the future at 23:41!)
listeners.get("gemini:response-end")({
  conversationId: "conv-future-267",
  responseEl: m2,
  responseId: "r_live_clamp",
  startedAt: t2325 - 39 * 60_000,
  duration: 2_673_000,
});

console.log(JSON.stringify({
  m1Ts: m1.dataset.ggppTs,
  m1StartMs: m1.dataset.ggppStartMs,
  m2Ts: m2.dataset.ggppTs,
  m2Dur: Number(m2.dataset.ggppDurationMs),
  poisonPurged: (dataStore.get("endStamps") ?? {})["conv-future-267:t:r_future_poison"] === undefined,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, MT_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.m1Ts).toBe("23:25");
    expect(Number(out.m1StartMs)).toBeGreaterThan(1_700_000_000_000);
    expect(out.poisonPurged).toBe(true);
    expect(out.m2Ts).toBe("23:25 - 23:41");
    expect(out.m2Dur).toBe(16 * 60_000);
  });

  test("v0.2.268: stamps end timestamp from gemini:response-elsewhere background completions and Main-Chat ClientConversation.timestamp reload", () => {
    const target = resolve(here, "./index.ts");
    const driver = `
const tStart = new Date(2026, 11, 27, 23, 47, 51).getTime();
const tEnd = new Date(2026, 11, 28, 0, 23, 11).getTime(); // Dec 28 00:23:11 (+35m 20s)
let now = tEnd + 60_000;
Date.now = () => now;

const dataStore = new Map();
const listeners = new Map();

function makeEl(tag, attrs = {}) {
  const attrMap = new Map(Object.entries(attrs).filter(([k]) => k !== "text"));
  const el = {
    tagName: tag.toUpperCase(),
    id: attrs.id || "",
    className: "",
    textContent: attrs.text || "",
    dataset: {},
    style: {},
    parentElement: null,
    isConnected: true,
    classList: { add() {}, remove() {}, contains() { return false; } },
    getAttribute: (n) => attrMap.get(n) ?? null,
    setAttribute: (n, v) => {
      attrMap.set(n, String(v));
      if (n.startsWith("data-")) {
        const camel = n.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        el.dataset[camel] = String(v);
      }
    },
    removeAttribute: (n) => { attrMap.delete(n); },
    getBoundingClientRect: () => ({ top: 80, left: 40, right: 640, bottom: 160, width: 600, height: 80 }),
    querySelector: (sel) => (sel.includes("chat-response-action-bar") ? { isConnected: true } : null),
    querySelectorAll: () => [],
    closest: () => null,
  };
  return el;
}

let currentConv = "conv-foreground";
let msgList = [];

globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  getComputedStyle: () => ({ display: "block", visibility: "visible", paddingLeft: "0px", paddingRight: "0px" }),
};
globalThis.document = {
  hidden: false,
  documentElement: { clientWidth: 1000 },
  addEventListener() {},
  removeEventListener() {},
  querySelectorAll() { return []; },
  querySelector() { return null; },
};
globalThis.MutationObserver = class { observe() {} disconnect() {} };

const { mock } = await import("bun:test");
const { dirname, resolve } = await import("node:path");
const hereDir = dirname(process.env.MT_INDEX);
mock.module(resolve(hereDir, "../../shims/types"), () => ({ definePlugin(d) { return d; } }));
const mod = await import(process.env.MT_INDEX);

const gemini = {
  SEL: {
    userQuery: "user-query",
    userText: ".query-text",
    modelText: ".markdown",
    conversationTurn: ".conversation-container",
    conversationRow: ".conv-row",
    conversationLink: "a",
    modelResponse: "section[data-test-id='model-response']",
    responseActions: "[data-testid='chat-response-action-bar']",
    error: ".error-message",
    sendButton: "[data-test-id='send-button']",
  },
  route: () => ({ conversationId: currentConv }),
  isGenerating: () => false,
  messages: () => [...msgList],
  messageText: (el) => el.textContent,
  qa: () => [],
  q: () => null,
  scroller: () => null,
  watch: () => () => {},
  responseId: (el) => el.id || null,
};

await mod.default.start({
  settings: { showDate: true },
  signal: new AbortController().signal,
  css: () => {},
  cleanup: () => {},
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  setInterval: () => 0,
  emit: () => {},
  use: () => gemini,
  on: (ev, fn) => { listeners.set(ev, fn); },
  data: {
    get: async (k, def) => (dataStore.has(k) ? dataStore.get(k) : def),
    set: async (k, v) => { dataStore.set(k, v); },
  },
});

await new Promise((r) => setTimeout(r, 60));

// 1) Background chat finishes via gemini:response-elsewhere while viewing conv-foreground!
listeners.get("gemini:response-elsewhere")({
  conversationId: "conv_bg_268",
  startedAt: tStart,
  duration: tEnd - tStart,
});
const uBg = makeEl("user-query", { id: "u_bg", text: "Fix duplicate blue dot" });
uBg.__reactFiber$neon = { memoizedProps: { value: { turnId: "r_bg_268", timestampMs: tStart, isSettled: true } }, return: null };
const mBg = makeEl("section", { id: "r_bg_268", "data-test-id": "model-response", "data-turn-status": "settled", text: "Fixed in v0.2.267" });
mBg.__reactFiber$neon = { memoizedProps: { value: { turnId: "r_bg_268", timestampMs: tStart, isSettled: true } }, return: null };
currentConv = "conv_bg_268";
msgList = [{ role: "user", el: uBg }, { role: "model", el: mBg }];
listeners.get("gemini:route")({ prev: { conversationId: "conv-foreground" }, route: { conversationId: "conv_bg_268" } });
await new Promise((r) => setTimeout(r, 180));
const bgTs = mBg.dataset.ggppTs;
const bgDur = Number(mBg.dataset.ggppDurationMs);

// 2) Reloaded Main-Chat multi-step MCP turn: ClientConversation.timestamp (e.g. hours later when user opened chat)
// MUST NEVER fabricate end time; authoritative lmPrefixBlocks Completed At + e2eMs recovers genuine 23:47 - 00:23!
const tOpenedHoursLater = tStart + 2 * 3600_000 + 27 * 60_000 + 29_000;
const relayStore = new Map([
  [
    "client:assistant_lamda_ClientConversation:c_conv_reload_268",
    { conversationState: "CLIENT_CONVERSATION_STATE_IDLE", clientIsPending: false, timestamp: new Date(tOpenedHoursLater).toISOString() },
  ],
  [
    "assistant_lamda_Turn:c_conv_reload_268:r_reload_268",
    {
      id: "assistant_lamda_Turn:c_conv_reload_268:r_reload_268",
      conversationId: "c_conv_reload_268",
      timestamp: new Date(tStart).toISOString(),
      response: {
        finalResponse: true,
        responseTimestampMicros: null,
        statusUpdateResponses: [{ toolProcessingState: { toolData: { toolDisplayName: "Webcodex" } } }],
      },
    },
  ],
]);
const relayEnv = { getStore: () => ({ getSource: () => ({ get: (k) => relayStore.get(k) ?? null }) }) };
const uRel = makeEl("user-query", { id: "u_rel", text: "Analyze Firefox Nightly" });
uRel.__reactFiber$neon = { memoizedProps: { value: { turnId: "assistant_lamda_Turn:c_conv_reload_268:r_reload_268", timestampMs: tStart, isSettled: true } }, return: null };
const mRel = makeEl("section", { id: "r_reload_268", "data-test-id": "model-response", "data-turn-status": "settled", text: "GG++ v0.2.267修复计时器与蓝点显示问题。" });
mRel.__reactFiber$neon = {
  memoizedProps: {},
  dependencies: { firstContext: { memoizedValue: { environment: relayEnv }, next: null } },
  return: {
    memoizedProps: {
      value: {
        turnId: "assistant_lamda_Turn:c_conv_reload_268:r_reload_268",
        timestampMs: tStart,
        isSettled: true,
        isLatestTurn: true,
        toolsDebugOutput: JSON.stringify({
          e2eMs: 5100,
          lmPrefixBlocks: ["Completed At: " + new Date(tEnd - 5100).toISOString()],
        }),
      },
    },
    return: null,
  },
};
currentConv = "conv_reload_268";
msgList = [{ role: "user", el: uRel }, { role: "model", el: mRel }];
listeners.get("gemini:route")({ prev: { conversationId: "conv_bg_268" }, route: { conversationId: "conv_reload_268" } });
await new Promise((r) => setTimeout(r, 180));

console.log(JSON.stringify({
  bgTs,
  bgDur,
  reloadTs: mRel.dataset.ggppTs,
  reloadDur: Number(mRel.dataset.ggppDurationMs),
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, MT_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.bgTs).toContain("23:47");
    expect(out.bgTs).toContain("00:23");
    expect(out.bgDur).toBe(2_120_000);
    expect(out.reloadTs).toContain("23:47");
    expect(out.reloadTs).toContain("00:23");
    expect(out.reloadDur).toBe(2_120_000);
  });

  test("v0.2.278: pre-mount response-start never copies hours-old tail model timestamp, and Neon Island user-query (xo===null) self-heals poisoned stamps", async () => {
    const { persistFallbackTimestamp, resolveUserStoredTimestamp } = await import("./helpers");
    const t1244 = new Date(2026, 11, 29, 12, 44, 11, 430).getTime();
    const t1501 = new Date(2026, 11, 29, 15, 1, 23, 256).getTime();

    // 1. resolveUserStoredTimestamp never drags a fresh 15:01 user timestamp back onto a stale 12:44 reply copy
    const guardRes = resolveUserStoredTimestamp({
      stored: t1501,
      isFallback: false,
      inMessageList: true,
      prevTimestamp: t1244,
      nextTimestamp: undefined,
      pairedModelTimestamp: t1244,
    });
    expect(guardRes.corrupted).toBe(false);
    expect(guardRes.timestamp).toBe(t1501);

    // 2. persistFallbackTimestamp overwrites poisoned fallback slot in-place when replacePoisonedValue is supplied
    const fbMap: Record<string, number> = { "conv:u:fb:abc": t1244 - 1000 };
    expect(persistFallbackTimestamp(fbMap, ["conv:u:fb:abc"], ["conv:u:fb:abc"], t1501, t1244 - 1000)).toBe(true);
    expect(fbMap["conv:u:fb:abc"]).toBe(t1501);
    expect(fbMap["conv:u:fb:abc#1"]).toBeUndefined();

    // 3. Full MessageTimestamps + ResponseTimer live pipeline across a 2h17m gap (12:44 -> 15:01):
    //    - gemini:response-start fires BEFORE m1501 mounts (tail model is still settled m1244!)
    //    - Neon Island u1501 sits outside Qa.Provider (xo === null, no data-turn-status)
    //    - Also verifies self-healing of an already-poisoned 12:44 user send stamp in persisted storage!
    const mtTarget = resolve(here, "./index.ts");
    const rtTarget = resolve(here, "../responseTimer/index.ts");
    const driver = `
const t1244 = new Date(2026, 11, 29, 12, 44, 11, 430).getTime();
const t1501 = new Date(2026, 11, 29, 15, 1, 23, 256).getTime();
let now = t1501;
Date.now = () => now;

function makeEl(tag, attrs = {}) {
  const attrMap = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
  const children = [];
  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    id: attrs.id ?? "",
    textContent: attrs.text ?? "",
    innerText: attrs.text ?? "",
    dataset: {},
    style: { setProperty() {}, removeProperty() {} },
    parentElement: null,
    isConnected: true,
    children,
    classList: { add() {}, remove() {}, contains() { return false; } },
    append(...kids) {
      for (const k of kids) { k.parentElement = el; children.push(k); }
    },
    matches: (sel) => {
      if (sel.includes("user-query") && (tag === "user-query" || attrMap.get("data-test-id") === "user-query")) return true;
      if (sel.includes("model-response") && (tag === "model-response" || attrMap.get("data-test-id") === "model-response")) return true;
      return false;
    },
    getAttribute: (n) => attrMap.get(n) ?? null,
    setAttribute: (n, v) => {
      attrMap.set(n, String(v));
      if (n.startsWith("data-")) {
        const camel = n.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        el.dataset[camel] = String(v);
      }
    },
    hasAttribute: (n) => attrMap.has(n),
    removeAttribute: (n) => { attrMap.delete(n); },
    getBoundingClientRect: () => ({ top: 80, left: 40, right: 640, bottom: 160, width: 600, height: 80 }),
    querySelector: (sel) => {
      if (sel.includes("structured-thinking-card-toggle")) return children.find((c) => c.getAttribute?.("data-testid") === "structured-thinking-card-toggle") ?? null;
      if (sel.includes("ggpp-response-timer")) return children.find((c) => (c.className || "").includes("ggpp-response-timer")) ?? null;
      if (sel.includes("chat-response-action-bar") && attrMap.get("data-turn-status") === "settled") return { isConnected: true };
      return null;
    },
    querySelectorAll: (sel) => {
      if (sel.includes("ggpp-response-timer")) return children.filter((c) => (c.className || "").includes("ggpp-response-timer"));
      return [];
    },
    closest: () => null,
  };
  for (const [k, v] of attrMap.entries()) {
    if (k.startsWith("data-")) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      el.dataset[camel] = v;
    }
  }
  return el;
}

const sessionMap = new Map();
globalThis.sessionStorage = {
  getItem: (k) => sessionMap.get(k) ?? null,
  setItem: (k, v) => { sessionMap.set(k, String(v)); },
  removeItem: (k) => { sessionMap.delete(k); },
};
globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  getComputedStyle: () => ({ display: "block", visibility: "visible", paddingLeft: "0px", paddingRight: "0px" }),
};
globalThis.document = {
  hidden: false,
  documentElement: { clientWidth: 1000, dataset: {} },
  body: { nodeType: 1 },
  createElement: (t) => {
    const n = makeEl(t);
    n.remove = () => {
      if (n.parentElement) {
        const idx = n.parentElement.children.indexOf(n);
        if (idx >= 0) n.parentElement.children.splice(idx, 1);
        n.parentElement = null;
      }
    };
    n.insertAdjacentElement = (_pos, child) => {
      if (n.parentElement) {
        child.parentElement = n.parentElement;
        n.parentElement.children.push(child);
      }
    };
    return n;
  },
  addEventListener() {},
  removeEventListener() {},
  querySelectorAll: () => [],
  querySelector: () => null,
};
globalThis.MutationObserver = class { observe() {} disconnect() {} };

const { mock } = await import("bun:test");
const { dirname, resolve } = await import("node:path");
const here = dirname(process.env.MT_INDEX);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin(d) { return d; } }));
const mtMod = await import(process.env.MT_INDEX);
const rtMod = await import(process.env.RT_INDEX);

// Seed persisted stamps with an ALREADY-POISONED 12:44 stamp for r_poisoned_prev to prove live self-healing too!
const mtData = {
  stamps: {
    "4939f8f20a0c78bc:u:id:r_629319a69c0befd4": t1244 - 1000,
    "r_629319a69c0befd4:u": t1244 - 1000,
  },
  endStamps: {},
};
const rtData = { durations: {}, authoritativeKeys: [] };
let generating = false;
let msgList = [];

const u1244 = makeEl("section", { "data-test-id": "user-query", text: "Earlier prompt at 12:44" });
const m1244 = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "settled", text: "Settled at 12:44" });
m1244.__reactFiber$neon = {
  memoizedProps: { value: { turnId: "r_1d606a0105430dfd", requestId: "r_1d606a0105430dfd", timestampMs: t1244, isSettled: true, isColdLoadedTurn: true, isPersistedTurn: true } },
  return: null,
};

// Poisoned turn where uHealed has xo === null (real Neon Island user-query!) while mHealed has xo.timestampMs = 15:00
const t1500 = t1501 - 60_000;
const uHealed = makeEl("section", { "data-test-id": "user-query", text: "Poisoned user prompt without own Xo" });
uHealed.__reactFiber$neon = { memoizedProps: {}, return: null }; // xo === null!
const mHealed = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "settled", "data-model-response-turn-id": "r_629319a69c0befd4", text: "Healed reply" });
mHealed.__reactFiber$neon = {
  memoizedProps: { value: { turnId: "r_629319a69c0befd4", requestId: "r_629319a69c0befd4", timestampMs: t1500, isSettled: true } },
  return: null,
};

msgList = [
  { role: "user", el: u1244 },
  { role: "model", el: m1244 },
  { role: "user", el: uHealed },
  { role: "model", el: mHealed },
];

const bus = new Map();
const emit = (ev, payload) => { for (const fn of bus.get(ev) ?? []) fn(payload); };
const on = (ev, fn) => { bus.set(ev, [...(bus.get(ev) ?? []), fn]); };

const gemini = {
  SEL: {
    userQuery: "section[data-test-id='user-query']",
    userText: ".query-text",
    modelText: ".markdown",
    conversationTurn: ".conversation-container",
    conversationRow: ".conv-row",
    conversationLink: "a",
    modelResponse: "section[data-test-id='model-response']",
    thoughts: "[data-testid='structured-thinking-card-toggle']",
    responseActions: "[data-testid='chat-response-action-bar']",
    error: ".error-message",
    sendButton: "[data-testid='send-button']",
  },
  route: () => ({ conversationId: "4939f8f20a0c78bc" }),
  isGenerating: () => generating,
  hasUserPromptContent: (el) => Boolean((el.textContent || "").trim()),
  messages: () => [...msgList],
  messageText: (el) => el.textContent,
  qa: (sel) => msgList.filter((m) => (sel.includes("user-query") ? m.role === "user" : sel.includes("model-response") ? m.role === "model" : false)).map((m) => m.el),
  q: () => null,
  scroller: () => null,
  watch: () => () => {},
  responseId: (el) => el.getAttribute("data-model-response-turn-id"),
};

const makeCtx = (store) => ({
  settings: { showDate: false, keepAfterComplete: true, showTenths: false },
  signal: new AbortController().signal,
  css() {},
  cleanup() {},
  on,
  emit,
  setInterval: () => 1,
  clearInterval() {},
  setTimeout: (fn) => setTimeout(fn, 0),
  use: () => gemini,
  data: {
    get: async (k) => store[k],
    set: async (k, v) => { store[k] = v; },
  },
});

await mtMod.default.start(makeCtx(mtData));
await rtMod.default.start(makeCtx(rtData));
await new Promise((r) => setTimeout(r, 80));

// Now at 15:01:23, user sends a brand-new prompt u1501, and gemini:response-start fires BEFORE m1501 mounts!
const u1501 = makeEl("section", { "data-test-id": "user-query", text: "@Mini Rdc @Webcodex splite tab title bug" });
u1501.__reactFiber$neon = { memoizedProps: {}, return: null }; // xo === null on user-query!
msgList.push({ role: "user", el: u1501 });
generating = true;
emit("gemini:send");
emit("gemini:response-start", { conversationId: "4939f8f20a0c78bc", startedAt: t1501, turnStartedAt: t1501 });
await new Promise((r) => setTimeout(r, 40));

// 40ms later, optimistic pending m1501 mounts (before server assigns xo.timestampMs!)
const m1501 = makeEl("section", { "data-test-id": "model-response", "data-turn-status": "streaming", text: "Thinking..." });
const thinkBtn = document.createElement("button");
thinkBtn.setAttribute("data-testid", "structured-thinking-card-toggle");
thinkBtn.textContent = "Thinking...";
m1501.append(thinkBtn);
m1501.__reactFiber$neon = { memoizedProps: { value: { isSettled: false, hasStreamedInMount: true } }, return: null };
msgList.push({ role: "model", el: m1501 });
now = t1501 + 2_000;
emit("gemini:response-start", { conversationId: "4939f8f20a0c78bc", startedAt: t1501, turnStartedAt: t1501, responseEl: m1501 });
await new Promise((r) => setTimeout(r, 600));

const timerBadge = m1501.querySelector(".ggpp-response-timer");
console.log(JSON.stringify({
  healedUserTs: uHealed.dataset.ggppTs,
  healedStoredMs: mtData.stamps["r_629319a69c0befd4:u"],
  expectedHealedMs: t1500,
  liveUserTs: u1501.dataset.ggppTs,
  liveModelTs: m1501.dataset.ggppTs,
  liveTimerText: timerBadge?.textContent ?? null,
  liveTimerElapsedMs: Number(timerBadge?.dataset?.elapsedMs ?? -1),
}));
process.exit(0);
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(mtTarget), "../../../.."),
      env: { ...process.env, MT_INDEX: mtTarget, RT_INDEX: rtTarget },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.healedUserTs).toContain("15:00");
    expect(out.healedStoredMs).toBe(out.expectedHealedMs);
    expect(out.liveUserTs).toContain("15:01");
    expect(out.liveModelTs).toContain("15:01");
    expect(out.liveTimerText).toBe("2s");
    expect(out.liveTimerElapsedMs).toBeLessThan(10_000);
  });

  test("inline user Edit-Update (20:08 -> 20:28) refreshes user + model timestamps and starts ResponseTimer at ~0s instead of 19m 55s, while Model Redo preserves user timestamp", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const mtTarget = resolve(here, "./index.ts");
    const rtTarget = resolve(here, "../responseTimer/index.ts");
    const driver = `
const t2008 = new Date(2026, 11, 30, 20, 8, 5, 0).getTime();
const t2028 = new Date(2026, 11, 30, 20, 28, 0, 0).getTime(); // +19m 55s!
const t2035 = new Date(2026, 11, 30, 20, 35, 0, 0).getTime();
let now = t2008;
Date.now = () => now;

function makeEl(tag, attrs = {}) {
  const attrMap = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
  const children = [];
  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    id: attrs.id ?? "",
    textContent: attrs.text ?? "",
    innerText: attrs.text ?? "",
    dataset: {},
    style: { setProperty() {}, removeProperty() {} },
    parentElement: null,
    isConnected: true,
    children,
    classList: { add() {}, remove() {}, contains() { return false; } },
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentElement ?? null;
      }
      return false;
    },
    compareDocumentPosition(other) {
      const a = msgList.findIndex((m) => m.el === el);
      const b = msgList.findIndex((m) => m.el === other);
      if (a >= 0 && b >= 0 && b > a) return 4;
      if (a >= 0 && b >= 0 && b < a) return 2;
      return 0;
    },
    append(...kids) {
      for (const k of kids) { k.parentElement = el; children.push(k); }
    },
    remove() {
      if (el.parentElement) {
        const idx = el.parentElement.children.indexOf(el);
        if (idx >= 0) el.parentElement.children.splice(idx, 1);
        el.parentElement = null;
      }
    },
    insertAdjacentElement(_pos, child) {
      if (el.parentElement) {
        child.parentElement = el.parentElement;
        el.parentElement.children.push(child);
      }
      return child;
    },
    matches: (sel) => {
      if (sel.includes("user-query") && (tag === "user-query" || attrMap.get("data-test-id") === "user-query")) return true;
      if (sel.includes("model-response") && (tag === "model-response" || attrMap.get("data-test-id") === "model-response")) return true;
      if (sel.includes("textarea") && tag.toLowerCase() === "textarea") return true;
      if (sel.includes("button") && tag.toLowerCase() === "button") return true;
      return false;
    },
    closest: (sel) => {
      let cur = el;
      while (cur) {
        if (cur.matches?.(sel)) return cur;
        cur = cur.parentElement ?? null;
      }
      return null;
    },
    getAttribute: (n) => attrMap.get(n) ?? null,
    setAttribute: (n, v) => {
      attrMap.set(n, String(v));
      if (n.startsWith("data-")) {
        const camel = n.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        el.dataset[camel] = String(v);
      }
    },
    hasAttribute: (n) => attrMap.has(n),
    removeAttribute: (n) => {
      attrMap.delete(n);
      if (n.startsWith("data-")) {
        const camel = n.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        delete el.dataset[camel];
      }
    },
    getBoundingClientRect: () => ({ top: 80, left: 40, right: 640, bottom: 160, width: 600, height: 80 }),
    querySelector: (sel) => {
      if (sel.includes("textarea")) return children.find((c) => c.tagName === "TEXTAREA") ?? null;
      if (sel.includes("structured-thinking-card-toggle")) return children.find((c) => c.getAttribute?.("data-testid") === "structured-thinking-card-toggle") ?? null;
      if (sel.includes("ggpp-response-timer")) return children.find((c) => (c.className || "").includes("ggpp-response-timer")) ?? null;
      if (sel.includes("chat-response-action-bar") && attrMap.get("data-turn-status") === "settled") return { isConnected: true };
      return null;
    },
    querySelectorAll: (sel) => {
      if (sel.includes("ggpp-response-timer")) return children.filter((c) => (c.className || "").includes("ggpp-response-timer"));
      return [];
    },
  };
  for (const [k, v] of attrMap.entries()) {
    if (k.startsWith("data-")) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      el.dataset[camel] = v;
    }
  }
  return el;
}

const docListeners = new Map();
const sessionMap = new Map();
globalThis.sessionStorage = {
  getItem: (k) => sessionMap.get(k) ?? null,
  setItem: (k, v) => { sessionMap.set(k, String(v)); },
  removeItem: (k) => { sessionMap.delete(k); },
};
globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  getComputedStyle: () => ({ display: "block", visibility: "visible", paddingLeft: "0px", paddingRight: "0px" }),
};
globalThis.document = {
  hidden: false,
  documentElement: { clientWidth: 1000, dataset: {} },
  body: { nodeType: 1 },
  createElement: (t) => {
    const n = makeEl(t);
    n.remove = () => {
      if (n.parentElement) {
        const idx = n.parentElement.children.indexOf(n);
        if (idx >= 0) n.parentElement.children.splice(idx, 1);
        n.parentElement = null;
      }
    };
    n.insertAdjacentElement = (_pos, child) => {
      if (n.parentElement) {
        child.parentElement = n.parentElement;
        n.parentElement.children.push(child);
      }
    };
    return n;
  },
  addEventListener(type, fn) {
    docListeners.set(type, [...(docListeners.get(type) ?? []), fn]);
  },
  removeEventListener() {},
  querySelectorAll: () => [],
  querySelector: () => null,
};
globalThis.MutationObserver = class { observe() {} disconnect() {} };

const { mock } = await import("bun:test");
const { dirname, resolve } = await import("node:path");
const here = dirname(process.env.MT_INDEX);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin(d) { return d; } }));
const mtMod = await import(process.env.MT_INDEX);
const rtMod = await import(process.env.RT_INDEX);

const mtData = {
  stamps: {
    "conv_edit_1:u:id:r_turn_2008": t2008,
    "r_turn_2008:u": t2008,
    "conv_edit_1:m:id:r_turn_2008": t2008,
    "r_turn_2008": t2008,
    "r_turn_2008:m": t2008,
  },
  endStamps: {
    "conv_edit_1:m:id:r_turn_2008": t2008 + 18_000,
    "r_turn_2008": t2008 + 18_000,
    "r_turn_2008:m": t2008 + 18_000,
  },
};
const rtData = {
  durations: { "conv_edit_1:id:r_turn_2008": 18_000, "r_turn_2008": 18_000 },
  authoritativeKeys: ["conv_edit_1:id:r_turn_2008", "r_turn_2008"],
};
let generating = false;
let msgList = [];

const u2008 = makeEl("user-query", { "data-test-id": "user-query", text: "不喜欢这个图标!" });
u2008.__reactFiber$neon = { memoizedProps: {}, return: null };
const m2008 = makeEl("model-response", {
  "data-test-id": "model-response",
  "data-turn-status": "settled",
  "data-model-response-turn-id": "r_turn_2008",
  text: "Old reply at 20:08",
});
const thinkBtn = makeEl("button", { "data-testid": "structured-thinking-card-toggle", text: "Thinking it through..." });
m2008.append(thinkBtn);
m2008.__reactFiber$neon = {
  memoizedProps: { value: { turnId: "r_turn_2008", requestId: "r_turn_2008", timestampMs: t2008, isSettled: true } },
  return: null,
};
msgList = [
  { role: "user", el: u2008 },
  { role: "model", el: m2008 },
];

const bus = new Map();
const emit = (ev, payload) => { for (const fn of bus.get(ev) ?? []) fn(payload); };
const on = (ev, fn) => { bus.set(ev, [...(bus.get(ev) ?? []), fn]); };

const gemini = {
  SEL: {
    userQuery: "user-query, [data-test-id='user-query']",
    userText: ".query-text",
    modelText: ".markdown",
    conversationTurn: ".conversation-container",
    conversationRow: ".conv-row",
    conversationLink: "a",
    modelResponse: "model-response, [data-test-id='model-response']",
    thoughts: "[data-testid='structured-thinking-card-toggle']",
    responseActions: "[data-testid='chat-response-action-bar']",
    error: ".error-message",
    sendButton: "[data-testid='send-button']",
  },
  route: () => ({ conversationId: "conv_edit_1" }),
  isGenerating: () => generating,
  hasUserPromptContent: (el) => Boolean((el.textContent || "").trim()),
  messages: () => [...msgList],
  messageText: (el) => el.textContent,
  qa: (sel) => msgList.filter((m) => (sel.includes("user-query") ? m.role === "user" : sel.includes("model-response") ? m.role === "model" : false)).map((m) => m.el),
  q: () => null,
  scroller: () => null,
  watch: () => () => {},
  responseId: (el) => el.getAttribute("data-model-response-turn-id"),
};

const makeCtx = (store) => ({
  settings: { showDate: false, keepAfterComplete: true, showTenths: false },
  signal: new AbortController().signal,
  css() {},
  cleanup() {},
  on,
  emit,
  setInterval: () => 1,
  clearInterval() {},
  setTimeout: (fn) => setTimeout(fn, 0),
  use: () => gemini,
  data: {
    get: async (k) => store[k],
    set: async (k, v) => { store[k] = v; },
  },
});

await mtMod.default.start(makeCtx(mtData));
await rtMod.default.start(makeCtx(rtData));
await new Promise((r) => setTimeout(r, 60));
const initialUserTs = u2008.dataset.ggppTs;

// 19m 55s later (20:28:00), user opens inline edit textarea and hits bare Enter to insert a newline:
now = t2028;
const editTa = makeEl("textarea", { text: "不喜欢这个图标!\\n\\n要求: 全部调整" });
u2008.append(editTa);
for (const fn of docListeners.get("keydown") ?? []) {
  fn({ key: "Enter", shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, target: editTa });
}
await new Promise((r) => setTimeout(r, 30));
const afterBareEnterUserTs = u2008.dataset.ggppTs;

// Now user clicks inline "Update" button and Gemini starts regenerating in-place while Fiber still carries timestampMs: t2008!
u2008.textContent = "不喜欢这个图标!\\n\\n要求: 全部调整";
const updateBtn = makeEl("button", { "aria-label": "Update", text: "Update" });
u2008.append(updateBtn);
m2008.setAttribute("data-turn-status", "streaming");
m2008.__reactFiber$neon.memoizedProps.value.isSettled = false;
m2008.__reactFiber$neon.memoizedProps.value.hasStreamedInMount = true;
// Note: timestampMs on Fiber is STILL t2008 (20:08:05)!
generating = true;
for (const fn of docListeners.get("click") ?? []) {
  fn({ target: updateBtn, defaultPrevented: false });
}
now = t2028 + 1_000;
emit("gemini:response-start", { conversationId: "conv_edit_1", startedAt: t2028, turnStartedAt: t2028, responseEl: m2008 });
await new Promise((r) => setTimeout(r, 120));

const editUserTs = u2008.dataset.ggppTs;
const editModelTs = m2008.dataset.ggppTs;
const editTimerBadge = m2008.querySelector(".ggpp-response-timer");
const editTimerText = editTimerBadge?.textContent ?? null;
const editTimerElapsedMs = Number(editTimerBadge?.dataset?.elapsedMs ?? -1);

// Settle the edited turn at 20:28:10, then click Model Redo at 20:35:00:
now = t2028 + 10_000;
generating = false;
m2008.setAttribute("data-turn-status", "settled");
m2008.__reactFiber$neon.memoizedProps.value.isSettled = true;
m2008.__reactFiber$neon.memoizedProps.value.timestampMs = t2028;
emit("gemini:response-end", { conversationId: "conv_edit_1", startedAt: t2028, duration: 10_000, responseEl: m2008 });
await new Promise((r) => setTimeout(r, 80));

now = t2035;
m2008.setAttribute("data-turn-status", "streaming");
m2008.__reactFiber$neon.memoizedProps.value.isSettled = false;
generating = true;
emit("gemini:turn-restart", {
  conversationId: "conv_edit_1",
  reason: "redo",
  userEl: u2008,
  modelEl: m2008,
  startedAt: t2035,
});
now = t2035 + 1_000;
emit("gemini:response-start", { conversationId: "conv_edit_1", startedAt: t2035, turnStartedAt: t2035, responseEl: m2008 });
await new Promise((r) => setTimeout(r, 120));

const redoUserTs = u2008.dataset.ggppTs;
const redoModelTs = m2008.dataset.ggppTs;
const redoTimerBadge = m2008.querySelector(".ggpp-response-timer");
const redoTimerElapsedMs = Number(redoTimerBadge?.dataset?.elapsedMs ?? -1);

console.log(JSON.stringify({
  initialUserTs,
  afterBareEnterUserTs,
  editUserTs,
  editModelTs,
  editTimerText,
  editTimerElapsedMs,
  redoUserTs,
  redoModelTs,
  redoTimerElapsedMs,
}));
process.exit(0);
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(mtTarget), "../../../.."),
      env: { ...process.env, MT_INDEX: mtTarget, RT_INDEX: rtTarget },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.initialUserTs).toContain("20:08");
    expect(out.afterBareEnterUserTs).toContain("20:08");
    expect(out.editUserTs).toContain("20:28");
    expect(out.editModelTs).toBe("20:28");
    expect(out.editTimerText).toBe("1s");
    expect(out.editTimerElapsedMs).toBeLessThan(3_000);
    expect(out.redoUserTs).toContain("20:28");
    expect(out.redoModelTs).toBe("20:35");
    expect(out.redoTimerElapsedMs).toBeLessThan(3_000);

    // Guard against TDZ regression in gemini/index.ts when booting on an active conversation tab
    const geminiSrc = readFileSync(resolve(dirname(mtTarget), "../gemini/index.ts"), "utf8");
    const declIdx = geminiSrc.indexOf("let pendingInlineEditCandidate:");
    const checkGenIdx = geminiSrc.indexOf("function checkGenerating()");
    expect(declIdx).toBeGreaterThan(0);
    expect(checkGenIdx).toBeGreaterThan(declIdx);
  });

  test("stamps [data-ggpp-ts] synchronously before .ggpp-response-timer mounts even on 1h 12m+ turns while refusing to synthesize Date.now() onto historical server-e2e cold loads", () => {
    const mtSrc = readFileSync(resolve(here, "./index.ts"), "utf8");
    const rtSrc = readFileSync(resolve(here, "../responseTimer/index.ts"), "utf8");
    expect(mtSrc).toContain('"ggpp:timer-before-place"');
    expect(mtSrc).toContain('"ggpp:timestamps-hydrated"');
    expect(mtSrc).toContain("now - starts[ownerUserIdx]! <= MAX_RESPONSE_DURATION_MS");
    expect(mtSrc).toContain("now - activeReplyStart <= MAX_RESPONSE_DURATION_MS");
    expect(rtSrc).toContain('ensureTimestampSyncedBeforePlace');
    expect(rtSrc).toContain('"ggpp:timer-before-place"');
    expect(rtSrc).toContain('"ggpp:timestamps-hydrated"');

    const mtTarget = resolve(here, "./index.ts");
    const rtTarget = resolve(here, "../responseTimer/index.ts");
    const driver = `
const baseDate = new Date(2026, 11, 31, 8, 12, 20, 0);
let now = baseDate.getTime();
Date.now = () => now;
const listeners = new Map();
const provided = new Map();
let resolveIdb;
const idbGate = new Promise((r) => { resolveIdb = r; });

function mkNode(tag, attrs = {}) {
  const node = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    id: attrs.id || "",
    className: attrs.class || "",
    attributes: { ...attrs },
    dataset: {},
    style: {
      props: new Map(),
      setProperty(k, v) { this.props.set(k, v); },
      removeProperty(k) { this.props.delete(k); },
      getPropertyValue(k) { return this.props.get(k) || ""; },
    },
    textContent: attrs.text || "",
    children: [],
    parentNode: null,
    get parentElement() { return this.parentNode; },
    get isConnected() { return true; },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    append(...kids) { for (const k of kids) this.appendChild(k); },
    insertBefore(c, ref) {
      c.parentNode = this;
      const idx = this.children.indexOf(ref);
      if (idx >= 0) this.children.splice(idx, 0, c);
      else this.children.unshift(c);
      return c;
    },
    get firstChild() { return this.children[0] || null; },
    get lastElementChild() { return this.children[this.children.length - 1] || null; },
    getAttribute(k) {
      if (k === "data-ggpp-ts") return this.dataset.ggppTs ?? null;
      return this.attributes[k] ?? null;
    },
    hasAttribute(k) { return this.getAttribute(k) !== null; },
    setAttribute(k, v) {
      if (k === "data-ggpp-ts") this.dataset.ggppTs = String(v);
      else this.attributes[k] = String(v);
    },
    removeAttribute(k) {
      if (k === "data-ggpp-ts") delete this.dataset.ggppTs;
      else delete this.attributes[k];
    },
    matches(sel) {
      return sel.includes("model-response") && this.tagName === "MODEL-RESPONSE";
    },
    closest(sel) { return this.matches(sel) ? this : null; },
    querySelector(sel) {
      if (sel.includes("ggpp-response-timer")) {
        const scan = (n) => {
          for (const ch of n.children || []) {
            if (typeof ch.className === "string" && ch.className.includes("ggpp-response-timer")) return ch;
            const hit = scan(ch);
            if (hit) return hit;
          }
          return null;
        };
        return scan(this);
      }
      return null;
    },
    querySelectorAll(sel) {
      const hit = this.querySelector(sel);
      return hit ? [hit] : [];
    },
    remove() {
      if (this.parentNode) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
      }
    },
  };
  return node;
}

const uLong = mkNode("user-query", { id: "u-long", text: "Run multi-subagent refactor" });
const mLong = mkNode("model-response", { id: "m-long", "data-response-id": "r_long_72m", text: "Completed after 1h 12m 20s" });
const mOld = mkNode("model-response", { id: "m-old", "data-response-id": "r_old_3days", text: "3-day-old historical reply" });

const tsObservedAtBadgeMount = {};
const recordTsBeforeMount = () => {
  if (tsObservedAtBadgeMount.mLongTsBeforeSlotInsert === undefined) {
    tsObservedAtBadgeMount.mLongTsBeforeSlotInsert = mLong.getAttribute("data-ggpp-ts");
  }
};
const origAppendChild = mLong.appendChild.bind(mLong);
mLong.appendChild = (c) => {
  recordTsBeforeMount();
  return origAppendChild(c);
};
const origInsertBefore = mLong.insertBefore.bind(mLong);
mLong.insertBefore = (c, ref) => {
  recordTsBeforeMount();
  return origInsertBefore(c, ref);
};

globalThis.window = { addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout };
globalThis.document = {
  hidden: false,
  readyState: "complete",
  documentElement: mkNode("html"),
  body: mkNode("body"),
  createElement: (t) => mkNode(t),
  addEventListener() {},
  removeEventListener() {},
  querySelectorAll: () => [],
};

let genActive = false;
let liveMounted = false;
const gemini = {
  SEL: {
    userQuery: "user-query",
    modelResponse: "model-response",
    conversationTurn: ".conversation-container",
    responseActions: "message-actions",
    error: ".error-message",
  },
  route: () => ({ conversationId: "0f371bf16d2d0898", kind: "chat" }),
  isGenerating: () => genActive,
  isReplyStreaming: () => genActive,
  messages: () =>
    liveMounted
      ? [
          { el: mOld, role: "model", text: "3-day-old historical reply" },
          { el: uLong, role: "user", text: "Run multi-subagent refactor" },
          { el: mLong, role: "model", text: "Completed after 1h 12m 20s" },
        ]
      : [{ el: mOld, role: "model", text: "3-day-old historical reply" }],
  qa: (sel) =>
    sel === "model-response"
      ? (liveMounted ? [mOld, mLong] : [mOld])
      : sel === "user-query"
        ? (liveMounted ? [uLong] : [])
        : [],
  messageText: (el) => el.textContent,
  hasUserPromptContent: () => true,
  responseId: (el) => el.attributes["data-response-id"] || null,
  scroller: () => null,
  watch: () => () => {},
};
provided.set("gemini", gemini);

const mkCtx = () => ({
  settings: { showDate: true, hideOwnMessages: false, keepAfterComplete: true, showTenths: false },
  use: (k) => provided.get(k),
  tryUse: (k) => provided.get(k),
  provide: (k, v) => provided.set(k, v),
  css: () => {},
  cleanup: () => {},
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  setInterval: () => 0,
  on: (ev, fn) => listeners.set(ev, [...(listeners.get(ev) || []), fn]),
  emit: (ev, payload) => { for (const fn of listeners.get(ev) || []) fn(payload); },
  data: {
    get: async () => { await idbGate; return {}; },
    set: async () => {},
  },
});

const mtMod = (await import(process.env.MT_INDEX)).default;
const rtMod = (await import(process.env.RT_INDEX)).default;
(mtMod.ggDef ?? mtMod).start(mkCtx());
(rtMod.ggDef ?? rtMod).start(mkCtx());

// 1) Simulate a 1h 12m 20s (4,340,000ms) long turn mounting and starting its timer
const longStart = now - 4_340_000;
genActive = true;
liveMounted = true;
for (const fn of listeners.get("gemini:response-start") || []) {
  fn({ conversationId: "0f371bf16d2d0898", responseEl: mLong, startedAt: longStart, turnStartedAt: longStart });
}

// 2) Simulate a historical server-e2e cold-load probe on mOld WITHOUT startAt/completedAt
for (const fn of listeners.get("ggpp:timer-before-place") || []) {
  fn({ el: mOld, durationMs: 72_000, source: "server-e2e", isHistorical: true });
}

console.log(JSON.stringify({
  mLongTsBeforeSlotInsert: tsObservedAtBadgeMount.mLongTsBeforeSlotInsert,
  mLongTsFinal: mLong.getAttribute("data-ggpp-ts"),
  mOldTs: mOld.getAttribute("data-ggpp-ts"),
}));
resolveIdb();
process.exit(0);
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(mtTarget), "../../../.."),
      env: { ...process.env, MT_INDEX: mtTarget, RT_INDEX: rtTarget },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    // Timestamp was ALREADY stamped ("07:00") synchronously BEFORE ResponseTimer inserted its fallback timer slot!
    expect(out.mLongTsBeforeSlotInsert).toBe("07:00");
    expect(out.mLongTsFinal).toBe("07:00");
    // Historical server-e2e cold load with no startAt/completedAt was NOT poisoned with Date.now()!
    expect(out.mOldTs).toBeNull();
    // Also verify subIndex > 0 shared-parent TurnContext rejection & postThinking unlatch guards exist
    expect(mtSrc).toContain("if (!isUser && info && info.subIndex > 0)");
    expect(rtSrc).toContain("else if (active.postThinking && unfinishedThinkingOnHost?.isThinking && !officialOnHost)");
    expect(rtSrc).toContain("Math.abs(active.startAt - payload.startMs) > 2_000");
  });

  test("Angular hNvQHb turn[4] server timestamps recover non-last historical turns, heal poisoned outliers, and Frame-0 model alignment inherits paired user column without visibility:hidden", () => {
    const mtTarget = fileURLToPath(new URL("./index.ts", import.meta.url));
    const stylesTarget = fileURLToPath(new URL("./styles.ts", import.meta.url));
    const stylesSrc = readFileSync(stylesTarget, "utf8");
    expect(stylesSrc).not.toContain("visibility: hidden");

    const driver = `
import mtPlugin from ${JSON.stringify(mtTarget)};
import { parseModelsFromResponse } from ${JSON.stringify(fileURLToPath(new URL("../responseModel/parseModelInfo.ts", import.meta.url)))};

const def = mtPlugin.ggDef ?? mtPlugin;
const ops = [];
const listeners = new Map();

function mkTurnEl(tag, turnHex, left, width, innerLeft = null, doneElapsedMs = null) {
  const attrs = new Map();
  const styles = new Map();
  const ds = {};
  const turnWrap = {
    tagName: "DIV",
    id: turnHex,
    getAttribute: (k) => k === "id" ? turnHex : null,
  };
  const el = {
    tagName: tag.toUpperCase(),
    id: "",
    isConnected: true,
    offsetWidth: width,
    dataset: ds,
    parentElement: turnWrap,
    style: {
      setProperty: (k, v) => { styles.set(k, String(v)); ops.push(tag + ":style:" + k + "=" + v); },
      getPropertyValue: (k) => styles.get(k) ?? "",
      removeProperty: (k) => { styles.delete(k); },
    },
    getAttribute: (k) => attrs.get(k) ?? null,
    hasAttribute: (k) => attrs.has(k),
    setAttribute: (k, v) => {
      attrs.set(k, String(v));
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        ds[camel] = String(v);
      }
      ops.push(tag + ":attr:" + k + "=" + v);
    },
    removeAttribute: (k) => {
      attrs.delete(k);
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        delete ds[camel];
      }
    },
    matches: (sel) => sel.includes(tag),
    closest: (sel) => sel.includes("conversation-container") ? turnWrap : null,
    getBoundingClientRect: () => ({ left, top: 20, right: left + width, bottom: 80, width, height: 60 }),
    querySelector: (sel) => {
      if (tag === "user-query" && sel.includes("bubble")) {
        return { getBoundingClientRect: () => ({ left: left + 300, top: 20, right: left + width, bottom: 60, width: width - 300, height: 40 }) };
      }
      if (tag === "model-response" && sel.includes("ggpp-response-timer") && doneElapsedMs !== null) {
        return { dataset: { state: "done", elapsedMs: String(doneElapsedMs), timerSource: "thinking" }, getAttribute: (k) => k === "data-elapsed-ms" ? String(doneElapsedMs) : null };
      }
      if (tag === "model-response" && innerLeft !== null && sel.includes(".markdown")) {
        return { getBoundingClientRect: () => ({ left: left + innerLeft, top: 20, right: left + innerLeft + 708, bottom: 60, width: 708, height: 40 }) };
      }
      if (tag === "model-response" && sel.includes("message-actions")) {
        return { isConnected: true };
      }
      return null;
    },
    querySelectorAll: (sel) => {
      if (tag === "model-response" && innerLeft !== null && sel.includes(".markdown")) {
        return [{ getBoundingClientRect: () => ({ left: left + innerLeft, top: 20, right: left + innerLeft + 708, bottom: 60, width: 708, height: 40 }) }];
      }
      return [];
    },
  };
  return el;
}

const baseDay = new Date();
baseDay.setHours(20, 55, 0, 0);
const tTurn1 = baseDay.getTime();           // 20:55
const tTurn2 = tTurn1 + 60_000;             // 20:56 (runs for 26m 44s -> 21:22)
const tTurn3 = tTurn2 + 27 * 60_000;        // 21:23
const tPoisonedYesterday = tTurn1 - 24 * 3600_000;

// Angular DOM turns with NO React Fiber metadata and NO pre-saved stamps on Turn 1 & Turn 2,
// plus a poisoned cross-day timestamp on Turn 2!
const u1 = mkTurnEl("user-query", "31184366afd687d0", 204, 708);
const m1 = mkTurnEl("model-response", "31184366afd687d0", 40, 1035, null, 17_700); // innerLeft=null on Frame 0!
const u2 = mkTurnEl("user-query", "9000e33c0b8670bd", 204, 708);
const m2 = mkTurnEl("model-response", "9000e33c0b8670bd", 40, 1035, 164, 1_604_000); // 26m 44s
const u3 = mkTurnEl("user-query", "abc9d07567c2e119", 204, 708);
const m3 = mkTurnEl("model-response", "abc9d07567c2e119", 40, 1035, 164, null);

const msgs = [
  { role: "user", el: u1, text: "观察结果: cmd+enter" },
  { role: "model", el: m1, text: "排查快捷键" },
  { role: "user", el: u2, text: "仔细检查,是否存在类似的问题?" },
  { role: "model", el: m2, text: "Reading configuration" },
  { role: "user", el: u3, text: "允许" },
  { role: "model", el: m3, text: "Deployed" },
];

globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  getComputedStyle: () => ({ display: "block", visibility: "visible", paddingLeft: "0px", paddingRight: "0px" }),
};
globalThis.document = {
  hidden: false,
  documentElement: { clientWidth: 1200 },
  addEventListener() {},
  removeEventListener() {},
  querySelectorAll: () => [],
  querySelector: () => null,
};

const geminiApi = {
  SEL: {
    userQuery: "user-query",
    userBubble: ".user-bubble",
    modelResponse: "model-response",
    modelText: ".markdown",
    thoughts: "model-thoughts",
    responseActions: "message-actions",
    error: ".error-message",
    conversationTurn: ".conversation-container",
  },
  route: () => ({ conversationId: "b7fb282c66704160", isApp: true, isHome: false, accountIndex: 0 }),
  messages: () => msgs,
  messageText: (el) => msgs.find((m) => m.el === el)?.text ?? "",
  responseId: (el) => el.closest(".conversation-container")?.id ? "r_" + el.closest(".conversation-container").id : null,
  isGenerating: () => false,
  isReplyStreaming: () => false,
  scroller: () => null,
  watch: () => () => {},
  q: () => null,
  qa: () => [],
};

const ac = new AbortController();
def.start({
  signal: ac.signal,
  settings: { showDate: true, hideOwnMessages: false },
  use: () => geminiApi,
  tryUse: () => null,
  css: () => () => {},
  on: (ev, fn) => { listeners.set(ev, [...(listeners.get(ev) || []), fn]); return () => {}; },
  emit: () => {},
  cleanup: () => {},
  setTimeout: (fn) => { fn(); return 1; },
  setInterval: () => 1,
  data: {
    get: async (k) => k === "stamps" ? {
      "b7fb282c66704160:m:id:9000e33c0b8670bd": tPoisonedYesterday,
      "b7fb282c66704160:u:id:abc9d07567c2e119": tTurn3,
      "b7fb282c66704160:m:id:abc9d07567c2e119": tTurn3 + 1000,
    } : {},
    set: async () => {},
  },
});
await new Promise((r) => setTimeout(r, 10));

// Simulate Angular batchexecute rpcids=hNvQHb arriving with authoritative turn[4] [sec, nanos]!
const mkTurnTuple = (hex, prompt, tsMs) => [
  ["c_b7fb282c66704160", "r_" + hex],
  null,
  [[prompt]],
  [[["rc_" + hex]]],
  [Math.floor(tsMs / 1000), (tsMs % 1000) * 1_000_000],
];
const inner = JSON.stringify([[
  mkTurnTuple("abc9d07567c2e119", "允许", tTurn3),
  mkTurnTuple("9000e33c0b8670bd", "仔细检查,是否存在类似的问题?", tTurn2),
  mkTurnTuple("31184366afd687d0", "观察结果: cmd+enter", tTurn1),
]]);
const rawBatch = ")]}'\\n\\n999\\n" + JSON.stringify([["wrb.fr", "hNvQHb", inner, null, null, null, "generic"]]) + "\\n";
const captured = parseModelsFromResponse("https://gemini.google.com/_/BardChatUi/data/batchexecute?rpcids=hNvQHb", rawBatch);

ops.length = 0;
for (const fn of listeners.get("net:models") || []) {
  fn(captured);
}

const m1StyleIdx = ops.findIndex((x) => x === "model-response:style:--ggpp-ts-start=164px");
const m1AttrIdx = ops.findIndex((x) => x === "model-response:attr:data-ggpp-ts=20:55 - 20:55");

console.log(JSON.stringify({
  u1Ts: u1.getAttribute("data-ggpp-ts"),
  m1Ts: m1.getAttribute("data-ggpp-ts"),
  m1StartVar: m1.style.getPropertyValue("--ggpp-ts-start"),
  u2Ts: u2.getAttribute("data-ggpp-ts"),
  m2Ts: m2.getAttribute("data-ggpp-ts"),
  u3Ts: u3.getAttribute("data-ggpp-ts"),
  m3Ts: m3.getAttribute("data-ggpp-ts"),
  styleBeforeAttr: m1StyleIdx >= 0 && m1AttrIdx > m1StyleIdx,
}));
process.exit(0);
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(mtTarget), "../../../.."),
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.u1Ts).toBe("20:55");
    expect(out.m1Ts).toBe("20:55 - 20:55");
    // Even with m1 innerLeft === null on Frame 0, paired u1 (left=204 vs m1 left=40 -> 164px) pre-seeded 164px BEFORE data-ggpp-ts!
    expect(out.m1StartVar).toBe("164px");
    expect(out.styleBeforeAttr).toBe(true);
    expect(out.u2Ts).toBe("20:56");
    expect(out.m2Ts).toBe("20:56 - 21:22");
    expect(out.u3Ts).toBe("21:23");
    expect(out.m3Ts).toBe("21:23");
  });

  test("v0.2.327 eliminates +20px action-card offset, button[aria-expanded] anchorCache stateKey collision, and +12px visually-hidden .ggpp-ci-badge user timestamp drift", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const mtTarget = resolve(here, "./index.ts");
    const driver = `
import messageTimestamps from ${JSON.stringify(mtTarget)};

const def = messageTimestamps.ggDef ?? messageTimestamps;
const t1 = new Date(2026, 11, 31, 20, 56, 10, 0).getTime();
let now = t1 + 30 * 60_000;
Date.now = () => now;

globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1", paddingLeft: "0px", borderLeftWidth: "0px", fontFamily: "Google Sans" }),
};
globalThis.getComputedStyle = globalThis.window.getComputedStyle;
globalThis.document = {
  hidden: false,
  documentElement: { clientWidth: 1200 },
  addEventListener() {},
  removeEventListener() {},
  querySelectorAll: () => [],
  querySelector: () => null,
};

const listeners = new Map();
const intervals = [];
const timeouts = [];

function mkNode(tag, opts = {}) {
  const attrs = new Map(Object.entries(opts.attrs ?? {}).map(([k, v]) => [k, String(v)]));
  const styleMap = new Map();
  const classes = new Set(opts.classes ?? []);
  const children = [];
  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    id: opts.id ?? "",
    textContent: opts.text ?? "",
    innerText: opts.text ?? "",
    dataset: {},
    offsetWidth: opts.width ?? 1035,
    parentElement: null,
    previousElementSibling: null,
    nextElementSibling: null,
    isConnected: true,
    children,
    get firstElementChild() {
      return children[0] ?? null;
    },
    classList: {
      contains: (c) => classes.has(c),
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
    },
    style: {
      setProperty(k, v) { styleMap.set(k, String(v)); },
      getPropertyValue(k) { return styleMap.get(k) ?? ""; },
      removeProperty(k) { styleMap.delete(k); },
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    hasAttribute(k) { return attrs.has(k); },
    removeAttribute(k) { attrs.delete(k); },
    getBoundingClientRect: () => opts.rect ?? { left: 300, right: 1335, top: 100, bottom: 200, width: 1035, height: 100 },
    append(...kids) {
      for (const k of kids) {
        k.parentElement = el;
        if (children.length > 0) {
          children[children.length - 1].nextElementSibling = k;
          k.previousElementSibling = children[children.length - 1];
        }
        children.push(k);
      }
    },
    matches(sel) {
      if (sel.includes(".action-card") && classes.has("action-card")) return true;
      if (sel.includes(".attachment-container") && classes.has("attachment-container")) return true;
      if (sel.includes("spark-thinking-steps .thinking-header") && classes.has("thinking-header") && el.parentElement?.tagName === "SPARK-THINKING-STEPS") return true;
      if (sel.includes("spark-thinking-steps") && !sel.includes(".thinking-header") && tag.toLowerCase() === "spark-thinking-steps") return true;
      if (sel.includes(".cdk-visually-hidden") && classes.has("cdk-visually-hidden")) return true;
      if (sel.includes(".ggpp-ci-badge") && classes.has("ggpp-ci-badge")) return true;
      if (sel.includes(".ggpp-response-timer") && classes.has("ggpp-response-timer")) return true;
      if (sel.includes(".user-query-bubble-with-background") && classes.has("user-query-bubble-with-background")) return true;
      if (sel.includes(".markdown") && !sel.includes(">") && classes.has("markdown")) return true;
      if (sel.includes("button[aria-expanded]") && !sel.includes("chat-turn-thinking") && !sel.includes("structured-thinking-card") && !sel.includes("model-thoughts") && !sel.includes("thinking-overlay") && tag.toLowerCase() === "button" && attrs.has("aria-expanded")) return true;
      return false;
    },
    closest(sel) {
      let cur = el;
      while (cur) {
        if (cur.matches?.(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const visit = (node) => {
        for (const c of node.children ?? []) {
          if (c.matches?.(sel)) out.push(c);
          visit(c);
        }
      };
      visit(el);
      return out;
    },
    querySelector(sel) {
      return el.querySelectorAll(sel)[0] ?? null;
    },
    compareDocumentPosition(other) {
      const a = msgs.findIndex((m) => m.el === el);
      const b = msgs.findIndex((m) => m.el === other);
      return a < b ? 4 : a > b ? 2 : 0;
    },
  };
  return el;
}

// 1. User query u1 ("继续") with narrow bubble (right=1164 inside host [464..1172], i.e. 8px inset -> expected --ggpp-ts-end = 12px)
// plus a protruding .ggpp-ci-badge inside <h5 class="cdk-visually-hidden"> (right=1192, +20px past host right!)
const u1 = mkNode("user-query", {
  id: "r_9000e33c0b8670bd_u",
  width: 708,
  text: "继续",
  rect: { left: 464, right: 1172, top: 50, bottom: 160, width: 708, height: 110 },
});
const bubble = mkNode("span", {
  classes: ["user-query-bubble-with-background"],
  rect: { left: 1046, right: 1164, top: 68, bottom: 148, width: 118, height: 80 },
});
const srH5 = mkNode("h5", {
  classes: ["cdk-visually-hidden", "screen-reader-user-query-label"],
  rect: { left: 1074, right: 1075, top: 88, bottom: 89, width: 1, height: 1 },
});
const srBadge = mkNode("span", {
  classes: ["ggpp-ci-badge"],
  rect: { left: 1166, right: 1192, top: 88, bottom: 110, width: 26, height: 22 },
});
srH5.append(srBadge);
bubble.append(srH5);
u1.append(bubble);

// 2. Model response m1 (9000e33c0b8670bd): initially has .markdown > .action-card (left=463.5, inner text at 483.5)
// AND an inner <button aria-expanded="false"> inside .action-card BEFORE <spark-thinking-steps> mounts!
const m1 = mkNode("model-response", {
  id: "r_9000e33c0b8670bd",
  width: 1035,
  text: "Webcodex Run shell",
  rect: { left: 300, right: 1335, top: 180, bottom: 844, width: 1035, height: 664 },
});
const md = mkNode("div", {
  classes: ["markdown"],
  rect: { left: 300, right: 1335, top: 240, bottom: 778, width: 1035, height: 538 },
});
const card = mkNode("div", {
  classes: ["attachment-container", "action-card", "md-has-block-component"],
  rect: { left: 463.5, right: 1171.5, top: 240, bottom: 778, width: 708, height: 538 },
});
const cardToggleBtn = mkNode("button", {
  attrs: { "aria-expanded": "false" },
  rect: { left: 483.5, right: 560, top: 300, bottom: 328, width: 76.5, height: 28 },
});
const cardTextSpan = mkNode("span", {
  rect: { left: 483.5, right: 562.5, top: 260, bottom: 282, width: 79, height: 22 },
});
card.append(cardTextSpan, cardToggleBtn);
md.append(card);
m1.append(md);

let activeTextNodes = [{ nodeValue: "Webcodex", parentElement: cardTextSpan, rect: { left: 483.5, right: 498, top: 260, bottom: 282, width: 14.5, height: 22 } }];
let currentActiveText = null;
m1.ownerDocument = {
  createTreeWalker: () => {
    let i = 0;
    return { nextNode: () => (i < activeTextNodes.length ? activeTextNodes[i++] : null) };
  },
  createRange: () => ({
    setStart(n) { currentActiveText = n; },
    setEnd() {},
    getBoundingClientRect: () => currentActiveText?.rect ?? { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 },
  }),
};

const msgs = [{ role: "user", el: u1 }, { role: "model", el: m1 }];
const stampsObj = {
  "b7fb282c66704160:u:id:r_9000e33c0b8670bd_u": t1 - 2_000,
  "b7fb282c66704160:m:id:r_9000e33c0b8670bd": t1,
};
const endStampsObj = {
  "b7fb282c66704160:m:id:r_9000e33c0b8670bd": t1 + 26 * 60_000,
};

const gemini = {
  SEL: {
    userQuery: "user-query",
    userBubble: ".user-query-bubble-with-background",
    modelResponse: "model-response",
    modelText: ".markdown",
    thoughts: "model-thoughts",
    responseActions: "message-actions",
    error: ".error-message",
  },
  route: () => ({ conversationId: "b7fb282c66704160", isChat: true }),
  isGenerating: () => false,
  isReplyStreaming: () => false,
  messages: () => msgs,
  qa: (sel) => (sel === "model-response" ? [m1] : sel === "user-query" ? [u1] : []),
  scroller: () => null,
  editor: () => null,
  responseId: (el) => el.id,
  messageText: (el) => el.textContent,
  watch: () => () => {},
};

const ctx = {
  settings: { showDate: false, hideOwnMessages: false },
  signal: new AbortController().signal,
  use: () => gemini,
  tryUse: () => null,
  css: () => () => {},
  cleanup: () => {},
  on: (ev, fn) => {
    if (!listeners.has(ev)) listeners.set(ev, []);
    listeners.get(ev).push(fn);
    return () => {};
  },
  emit: (ev, p) => {
    for (const fn of listeners.get(ev) ?? []) fn(p);
  },
  setTimeout: (fn) => { timeouts.push(fn); return timeouts.length; },
  setInterval: (fn) => { intervals.push(fn); return intervals.length; },
  data: {
    get: async (k) => (k === "stamps" ? stampsObj : k === "endStamps" ? endStampsObj : {}),
    set: async () => {},
  },
};

def.start(ctx);
await new Promise((r) => setTimeout(r, 15));
while (timeouts.length) timeouts.shift()();

const frame0ModelStart = m1.style.getPropertyValue("--ggpp-ts-start");
const frame0UserEnd = u1.style.getPropertyValue("--ggpp-ts-end");

// Now simulate a late <spark-thinking-steps> + <div class="thinking-header" aria-expanded="false"> mount
// AFTER >6s idle even if card had previously sat at a temporary offset (e.g. 190px):
// verify periodic interval detects stateKey change (no collision with cardToggleBtn[aria-expanded="false"]!) and heals to 164px!
m1.style.setProperty("--ggpp-ts-start", "190px");
const spark = mkNode("spark-thinking-steps", {
  rect: { left: 463.5, right: 1171.5, top: 182, bottom: 226, width: 708, height: 44 },
});
const hdr = mkNode("div", {
  classes: ["thinking-header", "clickable", "done"],
  attrs: { "aria-expanded": "false" },
  rect: { left: 463.5, right: 1171.5, top: 182, bottom: 210, width: 708, height: 28 },
});
const hdrSpan = mkNode("span", {
  rect: { left: 463.5, right: 588.5, top: 184, bottom: 208, width: 125, height: 24 },
});
hdr.append(hdrSpan);
spark.append(hdr);
m1.children.unshift(spark);
spark.parentElement = m1;
activeTextNodes = [
  { nodeValue: "Finished thinking", parentElement: hdrSpan, rect: { left: 463.5, right: 472, top: 184, bottom: 208, width: 8.5, height: 24 } },
  ...activeTextNodes,
];

now += 10_000;
for (const iv of intervals) iv();
while (timeouts.length) timeouts.shift()();

const afterSparkMountStart = m1.style.getPropertyValue("--ggpp-ts-start");

console.log(JSON.stringify({ frame0ModelStart, frame0UserEnd, afterSparkMountStart }));
process.exit(0);
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(mtTarget), "../../../.."),
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.frame0ModelStart).toBe("164px");
    expect(out.frame0UserEnd).toBe("12px");
    expect(out.afterSparkMountStart).toBe("164px");
  });
});
