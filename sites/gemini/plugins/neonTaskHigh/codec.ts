/**
 * Minimal Protobuf wire & Closure WebChannel codec for upgrading Gemini Task-mode
 * Neon (`797f3d0293f288ad`) thinking effort from Low (`1` / `THINKING_LEVEL_STANDARD`)
 * to High (`2` / `THINKING_LEVEL_EXTENDED`), without touching Chat mode, non-Neon
 * models, or attach/resume subagent packets.
 */

export const NEON_MODEL_ID = "797f3d0293f288ad";
export const DEFAULT_TARGET_THINKING_LEVEL = 2; // 1 = Low (Standard), 2 = High (Extended), 3 = Deep Think, 4 = Medium

const STREAM_GQL_FEATURE_EXT = "(gdm.geminiapp.hydrofoil.inchatpromo.in_chat_promo_run_delta_context)";
const STREAM_GQL_MODE_EXT = "(gdm.geminiapp.hydrofoil.entitlements.requested_mode)";

const td = new TextDecoder();

export interface WireField {
  fieldNo: number;
  wireType: number;
  raw: Uint8Array;
  payload: number | Uint8Array | null;
}

export function isTaskFeatureMode(fm: unknown): boolean {
  return fm === 40 || fm === 41 || fm === 58;
}

export function isProcessSessionUrl(urlStr: unknown): boolean {
  return typeof urlStr === "string" && urlStr.toLowerCase().includes("processsession");
}

export function isStreamGraphqlConversationUrl(urlStr: unknown): boolean {
  return typeof urlStr === "string" && urlStr.toLowerCase().includes("streamgraphqlconversation");
}

export function thinkingLevelToEnumName(level: number): string {
  if (level === 1) return "THINKING_LEVEL_STANDARD";
  if (level === 3) return "THINKING_LEVEL_DEEP_THINK";
  if (level === 4) return "THINKING_LEVEL_MEDIUM";
  return "THINKING_LEVEL_EXTENDED";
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
 * Skips whenever `field 1` explicitly carries a non-Neon model ID (`!== 797f3d0293f288ad`).
 * When `requireExplicitNeonModel` is true (used on shared GraphQL endpoints), requires `field 1 === 797f3d0293f288ad`.
 */
export function patchExt525Base64(
  b64: string,
  targetLevel: number = DEFAULT_TARGET_THINKING_LEVEL,
  opts?: { requireExplicitNeonModel?: boolean },
): { modified: boolean; b64: string } {
  const raw = b64ToBytes(b64);
  const fields = parseWireFields(raw);

  const modelField = fields.find((f) => f.fieldNo === 1 && f.wireType === 2 && f.payload instanceof Uint8Array);
  const modelId = modelField && modelField.payload instanceof Uint8Array ? td.decode(modelField.payload).trim() : "";
  if (modelId && modelId !== NEON_MODEL_ID) {
    return { modified: false, b64 };
  }
  if (opts?.requireExplicitNeonModel && modelId !== NEON_MODEL_ID) {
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

/**
 * Patch Neon Island's JSON Oxygen WebChannel (`StreamGraphqlConversation`) `reqN___data__=` frames
 * when sending a primary user turn (`textInput` / `userInput`) in Task mode (`FEATURE_MODE_REMY`)
 * on Neon (`modeId === 797f3d0293f288ad` or `modeCategory === MODE_CATEGORY_ULTRA`), leaving Chat mode,
 * non-Neon models, and watch/resume/cancel frames untouched.
 */
export function patchStreamGraphqlWebChannelBody(
  bodyStr: string,
  targetLevel: number = DEFAULT_TARGET_THINKING_LEVEL,
  onPatched?: () => void,
): string {
  if (typeof bodyStr !== "string" || !bodyStr.includes("___data__=")) {
    return bodyStr;
  }
  const targetEnum = thinkingLevelToEnumName(targetLevel);
  return bodyStr.replace(
    /(^|&)(req\d+___data__=)([^&]+)/g,
    (full, prefix: string, key: string, encodedVal: string) => {
      try {
        const decoded = decodeURIComponent(encodedVal);
        if (!decoded.startsWith("{")) return full;
        const parsed = JSON.parse(decoded);
        const frame = parsed?.frame;
        if (!frame || typeof frame !== "object") return full;
        // Skip attach/resume/cancel/watch frames that do not submit user input
        if (!frame.textInput && !frame.userInput) return full;

        const exts = frame.extensions;
        if (!exts || typeof exts !== "object") return full;
        const featCtx = exts[STREAM_GQL_FEATURE_EXT];
        const featureModes = Array.isArray(featCtx?.featureModes) ? featCtx.featureModes : [];
        if (!featureModes.includes("FEATURE_MODE_REMY")) return full;

        const reqMode = exts[STREAM_GQL_MODE_EXT];
        if (!reqMode || typeof reqMode !== "object") return full;
        const isNeon =
          reqMode.modeId === NEON_MODEL_ID ||
          (!reqMode.modeId && reqMode.modeCategory === "MODE_CATEGORY_ULTRA");
        if (!isNeon) return full;

        if (reqMode.thinkingLevel === targetEnum) return full;
        reqMode.thinkingLevel = targetEnum;
        onPatched?.();
        return `${prefix}${key}${encodeURIComponent(JSON.stringify(parsed))}`;
      } catch {
        /* ignore malformed frame */
      }
      return full;
    },
  );
}
