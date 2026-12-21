import { definePlugin } from "../../shims/types";
import { coerceListSetting } from "../../runtime";
import { classString, isStreamingOrEditorNode } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";

/** Hide the Gemini skills (or Gems) you name from lists and menus. Hiding only; nothing is deleted. */

const ROW = "button[id^='at-mentions-v2-item-'], gem-menu-item, [role='menuitem'], [role='option'], [role='listitem'], mat-list-item, gem-nav-list-item, mat-card, li, tr, a";
const CARDISH = /card|item|tile|row|chip|skill|gem/i;
/** Tailwind utility classes that contain "item"/"row" but are layout helpers, not row containers. */
const TAILWIND_LAYOUT_TOKEN_RE = /^(?:(?:[a-z0-9_-]+:)*)(?:items|flex-row|row-span|row-start|row-end|auto-rows|grid-rows)(?:-|$)/i;
const ARIA_LABEL_ROW_SEL = "button[id^='at-mentions-v2-item-'][aria-label], [role='menuitem'][aria-label], [role='option'][aria-label], gem-menu-item[aria-label]";

function hasCardishClass(el: Element): boolean {
  const tokens = classString(el).split(/\s+/).filter(Boolean);
  return tokens.some((tok) => !TAILWIND_LAYOUT_TOKEN_RE.test(tok) && CARDISH.test(tok));
}

/** The smallest card or row around a title: prefer an explicit row element over a card-like layout wrapper. */
export function findSkillRowContainer(el: HTMLElement | null): HTMLElement | null {
  const vw =
    (typeof document !== "undefined" ? document.documentElement?.clientWidth : 0) ||
    (typeof innerWidth === "number" ? innerWidth : 0) ||
    Number.POSITIVE_INFINITY;
  let cardFallback: HTMLElement | null = null;
  for (let cur = el, depth = 0; cur && cur !== document.body && depth < 10; cur = cur.parentElement, depth++) {
    const r = cur.getBoundingClientRect();
    if (r.height > 420 || r.width > vw * 0.8) break;
    if (cur.matches(ROW)) return cur;
    if (!cardFallback && (CARDISH.test(cur.tagName) || hasCardishClass(cur))) {
      cardFallback = cur;
    }
  }
  return cardFallback;
}

const container = findSkillRowContainer;

export default definePlugin({
  id: "skillBlocker",
  name: "SkillBlocker",
  description: "Hide the skills or Gems you name from Gemini's lists and menus.",
  tags: ["Privacy", "Declutter"],
  icon: I.ban,
  enabledByDefault: false,
  updated: "2026-10-14",
  settings: {
    blocked: { type: "list", label: "Names to hide", description: "Exact names, one per row.", placeholder: "Skill or Gem name", default: [] as string[] },
  },
  start(ctx) {
    const names = new Set(coerceListSetting(ctx.settings.blocked).map((n) => n.trim().toLowerCase()).filter(Boolean));
    if (!names.size) return;
    const hidden = new Set<HTMLElement>();

    const scan = () => {
      if (!document.body) return;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const SKIP_SCOPE = "#ggpp-layer, [data-ggpp-own], .ggpp-modal, .ggpp-menu, input-container, input-area-v2, [data-chat-composer-dock], rich-textarea, .ql-editor, [data-lexical-editor='true'], user-query, [data-test-id='user-query'], [data-testid='user-query'], model-response, [data-test-id='model-response'], [data-testid='model-response'], [data-model-response-turn-id]";
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = n.textContent?.trim().toLowerCase();
        if (!text || !names.has(text)) continue;
        if (n.parentElement?.closest?.(SKIP_SCOPE)) continue;
        // Hide the smallest row-like container, never a whole list or page section.
        const row = container(n.parentElement);
        if (!row || hidden.has(row)) continue;
        row.style.setProperty("display", "none", "important");
        row.dataset.ggppBlocked = "1";
        hidden.add(row);
      }
      // Also match Island UI mention/menu buttons whose accessible name lives on aria-label
      // while visual text is split or wrapped inside aria-hidden="true" descendants.
      for (const el of Array.from(document.querySelectorAll<HTMLElement>(ARIA_LABEL_ROW_SEL))) {
        if (hidden.has(el) || el.closest?.(SKIP_SCOPE)) continue;
        const label = el.getAttribute("aria-label")?.trim().toLowerCase();
        if (!label || !names.has(label)) continue;
        el.style.setProperty("display", "none", "important");
        el.dataset.ggppBlocked = "1";
        hidden.add(el);
      }
    };
    const MO_SKIP_SEL = "[data-chat-composer-dock], input-container, #ggpp-layer";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const mo = new MutationObserver((records) => {
      let relevant = false;
      let lastTarget: Node | null = null;
      let lastSkip = false;
      for (let i = 0; i < records.length; i++) {
        const r = records[i];
        if (r.target !== lastTarget) {
          lastTarget = r.target;
          const t = r.target as Element | null;
          lastSkip = isStreamingOrEditorNode(r.target) || Boolean(t?.closest?.(MO_SKIP_SEL));
        }
        if (lastSkip) continue;
        relevant = true;
        break;
      }
      if (!relevant) return;
      clearTimeout(timer);
      timer = setTimeout(scan, 150);
    });
    const blockRoot = document.body ?? document.documentElement ?? document;
    if (blockRoot) mo.observe(blockRoot, { childList: true, subtree: true });
    scan();
    ctx.cleanup(() => {
      mo.disconnect();
      clearTimeout(timer);
      for (const el of hidden) {
        el.style.removeProperty("display");
        delete el.dataset.ggppBlocked;
      }
    });
  },
});
