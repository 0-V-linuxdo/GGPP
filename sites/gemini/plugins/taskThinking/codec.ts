/**
 * Protobuf wire, WebChannel, & Neon Island GraphQL codec for TaskThinking:
 * manages Gemini Task-mode (`MODE_PICKER_HOST_REMY` / `FEATURE_MODE_REMY`) thinking effort
 * across unlocked models (`Helium`, `Neon`, `Carbon`) without touching Chat mode, Auto
 * router (`cf41b0e0dd7d53e5`), or attach/resume/subagent continuation packets.
 */

export const NEON_MODEL_ID = "797f3d0293f288ad";
export const AUTO_MODEL_ID = "cf41b0e0dd7d53e5";
export const HELIUM_MODE_CATEGORY = "MODE_CATEGORY_FAST";
export const HELIUM_MODE_CATEGORY_ENUM = 1; // 1 = FAST (Helium), 3 = PRO (Neon), 6 = FLASH_LITE (Auto), 8 = ULTRA (Carbon)
export const NEON_MODE_CATEGORY = "MODE_CATEGORY_PRO";
export const NEON_MODE_CATEGORY_ENUM = 3;
export const THINKING_MODE_CATEGORY = "MODE_CATEGORY_THINKING";
export const AUTO_MODE_CATEGORY_ENUM = 6;
export const CARBON_MODE_CATEGORY = "MODE_CATEGORY_ULTRA";
export const CARBON_MODE_CATEGORY_ENUM = 8;
export const DEFAULT_TARGET_THINKING_LEVEL = 2; // 1 = Low (Standard), 2 = High (Extended), 3 = Deep Think, 4 = Medium

export type ThinkingOverrideMode = "submenu" | "force";
export type TaskModelScope = "pro_ultra" | "all" | "pro_only";

export interface TaskPatchOptions {
  requireExplicitNeonModel?: boolean;
  includeCarbon?: boolean;
  modelScope?: TaskModelScope;
  overrideMode?: ThinkingOverrideMode;
  relaySubmenuActive?: boolean;
  onPatched?: () => void;
}

export function resolveTaskModelScope(
  opts?: { modelScope?: TaskModelScope; includeCarbon?: boolean },
  defaultScope: TaskModelScope = "pro_only",
): TaskModelScope {
  if (opts?.modelScope === "all" || opts?.modelScope === "pro_only" || opts?.modelScope === "pro_ultra") {
    return opts.modelScope;
  }
  if (opts?.includeCarbon === true) return "pro_ultra";
  if (opts?.includeCarbon === false) return "pro_only";
  return defaultScope;
}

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

export function isStreamGenerateUrl(urlStr: unknown): boolean {
  return typeof urlStr === "string" && urlStr.toLowerCase().includes("streamgenerate");
}

export interface ModeCategoryReconcileOptions {
  expectedModeCategory?: number;
  expectedModeId?: string;
  forceAlignModeId?: boolean;
  onPatched?: () => void;
}

/**
 * Map a composer model picker label (e.g. `"Helium"`, `"Neon High"`, `"Carbon"`, `"Auto"`, `"快速"`)
 * to its `BardApplicationMetadata` `field 15` (`modeCategory`) protobuf enum value.
 */
export function resolveComposerModeCategoryFromLabel(rawLabel: unknown): number | undefined {
  if (typeof rawLabel !== "string") return undefined;
  const cleaned = rawLabel
    .replace(/\s+/g, " ")
    .replace(
      /(?:\s+|[·•—–-]\s*|\(\s*)(?:deep\s+think|standard|extended|medium|med|high|low|minimal|低|中|高|標準|标准|深度思考|極低|极低|낮음|중간|높음)\s*\)?$/i,
      "",
    )
    .trim()
    .toLowerCase();
  if (!cleaned) return undefined;
  if (/^(?:auto|自动|自動|自動選択|자동)$/.test(cleaned)) return AUTO_MODE_CATEGORY_ENUM;
  if (/\b(?:helium|fast|flash)\b|^(?:快速|快捷|氦)$/.test(cleaned)) return HELIUM_MODE_CATEGORY_ENUM;
  if (/\b(?:neon|pro|thinking)\b|^(?:思考|思考型|氖)$/.test(cleaned)) return NEON_MODE_CATEGORY_ENUM;
  if (/\b(?:carbon|ultra)\b|^(?:专业版|專業版|碳)$/.test(cleaned)) return CARBON_MODE_CATEGORY_ENUM;
  return undefined;
}

/**
 * Reconcile stale `field 15` (`modeCategory`) — and optionally stale `field 5` (`modeId`) on
 * inline edit-resend — in `x-goog-ext-525001261-bin` (`BardApplicationMetadata`).
 *
 * Legacy Angular UI's edit-and-resend flow updates `field 5` (`modeId`) to the composer's current
 * selection but leaves `field 15` (`modeCategory`) stuck on the original turn's model category,
 * causing the backend to route to the old turn's model instead of the composer's selected model.
 */
export function reconcileExt525ModeCategory(
  b64: string,
  opts?: ModeCategoryReconcileOptions,
): { modified: boolean; b64: string } {
  const expectedCat = opts?.expectedModeCategory;
  if (
    expectedCat !== HELIUM_MODE_CATEGORY_ENUM &&
    expectedCat !== NEON_MODE_CATEGORY_ENUM &&
    expectedCat !== AUTO_MODE_CATEGORY_ENUM &&
    expectedCat !== CARBON_MODE_CATEGORY_ENUM
  ) {
    return { modified: false, b64 };
  }

  const raw = b64ToBytes(b64);
  const fields = parseWireFields(raw);

  const decodeAsciiField = (fno: number): string => {
    const hit = fields.find((f) => f.fieldNo === fno && f.wireType === 2 && f.payload instanceof Uint8Array);
    if (!hit || !(hit.payload instanceof Uint8Array)) return "";
    const s = td.decode(hit.payload).trim();
    return /^[\x20-\x7e]+$/.test(s) ? s.toLowerCase() : "";
  };

  const field5Id = decodeAsciiField(5);
  const field15 = fields.find((f) => f.fieldNo === 15 && f.wireType === 0 && typeof f.payload === "number");
  const curCat = typeof field15?.payload === "number" ? field15.payload : undefined;
  const expectedId = typeof opts?.expectedModeId === "string" ? opts.expectedModeId.trim().toLowerCase() : "";
  const forceAlign = Boolean(opts?.forceAlignModeId);

  const modeIdMatchesComposer = Boolean(expectedId && field5Id && field5Id === expectedId);
  const shouldFixCat =
    curCat !== undefined &&
    curCat !== 0 &&
    curCat !== expectedCat &&
    (forceAlign || modeIdMatchesComposer);
  const shouldFixId =
    forceAlign &&
    Boolean(expectedId && /^[0-9a-f]{12,}$/.test(expectedId)) &&
    Boolean(field5Id && field5Id !== expectedId);

  if (!shouldFixCat && !shouldFixId) {
    return { modified: false, b64 };
  }

  const chunks: Uint8Array[] = [];
  let modified = false;
  for (const f of fields) {
    if (shouldFixCat && f.fieldNo === 15 && f.wireType === 0) {
      chunks.push(encodeFieldVarint(15, expectedCat));
      modified = true;
    } else if (shouldFixId && f.fieldNo === 5 && f.wireType === 2) {
      chunks.push(encodeFieldLenDelim(5, te.encode(expectedId)));
      modified = true;
    } else {
      chunks.push(f.raw);
    }
  }

  return { modified, b64: modified ? bytesToB64(concatUint8(chunks)) : b64 };
}

export function reconcileProcessSessionUrlModeCategory(
  urlStr: string,
  opts?: ModeCategoryReconcileOptions,
): string {
  if (typeof urlStr !== "string" || !urlStr.toLowerCase().includes("x-goog-ext-525001261-bin")) {
    return urlStr;
  }
  return urlStr.replace(
    /(x-goog-ext-525001261-bin%3A)((?:(?!%0D%0A|&).)+)/gi,
    (full, prefix: string, encodedB64: string) => {
      try {
        const res = reconcileExt525ModeCategory(decodeURIComponent(encodedB64), opts);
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

export function parseThinkingLevelValue(raw: unknown): number | undefined {
  if (typeof raw === "number" && (raw === 1 || raw === 2 || raw === 3 || raw === 4)) {
    return raw;
  }
  if (typeof raw === "string") {
    const u = raw.trim().toUpperCase();
    if (u === "1" || u === "THINKING_LEVEL_STANDARD") return 1;
    if (u === "2" || u === "THINKING_LEVEL_EXTENDED") return 2;
    if (u === "3" || u === "THINKING_LEVEL_DEEP_THINK") return 3;
    if (u === "4" || u === "THINKING_LEVEL_MEDIUM") return 4;
  }
  return undefined;
}

export function resolveEffectiveThinkingLevel(
  currentRaw: unknown,
  targetLevel: number,
  opts?: TaskPatchOptions,
): number | null {
  const cur = parseThinkingLevelValue(currentRaw);
  const mode = opts?.overrideMode ?? "force";
  if (mode === "force") {
    return cur === targetLevel ? null : targetLevel;
  }
  if (opts?.relaySubmenuActive) {
    if (cur !== undefined) return null;
    return targetLevel;
  }
  if (cur === 2 || cur === 3 || cur === 4) {
    return null;
  }
  return cur === targetLevel ? null : targetLevel;
}

export function isEligibleTaskModelDescriptor(
  obj: Record<string, any> | null | undefined,
  opts?: { includeCarbon?: boolean; modelScope?: TaskModelScope },
): boolean {
  if (!obj || typeof obj !== "object") return false;
  const rawModeId =
    typeof obj.requestedModeId === "string"
      ? obj.requestedModeId.trim().toLowerCase()
      : typeof obj.modeId === "string"
        ? obj.modeId.trim().toLowerCase()
        : "";
  if (rawModeId === AUTO_MODEL_ID) return false;

  const scope = resolveTaskModelScope(opts);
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

  const validModeId = !rawModeId || /^[0-9a-f]{12,}$/.test(rawModeId) || rawModeId.startsWith("policy-mode:");

  if (rawCat !== "") {
    if (rawCat === NEON_MODE_CATEGORY || rawCat === NEON_MODE_CATEGORY_ENUM || rawCat === THINKING_MODE_CATEGORY) {
      return validModeId;
    }
    if (scope !== "pro_only" && (rawCat === CARBON_MODE_CATEGORY || rawCat === CARBON_MODE_CATEGORY_ENUM)) {
      return validModeId;
    }
    if (scope === "all" && (rawCat === HELIUM_MODE_CATEGORY || rawCat === HELIUM_MODE_CATEGORY_ENUM)) {
      return validModeId;
    }
    return false;
  }

  return rawModeId === NEON_MODEL_ID;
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
  opts?: TaskPatchOptions,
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
  if (explicitModelId === AUTO_MODEL_ID) {
    return { modified: false, b64 };
  }

  const catField = fields.find((f) => f.fieldNo === 15 && f.wireType === 0 && typeof f.payload === "number");
  const modeCat = typeof catField?.payload === "number" ? catField.payload : undefined;
  const scope = resolveTaskModelScope(opts);
  const isAllowedCategory = (c: number) =>
    c === NEON_MODE_CATEGORY_ENUM ||
    (scope !== "pro_only" && c === CARBON_MODE_CATEGORY_ENUM) ||
    (scope === "all" && c === HELIUM_MODE_CATEGORY_ENUM);

  if (modeCat !== undefined && modeCat !== 0) {
    if (!isAllowedCategory(modeCat)) {
      return { modified: false, b64 };
    }
    if (explicitModelId && explicitModelId !== NEON_MODEL_ID && !/^[0-9a-f]{12,}$/.test(explicitModelId)) {
      return { modified: false, b64 };
    }
  } else if (explicitModelId && explicitModelId !== NEON_MODEL_ID) {
    return { modified: false, b64 };
  }

  const hasExplicitEligibleModel =
    explicitModelId === NEON_MODEL_ID ||
    (modeCat !== undefined && isAllowedCategory(modeCat));
  if (opts?.requireExplicitNeonModel && !hasExplicitEligibleModel) {
    return { modified: false, b64 };
  }

  const existingField16 = fields.find((f) => f.fieldNo === 16 && f.wireType === 0);
  const effectiveLevel = resolveEffectiveThinkingLevel(existingField16?.payload, targetLevel, opts);
  if (effectiveLevel === null) {
    return { modified: false, b64 };
  }

  const chunks: Uint8Array[] = [];
  let replaced16 = false;
  let modified = false;

  for (const f of fields) {
    if (f.fieldNo === 16 && f.wireType === 0) {
      chunks.push(encodeFieldVarint(16, effectiveLevel));
      replaced16 = true;
      if (f.payload !== effectiveLevel) modified = true;
    } else {
      chunks.push(f.raw);
    }
  }

  if (!replaced16) {
    chunks.push(encodeFieldVarint(16, effectiveLevel));
    modified = true;
  }

  return { modified, b64: modified ? bytesToB64(concatUint8(chunks)) : b64 };
}

export function patchProcessSessionUrl(
  urlStr: string,
  targetLevel: number = DEFAULT_TARGET_THINKING_LEVEL,
  opts?: TaskPatchOptions,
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
  opts?: TaskPatchOptions,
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

          if (hasField60 && !hasField1 && !field81) {
            outChunks.push(f.raw);
            continue;
          }

          if (!field50 || !isTaskFeatureMode(field50.payload)) {
            outChunks.push(f.raw);
            continue;
          }

          const effectiveLevel = resolveEffectiveThinkingLevel(field81?.payload, targetLevel, opts);
          if (effectiveLevel === null) {
            outChunks.push(f.raw);
            continue;
          }

          let innerChanged = false;
          let replaced81 = false;
          const innerChunks: Uint8Array[] = [];
          for (const inf of innerFields) {
            if (inf.fieldNo === 81 && inf.wireType === 0) {
              innerChunks.push(encodeFieldVarint(81, effectiveLevel));
              replaced81 = true;
              if (inf.payload !== effectiveLevel) innerChanged = true;
            } else {
              innerChunks.push(inf.raw);
            }
          }
          if (!replaced81) {
            innerChunks.push(encodeFieldVarint(81, effectiveLevel));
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
  opts?: TaskPatchOptions,
): string {
  if (typeof bodyStr !== "string" || !bodyStr.includes("___data__=")) {
    return bodyStr;
  }
  return bodyStr.replace(
    /(^|&)(req\d+___data__=)([^&]+)/g,
    (full, prefix: string, key: string, encodedVal: string) => {
      try {
        const rawBytes = b64ToBytes(decodeURIComponent(encodedVal));
        const res = patchProtobufMessage(rawBytes, targetLevel, opts);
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

function applyThinkingLevelField(
  target: Record<string, any>,
  targetLevel: number,
  opts?: TaskPatchOptions,
): boolean {
  const curRaw =
    "requestedThinkingLevel" in target || !("thinkingLevel" in target)
      ? target.requestedThinkingLevel
      : target.thinkingLevel;
  const effectiveNum = resolveEffectiveThinkingLevel(curRaw, targetLevel, opts);
  if (effectiveNum === null) return false;
  const targetEnum = thinkingLevelToEnumName(effectiveNum);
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
  targetLevel: number,
  requirePrimaryTurnInput: boolean,
  opts?: TaskPatchOptions,
): boolean {
  if (!req || typeof req !== "object") return false;
  if (isContinuationOrReconnectDescriptor(req)) return false;
  if (requirePrimaryTurnInput) {
    const hasPrompt = Boolean(req.query || req.prompt || req.textInput || req.userInput);
    if (!hasPrompt) return false;
  }
  if (!isTaskModeDescriptor(req)) return false;
  if (!isEligibleTaskModelDescriptor(req, opts)) return false;
  return applyThinkingLevelField(req, targetLevel, opts);
}

function patchGraphqlInputContainer(
  input: Record<string, any> | null | undefined,
  targetLevel: number,
  opts?: TaskPatchOptions,
): boolean {
  if (!input || typeof input !== "object") return false;
  if (isContinuationOrReconnectDescriptor(input)) return false;
  return patchRequestOrTemplateObject(input.request, targetLevel, true, opts);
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
  opts?: TaskPatchOptions,
): { modified: boolean; json: string; isConfirmedNeonTask: boolean; resolvedLevel?: number } {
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

  let modified = false;
  let isConfirmedNeonTask = false;
  let resolvedLevel: number | undefined;

  const sessReq = parsed?.sessionRequest;
  const initReq = sessReq?.initialRequest;
  const sessStart = initReq?.sessionStart;
  const tpl = sessStart?.bard?.requestTemplate;
  if (tpl && typeof tpl === "object") {
    if (
      !isContinuationOrReconnectDescriptor(sessReq) &&
      !isContinuationOrReconnectDescriptor(initReq) &&
      !isContinuationOrReconnectDescriptor(sessStart) &&
      !isContinuationOrReconnectDescriptor(tpl) &&
      isTaskModeDescriptor(tpl) &&
      isEligibleTaskModelDescriptor(tpl, opts)
    ) {
      isConfirmedNeonTask = true;
      if (patchRequestOrTemplateObject(tpl, targetLevel, false, opts)) {
        modified = true;
      }
      resolvedLevel = parseThinkingLevelValue(tpl.requestedThinkingLevel ?? tpl.thinkingLevel);
    }
  }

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
          isEligibleTaskModelDescriptor(req, opts)
        ) {
          isConfirmedNeonTask = true;
          if (patchGraphqlInputContainer(innerVars.input, targetLevel, opts)) {
            startOp.variablesJson = JSON.stringify(innerVars);
            modified = true;
          }
          resolvedLevel = parseThinkingLevelValue(req.requestedThinkingLevel ?? req.thinkingLevel);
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
        isEligibleTaskModelDescriptor(req, opts)
      ) {
        isConfirmedNeonTask = true;
        if (patchGraphqlInputContainer(startOp.variables.input, targetLevel, opts)) {
          modified = true;
        }
        resolvedLevel = parseThinkingLevelValue(req.requestedThinkingLevel ?? req.thinkingLevel);
      }
    }
  }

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
        isEligibleTaskModelDescriptor(req, opts)
      ) {
        isConfirmedNeonTask = true;
        if (patchGraphqlInputContainer(innerVars.input, targetLevel, opts)) {
          parsed.variablesJson = JSON.stringify(innerVars);
          modified = true;
        }
        resolvedLevel = parseThinkingLevelValue(req.requestedThinkingLevel ?? req.thinkingLevel);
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
      isEligibleTaskModelDescriptor(req, opts)
    ) {
      isConfirmedNeonTask = true;
      if (patchGraphqlInputContainer(parsed.variables.input, targetLevel, opts)) {
        modified = true;
      }
      resolvedLevel = parseThinkingLevelValue(req.requestedThinkingLevel ?? req.thinkingLevel);
    }
  }

  const frame = parsed?.frame;
  if (frame && typeof frame === "object" && (frame.textInput || frame.userInput) && !isContinuationOrReconnectDescriptor(frame)) {
    const exts = frame.extensions;
    if (exts && typeof exts === "object") {
      const featCtx = exts[STREAM_GQL_FEATURE_EXT];
      const reqMode = exts[STREAM_GQL_MODE_EXT];
      if (isTaskModeDescriptor(featCtx) && isEligibleTaskModelDescriptor(reqMode, opts)) {
        isConfirmedNeonTask = true;
        const nextNum = resolveEffectiveThinkingLevel(reqMode.thinkingLevel, targetLevel, opts);
        if (nextNum !== null) {
          const nextEnum = thinkingLevelToEnumName(nextNum);
          if (reqMode.thinkingLevel !== nextEnum) {
            reqMode.thinkingLevel = nextEnum;
            modified = true;
          }
        }
        resolvedLevel = parseThinkingLevelValue(reqMode.thinkingLevel);
      }
    }
  }

  if (!modified) {
    return { modified: false, json: jsonStr, isConfirmedNeonTask, resolvedLevel };
  }
  onPatched?.();
  return { modified: true, json: JSON.stringify(parsed), isConfirmedNeonTask, resolvedLevel };
}

export function patchStreamGraphqlWebChannelBody(
  bodyStr: string,
  targetLevel: number = DEFAULT_TARGET_THINKING_LEVEL,
  onPatched?: () => void,
  onConfirmedNeonTask?: (resolvedLevel?: number) => void,
  opts?: TaskPatchOptions,
): string {
  if (typeof bodyStr !== "string" || !bodyStr) return bodyStr;
  if (bodyStr.includes("___data__=")) {
    return bodyStr.replace(
      /(^|&)(req\d+___data__=)([^&]+)/g,
      (full, prefix: string, key: string, encodedVal: string) => {
        try {
          const decoded = decodeURIComponent(encodedVal);
          const res = patchGraphqlJsonPayloadString(decoded, targetLevel, onPatched, opts);
          if (res.isConfirmedNeonTask) onConfirmedNeonTask?.(res.resolvedLevel);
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
    const res = patchGraphqlJsonPayloadString(bodyStr, targetLevel, onPatched, opts);
    if (res.isConfirmedNeonTask) onConfirmedNeonTask?.(res.resolvedLevel);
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
  URLSearchParamsCtor?: typeof URLSearchParams,
): string | URLSearchParams | Uint8Array | ArrayBuffer {
  if (kind === "params") {
    const Params = URLSearchParamsCtor ?? (typeof URLSearchParams === "function" ? URLSearchParams : undefined);
    if (Params) {
      try {
        return new Params(patchedText);
      } catch {
        /* fall back to string */
      }
    }
  }
  if (kind === "uint8" || kind === "view") return te.encode(patchedText);
  if (kind === "arraybuffer") {
    const bytes = te.encode(patchedText);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }
  return patchedText;
}
