import { definePlugin } from "../../shims/types";
import { eventElement } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";

/**
 * Click quoted lines in a sent user message to jump back to (and highlight)
 * the passage they came from. Gemini's own quote button inserts the quote.
 */

const HIGHLIGHT_MS = 1800;
export const normQuoteText = (s: string) =>
  s
    .replace(/^[↳↪\s>*\-•\d.]+/gm, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
const norm = normQuoteText;

const QUOTE_CHROME_SKIP_SEL = [
  "[aria-hidden='true']",
  "mat-icon",
  "gem-icon",
  "svg",
  "button",
  "[role='button']",
  ".lumi-symbols",
  ".google-symbols",
  ".material-icons",
  ".material-symbols-outlined",
  ".material-symbols-rounded",
  "[fonticon]",
  "[data-mat-icon-name]",
].join(", ");

/**
 * Extract clean quoted passage text from a sent quote line or Neon Island
 * `[data-testid="user-submitted-quote"]` chip without prepending decorative
 * Material/Luminous symbol ligatures (such as `<span aria-hidden="true">reply</span>`).
 */
export function extractQuotePassageText(line: Element | null | undefined): string {
  if (!line) return "";
  if (typeof (line as Node).cloneNode === "function") {
    const clone = (line as HTMLElement).cloneNode(true) as HTMLElement;
    clone.querySelectorAll?.(QUOTE_CHROME_SKIP_SEL).forEach((n) => n.remove?.());
    const cleaned = (clone.textContent ?? "").replace(/\s+/g, " ").trim();
    if (cleaned) return cleaned;
  }
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      const t = node.nodeValue ?? "";
      if (t) parts.push(t);
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (el.getAttribute?.("aria-hidden") === "true") return;
    if (el.matches?.(QUOTE_CHROME_SKIP_SEL)) return;
    for (const ch of Array.from(el.childNodes ?? [])) walk(ch);
  };
  walk(line);
  const walked = parts.join(" ").replace(/\s+/g, " ").trim();
  if (walked) return walked;
  return (line.textContent ?? "").replace(/^(?:reply|subdirectory_arrow_right|format_quote)\s*/i, "").trim();
}

export function findBestQuotedPassageMatch<T extends { role: "user" | "model"; text: string }>(
  priorMessages: readonly T[],
  needle: string,
): T | null {
  const key = norm(needle).slice(0, 48);
  if (key.length < 2) return null;
  const minPrefix = Math.min(6, key.length);
  let best: { msg: T; score: number } | null = null;
  for (const m of priorMessages) {
    if (m.role !== "model") continue;
    const text = norm(m.text);
    if (!text) continue;
    let score = 0;
    if (key.length < 6) {
      if (text.includes(key)) score = key.length;
    } else {
      for (let len = key.length; len >= minPrefix; len = Math.floor(len * 0.75)) {
        if (text.includes(key.slice(0, len))) {
          score = len;
          break;
        }
        if (len === minPrefix) break;
      }
    }
    if (score && (!best || score >= best.score)) best = { msg: m, score };
  }
  return best?.msg ?? null;
}

export default definePlugin({
  id: "betterQuotes",
  name: "BetterQuotes",
  description: "Click quoted lines in your message to jump back to the passage they came from.",
  tags: ["Messages", "Composer"],
  icon: I.quote,
  enabledByDefault: true,
  updated: "2026-12-21",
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
      ${ctx.settings.jumpToPassage ? ':is(user-query, [data-test-id="user-query"], [data-testid="user-query"]) :is(.ggpp-uq, [data-ggpp-uq="1"], .ggpp-quote-line, [data-ggpp-quote-line="1"], [data-testid="user-submitted-quote"]) { cursor: pointer; }' : ""}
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
        const minTextLen = key.length < 3 ? 2 : 3;
        const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const text = n.textContent ?? "";
          if (text.trim().length < minTextLen) continue;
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
      const msgs = gemini.messages();
      const upto = msgs.findIndex((m) => m.el === fromUser);
      const best = findBestQuotedPassageMatch(msgs.slice(0, upto < 0 ? msgs.length : upto), needle);
      if (!best) return false;
      highlight(best.el, needle);
      return true;
    }

    document.addEventListener(
      "click",
      (e) => {
        if (e.button !== 0 || getSelection()?.toString()) return;
        const line = eventElement(e.target)?.closest?.<HTMLElement>(
          ':is(user-query, [data-test-id="user-query"], [data-testid="user-query"]) :is(.ggpp-uq, [data-ggpp-uq="1"], .ggpp-quote-line, [data-ggpp-quote-line="1"], blockquote, [data-testid="user-submitted-quote"])',
        );
        const user = line?.closest<HTMLElement>(gemini.SEL.userQuery);
        if (!line || !user) return;
        if (jump(user, extractQuotePassageText(line))) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      { capture: true, signal: ctx.signal },
    );
    ctx.cleanup(() => supportsHighlights && CSS.highlights.delete("ggpp-quote"));
  },
});
