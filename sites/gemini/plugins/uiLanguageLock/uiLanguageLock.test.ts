import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  UI_LANGUAGE_OPTIONS,
  buildLockedLanguageUrl,
  evaluateLanguageLock,
  matchesUiLanguage,
  normalizeLangTag,
  normalizeUiLanguage,
  readRenderedLanguage,
} from "./langUrl";

describe("uiLanguageLock langUrl helpers", () => {
  test("normalizeLangTag normalizes whitespace, underscores, and case", () => {
    expect(normalizeLangTag("  zh_CN ")).toBe("zh-cn");
    expect(normalizeLangTag("EN_us")).toBe("en-us");
    expect(normalizeLangTag(null)).toBe("");
  });

  test("normalizeUiLanguage defaults to zh-CN and accepts zh-TW and en variants", () => {
    expect(normalizeUiLanguage(undefined)).toBe("zh-CN");
    expect(normalizeUiLanguage("")).toBe("zh-CN");
    expect(normalizeUiLanguage("zh-CN")).toBe("zh-CN");
    expect(normalizeUiLanguage("zh-Hans")).toBe("zh-CN");
    expect(normalizeUiLanguage("zh-TW")).toBe("zh-TW");
    expect(normalizeUiLanguage("zh_HK")).toBe("zh-TW");
    expect(normalizeUiLanguage("zh-Hant-TW")).toBe("zh-TW");
    expect(normalizeUiLanguage("zh-MO")).toBe("zh-TW");
    expect(normalizeUiLanguage("en")).toBe("en");
    expect(normalizeUiLanguage("en-US")).toBe("en");
  });

  test("matchesUiLanguage checks simplified Chinese, traditional Chinese, and English variants accurately", () => {
    expect(matchesUiLanguage("zh-CN", "zh-CN")).toBe(true);
    expect(matchesUiLanguage("zh-Hans-CN", "zh-CN")).toBe(true);
    expect(matchesUiLanguage("zh", "zh-CN")).toBe(true);
    expect(matchesUiLanguage("zh-TW", "zh-CN")).toBe(false);
    expect(matchesUiLanguage("en", "zh-CN")).toBe(false);

    expect(matchesUiLanguage("zh-TW", "zh-TW")).toBe(true);
    expect(matchesUiLanguage("zh-HK", "zh-TW")).toBe(true);
    expect(matchesUiLanguage("zh-Hant-TW", "zh-TW")).toBe(true);
    expect(matchesUiLanguage("zh-CN", "zh-TW")).toBe(false);
    expect(matchesUiLanguage("zh-Hans", "zh-TW")).toBe(false);
    expect(matchesUiLanguage("en", "zh-TW")).toBe(false);

    expect(matchesUiLanguage("en", "en")).toBe(true);
    expect(matchesUiLanguage("en-US", "en")).toBe(true);
    expect(matchesUiLanguage("zh-CN", "en")).toBe(false);
    expect(matchesUiLanguage("", "en")).toBe(false);
  });

  test("readRenderedLanguage prefers html lang and falls back to WIZ_global_data.TuX5cc", () => {
    expect(readRenderedLanguage({ documentElement: { lang: "en" } }, { TuX5cc: "zh-CN" })).toBe("en");
    expect(readRenderedLanguage({ documentElement: { lang: "" } }, { TuX5cc: "zh-CN" })).toBe("zh-CN");
    expect(readRenderedLanguage(null, null)).toBe("");
  });

  test("buildLockedLanguageUrl sets hl while preserving path, query params, and hash", () => {
    expect(buildLockedLanguageUrl("https://gemini.google.com/u/1/app/abc123", "en")).toBe(
      "https://gemini.google.com/u/1/app/abc123?hl=en",
    );
    expect(buildLockedLanguageUrl("https://gemini.google.com/u/1/app/abc123?hl=zh-CN&foo=1#top", "en")).toBe(
      "https://gemini.google.com/u/1/app/abc123?hl=en&foo=1#top",
    );
  });

  test("evaluateLanguageLock redirects on language mismatch and preserves hl on match", () => {
    const mismatch = evaluateLanguageLock({
      href: "https://gemini.google.com/u/1/app/abc123",
      renderedLang: "zh-CN",
      targetLang: "en",
      lastAttempt: null,
      now: 1000,
    });
    expect(mismatch).toEqual({
      action: "redirect",
      targetUrl: "https://gemini.google.com/u/1/app/abc123?hl=en",
      reason: "language-mismatch",
    });

    const syncUrl = evaluateLanguageLock({
      href: "https://gemini.google.com/u/1/app/abc123",
      renderedLang: "en",
      targetLang: "en",
      lastAttempt: null,
      now: 1000,
    });
    expect(syncUrl).toEqual({
      action: "sync-url",
      targetUrl: "https://gemini.google.com/u/1/app/abc123?hl=en",
      reason: "preserve-hl-param",
    });

    const noop = evaluateLanguageLock({
      href: "https://gemini.google.com/u/1/app/abc123?hl=en",
      renderedLang: "en",
      targetLang: "en",
      lastAttempt: null,
      now: 1000,
    });
    expect(noop).toEqual({
      action: "noop",
      reason: "already-locked",
    });
  });

  test("evaluateLanguageLock prevents infinite reload loops within cooldown", () => {
    const guarded = evaluateLanguageLock({
      href: "https://gemini.google.com/u/1/app?hl=en",
      renderedLang: "zh-CN",
      targetLang: "en",
      lastAttempt: { target: "en", at: 5000 },
      now: 8000,
      cooldownMs: 15_000,
    });
    expect(guarded.action).toBe("noop");
    expect(guarded.reason).toBe("loop-guard");

    const afterCooldown = evaluateLanguageLock({
      href: "https://gemini.google.com/u/1/app?hl=en",
      renderedLang: "zh-CN",
      targetLang: "en",
      lastAttempt: { target: "en", at: 5000 },
      now: 25_000,
      cooldownMs: 15_000,
    });
    expect(afterCooldown.action).toBe("redirect");

    const switchedTarget = evaluateLanguageLock({
      href: "https://gemini.google.com/u/1/app?hl=en",
      renderedLang: "en",
      targetLang: "zh-CN",
      lastAttempt: { target: "en", at: 5000 },
      now: 8000,
      cooldownMs: 15_000,
    });
    expect(switchedTarget.action).toBe("redirect");
    expect(switchedTarget.targetUrl).toBe("https://gemini.google.com/u/1/app?hl=zh-CN");
  });
});

describe("uiLanguageLock plugin contract", () => {
  test("exposes Simplified Chinese, Traditional Chinese, and English options and liveSettings", () => {
    expect(UI_LANGUAGE_OPTIONS.map((o) => o.value)).toEqual(["zh-CN", "zh-TW", "en"]);
    const src = readFileSync(join(import.meta.dir, "index.ts"), "utf8");
    expect(src).toContain('id: "uiLanguageLock"');
    expect(src).toContain("liveSettings: true");
    expect(src).toContain('ctx.on("settings:uiLanguageLock"');
  });
});
