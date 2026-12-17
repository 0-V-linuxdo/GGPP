import { describe, expect, test } from "bun:test";
import type { PluginInfo } from "../../runtime";
import { formatUpdatedStamp, parseUpdatedStamp, resolvePluginUpdated } from "../../shims/types";
import { parseRecentStamp, sortRecentPlugins } from "./recentSort";

function makePlugin(id: string, name: string, updated?: string, required = false): PluginInfo {
  return {
    def: {
      id,
      name,
      description: "",
      tags: [],
      required,
      updated,
      start: () => {},
    },
    state: "running",
    enabled: true,
    implicit: false,
    neededBy: [],
  };
}

describe("Settings Recent tab sorting and timestamp resolution", () => {
  test("parseRecentStamp handles YYYY-MM-DD, full ISO-8601 timestamps, and invalid values", () => {
    expect(parseRecentStamp("2026-12-16")).toBe(Date.parse("2026-12-16T00:00:00Z"));
    expect(parseRecentStamp("2026-12-17T14:03:18.000Z")).toBe(Date.parse("2026-12-17T14:03:18.000Z"));
    expect(parseRecentStamp(undefined)).toBe(0);
    expect(parseRecentStamp("not-a-date")).toBe(0);
  });

  test("sortRecentPlugins orders intra-day updates strictly newest-first with alphabetical tie-break", () => {
    const now = Date.parse("2026-12-17T14:20:00.000Z");
    const plugins = [
      makePlugin("betterLinks", "BetterLinks", "2026-12-16T10:00:00.000Z"),
      makePlugin("chatListStatus", "ChatListStatus", "2026-12-17T13:47:24.000Z"),
      makePlugin("betterSidebar", "BetterSidebar", "2026-12-17T13:52:15.000Z"),
      makePlugin("responseMenuCleaner", "ResponseMenuCleaner", "2026-12-17T14:03:18.000Z"),
      makePlugin("betterComposer", "BetterComposer", "2026-12-17T14:03:18.000Z"),
      makePlugin("usageDisplay", "UsageDisplay", "2026-12-17T13:47:24.000Z"),
      makePlugin("ui", "UI", "2026-12-17T14:15:00.000Z", true),
      makePlugin("ancient", "Ancient", "2026-10-14"),
      makePlugin("undated", "Undated", undefined),
    ];

    const sorted = sortRecentPlugins(plugins, now);
    expect(sorted.map((p) => p.def.id)).toEqual([
      // v0.2.191 (14:03:18) — alphabetical tie-break
      "betterComposer",
      "responseMenuCleaner",
      // v0.2.190 (13:52:15)
      "betterSidebar",
      // v0.2.189 (13:47:24) — alphabetical tie-break
      "chatListStatus",
      "usageDisplay",
      // v0.2.175 (Dec 16)
      "betterLinks",
    ]);
  });

  test("resolvePluginUpdated prefers newer build timestamp over stale manual updated string", () => {
    const buildMap = {
      responseMenuCleaner: Date.parse("2026-12-17T14:03:18.000Z"),
      usageDisplay: Date.parse("2026-12-17T13:47:24.000Z"),
      ui: Date.parse("2026-12-17T14:10:00.000Z"),
    };

    const rmc = resolvePluginUpdated("responseMenuCleaner", "2026-12-15", false, buildMap);
    expect(rmc.updatedAt).toBe(buildMap.responseMenuCleaner);
    expect(rmc.ggUpdated).toBe("2026-12-17T14:03:18.000Z");

    const usage = resolvePluginUpdated("usageDisplay", "2026-10-21", false, buildMap);
    expect(usage.updatedAt).toBe(buildMap.usageDisplay);
    expect(usage.ggUpdated).toBe("2026-12-17T13:47:24.000Z");

    // Manual date wins when build map has no newer entry
    const manualOnly = resolvePluginUpdated("custom", "2026-12-16", false, {});
    expect(manualOnly.updatedAt).toBe(parseUpdatedStamp("2026-12-16"));
    expect(manualOnly.ggUpdated).toBe("2026-12-16");

    // Required plugins are never auto-stamped from buildMap
    const req = resolvePluginUpdated("ui", undefined, true, buildMap);
    expect(req.updatedAt).toBeUndefined();
    expect(req.ggUpdated).toBeUndefined();

    // Midnight UTC formats cleanly as YYYY-MM-DD; non-midnight preserves full ISO
    expect(formatUpdatedStamp(Date.parse("2026-12-16T00:00:00.000Z"))).toBe("2026-12-16");
    expect(formatUpdatedStamp(Date.parse("2026-12-17T14:03:18.000Z"))).toBe("2026-12-17T14:03:18.000Z");
  });
});
