import { definePlugin } from "../../shims/types";
import { coerceListSetting } from "../../runtime";
import { h } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";

/** Your own rotating greetings on the Gemini home screen (and optionally the message box placeholder). */

export const DEFAULT_GREETING_PHRASES = [
  "Ask not what your country can do for you — ask what you can do for your country.",
  "It always seems impossible until it is done.",
  "The best way to predict the future is to create it.",
] as const;

const LEGACY_OVERWRITTEN_PHRASES = [
  "Stay hungry, stay foolish.",
  "The best way to predict the future is to invent it.",
  "Simplicity is the ultimate sophistication.",
] as const;

export function isLegacyOverwrittenGreetingPhrases(phrases: readonly string[]): boolean {
  return (
    phrases.length === LEGACY_OVERWRITTEN_PHRASES.length &&
    phrases.every((phrase, idx) => phrase === LEGACY_OVERWRITTEN_PHRASES[idx])
  );
}


const SR_HEADING_RE = /^(?:conversation with gemini|和\s*gemini\s*的[对對][话話]|与\s*gemini\s*的[对對][话話])$/i;
const EXCLUDED_HEADING_ANCESTOR_SEL =
  "[data-sidenav-island-root], side-navigation-content, nav, [role='navigation'], [role='dialog'], #ggpp-layer, [data-chat-composer-dock], input-container";

/** Return true only for a real, visible native home-screen greeting heading (never sr-only or nav/dialog headings). */
export function isUsableNativeGreeting(el: Element | null | undefined): el is HTMLElement {
  if (!el || !(el instanceof Object)) return false;
  const h = el as HTMLElement;
  if (h.classList?.contains("ggpp-greeting")) return false;
  if (h.classList?.contains("sr-only") || h.classList?.contains("cdk-visually-hidden")) return false;
  if (h.getAttribute?.("aria-hidden") === "true") return false;
  if (typeof h.closest === "function" && h.closest(EXCLUDED_HEADING_ANCESTOR_SEL)) return false;
  const txt = (h.textContent ?? "").replace(/\s+/g, " ").trim();
  if (!txt || SR_HEADING_RE.test(txt)) return false;
  if (typeof h.getBoundingClientRect === "function" && !h.classList?.contains("ggpp-greet-hidden")) {
    const r = h.getBoundingClientRect();
    if (r && r.width <= 1 && r.height <= 1) return false;
  }
  return true;
}

export default definePlugin({
  id: "customGreeting",
  name: "CustomGreeting",
  description: "Replace the home greeting with your own phrases, rotating per visit, on a timer, or on click.",
  tags: ["Appearance"],
  icon: I.message,
  updated: "2026-12-13",
  dependencies: ["gemini"],
  settings: {
    phrases: {
      type: "list",
      label: "Phrases",
      description: "One greeting per row. Empty keeps Gemini's own.",
      placeholder: "What are we making today?",
      default: [...DEFAULT_GREETING_PHRASES],
    },
    mode: {
      type: "select",
      label: "Rotate",
      description: "When the greeting changes to the next phrase.",
      default: "refresh",
      options: [
        { value: "refresh", label: "Each visit to home" },
        { value: "interval", label: "On a timer" },
        { value: "manual", label: "When I click it" },
      ],
    },
    order: {
      type: "select",
      label: "Order",
      default: "sequential",
      options: [
        { value: "sequential", label: "Sequential" },
        { value: "random", label: "Random" },
      ],
    },
    intervalSec: { type: "number", label: "Timer", description: "Seconds between changes.", default: 10, min: 1, max: 3600, unit: "s", showIf: (v) => v.mode === "interval" },
    placeholder: { type: "boolean", label: "Message box placeholder", description: "Also show the current phrase as the message box placeholder.", default: false },
  },
  async start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    let phrases = coerceListSetting(ctx.settings.phrases).map((p) => p.trim()).filter(Boolean);
    if (isLegacyOverwrittenGreetingPhrases(phrases)) {
      phrases = [...DEFAULT_GREETING_PHRASES];
      ctx.settings.phrases = [...DEFAULT_GREETING_PHRASES];
    }
    if (!phrases.length) return;
    let index = await ctx.data.get("index", -1);

    ctx.css(`
      .ggpp-greet-hidden { display: none !important; }
      .ggpp-greeting { margin: 0; text-align: center; white-space: pre-wrap; overflow-wrap: anywhere; }
      .ggpp-greeting.ggpp-clickable { cursor: pointer; user-select: text; }
      .ggpp-greeting.ggpp-greeting-island {
        font: 500 28px/36px "Google Sans Flex", "Google Sans", "Google Sans Text", -apple-system, system-ui, sans-serif;
        color: var(--ggpp-fg, rgb(230, 230, 230));
        letter-spacing: -0.01em;
        margin: 0 auto 24px;
        max-width: 660px;
        padding: 0 16px;
        box-sizing: border-box;
      }
    `);

    const next = () => {
      if (phrases.length === 1) index = 0;
      else if (ctx.settings.order === "random") {
        let n = index;
        while (n === index) n = Math.floor(Math.random() * phrases.length);
        index = n;
      } else index = (index + 1) % phrases.length;
      void ctx.data.set("index", index);
      paint();
    };

    const views = new Set<HTMLElement>();
    const lexicalPlaceholders = new Set<HTMLElement>();

    function findLexicalPlaceholder(ed: HTMLElement): HTMLElement | null {
      const parent = ed.parentElement;
      if (!parent) return null;
      const explicit = parent.querySelector<HTMLElement>(":scope > [data-ggpp-lexical-placeholder], :scope > [data-lexical-placeholder]");
      if (explicit && explicit !== ed) return explicit;
      const ariaPh = (ed.dataset.ggppAriaPlaceholder ?? ed.getAttribute("aria-placeholder") ?? "").trim();
      for (const child of Array.from(parent.children)) {
        if (child === ed || !(child instanceof HTMLElement)) continue;
        if (child.matches("button, input, textarea, [contenteditable]")) continue;
        const txt = (child.textContent ?? "").trim();
        if (!txt) continue;
        if (ariaPh && txt === ariaPh) return child;
        if (child.getAttribute("aria-hidden") === "true" || getComputedStyle(child).pointerEvents === "none") return child;
      }
      return null;
    }

    function applyPlaceholder(text: string) {
      const ed = gemini.editor();
      if (!ed) return;
      if (ed.getAttribute("data-lexical-editor") === "true") {
        if (ed.dataset.ggppAriaPlaceholder === undefined) {
          ed.dataset.ggppAriaPlaceholder = ed.getAttribute("aria-placeholder") ?? "";
        }
        if (ed.getAttribute("aria-placeholder") !== text) {
          ed.setAttribute("aria-placeholder", text);
        }
        const phEl = findLexicalPlaceholder(ed);
        if (phEl) {
          if (phEl.dataset.ggppLexicalPlaceholder === undefined) {
            phEl.dataset.ggppLexicalPlaceholder = phEl.textContent ?? "";
          }
          if (phEl.textContent !== text) phEl.textContent = text;
          lexicalPlaceholders.add(phEl);
        }
        return;
      }
      if (ed.dataset.placeholder !== text) {
        ed.dataset.ggppPlaceholder ??= ed.dataset.placeholder ?? "";
        ed.dataset.placeholder = text;
      }
    }

    function paint() {
      const text = phrases[Math.max(0, index) % phrases.length];
      views.forEach((v) => (v.textContent = text));
      if (ctx.settings.placeholder) applyPlaceholder(text);
    }

    ctx.cleanup(
      gemini.watch(gemini.SEL.greeting, (orig) => {
        let view: HTMLElement | null = null;
        let mo: MutationObserver | null = null;
        const mount = () => {
          if (view || !orig.isConnected) return;
          if (!isUsableNativeGreeting(orig) || orig.previousElementSibling?.classList.contains("ggpp-greeting")) return;
          mo?.disconnect();
          mo = null;
          const classes = [...orig.classList].filter((c) => !c.startsWith("ggpp-") && c !== "greeting-headline").join(" ");
          view = h("h1", {
            class: `ggpp-greeting ${classes}${ctx.settings.mode === "manual" && phrases.length > 1 ? " ggpp-clickable" : ""}`,
            onclick: () => {
              if (ctx.settings.mode !== "manual" || getSelection()?.toString()) return;
              next();
            },
          });
          // Look like Gemini's heading without reusing its class.
          const cs = getComputedStyle(orig);
          Object.assign(view.style, { font: cs.font, color: cs.color, letterSpacing: cs.letterSpacing, margin: cs.margin });
          orig.classList.add("ggpp-greet-hidden");
          orig.before(view);
          views.add(view);
          paint();
        };
        mount();
        if (!view && !orig.classList.contains("ggpp-greeting")) {
          // Angular/React may mount an empty or 0x0 <h1> first and hydrate text ("Toss me your next task") a tick later.
          mo = new MutationObserver(() => {
            mount();
            syncIslandGreeting();
          });
          mo.observe(orig, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "style", "aria-hidden"] });
          ctx.setTimeout(() => {
            mount();
            syncIslandGreeting();
          }, 180);
        }
        return () => {
          mo?.disconnect();
          mo = null;
          if (view) {
            view.remove();
            views.delete(view);
            view = null;
          }
          orig.classList.remove("ggpp-greet-hidden");
        };
      }),
    );
    if (ctx.settings.placeholder) {
      ctx.cleanup(
        gemini.watch(gemini.SEL.editor, () => {
          paint();
        }),
      );
    }
    ctx.cleanup(() => {
      const ed = gemini.editor();
      if (ed?.dataset.ggppPlaceholder !== undefined) {
        ed.dataset.placeholder = ed.dataset.ggppPlaceholder;
        delete ed.dataset.ggppPlaceholder;
      }
      if (ed?.dataset.ggppAriaPlaceholder !== undefined) {
        const origAria = ed.dataset.ggppAriaPlaceholder;
        if (origAria) ed.setAttribute("aria-placeholder", origAria);
        else ed.removeAttribute("aria-placeholder");
        delete ed.dataset.ggppAriaPlaceholder;
      }
      for (const phEl of lexicalPlaceholders) {
        if (phEl.dataset.ggppLexicalPlaceholder !== undefined) {
          phEl.textContent = phEl.dataset.ggppLexicalPlaceholder;
          delete phEl.dataset.ggppLexicalPlaceholder;
        }
      }
      lexicalPlaceholders.clear();
    });

    // Unified New Chat greeting sync (covers Island UI Chat/Task modes and Classic Angular UI Task/custom headings):
    // - When a visible native heading (<h1>, <h2>, [role="heading"]) exists (e.g. "Let's cross something off your list"),
    //   hide it and mount our styled replacement right before it.
    // - When no native heading exists (e.g. Island UI Chat mode "Ask Gemini"), mount .ggpp-greeting-island above the composer form.
    const findNativeHeading = (): HTMLElement | null => {
      const roots = [
        document.querySelector("modular-zero-state"),
        document.querySelector("[data-chat-island-root]"),
        document.querySelector("[data-chat-container]"),
        document.querySelector("main"),
        document.body,
      ].filter((el): el is HTMLElement => !!el);
      const seen = new Set<Element>();
      for (const root of roots) {
        for (const el of Array.from(root.querySelectorAll<HTMLElement>("h1, h2, [role='heading'], [class*='greeting-headline' i], [class*='greeting-title' i]"))) {
          if (seen.has(el)) continue;
          seen.add(el);
          if (!isUsableNativeGreeting(el)) continue;
          return el;
        }
      }
      return null;
    };

    let islandView: HTMLElement | null = null;
    let islandHiddenOrig: HTMLElement | null = null;
    const clearIslandGreeting = () => {
      if (islandView) {
        islandView.remove();
        views.delete(islandView);
        islandView = null;
      }
      if (islandHiddenOrig) {
        islandHiddenOrig.classList.remove("ggpp-greet-hidden");
        islandHiddenOrig = null;
      }
    };
    const syncIslandGreeting = () => {
      const isHome = gemini.route().isHome && gemini.messages().length === 0;
      if (!isHome) {
        clearIslandGreeting();
        return;
      }
      const hasManagedNative = Array.from(document.querySelectorAll<HTMLElement>(gemini.SEL.greeting)).some(
        (el) => isUsableNativeGreeting(el) && el !== islandHiddenOrig && !!el.previousElementSibling?.classList.contains("ggpp-greeting"),
      );
      if (hasManagedNative) {
        clearIslandGreeting();
        return;
      }
      const nativeHeading = findNativeHeading();
      if (nativeHeading) {
        if (nativeHeading.previousElementSibling?.classList.contains("ggpp-greeting") && nativeHeading !== islandHiddenOrig) {
          clearIslandGreeting();
          return;
        }
        if (islandHiddenOrig && islandHiddenOrig !== nativeHeading) {
          islandHiddenOrig.classList.remove("ggpp-greet-hidden");
        }
        const cs = getComputedStyle(nativeHeading);
        if (!islandView) {
          islandView = h("h1", {
            class: `ggpp-greeting${ctx.settings.mode === "manual" && phrases.length > 1 ? " ggpp-clickable" : ""}`,
            onclick: () => {
              if (ctx.settings.mode !== "manual" || getSelection()?.toString()) return;
              next();
            },
          });
          views.add(islandView);
        } else {
          islandView.classList.remove("ggpp-greeting-island");
        }
        Object.assign(islandView.style, { font: cs.font, color: cs.color, letterSpacing: cs.letterSpacing, margin: cs.margin });
        nativeHeading.classList.add("ggpp-greet-hidden");
        islandHiddenOrig = nativeHeading;
        if (islandView.nextElementSibling !== nativeHeading) {
          nativeHeading.before(islandView);
        }
        paint();
        return;
      }
      if (islandHiddenOrig) {
        islandHiddenOrig.classList.remove("ggpp-greet-hidden");
        islandHiddenOrig = null;
      }
      const ed = gemini.editor();
      const form = ed?.closest<HTMLElement>("form") ?? ed?.closest<HTMLElement>("input-area-v2") ?? gemini.q<HTMLElement>("[data-chat-composer-dock] form");
      const anchor = form?.previousElementSibling?.classList.contains("ggpp-q-slot")
        ? (form.previousElementSibling as HTMLElement)
        : form;
      if (!anchor || !anchor.parentElement) return;
      if (!islandView) {
        islandView = h("h1", {
          class: `ggpp-greeting ggpp-greeting-island${ctx.settings.mode === "manual" && phrases.length > 1 ? " ggpp-clickable" : ""}`,
          onclick: () => {
            if (ctx.settings.mode !== "manual" || getSelection()?.toString()) return;
            next();
          },
        });
        views.add(islandView);
      } else {
        islandView.classList.add("ggpp-greeting-island");
        islandView.removeAttribute("style");
      }
      if (islandView.nextElementSibling !== anchor) {
        anchor.before(islandView);
      }
      paint();
    };
    ctx.cleanup(
      gemini.watch(gemini.SEL.editor, () => {
        syncIslandGreeting();
      }),
    );
    ctx.cleanup(
      gemini.watch("main :is(h1, h2, [role='heading']):not(.ggpp-greeting)", () => {
        syncIslandGreeting();
      }),
    );
    ctx.cleanup(
      gemini.watch(`${gemini.SEL.userQuery}, ${gemini.SEL.modelResponse}`, () => {
        syncIslandGreeting();
      }),
    );
    ctx.on("gemini:send", () => syncIslandGreeting());
    ctx.on("gemini:response-start", () => syncIslandGreeting());
    // Re-sync after Chat <-> Task mode switches or delayed Angular/React zero-state heading hydration.
    document.addEventListener(
      "click",
      (e) => {
        if (!gemini.route().isHome) return;
        const btn = (e.target instanceof Element ? e.target : null)?.closest("button, [role='button']");
        if (!btn) return;
        const txt = (btn.textContent ?? "").trim();
        if (/^(?:chat|task|tasks|assign|聊天|任务|任務)$/i.test(txt)) {
          ctx.setTimeout(syncIslandGreeting, 80);
          ctx.setTimeout(syncIslandGreeting, 300);
        }
      },
      { capture: true, signal: ctx.signal },
    );
    ctx.setInterval(() => {
      if (!document.hidden && gemini.route().isHome && gemini.messages().length === 0) {
        syncIslandGreeting();
      }
    }, 800);
    ctx.cleanup(clearIslandGreeting);

    if (index < 0 || ctx.settings.mode === "refresh") next();
    syncIslandGreeting();
    ctx.on("gemini:route", ({ route, prev }) => {
      if (ctx.settings.mode === "refresh" && route.isHome && !prev.isHome) next();
      else paint();
      syncIslandGreeting();
    });
    if (ctx.settings.mode === "interval" && phrases.length > 1) {
      ctx.setInterval(() => gemini.route().isHome && !document.hidden && next(), ctx.settings.intervalSec * 1000);
    }
  },
});
