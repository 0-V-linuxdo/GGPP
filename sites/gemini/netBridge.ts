import { installNetHook } from "./netHook";
import { recordQuickReplyCaptures } from "./plugins/gemini/quickReplyPrompt";
import { recordModelCapture } from "./plugins/responseModel/parseModelInfo";
import { getKernelFacade } from "./runtime";

let earlyNetBridgeInstalled = false;

/**
 * Install the MAIN-world `fetch` / `XMLHttpRequest` hook and `ggpp:net` event bridge
 * idempotently at `StartAt.Init` (`@run-at document-start`) so early page-load RPCs
 * (`batchexecute?rpcids=hNvQHb`, `otAQ7b`, `StreamGenerate`) are never missed before `DOMContentLoaded`.
 */
export function ensureEarlyNetBridgeInstalled(): void {
  installNetHook();
  if (earlyNetBridgeInstalled || typeof window === "undefined") return;
  earlyNetBridgeInstalled = true;
  const handleNetPayload = (rawDetail: unknown) => {
    try {
      const kernel = getKernelFacade();
      const d = JSON.parse(String(rawDetail));
      if (d.phase === "start" || d.phase === "end") {
        kernel?.emit(`net:stream-${d.phase}`, {
          conversationId: d.conversationId ?? null,
          requestId: String(d.requestId),
          error: !!d.error,
        });
      } else if (d.phase === "chunk") {
        kernel?.emit("net:chunk", {
          ids: Array.isArray(d.ids) ? d.ids.map(String) : [],
          bytes: Number(d.bytes) || 0,
          url: String(d.url ?? ""),
        });
      } else if (d.phase === "log") {
        kernel?.emit("net:log", Array.isArray(d.entries) ? d.entries.map(String) : []);
      } else if (d.phase === "models") {
        const capture = {
          replies: Array.isArray(d.replies) ? d.replies : [],
          catalog: Array.isArray(d.catalog) ? d.catalog : [],
        };
        recordModelCapture(capture);
        kernel?.emit("net:models", capture);
      } else if (d.phase === "subagentLaunch") {
        kernel?.emit("net:subagent-launch", {
          conversationId: d.conversationId ?? null,
          requestId: String(d.requestId ?? ""),
        });
      } else if (d.phase === "quickReplies") {
        if (Array.isArray(d.entries) && d.entries.length > 0) {
          recordQuickReplyCaptures(d.entries);
        }
      }
    } catch {
      /* ignore */
    }
  };
  window.addEventListener("ggpp:net", (e) => {
    handleNetPayload((e as CustomEvent).detail);
  });
  window.addEventListener("message", (e) => {
    if (e.data && typeof e.data === "object" && e.data.source === "ggpp-net" && e.data.detail) {
      handleNetPayload(e.data.detail);
    }
  });
}
