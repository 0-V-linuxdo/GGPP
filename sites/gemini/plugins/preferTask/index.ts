import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";

/** Select Task mode on the new-chat/home screen. */

const TASK_SELECTED = "chat-spark-toggle gem-segmented-button[data-value='40'].gem-segmented-button-selected";
const TASK_BUTTON = "chat-spark-toggle gem-segmented-button[data-value='40'] button";
const TASK_LABEL = /task|assign a task|^assign$/i;
const TEMP_ON =
  "temp-chat-button button[aria-pressed='true'], gem-icon-button.temp-chat-button[aria-pressed='true'] button, gem-icon-button.temp-chat-button button[aria-pressed='true']";

export default definePlugin({
  id: "preferTask",
  name: "PreferTask",
  description: "Select Task mode automatically whenever you start a new chat.",
  tags: ["Composer"],
  icon: I.sparkles,
  enabledByDefault: true,
  updated: "2026-11-30",
  dependencies: ["gemini"],
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    let doneFor = "";
    const taskButton = () =>
      gemini.q(TASK_BUTTON) ??
      gemini.qa("chat-spark-toggle button").find((el) => TASK_LABEL.test(`${el.innerText} ${el.getAttribute("aria-label") ?? ""}`)) ??
      null;
    const tryEnable = () => {
      const r = gemini.route();
      if (!r.isHome || doneFor === r.href) return;
      if (gemini.q(TEMP_ON)) return;
      if (gemini.q(TASK_SELECTED)) {
        doneFor = r.href;
        return;
      }
      const btn = taskButton();
      if (!btn) return;
      doneFor = r.href;
      btn.click();
    };
    ctx.cleanup(gemini.watch("chat-spark-toggle", () => void setTimeout(tryEnable, 150)));
    ctx.on("gemini:route", ({ route }) => {
      if (!route.isHome) doneFor = "";
      setTimeout(tryEnable, 300);
    });
  },
});
