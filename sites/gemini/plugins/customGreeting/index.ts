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
  "[data-sidenav-island-root], side-navigation-content, nav, [role='navigation'], [role='dialog'], #ggpp-layer, [data-ggpp-own], [data-chat-composer-dock], input-container, [data-testid='vega-consent-bubble'], [data-test-id='vega-consent-bubble'], [data-vega-card-slot], [data-testid='tool-consent-tombstone'], [data-test-id='tool-consent-tombstone'], [data-test-id='generic-action-card'], [data-testid='generic-action-card'], message-content, [data-model-response-turn-id]";

/** Return true only for a real, visible native home-screen greeting heading (never sr-only or nav/dialog headings). */
export function isUsableNativeGreeting(el: Element | null | undefined): el is HTMLElement {
  if (!el || !(el instanceof Object)) return false;
  const h = el as HTMLElement;
  if (h.classList?.contains("ggpp-greeting") || h.hasAttribute?.("data-ggpp-own")) return false;
  if (h.classList?.contains("sr-only") || h.classList?.contains("cdk-visually-hidden")) return false;
  if (h.getAttribute?.("aria-hidden") === "true") return false;
  if (typeof h.closest === "function" && h.closest(EXCLUDED_HEADING_ANCESTOR_SEL)) return false;
  let rawTxt = h.textContent ?? "";
  if (typeof h.cloneNode === "function" && h.querySelector?.("[aria-hidden='true'], [style*='font-variation-settings'], mat-icon, gem-icon, svg")) {
    const clone = h.cloneNode(true) as HTMLElement;
    clone.querySelectorAll?.("[aria-hidden='true'], [style*='font-variation-settings'], mat-icon, gem-icon, svg").forEach((n) => n.remove());
    rawTxt = clone.textContent ?? "";
  }
  const txt = rawTxt.replace(/\s+/g, " ").trim();
  if (!txt || SR_HEADING_RE.test(txt)) return false;
  if (
    typeof h.getBoundingClientRect === "function" &&
    !h.classList?.contains("ggpp-greet-hidden") &&
    h.getAttribute?.("data-ggpp-greet-hidden") !== "1"
  ) {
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
      .ggpp-greet-hidden,
      [data-ggpp-greet-hidden="1"],
      .ggpp-greeting + :is(h1, h2, [role="heading"], .greeting-headline, [class*="greeting-headline" i], [class*="greeting-title" i]):not(.ggpp-greeting) { display: none !important; }
      .ggpp-greeting { margin: 0; text-align: center; white-space: pre-wrap; overflow-wrap: anywhere; }
      .ggpp-greeting.ggpp-clickable { cursor: pointer; user-select: text; }
      .ggpp-greeting.ggpp-greeting-island {
        font: 500 28px/36px "Google Sans Flex", "Google Sans", "Google Sans Text", -apple-system, system-ui, sans-serif;
        color: var(--ggpp-fg, rgb(230, 230, 230));
        letter-spacing: -0.01em;
        margin: 0 auto 24px;
        width: 100%;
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

    const NATIVE_HEADING_SEL = "h1, h2, [role='heading'], .greeting-headline, [class*='greeting-headline' i], [class*='greeting-title' i]";
    const findNativeHeadings = (): HTMLElement[] => {
      const root =
        document.querySelector<HTMLElement>("modular-zero-state") ??
        document.querySelector<HTMLElement>("[data-chat-island-root]") ??
        document.querySelector<HTMLElement>("[data-chat-container]") ??
        document.querySelector<HTMLElement>("main") ??
        document.body;
      if (!root) return [];
      const out: HTMLElement[] = [];
      for (const el of Array.from(root.querySelectorAll<HTMLElement>(NATIVE_HEADING_SEL))) {
        if (!isUsableNativeGreeting(el)) continue;
        out.push(el);
      }
      return out;
    };

    let mutatingGreeting = false;
    const headingMos = new Set<MutationObserver>();
    const withMutationGuard = (fn: () => void) => {
      if (mutatingGreeting) return;
      mutatingGreeting = true;
      try {
        fn();
      } finally {
        for (const mo of headingMos) mo.takeRecords();
        mutatingGreeting = false;
      }
    };

    const hideNative = (el: HTMLElement) => {
      if (el.getAttribute("data-ggpp-greet-hidden") !== "1") el.setAttribute("data-ggpp-greet-hidden", "1");
      if (!el.classList.contains("ggpp-greet-hidden")) el.classList.add("ggpp-greet-hidden");
    };
    const showNative = (el: HTMLElement) => {
      el.removeAttribute("data-ggpp-greet-hidden");
      el.classList.remove("ggpp-greet-hidden");
    };

    let activeView: HTMLElement | null = null;
    const hiddenOriginals = new Set<HTMLElement>();
    const clearHomeGreeting = () => {
      if (activeView) {
        activeView.remove();
        views.delete(activeView);
        activeView = null;
      }
      for (const orig of Array.from(hiddenOriginals)) {
        showNative(orig);
      }
      hiddenOriginals.clear();
    };

    const makeView = (extraClass = "") => {
      const clickable = ctx.settings.mode === "manual" && phrases.length > 1 ? " ggpp-clickable" : "";
      const el = h("h1", {
        class: `ggpp-greeting${extraClass ? ` ${extraClass}` : ""}${clickable}`,
        onclick: () => {
          if (ctx.settings.mode !== "manual" || getSelection()?.toString()) return;
          next();
        },
      });
      views.add(el);
      return el;
    };

    let cachedStyleEl: HTMLElement | null = null;
    let cachedStyleCls = "";
    let cachedTypography: { font: string; color: string; letterSpacing: string; margin: string; textAlign: string } | null = null;
    const FAST_TURN_SEL =
      "user-query, [data-test-id='user-query'], [data-testid='user-query'], [data-testid='user-prompt-content'], [data-test-id='user-prompt-content'], model-response, [data-test-id='model-response'], [data-testid='model-response'], [data-model-response-turn-id]";

    const syncHomeGreeting = () => {
      withMutationGuard(() => {
        const isHome = gemini.route().isHome && !gemini.q(FAST_TURN_SEL);
        if (!isHome) {
          clearHomeGreeting();
          return;
        }

        const natives = findNativeHeadings();
        if (natives.length > 0) {
          const primary = natives[0];
          // Clean up any stale originals no longer in natives
          for (const old of Array.from(hiddenOriginals)) {
            if (!natives.includes(old)) {
              showNative(old);
              hiddenOriginals.delete(old);
            }
          }
          const classes = [...primary.classList]
            .filter((c) => !c.startsWith("ggpp-") && c !== "greeting-headline")
            .join(" ");
          if (cachedStyleEl !== primary || cachedStyleCls !== classes || !cachedTypography) {
            const cs = getComputedStyle(primary);
            cachedStyleEl = primary;
            cachedStyleCls = classes;
            cachedTypography = {
              font: cs.font,
              color: cs.color,
              letterSpacing: cs.letterSpacing,
              margin: cs.margin,
              textAlign: cs.textAlign || "center",
            };
          }
          if (!activeView) {
            activeView = makeView(classes);
          } else {
            const clickable = ctx.settings.mode === "manual" && phrases.length > 1 ? " ggpp-clickable" : "";
            const nextCls = `ggpp-greeting${classes ? ` ${classes}` : ""}${clickable}`;
            if (activeView.className !== nextCls) activeView.className = nextCls;
          }
          Object.assign(activeView.style, cachedTypography);
          for (const n of natives) {
            hideNative(n);
            hiddenOriginals.add(n);
          }
          if (activeView.nextElementSibling !== primary) {
            primary.before(activeView);
          }
          paint();
          return;
        }

        // No native heading (e.g. Island UI Chat mode): unhide any detached originals and mount above composer form.
        for (const old of Array.from(hiddenOriginals)) {
          showNative(old);
          hiddenOriginals.delete(old);
        }
        const ed = gemini.editor();
        const form =
          ed?.closest<HTMLElement>("form") ??
          ed?.closest<HTMLElement>("input-area-v2") ??
          gemini.q<HTMLElement>("[data-chat-composer-dock] form");
        const anchor = form?.previousElementSibling?.classList.contains("ggpp-q-slot")
          ? (form.previousElementSibling as HTMLElement)
          : form;
        if (!anchor || !anchor.parentElement) return;
        if (!activeView) {
          activeView = makeView("ggpp-greeting-island");
        } else {
          const clickable = ctx.settings.mode === "manual" && phrases.length > 1 ? " ggpp-clickable" : "";
          activeView.className = `ggpp-greeting ggpp-greeting-island${clickable}`;
          activeView.removeAttribute("style");
        }
        if (activeView.nextElementSibling !== anchor) {
          anchor.before(activeView);
        }
        paint();
      });
    };

    ctx.cleanup(
      gemini.watch(`${gemini.SEL.greeting}, main :is(h1, h2, [role='heading']):not(.ggpp-greeting), [data-chat-island-root] :is(h1, h2, [role='heading']):not(.ggpp-greeting), [data-chat-container] :is(h1, h2, [role='heading']):not(.ggpp-greeting)`, (el) => {
        syncHomeGreeting();
        if (el.classList.contains("ggpp-greeting")) return;
        // Observe delayed text/class hydration (e.g. Angular lm-fade-in-up-animation or Chat<->Task switch)
        const mo = new MutationObserver(() => {
          if (mutatingGreeting) return;
          syncHomeGreeting();
        });
        headingMos.add(mo);
        mo.observe(el, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: ["class", "style", "aria-hidden"],
        });
        return () => {
          mo.disconnect();
          headingMos.delete(mo);
          syncHomeGreeting();
        };
      }),
    );
    ctx.cleanup(gemini.watch(`${gemini.SEL.editor}, [role='tablist']`, () => syncHomeGreeting()));
    ctx.cleanup(gemini.watch(`${gemini.SEL.userQuery}, ${gemini.SEL.modelResponse}`, () => syncHomeGreeting()));
    ctx.on("gemini:send", () => syncHomeGreeting());
    ctx.on("gemini:response-start", () => syncHomeGreeting());
    document.addEventListener(
      "click",
      (e) => {
        if (!gemini.route().isHome) return;
        const btn = (e.target instanceof Element ? e.target : null)?.closest("button, [role='button'], [role='tab']");
        if (!btn) return;
        const jslog = (btn.getAttribute("jslog") ?? "").trim();
        let rawBtnText = btn.textContent ?? "";
        if (typeof btn.cloneNode === "function" && btn.querySelector?.("[aria-hidden='true'], [style*='font-variation-settings'], mat-icon, gem-icon, svg")) {
          const clone = btn.cloneNode(true) as HTMLElement;
          clone.querySelectorAll?.("[aria-hidden='true'], [style*='font-variation-settings'], mat-icon, gem-icon, svg").forEach((n) => n.remove());
          rawBtnText = clone.textContent ?? "";
        }
        if (
          jslog.startsWith("370079;") ||
          jslog.startsWith("370080;") ||
          /^(?:chat|task|tasks|assign|聊天|對話|对话|任务|任務)$/i.test(rawBtnText.replace(/\s+/g, " ").trim())
        ) {
          ctx.setTimeout(syncHomeGreeting, 60);
          ctx.setTimeout(syncHomeGreeting, 250);
        }
      },
      { capture: true, signal: ctx.signal },
    );
    ctx.cleanup(() => withMutationGuard(clearHomeGreeting));

    if (index < 0 || ctx.settings.mode === "refresh") next();
    syncHomeGreeting();
    ctx.setTimeout(syncHomeGreeting, 400);
    const scheduleHomeGreetingSettle = () => {
      syncHomeGreeting();
      for (const ms of [120, 300, 650, 1100]) {
        ctx.setTimeout(() => {
          if (gemini.route().isHome) syncHomeGreeting();
        }, ms);
      }
    };
    ctx.on("gemini:route", ({ route, prev }) => {
      if (ctx.settings.mode === "refresh" && route.isHome && !prev.isHome) next();
      else paint();
      if (route.isHome) scheduleHomeGreetingSettle();
      else syncHomeGreeting();
    });
    ctx.on("gemini:new-chat", () => {
      if (ctx.settings.mode === "refresh") next();
      else paint();
      scheduleHomeGreetingSettle();
    });
    if (ctx.settings.mode === "interval" && phrases.length > 1) {
      ctx.setInterval(() => gemini.route().isHome && !document.hidden && next(), ctx.settings.intervalSec * 1000);
    }
  },
});
