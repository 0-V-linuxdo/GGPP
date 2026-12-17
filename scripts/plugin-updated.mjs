import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";

/** True when a path inside a plugin directory is runtime code/assets rather than a test file. */
export function isPluginRuntimeFile(relPath) {
  const normalized = String(relPath || "").replace(/\\/g, "/");
  if (!normalized) return false;
  if (/(?:^|\/)__tests__\//.test(normalized)) return false;
  if (/\.(?:test|spec)\.[^/]+$/i.test(normalized)) return false;
  return true;
}

/** Extract plugin id & required flag from a plugin index.ts source file. */
export function inspectPluginSource(source, fallbackId) {
  const defIdx = source.indexOf("definePlugin(");
  const slice = defIdx >= 0 ? source.slice(defIdx, defIdx + 1500) : source;
  const id = slice.match(/\bid\s*:\s*["']([^"']+)["']/)?.[1] || fallbackId;
  const required = /\brequired\s*:\s*true\b/.test(slice);
  return { id, required };
}

function gitCommitTimestampMs(rootDir, pluginRelDir) {
  try {
    const out = execFileSync(
      "git",
      [
        "log",
        "-1",
        "--format=%ct",
        "--",
        pluginRelDir,
        `:(exclude)${pluginRelDir}/*.test.*`,
        `:(exclude)${pluginRelDir}/*.spec.*`,
        `:(exclude)${pluginRelDir}/**/*.test.*`,
        `:(exclude)${pluginRelDir}/**/*.spec.*`,
      ],
      { cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
    const sec = Number(out);
    return Number.isFinite(sec) && sec > 0 ? sec * 1000 : 0;
  } catch {
    return 0;
  }
}

function dirtyRuntimeMtimeMs(rootDir, pluginRelDir) {
  try {
    const out = execFileSync(
      "git",
      ["status", "--porcelain", "-uall", "--", pluginRelDir],
      { cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    let maxMs = 0;
    for (const rawLine of out.split(/\r?\n/)) {
      if (rawLine.length < 4) continue;
      let rel = rawLine.slice(3).trim();
      const arrow = rel.indexOf(" -> ");
      if (arrow >= 0) rel = rel.slice(arrow + 4).trim();
      if (rel.startsWith('"') && rel.endsWith('"')) {
        try {
          rel = JSON.parse(rel);
        } catch {
          rel = rel.slice(1, -1);
        }
      }
      if (!isPluginRuntimeFile(rel)) continue;
      const abs = join(rootDir, rel);
      if (!existsSync(abs)) continue;
      const st = statSync(abs);
      if (st.isFile() && Number.isFinite(st.mtimeMs) && st.mtimeMs > maxMs) {
        maxMs = Math.floor(st.mtimeMs);
      }
    }
    return maxMs;
  } catch {
    return 0;
  }
}

/**
 * Collect the latest runtime-file update timestamp (epoch ms) for every non-required
 * plugin under `sites/gemini/plugins/*` using git commit history plus any uncommitted
 * working-tree runtime edits (so pre-commit release builds stay accurate).
 */
export function collectPluginUpdatedMap(rootDir, pluginsRelBase = "sites/gemini/plugins") {
  const pluginsAbs = join(rootDir, pluginsRelBase);
  if (!existsSync(pluginsAbs)) return {};

  const entries = [];
  for (const dirent of readdirSync(pluginsAbs, { withFileTypes: true })) {
    if (!dirent.isDirectory()) continue;
    const indexAbs = join(pluginsAbs, dirent.name, "index.ts");
    if (!existsSync(indexAbs)) continue;
    const { id, required } = inspectPluginSource(readFileSync(indexAbs, "utf8"), dirent.name);
    if (required) continue;

    const pluginRelDir = posix.join(pluginsRelBase.replace(/\\/g, "/"), dirent.name);
    const gitMs = gitCommitTimestampMs(rootDir, pluginRelDir);
    const dirtyMs = dirtyRuntimeMtimeMs(rootDir, pluginRelDir);
    const bestMs = Math.max(gitMs, dirtyMs);
    if (bestMs > 0) entries.push([id, bestMs]);
  }

  entries.sort(([a], [b]) => a.localeCompare(b));
  return Object.fromEntries(entries);
}
