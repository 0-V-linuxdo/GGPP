import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";
import { preferTaskShouldClick } from "../gemini/taskLayout";
import { findTaskToggle, isTaskToggleSelected } from "./findTaskToggle";

/** Select Task mode on the new-chat/home screen. */

const TASK_LABEL = /task|assign a task|^assign$/i;
const TEMP_ON = [
  "temp-chat-button button[aria-pressed='true']",
  "gem-icon-button.temp-chat-button[aria-pressed='true'] button",
  "gem-icon-button.temp-chat-button button[aria-pressed='true']",
  "[data-test-id='temp-chat-button'][aria-pressed='true']",
  "[data-testid='temp-chat-button'][aria-pressed='true']",
  "[data-test-id='temporary-chat-button'][aria-pressed='true']",
  "[data-testid='temporary-chat-button'][aria-pressed='true']",
  "[data-test-id*='temp-chat' i][aria-pressed='true']",
  "[data-testid*='temp-chat' i][aria-pressed='true']",
  "[data-test-id*='temporary-chat' i][aria-pressed='true']",
  "[data-testid*='temporary-chat' i][aria-pressed='true']",
].join(", ");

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
    const searchRoot = (): ParentNode => {
      const composer = gemini.composer();
      if (composer) {
        const host = composer.closest("chat-window, modular-zero-state, prompt-flow-bar, [data-chat-island-root], [data-chat-container], main, [role='main']");
        if (host) return host;
        return composer.parentElement?.parentElement ?? composer.parentElement ?? composer;
      }
      return gemini.q("modular-zero-state") ?? document;
    };
    const sparkButton = () =>
      gemini.q(gemini.SEL.sparkTaskButton) ??
      gemini.qa(`${gemini.SEL.sparkToggle} button`).find((el) => TASK_LABEL.test(`${el.innerText} ${el.getAttribute("aria-label") ?? ""}`)) ??
      null;
    const tryEnable = () => {
      const r = gemini.route();
      const spark = sparkButton();
      // Spark toggle is the official Task control. The pill finder covers a Chat/Task pair that is not that control, and it skips the Neon model picker.
      const fallback = spark ? null : findTaskToggle(searchRoot());
      const btn = spark ?? fallback;
      const taskAlreadySelected = spark
        ? !!gemini.q(`${gemini.SEL.sparkTask}.gem-segmented-button-selected`)
        : !!fallback && isTaskToggleSelected(fallback);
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
    ctx.cleanup(gemini.watch("input-container, modular-zero-state, [data-chat-composer-dock]", () => void setTimeout(tryEnable, 150)));
    ctx.on("gemini:route", ({ route }) => {
      if (!route.isHome) doneFor = "";
      setTimeout(tryEnable, 300);
    });
  },
});
