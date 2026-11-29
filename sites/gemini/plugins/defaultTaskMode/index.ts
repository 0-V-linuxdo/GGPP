import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";
import { findTaskToggle, isTaskToggleSelected } from "./findTaskToggle";

/** On the new-chat / zero-state screen, click Gemini's Task pill. Never touches Neon. */

function searchRoot(gemini: GeminiApi): ParentNode {
  const composer = gemini.composer();
  if (composer) {
    const host = composer.closest("chat-window, modular-zero-state, prompt-flow-bar, main, [role='main']");
    if (host) return host;
    return composer.parentElement?.parentElement ?? composer.parentElement ?? composer;
  }
  return gemini.q("modular-zero-state") ?? document;
}

export default definePlugin({
  id: "defaultTaskMode",
  name: "DefaultTaskMode",
  description: "On a new chat, switch the Chat/Task control to Task. Existing threads are left alone.",
  tags: ["Composer"],
  icon: I.puzzle,
  enabledByDefault: true,
  updated: "2026-11-29",
  dependencies: ["gemini"],
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    let doneFor = "";
    let clicks = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scan = () => {
      const route = gemini.route();
      if (!route.isHome || route.conversationId) return;
      if (doneFor === route.href) return;
      const task = findTaskToggle(searchRoot(gemini));
      if (!task) return;
      if (isTaskToggleSelected(task)) {
        doneFor = route.href;
        return;
      }
      if (clicks >= 3) return;
      clicks += 1;
      task.click();
    };
    const mo = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(scan, 80);
    });
    try {
      mo.observe(document.documentElement, { childList: true, subtree: true });
    } catch {}
    scan();
    ctx.cleanup(gemini.watch("input-container, modular-zero-state", () => void setTimeout(scan, 150)));
    ctx.on("gemini:route", ({ route, prev }: { route: { isHome: boolean; href: string }; prev?: { href: string } }) => {
      if (!route.isHome) {
        doneFor = "";
        clicks = 0;
        return;
      }
      if (prev && prev.href !== route.href) clicks = 0;
      setTimeout(scan, 200);
    });
    ctx.cleanup(() => {
      mo.disconnect();
      clearTimeout(timer);
    });
  },
});
