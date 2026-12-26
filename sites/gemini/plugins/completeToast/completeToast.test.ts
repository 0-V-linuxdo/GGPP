import { describe, expect, test } from "bun:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

describe("completeToast premature-completion guards", () => {
  test("suppresses premature response-end/response-elsewhere while generating or spinning, and hides stale toast on resume", () => {
    const target = fileURLToPath(new URL("./index.ts", import.meta.url));
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.COMPLETE_TOAST_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: () => ["M0 0"] }),
}));

class FakeNode {}
globalThis.Node = FakeNode;
function makeEl(tag, attrs = {}, children = []) {
  const el = Object.assign(new FakeNode(), {
    tagName: tag.toUpperCase(),
    className: attrs.class || "",
    textContent: "",
    children: [],
    parentElement: null,
    isConnected: false,
    attrs: { ...attrs },
    addEventListener() {},
    setAttribute(k, v) { el.attrs[k] = v; },
    getAttribute(k) { return el.attrs[k] ?? null; },
    closest() { return null; },
    append(...nodes) {
      for (const n of nodes) {
        if (typeof n === "string") el.textContent += n;
        else if (n) { n.parentElement = el; n.isConnected = true; el.children.push(n); }
      }
    },
    remove() {
      el.isConnected = false;
      if (el.parentElement) {
        el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
        el.parentElement = null;
      }
    },
    querySelector(sel) {
      const cls = sel.startsWith(".") ? sel.slice(1) : "";
      for (const c of el.children) {
        if (cls && c.className.split(/\s+/).includes(cls)) return c;
        const found = c.querySelector?.(sel);
        if (found) return found;
      }
      return null;
    },
    querySelectorAll() { return []; },
  });
  el.append(...children);
  return el;
}

const body = makeEl("body");
let hidden = true;
globalThis.document = {
  get hidden() { return hidden; },
  body,
  addEventListener() {},
  createElement(tag) { return makeEl(tag); },
  createElementNS(_ns, tag) { return makeEl(tag); },
  createTextNode(t) { return String(t); },
};
globalThis.window = { setTimeout, clearTimeout };

let routeId = "conv-1";
let generating = true;
let rowSpinnerActive = true;

function makeSidebarRow(id, spinning) {
  const spinnerEl = {
    closest() { return null; },
    getAttribute(k) { return k === "data-mat-icon-name" ? "progress_activity" : ""; },
    getBoundingClientRect() { return { width: 16, height: 16 }; },
  };
  return {
    querySelector(sel) {
      if (sel === "a") return { href: "https://gemini.google.com/app/" + id };
      return null;
    },
    querySelectorAll() {
      return spinning ? [spinnerEl] : [];
    },
  };
}

const listeners = new Map();
const gemini = {
  SEL: { conversationRow: ".row", conversationLink: "a" },
  route: () => ({ conversationId: routeId }),
  isGenerating: () => generating,
  newChatUrl: () => "https://gemini.google.com/app",
  navigate() {},
  qa: (sel) => (sel === ".row" ? [makeSidebarRow("conv-2", rowSpinnerActive)] : []),
};

const ctx = {
  settings: { keepUntilDismissed: true, duration: 6, showPreview: true, whenHidden: true },
  signal: new AbortController().signal,
  css() {},
  cleanup() {},
  use: (id) => (id === "gemini" ? gemini : {}),
  on(ev, fn) { listeners.set(ev, fn); },
};

const mod = await import(pathToFileURL(target).href);
mod.default.start(ctx);

// 1) Partial subagent response-end while generating === true must NOT toast or poison seenReplies.
listeners.get("gemini:response-end")({
  conversationId: "conv-1",
  title: "Task Chat",
  hidden: true,
  responseId: "resp-1",
  text: "Subagent 1 done",
});
const countWhileGenerating = body.children.length;

// 2) Final response-end with same responseId once generating === false MUST toast.
generating = false;
listeners.get("gemini:response-end")({
  conversationId: "conv-1",
  title: "Task Chat",
  hidden: true,
  responseId: "resp-1",
  text: "All subagents finished!",
});
const countAfterFinalEnd = body.children.length;

// 3) Resuming generation on conv-1 hides the stale toast.
listeners.get("gemini:response-start")({ conversationId: "conv-1", title: "Task Chat", hidden: true });
const countAfterResumeStart = body.children.length;

// 4) response-elsewhere while conv-2 sidebar row still has a native spinner must NOT toast.
listeners.get("gemini:response-elsewhere")({
  conversationId: "conv-2",
  title: "Background Chat",
  hidden: false,
  responseId: "resp-2",
});
const countWhileRowSpinning = body.children.length;

// 5) response-elsewhere for currently visible active chat conv-1 must NOT toast.
hidden = false;
listeners.get("gemini:response-elsewhere")({
  conversationId: "conv-1",
  title: "Task Chat",
  hidden: false,
  responseId: "resp-1b",
});
const countForVisibleCurrent = body.children.length;

// 6) Once conv-2 spinner clears, response-elsewhere with same responseId MUST toast.
rowSpinnerActive = false;
listeners.get("gemini:response-elsewhere")({
  conversationId: "conv-2",
  title: "Background Chat",
  hidden: false,
  responseId: "resp-2",
});
const countAfterSpinnerCleared = body.children.length;

// 7) stream-start on conv-2 hides its stale toast.
listeners.get("gemini:stream-start")({ conversationId: "conv-2", title: "Background Chat", hidden: false });
const countAfterStreamResume = body.children.length;

// 8) gemini:generating(true) hides a stale toast for the active chat.
hidden = true;
listeners.get("gemini:response-end")({
  conversationId: "conv-1",
  title: "Task Chat",
  hidden: true,
  responseId: "resp-3",
  text: "Done",
});
const countBeforeGenTrue = body.children.length;
listeners.get("gemini:generating")(true);
const countAfterGenTrue = body.children.length;

console.log(JSON.stringify({
  countWhileGenerating,
  countAfterFinalEnd,
  countAfterResumeStart,
  countWhileRowSpinning,
  countForVisibleCurrent,
  countAfterSpinnerCleared,
  countAfterStreamResume,
  countBeforeGenTrue,
  countAfterGenTrue,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, COMPLETE_TOAST_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.countWhileGenerating).toBe(0);
    expect(out.countAfterFinalEnd).toBe(1);
    expect(out.countAfterResumeStart).toBe(0);
    expect(out.countWhileRowSpinning).toBe(0);
    expect(out.countForVisibleCurrent).toBe(0);
    expect(out.countAfterSpinnerCleared).toBe(1);
    expect(out.countAfterStreamResume).toBe(0);
    expect(out.countBeforeGenTrue).toBe(1);
    expect(out.countAfterGenTrue).toBe(0);
  });

  test("does not toast Response ready for a spinning Neon Island background chat while foreground is a finalized chat, and auto-toasts once spinner clears", () => {
    const target = fileURLToPath(new URL("./index.ts", import.meta.url));
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.COMPLETE_TOAST_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: () => ["M0 0"] }),
}));

class FakeNode {}
globalThis.Node = FakeNode;
function makeEl(tag, attrs = {}, children = []) {
  const el = Object.assign(new FakeNode(), {
    tagName: tag.toUpperCase(),
    className: attrs.class || "",
    textContent: "",
    children: [],
    parentElement: null,
    isConnected: false,
    attrs: { ...attrs },
    addEventListener() {},
    setAttribute(k, v) { el.attrs[k] = v; },
    getAttribute(k) { return el.attrs[k] ?? null; },
    closest() { return null; },
    append(...nodes) {
      for (const n of nodes) {
        if (typeof n === "string") el.textContent += n;
        else if (n) { n.parentElement = el; n.isConnected = true; el.children.push(n); }
      }
    },
    remove() {
      el.isConnected = false;
      if (el.parentElement) {
        el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
        el.parentElement = null;
      }
    },
    querySelector(sel) {
      const cls = sel.startsWith(".") ? sel.slice(1) : "";
      for (const c of el.children) {
        if (cls && c.className.split(/\s+/).includes(cls)) return c;
        const found = c.querySelector?.(sel);
        if (found) return found;
      }
      return null;
    },
    querySelectorAll() { return []; },
  });
  el.append(...children);
  return el;
}

const body = makeEl("body");
let hidden = false;
globalThis.document = {
  get hidden() { return hidden; },
  body,
  addEventListener() {},
  createElement(tag) { return makeEl(tag); },
  createElementNS(_ns, tag) { return makeEl(tag); },
  createTextNode(t) { return String(t); },
};
globalThis.window = { setTimeout, clearTimeout };

// Foreground is a finalized old chat ("会议记录内容整理与摘要") with action bar mounted.
const finalizedForegroundResp = {
  querySelector: (sel) => (sel.includes("chat-response-action-bar") ? {} : null),
};

// Background chat ("GG++新UI适配测试") is a direct <a> row with a Neon Island .lumi-symbols spinner.
let bgRowSpinning = true;
const bgIslandSpinner = {
  tagName: "SPAN",
  childElementCount: 0,
  textContent: "progress_activity",
  isConnected: true,
  closest: () => null,
  getAttribute: () => null,
  hasAttribute: () => false,
  getBoundingClientRect: () => ({ width: 16, height: 16 }),
};
const bgRow = {
  querySelector: () => null,
  getAttribute: (k) => (k === "href" ? "/app/bg99887766" : null),
  querySelectorAll: (sel) => (bgRowSpinning && sel.includes(".lumi-symbols") ? [bgIslandSpinner] : []),
};

const listeners = new Map();
const cleanups = [];
const gemini = {
  SEL: {
    conversationRow: "[data-testid='conversation']",
    conversationLink: "a[href*='/app/']",
    modelResponse: "[data-test-id='model-response']",
    responseActions: "[data-testid='chat-response-action-bar']",
    error: ".error-message",
  },
  route: () => ({ conversationId: "fg11223344" }),
  isGenerating: () => false,
  newChatUrl: () => "https://gemini.google.com/app",
  navigate() {},
  qa: (sel) => {
    if (sel === "[data-testid='conversation']") return [bgRow];
    if (sel === "[data-test-id='model-response']") return [finalizedForegroundResp];
    return [];
  },
};

const ctx = {
  settings: { keepUntilDismissed: true, duration: 6, showPreview: true, whenHidden: true },
  signal: new AbortController().signal,
  css() {},
  cleanup(fn) { cleanups.push(fn); },
  use: (id) => (id === "gemini" ? gemini : {}),
  on(ev, fn) { listeners.set(ev, fn); },
};

const mod = await import(pathToFileURL(target).href);
mod.default.start(ctx);

// 1) response-elsewhere with c_ prefix while bgRow has Neon Island spinner -> MUST NOT toast!
listeners.get("gemini:response-elsewhere")({
  conversationId: "c_bg99887766",
  title: "GG++新UI适配测试",
  hidden: false,
  responseId: "resp-bg-1",
});
const countAfterElsewhereSpinning = body.children.length;

// 2) response-end with hidden=true & away=true while foreground is finalized -> MUST NOT be bypassed by foreground DOM!
hidden = true;
listeners.get("gemini:response-end")({
  conversationId: "c_bg99887766",
  title: "GG++新UI适配测试",
  hidden: true,
  away: true,
  responseId: "resp-bg-2",
  text: "",
});
const countAfterEndSpinning = body.children.length;

// 3) Once background spinner clears, retry automatically delivers the toast!
hidden = false;
setTimeout(() => { bgRowSpinning = false; }, 120);
await new Promise((r) => setTimeout(r, 700));
const countAfterSpinnerCleared = body.children.length;

for (const fn of cleanups) fn();
console.log(JSON.stringify({
  countAfterElsewhereSpinning,
  countAfterEndSpinning,
  countAfterSpinnerCleared,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, COMPLETE_TOAST_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.countAfterElsewhereSpinning).toBe(0);
    expect(out.countAfterEndSpinning).toBe(0);
    expect(out.countAfterSpinnerCleared).toBe(1);
  });

  test("defaults to persistent keepUntilDismissed=true, stacks multiple background chats without evicting, normalizes c_ jump URLs, and closes individually on manual × or route jump", () => {
    const target = fileURLToPath(new URL("./index.ts", import.meta.url));
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.COMPLETE_TOAST_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: () => ["M0 0"] }),
}));

class FakeNode {}
globalThis.Node = FakeNode;
function makeEl(tag, attrs = {}, children = []) {
  const handlers = new Map();
  const el = Object.assign(new FakeNode(), {
    tagName: tag.toUpperCase(),
    className: attrs.class || "",
    textContent: "",
    children: [],
    parentElement: null,
    isConnected: false,
    attrs: { ...attrs },
    addEventListener(ev, fn) {
      const list = handlers.get(ev) || [];
      list.push(fn);
      handlers.set(ev, list);
    },
    click() {
      for (const fn of handlers.get("click") || []) fn({ stopPropagation() {}, preventDefault() {} });
    },
    setAttribute(k, v) { el.attrs[k] = v; if (k === "class") el.className = v; },
    getAttribute(k) { return el.attrs[k] ?? null; },
    closest() { return null; },
    prepend(...nodes) {
      for (const n of nodes.reverse()) {
        if (n && typeof n !== "string") { n.parentElement = el; n.isConnected = true; el.children.unshift(n); }
      }
    },
    append(...nodes) {
      for (const n of nodes) {
        if (typeof n === "string") el.textContent += n;
        else if (n) { n.parentElement = el; n.isConnected = true; el.children.push(n); }
      }
    },
    remove() {
      el.isConnected = false;
      if (el.parentElement) {
        el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
        el.parentElement = null;
      }
    },
    querySelector(sel) {
      const cls = sel.startsWith(".") ? sel.slice(1) : "";
      for (const c of el.children) {
        if (cls && c.className.split(/\s+/).includes(cls)) return c;
        const found = c.querySelector?.(sel);
        if (found) return found;
      }
      return null;
    },
    querySelectorAll(sel) {
      const cls = sel.startsWith(".") ? sel.slice(1) : "";
      const out = [];
      const walk = (node) => {
        for (const c of node.children || []) {
          if (cls && c.className.split(/\s+/).includes(cls)) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
  });
  el.append(...children);
  return el;
}

const body = makeEl("body");
globalThis.document = {
  hidden: false,
  documentElement: { lang: "zh-CN" },
  body,
  addEventListener() {},
  createElement(tag) { return makeEl(tag); },
  createElementNS(_ns, tag) { return makeEl(tag); },
  createTextNode(t) { return String(t); },
};
globalThis.window = { setTimeout, clearTimeout };

let routeId = "active00001111";
const navigated = [];
const listeners = new Map();
const gemini = {
  SEL: { conversationRow: ".row", conversationLink: "a" },
  route: () => ({ conversationId: routeId }),
  isGenerating: () => false,
  newChatUrl: () => "https://gemini.google.com/app",
  navigate(url) { navigated.push(url); },
  qa: () => [],
};

const mod = await import(pathToFileURL(target).href);
const defaultPersistent = mod.default.settings.keepUntilDismissed.default;

const ctx = {
  settings: { keepUntilDismissed: defaultPersistent, duration: 1, showPreview: true, whenHidden: true },
  signal: new AbortController().signal,
  css() {},
  cleanup() {},
  use: (id) => (id === "gemini" ? gemini : {}),
  on(ev, fn) { listeners.set(ev, fn); },
};
mod.default.start(ctx);

// Chat A and Chat B finish in background -> BOTH stack without evicting Chat A!
listeners.get("gemini:response-elsewhere")({
  conversationId: "c_aaaa111122223333",
  title: "Chat A",
  hidden: false,
  responseId: "r_a1",
});
listeners.get("gemini:response-elsewhere")({
  conversationId: "c_bbbb444455556666",
  title: "Chat B",
  hidden: false,
  responseId: "r_b1",
});
const stack = body.querySelector(".ggpp-ct-stack");
const stackedCount = stack ? stack.querySelectorAll(".ggpp-ct").length : 0;
const hasClearAll = Boolean(stack?.querySelector(".ggpp-ct-clear-btn"));

// Click Chat A main button -> jumps to normalized /app/aaaa111122223333 (no c_ prefix) and closes only Chat A!
const cardsBefore = stack.querySelectorAll(".ggpp-ct");
cardsBefore[0].querySelector(".ggpp-ct-main").click();
const countAfterClickJump = stack.querySelectorAll(".ggpp-ct").length;

// Navigating via route to Chat B -> closes Chat B and removes stack cleanly!
routeId = "bbbb444455556666";
listeners.get("gemini:route")();
const bodyChildrenAfterRoute = body.children.length;

console.log(JSON.stringify({
  defaultPersistent,
  stackedCount,
  hasClearAll,
  navigated,
  countAfterClickJump,
  bodyChildrenAfterRoute,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, COMPLETE_TOAST_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.defaultPersistent).toBe(true);
    expect(out.stackedCount).toBe(2);
    expect(out.hasClearAll).toBe(true);
    expect(out.navigated).toEqual(["https://gemini.google.com/app/aaaa111122223333"]);
    expect(out.countAfterClickJump).toBe(1);
    expect(out.bodyChildrenAfterRoute).toBe(0);
  });

  test("v0.2.256: defaults waitMode to 'full' (holds across workflowComplete:false & awaitingSynthesis until post-subagent synthesis finishes), renders interactive .ggpp-ct-mode-chip menu, and fires immediately on reply-turn-end in 'turn' mode", () => {
    const target = fileURLToPath(new URL("./index.ts", import.meta.url));
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.COMPLETE_TOAST_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: () => ["M0 0"] }),
}));

class FakeNode {}
globalThis.Node = FakeNode;
function makeEl(tag, attrs = {}, children = []) {
  const el = Object.assign(new FakeNode(), {
    tagName: tag.toUpperCase(),
    className: attrs.class || "",
    textContent: "",
    children: [],
    parentElement: null,
    isConnected: false,
    attrs: { ...attrs },
    onclick: attrs.onclick || null,
    addEventListener(type, fn) {
      if (type === "click") el.onclick = fn;
    },
    click() {
      el.onclick?.({ preventDefault() {}, stopPropagation() {}, currentTarget: el });
    },
    setAttribute(k, v) { el.attrs[k] = String(v); if (k === "class") el.className = String(v); },
    getAttribute(k) { return el.attrs[k] ?? null; },
    closest() { return null; },
    append(...nodes) {
      for (const n of nodes) {
        if (typeof n === "string") el.textContent += n;
        else if (n) { n.parentElement = el; n.isConnected = true; el.children.push(n); }
      }
    },
    remove() {
      el.isConnected = false;
      if (el.parentElement) {
        el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
        el.parentElement = null;
      }
    },
    querySelector(sel) { return el.querySelectorAll(sel)[0] ?? null; },
    querySelectorAll(sel) {
      const cls = sel.startsWith(".") ? sel.slice(1) : "";
      const out = [];
      const walk = (node) => {
        for (const c of node.children) {
          if (cls && c.className.split(/\s+/).includes(cls)) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
  });
  el.append(...children);
  return el;
}

const body = makeEl("body");
globalThis.document = {
  hidden: true,
  documentElement: { lang: "zh-CN" },
  body,
  addEventListener() {},
  createElement(tag) { return makeEl(tag); },
  createElementNS(_ns, tag) { return makeEl(tag); },
  createTextNode(t) { return String(t); },
};
globalThis.window = { setTimeout, clearTimeout };

let generating = false;
let replyStreaming = false;
let awaitingSynthesis = true;
let lastMenuItems = null;
const listeners = new Map();

const uiStub = {
  menu(_anchor, items) { lastMenuItems = items; },
};

const gemini = {
  SEL: {
    conversationRow: ".row",
    conversationLink: "a",
    modelResponse: "model-response",
    responseActions: "message-actions",
    error: ".error-message",
  },
  route: () => ({ conversationId: "c_wf_toast_1" }),
  title: () => "Arc Theme Audit",
  newChatUrl: () => "https://gemini.google.com/app",
  navigate() {},
  isGenerating: () => generating,
  isReplyStreaming: () => replyStreaming,
  isAwaitingSubagentSynthesis: () => awaitingSynthesis,
  messageText: () => "Final synthesized Arc color report",
  qa: (sel) => {
    if (sel === "model-response") {
      return [{
        textContent: "Final synthesized Arc color report",
        getAttribute: (k) => (k === "data-turn-status" ? "settled" : null),
        querySelector: () => ({}),
      }];
    }
    return [];
  },
};

const mod = await import(pathToFileURL(target).href);
const plugin = mod.default;
const defaultWaitMode = plugin.settings.waitMode.default;
const settings = {
  waitMode: defaultWaitMode,
  keepUntilDismissed: true,
  duration: 6,
  showPreview: true,
  whenHidden: true,
};

plugin.start({
  settings,
  signal: { aborted: false },
  use: (id) => (id === "ui" ? uiStub : gemini),
  tryUse: (id) => (id === "ui" ? uiStub : gemini),
  setSetting(k, v) { settings[k] = v; listeners.get("settings:completeToast")?.(); },
  css() {},
  on(ev, fn) { listeners.set(ev, fn); },
  cleanup() {},
});

// 1. Default "full" mode suppresses Turn 1a response-end when workflowComplete: false (and reply-turn-end)
listeners.get("gemini:reply-turn-end")({
  conversationId: "c_wf_toast_1",
  title: "Arc Theme Audit",
  hidden: true,
  responseId: "r_shared_1",
  text: "Launching 3 subagents...",
  workflowComplete: false,
});
listeners.get("gemini:response-end")({
  conversationId: "c_wf_toast_1",
  title: "Arc Theme Audit",
  hidden: true,
  responseId: "r_shared_1",
  text: "Launching 3 subagents...",
  workflowComplete: false,
});
const countDuringSubagentHold = body.querySelectorAll(".ggpp-ct").length;

// 2. Post-subagent synthesis finishes (workflowComplete: true, even with reused responseId!) -> toast fires!
awaitingSynthesis = false;
listeners.get("gemini:response-end")({
  conversationId: "c_wf_toast_1",
  title: "Arc Theme Audit",
  hidden: true,
  responseId: "r_shared_1",
  text: "Final synthesized Arc color report",
  workflowComplete: true,
});
const cardsAfterFullFinish = body.querySelectorAll(".ggpp-ct");
const countAfterFullFinish = cardsAfterFullFinish.length;
const bodyTextAfterFull = cardsAfterFullFinish[0]?.querySelector(".ggpp-ct-body")?.textContent ?? "";

// 3. Click .ggpp-ct-mode-chip on the toast card -> opens ui.menu & switches to "turn" ("等本次回复结束")
const chip = cardsAfterFullFinish[0]?.querySelector(".ggpp-ct-mode-chip");
const chipLabelBefore = chip?.querySelector(".ggpp-ct-mode-label")?.textContent ?? "";
chip?.click();
const menuLabels = (lastMenuItems || []).map((i) => i.label);
lastMenuItems?.find((i) => i.label.includes("本次回复"))?.onClick();
const chipLabelAfter = chip?.querySelector(".ggpp-ct-mode-label")?.textContent ?? "";

// 4. In "turn" mode, a new chat's Turn 1a reply-turn-end fires toast immediately even while subagents continue running!
generating = true;
replyStreaming = false;
awaitingSynthesis = true;
listeners.get("gemini:reply-turn-end")({
  conversationId: "c_wf_toast_2",
  title: "Turn Mode Chat",
  hidden: true,
  responseId: "r_turn_2a",
  text: "First reply finished while subagents run",
  workflowComplete: false,
});
const countInTurnMode = body.querySelectorAll(".ggpp-ct").length;

console.log(JSON.stringify({
  defaultWaitMode,
  countDuringSubagentHold,
  countAfterFullFinish,
  bodyTextAfterFull,
  chipLabelBefore,
  menuLabels,
  chipLabelAfter,
  countInTurnMode,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, COMPLETE_TOAST_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.defaultWaitMode).toBe("full");
    expect(out.countDuringSubagentHold).toBe(0);
    expect(out.countAfterFullFinish).toBe(1);
    expect(out.bodyTextAfterFull).toContain("Final synthesized Arc color report");
    expect(out.chipLabelBefore).toBe("等完全结束");
    expect(out.menuLabels).toHaveLength(2);
    expect(out.chipLabelAfter).toBe("等本次回复结束");
    expect(out.countInTurnMode).toBe(2);
  });
});
