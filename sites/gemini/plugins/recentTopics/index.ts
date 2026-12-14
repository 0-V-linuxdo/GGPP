import { definePlugin } from "../../shims/types";
import { h } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { preview, truncate } from "../../../../src/lib/text";
import type { GeminiApi } from "../gemini";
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
  darkAccent: string;
  lightThumb: string;
  darkThumb: string;
  lightBubble: string;
  darkBubble: string;
}

/** Official Google Workspace / Material 3 four-color tonal palette (Blue, Red, Yellow, Green). */
export const GOOGLE_TOPIC_PALETTE: readonly GoogleTopicTone[] = [
  {
    id: "blue",
    lightAccent: "#1a73e8",
    darkAccent: "#8ab4f8",
    lightThumb: "#e8f0fe",
    darkThumb: "#1c2838",
    lightBubble: "#d2e3fc",
    darkBubble: "#27384f",
  },
  {
    id: "red",
    lightAccent: "#d93025",
    darkAccent: "#f28b82",
    lightThumb: "#fce8e6",
    darkThumb: "#332123",
    lightBubble: "#fad2cf",
    darkBubble: "#472d30",
  },
  {
    id: "yellow",
    lightAccent: "#f9ab00",
    darkAccent: "#fdd663",
    lightThumb: "#fef7e0",
    darkThumb: "#322b1b",
    lightBubble: "#feefc3",
    darkBubble: "#463c25",
  },
  {
    id: "green",
    lightAccent: "#1e8e3e",
    darkAccent: "#81c995",
    lightThumb: "#e6f4ea",
    darkThumb: "#1c2e23",
    lightBubble: "#ceead6",
    darkBubble: "#264031",
  },
] as const;

const TRIGGER_CODES = new Set(["Backquote", "IntlBackslash"]);
const TRIGGER_CHARS = new Set(["`", "~", "·", "｀", "～"]);
const BAD_TITLES = /^(gemini|google gemini|new chat|recent|chats?|history)$/i;

export function pickGoogleTopicTone(key: string): GoogleTopicTone {
  if (key === "home") return GOOGLE_TOPIC_PALETTE[0];
  const hash = [...key].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return GOOGLE_TOPIC_PALETTE[hash % GOOGLE_TOPIC_PALETTE.length];
}

export default definePlugin({
  id: "recentTopics",
  name: "RecentTopics",
  description: "Hold Ctrl and press ` to flip between recently opened chats, like Alt-Tab.",
  tags: ["Navigation"],
  icon: I.grid,
  enabledByDefault: true,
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
    const max = Number(ctx.settings.maxRecent);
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

    const keyOf = () => gemini.route().conversationId ?? (gemini.route().isHome ? "home" : null);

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
      const prev = entries.find((e) => e.key === key);
      const title = key === "home" ? "New chat" : gemini.title();
      const entry: Entry = { ...prev, key, at: Date.now(), title: !BAD_TITLES.test(title) ? title : (prev?.title ?? "Untitled") };
      if (key !== "home") snapshot(entry);
      entries = [entry, ...entries.filter((e) => e.key !== key)].slice(0, max);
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
      .ggpp-rt-panel {
        display: flex; gap: 10px; max-width: calc(100vw - 24px); overflow-x: auto; scrollbar-width: none; padding: 12px;
        border: 1px solid var(--gem-sys-color--outline-variant, var(--ggpp-border-soft)); border-radius: 20px;
        background: var(--gem-sys-color--surface-container, var(--ggpp-surface)); box-shadow: var(--ggpp-shadow);
        animation: ggpp-fade .09s;
      }
      .ggpp-rt-card {
        all: unset; box-sizing: border-box; flex: none; width: clamp(140px, calc((100vw - 68px) / 5), 208px); padding: 8px;
        border: 1.5px solid transparent; border-radius: 14px; cursor: pointer;
        color: var(--gem-sys-color--on-surface, var(--ggpp-fg));
        transition: background .12s, border-color .12s, box-shadow .12s;
      }
      .ggpp-rt-card:hover { background: var(--ggpp-hover); }
      .ggpp-rt-card[aria-selected="true"] {
        border-color: var(--acc);
        box-shadow: 0 0 0 1px var(--acc);
        background: color-mix(in srgb, var(--acc) 10%, transparent);
      }
      .ggpp-rt-thumb {
        aspect-ratio: 16 / 9; border-radius: 10px; padding: 8px; overflow: hidden; display: flex; flex-direction: column; gap: 6px;
        background: var(--rt-thumb); font-size: 11px; line-height: 14px;
      }
      .ggpp-rt-u { align-self: flex-end; max-width: 78%; padding: 4px 8px; border-radius: 14px 14px 4px 14px; background: var(--rt-bubble); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
      .ggpp-rt-m { max-width: 94%; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
      .ggpp-rt-thumb[data-theme="light"] .ggpp-rt-u { color: #1f1f1f; }
      .ggpp-rt-thumb[data-theme="light"] .ggpp-rt-m { color: #444746; }
      .ggpp-rt-thumb[data-theme="dark"] .ggpp-rt-u { color: #e8eaed; }
      .ggpp-rt-thumb[data-theme="dark"] .ggpp-rt-m { color: #c4c7c5; }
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
      .ggpp-rt-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--acc); }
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
      if (!target || target.key === keyOf()) return;
      const base = gemini.newChatUrl();
      gemini.navigate(target.key === "home" ? base : `${base}/${target.key}`);
    }
    ctx.cleanup(() => close(false));

    function open(backwards: boolean) {
      record();
      syncWithSidebar();
      const shown = entries.filter((e) => e.key !== "home" || ctx.settings.includeHome);
      entries = shown;
      const uiTheme = gemini.theme();
      const cards = shown.map((e, i) => {
        const tone = pickGoogleTopicTone(e.key);
        const cardTheme = (e.user || e.model ? e.theme : undefined) ?? uiTheme;
        const isDarkPanel = uiTheme === "dark";
        const isDarkThumb = cardTheme === "dark";
        const labelText = e.key === "home" ? "New chat" : e.title || "Untitled";
        return h(
          "button",
          {
            class: "ggpp-rt-card",
            role: "option",
            type: "button",
            style: {
              "--acc": isDarkPanel ? tone.darkAccent : tone.lightAccent,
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
      const overlay = h("div", { class: "ggpp-rt-overlay" }, list);
      overlay.addEventListener("mousedown", (ev) => !list.contains(ev.target as Node) && close(false));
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
