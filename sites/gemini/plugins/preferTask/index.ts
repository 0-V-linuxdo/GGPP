import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";
import { preferTaskShouldClick } from "../gemini/taskLayout";

/** Select Task mode on the new-chat/home screen. */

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
      gemini.q(gemini.SEL.sparkTaskButton) ??
      gemini.qa(`${gemini.SEL.sparkToggle} button`).find((el) => TASK_LABEL.test(`${el.innerText} ${el.getAttribute("aria-label") ?? ""}`)) ??
      null;
    const tryEnable = () => {
      const r = gemini.route();
      const taskAlreadySelected = !!gemini.q(`${gemini.SEL.sparkTask}.gem-segmented-button-selected`);
      const btn = taskButton();
      if (r.isHome && taskAlreadySelected) doneFor = r.href;
      if (
        !preferTaskShouldClick({
          isHome: r.isHome && !r.conversationId,
          href: r.href,
          doneForHref: doneFor,
          tempChatOn: !!gemini.q(TEMP_ON),
          taskAlreadySelected,
          hasTaskButton: !!btn,
        })
      ) {
        return;
      }
      if (!btn) return;
      doneFor = r.href;
      btn.click();
    };
    ctx.cleanup(gemini.watch(gemini.SEL.sparkToggle, () => void setTimeout(tryEnable, 150)));
    ctx.on("gemini:route", ({ route }) => {
      if (!route.isHome) doneFor = "";
      setTimeout(tryEnable, 300);
    });
  },
});
