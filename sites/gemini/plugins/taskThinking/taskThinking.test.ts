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
  reencodePatchedBody,
  resolveEffectiveThinkingLevel,
  isEligibleTaskModelDescriptor,
} from "./codec";
import {
  installNeonTaskHighHooks,
  installTaskThinkingHooks,
  neonTaskHighDef,
  taskThinkingDef,
} from "./index";
import {
  getRelayThinkingPatchEpoch,
  RELAY_AVAILABLE_MODELS_RESOLVER_ID,
  RELAY_MODE_POLICY_ID,
  syncRelayTaskThinkingSubmenu,
} from "./taskThinkingSubmenu";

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

  test("patchStreamGraphqlWebChannelBody upgrades Neon Task JSON frames (executeGraphqlStream, executeSubscription, & legacy StreamGraphqlConversation) while ignoring Chat mode, Carbon/Helium/Auto, and reconnect/resume frames", () => {
    const makeLegacyBody = (frame: unknown) =>
      `count=1&ofs=0&req0___data__=${encodeURIComponent(JSON.stringify({ frame }))}`;

    // 1. Legacy StreamGraphqlConversation: Neon (MODE_CATEGORY_PRO) + Task (FEATURE_MODE_REMY) -> upgraded
    const neonTaskLegacy = makeLegacyBody({
      textInput: { text: "Architect this" },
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
    const patchedLegacy = patchStreamGraphqlWebChannelBody(neonTaskLegacy, 2);
    expect(patchedLegacy).not.toBe(neonTaskLegacy);
    const decodedFrame = JSON.parse(decodeURIComponent(patchedLegacy.split("req0___data__=")[1])).frame;
    expect(decodedFrame.extensions["(gdm.geminiapp.hydrofoil.entitlements.requested_mode)"].thinkingLevel).toBe(
      "THINKING_LEVEL_EXTENDED",
    );

    // 2. Live Neon Island /v1/executeGraphqlStream batched Frame A (initialRequest.requestTemplate) + Frame B (start.variablesJson)
    const frameA = {
      sessionRequest: {
        initialRequest: {
          clientSessionTimeUsec: "0",
          sessionStart: {
            bard: {
              interactionMode: "BARD_INTERACTION_MODE_CLASSIC",
              requestTemplate: {
                userSelectedFeatureMode: "FEATURE_MODE_REMY",
                requestedModeId: "",
                requestedModeCategory: "MODE_CATEGORY_PRO",
                requestedThinkingLevel: "THINKING_LEVEL_STANDARD",
              },
            },
          },
        },
      },
    };
    const frameB = {
      start: {
        subscriptionId: "1",
        persistedQueryId: "pq_123",
        operationName: "StreamGenerate",
        variablesJson: JSON.stringify({
          input: {
            clientTurnId: "turn_1",
            request: {
              userSelectedFeatureMode: "FEATURE_MODE_REMY",
              requestedModeId: "",
              requestedModeCategory: "MODE_CATEGORY_PRO",
              requestedThinkingLevel: "THINKING_LEVEL_STANDARD",
              query: { text: "Audit and fix concurrently" },
            },
          },
        }),
      },
    };
    const bidiBody = `count=2&ofs=0&req0___data__=${encodeURIComponent(JSON.stringify(frameA))}&req1___data__=${encodeURIComponent(JSON.stringify(frameB))}`;
    let patchHits = 0;
    const patchedBidi = patchStreamGraphqlWebChannelBody(bidiBody, 2, () => patchHits++);
    expect(patchHits).toBe(2);
    const outA = JSON.parse(decodeURIComponent(patchedBidi.match(/req0___data__=([^&]+)/)![1]));
    const outB = JSON.parse(decodeURIComponent(patchedBidi.match(/req1___data__=([^&]+)/)![1]));
    expect(outA.sessionRequest.initialRequest.sessionStart.bard.requestTemplate.requestedThinkingLevel).toBe(
      "THINKING_LEVEL_EXTENDED",
    );
    expect(JSON.parse(outB.start.variablesJson).input.request.requestedThinkingLevel).toBe("THINKING_LEVEL_EXTENDED");

    // 3. HTTP POST JSON executeSubscription fallback
    const httpSubBody = JSON.stringify({
      querySignature: "sig_1",
      variables: {
        input: {
          request: {
            userSelectedFeatureMode: "FEATURE_MODE_REMY",
            requestedModeId: NEON_MODEL_ID,
            requestedThinkingLevel: "THINKING_LEVEL_STANDARD",
            query: { text: "Plan architecture" },
          },
        },
      },
    });
    const patchedHttpSub = patchStreamGraphqlWebChannelBody(httpSubBody, 2);
    expect(JSON.parse(patchedHttpSub).variables.input.request.requestedThinkingLevel).toBe("THINKING_LEVEL_EXTENDED");

    // 4. Chat mode on Neon (FEATURE_MODE_UNSPECIFIED or missing) -> NEVER modified!
    const neonChatBidi = `count=1&ofs=0&req0___data__=${encodeURIComponent(
      JSON.stringify({
        start: {
          subscriptionId: "1",
          variablesJson: JSON.stringify({
            input: {
              request: {
                userSelectedFeatureMode: "FEATURE_MODE_UNSPECIFIED",
                requestedModeCategory: "MODE_CATEGORY_PRO",
                requestedThinkingLevel: "THINKING_LEVEL_STANDARD",
                query: { text: "Hello" },
              },
            },
          }),
        },
      }),
    )}`;
    expect(patchStreamGraphqlWebChannelBody(neonChatBidi, 2)).toBe(neonChatBidi);

    // 5. Carbon (MODE_CATEGORY_ULTRA), Helium (MODE_CATEGORY_FAST), and Auto (cf41b0e0dd7d53e5 / MODE_CATEGORY_FLASH_LITE) in Task mode -> NEVER modified!
    for (const nonNeon of [
      { requestedModeId: "", requestedModeCategory: "MODE_CATEGORY_ULTRA" },
      { requestedModeId: "", requestedModeCategory: "MODE_CATEGORY_FAST" },
      { requestedModeId: "cf41b0e0dd7d53e5", requestedModeCategory: "MODE_CATEGORY_FLASH_LITE" },
    ]) {
      const nonNeonBody = JSON.stringify({
        variables: {
          input: {
            request: {
              ...nonNeon,
              userSelectedFeatureMode: "FEATURE_MODE_REMY",
              requestedThinkingLevel: "THINKING_LEVEL_STANDARD",
              query: { text: "Hi" },
            },
          },
        },
      });
      expect(patchStreamGraphqlWebChannelBody(nonNeonBody, 2)).toBe(nonNeonBody);
    }

    // 6. Reconnect / resume / mutatingOp continuation frames -> NEVER modified!
    for (const contExtra of [
      { reconnectType: "RECONNECT_TO_EXISTING_TURN" },
      { conversationContinuationIdentifiers: { resumeTurn: true } },
      { mutatingOpResponse: { id: "op_1" } },
    ]) {
      const reconnectBody = JSON.stringify({
        variables: {
          input: {
            request: {
              userSelectedFeatureMode: "FEATURE_MODE_REMY",
              requestedModeCategory: "MODE_CATEGORY_PRO",
              requestedThinkingLevel: "THINKING_LEVEL_STANDARD",
              query: { text: "Resume" },
              ...contExtra,
            },
          },
        },
      });
      expect(patchStreamGraphqlWebChannelBody(reconnectBody, 2)).toBe(reconnectBody);
    }
  });

  test("Neon Island __bbxboq-bard-web bridges and /v1/executeGraphqlStream transport upgrade Task Neon without touching Chat Neon headers", async () => {
    // Build realistic Neon Island x-goog-ext-525001261-bin (field 1 = 1 varint, field 15 = 3 MODE_CATEGORY_PRO, field 16 = 1 STANDARD)
    const neonIslandExt525 = bytesToB64(
      concatUint8([encodeFieldVarint(1, 1), encodeFieldVarint(15, 3), encodeFieldVarint(16, 1)]),
    );
    const carbonIslandExt525 = bytesToB64(
      concatUint8([encodeFieldVarint(1, 1), encodeFieldVarint(15, 8), encodeFieldVarint(16, 1)]),
    );
    expect(patchExt525Base64(neonIslandExt525, 2, { requireExplicitNeonModel: true }).modified).toBe(true);
    expect(patchExt525Base64(carbonIslandExt525, 2).modified).toBe(false);

    let capturedBidiArg: any = null;
    const sentWcMessages: Array<{ sid: string; msg: string }> = [];
    let lastFetchInit: any = null;

    const fakeWin: any = {
      Object,
      Headers,
      Request,
      URLSearchParams,
      ["__bbxboq-bard-web"]: {
        googleApiBridge: {
          getBardBidiSessionMetadata(opts: any) {
            capturedBidiArg = opts;
            return Promise.resolve({ headers: { "x-goog-ext-525001261-bin": neonIslandExt525 } });
          },
        },
        webChannelBridge: {
          openSession(_cfg: any) {
            return Promise.resolve("sess_42");
          },
          sendMessage(sid: string, msg: string) {
            sentWcMessages.push({ sid, msg });
            return Promise.resolve();
          },
        },
      },
      fetch(_url: string, init?: any) {
        lastFetchInit = init;
        return Promise.resolve({ ok: true });
      },
    };

    const ctrl = installNeonTaskHighHooks(fakeWin);
    ctrl.active = true;
    ctrl.targetLevel = 2;

    const bbx = fakeWin["__bbxboq-bard-web"];
    // Primary Task Neon call to getBardBidiSessionMetadata -> upgraded to THINKING_LEVEL_EXTENDED without mutating caller's seed object
    const callerSeed = {
      modeId: "",
      modeCategory: "MODE_CATEGORY_PRO",
      thinkingLevel: "THINKING_LEVEL_STANDARD",
      userSelectedFeatureMode: "FEATURE_MODE_REMY",
    };
    await bbx.googleApiBridge.getBardBidiSessionMetadata(callerSeed);
    expect(callerSeed.thinkingLevel).toBe("THINKING_LEVEL_STANDARD");
    expect(capturedBidiArg.thinkingLevel).toBe("THINKING_LEVEL_EXTENDED");

    // Chat Neon call to getBardBidiSessionMetadata -> untouched!
    await bbx.googleApiBridge.getBardBidiSessionMetadata({
      modeId: "",
      modeCategory: "MODE_CATEGORY_PRO",
      thinkingLevel: "THINKING_LEVEL_STANDARD",
      userSelectedFeatureMode: "FEATURE_MODE_UNSPECIFIED",
    });
    expect(capturedBidiArg.thinkingLevel).toBe("THINKING_LEVEL_STANDARD");

    // WebChannel openSession + sendMessage on /v1/executeGraphqlStream
    const sid = await bbx.webChannelBridge.openSession({ path: "/v1/executeGraphqlStream" });
    await bbx.webChannelBridge.sendMessage(
      sid,
      JSON.stringify({
        start: {
          subscriptionId: "1",
          variablesJson: JSON.stringify({
            input: {
              request: {
                userSelectedFeatureMode: "FEATURE_MODE_REMY",
                requestedModeCategory: "MODE_CATEGORY_PRO",
                requestedThinkingLevel: "THINKING_LEVEL_STANDARD",
                query: { text: "Solve" },
              },
            },
          }),
        },
      }),
    );
    expect(
      JSON.parse(JSON.parse(sentWcMessages[0].msg).start.variablesJson).input.request.requestedThinkingLevel,
    ).toBe("THINKING_LEVEL_EXTENDED");

    // Shared /v1/executeGraphqlStream fetch in Chat mode MUST NOT touch x-goog-ext-525001261-bin header!
    const chatFetchBody = JSON.stringify({
      variables: {
        input: {
          request: {
            userSelectedFeatureMode: "FEATURE_MODE_UNSPECIFIED",
            requestedModeCategory: "MODE_CATEGORY_PRO",
            requestedThinkingLevel: "THINKING_LEVEL_STANDARD",
            query: { text: "Chat only" },
          },
        },
      },
    });
    await fakeWin.fetch("https://gemini.google.com/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeSubscription", {
      method: "POST",
      headers: { "x-goog-ext-525001261-bin": neonIslandExt525 },
      body: chatFetchBody,
    });
    expect(lastFetchInit.headers["x-goog-ext-525001261-bin"]).toBe(neonIslandExt525);

    // Shared executeSubscription fetch in Task mode upgrades BOTH body (even Uint8Array) AND x-goog-ext-525001261-bin header!
    const taskFetchBodyBytes = te.encode(
      JSON.stringify({
        variables: {
          input: {
            request: {
              userSelectedFeatureMode: "FEATURE_MODE_REMY",
              requestedModeCategory: "MODE_CATEGORY_PRO",
              requestedThinkingLevel: "THINKING_LEVEL_STANDARD",
              query: { text: "Task turn" },
            },
          },
        },
      }),
    );
    await fakeWin.fetch("https://gemini.google.com/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeSubscription", {
      method: "POST",
      headers: { "x-goog-ext-525001261-bin": neonIslandExt525 },
      body: taskFetchBodyBytes,
    });
    const patchedFetchHdr = (lastFetchInit.headers as Headers).get("x-goog-ext-525001261-bin")!;
    expect(parseWireFields(b64ToBytes(patchedFetchHdr)).find((f) => f.fieldNo === 16)?.payload).toBe(2);
    expect(lastFetchInit.body).toBeInstanceOf(Uint8Array);
    expect(
      JSON.parse(new TextDecoder().decode(lastFetchInit.body)).variables.input.request.requestedThinkingLevel,
    ).toBe("THINKING_LEVEL_EXTENDED");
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

  test("syncRelayTaskThinkingSubmenu unlocks Task-mode Thinking level submenu (copying CHAT options or synthesizing Low/Medium/High with routingVariantId), invalidates $r:availableModels, and rolls back cleanly", () => {
    const records = new Map<string, any>([
      [
        RELAY_MODE_POLICY_ID,
        {
          __id: RELAY_MODE_POLICY_ID,
          __typename: "assistant_lamda_ClientGeminiModePolicy",
          configs: {
            __refs: [
              "cfg:chat:neon",
              "cfg:remy:neon",
              "cfg:remy:carbon",
              "cfg:remy:helium",
              "cfg:remy:locked_pro",
            ],
          },
        },
      ],
      [
        "cfg:chat:neon",
        {
          __id: "cfg:chat:neon",
          __typename: "assistant_lamda_ClientGeminiModePolicy_Configs",
          hosts: ["MODE_PICKER_HOST_CHAT"],
          implicitThinkingLevel: null,
          modeConfig: { __ref: "mc:chat:neon" },
          thinkingLevelConfigs: { __refs: ["tl:chat:neon:low", "tl:chat:neon:med", "tl:chat:neon:high"] },
        },
      ],
      [
        "mc:chat:neon",
        {
          __id: "mc:chat:neon",
          modeCategory: "MODE_CATEGORY_PRO",
          modeVariantId: null,
          id: "",
          title: "Neon",
          isDisabled: false,
          thinkingLevelMenuDisplayStyle: "THINKING_LEVEL_MENU_DISPLAY_STYLE_EXPANDABLE",
          thinkingLevelMenuHeaderTitle: "思考程度",
          upsellConfig: null,
        },
      ],
      [
        "tl:chat:neon:low",
        {
          __id: "tl:chat:neon:low",
          __typename: "assistant_lamda_ClientThinkingLevelConfig",
          thinkingLevel: "THINKING_LEVEL_STANDARD",
          title: "低",
          description: "快速回覆",
          isDisabled: false,
          pickerButtonPrimaryText: "Gemini",
          pickerButtonSecondaryText: "Neon",
          desktopWebPickerButtonPrimaryText: "Neon",
          desktopWebPickerButtonSecondaryText: "低",
          disabledFeatureGates: [],
          routingVariantId: null,
        },
      ],
      [
        "tl:chat:neon:med",
        {
          __id: "tl:chat:neon:med",
          __typename: "assistant_lamda_ClientThinkingLevelConfig",
          thinkingLevel: "THINKING_LEVEL_MEDIUM",
          title: "中",
          description: "均衡思考",
          isDisabled: false,
          pickerButtonPrimaryText: "Gemini",
          pickerButtonSecondaryText: "Neon",
          desktopWebPickerButtonPrimaryText: "Neon",
          desktopWebPickerButtonSecondaryText: "中",
          disabledFeatureGates: [],
          routingVariantId: null,
        },
      ],
      [
        "tl:chat:neon:high",
        {
          __id: "tl:chat:neon:high",
          __typename: "assistant_lamda_ClientThinkingLevelConfig",
          thinkingLevel: "THINKING_LEVEL_EXTENDED",
          title: "高",
          description: "深度推理",
          isDisabled: false,
          pickerButtonPrimaryText: "Gemini",
          pickerButtonSecondaryText: "Neon",
          desktopWebPickerButtonPrimaryText: "Neon",
          desktopWebPickerButtonSecondaryText: "高",
          disabledFeatureGates: ["CAN_USE_TEMP_CHAT"],
          routingVariantId: null,
        },
      ],
      [
        "cfg:remy:neon",
        {
          __id: "cfg:remy:neon",
          __typename: "assistant_lamda_ClientGeminiModePolicy_Configs",
          hosts: ["MODE_PICKER_HOST_REMY"],
          implicitThinkingLevel: "THINKING_LEVEL_STANDARD",
          modeConfig: { __ref: "mc:remy:neon" },
          thinkingLevelConfigs: { __refs: ["tl:remy:neon:0"] },
        },
      ],
      [
        "mc:remy:neon",
        {
          __id: "mc:remy:neon",
          modeCategory: "MODE_CATEGORY_PRO",
          modeVariantId: null,
          id: "",
          title: "Neon",
          isDisabled: false,
          thinkingLevelMenuDisplayStyle: "THINKING_LEVEL_MENU_DISPLAY_STYLE_FLAT",
          thinkingLevelMenuHeaderTitle: null,
          upsellConfig: null,
        },
      ],
      [
        "tl:remy:neon:0",
        {
          __id: "tl:remy:neon:0",
          __typename: "assistant_lamda_ClientThinkingLevelConfig",
          thinkingLevel: "THINKING_LEVEL_STANDARD",
          title: "低",
          description: "快速回覆",
          isDisabled: false,
          pickerButtonPrimaryText: "Gemini",
          pickerButtonSecondaryText: "Neon",
          desktopWebPickerButtonPrimaryText: "Neon",
          desktopWebPickerButtonSecondaryText: null,
          disabledFeatureGates: [],
          routingVariantId: null,
        },
      ],
      [
        "cfg:remy:carbon",
        {
          __id: "cfg:remy:carbon",
          __typename: "assistant_lamda_ClientGeminiModePolicy_Configs",
          hosts: ["MODE_PICKER_HOST_REMY"],
          implicitThinkingLevel: "THINKING_LEVEL_STANDARD",
          modeConfig: { __ref: "mc:remy:carbon" },
          thinkingLevelConfigs: { __refs: ["tl:remy:carbon:0"] },
        },
      ],
      [
        "mc:remy:carbon",
        {
          __id: "mc:remy:carbon",
          modeCategory: "MODE_CATEGORY_ULTRA",
          modeVariantId: null,
          id: "95a4c0abcba24364",
          title: "Carbon",
          isDisabled: false,
          thinkingLevelMenuDisplayStyle: "THINKING_LEVEL_MENU_DISPLAY_STYLE_FLAT",
          thinkingLevelMenuHeaderTitle: null,
          upsellConfig: null,
        },
      ],
      [
        "tl:remy:carbon:0",
        {
          __id: "tl:remy:carbon:0",
          __typename: "assistant_lamda_ClientThinkingLevelConfig",
          thinkingLevel: "THINKING_LEVEL_STANDARD",
          title: "Low",
          description: "Standard",
          isDisabled: false,
          pickerButtonPrimaryText: "Gemini",
          pickerButtonSecondaryText: "Carbon",
          desktopWebPickerButtonPrimaryText: "Carbon",
          desktopWebPickerButtonSecondaryText: null,
          disabledFeatureGates: [],
          routingVariantId: null,
        },
      ],
      [
        "cfg:remy:helium",
        {
          __id: "cfg:remy:helium",
          __typename: "assistant_lamda_ClientGeminiModePolicy_Configs",
          hosts: ["MODE_PICKER_HOST_REMY"],
          implicitThinkingLevel: "THINKING_LEVEL_STANDARD",
          modeConfig: { __ref: "mc:remy:helium" },
          thinkingLevelConfigs: { __refs: ["tl:remy:helium:0"] },
        },
      ],
      [
        "mc:remy:helium",
        {
          __id: "mc:remy:helium",
          modeCategory: "MODE_CATEGORY_FAST",
          modeVariantId: null,
          id: "",
          title: "氦",
          isDisabled: false,
          thinkingLevelMenuDisplayStyle: "THINKING_LEVEL_MENU_DISPLAY_STYLE_FLAT",
          thinkingLevelMenuHeaderTitle: null,
          upsellConfig: null,
        },
      ],
      [
        "tl:remy:helium:0",
        {
          __id: "tl:remy:helium:0",
          __typename: "assistant_lamda_ClientThinkingLevelConfig",
          thinkingLevel: "THINKING_LEVEL_STANDARD",
          title: "標準",
          description: "日常協助",
          isDisabled: false,
          pickerButtonPrimaryText: "Gemini",
          pickerButtonSecondaryText: "氦",
          desktopWebPickerButtonPrimaryText: "氦",
          desktopWebPickerButtonSecondaryText: null,
          disabledFeatureGates: [],
          routingVariantId: null,
        },
      ],
      [
        "cfg:remy:locked_pro",
        {
          __id: "cfg:remy:locked_pro",
          __typename: "assistant_lamda_ClientGeminiModePolicy_Configs",
          hosts: ["MODE_PICKER_HOST_REMY"],
          implicitThinkingLevel: "THINKING_LEVEL_STANDARD",
          modeConfig: { __ref: "mc:remy:locked_pro" },
          thinkingLevelConfigs: { __refs: [] },
        },
      ],
      [
        "mc:remy:locked_pro",
        {
          __id: "mc:remy:locked_pro",
          modeCategory: "MODE_CATEGORY_PRO",
          modeVariantId: "locked",
          id: "",
          title: "Locked Pro",
          isDisabled: false,
          thinkingLevelMenuDisplayStyle: "THINKING_LEVEL_MENU_DISPLAY_STYLE_FLAT",
          thinkingLevelMenuHeaderTitle: null,
          upsellConfig: { __ref: "upsell:1" },
        },
      ],
      ["upsell:1", { __id: "upsell:1", _isPresent: true }],
      [
        RELAY_AVAILABLE_MODELS_RESOLVER_ID,
        {
          __id: RELAY_AVAILABLE_MODELS_RESOLVER_ID,
          __typename: "__RELAY_RESOLVER__",
          __resolverValueMayBeInvalid: false,
        },
      ],
    ]);

    const source = {
      get: (id: string) => records.get(id),
      getRecordIDs: () => Array.from(records.keys()),
    };
    const makeProxy = (id: string) => ({
      getDataID: () => id,
      getValue: (k: string) => records.get(id)?.[k],
      setValue: (v: any, k: string) => {
        const r = records.get(id);
        if (r) r[k] = v;
      },
      copyFieldsFrom: (other: any) => {
        const srcRec = records.get(other.getDataID());
        const dstRec = records.get(id);
        if (srcRec && dstRec) {
          for (const [k, v] of Object.entries(srcRec)) {
            if (k !== "__id" && k !== "__typename") dstRec[k] = v;
          }
        }
      },
      setLinkedRecords: (arr: any[], k: string) => {
        const r = records.get(id);
        if (r) r[k] = { __refs: arr.map((p) => p.getDataID()) };
      },
    });
    let commitCalls = 0;
    const fakeEnv = {
      getStore: () => ({ getSource: () => source }),
      commitUpdate: (fn: any) => {
        commitCalls += 1;
        fn({
          get: (id: string) => (records.has(id) ? makeProxy(id) : null),
          create: (id: string, typeName: string) => {
            records.set(id, { __id: id, __typename: typeName });
            return makeProxy(id);
          },
          delete: (id: string) => {
            records.delete(id);
          },
        });
      },
    };

    const res = syncRelayTaskThinkingSubmenu(fakeEnv, {
      enabled: true,
      defaultTargetLevel: 2,
      includeCarbon: true,
      windowObj: { document: { documentElement: { lang: "zh-TW" } } },
    });
    expect(res).toEqual({ patchedConfigs: 3, active: true });
    expect(commitCalls).toBe(1);
    expect(getRelayThinkingPatchEpoch(source)).toBe(1);
    expect(records.get(RELAY_AVAILABLE_MODELS_RESOLVER_ID).__resolverValueMayBeInvalid).toBe(true);

    // Neon REMY copied CHAT options & upgraded implicitThinkingLevel to EXTENDED
    expect(records.get("mc:remy:neon").thinkingLevelMenuDisplayStyle).toBe("THINKING_LEVEL_MENU_DISPLAY_STYLE_EXPANDABLE");
    expect(records.get("mc:remy:neon").thinkingLevelMenuHeaderTitle).toBe("思考程度");
    expect(records.get("cfg:remy:neon").implicitThinkingLevel).toBe("THINKING_LEVEL_EXTENDED");
    expect(records.get("cfg:remy:neon").thinkingLevelConfigs.__refs).toHaveLength(3);

    // Carbon REMY synthesized 3 localized options with routingVariantId: null & upgraded implicitThinkingLevel to EXTENDED
    expect(records.get("mc:remy:carbon").thinkingLevelMenuDisplayStyle).toBe("THINKING_LEVEL_MENU_DISPLAY_STYLE_EXPANDABLE");
    expect(records.get("cfg:remy:carbon").implicitThinkingLevel).toBe("THINKING_LEVEL_EXTENDED");
    const carbonHigh = records.get("cfg:remy:carbon:thinkingLevelConfigs:ggpp_high");
    expect(carbonHigh.thinkingLevel).toBe("THINKING_LEVEL_EXTENDED");
    expect(carbonHigh.desktopWebPickerButtonPrimaryText).toBe("Carbon");
    expect(carbonHigh.desktopWebPickerButtonSecondaryText).toBe("高");
    expect(carbonHigh.routingVariantId).toBeNull();

    // Helium REMY unlocked submenu while preserving FAST native implicitThinkingLevel (STANDARD)
    expect(records.get("mc:remy:helium").thinkingLevelMenuDisplayStyle).toBe("THINKING_LEVEL_MENU_DISPLAY_STYLE_EXPANDABLE");
    expect(records.get("cfg:remy:helium").implicitThinkingLevel).toBe("THINKING_LEVEL_STANDARD");
    expect(records.get("cfg:remy:helium").thinkingLevelConfigs.__refs).toHaveLength(3);

    // Locked upsell config was untouched
    expect(records.get("mc:remy:locked_pro").thinkingLevelMenuDisplayStyle).toBe("THINKING_LEVEL_MENU_DISPLAY_STYLE_FLAT");

    // Idempotent second sync makes zero extra commitUpdate calls
    syncRelayTaskThinkingSubmenu(fakeEnv, {
      enabled: true,
      defaultTargetLevel: 2,
      includeCarbon: true,
      windowObj: { document: { documentElement: { lang: "zh-TW" } } },
    });
    expect(commitCalls).toBe(1);

    // Disabling rolls back every mutated field & deletes synthesized records
    const offRes = syncRelayTaskThinkingSubmenu(fakeEnv, {
      enabled: false,
      defaultTargetLevel: 2,
      includeCarbon: true,
    });
    expect(offRes).toEqual({ patchedConfigs: 0, active: false });
    expect(records.get("mc:remy:neon").thinkingLevelMenuDisplayStyle).toBe("THINKING_LEVEL_MENU_DISPLAY_STYLE_FLAT");
    expect(records.get("mc:remy:neon").thinkingLevelMenuHeaderTitle).toBeNull();
    expect(records.get("cfg:remy:neon").implicitThinkingLevel).toBe("THINKING_LEVEL_STANDARD");
    expect(records.get("cfg:remy:neon").thinkingLevelConfigs.__refs).toEqual(["tl:remy:neon:0"]);
    expect(records.has("cfg:remy:carbon:thinkingLevelConfigs:ggpp_high")).toBe(false);
  });

  test("submenu coexistence & Carbon eligibility: respects manual Low/Medium/High choices when Relay submenu is active and supports Carbon MODE_CATEGORY_ULTRA with opaque hex modeId", () => {
    // Manual Low (1) is respected when overrideMode="submenu" and relaySubmenuActive=true!
    expect(
      resolveEffectiveThinkingLevel("THINKING_LEVEL_STANDARD", 2, {
        overrideMode: "submenu",
        relaySubmenuActive: true,
      }),
    ).toBeNull();
    // Missing / unspecified thinking level still fills default targetLevel (2)
    expect(
      resolveEffectiveThinkingLevel(undefined, 2, {
        overrideMode: "submenu",
        relaySubmenuActive: true,
      }),
    ).toBe(2);
    // Pre-Relay fallback upgrades Standard (1) -> 2 while preserving manual Medium (4)
    expect(
      resolveEffectiveThinkingLevel("THINKING_LEVEL_MEDIUM", 2, {
        overrideMode: "submenu",
        relaySubmenuActive: false,
      }),
    ).toBeNull();
    expect(
      resolveEffectiveThinkingLevel("THINKING_LEVEL_STANDARD", 2, {
        overrideMode: "submenu",
        relaySubmenuActive: false,
      }),
    ).toBe(2);

    // Carbon with opaque 16-hex requestedModeId + MODE_CATEGORY_ULTRA matches when includeCarbon=true
    expect(
      isEligibleTaskModelDescriptor(
        { requestedModeId: "95a4c0abcba24364", requestedModeCategory: "MODE_CATEGORY_ULTRA" },
        { includeCarbon: true },
      ),
    ).toBe(true);
    // Auto cf41b0e0dd7d53e5 is always rejected
    expect(
      isEligibleTaskModelDescriptor(
        { requestedModeId: "cf41b0e0dd7d53e5", requestedModeCategory: "MODE_CATEGORY_FLASH_LITE" },
        { includeCarbon: true },
      ),
    ).toBe(false);
  });

  test("taskThinkingSubmenu deduplicates primary picker button text and BetterMentions / Menus ignore model picker & thinking submenus when @ is in editor", async () => {
    const { isMentionPopup } = await import("../betterMentions/dom");
    const { isExcludedMenuPanel } = await import("../menus/overlayMenu");

    // 1. Even if a REMY config's primary text already carried 'Carbon High', synthesized submenu options strip it to 'Carbon'
    const recs = new Map<string, any>([
      [RELAY_MODE_POLICY_ID, { __id: RELAY_MODE_POLICY_ID, configs: { __refs: ["cfg:c"] } }],
      [
        "cfg:c",
        {
          __id: "cfg:c",
          hosts: ["MODE_PICKER_HOST_REMY"],
          implicitThinkingLevel: "THINKING_LEVEL_STANDARD",
          modeConfig: { __ref: "mc:c" },
          thinkingLevelConfigs: { __refs: ["tl:c:0"] },
        },
      ],
      [
        "mc:c",
        {
          __id: "mc:c",
          modeCategory: "MODE_CATEGORY_ULTRA",
          title: "Carbon High",
          isDisabled: false,
          thinkingLevelMenuDisplayStyle: "THINKING_LEVEL_MENU_DISPLAY_STYLE_FLAT",
          upsellConfig: null,
        },
      ],
      [
        "tl:c:0",
        {
          __id: "tl:c:0",
          thinkingLevel: "THINKING_LEVEL_STANDARD",
          title: "Low",
          isDisabled: false,
          desktopWebPickerButtonPrimaryText: "Carbon High",
          disabledFeatureGates: [],
          routingVariantId: null,
        },
      ],
    ]);
    const mkP = (id: string) => ({
      getDataID: () => id,
      getValue: (k: string) => recs.get(id)?.[k],
      setValue: (v: any, k: string) => {
        if (recs.get(id)) recs.get(id)[k] = v;
      },
      copyFieldsFrom: () => {},
      setLinkedRecords: (arr: any[], k: string) => {
        if (recs.get(id)) recs.get(id)[k] = { __refs: arr.map((x) => x.getDataID()) };
      },
    });
    const env = {
      getStore: () => ({ getSource: () => ({ get: (id: string) => recs.get(id) }) }),
      commitUpdate: (fn: any) =>
        fn({
          get: (id: string) => (recs.has(id) ? mkP(id) : null),
          create: (id: string, t: string) => {
            recs.set(id, { __id: id, __typename: t });
            return mkP(id);
          },
          delete: (id: string) => recs.delete(id),
        }),
    };
    syncRelayTaskThinkingSubmenu(env, { enabled: true, defaultTargetLevel: 2, includeCarbon: true });
    expect(recs.get("cfg:c:thinkingLevelConfigs:ggpp_high").desktopWebPickerButtonPrimaryText).toBe("Carbon");
    expect(recs.get("cfg:c:thinkingLevelConfigs:ggpp_high").desktopWebPickerButtonSecondaryText).toBe("High");

    // 2. Model picker with restored [role='menuitem'][aria-haspopup='menu'] + [role='menuitemradio'] is NEVER classified as @ mention popup when editorHasAt=true
    const modelPickerMenu: any = {
      tagName: "DIV",
      className: "",
      textContent: "Carbon\nThinking level\nHigh",
      getAttribute: () => null,
      closest: () => null,
      querySelector: (sel: string) => (sel.includes("menuitemradio") ? {} : null),
      querySelectorAll: () => [{}],
    };
    expect(isMentionPopup(modelPickerMenu, true)).toBe(false);

    const thinkingSubmenuPanel: any = {
      tagName: "DIV",
      classList: { contains: () => false },
      textContent: "Low\nMedium\nHigh",
      getAttribute: (k: string) => (k === "data-ggpp-thinking-submenu" ? "1" : null),
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    expect(isMentionPopup(thinkingSubmenuPanel, true)).toBe(false);
    expect(isExcludedMenuPanel(thinkingSubmenuPanel)).toBe(true);
  });

  test("TaskThinking modernization (v0.2.231): renamed identity, modelScope (including Helium MODE_CATEGORY_FAST), Deep Think fallback, and lossless neonTaskHigh settings migration", async () => {
    const { bindApi } = await import("../../runtime");
    const { MIGRATE_TASK_THINKING_FLAG, migrateNeonTaskHighToTaskThinking } = await import("../../migrate");

    // 1. Modernized plugin identity & settings schema
    expect(taskThinkingDef.id).toBe("taskThinking");
    expect(taskThinkingDef.name).toBe("TaskThinking");
    expect(neonTaskHighDef).toBe(taskThinkingDef);
    expect(installNeonTaskHighHooks).toBe(installTaskThinkingHooks);
    expect("includeCarbon" in taskThinkingDef.settings).toBe(false);
    expect("includeGraphqlTaskTransport" in taskThinkingDef.settings).toBe(false);
    expect(taskThinkingDef.settings.thinkingLevel.options.map((o) => o.value)).toEqual(["2", "4", "1", "3"]);
    expect(taskThinkingDef.settings.modelScope.options.map((o) => o.value)).toEqual(["pro_ultra", "all", "pro_only"]);

    // 2. Helium (MODE_CATEGORY_FAST = 1) eligibility under modelScope="all" vs "pro_ultra" vs "pro_only"
    expect(
      isEligibleTaskModelDescriptor(
        { requestedModeId: "policy-mode:MODE_PICKER_HOST_REMY:MODE_CATEGORY_FAST", requestedModeCategory: "MODE_CATEGORY_FAST" },
        { modelScope: "pro_ultra" },
      ),
    ).toBe(false);
    expect(
      isEligibleTaskModelDescriptor(
        { requestedModeId: "policy-mode:MODE_PICKER_HOST_REMY:MODE_CATEGORY_FAST", requestedModeCategory: "MODE_CATEGORY_FAST" },
        { modelScope: "all" },
      ),
    ).toBe(true);
    expect(
      isEligibleTaskModelDescriptor(
        { requestedModeId: "95a4c0abcba24364", requestedModeCategory: "MODE_CATEGORY_ULTRA" },
        { modelScope: "pro_only" },
      ),
    ).toBe(false);

    // 3. Relay submenu sync with modelScope="all" + Deep Think (3) fallback to EXTENDED when DEEP_THINK is absent
    const recs = new Map<string, any>([
      [RELAY_MODE_POLICY_ID, { __id: RELAY_MODE_POLICY_ID, configs: { __refs: ["cfg:helium", "cfg:carbon_dt", "cfg:chat:carbon_dt"] } }],
      [
        "cfg:helium",
        {
          __id: "cfg:helium",
          hosts: ["MODE_PICKER_HOST_REMY"],
          implicitThinkingLevel: "THINKING_LEVEL_STANDARD",
          modeConfig: { __ref: "mc:helium" },
          thinkingLevelConfigs: { __refs: ["tl:h:0"] },
        },
      ],
      [
        "mc:helium",
        {
          __id: "mc:helium",
          modeCategory: "MODE_CATEGORY_FAST",
          title: "氦",
          isDisabled: false,
          thinkingLevelMenuDisplayStyle: "THINKING_LEVEL_MENU_DISPLAY_STYLE_FLAT",
          upsellConfig: null,
        },
      ],
      [
        "tl:h:0",
        {
          __id: "tl:h:0",
          thinkingLevel: "THINKING_LEVEL_STANDARD",
          title: "標準",
          isDisabled: false,
          desktopWebPickerButtonPrimaryText: "氦",
          disabledFeatureGates: [],
          routingVariantId: null,
        },
      ],
      [
        "cfg:chat:carbon_dt",
        {
          __id: "cfg:chat:carbon_dt",
          hosts: ["MODE_PICKER_HOST_CHAT"],
          implicitThinkingLevel: null,
          modeConfig: { __ref: "mc:chat:carbon_dt" },
          thinkingLevelConfigs: { __refs: ["tl:dt:low", "tl:dt:high", "tl:dt:deep"] },
        },
      ],
      [
        "mc:chat:carbon_dt",
        {
          __id: "mc:chat:carbon_dt",
          modeCategory: "MODE_CATEGORY_ULTRA",
          title: "Carbon",
          isDisabled: false,
          thinkingLevelMenuDisplayStyle: "THINKING_LEVEL_MENU_DISPLAY_STYLE_EXPANDABLE",
          thinkingLevelMenuHeaderTitle: "Thinking level",
          upsellConfig: null,
        },
      ],
      ["tl:dt:low", { __id: "tl:dt:low", thinkingLevel: "THINKING_LEVEL_STANDARD", title: "Low", isDisabled: false, desktopWebPickerButtonPrimaryText: "Carbon", disabledFeatureGates: [], routingVariantId: null }],
      ["tl:dt:high", { __id: "tl:dt:high", thinkingLevel: "THINKING_LEVEL_EXTENDED", title: "High", isDisabled: false, desktopWebPickerButtonPrimaryText: "Carbon", disabledFeatureGates: [], routingVariantId: null }],
      ["tl:dt:deep", { __id: "tl:dt:deep", thinkingLevel: "THINKING_LEVEL_DEEP_THINK", title: "Deep Think", isDisabled: false, desktopWebPickerButtonPrimaryText: "Carbon", disabledFeatureGates: [], routingVariantId: "dt_v1" }],
      [
        "cfg:carbon_dt",
        {
          __id: "cfg:carbon_dt",
          hosts: ["MODE_PICKER_HOST_REMY"],
          implicitThinkingLevel: "THINKING_LEVEL_STANDARD",
          modeConfig: { __ref: "mc:carbon_dt" },
          thinkingLevelConfigs: { __refs: ["tl:dt:low"] },
        },
      ],
      [
        "mc:carbon_dt",
        {
          __id: "mc:carbon_dt",
          modeCategory: "MODE_CATEGORY_ULTRA",
          title: "Carbon",
          isDisabled: false,
          thinkingLevelMenuDisplayStyle: "THINKING_LEVEL_MENU_DISPLAY_STYLE_FLAT",
          upsellConfig: null,
        },
      ],
    ]);
    const mkP = (id: string) => ({
      getDataID: () => id,
      getValue: (k: string) => recs.get(id)?.[k],
      setValue: (v: any, k: string) => {
        if (recs.get(id)) recs.get(id)[k] = v;
      },
      copyFieldsFrom: (other: any) => {
        const src = recs.get(other.getDataID());
        const dst = recs.get(id);
        if (src && dst) {
          for (const [k, v] of Object.entries(src)) {
            if (k !== "__id" && k !== "__typename") dst[k] = v;
          }
        }
      },
      setLinkedRecords: (arr: any[], k: string) => {
        if (recs.get(id)) recs.get(id)[k] = { __refs: arr.map((x) => x.getDataID()) };
      },
    });
    const env = {
      getStore: () => ({ getSource: () => ({ get: (id: string) => recs.get(id) }) }),
      commitUpdate: (fn: any) =>
        fn({
          get: (id: string) => (recs.has(id) ? mkP(id) : null),
          create: (id: string, t: string) => {
            recs.set(id, { __id: id, __typename: t });
            return mkP(id);
          },
          delete: (id: string) => recs.delete(id),
        }),
    };

    syncRelayTaskThinkingSubmenu(env, {
      enabled: true,
      defaultTargetLevel: 3, // Deep Think
      modelScope: "all",
    });
    // Carbon copied Deep Think from CHAT and selected THINKING_LEVEL_DEEP_THINK
    expect(recs.get("cfg:carbon_dt").implicitThinkingLevel).toBe("THINKING_LEVEL_DEEP_THINK");
    // Helium only has synthesized [STANDARD, MEDIUM, EXTENDED], so Deep Think (3) fell back cleanly to EXTENDED (High)
    expect(recs.get("cfg:helium").implicitThinkingLevel).toBe("THINKING_LEVEL_EXTENDED");

    // 4. Lossless migration from legacy `neonTaskHigh` -> `taskThinking`
    const origLS = (globalThis as any).localStorage;
    const memLS = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => (memLS.has(k) ? memLS.get(k)! : null),
      setItem: (k: string, v: string) => void memLS.set(k, String(v)),
      removeItem: (k: string) => void memLS.delete(k),
    };
    try {
      const taskThinkingStore: Record<string, any> = {
        restoreTaskSubmenu: true,
        overrideMode: "submenu",
        thinkingLevel: "2",
        modelScope: "pro_ultra",
      };
      const usppSettingsStore: Record<string, any> = {
        starredPlugins: ["betterQueue", "neonTaskHigh"],
        pinnedPlugins: ["neonTaskHigh"],
        knownPlugins: ["gemini", "neonTaskHigh"],
        pluginsLastSeen: { neonTaskHigh: 1700000000000 },
      };
      let taskThinkingEnabled = true;
      bindApi({
        exportSettings: () => ({
          settings: {
            plugins: {
              neonTaskHigh: {
                enabled: false,
                restoreTaskSubmenu: false,
                overrideMode: "force",
                thinkingLevel: "4",
                includeCarbon: false,
              },
            },
          },
        }),
        plugins: {
          taskThinking: { settings: { store: taskThinkingStore } },
          Settings: { settings: { store: usppSettingsStore } },
        },
        setPluginEnabled: (id: string, on: boolean) => {
          if (id === "taskThinking") taskThinkingEnabled = on;
        },
      } as any);

      const migRes = migrateNeonTaskHighToTaskThinking();
      expect(migRes).toEqual({ migrated: true, explicitlyDisabled: true });
      expect(taskThinkingEnabled).toBe(false);
      expect(taskThinkingStore).toEqual({
        restoreTaskSubmenu: false,
        overrideMode: "force",
        thinkingLevel: "4",
        modelScope: "pro_only",
      });
      expect(usppSettingsStore.starredPlugins).toEqual(["betterQueue", "taskThinking"]);
      expect(usppSettingsStore.pinnedPlugins).toEqual(["taskThinking"]);
      expect(usppSettingsStore.knownPlugins).toEqual(["gemini", "taskThinking"]);
      expect(usppSettingsStore.pluginsLastSeen).toEqual({ taskThinking: 1700000000000 });
      expect(memLS.get(MIGRATE_TASK_THINKING_FLAG)).toBe("1");
    } finally {
      (globalThis as any).localStorage = origLS;
    }
  });

  test("v0.2.252: skips Frame A patching when reconnectType/resumeToken sits on sessionRequest/sessionStart ancestors and preserves URLSearchParams in reencodePatchedBody", () => {
    const reconnectFrame = JSON.stringify({
      sessionRequest: {
        reconnectType: "RECONNECT_TO_EXISTING_TURN",
        initialRequest: {
          sessionStart: {
            bard: {
              requestTemplate: {
                featureMode: "FEATURE_MODE_REMY",
                modelId: NEON_MODEL_ID,
                requestedThinkingLevel: 1,
              },
            },
          },
        },
      },
    });
    const out = patchStreamGraphqlWebChannelBody(`count=1&ofs=1&req0___data__=${encodeURIComponent(reconnectFrame)}`, 4);
    expect(out).toBe(`count=1&ofs=1&req0___data__=${encodeURIComponent(reconnectFrame)}`);

    const reencoded = reencodePatchedBody("count=1&ofs=0&req0___data__=%7B%7D", "params");
    expect(reencoded).toBeInstanceOf(URLSearchParams);
    expect((reencoded as URLSearchParams).get("count")).toBe("1");
  });
});
