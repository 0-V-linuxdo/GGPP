import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(resolve(here, "./index.ts"), "utf8");
const cssMatch = src.match(/ctx\.css\(`([\s\S]*?)`\);/);
const css = cssMatch?.[1] ?? "";

describe("betterModeSelect compactMenuWidth CSS", () => {
  test("extracts non-empty CSS block with balanced braces", () => {
    expect(css.length).toBeGreaterThan(0);
    const opens = (css.match(/\{/g) ?? []).length;
    const closes = (css.match(/\}/g) ?? []).length;
    expect(opens).toBe(closes);
  });

  test("scopes every ggpp-ms-compact-menu selector to bard-mode-option-*", () => {
    const compactRules = [...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)]
      .map(([_, sel, body]) => ({ sel: sel.trim(), body: body.trim() }))
      .filter((r) => r.sel.includes("ggpp-ms-compact-menu"));
    expect(compactRules.length).toBeGreaterThanOrEqual(4);
    for (const rule of compactRules) {
      for (const part of rule.sel.split(",").map((s: string) => s.trim())) {
        expect(part).toContain('data-test-id^="bard-mode-option-"');
      }
    }
  });

  test("shrink-wraps overlay pane, .container, .popover-menu, and gem-menu", () => {
    expect(css).toContain('body.ggpp-ms-compact-menu .cdk-overlay-pane:has([data-test-id^="bard-mode-option-"]) > .container');
    expect(css).toContain('body.ggpp-ms-compact-menu .popover-menu:has([data-test-id^="bard-mode-option-"])');
    expect(css).toContain('body.ggpp-ms-compact-menu gem-menu:has([data-test-id^="bard-mode-option-"])');
    expect(css).toContain("min-width: 0 !important; width: max-content !important;");
  });

  test("does not add extra padding-inline-end on gem-menu-item and collapses empty .trailing-container", () => {
    expect(css).toContain("min-width: 0 !important; padding-inline-end: 0 !important; margin-inline-end: 0 !important;");
    expect(css).toContain("gem-menu-item-content");
    expect(css).toContain("min-width: 0 !important; padding-inline-end: 10px !important;");
    expect(css).toContain('.trailing-container:not(:has(*))');
    expect(css).toContain("display: none !important; width: 0 !important; min-width: 0 !important;");
  });
});
