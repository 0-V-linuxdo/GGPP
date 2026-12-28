import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ICON_LINK_SEL, computeFaviconState, faviconHref, svgFor } from "./index";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../../..");
const src = readFileSync(resolve(HERE, "index.ts"), "utf8");
const js = readFileSync(resolve(ROOT, "userscript/GGPP.user.js"), "utf8");

describe("computeFaviconState", () => {
  test("generating wins over draft and leftover done", () => {
    expect(
      computeFaviconState({
        generating: true,
        draft: true,
        hasDraft: true,
        interrupted: false,
        lastError: false,
        justFinished: true,
      }),
    ).toEqual({ state: "rotate", justFinished: false });
  });

  test("justFinished stays done until the editor has text or a new reply starts", () => {
    expect(
      computeFaviconState({
        generating: false,
        draft: false,
        hasDraft: false,
        interrupted: false,
        lastError: false,
        justFinished: true,
      }),
    ).toEqual({ state: "done", justFinished: true });
  });

  test("draft after a finished reply becomes ready", () => {
    expect(
      computeFaviconState({
        generating: false,
        draft: true,
        hasDraft: true,
        interrupted: false,
        lastError: false,
        justFinished: true,
      }),
    ).toEqual({ state: "ready", justFinished: false });
  });

  test("error and interrupt beat idle", () => {
    expect(
      computeFaviconState({
        generating: false,
        draft: false,
        hasDraft: false,
        interrupted: false,
        lastError: true,
        justFinished: false,
      }).state,
    ).toBe("error");
    expect(
      computeFaviconState({
        generating: false,
        draft: false,
        hasDraft: false,
        interrupted: true,
        lastError: false,
        justFinished: true,
      }).state,
    ).toBe("idle");
  });
});

describe("favicon drawing", () => {
  test("idle original restores Gemini by returning null", () => {
    expect(svgFor("original", "idle")).toBeNull();
    expect(faviconHref("original", "idle")).toBeNull();
  });

  test("badge idle has no status disc, rotate does, without SMIL", () => {
    const idle = svgFor("badge", "idle")!;
    const rotate = svgFor("badge", "rotate", 90)!;
    expect(idle).toContain('width="32"');
    expect(idle).not.toContain("<circle");
    expect(rotate).toContain("<circle");
    expect(rotate).toContain("rotate(90 51 49)");
    expect(rotate).not.toContain("animateTransform");
    expect(src).not.toContain("animateTransform");
  });

  test("state hrefs differ so Firefox can retarget the tab icon", () => {
    const idle = faviconHref("badge", "idle");
    const rotate = faviconHref("badge", "rotate", 45);
    const done = faviconHref("badge", "done");
    expect(idle).toMatch(/^data:image\/png/);
    expect(rotate).toMatch(/^data:image\/png/);
    expect(idle).not.toBe(rotate);
    expect(rotate).not.toBe(done);
  });
});

describe("favicon apply contract", () => {
  test("source recreates a PNG link and drops competing icons", () => {
    expect(ICON_LINK_SEL).toContain("apple-touch-icon");
    expect(ICON_LINK_SEL).toContain("mask-icon");
    expect(src).toContain('document.createElement("canvas")');
    expect(src).toContain('toDataURL("image/png")');
    expect(src).toContain("function pngFromSvg");
    expect(src).toContain("function pngFromKey");
    expect(src).toContain("ctx.drawImage(img, 0, 0, FAVICON_PX, FAVICON_PX)");
    expect(src).toContain("return pngFromKey(svg)");
    expect(src).not.toContain("URL.createObjectURL");
    expect(src).not.toContain("toFaviconUrl");
    expect(src).toContain('id = "ggpp-favicon"');
    expect(src).toContain("document.head.append(link)");
    expect(src).toContain('link.setAttribute("href", href)');
    expect(src).toContain('setAttribute("sizes", "any")');
    expect(src).toContain('dataset.ggpp = "favicon"');
    expect(src).toMatch(/for \(const l of extra\) \{\s*remember\(l\);\s*l\.remove\(\);/);
    expect(src).toContain("apply(state, true)");
    expect(src).toContain("angle = (angle + 45) % 360");
  });

  test("hand-spliced userscript follows the same Nightly-safe path", () => {
    expect(js).toContain("function computeFaviconState");
    expect(js).toContain("function faviconHref");
    expect(js).toContain("function pngFromSvg");
    expect(js).toContain("function pngFromKey");
    expect(js).toContain("return pngFromKey(svg3)");
    expect(js).toContain("apple-touch-icon");
    expect(js).toContain('toDataURL("image/png")');
    expect(js).not.toContain("function toFaviconUrl");
    expect(js).not.toContain("function forgetBlob");
    expect(js).toContain('id = "ggpp-favicon"');
    expect(js).toContain('dataset.ggpp = "favicon"');
    expect(js).toContain('setAttribute("sizes", "any")');
    expect(js).toMatch(/for \(const l3 of extra\) \{\s*remember\(l3\);\s*l3\.remove\(\);/);
    const favStart = js.indexOf("function computeFaviconState");
    const favEnd = js.indexOf('id: "chatStateFavicons"', favStart);
    expect(favStart).toBeGreaterThan(0);
    expect(favEnd).toBeGreaterThan(favStart);
    expect(js.slice(favStart, favEnd + 4000)).not.toContain("animateTransform");
    expect(js).toContain("angle = (angle + 45) % 360");
    expect(js).toContain('ctx.on("settings:chatStateFavicons"');
    expect(js).toContain("if (style !== lastStyle) force = true");
  });

  test("gstatic and apple-touch links are removed, leaving #ggpp-favicon", () => {
    expect(src).toMatch(/for \(const l of extra\) \{\s*remember\(l\);\s*l\.remove\(\);/);
    expect(src).not.toContain('l.setAttribute("href", painted)');
    expect(js).toMatch(/for \(const l3 of extra\) \{\s*remember\(l3\);\s*l3\.remove\(\);/);
    expect(js).not.toContain('l3.setAttribute("href", painted)');
  });
});

describe("live style", () => {
  test("style is read at apply time and liveSettings is on", () => {
    expect(src).toContain("liveSettings: true");
    expect(src).toContain("const style = ctx.settings.style");
    expect(src).toContain("if (style !== lastStyle) force = true");
    expect(src).toContain("lastStyle = style");
    expect(src).toContain('ctx.on("settings:chatStateFavicons"');
    expect(src).not.toContain("const style = ctx.settings.style;\n    let conversation");
  });

  test("Background tint is a distinct idle href from Badge", () => {
    const badge = faviconHref("badge", "idle");
    const bg = faviconHref("bg", "idle");
    expect(badge).toMatch(/^data:image\/png/);
    expect(bg).toMatch(/^data:image\/png/);
    expect(badge).not.toBe(bg);
  });
});


describe("chatStateFavicons premature-completion guard", () => {
  test("ignores response-end while gemini.isGenerating() is still true without latching done/error/interrupted", () => {
    const target = resolve(HERE, "index.ts");
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.FAVICON_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

const headLinks = [];
globalThis.MutationObserver = class {
  observe() {}
  disconnect() {}
};
globalThis.requestAnimationFrame = (fn) => { fn(0); return 1; };
globalThis.document = {
  head: {
    append(el) { el.isConnected = true; headLinks.push(el); },
  },
  createElement(tag) {
    const el = {
      tagName: tag.toUpperCase(),
      id: "",
      rel: "",
      type: "",
      dataset: {},
      attrs: {},
      isConnected: false,
      setAttribute(k, v) { el.attrs[k] = v; },
      getAttribute(k) { return el.attrs[k] ?? ""; },
      remove() {
        el.isConnected = false;
        const i = headLinks.indexOf(el);
        if (i >= 0) headLinks.splice(i, 1);
      },
    };
    return el;
  },
  querySelectorAll: () => [...headLinks],
  addEventListener() {},
};

let generating = true;
const listeners = new Map();
const gemini = {
  route: () => ({ conversationId: "conv-1" }),
  isGenerating: () => generating,
  editorText: () => "",
  editor: () => null,
};
const ctx = {
  settings: { style: "badge" },
  signal: new AbortController().signal,
  cleanup() {},
  setInterval() { return 1; },
  use: (id) => (id === "gemini" ? gemini : {}),
  on(ev, fn) { listeners.set(ev, fn); },
};

const mod = await import(pathToFileURL(target).href);
const rotateHref = mod.faviconHref("badge", "rotate", 0);
const doneHref = mod.faviconHref("badge", "done", 0);
const idleHref = mod.faviconHref("badge", "idle", 0);
const errorHref = mod.faviconHref("badge", "error", 0);

mod.default.start(ctx);
listeners.get("gemini:generating")(true);
const hrefWhileGenerating = headLinks.at(-1)?.getAttribute("href");

// Premature response-end (even with error: true) while generating is still true -> stays rotate and does not latch error/done.
listeners.get("gemini:response-end")({ conversationId: "conv-1", title: "T", hidden: false, error: true });
const hrefAfterPrematureEnd = headLinks.at(-1)?.getAttribute("href");

// When generating later toggles false without a new error, favicon must NOT show stale error state!
generating = false;
listeners.get("gemini:generating")(false);
const hrefAfterGenFalse = headLinks.at(-1)?.getAttribute("href");

// Real final response-end switches to done.
listeners.get("gemini:response-end")({ conversationId: "conv-1", title: "T", hidden: false });
const hrefAfterFinalEnd = headLinks.at(-1)?.getAttribute("href");

console.log(JSON.stringify({
  isRotateWhileGen: hrefWhileGenerating === rotateHref,
  isRotateAfterPremature: hrefAfterPrematureEnd === rotateHref,
  isIdleNotErrorAfterGenFalse: hrefAfterGenFalse === idleHref && hrefAfterGenFalse !== errorHref,
  isDoneAfterFinal: hrefAfterFinalEnd === doneHref,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(HERE, "../../../.."),
      env: { ...process.env, FAVICON_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.isRotateWhileGen).toBe(true);
    expect(out.isRotateAfterPremature).toBe(true);
    expect(out.isIdleNotErrorAfterGenFalse).toBe(true);
    expect(out.isDoneAfterFinal).toBe(true);
  });

  test("polling interval clears stale rotate favicon to idle while tab is visible without a generating event", () => {
    const target = resolve(HERE, "index.ts");
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.FAVICON_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

const headLinks = [];
globalThis.MutationObserver = class {
  observe() {}
  disconnect() {}
};
globalThis.requestAnimationFrame = (fn) => { fn(0); return 1; };
globalThis.document = {
  hidden: false,
  head: {
    append(el) { el.isConnected = true; headLinks.push(el); },
  },
  createElement(tag) {
    const el = {
      tagName: tag.toUpperCase(),
      id: "",
      rel: "",
      type: "",
      dataset: {},
      attrs: {},
      isConnected: false,
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k] ?? null; },
      remove() {
        this.isConnected = false;
        const i = headLinks.indexOf(this);
        if (i >= 0) headLinks.splice(i, 1);
      },
    };
    return el;
  },
  querySelectorAll() { return [...headLinks]; },
  addEventListener() {},
};

const mod = await import(pathToFileURL(target).href);
const plugin = mod.default;
let generating = true;
let pollFn = null;

plugin.start({
  settings: { style: "badge" },
  signal: new AbortController().signal,
  on() {},
  cleanup() {},
  setInterval(fn) { pollFn = fn; return 1; },
  use() {
    return {
      route: () => ({ conversationId: "conv-1" }),
      isGenerating: () => generating,
      editorText: () => "",
      editor: () => null,
    };
  },
});

const idleHref = mod.faviconHref("badge", "idle", 0);
const beforeHref = headLinks.at(-1)?.getAttribute("href");
generating = false;
pollFn();
const afterHref = headLinks.at(-1)?.getAttribute("href");

console.log(JSON.stringify({
  startedNotIdle: beforeHref !== idleHref,
  clearedToIdleWhileVisible: afterHref === idleHref,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(HERE, "../../../.."),
      env: { ...process.env, FAVICON_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.startedNotIdle).toBe(true);
    expect(out.clearedToIdleWhileVisible).toBe(true);
  });

  test("P0 perf: caches editor draft without polling editorText, reuses #ggpp-favicon link, and skips hidden idle ticks", () => {
    const target = resolve(HERE, "index.ts");
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.FAVICON_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

const headLinks = [];
const docListeners = new Map();
let createLinkCount = 0;
let createCanvasCount = 0;
let editorTextCalls = 0;
let editorCalls = 0;

globalThis.MutationObserver = class {
  observe() {}
  disconnect() {}
};
globalThis.requestAnimationFrame = (fn) => { fn(0); return 1; };
globalThis.document = {
  hidden: true,
  head: {
    append(el) { el.isConnected = true; headLinks.push(el); },
  },
  createElement(tag) {
    if (tag === "link") createLinkCount++;
    if (tag === "canvas") {
      createCanvasCount++;
      return { width: 0, height: 0, getContext: () => null };
    }
    const el = {
      tagName: tag.toUpperCase(),
      id: "",
      rel: "",
      type: "",
      dataset: {},
      attrs: {},
      isConnected: false,
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k] ?? null; },
      remove() {
        this.isConnected = false;
        const i = headLinks.indexOf(this);
        if (i >= 0) headLinks.splice(i, 1);
      },
    };
    return el;
  },
  querySelectorAll() { return [...headLinks]; },
  addEventListener(ev, fn) { docListeners.set(ev, fn); },
};

const mod = await import(pathToFileURL(target).href);
let generating = false;
let pollFn = null;

mod.default.start({
  settings: { style: "badge" },
  signal: new AbortController().signal,
  on() {},
  cleanup() {},
  setInterval(fn) { pollFn = fn; return 1; },
  use() {
    return {
      SEL: { editor: ".ql-editor" },
      route: () => ({ conversationId: "conv-perf" }),
      isGenerating: () => generating,
      editorText: () => { editorTextCalls++; return ""; },
      editor: () => { editorCalls++; return null; },
    };
  },
});

const editorTextAfterStart = editorTextCalls;
const linksAfterStart = createLinkCount;

// 10 idle ticks while hidden -> 0 editorText() calls, 0 new links
for (let i = 0; i < 10; i++) pollFn();
const editorTextAfterIdleTicks = editorTextCalls;
const linksAfterIdleTicks = createLinkCount;

// Input inside editor updates draft -> switches to ready without calling gemini.editor()
const inputTarget = {
  nodeType: 1,
  textContent: "hello draft",
  matches: (sel) => sel.includes(".ql-editor"),
  closest: () => null,
};
docListeners.get("input")?.({ target: inputTarget });
const readyHref = mod.faviconHref("badge", "ready", 0);
const hrefAfterInput = headLinks[0]?.getAttribute("href");

// 16 rotate ticks (2 full rotations) -> reuses same link & caches canvas after first 8 angles
generating = true;
for (let i = 0; i < 8; i++) pollFn();
const canvasAfterFirstRot = createCanvasCount;
for (let i = 0; i < 8; i++) pollFn();
const canvasAfterSecondRot = createCanvasCount;

console.log(JSON.stringify({
  idleTickEditorTextDelta: editorTextAfterIdleTicks - editorTextAfterStart,
  idleTickLinkDelta: linksAfterIdleTicks - linksAfterStart,
  editorCallsOnInput: editorCalls,
  becameReadyOnInput: hrefAfterInput === readyHref,
  totalLinksCreated: createLinkCount,
  secondRotationCanvasDelta: canvasAfterSecondRot - canvasAfterFirstRot,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(HERE, "../../../.."),
      env: { ...process.env, FAVICON_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.idleTickEditorTextDelta).toBe(0);
    expect(out.idleTickLinkDelta).toBe(0);
    expect(out.editorCallsOnInput).toBe(0);
    expect(out.becameReadyOnInput).toBe(true);
    expect(out.totalLinksCreated).toBe(1);
    expect(out.secondRotationCanvasDelta).toBe(0);
  });

  test("waitMode holds rotate across subagent synthesis pause in full mode (default) and finishes on reply-turn-end in turn mode", () => {
    const target = resolve(HERE, "index.ts");
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.FAVICON_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

const headLinks = [];
globalThis.MutationObserver = class {
  observe() {}
  disconnect() {}
};
globalThis.requestAnimationFrame = (fn) => { fn(0); return 1; };
globalThis.document = {
  hidden: false,
  head: {
    append(el) { el.isConnected = true; headLinks.push(el); },
  },
  createElement(tag) {
    const el = {
      tagName: tag.toUpperCase(),
      id: "",
      rel: "",
      type: "",
      dataset: {},
      attrs: {},
      isConnected: false,
      setAttribute(k, v) { el.attrs[k] = v; },
      getAttribute(k) { return el.attrs[k] ?? ""; },
      remove() {
        el.isConnected = false;
        const i = headLinks.indexOf(el);
        if (i >= 0) headLinks.splice(i, 1);
      },
    };
    return el;
  },
  querySelectorAll: () => [...headLinks],
  addEventListener() {},
};

let generating = false;
let replyStreaming = false;
let awaitingSynthesis = false;
let pollFn = null;
const listeners = new Map();
const settings = { style: "badge", waitMode: "full" };

const gemini = {
  route: () => ({ conversationId: "conv-sub" }),
  isGenerating: () => generating,
  isReplyStreaming: () => replyStreaming,
  isAwaitingSubagentSynthesis: () => awaitingSynthesis,
  editorText: () => "",
  editor: () => null,
};

const mod = await import(pathToFileURL(target).href);
if (mod.default.settings?.waitMode?.default !== "full") {
  throw new Error("waitMode default must be full");
}
const rotate0 = mod.faviconHref("badge", "rotate", 0);
const rotate45 = mod.faviconHref("badge", "rotate", 45);
const doneHref = mod.faviconHref("badge", "done", 0);

mod.default.start({
  settings,
  signal: new AbortController().signal,
  cleanup() {},
  setInterval(fn) { pollFn = fn; return 1; },
  use: (id) => (id === "gemini" ? gemini : {}),
  on(ev, fn) { listeners.set(ev, fn); },
});

// 1. Full mode: Turn 1a ends (generating -> false) while awaitingSynthesis is true -> stays rotate (never drops to idle!)
generating = true;
replyStreaming = true;
awaitingSynthesis = true;
listeners.get("gemini:generating")(true);
generating = false;
replyStreaming = false;
listeners.get("gemini:response-end")({ conversationId: "conv-sub", workflowComplete: false });
listeners.get("gemini:generating")(false);
const hrefDuringSynthesisPause = headLinks.at(-1)?.getAttribute("href");
pollFn();
const hrefAfterPollDuringPause = headLinks.at(-1)?.getAttribute("href");

// 2. Workflow completes -> transitions to done
awaitingSynthesis = false;
listeners.get("gemini:workflow-complete")({ conversationId: "conv-sub", workflowComplete: true });
const hrefAfterWorkflowComplete = headLinks.at(-1)?.getAttribute("href");

// 3. Turn mode: reply-turn-end marks done immediately even while background subagents keep generating = true
settings.waitMode = "turn";
listeners.get("settings:chatStateFavicons")();
generating = true;
replyStreaming = true;
awaitingSynthesis = true;
listeners.get("gemini:reply-turn-start")({ conversationId: "conv-sub" });
const hrefTurnStreaming = headLinks.at(-1)?.getAttribute("href");
replyStreaming = false;
listeners.get("gemini:reply-turn-end")({ conversationId: "conv-sub" });
const hrefTurnAfterReplyEnd = headLinks.at(-1)?.getAttribute("href");

console.log(JSON.stringify({
  staysRotateOnGenFalse: hrefDuringSynthesisPause === rotate0,
  keepsSpinningDuringPause: hrefAfterPollDuringPause === rotate45,
  doneAfterWorkflowComplete: hrefAfterWorkflowComplete === doneHref,
  rotatesDuringTurnStream: hrefTurnStreaming === rotate0 || hrefTurnStreaming === rotate45,
  doneImmediatelyInTurnMode: hrefTurnAfterReplyEnd === doneHref,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(HERE, "../../../.."),
      env: { ...process.env, FAVICON_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.staysRotateOnGenFalse).toBe(true);
    expect(out.keepsSpinningDuringPause).toBe(true);
    expect(out.doneAfterWorkflowComplete).toBe(true);
    expect(out.rotatesDuringTurnStream).toBe(true);
    expect(out.doneImmediatelyInTurnMode).toBe(true);
  });

  test("v0.2.276: syncs rotate/done with chatListStatus & active sidebar progress_activity spinner even when isGenerating() is false", () => {
    const target = resolve(HERE, "index.ts");
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.FAVICON_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

const headLinks = [];
const sidebarLinks = [];
globalThis.MutationObserver = class { observe() {} disconnect() {} };
globalThis.requestAnimationFrame = (fn) => { fn(0); return 1; };
globalThis.document = {
  hidden: false,
  head: {
    append(el) { el.isConnected = true; headLinks.push(el); },
  },
  getElementById: (id) => (id === "_r_busy_" ? { textContent: "通话中" } : null),
  createElement(tag) {
    const el = {
      tagName: tag.toUpperCase(),
      id: "",
      rel: "",
      type: "",
      dataset: {},
      attrs: {},
      isConnected: false,
      setAttribute(k, v) { el.attrs[k] = String(v); },
      getAttribute(k) { return el.attrs[k] ?? ""; },
      remove() {
        el.isConnected = false;
        const i = headLinks.indexOf(el);
        if (i >= 0) headLinks.splice(i, 1);
      },
    };
    return el;
  },
  querySelector: () => null,
  querySelectorAll: (sel) => {
    if (String(sel).includes("aria-current")) return [...sidebarLinks];
    return [...headLinks];
  },
  addEventListener() {},
};

let clsState = "live";
let pollFn = null;
const listeners = new Map();
const mod = await import(pathToFileURL(target).href);
const rotateBg = mod.faviconHref("bg", "rotate", 0);
const doneBg = mod.faviconHref("bg", "done", 0);
const idleBg = mod.faviconHref("bg", "idle", 0);

mod.default.start({
  settings: { style: "bg", waitMode: "full" },
  signal: new AbortController().signal,
  cleanup() {},
  setInterval(fn) { pollFn = fn; return 1; },
  use: () => ({
    route: () => ({ conversationId: "51359461e5d644d4" }),
    isGenerating: () => false,
    isReplyStreaming: () => false,
    isAwaitingSubagentSynthesis: () => false,
    editorText: () => "",
    editor: () => null,
  }),
  tryUse: (id) => (id === "chatListStatus" ? { getResolvedStatus: () => clsState } : undefined),
  on(ev, fn) { listeners.set(ev, fn); },
});

// 1. Cold-loaded or >3m subagent workflow where isGenerating()===false but chatListStatus resolves "live" -> shows rotate blue tile, NEVER idle!
const hrefWhileClsLive = headLinks.at(-1)?.getAttribute("href");

// 2. Even if chatListStatus returns "idle", a live sidebar row with aria-describedby="通话中" keeps rotate active!
clsState = "idle";
sidebarLinks.push({
  getAttribute: (k) => (k === "href" ? "/app/51359461e5d644d4" : k === "aria-describedby" ? "_r_busy_" : ""),
  closest: () => null,
  parentElement: { querySelector: () => null, querySelectorAll: () => [] },
});
pollFn();
const hrefWhileSidebarSpinning = headLinks.at(-1)?.getAttribute("href");

// 3. Once sidebar spinner clears and chatListStatus settles, transitions cleanly from rotate -> done!
sidebarLinks.length = 0;
listeners.get("chatListStatus:changed")?.();
const hrefAfterExternalFinish = headLinks.at(-1)?.getAttribute("href");

console.log(JSON.stringify({
  rotateWhenClsLive: hrefWhileClsLive === rotateBg && hrefWhileClsLive !== idleBg,
  rotateWhenSidebarSpins: hrefWhileSidebarSpinning === rotateBg,
  doneWhenExternalFinishes: hrefAfterExternalFinish === doneBg,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(HERE, "../../../.."),
      env: { ...process.env, FAVICON_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.rotateWhenClsLive).toBe(true);
    expect(out.rotateWhenSidebarSpins).toBe(true);
    expect(out.doneWhenExternalFinishes).toBe(true);
  });
});
