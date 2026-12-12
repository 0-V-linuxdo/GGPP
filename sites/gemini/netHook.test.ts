import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveNetHookWindow, shouldInspectFetchBody } from "./netHook";

test("resolveNetHookWindow returns a global object without throwing in non-DOM test env", () => {
  const w = resolveNetHookWindow();
  expect(w).toBeTruthy();
  expect(typeof w === "object" || typeof w === "function").toBe(true);
});

test("shouldInspectFetchBody only inspects reply and model RPC streams", () => {
  expect(shouldInspectFetchBody("https://gemini.google.com/u/1/_/BardChatUi/data/batchexecute?rpcids=MaZiqc")).toBe(true);
  expect(shouldInspectFetchBody("https://gemini.google.com/u/1/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate", true)).toBe(true);
  expect(shouldInspectFetchBody("https://gemini.google.com/v1/processSession", true)).toBe(true);
  expect(shouldInspectFetchBody("https://signaler-pa.clients6.google.com/punctual/v1/chooseServer")).toBe(false);
  expect(shouldInspectFetchBody("https://waa-pa.clients6.google.com/$rpc/google.internal.waa.v1.Waa/Create")).toBe(false);
  expect(shouldInspectFetchBody("https://www.gstatic.com/_/mss/boq-bard-web/app.wasm")).toBe(false);
});

test("netHook preserves original fetch Promise synchronously and uses WeakMap for XHR metadata", () => {
  const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "netHook.ts"), "utf8");
  expect(src).not.toContain("w.fetch = toPageFn(w, async function");
  expect(src).toContain("return p;");
  expect(src).toContain("const xhrMeta = new WeakMap");
  expect(src).not.toContain(".__ggpp =");
});
