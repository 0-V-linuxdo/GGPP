import { definePlugin } from "../../shims/types";
import { eventElement } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";

/**
 * Click quoted lines in a sent user message to jump back to (and highlight)
 * the passage they came from. Gemini's own quote button inserts the quote.
 */

const HIGHLIGHT_MS = 1800;
const norm = (s: string) => s.replace(/^[\s>*\-•\d.]+/gm, "").replace(/\s+/g, " ").trim().toLowerCase();

export default definePlugin({
  id: "betterQuotes",
  name: "BetterQuotes",
  description: "Click quoted lines in your message to jump back to the passage they came from.",
  tags: ["Messages", "Composer"],
  icon: I.quote,
  enabledByDefault: true,
  updated: "2026-10-14",
  dependencies: ["gemini"],
  settings: {
    jumpToPassage: { type: "boolean", label: "Jump to passage", description: "Click a quoted line in your message to jump to where it came from.", default: true },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const supportsHighlights = typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined";

    ctx.css(`
      ::highlight(ggpp-quote) { background-color: color-mix(in srgb, #f59e0b 45%, transparent); }
      .ggpp-quote-box { outline: 2px solid #f59e0b; outline-offset: 3px; border-radius: 6px; }
      @media (prefers-reduced-motion: reduce) { .ggpp-quote-box { outline: none; background: rgb(127 127 127 / 14%); } }
      ${ctx.settings.jumpToPassage ? ':is(user-query, [data-test-id="user-query"]) :is(.ggpp-uq, [data-ggpp-uq="1"], .ggpp-quote-line, [data-ggpp-quote-line="1"], [data-testid="user-submitted-quote"]) { cursor: pointer; }' : ""}
    `);

    // ---------- jump to passage ----------
    if (!ctx.settings.jumpToPassage) return;

    // Mark lines in your messages that start with ">" (when UserQuotes is off they keep the marker).
    ctx.cleanup(
      gemini.watch(
        `${gemini.SEL.userQuery} :is(${gemini.SEL.userLine}, [data-testid="user-prompt-content"] > p, [data-testid="user-prompt-content"] > div, [data-testid="user-prompt-content"]:not(:has(> p, > div)))`,
        (line) => {
        if (/^\s*>/.test(line.textContent ?? "")) {
          line.classList.add("ggpp-quote-line");
          line.setAttribute("data-ggpp-quote-line", "1");
        }
        return () => {
          line.classList.remove("ggpp-quote-line");
          line.removeAttribute("data-ggpp-quote-line");
        };
      }),
    );

    function highlight(target: HTMLElement, needle: string) {
      const scroller = gemini.scroller();
      const ranges: Range[] = [];
      if (supportsHighlights) {
        const key = norm(needle).slice(0, 48);
        const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const text = n.textContent ?? "";
          if (text.trim().length < 3) continue;
          const t = norm(text);
          if (t && (key.includes(t.slice(0, 24)) || t.includes(key.slice(0, 24)))) {
            const r = document.createRange();
            r.selectNodeContents(n);
            ranges.push(r);
          }
        }
      }
      const anchor = (ranges[0]?.startContainer.parentElement ?? target) as HTMLElement;
      anchor.scrollIntoView({ block: "center" });
      // Then keep it clear of the message box that floats over the bottom of the chat.
      if (scroller) {
        const sr = scroller.getBoundingClientRect();
        const composerTop = gemini.composer()?.getBoundingClientRect().top ?? sr.bottom;
        const mid = (sr.top + Math.min(sr.bottom, composerTop)) / 2;
        const ar = anchor.getBoundingClientRect();
        const delta = ar.top + ar.height / 2 - mid;
        if (Math.abs(delta) > 24) scroller.scrollBy({ top: delta });
      }
      if (ranges.length) {
        const hl = new Highlight(...ranges);
        CSS.highlights.set("ggpp-quote", hl);
        setTimeout(() => CSS.highlights.get("ggpp-quote") === hl && CSS.highlights.delete("ggpp-quote"), HIGHLIGHT_MS);
      } else {
        anchor.classList.add("ggpp-quote-box");
        setTimeout(() => anchor.classList.remove("ggpp-quote-box"), HIGHLIGHT_MS);
      }
    }

    function jump(fromUser: HTMLElement, needle: string) {
      const key = norm(needle).slice(0, 48);
      if (key.length < 6) return false;
      const msgs = gemini.messages();
      const upto = msgs.findIndex((m) => m.el === fromUser);
      let best: { el: HTMLElement; score: number } | null = null;
      for (const m of msgs.slice(0, upto < 0 ? msgs.length : upto)) {
        if (m.role !== "model") continue;
        const text = norm(m.text);
        let score = 0;
        for (let len = key.length; len >= 6; len = Math.floor(len * 0.75)) {
          if (text.includes(key.slice(0, len))) {
            score = len;
            break;
          }
        }
        if (score && (!best || score >= best.score)) best = { el: m.el, score };
      }
      if (!best) return false;
      highlight(best.el, needle);
      return true;
    }

    document.addEventListener(
      "click",
      (e) => {
        if (e.button !== 0 || getSelection()?.toString()) return;
        const line = eventElement(e.target)?.closest?.<HTMLElement>(
          ':is(user-query, [data-test-id="user-query"]) :is(.ggpp-uq, [data-ggpp-uq="1"], .ggpp-quote-line, [data-ggpp-quote-line="1"], blockquote, [data-testid="user-submitted-quote"])',
        );
        const user = line?.closest<HTMLElement>(gemini.SEL.userQuery);
        if (!line || !user) return;
        if (jump(user, line.textContent ?? "")) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      { capture: true, signal: ctx.signal },
    );
    ctx.cleanup(() => supportsHighlights && CSS.highlights.delete("ggpp-quote"));
  },
});
