import { describe, expect, test } from "bun:test";
import {
  b64ToBytes,
  bytesToB64,
  concatUint8,
   encodeFieldLenDelim,
  encodeFieldVarint,
  NEON_MODEL_ID,
  parseWireFields,
  patchExt525Base64,
  patchProcessSessionUrl,
  patchProtobufMessage,
  patchStreamGraphqlWebChannelBody,
  patchWebChannelBody,
} from "./codec";
import { installNeonTaskHighHooks, neonTaskHighDef } from "./index";

const te = new TextEncoder();

function buildExt525(modelId: string | null, thinkingLevel?: number, extraField5?: number): string {
  const chunks: Uint8Array[] = [];
  if (modelId !== null) chunks.push(encodeFieldLenDelim(1, te.encode(modelId)));
  if (extraField5 !== undefined) chunks.push(encodeFieldVarint(5, extraField5));
  if (thinkingLevel !== undefined) chunks.push(encodeFieldVarint(16, thinkingLevel));
  return bytesToB64(concatUint8(chunks));
}

function buildProcessSessionEnvelope(opts: {
  prompt?: string;
  resumeToken?: string;
  featureMode?: number;
  thinkingLevel?: number;
}): Uint8Array {
  const inner: Uint8Array[] = [];
  if (opts.prompt !== undefined) inner.push(encodeFieldLenDelim(1, te.encode(opts.prompt)));
  if (opts.featureMode !== undefined) inner.push(encodeFieldVarint(50, opts.featureMode));
  if (opts.resumeToken !== undefined) inner.push(encodeFieldLenDelim(60, te.encode(opts.resumeToken)));
  if (opts.thinkingLevel !== undefined) inner.push(encodeFieldVarint(81, opts.thinkingLevel));

  // Wrap at path [1, 8, 5, 1]
  const lvl4 = encodeFieldLenDelim(1, concatUint8(inner));
  const lvl3 = encodeFieldLenDelim(5, lvl4);
  const lvl2 = encodeFieldLenDelim(8, lvl3);
  return encodeFieldLenDelim(1, lvl2);
}

function readInnerField81(envelope: Uint8Array): number | undefined {
  const f1 = parseWireFields(envelope).find((f) => f.fieldNo === 1)?.payload as Uint8Array;
  const f8 = parseWireFields(f1).find((f) => f.fieldNo === 8)?.payload as Uint8Array;
  const f5 = parseWireFields(f8).find((f) => f.fieldNo === 5)?.payload as Uint8Array;
  const inner = parseWireFields(f5).find((f) => f.fieldNo === 1)?.payload as Uint8Array;
  const f81 = parseWireFields(inner).find((f) => f.fieldNo === 81);
  return typeof f81?.payload === "number" ? f81.payload : undefined;
}

describe("neonTaskHigh Protobuf & WebChannel codec", () => {
  test("patchExt525Base64 upgrades Neon (or model-less ProcessSession) field 16 from Low (1) or missing to High (2), while skipping non-Neon models", () => {
    const neonLow = buildExt525(NEON_MODEL_ID, 1, 99);
    const patchedNeon = patchExt525Base64(neonLow);
    expect(patchedNeon.modified).toBe(true);
    const fields = parseWireFields(b64ToBytes(patchedNeon.b64));
    expect(fields.find((f) => f.fieldNo === 16)?.payload).toBe(2);
    expect(fields.find((f) => f.fieldNo === 5)?.payload).toBe(99);

    // Idempotent when already High (2)
    expect(patchExt525Base64(patchedNeon.b64).modified).toBe(false);

    // Appends field 16 = 2 when absent and no model ID overrides Neon
    const noLevel = buildExt525(null, undefined, 7);
    const patchedNoLevel = patchExt525Base64(noLevel);
    expect(patchedNoLevel.modified).toBe(true);
    expect(parseWireFields(b64ToBytes(patchedNoLevel.b64)).find((f) => f.fieldNo === 16)?.payload).toBe(2);

    // Non-Neon model ID (e.g. Carbon cf41b0e0dd7d53e5) MUST NOT be modified!
    const carbonLow = buildExt525("cf41b0e0dd7d53e5", 1);
    const resCarbon = patchExt525Base64(carbonLow);
    expect(resCarbon.modified).toBe(false);
    expect(resCarbon.b64).toBe(carbonLow);
  });

  test("patchProcessSessionUrl rewrites encoded x-goog-ext-525001261-bin inside $httpHeaders query param", () => {
    const origB64 = buildExt525(NEON_MODEL_ID, 1);
    const url = `https://gemini.google.com/v1/processSession?$httpHeaders=x-goog-ext-525001261-bin%3A${encodeURIComponent(origB64)}%0D%0AX-Goog-AuthUser%3A0&VER=8`;
    let count = 0;
    const nextUrl = patchProcessSessionUrl(url, 2, { onPatched: () => count++ });
    expect(count).toBe(1);
    expect(nextUrl).not.toBe(url);
    const m = nextUrl.match(/x-goog-ext-525001261-bin%3A((?:(?!%0D%0A|&).)+)/i)!;
    const decodedFields = parseWireFields(b64ToBytes(decodeURIComponent(m[1])));
    expect(decodedFields.find((f) => f.fieldNo === 16)?.payload).toBe(2);
  });

  test("patchProtobufMessage & patchWebChannelBody upgrade Task modes (40/41/58) to field 81 = 2 while skipping Chat mode and attach/resume subagent packets", () => {
    // 1. Task mode (feature_mode = 40, thinking = 1) -> upgraded to 2
    for (const fm of [40, 41, 58]) {
      const env = buildProcessSessionEnvelope({ prompt: "Solve task", featureMode: fm, thinkingLevel: 1 });
      const res = patchProtobufMessage(env);
      expect(res.modified).toBe(true);
      expect(readInnerField81(res.bytes)).toBe(2);
    }

    // 2. Task mode with missing field 81 -> appended field 81 = 2
    const envNo81 = buildProcessSessionEnvelope({ prompt: "Solve task", featureMode: 40 });
    const resNo81 = patchProtobufMessage(envNo81);
    expect(resNo81.modified).toBe(true);
    expect(readInnerField81(resNo81.bytes)).toBe(2);

    // 3. Chat mode (feature_mode = 1 or absent) -> NEVER modified!
    const chatEnv = buildProcessSessionEnvelope({ prompt: "Just chatting", featureMode: 1, thinkingLevel: 1 });
    expect(patchProtobufMessage(chatEnv).modified).toBe(false);
    const plainChatEnv = buildProcessSessionEnvelope({ prompt: "Plain chat", thinkingLevel: 1 });
    expect(patchProtobufMessage(plainChatEnv).modified).toBe(false);

    // 4. Attach / resume subagent continuation packet (field 60 present, no prompt field 1, no field 81) -> NEVER modified!
    const resumeEnv = buildProcessSessionEnvelope({ resumeToken: "subagent_resume_tok", featureMode: 40 });
    expect(patchProtobufMessage(resumeEnv).modified).toBe(false);

    // 5. WebChannel req0___data__= body wrapper
    const rawBody = `count=1&ofs=0&req0___data__=${encodeURIComponent(bytesToB64(buildProcessSessionEnvelope({ prompt: "Run", featureMode: 58, thinkingLevel: 1 })))}`;
    let bodyPatches = 0;
    const patchedBody = patchWebChannelBody(rawBody, 2, () => bodyPatches++);
    expect(bodyPatches).toBe(1);
    const extracted = decodeURIComponent(patchedBody.split("req0___data__=")[1]);
    expect(readInnerField81(b64ToBytes(extracted))).toBe(2);
  });

  test("patchStreamGraphqlWebChannelBody upgrades Neon Task JSON frames while ignoring Chat mode, non-Neon models, and watch/resume frames", () => {
    const makeBody = (frame: unknown) =>
      `count=1&ofs=0&req0___data__=${encodeURIComponent(JSON.stringify({ frame }))}`;

    // Neon (MODE_CATEGORY_ULTRA) + Task (FEATURE_MODE_REMY) -> upgraded from THINKING_LEVEL_STANDARD to THINKING_LEVEL_EXTENDED
    const neonTaskBody = makeBody({
      textInput: { text: "Architect this" },
      extensions: {
        "(gdm.geminiapp.hydrofoil.inchatpromo.in_chat_promo_run_delta_context)": {
          featureModes: ["FEATURE_MODE_REMY"],
        },
        "(gdm.geminiapp.hydrofoil.entitlements.requested_mode)": {
          modeCategory: "MODE_CATEGORY_ULTRA",
          thinkingLevel: "THINKING_LEVEL_STANDARD",
        },
      },
    });
    const patched = patchStreamGraphqlWebChannelBody(neonTaskBody, 2);
    expect(patched).not.toBe(neonTaskBody);
    const decodedFrame = JSON.parse(decodeURIComponent(patched.split("req0___data__=")[1])).frame;
    expect(decodedFrame.extensions["(gdm.geminiapp.hydrofoil.entitlements.requested_mode)"].thinkingLevel).toBe(
      "THINKING_LEVEL_EXTENDED",
    );

    // Chat mode (no FEATURE_MODE_REMY) -> untouched
    const neonChatBody = makeBody({
      textInput: { text: "Hi" },
      extensions: {
        "(gdm.geminiapp.hydrofoil.entitlements.requested_mode)": {
          modeCategory: "MODE_CATEGORY_ULTRA",
          thinkingLevel: "THINKING_LEVEL_STANDARD",
        },
      },
    });
    expect(patchStreamGraphqlWebChannelBody(neonChatBody, 2)).toBe(neonChatBody);

    // Non-Neon Pro model in Task mode -> untouched
    const proTaskBody = makeBody({
      textInput: { text: "Hi" },
      extensions: {
        "(gdm.geminiapp.hydrofoil.inchatpromo.in_chat_promo_run_delta_context)": {
          featureModes: ["FEATURE_MODE_REMY"],
        },
        "(gdm.geminiapp.hydrofoil.entitlements.requested_mode)": {
          modeCategory: "MODE_CATEGORY_PRO",
          thinkingLevel: "THINKING_LEVEL_STANDARD",
        },
      },
    });
    expect(patchStreamGraphqlWebChannelBody(proTaskBody, 2)).toBe(proTaskBody);

    // Watch / resume subagent frame (no textInput / userInput) -> untouched
    const watchBody = makeBody({
      watchTurn: { conversationId: "557e078cb4736ca1" },
      extensions: {
        "(gdm.geminiapp.hydrofoil.inchatpromo.in_chat_promo_run_delta_context)": {
          featureModes: ["FEATURE_MODE_REMY"],
        },
        "(gdm.geminiapp.hydrofoil.entitlements.requested_mode)": {
          modeCategory: "MODE_CATEGORY_ULTRA",
          thinkingLevel: "THINKING_LEVEL_STANDARD",
        },
      },
    });
    expect(patchStreamGraphqlWebChannelBody(watchBody, 2)).toBe(watchBody);
  });

  test("XHR and synchronous fetch transport hooks patch ProcessSession while enabled and pass through untouched when plugin stops", async () => {
    let lastXhrOpenUrl = "";
    const lastXhrHeaders: Record<string, string> = {};
    let lastXhrBody: any = null;
    let lastFetchArgs: any[] = [];

    class FakeXHR {
      open(_method: string, url: string) {
        lastXhrOpenUrl = url;
      }
      setRequestHeader(k: string, v: string) {
        lastXhrHeaders[k] = v;
      }
      send(body?: any) {
        lastXhrBody = body;
      }
    }

    const fakeWin: any = {
      XMLHttpRequest: FakeXHR,
      Headers,
      Request,
      URLSearchParams,
      fetch(...args: any[]) {
        lastFetchArgs = args;
        return Promise.resolve({ ok: true });
      },
    };

    const ctrl = installNeonTaskHighHooks(fakeWin);
    expect(neonTaskHighDef.startAt).toBe("Init");
    expect(neonTaskHighDef.enabledByDefault).toBe(true);

    ctrl.active = true;
    ctrl.targetLevel = 2;

    const origHeaderB64 = buildExt525(NEON_MODEL_ID, 1);
    const origEnvelopeB64 = bytesToB64(
      buildProcessSessionEnvelope({ prompt: "Deep task", featureMode: 40, thinkingLevel: 1 }),
    );
    const rawWebChannel = `count=1&req0___data__=${encodeURIComponent(origEnvelopeB64)}`;

    // XHR flow
    const xhr = new fakeWin.XMLHttpRequest();
    xhr.open(
      "POST",
      `https://gemini.google.com/v1/processSession?$httpHeaders=x-goog-ext-525001261-bin%3A${encodeURIComponent(origHeaderB64)}`,
    );
    xhr.setRequestHeader("x-goog-ext-525001261-bin", origHeaderB64);
    xhr.send(rawWebChannel);

    expect(lastXhrOpenUrl).not.toContain(encodeURIComponent(origHeaderB64));
    expect(parseWireFields(b64ToBytes(lastXhrHeaders["x-goog-ext-525001261-bin"])).find((f) => f.fieldNo === 16)?.payload).toBe(2);
    expect(readInnerField81(b64ToBytes(decodeURIComponent(String(lastXhrBody).split("req0___data__=")[1])))).toBe(2);

    // Fetch flow (returns original Promise synchronously)
    const p = fakeWin.fetch("https://gemini.google.com/v1/processSession", {
      method: "POST",
      headers: { "x-goog-ext-525001261-bin": origHeaderB64 },
      body: rawWebChannel,
    });
    expect(typeof p.then).toBe("function");
    await p;
    const patchedFetchHdr = (lastFetchArgs[1].headers as Headers).get("x-goog-ext-525001261-bin")!;
    expect(parseWireFields(b64ToBytes(patchedFetchHdr)).find((f) => f.fieldNo === 16)?.payload).toBe(2);
    expect(
      readInnerField81(b64ToBytes(decodeURIComponent(String(lastFetchArgs[1].body).split("req0___data__=")[1]))),
    ).toBe(2);

    // When disabled (plugin stop / toggled off), passes through 100% untouched!
    ctrl.active = false;
    fakeWin.fetch("https://gemini.google.com/v1/processSession", {
      method: "POST",
      headers: { "x-goog-ext-525001261-bin": origHeaderB64 },
      body: rawWebChannel,
    });
    expect(lastFetchArgs[1].body).toBe(rawWebChannel);
  });
});
