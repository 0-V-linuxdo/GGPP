import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectPluginUpdatedMap, inspectPluginSource, isPluginRuntimeFile } from "./plugin-updated.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("plugin-updated build metadata", () => {
  test("isPluginRuntimeFile ignores test/spec files and keeps runtime source/css", () => {
    expect(isPluginRuntimeFile("sites/gemini/plugins/foo/index.ts")).toBe(true);
    expect(isPluginRuntimeFile("sites/gemini/plugins/foo/rules.ts")).toBe(true);
    expect(isPluginRuntimeFile("sites/gemini/plugins/foo/style.css")).toBe(true);
    expect(isPluginRuntimeFile("sites/gemini/plugins/foo/foo.test.ts")).toBe(false);
    expect(isPluginRuntimeFile("sites/gemini/plugins/foo/foo.spec.ts")).toBe(false);
    expect(isPluginRuntimeFile("sites/gemini/plugins/foo/__tests__/bar.ts")).toBe(false);
  });

  test("inspectPluginSource extracts id from definePlugin and detects required plugins", () => {
    const src = `
      const palette = [{ id: "blue", hex: "#00f" }];
      export default definePlugin({
        id: "recentTopics",
        name: "RecentTopics",
      });
    `;
    expect(inspectPluginSource(src, "recentTopics")).toEqual({ id: "recentTopics", required: false });

    const reqSrc = `export default definePlugin({ id: "settings", name: "Settings", required: true });`;
    expect(inspectPluginSource(reqSrc, "settings")).toEqual({ id: "settings", required: true });
  });

  test("collectPluginUpdatedMap populates live timestamps for non-required plugins and skips required plugins", () => {
    const map = collectPluginUpdatedMap(ROOT);

    // Required infrastructure plugins are not auto-stamped
    expect(map.ui).toBeUndefined();
    expect(map.gemini).toBeUndefined();
    expect(map.menus).toBeUndefined();
    expect(map.chatBar).toBeUndefined();
    expect(map.settings).toBeUndefined();

    // Recently updated plugins have real timestamps strictly newer than their stale manual dates (2026-12-16)
    const dec17Start = Date.parse("2026-12-17T00:00:00Z");
    for (const id of [
      "responseMenuCleaner",
      "betterComposer",
      "compactRightSidebar",
      "messageStars",
      "settingsMenuCleaner",
      "betterSidebar",
      "chatListStatus",
      "usageDisplay",
      "betterMentions",
    ]) {
      expect(map[id]).toBeGreaterThanOrEqual(dec17Start);
    }

    // Deterministic sorted keys
    const keys = Object.keys(map);
    expect(keys).toEqual([...keys].sort((a, b) => a.localeCompare(b)));
  });

  test("collectPluginUpdatedMap orders intra-day commits newest-first and handles dirty runtime vs test-only edits", () => {
    const tmp = mkdtempSync(join(tmpdir(), "ggpp-plugin-updated-"));
    try {
      const git = (args: string[], env?: Record<string, string>) =>
        execFileSync("git", args, {
          cwd: tmp,
          encoding: "utf8",
          env: { ...process.env, ...env },
          stdio: ["ignore", "pipe", "pipe"],
        });

      git(["init"]);
      git(["config", "user.name", "Test"]);
      git(["config", "user.email", "test@example.com"]);

      const alphaDir = join(tmp, "sites/gemini/plugins/alpha");
      const betaDir = join(tmp, "sites/gemini/plugins/beta");
      const gammaDir = join(tmp, "sites/gemini/plugins/gamma");
      mkdirSync(alphaDir, { recursive: true });
      mkdirSync(betaDir, { recursive: true });
      mkdirSync(gammaDir, { recursive: true });

      writeFileSync(join(alphaDir, "index.ts"), 'export default definePlugin({ id: "alpha", name: "Alpha" });\n');
      writeFileSync(join(betaDir, "index.ts"), 'export default definePlugin({ id: "beta", name: "Beta" });\n');
      writeFileSync(join(gammaDir, "index.ts"), 'export default definePlugin({ id: "gamma", name: "Gamma" });\n');
      git(["add", "."]);
      git(["commit", "-m", "initial"], {
        GIT_AUTHOR_DATE: "2026-12-16T10:00:00Z",
        GIT_COMMITTER_DATE: "2026-12-16T10:00:00Z",
      });

      // Second commit updates beta on Dec 17 at 13:52:15Z
      writeFileSync(join(betaDir, "index.ts"), 'export default definePlugin({ id: "beta", name: "Beta v2" });\n');
      git(["add", "."]);
      git(["commit", "-m", "v2 beta"], {
        GIT_AUTHOR_DATE: "2026-12-17T13:52:15Z",
        GIT_COMMITTER_DATE: "2026-12-17T13:52:15Z",
      });

      // Third commit updates gamma on Dec 17 at 14:03:18Z (same day, later time)
      writeFileSync(join(gammaDir, "index.ts"), 'export default definePlugin({ id: "gamma", name: "Gamma v2" });\n');
      git(["add", "."]);
      git(["commit", "-m", "v3 gamma"], {
        GIT_AUTHOR_DATE: "2026-12-17T14:03:18Z",
        GIT_COMMITTER_DATE: "2026-12-17T14:03:18Z",
      });

      const committedMap = collectPluginUpdatedMap(tmp);
      expect(committedMap.gamma).toBe(Date.parse("2026-12-17T14:03:18Z"));
      expect(committedMap.beta).toBe(Date.parse("2026-12-17T13:52:15Z"));
      expect(committedMap.alpha).toBe(Date.parse("2026-12-16T10:00:00Z"));
      expect(committedMap.gamma).toBeGreaterThan(committedMap.beta);
      expect(committedMap.beta).toBeGreaterThan(committedMap.alpha);

      // Uncommitted test-only file in beta must NOT bump beta
      const betaTest = join(betaDir, "beta.test.ts");
      writeFileSync(betaTest, "// test\n");
      const future = new Date("2026-12-17T15:00:00Z");
      utimesSync(betaTest, future, future);

      // Uncommitted runtime edit in alpha MUST bump alpha above gamma
      const alphaIndex = join(alphaDir, "index.ts");
      writeFileSync(alphaIndex, 'export default definePlugin({ id: "alpha", name: "Alpha v2" });\n');
      utimesSync(alphaIndex, future, future);

      const dirtyMap = collectPluginUpdatedMap(tmp);
      expect(dirtyMap.alpha).toBe(future.getTime());
      expect(dirtyMap.alpha).toBeGreaterThan(dirtyMap.gamma);
      expect(dirtyMap.beta).toBe(Date.parse("2026-12-17T13:52:15Z"));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
