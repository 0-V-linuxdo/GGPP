/** Import legacy GG++ settings (ggpp:settings) into Userscript++ plugins.* shape once. */
import { coerceListSetting, getU, serializeListSetting } from "./runtime";
import { DEFAULT_GREETING_PHRASES, isLegacyOverwrittenGreetingPhrases } from "./plugins/customGreeting";

const LEGACY_GM = "ggpp:settings";
const LEGACY_LS = "ggpp:settings";
const FLAG = "ggpp:migrated-to-uspp";

export function migrateGgSettings() {
  const U = getU();
  try {
    if (localStorage.getItem(FLAG) === "1") return;
  } catch {}

  let raw: any = null;
  try {
    const s = localStorage.getItem(LEGACY_LS);
    if (s) raw = JSON.parse(s);
  } catch {}

  // Also try reading GM asynchronously later via U.importSettings if we got a bag.
  if (!raw || typeof raw !== "object") {
    // Fire-and-forget GM read
    const gm = (globalThis as any).GM;
    if (gm?.getValue) {
      void gm.getValue(LEGACY_GM).then((v: any) => {
        if (v == null) return;
        try {
          const bag = typeof v === "string" ? JSON.parse(v) : v;
          applyLegacy(bag);
          try {
            localStorage.setItem(FLAG, "1");
          } catch {}
        } catch {}
      });
    }
    return;
  }
  applyLegacy(raw);
  try {
    localStorage.setItem(FLAG, "1");
  } catch {}
}

function applyLegacy(bag: Record<string, any>) {
  const U = getU();
  const plugins: Record<string, any> = {};
  for (const [id, entry] of Object.entries(bag)) {
    if (!entry || typeof entry !== "object") continue;
    const out: Record<string, any> = {};
    if (typeof (entry as any).enabled === "boolean") out.enabled = (entry as any).enabled;
    const values = (entry as any).values;
    if (values && typeof values === "object") Object.assign(out, values);
    if (Object.keys(out).length) plugins[id] = out;
  }
  if (!Object.keys(plugins).length) return;
  try {
    U.importSettings?.({ plugins }, { merge: true });
  } catch {
    // Fallback: write into PlainSettings-like store if present
    try {
      for (const [id, entry] of Object.entries(plugins)) {
        const p = U.plugins?.[id];
        if (!p) continue;
        if (typeof entry.enabled === "boolean") U.setPluginEnabled?.(id, entry.enabled);
        if (p.settings?.store) {
          for (const [k, v] of Object.entries(entry)) {
            if (k === "enabled") continue;
            p.settings.store[k] = (p.settings.def?.[k] as any)?.ggList ? serializeListSetting(v) : v;
          }
        }
      }
    } catch {}
  }
}


const RESTORE_CHATLIST_FLAG = "ggpp:restored-chatListStatus-v2";

/** Native Gemini sidebar spinner is unreliable; put ChatListStatus back on once. */
export function retireRedundantPlugins() {
  try {
    if (localStorage.getItem(RESTORE_CHATLIST_FLAG) === "1") return;
  } catch {}
  const U = getU();
  try {
    U.setPluginEnabled?.("chatListStatus", true);
  } catch {}
  try {
    localStorage.setItem(RESTORE_CHATLIST_FLAG, "1");
  } catch {}
}

const PRESERVE_DECLUTTER_FLAG_V1 = "ggpp:preserved-pre-0222-declutter-v1";
export const PRESERVE_DECLUTTER_FLAG = "ggpp:preserved-pre-0222-declutter-v2";
export const PRESERVE_DECLUTTER_FLAG_V3 = "ggpp:preserved-pre-0222-declutter-v3";

/** Plugins that were enabledByDefault before 0.2.22. New installs stay off. */
export const PRE_0222_DEFAULT_ON = [
  "cleaner",
  "noStarters",
  "noShareLink",
  "noDictation",
  "noSidebarIdentity",
  "skillBlocker",
] as const;

function hasUscriptProfile(U: ReturnType<typeof getU>): boolean {
  try {
    const plugins = U.exportSettings?.()?.settings?.plugins;
    if (plugins && typeof plugins === "object" && Object.keys(plugins).length) return true;
  } catch {}
  return false;
}

/** True if this browser already ran GG++ before this page load. */
export function hadExistingGgProfile(): boolean {
  try {
    if (localStorage.getItem(FLAG) === "1") return true;
    if (localStorage.getItem(RESTORE_CHATLIST_FLAG) === "1") return true;
    if (localStorage.getItem(LEGACY_LS)) return true;
    if (localStorage.getItem(PRESERVE_DECLUTTER_FLAG_V1) === "1") return true;
    if (localStorage.getItem(PRESERVE_DECLUTTER_FLAG) === "1") return true;
  } catch {}
  return false;
}

function storedPluginEnabled(U: ReturnType<typeof getU>, id: string): boolean | undefined {
  try {
    const v = U.exportSettings?.()?.settings?.plugins?.[id]?.enabled;
    if (typeof v === "boolean") return v;
  } catch {}
  return undefined;
}

/**
 * 0.2.22 flipped enabledByDefault to false. Unset enabled flags then followed
 * the new default and changed existing machines. Restore the old on-state once
 * for profiles that already existed; leave already-on plugins and fresh installs.
 * 0.2.25 burned v2 even when the enable loop never ran; v3 retries.
 * Stored false is treated as the 0.2.22 default-off leak, not a user off.
 * Only setPluginEnabled — importSettings replaceAll would wipe other settings.
 */
export function preserveLegacyDeclutterDefaults(existingProfile: boolean) {
  try {
    if (localStorage.getItem(PRESERVE_DECLUTTER_FLAG_V3) === "1") return;
  } catch {}
  const U = getU();
  const profile = existingProfile || hadExistingGgProfile() || hasUscriptProfile(U);
  if (profile) {
    for (const id of PRE_0222_DEFAULT_ON) {
      if (storedPluginEnabled(U, id) === true) continue;
      try {
        U.setPluginEnabled?.(id, true);
      } catch {}
    }
  }
  try {
    localStorage.setItem(PRESERVE_DECLUTTER_FLAG_V3, "1");
  } catch {}
}

/**
 * Restore the original 3 CustomGreeting default phrases if storage still holds
 * the untouched legacy overwritten defaults — including when CustomGreeting is
 * currently disabled so its Settings modal shows the restored defaults too.
 */
export function restoreLegacyGreetingDefaults() {
  const U = getU();
  try {
    const store = U.plugins?.customGreeting?.settings?.store;
    if (!store || typeof store !== "object") return;
    const phrases = coerceListSetting(store.phrases).map((p) => p.trim()).filter(Boolean);
    if (isLegacyOverwrittenGreetingPhrases(phrases)) {
      store.phrases = serializeListSetting([...DEFAULT_GREETING_PHRASES]);
    }
  } catch {}
}

export const MIGRATE_SIDEBAR_MORE_FLAG = "ggpp:migrated-sidebarMore-to-betterSidebar-v1";
const SIDEBAR_MORE_KEYS = ["hideNewChat", "dailyBrief", "library", "images", "scheduled", "customize"] as const;

/**
 * SidebarMore was merged into BetterSidebar in 0.2.125.
 * If an existing profile had SidebarMore enabled, carry its settings and turn on
 * `betterSidebar.foldShortcuts` once; profiles where SidebarMore was off stay untouched.
 */
export function migrateSidebarMoreToBetterSidebar() {
  try {
    if (typeof localStorage !== "undefined" && localStorage.getItem(MIGRATE_SIDEBAR_MORE_FLAG) === "1") return;
  } catch {}
  const U = getU();
  try {
    const legacy = U.exportSettings?.()?.settings?.plugins?.sidebarMore;
    if (legacy && typeof legacy === "object" && legacy.enabled === true) {
      const store = U.plugins?.betterSidebar?.settings?.store;
      if (store && typeof store === "object") {
        store.foldShortcuts = true;
        for (const key of SIDEBAR_MORE_KEYS) {
          if (typeof legacy[key] === "boolean") store[key] = legacy[key];
        }
      }
      if (storedPluginEnabled(U, "betterSidebar") === undefined) {
        U.setPluginEnabled?.("betterSidebar", true);
      }
    }
  } catch {}
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(MIGRATE_SIDEBAR_MORE_FLAG, "1");
  } catch {}
}

export const MIGRATE_BETTER_COMPOSER_FLAG = "ggpp:migrated-composer-to-betterComposer-v1";

/**
 * ComposerBottomOffset, ComposerOpacity, HideBlueBackground, and HideGlowShadow
 * were merged into BetterComposer in 0.2.127.
 * Carry any existing user customizations/off-states into BetterComposer once.
 */
export function migrateComposerPluginsToBetterComposer() {
  try {
    if (typeof localStorage !== "undefined" && localStorage.getItem(MIGRATE_BETTER_COMPOSER_FLAG) === "1") return;
  } catch {}
  const U = getU();
  try {
    const plugins = U.exportSettings?.()?.settings?.plugins;
    const store = U.plugins?.betterComposer?.settings?.store;
    if (plugins && typeof plugins === "object" && store && typeof store === "object") {
      const legacyBottom = plugins.composerBottomOffset;
      if (legacyBottom && typeof legacyBottom === "object") {
        if (legacyBottom.enabled === false) {
          store.bottomScale = 100;
        } else if (typeof legacyBottom.bottomScale === "number" && Number.isFinite(legacyBottom.bottomScale)) {
          store.bottomScale = legacyBottom.bottomScale;
        }
      }

      const legacyOpacity = plugins.composerOpacity;
      if (legacyOpacity && typeof legacyOpacity === "object" && legacyOpacity.enabled === true) {
        if (typeof legacyOpacity.opacity === "number" && Number.isFinite(legacyOpacity.opacity)) {
          store.opacity = legacyOpacity.opacity;
        }
        if (typeof legacyOpacity.blur === "number" && Number.isFinite(legacyOpacity.blur)) {
          store.blur = legacyOpacity.blur;
        }
      }

      const legacyBlue = plugins.hideBlueBackground;
      if (legacyBlue && typeof legacyBlue === "object" && legacyBlue.enabled === false) {
        store.hideBlueBackground = false;
      }

      const legacyGlow = plugins.hideGlowShadow;
      if (legacyGlow && typeof legacyGlow === "object" && legacyGlow.enabled === false) {
        store.hideGlowShadow = false;
      }
    }
  } catch {}
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(MIGRATE_BETTER_COMPOSER_FLAG, "1");
  } catch {}
}

export const MIGRATE_TASK_THINKING_FLAG = "ggpp:migrated-neonTaskHigh-to-taskThinking-v1";

function remapArrayPluginId(raw: unknown, oldId: string, newId: string): { next: string[]; changed: boolean } {
  if (!Array.isArray(raw)) return { next: [], changed: false };
  let changed = false;
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const mapped = item === oldId ? newId : item;
    if (mapped !== item) changed = true;
    if (!out.includes(mapped)) out.push(mapped);
  }
  return { next: out, changed };
}

/**
 * NeonTaskHigh was modernized and renamed to TaskThinking in 0.2.231.
 * Carry over enabled/disabled state, settings (`includeCarbon: false` -> `modelScope: "pro_only"`),
 * and Userscript++ starred/pinned/known plugin lists seamlessly once.
 */
export function migrateNeonTaskHighToTaskThinking(): { migrated: boolean; explicitlyDisabled: boolean } {
  try {
    if (typeof localStorage !== "undefined" && localStorage.getItem(MIGRATE_TASK_THINKING_FLAG) === "1") {
      const U = getU();
      return { migrated: false, explicitlyDisabled: storedPluginEnabled(U, "taskThinking") === false };
    }
  } catch {}

  const U = getU();
  if (!U) return { migrated: false, explicitlyDisabled: false };

  let migrated = false;
  let explicitlyDisabled = false;
  try {
    const exported = U.exportSettings?.()?.settings?.plugins;
    const legacy = U.PlainSettings?.plugins?.neonTaskHigh ?? exported?.neonTaskHigh;
    const store = U.plugins?.taskThinking?.settings?.store;

    if (legacy && typeof legacy === "object") {
      migrated = true;
      if (store && typeof store === "object") {
        if (typeof legacy.restoreTaskSubmenu === "boolean") {
          store.restoreTaskSubmenu = legacy.restoreTaskSubmenu;
        }
        if (legacy.overrideMode === "submenu" || legacy.overrideMode === "force") {
          store.overrideMode = legacy.overrideMode;
        }
        if (
          typeof legacy.thinkingLevel === "string" &&
          ["1", "2", "3", "4"].includes(legacy.thinkingLevel)
        ) {
          store.thinkingLevel = legacy.thinkingLevel;
        } else if (typeof legacy.thinkingLevel === "number" && [1, 2, 3, 4].includes(legacy.thinkingLevel)) {
          store.thinkingLevel = String(legacy.thinkingLevel);
        }
        if (
          legacy.modelScope === "pro_ultra" ||
          legacy.modelScope === "all" ||
          legacy.modelScope === "pro_only"
        ) {
          store.modelScope = legacy.modelScope;
        } else if (legacy.includeCarbon === false) {
          store.modelScope = "pro_only";
        }
      }
      if (typeof legacy.enabled === "boolean") {
        explicitlyDisabled = legacy.enabled === false;
        U.setPluginEnabled?.("taskThinking", legacy.enabled);
      }
      try {
        if (U.Settings?.plugins && "neonTaskHigh" in U.Settings.plugins) {
          delete U.Settings.plugins.neonTaskHigh;
        }
      } catch {}
    }

    const usppSettingsStore = U.plugins?.Settings?.settings?.store;
    if (usppSettingsStore && typeof usppSettingsStore === "object") {
      for (const listKey of ["starredPlugins", "pinnedPlugins", "knownPlugins"] as const) {
        const res = remapArrayPluginId(usppSettingsStore[listKey], "neonTaskHigh", "taskThinking");
        if (res.changed) {
          usppSettingsStore[listKey] = res.next;
          migrated = true;
        }
      }
      const lastSeen = usppSettingsStore.pluginsLastSeen;
      if (lastSeen && typeof lastSeen === "object" && "neonTaskHigh" in lastSeen) {
        const nextSeen = { ...lastSeen };
        if (nextSeen.taskThinking == null) nextSeen.taskThinking = nextSeen.neonTaskHigh;
        delete nextSeen.neonTaskHigh;
        usppSettingsStore.pluginsLastSeen = nextSeen;
        migrated = true;
      }
    }
  } catch {}

  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(MIGRATE_TASK_THINKING_FLAG, "1");
  } catch {}

  return {
    migrated,
    explicitlyDisabled: explicitlyDisabled || storedPluginEnabled(U, "taskThinking") === false,
  };
}
