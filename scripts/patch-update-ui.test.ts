import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  getUpdateUiStrings,
  parseInlineMarkdown,
  patchNotifyJs,
  patchSettingsIndex,
  patchStylesCss,
  patchUpdatesTab,
} from "./patch-update-ui.mjs";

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

describe("getUpdateUiStrings", () => {
  test("returns Simplified Chinese strings for zh-CN locales and Traditional Chinese strings for zh-TW / zh-HK", () => {
    const t = getUpdateUiStrings("zh-CN");
    expect(t.updatedTitle("GG++")).toBe("GG++ 已更新");
    expect(t.idleHint).toBe("悬停可暂停");
    expect(t.pausedHint).toBe("已暂停自动关闭");
    expect(t.viewDetails).toBe("查看详情 →");
    expect(t.moreChanges(2)).toBe("另有 2 项更新");

    const tw = getUpdateUiStrings("zh-TW");
    expect(tw.updatedTitle("GG++")).toBe("GG++ 已更新");
    expect(tw.idleHint).toBe("懸停可暫停");
    expect(tw.pausedHint).toBe("已暫停自動關閉");
    expect(tw.viewDetails).toBe("查看詳情 →");
    expect(tw.moreChanges(2)).toBe("另有 2 項更新");
  });

  test("returns English strings for en and non-zh locales", () => {
    const t = getUpdateUiStrings("en-US");
    expect(t.updatedTitle("GG++")).toBe("GG++ updated");
    expect(t.idleHint).toBe("Hover to pause");
    expect(t.pausedHint).toBe("Auto-close paused");
    expect(t.viewDetails).toBe("View details →");
    expect(t.moreChanges(1)).toBe("+1 more change");
    expect(t.moreChanges(3)).toBe("+3 more changes");
  });
});

describe("update notification & changelog UI patch", () => {
  test("built production userscript contains v2 update toast, hover-pause, i18n, and clone-pill styles", () => {
    const js = readFileSync(resolve(ROOT, "userscript/GGPP.user.js"), "utf8");
    expect(js).not.toContain("— click for details.");
    expect(js).toContain("View details →");
    expect(js).toContain("已暂停自动关闭");
    expect(js).toContain("Auto-close paused");
    expect(js).toContain("uspp-ggpp-notify-head");
    expect(js).toContain("uspp-ggpp-notify-close");
    expect(js).toContain("uspp-ggpp-notify-progress");
    expect(js).toContain("uspp-ggpp-update-head");
    expect(js).toContain("uspp-ggpp-update-ver");
    expect(js).toContain("uspp-ggpp-update-summary");
    expect(js).toContain("uspp-ggpp-update-notes");
    expect(js).toContain("uspp-ggpp-update-cta");
    expect(js).toContain("uspp-ggpp-inline-code-nowrap");
    expect(js).toContain("box-decoration-break: clone");
    expect(js).toContain("--ggpp-tooltip-bg");
    expect(js).toContain("--gem-sys-color--inverse-surface");
    expect(js).toContain('preferredPlacement: "above"');
    expect(js).toContain("ggpp:updateToastShown");
    expect(js).toContain("afterStartRan");
  });

  test("patchers fail fast if upstream anchors disappear", () => {
    expect(() => patchNotifyJs("no anchor")).toThrow();
    expect(() => patchSettingsIndex("no anchor")).toThrow();
    expect(() => patchUpdatesTab("no anchor")).toThrow();
    expect(() => patchStylesCss("no anchor")).toThrow();
  });
});
