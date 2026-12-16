import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SEL } from "./index";
import { isSettingsMenuPanel, isSettingsSectionHeader, matchBuiltInSettingsItem } from "../settingsMenuCleaner/rules";

const here = dirname(fileURLToPath(import.meta.url));
const readPlugin = (rel: string) => readFileSync(resolve(here, "..", rel), "utf8");

describe("Island UI & zh-TW parity (v0.2.173)", () => {
  test("SEL.sendButton includes zh-TW 傳送 and 提交 labels", () => {
    expect(SEL.sendButton).toContain("aria-label*='傳送'");
    expect(SEL.sendButton).toContain("aria-label*='提交'");
  });

  test("chatBar, hideAnswerNow, preferTask, settings, betterMentions, and usageDisplay cover zh-TW strings", () => {
    expect(readPlugin("chatBar/placeComposerChatBar.ts")).toContain("傳送");
    const hideAns = readPlugin("hideAnswerNow/index.ts");
    expect(hideAns).toContain("立即回覆");
    expect(hideAns).toContain("馬上回覆");
    expect(hideAns).toContain("跳過思考");
    expect(readPlugin("preferTask/findTaskToggle.ts")).toContain("任務");
    expect(readPlugin("settings/placeSidenavSettingsEntry.ts")).toContain("設定與說明");
    expect(readPlugin("betterMentions/dom.ts")).toContain("回報法律問題");
    const usageSrc = readPlugin("usageDisplay/index.ts");
    expect(usageSrc).toContain("目前用量");
    expect(usageSrc).toContain("每週");
  });

  test("settingsMenuCleaner recognizes zh-TW Settings popup and hides zh-TW items", () => {
    const labels = [
      "用量限制",
      "個人智慧",
      "鍵盤快速鍵",
      "傳送意見回饋",
      "資料與隱私權",
      "偏好設定",
      "任務設定",
    ];
    expect(isSettingsMenuPanel({ textContent: labels.join(" ") })).toBe(true);
    expect(matchBuiltInSettingsItem("用量限制")?.key).toBe("hideUsageLimits");
    expect(matchBuiltInSettingsItem("個人智慧")?.key).toBe("hidePersonalIntelligence");
    expect(matchBuiltInSettingsItem("鍵盤快速鍵")?.key).toBe("hideKeyboardShortcuts");
    expect(matchBuiltInSettingsItem("傳送意見回饋")?.key).toBe("hideSendFeedback");
    expect(matchBuiltInSettingsItem("任務設定")?.key).toBe("hideTaskSettings");
    expect(isSettingsSectionHeader({ textContent: "資料與隱私權" })).toBe(true);
    expect(isSettingsSectionHeader({ textContent: "偏好設定" })).toBe(true);
  });

  test("subagentPill, thinkingPanel, and compactRightSidebar include Island UI selectors", () => {
    expect(readPlugin("subagentPill/index.ts")).toContain("[data-chat-composer-dock] form");
    expect(readPlugin("thinkingPanel/index.ts")).toContain('[data-testid="chat-turn-thinking"]');
    const crs = readPlugin("compactRightSidebar/index.ts");
    expect(crs).toContain("data-testid*='side-panel' i");
    expect(crs).toContain("data-testid*='workspace' i");
  });
});
