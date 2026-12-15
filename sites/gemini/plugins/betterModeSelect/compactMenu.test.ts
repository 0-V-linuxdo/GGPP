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

test("computeCenteredMenuPosition centers popup horizontally on model trigger button with viewport clamping", async () => {
  const { computeCenteredMenuPosition } = await import("./index");
  // Normal bottom composer trigger: center X = 900 + 36 = 936; pane width 240 -> left = 816, bottom = 1000 - 920 + 8 = 88
  const centered = computeCenteredMenuPosition(
    { left: 900, width: 72, top: 920, bottom: 956 },
    { width: 240, height: 180 },
    { width: 1440, height: 1000 },
  );
  expect(centered).toEqual({ left: 816, bottom: 88 });

  // Near right edge: clamp to viewport.width - paneSize.width - margin = 1000 - 240 - 8 = 752
  const clampedRight = computeCenteredMenuPosition(
    { left: 930, width: 60, top: 920, bottom: 956 },
    { width: 240, height: 180 },
    { width: 1000, height: 1000 },
  );
  expect(clampedRight).toEqual({ left: 752, bottom: 88 });

  // Top header trigger: opens below trigger with 8px gap
  const topHeader = computeCenteredMenuPosition(
    { left: 160, width: 72, top: 12, bottom: 48 },
    { width: 220, height: 180 },
    { width: 1000, height: 800 },
  );
  expect(topHeader).toEqual({ left: 86, top: 56 });
});
