import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assignBalancedTopicTones,
  extractCleanMessagePreview,
  GOOGLE_TOPIC_PALETTE,
  sanitizeTopicPreviewText,
} from "./index";

const HERE = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(resolve(HERE, "index.ts"), "utf8");

test("RecentTopics empty/New chat preview uses the official Gemini gstatic sparkle icon instead of a clipped Unicode star", () => {
  expect(src).toContain("https://www.gstatic.com/lamda/images/gemini_sparkle_4g_512_lt_f94943af3be039176192d.png");
  expect(src).not.toContain('"✦"');
  expect(src).not.toContain("background-clip: text");
});

test("RecentTopics showcases all four Google/Gemini Red-Yellow-Blue-Green colors across every 4-card cycle", () => {
  expect(GOOGLE_TOPIC_PALETTE.map((t) => t.lightAccent)).toEqual(["#4285f4", "#ea4335", "#fbbc04", "#34a853"]);
  // Even if 4 keys would normally hash-collide onto the exact same index, assignBalancedTopicTones guarantees all 4 colors!
  const collidingKeys = ["home", "a", "e", "i"];
  const assigned = assignBalancedTopicTones(collidingKeys).map((t) => t.id);
  expect(assigned[0]).toBe("blue");
  expect(new Set(assigned)).toEqual(new Set(["blue", "red", "yellow", "green"]));
  expect(src).not.toContain(".ggpp-rt-shell::before");
  expect(src).not.toContain(".ggpp-rt-thumb::before");
});

test("RecentTopics replaces misleading static palette dots with real reply status graphics and strips leaked thinking ligatures/timers", () => {
  expect(src).not.toContain(".ggpp-rt-dot");
  expect(src).toContain(".ggpp-rt-status");
  expect(src).toContain('data-status="idle"');
  expect(src).toContain('data-status="live"');
  expect(src).toContain('data-status="flag"');
  expect(src).toContain('data-status="error"');
  expect(src).toContain("chatListStatus:changed");

  expect(
    sanitizeTopicPreviewText(
      "Thinking it through... keyboardarrowdown 3.9s 准备运行脚本以读取文件 分析对话引用的设计交互规范内容 build...",
    ),
  ).toBe("准备运行脚本以读取文件 分析对话引用的设计交互规范内容");

  expect(sanitizeTopicPreviewText("Thinking it through... 10.3s")).toBe("Thinking it through...");
  expect(sanitizeTopicPreviewText("思考过程… expand_more 4.2s 已完成构建并推送到主分支")).toBe(
    "已完成构建并推送到主分支",
  );
  expect(extractCleanMessagePreview(null, "keyboard_arrow_down 2.1s Real markdown reply", "model")).toBe(
    "Real markdown reply",
  );
});
