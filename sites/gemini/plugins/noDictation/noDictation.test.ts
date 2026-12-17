/**
 * Install as sites/gemini/plugins/noDictation/noDictation.test.ts.
 * Definition-level unit test: isolates the real index.ts from adapters/icons in a child.
 * Does NOT exercise the real definePlugin adapter, kernel stop, DOM, or browser layout.
 * Cleanup is a fake host's responsibility; no jsdom/package change is needed here.
 */
import { beforeAll, describe, expect, test } from "bun:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const target = process.env.NO_DICTATION_INDEX ?? fileURLToPath(new URL("./index.ts", import.meta.url));
const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
const target = process.env.NO_DICTATION_INDEX;
const here = dirname(target);
const registered = [];
// Mock in this disposable process, never in the parent bun test module registry.
mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { registered.push(definition); return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));
const mod = await import(pathToFileURL(target).href);
const definition = mod.default;
const unrelated = {};
const active = new Set([unrelated]);
const cssCalls = [];
const ctxReads = [];
const counts = [];
const starts = [];
for (let cycle = 0; cycle < 2; cycle++) {
  const cleanup = [];
  const ctx = new Proxy({
    css(text) {
      cssCalls.push(text);
      const token = { text };
      active.add(token);
      cleanup.push(() => active.delete(token));
      return token;
    },
  }, { get(object, name) { ctxReads.push(String(name)); return Reflect.get(object, name); } });
  starts.push(definition.start(ctx) === undefined);
  counts.push({ active: active.size, cleanup: cleanup.length });
  for (const fn of cleanup.reverse()) fn();
  counts.push({ active: active.size, unrelated: active.has(unrelated) });
}
console.log(JSON.stringify({
  registeredCount: registered.length,
  sameDefinition: registered[0] === definition,
  id: definition.id,
  enabledByDefault: definition.enabledByDefault,
  hasOwnStop: Object.hasOwn(definition, "stop"),
  css: mod.NO_DICTATION_CSS,
  cssCalls, ctxReads, starts, counts,
}));
`;
let result: any;
beforeAll(() => {
  const child = Bun.spawnSync({
    cmd: [process.execPath, "--eval", driver],
    cwd: dirname(resolve(target)),
    env: { ...process.env, NO_DICTATION_INDEX: resolve(target) },
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(new TextDecoder().decode(child.stderr)).toBe("");
  expect(child.exitCode).toBe(0);
  result = JSON.parse(new TextDecoder().decode(child.stdout));
});

describe("noDictation definition contract (isolated adapter)", () => {
  test("registers the actual plugin definition, disabled by default", () => {
    expect(result.registeredCount).toBe(1);
    expect(result.sameDefinition).toBe(true);
    expect(result.id).toBe("noDictation");
    expect(result.enabledByDefault).toBe(false);
  });

  test("CSS contains classic rules, localized Island mic selectors, wrapper hiding, and idle trailing-column collapse guards", () => {
    const css: string = result.css;
    // Classic rules
    expect(css).toContain("input-container :is(speech-dictation-mic-button, .mic-button-container),");
    expect(css).toContain("input-container .input-buttons-wrapper-bottom:has(> .mic-button-container:only-child) { min-width: 0 !important; }");

    // Localized Island mic selectors (English, zh-CN, zh-TW including 語音輸入) with :not([class*="ggpp-"]) guard
    for (const token of ["Dictate", "Microphone", "听写", "聽寫", "语音", "語音", "麦克风", "麥克風"]) {
      expect(css).toContain(`[aria-label*="${token}"`);
    }
    expect("語音輸入").toContain("語音");
    expect(css).toContain(':not([class*="ggpp-"])');

    // Direct Island wrapper hiding guarded against .ggpp-chatbar and non-mic buttons
    expect(css).toContain("[data-chat-composer-dock] :is(div, span):has(> button:is(");
    expect(css).toContain("):not(:has(.ggpp-chatbar)):not(:has(button:not(");

    // Idle trailing-column collapse guarded against non-empty .ggpp-chatbar and non-mic buttons
    expect(css).toContain("[data-chat-composer-dock] form > div:has(> :last-child button:is(");
    expect(css).toContain(":not(:has(> :last-child .ggpp-chatbar:not(:empty))):not(:has(> :last-child button:not(");
    expect(css).toContain("grid-template-columns: auto minmax(0, 1fr) !important;");
    expect(css).toContain("[data-chat-composer-dock] form > div > :last-child:has(button:is(");
    expect(css).toContain(":not(:has(.ggpp-chatbar:not(:empty))):not(:has(button:not(");
    expect(css).toContain("display: none !important; width: 0 !important; min-width: 0 !important;");
  });

  test("actual start registers the CSS once per enable and uses no other ctx API", () => {
    expect(result.cssCalls).toEqual([result.css, result.css]);
    expect(result.ctxReads).toEqual(["css", "css"]);
    expect(result.starts).toEqual([true, true]);
  });

  test("fake-host cleanup removes only this registration on both cycles", () => {
    expect(result.hasOwnStop).toBe(false);
    expect(result.counts).toEqual([
      { active: 2, cleanup: 1 }, { active: 1, unrelated: true },
      { active: 2, cleanup: 1 }, { active: 1, unrelated: true },
    ]);
  });
});
