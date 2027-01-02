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

  test("blocks background response-end and response-elsewhere while Neon Island sidebar row spins even when foreground chat is finalized", () => {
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

// Foreground chat ("会议记录内容整理与摘要") already has finalized action bar.
const finalizedForegroundResp = {
  querySelector: (sel) => (sel.includes("chat-response-action-bar") ? {} : null),
};

let bgSpinning = true;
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
  querySelector: (sel) => (sel.includes("a") ? { getAttribute: () => "/app/bg44556677" } : null),
  getAttribute: () => null,
  querySelectorAll: (sel) => (bgSpinning && sel.includes(".lumi-symbols") ? [bgIslandSpinner] : []),
};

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
  qa: (sel) => {
    if (sel === "[data-testid='conversation']") return [bgRow];
    if (sel === "[data-test-id='model-response']") return [finalizedForegroundResp];
    return [];
  },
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

// Background response-end (with c_ prefix and away: true) must NOT be bypassed by finalized foreground chat.
listeners.get("gemini:response-end")({
  conversationId: "c_bg44556677",
  title: "GG++新UI适配测试",
  hidden: true,
  away: true,
  responseId: "r-bg-end",
  text: "",
});
const whileSpinningAfterEnd = notifications.length;

// Background response-elsewhere while spinning must also be blocked.
listeners.get("gemini:response-elsewhere")({
  conversationId: "c_bg44556677",
  title: "GG++新UI适配测试",
  hidden: true,
  responseId: "r-bg-else",
});
const whileSpinningAfterElsewhere = notifications.length;

setTimeout(() => { bgSpinning = false; }, 120);
await new Promise((r) => setTimeout(r, 700));
const afterBgSpinnerCleared = notifications.length;

for (const fn of cleanups) fn();
console.log(JSON.stringify({
  whileSpinningAfterEnd,
  whileSpinningAfterElsewhere,
  afterBgSpinnerCleared,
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
    expect(out.whileSpinningAfterEnd).toBe(0);
    expect(out.whileSpinningAfterElsewhere).toBe(0);
    expect(out.afterBgSpinnerCleared).toBe(1);
  });

  test("v0.2.256: defaults waitMode to 'full' (holds OS notification & sound until workflowComplete:true) and supports 'turn' mode immediate notification on gemini:reply-turn-end", () => {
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

const notifications = [];
class FakeNotification {
  static permission = "granted";
  constructor(title, opts) { notifications.push({ title, opts }); }
  close() {}
}
globalThis.Notification = FakeNotification;
globalThis.window = { Notification: FakeNotification, addEventListener() {}, focus() {} };
globalThis.document = {
  hidden: true,
  documentElement: { lang: "zh-CN" },
  querySelectorAll() { return []; },
};

let generating = false;
let replyStreaming = false;
let awaitingSynthesis = true;
const listeners = new Map();

const gemini = {
  SEL: {
    conversationRow: ".row",
    conversationLink: "a",
    modelResponse: "model-response",
    responseActions: "message-actions",
    error: ".error-message",
  },
  route: () => ({ conversationId: "c_notif_wf_1" }),
  title: () => "Subagent Research",
  newChatUrl: () => "https://gemini.google.com/app",
  navigate() {},
  isGenerating: () => generating,
  isReplyStreaming: () => replyStreaming,
  isAwaitingSubagentSynthesis: () => awaitingSynthesis,
  messageText: () => "Final synthesis complete",
  qa: (sel) => {
    if (sel === "model-response") {
      return [{
        textContent: "Final synthesis complete",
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
  sound: false,
  soundUrl: "",
  volume: 50,
  browserNotification: true,
  requireInteraction: false,
  onlyWhenHidden: true,
};

plugin.start({
  settings,
  signal: { aborted: false },
  use: (id) => (id === "ui" ? { button: () => ({}) } : gemini),
  css() {},
  on(ev, fn) { listeners.set(ev, fn); },
  provide() {},
  cleanup() {},
});

// 1. In default "full" mode, Turn 1a reply-turn-end and workflowComplete:false response-end do NOT notify
listeners.get("gemini:reply-turn-end")({
  conversationId: "c_notif_wf_1",
  title: "Subagent Research",
  hidden: true,
  responseId: "r_notif_1",
  text: "Subagents dispatched...",
  workflowComplete: false,
});
listeners.get("gemini:response-end")({
  conversationId: "c_notif_wf_1",
  title: "Subagent Research",
  hidden: true,
  responseId: "r_notif_1",
  text: "Subagents dispatched...",
  workflowComplete: false,
});
const countDuringHold = notifications.length;

// 2. Final synthesis completes via gemini:workflow-complete -> notifies once!
awaitingSynthesis = false;
listeners.get("gemini:workflow-complete")({
  conversationId: "c_notif_wf_1",
  title: "Subagent Research",
  hidden: true,
  workflowStartedAt: 1000,
  workflowComplete: true,
});
const countAfterWorkflowComplete = notifications.length;
const bodyAfterWorkflowComplete = notifications[0]?.opts?.body ?? "";

// 3. Switch to "turn" mode -> notifies immediately on gemini:reply-turn-end even while subagents run
settings.waitMode = "turn";
generating = true;
replyStreaming = false;
awaitingSynthesis = true;
listeners.get("gemini:reply-turn-end")({
  conversationId: "c_notif_wf_2",
  title: "Fast Turn Notify",
  hidden: true,
  responseId: "r_notif_2",
  text: "Turn 1a done immediately",
  workflowComplete: false,
});
const countInTurnMode = notifications.length;

console.log(JSON.stringify({
  defaultWaitMode,
  countDuringHold,
  countAfterWorkflowComplete,
  bodyAfterWorkflowComplete,
  countInTurnMode,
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
    expect(out.defaultWaitMode).toBe("full");
    expect(out.countDuringHold).toBe(0);
    expect(out.countAfterWorkflowComplete).toBe(1);
    expect(out.bodyAfterWorkflowComplete).toContain("Final synthesis complete");
    expect(out.countInTurnMode).toBe(2);
  });

  test("v0.2.336: never chimes prematurely on cross-tab notif:complete while viewing active subagent chat, deduplicates response-end vs workflow-complete, and skips replyTurnAlreadyEnded in turn mode", () => {
    const target = resolve(dirname(fileURLToPath(import.meta.url)), "index.ts");
    const driver = `
import plugin from ${JSON.stringify(target)};

let chimeCount = 0;
const listeners = new Map();
const busChannels = [];
class FakeBroadcastChannel {
  constructor(name) {
    this.name = name;
    this.onmessage = null;
    busChannels.push(this);
  }
  postMessage(data) {
    for (const ch of busChannels) {
      if (ch !== this && ch.name === this.name && typeof ch.onmessage === "function") {
        ch.onmessage({ data });
      }
    }
  }
  close() {}
}
globalThis.BroadcastChannel = FakeBroadcastChannel;
globalThis.AudioContext = class {
  constructor() {
    this.state = "running";
    this.currentTime = 0;
    this.destination = {};
  }
  resume() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
  createOscillator() {
    return {
      type: "sine",
      frequency: { value: 0 },
      connect() { return { connect() {} }; },
      start() { chimeCount++; },
      stop() {},
    };
  }
  createGain() {
    return {
      gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect() { return this; },
    };
  }
};
const winListeners = new Map();
globalThis.window = {
  addEventListener: (ev, fn) => winListeners.set(ev, fn),
  removeEventListener: () => {},
  focus: () => {},
};
let docHidden = false;
globalThis.document = {
  get hidden() { return docHidden; },
  get visibilityState() { return docHidden ? "hidden" : "visible"; },
  hasFocus: () => !docHidden,
  documentElement: { lang: "zh-CN" },
  querySelectorAll: () => [],
};
globalThis.navigator = { language: "zh-CN" };

let generating = true;
let awaitingSynthesis = true;
const settings = {
  waitMode: "full",
  sound: true,
  soundUrl: "",
  volume: 50,
  browserNotification: false,
  requireInteraction: false,
  onlyWhenHidden: false,
};
const ac = new AbortController();
plugin.ggDef.start({
  signal: ac.signal,
  settings,
  on: (ev, fn) => { listeners.set(ev, fn); return () => {}; },
  cleanup: () => {},
  provide: () => {},
  use: (id) => {
    if (id === "ui") return { button: () => ({}) };
    return {
      SEL: {
        modelResponse: "[data-test-id='model-response']",
        conversationTurn: ".conversation-container",
        responseActions: "[data-testid='chat-response-action-bar']",
        error: ".error-message",
        conversationRow: "[data-test-id='conversation']",
        conversationLink: "a",
      },
      route: () => ({ conversationId: "c_sub_1" }),
      isGenerating: () => generating,
      isReplyStreaming: () => false,
      isAwaitingSubagentSynthesis: () => awaitingSynthesis,
      qa: () => [],
      title: () => "Subagent Task",
    };
  },
});
// Simulate user gesture to unlock AudioContext (note: each chime schedules 2 notes -> chimeCount += 2)
winListeners.get("pointerdown")?.();

// 1. Cross-tab hidden Tab B broadcasts premature notif:complete for c_sub_1 while Tab A sees awaitingSynthesis=true -> 0 chimes!
const peerBus = new FakeBroadcastChannel("ggpp:ct:bus:v1");
peerBus.postMessage({
  v: 1,
  msgId: "m_premature_1",
  type: "notif:complete",
  sourceTabId: "tab_hidden_b",
  ts: Date.now(),
  dedupKey: "full:c_sub_1:t:1000",
  turnKey: "full:sub_1:t:1000",
  conversationId: "sub_1",
  title: "Subagent Task",
  text: "Parking prose 3 subagents running",
  needsAudio: true,
});
const chimesDuringActiveSubagents = chimeCount;

// 2. Final synthesis finishes: BOTH gemini:response-end (with responseId) AND gemini:workflow-complete fire -> strictly 1 chime (2 oscillator notes)!
generating = false;
awaitingSynthesis = false;
listeners.get("gemini:response-end")({
  conversationId: "c_sub_1",
  title: "Subagent Task",
  hidden: false,
  responseId: "r_final_synth",
  text: "Final synthesized report across all 6 documents.",
  startedAt: 1000,
  workflowStartedAt: 1000,
  workflowComplete: true,
});
const chimesAfterResponseEnd = chimeCount;
// Advance Date.now beyond 1s chime throttle to prove dedup (not just 1s throttle) blocks workflow-complete
const origNow = Date.now;
Date.now = () => origNow() + 5000;
listeners.get("gemini:workflow-complete")({
  conversationId: "c_sub_1",
  title: "Subagent Task",
  hidden: false,
  text: "Final synthesized report across all 6 documents.",
  startedAt: 1000,
  workflowStartedAt: 1000,
  workflowComplete: true,
});
const chimesAfterWorkflowComplete = chimeCount;

// 3. In "turn" mode: reply-turn-end chimes at Screenshot 1, then response-end at Screenshot 2 with replyTurnAlreadyEnded=true + All subagents completed does NOT chime again!
settings.waitMode = "turn";
Date.now = () => origNow() + 10000;
listeners.get("gemini:reply-turn-end")({
  conversationId: "c_sub_2",
  title: "Turn Mode Subagents",
  hidden: false,
  responseId: "client:turn_2",
  text: "Parking message while subagents run. 3 subagents running",
  turnStartedAt: 5000,
  workflowComplete: false,
});
const chimesAfterTurn1a = chimeCount;
Date.now = () => origNow() + 31000;
listeners.get("gemini:response-end")({
  conversationId: "c_sub_2",
  title: "Turn Mode Subagents",
  hidden: false,
  responseId: "r_server_turn_2",
  text: "Parking message while subagents run. All subagents completed",
  turnStartedAt: 5000,
  workflowComplete: false,
  replyTurnAlreadyEnded: true,
});
const chimesAfterAllSubagentsCompleted = chimeCount;
Date.now = origNow;
ac.abort();
console.log(JSON.stringify({
  chimesDuringActiveSubagents,
  chimesAfterResponseEnd,
  chimesAfterWorkflowComplete,
  chimesAfterTurn1a,
  chimesAfterAllSubagentsCompleted,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.chimesDuringActiveSubagents).toBe(0);
    expect(out.chimesAfterResponseEnd).toBe(2); // 1 two-note chime
    expect(out.chimesAfterWorkflowComplete).toBe(2); // deduplicated (0 extra chimes)
    expect(out.chimesAfterTurn1a).toBe(4); // 1 chime for Turn 1a in turn mode
    expect(out.chimesAfterAllSubagentsCompleted).toBe(4); // 0 extra chimes on All subagents completed!
  });

  test("v0.2.338: suppresses premature chimes on WAITING_FOR_SUBAGENTS wakeup turns and cross-tab peer awaitingSynthesis gaps, chiming once on final synthesis", () => {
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

let chimeOscCount = 0;
class FakeAudioContext {
  constructor() { this.state = "running"; this.currentTime = 0; this.destination = {}; }
  resume() { return Promise.resolve(); }
  createOscillator() {
    chimeOscCount++;
    return { type: "sine", frequency: { value: 0 }, connect(d) { return d; }, start() {}, stop() {} };
  }
  createGain() {
    return {
      gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect() {},
    };
  }
}
globalThis.AudioContext = FakeAudioContext;
globalThis.Notification = class FakeNotif {
  static permission = "granted";
  constructor() {}
};

const ls = new Map();
const fakeStorage = {
  getItem: (k) => ls.get(k) ?? null,
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
};
globalThis.localStorage = fakeStorage;
const winListeners = new Map();
globalThis.window = {
  localStorage: fakeStorage,
  Notification: globalThis.Notification,
  addEventListener(ev, fn) { winListeners.set(ev, fn); },
  removeEventListener() {},
};
globalThis.document = {
  hidden: false,
  hasFocus: () => true,
  createElement: () => ({ append() {}, setAttribute() {}, style: {} }),
  querySelectorAll: () => [],
};

let awaitingSynth = true;
const listeners = new Map();
const ac = new AbortController();
const gemini = {
  SEL: {
    modelResponse: "model-response",
    conversationTurn: ".turn",
    userQuery: "user-query",
    responseActions: "message-actions",
    error: ".error",
    conversationRow: ".row",
    conversationLink: "a[href*='/app/']",
  },
  route: () => ({ conversationId: "c_huixi_tab1" }),
  title: () => "GG++",
  isGenerating: () => false,
  isReplyStreaming: () => false,
  isAwaitingSubagentSynthesis: () => awaitingSynth,
  qa: () => [],
};
const ctx = {
  signal: ac.signal,
  settings: {
    waitMode: "full",
    sound: true,
    soundUrl: "",
    volume: 50,
    browserNotification: false,
    requireInteraction: false,
    onlyWhenHidden: false,
  },
  use: (id) => (id === "gemini" ? gemini : { button: () => ({}) }),
  tryUse: () => null,
  provide() {},
  cleanup() {},
  on(ev, fn) { listeners.set(ev, fn); },
};

const busMod = await import(pathToFileURL(resolve(here, "../chatListStatus/crossTabStatusBus.ts")).href);
const peerTab3Bus = busMod.createCrossTabChatStatusBus({ tabId: "tab-3-ggpp" });
// Tab 3 holds GG++ in live + awaitingSynthesis=true right after "All subagents completed"
peerTab3Bus.publish({
  convId: "c_ggpp_parent",
  state: "live",
  authority: "foreground",
  awaitingSynthesis: true,
});

const mod = await import(pathToFileURL(target).href);
mod.default.start(ctx);
winListeners.get("pointerdown")?.();

// 1) WAITING_FOR_SUBAGENTS intermediate wakeup turn ends -> MUST NOT CHIME (even with onlyWhenHidden: false)!
listeners.get("gemini:response-end")({
  conversationId: "c_huixi_tab1",
  title: "GG++",
  hidden: false,
  responseId: "r_wakeup_1",
  text: "WAITING_FOR_SUBAGENTS",
  workflowComplete: true,
});
const chimesAfterWakeupSentinel = chimeOscCount;

// 2) Background gemini:response-elsewhere arrives in Tab 1 for c_ggpp_parent while Tab 3 is still awaitingSynthesis=true!
awaitingSynth = false; // Tab 1 itself doesn't have Tab 3's DOM! It relies on crossTabStatusBus snapshot!
listeners.get("gemini:response-elsewhere")({
  conversationId: "c_ggpp_parent",
  title: "GG++",
  hidden: false,
  responseId: "r_subagents_done_gap",
  text: "",
  workflowComplete: true,
});
const chimesDuringPeerSynthesisGap = chimeOscCount;

// 3) Tab 3 finishes Turn C synthesis (state: "done") -> retry / completion now chimes cleanly ONCE!
peerTab3Bus.publish({
  convId: "c_ggpp_parent",
  state: "done",
  unread: true,
  authority: "away-owner",
});
await new Promise((r) => setTimeout(r, 420));
const chimesAfterPeerSynthesisDone = chimeOscCount;

peerTab3Bus.close();
ac.abort();
console.log(JSON.stringify({
  chimesAfterWakeupSentinel,
  chimesDuringPeerSynthesisGap,
  chimesAfterPeerSynthesisDone,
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
    expect(out.chimesAfterWakeupSentinel).toBe(0);
    expect(out.chimesDuringPeerSynthesisGap).toBe(0);
    expect(out.chimesAfterPeerSynthesisDone).toBe(2); // 1 two-note chime after synthesis finishes!
  });

  test("v0.2.340: purges premature full:<cid>:t:<ts> turn dedup keys on net:subagent-launch so final synthesis still chimes once", () => {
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

let chimeOscCount = 0;
class FakeAudioContext {
  state = "running";
  currentTime = 0;
  destination = {};
  resume() { return Promise.resolve(); }
  createOscillator() {
    chimeOscCount++;
    return { type: "sine", frequency: { value: 0 }, connect(dst) { return dst; }, start() {}, stop() {} };
  }
  createGain() {
    return {
      gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect(dst) { return dst; },
    };
  }
}

const bcPeers = new Map();
class FakeBroadcastChannel {
  constructor(name) {
    this.name = name;
    this.onmessage = null;
    if (!bcPeers.has(name)) bcPeers.set(name, new Set());
    bcPeers.get(name).add(this);
  }
  postMessage(data) {
    for (const peer of bcPeers.get(this.name) ?? []) {
      if (peer !== this) peer.onmessage?.({ data });
    }
  }
  close() { bcPeers.get(this.name)?.delete(this); }
}

const ls = new Map();
const winListeners = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => { ls.set(k, String(v)); },
  removeItem: (k) => { ls.delete(k); },
};
globalThis.BroadcastChannel = FakeBroadcastChannel;
globalThis.AudioContext = FakeAudioContext;
globalThis.window = {
  AudioContext: FakeAudioContext,
  BroadcastChannel: FakeBroadcastChannel,
  addEventListener(ev, fn) { winListeners.set(ev, fn); },
  removeEventListener() {},
  focus() {},
};
globalThis.document = {
  hidden: true,
  documentElement: { lang: "zh-CN" },
  querySelectorAll() { return []; },
  querySelector() { return null; },
};

let awaitingSynth = false;
const listeners = new Map();
const ac = new AbortController();
const gemini = {
  SEL: {
    conversationRow: ".row",
    conversationLink: "a",
    modelResponse: "model-response",
    responseActions: "message-actions",
    error: ".error-message",
  },
  route: () => ({ conversationId: "b7fb282c66704160" }),
  title: () => "GG++",
  newChatUrl: () => "https://gemini.google.com/app",
  navigate() {},
  isGenerating: () => false,
  isReplyStreaming: () => false,
  isAwaitingSubagentSynthesis: () => awaitingSynth,
  messageText: () => "已完成全部三项修复。",
  qa: (sel) =>
    sel === "model-response"
      ? [{
          textContent: "已完成全部三项修复。",
          getAttribute: (k) => (k === "data-turn-status" ? "settled" : null),
          querySelector: () => ({}),
        }]
      : [],
};

const ctx = {
  signal: ac.signal,
  settings: {
    waitMode: "full",
    sound: true,
    soundUrl: "",
    volume: 50,
    browserNotification: false,
    requireInteraction: false,
    onlyWhenHidden: false,
  },
  use: (id) => (id === "gemini" ? gemini : { button: () => ({}) }),
  tryUse: () => null,
  provide() {},
  cleanup() {},
  on(ev, fn) { listeners.set(ev, fn); },
};

const busMod = await import(pathToFileURL(resolve(here, "../completeToast/multiTabBus.ts")).href);
const peerBus = busMod.createMultiTabNotifyBus({ tabId: "tab-premature", onMessage: () => {} });

const mod = await import(pathToFileURL(target).href);
mod.default.start(ctx);
winListeners.get("pointerdown")?.();

// Seed a premature notif:complete on the shared cross-tab bus for the same exchange turnStartedAt (audio muted/unplayed)
peerBus.publish({
  type: "notif:complete",
  dedupKey: "full:r_parking:parking",
  turnKey: "full:b7fb282c66704160:t:1798877434517",
  conversationId: "b7fb282c66704160",
  title: "GG++",
  text: "parking",
  needsAudio: false,
});

// Subagent launch signal arrives -> purges premature full:b7fb282c66704160:* turn keys across local + bus!
awaitingSynth = true;
listeners.get("net:subagent-launch")({ conversationId: "c_b7fb282c66704160" });

// Final synthesis finishes under the SAME user exchange turnStartedAt -> MUST NOT be swallowed by stale turnKey!
awaitingSynth = false;
listeners.get("gemini:workflow-complete")({
  conversationId: "b7fb282c66704160",
  title: "GG++",
  hidden: true,
  responseId: "r_final_synthesis",
  turnStartedAt: 1798877434517,
  text: "已完成全部三项修复。",
  workflowComplete: true,
});

peerBus.close();
ac.abort();
console.log(JSON.stringify({ chimeOscCount }));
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
    expect(out.chimeOscCount).toBe(2);
  });

  test("v0.2.343: plays synthesized PCM WAV chime when all tabs are hidden and AudioContext is suspended, notifies when window is unfocused, and falls back to GM_notification", () => {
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

let playedAudioUris = [];
globalThis.Audio = class FakeAudio {
  constructor(src) {
    this.src = src;
    this.volume = 1;
  }
  play() {
    playedAudioUris.push(this.src);
    return Promise.resolve();
  }
};

// Chromium suspends AudioContext in background tabs and never resolves resume() until foregrounded!
globalThis.AudioContext = class SuspendedBgAudioContext {
  state = "suspended";
  currentTime = 0;
  destination = {};
  resume() { return new Promise(() => {}); }
  createOscillator() { throw new Error("should not call oscillator while suspended"); }
  createGain() { return { gain: {}, connect() {} }; }
};

let gmNotifications = [];
globalThis.GM_notification = (details) => {
  gmNotifications.push(details);
};

// Web Notification permission is "default" (not granted) -> must fall back to GM_notification!
class UnpermittedNotification {
  static permission = "default";
  static requestPermission() { return Promise.resolve("default"); }
  constructor() { throw new Error("unpermitted"); }
}
globalThis.Notification = UnpermittedNotification;
globalThis.navigator = {
  language: "zh-CN",
  userActivation: { hasBeenActive: true },
};

let docHidden = true;
let docFocused = false;
globalThis.window = {
  Notification: UnpermittedNotification,
  addEventListener() {},
  removeEventListener() {},
  focus() {},
};
globalThis.document = {
  get hidden() { return docHidden; },
  get visibilityState() { return docHidden ? "hidden" : "visible"; },
  hasFocus: () => docFocused,
  documentElement: { lang: "zh-CN" },
  querySelectorAll() { return []; },
  querySelector() { return null; },
};

const listeners = new Map();
const ac = new AbortController();
const gemini = {
  SEL: {
    conversationRow: ".row",
    conversationLink: "a",
    modelResponse: "model-response",
    responseActions: "message-actions",
    error: ".error-message",
  },
  route: () => ({ conversationId: "19ccd96177ff5a78" }),
  title: () => "Arc Match",
  newChatUrl: () => "https://gemini.google.com/app",
  navigate() {},
  isGenerating: () => false,
  isReplyStreaming: () => false,
  isAwaitingSubagentSynthesis: () => false,
  qa: () => [],
};

const mod = await import(pathToFileURL(target).href);
mod.default.start({
  signal: ac.signal,
  settings: {
    waitMode: "full",
    sound: true,
    soundUrl: "",
    volume: 60,
    browserNotification: true,
    requireInteraction: false,
    onlyWhenHidden: true,
  },
  use: (id) => (id === "gemini" ? gemini : { button: () => ({}) }),
  tryUse: () => null,
  provide() {},
  cleanup() {},
  on(ev, fn) { listeners.set(ev, fn); },
});

// 1) Hidden tab with suspended AudioContext + navigator.userActivation.hasBeenActive -> plays WAV chime & GM_notification!
listeners.get("gemini:response-end")({
  conversationId: "19ccd96177ff5a78",
  title: "Arc Match",
  hidden: true,
  responseId: "r_bg_wav_1",
  text: "后台生成完成，提示音与系统通知立即可达。",
  workflowComplete: true,
});

const wavCountHidden = playedAudioUris.length;
const gmCountHidden = gmNotifications.length;
const wavPrefixOk =
  typeof playedAudioUris[0] === "string" &&
  (playedAudioUris[0].startsWith("blob:") || playedAudioUris[0].startsWith("data:audio/wav;base64,UklGR"));

// 2) Occluded/unfocused browser window (document.hidden === false, document.hasFocus() === false) with onlyWhenHidden:true -> STILL notifies!
const origNow = Date.now;
Date.now = () => origNow() + 3000;
docHidden = false;
docFocused = false;
listeners.get("gemini:response-end")({
  conversationId: "0f371bf16d2d0898",
  title: "汇喜 v3",
  hidden: false,
  responseId: "r_unfocused_win_2",
  text: "窗口失焦在后台时同样触发完成提醒。",
  workflowComplete: true,
});
const wavCountUnfocused = playedAudioUris.length;
const gmCountUnfocused = gmNotifications.length;

// 3) Focused visible foreground window (document.hidden === false, document.hasFocus() === true) -> suppressed by onlyWhenHidden:true!
Date.now = () => origNow() + 6000;
docFocused = true;
listeners.get("gemini:response-end")({
  conversationId: "0f371bf16d2d0898",
  title: "汇喜 v3",
  hidden: false,
  responseId: "r_focused_win_3",
  text: "前台聚焦窗口不打扰。",
  workflowComplete: true,
});
const wavCountFocused = playedAudioUris.length;
const gmCountFocused = gmNotifications.length;

Date.now = origNow;
ac.abort();
console.log(JSON.stringify({
  wavCountHidden,
  gmCountHidden,
  wavPrefixOk,
  wavCountUnfocused,
  gmCountUnfocused,
  wavCountFocused,
  gmCountFocused,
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
    expect(out.wavCountHidden).toBe(1);
    expect(out.gmCountHidden).toBe(1);
    expect(out.wavPrefixOk).toBe(true);
    expect(out.wavCountUnfocused).toBe(2);
    expect(out.gmCountUnfocused).toBe(2);
    expect(out.wavCountFocused).toBe(2);
    expect(out.gmCountFocused).toBe(2);
  });
});
