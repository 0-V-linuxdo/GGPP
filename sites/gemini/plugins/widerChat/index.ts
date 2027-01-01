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
      /* Gemini also caps each block, thinking header, subagent row, consent card, and action bar inside a reply and centers it. */
      model-response :is(spark-thinking-steps, .spark-thinking-container, model-thoughts, message-actions, .actions-container-v2, .buttons-container-v2, .response-container-footer, model-response-disclaimers, code-block, table-block, gem-banner, tool-call-confirmation, tool-confirmation, mcp-tool-confirmation, extension-confirmation, [data-test-id="generic-action-card"], [data-testid*="consent-card" i], [data-test-id*="consent-card" i], [data-testid*="tool-confirmation" i], [data-test-id*="tool-confirmation" i], .ggpp-fallback-action-bar, .ggpp-timer-fallback-row),
      model-response message-content .markdown > *,
      model-response message-content .markdown :is(p, ul, ol, h1, h2, h3, h4, h5, h6, blockquote, table, pre, code-block, hr, response-element, .table-block-component),
      :is([data-test-id="model-response"], [data-testid="model-response"], [data-testid="latest-turn-exchange"], [data-vega-turn-key], .conversation-container) :is([data-testid="structured-thinking-card"], [data-test-id="structured-thinking-card"], [data-testid="spark-thinking-steps"], [data-test-id="spark-thinking-steps"], [data-testid="chat-turn-thinking"], [data-test-id="chat-turn-thinking"], [data-testid="spark-acknowledgement-row"], [data-test-id="spark-acknowledgement-row"], [data-testid="subagents-status-row"], [data-test-id="subagents-status-row"], [data-testid="chat-response-action-bar"], [data-test-id="chat-response-action-bar"], [data-testid="mcp-tool-consent-card"], [data-test-id="mcp-tool-consent-card"], [data-testid="vega-consent-bubble"], [data-vega-card-slot="consent-card"], [data-testid="tool-consent-tombstone"], [data-test-id="generic-action-card"], [data-testid*="consent-card" i], [data-test-id*="consent-card" i], [data-testid*="tool-confirmation" i], [data-test-id*="tool-confirmation" i], mcp-tool-consent-card, tool-call-confirmation, tool-confirmation, mcp-tool-confirmation, extension-confirmation, .ggpp-fallback-action-bar, .ggpp-timer-fallback-row),
      :is([data-test-id="model-response"], [data-testid="model-response"]) [data-model-response-turn-id] > *,
      :is([data-test-id="model-response"], [data-testid="model-response"]) [data-model-response-turn-id] :is(p, ul, ol, h1, h2, h3, h4, h5, h6, blockquote, table, pre, [data-testid="code-block"], hr, .table-block-component),
      .ggpp-wide > .ggpp-fallback-action-bar,
      [data-ggpp-wide="1"] > .ggpp-fallback-action-bar {
        max-width: 100% !important;
      }
      ${
        opts.fullUserBubble !== false
          ? ":is(user-query, [data-test-id='user-query'], [data-testid='user-query']) :is(.user-query-container, .query-content, .user-query-bubble-with-background, [data-testid='user-prompt-bubble'], [data-test-id='user-prompt-bubble'], [data-ggpp-wide-bubble='1']) { max-width: 100% !important; }"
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
    // Gemini caps the column on different wrappers across layouts, so find the ones that actually limit width.
    const marked = new Set<HTMLElement>();
    const wideBubbles = new Set<HTMLElement>();
    let inspected = new WeakSet<HTMLElement>();
    const emitLayout = () => {
      (ctx.emit as ((ev: string) => void) | undefined)?.("widerChat:layout");
    };
    const clearWideBubbles = () => {
      for (const b of wideBubbles) {
        b.removeAttribute("data-ggpp-wide-bubble");
      }
      wideBubbles.clear();
    };
    const collectCandidates = (from: Element | null, stop: string, out: HTMLElement[]) => {
      for (
        let el = from as HTMLElement | null;
        el && el !== document.body && el !== document.documentElement && !el.matches(stop);
        el = el.parentElement
      ) {
        if (marked.has(el) || inspected.has(el)) continue;
        inspected.add(el);
        out.push(el);
      }
    };
    const SUB_TARGET_SEL = [
      "spark-thinking-steps",
      "model-thoughts",
      "message-actions",
      "model-response-disclaimers",
      "[data-testid='structured-thinking-card']",
      "[data-test-id='structured-thinking-card']",
      "[data-testid='spark-thinking-steps']",
      "[data-test-id='spark-thinking-steps']",
      "[data-testid='chat-turn-thinking']",
      "[data-test-id='chat-turn-thinking']",
      "[data-testid='spark-acknowledgement-row']",
      "[data-test-id='spark-acknowledgement-row']",
      "[data-testid='subagents-status-row']",
      "[data-test-id='subagents-status-row']",
      "[data-testid='chat-response-action-bar']",
      "[data-test-id='chat-response-action-bar']",
      "[data-testid='mcp-tool-consent-card']",
      "[data-test-id='mcp-tool-consent-card']",
      "[data-testid='vega-consent-bubble']",
      "[data-vega-card-slot='consent-card']",
      "[data-testid='tool-consent-tombstone']",
      "[data-test-id='generic-action-card']",
      "[data-testid*='consent-card' i]",
      "[data-test-id*='consent-card' i]",
      "[data-testid*='tool-confirmation' i]",
      "[data-test-id*='tool-confirmation' i]",
      "gem-banner",
      "mcp-tool-consent-card",
      "tool-call-confirmation",
      "tool-confirmation",
      "mcp-tool-confirmation",
      "extension-confirmation",
      ".ggpp-fallback-action-bar",
      ".ggpp-timer-fallback-row",
    ].join(", ");
    const scan = () => {
      for (const el of [...marked]) {
        if (!el.isConnected) marked.delete(el);
      }
      for (const b of [...wideBubbles]) {
        if (!b.isConnected) wideBubbles.delete(b);
      }
      const candidates: HTMLElement[] = [];
      const bubbleWrappers: HTMLElement[] = [];
      const turns = gemini.qa(gemini.SEL.conversationTurn);
      for (let i = 0; i < turns.length; i++) {
        const turn = turns[i];
        const mr = turn.querySelector(gemini.SEL.modelResponse);
        const mc = turn.querySelector(`${gemini.SEL.modelResponse} ${gemini.SEL.messageContent}`);
        const uq = turn.querySelector(gemini.SEL.userQuery);
        collectCandidates(mc ?? mr, gemini.SEL.chatWindow, candidates);
        collectCandidates(uq, gemini.SEL.chatWindow, candidates);
        for (const sub of turn.querySelectorAll(SUB_TARGET_SEL)) {
          collectCandidates(sub, gemini.SEL.chatWindow, candidates);
        }
        if (ctx.settings.fullUserBubble !== false && uq) {
          for (const bubble of uq.querySelectorAll<HTMLElement>(
            "[data-testid='user-prompt-bubble'], [data-test-id='user-prompt-bubble'], .user-query-bubble-with-background",
          )) {
            const p = bubble.parentElement;
            if (p && p !== uq && !wideBubbles.has(p)) bubbleWrappers.push(p);
          }
        }
      }
      if (turns.length === 0) {
        for (const mr of gemini.qa(gemini.SEL.modelResponse)) {
          collectCandidates(mr.querySelector(gemini.SEL.messageContent) ?? mr, gemini.SEL.chatWindow, candidates);
          for (const sub of mr.querySelectorAll(SUB_TARGET_SEL)) {
            collectCandidates(sub, gemini.SEL.chatWindow, candidates);
          }
        }
        for (const uq of gemini.qa(gemini.SEL.userQuery)) {
          collectCandidates(uq, gemini.SEL.chatWindow, candidates);
          if (ctx.settings.fullUserBubble !== false) {
            for (const bubble of uq.querySelectorAll<HTMLElement>(
              "[data-testid='user-prompt-bubble'], [data-test-id='user-prompt-bubble'], .user-query-bubble-with-background",
            )) {
              const p = bubble.parentElement;
              if (p && p !== uq && !wideBubbles.has(p)) bubbleWrappers.push(p);
            }
          }
        }
      }
      collectCandidates(gemini.q(gemini.SEL.inputArea), gemini.SEL.composer, candidates);

      // Phase 1: Batch all computed-style reads before any DOM class/attribute writes.
      const toWiden: HTMLElement[] = [];
      for (let i = 0; i < candidates.length; i++) {
        const el = candidates[i];
        const max = getComputedStyle(el).maxWidth;
        if (max !== "none" && max !== "100%" && max !== "0px") {
          toWiden.push(el);
        }
      }

      // Phase 2: Apply DOM writes in a single batch.
      let mutated = false;
      for (let i = 0; i < toWiden.length; i++) {
        const el = toWiden[i];
        el.classList.add("ggpp-wide");
        el.setAttribute("data-ggpp-wide", "1");
        marked.add(el);
        mutated = true;
      }
      for (let i = 0; i < bubbleWrappers.length; i++) {
        const p = bubbleWrappers[i];
        p.setAttribute("data-ggpp-wide-bubble", "1");
        wideBubbles.add(p);
        mutated = true;
      }
      if (mutated) emitLayout();
    };
    ctx.on("settings:widerChat", () => {
      style.textContent = buildWiderChatCss(ctx.settings);
      inspected = new WeakSet<HTMLElement>();
      if (ctx.settings.fullUserBubble === false) clearWideBubbles();
      scan();
      emitLayout();
    });
    ctx.on("gemini:route", () => {
      inspected = new WeakSet<HTMLElement>();
      void nextFrame(scan);
    });
    ctx.cleanup(
      gemini.watch(
        `${gemini.SEL.conversationTurn}, ${gemini.SEL.modelResponse}, ${gemini.SEL.userQuery}, ${gemini.SEL.inputArea}, ${SUB_TARGET_SEL}`,
        () => void nextFrame(scan),
      ),
    );
    ctx.cleanup(() => {
      marked.forEach((el) => {
        el.classList.remove("ggpp-wide");
        el.removeAttribute("data-ggpp-wide");
      });
      marked.clear();
      clearWideBubbles();
      emitLayout();
    });
  },
});
