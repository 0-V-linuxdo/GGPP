import { describe, expect, test } from "bun:test";
import { formatMessageTimestamp, formatMessageTimestampRange, resolveTimestampLocale } from "./index";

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


describe("messageTimestamps reply start-end range formatting", () => {
  const now = Date.parse("2026-12-14T20:40:00Z");

  test("formats same-day reply range today as HH:mm - HH:mm", () => {
    const start = Date.parse("2026-12-14T20:32:10Z");
    const end = Date.parse("2026-12-14T20:33:45Z");
    expect(
      formatMessageTimestampRange(start, end, {
        showDate: true,
        now,
        htmlLang: "zh-CN",
        timeZone: "UTC",
      }),
    ).toBe("20:32 - 20:33");
  });

  test("preserves start - end even when reply completes within the same minute", () => {
    const start = Date.parse("2026-12-14T20:32:05Z");
    const end = Date.parse("2026-12-14T20:32:20Z");
    expect(
      formatMessageTimestampRange(start, end, {
        showDate: true,
        now,
        htmlLang: "en",
        timeZone: "UTC",
      }),
    ).toBe("20:32 - 20:32");
  });

  test("formats older same-day reply with single date prefix when showDate is true", () => {
    const start = Date.parse("2026-12-13T20:32:00Z");
    const end = Date.parse("2026-12-13T20:35:00Z");
    expect(
      formatMessageTimestampRange(start, end, {
        showDate: true,
        now,
        htmlLang: "en",
        timeZone: "UTC",
      }),
    ).toBe("Dec 13 20:32 - 20:35");
    expect(
      formatMessageTimestampRange(start, end, {
        showDate: true,
        now,
        htmlLang: "zh-CN",
        timeZone: "UTC",
      }),
    ).toBe("12月13日 20:32 - 20:35");
  });

  test("formats cross-day reply with both dates when showDate is true and time-only when false", () => {
    const start = Date.parse("2026-12-13T23:59:00Z");
    const end = Date.parse("2026-12-14T00:01:00Z");
    expect(
      formatMessageTimestampRange(start, end, {
        showDate: true,
        now,
        htmlLang: "en",
        timeZone: "UTC",
      }),
    ).toBe("Dec 13 23:59 - Dec 14 00:01");
    expect(
      formatMessageTimestampRange(start, end, {
        showDate: true,
        now,
        htmlLang: "zh-CN",
        timeZone: "UTC",
      }),
    ).toBe("12月13日 23:59 - 12月14日 00:01");
    expect(
      formatMessageTimestampRange(start, end, {
        showDate: false,
        now,
        htmlLang: "en",
        timeZone: "UTC",
      }),
    ).toBe("23:59 - 00:01");
  });

  test("shows only start timestamp while in progress (no trailing placeholder) and for historical replies", () => {
    const start = Date.parse("2026-12-14T20:32:00Z");
    expect(
      formatMessageTimestampRange(start, undefined, {
        showDate: true,
        now,
        htmlLang: "en",
        timeZone: "UTC",
        inProgress: true,
      }),
    ).toBe("20:32");
    expect(
      formatMessageTimestampRange(start, undefined, {
        showDate: true,
        now,
        htmlLang: "en",
        timeZone: "UTC",
        inProgress: false,
      }),
    ).toBe("20:32");
  });

  test("clamps end < start to start time", () => {
    const start = Date.parse("2026-12-14T20:32:10Z");
    const end = Date.parse("2026-12-14T20:31:50Z");
    expect(
      formatMessageTimestampRange(start, end, {
        showDate: true,
        now,
        htmlLang: "en",
        timeZone: "UTC",
      }),
    ).toBe("20:32 - 20:32");
  });
});
