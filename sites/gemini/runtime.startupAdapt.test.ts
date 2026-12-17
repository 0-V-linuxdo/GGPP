/**
 * Independent regression tests for Userscript++ migration startup adapt:
 * - list settings stored as newline STRING but GG++ plugins expect string[]
 * - save array → persist string → read back array
 * - StartAt.Init may run before document.body exists (and the ready path)
 * - whenDocumentBody cancel/destroy before and after mount
 *
 * Does not build dist/userscript or touch acceptance evidence / other-thread files.
 */
import { expect, test, describe } from "bun:test";
import {
  coerceListSetting,
  serializeListSetting,
  whenDocumentBody,
  registerGgSchema,
  createGgContext,
  bindApi,
  getKernelFacade,
} from "./runtime";

describe("coerceListSetting / serializeListSetting", () => {
  test("empty string (USPP default for []) becomes [] — old bug: ''.map throws", () => {
    const raw = ""; // convertSettings joins [] → ""
    expect(() => (raw as any).map((x: string) => x)).toThrow();
    expect(coerceListSetting(raw)).toEqual([]);
    expect(coerceListSetting(raw).map((p) => p.trim()).filter(Boolean)).toEqual([]);
  });

  test("newline-joined default phrases become string[]", () => {
    const raw = [
      "Ask not what your country can do for you — ask what you can do for your country.",
      "It always seems impossible until it is done.",
    ].join("\n");
    expect(coerceListSetting(raw)).toEqual([
      "Ask not what your country can do for you — ask what you can do for your country.",
      "It always seems impossible until it is done.",
    ]);
  });

  test("arrays pass through (legacy migrate may write arrays)", () => {
    expect(coerceListSetting(["a", "b"])).toEqual(["a", "b"]);
  });

  test("null/undefined → []", () => {
    expect(coerceListSetting(null)).toEqual([]);
    expect(coerceListSetting(undefined)).toEqual([]);
  });

  test("serializeListSetting round-trips arrays to newline strings", () => {
    expect(serializeListSetting(["x", "y"])).toBe("x\ny");
    expect(serializeListSetting([])).toBe("");
    expect(serializeListSetting("already")).toBe("already");
  });

  test("skillBlocker empty blocked default path does not throw", () => {
    const blocked = coerceListSetting(""); // enabledByDefault plugin with default []
    const names = new Set(blocked.map((n) => n.trim().toLowerCase()).filter(Boolean));
    expect(names.size).toBe(0);
  });

  test("CRLF and trailing newline edges", () => {
    expect(coerceListSetting("a\r\nb\r\n")).toEqual(["a", "b", ""]);
    expect(coerceListSetting("solo\n")).toEqual(["solo", ""]);
    // non-string/non-array → single-element string[]
    expect(coerceListSetting(42)).toEqual(["42"]);
    expect(serializeListSetting(null)).toBe("");
    expect(serializeListSetting(undefined)).toBe("");
  });

  test("save array then read back as array (persist string in store)", () => {
    const stored = serializeListSetting(["alpha", "beta"]);
    expect(stored).toBe("alpha\nbeta");
    expect(typeof stored).toBe("string");
    expect(coerceListSetting(stored)).toEqual(["alpha", "beta"]);
    // empty list persists as "" and reads as []
    expect(coerceListSetting(serializeListSetting([]))).toEqual([]);
  });
});

describe("whenDocumentBody", () => {
  test("runs immediately when body already exists", () => {
    if (typeof document === "undefined") return;
    if (!document.body) {
      const b = document.createElement("body");
      document.documentElement.appendChild(b);
    }
    let seen: HTMLElement | null = null;
    const off = whenDocumentBody((body) => {
      seen = body;
    });
    expect(seen as HTMLElement | null).toBe(document.body as HTMLElement | null);
    off();
  });

  test("defers until DOMContentLoaded when body is missing (Init race)", () => {
    if (typeof document === "undefined" || typeof Event === "undefined") return;
    const original = document.body;
    if (!original) return;
    let expose = false;
    const desc = Object.getOwnPropertyDescriptor(document, "body");
    Object.defineProperty(document, "body", {
      configurable: true,
      enumerable: true,
      get() {
        return expose ? original : null;
      },
    });

    let mounted = false;
    const off = whenDocumentBody((_body) => {
      mounted = true;
    });
    expect(mounted).toBe(false);

    expose = true;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(mounted).toBe(true);
    off();

    if (desc) Object.defineProperty(document, "body", desc);
    else {
      Object.defineProperty(document, "body", {
        configurable: true,
        enumerable: true,
        get: () => original,
      });
    }
  });

  test("cancel before body arrives never mounts (destroy path)", () => {
    if (typeof document === "undefined" || typeof Event === "undefined") return;
    const original = document.body;
    if (!original) return;
    let expose = false;
    const desc = Object.getOwnPropertyDescriptor(document, "body");
    Object.defineProperty(document, "body", {
      configurable: true,
      enumerable: true,
      get() {
        return expose ? original : null;
      },
    });

    let mounted = false;
    const off = whenDocumentBody(() => {
      mounted = true;
    });
    off(); // simulate plugin stop / ctx.cleanup before DOMContentLoaded
    expose = true;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(mounted).toBe(false);

    if (desc) Object.defineProperty(document, "body", desc);
    else {
      Object.defineProperty(document, "body", {
        configurable: true,
        enumerable: true,
        get: () => original,
      });
    }
  });

  test("cancel after mount runs inner cleanup (mo/root destroy)", () => {
    if (typeof document === "undefined") return;
    if (!document.body) {
      document.documentElement.appendChild(document.createElement("body"));
    }
    let cleaned = false;
    const off = whenDocumentBody((_body) => {
      return () => {
        cleaned = true;
      };
    });
    expect(cleaned).toBe(false);
    off();
    expect(cleaned).toBe(true);
  });
});

describe("createGgContext list proxy", () => {
  test("settings.phrases reads USPP string store as string[]", () => {
    const store = { phrases: "one\ntwo\n" };
    const settings = { store, def: { phrases: { type: 0, ggList: true, default: "one\ntwo\n" } } };
    const U: any = {
      OptionType: { BOOLEAN: 3, NUMBER: 1, SELECT: 4, SLIDER: 5, STRING: 0 },
      plugins: {
        customGreeting: {
          name: "customGreeting",
          settings,
          started: true,
          ggDisplayName: "CustomGreeting",
          ggLiveSettings: false,
        },
      },
      version: "0.2.0",
      isPluginEnabled: () => true,
      pluginPhase: () => "running",
    };
    bindApi(U);
    const def = {
      id: "customGreeting",
      name: "CustomGreeting",
      description: "",
      settings: {
        phrases: {
          type: "list" as const,
          label: "Phrases",
          default: ["one", "two"],
        },
      },
      start() {},
    };
    registerGgSchema(def as any);
    const usppCtx = {
      signal: typeof AbortController !== "undefined" ? new AbortController().signal : ({} as AbortSignal),
      register: (_fn: () => void) => {},
      data: { get: async () => undefined, set: async () => {} },
      setInterval() {},
      setTimeout() {},
    };
    const ctx = createGgContext(U, usppCtx, def as any, settings);
    const phrases = ctx.settings.phrases as unknown as string[];
    expect(Array.isArray(phrases)).toBe(true);
    expect(phrases).toEqual(["one", "two", ""]);
    ctx.setSetting("phrases", ["a", "b"] as any);
    expect(store.phrases).toBe("a\nb");

    const facade = getKernelFacade()!;
    expect(facade.values("customGreeting").phrases as string[]).toEqual(["a", "b"]);
    const again = facade.plugin("customGreeting");
    expect(again?.def.settings?.phrases?.type).toBe("list");
  });

  test("KernelFacade setSetting then values round-trip list persistence", () => {
    const store: Record<string, unknown> = { blocked: "" };
    const settings = { store, def: { blocked: { type: 0, ggList: true, default: "" } } };
    const U: any = {
      OptionType: { BOOLEAN: 3, NUMBER: 1, SELECT: 4, SLIDER: 5, STRING: 0 },
      plugins: {
        skillBlocker: { name: "skillBlocker", settings, started: true, ggDisplayName: "SkillBlocker" },
      },
      version: "0.2.0",
      isPluginEnabled: () => true,
      pluginPhase: () => "running",
    };
    bindApi(U);
    registerGgSchema({
      id: "skillBlocker",
      name: "SkillBlocker",
      description: "",
      settings: { blocked: { type: "list", label: "Names", default: [] as string[] } },
      start() {},
    } as any);
    const facade = getKernelFacade()!;
    facade.setSetting("skillBlocker", "blocked", ["GemA", "GemB"]);
    expect(store.blocked).toBe("GemA\nGemB");
    expect(facade.values("skillBlocker").blocked).toEqual(["GemA", "GemB"]);
    // legacy migrate may leave an array in store — values still coerces
    store.blocked = ["legacy", "array"];
    expect(facade.values("skillBlocker").blocked).toEqual(["legacy", "array"]);
  });

  test("KernelFacade setSetting restarts running non-liveSettings plugins unless liveSettings or restartNeeded", () => {
    const calls: Array<{ id: string; enabled: boolean }> = [];
    const U: any = {
      OptionType: { BOOLEAN: 3, NUMBER: 1, SELECT: 4, SLIDER: 5, STRING: 0 },
      plugins: {
        nonLive: {
          name: "nonLive",
          ggLiveSettings: false,
          settings: { store: { width: 64 }, def: { width: { type: 1, default: 64 } } },
        },
        live: {
          name: "live",
          ggLiveSettings: true,
          settings: { store: { opacity: 100 }, def: { opacity: { type: 5, default: 100 } } },
        },
        needsReload: {
          name: "needsReload",
          ggLiveSettings: false,
          settings: { store: { flag: false }, def: { flag: { type: 3, default: false, restartNeeded: true } } },
        },
      },
      version: "0.2.0",
      isPluginEnabled: () => true,
      pluginPhase: () => "running",
      setPluginEnabled(id: string, enabled: boolean) {
        calls.push({ id, enabled });
      },
    };
    bindApi(U);
    const facade = getKernelFacade()!;

    facade.setSetting("nonLive", "width", 80);
    expect(calls).toEqual([
      { id: "nonLive", enabled: false },
      { id: "nonLive", enabled: true },
    ]);

    calls.length = 0;
    facade.setSetting("live", "opacity", 50);
    expect(calls).toEqual([]);

    facade.setSetting("needsReload", "flag", true);
    expect(calls).toEqual([]);
  });

  test("KernelFacade.plugin preserves color type and showIf from registered GG++ schema", () => {
    const showVisited = (v: Record<string, unknown>) => !!v.enableVisitedColor;
    const store = { linkColor: "#4a9eff", enableVisitedColor: false, visitedColor: "#9b59b6" };
    const settings = {
      store,
      def: {
        linkColor: { type: 0, default: "#4a9eff" },
        enableVisitedColor: { type: 3, default: false },
        visitedColor: { type: 0, default: "#9b59b6", disabled: (cfg: Record<string, unknown>) => !showVisited(cfg) },
      },
    };
    const U: any = {
      OptionType: { BOOLEAN: 3, NUMBER: 1, SELECT: 4, SLIDER: 5, STRING: 0 },
      plugins: {
        betterLinks: { name: "betterLinks", settings, started: true, ggDisplayName: "BetterLinks" },
      },
      version: "0.2.0",
      isPluginEnabled: () => true,
      pluginPhase: () => "running",
    };
    bindApi(U);
    registerGgSchema({
      id: "betterLinks",
      name: "BetterLinks",
      description: "",
      settings: {
        linkColor: { type: "color", label: "Link color", default: "#4a9eff" },
        enableVisitedColor: { type: "boolean", label: "Visited color", default: false },
        visitedColor: { type: "color", label: "Visited link color", default: "#9b59b6", showIf: showVisited },
      },
      start() {},
    } as any);

    const info = getKernelFacade()!.plugin("betterLinks");
    expect(info?.def.settings?.linkColor?.type).toBe("color");
    expect(info?.def.settings?.visitedColor?.type).toBe("color");
    expect(info?.def.settings?.visitedColor?.showIf?.({ enableVisitedColor: false })).toBe(false);
    expect(info?.def.settings?.visitedColor?.showIf?.({ enableVisitedColor: true })).toBe(true);
  });

  test("ctx.setSetting routes through KernelFacade.setSetting to restart non-liveSettings plugins and emit settings:<id>", () => {
    const calls: Array<{ id: string; enabled: boolean }> = [];
    const emitted: Array<Record<string, unknown>> = [];
    const store = { avatarUrl: "" };
    const settings = { store, def: { avatarUrl: { type: 0, default: "" } } };
    const U: any = {
      OptionType: { BOOLEAN: 3, NUMBER: 1, SELECT: 4, SLIDER: 5, STRING: 0 },
      plugins: {
        customSidebarIdentity: {
          name: "customSidebarIdentity",
          ggLiveSettings: false,
          settings,
          started: true,
          ggDisplayName: "CustomSidebarIdentity",
        },
      },
      version: "0.2.0",
      isPluginEnabled: () => true,
      pluginPhase: () => "running",
      setPluginEnabled(id: string, enabled: boolean) {
        calls.push({ id, enabled });
      },
    };
    bindApi(U);
    const def = {
      id: "customSidebarIdentity",
      name: "CustomSidebarIdentity",
      description: "",
      settings: { avatarUrl: { type: "string" as const, label: "Avatar URL", default: "" } },
      start() {},
    };
    const usppCtx = {
      signal: typeof AbortController !== "undefined" ? new AbortController().signal : ({} as AbortSignal),
      register: () => {},
      data: { get: async () => undefined, set: async () => {} },
      setInterval() {},
      setTimeout() {},
    };
    const ctx = createGgContext(U, usppCtx, def as any, settings);
    const facade = getKernelFacade()!;
    const off = facade.on("settings:customSidebarIdentity", (v) => emitted.push(v));

    ctx.setSetting("avatarUrl", "https://example.com/a.png");
    off();

    expect(store.avatarUrl).toBe("https://example.com/a.png");
    expect(calls).toEqual([
      { id: "customSidebarIdentity", enabled: false },
      { id: "customSidebarIdentity", enabled: true },
    ]);
    expect(emitted).toEqual([{ avatarUrl: "https://example.com/a.png" }]);
  });

  test("KernelFacade.plugin preserves updated date from ggUpdated or numeric updatedAt for Recent tab", () => {
    const preciseTs = Date.parse("2026-12-17T14:03:18.000Z");
    const U: any = {
      OptionType: { BOOLEAN: 3, NUMBER: 1, SELECT: 4, SLIDER: 5, STRING: 0 },
      plugins: {
        withString: { name: "withString", ggUpdated: "2026-12-08" },
        withEpoch: { name: "withEpoch", updatedAt: Date.parse("2026-12-07T00:00:00Z") },
        withPreciseEpoch: { name: "withPreciseEpoch", updatedAt: preciseTs },
        withStaleStringAndNewerEpoch: {
          name: "withStaleStringAndNewerEpoch",
          ggUpdated: "2026-12-14",
          updatedAt: preciseTs,
        },
        withoutDate: { name: "withoutDate" },
      },
      version: "0.2.54",
      isPluginEnabled: () => false,
      pluginPhase: () => "idle",
    };
    bindApi(U);
    const facade = getKernelFacade()!;
    expect(facade.plugin("withString")?.def.updated).toBe("2026-12-08");
    expect(facade.plugin("withEpoch")?.def.updated).toBe("2026-12-07");
    expect(facade.plugin("withPreciseEpoch")?.def.updated).toBe("2026-12-17T14:03:18.000Z");
    expect(facade.plugin("withStaleStringAndNewerEpoch")?.def.updated).toBe("2026-12-17T14:03:18.000Z");
    expect(facade.plugin("withoutDate")?.def.updated).toBeUndefined();
  });
});
