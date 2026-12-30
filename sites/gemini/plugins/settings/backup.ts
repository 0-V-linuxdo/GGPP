import { h } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { serializeListSetting, type KernelFacade as Kernel, type UsppLike } from "../../runtime";
import type { UiApi } from "../ui";

export const BACKUP_FORMAT = "userscript-pp-settings";

export const PLUGIN_ID_RENAMES: ReadonlyArray<readonly [string, string]> = [
  ["neonTaskHigh", "taskThinking"],
];

/**
 * Core user configuration stored inside per-plugin `ctx.data` (`U.DataStore`)
 * rather than `PlainSettings.plugins`. Always exported & restored even when
 * "Include plugin data" (runtime caches/history) is off, matching Userscript++
 * where Themes, Quick CSS, and UI pins are part of standard settings backups.
 */
export const CORE_CONFIG_DATA_KEYS: Readonly<Record<string, readonly string[]>> = {
  settings: ["favorites", "pins"],
  themes: ["themes"],
  quickCss: ["css", "enabled"],
  settingsFlyout: ["menuPlugins"],
  settingsMenuCleaner: ["quickHidden"],
  betterModeSelect: ["pins"],
  betterMentions: ["state"],
  autoConnectors: ["assigned", "manualCatalog", "hiddenCatalog", "paused"],
  customInstructions: ["presets", "assigned"],
};

const CORE_CONFIG_DATA_LABELS: Readonly<Record<string, string>> = {
  settings: "Favorites & pins",
  themes: "Themes",
  quickCss: "Quick CSS",
  settingsFlyout: "SettingsFlyout",
  settingsMenuCleaner: "SettingsMenuCleaner",
  betterModeSelect: "BetterModeSelect",
  betterMentions: "BetterMentions",
  autoConnectors: "AutoConnectors",
  customInstructions: "CustomInstructions",
};

/** Sensitive per-plugin `ctx.data` keys excluded unless `includeSensitive` is true. */
export const SENSITIVE_DATA_KEYS: Readonly<Record<string, readonly string[]>> = {
  accountSwitcher: ["accounts"],
};

export interface PluginDataBucket {
  site: Record<string, unknown>;
  global: Record<string, unknown>;
}

export interface GgBackupPayload {
  format: typeof BACKUP_FORMAT;
  script?: string;
  version: string;
  exportedAt: string;
  includePluginData?: boolean;
  settings: { plugins: Record<string, Record<string, unknown>> };
  data?: Record<string, PluginDataBucket>;
}

export interface InvalidImportEntry {
  plugin: string;
  key: string;
  reason: string;
}

export interface ParsedGgBackup {
  settings: { plugins: Record<string, Record<string, unknown>> };
  data: Record<string, PluginDataBucket> | null;
  includePluginData: boolean;
  invalidData: InvalidImportEntry[];
  summary: {
    plugins: number;
    enabled: number;
    themes: number;
    quickCss: boolean;
    dataPlugins: number;
    version: string | null;
    exportedAt: string | null;
  };
}

export interface GgImportPreview {
  turnOn: string[];
  turnOff: string[];
  changed: number;
  changedData: string[];
  invalid: InvalidImportEntry[];
}

export function backupFilename(now = new Date()): string {
  return `ggpp-settings-${now.toISOString().slice(0, 10)}.json`;
}

function resolveActionMountHost(host?: HTMLElement | null): HTMLElement {
  if (host?.isConnected) return host;
  return document.body || document.documentElement;
}

export function downloadJson(obj: unknown, filename: string, host?: HTMLElement | null): void {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  resolveActionMountHost(host).appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1000);
}

export function pickJsonFile(host?: HTMLElement | null): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json";
    input.style.display = "none";
    let settled = false;
    let focusCleanupTimer: ReturnType<typeof setTimeout> | undefined;
    const onWindowFocus = () => {
      clearTimeout(focusCleanupTimer);
      focusCleanupTimer = setTimeout(() => {
        if (!settled && !input.files?.length) finish(null);
      }, 450);
    };
    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(focusCleanupTimer);
      window.removeEventListener("focus", onWindowFocus);
      input.remove();
      resolve(val);
    };
    input.addEventListener("change", () => {
      const f = input.files?.[0];
      if (!f) {
        finish(null);
        return;
      }
      f.text().then(finish, () => finish(null));
    });
    input.addEventListener("cancel", () => finish(null));
    window.addEventListener("focus", onWindowFocus);
    resolveActionMountHost(host).appendChild(input);
    input.click();
  });
}

function remapPluginId(id: string): string {
  for (const [oldId, newId] of PLUGIN_ID_RENAMES) {
    if (id === oldId) return newId;
  }
  return id;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function cloneJson<T>(v: T): T {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

async function readPluginBucketKeys(
  U: UsppLike,
  pluginId: string,
  allowedSiteKeys?: readonly string[],
): Promise<PluginDataBucket> {
  const store = U?.DataStore?.for?.(pluginId);
  const site: Record<string, unknown> = {};
  const glob: Record<string, unknown> = {};
  if (!store) return { site, global: glob };
  try {
    const siteKeys: string[] = allowedSiteKeys
      ? [...allowedSiteKeys]
      : typeof store.keys === "function"
        ? await store.keys()
        : [];
    for (const k of siteKeys) {
      const val = await store.get(k);
      if (val !== undefined) site[k] = cloneJson(val);
    }
  } catch {
    /* ignore isolated IDB failure */
  }
  if (!allowedSiteKeys && store.global && typeof store.global.keys === "function") {
    try {
      for (const gk of await store.global.keys()) {
        const gVal = await store.global.get(gk);
        if (gVal !== undefined) glob[gk] = cloneJson(gVal);
      }
    } catch {
      /* ignore */
    }
  }
  return { site, global: glob };
}

export async function exportGgBackup(
  U: UsppLike,
  kernel: Kernel,
  opts: { includeSensitive?: boolean; includeData?: boolean } = {},
): Promise<GgBackupPayload> {
  const includeSensitive = Boolean(opts.includeSensitive);
  const includeData = Boolean(opts.includeData);

  const base =
    typeof U?.exportSettings === "function"
      ? U.exportSettings({ includeSensitive })
      : {
          format: BACKUP_FORMAT,
          version: kernel.version,
          exportedAt: new Date().toISOString(),
          settings: { plugins: {} },
        };

  const data: Record<string, PluginDataBucket> = {};

  if (includeData) {
    const allNames = Array.from(
      new Set([
        ...Object.keys(U?.plugins ?? {}),
        ...kernel.plugins().map((p) => p.def.id),
        ...Object.keys(CORE_CONFIG_DATA_KEYS),
        ...Object.keys(SENSITIVE_DATA_KEYS),
      ]),
    ).filter((n) => n && n !== "Settings");
    const rawAll: Record<string, PluginDataBucket> =
      typeof U?.exportData === "function" ? await U.exportData(allNames) : {};
    for (const [name, bucket] of Object.entries(rawAll)) {
      data[name] = {
        site: cloneJson(bucket?.site ?? {}),
        global: cloneJson(bucket?.global ?? {}),
      };
    }
    // Always include explicit buckets for core config plugins so importing a clean backup
    // resets existing themes / Quick CSS / favorites cleanly and snapshots them into Undo storage.
    for (const corePlugin of Object.keys(CORE_CONFIG_DATA_KEYS)) {
      if (!data[corePlugin]) {
        data[corePlugin] = await readPluginBucketKeys(U, corePlugin, CORE_CONFIG_DATA_KEYS[corePlugin]);
      }
    }
  } else {
    for (const [pluginId, keys] of Object.entries(CORE_CONFIG_DATA_KEYS)) {
      data[pluginId] = await readPluginBucketKeys(U, pluginId, keys);
    }
    // Preserve cross-site global BetterMentions config state (`betterMentions:state`) if present
    const bmStore = U?.DataStore?.for?.("betterMentions");
    if (bmStore?.global?.get) {
      try {
        const gv = await bmStore.global.get("betterMentions:state");
        if (gv !== undefined) data.betterMentions.global["betterMentions:state"] = cloneJson(gv);
        const gvShort = await bmStore.global.get("state");
        if (gvShort !== undefined) data.betterMentions.global.state = cloneJson(gvShort);
      } catch {
        /* ignore */
      }
    }
    if (includeSensitive) {
      for (const [pluginId, keys] of Object.entries(SENSITIVE_DATA_KEYS)) {
        const bucket = await readPluginBucketKeys(U, pluginId, keys);
        if (Object.keys(bucket.site).length || Object.keys(bucket.global).length) {
          data[pluginId] = bucket;
        }
      }
    }
  }

  if (!includeSensitive) {
    for (const [pluginId, keys] of Object.entries(SENSITIVE_DATA_KEYS)) {
      const bucket = data[pluginId];
      if (!bucket) continue;
      for (const k of keys) {
        delete bucket.site[k];
        delete bucket.global[k];
      }
      if (!Object.keys(bucket.site).length && !Object.keys(bucket.global).length && !(pluginId in CORE_CONFIG_DATA_KEYS)) {
        delete data[pluginId];
      }
    }
  }

  return {
    format: BACKUP_FORMAT,
    script: "ggpp",
    version: String(base?.version ?? kernel.version),
    exportedAt: String(base?.exportedAt ?? new Date().toISOString()),
    includePluginData: includeData,
    settings: base?.settings ?? { plugins: {} },
    data,
  };
}

function normalizeLegacyOrRawSettings(rawObj: any): any {
  if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) return rawObj;
  if (rawObj.format === BACKUP_FORMAT || isPlainObject(rawObj.plugins)) {
    return rawObj;
  }
  // Support legacy pre-USPP `ggpp:settings` format `{ [pluginId]: { enabled?: boolean, values?: { ... } } }`
  const entries = Object.entries(rawObj);
  const looksLegacyGg =
    entries.length > 0 &&
    entries.every(
      ([, v]) =>
        isPlainObject(v) &&
        ("enabled" in v || "values" in v),
    );
  if (!looksLegacyGg) return rawObj;
  const plugins: Record<string, Record<string, unknown>> = {};
  for (const [id, entry] of entries) {
    const out: Record<string, unknown> = {};
    if (typeof (entry as any).enabled === "boolean") out.enabled = (entry as any).enabled;
    if (isPlainObject((entry as any).values)) {
      Object.assign(out, (entry as any).values);
    }
    plugins[remapPluginId(id)] = out;
  }
  return { plugins };
}

type FieldExpectation = "array" | "string" | "boolean" | "object" | "themesArray";

const DATA_KEY_SCHEMAS: Readonly<Record<string, Readonly<Record<string, FieldExpectation>>>> = {
  settings: { favorites: "array", pins: "array" },
  themes: { themes: "themesArray" },
  quickCss: { css: "string", enabled: "boolean" },
  settingsFlyout: { menuPlugins: "object" },
  settingsMenuCleaner: { quickHidden: "array" },
  betterModeSelect: { pins: "array" },
  betterMentions: { state: "object" },
  autoConnectors: {
    assigned: "object",
    manualCatalog: "array",
    hiddenCatalog: "array",
    paused: "boolean",
  },
  customInstructions: { presets: "array", assigned: "object" },
  accountSwitcher: { accounts: "array" },
};

function validateDataFieldValue(expectation: FieldExpectation, val: unknown): { ok: boolean; value?: unknown; reason?: string } {
  switch (expectation) {
    case "array":
      return Array.isArray(val) ? { ok: true, value: val } : { ok: false, reason: "expected array" };
    case "string":
      return typeof val === "string" ? { ok: true, value: val } : { ok: false, reason: "expected string" };
    case "boolean":
      return typeof val === "boolean" ? { ok: true, value: val } : { ok: false, reason: "expected boolean" };
    case "object":
      return isPlainObject(val) ? { ok: true, value: val } : { ok: false, reason: "expected object" };
    case "themesArray": {
      if (!Array.isArray(val)) return { ok: false, reason: "expected array" };
      const validThemes = val.filter(
        (item) =>
          isPlainObject(item) &&
          typeof item.id === "string" &&
          item.id.trim().length > 0 &&
          (typeof item.css === "string" || typeof item.url === "string"),
      );
      if (validThemes.length !== val.length && validThemes.length === 0 && val.length > 0) {
        return { ok: false, reason: "invalid theme entries" };
      }
      return { ok: true, value: validThemes };
    }
  }
}

export function sanitizeGgPluginData(
  rawData: unknown,
): { data: Record<string, PluginDataBucket> | null; invalidData: InvalidImportEntry[] } {
  const invalidData: InvalidImportEntry[] = [];
  if (rawData == null) return { data: null, invalidData };
  if (!isPlainObject(rawData)) {
    invalidData.push({ plugin: "data", key: "*", reason: "expected object" });
    return { data: null, invalidData };
  }
  const out: Record<string, PluginDataBucket> = {};
  for (const [rawPluginId, rawBucket] of Object.entries(rawData)) {
    const pluginId = remapPluginId(rawPluginId);
    if (!isPlainObject(rawBucket)) {
      invalidData.push({ plugin: pluginId, key: "data", reason: "invalid data bucket" });
      continue;
    }
    let site: Record<string, unknown> = {};
    let glob: Record<string, unknown> = {};
    if (rawBucket.site !== undefined) {
      if (isPlainObject(rawBucket.site)) site = cloneJson(rawBucket.site);
      else invalidData.push({ plugin: pluginId, key: "data.site", reason: "expected object" });
    }
    if (rawBucket.global !== undefined) {
      if (isPlainObject(rawBucket.global)) glob = cloneJson(rawBucket.global);
      else invalidData.push({ plugin: pluginId, key: "data.global", reason: "expected object" });
    }
    const schema = DATA_KEY_SCHEMAS[pluginId];
    if (schema) {
      const sensitiveKeys = new Set(SENSITIVE_DATA_KEYS[pluginId] ?? []);
      for (const [fieldKey, expectation] of Object.entries(schema)) {
        if (fieldKey in site) {
          const rawVal = site[fieldKey];
          // Redacted/null sensitive placeholders silently fall back to existing local values during applyGgImport.
          if (sensitiveKeys.has(fieldKey) && (rawVal == null || rawVal === "")) {
            delete site[fieldKey];
            continue;
          }
          const check = validateDataFieldValue(expectation, rawVal);
          if (!check.ok) {
            delete site[fieldKey];
            invalidData.push({
              plugin: pluginId,
              key: `data.${fieldKey}`,
              reason: check.reason ?? "invalid type",
            });
          } else {
            site[fieldKey] = check.value;
          }
        }
      }
    }
    if (pluginId in out) {
      out[pluginId] = {
        site: { ...site, ...out[pluginId].site },
        global: { ...glob, ...out[pluginId].global },
      };
    } else {
      out[pluginId] = { site, global: glob };
    }
  }
  return { data: out, invalidData };
}

function normalizeImportedSettingsAndData(
  U: UsppLike,
  settings: { plugins: Record<string, Record<string, unknown>> },
  data: Record<string, PluginDataBucket> | null,
): void {
  if (isPlainObject(settings?.plugins)) {
    for (const [oldId, newId] of PLUGIN_ID_RENAMES) {
      if (oldId in settings.plugins) {
        if (!(newId in settings.plugins)) {
          settings.plugins[newId] = settings.plugins[oldId];
        }
        delete settings.plugins[oldId];
      }
    }
    // Coerce array values for `type: "list"` (`ggList`) settings to newline strings as USPP OptionType.STRING expects
    for (const [pluginId, conf] of Object.entries(settings.plugins)) {
      if (!isPlainObject(conf)) continue;
      const def = U?.plugins?.[pluginId]?.settings?.def;
      if (!def) continue;
      for (const [k, v] of Object.entries(conf)) {
        if (k === "enabled") continue;
        if (Array.isArray(v) && (def[k] as any)?.ggList) {
          conf[k] = serializeListSetting(v);
        }
      }
    }
  }

  if (data) {
    const settingsSite = data.settings?.site;
    if (isPlainObject(settingsSite)) {
      if (Array.isArray(settingsSite.favorites)) {
        settingsSite.favorites = settingsSite.favorites
          .map((id) => remapPluginId(String(id)))
          .filter((id, i, a) => a.indexOf(id) === i);
      }
      if (Array.isArray(settingsSite.pins)) {
        settingsSite.pins = settingsSite.pins
          .map((id) => remapPluginId(String(id)))
          .filter((id, i, a) => a.indexOf(id) === i);
      }
    }
  }
}

function inferIncludePluginData(
  rawObj: any,
  data: Record<string, PluginDataBucket> | null,
): boolean {
  if (typeof rawObj?.includePluginData === "boolean") {
    return rawObj.includePluginData;
  }
  if (!data) return false;
  for (const [pluginId, bucket] of Object.entries(data)) {
    if (!(pluginId in CORE_CONFIG_DATA_KEYS) && !(pluginId in SENSITIVE_DATA_KEYS)) {
      if (Object.keys(bucket.site).length > 0 || Object.keys(bucket.global).length > 0) {
        return true;
      }
      continue;
    }
    const allowed = new Set<string>([
      ...(CORE_CONFIG_DATA_KEYS[pluginId] ?? []),
      ...(SENSITIVE_DATA_KEYS[pluginId] ?? []),
    ]);
    for (const k of Object.keys(bucket.site)) {
      if (!allowed.has(k)) return true;
    }
  }
  return false;
}

export function parseGgBackup(U: UsppLike, text: string): ParsedGgBackup {
  let rawObj: any;
  try {
    rawObj = typeof text === "string" ? JSON.parse(text) : text;
  } catch {
    throw new Error("This file is not valid JSON.");
  }
  const normalizedInput = normalizeLegacyOrRawSettings(rawObj);
  let parsed: any;
  if (typeof U?.parseBackup === "function") {
    try {
      // Strip raw `data` before delegating settings validation to U.parseBackup so malformed
      // data buckets are gracefully sanitized by `sanitizeGgPluginData` with `invalidData` warnings.
      const settingsOnlyInput =
        isPlainObject(normalizedInput) && "data" in normalizedInput
          ? { ...normalizedInput, data: undefined }
          : normalizedInput;
      parsed = U.parseBackup(settingsOnlyInput);
    } catch (e: any) {
      const msg = String(e?.message || e || "Invalid backup file.").replace(/Userscript\+\+/g, "GG++");
      throw new Error(msg);
    }
  } else {
    const settings =
      normalizedInput?.format === BACKUP_FORMAT ? normalizedInput.settings : normalizedInput;
    if (!isPlainObject(settings) || !isPlainObject(settings.plugins)) {
      throw new Error("No GG++ settings found in this file.");
    }
    parsed = {
      settings: cloneJson(settings),
      summary: {
        version: normalizedInput?.version ?? null,
        exportedAt: normalizedInput?.exportedAt ?? null,
      },
    };
  }

  const settings = parsed.settings as { plugins: Record<string, Record<string, unknown>> };
  const rawDataCandidate =
    normalizedInput?.format === BACKUP_FORMAT ? normalizedInput.data : undefined;
  const { data, invalidData } = sanitizeGgPluginData(rawDataCandidate);

  normalizeImportedSettingsAndData(U, settings, data);

  const includePluginData = inferIncludePluginData(rawObj, data);
  const pluginNames = Object.keys(settings.plugins || {}).filter((n) => n !== "Settings");
  const enabledCount = pluginNames.filter((n) => settings.plugins[n]?.enabled === true).length;
  const ggThemes = Array.isArray(data?.themes?.site?.themes) ? data!.themes.site.themes.length : 0;
  const usppThemes = typeof parsed.summary?.themes === "number" ? parsed.summary.themes : 0;
  const ggQuickCss =
    typeof data?.quickCss?.site?.css === "string" && data.quickCss.site.css.trim().length > 0;
  const nonConfigDataPlugins = data
    ? Object.entries(data).filter(
        ([name, b]) =>
          !(name in CORE_CONFIG_DATA_KEYS) &&
          (Object.keys(b?.site ?? {}).length > 0 || Object.keys(b?.global ?? {}).length > 0),
      ).length
    : 0;

  return {
    settings,
    data,
    includePluginData,
    invalidData,
    summary: {
      plugins: pluginNames.length,
      enabled: enabledCount,
      themes: ggThemes || usppThemes,
      quickCss: ggQuickCss || Boolean(parsed.summary?.quickCss),
      dataPlugins: nonConfigDataPlugins,
      version: parsed.summary?.version ?? rawObj?.version ?? null,
      exportedAt: parsed.summary?.exportedAt ?? rawObj?.exportedAt ?? null,
    },
  };
}

function defaultForCoreDataField(pluginId: string, key: string): unknown {
  if (pluginId === "quickCss" && key === "css") return "";
  if (pluginId === "quickCss" && key === "enabled") return true;
  if (pluginId === "autoConnectors" && key === "paused") return false;
  const expectation = DATA_KEY_SCHEMAS[pluginId]?.[key];
  if (expectation === "array" || expectation === "themesArray") return [];
  if (expectation === "object") return {};
  return null;
}

function stableComparableJson(val: unknown): string {
  if (val === null || typeof val !== "object") return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(stableComparableJson).join(",")}]`;
  const entries = Object.keys(val as Record<string, unknown>)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableComparableJson((val as Record<string, unknown>)[k])}`);
  return `{${entries.join(",")}}`;
}

export async function previewGgImport(
  U: UsppLike,
  kernel: Kernel,
  parsed: ParsedGgBackup,
): Promise<GgImportPreview> {
  const rawPreview =
    typeof U?.previewImport === "function"
      ? U.previewImport(parsed.settings)
      : { turnOn: [], turnOff: [], changed: 0, invalid: [] };
  const displayName = (id: string) => kernel.plugin(id)?.def.name ?? id;
  const changedData: string[] = [];

  if (parsed.data) {
    for (const [pluginId, keys] of Object.entries(CORE_CONFIG_DATA_KEYS)) {
      const incomingBucket = parsed.data[pluginId];
      if (!incomingBucket) continue;
      const store = U?.DataStore?.for?.(pluginId);
      let pluginChanged = false;
      for (const k of keys) {
        const defVal = defaultForCoreDataField(pluginId, k);
        const incomingVal = k in incomingBucket.site ? incomingBucket.site[k] : defVal;
        let currentVal: unknown = defVal;
        if (store?.get) {
          try {
            const live = await store.get(k);
            if (live !== undefined) currentVal = live;
          } catch {
            /* ignore */
          }
        }
        if (stableComparableJson(incomingVal) !== stableComparableJson(currentVal)) {
          pluginChanged = true;
          break;
        }
      }
      if (pluginChanged) {
        changedData.push(
          CORE_CONFIG_DATA_LABELS[pluginId] ?? kernel.plugin(pluginId)?.def.name ?? pluginId,
        );
      }
    }
  }

  const baseInvalid: InvalidImportEntry[] = Array.isArray(rawPreview.invalid)
    ? rawPreview.invalid
    : [];

  return {
    turnOn: (rawPreview.turnOn ?? []).map(displayName),
    turnOff: (rawPreview.turnOff ?? []).map(displayName),
    changed: Number(rawPreview.changed) || 0,
    changedData,
    invalid: [...baseInvalid, ...(parsed.invalidData ?? [])],
  };
}

async function broadcastImportedState(
  U: UsppLike,
  kernel: Kernel,
  touchedDataPlugins: Iterable<string>,
): Promise<void> {
  for (const p of kernel.plugins()) {
    kernel.emit(`settings:${p.def.id}`, kernel.values(p.def.id));
  }
  const uniquePlugins = new Set<string>([
    ...Object.keys(CORE_CONFIG_DATA_KEYS),
    ...touchedDataPlugins,
  ]);
  for (const pluginId of uniquePlugins) {
    const store = U?.DataStore?.for?.(pluginId);
    if (!store) continue;
    const keysToEmit = new Set<string>(CORE_CONFIG_DATA_KEYS[pluginId] ?? []);
    try {
      if (typeof store.keys === "function") {
        for (const k of await store.keys()) keysToEmit.add(k);
      }
    } catch {
      /* ignore */
    }
    for (const key of keysToEmit) {
      try {
        const value = await store.get(key);
        kernel.emit("data:changed", { key: `${pluginId}:${key}`, value });
      } catch {
        /* ignore */
      }
    }
  }
  kernel.emit("kernel:changed", "backup");
}

const UNDO_EMPTY_BUCKETS_STORAGE_KEY = "GGPPImportUndoEmptyBuckets";

function saveUndoEmptyBuckets(emptyPlugins: string[]): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(
        UNDO_EMPTY_BUCKETS_STORAGE_KEY,
        JSON.stringify({ at: Date.now(), emptyPlugins }),
      );
    }
  } catch {
    /* ignore storage quota / sandbox restrictions */
  }
}

function consumeUndoEmptyBuckets(): string[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(UNDO_EMPTY_BUCKETS_STORAGE_KEY);
    localStorage.removeItem(UNDO_EMPTY_BUCKETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.emptyPlugins)) {
      return parsed.emptyPlugins.filter((x: unknown): x is string => typeof x === "string" && x.length > 0);
    }
  } catch {
    /* ignore */
  }
  return [];
}

let lastInMemoryUndoEmptyBuckets: string[] = [];

export async function applyGgImport(
  U: UsppLike,
  kernel: Kernel,
  parsed: ParsedGgBackup,
): Promise<{ reloadNeeded: boolean }> {
  const importDataPayload = parsed.data ? cloneJson(parsed.data) : null;

  if (importDataPayload) {
    // 1. In config-only backups (`!parsed.includePluginData`), `U.importData` calls `s.clear()` on
    // each bucket in `importDataPayload`. Merge back any non-config runtime/cache keys (`firstSeen`,
    // `catalog`, `nativeIcons`, etc.) so importing config never wipes learned runtime state.
    if (!parsed.includePluginData) {
      for (const [pluginId, incomingBucket] of Object.entries(importDataPayload)) {
        const store = U?.DataStore?.for?.(pluginId);
        if (!store) continue;
        const configKeys = new Set<string>(CORE_CONFIG_DATA_KEYS[pluginId] ?? []);
        incomingBucket.site ??= {};
        incomingBucket.global ??= {};
        try {
          if (typeof store.keys === "function") {
            for (const k of await store.keys()) {
              if (!configKeys.has(k) && !(k in incomingBucket.site)) {
                const curVal = await store.get(k);
                if (curVal !== undefined) incomingBucket.site[k] = cloneJson(curVal);
              }
            }
          }
        } catch {
          /* ignore */
        }
        try {
          if (store.global && typeof store.global.keys === "function") {
            for (const gk of await store.global.keys()) {
              const isExportedBmConfig =
                pluginId === "betterMentions" && (gk === "betterMentions:state" || gk === "state");
              if (!isExportedBmConfig && !configKeys.has(gk) && !(gk in incomingBucket.global)) {
                const curGlobalVal = await store.global.get(gk);
                if (curGlobalVal !== undefined) {
                  incomingBucket.global[gk] = cloneJson(curGlobalVal);
                }
              }
            }
          }
        } catch {
          /* ignore */
        }
      }
    }

    // 2. Preserve existing sensitive `ctx.data` entries (e.g. AccountSwitcher emails) whenever omitted,
    // null, or empty-redacted in the incoming backup.
    for (const [pluginId, keys] of Object.entries(SENSITIVE_DATA_KEYS)) {
      const incomingBucket = importDataPayload[pluginId];
      if (!incomingBucket) continue;
      const store = U?.DataStore?.for?.(pluginId);
      incomingBucket.site ??= {};
      incomingBucket.global ??= {};
      for (const k of keys) {
        const rawSiteVal = incomingBucket.site[k];
        if (!(k in incomingBucket.site) || rawSiteVal == null || rawSiteVal === "") {
          delete incomingBucket.site[k];
          if (store?.get) {
            try {
              const curVal = await store.get(k);
              if (curVal !== undefined) incomingBucket.site[k] = cloneJson(curVal);
            } catch {
              /* ignore */
            }
          }
        }
        const rawGlobalVal = incomingBucket.global[k];
        if (!(k in incomingBucket.global) || rawGlobalVal == null || rawGlobalVal === "") {
          delete incomingBucket.global[k];
          if (store?.global?.get) {
            try {
              const curGVal = await store.global.get(k);
              if (curGVal !== undefined) incomingBucket.global[k] = cloneJson(curGVal);
            } catch {
              /* ignore */
            }
          }
        }
      }
      if (
        !Object.keys(incomingBucket.site).length &&
        !Object.keys(incomingBucket.global).length &&
        !(pluginId in CORE_CONFIG_DATA_KEYS) &&
        !parsed.includePluginData
      ) {
        delete importDataPayload[pluginId];
      }
    }
  }

  const effectiveData =
    importDataPayload && Object.keys(importDataPayload).length > 0 ? importDataPayload : undefined;

  // Userscript++'s `exportData` omits plugins whose DataStore has 0 site/global keys when building
  // `UserscriptPPImportUndo.data`, which would leave newly imported Quick CSS / Themes behind on Undo.
  // Record which targeted buckets were completely empty prior to import so `applyGgUndoImport` clears them.
  const emptyBeforeImport: string[] = [];
  if (effectiveData) {
    for (const pluginId of Object.keys(effectiveData)) {
      const store = U?.DataStore?.for?.(pluginId);
      if (!store) continue;
      let hasAnyKey = false;
      try {
        if (typeof store.keys === "function" && (await store.keys()).length > 0) hasAnyKey = true;
      } catch {
        /* ignore */
      }
      if (!hasAnyKey) {
        try {
          if (store.global && typeof store.global.keys === "function" && (await store.global.keys()).length > 0) {
            hasAnyKey = true;
          }
        } catch {
          /* ignore */
        }
      }
      if (!hasAnyKey) emptyBeforeImport.push(pluginId);
    }
  }
  lastInMemoryUndoEmptyBuckets = emptyBeforeImport;
  saveUndoEmptyBuckets(emptyBeforeImport);

  const reload = Boolean(
    await U.importSettings(parsed.settings, effectiveData ? { data: effectiveData } : {}),
  );
  await broadcastImportedState(U, kernel, Object.keys(effectiveData ?? {}));
  return { reloadNeeded: reload };
}

export async function applyGgUndoImport(
  U: UsppLike,
  kernel: Kernel,
): Promise<{ undone: boolean; reloadNeeded: boolean }> {
  if (typeof U?.undoImport !== "function") return { undone: false, reloadNeeded: false };
  const reload = await U.undoImport();
  if (reload === null) return { undone: false, reloadNeeded: false };
  const emptyToClear = Array.from(
    new Set([...lastInMemoryUndoEmptyBuckets, ...consumeUndoEmptyBuckets()]),
  );
  lastInMemoryUndoEmptyBuckets = [];
  for (const pluginId of emptyToClear) {
    const store = U?.DataStore?.for?.(pluginId);
    if (!store) continue;
    try {
      await store.clear?.();
    } catch {
      /* ignore */
    }
    try {
      await store.global?.clear?.();
    } catch {
      /* ignore */
    }
  }
  const allNames = Array.from(
    new Set([
      ...Object.keys(U?.plugins ?? {}),
      ...kernel.plugins().map((p) => p.def.id),
      ...emptyToClear,
    ]),
  ).filter((n) => n && n !== "Settings");
  await broadcastImportedState(U, kernel, allNames);
  return { undone: true, reloadNeeded: Boolean(reload) };
}

const formatListSummary = (names: string[]): string =>
  names.length > 6 ? `${names.slice(0, 6).join(", ")} and ${names.length - 6} more` : names.join(", ");

const formatInvalidSummary = (inv: InvalidImportEntry[]): string[] =>
  inv.map((x) => (x.key === "*" ? x.plugin : `${x.plugin}.${x.key} (${x.reason})`));

export function createBackupTabRenderer(opts: {
  U: UsppLike;
  kernel: Kernel;
  ui: UiApi;
  syncReloadStateAfterImport: (usppReloadNeeded: boolean) => Promise<void>;
}) {
  const { U, kernel, ui, syncReloadStateAfterImport } = opts;

  return function renderBackupTab(container: HTMLElement, signal: AbortSignal): void {
    let includeSensitive = false;
    let includePluginData = false;
    let busy = false;
    let activeImportToast: { close(): void } | null = null;

    const undoHost = h("div", { class: "ggpp-backup-undo-slot" });

    const makeRow = (title: string, description: string, control: HTMLElement) =>
      h(
        "div",
        { class: "ggpp-backup-row" },
        h(
          "div",
          { class: "ggpp-backup-row-text" },
          h("div", { class: "ggpp-backup-row-title" }, title),
          h("div", { class: "ggpp-backup-row-desc" }, description),
        ),
        control,
      );

    async function refreshUndoRow() {
      if (signal.aborted) return;
      let last: { at: number } | null = null;
      try {
        last = typeof U?.lastImport === "function" ? await U.lastImport() : null;
      } catch {
        last = null;
      }
      if (signal.aborted) return;
      if (!last || typeof last.at !== "number") {
        undoHost.replaceChildren();
        undoHost.hidden = true;
        return;
      }
      undoHost.hidden = false;
      const undoBtn = ui.button("Undo import", () => void handleUndo());
      undoHost.replaceChildren(
        makeRow(
          "Undo last import",
          `Restores the settings you had before the import on ${new Date(last.at).toLocaleString()}.`,
          undoBtn,
        ),
      );
    }

    async function handleUndo(): Promise<boolean> {
      if (busy) return false;
      busy = true;
      activeImportToast?.close();
      activeImportToast = null;
      try {
        const res = await applyGgUndoImport(U, kernel);
        if (!res.undone) {
          ui.toast({ title: "There is no import to undo.", icon: I.info, duration: 3000 });
          await refreshUndoRow();
          return false;
        }
        await refreshUndoRow();
        ui.toast({
          title: "Import undone",
          body: "Your previous settings are back.",
          icon: I.check,
          duration: 4500,
        });
        await syncReloadStateAfterImport(res.reloadNeeded);
        return true;
      } catch (e: any) {
        ui.toast({
          title: "Undo failed",
          body: String(e?.message || e || "Could not undo import."),
          icon: I.ban,
          duration: 5000,
        });
        return false;
      } finally {
        busy = false;
      }
    }

    async function handleExport() {
      if (busy) return;
      busy = true;
      try {
        const payload = await exportGgBackup(U, kernel, {
          includeSensitive,
          includeData: includePluginData,
        });
        const filename = backupFilename();
        downloadJson(payload, filename, container);
        ui.toast({
          title: "Settings exported",
          body: filename,
          icon: I.download,
          duration: 3500,
        });
      } catch (e: any) {
        ui.toast({
          title: "Export failed",
          body: String(e?.message || e || "Could not export settings."),
          icon: I.ban,
          duration: 5000,
        });
      } finally {
        busy = false;
      }
    }

    async function handleImport(): Promise<boolean> {
      if (busy) return false;
      const text = await pickJsonFile(container);
      if (text == null) return false;
      let parsed: ParsedGgBackup;
      try {
        parsed = parseGgBackup(U, text);
      } catch (e: any) {
        ui.toast({
          title: "Import failed",
          body: String(e?.message || e || "Invalid backup file."),
          icon: I.ban,
          duration: 5000,
        });
        return false;
      }

      const s = parsed.summary;
      const pv = await previewGgImport(U, kernel, parsed);
      const exportDate = s.exportedAt ? String(s.exportedAt).slice(0, 10) : "";

      const renderChipList = (items: string[], tone: "on" | "off" | "accent" | "warn", maxVisible = 8) => {
        const shown = items.slice(0, maxVisible);
        const rest = items.length - shown.length;
        return h(
          "div",
          { class: "ggpp-import-chips" },
          ...shown.map((name) => h("code", { class: "ggpp-import-chip", "data-tone": tone }, name)),
          rest > 0 && h("span", { class: "ggpp-import-chip-more" }, `+${rest} more`),
        );
      };

      const renderSheetRow = (opts: {
        tone: "on" | "off" | "accent" | "warn";
        label: string;
        badge: string;
        items?: string[];
      }) =>
        h(
          "div",
          { class: "ggpp-import-sheet-row", "data-tone": opts.tone },
          h(
            "div",
            { class: "ggpp-import-row-head" },
            h("span", { class: "ggpp-import-dot", "data-tone": opts.tone, "aria-hidden": "true" }),
            h("span", { class: "ggpp-import-row-label" }, opts.label),
            h("span", { class: "ggpp-import-badge", "data-tone": opts.tone }, opts.badge),
          ),
          opts.items && opts.items.length > 0 && renderChipList(opts.items, opts.tone),
        );

      const themeSubParts = [
        s.quickCss ? "Quick CSS" : "",
        s.dataPlugins > 0 ? `${s.dataPlugins} plugin data` : "",
      ].filter(Boolean);

      const metricCells = [
        h(
          "div",
          { class: "ggpp-import-metric" },
          h("div", { class: "ggpp-import-metric-val" }, String(s.plugins)),
          h("div", { class: "ggpp-import-metric-label" }, s.plugins === 1 ? "Plugin" : "Plugins"),
          h("div", { class: "ggpp-import-metric-sub" }, `${s.enabled} enabled`),
        ),
        h(
          "div",
          { class: "ggpp-import-metric" },
          h(
            "div",
            { class: "ggpp-import-metric-val", "data-accent": pv.changed > 0 ? "1" : undefined },
            String(pv.changed),
          ),
          h("div", { class: "ggpp-import-metric-label" }, "Settings"),
          h("div", { class: "ggpp-import-metric-sub" }, pv.changed > 0 ? "will update" : "unchanged"),
        ),
        h(
          "div",
          { class: "ggpp-import-metric" },
          h("div", { class: "ggpp-import-metric-val" }, String(s.themes)),
          h("div", { class: "ggpp-import-metric-label" }, s.themes === 1 ? "Theme" : "Themes"),
          h("div", { class: "ggpp-import-metric-sub" }, themeSubParts.length ? themeSubParts.join(" · ") : "no extras"),
        ),
      ];

      const sheetRows = [
        pv.turnOn.length > 0 &&
          renderSheetRow({
            tone: "on",
            label: "Turns on",
            badge: `+${pv.turnOn.length}`,
            items: pv.turnOn,
          }),
        pv.turnOff.length > 0 &&
          renderSheetRow({
            tone: "off",
            label: "Turns off",
            badge: `−${pv.turnOff.length}`,
            items: pv.turnOff,
          }),
        pv.changedData.length > 0 &&
          renderSheetRow({
            tone: "accent",
            label: "Configuration data",
            badge: `${pv.changedData.length}`,
            items: pv.changedData,
          }),
        pv.invalid.length > 0 &&
          renderSheetRow({
            tone: "warn",
            label: "Skipped invalid values (kept defaults)",
            badge: `${pv.invalid.length}`,
            items: formatInvalidSummary(pv.invalid),
          }),
      ].filter(Boolean) as HTMLElement[];

      const previewNode = h(
        "div",
        { class: "ggpp-import-preview", "data-ggpp-import-preview": "" },
        h(
          "div",
          { class: "ggpp-import-subbar" },
          h("span", { class: "ggpp-import-subbar-text" }, "Replaces current GG++ configuration"),
          exportDate && h("span", { class: "ggpp-import-ver" }, `exported ${exportDate}`),
        ),
        h("div", { class: "ggpp-import-metrics" }, ...metricCells),
        sheetRows.length > 0
          ? h("div", { class: "ggpp-import-sheet" }, ...sheetRows)
          : h("div", { class: "ggpp-import-empty" }, "No plugin toggle or data differences detected."),
      );

      const confirmed = await new Promise<boolean>((resolve) => {
        let done = false;
        const finish = (v: boolean) => {
          if (done) return;
          done = true;
          m.close();
          resolve(v);
        };
        const m = ui.modal({
          title: "Import settings?",
          width: 520,
          content: previewNode,
          footer: [
            h("span", { class: "ggpp-import-undo-note" }, "You can undo the import afterwards."),
            ui.button("Cancel", () => finish(false), "ghost"),
            ui.button("Import", () => finish(true), "primary"),
          ],
          onClose: () => finish(false),
        });
        m.el?.classList?.add("ggpp-import-modal");
      });
      if (!confirmed) return false;

      busy = true;
      try {
        const res = await applyGgImport(U, kernel, parsed);
        await refreshUndoRow();
        activeImportToast?.close();
        const skipped = pv.invalid.length;
        activeImportToast = ui.toast({
          title: "Settings imported",
          body: skipped
            ? `${skipped} invalid value${skipped === 1 ? "" : "s"} skipped.`
            : "Your configuration has been restored.",
          icon: I.check,
          duration: 15000,
          actions: [
            {
              label: "Undo",
              onClick: () => {
                activeImportToast = null;
                void handleUndo();
              },
            },
          ],
        });
        await syncReloadStateAfterImport(res.reloadNeeded);
        return true;
      } catch (e: any) {
        ui.toast({
          title: "Import failed",
          body: String(e?.message || e || "Could not apply imported settings."),
          icon: I.ban,
          duration: 5000,
        });
        return false;
      } finally {
        busy = false;
      }
    }

    const exportBtn = ui.button("Export", () => void handleExport());
    const sensitiveSwitch = ui.switch(includeSensitive, (v) => {
      includeSensitive = v;
    });
    sensitiveSwitch.setAttribute("aria-label", "Include sensitive values");

    const dataSwitch = ui.switch(includePluginData, (v) => {
      includePluginData = v;
    });
    dataSwitch.setAttribute("aria-label", "Include plugin data");

    const importBtn = ui.button("Import", () => void handleImport());

    const exportSection = h(
      "div",
      { class: "ggpp-backup-section" },
      makeRow(
        "Export settings",
        "Saves all GG++ settings, themes, Quick CSS, and plugin configurations to a JSON file.",
        exportBtn,
      ),
      makeRow(
        "Include sensitive values",
        "Plugin settings marked sensitive (such as keys or saved accounts) are left out unless this is on.",
        sensitiveSwitch,
      ),
      makeRow(
        "Include plugin data",
        "Also saves data plugins keep outside their settings, such as caches, stars, queues, and history. Can make the file large.",
        dataSwitch,
      ),
    );

    const importSection = h(
      "div",
      { class: "ggpp-backup-section" },
      makeRow(
        "Import settings",
        "Replaces all current settings with a file you exported before. You'll be asked to confirm.",
        importBtn,
      ),
      undoHost,
    );

    undoHost.hidden = true;
    container.append(
      h("div", { class: "ggpp-backup-page", "data-ggpp-page": "backup" }, exportSection, importSection),
    );
    void refreshUndoRow();
  };
}
