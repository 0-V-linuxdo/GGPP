import { definePlugin } from "../../shims/types";
import { h, isVisible } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { preview, truncate } from "../../../../src/lib/text";
import type { GeminiApi } from "../gemini";
import type { ChatListStatusApi } from "../chatListStatus";
import {
  rowHasNativeDot,
  rowHasNativeFlag,
  rowHasNativeGeneratingSpinner,
} from "../chatListStatus";
import {
  findSidebarRowForConversation,
  normalizeConversationId,
  sameConversationId,
} from "../gemini/generationState";
import { readSidebarConversations, reconcileCachedConversations } from "../gemini/sidebarSync";

/** Ctrl + ` switcher between recently opened chats, with a mini preview of each. */

export type TopicReplyStatus = "live" | "flag" | "error" | "done" | "idle";

interface Entry {
  /** Conversation id, or "home" for the new-chat page. */
  key: string;
  title: string;
  user?: string;
  model?: string;
  theme?: "dark" | "light";
  at: number;
}

export interface GoogleTopicTone {
  id: "blue" | "red" | "yellow" | "green";
  lightAccent: string;
  lightTextAccent: string;
  darkAccent: string;
  lightThumb: string;
  darkThumb: string;
  lightBubble: string;
  darkBubble: string;
}

/** Official Google / Gemini four-color tonal palette (Blue, Red, Yellow, Green). */
export const GOOGLE_TOPIC_PALETTE: readonly GoogleTopicTone[] = [
  {
    id: "blue",
    lightAccent: "#4285f4",
    lightTextAccent: "#1967d2",
    darkAccent: "#8ab4f8",
    lightThumb: "#e4eeff",
    darkThumb: "#1b2b44",
    lightBubble: "#c6dafc",
    darkBubble: "#284166",
  },
  {
    id: "red",
    lightAccent: "#ea4335",
    lightTextAccent: "#c5221f",
    darkAccent: "#f28b82",
    lightThumb: "#fde7e5",
    darkThumb: "#3d2123",
    lightBubble: "#f9c6c2",
    darkBubble: "#572e31",
  },
  {
    id: "yellow",
    lightAccent: "#fbbc04",
    lightTextAccent: "#b06000",
    darkAccent: "#fdd663",
    lightThumb: "#fef4d6",
    darkThumb: "#3b3016",
    lightBubble: "#fde293",
    darkBubble: "#54441e",
  },
  {
    id: "green",
    lightAccent: "#34a853",
    lightTextAccent: "#188038",
    darkAccent: "#81c995",
    lightThumb: "#e2f5e8",
    darkThumb: "#1b3626",
    lightBubble: "#bbe6c7",
    darkBubble: "#274e37",
  },
] as const;

const TRIGGER_CODES = new Set(["Backquote", "IntlBackslash"]);
const TRIGGER_CHARS = new Set(["`", "~", "·", "｀", "～"]);
const BAD_TITLES =
  /^(gemini|google gemini|new chat|recent|chats?|history|新[对對][话話]|新的[对對][话話]|最近|(?:最近|近期)[对對][话話]|[历歷]史[记記][录錄]|[记記][录錄])$/i;

const LEAKED_ICON_LIGATURE_RE =
  /\b(?:keyboard_?arrow_?(?:down|up|left|right)|expand_?(?:more|less)|chevron_?(?:right|left|up|down)|progress_?activity|content_?copy|thumb_?(?:up|down)(?:_?off_?alt)?|more_?(?:vert|horiz)|push_?pin|auto_?awesome|volume_?up|open_?in_?new|edit_?square|restart_?alt)\b/gi;

const LEADING_THINKING_CHROME_RE =
  /^(?:(?:thinking(?:\s+it\s+through)?|show\s+thinking|thought\s+process|思考过程|思考過程|正在思考|显示思路|顯示思路|思路)(?:\s*(?:\.{2,}|…))?\s*)(?:\d+(?:\.\d+)?s\b\s*)?/i;

const TRAILING_STANDALONE_TOOL_ICON_RE =
  /(?:\s+|\b)(?:build|terminal|search|code|public|language|description|folder|check_circle)(?:\.{3}|…)?$/i;

const PREVIEW_DOM_NOISE_SEL = [
  "[class*='ggpp-']:not(.ggpp-ci-badge):not(.ggpp-ci-sr):not(.ggpp-ci-chip-enhanced):not(.ggpp-ci-chip-native)",
  ".ggpp-ci-badge .ggpp-ci-label",
  ".ggpp-ci-badge .ggpp-ci-icon",
  ".ggpp-ci-chip-icon",
  "[id^='ggpp-']",
  "[data-ggpp-own]",
  "mat-icon",
  "gem-icon",
  "svg",
  "[fonticon]",
  "[data-mat-icon-name]",
  ".lumi-symbols",
  ".google-symbols",
  ".material-icons",
  ".material-symbols-outlined",
  ".material-symbols-rounded",
  "[style*='font-variation-settings']",
  "[aria-hidden='true']",
  "[data-suppress-highlight-to-ask]",
  ".code-block-decoration",
  "message-actions",
  "[data-testid='chat-response-action-bar']",
  "[data-test-id='chat-response-action-bar']",
  "[data-testid='user-turn-actions']",
  "[data-test-id='user-turn-actions']",
  ".luminous-actions-container",
  ".query-content-actions",
  ".sr-only",
  ".cdk-visually-hidden",
  ".visually-hidden",
  "script",
  "style",
].join(", ");

const MODEL_BODY_THOUGHT_NOISE_SEL =
  "thinking-overlay, model-thoughts, .model-thoughts, spark-thinking-steps, thinking-dots-animation, [data-testid='spark-thinking-steps'], [data-test-id='spark-thinking-steps'], [data-testid='chat-turn-thinking'], [data-test-id='chat-turn-thinking'], [data-test-id*='thought' i], [data-testid*='thought' i]";

/**
 * Strip leaked Material/Lumi icon ligatures (e.g. `keyboardarrowdown`, `expand_more`),
 * GG++ thinking timers (`3.9s`), and leading thinking toggle headers from card preview text.
 */
export function sanitizeTopicPreviewText(raw: string | null | undefined, maxLen = 140): string {
  if (!raw) return "";
  let s = raw
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(LEAKED_ICON_LIGATURE_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "";

  const strippedHeader = s.replace(LEADING_THINKING_CHROME_RE, "").replace(/^\d+(?:\.\d+)?s\s+/, "").trim();
  if (strippedHeader) {
    s = strippedHeader;
  } else {
    // Only a thinking header was present (no reply text yet): strip trailing raw timer token like `10.3s`.
    s = s.replace(/\s+\d+(?:\.\d+)?s$/i, "").trim();
  }

  s = s.replace(/^\d+(?:\.\d+)?s(?:\s+|$)/, "").replace(TRAILING_STANDALONE_TOOL_ICON_RE, "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  return maxLen <= 80 ? truncate(s, maxLen) : preview(s, maxLen);
}

export function extractCleanMessagePreview(
  el: Element | null | undefined,
  fallbackText: string,
  role: "user" | "model",
): string {
  const maxLen = role === "user" ? 72 : 140;
  if (el && typeof el.cloneNode === "function" && typeof el.querySelector === "function") {
    try {
      if (role === "model") {
        const bodyRoot =
          el.querySelector("[data-model-response-turn-id]") ??
          el.querySelector("message-content .markdown-main-panel") ??
          el.querySelector("message-content .markdown") ??
          el.querySelector("message-content");
        if (bodyRoot && typeof bodyRoot.cloneNode === "function") {
          const bodyClone = bodyRoot.cloneNode(true) as HTMLElement;
          bodyClone.querySelectorAll?.(`${PREVIEW_DOM_NOISE_SEL}, ${MODEL_BODY_THOUGHT_NOISE_SEL}`).forEach((n) => n.remove());
          const bodyClean = sanitizeTopicPreviewText(bodyClone.textContent ?? "", maxLen);
          if (bodyClean) return bodyClean;
        }
      }
      const clone = el.cloneNode(true) as HTMLElement;
      clone.querySelectorAll?.(PREVIEW_DOM_NOISE_SEL).forEach((n) => n.remove());
      const cleaned = sanitizeTopicPreviewText(clone.textContent ?? "", maxLen);
      if (cleaned) return cleaned;
    } catch {
      /* fall through to string sanitizer */
    }
  }
  return sanitizeTopicPreviewText(fallbackText, maxLen);
}

export function pickGoogleTopicTone(key: string): GoogleTopicTone {
  if (key === "home") return GOOGLE_TOPIC_PALETTE[0];
  const hash = [...key].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return GOOGLE_TOPIC_PALETTE[hash % GOOGLE_TOPIC_PALETTE.length];
}

/**
 * Assign tones across visible switcher cards so every 4-card cycle showcases all four
 * Google/Gemini brand colors (Blue, Red, Yellow, Green) without random hash collisions
 * collapsing 3-5 cards onto a single color.
 */
export function assignBalancedTopicTones(keys: readonly string[]): GoogleTopicTone[] {
  const n = GOOGLE_TOPIC_PALETTE.length;
  const usedInCycle = new Set<number>();
  return keys.map((key) => {
    if (usedInCycle.size >= n) usedInCycle.clear();
    const preferredIdx =
      key === "home"
        ? 0
        : [...key].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % n;
    let chosenIdx = preferredIdx;
    for (let offset = 0; offset < n; offset++) {
      const idx = (preferredIdx + offset) % n;
      if (!usedInCycle.has(idx)) {
        chosenIdx = idx;
        break;
      }
    }
    usedInCycle.add(chosenIdx);
    return GOOGLE_TOPIC_PALETTE[chosenIdx];
  });
}

export default definePlugin({
  id: "recentTopics",
  name: "RecentTopics",
  description: "Hold Ctrl and press ` to flip between recently opened chats, like Alt-Tab.",
  tags: ["Navigation"],
  icon: I.grid,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-10-14",
  dependencies: ["gemini"],
  settings: {
    maxRecent: {
      type: "select",
      label: "Chats to show",
      description: "How many recently opened chats to keep.",
      default: "5",
      options: Array.from({ length: 10 }, (_, i) => ({ value: String(i + 3), label: String(i + 3) })),
    },
    includeHome: { type: "boolean", label: "Include new chat", description: "Include the new-chat page in the switcher.", default: true },
  },
  async start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const maxRecent = () => Math.max(3, Number(ctx.settings.maxRecent) || 5);
    const sanitizeEntriesInPlace = (list: Entry[]): boolean => {
      let dirty = false;
      for (const item of list) {
        if (item.user) {
          const cu = sanitizeTopicPreviewText(item.user, 72);
          if (cu !== item.user) {
            item.user = cu || undefined;
            dirty = true;
          }
        }
        if (item.model) {
          const cm = sanitizeTopicPreviewText(item.model, 140);
          if (cm !== item.model) {
            item.model = cm || undefined;
            dirty = true;
          }
        }
      }
      return dirty;
    };

    let entries = await ctx.data.get<Entry[]>("recent", []);
    if (sanitizeEntriesInPlace(entries)) {
      void ctx.data.set("recent", entries);
    }
    // Chats opened in other tabs count as recent too.
    ctx.on("data:changed", ({ key, value }: { key: string; value: Entry[] }) => {
      if (key === "recentTopics:recent" && Array.isArray(value) && !panel) {
        sanitizeEntriesInPlace(value);
        entries = value;
      }
    });
    const save = () => ctx.data.set("recent", entries);
    const seenSidebarIds = new Set<string>();

    function syncWithSidebar() {
      if (!entries.length) return;
      const snapshot = readSidebarConversations(document, gemini.SEL);
      const res = reconcileCachedConversations(entries, {
        getId: (e) => (e.key === "home" ? null : e.key),
        snapshot,
        seenIds: seenSidebarIds,
        currentConversationId: gemini.route().conversationId,
      });
      if (!res.changed) return;
      entries = res.items;
      void save();
    }

    const keyOf = () => {
      const r = gemini.route();
      return normalizeConversationId(r.conversationId) ?? r.conversationId ?? (r.isHome ? "home" : null);
    };

    function snapshot(e: Entry) {
      const msgs = gemini.messages();
      const lastUser = msgs.findLastIndex((m) => m.role === "user");
      if (lastUser < 0) return;
      const userMsg = msgs[lastUser];
      const reply = msgs.slice(lastUser + 1).find((m) => m.role === "model");
      e.user = extractCleanMessagePreview(userMsg.el, userMsg.text, "user");
      const model = reply ? extractCleanMessagePreview(reply.el, reply.text, "model") : "";
      if (model || !e.model) e.model = model;
      e.theme = gemini.theme();
    }

    function record() {
      const key = keyOf();
      if (!key || (key === "home" && !ctx.settings.includeHome)) return;
      const prev = entries.find((e) => e.key === key || (key !== "home" && e.key !== "home" && sameConversationId(e.key, key)));
      const title = key === "home" ? "New chat" : gemini.title();
      const entry: Entry = { ...prev, key, at: Date.now(), title: !BAD_TITLES.test(title) ? title : (prev?.title ?? "Untitled") };
      if (key !== "home") snapshot(entry);
      entries = [
        entry,
        ...entries.filter((e) => e.key !== key && !(key !== "home" && e.key !== "home" && sameConversationId(e.key, key))),
      ].slice(0, maxRecent());
      void save();
    }

    let settle: ReturnType<typeof setTimeout> | undefined;
    const visit = () => {
      clearTimeout(settle);
      settle = setTimeout(() => {
        record();
        syncWithSidebar();
      }, 1200);
    };
    let sidebarTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleSidebarSync = () => {
      if (sidebarTimer !== undefined) return;
      sidebarTimer = setTimeout(() => {
        sidebarTimer = undefined;
        if (!panel) syncWithSidebar();
      }, 300);
    };
    ctx.cleanup(() => {
      clearTimeout(settle);
      clearTimeout(sidebarTimer);
    });
    ctx.cleanup(
      gemini.watch(gemini.SEL.conversationRow, () => {
        scheduleSidebarSync();
        return scheduleSidebarSync;
      }),
    );
    ctx.on("gemini:route", visit);
    ctx.on("gemini:response-end", () => !panel && record());
    ctx.on("gemini:workflow-complete", () => !panel && record());
    visit();

    // ---------- switcher ----------

    ctx.css(`
      .ggpp-rt-overlay { position: fixed; inset: 0; z-index: 2147483100; display: grid; place-items: center; font-family: var(--ggpp-font); }
      .ggpp-rt-shell {
        position: relative; max-width: calc(100vw - 24px); border-radius: 20px; overflow: hidden;
        border: 1px solid var(--gem-sys-color--outline-variant, var(--ggpp-border-soft));
        background: var(--gem-sys-color--surface-container, var(--ggpp-surface)); box-shadow: var(--ggpp-shadow);
        animation: ggpp-fade .09s;
      }
      .ggpp-rt-panel {
        display: flex; gap: 10px; max-width: 100%; overflow-x: auto; scrollbar-width: none; padding: 12px;
      }
      .ggpp-rt-panel::-webkit-scrollbar { display: none; }
      .ggpp-rt-card {
        all: unset; position: relative; box-sizing: border-box; flex: none; width: clamp(140px, calc((100vw - 68px) / 5), 208px); padding: 8px;
        border: 1.5px solid color-mix(in srgb, var(--acc) 32%, transparent); border-radius: 14px; cursor: pointer;
        background: color-mix(in srgb, var(--acc) 6%, transparent);
        color: var(--gem-sys-color--on-surface, var(--ggpp-fg));
        transition: background .12s, border-color .12s, box-shadow .12s, transform .12s;
      }
      @media (prefers-reduced-motion: reduce) {
        .ggpp-rt-shell { animation: none; }
        .ggpp-rt-card { transition: none; }
      }
      .ggpp-rt-card:hover {
        border-color: color-mix(in srgb, var(--acc) 62%, transparent);
        background: color-mix(in srgb, var(--acc) 12%, transparent);
      }
      .ggpp-rt-card[aria-selected="true"] {
        border-color: var(--acc);
        box-shadow: 0 0 0 1.5px var(--acc), 0 6px 18px color-mix(in srgb, var(--acc) 24%, transparent);
        background: color-mix(in srgb, var(--acc) 16%, transparent);
      }
      .ggpp-rt-thumb {
        position: relative; aspect-ratio: 16 / 9; border-radius: 10px; padding: 8px; overflow: hidden; display: flex; flex-direction: column; gap: 6px;
        background: var(--rt-thumb); border: 1px solid color-mix(in srgb, var(--acc) 24%, transparent); font-size: 11px; line-height: 14px;
      }
      .ggpp-rt-u { align-self: flex-end; max-width: 78%; padding: 4px 8px; border-radius: 14px 14px 4px 14px; background: var(--rt-bubble); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
      .ggpp-rt-m { max-width: 94%; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
      .ggpp-rt-thumb[data-theme="light"] .ggpp-rt-u { color: #1f1f1f; }
      .ggpp-rt-thumb[data-theme="light"] .ggpp-rt-m { color: #3c4043; }
      .ggpp-rt-thumb[data-theme="dark"] .ggpp-rt-u { color: #f1f3f4; }
      .ggpp-rt-thumb[data-theme="dark"] .ggpp-rt-m { color: #d2d5d9; }
      .ggpp-rt-thumb.ggpp-rt-empty { align-items: center; justify-content: center; }
      .ggpp-rt-spark {
        width: 30px;
        height: 30px;
        display: block;
        object-fit: contain;
        user-select: none;
        pointer-events: none;
      }
      .ggpp-rt-title {
        margin-top: 7px; padding-inline: 2px; font-size: 12px; font-weight: 500;
        display: flex; align-items: center; gap: 6px;
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      .ggpp-rt-status {
        flex: none; display: inline-flex; align-items: center; justify-content: center;
        width: 14px; height: 14px; line-height: 1;
      }
      .ggpp-rt-status[data-status="idle"] { display: none; }
      .ggpp-rt-status svg { width: 13px; height: 13px; display: block; overflow: visible; }
      .ggpp-rt-status[data-status="live"] { color: #1f1f1f; }
      .ggpp-rt-overlay[data-theme="dark"] .ggpp-rt-status[data-status="live"] { color: #e8eaed; }
      .ggpp-rt-status[data-status="live"] svg { animation: ggpp-rt-spin 0.85s linear infinite; }
      .ggpp-rt-status[data-status="flag"] {
        color: #d93025;
        filter: drop-shadow(0 0 0.75px rgba(255, 255, 255, 0.7));
      }
      .ggpp-rt-overlay[data-theme="dark"] .ggpp-rt-status[data-status="flag"] {
        color: #ff897d;
        filter: drop-shadow(0 0 1px rgba(0, 0, 0, 0.65));
      }
      .ggpp-rt-status[data-status="error"] { color: #b3261e; }
      .ggpp-rt-overlay[data-theme="dark"] .ggpp-rt-status[data-status="error"] { color: #fbbf24; }
      .ggpp-rt-status-dot {
        display: block; width: 8px; height: 8px; border-radius: 50%;
        background: #1a73e8;
        box-shadow: 0 0 0 1.5px rgba(26, 115, 232, 0.22);
      }
      .ggpp-rt-overlay[data-theme="dark"] .ggpp-rt-status-dot {
        background: #8ab4f8;
        box-shadow: 0 0 0 1.5px rgba(138, 180, 248, 0.28);
      }
      @keyframes ggpp-rt-spin { to { transform: rotate(360deg); } }
      @media (prefers-reduced-motion: reduce) {
        .ggpp-rt-status[data-status="live"] svg { animation: none; }
      }
      .ggpp-rt-card[aria-selected="true"] .ggpp-rt-title-text { color: var(--acc-text, var(--acc)); font-weight: 600; }
      .ggpp-rt-title-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ggpp-rt-none { padding: 16px 24px; color: var(--ggpp-fg-2); }
    `);

    const SVG_NS = "http://www.w3.org/2000/svg";
    const buildStatusGraphic = (status: TopicReplyStatus): Node | null => {
      if (status === "idle") return null;
      if (status === "done") {
        return h("span", { class: "ggpp-rt-status-dot" });
      }
      const svg = document.createElementNS(SVG_NS, "svg");
      svg.setAttribute("viewBox", "0 0 16 16");
      svg.setAttribute("aria-hidden", "true");
      if (status === "live") {
        const track = document.createElementNS(SVG_NS, "circle");
        track.setAttribute("cx", "8");
        track.setAttribute("cy", "8");
        track.setAttribute("r", "5.75");
        track.setAttribute("fill", "none");
        track.setAttribute("stroke", "currentColor");
        track.setAttribute("stroke-opacity", "0.24");
        track.setAttribute("stroke-width", "2");
        const arc = document.createElementNS(SVG_NS, "path");
        arc.setAttribute("d", "M8 2.25A5.75 5.75 0 0 1 13.75 8");
        arc.setAttribute("fill", "none");
        arc.setAttribute("stroke", "currentColor");
        arc.setAttribute("stroke-width", "2");
        arc.setAttribute("stroke-linecap", "round");
        svg.append(track, arc);
        return svg;
      }
      if (status === "flag") {
        const pole = document.createElementNS(SVG_NS, "path");
        pole.setAttribute("d", "M3.5 2.2v11.6");
        pole.setAttribute("fill", "none");
        pole.setAttribute("stroke", "currentColor");
        pole.setAttribute("stroke-width", "1.7");
        pole.setAttribute("stroke-linecap", "round");
        const banner = document.createElementNS(SVG_NS, "path");
        banner.setAttribute("d", "M3.8 2.6h8.2l-1.95 2.85L12 8.3H3.8z");
        banner.setAttribute("fill", "currentColor");
        banner.setAttribute("stroke", "currentColor");
        banner.setAttribute("stroke-width", "0.7");
        banner.setAttribute("stroke-linejoin", "round");
        svg.append(pole, banner);
        return svg;
      }
      // status === "error"
      const ring = document.createElementNS(SVG_NS, "circle");
      ring.setAttribute("cx", "8");
      ring.setAttribute("cy", "8");
      ring.setAttribute("r", "6");
      ring.setAttribute("fill", "none");
      ring.setAttribute("stroke", "currentColor");
      ring.setAttribute("stroke-width", "1.75");
      const bang = document.createElementNS(SVG_NS, "path");
      bang.setAttribute("d", "M8 4.8v3.6M8 11.1h.01");
      bang.setAttribute("fill", "none");
      bang.setAttribute("stroke", "currentColor");
      bang.setAttribute("stroke-width", "1.9");
      bang.setAttribute("stroke-linecap", "round");
      svg.append(ring, bang);
      return svg;
    };

    const STATUS_LABELS: Record<TopicReplyStatus, string> = {
      live: "Replying…",
      flag: "Waiting for your input",
      error: "Ended with an error",
      done: "New unread reply",
      idle: "",
    };

    const applyStatusToBadge = (badge: HTMLElement, next: TopicReplyStatus) => {
      if (badge.dataset.status === next) return;
      badge.dataset.status = next;
      const g = buildStatusGraphic(next);
      if (g) badge.replaceChildren(g);
      else badge.replaceChildren();
      const label = STATUS_LABELS[next];
      if (badge.hasAttribute?.("title")) badge.removeAttribute?.("title");
      if (label) {
        badge.setAttribute("data-ggpp-tooltip", label);
        badge.setAttribute("data-ggpp-tooltip-pos", "above");
      } else {
        badge.removeAttribute("data-ggpp-tooltip");
        badge.removeAttribute("data-ggpp-tooltip-pos");
      }
    };

    const resolveTopicStatus = (key: string): TopicReplyStatus => {
      if (!key || key === "home") return "idle";
      const cls = ctx.tryUse<ChatListStatusApi>("chatListStatus");
      if (cls?.getResolvedStatus) {
        return cls.getResolvedStatus(key);
      }
      // Fallback when ChatListStatus plugin is disabled by the user:
      const normKey = normalizeConversationId(key);
      if (!normKey) return "idle";
      const activeKey = normalizeConversationId(gemini.route().conversationId);
      if (activeKey && normKey === activeKey) {
        const consent = document.querySelector<HTMLElement>(
          "vega-consent-bubble, [data-testid*='consent-card' i], [data-test-id*='consent-card' i], [data-testid*='tool-confirmation' i], [data-test-id*='tool-confirmation' i]",
        );
        if (consent && isVisible(consent)) return "flag";
        if (gemini.isGenerating() || Boolean(gemini.isAwaitingSubagentSynthesis?.(normKey))) return "live";
      }
      if (Boolean(gemini.isAwaitingSubagentSynthesis?.(normKey))) return "live";
      const row = findSidebarRowForConversation(
        gemini.qa(gemini.SEL.conversationRow),
        normKey,
        gemini.SEL.conversationLink,
      );
      if (row) {
        if (rowHasNativeGeneratingSpinner(row)) return "live";
        if (rowHasNativeFlag(row)) return "flag";
        if (!activeKey || normKey !== activeKey) {
          if (rowHasNativeDot(row)) return "done";
        }
      }
      return "idle";
    };

    let panel: {
      overlay: HTMLElement;
      cards: HTMLElement[];
      keys: string[];
      statuses: HTMLElement[];
      pollTimer: ReturnType<typeof setInterval> | null;
      index: number;
      moved: boolean;
      origin: [number, number] | null;
    } | null = null;
    let ctrlDown = false;

    const refreshOpenPanelStatuses = () => {
      if (!panel) return;
      for (let i = 0; i < panel.keys.length; i++) {
        const badge = panel.statuses[i];
        if (!badge) continue;
        const st = resolveTopicStatus(panel.keys[i]);
        applyStatusToBadge(badge, st);
        panel.cards[i]?.setAttribute("data-reply-status", st);
      }
    };

    ctx.on("chatListStatus:changed", refreshOpenPanelStatuses);
    ctx.on("gemini:generating", refreshOpenPanelStatuses);
    ctx.on("gemini:response-start", refreshOpenPanelStatuses);
    ctx.on("gemini:reply-turn-start", refreshOpenPanelStatuses);
    ctx.on("gemini:reply-turn-end", refreshOpenPanelStatuses);
    ctx.on("gemini:response-end", refreshOpenPanelStatuses);
    ctx.on("gemini:workflow-complete", refreshOpenPanelStatuses);
    ctx.on("gemini:response-elsewhere", refreshOpenPanelStatuses);

    function select(i: number) {
      if (!panel || !panel.cards.length) return;
      panel.index = (i + panel.cards.length) % panel.cards.length;
      panel.cards.forEach((c, j) => c.setAttribute("aria-selected", String(j === panel!.index)));
      panel.cards[panel.index].scrollIntoView({ inline: "nearest", block: "nearest" });
    }

    function close(commit: boolean) {
      if (!panel) return;
      if (panel.pollTimer !== null) clearInterval(panel.pollTimer);
      const target = commit ? entries[panel.index] : undefined;
      panel.overlay.remove();
      panel = null;
      const curKey = keyOf();
      if (!target || target.key === curKey || (target.key !== "home" && curKey !== "home" && sameConversationId(target.key, curKey))) return;
      const base = gemini.newChatUrl();
      const cleanKey = target.key === "home" ? "home" : (normalizeConversationId(target.key) ?? target.key);
      gemini.navigate(cleanKey === "home" ? base : `${base}/${cleanKey}`);
    }
    ctx.cleanup(() => close(false));

    function open(backwards: boolean) {
      record();
      syncWithSidebar();
      if (sanitizeEntriesInPlace(entries)) void save();
      const shown = entries.filter((e) => e.key !== "home" || ctx.settings.includeHome);
      entries = shown;
      const uiTheme = gemini.theme();
      const tones = assignBalancedTopicTones(shown.map((e) => e.key));
      const statuses: HTMLElement[] = [];
      const keys = shown.map((e) => e.key);
      const cards = shown.map((e, i) => {
        const tone = tones[i] ?? pickGoogleTopicTone(e.key);
        const cardTheme = uiTheme;
        const isDarkPanel = uiTheme === "dark";
        const isDarkThumb = cardTheme === "dark";
        const labelText = e.key === "home" ? "New chat" : e.title || "Untitled";
        const replyStatus = resolveTopicStatus(e.key);
        const statusBadge = h("span", { class: "ggpp-rt-status", "aria-hidden": "true" });
        applyStatusToBadge(statusBadge, replyStatus);
        statuses.push(statusBadge);
        return h(
          "button",
          {
            class: "ggpp-rt-card",
            role: "option",
            type: "button",
            dataset: { tone: tone.id, replyStatus },
            style: {
              "--acc": isDarkPanel ? tone.darkAccent : tone.lightAccent,
              "--acc-text": isDarkPanel ? tone.darkAccent : tone.lightTextAccent,
              "--rt-thumb": isDarkThumb ? tone.darkThumb : tone.lightThumb,
              "--rt-bubble": isDarkThumb ? tone.darkBubble : tone.lightBubble,
            },
            "aria-label": e.title,
            onclick: (ev: Event) => {
              ev.stopPropagation();
              select(i);
              close(true);
            },
            onmousemove: (ev: MouseEvent) => {
              if (!panel) return;
              if (!panel.origin) {
                panel.origin = [ev.clientX, ev.clientY];
                return;
              }
              if (!panel.moved && Math.hypot(ev.clientX - panel.origin[0], ev.clientY - panel.origin[1]) < 4) return;
              panel.moved = true;
              if (panel.index !== i) select(i);
            },
          },
          e.user || e.model
            ? h(
                "div",
                { class: "ggpp-rt-thumb", dataset: { theme: cardTheme } },
                e.user && h("div", { class: "ggpp-rt-u" }, e.user),
                e.model && h("div", { class: "ggpp-rt-m" }, e.model),
              )
            : h(
                "div",
                { class: "ggpp-rt-thumb ggpp-rt-empty", dataset: { theme: cardTheme } },
                h("img", {
                  class: "ggpp-rt-spark",
                  src: "https://www.gstatic.com/lamda/images/gemini_sparkle_4g_512_lt_f94943af3be039176192d.png",
                  alt: "",
                  width: 30,
                  height: 30,
                  draggable: false,
                  decoding: "async",
                }),
              ),
          h(
            "div",
            { class: "ggpp-rt-title" },
            statusBadge,
            h("span", { class: "ggpp-rt-title-text" }, labelText),
          ),
        );
      });
      const list = h(
        "div",
        { class: "ggpp-rt-panel", role: "listbox", "aria-label": "Recent conversations" },
        cards.length ? cards : h("div", { class: "ggpp-rt-none" }, "Open a few chats, then hold Ctrl+` to switch."),
      );
      const shell = h("div", { class: "ggpp-rt-shell" }, list);
      const overlay = h("div", { class: "ggpp-rt-overlay", dataset: { theme: uiTheme } }, shell);
      overlay.addEventListener("mousedown", (ev) => !shell.contains(ev.target as Node) && close(false));
      document.body.append(overlay);
      const pollTimer = setInterval(refreshOpenPanelStatuses, 350);
      panel = { overlay, cards, keys, statuses, pollTimer, index: 0, moved: false, origin: null };
      select(backwards ? cards.length - 1 : Math.min(1, cards.length - 1));
    }

    const isTrigger = (e: KeyboardEvent) => TRIGGER_CODES.has(e.code) || TRIGGER_CHARS.has(e.key);

    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Control") ctrlDown = true;
        if (panel && e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close(false);
          return;
        }
        if (panel && e.ctrlKey && e.key === "Tab") {
          e.preventDefault();
          e.stopPropagation();
          select(panel.index + (e.shiftKey ? -1 : 1));
          return;
        }
        if (!isTrigger(e) || !e.ctrlKey || e.altKey || e.metaKey) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        if (panel) select(panel.index + (e.shiftKey ? -1 : 1));
        else open(e.shiftKey);
      },
      { capture: true, signal: ctx.signal },
    );
    window.addEventListener(
      "keyup",
      (e) => {
        if (e.key !== "Control") return;
        ctrlDown = false;
        if (panel) close(true);
      },
      { capture: true, signal: ctx.signal },
    );
    // Don't let the backtick leak into the message box while switching.
    window.addEventListener(
      "beforeinput",
      (e) => {
        if ((panel || ctrlDown) && e.data && TRIGGER_CHARS.has(e.data)) e.preventDefault();
      },
      { capture: true, signal: ctx.signal },
    );
    window.addEventListener("blur", () => (ctrlDown = false), { signal: ctx.signal });
    document.addEventListener("visibilitychange", () => document.hidden && close(false), { signal: ctx.signal });
  },
});
