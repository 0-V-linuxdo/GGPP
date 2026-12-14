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
  for (const id of ["cleaner", "noStarters", "noShareLink", "noDictation", "noSidebarIdentity", "composerOpacity", "skillBlocker"]) {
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
