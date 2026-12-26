import { describe, expect, it } from "bun:test";
import { buildGgppMcpHandlers, installViolentmonkeyMcpBridge, resolveViolentmonkeyMcp } from "./vmMcpBridge";

describe("Violentmonkey AI Agent Access (GM.mcp) bridge", () => {
  it("resolves GM.mcp or GM_mcp safely and returns null when absent", () => {
    expect(resolveViolentmonkeyMcp({})).toBeNull();
    const fakeMcp = { register: async () => async () => {} };
    expect(resolveViolentmonkeyMcp({ GM: { mcp: fakeMcp } })).toBe(fakeMcp);
    expect(resolveViolentmonkeyMcp({ GM_mcp: fakeMcp })).toBe(fakeMcp);
  });

  it("registers ggpp_status, ggpp_queue, ggpp_settings, and ggpp_dom_probe handlers and switches BetterQueue waitMode live", async () => {
    let registered: Record<string, any> | null = null;
    const emitted: Array<{ event: string; payload: unknown }> = [];
    const fakeU = {
      version: "0.2.253",
      plugins: {
        betterQueue: {
          enabled: true,
          settings: { store: { waitMode: "full", persistAcrossRefresh: true } },
        },
      },
    };
    const fakeKernel = {
      service: (name: string) =>
        name === "gemini"
          ? {
              route: () => ({ href: "https://gemini.google.com/app/abc12345", path: "/app/abc12345", conversationId: "abc12345", isHome: false }),
              isGenerating: () => false,
              isCurrentTurnGenerating: () => false,
              isAwaitingSubagentSynthesis: () => true,
            }
          : null,
      emit: (event: string, payload?: unknown) => {
        emitted.push({ event, payload });
      },
    };

    const ok = installViolentmonkeyMcpBridge(fakeU, fakeKernel, {
      GM: {
        mcp: {
          register: async (handlers: Record<string, any>) => {
            registered = handlers;
            return async () => {};
          },
        },
      },
    });
    expect(ok).toBe(true);
    expect(Object.keys(registered ?? {})).toEqual([
      "ggpp_status",
      "ggpp_queue",
      "ggpp_settings",
      "ggpp_dom_probe",
    ]);

    const handlers = buildGgppMcpHandlers(fakeU, fakeKernel, undefined);
    const status = await handlers.ggpp_status.handle();
    expect(status.version).toBe("0.2.253");
    expect(status.isAwaitingSubagentSynthesis).toBe(true);
    expect(status.betterQueue.waitMode).toBe("full");

    const switched = await handlers.ggpp_queue.handle({
      params: { action: "set_wait_mode", waitMode: "turn" },
    });
    expect(switched.ok).toBe(true);
    expect(switched.queue.waitMode).toBe("turn");
    expect(fakeU.plugins.betterQueue.settings.store.waitMode).toBe("turn");
    expect(emitted.some((e) => e.event === "settings:betterQueue")).toBe(true);
  });
});
