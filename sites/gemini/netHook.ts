/* global unsafeWindow, exportFunction */
import {
  parseQuickRepliesFromRpcText,
  recordQuickReplyCaptures,
} from "./plugins/gemini/quickReplyPrompt";
import { parseModelsFromResponse } from "./plugins/responseModel/parseModelInfo";
declare const unsafeWindow: Window | undefined;
declare const exportFunction: undefined | ((fn: any, targetScope: any, options?: any) => any);

/**
 * Prefer page window (Voyager / USPP W=unsafeWindow). Sandbox window.fetch is not Gemini's.
 * On Firefox, assigning sandbox functions onto unsafeWindow may fail compartments —
 * wrap with exportFunction when available. CustomEvent.detail must stay a string
 * (structured-clone / string primitives); object details can throw Permission denied.
 */
export function resolveNetHookWindow(): any {
  try {
    if (typeof unsafeWindow !== "undefined" && unsafeWindow) return unsafeWindow as any;
  } catch {}
  try {
    if (typeof window !== "undefined" && window) return window as any;
  } catch {}
  return globalThis as any;
}

function toPageFn(page: any, fn: any): any {
  try {
    if (typeof exportFunction === "function" && page && page !== (typeof window !== "undefined" ? window : null)) {
      return exportFunction(fn, page);
    }
  } catch {}
  return fn;
}

const REPLY_URL_RE = /\/processSession\b|StreamGenerate|executeGraphqlStream/i;
const MODEL_RPC_URL_RE =
  /batchexecute|StreamGenerate|\/processSession\b|\/graphql\/|ExecuteGraphqlHttp|executeGraphqlStream/i;
const MAX_MODEL_CAPTURE_BYTES = 8_000_000;
export const SUBAGENT_LAUNCH_WIRE_RE =
  /\\?"(?:toolId|toolName|functionName)\\?"\s*:\s*\\?"(?:default_api:)?invoke_subagent\\?"|\\?"dispatchedSubagentRunningCount\\?"\s*:\s*[1-9]|\\?"suppressCompleteForSubagents\\?"\s*:\s*true/;

export function hasLiveSubagentLaunchInWireChunk(windowText: string): boolean {
  if (!windowText || !SUBAGENT_LAUNCH_WIRE_RE.test(windowText)) return false;
  if (
    !/\\?"(?:toolId|toolName|functionName)\\?"\s*:\s*\\?"(?:default_api:)?invoke_subagent\\?"/.test(windowText) &&
    /\\?"dispatchedSubagentRunningCount\\?"\s*:\s*0\b/.test(windowText) &&
    /\\?"suppressCompleteForSubagents\\?"\s*:\s*false\b/.test(windowText)
  ) {
    return false;
  }
  return true;
}

/** Resolve relative request URLs (e.g. `/_/BardChatUi/data/batchexecute`) against the page origin. */
export function resolveNetHookUrl(raw: string, baseHref?: string): string {
  const s = String(raw ?? "");
  if (!s) return "";
  try {
    const base = baseHref ?? (typeof location !== "undefined" ? location.href : undefined);
    if (base) return new URL(s, base).href;
  } catch {}
  return s;
}

const CONV_C_RE = /(?<![a-z0-9_])c_([0-9a-f]{12,})/gi;
const CONV_GQL_RE =
  /(?:\\?"conversation(?:Id|_id)\\?"\s*:\s*\\?"(?:c_)?([0-9a-f]{12,})\\?"|oxygen_(?:turn|conversation):(?:c_)?([0-9a-f]{12,})\b)/gi;

/** Extract normalized bare-hex conversation IDs from both legacy `c_<hex>` batchexecute payloads and Neon Island GraphQL payloads. */
export function extractConversationIdsFromPayload(text: string): string[] {
  const s = String(text ?? "");
  if (!s) return [];
  const out = new Set<string>();
  for (const m of s.matchAll(CONV_C_RE)) {
    if (m[1]) out.add(m[1].toLowerCase());
  }
  for (const m of s.matchAll(CONV_GQL_RE)) {
    const hex = m[1] || m[2];
    if (hex) out.add(hex.toLowerCase());
  }
  return [...out];
}

/** Only tee/read fetch bodies for Gemini reply or model RPC streams — never unrelated Google/signaler/asset streams. */
export function decodeNetHookBodyText(body: any): string {
  let raw = "";
  try {
    if (typeof body === "string") raw = body;
    else if (body instanceof URLSearchParams) raw = body.toString();
    else if (typeof FormData !== "undefined" && body instanceof FormData) raw = String(body.get("f.req") ?? "");
    else if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) raw = new TextDecoder().decode(body as ArrayBuffer);
  } catch {}
  if (raw.includes("f.req=") || /req\d+___data__=/.test(raw)) {
    try {
      const sp = new URLSearchParams(raw);
      const parts: string[] = [];
      const freq = sp.get("f.req");
      if (freq) parts.push(freq);
      for (const [k, v] of sp.entries()) {
        if (/^req\d+___data__$/.test(k) && v) parts.push(v);
      }
      if (parts.length) raw = parts.join(" ");
    } catch {}
  }
  return raw;
}

export function isWebChannelControlOrSubscriptionRequest(url: string, decodedBody = ""): boolean {
  if (!/executeGraphqlStream/i.test(url)) return false;
  if (/[?&](?:VER=\d+|gsessionid=|SID=|RID=)/i.test(url)) return true;
  if (/^headers=|"sessionRequest"|"graphqlSubscriptionChatTransportSubscription"/i.test(decodedBody)) return true;
  return false;
}

export function isReplyStreamRequest(url: string, method: string, body?: any): boolean {
  if (String(method || "GET").toUpperCase() === "GET") return false;
  if (!REPLY_URL_RE.test(url)) return false;
  if (/executeGraphqlStream/i.test(url) && isWebChannelControlOrSubscriptionRequest(url, decodeNetHookBodyText(body))) {
    return false;
  }
  return true;
}

export function shouldInspectFetchBody(url: string, isReply = false, method?: string, body?: any): boolean {
  if (isReply) return true;
  if (!MODEL_RPC_URL_RE.test(url)) return false;
  if (/executeGraphqlStream/i.test(url)) {
    if (method !== undefined && String(method || "GET").toUpperCase() === "GET") return false;
    if (isWebChannelControlOrSubscriptionRequest(url, decodeNetHookBodyText(body))) return false;
  }
  return true;
}

/** Page-world reply-stream hook (formerly static/extension/netHook.js). */
export function installNetHook() {
  const w = resolveNetHookWindow();
  if (w.__ggppNetHook) return;
  try {
    Object.defineProperty(w, "__ggppNetHook", { value: true });
  } catch {
    try {
      w.__ggppNetHook = true;
    } catch {
      return;
    }
  }

  const REPLY = REPLY_URL_RE;
  const MODEL_RPC = MODEL_RPC_URL_RE;
  const WATCH = /gemini\.google\.com|clients6\.google\.com|googleapis\.com/i;
  let seq = 0;

  const emit = (detail: unknown) => {
    const payload = JSON.stringify(detail);
    try {
      window.dispatchEvent(new CustomEvent("ggpp:net", { detail: payload }));
    } catch {}
    try {
      if (w !== window) w.dispatchEvent(new CustomEvent("ggpp:net", { detail: payload }));
    } catch {}
    // Cross-world fallback (content ↔ page), same idea as usageObserver postMessage.
    try {
      window.postMessage({ source: "ggpp-net", detail: payload }, location.origin);
    } catch {}
  };
  const idsIn = (text: string) => extractConversationIdsFromPayload(text);
  const short = (url: string) => {
    try {
      const u = new URL(url, location.href);
      return `${u.host}${u.pathname}`;
    } catch {
      return String(url).slice(0, 80);
    }
  };
  const bodyText = (body: any) => {
    try {
      if (typeof body === "string") return body;
      if (body instanceof URLSearchParams) return body.toString();
      if (typeof FormData !== "undefined" && body instanceof FormData) return String(body.get("f.req") ?? "");
      if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return new TextDecoder().decode(body as ArrayBuffer);
    } catch {}
    return "";
  };
  const convOfBody = (body: any) => idsIn(decodeNetHookBodyText(body))[0] ?? null;

  const log: any[] = [];
  const entry = (kind: string, url: string) => {
    const e = { kind, url: short(url), start: Date.now(), end: 0, chunks: 0, bytes: 0, ids: [] as string[] };
    log.push(e);
    if (log.length > 60) log.shift();
    return e;
  };
  window.addEventListener("ggpp:net-log-request", () =>
    emit({
      phase: "log",
      entries: log.map(
        (e) =>
          `${e.kind} ${e.url} ${e.end ? `${e.end - e.start}ms` : `open ${Date.now() - e.start}ms`} chunks=${e.chunks} bytes=${e.bytes}${e.ids.length ? ` ids=${e.ids.join(",")}` : ""}`,
      ),
    }),
  );

  const replyConvIds = new Map<string, string | null>();
  const replySubagentEmitted = new Set<string>();
  const onReplyStart = (url: string, body: any) => {
    const requestId = `r${++seq}`;
    const conversationId = convOfBody(body);
    replyConvIds.set(requestId, conversationId);
    if (replyConvIds.size > 120) {
      const oldest = replyConvIds.keys().next().value;
      if (oldest !== undefined) replyConvIds.delete(oldest);
    }
    emit({ phase: "start", requestId, conversationId, url: short(url) });
    return requestId;
  };
  const onReplyEnd = (requestId: string, error = false) => {
    replyConvIds.delete(requestId);
    replySubagentEmitted.delete(requestId);
    emit({ phase: "end", requestId, error });
  };
  const inspectSubagentLaunch = (requestId: string | null, windowText: string, seenIds: string[]) => {
    if (!requestId || !windowText || replySubagentEmitted.has(requestId)) return;
    if (!hasLiveSubagentLaunchInWireChunk(windowText)) return;
    replySubagentEmitted.add(requestId);
    const convId = replyConvIds.get(requestId) ?? seenIds[0] ?? null;
    emit({ phase: "subagentLaunch", requestId, conversationId: convId });
  };
  const inspectQuickReplies = (url: string, text: string) => {
    if (!text || !MODEL_RPC.test(url)) return;
    if (!/FollowUp|Elicitation|followUpPrompt/i.test(text)) return;
    try {
      const entries = parseQuickRepliesFromRpcText(text);
      if (entries.length) {
        recordQuickReplyCaptures(entries);
        emit({ phase: "quickReplies", entries });
      }
    } catch {}
  };
  const inspectModels = (url: string, text: string) => {
    if (!text || !MODEL_RPC.test(url)) return;
    try {
      const cap = parseModelsFromResponse(url, text);
      if (cap.replies.length || cap.catalog.length) {
        emit({ phase: "models", replies: cap.replies, catalog: cap.catalog });
      }
    } catch {}
    inspectQuickReplies(url, text);
  };

  const wrapFetch = () => {
    const orig = w.fetch;
    if (typeof orig !== "function") return;
    // IMPORTANT: Keep this a synchronous wrapper that returns `orig`'s exact Promise
    // (never `async function`), so Angular/Zone.js Promise tracking & change detection
    // are never bypassed by an isolated-world native Promise.
    w.fetch = toPageFn(w, function (this: any, input: any, init?: any) {
      const url = resolveNetHookUrl(String(input?.url ?? input));
      const method = String(init?.method || (typeof input === "object" && input?.method) || "GET").toUpperCase();
      const reqBody = init?.body ?? (typeof input === "object" ? input?.body : undefined);
      const watched = WATCH.test(url);
      const reply = isReplyStreamRequest(url, method, reqBody);
      const captureModels = MODEL_RPC.test(url);
      const e = watched ? entry("fetch", url) : null;
      let requestId: string | null = null;
      if (reply) requestId = onReplyStart(url, reqBody);

      let p: Promise<Response>;
      try {
        p = orig.apply(this ?? w, arguments as any);
      } catch (err) {
        if (e) e.end = Date.now();
        if (requestId) onReplyEnd(requestId, true);
        throw err;
      }

      if ((e || requestId || captureModels) && p && typeof p.then === "function") {
        p.then(
          (res: any) => {
            let deferredReplyEnd = false;
            if (e) e.end = Date.now();
            if (res && shouldInspectFetchBody(url, reply, method, reqBody) && !res.bodyUsed && res.type !== "opaque") {
              try {
                const clone = res.clone();
                const reader = clone.body?.getReader?.();
                if (reader) {
                  if (requestId && res.ok) deferredReplyEnd = true;
                  const rid = deferredReplyEnd ? requestId : null;
                  (async () => {
                    const decoder = new TextDecoder();
                    let captured = "";
                    let subagentRollingTail = "";
                    let readError = false;
                    try {
                      for (;;) {
                        const { done, value } = await reader.read();
                        if (done) break;
                        if (e) {
                          e.chunks++;
                          e.bytes += value?.byteLength || 0;
                        }
                        const text = value ? decoder.decode(value, { stream: true }) : "";
                        if (captureModels && captured.length < MAX_MODEL_CAPTURE_BYTES) {
                          captured += text;
                          if (reply && text.includes("modelAttributionName")) {
                            inspectModels(url, text);
                          } else if (/FollowUp|Elicitation|followUpPrompt/i.test(text)) {
                            inspectQuickReplies(url, captured);
                          }
                        }
                        const ids = idsIn(text);
                        if (ids.length) {
                          if (e) e.ids = [...new Set([...e.ids, ...ids])];
                          if (reply) emit({ phase: "chunk", ids, bytes: e?.bytes ?? 0, url: e?.url ?? short(url) });
                        }
                        if (reply && rid && text) {
                          const probeWindow = subagentRollingTail + text;
                          inspectSubagentLaunch(rid, probeWindow, e?.ids ?? ids);
                          subagentRollingTail = probeWindow.slice(-2048);
                        }
                      }
                      const tail = decoder.decode();
                      if (tail && reply && rid) {
                        inspectSubagentLaunch(rid, subagentRollingTail + tail, e?.ids ?? []);
                      }
                      if (tail && captureModels && captured.length < MAX_MODEL_CAPTURE_BYTES) captured += tail;
                      if (captureModels && captured) inspectModels(url, captured);
                    } catch {
                      readError = true;
                      if (captureModels && captured) inspectModels(url, captured);
                    } finally {
                      try {
                        reader.releaseLock();
                      } catch {}
                      if (e) e.end = Date.now();
                      if (rid) onReplyEnd(rid, readError);
                    }
                  })();
                } else if (captureModels && !REPLY.test(url) && typeof clone.text === "function") {
                  clone.text().then((text: string) => {
                    if (text) inspectModels(url, text);
                  }).catch(() => {});
                }
              } catch {}
            }
            if (requestId && !deferredReplyEnd) onReplyEnd(requestId, !res?.ok);
          },
          () => {
            if (e) e.end = Date.now();
            if (requestId) onReplyEnd(requestId, true);
          },
        );
      }

      return p;
    });
  };

  const wrapXhr = () => {
    const XO = w.XMLHttpRequest;
    if (!XO?.prototype) return;
    const xhrMeta = new WeakMap<object, { method: string; url: string }>();
    const open = XO.prototype.open;
    const send = XO.prototype.send;
    XO.prototype.open = toPageFn(w, function (this: XMLHttpRequest, method: string, url: string) {
      try {
        xhrMeta.set(this, { method: String(method || "GET").toUpperCase(), url: String(url) });
      } catch {}
      return open.apply(this, arguments as any);
    });
    XO.prototype.send = toPageFn(w, function (this: XMLHttpRequest, body: any) {
      const meta = xhrMeta.get(this) || { method: "GET", url: "" };
      const url = resolveNetHookUrl(meta.url || "");
      const watched = WATCH.test(url);
      const reply = isReplyStreamRequest(url, meta.method, body);
      const e = watched ? entry("xhr", url) : null;
      let requestId: string | null = null;
      if (reply) requestId = onReplyStart(url, body);
      if (e || requestId || MODEL_RPC.test(url)) {
        let xhrFailed = false;
        for (const evName of ["abort", "error", "timeout"]) {
          this.addEventListener(evName, () => { xhrFailed = true; }, { once: true });
        }
        this.addEventListener(
          "loadend",
          () => {
            if (e) e.end = Date.now();
            if (requestId) onReplyEnd(requestId, xhrFailed || !(this as any).status || (this as any).status >= 400);
            if (MODEL_RPC.test(url) && !isWebChannelControlOrSubscriptionRequest(url)) {
              try {
                if (!this.responseType || this.responseType === "text") {
                  const rawResp = String(this.responseText || "");
                  if (rawResp && rawResp.length <= MAX_MODEL_CAPTURE_BYTES) {
                    inspectModels(url, rawResp);
                  }
                }
              } catch {}
            }
          },
          { once: true },
        );
      }
      if (e) {
        this.addEventListener("progress", (ev: any) => {
          e.bytes = ev.loaded || e.bytes;
          e.chunks++;
        });
      }
      return send.apply(this, arguments as any);
    });
  };

  wrapFetch();
  wrapXhr();
}
