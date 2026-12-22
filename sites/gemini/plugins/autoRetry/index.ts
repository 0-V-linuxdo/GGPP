import { definePlugin } from "../../shims/types";
import { isVisible } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import {
  composerHasQuoteBanner,
  composerHasStagedAttachments,
  readableText,
  type GeminiApi,
  type ResponseEvent,
} from "../gemini";
import { normalizeConversationId, sameConversationId } from "../gemini/generationState";
import type { UiApi } from "../ui";

/** Retry a reply that ended in an error, using Gemini's own retry control. */

export const RETRY = [
  "[data-test-id='regenerate-button'] button",
  "button[data-test-id='regenerate-button']",
  "[data-test-id='response-regenerate-button'] button",
  "button[data-test-id='response-regenerate-button']",
  "[data-test-id='retry-button'] button",
  "button[data-test-id='retry-button']",
  "[data-testid='regenerate-button'] button",
  "button[data-testid='regenerate-button']",
  "[data-testid='response-regenerate-button'] button",
  "button[data-testid='response-regenerate-button']",
  "[data-testid='retry-button'] button",
  "button[data-testid='retry-button']",
  "[data-testid*='regenerate' i] button",
  "button[data-testid*='regenerate' i]",
  "[data-test-id*='regenerate' i] button",
  "button[data-test-id*='regenerate' i]",
  "button[aria-label='Redo']",
  "button[aria-label*='Regenerate' i]",
  "button[aria-label*='Retry' i]",
  "button[aria-label*='Try again' i]",
  "button[aria-label*='重试']",
  "button[aria-label*='重新生成']",
  "button[aria-label*='重試']",
  "button[aria-label*='再試一次']",
  "button[aria-label*='重做']",
].join(", ");
const MENU_ITEM = "gem-menu-item, [role='menuitem']";
export const MENU_RETRY_RE = /try again|retry|redo|regenerate|重试|重試|再试一次|再試一次|重新生成|重做/i;

export default definePlugin({
  id: "autoRetry",
  name: "AutoRetry",
  description: "Automatically retry a reply that failed with an error.",
  tags: ["Messages"],
  icon: I.retry,
  updated: "2026-10-14",
  liveSettings: true,
  dependencies: ["gemini", "ui"],
  settings: {
    maxRetries: { type: "number", label: "Maximum retries", description: "Maximum consecutive retries per conversation.", default: 3, min: 1, max: 10 },
    delay: { type: "number", label: "Delay", description: "Seconds to wait before retrying.", default: 2, min: 0, max: 30, unit: "s" },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const ui = ctx.use<UiApi>("ui");
    const counts = new Map<string, number>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    ctx.cleanup(() => clearTimeout(timer));

    ctx.on("gemini:response-end", (e: ResponseEvent) => {
      const curConvId = gemini.route().conversationId;
      const sameActiveChat = sameConversationId(curConvId, e.conversationId) || curConvId === e.conversationId || e.conversationId === null;
      if (sameActiveChat && gemini.isGenerating()) return;
      const key = normalizeConversationId(e.conversationId) ?? e.conversationId ?? "new";
      if (!e.error) {
        counts.delete(key);
        return;
      }
      if (e.interrupted) return;
      const n = (counts.get(key) ?? 0) + 1;
      if (n > ctx.settings.maxRetries) {
        counts.delete(key);
        ui.toast({ title: "Max retries reached.", icon: I.x });
        return;
      }
      counts.set(key, n);
      ui.toast({ title: `Retrying… (${n}/${ctx.settings.maxRetries})`, icon: I.retry, duration: ctx.settings.delay * 1000 + 1500 });
      clearTimeout(timer);
      timer = setTimeout(() => {
        const curConvId = gemini.route().conversationId;
        const sameChat =
          sameConversationId(curConvId, e.conversationId) ||
          curConvId === e.conversationId ||
          (e.conversationId === null && !!curConvId && gemini.qa(gemini.SEL.modelResponse).length <= 2);
        const silentProbe =
          typeof document !== "undefined" &&
          (Boolean(document.documentElement?.hasAttribute?.("data-ggpp-silent-composer")) ||
            document.documentElement?.getAttribute?.("data-ggpp-rewriting") === "1");
        const comp = gemini.composer?.() ?? null;
        const hasUserDraft =
          !silentProbe &&
          (!!gemini.editorText().replace(/\u200b/g, "").trim() ||
            composerHasStagedAttachments(comp) ||
            composerHasQuoteBanner(comp));
        if (gemini.isGenerating() || !sameChat || hasUserDraft) return;
        const last = gemini.qa(gemini.SEL.modelResponse).pop();
        const turn = last?.closest<HTMLElement>(gemini.SEL.conversationTurn);
        // Never fall back to document-wide `qa(RETRY).pop()`, which clicks an earlier turn's Redo button and wipes later history.
        const btn =
          [...(last?.querySelectorAll<HTMLElement>(RETRY) ?? []), ...(turn?.querySelectorAll<HTMLElement>(RETRY) ?? [])].find(
            (b) => isVisible(b) && !b.hasAttribute("disabled") && b.getAttribute("aria-disabled") !== "true",
          ) ?? null;
        if (!btn) {
          ui.toast({ title: "Couldn't find Gemini's retry button." });
          return;
        }
        const before = new Set(document.querySelectorAll(MENU_ITEM));
        btn.click();
        // Redo may open a small menu of variants; pick the plain retry.
        setTimeout(() => {
          const opened = [...document.querySelectorAll<HTMLElement>(MENU_ITEM)].filter((el) => !before.has(el) && isVisible(el));
          if (!opened.length) return;
          const choice =
            opened.find((el) => MENU_RETRY_RE.test(readableText(el))) ??
            opened.find((el) => !el.querySelector("input, textarea") && el.getAttribute("aria-disabled") !== "true");
          choice?.click();
        }, 350);
      }, ctx.settings.delay * 1000);
    });
  },
});
