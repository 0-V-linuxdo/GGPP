import { eventElement } from "../../../../src/lib/dom";
import { extractWrbPayloads, normalizeResponseId } from "../responseModel/parseModelInfo";
import {
  findExactReactFiber,
  getPageWindow,
  isArrayLikeList,
  readOwnKeysCrossRealm,
} from "./islandTurnSource";

export type QuickReplyKind =
  | "followUp"
  | "elicitation"
  | "legacyFollowUp"
  | "legacyReplyChip";

export interface QuickReplyMatch {
  kind: QuickReplyKind;
  button: HTMLElement;
  container: HTMLElement;
  query: string;
  label: string;
  queryIntent?: string;
}

export interface CapturedQuickReplyEntry {
  kind: "followUp" | "elicitation";
  label: string;
  query: string;
  groupMessage?: string;
  queryIntent?: string;
  responseId?: string;
  capturedAt: number;
}

const QUICK_REPLY_STORAGE_KEY = "ggpp:quickReply:cache:v1";
const MAX_CAPTURED_QUICK_REPLIES = 240;
const capturedQuickReplies: CapturedQuickReplyEntry[] = [];
let hydratedStorageCache = false;
let lastScannedScriptCount = -1;

function normalizeQuickReplyLookupText(raw: string | null | undefined): string {
  return String(raw ?? "")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeHtmlEntities(raw: string): string {
  if (!raw || !raw.includes("&")) return raw;
  return raw
    .replace(/&quot;|&#34;|&#x22;/gi, '"')
    .replace(/&apos;|&#39;|&#x27;/gi, "'")
    .replace(/&lt;|&#60;|&#x3c;/gi, "<")
    .replace(/&gt;|&#62;|&#x3e;/gi, ">")
    .replace(/&amp;|&#38;|&#x26;/gi, "&");
}

function hydrateQuickReplyCacheFromStorage(): void {
  if (hydratedStorageCache) return;
  hydratedStorageCache = true;
  const loadFrom = (storage: Storage | null | undefined) => {
    if (!storage || typeof storage.getItem !== "function") return;
    try {
      const raw = storage.getItem(QUICK_REPLY_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      for (const item of parsed) {
        if (
          item &&
          typeof item === "object" &&
          (item.kind === "followUp" || item.kind === "elicitation") &&
          typeof item.label === "string" &&
          typeof item.query === "string" &&
          item.label.trim() &&
          item.query.trim()
        ) {
          upsertCapturedQuickReply({
            kind: item.kind,
            label: item.label.trim(),
            query: item.query.trim(),
            ...(typeof item.groupMessage === "string" && item.groupMessage.trim()
              ? { groupMessage: item.groupMessage.trim() }
              : {}),
            ...(typeof item.queryIntent === "string" && item.queryIntent.trim()
              ? { queryIntent: item.queryIntent.trim() }
              : {}),
            ...(typeof item.responseId === "string" && item.responseId.trim()
              ? { responseId: normalizeResponseId(item.responseId) ?? item.responseId.trim() }
              : {}),
            capturedAt: typeof item.capturedAt === "number" ? item.capturedAt : Date.now(),
          });
        }
      }
    } catch {
      /* ignore storage errors */
    }
  };
  try {
    if (typeof sessionStorage !== "undefined") loadFrom(sessionStorage);
  } catch {}
  try {
    if (typeof localStorage !== "undefined") loadFrom(localStorage);
  } catch {}
}

function persistQuickReplyCacheToStorage(): void {
  const payload = JSON.stringify(capturedQuickReplies.slice(-MAX_CAPTURED_QUICK_REPLIES));
  try {
    if (typeof sessionStorage !== "undefined" && typeof sessionStorage?.setItem === "function") {
      sessionStorage.setItem(QUICK_REPLY_STORAGE_KEY, payload);
    }
  } catch {}
  try {
    if (typeof localStorage !== "undefined" && typeof localStorage?.setItem === "function") {
      localStorage.setItem(QUICK_REPLY_STORAGE_KEY, payload);
    }
  } catch {}
}

function upsertCapturedQuickReply(entry: CapturedQuickReplyEntry): boolean {
  const normLabel = normalizeQuickReplyLookupText(entry.label);
  const normQuery = entry.query.trim();
  if (!normLabel || !normQuery) return false;
  const normRespId = entry.responseId ? (normalizeResponseId(entry.responseId) ?? entry.responseId) : undefined;
  const normGroup = entry.groupMessage ? normalizeQuickReplyLookupText(entry.groupMessage) : undefined;

  const existingIdx = capturedQuickReplies.findIndex(
    (x) =>
      x.kind === entry.kind &&
      normalizeQuickReplyLookupText(x.label) === normLabel &&
      x.query.trim() === normQuery &&
      (x.responseId ?? undefined) === normRespId,
  );
  const normalized: CapturedQuickReplyEntry = {
    kind: entry.kind,
    label: entry.label.trim(),
    query: normQuery,
    ...(normGroup ? { groupMessage: normGroup } : {}),
    ...(entry.queryIntent ? { queryIntent: entry.queryIntent.trim() } : {}),
    ...(normRespId ? { responseId: normRespId } : {}),
    capturedAt: entry.capturedAt || Date.now(),
  };
  if (existingIdx >= 0) {
    capturedQuickReplies.splice(existingIdx, 1);
  }
  capturedQuickReplies.push(normalized);
  if (capturedQuickReplies.length > MAX_CAPTURED_QUICK_REPLIES) {
    capturedQuickReplies.splice(0, capturedQuickReplies.length - MAX_CAPTURED_QUICK_REPLIES);
  }
  return true;
}

export function recordQuickReplyCaptures(entries: readonly CapturedQuickReplyEntry[]): number {
  if (!Array.isArray(entries) || entries.length === 0) return 0;
  hydrateQuickReplyCacheFromStorage();
  let added = 0;
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    if (upsertCapturedQuickReply(entry)) added++;
  }
  if (added > 0) {
    persistQuickReplyCacheToStorage();
  }
  return added;
}

export function clearQuickReplyCapturesForTest(): void {
  capturedQuickReplies.length = 0;
  hydratedStorageCache = true;
  lastScannedScriptCount = -1;
  try {
    sessionStorage?.removeItem?.(QUICK_REPLY_STORAGE_KEY);
  } catch {}
  try {
    localStorage?.removeItem?.(QUICK_REPLY_STORAGE_KEY);
  } catch {}
}

function parseXmlAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z_][\w:-]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/g;
  for (const m of attrText.matchAll(attrRe)) {
    const name = m[1].toLowerCase();
    const rawVal = m[2] ?? m[3] ?? "";
    const unescaped = rawVal
      .replace(/\\"/g, '"')
      .replace(/\\'/g, "'")
      .replace(/\\n/g, "\n")
      .replace(/\\t/g, "\t")
      .replace(/\\\\/g, "\\");
    attrs[name] = decodeHtmlEntities(unescaped).trim();
  }
  return attrs;
}

function extractTagsFromPlainText(
  text: string,
  responseId: string | undefined,
  now: number,
  out: CapturedQuickReplyEntry[],
): void {
  if (!text || (!text.includes("<FollowUp") && !text.includes("<Elicitation"))) return;

  const followUpRe = /<FollowUp\b([^>]*?)\/?>/gi;
  for (const m of text.matchAll(followUpRe)) {
    const attrs = parseXmlAttributes(m[1] ?? "");
    const label = attrs.label ?? "";
    const query = attrs.query ?? attrs.prompt ?? "";
    const queryIntent = attrs.queryintent ?? attrs["query-intent"];
    if (label && query && !isBlockedQueryIntent(queryIntent)) {
      out.push({
        kind: "followUp",
        label,
        query,
        ...(queryIntent ? { queryIntent } : {}),
        ...(responseId ? { responseId } : {}),
        capturedAt: now,
      });
    }
  }

  const groupRe = /<ElicitationsGroup\b([^>]*)>([\s\S]*?)<\/ElicitationsGroup>/gi;
  const consumedSpans: Array<[number, number]> = [];
  for (const gm of text.matchAll(groupRe)) {
    const start = gm.index ?? -1;
    if (start >= 0) consumedSpans.push([start, start + gm[0].length]);
    const groupAttrs = parseXmlAttributes(gm[1] ?? "");
    const groupMessage = groupAttrs.message ?? groupAttrs.label ?? "";
    const body = gm[2] ?? "";
    const itemRe = /<Elicitation\b([^>]*?)\/?>/gi;
    for (const im of body.matchAll(itemRe)) {
      const attrs = parseXmlAttributes(im[1] ?? "");
      const label = attrs.label ?? "";
      const query = attrs.query ?? attrs.prompt ?? "";
      const queryIntent = attrs.queryintent ?? attrs["query-intent"];
      if (label && query && !isBlockedQueryIntent(queryIntent)) {
        out.push({
          kind: "elicitation",
          label,
          query,
          ...(groupMessage ? { groupMessage } : {}),
          ...(queryIntent ? { queryIntent } : {}),
          ...(responseId ? { responseId } : {}),
          capturedAt: now,
        });
      }
    }
  }

  const singleElicitationRe = /<Elicitation\b([^>]*?)\/?>/gi;
  for (const im of text.matchAll(singleElicitationRe)) {
    const idx = im.index ?? -1;
    if (idx >= 0 && consumedSpans.some(([s, e]) => idx >= s && idx < e)) continue;
    const attrs = parseXmlAttributes(im[1] ?? "");
    const label = attrs.label ?? "";
    const query = attrs.query ?? attrs.prompt ?? "";
    const queryIntent = attrs.queryintent ?? attrs["query-intent"];
    if (label && query && !isBlockedQueryIntent(queryIntent)) {
      out.push({
        kind: "elicitation",
        label,
        query,
        ...(queryIntent ? { queryIntent } : {}),
        ...(responseId ? { responseId } : {}),
        capturedAt: now,
      });
    }
  }
}

function unescapeRawWireSlice(raw: string): string {
  let s = raw;
  for (let pass = 0; pass < 3; pass++) {
    if (!s.includes("\\")) break;
    const next = s
      .replace(/\\\\u003[cC]/g, "<")
      .replace(/\\u003[cC]/g, "<")
      .replace(/\\\\u003[eE]/g, ">")
      .replace(/\\u003[eE]/g, ">")
      .replace(/\\\\u003[dD]/g, "=")
      .replace(/\\u003[dD]/g, "=")
      .replace(/\\\\u0026/g, "&")
      .replace(/\\u0026/g, "&")
      .replace(/\\\\u0027/g, "'")
      .replace(/\\u0027/g, "'")
      .replace(/\\\\u0022/g, '"')
      .replace(/\\u0022/g, '"')
      .replace(/\\\\"/g, '"')
      .replace(/\\"/g, '"')
      .replace(/\\\\n/g, "\n")
      .replace(/\\n/g, "\n");
    if (next === s) break;
    s = next;
  }
  return s;
}

/**
 * Extract `<FollowUp>` and `<Elicitation>` prompt mappings (paired with `r_<hex>` / `rc_<hex>` response IDs)
 * from Gemini `batchexecute` (`hNvQHb`), `StreamGenerate`, `processSession`, and GraphQL RPC payloads.
 */
export function parseQuickRepliesFromRpcText(rawText: string, now = Date.now()): CapturedQuickReplyEntry[] {
  if (
    !rawText ||
    typeof rawText !== "string" ||
    !/FollowUp|Elicitation|followUpPrompt/i.test(rawText)
  ) {
    return [];
  }

  const out: CapturedQuickReplyEntry[] = [];
  let parsedStructured = false;

  const walkNode = (node: unknown, inheritedRespId: string | undefined, budget: { left: number }): void => {
    if (budget.left <= 0 || node == null) return;
    budget.left--;

    if (typeof node === "string") {
      if (node.includes("<FollowUp") || node.includes("<Elicitation")) {
        extractTagsFromPlainText(node, inheritedRespId, now, out);
      } else if (/\\u003[cC](?:FollowUp|Elicitation)/i.test(node)) {
        extractTagsFromPlainText(unescapeRawWireSlice(node), inheritedRespId, now, out);
      }
      return;
    }

    if (Array.isArray(node)) {
      let localRespId = inheritedRespId;
      for (let i = 0; i < Math.min(node.length, 12); i++) {
        const v = node[i];
        if (typeof v === "string" && v.length <= 96 && /^(?:r|rc)_[0-9a-f]{8,}$/i.test(v.trim())) {
          const norm = normalizeResponseId(v);
          if (norm?.startsWith("r_")) {
            localRespId = norm;
            break;
          } else if (norm && !localRespId) {
            localRespId = norm;
          }
        } else if (Array.isArray(v) && v.length <= 4 && typeof v[0] === "string" && /^r_[0-9a-f]{8,}$/i.test(v[0])) {
          localRespId = normalizeResponseId(v[0]) ?? localRespId;
          break;
        }
      }
      for (let i = 0; i < node.length && budget.left > 0; i++) {
        walkNode(node[i], localRespId, budget);
      }
      return;
    }

    if (typeof node === "object") {
      const obj = node as Record<string, any>;
      let localRespId = inheritedRespId;
      for (const idField of ["responseId", "turnId", "id", "__id"]) {
        if (typeof obj[idField] === "string") {
          const cand = normalizeResponseId(obj[idField]);
          if (cand) {
            localRespId = cand;
            break;
          }
        }
      }
      const fup = extractFollowUpFromObject(obj);
      if (fup && fup.query && !isBlockedQueryIntent(fup.queryIntent)) {
        out.push({
          kind: "followUp",
          label: fup.label || "Yes",
          query: fup.query,
          ...(fup.queryIntent ? { queryIntent: fup.queryIntent } : {}),
          ...(localRespId ? { responseId: localRespId } : {}),
          capturedAt: now,
        });
      }
      const elics = extractElicitationEntriesFromValue(obj);
      if (elics) {
        const groupMsg =
          typeof obj.message === "string"
            ? obj.message.trim()
            : typeof obj.message?.text === "string"
              ? obj.message.text.trim()
              : undefined;
        for (const e of elics) {
          if (e.label && e.query && !isBlockedQueryIntent(e.queryIntent)) {
            out.push({
              kind: "elicitation",
              label: e.label,
              query: e.query,
              ...(groupMsg ? { groupMessage: groupMsg } : {}),
              ...(e.queryIntent ? { queryIntent: e.queryIntent } : {}),
              ...(localRespId ? { responseId: localRespId } : {}),
              capturedAt: now,
            });
          }
        }
      }
      for (const val of Object.values(obj)) {
        if (budget.left <= 0) break;
        walkNode(val, localRespId, budget);
      }
    }
  };

  const wrbPayloads = extractWrbPayloads(rawText);
  if (wrbPayloads.length > 0) {
    const budget = { left: 35_000 };
    for (const p of wrbPayloads) {
      try {
        const inner = JSON.parse(p.raw);
        parsedStructured = true;
        walkNode(inner, undefined, budget);
      } catch {
        /* fallback below */
      }
    }
  } else {
    const trimmed = rawText.replace(/^\)\]\}'\s*/, "").trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      const budget = { left: 35_000 };
      for (const line of trimmed.split(/\r?\n/)) {
        const l = line.trim();
        if (!l.startsWith("{") && !l.startsWith("[")) continue;
        try {
          const parsed = JSON.parse(l);
          parsedStructured = true;
          walkNode(parsed, undefined, budget);
        } catch {
          /* fallback below */
        }
      }
    }
  }

  // Raw wire fallback (handles partial mid-stream chunks or inline SSR `<script>` blocks)
  if (!parsedStructured || out.length === 0) {
    const tagHitRe = /(?:\\+u003[cC]|<)(?:FollowUp|ElicitationsGroup|Elicitation)\b/gi;
    for (const hit of rawText.matchAll(tagHitRe)) {
      const idx = hit.index ?? 0;
      const prefixSlice = rawText.slice(Math.max(0, idx - 4000), idx);
      let nearRespId: string | undefined;
      for (const rm of prefixSlice.matchAll(/\b(r|rc)_([0-9a-f]{8,})\b/gi)) {
        const cand = `${rm[1].toLowerCase()}_${rm[2].toLowerCase()}`;
        if (cand.startsWith("r_") || !nearRespId) nearRespId = cand;
      }
      const windowSlice = unescapeRawWireSlice(rawText.slice(idx, Math.min(rawText.length, idx + 4500)));
      extractTagsFromPlainText(windowSlice, nearRespId, now, out);
    }
  }

  return out;
}

function scanInlineDocumentScriptsOnce(doc?: Document | null): void {
  const d = doc ?? (typeof document !== "undefined" ? document : null);
  if (!d || typeof d.querySelectorAll !== "function") return;
  const scripts = d.querySelectorAll("script");
  if (scripts.length === lastScannedScriptCount) return;
  lastScannedScriptCount = scripts.length;
  for (const s of Array.from(scripts)) {
    const txt = s.textContent ?? "";
    if (!txt || !/FollowUp|Elicitation|followUpPrompt/i.test(txt)) continue;
    const entries = parseQuickRepliesFromRpcText(txt);
    if (entries.length > 0) recordQuickReplyCaptures(entries);
  }
}

function resolveEnclosingDomResponseId(el: Element | null | undefined): string | undefined {
  let cur: Element | null = el ?? null;
  let steps = 0;
  while (cur && steps < 22) {
    steps++;
    for (const attr of ["data-response-id", "data-model-response-turn-id", "data-turn-id", "id"]) {
      const val = cur.getAttribute?.(attr);
      if (val) {
        const norm = normalizeResponseId(val);
        if (norm) return norm;
      }
    }
    if (
      cur.matches?.(
        "model-response, [data-test-id='model-response'], [data-testid='model-response'], .conversation-container",
      ) &&
      typeof cur.querySelector === "function"
    ) {
      const childWithId = cur.querySelector(
        "[data-response-id], [data-model-response-turn-id], message-content[id], [id^='model-response-message-content']",
      );
      if (childWithId) {
        for (const attr of ["data-response-id", "data-model-response-turn-id", "id"]) {
          const norm = normalizeResponseId(childWithId.getAttribute(attr));
          if (norm) return norm;
        }
      }
      break;
    }
    cur = cur.parentElement;
  }
  return undefined;
}

export function lookupCapturedQuickReply(opts: {
  kind?: "followUp" | "elicitation";
  label?: string | null;
  groupMessage?: string | null;
  responseId?: string | null;
  doc?: Document | null;
}): CapturedQuickReplyEntry | null {
  hydrateQuickReplyCacheFromStorage();
  const normLabel = normalizeQuickReplyLookupText(opts.label);
  const normGroup = normalizeQuickReplyLookupText(opts.groupMessage);
  const normRespId = opts.responseId ? (normalizeResponseId(opts.responseId) ?? opts.responseId) : undefined;

  const findInMemory = (): CapturedQuickReplyEntry | null => {
    if (!capturedQuickReplies.length) return null;
    const pool = opts.kind
      ? capturedQuickReplies.filter((e) => e.kind === opts.kind)
      : capturedQuickReplies;
    if (!pool.length) return null;

    if (normRespId && normLabel) {
      for (let i = pool.length - 1; i >= 0; i--) {
        const e = pool[i];
        if (e.responseId === normRespId && normalizeQuickReplyLookupText(e.label) === normLabel) {
          return e;
        }
      }
    }
    if (normGroup && normLabel) {
      for (let i = pool.length - 1; i >= 0; i--) {
        const e = pool[i];
        if (
          e.groupMessage &&
          normalizeQuickReplyLookupText(e.groupMessage) === normGroup &&
          normalizeQuickReplyLookupText(e.label) === normLabel
        ) {
          return e;
        }
      }
    }
    if (normLabel) {
      const lower = normLabel.toLowerCase();
      for (let i = pool.length - 1; i >= 0; i--) {
        const e = pool[i];
        const elbl = normalizeQuickReplyLookupText(e.label);
        if (elbl === normLabel || elbl.toLowerCase() === lower) {
          return e;
        }
      }
    }
    if (normRespId && opts.kind === "followUp") {
      const forResp = pool.filter((e) => e.responseId === normRespId);
      if (forResp.length === 1) return forResp[0];
    }
    return null;
  };

  const direct = findInMemory();
  if (direct) return direct;
  scanInlineDocumentScriptsOnce(opts.doc);
  return findInMemory();
}

const PROBE_ATTR = "data-ggpp-quickreply-probe";

const EXCLUDED_ANCESTOR_SEL = [
  "#ggpp-layer",
  "[data-chat-composer-dock]",
  "input-container",
  "input-area-v2",
  "[data-testid='chat-response-action-bar']",
  "[data-test-id='chat-response-action-bar']",
  "message-actions",
  "[data-test-id='deep-research-confirmation']",
  "[data-testid='deep-research-confirmation']",
  "[data-test-id='live-prompt-card']",
  "[data-testid='live-prompt-card']",
  "[data-test-id='artifact-entry-chip']",
  "[data-testid='artifact-entry-chip']",
  "[data-testid='questionnaire']",
  "[data-test-id='questionnaire']",
  "[role='dialog']",
  "[role='alertdialog']",
  "[role='menu']",
  "[role='listbox']",
  "a[href]",
  "code-block",
  "pre",
  "immersive-panel",
  "mcp-tool-ui-frame",
].join(", ");

const NON_PROMPT_QUERY_INTENTS = new Set([
  "PERSONAL_CONTEXT_JIT_DISMISS",
  "PERSONAL_CONTEXT_JIT_UPGRADE",
  "BUSINESS_HOME_CREATION",
]);

function isBlockedQueryIntent(intent: string | undefined): boolean {
  if (!intent) return false;
  return NON_PROMPT_QUERY_INTENTS.has(intent.trim().toUpperCase());
}

function cleanButtonVisibleLabel(el: Element): string {
  const cloneText: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      cloneText.push(node.nodeValue ?? "");
      return;
    }
    if (node.nodeType !== 1) return;
    const elem = node as Element;
    const tag = elem.tagName?.toLowerCase?.() ?? "";
    if (
      tag === "mat-icon" ||
      tag === "svg" ||
      elem.getAttribute?.("aria-hidden") === "true" ||
      elem.classList?.contains?.("google-symbols") ||
      elem.classList?.contains?.("material-symbols-outlined")
    ) {
      return;
    }
    const children = elem.childNodes;
    for (let i = 0; i < children.length; i++) {
      walk(children[i]);
    }
  };
  walk(el);
  const joined = cloneText
    .join(" ")
    .replace(/\bprompt_suggestion\b/gi, "")
    .replace(/\bsubdirectory_arrow_right\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (joined) return joined;
  return (el.textContent ?? "")
    .replace(/\bprompt_suggestion\b/gi, "")
    .replace(/\bsubdirectory_arrow_right\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

interface ElicitationEntry {
  label: string;
  query: string;
  queryIntent?: string;
}

function hasPropCrossRealm(obj: any, key: string): boolean {
  if (!obj || (typeof obj !== "object" && typeof obj !== "function")) return false;
  try {
    if (key in obj) return true;
  } catch {
    /* ignore Xray `in` errors */
  }
  try {
    if (readOwnKeysCrossRealm(obj).includes(key)) return true;
  } catch {
    /* ignore */
  }
  try {
    return obj[key] !== undefined;
  } catch {
    return false;
  }
}

function extractFollowUpFromObject(
  candidate: any,
): { query: string; label?: string; queryIntent?: string } | null {
  if (!candidate || typeof candidate !== "object") return null;
  try {
    if (
      candidate.followUpPrompt &&
      typeof candidate.followUpPrompt === "object" &&
      typeof candidate.followUpPrompt.text === "string"
    ) {
      const query = candidate.followUpPrompt.text.trim();
      if (!query) return null;
      const label =
        typeof candidate.followUpDisplayText?.text === "string"
          ? candidate.followUpDisplayText.text.trim()
          : undefined;
      const queryIntent =
        typeof candidate.queryIntent === "string" && candidate.queryIntent.trim()
          ? candidate.queryIntent.trim()
          : undefined;
      return { query, label, queryIntent };
    }
    if (
      typeof candidate.prompt === "string" &&
      (hasPropCrossRealm(candidate, "displayText") ||
        hasPropCrossRealm(candidate, "followUpDisplayText"))
    ) {
      const query = candidate.prompt.trim();
      if (!query) return null;
      const label =
        typeof candidate.displayText === "string" ? candidate.displayText.trim() : undefined;
      const queryIntent =
        typeof candidate.queryIntent === "string" && candidate.queryIntent.trim()
          ? candidate.queryIntent.trim()
          : undefined;
      return { query, label, queryIntent };
    }
  } catch {
    /* ignore Xray property errors */
  }
  return null;
}

function extractElicitationEntriesFromValue(val: any): ElicitationEntry[] | null {
  if (!val || typeof val !== "object") return null;
  try {
    // Case 1: Resolved Relay fragment `{ elicitation: [{ label: { text }, query, queryIntent }, ...] }`
    if (hasPropCrossRealm(val, "elicitation") && isArrayLikeList(val.elicitation)) {
      const rawList = val.elicitation;
      const len = Math.min(Number(rawList.length) || 0, 32);
      const out: ElicitationEntry[] = [];
      for (let i = 0; i < len; i++) {
        const item = rawList[i];
        if (!item || typeof item !== "object") continue;
        const label =
          typeof item.label === "string"
            ? item.label.trim()
            : typeof item.label?.text === "string"
              ? item.label.text.trim()
              : "";
        const query = typeof item.query === "string" ? item.query.trim() : "";
        const queryIntent =
          typeof item.queryIntent === "string" && item.queryIntent.trim()
            ? item.queryIntent.trim()
            : undefined;
        if (
          queryIntent !== "BUSINESS_HOME_CREATION" &&
          (!label || (!query && queryIntent !== "PERSONAL_CONTEXT_JIT_DISMISS"))
        ) {
          continue;
        }
        out.push({ label, query, ...(queryIntent ? { queryIntent } : {}) });
      }
      if (out.length > 0) return out;
    }

    // Case 2: Normalized `N` array `[{ label: string, query: string, queryIntent?: string }]`
    // or `W` array `[{ item: { label, query, queryIntent }, index: number }]`
    if (isArrayLikeList(val)) {
      const len = Math.min(Number(val.length) || 0, 32);
      if (len === 0) return null;
      const out: ElicitationEntry[] = [];
      for (let i = 0; i < len; i++) {
        const entry = val[i];
        if (!entry || typeof entry !== "object") return null;
        const inner =
          entry.item && typeof entry.item === "object" && typeof entry.index === "number"
            ? entry.item
            : entry;
        const label =
          typeof inner.label === "string"
            ? inner.label.trim()
            : typeof inner.label?.text === "string"
              ? inner.label.text.trim()
              : null;
        const hasQueryField =
          typeof inner.query === "string" ||
          inner.queryIntent === "PERSONAL_CONTEXT_JIT_DISMISS" ||
          inner.queryIntent === "BUSINESS_HOME_CREATION";
        if (label === null || !hasQueryField) return null;
        const query = typeof inner.query === "string" ? inner.query.trim() : "";
        const queryIntent =
          typeof inner.queryIntent === "string" && inner.queryIntent.trim()
            ? inner.queryIntent.trim()
            : undefined;
        if (
          queryIntent !== "BUSINESS_HOME_CREATION" &&
          (!label || (!query && queryIntent !== "PERSONAL_CONTEXT_JIT_DISMISS"))
        ) {
          continue;
        }
        out.push({
          label,
          query,
          ...(queryIntent ? { queryIntent } : {}),
        });
      }
      return out.length > 0 ? out : null;
    }
  } catch {
    /* ignore Xray list errors */
  }

  return null;
}

function iterMemoCacheValues(fiber: any, visit: (val: any, row: any, slotIdx: number) => boolean): boolean {
  for (const target of [fiber, fiber?.alternate]) {
    try {
      const data = target?.updateQueue?.memoCache?.data;
      if (!isArrayLikeList(data)) continue;
      const outerLen = Math.min(Number(data.length) || 0, 16);
      for (let i = 0; i < outerLen; i++) {
        const row = data[i];
        if (!isArrayLikeList(row)) {
          if (visit(row, null, i)) return true;
          continue;
        }
        const innerLen = Math.min(Number(row.length) || 0, 128);
        for (let j = 0; j < innerLen; j++) {
          if (visit(row[j], row, j)) return true;
        }
      }
    } catch {
      /* ignore Xray memoCache errors */
    }
  }
  return false;
}

function iterHookMemoizedStates(fiber: any, visit: (val: any) => boolean): boolean {
  for (const target of [fiber, fiber?.alternate]) {
    try {
      let hook = target?.memoizedState;
      let steps = 0;
      while (hook && typeof hook === "object" && steps < 48) {
        steps++;
        const ms = hook.memoizedState;
        if (visit(ms)) return true;
        if (ms && typeof ms === "object") {
          if (hasPropCrossRealm(ms, "data") && visit(ms.data)) return true;
          if (isArrayLikeList(ms) && Number(ms.length) > 0 && visit(ms[0])) return true;
        }
        hook = hook.next;
      }
    } catch {
      /* ignore Xray hook errors */
    }
  }
  return false;
}

function readRelayRecordById(relayEnv: any, id: unknown): any {
  if (!relayEnv || typeof id !== "string" || !id) return null;
  try {
    const source = relayEnv.getStore?.()?.getSource?.();
    if (!source) return null;
    if (typeof source.get === "function") return source.get(id) ?? null;
    const records = source._records;
    if (records && typeof records === "object") {
      if (typeof records.get === "function") return records.get(id) ?? null;
      return records[id] ?? null;
    }
  } catch {
    /* ignore Xray store errors */
  }
  return null;
}

function getRelayScalar(rec: any, field: string): any {
  if (!rec || typeof rec !== "object") return undefined;
  try {
    if (typeof rec.getValue === "function") return rec.getValue(field);
  } catch {
    /* fallback to plain property */
  }
  try {
    return rec[field];
  } catch {
    return undefined;
  }
}

function getRelayLinkedRecord(relayEnv: any, rec: any, field: string): any {
  if (!rec || typeof rec !== "object") return null;
  try {
    if (typeof rec.getLinkedRecord === "function") {
      const linked = rec.getLinkedRecord(field);
      if (linked) return linked;
    }
  } catch {
    /* fallback to raw __ref */
  }
  try {
    const raw = rec[field];
    if (raw && typeof raw === "object" && typeof raw.__ref === "string") {
      return readRelayRecordById(relayEnv, raw.__ref);
    }
  } catch {
    /* ignore */
  }
  return null;
}

function getRelayLinkedRecords(relayEnv: any, rec: any, field: string): any[] {
  if (!rec || typeof rec !== "object") return [];
  try {
    if (typeof rec.getLinkedRecords === "function") {
      const list = rec.getLinkedRecords(field);
      if (isArrayLikeList(list)) {
        const out: any[] = [];
        const len = Math.min(Number(list.length) || 0, 32);
        for (let i = 0; i < len; i++) {
          if (list[i]) out.push(list[i]);
        }
        if (out.length > 0) return out;
      }
    }
  } catch {
    /* fallback to raw __refs */
  }
  try {
    const raw = rec[field];
    if (raw && typeof raw === "object" && isArrayLikeList(raw.__refs)) {
      const refs = raw.__refs;
      const out: any[] = [];
      const len = Math.min(Number(refs.length) || 0, 32);
      for (let i = 0; i < len; i++) {
        if (typeof refs[i] === "string") {
          const itemRec = readRelayRecordById(relayEnv, refs[i]);
          if (itemRec) out.push(itemRec);
        }
      }
      return out;
    }
  } catch {
    /* ignore */
  }
  return [];
}

function readFollowUpFromRelayRef(
  relayEnv: any,
  refObj: any,
): { query: string; label?: string; queryIntent?: string } | null {
  const id = refObj?.__id;
  const rec = readRelayRecordById(relayEnv, id);
  if (!rec) return null;
  const promptRec = getRelayLinkedRecord(relayEnv, rec, "followUpPrompt");
  const promptText =
    typeof getRelayScalar(promptRec, "text") === "string"
      ? String(getRelayScalar(promptRec, "text")).trim()
      : "";
  if (!promptText) return null;
  const dispRec = getRelayLinkedRecord(relayEnv, rec, "followUpDisplayText");
  const label =
    typeof getRelayScalar(dispRec, "text") === "string"
      ? String(getRelayScalar(dispRec, "text")).trim()
      : undefined;
  const qi = getRelayScalar(rec, "queryIntent");
  const queryIntent = typeof qi === "string" && qi.trim() ? qi.trim() : undefined;
  return { query: promptText, label, queryIntent };
}

function readElicitationsFromRelayRef(relayEnv: any, refObj: any): ElicitationEntry[] | null {
  const id = refObj?.__id;
  const rec = readRelayRecordById(relayEnv, id);
  if (!rec) return null;
  const itemRecs = getRelayLinkedRecords(relayEnv, rec, "elicitation");
  if (!itemRecs.length) return null;
  const out: ElicitationEntry[] = [];
  for (const itemRec of itemRecs) {
    if (!itemRec) continue;
    const labelRec = getRelayLinkedRecord(relayEnv, itemRec, "label");
    const label =
      typeof getRelayScalar(labelRec, "text") === "string"
        ? String(getRelayScalar(labelRec, "text")).trim()
        : "";
    const rawQ = getRelayScalar(itemRec, "query");
    const query = typeof rawQ === "string" ? rawQ.trim() : "";
    const rawQi = getRelayScalar(itemRec, "queryIntent");
    const queryIntent = typeof rawQi === "string" && rawQi.trim() ? rawQi.trim() : undefined;
    if (queryIntent !== "BUSINESS_HOME_CREATION" && (!label || (!query && queryIntent !== "PERSONAL_CONTEXT_JIT_DISMISS"))) {
      continue;
    }
    out.push({ label, query, ...(queryIntent ? { queryIntent } : {}) });
  }
  return out.length > 0 ? out : null;
}

function discoverRelayEnvFromFiberChain(startFiber: any): any {
  try {
    for (let cur = startFiber, d = 0; cur && d < 34; cur = cur.return, d++) {
      try {
        for (let cl = cur.dependencies?.firstContext; cl; cl = cl.next) {
          const cv = cl.memoizedValue ?? cl.context?._currentValue;
          const cand = cv?.environment && typeof cv.environment.getStore === "function" ? cv.environment : cv;
          if (cand && typeof cand.getStore === "function") return cand;
        }
      } catch {
        /* ignore Xray context error */
      }
    }
  } catch {
    /* ignore Xray fiber walk error */
  }
  return null;
}

function resolveClickedElicitationEntry(
  entries: readonly ElicitationEntry[],
  btn: HTMLElement,
  elicitationRoot: HTMLElement,
): ElicitationEntry | null {
  const actionable = entries.filter((e) => e.queryIntent !== "BUSINESS_HOME_CREATION");
  if (!actionable.length) return null;

  const variant = (elicitationRoot.getAttribute("data-variant") ?? "").trim().toLowerCase();
  if (variant === "single" && actionable.length === 1) {
    return actionable[0];
  }

  const visibleLabel = cleanButtonVisibleLabel(btn);
  const labelMatches = (entry: ElicitationEntry): boolean => {
    if (!visibleLabel) return true;
    const eLabel = entry.label.trim();
    if (!eLabel) return true;
    return eLabel === visibleLabel || eLabel.toLowerCase() === visibleLabel.toLowerCase();
  };

  if (variant === "compact") {
    const chips = Array.from(
      elicitationRoot.querySelectorAll<HTMLElement>('[data-testid="elicitation-chip"]'),
    );
    const chipEl = btn.closest<HTMLElement>('[data-testid="elicitation-chip"]') ?? btn;
    const idx = chips.indexOf(chipEl);
    if (idx >= 0 && idx < actionable.length && labelMatches(actionable[idx])) {
      return actionable[idx];
    }
  }

  const itemsContainer = elicitationRoot.querySelector<HTMLElement>('[data-testid="items-container"]');
  if (itemsContainer) {
    const buttons = Array.from(itemsContainer.querySelectorAll<HTMLElement>("button"));
    const idx = buttons.indexOf(btn);
    if (idx >= 0 && idx < actionable.length && labelMatches(actionable[idx])) {
      return actionable[idx];
    }
  }

  if (visibleLabel) {
    const exact = actionable.find((e) => e.label.trim() === visibleLabel);
    if (exact) return exact;
    const lower = visibleLabel.toLowerCase();
    const ci = actionable.find((e) => e.label.trim().toLowerCase() === lower);
    if (ci) return ci;
  }

  if (actionable.length === 1) return actionable[0];
  return null;
}

function resolveNeonIslandElicitationOrFollowUp(
  btn: HTMLElement,
  elicitationRoot: HTMLElement,
): QuickReplyMatch | null {
  const explicitQuery =
    btn.getAttribute("data-ggpp-quick-reply-query") ??
    btn.getAttribute("data-follow-up-query") ??
    elicitationRoot.getAttribute("data-ggpp-quick-reply-query") ??
    elicitationRoot.getAttribute("data-follow-up-query");
  if (typeof explicitQuery === "string" && explicitQuery.trim()) {
    const explicitIntent =
      btn.getAttribute("data-query-intent") ??
      elicitationRoot.getAttribute("data-query-intent") ??
      undefined;
    if (isBlockedQueryIntent(explicitIntent)) return null;
    const kindAttr =
      btn.getAttribute("data-ggpp-quick-reply-kind") ??
      elicitationRoot.getAttribute("data-ggpp-quick-reply-kind");
    return {
      kind: kindAttr === "elicitation" ? "elicitation" : "followUp",
      button: btn,
      container: elicitationRoot,
      query: explicitQuery.trim(),
      label: cleanButtonVisibleLabel(btn) || "Yes",
      ...(explicitIntent ? { queryIntent: explicitIntent } : {}),
    };
  }

  const startFiber = findExactReactFiber(btn) ?? findExactReactFiber(elicitationRoot);
  if (!startFiber) {
    const domHeader =
      elicitationRoot.querySelector("h3, [role='heading'], .follow-up-text")?.textContent?.trim() ?? "";
    const btnVis = cleanButtonVisibleLabel(btn);
    const respId = resolveEnclosingDomResponseId(elicitationRoot);
    const fallbackHit =
      lookupCapturedQuickReply({
        kind: "elicitation",
        label: btnVis,
        groupMessage: domHeader,
        responseId: respId,
        doc: btn.ownerDocument,
      }) ??
      (domHeader
        ? lookupCapturedQuickReply({
            kind: "followUp",
            label: domHeader,
            responseId: respId,
            doc: btn.ownerDocument,
          })
        : null);
    if (fallbackHit && !isBlockedQueryIntent(fallbackHit.queryIntent)) {
      return {
        kind: fallbackHit.kind === "elicitation" ? "elicitation" : "followUp",
        button: btn,
        container: elicitationRoot,
        query: fallbackHit.query,
        label: btnVis || fallbackHit.label || "Yes",
        ...(fallbackHit.queryIntent ? { queryIntent: fallbackHit.queryIntent } : {}),
      };
    }
    return null;
  }
  const relayEnv = discoverRelayEnvFromFiberChain(startFiber);

  try {
    for (let cur = startFiber, d = 0; cur && d < 28; cur = cur.return, d++) {
      try {
        const props = cur.memoizedProps;
        if (!props || typeof props !== "object") continue;

        // 1. FollowUpNodeView (`{ followUp, isStreaming, node, onSendPrompt }`)
        const hasFollowUpProp = hasPropCrossRealm(props, "followUp");
        const hasFollowUpNode =
          props.node &&
          typeof props.node === "object" &&
          (hasPropCrossRealm(props.node, "prompt") ||
            hasPropCrossRealm(props.node, "displayText"));
        if (hasFollowUpProp || hasFollowUpNode) {
          if (props.isStreaming === true) return null;
          let resolved =
            extractFollowUpFromObject(props.node) ??
            extractFollowUpFromObject(props.followUp);
          if (!resolved) {
            iterMemoCacheValues(cur, (val) => {
              const hit = extractFollowUpFromObject(val);
              if (hit) {
                resolved = hit;
                return true;
              }
              return false;
            });
          }
          if (!resolved) {
            iterHookMemoizedStates(cur, (val) => {
              const hit = extractFollowUpFromObject(val);
              if (hit) {
                resolved = hit;
                return true;
              }
              return false;
            });
          }
          if (!resolved && props.followUp) {
            resolved =
              readFollowUpFromRelayRef(relayEnv, props.followUp) ??
              readFollowUpFromRelayRef(
                props.followUp?.__fragmentOwner?.environment,
                props.followUp,
              );
          }
          // Last-resort React Compiler `FollowUpNodeView` memoCache string slot fallback (`t[4] = w`, `t[6] = T`)
          if (!resolved && hasFollowUpProp) {
            const visLabel = cleanButtonVisibleLabel(btn);
            const domHeader = elicitationRoot.querySelector("h3")?.textContent?.trim() ?? "";
            iterMemoCacheValues(cur, (val, row, slotIdx) => {
              if (!row || slotIdx !== 6 || typeof val !== "string") return false;
              const candQuery = val.trim();
              if (
                !candQuery ||
                candQuery === "promptSuggestion" ||
                candQuery === "single" ||
                candQuery === "FollowUp" ||
                candQuery === visLabel
              ) {
                return false;
              }
              const candHeader = typeof row[4] === "string" ? row[4].trim() : undefined;
              if (domHeader && candHeader && candHeader !== domHeader) return false;
              const candIntent =
                typeof row[2] === "string" && row[2].trim() ? row[2].trim() : undefined;
              resolved = { query: candQuery, label: candHeader, queryIntent: candIntent };
              return true;
            });
          }
          if (resolved && !isBlockedQueryIntent(resolved.queryIntent)) {
            return {
              kind: "followUp",
              button: btn,
              container: elicitationRoot,
              query: resolved.query,
              label: cleanButtonVisibleLabel(btn) || resolved.label || "Yes",
              ...(resolved.queryIntent ? { queryIntent: resolved.queryIntent } : {}),
            };
          }
        }

        // 2. ElicitationsNodeView (`{ elicitations, isStreaming, node, onSendPrompt }`)
        const hasElicitationsProp = hasPropCrossRealm(props, "elicitations");
        const hasElicitationsNode =
          props.node && typeof props.node === "object" && isArrayLikeList(props.node.items);
        if (hasElicitationsProp || hasElicitationsNode) {
          if (props.isStreaming === true) return null;
          let entries: ElicitationEntry[] | null = null;
          if (hasElicitationsNode) {
            entries = extractElicitationEntriesFromValue(props.node.items);
          }
          if (!entries && props.elicitations) {
            entries = extractElicitationEntriesFromValue(props.elicitations);
          }
          if (!entries) {
            // Prefer full `f` (`{ elicitation: [...] }`) or `N` array in memoCache over filtered subsets.
            let bestEntries: ElicitationEntry[] | null = null;
            iterMemoCacheValues(cur, (val) => {
              const cand = extractElicitationEntriesFromValue(val);
              if (cand && (!bestEntries || cand.length > bestEntries.length)) {
                bestEntries = cand;
              }
              return false;
            });
            entries = bestEntries;
          }
          if (!entries) {
            iterHookMemoizedStates(cur, (val) => {
              const cand = extractElicitationEntriesFromValue(val);
              if (cand) {
                entries = cand;
                return true;
              }
              return false;
            });
          }
          if (!entries && props.elicitations) {
            entries =
              readElicitationsFromRelayRef(relayEnv, props.elicitations) ??
              readElicitationsFromRelayRef(
                props.elicitations?.__fragmentOwner?.environment,
                props.elicitations,
              );
          }
          if (entries && entries.length > 0) {
            const picked = resolveClickedElicitationEntry(entries, btn, elicitationRoot);
            if (picked && picked.query && !isBlockedQueryIntent(picked.queryIntent)) {
              return {
                kind: "elicitation",
                button: btn,
                container: elicitationRoot,
                query: picked.query,
                label: picked.label || cleanButtonVisibleLabel(btn) || "Yes",
                ...(picked.queryIntent ? { queryIntent: picked.queryIntent } : {}),
              };
            }
            return null;
          }
        }
      } catch {
        /* ignore Xray error on intermediate fiber and continue upward */
      }
    }
  } catch {
    /* ignore fiber chain error */
  }

  const domHeader =
    elicitationRoot.querySelector("h3, [role='heading'], .follow-up-text")?.textContent?.trim() ?? "";
  const btnVis = cleanButtonVisibleLabel(btn);
  const respId = resolveEnclosingDomResponseId(elicitationRoot);
  const fallbackHit =
    lookupCapturedQuickReply({
      kind: "elicitation",
      label: btnVis,
      groupMessage: domHeader,
      responseId: respId,
      doc: btn.ownerDocument,
    }) ??
    (domHeader
      ? lookupCapturedQuickReply({
          kind: "followUp",
          label: domHeader,
          responseId: respId,
          doc: btn.ownerDocument,
        })
      : null);
  if (fallbackHit && !isBlockedQueryIntent(fallbackHit.queryIntent)) {
    return {
      kind: fallbackHit.kind === "elicitation" ? "elicitation" : "followUp",
      button: btn,
      container: elicitationRoot,
      query: fallbackHit.query,
      label: btnVis || fallbackHit.label || "Yes",
      ...(fallbackHit.queryIntent ? { queryIntent: fallbackHit.queryIntent } : {}),
    };
  }

  return null;
}

function getMirroredPageElements(el: Element): any[] {
  const out: any[] = [];
  if ((el as any).wrappedJSObject) out.push((el as any).wrappedJSObject);
  out.push(el);
  try {
    const pageWin = getPageWindow();
    const pageDoc: Document | null = pageWin?.document ?? null;
    if (
      pageDoc &&
      pageWin !== (typeof window !== "undefined" ? window : null) &&
      typeof pageDoc.querySelector === "function" &&
      typeof el.setAttribute === "function" &&
      typeof el.removeAttribute === "function"
    ) {
      const token = `qr_${Math.random().toString(36).slice(2, 10)}`;
      el.setAttribute(PROBE_ATTR, token);
      try {
        const mirrored = pageDoc.querySelector(`[${PROBE_ATTR}="${token}"]`);
        if (mirrored && !out.includes(mirrored)) out.unshift(mirrored);
      } finally {
        el.removeAttribute(PROBE_ATTR);
      }
    }
  } catch {
    /* ignore cross-compartment probe errors */
  }
  return out;
}

function collectAngularContextCandidates(hostEl: Element): any[] {
  const results: any[] = [];
  const seen = new Set<any>();
  const pushObj = (v: any) => {
    if (!v || typeof v !== "object" || seen.has(v)) return;
    if (typeof v.nodeType === "number" || v.window === v) return;
    seen.add(v);
    results.push(v);
  };

  const pageWin = getPageWindow();
  for (const target of getMirroredPageElements(hostEl)) {
    try {
      const comp =
        pageWin?.ng?.getComponent?.(target) ??
        (typeof window !== "undefined" ? (window as any).ng?.getComponent?.(target) : null);
      if (comp) pushObj(comp);
    } catch {
      /* ignore ng probe errors */
    }
    const keys = readOwnKeysCrossRealm(target);
    for (const key of ["__ngContext__", ...keys.filter((k) => k.startsWith("__ngContext"))]) {
      try {
        const ctxVal = target[key];
        if (isArrayLikeList(ctxVal)) {
          const len = Math.min(Number(ctxVal.length) || 0, 96);
          for (let i = 0; i < len; i++) {
            try {
              pushObj(ctxVal[i]);
            } catch {
              continue;
            }
          }
        } else {
          pushObj(ctxVal);
        }
      } catch {
        continue;
      }
    }
  }
  return results;
}

function resolveLegacyFollowUp(
  btn: HTMLElement,
  followUpRoot: HTMLElement,
): QuickReplyMatch | null {
  const attrPrompt =
    btn.getAttribute("data-follow-up-query") ??
    btn.getAttribute("data-prompt") ??
    btn.getAttribute("data-query") ??
    followUpRoot.getAttribute("data-follow-up-query") ??
    followUpRoot.getAttribute("data-prompt") ??
    followUpRoot.getAttribute("data-query");
  if (typeof attrPrompt === "string" && attrPrompt.trim()) {
    return {
      kind: "legacyFollowUp",
      button: btn,
      container: followUpRoot,
      query: attrPrompt.trim(),
      label: cleanButtonVisibleLabel(btn) || "Yes",
    };
  }

  const hostEl =
    followUpRoot.tagName?.toLowerCase() === "follow-up"
      ? followUpRoot
      : (followUpRoot.closest("follow-up") ?? followUpRoot);
  for (const elToInspect of [hostEl, followUpRoot, btn]) {
    for (const obj of collectAngularContextCandidates(elToInspect)) {
      if (obj.followUpData && typeof obj.followUpData === "object") {
        const p = obj.followUpData.prompt ?? obj.followUpData.query;
        if (typeof p === "string" && p.trim()) {
          return {
            kind: "legacyFollowUp",
            button: btn,
            container: followUpRoot,
            query: p.trim(),
            label:
              (typeof obj.followUpData.displayText === "string" &&
                obj.followUpData.displayText.trim()) ||
              cleanButtonVisibleLabel(btn) ||
              "Yes",
          };
        }
      }
      if (
        typeof obj.prompt === "string" &&
        obj.prompt.trim() &&
        (hasPropCrossRealm(obj, "displayText") || hasPropCrossRealm(obj, "followUpData"))
      ) {
        return {
          kind: "legacyFollowUp",
          button: btn,
          container: followUpRoot,
          query: obj.prompt.trim(),
          label:
            (typeof obj.displayText === "string" && obj.displayText.trim()) ||
            cleanButtonVisibleLabel(btn) ||
            "Yes",
        };
      }
    }
  }

  // Production Angular 18/19 Ivy sets `el.__ngContext__` to a numeric `TRACKED_LVIEWS` ID and disables `window.ng`.
  // Resolve the underlying `<FollowUp label="..." query="..." />` prompt from RPC/SSR captures matched against
  // `<follow-up>`'s `.follow-up-text` headline and enclosing `r_<hex>` response ID.
  const followUpHeadline =
    hostEl
      .querySelector(".follow-up-text, [class*='follow-up-text'], h3, [role='heading']")
      ?.textContent?.trim() ?? "";
  const respId = resolveEnclosingDomResponseId(hostEl);
  const captured = lookupCapturedQuickReply({
    kind: "followUp",
    label: followUpHeadline || undefined,
    responseId: respId,
    doc: btn.ownerDocument,
  });
  if (captured && captured.query && !isBlockedQueryIntent(captured.queryIntent)) {
    return {
      kind: "legacyFollowUp",
      button: btn,
      container: followUpRoot,
      query: captured.query,
      label: cleanButtonVisibleLabel(btn) || captured.label || "Yes",
      ...(captured.queryIntent ? { queryIntent: captured.queryIntent } : {}),
    };
  }

  return null;
}

function resolveLegacySuggestedReplyChip(
  btn: HTMLElement,
  suggestedRoot: HTMLElement,
): QuickReplyMatch | null {
  const chipEl =
    btn.closest<HTMLElement>('reply-chip, [data-type="reply-chip"]') ?? btn;
  const attrQuery =
    chipEl.getAttribute("data-query") ??
    chipEl.getAttribute("data-prompt") ??
    btn.getAttribute("data-query") ??
    btn.getAttribute("data-prompt");
  if (typeof attrQuery === "string" && attrQuery.trim()) {
    return {
      kind: "legacyReplyChip",
      button: btn,
      container: suggestedRoot,
      query: attrQuery.trim(),
      label: cleanButtonVisibleLabel(chipEl) || attrQuery.trim(),
    };
  }

  for (const elToInspect of [chipEl, btn, suggestedRoot]) {
    for (const obj of collectAngularContextCandidates(elToInspect)) {
      for (const nested of [obj, obj.reply, obj.suggestion, obj.elicitation, obj.chip, obj.data]) {
        if (!nested || typeof nested !== "object") continue;
        const qi = typeof nested.queryIntent === "string" ? nested.queryIntent : undefined;
        if (isBlockedQueryIntent(qi)) return null;
        const q = nested.query ?? nested.prompt ?? nested.queryText;
        if (typeof q === "string" && q.trim()) {
          const lbl =
            (typeof nested.label === "string" && nested.label.trim()) ||
            (typeof nested.displayText === "string" && nested.displayText.trim()) ||
            cleanButtonVisibleLabel(chipEl) ||
            q.trim();
          return {
            kind: "legacyReplyChip",
            button: btn,
            container: suggestedRoot,
            query: q.trim(),
            label: lbl,
            ...(qi ? { queryIntent: qi.trim() } : {}),
          };
        }
      }
    }
  }

  const visible = cleanButtonVisibleLabel(chipEl);
  const respId = resolveEnclosingDomResponseId(suggestedRoot);
  const groupHeader =
    suggestedRoot
      .querySelector(".elicitations-text, .suggested-replies-header, h3, [role='heading']")
      ?.textContent?.trim() ?? "";
  const capturedChip = visible
    ? lookupCapturedQuickReply({
        kind: "elicitation",
        label: visible,
        groupMessage: groupHeader || undefined,
        responseId: respId,
        doc: btn.ownerDocument,
      })
    : null;
  if (capturedChip && capturedChip.query && !isBlockedQueryIntent(capturedChip.queryIntent)) {
    return {
      kind: "legacyReplyChip",
      button: btn,
      container: suggestedRoot,
      query: capturedChip.query,
      label: visible || capturedChip.label,
      ...(capturedChip.queryIntent ? { queryIntent: capturedChip.queryIntent } : {}),
    };
  }

  // Note: If a `<reply-chip>` renders a short confirmation label like "Yes" whose full `query`
  // lives in Angular state that wasn't accessible, do NOT replace the underlying prompt with bare "Yes".
  if (!visible || /^(?:yes|yes,?\s*please|ok|okay|sure|好的|是|确认|確定)$/i.test(visible)) {
    return null;
  }
  return {
    kind: "legacyReplyChip",
    button: btn,
    container: suggestedRoot,
    query: visible,
    label: visible,
  };
}

export function isQuickReplyInteractiveTarget(target: EventTarget | null): HTMLElement | null {
  const el = eventElement(target);
  if (!el) return null;
  const btn = el.closest<HTMLElement>(
    "button, [role='button'], reply-chip, [data-type='reply-chip'], elicitation-chip",
  );
  if (!btn) return null;
  if ((btn as HTMLButtonElement).disabled || btn.getAttribute("aria-disabled") === "true") {
    return null;
  }
  if (btn.closest(EXCLUDED_ANCESTOR_SEL)) return null;
  if (
    btn.closest('[data-testid="elicitation"], [data-test-id="elicitation"]') ||
    (btn.closest("follow-up, .follow-up-container") &&
      (btn.matches(
        "button.follow-up-button, [data-test-id='follow-up-button'], [data-testid='follow-up-button']",
      ) ||
        Boolean(btn.closest(".follow-up-button-container")))) ||
    (btn.closest('suggested-replies, [data-type="suggested-replies"]') &&
      Boolean(
        btn.closest(
          'reply-chip, [data-type="reply-chip"], elicitation-chip, .elicitation-chip',
        ),
      )) ||
    (btn.closest("elicitations, elicitations-group, .elicitations-container") &&
      Boolean(
        btn.closest(
          'reply-chip, [data-type="reply-chip"], elicitation-chip, .elicitation-chip, .elicitation-button, button.elicitation',
        ),
      ))
  ) {
    return btn;
  }
  return null;
}

export function resolveQuickReplyClick(target: EventTarget | null): QuickReplyMatch | null {
  const btn = isQuickReplyInteractiveTarget(target);
  if (!btn) return null;

  const elicitationRoot = btn.closest<HTMLElement>(
    '[data-testid="elicitation"], [data-test-id="elicitation"]',
  );
  if (elicitationRoot) {
    return resolveNeonIslandElicitationOrFollowUp(btn, elicitationRoot);
  }

  const legacyFollowUpRoot = btn.closest<HTMLElement>("follow-up, .follow-up-container");
  if (legacyFollowUpRoot) {
    return resolveLegacyFollowUp(btn, legacyFollowUpRoot);
  }

  const legacySuggestedRoot = btn.closest<HTMLElement>(
    'suggested-replies, [data-type="suggested-replies"], elicitations, elicitations-group, .elicitations-container',
  );
  if (legacySuggestedRoot) {
    return resolveLegacySuggestedReplyChip(btn, legacySuggestedRoot);
  }

  return null;
}
