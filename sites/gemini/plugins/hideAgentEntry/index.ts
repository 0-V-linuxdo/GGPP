import { isStreamingOrEditorNode } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { definePlugin } from "../../shims/types";
import type { GeminiApi } from "../gemini";

/**
 * Hide Gemini's New-Chat Agent takeover entry:
 * 1. The 3D colorful sparkle/squish emblem above the home greeting (`[data-test-id="takeover-squish"]` / `.greeting-squish`).
 * 2. The `"Let's get started"` Agent CTA pill button below the greeting (`[data-test-id="zero-state-takeover-greeting-cta-button"]` / VE `388490` / `.greeting-cta-wrapper`).
 *
 * Scoped strictly to the New-Chat zero-state above the composer so `.ggpp-greeting`,
 * native greetings (`<h1>`), the normal 40×40 inline aurora icon, the composer,
 * and the `Chat | Task` mode toggle remain completely intact.
 */

export const AGENT_ENTRY_ATTR = "data-ggpp-hide-agent-entry";
export const AGENT_ENTRY_WRAP_ATTR = "data-ggpp-hide-agent-entry-wrap";
export const AGENT_CTA_VE_JSLOG_PREFIX = "388490;";

export const AGENT_CTA_LABEL_RE =
  /^(?:let['’]?s\s+get\s+started|try\s+(?:your\s+new\s+)?agent|open\s+agent|開始使用|开始使用|試用\s*agent|试用\s*agent|體驗全新\s*agent|体验全新\s*agent)$/i;

export const AGENT_ENTRY_KEEP_ATTR = "data-ggpp-agent-keep";

const ZERO_STATE_SCOPE =
  ":is(modular-zero-state, [data-chat-island-root][data-ggpp-zero-state='1'], [data-chat-container][data-ggpp-zero-state='1'])";

const SAFE_NOT_CHROME = `:not([${AGENT_ENTRY_KEEP_ATTR}="1"])`;

export const HIDE_AGENT_ENTRY_CSS = `
[${AGENT_ENTRY_ATTR}="1"],
[${AGENT_ENTRY_WRAP_ATTR}="1"],
[data-test-id="takeover-squish"]${SAFE_NOT_CHROME},
[data-testid="takeover-squish"]${SAFE_NOT_CHROME},
[data-test-id="zero-state-takeover-greeting"] :is([data-testid="squish"], [data-test-id="squish"])${SAFE_NOT_CHROME},
[data-testid="zero-state-takeover-greeting"] :is([data-testid="squish"], [data-test-id="squish"])${SAFE_NOT_CHROME},
[data-test-id="zero-state-takeover-greeting-cta-button"]${SAFE_NOT_CHROME},
[data-testid="zero-state-takeover-greeting-cta-button"]${SAFE_NOT_CHROME},
[data-test-id="zero-state-takeover-greeting"] button[data-takeover-touch-guard],
[data-testid="zero-state-takeover-greeting"] button[data-takeover-touch-guard],
[data-test-id="zero-state-takeover-greeting"] button[jslog^="${AGENT_CTA_VE_JSLOG_PREFIX}"],
[data-testid="zero-state-takeover-greeting"] button[jslog^="${AGENT_CTA_VE_JSLOG_PREFIX}"],
[data-zero-state-takeover-stage]${SAFE_NOT_CHROME},
zero-state-takeover-greeting .greeting-squish${SAFE_NOT_CHROME},
zero-state-takeover-greeting .greeting-cta-wrapper${SAFE_NOT_CHROME},
zero-state-takeover-greeting gem-button.greeting-cta${SAFE_NOT_CHROME},
zero-state-takeover-greeting button[jslog^="${AGENT_CTA_VE_JSLOG_PREFIX}"],
${ZERO_STATE_SCOPE} :is(a[href="/agent"], a[href^="/agent?"], a[href^="/u/"][href$="/agent"], a[href^="/u/"][href*="/agent?"], button[jslog^="${AGENT_CTA_VE_JSLOG_PREFIX}"]):not([data-sidenav-island-root] *, side-navigation-content *, [data-test-id="side-nav"] *, nav *, [data-chat-composer-dock] *, input-container *, #ggpp-layer *) {
  display: none !important;
}
[data-test-id="zero-state-takeover-greeting"],
[data-testid="zero-state-takeover-greeting"] {
  padding-bottom: 16px !important;
}
`;

const EXCLUDED_ANCESTOR_SEL = [
  "#ggpp-layer",
  "[data-chat-composer-dock]",
  "[data-zero-state-composer-foot]",
  "input-container",
  "chat-spark-toggle",
  "bard-mode-switcher",
  "[data-sidenav-island-root]",
  "side-navigation-content",
  "[data-test-id='side-nav']",
  "nav",
  "header",
  "top-bar-actions",
  "[role='menu']",
  "[role='dialog']",
  ".cdk-overlay-container",
  "[data-base-ui-portal]",
  "[data-floating-ui-portal]",
  "user-query",
  "model-response",
  "[data-test-id='user-query']",
  "[data-testid='user-query']",
  "[data-test-id='model-response']",
  "[data-testid='model-response']",
  "[data-model-response-turn-id]",
].join(", ");

const PROTECTED_DESCENDANT_SEL =
  ".ggpp-greeting, h1, [data-chat-composer-dock], [data-zero-state-composer-foot], input-container, chat-spark-toggle, [data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button']";

function normalizeLabel(raw: string | null | undefined): string {
  return String(raw ?? "").replace(/\s+/g, " ").trim();
}

function isProtectedContainer(el: Element): boolean {
  if (el.matches?.(PROTECTED_DESCENDANT_SEL)) return true;
  return !!el.querySelector?.(PROTECTED_DESCENDANT_SEL);
}

/** Check whether an element inside the New-Chat zero-state is part of Gemini's Agent takeover entry. */
export function isAgentEntryElement(el: Element | null | undefined): boolean {
  if (!el || typeof el.matches !== "function") return false;
  const cls = typeof el.className === "string" ? el.className : "";
  if (/\bggpp-/.test(cls)) return false;
  if (el.closest?.(EXCLUDED_ANCESTOR_SEL)) return false;
  if (isProtectedContainer(el)) return false;

  const testId = (el.getAttribute("data-test-id") ?? el.getAttribute("data-testid") ?? "").trim().toLowerCase();
  if (testId === "takeover-squish" || testId === "zero-state-takeover-greeting-cta-button") {
    return true;
  }

  if (
    el.matches("zero-state-takeover-greeting .greeting-squish") ||
    el.matches("zero-state-takeover-greeting .greeting-cta-wrapper") ||
    el.matches("zero-state-takeover-greeting gem-button.greeting-cta")
  ) {
    return true;
  }

  const jslog = (el.getAttribute("jslog") ?? "").trim();
  if (jslog.startsWith(AGENT_CTA_VE_JSLOG_PREFIX) || jslog.startsWith("372092;")) return true;

  if (el.tagName?.toUpperCase() === "A") {
    const href = (el.getAttribute("href") ?? "").trim();
    if (/^(?:\/u\/\d+)?\/agent(?:[/?#]|$)/i.test(href)) return true;
  }

  const cleanTextOf = (node: Element): string => {
    const ICON_NOISE =
      "mat-icon, gem-icon, svg, [aria-hidden='true'], [style*='font-variation-settings'], .google-symbols, .lumi-symbols, .material-icons, .material-symbols-outlined, .material-symbols-rounded";
    if (typeof node.cloneNode === "function" && node.querySelector?.(ICON_NOISE)) {
      const clone = node.cloneNode(true) as HTMLElement;
      clone.querySelectorAll?.(ICON_NOISE).forEach((n) => n.remove());
      return normalizeLabel(clone.textContent);
    }
    return normalizeLabel(node.textContent);
  };

  if (el.matches("button, [role='button'], a[href]")) {
    const inTakeover = !!el.closest?.(
      "[data-test-id='zero-state-takeover-greeting'], [data-testid='zero-state-takeover-greeting'], zero-state-takeover-greeting",
    );
    const hasTouchGuard = el.hasAttribute?.("data-takeover-touch-guard");
    if (inTakeover || hasTouchGuard) {
      const label = cleanTextOf(el) || normalizeLabel(el.getAttribute("aria-label"));
      if (hasTouchGuard || (label && AGENT_CTA_LABEL_RE.test(label))) return true;
    }
    const inZeroState = !!el.closest?.("modular-zero-state, [data-chat-island-root], [data-chat-container]");
    if (inZeroState) {
      const label = cleanTextOf(el) || normalizeLabel(el.getAttribute("aria-label"));
      if (label && AGENT_CTA_LABEL_RE.test(label)) return true;
    }
  }

  return false;
}

function isSingleChildWrapper(parent: Element | null | undefined): parent is HTMLElement {
  if (!parent) return false;
  const tag = parent.tagName?.toUpperCase();
  if (tag !== "DIV" && tag !== "SPAN" && tag !== "GEM-BUTTON") return false;
  if (parent.closest?.(EXCLUDED_ANCESTOR_SEL)) return false;
  if (isProtectedContainer(parent)) return false;
  const count = typeof parent.childElementCount === "number" ? parent.childElementCount : parent.children?.length ?? 0;
  return count === 1;
}

const CANDIDATE_SEL = [
  "[data-test-id='takeover-squish']",
  "[data-testid='takeover-squish']",
  "[data-test-id='zero-state-takeover-greeting-cta-button']",
  "[data-testid='zero-state-takeover-greeting-cta-button']",
  "zero-state-takeover-greeting .greeting-squish",
  "zero-state-takeover-greeting .greeting-cta-wrapper",
  "zero-state-takeover-greeting gem-button.greeting-cta",
  "button",
  "[role='button']",
  "a[href]",
].join(", ");

/** Mark Agent takeover emblem and CTA elements under `root` on New Chat so CSS hides them cleanly. */
export function hideAgentEntryElements(root: ParentNode = document): number {
  if (!root || typeof root.querySelectorAll !== "function") return 0;
  const hasConversation = !!root.querySelector?.(
    "user-query, model-response, [data-test-id='user-query'], [data-testid='user-query'], [data-test-id='model-response'], [data-testid='model-response']",
  );
  if (hasConversation) {
    clearHiddenAgentEntryElements(root);
    return 0;
  }

  let count = 0;
  const activeNodes = new Set<Element>();
  const activeWrappers = new Set<Element>();
  const keepAncestors = new Set<Element>();

  for (const prot of Array.from(root.querySelectorAll<HTMLElement>(PROTECTED_DESCENDANT_SEL))) {
    let cur: Element | null = prot;
    while (cur && cur !== (root as unknown as Element)) {
      keepAncestors.add(cur);
      if (cur.getAttribute?.(AGENT_ENTRY_KEEP_ATTR) !== "1") {
        cur.setAttribute?.(AGENT_ENTRY_KEEP_ATTR, "1");
      }
      cur = cur.parentElement;
    }
  }
  for (const oldKeep of Array.from(root.querySelectorAll<HTMLElement>(`[${AGENT_ENTRY_KEEP_ATTR}="1"]`))) {
    if (!keepAncestors.has(oldKeep)) oldKeep.removeAttribute(AGENT_ENTRY_KEEP_ATTR);
  }

  for (const el of Array.from(root.querySelectorAll<HTMLElement>(CANDIDATE_SEL))) {
    if (!isAgentEntryElement(el)) continue;
    activeNodes.add(el);
    if (el.getAttribute(AGENT_ENTRY_ATTR) !== "1") {
      el.setAttribute(AGENT_ENTRY_ATTR, "1");
    }
    const parent = el.parentElement;
    if (isSingleChildWrapper(parent)) {
      activeWrappers.add(parent);
      if (parent.getAttribute(AGENT_ENTRY_WRAP_ATTR) !== "1") {
        parent.setAttribute(AGENT_ENTRY_WRAP_ATTR, "1");
      }
    }
    count += 1;
  }

  for (const old of Array.from(root.querySelectorAll<HTMLElement>(`[${AGENT_ENTRY_ATTR}="1"]`))) {
    if (!activeNodes.has(old)) old.removeAttribute(AGENT_ENTRY_ATTR);
  }
  for (const oldWrap of Array.from(root.querySelectorAll<HTMLElement>(`[${AGENT_ENTRY_WRAP_ATTR}="1"]`))) {
    if (!activeWrappers.has(oldWrap)) oldWrap.removeAttribute(AGENT_ENTRY_WRAP_ATTR);
  }

  return count;
}

export function clearHiddenAgentEntryElements(root: ParentNode = document): void {
  if (!root || typeof root.querySelectorAll !== "function") return;
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(`[${AGENT_ENTRY_ATTR}]`))) {
    el.removeAttribute(AGENT_ENTRY_ATTR);
  }
  for (const wrap of Array.from(root.querySelectorAll<HTMLElement>(`[${AGENT_ENTRY_WRAP_ATTR}]`))) {
    wrap.removeAttribute(AGENT_ENTRY_WRAP_ATTR);
  }
  for (const keep of Array.from(root.querySelectorAll<HTMLElement>(`[${AGENT_ENTRY_KEEP_ATTR}]`))) {
    keep.removeAttribute(AGENT_ENTRY_KEEP_ATTR);
  }
}

export default definePlugin({
  id: "hideAgentEntry",
  name: "HideAgentEntry",
  description: "Hide the Agent / Task intro emblem and \"Let's get started\" banner on the new-chat home screen.",
  tags: ["Declutter", "Appearance"],
  icon: I.eyeOff,
  enabledByDefault: true,
  updated: "2026-12-18",
  dependencies: ["gemini"],
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const styleEl = ctx.css(HIDE_AGENT_ENTRY_CSS);

    const syncStyleScope = (): boolean => {
      const r = gemini.route();
      const active = Boolean(r.isHome && !r.conversationId);
      if (styleEl) styleEl.media = active ? "all" : "not all";
      return active;
    };

    let rafId: number | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const scan = () => {
      rafId = null;
      fallbackTimer = null;
      if (!syncStyleScope()) {
        clearHiddenAgentEntryElements(document);
        return;
      }
      const scope =
        gemini.q("[data-chat-island-root], modular-zero-state, [data-chat-container], chat-window, main") ?? document;
      hideAgentEntryElements(scope);
    };

    const schedule = () => {
      syncStyleScope();
      if (rafId !== null || fallbackTimer !== null) return;
      if (typeof requestAnimationFrame === "function") {
        rafId = requestAnimationFrame(scan);
      } else {
        fallbackTimer = setTimeout(scan, 16);
      }
    };

    ctx.cleanup(
      gemini.watch(
        "modular-zero-state, zero-state-takeover-greeting, [data-test-id='zero-state-takeover-greeting'], [data-testid='zero-state-takeover-greeting'], [data-chat-island-root]",
        (host) => {
          if (syncStyleScope()) schedule();
          const mo = new MutationObserver((records) => {
            if (!syncStyleScope()) return;
            for (let i = 0; i < records.length; i++) {
              const rec = records[i];
              if (isStreamingOrEditorNode(rec.target)) continue;
              const t = rec.target instanceof Element ? rec.target : rec.target.parentElement;
              if (t?.closest?.(EXCLUDED_ANCESTOR_SEL)) continue;
              schedule();
              return;
            }
          });
          mo.observe(host, { childList: true, subtree: true });
          return () => mo.disconnect();
        },
      ),
    );

    const scheduleWithSettle = () => {
      schedule();
      for (const ms of [140, 450]) {
        ctx.setTimeout(() => {
          if (gemini.route().isHome) schedule();
        }, ms);
      }
    };
    ctx.on("gemini:route", scheduleWithSettle);
    ctx.on("gemini:new-chat", scheduleWithSettle);
    scan();

    ctx.cleanup(() => {
      if (rafId !== null) {
        if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      clearHiddenAgentEntryElements(document);
    });
  },
});
