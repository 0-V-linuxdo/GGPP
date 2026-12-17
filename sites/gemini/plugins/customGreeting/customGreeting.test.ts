import { describe, expect, test } from "bun:test";
import { DEFAULT_GREETING_PHRASES, isLegacyOverwrittenGreetingPhrases, isUsableNativeGreeting } from "./index";

describe("CustomGreeting default phrases", () => {
  test("restores the original 3 single-line default greetings", () => {
    expect([...DEFAULT_GREETING_PHRASES]).toEqual([
      "Ask not what your country can do for you — ask what you can do for your country.",
      "It always seems impossible until it is done.",
      "The best way to predict the future is to create it.",
    ]);
    for (const phrase of DEFAULT_GREETING_PHRASES) {
      expect(phrase.includes("\n")).toBe(false);
    }
  });

  test("detects only the exact legacy overwritten default list for migration", () => {
    expect(
      isLegacyOverwrittenGreetingPhrases([
        "Stay hungry, stay foolish.",
        "The best way to predict the future is to invent it.",
        "Simplicity is the ultimate sophistication.",
      ]),
    ).toBe(true);
    expect(isLegacyOverwrittenGreetingPhrases(DEFAULT_GREETING_PHRASES)).toBe(false);
    expect(isLegacyOverwrittenGreetingPhrases(["Stay hungry, stay foolish."])).toBe(false);
    expect(isLegacyOverwrittenGreetingPhrases(["Custom phrase 1", "Custom phrase 2", "Custom phrase 3"])).toBe(false);
  });
});

describe("isUsableNativeGreeting", () => {
  const makeEl = (opts: {
    text?: string;
    classes?: string[];
    ariaHidden?: string | null;
    inExcluded?: boolean;
    rect?: { width: number; height: number };
  }) => {
    const cls = new Set(opts.classes ?? []);
    return {
      textContent: opts.text ?? "",
      classList: { contains: (c: string) => cls.has(c) },
      getAttribute: (k: string) => (k === "aria-hidden" ? (opts.ariaHidden ?? null) : null),
      closest: () => (opts.inExcluded ? {} : null),
      getBoundingClientRect: () => opts.rect ?? { width: 420, height: 40 },
    } as unknown as Element;
  };

  test("rejects sr-only and Conversation with Gemini headings so Island UI New Chat greeting works", () => {
    expect(isUsableNativeGreeting(makeEl({ text: "Conversation with Gemini", classes: ["sr-only"] }))).toBe(false);
    expect(isUsableNativeGreeting(makeEl({ text: "Conversation with Gemini" }))).toBe(false);
    expect(isUsableNativeGreeting(makeEl({ text: "和 Gemini 的对话" }))).toBe(false);
    expect(isUsableNativeGreeting(makeEl({ text: "Hidden", rect: { width: 1, height: 1 } }))).toBe(false);
    expect(isUsableNativeGreeting(makeEl({ text: "Sidebar title", inExcluded: true }))).toBe(false);
    expect(isUsableNativeGreeting(makeEl({ text: "Already replaced", classes: ["ggpp-greeting"] }))).toBe(false);
  });

  test("accepts visible native Task/Chat home headings", () => {
    expect(isUsableNativeGreeting(makeEl({ text: "Let's cross something off your list" }))).toBe(true);
    expect(isUsableNativeGreeting(makeEl({ text: "Hello, User", classes: ["greeting-headline"] }))).toBe(true);
  });
});
