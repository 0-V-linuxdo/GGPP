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
  /** True when inferred from the active picker rather than confirmed by server RPC. */
  inferred?: boolean;
}

export interface ModelCaptureResult {
  replies: ReplyModelInfo[];
  catalog: Array<[string, string]>;
}

export type ModelLabelFormat = "name" | "used" | "slug";

const HEX_ID = /^[0-9a-f]{12,}$/i;
const RESP_ID = /r_([0-9a-f]{8,})/i;
const BARE_HEX = /^([0-9a-f]{12,})$/i;

export function normalizeResponseId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  const m = s.match(RESP_ID);
  if (m) return `r_${m[1].toLowerCase()}`;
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
    if (modelName || modelSlug || modelId) {
      out.push({ responseId, modelName, modelSlug, modelId });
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

  if (/StreamGenerate|processSession/i.test(url)) {
    replies.push(...parseStreamModels(body));
  }
  return { replies, catalog };
}

export function resolveModelLabel(
  info: ReplyModelInfo | null | undefined,
  catalog: ReadonlyMap<string, string>,
  format: ModelLabelFormat = "name",
): string | null {
  if (!info) return null;
  const name = info.modelName || (info.modelId ? catalog.get(info.modelId.toLowerCase()) : undefined) || info.modelSlug;
  if (!name) return null;
  if (format === "used") return `Used ${name} model`;
  if (format === "slug") return info.modelSlug || name;
  return name;
}

// Shared module-level cache so captures arriving before SiteReady are never lost.
const replyMap = new Map<string, ReplyModelInfo>();
const catalogMap = new Map<string, string>();

export function recordModelCapture(capture: ModelCaptureResult): boolean {
  let changed = false;
  for (const [id, name] of capture.catalog ?? []) {
    const key = id.toLowerCase();
    if (catalogMap.get(key) !== name) {
      catalogMap.set(key, name);
      changed = true;
    }
  }
  for (const item of capture.replies ?? []) {
    const rid = normalizeResponseId(item.responseId);
    if (!rid) continue;
    const prev = replyMap.get(rid);
    // Server-confirmed info always wins over inferred fallback; never overwrite confirmed with inferred.
    if (prev && !prev.inferred && item.inferred) continue;
    const merged: ReplyModelInfo = {
      responseId: rid,
      modelName: item.modelName ?? prev?.modelName,
      modelSlug: item.modelSlug ?? prev?.modelSlug,
      modelId: item.modelId?.toLowerCase() ?? prev?.modelId,
      inferred: item.inferred ? (prev ? prev.inferred : true) : false,
    };
    if (
      !prev ||
      prev.modelName !== merged.modelName ||
      prev.modelSlug !== merged.modelSlug ||
      prev.modelId !== merged.modelId ||
      prev.inferred !== merged.inferred
    ) {
      replyMap.set(rid, merged);
      changed = true;
    }
  }
  return changed;
}

export function getReplyModel(responseId: string | null | undefined): ReplyModelInfo | undefined {
  const rid = normalizeResponseId(responseId);
  return rid ? replyMap.get(rid) : undefined;
}

export function getModelCatalog(): ReadonlyMap<string, string> {
  return catalogMap;
}

export function clearModelStoreForTest() {
  replyMap.clear();
  catalogMap.clear();
}
