import { beforeAll, describe, expect, test } from "bun:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildComposerOpacityCss } from "./index";

const target = fileURLToPath(new URL("./index.ts", import.meta.url));
const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.COMPOSER_OPACITY_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

const mod = await import(pathToFileURL(target).href);
const def = mod.default;

const settings = { opacity: 100, blur: 16 };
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
  for (const fn of listeners.get("settings:composerOpacity") || []) fn(settings);
};

def.start(ctx);
const step1 = { css: style.textContent, watchCalls, watchStops };

settings.opacity = 60;
settings.blur = 12;
emitSettings();
const step2 = { css: style.textContent, watchCalls, watchStops };

settings.opacity = 30;
settings.blur = 0;
emitSettings();
const step3 = { css: style.textContent, watchCalls, watchStops };

settings.opacity = 100;
settings.blur = 16;
emitSettings();
const step4 = { css: style.textContent, watchCalls, watchStops };

for (const fn of cleanups) fn();

console.log(JSON.stringify({
  liveSettings: def.liveSettings,
  step1,
  step2,
  step3,
  step4,
}));
`;

let lifecycle: any;

beforeAll(() => {
  const child = Bun.spawnSync({
    cmd: [process.execPath, "--eval", driver],
    cwd: dirname(resolve(target)),
    env: { ...process.env, COMPOSER_OPACITY_INDEX: resolve(target) },
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(new TextDecoder().decode(child.stderr)).toBe("");
  expect(child.exitCode).toBe(0);
  lifecycle = JSON.parse(new TextDecoder().decode(child.stdout));
});

describe("buildComposerOpacityCss", () => {
  test("returns empty string when opacity >= 100", () => {
    expect(buildComposerOpacityCss(100, 16)).toBe("");
    expect(buildComposerOpacityCss(120, 16)).toBe("");
  });

  test("renders opacity and backdrop blur when opacity < 100 and blur > 0", () => {
    const css = buildComposerOpacityCss(50, 16);
    expect(css).toContain("50%");
    expect(css).toContain("backdrop-filter: blur(16px) !important;");
    expect(css).toContain("border: 1px solid var(--gem-sys-color--outline-variant");
    expect(css).not.toContain("overflow: clip");
  });

  test("preserves visible border at 0% opacity without clipping composer children", () => {
    const css = buildComposerOpacityCss(0, 0);
    expect(css).toContain("0%");
    expect(css).toContain("border: 1px solid var(--gem-sys-color--outline-variant");
    expect(css).not.toContain("overflow: clip");
  });

  test("omits backdrop-filter when blur is 0", () => {
    const css = buildComposerOpacityCss(40, 0);
    expect(css).toContain("40%");
    expect(css).not.toContain("backdrop-filter");
  });

  test("clamps out-of-range values and falls back for non-finite inputs", () => {
    const clamped = buildComposerOpacityCss(-10, 99);
    expect(clamped).toContain("0%");
    expect(clamped).toContain("backdrop-filter: blur(40px) !important;");

    expect(buildComposerOpacityCss(Number.NaN, 16)).toBe("");
    const fallbackBlur = buildComposerOpacityCss(50, Number.NaN);
    expect(fallbackBlur).toContain("50%");
    expect(fallbackBlur).toContain("backdrop-filter: blur(16px) !important;");
  });
});

describe("composerOpacity live settings lifecycle", () => {
  test("enables liveSettings and applies changes immediately without duplicate watches", () => {
    expect(lifecycle.liveSettings).toBe(true);

    expect(lifecycle.step1.css).toBe("");
    expect(lifecycle.step1.watchCalls).toBe(0);
    expect(lifecycle.step1.watchStops).toBe(0);

    expect(lifecycle.step2.css).toContain("60%");
    expect(lifecycle.step2.css).toContain("blur(12px)");
    expect(lifecycle.step2.watchCalls).toBe(1);
    expect(lifecycle.step2.watchStops).toBe(0);

    expect(lifecycle.step3.css).toContain("30%");
    expect(lifecycle.step3.css).not.toContain("backdrop-filter");
    expect(lifecycle.step3.watchCalls).toBe(1);
    expect(lifecycle.step3.watchStops).toBe(0);

    expect(lifecycle.step4.css).toBe("");
    expect(lifecycle.step4.watchCalls).toBe(1);
    expect(lifecycle.step4.watchStops).toBe(1);
  });
});
