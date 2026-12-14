import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(resolve(HERE, "index.ts"), "utf8");

test("RecentTopics empty/New chat preview uses the official Gemini gstatic sparkle icon instead of a clipped Unicode star", () => {
  expect(src).toContain("https://www.gstatic.com/lamda/images/gemini_sparkle_4g_512_lt_f94943af3be039176192d.png");
  expect(src).not.toContain('"✦"');
  expect(src).not.toContain("background-clip: text");
});
