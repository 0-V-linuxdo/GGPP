import { definePlugin } from "../../shims/types";
import { h } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { preview, truncate } from "../../../../src/lib/text";
import type { GeminiApi } from "../gemini";
import { normalizeConversationId, sameConversationId } from "../gemini/generationState";
import { readSidebarConversations, reconcileCachedConversations } from "../gemini/sidebarSync";

/** Ctrl + ` switcher between recently opened chats, with a mini preview of each. */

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
    let entries = await ctx.data.get<Entry[]>("recent", []);
    // Chats opened in other tabs count as recent too.
    ctx.on("data:changed", ({ key, value }: { key: string; value: Entry[] }) => {
      if (key === "recentTopics:recent" && Array.isArray(value) && !panel) entries = value;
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
      const reply = msgs.slice(lastUser + 1).find((m) => m.role === "model");
      e.user = truncate(msgs[lastUser].text.replace(/\s+/g, " ").trim(), 72);
      const model = reply ? preview(reply.text, 140) : "";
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
      .ggpp-rt-dot {
        flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--acc);
        box-shadow: 0 0 0 1.5px color-mix(in srgb, var(--acc-text, var(--acc)) 34%, transparent);
      }
      .ggpp-rt-card[aria-selected="true"] .ggpp-rt-title-text { color: var(--acc-text, var(--acc)); font-weight: 600; }
      .ggpp-rt-title-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ggpp-rt-none { padding: 16px 24px; color: var(--ggpp-fg-2); }
    `);

    let panel: { overlay: HTMLElement; cards: HTMLElement[]; index: number; moved: boolean; origin: [number, number] | null } | null = null;
    let ctrlDown = false;

    function select(i: number) {
      if (!panel || !panel.cards.length) return;
      panel.index = (i + panel.cards.length) % panel.cards.length;
      panel.cards.forEach((c, j) => c.setAttribute("aria-selected", String(j === panel!.index)));
      panel.cards[panel.index].scrollIntoView({ inline: "nearest", block: "nearest" });
    }

    function close(commit: boolean) {
      if (!panel) return;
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
      const shown = entries.filter((e) => e.key !== "home" || ctx.settings.includeHome);
      entries = shown;
      const uiTheme = gemini.theme();
      const tones = assignBalancedTopicTones(shown.map((e) => e.key));
      const cards = shown.map((e, i) => {
        const tone = tones[i] ?? pickGoogleTopicTone(e.key);
        const cardTheme = uiTheme;
        const isDarkPanel = uiTheme === "dark";
        const isDarkThumb = cardTheme === "dark";
        const labelText = e.key === "home" ? "New chat" : e.title || "Untitled";
        return h(
          "button",
          {
            class: "ggpp-rt-card",
            role: "option",
            type: "button",
            dataset: { tone: tone.id },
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
            h("span", { class: "ggpp-rt-dot", "aria-hidden": "true" }),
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
      const overlay = h("div", { class: "ggpp-rt-overlay" }, shell);
      overlay.addEventListener("mousedown", (ev) => !shell.contains(ev.target as Node) && close(false));
      document.body.append(overlay);
      panel = { overlay, cards, index: 0, moved: false, origin: null };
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
