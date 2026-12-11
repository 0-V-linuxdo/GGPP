import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseInlineMarkdown, patchSettingsIndex, patchStylesCss, patchUpdatesTab } from "./patch-update-ui.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("parseInlineMarkdown", () => {
  test("parses bold and inline code without leaking raw markers", () => {
    const tokens = parseInlineMarkdown(
      "Fix **MessageStars** hiding the Star button (`actionBarIsDetachedFromMessage` now checks bottom).",
    );
    expect(tokens).toEqual([
      { type: "text", value: "Fix " },
      { type: "bold", value: "MessageStars" },
      { type: "text", value: " hiding the Star button (" },
      { type: "code", value: "actionBarIsDetachedFromMessage" },
      { type: "text", value: " now checks bottom)." },
    ]);
  });

  test("preserves plain text and unmatched symbols safely", () => {
    expect(parseInlineMarkdown("Updated from v0.2.56.")).toEqual([{ type: "text", value: "Updated from v0.2.56." }]);
    expect(parseInlineMarkdown("")).toEqual([]);
    expect(parseInlineMarkdown("a * b `unclosed")).toEqual([{ type: "text", value: "a * b `unclosed" }]);
  });
});

describe("update notification & changelog UI patch", () => {
  test("built production userscript contains structured update toast & inline markdown renderer", () => {
    const js = readFileSync(resolve(ROOT, "userscript/GGPP.user.js"), "utf8");
    expect(js).not.toContain("— click for details.");
    expect(js).toContain("View details →");
    expect(js).toContain("uspp-ggpp-update-head");
    expect(js).toContain("uspp-ggpp-update-ver");
    expect(js).toContain("uspp-ggpp-update-notes");
    expect(js).toContain("uspp-ggpp-update-cta");
    expect(js).toContain("uspp-ggpp-inline-code");
    expect(js).toContain("uspp-ggpp-inline-strong");
  });

  test("patchers fail fast if upstream anchors disappear", () => {
    expect(() => patchSettingsIndex("no anchor")).toThrow();
    expect(() => patchUpdatesTab("no anchor")).toThrow();
    expect(() => patchStylesCss("no anchor")).toThrow();
  });
});
