import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  extractConversationIdsFromPayload,
  resolveNetHookUrl,
  resolveNetHookWindow,
  decodeNetHookBodyText,
  isReplyStreamRequest,
  shouldInspectFetchBody,
} from "./netHook";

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

test("resolveNetHookUrl resolves relative Island UI batchexecute/StreamGenerate paths against gemini origin", () => {
  const base = "https://gemini.google.com/u/0/app/c_1234567890abcdef";
  const batch = resolveNetHookUrl("/_/BardChatUi/data/batchexecute?rpcids=hNvQHb", base);
  expect(batch).toBe("https://gemini.google.com/_/BardChatUi/data/batchexecute?rpcids=hNvQHb");
  expect(shouldInspectFetchBody(batch)).toBe(true);

  const stream = resolveNetHookUrl("/u/0/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate", base);
  expect(stream).toBe("https://gemini.google.com/u/0/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate");
  expect(shouldInspectFetchBody(stream, true)).toBe(true);

  const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "netHook.ts"), "utf8");
  expect(src).toContain("if ((e || requestId || captureModels) && p && typeof p.then === \"function\")");
  expect(src).toContain("const url = resolveNetHookUrl(String(input?.url ?? input));");
});

test("Neon Island GraphQL endpoints and conversation ID payloads are recognized by netHook", () => {
  expect(
    shouldInspectFetchBody(
      "https://gemini.google.com/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery",
    ),
  ).toBe(true);
  expect(
    shouldInspectFetchBody(
      "https://gemini.google.com/$rpc/gdm.geminiapp.hydrofoil.omakase.OmakaseGateway/ExecuteGraphqlHttp",
    ),
  ).toBe(true);
  expect(shouldInspectFetchBody("https://gemini.google.com/v1/executeGraphqlStream", true)).toBe(true);

  expect(
    extractConversationIdsFromPayload(
      JSON.stringify({
        variables: { conversationId: "557e078cb4736ca1" },
        oxygenTurn: { id: "oxygen_turn:032C92C1D85E5DBC:f7235ebfd94a22c4" },
        legacy: "c_bc946bac5d3f4239",
      }),
    ),
  ).toEqual(["bc946bac5d3f4239", "557e078cb4736ca1", "032c92c1d85e5dbc"]);
});

test("v0.2.247: filters Neon Island WebChannel executeGraphqlStream control packets, decodes req0___data__, and treats XHR abort/status 0 as error", () => {
  const wcUrl = "https://geminiweb-pa.clients6.google.com/v1/executeGraphqlStream?VER=8&%24httpHeaders=X";
  expect(isReplyStreamRequest(wcUrl, "POST", "headers=Authorization%3ASAPISIDHASH")).toBe(false);
  expect(isReplyStreamRequest(wcUrl, "POST", 'count=1&ofs=2&req0___data__={"sessionRequest":{"disconnect":{"reason":"USER_INITIATED_DISCONNECT"}}}')).toBe(false);
  expect(isReplyStreamRequest("https://geminiweb-pa.clients6.google.com/v1/executeGraphqlStream?gsessionid=abc", "GET", "")).toBe(false);
  expect(isReplyStreamRequest("https://gemini.google.com/v1/processSession", "POST", "f.req=1")).toBe(true);
  const body = 'count=1&ofs=1&req0___data__=%7B%22variablesJson%22%3A%22%7B%5C%22conversationId%5C%22%3A%5C%22c_d46c6d59cea42f36%5C%22%7D%22%7D';
  expect(extractConversationIdsFromPayload(decodeNetHookBodyText(body))).toEqual(["d46c6d59cea42f36"]);
  const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "netHook.ts"), "utf8");
  expect(src).toContain('if (reply) emit({ phase: "chunk"');
  expect(src).toContain("xhrFailed || !(this as any).status || (this as any).status >= 400");
});

test("v0.2.252: shouldInspectFetchBody never tees WebChannel executeGraphqlStream GET backchannels or control packets", () => {
  const wcBackchannel =
    "https://geminiweb-pa.clients6.google.com/v1/executeGraphqlStream?VER=8&RID=rpc&SID=abc123&CI=0&AID=42";
  expect(shouldInspectFetchBody(wcBackchannel, false, "GET")).toBe(false);
  expect(
    shouldInspectFetchBody(
      "https://geminiweb-pa.clients6.google.com/v1/executeGraphqlStream?VER=8&RID=1234",
      false,
      "POST",
      "headers=Authorization%3ASAPISIDHASH",
    ),
  ).toBe(false);
  expect(
    shouldInspectFetchBody(
      "https://geminiweb-pa.clients6.google.com/v1/executeGraphqlStream",
      false,
      "POST",
      'count=1&ofs=0&req0___data__={"graphqlSubscriptionChatTransportSubscription":{}}',
    ),
  ).toBe(false);
  // Real GraphQL query & reply streams continue to be inspected
  expect(
    shouldInspectFetchBody(
      "https://gemini.google.com/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery",
      false,
      "POST",
    ),
  ).toBe(true);
  expect(shouldInspectFetchBody("https://gemini.google.com/v1/executeGraphqlStream", true, "POST")).toBe(true);

  const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "netHook.ts"), "utf8");
  expect(src).toContain("reader.releaseLock()");
  expect(src).toContain("!REPLY.test(url)");
});
