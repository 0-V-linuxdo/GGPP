import { describe, expect, test } from "bun:test";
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

  test("v0.2.256: aligns Reply 1 (16:33 - 16:34) and 22m-delayed subagent Reply 2 (16:57 - 16:57) without inheriting Reply 1 logical-turn fiber timestamp", () => {
    const target = fileURLToPath(new URL("./index.ts", import.meta.url));
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.MT_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: () => ["M0 0"] }),
}));

const baseDay = new Date(2026, 11, 26, 16, 33, 0, 0).getTime(); // 16:33:00 local
let now = baseDay;
Date.now = () => now;

function makeEl(tag, id = "") {
  const attrs = {};
  if (id) attrs.id = id;
  const el = {
    tagName: tag.toUpperCase(),
    id,
    className: "",
    dataset: {},
    style: { setProperty() {}, removeProperty() {} },
    textContent: "",
    parentNode: null,
    get parentElement() { return el.parentNode; },
    children: [],
    isConnected: true,
    setAttribute(k, v) {
      attrs[k] = String(v);
      if (k === "data-ggpp-ts") el.dataset.ggppTs = String(v);
    },
    getAttribute(k) {
      if (k === "data-ggpp-ts") return el.dataset.ggppTs ?? null;
      return attrs[k] ?? null;
    },
    hasAttribute(k) {
      if (k === "data-ggpp-ts") return el.dataset.ggppTs !== undefined;
      return k in attrs;
    },
    removeAttribute(k) {
      delete attrs[k];
      if (k === "data-ggpp-ts") delete el.dataset.ggppTs;
    },
    matches(sel) {
      return sel.split(",").some((s) => {
        const t = s.trim();
        if (t === "user-query") return el.tagName === "USER-QUERY";
        if (t === "model-response") return el.tagName === "MODEL-RESPONSE";
        if (t === ".conversation-container") return el.className === "conversation-container";
        return false;
      });
    },
    closest(sel) {
      for (let cur = el; cur; cur = cur.parentNode) {
        if (cur.matches?.(sel)) return cur;
      }
      return null;
    },
    append(...nodes) {
      for (const n of nodes) {
        el.children.push(n);
        n.parentNode = el;
      }
    },
    contains(target) {
      for (let cur = target; cur; cur = cur.parentNode) {
        if (cur === el) return true;
      }
      return false;
    },
    cloneNode() {
      const c = makeEl(el.tagName, el.id);
      c.textContent = el.textContent;
      return c;
    },
    getBoundingClientRect() { return { left: 100, right: 600, top: 0, bottom: 40, width: 500, height: 40 }; },
    querySelector() { return null; },
    querySelectorAll(sel) {
      if (sel === "model-response") return el.children.filter((c) => c.tagName === "MODEL-RESPONSE");
      return [];
    },
  };
  return el;
}

globalThis.document = {
  hidden: false,
  documentElement: { lang: "en-US" },
  addEventListener() {},
  querySelectorAll() { return []; },
};
globalThis.window = {
  addEventListener() {},
  getComputedStyle: () => ({ paddingLeft: "0px", paddingRight: "0px", display: "block", visibility: "visible", opacity: "1" }),
};

let generating = false;
const listeners = new Map();
const watchers = new Map();
const allEls = [];

const gemini = {
  SEL: {
    userQuery: "user-query",
    modelResponse: "model-response",
    conversationTurn: ".conversation-container",
    responseActions: "message-actions",
    error: ".error-message",
    sendButton: ".send",
    conversationRow: ".row",
    conversationLink: "a",
  },
  route: () => ({ conversationId: "c_arc_ts_align", href: "https://gemini.google.com/app/c_arc_ts_align", path: "/app/c_arc_ts_align", isHome: false }),
  isGenerating: () => generating,
  hasUserPromptContent: (u) => Boolean(u.textContent),
  responseId: (m) => m.getAttribute("data-response-id"),
  messageText: (el) => el.textContent || "",
  messages: () => allEls.map((el, index) => ({ role: el.tagName === "USER-QUERY" ? "user" : "model", el, index, text: el.textContent })),
  qa: (sel) => {
    if (sel === "user-query") return allEls.filter((e) => e.tagName === "USER-QUERY");
    if (sel === "model-response") return allEls.filter((e) => e.tagName === "MODEL-RESPONSE");
    return [];
  },
  q: () => null,
  scroller: () => null,
  editor: () => null,
  watch(sel, fn) { watchers.set(sel, fn); return () => {}; },
};

const mod = await import(pathToFileURL(target).href);
const plugin = mod.default;
await plugin.start({
  settings: { showDate: false, use24h: true, hideOwnMessages: false },
  signal: { aborted: false },
  use: () => gemini,
  css() {},
  on(ev, fn) { listeners.set(ev, fn); },
  emit() {},
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  setInterval: () => 0,
  cleanup() {},
  data: { async get(_k, fb) { return fb; }, async set() {} },
});

// Advance past 2500ms route-load grace
now += 5_000;
const tSend = new Date(2026, 11, 26, 16, 33, 0, 0).getTime();
now = tSend;

const turnWrap = makeEl("div");
turnWrap.className = "conversation-container";
turnWrap.id = "c_turn_shared_arc";

const user1 = makeEl("user-query", "u_arc_1");
user1.textContent = "Inspect Arc theme colors";
turnWrap.append(user1);
allEls.push(user1);
listeners.get("gemini:send")();
watchers.get("user-query")?.(user1);

// Reply 1 mounts at 16:33:01 and settles at 16:34:18 (77s) via gemini:reply-turn-end while subagents keep running
now = tSend + 1_000;
generating = true;
const model1 = makeEl("model-response");
model1.setAttribute("data-response-id", "r_shared_arc_0001");
model1.textContent = "Investigated Arc app color settings";
// Attach Neon Island logical-turn fiber timestamp = 16:34:00
const turn1FiberTs = new Date(2026, 11, 26, 16, 34, 0, 0).getTime();
model1.__reactFiber$1 = { memoizedProps: { value: { timestampMs: turn1FiberTs } }, return: null };
turnWrap.append(model1);
allEls.push(model1);
listeners.get("gemini:response-start")({ conversationId: "c_arc_ts_align", startedAt: now, turnStartedAt: now, workflowStartedAt: now });
watchers.get("model-response")?.(model1);

now = tSend + 78_000; // 16:34:18
model1.setAttribute("data-turn-status", "settled");
listeners.get("gemini:reply-turn-end")({
  conversationId: "c_arc_ts_align",
  startedAt: tSend + 1_000,
  duration: 77_000,
  turnStartedAt: tSend + 1_000,
  turnDuration: 77_000,
  workflowStartedAt: tSend + 1_000,
  workflowComplete: false,
});
const m1AfterReplyEnd = model1.dataset.ggppTs;
const m1DurAfterReplyEnd = Number(model1.dataset.ggppDurationMs);

// 22m 42s later (16:57:00), Reply 2 mounts with the SAME parent turn fiber timestampMs (16:34:00!) and finishes in 8s (16:57:08)
const t2Start = new Date(2026, 11, 26, 16, 57, 0, 0).getTime();
now = t2Start;
const model2 = makeEl("model-response");
model2.setAttribute("data-response-id", "r_shared_arc_0001");
model2.textContent = "Gemini encountered a delay processing the request.";
model2.__reactFiber$2 = { memoizedProps: { value: { timestampMs: turn1FiberTs } }, return: null };
turnWrap.append(model2);
allEls.push(model2);
listeners.get("gemini:reply-turn-start")({
  conversationId: "c_arc_ts_align",
  startedAt: t2Start,
  turnStartedAt: t2Start,
  workflowStartedAt: tSend + 1_000,
});
watchers.get("model-response")?.(model2);

now = t2Start + 8_000; // 16:57:08
generating = false;
model2.setAttribute("data-turn-status", "settled");
listeners.get("gemini:response-end")({
  conversationId: "c_arc_ts_align",
  startedAt: tSend + 1_000,
  duration: now - (tSend + 1_000),
  turnStartedAt: t2Start,
  turnDuration: 8_000,
  workflowStartedAt: tSend + 1_000,
  workflowDuration: now - (tSend + 1_000),
  workflowComplete: true,
});

console.log(JSON.stringify({
  m1AfterReplyEnd,
  m1DurAfterReplyEnd,
  m1Final: model1.dataset.ggppTs,
  m2Final: model2.dataset.ggppTs,
  m2DurFinal: Number(model2.dataset.ggppDurationMs),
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
    expect(out.m1AfterReplyEnd).toBe("16:33 - 16:34");
    expect(out.m1DurAfterReplyEnd).toBe(77_000);
    expect(out.m1Final).toBe("16:33 - 16:34");
    expect(out.m2Final).toBe("16:57 - 16:57");
    expect(out.m2DurFinal).toBe(8_000);
  });

  test("unstamped historical and multi-response model turns run relabel() without ReferenceError (idx in scope for fiber fallback guard)", () => {
    const target = resolve(here, "./index.ts");
    const driver = String.raw`
const baseDate = new Date(2026, 11, 26, 17, 10, 0, 0);
let now = baseDate.getTime();
Date.now = () => now;

function makeEl(tag, text = "") {
  const attrs = new Map();
  const children = [];
  const dataset = {};
  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    id: "",
    className: "",
    textContent: text,
    dataset,
    children,
    parentNode: null,
    get parentElement() { return this.parentNode; },
    isConnected: true,
    offsetWidth: 640,
    style: {
      props: new Map(),
      getPropertyValue(k) { return this.props.get(k) ?? ""; },
      setProperty(k, v) { this.props.set(k, v); },
      removeProperty(k) { this.props.delete(k); },
    },
    classList: { contains: () => false, add() {}, remove() {}, toggle() {} },
    hasAttribute(k) {
      if (k === "data-ggpp-ts") return dataset.ggppTs !== undefined;
      return attrs.has(k);
    },
    getAttribute(k) {
      if (k === "id") return this.id || null;
      if (k === "data-ggpp-ts") return dataset.ggppTs ?? null;
      return attrs.get(k) ?? null;
    },
    setAttribute(k, v) {
      if (k === "id") this.id = String(v);
      else if (k === "data-ggpp-ts") dataset.ggppTs = String(v);
      else attrs.set(k, String(v));
    },
    removeAttribute(k) {
      if (k === "data-ggpp-ts") delete dataset.ggppTs;
      else attrs.delete(k);
    },
    append(...nodes) {
      for (const n of nodes) {
        n.parentNode = this;
        children.push(n);
      }
    },
    matches(sel) {
      return sel.split(",").some((s) => s.trim().toUpperCase() === this.tagName);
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
    cloneNode() { return makeEl(tag, this.textContent); },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 640, bottom: 48, width: 640, height: 48 }),
  };
  return el;
}

const turnWrap = makeEl("div");
const histUser = makeEl("user-query", "Historical prompt without stored stamp");
const histModel1 = makeEl("model-response", "First historical model reply");
histModel1.setAttribute("data-response-id", "r_hist_turn_01");
const fiberTs = new Date(2026, 11, 26, 17, 10, 0, 0).getTime();
histModel1.__reactFiber$1 = { memoizedProps: { value: { timestampMs: fiberTs } }, return: null };

const histModel2 = makeEl("model-response", "Second unstamped synthesis reply sharing turn fiber");
histModel2.setAttribute("data-response-id", "r_hist_turn_01");
histModel2.__reactFiber$2 = { memoizedProps: { value: { timestampMs: fiberTs } }, return: null };

const histModelNoFiber = makeEl("model-response", "Unstamped model reply with no fiber timestamp");
histModelNoFiber.setAttribute("data-response-id", "r_hist_turn_02");

turnWrap.append(histUser, histModel1, histModel2, histModelNoFiber);
const allEls = [histUser, histModel1, histModel2, histModelNoFiber];

globalThis.sessionStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};
globalThis.window = {
  addEventListener: () => {},
  removeEventListener: () => {},
  getComputedStyle: () => ({ paddingLeft: "0px", display: "block", visibility: "visible", opacity: "1" }),
};
globalThis.document = {
  visibilityState: "visible",
  hidden: false,
  documentElement: { lang: "en" },
  addEventListener: () => {},
  removeEventListener: () => {},
  querySelector: () => null,
  querySelectorAll: () => [],
};
globalThis.MutationObserver = class { observe() {} disconnect() {} };
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.requestAnimationFrame = (fn) => { fn(0); return 1; };
globalThis.cancelAnimationFrame = () => {};

const listeners = new Map();
const gemini = {
  SEL: {
    userQuery: "user-query",
    modelResponse: "model-response",
    conversationTurn: "conversation-container",
    modelText: ".markdown",
    immersiveHost: "immersive-editor",
    immersivePanel: "immersive-panel",
    immersiveChip: "immersive-chip",
    sendButton: "button.send",
    editor: ".ql-editor",
  },
  route: () => ({ conversationId: "c_hist_idx_scope", isApp: true }),
  isGenerating: () => false,
  isReplyStreaming: () => false,
  hasUserPromptContent: (el) => Boolean(el?.textContent?.trim()),
  responseId: (el) => el?.getAttribute?.("data-response-id") ?? null,
  messageText: (el) => el?.textContent ?? "",
  messages: () => allEls.map((el) => ({
    role: el.tagName === "USER-QUERY" ? "user" : "model",
    el,
    text: el.textContent,
  })),
  q: () => null,
  qa: (sel) => allEls.filter((el) => el.matches(sel)),
  scroller: () => null,
  watch: () => () => {},
};
const ctx = {
  settings: { showDate: false, hideOwnMessages: false },
  signal: new AbortController().signal,
  css: () => {},
  cleanup: () => {},
  setTimeout: (fn) => { fn(); return 0; },
  setInterval: () => 0,
  emit: () => {},
  use: () => gemini,
  on: (ev, fn) => listeners.set(ev, fn),
  data: {
    get: async (_k, def) => def,
    set: async () => {},
  },
};

const { mock } = await import("bun:test");
const { dirname, resolve } = await import("node:path");
const here = dirname(process.env.MT_INDEX);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin(d) { return d; } }));
const mod = await import(process.env.MT_INDEX);
await mod.default.start(ctx);
await new Promise((r) => setTimeout(r, 20));

// Trigger multiple relabel passes to ensure zero ReferenceError on unstamped model-response elements
listeners.get("gemini:generating")?.(false);
listeners.get("gemini:route")?.();
await new Promise((r) => setTimeout(r, 20));

console.log(JSON.stringify({
  m1Ts: histModel1.dataset.ggppTs ?? null,
  m2Ts: histModel2.dataset.ggppTs ?? null,
  noFiberTs: histModelNoFiber.dataset.ggppTs ?? null,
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
    expect(out.m1Ts).toBe("17:10");
    expect(out.m2Ts).toBeNull();
    expect(out.noFiberTs).toBeNull();
  });

  test("reloading at 18:11 during active Turn 1b streaming never overwrites 18:03 prompt/Turn 1a with 18:11, self-heals already-poisoned 18:11 stamps against 18:03 fiber timestampMs, and recovers 18:03 - 18:11 range from 8m 10s done timer badge", () => {
    const target = resolve(here, "./index.ts");
    const driver = String.raw`
const t1803 = new Date(2026, 11, 26, 18, 3, 0, 0).getTime();
const t1811 = new Date(2026, 11, 26, 18, 11, 0, 0).getTime();
let now = t1811; // Page reloads at 18:11:00 while Turn 1b is streaming!
Date.now = () => now;

function makeEl(tag, text = "") {
  const attrs = new Map();
  const children = [];
  const dataset = {};
  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    id: "",
    className: "",
    textContent: text,
    dataset,
    children,
    parentNode: null,
    get parentElement() { return this.parentNode; },
    isConnected: true,
    offsetWidth: 640,
    style: {
      props: new Map(),
      getPropertyValue(k) { return this.props.get(k) ?? ""; },
      setProperty(k, v) { this.props.set(k, v); },
      removeProperty(k) { this.props.delete(k); },
    },
    classList: {
      contains: (c) => String(el.className || "").split(/\s+/).includes(c),
      add() {},
      remove() {},
      toggle() {},
    },
    hasAttribute(k) {
      if (k === "data-ggpp-ts") return dataset.ggppTs !== undefined;
      return attrs.has(k);
    },
    getAttribute(k) {
      if (k === "id") return this.id || null;
      if (k === "data-ggpp-ts") return dataset.ggppTs ?? null;
      return attrs.get(k) ?? null;
    },
    setAttribute(k, v) {
      if (k === "id") this.id = String(v);
      else if (k === "data-ggpp-ts") dataset.ggppTs = String(v);
      else if (k === "class") this.className = String(v);
      else attrs.set(k, String(v));
    },
    removeAttribute(k) {
      if (k === "data-ggpp-ts") delete dataset.ggppTs;
      else attrs.delete(k);
    },
    append(...nodes) {
      for (const n of nodes) {
        n.parentNode = this;
        children.push(n);
      }
    },
    matches(sel) {
      if (!sel) return false;
      return String(sel).split(",").some((s) => s.trim().toUpperCase() === this.tagName);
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
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; },
    querySelectorAll(sel) {
      if (!sel) return [];
      const out = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (
            sel.includes(".ggpp-response-timer[data-state='done']") &&
            String(c.className || "").includes("ggpp-response-timer") &&
            c.dataset?.state === "done"
          ) {
            out.push(c);
          } else if (c.matches?.(sel)) {
            out.push(c);
          }
          walk(c);
        }
      };
      walk(this);
      return out;
    },
    cloneNode() { return makeEl(tag, this.textContent); },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 640, bottom: 48, width: 640, height: 48 }),
  };
  return el;
}

const wrap = makeEl("div");
const u1 = makeEl("user-query", "使用agents并行处理任务! 要求:一边查,一边修!");
u1.setAttribute("data-turn-id", "r_a1b2c3d4e5f6");
u1.__reactFiber$u = { memoizedProps: { value: { timestampMs: t1803 } }, return: null };

const m1 = makeEl("model-response", "Finished thinking");
m1.setAttribute("data-response-id", "r_a1b2c3d4e5f6");
m1.setAttribute("data-turn-status", "settled");
m1.__reactFiber$m1 = { memoizedProps: { value: { timestampMs: t1803 } }, return: null };
// ResponseTimer already mounted its 8m 10s (490,000ms) done badge on m1!
const doneBadge = makeEl("span");
doneBadge.setAttribute("class", "ggpp-response-timer");
doneBadge.dataset.state = "done";
doneBadge.dataset.turnElapsedMs = "490000";
doneBadge.dataset.elapsedMs = "490000";
m1.append(doneBadge);

const m2 = makeEl("model-response", "Finished thinking");
m2.setAttribute("data-response-id", "r_a1b2c3d4e5f6");
m2.setAttribute("data-turn-status", "streaming");
m2.__reactFiber$m2 = { memoizedProps: { value: { timestampMs: t1803 } }, return: null };

wrap.append(u1, m1, m2);
const allEls = [u1, m1, m2];

// Simulate ALREADY-POISONED 18:11:03 stamps in IndexedDB for u1 and m1 (real hex stable keys!), while m2 is unstamped streaming!
const poisoned1811 = t1811 + 3_000;
const persistedStamps = {
  "r_a1b2c3d4e5f6:u": poisoned1811,
  "a1b2c3d4e5f6:u": poisoned1811,
  "r_a1b2c3d4e5f6": poisoned1811,
  "a1b2c3d4e5f6:m": poisoned1811,
};

globalThis.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.window = {
  addEventListener: () => {},
  removeEventListener: () => {},
  getComputedStyle: () => ({ paddingLeft: "0px", display: "block", visibility: "visible", opacity: "1" }),
};
globalThis.document = {
  visibilityState: "visible",
  hidden: false,
  documentElement: { lang: "zh-CN" },
  addEventListener: () => {},
  removeEventListener: () => {},
  querySelector: () => null,
  querySelectorAll: () => [],
};
globalThis.MutationObserver = class { observe() {} disconnect() {} };
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.requestAnimationFrame = (fn) => { fn(0); return 1; };
globalThis.cancelAnimationFrame = () => {};

let intervalCb = null;
const gemini = {
  SEL: {
    userQuery: "user-query",
    modelResponse: "model-response",
    conversationTurn: "conversation-container",
    modelText: ".markdown",
    immersiveHost: "immersive-editor",
    immersivePanel: "immersive-panel",
    immersiveChip: "immersive-chip",
    sendButton: "button.send",
    editor: ".ql-editor",
  },
  route: () => ({ conversationId: "c_reload_1811_fix", isApp: true }),
  isGenerating: () => true,
  isReplyStreaming: () => true,
  hasUserPromptContent: (el) => Boolean(el?.textContent?.trim()),
  responseId: (el) => el?.getAttribute?.("data-response-id") ?? null,
  messageText: (el) => el?.textContent ?? "",
  messages: () => allEls.map((el) => ({
    role: el.tagName === "USER-QUERY" ? "user" : "model",
    el,
    text: el.textContent,
  })),
  q: () => null,
  qa: (sel) => allEls.filter((el) => el.matches(sel)),
  scroller: () => null,
  watch: (_sel, fn) => {
    for (const el of allEls) {
      if (el.matches(_sel)) fn(el);
    }
    return () => {};
  },
};
const ctx = {
  settings: { showDate: false, hideOwnMessages: false },
  signal: new AbortController().signal,
  css: () => {},
  cleanup: () => {},
  setTimeout: (fn) => { fn(); return 0; },
  setInterval: (fn) => { intervalCb = fn; return 1; },
  emit: () => {},
  use: () => gemini,
  on: () => {},
  data: {
    get: async (k, def) => (k === "stamps" ? { ...persistedStamps } : def),
    set: async () => {},
  },
};

const { mock } = await import("bun:test");
const { dirname, resolve } = await import("node:path");
const here = dirname(process.env.MT_INDEX);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin(d) { return d; } }));
const mod = await import(process.env.MT_INDEX);
await mod.default.start(ctx);
await new Promise((r) => setTimeout(r, 20));

// Advance past the 2.5s route-load grace window (18:11:15, 14.5s into Turn 1b streaming!) and run idleRelabelTick!
now = t1811 + 14_500;
intervalCb?.();

console.log(JSON.stringify({
  u1Ts: u1.dataset.ggppTs ?? null,
  m1Ts: m1.dataset.ggppTs ?? null,
  m2Ts: m2.dataset.ggppTs ?? null,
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
    expect(out.u1Ts).toBe("18:03");
    expect(out.m1Ts).toBe("18:03 - 18:11");
    expect(out.m2Ts).toBe("18:11");
  });
});
