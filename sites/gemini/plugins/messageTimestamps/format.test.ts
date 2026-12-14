import { expect, test } from "bun:test";
import { formatMessageTimestamp, resolveTimestampLocale } from "./index";

test("resolveTimestampLocale prefers active Gemini <html lang> over navigator.language", () => {
  expect(resolveTimestampLocale({ htmlLang: "en", navigatorLang: "zh-CN" })).toBe("en-US");
  expect(resolveTimestampLocale({ htmlLang: "zh-CN", navigatorLang: "en-US" })).toBe("zh-CN");
  expect(resolveTimestampLocale({ htmlLang: "", navigatorLang: "zh-CN" })).toBe("zh-CN");
});

test("formatMessageTimestamp adapts dated timestamps to English and Chinese UI languages", () => {
  const sample = Date.UTC(2026, 11, 13, 20, 32); // 2026-12-13 20:32 UTC
  const nextDay = Date.UTC(2026, 11, 14, 10, 0);

  const en = formatMessageTimestamp(sample, {
    showDate: true,
    now: nextDay,
    htmlLang: "en",
    navigatorLang: "zh-CN",
    timeZone: "UTC",
  });
  expect(en).toBe("Dec 13 20:32");

  const zh = formatMessageTimestamp(sample, {
    showDate: true,
    now: nextDay,
    htmlLang: "zh-CN",
    navigatorLang: "en-US",
    timeZone: "UTC",
  });
  expect(zh).toBe("12月13日 20:32");

  const sameDay = formatMessageTimestamp(sample, {
    showDate: true,
    now: Date.UTC(2026, 11, 13, 21, 0),
    htmlLang: "en",
    timeZone: "UTC",
  });
  expect(sameDay).toBe("20:32");
});
