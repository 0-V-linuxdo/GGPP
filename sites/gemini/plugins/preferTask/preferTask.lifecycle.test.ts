import { afterEach, describe, expect, test } from "bun:test";
import { startPreferTask } from "./index";

type Attrs = Record<string, string>;

class LiveEl {
  tagName: string;
  attrs: Attrs;
  parent: LiveEl | null = null;
  kids: LiveEl[] = [];
  text: string;
  disabled = false;
  isConnected = true;
  clickCount = 0;
  onClick?: () => void;
  private onMutate?: (target: LiveEl, type: "childList" | "attributes", attrName?: string) => void;

  constructor(tag: string, attrs: Attrs = {}, text = "") {
    this.tagName = tag.toUpperCase();
    this.attrs = { ...attrs };
    this.text = text;
  }
  bindMutate(fn: (target: LiveEl, type: "childList" | "attributes", attrName?: string) => void) {
    this.onMutate = fn;
    for (const k of this.kids) k.bindMutate(fn);
  }
  get nodeType() {
    return 1;
  }
  get className() {
    return this.attrs.class ?? "";
  }
  get classList() {
    return { contains: (name: string) => this.className.split(/\s+/).includes(name) };
  }
  get innerText(): string {
    return this.text || this.kids.map((k) => k.innerText).join("");
  }
  get textContent(): string {
    return this.innerText;
  }
  get parentElement() {
    return this.parent;
  }
  get hidden() {
    return this.hasAttribute("hidden");
  }
  getBoundingClientRect() {
    return { width: 54, height: 36, top: 500, left: 400, right: 454, bottom: 536 };
  }
  getClientRects() {
    return [this.getBoundingClientRect()];
  }
  getAttribute(name: string) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }
  hasAttribute(name: string) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name);
  }
  setAttribute(name: string, val: string) {
    this.attrs[name] = val;
    this.onMutate?.(this, "attributes", name);
  }
  removeAttribute(name: string) {
    delete this.attrs[name];
    this.onMutate?.(this, "attributes", name);
  }
  appendChild(child: LiveEl) {
    child.parent = this;
    child.isConnected = this.isConnected;
    if (this.onMutate) child.bindMutate(this.onMutate);
    this.kids.push(child);
    this.onMutate?.(this, "childList");
    return child;
  }
  remove() {
    if (!this.parent) return;
    const p = this.parent;
    const idx = p.kids.indexOf(this);
    if (idx >= 0) p.kids.splice(idx, 1);
    this.parent = null;
    this.isConnected = false;
    p.onMutate?.(p, "childList");
  }
  cloneNode(deep = false): LiveEl {
    const c = new LiveEl(this.tagName, { ...this.attrs }, this.text);
    if (deep) {
      for (const k of this.kids) {
        const kc = k.cloneNode(true);
        kc.parent = c;
        c.kids.push(kc);
      }
    }
    return c;
  }
  click() {
    this.clickCount += 1;
    this.onClick?.();
  }
  contains(other: LiveEl | null): boolean {
    if (!other) return false;
    if (other === this) return true;
    return this.kids.some((k) => k.contains(other));
  }
  matches(sel: string): boolean {
    return matchesSel(this, sel);
  }
  closest(sel: string): LiveEl | null {
    let cur: LiveEl | null = this;
    while (cur) {
      if (matchesSel(cur, sel)) return cur;
      cur = cur.parent;
    }
    return null;
  }
  querySelector(sel: string): LiveEl | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
  querySelectorAll(sel: string): LiveEl[] {
    const out: LiveEl[] = [];
    const walk = (n: LiveEl) => {
      for (const k of n.kids) {
        if (matchesSel(k, sel)) out.push(k);
        walk(k);
      }
    };
    walk(this);
    return out;
  }
}

function splitCommas(sel: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i];
    if (ch === "[" || ch === "(") depth++;
    else if (ch === "]" || ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      parts.push(sel.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(sel.slice(start).trim());
  return parts.filter(Boolean);
}

function matchesSel(node: LiveEl, sel: string): boolean {
  return splitCommas(sel).some((part) => {
    if (part.startsWith(":is(") && part.endsWith(")")) {
      return matchesSel(node, part.slice(4, -1));
    }
    const tokens = part.trim().split(/\s+/);
    if (!matchSingle(node, tokens[tokens.length - 1])) return false;
    let cur = node.parent;
    let idx = tokens.length - 2;
    while (cur && idx >= 0) {
      if (matchSingle(cur, tokens[idx])) idx--;
      cur = cur.parent;
    }
    return idx < 0;
  });
}

function matchSingle(node: LiveEl, part: string): boolean {
  if (!part) return false;
  if (part.startsWith("#")) return node.getAttribute("id") === part.slice(1);
  const tag = part.match(/^[a-z0-9-]+/i);
  if (tag && node.tagName !== tag[0].toUpperCase()) return false;
  for (const cm of part.matchAll(/\.([a-z0-9_-]+)/gi)) {
    if (!node.className.split(/\s+/).includes(cm[1])) return false;
  }
  for (const am of part.matchAll(/\[([^\]]+)\]/g)) {
    const body = am[1].trim();
    const ci = /\s+i$/i.test(body);
    const expr = ci ? body.replace(/\s+i$/i, "").trim() : body;
    const op = expr.match(/^([a-z0-9_-]+)\s*(\*=|\^=|\$=|=)\s*['"]([^'"]*)['"]$/i);
    if (op) {
      const raw = node.getAttribute(op[1]);
      if (raw === null) return false;
      const l = ci ? raw.toLowerCase() : raw;
      const r = ci ? op[3].toLowerCase() : op[3];
      if (op[2] === "=" && l !== r) return false;
      if (op[2] === "*=" && !l.includes(r)) return false;
      if (op[2] === "^=" && !l.startsWith(r)) return false;
      if (op[2] === "$=" && !l.endsWith(r)) return false;
    } else if (!node.hasAttribute(expr)) {
      return false;
    }
  }
  return Boolean(tag || part.includes(".") || part.includes("["));
}

function makeEl(tag: string, attrs: Attrs = {}, ...kids: Array<LiveEl | string>): LiveEl {
  const n = new LiveEl(tag, attrs, typeof kids[0] === "string" ? String(kids[0]) : "");
  for (const k of kids) {
    if (typeof k === "string") continue;
    k.parent = n;
    n.kids.push(k);
  }
  return n;
}

const origGlobals = {
  document: (globalThis as any).document,
  Element: (globalThis as any).Element,
  HTMLElement: (globalThis as any).HTMLElement,
  MutationObserver: (globalThis as any).MutationObserver,
  getComputedStyle: (globalThis as any).getComputedStyle,
};

afterEach(() => {
  (globalThis as any).document = origGlobals.document;
  (globalThis as any).Element = origGlobals.Element;
  (globalThis as any).HTMLElement = origGlobals.HTMLElement;
  (globalThis as any).MutationObserver = origGlobals.MutationObserver;
  (globalThis as any).getComputedStyle = origGlobals.getComputedStyle;
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("PreferTask runtime lifecycle & async revert resilience", () => {
  test("survives Gemini's +50ms post-mount revert to Chat, handles >300ms delayed New Chat mount, and respects user manual Chat override", async () => {
    const observers = new Set<{ cb: (recs: any[]) => void; active: boolean }>();

    class FakeMO {
      entry: { cb: (recs: any[]) => void; active: boolean };
      constructor(cb: (recs: any[]) => void) {
        this.entry = { cb, active: false };
      }
      observe() {
        this.entry.active = true;
        observers.add(this.entry);
      }
      disconnect() {
        this.entry.active = false;
        observers.delete(this.entry);
      }
      takeRecords() {
        return [];
      }
    }

    const docListeners = new Map<string, Set<(e: any) => void>>();
    const islandRoot = makeEl("div", { "data-chat-island-root": "" }, makeEl("div", { "data-chat-composer-dock": "" }));
    const docRoot = makeEl("html", {}, makeEl("body", {}, islandRoot));

    docRoot.bindMutate((target, type, attributeName) => {
      const rec = { target, type, attributeName };
      for (const obs of [...observers]) {
        if (obs.active) queueMicrotask(() => obs.active && obs.cb([rec]));
      }
    });

    (globalThis as any).Element = LiveEl;
    (globalThis as any).HTMLElement = LiveEl;
    (globalThis as any).MutationObserver = FakeMO;
    (globalThis as any).getComputedStyle = () => ({ display: "flex", visibility: "visible", opacity: "1" });
    (globalThis as any).document = {
      documentElement: docRoot,
      body: docRoot.kids[0],
      querySelector: (s: string) => docRoot.querySelector(s),
      querySelectorAll: (s: string) => docRoot.querySelectorAll(s),
      addEventListener: (type: string, fn: (e: any) => void, opts?: any) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)!.add(fn);
        opts?.signal?.addEventListener?.("abort", () => docListeners.get(type)?.delete(fn));
      },
    };

    const makeIslandToggle = () => {
      const chatTab = makeEl(
        "button",
        { role: "tab", "aria-selected": "true", "data-active": "", jslog: "370079;track:impression,generic_click" },
        makeEl("span", {}, "對話"),
      );
      const taskTab = makeEl(
        "button",
        { role: "tab", "aria-selected": "false", jslog: "370080;track:impression,generic_click" },
        makeEl("span", {}, "任務"),
      );
      const selectMode = (mode: "chat" | "task") => {
        if (mode === "task") {
          chatTab.setAttribute("aria-selected", "false");
          chatTab.removeAttribute("data-active");
          taskTab.setAttribute("aria-selected", "true");
          taskTab.setAttribute("data-active", "");
        } else {
          taskTab.setAttribute("aria-selected", "false");
          taskTab.removeAttribute("data-active");
          chatTab.setAttribute("aria-selected", "true");
          chatTab.setAttribute("data-active", "");
        }
      };
      chatTab.onClick = () => queueMicrotask(() => selectMode("chat"));
      taskTab.onClick = () => queueMicrotask(() => selectMode("task"));
      const foot = makeEl(
        "div",
        { "data-zero-state-composer-foot": "" },
        makeEl("div", { role: "tablist" }, chatTab, taskTab),
      );
      return { foot, chatTab, taskTab, selectMode };
    };

    let currentRoute = {
      href: "https://gemini.google.com/app",
      path: "/app",
      conversationId: null as string | null,
      isHome: true,
    };
    let editorDraft = "";
    const routeHandlers = new Set<(payload: any) => void>();
    const cleanups: Array<() => void> = [];
    const ac = new AbortController();

    const geminiMock = {
      SEL: {
        sparkToggle: "chat-spark-toggle",
        sparkTask: "chat-spark-toggle gem-segmented-button[data-value='40']",
        sparkTaskButton: "chat-spark-toggle gem-segmented-button[data-value='40'] button",
        sparkChat: "chat-spark-toggle gem-segmented-button[data-value='0']",
        userQuery: "user-query, [data-test-id='user-query']",
        modelResponse: "model-response, [data-test-id='model-response']",
      },
      q: (s: string, root: any = docRoot) => root.querySelector(s),
      qa: (s: string, root: any = docRoot) => root.querySelectorAll(s),
      watch: () => () => {},
      route: () => currentRoute,
      editorText: () => editorDraft,
      isGenerating: () => false,
    };

    const ctxMock: any = {
      signal: ac.signal,
      use: (id: string) => (id === "gemini" ? geminiMock : null),
      on: (ev: string, fn: any) => {
        if (ev === "gemini:route") routeHandlers.add(fn);
      },
      cleanup: (fn: () => void) => cleanups.push(fn),
      setTimeout: (fn: () => void, ms: number) => {
        const t = setTimeout(fn, ms);
        cleanups.push(() => clearTimeout(t));
      },
    };

    // 1. Cold load on /app + Gemini's +50ms async zero-state reset back to Chat on the SAME button node.
    const t1 = makeIslandToggle();
    islandRoot.appendChild(t1.foot);

    startPreferTask(ctxMock);

    await sleep(30);
    expect(t1.taskTab.getAttribute("aria-selected")).toBe("true");
    expect(t1.taskTab.clickCount).toBe(1);

    // Simulate Gemini resetting controlled Tabs value back to "chat" +50ms after initial click!
    t1.selectMode("chat");
    expect(t1.taskTab.getAttribute("aria-selected")).toBe("false");

    await sleep(160);
    expect(t1.taskTab.getAttribute("aria-selected")).toBe("true");
    expect(t1.taskTab.clickCount).toBe(2);

    // 2. User manually clicks Chat (isTrusted: true) -> PreferTask respects user choice and does NOT fight back,
    //    even if UILanguageLock rewrites query string to ?hl=zh-TW.
    for (const fn of docListeners.get("pointerdown") ?? []) {
      fn({ isTrusted: true, target: t1.chatTab });
    }
    t1.selectMode("chat");
    const prevAfterOverride = { ...currentRoute };
    currentRoute = { ...currentRoute, href: "https://gemini.google.com/app?hl=zh-TW" };
    for (const fn of routeHandlers) fn({ route: currentRoute, prev: prevAfterOverride });
    await sleep(180);
    expect(t1.chatTab.getAttribute("aria-selected")).toBe("true");
    expect(t1.taskTab.getAttribute("aria-selected")).toBe("false");
    expect(t1.taskTab.clickCount).toBe(2);

    // 3. Navigate to an existing conversation (/app/c_1234567890abcdef), then back to /app where
    //    [data-chat-composer-dock] stays persistent and [data-zero-state-composer-foot] mounts 420ms (>300ms!) later.
    t1.foot.remove();
    const prevHome = { ...currentRoute };
    currentRoute = {
      href: "https://gemini.google.com/app/c_1234567890abcdef?hl=zh-TW",
      path: "/app/c_1234567890abcdef",
      conversationId: "c_1234567890abcdef",
      isHome: false,
    };
    for (const fn of routeHandlers) fn({ route: currentRoute, prev: prevHome });

    const prevConv = { ...currentRoute };
    currentRoute = {
      href: "https://gemini.google.com/app?hl=zh-TW",
      path: "/app",
      conversationId: null,
      isHome: true,
    };
    for (const fn of routeHandlers) fn({ route: currentRoute, prev: prevConv });

    await sleep(420);
    const t2 = makeIslandToggle();
    islandRoot.appendChild(t2.foot);
    await sleep(90);
    expect(t2.taskTab.getAttribute("aria-selected")).toBe("true");
    expect(t2.taskTab.clickCount).toBe(1);

    // 4. User manually switches to Chat, then clicks "New chat" while ALREADY on /app (same URL!) -> re-selects Task!
    for (const fn of docListeners.get("pointerdown") ?? []) {
      fn({ isTrusted: true, target: t2.chatTab });
    }
    t2.selectMode("chat");
    expect(t2.taskTab.getAttribute("aria-selected")).toBe("false");

    const newChatBtn = makeEl("a", { "data-test-id": "new-chat-button", href: "/app" }, "New chat");
    for (const fn of docListeners.get("click") ?? []) {
      fn({ isTrusted: true, target: newChatBtn });
    }
    await sleep(80);
    expect(t2.taskTab.getAttribute("aria-selected")).toBe("true");

    ac.abort();
    for (const c of cleanups) c();
  });

  test("reliably selects Task across 5+ repeated New Chat entries with >500ms delayed turn unmounts, silent @ probes, outgoing drafts, Meta+Shift+O, and .ggpp-sb-plus", async () => {
    const observers = new Set<{ cb: (recs: any[]) => void; active: boolean }>();

    class FakeMO {
      entry: { cb: (recs: any[]) => void; active: boolean };
      constructor(cb: (recs: any[]) => void) {
        this.entry = { cb, active: false };
      }
      observe() {
        this.entry.active = true;
        observers.add(this.entry);
      }
      disconnect() {
        this.entry.active = false;
        observers.delete(this.entry);
      }
      takeRecords() {
        return [];
      }
    }

    const docListeners = new Map<string, Set<(e: any) => void>>();
    const lexicalEditor = makeEl("div", { "data-lexical-editor": "true", contenteditable: "true" });
    const composerDock = makeEl("div", { "data-chat-composer-dock": "" }, lexicalEditor);
    const islandRoot = makeEl("div", { "data-chat-island-root": "" }, composerDock);
    const docRoot = makeEl("html", {}, makeEl("body", {}, islandRoot));

    const watchers: Array<{ sel: string; fn: (el: any) => void; seen: Set<any> }> = [];
    const runWatchers = () => {
      for (const w of watchers) {
        for (const el of docRoot.querySelectorAll(w.sel)) {
          if (!w.seen.has(el)) {
            w.seen.add(el);
            w.fn(el);
          }
        }
        for (const s of [...w.seen]) {
          if (!s.isConnected) w.seen.delete(s);
        }
      }
    };

    docRoot.bindMutate((target, type, attributeName) => {
      const rec = { target, type, attributeName };
      for (const obs of [...observers]) {
        if (obs.active) queueMicrotask(() => obs.active && obs.cb([rec]));
      }
      queueMicrotask(runWatchers);
    });

    (globalThis as any).Element = LiveEl;
    (globalThis as any).HTMLElement = LiveEl;
    (globalThis as any).MutationObserver = FakeMO;
    (globalThis as any).getComputedStyle = () => ({ display: "flex", visibility: "visible", opacity: "1" });
    (globalThis as any).document = {
      documentElement: docRoot,
      body: docRoot.kids[0],
      querySelector: (s: string) => docRoot.querySelector(s),
      querySelectorAll: (s: string) => docRoot.querySelectorAll(s),
      addEventListener: (type: string, fn: (e: any) => void, opts?: any) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)!.add(fn);
        opts?.signal?.addEventListener?.("abort", () => docListeners.get(type)?.delete(fn));
      },
    };

    // Pure Neon Island Base UI Tabs structure (no [data-zero-state-composer-foot] wrapper)
    const makeNeonTablistToggle = () => {
      const chatTab = makeEl(
        "button",
        { role: "tab", "aria-selected": "true", "data-active": "", jslog: "370079;track:impression,generic_click" },
        makeEl("span", {}, "對話"),
      );
      const taskTab = makeEl(
        "button",
        { role: "tab", "aria-selected": "false", jslog: "370080;track:impression,generic_click" },
        makeEl("span", {}, "任務"),
      );
      const selectMode = (mode: "chat" | "task") => {
        if (mode === "task") {
          chatTab.setAttribute("aria-selected", "false");
          chatTab.removeAttribute("data-active");
          taskTab.setAttribute("aria-selected", "true");
          taskTab.setAttribute("data-active", "");
        } else {
          taskTab.setAttribute("aria-selected", "false");
          taskTab.removeAttribute("data-active");
          chatTab.setAttribute("aria-selected", "true");
          chatTab.setAttribute("data-active", "");
        }
      };
      chatTab.onClick = () => queueMicrotask(() => selectMode("chat"));
      taskTab.onClick = () => queueMicrotask(() => selectMode("task"));
      const tablist = makeEl(
        "div",
        { role: "tablist", "data-orientation": "horizontal", "data-activation-direction": "none" },
        chatTab,
        taskTab,
      );
      return { tablist, chatTab, taskTab, selectMode };
    };

    let currentRoute = {
      href: "https://gemini.google.com/app",
      path: "/app",
      conversationId: null as string | null,
      isHome: true,
    };
    let editorDraft = "";
    const eventHandlers = new Map<string, Set<(payload: any) => void>>();
    const cleanups: Array<() => void> = [];
    const ac = new AbortController();

    const emitEvent = (ev: string, payload?: any) => {
      for (const fn of eventHandlers.get(ev) ?? []) fn(payload);
    };

    const geminiMock = {
      SEL: {
        sparkToggle: "chat-spark-toggle",
        sparkTask: "chat-spark-toggle gem-segmented-button[data-value='40']",
        sparkTaskButton: "chat-spark-toggle gem-segmented-button[data-value='40'] button",
        sparkChat: "chat-spark-toggle gem-segmented-button[data-value='0']",
        userQuery: "user-query, [data-test-id='user-query']",
        modelResponse: "model-response, [data-test-id='model-response']",
      },
      q: (s: string, root: any = docRoot) => root.querySelector(s),
      qa: (s: string, root: any = docRoot) => root.querySelectorAll(s),
      watch: (sel: string, fn: (el: any) => void) => {
        const w = { sel, fn, seen: new Set<any>() };
        watchers.push(w);
        runWatchers();
        return () => {
          const i = watchers.indexOf(w);
          if (i >= 0) watchers.splice(i, 1);
        };
      },
      route: () => currentRoute,
      editorText: () => editorDraft,
      isGenerating: () => false,
    };

    const ctxMock: any = {
      signal: ac.signal,
      use: (id: string) => (id === "gemini" ? geminiMock : null),
      on: (ev: string, fn: any) => {
        if (!eventHandlers.has(ev)) eventHandlers.set(ev, new Set());
        eventHandlers.get(ev)!.add(fn);
      },
      cleanup: (fn: () => void) => cleanups.push(fn),
      setTimeout: (fn: () => void, ms: number) => {
        const t = setTimeout(fn, ms);
        cleanups.push(() => clearTimeout(t));
      },
    };

    const t0 = makeNeonTablistToggle();
    islandRoot.appendChild(t0.tablist);
    startPreferTask(ctxMock);
    await sleep(30);
    expect(t0.taskTab.getAttribute("aria-selected")).toBe("true");

    // Simulate 4 consecutive rounds of: enter conversation (with turns) -> return to /app where React 19 startTransition
    // keeps outgoing turns mounted for >500ms (>320ms!) AND runs a silent "@" mention probe on Visit #2 and an outgoing draft on Visit #3.
    let activeToggle = t0;
    for (let round = 1; round <= 4; round++) {
      activeToggle.tablist.remove();
      const userTurn = makeEl("div", { "data-test-id": "user-query" }, `Prompt ${round}`);
      const modelTurn = makeEl("div", { "data-test-id": "model-response" }, `Reply ${round}`);
      islandRoot.appendChild(userTurn);
      islandRoot.appendChild(modelTurn);

      const prevHome = { ...currentRoute };
      currentRoute = {
        href: `https://gemini.google.com/app/conv_${round}`,
        path: `/app/conv_${round}`,
        conversationId: `conv_${round}`,
        isHome: false,
      };
      emitEvent("gemini:route", { route: currentRoute, prev: prevHome });
      await sleep(25);

      if (round === 2) {
        // Silent "@" mention discovery probe active when entering New Chat!
        docRoot.setAttribute("data-ggpp-silent-composer", "probe");
        editorDraft = "@";
      } else if (round === 3) {
        // Outgoing conversation's unsent draft lingering in persistent Lexical dock for 90ms after pushState!
        editorDraft = "unsent draft from conv_3";
      }

      const prevConv = { ...currentRoute };
      currentRoute = {
        href: "https://gemini.google.com/app",
        path: "/app",
        conversationId: null,
        isHome: true,
      };
      emitEvent("gemini:route", { route: currentRoute, prev: prevConv });

      if (round === 2) {
        await sleep(70);
        editorDraft = "";
        docRoot.removeAttribute("data-ggpp-silent-composer");
      } else if (round === 3) {
        await sleep(90);
        editorDraft = "";
        lexicalEditor.setAttribute("data-draft-cleared", "1");
      }

      // Outgoing turns remain mounted until >500ms after history.pushState('/app')!
      await sleep(460);
      userTurn.remove();
      modelTurn.remove();
      activeToggle = makeNeonTablistToggle();
      islandRoot.appendChild(activeToggle.tablist);

      await sleep(110);
      expect(activeToggle.taskTab.getAttribute("aria-selected")).toBe("true");
    }

    // Round 5: User overrides to Chat, then presses Cmd+Shift+O (Meta+Shift+O) while staying on /app -> re-selects Task!
    for (const fn of docListeners.get("pointerdown") ?? []) {
      fn({ isTrusted: true, button: 0, target: activeToggle.chatTab });
    }
    activeToggle.selectMode("chat");
    expect(activeToggle.taskTab.getAttribute("aria-selected")).toBe("false");

    for (const fn of docListeners.get("keydown") ?? []) {
      fn({ isTrusted: true, metaKey: true, ctrlKey: false, shiftKey: true, altKey: false, key: "O", code: "KeyO" });
    }
    await sleep(60);
    expect(activeToggle.taskTab.getAttribute("aria-selected")).toBe("true");

    // Round 6: User overrides to Chat, then clicks BetterSidebar `.ggpp-sb-plus` (programmatic / plugin click) -> re-selects Task!
    for (const fn of docListeners.get("pointerdown") ?? []) {
      fn({ isTrusted: true, button: 0, target: activeToggle.chatTab });
    }
    activeToggle.selectMode("chat");
    expect(activeToggle.taskTab.getAttribute("aria-selected")).toBe("false");

    const sbPlus = makeEl("button", { class: "ggpp-sb-plus" }, "+");
    for (const fn of docListeners.get("click") ?? []) {
      fn({ isTrusted: false, button: 0, target: sbPlus });
    }
    await sleep(60);
    expect(activeToggle.taskTab.getAttribute("aria-selected")).toBe("true");

    // Round 7: Active user typing inside composer locks userOverrode so Task does NOT flip underneath typing.
    activeToggle.tablist.remove();
    const tTyping = makeNeonTablistToggle();
    emitEvent("gemini:new-chat", { route: currentRoute });
    await sleep(10);
    editorDraft = "typing prompt now";
    for (const fn of docListeners.get("input") ?? []) {
      fn({ isTrusted: true, target: lexicalEditor });
    }
    islandRoot.appendChild(tTyping.tablist);
    await sleep(80);
    expect(tTyping.taskTab.clickCount).toBe(0);
    expect(tTyping.chatTab.getAttribute("aria-selected")).toBe("true");

    ac.abort();
    for (const c of cleanups) c();
  });
});
