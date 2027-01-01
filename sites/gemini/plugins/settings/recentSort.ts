import type { PluginInfo } from "../../runtime";

export const RECENT_DAYS = 7;
export const NEW_PLUGIN_DAYS = 2;
export const DAY_MS = 86_400_000;
export const BASELINE_SEEN_SENTINEL = 1;
const BULK_SEED_WINDOW_MS = 5_000;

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

/**
 * Reconcile persisted `firstSeen` timestamps against the installed plugin catalog:
 * - Fresh installs (`firstSeen` has no eligible plugin entries) seed baseline plugins with
 *   `BASELINE_SEEN_SENTINEL` (`1`) instead of `Date.now()` so subsequent reloads within 48h
 *   never mark the entire baseline catalog `"New"`.
 * - Profiles previously affected by the legacy `fresh -> Date.now()` bulk-seed bug (where the
 *   earliest non-sentinel cohort `[minTs, minTs + 5s]` stamped >= 50% and >= 10 eligible plugins
 *   at once) are self-healed to `BASELINE_SEEN_SENTINEL`, while genuinely newer plugins added in
 *   later updates keep their real timestamps.
 * - Any newly shipped plugin absent from a non-fresh `firstSeen` map is stamped with `now`.
 */
export function reconcilePluginFirstSeen(
  firstSeen: Record<string, number>,
  plugins: PluginInfo[],
  now = Date.now(),
): boolean {
  let changed = false;
  const eligibleIds: string[] = [];
  for (const p of plugins) {
    if (p.def.required || p.def.hidden) continue;
    eligibleIds.push(p.def.id);
  }

  let existingEligibleCount = 0;
  let minNonSentinel = Number.POSITIVE_INFINITY;
  for (const id of eligibleIds) {
    const ts = firstSeen[id];
    if (typeof ts === "number" && Number.isFinite(ts) && ts > 0) {
      existingEligibleCount++;
      if (ts > BASELINE_SEEN_SENTINEL && ts < minNonSentinel) {
        minNonSentinel = ts;
      }
    }
  }

  if (existingEligibleCount === 0) {
    for (const id of eligibleIds) {
      if (firstSeen[id] !== BASELINE_SEEN_SENTINEL) {
        firstSeen[id] = BASELINE_SEEN_SENTINEL;
        changed = true;
      }
    }
    return changed;
  }

  if (Number.isFinite(minNonSentinel) && eligibleIds.length >= 10) {
    const bulkThreshold = Math.max(10, Math.floor(eligibleIds.length * 0.5));
    let earliestCohortCount = 0;
    for (const id of eligibleIds) {
      const ts = firstSeen[id];
      if (typeof ts === "number" && ts >= minNonSentinel && ts <= minNonSentinel + BULK_SEED_WINDOW_MS) {
        earliestCohortCount++;
      }
    }
    if (earliestCohortCount >= bulkThreshold) {
      for (const id of eligibleIds) {
        const ts = firstSeen[id];
        if (typeof ts === "number" && ts >= minNonSentinel && ts <= minNonSentinel + BULK_SEED_WINDOW_MS) {
          firstSeen[id] = BASELINE_SEEN_SENTINEL;
          changed = true;
        }
      }
    }
  }

  for (const id of eligibleIds) {
    const ts = firstSeen[id];
    if (!(typeof ts === "number" && Number.isFinite(ts) && ts > 0)) {
      firstSeen[id] = now;
      changed = true;
    }
  }

  return changed;
}

export function isNewlyAddedPlugin(
  p: PluginInfo,
  firstSeen: Readonly<Record<string, number>>,
  now = Date.now(),
  newDays = NEW_PLUGIN_DAYS,
): boolean {
  if (p.def.required || p.def.hidden) return false;
  const seen = firstSeen[p.def.id];
  if (typeof seen !== "number" || !Number.isFinite(seen) || seen <= BASELINE_SEEN_SENTINEL) return false;
  return now - seen >= -60_000 && now - seen < newDays * DAY_MS;
}
