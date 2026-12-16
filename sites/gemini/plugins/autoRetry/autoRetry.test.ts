import { describe, expect, test } from "bun:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

describe("autoRetry premature-completion guard", () => {
  test("ignores error response-end while gemini.isGenerating() is still true and does not burn retries or toast", () => {
    const target = fileURLToPath(new URL("./index.ts", import.meta.url));
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.AUTO_RETRY_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

let generating = true;
const toasts = [];
const scheduled = [];
globalThis.setTimeout = (fn, ms) => { scheduled.push({ fn, ms }); return scheduled.length; };
globalThis.clearTimeout = () => {};
globalThis.document = { querySelectorAll: () => [] };

const listeners = new Map();
const gemini = {
  SEL: { modelResponse: "model-response", conversationTurn: ".conversation-container" },
  route: () => ({ conversationId: "conv-1" }),
  isGenerating: () => generating,
  editorText: () => "",
  qa: () => [],
};

const ctx = {
  settings: { maxRetries: 2, delay: 2 },
  cleanup() {},
  use: (id) => (id === "gemini" ? gemini : { toast: (t) => toasts.push(t) }),
  on(ev, fn) { listeners.set(ev, fn); },
};

const mod = await import(pathToFileURL(target).href);
mod.default.start(ctx);

// Premature error event while generation/subagents are still running -> completely ignored.
listeners.get("gemini:response-end")({
  conversationId: "conv-1",
  title: "Chat",
  hidden: false,
  error: true,
});
const toastsWhileGenerating = toasts.length;
const timersWhileGenerating = scheduled.length;

// Once generation actually stops with an error -> starts at retry 1/2 (count was not burned).
generating = false;
listeners.get("gemini:response-end")({
  conversationId: "conv-1",
  title: "Chat",
  hidden: false,
  error: true,
});

console.log(JSON.stringify({
  toastsWhileGenerating,
  timersWhileGenerating,
  finalToastTitle: toasts[0]?.title ?? null,
  finalTimerCount: scheduled.length,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(dirname(target), "../../../.."),
      env: { ...process.env, AUTO_RETRY_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.toastsWhileGenerating).toBe(0);
    expect(out.timersWhileGenerating).toBe(0);
    expect(out.finalToastTitle).toBe("Retrying… (1/2)");
    expect(out.finalTimerCount).toBe(1);
  });
});

import { MENU_RETRY_RE, RETRY } from "./index";

describe("autoRetry Island UI & zh-TW selectors", () => {
  test("RETRY covers Island UI data-testid variants and zh-TW retry labels", () => {
    expect(RETRY).toContain("button[data-testid='response-regenerate-button']");
    expect(RETRY).toContain("[data-testid='response-regenerate-button'] button");
    expect(RETRY).toContain("button[data-testid='retry-button']");
    expect(RETRY).toContain("[data-testid='retry-button'] button");
    expect(RETRY).toContain("button[data-testid*='regenerate' i]");
    expect(RETRY).toContain("button[aria-label*='重試']");
    expect(RETRY).toContain("button[aria-label*='再試一次']");
    expect(RETRY).toContain("button[aria-label*='重新生成']");
    expect(RETRY).toContain("button[aria-label*='重做']");
  });

  test("MENU_RETRY_RE matches EN, zh-CN, and zh-TW regenerate/retry menu items", () => {
    for (const label of [
      "Try again",
      "Retry",
      "Redo",
      "Regenerate response",
      "重试",
      "重試",
      "再试一次",
      "再試一次",
      "重新生成",
      "重做",
    ]) {
      expect(MENU_RETRY_RE.test(label)).toBe(true);
    }
    expect(MENU_RETRY_RE.test("Copy response")).toBe(false);
    expect(MENU_RETRY_RE.test("分享")).toBe(false);
  });
});
