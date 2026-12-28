import { beforeAll, describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_BOTTOM_SCALE,
  HIDE_BLUE_BACKGROUND_CSS,
  HIDE_BLUE_BACKGROUND_SELECTOR,
  HIDE_BLUE_LM_GLOW_BEFORE_SELECTOR,
  HIDE_GLOW_SHADOW_CSS,
  HIDE_GLOW_SHADOW_SELECTOR,
  buildBetterComposerCss,
  buildComposerBottomOffsetCss,
  buildComposerOpacityCss,
  normalizeBottomScale,
  syncIslandAmbientGlow,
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

  test("buildComposerOpacityCss handles 100%, frosted translucent ::before layer (no fixed containing-block trap), and 0% blur", () => {
    expect(buildComposerOpacityCss(100, 16)).toBe("");
    const frosted = buildComposerOpacityCss(50, 16);
    expect(frosted).toContain("50%, transparent");
    expect(frosted).toContain("backdrop-filter: blur(16px) !important;");
    expect(frosted).toContain("form::before");
    expect(frosted).toContain("isolation: isolate;");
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

interface MockRect {
  width: number;
  height: number;
}

interface MockStyle {
  backgroundImage?: string;
  backgroundClip?: string;
  filter?: string;
  boxShadow?: string;
  maskImage?: string;
  position?: string;
  pointerEvents?: string;
  content?: string;
}

class MockEl {
  tagName: string;
  attrs = new Map<string, string>();
  children: MockEl[] = [];
  parentElement: MockEl | null = null;
  textContent = "";
  rect: MockRect = { width: 800, height: 600 };
  styleObj: MockStyle = {};
  beforeStyle: MockStyle = { content: "none" };
  afterStyle: MockStyle = { content: "none" };

  constructor(
    tag: string,
    opts?: {
      attrs?: Record<string, string>;
      text?: string;
      rect?: MockRect;
      style?: MockStyle;
      before?: MockStyle;
      after?: MockStyle;
      children?: MockEl[];
    },
  ) {
    this.tagName = tag.toUpperCase();
    if (opts?.attrs) {
      for (const [k, v] of Object.entries(opts.attrs)) this.attrs.set(k, v);
    }
    if (opts?.text) this.textContent = opts.text;
    if (opts?.rect) this.rect = opts.rect;
    if (opts?.style) this.styleObj = opts.style;
    if (opts?.before) this.beforeStyle = opts.before;
    if (opts?.after) this.afterStyle = opts.after;
    if (opts?.children) {
      for (const c of opts.children) this.appendChild(c);
    }
  }

  get className(): string {
    return this.attrs.get("class") ?? "";
  }

  appendChild(child: MockEl): MockEl {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  getAttribute(name: string): string | null {
    return this.attrs.has(name) ? this.attrs.get(name)! : null;
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }

  getBoundingClientRect(): MockRect {
    return this.rect;
  }

  contains(other: MockEl | null): boolean {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  private matchesSimple(sel: string): boolean {
    const s = sel.trim();
    if (!s) return false;
    if (s.startsWith("#")) return this.attrs.get("id") === s.slice(1);
    if (s.startsWith(".")) return this.className.split(/\s+/).includes(s.slice(1));
    if (s.startsWith("[") && s.endsWith("]")) {
      const inner = s.slice(1, -1);
      const eq = inner.indexOf("=");
      if (eq === -1) return this.attrs.has(inner);
      const key = inner.slice(0, eq).trim();
      const val = inner.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
      return this.attrs.get(key) === val;
    }
    return this.tagName === s.toUpperCase();
  }

  matches(selector: string): boolean {
    return selector.split(",").some((part) => this.matchesSimple(part));
  }

  closest(selector: string): MockEl | null {
    let cur: MockEl | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector: string): MockEl[] {
    const out: MockEl[] = [];
    const walk = (node: MockEl) => {
      for (const c of node.children) {
        if (c.matches(selector)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector: string): MockEl | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function withMockComputedStyle(fn: () => void): void {
  const prev = globalThis.getComputedStyle;
  (globalThis as unknown as { getComputedStyle: unknown }).getComputedStyle = (
    el: MockEl,
    pseudo?: string | null,
  ) => {
    const raw =
      pseudo === "::before"
        ? el.beforeStyle
        : pseudo === "::after"
          ? el.afterStyle
          : el.styleObj;
    return {
      backgroundImage: raw.backgroundImage ?? "none",
      backgroundClip: raw.backgroundClip ?? "border-box",
      filter: raw.filter ?? "none",
      boxShadow: raw.boxShadow ?? "none",
      maskImage: raw.maskImage ?? "none",
      position: raw.position ?? "static",
      pointerEvents: raw.pointerEvents ?? "auto",
      content: raw.content ?? "none",
      getPropertyValue(prop: string) {
        if (prop === "mask-image") return raw.maskImage ?? "none";
        if (prop === "background-clip") return raw.backgroundClip ?? "border-box";
        return "";
      },
    };
  };
  try {
    fn();
  } finally {
    (globalThis as unknown as { getComputedStyle: unknown }).getComputedStyle = prev;
  }
}

describe("syncIslandAmbientGlow (Neon Island UI)", () => {
  test("HIDE_BLUE_BACKGROUND_CSS includes wrapper bg-stripping and declared-route-island-page rules", () => {
    expect(HIDE_BLUE_BACKGROUND_CSS).toContain('[data-ggpp-bc-bg="1"]');
    expect(HIDE_BLUE_BACKGROUND_CSS).toContain("background-image: none !important; box-shadow: none !important;");
    expect(HIDE_BLUE_BACKGROUND_CSS).toContain("declared-route-island-page .blur-bg");
  });

  test("strips wrapper-container gradients without hiding greeting, composer, or Chat|Task toggle", () => {
    withMockComputedStyle(() => {
      const greeting = new MockEl("h1", {
        text: "Hello, Taiyu",
        style: {
          backgroundImage: "linear-gradient(90deg, #4285f4, #9b72cb)",
          backgroundClip: "text",
        },
      });
      const toggle = new MockEl("div", {
        attrs: { role: "tablist" },
        style: { backgroundImage: "linear-gradient(90deg, #333, #444)" },
        children: [new MockEl("button", { attrs: { role: "tab" }, text: "Chat" })],
      });
      const composerDock = new MockEl("div", {
        attrs: { "data-chat-composer-dock": "" },
        style: { boxShadow: "0 8px 48px rgba(0,0,0,0.4)" },
        children: [new MockEl("form", { children: [new MockEl("textarea")] })],
      });
      const wrapper = new MockEl("div", {
        style: {
          backgroundImage: "radial-gradient(circle at 50% 0%, rgba(66,133,244,0.35), transparent 70%)",
        },
        children: [greeting, toggle, composerDock],
      });
      const islandRoot = new MockEl("div", {
        attrs: { "data-chat-island-root": "" },
        children: [wrapper],
      });
      const body = new MockEl("body", { children: [islandRoot] });

      syncIslandAmbientGlow(body as unknown as ParentNode, true);

      // Wrapper gets bg-stripping only, never display:none
      expect(wrapper.getAttribute("data-ggpp-bc-bg")).toBe("1");
      expect(wrapper.getAttribute("data-ggpp-bc-glow")).toBeNull();
      // Greeting, toggle, and composer are strictly protected
      expect(greeting.getAttribute("data-ggpp-bc-bg")).toBeNull();
      expect(greeting.getAttribute("data-ggpp-bc-glow")).toBeNull();
      expect(toggle.getAttribute("data-ggpp-bc-bg")).toBeNull();
      expect(toggle.getAttribute("data-ggpp-bc-glow")).toBeNull();
      expect(composerDock.getAttribute("data-ggpp-bc-bg")).toBeNull();
      expect(composerDock.getAttribute("data-ggpp-bc-glow")).toBeNull();
    });
  });

  test("catches deeper pseudo-elements (depth 4) and does not un-hide them on repeat sync", () => {
    withMockComputedStyle(() => {
      const deepPseudoHost = new MockEl("div", {
        before: {
          content: '""',
          backgroundImage: "radial-gradient(ellipse, rgba(110,86,207,0.4), transparent)",
        },
        children: [new MockEl("h1", { text: "Welcome" })],
      });
      const d3 = new MockEl("div", { children: [deepPseudoHost] });
      const d2 = new MockEl("div", { children: [d3] });
      const d1 = new MockEl("div", { children: [d2] });
      const islandRoot = new MockEl("div", {
        attrs: { "data-chat-island-root": "" },
        children: [d1],
      });
      const body = new MockEl("body", { children: [islandRoot] });

      syncIslandAmbientGlow(body as unknown as ParentNode, true);
      expect(deepPseudoHost.getAttribute("data-ggpp-bc-glow-pseudo")).toBe("1");
      expect(deepPseudoHost.getAttribute("data-ggpp-bc-glow")).toBeNull();

      // Simulate browser applying CSS rule that hides ::before on next MutationObserver tick
      deepPseudoHost.beforeStyle = { content: "none", backgroundImage: "none" };
      syncIslandAmbientGlow(body as unknown as ParentNode, true);
      expect(deepPseudoHost.getAttribute("data-ggpp-bc-glow-pseudo")).toBe("1");
    });
  });

  test("catches sibling/outside-root glow layers, static blurred divs, mask-image glows, and glow imgs while protecting sidebar", () => {
    withMockComputedStyle(() => {
      const staticBlurOrb = new MockEl("div", {
        rect: { width: 200, height: 150 },
        style: { position: "static", filter: "blur(12px)" },
      });
      const maskGlow = new MockEl("div", {
        rect: { width: 600, height: 300 },
        style: { position: "relative", maskImage: "radial-gradient(circle, #000, transparent)" },
      });
      const glowImg = new MockEl("img", {
        attrs: { src: "/static/ambient-glow-wash.webp", alt: "" },
        rect: { width: 900, height: 400 },
        style: { position: "absolute", pointerEvents: "none" },
      });
      const islandRoot = new MockEl("div", {
        attrs: { "data-chat-island-root": "" },
        children: [staticBlurOrb, maskGlow, glowImg, new MockEl("h1", { text: "Hi" })],
      });
      const siblingGlow = new MockEl("div", {
        rect: { width: 1000, height: 500 },
        style: { position: "fixed", filter: "blur(60px)", pointerEvents: "none" },
      });
      const sidenav = new MockEl("nav", {
        attrs: { "data-sidenav-island-root": "" },
        style: { backgroundImage: "linear-gradient(180deg, #111, #222)" },
      });
      const main = new MockEl("main", {
        style: { backgroundImage: "radial-gradient(circle, rgba(66,133,244,0.2), transparent)" },
        children: [sidenav, siblingGlow, islandRoot],
      });
      const body = new MockEl("body", { children: [main] });

      syncIslandAmbientGlow(body as unknown as ParentNode, true);

      expect(staticBlurOrb.getAttribute("data-ggpp-bc-glow")).toBe("1");
      expect(maskGlow.getAttribute("data-ggpp-bc-glow")).toBe("1");
      expect(glowImg.getAttribute("data-ggpp-bc-glow")).toBe("1");
      expect(siblingGlow.getAttribute("data-ggpp-bc-glow")).toBe("1");
      expect(main.getAttribute("data-ggpp-bc-bg")).toBe("1");
      expect(main.getAttribute("data-ggpp-bc-glow")).toBeNull();
      // Sidebar is untouched
      expect(sidenav.getAttribute("data-ggpp-bc-bg")).toBeNull();
      expect(sidenav.getAttribute("data-ggpp-bc-glow")).toBeNull();
    });
  });

  test("clears all glow marks when conversation turns appear or when hide is disabled", () => {
    withMockComputedStyle(() => {
      const glowLayer = new MockEl("div", {
        rect: { width: 600, height: 300 },
        style: { position: "absolute", filter: "blur(40px)" },
      });
      const wrapper = new MockEl("div", {
        style: { backgroundImage: "radial-gradient(circle, #4285f4, transparent)" },
        before: { content: '""', backgroundImage: "linear-gradient(90deg, #4285f4, #9b72cb)" },
        children: [glowLayer, new MockEl("h1", { text: "Hello" })],
      });
      const islandRoot = new MockEl("div", {
        attrs: { "data-chat-island-root": "" },
        children: [wrapper],
      });
      const body = new MockEl("body", { children: [islandRoot] });

      syncIslandAmbientGlow(body as unknown as ParentNode, true);
      expect(glowLayer.getAttribute("data-ggpp-bc-glow")).toBe("1");
      expect(wrapper.getAttribute("data-ggpp-bc-bg")).toBe("1");
      expect(wrapper.getAttribute("data-ggpp-bc-glow-pseudo")).toBe("1");

      // Active conversation turn mounts
      const userTurn = new MockEl("section", {
        attrs: { "data-test-id": "user-query" },
        text: "What is 2+2?",
      });
      islandRoot.appendChild(userTurn);

      syncIslandAmbientGlow(body as unknown as ParentNode, true);
      expect(glowLayer.getAttribute("data-ggpp-bc-glow")).toBeNull();
      expect(wrapper.getAttribute("data-ggpp-bc-bg")).toBeNull();
      expect(wrapper.getAttribute("data-ggpp-bc-glow-pseudo")).toBeNull();

      // Remove turn, re-apply, then disable hide
      islandRoot.children = [wrapper];
      syncIslandAmbientGlow(body as unknown as ParentNode, true);
      expect(glowLayer.getAttribute("data-ggpp-bc-glow")).toBe("1");

      syncIslandAmbientGlow(body as unknown as ParentNode, false);
      expect(glowLayer.getAttribute("data-ggpp-bc-glow")).toBeNull();
      expect(wrapper.getAttribute("data-ggpp-bc-bg")).toBeNull();
      expect(wrapper.getAttribute("data-ggpp-bc-glow-pseudo")).toBeNull();
    });
  });
});
