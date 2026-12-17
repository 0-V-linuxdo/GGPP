import type { PluginInfo } from "../../runtime";

export const RECENT_DAYS = 7;
export const DAY_MS = 86_400_000;

/** Parse a plugin's `def.updated` (YYYY-MM-DD or ISO-8601 timestamp) into epoch ms, or 0 if absent/invalid. */
export function parseRecentStamp(updated?: string): number {
  if (!updated) return 0;
  const t = Date.parse(updated.length === 10 ? `${updated}T00:00:00Z` : updated);
  return Number.isFinite(t) ? t : 0;
}

/**
 * Filter and sort plugins for the Settings → Plugins → Recent tab:
 * excludes required infrastructure plugins, keeps plugins updated within `recentDays`,
 * and sorts newest-first (exact timestamp descending) with case-insensitive name tie-break.
 */
export function sortRecentPlugins(
  plugins: PluginInfo[],
  now = Date.now(),
  recentDays = RECENT_DAYS,
): PluginInfo[] {
  const cutoff = now - recentDays * DAY_MS;
  return plugins
    .filter((p) => !p.def.required && parseRecentStamp(p.def.updated) >= cutoff)
    .sort(
      (a, b) =>
        parseRecentStamp(b.def.updated) - parseRecentStamp(a.def.updated) ||
        a.def.name.localeCompare(b.def.name, undefined, { sensitivity: "base" }),
    );
}
