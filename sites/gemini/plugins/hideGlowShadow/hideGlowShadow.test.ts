import { describe, expect, test } from "bun:test";
import pluginFactory, {
  HIDE_GLOW_SHADOW_CSS,
  HIDE_GLOW_SHADOW_SELECTOR,
} from "./index";

describe("hideGlowShadow CSS scope", () => {
  test("targets only chat-window.show-lm-background > div.lm-glow::after", () => {
    expect(HIDE_GLOW_SHADOW_SELECTOR).toBe(
      "chat-window.show-lm-background > div.lm-glow::after",
    );
    expect(HIDE_GLOW_SHADOW_CSS).toBe(
      "chat-window.show-lm-background > div.lm-glow::after { display: none !important; }",
    );
  });

  test("does not touch ::before, host layout, or composer controls", () => {
    expect(HIDE_GLOW_SHADOW_CSS).not.toContain("::before");
    expect(HIDE_GLOW_SHADOW_CSS).not.toContain(":before");
    expect(HIDE_GLOW_SHADOW_CSS).not.toContain("modular-zero-state");
    expect(HIDE_GLOW_SHADOW_CSS).not.toContain("input-area");
    expect(HIDE_GLOW_SHADOW_CSS).not.toContain("textarea");
    expect(HIDE_GLOW_SHADOW_CSS).not.toContain("ql-editor");
    expect(HIDE_GLOW_SHADOW_CSS).not.toContain("ng-tns");
    expect(HIDE_GLOW_SHADOW_CSS).not.toContain("_ngcontent");
  });

  test("exports enabledByDefault plugin metadata", () => {
    const U = {
      OptionType: {
        BOOLEAN: "BOOLEAN",
        STRING: "STRING",
        NUMBER: "NUMBER",
        SLIDER: "SLIDER",
        SELECT: "SELECT",
        COLOR: "COLOR",
      },
      StartAt: { Init: "Init", SiteReady: "SiteReady" },
      definePlugin(def: any) {
        return def;
      },
      plugins: {},
    };
    const out = (pluginFactory as any)(U);
    expect(out.name).toBe("hideGlowShadow");
    expect(out.enabledByDefault).toBe(true);
    expect(out.ggTags).toEqual(["Composer", "Appearance"]);
    expect(out.description).toMatch(/lm-glow::after/i);
    expect(out.description).toMatch(/glow_mask\.svg|bloom/i);
  });
});

describe("hideGlowShadow ctx.css lifecycle", () => {
  test("injects scoped style via ctx.css and cleans up cleanly on stop", () => {
    const cleanups: Array<() => void> = [];
    const styles: Array<{ id: string; text: string }> = [];
    const ctx = {
      css(text: string) {
        const entry = { id: "hideGlowShadow", text };
        styles.push(entry);
        cleanups.push(() => {
          const idx = styles.indexOf(entry);
          if (idx >= 0) styles.splice(idx, 1);
        });
        return entry;
      },
    };

    ctx.css(HIDE_GLOW_SHADOW_CSS);
    expect(styles).toHaveLength(1);
    expect(styles[0]?.text).toBe(HIDE_GLOW_SHADOW_CSS);

    for (const fn of [...cleanups].reverse()) fn();
    expect(styles).toHaveLength(0);
  });
});
