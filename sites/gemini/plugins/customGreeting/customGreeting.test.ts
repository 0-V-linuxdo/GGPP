import { describe, expect, test } from "bun:test";
import { DEFAULT_GREETING_PHRASES, isLegacyOverwrittenGreetingPhrases } from "./index";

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
