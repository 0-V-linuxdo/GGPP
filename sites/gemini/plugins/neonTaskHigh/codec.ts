/**
 * Minimal Protobuf wire, WebChannel, & Neon Island GraphQL codec for upgrading Gemini
 * Task-mode Neon (`797f3d0293f288ad` / `MODE_CATEGORY_PRO`) thinking effort from Low
 * (`1` / `THINKING_LEVEL_STANDARD`) to High (`2` / `THINKING_LEVEL_EXTENDED`), without
 * touching Chat mode, non-Neon models, or attach/resume/subagent continuation packets.
 */

export const NEON_MODEL_ID = "797f3d0293f288ad";
export const NEON_MODE_CATEGORY = "MODE_CATEGORY_PRO";
export const NEON_MODE_CATEGORY_ENUM = 3; // 1 = FAST (Helium), 3 = PRO (Neon), 6 = FLASH_LITE (Auto), 8 = ULTRA (Carbon)
export const DEFAULT_TARGET_THINKING_LEVEL = 2; // 1 = Low (Standard), 2 = High (Extended), 3 = Deep Think, 4 = Medium

const STREAM_GQL_FEATURE_EXT = "(gdm.geminiapp.hydrofoil.inchatpromo.in_chat_promo_run_delta_context)";
const STREAM_GQL_MODE_EXT = "(gdm.geminiapp.hydrofoil.entitlements.requested_mode)";

const td = new TextDecoder();
const te = new TextEncoder();

export interface WireField {
  fieldNo: number;
  wireType: number;
  raw: Uint8Array;
  payload: number | Uint8Array | null;
}

export function isTaskFeatureMode(fm: unknown): boolean {
  return fm === 40 || fm === 41 || fm === 58 || fm === "FEATURE_MODE_REMY";
}

export function isProcessSessionUrl(urlStr: unknown): boolean {
  return typeof urlStr === "string" && urlStr.toLowerCase().includes("processsession");
}

/**
 * Matches Neon Island GraphQL Task streaming & subscription endpoints:
 * - `/v1/executeGraphqlStream` (multiplexed Bidi WebChannel)
 * - `/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeSubscription`
 * - `/$rpc/gdm.geminiapp.hydrofoil.omakase.OmakaseGateway/ExecuteGraphqlHttp`
 * - legacy `StreamGraphqlConversation`
 */
export function isGraphqlTaskTransportUrl(urlStr: unknown): boolean {
  if (typeof urlStr !== "string" || !urlStr) return false;
  const lower = urlStr.toLowerCase();
  return (
    lower.includes("executegraphqlstream") ||
    lower.includes("executesubscription") ||
    lower.includes("executegraphqlhttp") ||
    lower.includes("streamgraphqlconversation")
  );
}

export const isStreamGraphqlConversationUrl = isGraphqlTaskTransportUrl;

export function thinkingLevelToEnumName(level: number): string {
  if (level === 1) return "THINKING_LEVEL_STANDARD";
  if (level === 3) return "THINKING_LEVEL_DEEP_THINK";
  if (level === 4) return "THINKING_LEVEL_MEDIUM";
  return "THINKING_LEVEL_EXTENDED";
}

/**
 * Returns true strictly when a mode/request descriptor targets Neon:
 * - `modeId` / `requestedModeId` === `797f3d0293f288ad`, OR
 * - no explicit `modeId` / `requestedModeId` AND `modeCategory` / `requestedModeCategory` === `MODE_CATEGORY_PRO` (`3`).
 * Never matches Carbon (`MODE_CATEGORY_ULTRA`), Helium (`MODE_CATEGORY_FAST`), or Auto (`cf41b0e0dd7d53e5` / `MODE_CATEGORY_FLASH_LITE`).
 */
export function isNeonModeDescriptor(obj: Record<string, any> | null | undefined): boolean {
  if (!obj || typeof obj !== "object") return false;
  const rawModeId =
    typeof obj.requestedModeId === "string"
      ? obj.requestedModeId.trim()
      : typeof obj.modeId === "string"
        ? obj.modeId.trim()
        : "";
  if (rawModeId) {
    return rawModeId.toLowerCase() === NEON_MODEL_ID;
  }
  const rawCat =
    typeof obj.requestedModeCategory === "string" && obj.requestedModeCategory.trim()
      ? obj.requestedModeCategory.trim()
      : typeof obj.modeCategory === "string" && obj.modeCategory.trim()
        ? obj.modeCategory.trim()
        : typeof obj.requestedModeCategory === "number"
          ? obj.requestedModeCategory
          : typeof obj.modeCategory === "number"
            ? obj.modeCategory
            : "";
  return rawCat === NEON_MODE_CATEGORY || rawCat === NEON_MODE_CATEGORY_ENUM;
}

export function isTaskModeDescriptor(obj: Record<string, any> | null | undefined): boolean {
  if (!obj || typeof obj !== "object") return false;
  if (isTaskFeatureMode(obj.userSelectedFeatureMode) || isTaskFeatureMode(obj.featureMode)) {
    return true;
  }
  if (Array.isArray(obj.featureModes) && obj.featureModes.includes("FEATURE_MODE_REMY")) {
    return true;
  }
  return false;
}

export function isContinuationOrReconnectDescriptor(obj: Record<string, any> | null | undefined): boolean {
  if (!obj || typeof obj !== "object") return false;
  if (obj.resumeToken || obj.sessionContinuationToken) return true;
  if (
    typeof obj.reconnectType === "string" &&
    obj.reconnectType !== "" &&
    obj.reconnectType !== "RECONNECT_TYPE_UNSPECIFIED" &&
    obj.reconnectType !== "NONE"
  ) {
    return true;
  }
  if (obj.conversationContinuationIdentifiers?.resumeTurn) return true;
  if (obj.mutatingOpResponse || obj.mutatingOpResult) return true;
  if (obj.watchTurn || obj.cancelTurn) return true;
  return false;
}

export function readVarint(buf: Uint8Array, pos: number): { val: number; pos: number } {
  let val = 0;
  let shift = 0;
  while (pos < buf.length) {
    const b = buf[pos++];
    val += (b & 0x7f) * Math.pow(2, shift);
    if ((b & 0x80) === 0) return { val, pos };
    shift += 7;
    // Allow up to 10 bytes (shift <= 63) for standard 64-bit / negative int32 protobuf varints
    if (shift > 63) throw new Error("Varint overflow");
  }
  throw new Error("Truncated varint");
}

export function writeVarint(n: number): number[] {
  const out: number[] = [];
  let v = n >>> 0;
  while (v > 0x7f) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return out;
}

export function encodeFieldVarint(fieldNo: number, val: number): Uint8Array {
  const tag = writeVarint((fieldNo << 3) | 0);
  const v = writeVarint(val);
  const out = new Uint8Array(tag.length + v.length);
  out.set(tag, 0);
  out.set(v, tag.length);
  return out;
}

export function encodeFieldLenDelim(fieldNo: number, payloadBytes: Uint8Array): Uint8Array {
  const tag = writeVarint((fieldNo << 3) | 2);
  const len = writeVarint(payloadBytes.length);
  const out = new Uint8Array(tag.length + len.length + payloadBytes.length);
  out.set(tag, 0);
  out.set(len, tag.length);
  out.set(payloadBytes, tag.length + len.length);
  return out;
}

export function parseWireFields(buf: Uint8Array): WireField[] {
  const fields: WireField[] = [];
  let pos = 0;
  while (pos < buf.length) {
    const start = pos;
    const { val: tag, pos: afterTag } = readVarint(buf, pos);
    const fieldNo = Math.floor(tag / 8);
    const wireType = tag & 7;
    let end = afterTag;
    let payload: number | Uint8Array | null = null;

    if (wireType === 0) {
      const v = readVarint(buf, afterTag);
      end = v.pos;
      payload = v.val;
    } else if (wireType === 1) {
      end = afterTag + 8;
      if (end > buf.length) throw new Error("Truncated fixed64");
    } else if (wireType === 2) {
      const { val: len, pos: dataStart } = readVarint(buf, afterTag);
      end = dataStart + len;
      if (end > buf.length) throw new Error("Truncated len-delim");
      payload = buf.subarray(dataStart, end);
    } else if (wireType === 5) {
      end = afterTag + 4;
      if (end > buf.length) throw new Error("Truncated fixed32");
    } else {
      throw new Error(`Unsupported wireType ${wireType}`);
    }

    fields.push({ fieldNo, wireType, raw: buf.subarray(start, end), payload });
    pos = end;
  }
  return fields;
}

export function concatUint8(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

export function b64ToBytes(b64: string): Uint8Array {
  const normalized = b64.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  if (typeof atob === "function") {
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  return new Uint8Array(Buffer.from(padded, "base64"));
}

export function bytesToB64(bytes: Uint8Array): string {
  if (typeof btoa === "function") {
    let bin = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      const sub = bytes.subarray(i, i + chunk);
      bin += String.fromCharCode.apply(null, sub as unknown as number[]);
    }
    return btoa(bin);
  }
  return Buffer.from(bytes).toString("base64");
}

/**
 * Patch `x-goog-ext-525001261-bin` base64 protobuf metadata (`field 16 = targetLevel`).
 * Supports both legacy ProcessSession layout (`field 1` len-delim modelId) and Neon Island
 * `BardApplicationMetadata` layout (`field 1 = 1` varint, `field 5` len-delim modeId,
 * `field 15` varint modeCategory where `3 = MODE_CATEGORY_PRO` Neon, `field 16` varint thinkingLevel).
 * Skips whenever `field 1` or `field 5` carries a non-Neon model ID or `field 15` carries a non-Neon category (`!== 3`).
 */
export function patchExt525Base64(
  b64: string,
  targetLevel: number = DEFAULT_TARGET_THINKING_LEVEL,
  opts?: { requireExplicitNeonModel?: boolean },
): { modified: boolean; b64: string } {
  const raw = b64ToBytes(b64);
  const fields = parseWireFields(raw);

  const decodeAsciiField = (fno: number): string => {
    const hit = fields.find((f) => f.fieldNo === fno && f.wireType === 2 && f.payload instanceof Uint8Array);
    if (!hit || !(hit.payload instanceof Uint8Array)) return "";
    const s = td.decode(hit.payload).trim();
    return /^[\x20-\x7e]+$/.test(s) ? s.toLowerCase() : "";
  };

  const modelId1 = decodeAsciiField(1);
  const modelId5 = decodeAsciiField(5);
  const explicitModelId = modelId5 || modelId1;
  if (explicitModelId && explicitModelId !== NEON_MODEL_ID) {
    return { modified: false, b64 };
  }

  const catField = fields.find((f) => f.fieldNo === 15 && f.wireType === 0 && typeof f.payload === "number");
  const modeCat = typeof catField?.payload === "number" ? catField.payload : undefined;
  if (modeCat !== undefined && modeCat !== 0 && modeCat !== NEON_MODE_CATEGORY_ENUM) {
    return { modified: false, b64 };
  }

  const hasExplicitNeon = explicitModelId === NEON_MODEL_ID || (!explicitModelId && modeCat === NEON_MODE_CATEGORY_ENUM);
  if (opts?.requireExplicitNeonModel && !hasExplicitNeon) {
    return { modified: false, b64 };
  }

  const chunks: Uint8Array[] = [];
  let replaced16 = false;
  let modified = false;

  for (const f of fields) {
    if (f.fieldNo === 16 && f.wireType === 0) {
      chunks.push(encodeFieldVarint(16, targetLevel));
      replaced16 = true;
      if (f.payload !== targetLevel) modified = true;
    } else {
      chunks.push(f.raw);
    }
  }

  if (!replaced16) {
    chunks.push(encodeFieldVarint(16, targetLevel));
    modified = true;
  }

  return { modified, b64: modified ? bytesToB64(concatUint8(chunks)) : b64 };
}

export function patchProcessSessionUrl(
  urlStr: string,
  targetLevel: number = DEFAULT_TARGET_THINKING_LEVEL,
  opts?: { requireExplicitNeonModel?: boolean; onPatched?: () => void },
): string {
  if (typeof urlStr !== "string" || !urlStr.toLowerCase().includes("x-goog-ext-525001261-bin")) {
    return urlStr;
  }
  return urlStr.replace(
    /(x-goog-ext-525001261-bin%3A)((?:(?!%0D%0A|&).)+)/gi,
    (full, prefix: string, encodedB64: string) => {
      try {
        const res = patchExt525Base64(decodeURIComponent(encodedB64), targetLevel, opts);
        if (res.modified) {
          opts?.onPatched?.();
          return prefix + encodeURIComponent(res.b64);
        }
      } catch {
        /* ignore malformed header fragment */
      }
      return full;
    },
  );
}

/**
 * Patch `ProcessSession` Protobuf body at path `[1, 8, 5, 1]`, setting `field 81 = targetLevel`
 * strictly when `field 50` is a Task feature_mode (`40 | 41 | 58`) and skipping attach/resume packets.
 */
export function patchProtobufMessage(
  rawBytes: Uint8Array,
  targetLevel: number = DEFAULT_TARGET_THINKING_LEVEL,
): { modified: boolean; bytes: Uint8Array } {
  function descend(buf: Uint8Array, path: number[]): { modified: boolean; bytes: Uint8Array } {
    const fields = parseWireFields(buf);
    const targetFieldNo = path[0];
    let changed = false;
    const outChunks: Uint8Array[] = [];

    for (const f of fields) {
      if (f.fieldNo === targetFieldNo && f.wireType === 2 && f.payload instanceof Uint8Array) {
        if (path.length === 1) {
          const innerFields = parseWireFields(f.payload);
          const hasField1 = innerFields.some((x) => x.fieldNo === 1 && x.wireType === 2);
          const hasField60 = innerFields.some((x) => x.fieldNo === 60 && x.wireType === 2);
          const field50 = innerFields.find((x) => x.fieldNo === 50 && x.wireType === 0);
          const field81 = innerFields.find((x) => x.fieldNo === 81 && x.wireType === 0);

          // Skip attach/resume continuation packets (carries field 60 without prompt field 1 or field 81)
          if (hasField60 && !hasField1 && !field81) {
            outChunks.push(f.raw);
            continue;
          }

          // Strictly intercept Task mode only (feature_mode = 40 / 41 / 58)
          if (!field50 || !isTaskFeatureMode(field50.payload)) {
            outChunks.push(f.raw);
            continue;
          }

          let innerChanged = false;
          let replaced81 = false;
          const innerChunks: Uint8Array[] = [];
          for (const inf of innerFields) {
            if (inf.fieldNo === 81 && inf.wireType === 0) {
              innerChunks.push(encodeFieldVarint(81, targetLevel));
              replaced81 = true;
              if (inf.payload !== targetLevel) innerChanged = true;
            } else {
              innerChunks.push(inf.raw);
            }
          }
          if (!replaced81) {
            innerChunks.push(encodeFieldVarint(81, targetLevel));
            innerChanged = true;
          }

          if (innerChanged) {
            outChunks.push(encodeFieldLenDelim(targetFieldNo, concatUint8(innerChunks)));
            changed = true;
          } else {
            outChunks.push(f.raw);
          }
        } else {
          const sub = descend(f.payload, path.slice(1));
          if (sub.modified) {
            outChunks.push(encodeFieldLenDelim(targetFieldNo, sub.bytes));
            changed = true;
          } else {
            outChunks.push(f.raw);
          }
        }
      } else {
        outChunks.push(f.raw);
      }
    }

    return { modified: changed, bytes: changed ? concatUint8(outChunks) : buf };
  }

  return descend(rawBytes, [1, 8, 5, 1]);
}

export function patchWebChannelBody(
  bodyStr: string,
  targetLevel: number = DEFAULT_TARGET_THINKING_LEVEL,
  onPatched?: () => void,
): string {
  if (typeof bodyStr !== "string" || !bodyStr.includes("___data__=")) {
    return bodyStr;
  }
  return bodyStr.replace(
    /(^|&)(req\d+___data__=)([^&]+)/g,
    (full, prefix: string, key: string, encodedVal: string) => {
      try {
        const rawBytes = b64ToBytes(decodeURIComponent(encodedVal));
        const res = patchProtobufMessage(rawBytes, targetLevel);
        if (res.modified) {
          onPatched?.();
          return `${prefix}${key}${encodeURIComponent(bytesToB64(res.bytes))}`;
        }
      } catch {
        /* ignore non-protobuf frame */
      }
      return full;
    },
  );
}

function applyThinkingLevelField(target: Record<string, any>, targetEnum: string): boolean {
  if ("requestedThinkingLevel" in target || !("thinkingLevel" in target)) {
    if (target.requestedThinkingLevel === targetEnum) return false;
    target.requestedThinkingLevel = targetEnum;
    return true;
  }
  if (target.thinkingLevel === targetEnum) return false;
  target.thinkingLevel = targetEnum;
  return true;
}

function patchRequestOrTemplateObject(
  req: Record<string, any> | null | undefined,
  targetEnum: string,
  requirePrimaryTurnInput: boolean,
): boolean {
  if (!req || typeof req !== "object") return false;
  if (isContinuationOrReconnectDescriptor(req)) return false;
  if (requirePrimaryTurnInput) {
    const hasPrompt = Boolean(req.query || req.prompt || req.textInput || req.userInput);
    if (!hasPrompt) return false;
  }
  if (!isTaskModeDescriptor(req)) return false;
  if (!isNeonModeDescriptor(req)) return false;
  return applyThinkingLevelField(req, targetEnum);
}

function patchGraphqlInputContainer(input: Record<string, any> | null | undefined, targetEnum: string): boolean {
  if (!input || typeof input !== "object") return false;
  if (isContinuationOrReconnectDescriptor(input)) return false;
  return patchRequestOrTemplateObject(input.request, targetEnum, true);
}

/**
 * Patch a single JSON payload string used by Neon Island GraphQL Task streams or subscriptions:
 * 1. `/v1/executeGraphqlStream` Frame A: `{ sessionRequest: { initialRequest: { sessionStart: { bard: { requestTemplate } } } } }`
 * 2. `/v1/executeGraphqlStream` Frame B: `{ start: { variablesJson: "{\"input\":{\"request\":...}}" } }` or `start.variables`
 * 3. `executeSubscription` / `ExecuteGraphqlHttp` POST JSON: `{ variables: { input: { request } } }` or `{ variablesJson: "..." }`
 * 4. Legacy `StreamGraphqlConversation` frame: `{ frame: { textInput/userInput, extensions: { ... } } }`
 */
export function patchGraphqlJsonPayloadString(
  jsonStr: string,
  targetLevel: number = DEFAULT_TARGET_THINKING_LEVEL,
  onPatched?: () => void,
): { modified: boolean; json: string; isConfirmedNeonTask: boolean } {
  if (typeof jsonStr !== "string") return { modified: false, json: jsonStr, isConfirmedNeonTask: false };
  const trimmed = jsonStr.trimStart();
  if (!trimmed.startsWith("{")) return { modified: false, json: jsonStr, isConfirmedNeonTask: false };

  let parsed: any;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    return { modified: false, json: jsonStr, isConfirmedNeonTask: false };
  }
  if (!parsed || typeof parsed !== "object") {
    return { modified: false, json: jsonStr, isConfirmedNeonTask: false };
  }

  const targetEnum = thinkingLevelToEnumName(targetLevel);
  let modified = false;
  let isConfirmedNeonTask = false;

  // 1. Bidi WebChannel initialRequest.sessionStart.bard.requestTemplate
  const tpl = parsed?.sessionRequest?.initialRequest?.sessionStart?.bard?.requestTemplate;
  if (tpl && typeof tpl === "object") {
    if (!isContinuationOrReconnectDescriptor(tpl) && isTaskModeDescriptor(tpl) && isNeonModeDescriptor(tpl)) {
      isConfirmedNeonTask = true;
      if (patchRequestOrTemplateObject(tpl, targetEnum, false)) {
        modified = true;
      }
    }
  }

  // 2. Bidi WebChannel multiplexed `start` operation (`start.variablesJson` or `start.variables`)
  const startOp = parsed?.start;
  if (startOp && typeof startOp === "object") {
    if (typeof startOp.variablesJson === "string" && startOp.variablesJson.trimStart().startsWith("{")) {
      try {
        const innerVars = JSON.parse(startOp.variablesJson);
        const req = innerVars?.input?.request;
        if (
          !isContinuationOrReconnectDescriptor(innerVars?.input) &&
          req &&
          !isContinuationOrReconnectDescriptor(req) &&
          Boolean(req.query || req.prompt || req.textInput || req.userInput) &&
          isTaskModeDescriptor(req) &&
          isNeonModeDescriptor(req)
        ) {
          isConfirmedNeonTask = true;
          if (patchGraphqlInputContainer(innerVars.input, targetEnum)) {
            startOp.variablesJson = JSON.stringify(innerVars);
            modified = true;
          }
        }
      } catch {
        /* ignore malformed inner variablesJson */
      }
    } else if (startOp.variables?.input && typeof startOp.variables.input === "object") {
      const req = startOp.variables.input.request;
      if (
        !isContinuationOrReconnectDescriptor(startOp.variables.input) &&
        req &&
        !isContinuationOrReconnectDescriptor(req) &&
        Boolean(req.query || req.prompt || req.textInput || req.userInput) &&
        isTaskModeDescriptor(req) &&
        isNeonModeDescriptor(req)
      ) {
        isConfirmedNeonTask = true;
        if (patchGraphqlInputContainer(startOp.variables.input, targetEnum)) {
          modified = true;
        }
      }
    }
  }

  // 3. HTTP POST JSON (`executeSubscription` `variables.input.request` or `ExecuteGraphqlHttp` `variablesJson`)
  if (typeof parsed.variablesJson === "string" && parsed.variablesJson.trimStart().startsWith("{")) {
    try {
      const innerVars = JSON.parse(parsed.variablesJson);
      const req = innerVars?.input?.request;
      if (
        !isContinuationOrReconnectDescriptor(innerVars?.input) &&
        req &&
        !isContinuationOrReconnectDescriptor(req) &&
        Boolean(req.query || req.prompt || req.textInput || req.userInput) &&
        isTaskModeDescriptor(req) &&
        isNeonModeDescriptor(req)
      ) {
        isConfirmedNeonTask = true;
        if (patchGraphqlInputContainer(innerVars.input, targetEnum)) {
          parsed.variablesJson = JSON.stringify(innerVars);
          modified = true;
        }
      }
    } catch {
      /* ignore malformed variablesJson */
    }
  } else if (parsed.variables?.input && typeof parsed.variables.input === "object") {
    const req = parsed.variables.input.request;
    if (
      !isContinuationOrReconnectDescriptor(parsed.variables.input) &&
      req &&
      !isContinuationOrReconnectDescriptor(req) &&
      Boolean(req.query || req.prompt || req.textInput || req.userInput) &&
      isTaskModeDescriptor(req) &&
      isNeonModeDescriptor(req)
    ) {
      isConfirmedNeonTask = true;
      if (patchGraphqlInputContainer(parsed.variables.input, targetEnum)) {
        modified = true;
      }
    }
  }

  // 4. Legacy `StreamGraphqlConversation` `{ frame: { textInput/userInput, extensions: { ... } } }`
  const frame = parsed?.frame;
  if (frame && typeof frame === "object" && (frame.textInput || frame.userInput) && !isContinuationOrReconnectDescriptor(frame)) {
    const exts = frame.extensions;
    if (exts && typeof exts === "object") {
      const featCtx = exts[STREAM_GQL_FEATURE_EXT];
      const reqMode = exts[STREAM_GQL_MODE_EXT];
      if (isTaskModeDescriptor(featCtx) && isNeonModeDescriptor(reqMode)) {
        isConfirmedNeonTask = true;
        if (reqMode.thinkingLevel !== targetEnum) {
          reqMode.thinkingLevel = targetEnum;
          modified = true;
        }
      }
    }
  }

  if (!modified) {
    return { modified: false, json: jsonStr, isConfirmedNeonTask };
  }
  onPatched?.();
  return { modified: true, json: JSON.stringify(parsed), isConfirmedNeonTask };
}

/**
 * Patch Neon Island's WebChannel (`reqN___data__=`) or direct JSON GraphQL bodies when sending
 * a primary user turn in Task mode (`FEATURE_MODE_REMY`) on Neon (`797f3d0293f288ad` / `MODE_CATEGORY_PRO`),
 * leaving Chat mode, non-Neon models, and watch/resume/reconnect/subagent frames untouched.
 */
export function patchStreamGraphqlWebChannelBody(
  bodyStr: string,
  targetLevel: number = DEFAULT_TARGET_THINKING_LEVEL,
  onPatched?: () => void,
  onConfirmedNeonTask?: () => void,
): string {
  if (typeof bodyStr !== "string" || !bodyStr) return bodyStr;
  if (bodyStr.includes("___data__=")) {
    return bodyStr.replace(
      /(^|&)(req\d+___data__=)([^&]+)/g,
      (full, prefix: string, key: string, encodedVal: string) => {
        try {
          const decoded = decodeURIComponent(encodedVal);
          const res = patchGraphqlJsonPayloadString(decoded, targetLevel, onPatched);
          if (res.isConfirmedNeonTask) onConfirmedNeonTask?.();
          if (res.modified) {
            return `${prefix}${key}${encodeURIComponent(res.json)}`;
          }
        } catch {
          /* ignore malformed frame */
        }
        return full;
      },
    );
  }
  if (bodyStr.trimStart().startsWith("{")) {
    const res = patchGraphqlJsonPayloadString(bodyStr, targetLevel, onPatched);
    if (res.isConfirmedNeonTask) onConfirmedNeonTask?.();
    return res.modified ? res.json : bodyStr;
  }
  return bodyStr;
}

export function decodeRequestBodyToText(
  body: unknown,
  URLSearchParamsCtor?: typeof URLSearchParams,
): { text: string | null; kind: "string" | "params" | "uint8" | "arraybuffer" | "view" | "other" } {
  if (typeof body === "string") return { text: body, kind: "string" };
  const Params = URLSearchParamsCtor ?? (typeof URLSearchParams === "function" ? URLSearchParams : undefined);
  if (Params && body instanceof Params) return { text: body.toString(), kind: "params" };
  if (body instanceof Uint8Array) {
    try {
      return { text: td.decode(body), kind: "uint8" };
    } catch {
      return { text: null, kind: "other" };
    }
  }
  if (typeof ArrayBuffer === "function" && body instanceof ArrayBuffer) {
    try {
      return { text: td.decode(new Uint8Array(body)), kind: "arraybuffer" };
    } catch {
      return { text: null, kind: "other" };
    }
  }
  if (typeof ArrayBuffer === "function" && ArrayBuffer.isView(body)) {
    try {
      return {
        text: td.decode(new Uint8Array(body.buffer, body.byteOffset, body.byteLength)),
        kind: "view",
      };
    } catch {
      return { text: null, kind: "other" };
    }
  }
  return { text: null, kind: "other" };
}

export function reencodePatchedBody(
  patchedText: string,
  kind: "string" | "params" | "uint8" | "arraybuffer" | "view" | "other",
): string | Uint8Array | ArrayBuffer {
  if (kind === "uint8" || kind === "view") return te.encode(patchedText);
  if (kind === "arraybuffer") {
    const bytes = te.encode(patchedText);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }
  return patchedText;
}
