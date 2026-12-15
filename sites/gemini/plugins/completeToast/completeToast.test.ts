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
});
