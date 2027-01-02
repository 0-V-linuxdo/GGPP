import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const uiSrc = readFileSync(resolve(here, "./index.ts"), "utf8");
const uiCss = readFileSync(resolve(here, "./ui.css"), "utf8");
const bqSrc = readFileSync(resolve(here, "../betterQueue/index.ts"), "utf8");
const flyoutSrc = readFileSync(resolve(here, "../menus/nativeFlyout.ts"), "utf8");

describe("GG++ popup menu & modal whitespace guards", () => {
  test("ui.menu omits leading .ggpp-menu-gap when no menu entry specifies an icon", () => {
    expect(uiSrc).toContain(
      'const hasAnyIcon = items.some((it) => !("separator" in it) && !("heading" in it) && Boolean(it.icon?.length));',
    );
    expect(uiSrc).toContain(
      'hasAnyIcon && (it.icon?.length ? icon(it.icon, 16) : h("span", { class: "ggpp-menu-gap" }))',
    );
    expect(uiSrc).toContain('h("span", { class: "ggpp-menu-label" }, it.label)');
  });

  test("ui.css pins left-aligned flex layout on .ggpp-menu-item and collapses empty modal bodies", () => {
    expect(uiCss).toContain("justify-content: flex-start;");
    expect(uiCss).toContain("text-align: left;");
    expect(uiCss).toContain(".ggpp-menu-label { flex: 1 1 auto; min-width: 0; text-align: left; }");
    expect(uiCss).toContain(".ggpp-modal-body:empty { display: none; }");
    expect(uiCss).toContain(".ggpp-modal:has(> .ggpp-modal-foot) > .ggpp-modal-body { padding-bottom: 8px; }");
    expect(uiCss).toContain("display: block;");
  });

  test("BetterQueue countdown modal and native flyouts collapse empty error/icon slots", () => {
    expect(bqSrc).toContain(".ggpp-q-timer-error:empty { display: none; }");
    expect(flyoutSrc).toContain(":is(.mdc-list-item__start, .leading-container):empty");
  });

  test("Edit queued message prompt aligns typography with Gemini native composer input (17px/24px Google Sans Flex) without @mention chip hijack", () => {
    expect(uiCss).toContain(".ggpp-input.ggpp-composer-input");
    expect(uiCss).toContain('"Google Sans Flex", "Google Sans"');
    expect(uiCss).toContain("font-size: 17px;");
    expect(uiCss).toContain("line-height: 24px;");
    expect(bqSrc).toContain('title: "Edit queued message"');
    expect(bqSrc).toContain("matchComposer: true");
    expect(uiSrc).toContain("[data-at-mention-chip]");
    expect(uiSrc).toContain("if (k.isComposing || k.keyCode === 229) return;");
  });
});
