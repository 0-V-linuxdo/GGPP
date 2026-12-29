import { describe, expect, test } from "bun:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

describe("multi-tab CompleteToast & ResponseNotification routing (v0.2.280)", () => {
  test("routes hidden-tab completion toasts to the active visible Gemini tab, clears hidden duplicates on ack, syncs dismiss/tab-switch, and catches up when all tabs were hidden", () => {
    const ctTarget = fileURLToPath(new URL("./index.ts", import.meta.url));
    const rnTarget = fileURLToPath(new URL("../responseNotification/index.ts", import.meta.url));

    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ctTarget = process.env.CT_INDEX;
const rnTarget = process.env.RN_INDEX;
const here = dirname(ctTarget);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: () => ["M0 0"] }),
}));

// Shared in-memory origin bus (BroadcastChannel + shared localStorage) simulating 3 browser tabs on gemini.google.com
const channels = new Map();
class HubBroadcastChannel {
  constructor(name) {
    this.name = name;
    this.onmessage = null;
    this.closed = false;
    if (!channels.has(name)) channels.set(name, new Set());
    channels.get(name).add(this);
  }
  postMessage(data) {
    if (this.closed) return;
    const peers = channels.get(this.name) || new Set();
    for (const peer of [...peers]) {
      if (peer !== this && !peer.closed && typeof peer.onmessage === "function") {
        peer.onmessage({ data });
      }
    }
  }
  close() {
    this.closed = true;
    channels.get(this.name)?.delete(this);
  }
  unref() {}
}

const sharedStore = new Map();
const sharedLocalStorage = {
  getItem(k) { return sharedStore.has(k) ? sharedStore.get(k) : null; },
  setItem(k, v) { sharedStore.set(k, String(v)); },
  removeItem(k) { sharedStore.delete(k); },
  clear() { sharedStore.clear(); },
};

class FakeNode {}
globalThis.Node = FakeNode;
function makeEl(tag, attrs = {}, children = []) {
  const listeners = new Map();
  const el = Object.assign(new FakeNode(), {
    tagName: tag.toUpperCase(),
    className: attrs.class || "",
    textContent: "",
    children: [],
    parentElement: null,
    isConnected: false,
    attrs: { ...attrs },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    click() {
      const ev = { stopPropagation() {}, preventDefault() {}, currentTarget: el };
      if (typeof el.attrs.onclick === "function") el.attrs.onclick(ev);
      if (typeof el.onclick === "function") el.onclick(ev);
      for (const fn of listeners.get("click") || []) fn(ev);
    },
    setAttribute(k, v) {
      el.attrs[k] = String(v);
      if (k === "class") el.className = String(v);
    },
    getAttribute(k) { return el.attrs[k] ?? null; },
    closest() { return null; },
    append(...nodes) {
      for (const n of nodes) {
        if (typeof n === "string") el.textContent += n;
        else if (n) { n.parentElement = el; n.isConnected = true; el.children.push(n); }
      }
    },
    prepend(...nodes) {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        if (n && typeof n === "object") { n.parentElement = el; n.isConnected = true; el.children.unshift(n); }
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
      return el.querySelectorAll(sel)[0] ?? null;
    },
    querySelectorAll(sel) {
      const cls = sel.startsWith(".") ? sel.slice(1) : "";
      const out = [];
      for (const c of el.children) {
        if (cls && typeof c.className === "string" && c.className.split(/\s+/).includes(cls)) out.push(c);
        if (typeof c.querySelectorAll === "function") out.push(...c.querySelectorAll(sel));
      }
      return out;
    },
  });
  if (typeof attrs.onclick === "function") el.onclick = attrs.onclick;
  el.append(...children);
  return el;
}

// Per-tab context switching helper (since module globals document/window are read dynamically on events)
let activeTab = null;
const tabs = [];
function createSimTab(name, { convId, hidden, focused }) {
  const body = makeEl("body");
  const docListeners = new Map();
  const winListeners = new Map();
  const pluginListeners = new Map();
  const cleanups = [];
  const navigatedUrls = [];
  const tab = {
    name,
    convId,
    hidden,
    focused,
    body,
    navigatedUrls,
    docListeners,
    winListeners,
    pluginListeners,
    cleanups,
    emitPlugin(ev, payload) {
      withTab(tab, () => pluginListeners.get(ev)?.(payload));
    },
    setVisibility(nextHidden, nextFocused = !nextHidden) {
      tab.hidden = nextHidden;
      tab.focused = nextFocused;
      withTab(tab, () => {
        for (const fn of docListeners.get("visibilitychange") || []) fn({});
      });
    },
    countCards() {
      return body.querySelectorAll(".ggpp-ct").length;
    },
    firstCardTitle() {
      return body.querySelector(".ggpp-ct-title")?.textContent ?? "";
    },
    firstCardBody() {
      return body.querySelector(".ggpp-ct-body")?.textContent ?? "";
    },
  };
  tabs.push(tab);
  return tab;
}

function withTab(tab, fn) {
  const prev = activeTab;
  activeTab = tab;
  try {
    return fn();
  } finally {
    activeTab = prev;
  }
}

globalThis.document = {
  get hidden() { return activeTab ? activeTab.hidden : false; },
  get visibilityState() { return activeTab?.hidden ? "hidden" : "visible"; },
  hasFocus() { return activeTab ? Boolean(activeTab.focused) : true; },
  get body() { return activeTab?.body ?? null; },
  documentElement: { lang: "zh-CN" },
  addEventListener(type, fn) {
    if (!activeTab) return;
    const map = activeTab.docListeners;
    if (!map.has(type)) map.set(type, new Set());
    map.get(type).add(fn);
  },
  createElement(tag) { return makeEl(tag); },
  createElementNS(_ns, tag) { return makeEl(tag); },
  createTextNode(t) { return String(t); },
  querySelectorAll() { return []; },
};

let oscCountByTab = { A: 0, B: 0, C: 0 };
class FakeAudioContext {
  constructor() {
    this.state = activeTab?.audioSuspended ? "suspended" : "running";
    this.currentTime = 0;
    this.destination = {};
  }
  resume() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
  createOscillator() {
    const ownerName = activeTab?.name || "?";
    return {
      type: "sine",
      frequency: { value: 440 },
      connect() { return { connect() {} }; },
      start() { oscCountByTab[ownerName] = (oscCountByTab[ownerName] || 0) + 1; },
      stop() {},
    };
  }
  createGain() {
    return {
      gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect() { return {}; },
    };
  }
}
globalThis.AudioContext = FakeAudioContext;
globalThis.Notification = class FakeNotif {
  static permission = "granted";
  constructor() {}
  close() {}
};

const rawSetTimeout = setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => {
  const capturedTab = activeTab;
  return rawSetTimeout(() => {
    if (capturedTab) withTab(capturedTab, () => fn(...args));
    else fn(...args);
  }, ms);
};

globalThis.window = {
  BroadcastChannel: HubBroadcastChannel,
  localStorage: sharedLocalStorage,
  setTimeout: globalThis.setTimeout,
  clearTimeout,
  focus() {},
  addEventListener(type, fn) {
    if (!activeTab) return;
    const map = activeTab.winListeners;
    if (!map.has(type)) map.set(type, new Set());
    map.get(type).add(fn);
  },
  removeEventListener(type, fn) {
    activeTab?.winListeners.get(type)?.delete(fn);
  },
};

const ctMod = await import(pathToFileURL(ctTarget).href);
const rnMod = await import(pathToFileURL(rnTarget).href);

function bootCompleteToastOnTab(tab) {
  withTab(tab, () => {
    const gemini = {
      SEL: { conversationRow: ".row", conversationLink: "a", modelResponse: "model-response" },
      route: () => ({ conversationId: tab.convId }),
      isGenerating: () => false,
      newChatUrl: () => "https://gemini.google.com/app",
      navigate(url) { tab.navigatedUrls.push(url); },
      qa: () => [],
    };
    const origBcPost = HubBroadcastChannel.prototype.postMessage;
    // Wrap onmessage dispatch so receiving tab runs with its own activeTab context!
    ctMod.default.start({
      settings: { waitMode: "full", keepUntilDismissed: true, duration: 6, showPreview: true, whenHidden: true },
      signal: { aborted: false },
      css() {},
      cleanup(fn) { tab.cleanups.push(fn); },
      use: () => gemini,
      tryUse: () => undefined,
      on(ev, fn) { tab.pluginListeners.set(ev, fn); },
    });
    for (const set of channels.values()) {
      for (const ch of set) {
        if (!ch.__boundTab) {
          ch.__boundTab = tab;
          const rawOnMsg = ch.onmessage;
          ch.onmessage = (ev) => withTab(tab, () => rawOnMsg?.(ev));
        }
      }
    }
  });
}

const tabA = createSimTab("A", { convId: "aaaa1111bbbb2222", hidden: true, focused: false });
const tabB = createSimTab("B", { convId: "cccc3333dddd4444", hidden: false, focused: true });
const tabC = createSimTab("C", { convId: null, hidden: false, focused: false }); // 2nd visible unfocused window

bootCompleteToastOnTab(tabA);
bootCompleteToastOnTab(tabB);
bootCompleteToastOnTab(tabC);

// 1) Tab A (hidden) finishes conv A while Tab B (visible & focused) and Tab C (visible & unfocused) are open:
//    -> Tab B immediately shows the toast; Tab A yields its hidden duplicate; Tab C yields to focused Tab B!
tabA.emitPlugin("gemini:response-end", {
  conversationId: "c_aaaa1111bbbb2222",
  title: "多标签后台任务",
  hidden: true,
  responseId: "r_tab_a_1",
  text: "后台标签页的完整排查结论已就绪",
  workflowComplete: true,
});
await new Promise((r) => setTimeout(r, 65));

const step1 = {
  tabACards: tabA.countCards(),
  tabBCards: tabB.countCards(),
  tabCCards: tabC.countCards(),
  tabBTitle: tabB.firstCardTitle(),
  tabBBody: tabB.firstCardBody(),
};

// 2) User sees the toast on Tab B and clicks Tab A directly in the browser tab bar -> Tab B's toast auto-clears!
tabB.setVisibility(true, false);
tabA.setVisibility(false, true);
const step2 = {
  tabACardsAfterSwitch: tabA.countCards(),
  tabBCardsAfterSwitch: tabB.countCards(),
};

// 3) All Gemini tabs are hidden (user is in VS Code); Tab A finishes a 2nd reply, then user returns to Tab B first!
tabA.setVisibility(true, false);
tabB.setVisibility(true, false);
tabC.setVisibility(true, false);

tabA.emitPlugin("gemini:response-end", {
  conversationId: "c_aaaa1111bbbb2222",
  title: "全后台完成任务",
  hidden: true,
  responseId: "r_tab_a_2",
  text: "切换到任意Gemini标签页即可看到",
  workflowComplete: true,
});
const whileAllHidden = { tabACards: tabA.countCards(), tabBCards: tabB.countCards() };

// User switches from VS Code to Tab B -> Tab B catches up from pending queue & clears Tab A's duplicate!
tabB.setVisibility(false, true);
const afterReturnToTabB = {
  tabACards: tabA.countCards(),
  tabBCards: tabB.countCards(),
  tabBTitle: tabB.firstCardTitle(),
};

// Clicking the toast card on Tab B navigates Tab B to /app/aaaa1111bbbb2222 and dismisses across all tabs
tabB.body.querySelector(".ggpp-ct-main")?.click();
const afterClickJump = {
  tabBCards: tabB.countCards(),
  tabBNav: tabB.navigatedUrls,
};

// 4) ResponseNotification: Tab A is hidden & ungestured (audio suspended), Tab B is visible & gestured -> Tab B chimes once!
tabA.setVisibility(true, false);
tabA.audioSuspended = true;
tabB.setVisibility(false, true);
tabB.audioSuspended = false;

const rnListenersA = new Map();
const rnListenersB = new Map();
withTab(tabA, () => {
  rnMod.default.start({
    settings: { waitMode: "full", sound: true, soundUrl: "", volume: 50, browserNotification: true, onlyWhenHidden: true },
    signal: { aborted: false },
    cleanup(fn) { tabA.cleanups.push(fn); },
    provide() {},
    use: (id) => (id === "gemini" ? { SEL: {}, route: () => ({ conversationId: tabA.convId }), isGenerating: () => false, qa: () => [] } : { button: () => ({}) }),
    on(ev, fn) { rnListenersA.set(ev, fn); },
  });
  for (const set of channels.values()) {
    for (const ch of set) {
      if (!ch.__boundTab) {
        ch.__boundTab = tabA;
        const rawOnMsg = ch.onmessage;
        ch.onmessage = (ev) => withTab(tabA, () => rawOnMsg?.(ev));
      }
    }
  }
});
withTab(tabB, () => {
  rnMod.default.start({
    settings: { waitMode: "full", sound: true, soundUrl: "", volume: 50, browserNotification: true, onlyWhenHidden: true },
    signal: { aborted: false },
    cleanup(fn) { tabB.cleanups.push(fn); },
    provide() {},
    use: (id) => (id === "gemini" ? { SEL: {}, route: () => ({ conversationId: tabB.convId }), isGenerating: () => false, qa: () => [] } : { button: () => ({}) }),
    on(ev, fn) { rnListenersB.set(ev, fn); },
  });
  for (const set of channels.values()) {
    for (const ch of set) {
      if (!ch.__boundTab) {
        ch.__boundTab = tabB;
        const rawOnMsg = ch.onmessage;
        ch.onmessage = (ev) => withTab(tabB, () => rawOnMsg?.(ev));
      }
    }
  }
  // Simulate user gesture unlocking AudioContext on foreground Tab B
  for (const fn of tabB.winListeners.get("pointerdown") || []) fn({});
});

withTab(tabA, () => {
  rnListenersA.get("gemini:response-end")({
    conversationId: "c_aaaa1111bbbb2222",
    title: "Audio Delegation",
    hidden: true,
    responseId: "r_audio_1",
    text: "Done",
    workflowComplete: true,
  });
});

for (const t of tabs) {
  for (const fn of t.cleanups) fn();
}

console.log(JSON.stringify({
  step1,
  step2,
  whileAllHidden,
  afterReturnToTabB,
  afterClickJump,
  oscCountByTab,
}));
`;

    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(ctTarget), "../../../.."),
      env: { ...process.env, CT_INDEX: ctTarget, RN_INDEX: rnTarget },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));

    // Step 1: Active visible & focused Tab B renders toast immediately; hidden Tab A and unfocused Tab C have 0 cards
    expect(out.step1.tabBCards).toBe(1);
    expect(out.step1.tabACards).toBe(0);
    expect(out.step1.tabCCards).toBe(0);
    expect(out.step1.tabBTitle).toBe("多标签后台任务");
    expect(out.step1.tabBBody).toContain("后台标签页的完整排查结论已就绪");

    // Step 2: Switching directly to Tab A where conv A is open auto-dismisses Tab B's toast
    expect(out.step2.tabACardsAfterSwitch).toBe(0);
    expect(out.step2.tabBCardsAfterSwitch).toBe(0);

    // Step 3: When all tabs were hidden, Tab A held the card until user returned to Tab B, which caught up and cleared Tab A
    expect(out.whileAllHidden.tabACards).toBe(1);
    expect(out.whileAllHidden.tabBCards).toBe(0);
    expect(out.afterReturnToTabB.tabBCards).toBe(1);
    expect(out.afterReturnToTabB.tabACards).toBe(0);
    expect(out.afterReturnToTabB.tabBTitle).toBe("全后台完成任务");
    expect(out.afterClickJump.tabBCards).toBe(0);
    expect(out.afterClickJump.tabBNav).toEqual(["https://gemini.google.com/app/aaaa1111bbbb2222"]);

    // Step 4: Tab B played the two-note chime once (2 oscillators) on behalf of ungestured background Tab A (0 oscillators)
    expect(out.oscCountByTab.A).toBe(0);
    expect(out.oscCountByTab.B).toBe(2);
  });
});
