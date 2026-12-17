import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const migrate = readFileSync(resolve(HERE, "migrate.ts"), "utf8");
const site = readFileSync(resolve(HERE, "index.ts"), "utf8");

test("0.2.22 declutter default-off does not clobber existing profiles", () => {
  expect(migrate).toContain('ggpp:preserved-pre-0222-declutter-v2');
  expect(migrate).toContain('ggpp:preserved-pre-0222-declutter-v3');
  expect(migrate).toContain('Only setPluginEnabled');
  expect(migrate).not.toMatch(/preserveLegacyDeclutterDefaults[\s\S]*importSettings/);

  expect(migrate).toContain("preserveLegacyDeclutterDefaults");
  expect(migrate).toContain("hadExistingGgProfile");
  for (const id of ["cleaner", "noStarters", "noShareLink", "noDictation", "noSidebarIdentity", "skillBlocker"]) {
    expect(migrate).toContain(`"${id}"`);
  }
  expect(migrate).toContain("storedPluginEnabled(U, id) === true");
  expect(migrate).toContain("PRESERVE_DECLUTTER_FLAG_V3");
  expect(site).toContain("const existingGgProfile = hadExistingGgProfile()");
  expect(site).toContain("retireRedundantPlugins()");
  expect(site).toContain("preserveLegacyDeclutterDefaults(existingGgProfile)");
  const start = site.indexOf("const existingGgProfile");
  const retire = site.indexOf("retireRedundantPlugins()");
  const preserve = site.indexOf("preserveLegacyDeclutterDefaults(existingGgProfile)");
  expect(start).toBeGreaterThan(0);
  expect(retire).toBeGreaterThan(start);
  expect(preserve).toBeGreaterThan(retire);
});

test("restoreLegacyGreetingDefaults migrates untouched legacy defaults even when CustomGreeting is disabled", async () => {
  const { bindApi } = await import("./runtime");
  const { restoreLegacyGreetingDefaults } = await import("./migrate");
  const { DEFAULT_GREETING_PHRASES } = await import("./plugins/customGreeting");

  const store: Record<string, unknown> = {
    phrases: [
      "Stay hungry, stay foolish.",
      "The best way to predict the future is to invent it.",
      "Simplicity is the ultimate sophistication.",
    ].join("\n"),
  };
  bindApi({
    plugins: { customGreeting: { started: false, settings: { store } } },
  } as any);

  restoreLegacyGreetingDefaults();
  expect(store.phrases).toBe(DEFAULT_GREETING_PHRASES.join("\n"));

  store.phrases = "My custom greeting";
  restoreLegacyGreetingDefaults();
  expect(store.phrases).toBe("My custom greeting");
  expect(site).toContain("restoreLegacyGreetingDefaults()");
});

test("migrateSidebarMoreToBetterSidebar carries enabled SidebarMore settings once and ignores disabled profiles", async () => {
  const { bindApi } = await import("./runtime");
  const { migrateSidebarMoreToBetterSidebar } = await import("./migrate");

  const store: Record<string, unknown> = {
    hideNewChat: false,
    foldShortcuts: false,
    dailyBrief: true,
    library: true,
    images: true,
    scheduled: true,
    customize: false,
  };
  bindApi({
    exportSettings: () => ({
      settings: {
        plugins: {
          sidebarMore: { enabled: true, hideNewChat: true, library: false, customize: true },
        },
      },
    }),
    plugins: { betterSidebar: { started: false, settings: { store } } },
  } as any);

  migrateSidebarMoreToBetterSidebar();
  expect(store.foldShortcuts).toBe(true);
  expect(store.hideNewChat).toBe(true);
  expect(store.library).toBe(false);
  expect(store.customize).toBe(true);
  expect(store.dailyBrief).toBe(true);

  const disabledStore: Record<string, unknown> = { foldShortcuts: false, hideNewChat: false };
  bindApi({
    exportSettings: () => ({
      settings: {
        plugins: {
          sidebarMore: { enabled: false, hideNewChat: true },
        },
      },
    }),
    plugins: { betterSidebar: { started: false, settings: { store: disabledStore } } },
  } as any);
  migrateSidebarMoreToBetterSidebar();
  expect(disabledStore.foldShortcuts).toBe(false);
  expect(disabledStore.hideNewChat).toBe(false);
  expect(site).toContain("migrateSidebarMoreToBetterSidebar()");
});

test("migrateComposerPluginsToBetterComposer carries legacy composer settings and off-states once", async () => {
  const { bindApi } = await import("./runtime");
  const { MIGRATE_BETTER_COMPOSER_FLAG, migrateComposerPluginsToBetterComposer } = await import("./migrate");
  const storage = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, String(v)); },
    removeItem: (k: string) => { storage.delete(k); },
  };
  const store: Record<string, unknown> = {
    bottomScale: 50,
    opacity: 100,
    blur: 16,
    hideBlueBackground: true,
    hideGlowShadow: true,
  };
  bindApi({
    exportSettings: () => ({
      settings: {
        plugins: {
          composerBottomOffset: { enabled: true, bottomScale: 25 },
          composerOpacity: { enabled: true, opacity: 70, blur: 10 },
          hideBlueBackground: { enabled: false },
          hideGlowShadow: { enabled: true },
        },
      },
    }),
    plugins: { betterComposer: { started: false, settings: { store } } },
  });

  migrateComposerPluginsToBetterComposer();
  expect(storage.get(MIGRATE_BETTER_COMPOSER_FLAG)).toBe("1");
  expect(store.bottomScale).toBe(25);
  expect(store.opacity).toBe(70);
  expect(store.blur).toBe(10);
  expect(store.hideBlueBackground).toBe(false);
  expect(store.hideGlowShadow).toBe(true);
});
