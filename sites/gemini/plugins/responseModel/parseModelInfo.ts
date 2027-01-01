/**
 * Pure parser & in-memory cache for Gemini per-reply model metadata.
 * Extracts model display name / slug / hex id from:
 *   - batchexecute rpcid `hNvQHb` (conversation history turns)
 *   - batchexecute rpcid `otAQ7b` (model catalog: hexId -> displayName)
 *   - StreamGenerate / processSession chunks (best-effort live capture)
 */

export interface ReplyModelInfo {
  responseId: string;
  modelName?: string;
  modelSlug?: string;
  modelId?: string;
  thinkingLevel?: string;
  thinkingLevelLabel?: string;
  /** Authoritative server turn timestamp in epoch milliseconds (`hNvQHb` `turn[4]` `[seconds, nanos]`). */
  timestampMs?: number;
  /** True when inferred from the active picker rather than confirmed by server RPC. */
  inferred?: boolean;
}

export interface ModelCaptureResult {
  replies: ReplyModelInfo[];
  catalog: Array<[string, string]>;
}

export type ModelLabelFormat = "name" | "used" | "slug";

const HEX_ID = /^[0-9a-f]{12,}$/i;
const RESP_ID = /(?:^|[^a-z0-9])(r|rc)_([0-9a-f]{8,})/i;
const LEGACY_CONCAT_RESP_ID = /r_([0-9a-f]{8,})/i;
const OXYGEN_TURN_ID = /oxygen_turn:[0-9a-f]+:([0-9a-f]{8,})/i;
const BARE_HEX = /^([0-9a-f]{12,})$/i;

export function extractIdsFromGrf1(raw: string | null | undefined): string[] {
  if (!raw || typeof raw !== "string") return [];
  const idx = raw.indexOf("grf1.");
  if (idx < 0) return [];
  const token = raw.slice(idx + 5).split(/[^A-Za-z0-9_-]/)[0];
  if (!token) return [];
  try {
    const b64 = token.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const decoded = typeof atob === "function" ? atob(padded) : Buffer.from(padded, "base64").toString("latin1");
    const hits: string[] = [];
    for (const m of decoded.matchAll(/(?:r|rc)_([0-9a-f]{8,})/gi)) {
      const id = `${m[0].toLowerCase().startsWith("rc_") ? "rc" : "r"}_${m[1].toLowerCase()}`;
      if (!hits.includes(id)) hits.push(id);
    }
    return hits;
  } catch {
    return [];
  }
}

export function normalizeResponseId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const ox = s.match(OXYGEN_TURN_ID);
  if (ox) return `r_${ox[1].toLowerCase()}`;
  const m = s.match(RESP_ID);
  if (m) return `${m[1].toLowerCase()}_${m[2].toLowerCase()}`;
  const legacy = s.match(LEGACY_CONCAT_RESP_ID);
  if (legacy) return `r_${legacy[1].toLowerCase()}`;
  if (s.includes("grf1.")) {
    const grfHit = extractIdsFromGrf1(s)[0];
    if (grfHit) return grfHit;
  }
  const b = s.match(BARE_HEX);
  if (b) return `r_${b[1].toLowerCase()}`;
  return null;
}

export function extractWrbPayloads(body: string): Array<{ rpcid: string; raw: string }> {
  if (!body || typeof body !== "string") return [];
  const clean = body.replace(/^\)\]\}'\s*/, "");
  const out: Array<{ rpcid: string; raw: string }> = [];
  for (const line of clean.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("[")) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!Array.isArray(parsed)) continue;
    for (const item of parsed) {
      if (Array.isArray(item) && item[0] === "wrb.fr" && typeof item[1] === "string" && typeof item[2] === "string") {
        out.push({ rpcid: item[1], raw: item[2] });
      }
    }
  }
  return out;
}

function cleanShortString(v: unknown, maxLen = 80): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  if (!s || s.length > maxLen) return undefined;
  return s;
}

const NUMERIC_THINKING_LEVEL_MAP: Record<string, string> = {
  "1": "THINKING_LEVEL_STANDARD",
  "2": "THINKING_LEVEL_EXTENDED",
  "3": "THINKING_LEVEL_DEEP_THINK",
  "4": "THINKING_LEVEL_MEDIUM",
};

const THINKING_LEVEL_DISPLAY_MAP: Record<string, string> = {
  THINKING_LEVEL_STANDARD: "Standard",
  THINKING_LEVEL_LOW: "Low",
  THINKING_LEVEL_MEDIUM: "Medium",
  THINKING_LEVEL_EXTENDED: "High",
  THINKING_LEVEL_HIGH: "High",
  THINKING_LEVEL_DEEP_THINK: "Deep Think",
};

const THINKING_TOKEN_TO_ENUM: Record<string, string> = {
  standard: "THINKING_LEVEL_STANDARD",
  low: "THINKING_LEVEL_STANDARD",
  minimal: "THINKING_LEVEL_STANDARD",
  medium: "THINKING_LEVEL_MEDIUM",
  med: "THINKING_LEVEL_MEDIUM",
  high: "THINKING_LEVEL_EXTENDED",
  extended: "THINKING_LEVEL_EXTENDED",
  "deep think": "THINKING_LEVEL_DEEP_THINK",
  低: "THINKING_LEVEL_STANDARD",
  極低: "THINKING_LEVEL_STANDARD",
  极低: "THINKING_LEVEL_STANDARD",
  標準: "THINKING_LEVEL_STANDARD",
  标准: "THINKING_LEVEL_STANDARD",
  中: "THINKING_LEVEL_MEDIUM",
  高: "THINKING_LEVEL_EXTENDED",
  深度思考: "THINKING_LEVEL_DEEP_THINK",
  낮음: "THINKING_LEVEL_STANDARD",
  중간: "THINKING_LEVEL_MEDIUM",
  높음: "THINKING_LEVEL_EXTENDED",
};

function thinkingTokenToCanonicalEnum(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const key = raw.trim().toLowerCase().replace(/\s+/g, " ");
  return THINKING_TOKEN_TO_ENUM[key];
}

function canonicalThinkingFamily(levelEnum: string | undefined): string | undefined {
  if (!levelEnum) return undefined;
  if (levelEnum === "THINKING_LEVEL_LOW") return "THINKING_LEVEL_STANDARD";
  if (levelEnum === "THINKING_LEVEL_HIGH") return "THINKING_LEVEL_EXTENDED";
  return levelEnum;
}

function thinkingEnumsMatch(a: string | undefined, b: string | undefined): boolean {
  const ca = canonicalThinkingFamily(a);
  const cb = canonicalThinkingFamily(b);
  return Boolean(ca && cb && ca === cb);
}

const FLASH_LITE_NAME_RE = /\bflash[- ]?lite\b/i;

/**
 * Gemini's backend populates the default proto enum `THINKING_LEVEL_STANDARD` (`1`) on saved
 * `MODE_CATEGORY_FLASH_LITE` (`Auto` / `3.5 Flash-Lite`) responses even though `Flash-Lite` exposes
 * zero `thinkingLevelConfigs`. Suppress that proto-default `Standard` noise while preserving non-default
 * tiers if Google ever adds explicit thinking levels to a Lite variant.
 */
export function isNonThinkingStandardSuppression(opts: {
  modelName?: string | null;
  modelSlug?: string | null;
  resolvedModeCategory?: string | null;
  thinkingLevel?: unknown;
}): boolean {
  if (normalizeThinkingLevel(opts.thinkingLevel) !== "THINKING_LEVEL_STANDARD") return false;
  const cat = typeof opts.resolvedModeCategory === "string" ? opts.resolvedModeCategory.trim().toUpperCase() : "";
  if (cat === "MODE_CATEGORY_FLASH_LITE") return true;
  if (typeof opts.modelName === "string" && FLASH_LITE_NAME_RE.test(opts.modelName)) return true;
  if (typeof opts.modelSlug === "string" && FLASH_LITE_NAME_RE.test(opts.modelSlug)) return true;
  return false;
}

const FORMATTED_THINKING_SUFFIX_RE = /^(.*?)\s*(?:[·•]\s*([^·•()]+)|\(([^()]+)\))\s*$/;
const BARE_THINKING_SUFFIX_RE =
  /^(.*?)\s+(deep\s+think|standard|extended|medium|med|high|low|minimal|標準|标准|極低|极低|深度思考|低|中|高|낮음|중간|높음)$/i;

/**
 * Strip redundant thinking-level suffixes from a model display name:
 * 1. Unconditionally unwraps GG++-formatted suffixes (`"Carbon · High"`, `"Carbon (High)"`) when the tail is a thinking token.
 * 2. Strips bare trailing thinking tokens (`"Carbon High"`, `"4 Carbon High"`, `"Carbon 高"`, `"Carbon 低"`) when
 *    `stripBareToken` is true (picker button / cache migration) OR when the token matches the reply's `thinkingLevel` / `thinkingLevelLabel`
 *    (including cross-locale pairs such as `"Carbon High"` + `"高"` or `"Carbon 低"` + `"Standard"`).
 */
export function stripModelThinkingSuffix(
  rawName: string | null | undefined,
  opts?: { thinkingLevel?: string; thinkingLevelLabel?: string; stripBareToken?: boolean },
): { baseName: string; extractedLabel?: string } {
  let name = typeof rawName === "string" ? rawName.replace(/\s+/g, " ").trim() : "";
  if (!name) return { baseName: "" };

  const targetEnum =
    normalizeThinkingLevel(opts?.thinkingLevel) ?? thinkingTokenToCanonicalEnum(opts?.thinkingLevelLabel);
  const exactLabelLower = opts?.thinkingLevelLabel?.trim().toLowerCase();
  let extractedLabel: string | undefined;

  for (let i = 0; i < 3; i++) {
    const m = name.match(FORMATTED_THINKING_SUFFIX_RE);
    if (!m) break;
    const base = m[1].trim();
    const tail = (m[2] ?? m[3] ?? "").trim();
    if (!base || !tail) break;
    const tailLower = tail.toLowerCase();
    const isKnown =
      Boolean(thinkingTokenToCanonicalEnum(tail)) ||
      (exactLabelLower !== undefined && tailLower === exactLabelLower);
    if (!isKnown) break;
    name = base;
    if (!extractedLabel) extractedLabel = tail;
  }

  for (let i = 0; i < 2; i++) {
    const m = name.match(BARE_THINKING_SUFFIX_RE);
    if (!m) break;
    const base = m[1].trim();
    const tail = m[2].trim();
    if (!base || !tail) break;
    const tailLower = tail.toLowerCase().replace(/\s+/g, " ");
    const tailEnum = thinkingTokenToCanonicalEnum(tailLower);
    const shouldStrip =
      Boolean(opts?.stripBareToken) ||
      (exactLabelLower !== undefined && tailLower === exactLabelLower) ||
      thinkingEnumsMatch(tailEnum, targetEnum);
    if (!shouldStrip) break;
    name = base;
    if (!extractedLabel) extractedLabel = tail;
  }

  return { baseName: name.trim() || String(rawName ?? "").trim(), extractedLabel };
}

export function normalizeThinkingLevel(raw: unknown): string | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return NUMERIC_THINKING_LEVEL_MAP[String(raw)];
  }
  if (typeof raw !== "string") return undefined;
  const s = raw.trim();
  if (!s || s.length > 64) return undefined;
  if (NUMERIC_THINKING_LEVEL_MAP[s]) return NUMERIC_THINKING_LEVEL_MAP[s];
  const upper = s.toUpperCase();
  if (upper === "0" || upper === "THINKING_LEVEL_UNSPECIFIED" || upper === "UNSPECIFIED") return undefined;
  if (upper.startsWith("THINKING_LEVEL_")) return upper;
  if (upper === "STANDARD" || upper === "LOW" || upper === "MEDIUM" || upper === "EXTENDED" || upper === "HIGH" || upper === "DEEP_THINK") {
    return `THINKING_LEVEL_${upper}`;
  }
  return undefined;
}

export function formatThinkingLevel(level?: string, overrideLabel?: string): string | null {
  const override = cleanShortString(overrideLabel, 40);
  if (override) return override;
  const norm = normalizeThinkingLevel(level);
  if (!norm) return null;
  if (THINKING_LEVEL_DISPLAY_MAP[norm]) return THINKING_LEVEL_DISPLAY_MAP[norm];
  if (norm.startsWith("THINKING_LEVEL_")) {
    const tail = norm.slice("THINKING_LEVEL_".length).trim();
    if (!tail || tail === "UNSPECIFIED") return null;
    return tail
      .split("_")
      .filter(Boolean)
      .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
      .join(" ");
  }
  return null;
}

export function parseModelCatalogPayload(payload: unknown): Array<[string, string]> {
  if (!Array.isArray(payload)) return [];
  const list = payload[15];
  if (!Array.isArray(list)) return [];
  const out: Array<[string, string]> = [];
  const seen = new Set<string>();
  for (const entry of list) {
    if (!Array.isArray(entry)) continue;
    const id = cleanShortString(entry[0], 64);
    if (!id || !HEX_ID.test(id)) continue;
    const name = cleanShortString(entry[2]) ?? cleanShortString(entry[1]) ?? cleanShortString(entry[12]);
    if (!name || HEX_ID.test(name)) continue;
    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push([key, name]);
  }
  return out;
}

export function parseConversationModelsPayload(payload: unknown): ReplyModelInfo[] {
  if (!Array.isArray(payload)) return [];
  const turns = payload[0];
  if (!Array.isArray(turns)) return [];
  const out: ReplyModelInfo[] = [];
  for (const turn of turns) {
    if (!Array.isArray(turn)) continue;
    const responseId = normalizeResponseId(Array.isArray(turn[0]) ? turn[0][1] : undefined);
    if (!responseId) continue;
    const resp = Array.isArray(turn[3]) ? turn[3] : null;
    const req = Array.isArray(turn[2]) ? turn[2] : null;
    const modelName = cleanShortString(resp?.[21]);
    const modelSlug = cleanShortString(resp?.[31]);
    const rawId = [resp?.[14], resp?.[17], req?.[4]].find((v) => typeof v === "string" && HEX_ID.test(v)) as string | undefined;
    const modelId = rawId?.toLowerCase();
    const tsTuple = Array.isArray(turn[4]) ? turn[4] : null;
    const rawSec = typeof tsTuple?.[0] === "number" && Number.isFinite(tsTuple[0]) ? tsTuple[0] : undefined;
    const rawNanos = typeof tsTuple?.[1] === "number" && Number.isFinite(tsTuple[1]) ? tsTuple[1] : 0;
    const timestampMs =
      rawSec !== undefined && rawSec >= 100_000_000 && rawSec < 10_000_000_000
        ? Math.round(rawSec * 1000 + Math.max(0, Math.min(999_999_999, rawNanos)) / 1e6)
        : undefined;
    if (modelName || modelSlug || modelId || timestampMs !== undefined) {
      const entry: ReplyModelInfo = {
        responseId,
        ...(modelName !== undefined || modelSlug !== undefined || modelId !== undefined
          ? { modelName, modelSlug, modelId }
          : {}),
        ...(timestampMs !== undefined ? { timestampMs } : {}),
      };
      out.push(entry);
      const candidateId = normalizeResponseId(
        Array.isArray(resp?.[0]?.[0]) ? resp[0][0][0] : undefined,
      );
      if (candidateId && candidateId !== responseId && timestampMs !== undefined) {
        out.push({
          ...entry,
          responseId: candidateId,
        });
      }
    }
  }
  return out;
}

export function parseStreamModels(body: string): ReplyModelInfo[] {
  if (!body || typeof body !== "string") return [];
  const out: ReplyModelInfo[] = [];
  const seen = new Set<string>();
  for (const { raw } of extractWrbPayloads(body)) {
    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!Array.isArray(payload)) continue;
    // StreamGenerate payloads often carry [c_id, r_id] at payload[1]
    const responseId = normalizeResponseId(Array.isArray(payload[1]) ? payload[1][1] : undefined);
    if (!responseId || seen.has(responseId)) continue;
    let modelName: string | undefined;
    let modelSlug: string | undefined;
    let modelId: string | undefined;
    const stack: unknown[] = [payload];
    let steps = 0;
    while (stack.length && steps < 400) {
      steps++;
      const cur = stack.pop();
      if (!Array.isArray(cur)) continue;
      if (!modelSlug) {
        const slug = cur.find((x) => typeof x === "string" && /^gemini-[a-z0-9.-]{2,40}$/i.test(x)) as string | undefined;
        if (slug) modelSlug = slug;
      }
      if (!modelName && typeof cur[21] === "string" && cur[21].length > 0 && cur[21].length <= 60 && typeof cur[14] === "string" && HEX_ID.test(cur[14])) {
        modelName = cur[21].trim();
        modelId = cur[14].toLowerCase();
        if (typeof cur[31] === "string" && cur[31].length <= 60) modelSlug = cur[31].trim();
      }
      for (const child of cur) {
        if (Array.isArray(child)) stack.push(child);
      }
    }
    if (modelName || modelSlug || modelId) {
      seen.add(responseId);
      out.push({ responseId, modelName, modelSlug, modelId });
    }
  }
  return out;
}

export function extractGraphqlJsonObjects(body: string): unknown[] {
  if (!body || typeof body !== "string") return [];
  const clean = body.replace(/^\)\]\}'\s*/, "").trim();
  if (!clean) return [];
  try {
    const parsed = JSON.parse(clean);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    /* fall through to streaming / chunked top-level object scan */
  }
  const out: unknown[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === "}") {
      if (depth > 0) {
        depth--;
        if (depth === 0 && start >= 0) {
          const slice = clean.slice(start, i + 1);
          start = -1;
          try {
            out.push(JSON.parse(slice));
          } catch {
            /* ignore malformed fragment */
          }
        }
      }
    }
  }
  return out;
}

export function parseGraphqlModelsPayload(body: string): ModelCaptureResult {
  const replies: ReplyModelInfo[] = [];
  const catalog: Array<[string, string]> = [];
  const seenCatalog = new Set<string>();
  const roots = extractGraphqlJsonObjects(body);
  if (!roots.length) return { replies, catalog };

  const pushReplyIds = (
    ids: Iterable<string>,
    modelName?: string,
    modelId?: string,
    modelSlug?: string,
    thinkingLevel?: string,
  ) => {
    if (!modelName && !modelId && !modelSlug) return;
    for (const rawId of ids) {
      const rid = normalizeResponseId(rawId);
      if (!rid) continue;
      replies.push({ responseId: rid, modelName, modelId, modelSlug, thinkingLevel });
    }
  };

  const stack: unknown[] = [...roots];
  let steps = 0;
  while (stack.length && steps < 25_000) {
    steps++;
    const cur = stack.pop();
    if (!cur || typeof cur !== "object") continue;
    if (Array.isArray(cur)) {
      for (let i = cur.length - 1; i >= 0; i--) {
        if (cur[i] && typeof cur[i] === "object") stack.push(cur[i]);
      }
      continue;
    }
    const obj = cur as Record<string, any>;

    // 1. Catalog entry (`bardModeConfigs` item or `assistant_lamda_ClientBardModeConfig`)
    if (
      typeof obj.id === "string" &&
      HEX_ID.test(obj.id) &&
      (typeof obj.fullModeName === "string" ||
        typeof obj.modeName === "string" ||
        typeof obj.titleForPicker === "string" ||
        (obj.__typename === "assistant_lamda_ClientBardModeConfig" && typeof obj.title === "string"))
    ) {
      const key = obj.id.trim().toLowerCase();
      const label =
        cleanShortString(obj.fullModeName) ??
        cleanShortString(obj.modeName) ??
        cleanShortString(obj.titleForPicker) ??
        cleanShortString(obj.title);
      if (label && !HEX_ID.test(label) && !seenCatalog.has(key)) {
        seenCatalog.add(key);
        catalog.push([key, label]);
      }
    }

    // 2. Turn object with nested `response` (`assistant_lamda_ClientConversationTurn` / GraphQL turn node)
    const resp = obj.response && typeof obj.response === "object" && !Array.isArray(obj.response) ? obj.response : null;
    if (resp) {
      const modelName = cleanShortString(resp.modelAttributionName) ?? cleanShortString(resp.modelName);
      const rawBardModeId = [resp.responseBardModeId, obj.request?.bardModeId].find(
        (v) => typeof v === "string" && HEX_ID.test(v),
      ) as string | undefined;
      const modelId = rawBardModeId?.toLowerCase();
      const rawThinkingLevel = normalizeThinkingLevel(
        resp.thinkingLevel ?? resp.appliedThinkingLevel ?? obj.request?.thinkingLevel,
      );
      const thinkingLevel = isNonThinkingStandardSuppression({
        modelName,
        resolvedModeCategory: cleanShortString(resp.resolvedModeCategory),
        thinkingLevel: rawThinkingLevel,
      })
        ? undefined
        : rawThinkingLevel;
      if (modelName || modelId) {
        const candidateIds = new Set<string>();
        const addIf = (v: unknown) => {
          if (typeof v === "string" && v) {
            const norm = normalizeResponseId(v);
            if (norm) candidateIds.add(norm);
          }
        };
        addIf(obj.currentTurnIdentifiers?.requestId);
        addIf(obj.requestId);
        addIf(obj.turnId);
        addIf(obj.oxygenTurn?.id);
        addIf(obj.oxygenTurn?.oxTurnId);
        if (typeof obj.id === "string") {
          for (const gid of extractIdsFromGrf1(obj.id)) candidateIds.add(gid);
        }
        addIf(resp.selectedResponseId);
        if (Array.isArray(resp.modelResponses)) {
          for (const mr of resp.modelResponses) addIf(mr?.responseId);
        }
        pushReplyIds(candidateIds, modelName, modelId, undefined, thinkingLevel);
      }
    }

    // 3. Direct response / streaming event object carrying `modelAttributionName` or `responseBardModeId`
    if (typeof obj.modelAttributionName === "string" || typeof obj.responseBardModeId === "string") {
      const modelName = cleanShortString(obj.modelAttributionName);
      const modelId =
        typeof obj.responseBardModeId === "string" && HEX_ID.test(obj.responseBardModeId)
          ? obj.responseBardModeId.toLowerCase()
          : undefined;
      const rawThinkingLevel = normalizeThinkingLevel(obj.thinkingLevel ?? obj.appliedThinkingLevel);
      const thinkingLevel = isNonThinkingStandardSuppression({
        modelName,
        resolvedModeCategory: cleanShortString(obj.resolvedModeCategory),
        thinkingLevel: rawThinkingLevel,
      })
        ? undefined
        : rawThinkingLevel;
      if (modelName || modelId) {
        const directIds = new Set<string>();
        for (const v of [obj.requestId, obj.turnId, obj.selectedResponseId, obj.responseId, obj.id]) {
          if (typeof v === "string" && v) {
            const norm = normalizeResponseId(v);
            if (norm) directIds.add(norm);
          }
        }
        if (Array.isArray(obj.modelResponses)) {
          for (const mr of obj.modelResponses) {
            if (typeof mr?.responseId === "string") {
              const norm = normalizeResponseId(mr.responseId);
              if (norm) directIds.add(norm);
            }
          }
        }
        pushReplyIds(directIds, modelName, modelId, undefined, thinkingLevel);
      }
    }

    for (const val of Object.values(obj)) {
      if (val && typeof val === "object") stack.push(val);
    }
  }

  return { replies, catalog };
}

export function parseModelsFromResponse(url: string, body: string): ModelCaptureResult {
  const replies: ReplyModelInfo[] = [];
  const catalog: Array<[string, string]> = [];
  if (!url || !body) return { replies, catalog };

  if (url.includes("batchexecute")) {
    for (const { rpcid, raw } of extractWrbPayloads(body)) {
      if (rpcid !== "hNvQHb" && rpcid !== "otAQ7b") continue;
      let payload: unknown;
      try {
        payload = JSON.parse(raw);
      } catch {
        continue;
      }
      if (rpcid === "hNvQHb") replies.push(...parseConversationModelsPayload(payload));
      else if (rpcid === "otAQ7b") catalog.push(...parseModelCatalogPayload(payload));
    }
    return { replies, catalog };
  }

  if (/\/graphql\/|ExecuteGraphqlHttp|executeGraphqlStream/i.test(url)) {
    return parseGraphqlModelsPayload(body);
  }

  if (/StreamGenerate|processSession/i.test(url)) {
    replies.push(...parseStreamModels(body));
  }
  return { replies, catalog };
}

export function resolveModelLabel(
  info: ReplyModelInfo | null | undefined,
  catalog: ReadonlyMap<string, string>,
  format: ModelLabelFormat = "name",
  showThinkingLevel = true,
): string | null {
  if (!info) return null;
  const rawName =
    info.modelName || (info.modelId ? catalog.get(info.modelId.toLowerCase()) : undefined) || info.modelSlug;
  if (!rawName) return null;
  const suppressStandard = isNonThinkingStandardSuppression({
    modelName: rawName,
    modelSlug: info.modelSlug,
    thinkingLevel: info.thinkingLevel,
  });
  const effectiveLevel = suppressStandard ? undefined : info.thinkingLevel;
  const effectiveLabel = suppressStandard ? undefined : info.thinkingLevelLabel;
  const fullEffort = formatThinkingLevel(effectiveLevel, effectiveLabel);
  const effort = showThinkingLevel ? fullEffort : null;
  const { baseName: name } = stripModelThinkingSuffix(rawName, {
    thinkingLevel: effectiveLevel,
    thinkingLevelLabel: fullEffort ?? effectiveLabel,
    stripBareToken: Boolean(effectiveLevel || effectiveLabel),
  });
  if (format === "used") return effort ? `Used ${name} (${effort}) model` : `Used ${name} model`;
  if (format === "slug") {
    const base = info.modelSlug
      ? stripModelThinkingSuffix(info.modelSlug, {
          thinkingLevel: info.thinkingLevel,
          thinkingLevelLabel: fullEffort ?? info.thinkingLevelLabel,
        }).baseName
      : name;
    return effort ? `${base} · ${effort}` : base;
  }
  return effort ? `${name} · ${effort}` : name;
}

// Shared module-level cache (backed by bounded localStorage LRU) so captures survive reloads & SPA cache hits.
const PERSIST_KEY = "ggpp:responseModel:cache:v1";
const MAX_PERSISTED_REPLIES = 600;
const MAX_PERSISTED_CATALOG = 96;
const replyMap = new Map<string, ReplyModelInfo>();
const catalogMap = new Map<string, string>();
let storageHydrated = false;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function hydrateModelStoreOnce(): void {
  if (storageHydrated) return;
  storageHydrated = true;
  let dirty = false;
  try {
    if (typeof localStorage === "undefined" || typeof localStorage?.getItem !== "function") return;
    const raw = localStorage.getItem(PERSIST_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as {
      catalog?: Array<[string, string]>;
      replies?: ReplyModelInfo[];
    };
    if (Array.isArray(parsed?.catalog)) {
      for (const pair of parsed.catalog) {
        if (Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "string") {
          const k = pair[0].toLowerCase();
          if (!catalogMap.has(k)) catalogMap.set(k, pair[1]);
        }
      }
    }
    if (Array.isArray(parsed?.replies)) {
      for (const item of parsed.replies) {
        const rid = normalizeResponseId(item?.responseId);
        if (!rid || item?.inferred) continue;
        if (!replyMap.has(rid)) {
          const rawModelName = cleanShortString(item.modelName);
          const rawModelSlug = cleanShortString(item.modelSlug);
          const rawNormLevel = normalizeThinkingLevel(item.thinkingLevel);
          const rawCleanLabel = cleanShortString(item.thinkingLevelLabel, 40);
          const suppressStandard = isNonThinkingStandardSuppression({
            modelName: rawModelName,
            modelSlug: rawModelSlug,
            thinkingLevel: rawNormLevel,
          });
          const normLevel = suppressStandard ? undefined : rawNormLevel;
          const cleanLabel = suppressStandard ? undefined : rawCleanLabel;
          if (suppressStandard && (rawNormLevel || rawCleanLabel)) {
            dirty = true;
          }
          const healedName = rawModelName
            ? stripModelThinkingSuffix(rawModelName, {
                thinkingLevel: normLevel,
                thinkingLevelLabel: cleanLabel,
                stripBareToken: Boolean(normLevel || cleanLabel),
              }).baseName
            : undefined;
          if (rawModelName && healedName !== rawModelName) {
            dirty = true;
          }
          const validTimestampMs =
            typeof item.timestampMs === "number" &&
            Number.isFinite(item.timestampMs) &&
            item.timestampMs >= 100_000_000_000
              ? Math.round(item.timestampMs)
              : undefined;
          replyMap.set(rid, {
            responseId: rid,
            modelName: healedName,
            modelSlug: rawModelSlug,
            modelId: typeof item.modelId === "string" ? item.modelId.toLowerCase() : undefined,
            thinkingLevel: normLevel,
            thinkingLevelLabel: cleanLabel,
            ...(validTimestampMs !== undefined ? { timestampMs: validTimestampMs } : {}),
            inferred: false,
          });
        }
      }
    }
  } catch {
    /* ignore storage errors */
  }
  if (dirty) {
    schedulePersistModelStore();
  }
}

function schedulePersistModelStore(): void {
  if (persistTimer !== null) return;
  if (typeof localStorage === "undefined" || typeof localStorage?.setItem !== "function") return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      const confirmedReplies: ReplyModelInfo[] = [];
      for (const info of replyMap.values()) {
        if (!info.inferred && (info.modelName || info.modelId || info.modelSlug || info.timestampMs !== undefined)) {
          confirmedReplies.push(info);
        }
      }
      const trimmedReplies =
        confirmedReplies.length > MAX_PERSISTED_REPLIES
          ? confirmedReplies.slice(confirmedReplies.length - MAX_PERSISTED_REPLIES)
          : confirmedReplies;
      const catalogEntries = [...catalogMap.entries()];
      const trimmedCatalog =
        catalogEntries.length > MAX_PERSISTED_CATALOG
          ? catalogEntries.slice(catalogEntries.length - MAX_PERSISTED_CATALOG)
          : catalogEntries;
      localStorage.setItem(PERSIST_KEY, JSON.stringify({ catalog: trimmedCatalog, replies: trimmedReplies }));
    } catch {
      /* ignore quota / sandbox errors */
    }
  }, 250);
}

export function recordModelCapture(capture: ModelCaptureResult): boolean {
  hydrateModelStoreOnce();
  let changed = false;
  let persistableChanged = false;
  for (const [id, name] of capture.catalog ?? []) {
    const key = id.toLowerCase();
    if (catalogMap.get(key) !== name) {
      catalogMap.set(key, name);
      changed = true;
      persistableChanged = true;
    }
  }
  for (const item of capture.replies ?? []) {
    const rid = normalizeResponseId(item.responseId);
    if (!rid) continue;
    const prev = replyMap.get(rid);
    // Server-confirmed info always wins over inferred fallback; never overwrite confirmed with inferred.
    if (prev && !prev.inferred && item.inferred) continue;
    const upgradingFromInferred = Boolean(prev?.inferred && !item.inferred);
    const hasConfirmedIdentity = Boolean(item.modelName || item.modelId || item.modelSlug);
    const nextThinkingLevel =
      normalizeThinkingLevel(item.thinkingLevel) ?? (upgradingFromInferred ? undefined : prev?.thinkingLevel);
    const nextThinkingLabel =
      cleanShortString(item.thinkingLevelLabel, 40) ?? (upgradingFromInferred ? undefined : prev?.thinkingLevelLabel);
    const rawIncomingName = cleanShortString(item.modelName);
    const sanitizedIncomingName = rawIncomingName
      ? stripModelThinkingSuffix(rawIncomingName, {
          thinkingLevel: nextThinkingLevel,
          thinkingLevelLabel: nextThinkingLabel,
          stripBareToken: Boolean(item.inferred || nextThinkingLevel || nextThinkingLabel),
        }).baseName
      : undefined;
    const fallbackPrevName =
      upgradingFromInferred && hasConfirmedIdentity
        ? undefined
        : prev?.modelName
          ? stripModelThinkingSuffix(prev.modelName, {
              thinkingLevel: nextThinkingLevel,
              thinkingLevelLabel: nextThinkingLabel,
              stripBareToken: Boolean(prev.inferred || nextThinkingLevel || nextThinkingLabel),
            }).baseName
          : undefined;

    const resolvedName = sanitizedIncomingName ?? fallbackPrevName;
    const resolvedSlug = item.modelSlug ?? (upgradingFromInferred && hasConfirmedIdentity ? undefined : prev?.modelSlug);
    const suppressMergedStandard = isNonThinkingStandardSuppression({
      modelName: resolvedName,
      modelSlug: resolvedSlug,
      thinkingLevel: nextThinkingLevel,
    });

    const resolvedTimestampMs =
      typeof item.timestampMs === "number" &&
      Number.isFinite(item.timestampMs) &&
      item.timestampMs >= 100_000_000_000
        ? Math.round(item.timestampMs)
        : prev?.timestampMs;

    const merged: ReplyModelInfo = {
      responseId: rid,
      modelName: resolvedName,
      modelSlug: resolvedSlug,
      modelId: item.modelId?.toLowerCase() ?? prev?.modelId,
      thinkingLevel: suppressMergedStandard ? undefined : nextThinkingLevel,
      thinkingLevelLabel: suppressMergedStandard ? undefined : nextThinkingLabel,
      ...(resolvedTimestampMs !== undefined ? { timestampMs: resolvedTimestampMs } : {}),
      inferred: item.inferred ? (prev ? prev.inferred : true) : false,
    };
    if (
      !prev ||
      prev.modelName !== merged.modelName ||
      prev.modelSlug !== merged.modelSlug ||
      prev.modelId !== merged.modelId ||
      prev.thinkingLevel !== merged.thinkingLevel ||
      prev.thinkingLevelLabel !== merged.thinkingLevelLabel ||
      prev.timestampMs !== merged.timestampMs ||
      prev.inferred !== merged.inferred
    ) {
      if (prev) replyMap.delete(rid);
      replyMap.set(rid, merged);
      changed = true;
      if (!merged.inferred) persistableChanged = true;
    }
  }
  if (persistableChanged) schedulePersistModelStore();
  return changed;
}

export function getReplyModel(responseId: string | null | undefined): ReplyModelInfo | undefined {
  hydrateModelStoreOnce();
  const rid = normalizeResponseId(responseId);
  return rid ? replyMap.get(rid) : undefined;
}

export function getModelCatalog(): ReadonlyMap<string, string> {
  hydrateModelStoreOnce();
  return catalogMap;
}

export function clearModelStoreForTest() {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  storageHydrated = true;
  replyMap.clear();
  catalogMap.clear();
  try {
    localStorage?.removeItem?.(PERSIST_KEY);
  } catch {
    /* ignore */
  }
}
