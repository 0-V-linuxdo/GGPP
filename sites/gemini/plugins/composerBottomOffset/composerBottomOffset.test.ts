import { beforeAll, describe, expect, test } from "bun:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildComposerBottomOffsetCss,
  DEFAULT_BOTTOM_SCALE,
  normalizeBottomScale,
} from "./index";

const target = fileURLToPath(new URL("./index.ts", import.meta.url));
const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.COMPOSER_BOTTOM_OFFSET_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

const mod = await import(pathToFileURL(target).href);
const def = mod.default;

const settings = { bottomScale: 50 };
const listeners = new Map();
const style = { textContent: "" };

const ctx = {
  settings,
  css(initial) {
    style.textContent = initial;
    return style;
  },
  on(event, fn) {
    listeners.set(event, fn);
  },
};

def.start(ctx);
const initialCss = style.textContent;

settings.bottomScale = 100;
listeners.get("settings:composerBottomOffset")?.();
const defaultOriginCss = style.textContent;

settings.bottomScale = 0;
listeners.get("settings:composerBottomOffset")?.();
const flushCss = style.textContent;

settings.bottomScale = 150;
listeners.get("settings:composerBottomOffset")?.();
const expandedCss = style.textContent;

console.log(JSON.stringify({
  id: def.id,
  name: def.name,
  tags: def.tags,
  icon: def.icon,
  enabledByDefault: def.enabledByDefault,
  liveSettings: def.liveSettings,
  settingDefault: def.settings.bottomScale.default,
  settingMin: def.settings.bottomScale.min,
  settingMax: def.settings.bottomScale.max,
  settingSlider: def.settings.bottomScale.slider,
  settingUnit: def.settings.bottomScale.unit,
  hasSettingsListener: listeners.has("settings:composerBottomOffset"),
  initialCss,
  defaultOriginCss,
  flushCss,
  expandedCss,
}));
`;

let result: {
  id: string;
  name: string;
  tags: string[];
  icon: string;
  enabledByDefault: boolean;
  liveSettings: boolean;
  settingDefault: number;
  settingMin: number;
  settingMax: number;
  settingSlider: boolean;
  settingUnit: string;
  hasSettingsListener: boolean;
  initialCss: string;
  defaultOriginCss: string;
  flushCss: string;
  expandedCss: string;
};

beforeAll(() => {
  const proc = Bun.spawnSync({
    cmd: [process.execPath, "-e", driver],
    cwd: resolve(dirname(target), "../../../.."),
    env: { ...process.env, COMPOSER_BOTTOM_OFFSET_INDEX: target },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
  }
  result = JSON.parse(new TextDecoder().decode(proc.stdout));
});

describe("composerBottomOffset", () => {
  test("normalizes scale bounds and fallback", () => {
    expect(DEFAULT_BOTTOM_SCALE).toBe(50);
    expect(normalizeBottomScale(50)).toBe(50);
    expect(normalizeBottomScale(-20)).toBe(0);
    expect(normalizeBottomScale(220)).toBe(150);
    expect(normalizeBottomScale(49.6)).toBe(50);
    expect(normalizeBottomScale("not-a-number")).toBe(50);
    expect(normalizeBottomScale(undefined)).toBe(50);
  });

  test("returns empty CSS at 100% so Gemini default spacing is untouched", () => {
    expect(buildComposerBottomOffsetCss(100)).toBe("");
  });

  test("compresses disclaimer and composer bottom spacing at 50%", () => {
    const css = buildComposerBottomOffsetCss(50);
    expect(css).toContain("hallucination-disclaimer, .hallucination-disclaimer");
    expect(css).toContain("max-height: 14px !important;");
    expect(css).toContain("padding-top: 2px !important;");
    expect(css).toContain("padding-bottom: 2px !important;");
    expect(css).toContain("input-container, input-container .input-area-container");
    expect(css).toContain("padding-bottom: 4px !important;");
  });

  test("collapses bottom spacing flush at 0%", () => {
    const css = buildComposerBottomOffsetCss(0);
    expect(css).toContain("height: 0 !important;");
    expect(css).toContain("max-height: 0 !important;");
    expect(css).toContain("input-container, input-container .input-area-container, input-area-v2");
    expect(css).toContain("padding-bottom: 0 !important;");
  });

  test("adds bottom padding when scale is above 100%", () => {
    const css = buildComposerBottomOffsetCss(150);
    expect(css).toContain("input-container");
    expect(css).toContain("padding-bottom: 18px !important;");
    expect(css).not.toContain("hallucination-disclaimer");
  });

  test("does not interfere with hideFooterDisclaimer or composerOpacity styles", () => {
    for (const scale of [0, 25, 50, 75, 125, 150]) {
      const css = buildComposerBottomOffsetCss(scale);
      expect(css).not.toContain("visibility:");
      expect(css).not.toContain("display: none");
      expect(css).not.toContain("background");
      expect(css).not.toContain("backdrop-filter");
      expect(css).not.toContain("border:");
    }
  });

  test("plugin metadata and liveSettings update style in place", () => {
    expect(result.id).toBe("composerBottomOffset");
    expect(result.name).toBe("ComposerBottomOffset");
    expect(result.tags).toEqual(["Composer", "Appearance"]);
    expect(result.icon).toBe("fold");
    expect(result.enabledByDefault).toBe(true);
    expect(result.liveSettings).toBe(true);
    expect(result.settingDefault).toBe(50);
    expect(result.settingMin).toBe(0);
    expect(result.settingMax).toBe(150);
    expect(result.settingSlider).toBe(true);
    expect(result.settingUnit).toBe("%");
    expect(result.hasSettingsListener).toBe(true);
    expect(result.initialCss).toContain("max-height: 14px !important;");
    expect(result.defaultOriginCss).toBe("");
    expect(result.flushCss).toContain("height: 0 !important;");
    expect(result.expandedCss).toContain("padding-bottom: 18px !important;");
  });
});
