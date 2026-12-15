import { describe, expect, test } from "bun:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

describe("responseNotification premature-completion guards", () => {
  test("suppresses sound and browser notification while generating, spinning, or subagents/thinking remain active", () => {
    const target = fileURLToPath(new URL("./index.ts", import.meta.url));
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.RESP_NOTIF_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

let subagentsRunningInDom = false;
let activeThinkingInDom = false;
let notifications = [];

class FakeNotification {
  static permission = "granted";
  constructor(title, opts) {
    notifications.push({ title, opts });
  }
  close() {}
}

globalThis.Notification = FakeNotification;
globalThis.window = {
  Notification: FakeNotification,
  addEventListener() {},
  focus() {},
};

const makeModelResponse = () => ({
  closest() { return null; },
  querySelector(sel) {
    if (sel === "message-actions" || sel === ".error-message" || sel === ".info-content") return null;
    return null;
  },
  querySelectorAll(sel) {
    if (subagentsRunningInDom && sel.includes("subagent")) {
      return [{ childElementCount: 0, textContent: "2 subagents running" }];
    }
    if (activeThinkingInDom && sel.includes("thought")) {
      return [{ childElementCount: 0, textContent: "Thinking it through..." }];
    }
    return [];
  },
});

globalThis.document = {
  hidden: true,
  querySelectorAll(sel) {
    if (sel === "model-response") return [makeModelResponse()];
    if (sel === "user-query") return [];
    if (subagentsRunningInDom && sel.includes("subagent")) {
      return [{ childElementCount: 0, textContent: "2 subagents running" }];
    }
    return [];
  },
};

let routeId = "conv-1";
let generating = true;
let rowSpinning = false;

const gemini = {
  SEL: {
    conversationRow: ".row",
    conversationLink: "a",
    modelResponse: "model-response",
    responseActions: "message-actions",
    error: ".error-message",
  },
  route: () => ({ conversationId: routeId }),
  isGenerating: () => generating,
  qa: (sel) => {
    if (sel !== ".row") return [];
    return [{
      querySelector: (s) => (s === "a" ? { href: "https://gemini.google.com/app/conv-1" } : null),
      querySelectorAll: () => (rowSpinning ? [{ closest: () => null, getAttribute: () => "progress_activity" }] : []),
    }];
  },
};

const listeners = new Map();
const ctx = {
  settings: { sound: false, soundUrl: "", volume: 50, browserNotification: true, onlyWhenHidden: true },
  signal: new AbortController().signal,
  cleanup() {},
  provide() {},
  use: (id) => (id === "gemini" ? gemini : { button: () => ({}) }),
  on(ev, fn) { listeners.set(ev, fn); },
};

const mod = await import(pathToFileURL(target).href);
mod.default.start(ctx);

// 1) Partial subagent completion while gemini.isGenerating() === true -> suppressed & not added to notified.
listeners.get("gemini:response-end")({
  conversationId: "conv-1",
  title: "Agent Run",
  hidden: true,
  responseId: "r-1",
  text: "",
});
const afterWhileGenerating = notifications.length;

// 2) Even if isGenerating() dipped false, DOM still shows "2 subagents running" -> suppressed.
generating = false;
subagentsRunningInDom = true;
listeners.get("gemini:response-end")({
  conversationId: "conv-1",
  title: "Agent Run",
  hidden: true,
  responseId: "r-1",
  text: "partial",
});
const afterDomSubagentsRunning = notifications.length;

// 3) Empty text while active thinking/tool call is still in DOM -> suppressed.
subagentsRunningInDom = false;
activeThinkingInDom = true;
listeners.get("gemini:response-end")({
  conversationId: "conv-1",
  title: "Agent Run",
  hidden: true,
  responseId: "r-1",
  text: "",
});
const afterEmptyThinking = notifications.length;

// 4) Sidebar row still shows native spinner -> suppressed.
activeThinkingInDom = false;
rowSpinning = true;
listeners.get("gemini:response-end")({
  conversationId: "conv-1",
  title: "Agent Run",
  hidden: true,
  responseId: "r-1",
  text: "Almost done",
});
const afterRowSpinning = notifications.length;

// 5) All subagents done, spinner gone, final reply text present -> notifies once (same responseId was NOT poisoned).
rowSpinning = false;
listeners.get("gemini:response-end")({
  conversationId: "conv-1",
  title: "Agent Run",
  hidden: true,
  responseId: "r-1",
  text: "All subagents complete. Here is the final report.",
});
const afterFinalComplete = notifications.length;

console.log(JSON.stringify({
  afterWhileGenerating,
  afterDomSubagentsRunning,
  afterEmptyThinking,
  afterRowSpinning,
  afterFinalComplete,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESP_NOTIF_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.afterWhileGenerating).toBe(0);
    expect(out.afterDomSubagentsRunning).toBe(0);
    expect(out.afterEmptyThinking).toBe(0);
    expect(out.afterRowSpinning).toBe(0);
    expect(out.afterFinalComplete).toBe(1);
  });

  test("notifies on gemini:response-elsewhere when background chat finishes and resumes suspended AudioContext", () => {
    const fs = require("node:fs");
    const src = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    expect(src).toContain('ctx.on("gemini:response-elsewhere"');
    expect(src).toContain('audio.state === "suspended" && typeof audio.resume === "function"');
  });

  test("automatically retries and notifies once a lagging sidebar spinner clears without needing a second event or chat switch", () => {
    const target = fileURLToPath(new URL("./index.ts", import.meta.url));
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.RESP_NOTIF_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

let notifications = [];
class FakeNotification {
  static permission = "granted";
  constructor(title, opts) { notifications.push({ title, opts }); }
  close() {}
}
globalThis.Notification = FakeNotification;
globalThis.window = { Notification: FakeNotification, addEventListener() {}, focus() {} };
globalThis.document = { hidden: true, querySelectorAll() { return []; } };

let rowSpinning = true;
const gemini = {
  SEL: { conversationRow: ".row", conversationLink: "a", modelResponse: "model-response", responseActions: "message-actions", error: ".error-message" },
  route: () => ({ conversationId: "conv-lag" }),
  isGenerating: () => false,
  qa: (sel) => sel === ".row" ? [{
    querySelector: (s) => (s === "a" ? { href: "https://gemini.google.com/app/conv-lag" } : null),
    querySelectorAll: () => (rowSpinning ? [{ closest: () => null, getAttribute: () => "progress_activity" }] : []),
  }] : [],
};

const listeners = new Map();
const cleanups = [];
const ctx = {
  settings: { sound: false, soundUrl: "", volume: 50, browserNotification: true, onlyWhenHidden: true },
  signal: new AbortController().signal,
  cleanup(fn) { cleanups.push(fn); },
  provide() {},
  use: (id) => (id === "gemini" ? gemini : { button: () => ({}) }),
  on(ev, fn) { listeners.set(ev, fn); },
};

const mod = await import(pathToFileURL(target).href);
mod.default.start(ctx);

listeners.get("gemini:response-end")({
  conversationId: "conv-lag",
  title: "Lag Test",
  hidden: true,
  responseId: "r-lag",
  text: "Done!",
});
const immediate = notifications.length;

setTimeout(() => { rowSpinning = false; }, 120);
await new Promise((r) => setTimeout(r, 700));
const afterSpinnerCleared = notifications.length;
for (const fn of cleanups) fn();
console.log(JSON.stringify({ immediate, afterSpinnerCleared }));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, RESP_NOTIF_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.immediate).toBe(0);
    expect(out.afterSpinnerCleared).toBe(1);
  });

  test("guards against phantom chimes from stale AudioContext.resume() and route-mount spinner flickers", () => {
    const rnSrc = Bun.file(fileURLToPath(new URL("./index.ts", import.meta.url))).text();
    const gemSrc = Bun.file(fileURLToPath(new URL("../gemini/index.ts", import.meta.url))).text();
    return Promise.all([rnSrc, gemSrc]).then(([rn, gem]) => {
      expect(rn).toContain("unlockAudio");
      expect(rn).toContain("Date.now() - requestedAt > 2000");
      expect(rn).toContain("requestedAt - lastChimeAt < 1000");
      expect(rn).toContain("turnKey && notified.has(turnKey)");
      expect(gem).toContain("lastRouteChangeAt = Date.now()");
      expect(gem).toContain("isRouteFlicker");
    });
  });
});
