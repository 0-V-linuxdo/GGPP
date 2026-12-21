import { definePlugin } from "../../shims/types";
import { isStreamingOrEditorNode } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { clickBreakNudge } from "./dismissBreakNudge";

/** Click the acknowledgment on Gemini's digital-wellbeing-nudge ("Try a short break"). */

export default definePlugin({
  id: "autoDismissBreak",
  name: "AutoDismissBreak",
  description: "Dismiss Gemini's take-a-break reminder automatically.",
  tags: ["Declutter"],
  icon: I.clock,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-12-03",
  settings: {
    delay: {
      type: "number",
      label: "Delay",
      description: "Seconds to wait before dismissing the break reminder.",
      default: 0,
      min: 0,
      max: 5,
      unit: "s",
    },
  },
  start(ctx) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending: ReturnType<typeof setTimeout> | undefined;
    const scan = () => {
      clearTimeout(pending);
      const delayMs = Math.max(0, Number(ctx.settings.delay) || 0) * 1000;
      const run = () => {
        try {
          clickBreakNudge(document);
        } catch {}
      };
      if (delayMs) pending = setTimeout(run, delayMs);
      else run();
    };
    const mo = new MutationObserver((records) => {
      if (document.hidden) return;
      let relevant = false;
      let lastTarget: Node | null = null;
      let lastSkip = false;
      for (let i = 0; i < records.length; i++) {
        const r = records[i];
        if (r.target !== lastTarget) {
          lastTarget = r.target;
          lastSkip = isStreamingOrEditorNode(r.target);
        }
        if (lastSkip) continue;
        relevant = true;
        break;
      }
      if (!relevant) return;
      clearTimeout(timer);
      timer = setTimeout(scan, 250);
    });
    try {
      mo.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["disabled", "aria-disabled", "class"],
      });
    } catch {}
    const onVis = () => {
      if (!document.hidden) scan();
    };
    document.addEventListener("visibilitychange", onVis);
    scan();
    ctx.cleanup(() => {
      mo.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      clearTimeout(timer);
      clearTimeout(pending);
    });
  },
});
