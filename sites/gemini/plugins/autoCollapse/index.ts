import { definePlugin } from "../../shims/types";
import { h, icon } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";
import { preserveBottomPin } from "../gemini/scrollPin";

/** Code blocks in replies start collapsed to a few lines, with a toggle to expand. */

export default definePlugin({
  id: "autoCollapse",
  name: "AutoCollapse",
  description: "Start code blocks in replies collapsed, with a button to expand them.",
  tags: ["Messages"],
  icon: I.fold,
  updated: "2026-10-14",
  dependencies: ["gemini"],
  settings: {
    minLines: { type: "number", label: "Collapse after", description: "Only collapse blocks longer than this many lines.", default: 8, min: 1, max: 200, unit: "lines" },
    previewLines: { type: "number", label: "Preview", description: "Lines left visible while collapsed.", default: 4, min: 0, max: 50, unit: "lines" },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const { minLines, previewLines } = ctx.settings;
    ctx.css(`
      ${gemini.SEL.codeBlock}:is(.ggpp-collapsed, [data-ggpp-collapsed="1"]) pre { max-height: calc(${previewLines} * 1.5em + 24px); overflow: hidden !important; mask-image: linear-gradient(#000 60%, transparent); }
      .ggpp-cb-toggle {
        all: unset; pointer-events: auto; display: flex; align-items: center; justify-content: center; gap: 6px; width: 100%; padding: 6px 0;
        font: 500 12px/16px var(--ggpp-font); color: var(--gem-sys-color--on-surface-variant, var(--ggpp-fg-2, #9aa0a6)); cursor: pointer;
      }
      .ggpp-cb-toggle > * { pointer-events: none; }
      .ggpp-cb-toggle:hover { text-decoration: underline; }
      ${gemini.SEL.codeBlock}:not(.ggpp-collapsed):not([data-ggpp-collapsed="1"]) .ggpp-cb-toggle svg { transform: rotate(180deg); }
    `);

    const done = new WeakSet<HTMLElement>();
    const setCollapsed = (block: HTMLElement, collapsed: boolean) => {
      block.classList.toggle("ggpp-collapsed", collapsed);
      if (collapsed) block.setAttribute("data-ggpp-collapsed", "1");
      else block.removeAttribute("data-ggpp-collapsed");
    };
    const isCollapsed = (block: HTMLElement) =>
      block.getAttribute("data-ggpp-collapsed") === "1" || block.classList.contains("ggpp-collapsed");
    function setup(block: HTMLElement) {
      if (done.has(block)) return;
      const lines = (block.querySelector("pre")?.textContent ?? "").split("\n").length;
      if (lines <= minLines) return;
      done.add(block);
      setCollapsed(block, true);
      const label = h("span");
      const sync = () => (label.textContent = isCollapsed(block) ? `Show all ${lines} lines` : "Collapse");
      const btn = h("button", { class: "ggpp-cb-toggle", type: "button", onclick: () => (setCollapsed(block, !isCollapsed(block)), sync()) }, icon(I.chevronDown, 14), label);
      sync();
      block.append(btn);
      return () => {
        btn.remove();
        setCollapsed(block, false);
      };
    }

    // Wait for streaming blocks to finish so the line count is final, while still folding remounted historical blocks.
    const undos = new Map<HTMLElement, () => void>();
    const scan = () => {
      preserveBottomPin(
        gemini.scroller?.(),
        () => {
          for (const [el] of [...undos]) {
            if (!el.isConnected) undos.delete(el);
          }
          const responses = gemini.qa(gemini.SEL.modelResponse);
          const streamingResp = gemini.isGenerating() ? (responses[responses.length - 1] ?? null) : null;
          for (const b of gemini.qa(`${gemini.SEL.modelResponse} ${gemini.SEL.codeBlock}`)) {
            if (streamingResp && streamingResp.contains(b)) continue;
            const undo = setup(b);
            if (undo) undos.set(b, undo);
          }
        },
        { thresholdPx: 120 },
      );
    };
    ctx.cleanup(() => undos.forEach((u) => u()));
    ctx.cleanup(gemini.watch(`${gemini.SEL.modelResponse} ${gemini.SEL.codeBlock}`, () => void setTimeout(scan, 200)));
    ctx.on("gemini:response-end", () => setTimeout(scan, 300));
  },
});
