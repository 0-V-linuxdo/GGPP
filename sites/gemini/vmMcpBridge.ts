/**
 * Violentmonkey AI Agent Access (MCP) in-page handler bridge (`GM.mcp` / `GM_mcp`).
 *
 * Reference: https://violentmonkey.github.io/guide/ai-agent-access/
 * When running inside Violentmonkey >= 2.50.6 with `@grant GM.mcp` / `@grant GM_mcp`,
 * exposes structured handlers (`ggpp_status`, `ggpp_queue`, `ggpp_settings`, `ggpp_dom_probe`)
 * callable via `@violentmonkey/mcp`'s `script_handlers` and `script_call` tools on granted tabs.
 * Safely no-ops on userscript managers that do not implement `GM.mcp`.
 */

export interface ViolentmonkeyMcpApi {
  register: (
    handlers: Record<
      string,
      {
        description?: string;
        inputSchema?: Record<string, unknown>;
        handle: (ctx: { params: unknown; report?: (data: unknown, opts?: { error?: string }) => Promise<void> }) => unknown;
      }
    >,
  ) => Promise<() => Promise<void>> | unknown;
  report?: (data: unknown, opts?: { error?: string }) => Promise<void>;
}

export function resolveViolentmonkeyMcp(scope?: Record<string, any>): ViolentmonkeyMcpApi | null {
  try {
    const g: Record<string, any> = scope ?? (globalThis as Record<string, any>);
    const gmObj = g.GM ?? (typeof GM !== "undefined" ? (GM as any) : undefined);
    if (gmObj?.mcp && typeof gmObj.mcp.register === "function") {
      return gmObj.mcp as ViolentmonkeyMcpApi;
    }
    const gmLegacy =
      g.GM_mcp ?? (typeof (globalThis as any).GM_mcp !== "undefined" ? (globalThis as any).GM_mcp : undefined);
    if (gmLegacy && typeof gmLegacy.register === "function") {
      return gmLegacy as ViolentmonkeyMcpApi;
    }
  } catch {
    /* ignore sandbox lookup errors */
  }
  return null;
}

export function buildGgppMcpHandlers(U: any, kernel: any, doc: Document | undefined = typeof document !== "undefined" ? document : undefined) {
  const readQueueSummary = () => {
    const bq = U?.plugins?.betterQueue;
    const waitMode = bq?.settings?.store?.waitMode === "turn" ? "turn" : "full";
    const tray = doc?.querySelector?.<HTMLElement>(".ggpp-q") ?? null;
    const rows = tray ? [...tray.querySelectorAll<HTMLElement>(".ggpp-q-row")] : [];
    return {
      enabled: Boolean(bq?.enabled ?? true),
      waitMode,
      trayVisible: Boolean(tray && !tray.hidden),
      queuedCount: rows.length,
      titleText: tray?.querySelector(".ggpp-q-title")?.textContent?.trim() ?? null,
      stateText: tray?.querySelector(".ggpp-q-state")?.textContent?.trim() ?? null,
      modeChip: tray?.querySelector(".ggpp-q-mode-chip")?.getAttribute("data-mode") ?? null,
      modeChipLabel: tray?.querySelector(".ggpp-q-mode-chip .ggpp-q-mode-label")?.textContent?.trim() ?? null,
      items: rows.map((r, idx) => ({
        index: idx,
        text: r.querySelector(".ggpp-q-text")?.textContent?.trim() ?? "",
        model: r.querySelector(".ggpp-q-chip:not(.ggpp-q-mode-chip)")?.textContent?.trim() ?? null,
      })),
    };
  };

  return {
    ggpp_status: {
      description:
        "Return GG++ version, active Gemini route, generation & subagent synthesis state, and BetterQueue summary.",
      inputSchema: {
        type: "object",
        properties: {},
      },
      handle: async () => {
        const gemini = kernel?.service?.("gemini");
        return {
          version: U?.version ?? null,
          href: doc?.location?.href ?? (typeof location !== "undefined" ? location.href : ""),
          route: gemini?.route?.() ?? null,
          isGenerating: Boolean(gemini?.isGenerating?.()),
          isCurrentTurnGenerating: Boolean(
            typeof gemini?.isCurrentTurnGenerating === "function"
              ? gemini.isCurrentTurnGenerating()
              : gemini?.isGenerating?.(),
          ),
          isReplyStreaming: Boolean(
            typeof gemini?.isReplyStreaming === "function"
              ? gemini.isReplyStreaming()
              : gemini?.isGenerating?.(),
          ),
          isAwaitingSubagentSynthesis: Boolean(gemini?.isAwaitingSubagentSynthesis?.()),
          betterQueue: readQueueSummary(),
        };
      },
    },
    ggpp_queue: {
      description:
        "Inspect or control GG++ BetterQueue on the current tab: read queue status, switch waitMode ('full' for full synthesis completion, 'turn' for current reply only), or clear queued items.",
      inputSchema: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["status", "set_wait_mode", "clear"],
            description: "Operation to perform (defaults to 'status').",
          },
          waitMode: {
            type: "string",
            enum: ["full", "turn"],
            description: "Target queue send-timing mode when action is 'set_wait_mode'.",
          },
        },
      },
      handle: async ({ params }: { params: unknown }) => {
        const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
        const action = typeof p.action === "string" ? p.action : "status";
        if (action === "set_wait_mode") {
          const nextMode = p.waitMode === "turn" ? "turn" : "full";
          const store = U?.plugins?.betterQueue?.settings?.store;
          if (store && typeof store === "object") {
            store.waitMode = nextMode;
          }
          kernel?.emit?.("settings:betterQueue", { key: "waitMode", value: nextMode });
          kernel?.emit?.("kernel:changed");
          return { ok: true, action, queue: readQueueSummary() };
        }
        if (action === "clear") {
          const btns = doc
            ? [...doc.querySelectorAll<HTMLButtonElement>(".ggpp-q-row button[aria-label='Remove from queue']")]
            : [];
          for (const b of btns) b.click();
          return { ok: true, action, removedCount: btns.length, queue: readQueueSummary() };
        }
        return { ok: true, action: "status", queue: readQueueSummary() };
      },
    },
    ggpp_settings: {
      description: "Read or update a GG++ plugin's live settings on the current Gemini tab.",
      inputSchema: {
        type: "object",
        properties: {
          pluginId: { type: "string", description: "GG++ plugin id, e.g. 'betterQueue' or 'defaultThinkingIndicator'." },
          key: { type: "string", description: "Optional setting key to read or update." },
          value: { description: "Optional new value to assign to settings[key]." },
        },
        required: ["pluginId"],
      },
      handle: async ({ params }: { params: unknown }) => {
        const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
        const pluginId = typeof p.pluginId === "string" ? p.pluginId.trim() : "";
        if (!pluginId) throw new Error("pluginId is required");
        const entry = U?.plugins?.[pluginId];
        if (!entry) throw new Error(`Unknown GG++ plugin: ${pluginId}`);
        const store = entry.settings?.store ?? {};
        if (typeof p.key === "string" && p.key.length > 0 && "value" in p) {
          store[p.key] = p.value;
          kernel?.emit?.(`settings:${pluginId}`, { key: p.key, value: p.value });
          kernel?.emit?.("kernel:changed");
        }
        return {
          pluginId,
          enabled: Boolean(entry.enabled ?? true),
          settings: { ...store },
        };
      },
    },
    ggpp_dom_probe: {
      description: "Query matching DOM elements on the granted Gemini tab (tag, text preview, key attributes, visibility, rect).",
      inputSchema: {
        type: "object",
        properties: {
          selector: { type: "string", description: "CSS selector to query." },
          limit: { type: "number", description: "Max elements to return (1..50, default 10)." },
        },
        required: ["selector"],
      },
      handle: async ({ params }: { params: unknown }) => {
        if (!doc) return { count: 0, items: [] };
        const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
        const selector = typeof p.selector === "string" ? p.selector.trim() : "";
        if (!selector) throw new Error("selector is required");
        const limit = Math.min(50, Math.max(1, Number(p.limit) || 10));
        const all = [...doc.querySelectorAll<HTMLElement>(selector)];
        const items = all.slice(0, limit).map((el) => {
          const r = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
          return {
            tag: el.tagName.toLowerCase(),
            id: el.id || null,
            className: typeof el.className === "string" ? el.className : null,
            hidden: Boolean(el.hidden),
            dataMode: el.getAttribute("data-mode"),
            testId: el.getAttribute("data-testid") ?? el.getAttribute("data-test-id"),
            ariaLabel: el.getAttribute("aria-label"),
            text: (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 240),
            rect: r ? { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } : null,
          };
        });
        return { totalMatched: all.length, returned: items.length, items };
      },
    },
  };
}

export function installViolentmonkeyMcpBridge(U: any, kernel: any, scope?: Record<string, any>): boolean {
  const mcp = resolveViolentmonkeyMcp(scope);
  if (!mcp) return false;
  try {
    const handlers = buildGgppMcpHandlers(U, kernel);
    void Promise.resolve(mcp.register(handlers)).catch(() => {
      /* ignore if tab is not connected to MCP yet */
    });
    return true;
  } catch {
    return false;
  }
}
