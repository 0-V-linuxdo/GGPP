import { definePlugin } from "../../shims/types";
import { nextFrame } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";

export function buildWiderChatCss(opts: { width?: unknown; fullUserBubble?: unknown }): string {
  const num = Number(opts.width);
  const rem = Number.isFinite(num) ? Math.min(200, Math.max(40, num)) : 64;
  const w = `${rem}rem`;
  return `
      .ggpp-wide, [data-ggpp-wide="1"] { max-width: ${w} !important; }
      /* Gemini also caps each block inside a reply (paragraphs, lists, code) and centers it. */
      model-response message-content .markdown > *,
      model-response message-content .markdown :is(p, ul, ol, h1, h2, h3, h4, h5, h6, blockquote, table, pre, code-block, hr, response-element, .table-block-component),
      :is([data-test-id="model-response"], [data-testid="model-response"]) [data-model-response-turn-id] > *,
      :is([data-test-id="model-response"], [data-testid="model-response"]) [data-model-response-turn-id] :is(p, ul, ol, h1, h2, h3, h4, h5, h6, blockquote, table, pre, [data-testid="code-block"], hr, .table-block-component) {
        max-width: 100% !important;
      }
      ${
        opts.fullUserBubble !== false
          ? ":is(user-query, [data-test-id='user-query'], [data-testid='user-query']) :is(.user-query-container, .query-content, .user-query-bubble-with-background, [data-testid='user-prompt-bubble'], div:has(> [data-testid='user-prompt-bubble'])) { max-width: 100% !important; }"
          : ""
      }
    `;
}

export default definePlugin({
  id: "widerChat",
  name: "WiderChat",
  description: "Let the conversation column and message box use more of a wide screen.",
  tags: ["Appearance"],
  icon: I.width,
  dependencies: ["gemini"],
  liveSettings: true,
  updated: "2026-12-21",
  settings: {
    width: { type: "number", label: "Maximum width", description: "Maximum chat width in rem.", default: 64, min: 40, max: 200, unit: "rem" },
    fullUserBubble: { type: "boolean", label: "Wide user bubbles", description: "Let your own messages use the full column width.", default: true },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const style = ctx.css(buildWiderChatCss(ctx.settings));
    ctx.on("settings:widerChat", () => {
      style.textContent = buildWiderChatCss(ctx.settings);
    });
    // Gemini caps the column on different wrappers across layouts, so find the ones that actually limit width.
    const marked = new Set<HTMLElement>();
    const widen = (from: Element | null, stop: string) => {
      for (
        let el = from as HTMLElement | null;
        el && el !== document.body && el !== document.documentElement && !el.matches(stop);
        el = el.parentElement
      ) {
        if (marked.has(el)) continue;
        const max = getComputedStyle(el).maxWidth;
        if (max !== "none" && max !== "100%") {
          el.classList.add("ggpp-wide");
          el.setAttribute("data-ggpp-wide", "1");
          marked.add(el);
        }
      }
    };
    const seenTurns = new WeakSet<HTMLElement>();
    const scan = () => {
      for (const el of [...marked]) {
        if (!el.isConnected) marked.delete(el);
      }
      const turns = gemini.qa(gemini.SEL.conversationTurn);
      for (let i = 0; i < turns.length; i++) {
        const turn = turns[i];
        if (seenTurns.has(turn) && i < turns.length - 2) continue;
        const mc = turn.querySelector(`${gemini.SEL.modelResponse} ${gemini.SEL.messageContent}`);
        const uq = turn.querySelector(gemini.SEL.userQuery);
        widen(mc, gemini.SEL.chatWindow);
        widen(uq, gemini.SEL.chatWindow);
        if (mc && uq) seenTurns.add(turn);
      }
      widen(gemini.q(gemini.SEL.inputArea), gemini.SEL.composer);
    };
    ctx.cleanup(gemini.watch(`${gemini.SEL.conversationTurn}, ${gemini.SEL.inputArea}`, () => void nextFrame(scan)));
    ctx.cleanup(() =>
      marked.forEach((el) => {
        el.classList.remove("ggpp-wide");
        el.removeAttribute("data-ggpp-wide");
      }),
    );
  },
});
