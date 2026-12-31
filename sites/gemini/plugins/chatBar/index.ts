import { definePlugin } from "../../shims/types";
import { h, icon } from "../../../../src/lib/dom";
import type { GeminiApi } from "../gemini";
import { placeComposerChatBar } from "./placeComposerChatBar";

/** A button slot in Gemini's composer toolbar that other plugins fill. */

export interface ChatBarButton {
  id: string;
  icon: string[];
  title: string;
  order?: number;
  onClick(e: MouseEvent, button: HTMLElement): void;
  /** Re-evaluated whenever the bar re-renders or refresh() is called. */
  active?: () => boolean;
  /** Optional text next to the icon (e.g. a counter). */
  text?: () => string;
  /** Custom icon node (re-rendered on refresh); replaces `icon`. */
  render?: () => Node;
  /** When true, omits `data-ggpp-tooltip` so the plugin can render its own custom hover preview. */
  usesOwnTooltip?: boolean | (() => boolean);
}

export interface ChatBarApi {
  register(b: ChatBarButton): () => void;
  refresh(): void;
}


export default definePlugin({
  id: "chatBar",
  name: "Composer Buttons",
  description: "Lets plugins add buttons to the message box toolbar.",
  tags: [],
  required: true,
  hidden: true,
  dependencies: ["gemini"],
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const buttons = new Map<string, ChatBarButton>();
    const bars = new Set<HTMLElement>();

    ctx.css(`
      .ggpp-chatbar { display: inline-flex; align-items: center; flex-shrink: 0; gap: 2px; margin-inline: 4px; pointer-events: auto; position: relative; z-index: 2; }
      .ggpp-chatbar:empty { display: none; }
      .ggpp-chatbar-btn {
        all: unset; pointer-events: auto; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; gap: 4px;
        min-width: 36px; height: 36px; padding: 0 8px; border-radius: 18px; cursor: pointer;
        color: var(--gem-sys-color--on-surface-variant, var(--ggpp-fg-2, #9aa0a6)); font: 500 13px/1 "Google Sans", sans-serif;
      }
      .ggpp-chatbar-btn > * { pointer-events: none; }
      .ggpp-chatbar-btn:hover, .ggpp-chatbar-btn.ggpp-active { background: rgb(127 127 127 / 14%); }
      .ggpp-chatbar-btn:focus-visible { outline: 2px solid var(--ggpp-accent, #0b57d0); }
      .ggpp-chatbar-btn span:empty { display: none; }
      /* React + StyleX Island composer dock: expand the trailing grid track to fit .ggpp-chatbar + action button cleanly. */
      [data-chat-composer-dock] form > div[data-ggpp-has-chatbar="1"] {
        grid-template-columns: auto minmax(0, 1fr) auto !important;
      }
      [data-chat-composer-dock] form > div[data-ggpp-has-chatbar="1"] > :is(div, span):last-child {
        display: flex !important;
        flex-direction: row !important;
        width: auto !important;
        min-width: 44px;
        align-items: center;
        gap: 2px;
      }
      /* Align Island UI composer button colors with native controls (dark rgb(230, 230, 230), light on-surface). */
      [data-chat-composer-dock] .ggpp-chatbar-btn {
        color: var(--ggpp-fg, #1f1f1f);
      }
      :root[data-ggpp-theme="dark"] [data-chat-composer-dock] .ggpp-chatbar-btn,
      body.dark-theme [data-chat-composer-dock] .ggpp-chatbar-btn,
      html.dark-theme [data-chat-composer-dock] .ggpp-chatbar-btn,
      html[data-color-scheme="dark"] [data-chat-composer-dock] .ggpp-chatbar-btn,
      [data-root-style="dark"] [data-chat-composer-dock] .ggpp-chatbar-btn {
        color: rgb(230, 230, 230);
      }
      @media (max-width: 560px) {
        .ggpp-chatbar { margin-inline: 1px; gap: 0; }
        .ggpp-chatbar-btn { min-width: 30px; height: 30px; padding: 0 5px; }
        .ggpp-chatbar-btn .ggpp-chatbar-label { display: none; }
      }
    `);

    function syncBarHostState(bar: HTMLElement) {
      const hasItems = (bar.childElementCount ?? bar.childNodes?.length ?? 0) > 0;
      if (hasItems) bar.setAttribute?.("data-ggpp-nonempty", "1");
      else bar.removeAttribute?.("data-ggpp-nonempty");
      const formRow = bar.closest?.("[data-chat-composer-dock] form > div");
      if (formRow) {
        if (hasItems) formRow.setAttribute?.("data-ggpp-has-chatbar", "1");
        else formRow.removeAttribute?.("data-ggpp-has-chatbar");
      }
    }

    function render(bar: HTMLElement) {
      const list = [...buttons.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      bar.replaceChildren(
        ...list.map((b) => {
          const tip = typeof b.title === "string" ? b.title : "";
          const usesOwnTooltip =
            typeof b.usesOwnTooltip === "function"
              ? b.usesOwnTooltip()
              : (b.usesOwnTooltip ?? b.id === "usageDisplay");
          const el = h(
            "button",
            {
              class: `ggpp-chatbar-btn${b.active?.() ? " ggpp-active" : ""}`,
              type: "button",
              ...(usesOwnTooltip
                ? {}
                : { "data-ggpp-tooltip": tip, "data-ggpp-tooltip-pos": "above" }),
              "aria-label": tip.replace(/\s*\n+\s*/g, " "),
              dataset: { ggppButton: b.id },
              onclick: (e: MouseEvent) => {
                e.preventDefault();
                e.stopPropagation();
                try {
                  b.onClick(e, el);
                } catch (err) {
                  ctx.log.error(`button ${b.id} failed`, err);
                }
              },
            },
            b.render ? b.render() : icon(b.icon, 20),
            h("span", { class: "ggpp-chatbar-label" }, b.text?.() ?? ""),
          );
          return el;
        }),
      );
      syncBarHostState(bar);
    }

    const refresh = () => bars.forEach(render);

    // One bar per composer, kept next to the model picker even when Angular re-renders the toolbar.
    ctx.cleanup(
      gemini.watch(gemini.SEL.composer, (composer) => {
        if (composer.parentElement?.closest(gemini.SEL.composer)) return;
        const bar = h("div", { class: "ggpp-chatbar" });
        const place = () => {
          placeComposerChatBar(bar, composer);
          syncBarHostState(bar);
        };
        place();
        bars.add(bar);
        render(bar);
        let placeRaf = 0;
        const schedulePlace = () => {
          if (placeRaf) return;
          if (typeof requestAnimationFrame === "function") {
            placeRaf = requestAnimationFrame(() => {
              placeRaf = 0;
              if (composer.isConnected) place();
            });
          } else {
            place();
          }
        };
        const EDITOR_INNER_SEL = "[data-lexical-editor], [data-test-id='prompt-input'], [data-testid='prompt-input'], .ql-editor";
        const isOwnToolbarNode = (node: Node): boolean => {
          const el = node.nodeType === 1 ? (node as Element) : null;
          return !!el && (el === bar || !!el.classList?.contains("ggpp-ms") || !!el.closest?.(".ggpp-chatbar, .ggpp-ms"));
        };
        const mo = new MutationObserver((records) => {
          let relevant = false;
          for (const r of records) {
            const target = r.target;
            if (bar.contains(target)) continue;
            const targetEl = target.nodeType === 1 ? (target as Element) : target.parentElement;
            if (targetEl?.closest?.(EDITOR_INNER_SEL) || targetEl?.closest?.(".ggpp-ms")) continue;
            if (r.type === "childList") {
              const changed = [...Array.from(r.addedNodes), ...Array.from(r.removedNodes)];
              if (changed.length > 0 && changed.every(isOwnToolbarNode)) continue;
            }
            relevant = true;
            break;
          }
          if (relevant) schedulePlace();
        });
        mo.observe(composer, { childList: true, subtree: true });
        const doc = composer.ownerDocument ?? document;
        const headerWatch =
          doc.querySelector("top-bar-actions")?.parentElement ??
          doc.querySelector("bard-mode-switcher")?.parentElement ??
          doc.querySelector("[data-testid='chat-mobile-header'], [data-test-id='chat-mobile-header']")?.parentElement ??
          doc.querySelector(gemini.SEL.topBar) ??
          doc.querySelector(gemini.SEL.modeButton)?.parentElement ??
          null;
        if (headerWatch && headerWatch !== doc.body && headerWatch !== composer && !composer.contains(headerWatch)) {
          try {
            mo.observe(headerWatch, { childList: true, subtree: true });
          } catch {
            /* ignore disconnected or duplicate observe targets */
          }
        }
        return () => {
          if (placeRaf && typeof cancelAnimationFrame === "function") {
            cancelAnimationFrame(placeRaf);
            placeRaf = 0;
          }
          mo.disconnect();
          bars.delete(bar);
          bar.remove();
        };
      }),
    );
    ctx.cleanup(() => {
      bars.forEach((b) => b.remove());
      bars.clear();
    });

    ctx.provide("chatBar", {
      register(b) {
        buttons.set(b.id, b);
        refresh();
        return () => {
          buttons.delete(b.id);
          refresh();
        };
      },
      refresh,
    } satisfies ChatBarApi);
  },
});
