import { beforeAll, describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_BOTTOM_SCALE,
  HIDE_BLUE_BACKGROUND_CSS,
  HIDE_BLUE_BACKGROUND_SELECTOR,
  HIDE_BLUE_LM_GLOW_BEFORE_SELECTOR,
  HIDE_GLOW_SHADOW_CSS,
  HIDE_GLOW_SHADOW_SELECTOR,
  ISLAND_ACTIVE_COMPOSER_DOCK_SELECTOR,
  buildBetterComposerCss,
  buildComposerBottomOffsetCss,
  buildComposerOpacityCss,
  normalizeBottomScale,
} from "./index";

const target = fileURLToPath(new URL("./index.ts", import.meta.url));
const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.BETTER_COMPOSER_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

const mod = await import(pathToFileURL(target).href);
const def = mod.default;

const settings = {
  bottomScale: 50,
  opacity: 100,
  blur: 16,
  hideBlueBackground: true,
  hideGlowShadow: true,
};
const listeners = new Map();
const cleanups = [];
const style = { textContent: "" };
let watchCalls = 0;
let watchStops = 0;

const ctx = {
  settings,
  use(name) {
    if (name !== "gemini") throw new Error("unexpected service: " + name);
    return {
      watch() {
        watchCalls += 1;
        return () => {
          watchStops += 1;
        };
      },
    };
  },
  css(initial) {
    style.textContent = initial;
    return style;
  },
  cleanup(fn) {
    cleanups.push(fn);
  },
  on(ev, fn) {
    if (!listeners.has(ev)) listeners.set(ev, []);
    listeners.get(ev).push(fn);
  },
};

const emitSettings = () => {
  for (const fn of listeners.get("settings:betterComposer") || []) fn(settings);
};

def.start(ctx);
const step1 = { css: style.textContent, watchCalls, watchStops };

settings.opacity = 60;
settings.blur = 12;
emitSettings();
const step2 = { css: style.textContent, watchCalls, watchStops };

settings.opacity = 100;
settings.bottomScale = 100;
settings.hideBlueBackground = false;
settings.hideGlowShadow = false;
emitSettings();
const step3 = { css: style.textContent, watchCalls, watchStops };

for (const fn of cleanups) fn();

console.log(JSON.stringify({
  id: def.id,
  name: def.name,
  liveSettings: def.liveSettings,
  enabledByDefault: def.enabledByDefault,
  step1,
  step2,
  step3,
}));
`;

let lifecycle: any;

beforeAll(() => {
  const child = Bun.spawnSync({
    cmd: [process.execPath, "--eval", driver],
    env: { ...process.env, BETTER_COMPOSER_INDEX: target },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (child.exitCode !== 0) {
    throw new Error(new TextDecoder().decode(child.stderr));
  }
  lifecycle = JSON.parse(new TextDecoder().decode(child.stdout).trim());
});

describe("betterComposer CSS builders", () => {
  test("normalizeBottomScale clamps 0..150 and falls back to 50", () => {
    expect(normalizeBottomScale(50)).toBe(DEFAULT_BOTTOM_SCALE);
    expect(normalizeBottomScale(-20)).toBe(0);
    expect(normalizeBottomScale(999)).toBe(150);
    expect(normalizeBottomScale("bad")).toBe(DEFAULT_BOTTOM_SCALE);
  });

  test("buildComposerBottomOffsetCss handles 0%, 50%, 100%, 150%", () => {
    expect(buildComposerBottomOffsetCss(100)).toBe("");
    expect(buildComposerBottomOffsetCss(0)).toContain("height: 0 !important;");
    expect(buildComposerBottomOffsetCss(50)).toContain("max-height: 14px !important;");
    expect(buildComposerBottomOffsetCss(150)).toContain("padding-bottom: 18px !important;");
  });

  test("buildComposerOpacityCss handles 100%, frosted translucent, and 0% blur", () => {
    expect(buildComposerOpacityCss(100, 16)).toBe("");
    const frosted = buildComposerOpacityCss(50, 16);
    expect(frosted).toContain("50%, transparent");
    expect(frosted).toContain("backdrop-filter: blur(16px) !important;");
    const noBlur = buildComposerOpacityCss(40, 0);
    expect(noBlur).toContain("40%, transparent");
    expect(noBlur).not.toContain("backdrop-filter");
  });

  test("buildBetterComposerCss composes all four features and respects toggles", () => {
    const allDefaults = buildBetterComposerCss({
      bottomScale: 50,
      opacity: 100,
      blur: 16,
      hideBlueBackground: true,
      hideGlowShadow: true,
    });
    expect(allDefaults).toContain("max-height: 14px !important;");
    expect(allDefaults).toContain(HIDE_BLUE_BACKGROUND_SELECTOR);
    expect(allDefaults).toContain(HIDE_BLUE_LM_GLOW_BEFORE_SELECTOR);
    expect(allDefaults).toContain(HIDE_GLOW_SHADOW_SELECTOR);
    expect(allDefaults).not.toContain("backdrop-filter");

    const allOff = buildBetterComposerCss({
      bottomScale: 100,
      opacity: 100,
      blur: 16,
      hideBlueBackground: false,
      hideGlowShadow: false,
    });
    expect(allOff).toBe("");
  });

  test("scopes Island UI [data-chat-composer-dock] bottom spacing strictly to active conversations so New Chat stays vertically centered", () => {
    for (const scale of [0, 50, 150]) {
      const css = buildComposerBottomOffsetCss(scale);
      expect(css).toContain(ISLAND_ACTIVE_COMPOSER_DOCK_SELECTOR);
      expect(css).toContain("input-container:not(:has(.is-zero-state))");
      expect(css).not.toMatch(/(?:^|,\s*)\[data-chat-composer-dock\]\s*\{/m);
    }
  });
});

describe("betterComposer live settings lifecycle", () => {
  test("updates CSS live and attaches/detaches input-area-v2 watcher dynamically", () => {
    expect(lifecycle.id).toBe("betterComposer");
    expect(lifecycle.name).toBe("BetterComposer");
    expect(lifecycle.liveSettings).toBe(true);
    expect(lifecycle.enabledByDefault).toBe(true);

    expect(lifecycle.step1.watchCalls).toBe(0);
    expect(lifecycle.step1.css).toContain(HIDE_BLUE_BACKGROUND_CSS);
    expect(lifecycle.step1.css).toContain(HIDE_GLOW_SHADOW_CSS);

    expect(lifecycle.step2.watchCalls).toBe(1);
    expect(lifecycle.step2.watchStops).toBe(0);
    expect(lifecycle.step2.css).toContain("60%, transparent");
    expect(lifecycle.step2.css).toContain("blur(12px)");

    expect(lifecycle.step3.watchStops).toBe(1);
    expect(lifecycle.step3.css).toBe("");
  });
});
