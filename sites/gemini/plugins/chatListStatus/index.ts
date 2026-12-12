import { definePlugin } from "../../shims/types";
import { h, isVisible, nextFrame } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi, ResponseEvent } from "../gemini";
import { shouldHideChatListStatus } from "../gemini/taskLayout";

/** Status marks on side panel chats: replying, finished while you were away, or error. */

type Status = "live" | "done" | "error";

/** Native sidenav generating indicators; skip our mark when one is actually visible. */
export const NATIVE_SIDEBAR_SPINNER_SEL = [
  "progress",
  "[role='progressbar']",
  "circular-progress",
  "mat-progress-spinner",
  "mat-spinner",
  "[data-mat-icon-name='progress_activity']",
  "[data-mat-icon-name='autorenew']",
  "[data-mat-icon-name='sync']",
  "[fonticon='progress_activity']",
  "[fonticon='autorenew']",
  "[fonticon='sync']",
].join(", ");

/** Gemini app red/orange flag on a conversation row (task / attention). */
export const NATIVE_SIDEBAR_FLAG_SEL = [
  "mat-icon[data-mat-icon-name='flag']",
  "mat-icon[data-mat-icon-name='outlined_flag']",
  "mat-icon[fonticon='flag']",
  "mat-icon[fonticon='outlined_flag']",
  "[data-mat-icon-name='flag']",
  "[data-mat-icon-name='outlined_flag']",
  "[aria-label*='flag' i]",
  "[aria-label*='旗帜']",
  "[aria-label*='红旗']",
].join(", ");

/** Word-boundary pin labels. `*=pin` also matches `spinner`. */
const PIN_SEL = [
  "[aria-label='Pin' i]",
  "[aria-label='Pinned' i]",
  "[aria-label='Unpin' i]",
  "[aria-label^='Pin ' i]",
  "[aria-label^='Unpin ' i]",
  "[aria-label^='Pinned ' i]",
  "[aria-label*='Pin chat' i]",
  "[aria-label*='Unpin chat' i]",
  "[aria-label*='Pinned chat' i]",
  "[aria-label*='置顶']",
  "[aria-label*='取消置顶']",
].join(", ");
const PIN_LABEL = /(?:^|[^a-z])(?:un)?pin(?:ned|ning)?(?:\b|$)|置顶|取消置顶/i;
const MENU_SEL = "[data-test-id='actions-menu-button'], [aria-label*='More options' i], [aria-label*='更多选项']";
const FLAG_PATH = /M14\.4\s*6|M14\s+6l-1-2H5v17|M5 21V4h9|M14\.05\s*4\.5/i;
const SPINNER_NAME = /progress_activity|autorenew|(?:^|\s)sync(?:\s|$)|spinner|loading/i;
const TRAILING_RING_SEL = [
  "span",
  "i",
  "em",
  "div",
  "button",
  "gem-icon",
  "gem-icon-button",
  "svg",
  "mat-icon",
  ".google-symbols",
  "[class*='progress' i]",
  "[class*='spinner' i]",
  "[class*='loading' i]",
  "[class*='circular' i]",
].join(", ");

function isMenuChrome(el: Element): boolean {
  try {
    return !!el.closest(MENU_SEL);
  } catch {
    return false;
  }
}

function classNameOf(el: Element): string {
  const value = (el as HTMLElement).className;
  return typeof value === "string" ? value : String(value || "");
}

function isPinChrome(el: Element): boolean {
  try {
    if (el.closest(PIN_SEL)) return true;
  } catch {
    /* tests / invalid selector */
  }
  const label = `${el.getAttribute?.("aria-label") || ""} ${el.getAttribute?.("title") || ""}`;
  return PIN_LABEL.test(label);
}

function isPinIconHost(el: Element): boolean {
  if (/\bconversation-pin-icon\b/.test(classNameOf(el))) return true;
  const name = `${el.getAttribute?.("data-mat-icon-name") || ""} ${el.getAttribute?.("fonticon") || ""}`;
  if (/\bpush_pin\b|\bkeep\b|\bpin_off\b/i.test(name)) return true;
  const own = `${el.getAttribute?.("aria-label") || ""} ${el.getAttribute?.("title") || ""}`;
  return PIN_LABEL.test(own);
}

function looksLikeGeneratingMark(el: Element): boolean {
  if (el.closest?.(".ggpp-cls")) return false;
  if (looksLikeNamedSpinner(el) || isCircularSpinStyle(el)) return true;
  try {
    const circles = el.querySelectorAll?.("circle");
    if (circles && [...circles].some((c) => !c.closest?.(".ggpp-cls"))) return true;
  } catch {
    /* tests */
  }
  return false;
}

/** Pin icon/control only. A generating ring inside a "Pinned chat" host still counts. */
function isPinOnlyChrome(el: Element): boolean {
  return isPinChrome(el) && !looksLikeGeneratingMark(el);
}

/** Native spinner/flag is a sibling of the pin inside hovered-trailing-content. */
function rowHasExtraTrailingStatus(row: Element): boolean {
  let trails: Element[] = [];
  try {
    trails = [...row.querySelectorAll(".hovered-trailing-content, remy-goal-status-badge")];
  } catch {
    return false;
  }
  for (const trail of trails) {
    const kids = [...((trail as { children?: ArrayLike<Element> }).children ?? [])] as Element[];
    for (const child of kids) {
      if (!isShownStatus(child) || isMenuChrome(child)) continue;
      const cls = classNameOf(child);
      if (/\bggpp-sb-check\b|\bggpp-cls\b/.test(cls)) continue;
      if (isPinIconHost(child) && !looksLikeGeneratingMark(child)) continue;
      return true;
    }
  }
  return false;
}

function isShownStatus(el: Element): boolean {
  if (!isVisible(el) || el.closest(".ggpp-cls")) return false;
  try {
    const s = getComputedStyle(el);
    if (s.visibility === "hidden" || s.display === "none" || s.opacity === "0") return false;
  } catch {
    /* tests / detached */
  }
  return true;
}

function isTransparentColor(color: string): boolean {
  const c = color.trim().toLowerCase();
  return !c || c === "transparent" || c === "rgba(0, 0, 0, 0)" || /,\s*0\)$/.test(c);
}

function isCircularSpinStyle(el: Element): boolean {
  try {
    const s = getComputedStyle(el);
    if (s.animationName && s.animationName !== "none") return true;
    const br = s.borderRadius || "";
    const circular = br === "50%" || br === "999px" || br === "9999px" || /50%/.test(br);
    if (!circular) return false;
    const top = s.borderTopColor || "";
    const right = s.borderRightColor || "";
    const left = s.borderLeftColor || "";
    const bottom = s.borderBottomColor || "";
    if (top && right && top !== right) return true;
    if (!isTransparentColor(top) && (isTransparentColor(right) || isTransparentColor(left) || isTransparentColor(bottom))) return true;
    if (s.borderTopWidth && s.borderTopWidth !== "0px" && (isTransparentColor(right) || isTransparentColor(bottom))) return true;
  } catch {
    /* tests */
  }
  return false;
}

function isTrailingSlot(el: Element, hostBox: DOMRect): boolean {
  const r = el.getBoundingClientRect();
  if (r.width < 8 || r.width > 28 || r.height < 8 || r.height > 28) return false;
  return r.left > hostBox.right - 88 && r.right <= hostBox.right + 4;
}

function shadowKids(el: Element): Element[] {
  const root = (el as HTMLElement & { shadowRoot?: ShadowRoot | null }).shadowRoot;
  if (!root || typeof root.querySelectorAll !== "function") return [];
  try {
    return [...root.querySelectorAll(TRAILING_RING_SEL)];
  } catch {
    return [];
  }
}

function looksLikeNamedSpinner(el: Element): boolean {
  const label = `${el.getAttribute("data-mat-icon-name") || ""} ${el.getAttribute("fonticon") || ""} ${el.getAttribute("aria-label") || ""} ${el.textContent || ""}`.toLowerCase();
  if (SPINNER_NAME.test(label)) return true;
  try {
    const anim = getComputedStyle(el).animationName;
    if (anim && anim !== "none") return true;
  } catch {
    /* tests */
  }
  return false;
}

function looksLikeTrailingRing(el: Element, hostBox: DOMRect): boolean {
  if (!isShownStatus(el) || isPinOnlyChrome(el) || isMenuChrome(el) || el.closest(".ggpp-cls")) return false;
  try {
    if (el.querySelector?.(".ggpp-cls")) return false;
  } catch {
    /* tests */
  }
  if (!isTrailingSlot(el, hostBox)) return false;
  return looksLikeGeneratingMark(el);
}

export function rowHasNativeGeneratingSpinner(row: ParentNode): boolean {
  const host = row as Element;
  if (rowHasExtraTrailingStatus(host)) return true;
  for (const el of host.querySelectorAll(NATIVE_SIDEBAR_SPINNER_SEL)) {
    if (isShownStatus(el) && !isPinOnlyChrome(el) && !isMenuChrome(el)) return true;
  }
  for (const el of host.querySelectorAll("svg, mat-icon, .google-symbols, [class*='spinner' i], [class*='loading' i]")) {
    if (!isShownStatus(el) || isPinOnlyChrome(el) || isMenuChrome(el)) continue;
    if (looksLikeNamedSpinner(el)) return true;
  }
  const box = typeof host.getBoundingClientRect === "function" ? host.getBoundingClientRect() : null;
  if (!box) return false;
  const seen = new Set<Element>();
  const consider = (el: Element) => {
    if (seen.has(el)) return false;
    seen.add(el);
    return looksLikeTrailingRing(el, box);
  };
  for (const el of host.querySelectorAll(TRAILING_RING_SEL)) {
    if (consider(el)) return true;
    for (const kid of shadowKids(el)) {
      if (consider(kid)) return true;
    }
  }
  return false;
}

export function rowHasNativeFlag(row: ParentNode): boolean {
  const host = row as Element;
  for (const el of host.querySelectorAll(NATIVE_SIDEBAR_FLAG_SEL)) {
    if (isVisible(el) && !isPinChrome(el) && !el.closest(".ggpp-cls")) return true;
  }
  const box = typeof host.getBoundingClientRect === "function" ? host.getBoundingClientRect() : null;
  for (const el of host.querySelectorAll("svg, mat-icon, .google-symbols")) {
    if (!isVisible(el) || isPinChrome(el) || el.closest("a[href]") || el.closest(".ggpp-cls")) continue;
    const label = `${el.getAttribute("data-mat-icon-name") || ""} ${el.getAttribute("fonticon") || ""} ${el.getAttribute("aria-label") || ""} ${el.textContent || ""}`.toLowerCase();
    if (label.includes("flag") || label.includes("旗")) return true;
    const d = [...el.querySelectorAll("path")].map((p) => p.getAttribute("d") || "").join(" ");
    if (FLAG_PATH.test(d)) return true;
    if (box) {
      const r = el.getBoundingClientRect();
      if (r.width >= 10 && r.width <= 28 && r.height >= 10 && r.height <= 28 && r.left > box.right - 72 && r.right < box.right - 12) return true;
    }
  }
  return false;
}

/** Native Gemini flag or spinner already occupies the status slot. */
export function rowHasNativeStatusChrome(row: ParentNode): boolean {
  return rowHasNativeGeneratingSpinner(row) || rowHasNativeFlag(row);
}

/** True only when remy-goal-status-badge actually renders a visible native icon/spinner (not an empty host on the active chat). */
export function goalBadgeHasVisibleNativeContent(row: ParentNode): boolean {
  const badge = row.querySelector("remy-goal-status-badge");
  if (!badge) return false;
  const kids = [...((badge as { children?: ArrayLike<Element> }).children ?? [])] as Element[];
  return kids.some((child) => !child.classList.contains("ggpp-cls") && isShownStatus(child));
}

/** Put the fallback mark in Gemini's trailing status slot, never before the title. */
export function placeStatusMark(row: Element, mark: HTMLElement): void {
  const badge = row.querySelector("remy-goal-status-badge");
  if (badge) {
    if (mark.parentElement !== badge) badge.append(mark);
    return;
  }
  const trail = row.querySelector(".hovered-trailing-content");
  if (trail) {
    const anchor = [...trail.children].find(
      (el) => el !== mark && !el.classList.contains("ggpp-cls") && (isPinIconHost(el) || isPinChrome(el) || isMenuChrome(el)),
    );
    if (mark.parentElement !== trail || (anchor && mark.nextElementSibling !== anchor)) {
      trail.insertBefore(mark, anchor ?? null);
    }
    return;
  }
  const pin = row.querySelector(".conversation-pin-icon");
  if (pin) {
    if (mark.nextElementSibling !== pin) pin.before(mark);
    return;
  }
  if (mark.parentElement !== row) row.append(mark);
}

export default definePlugin({
  id: "chatListStatus",
  name: "ChatListStatus",
  description: "Mark chats in the side panel that are replying, finished while you were away, or ended with an error. Complements Gemini\'s native spinner, which is sometimes missing.",
  tags: ["Chats", "Notifications"],
  icon: I.list,
  enabledByDefault: true,
  updated: "2026-12-12",
  dependencies: ["gemini"],
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const status = new Map<string, Status>();

    ctx.css(`
      gem-nav-list-item[data-test-id='conversation'] { position: relative; }
      .ggpp-cls { display: inline-flex; align-items: center; justify-content: center; flex: none; box-sizing: border-box; width: 16px; height: 16px; margin: 0; padding: 0; line-height: 1; border-radius: 50%; pointer-events: none; vertical-align: middle; align-self: center; color: var(--gem-sys-color--on-surface, currentColor); }
      .ggpp-cls[data-s="live"] { background: transparent; border: none; }
      .ggpp-cls[data-s="live"] .ggpp-cls-icon { font-family: "Luminous Symbols", "Google Symbols", "Material Symbols Outlined", "lumi-symbols" !important; font-size: 16px; width: 16px; height: 16px; line-height: 16px; display: inline-flex; align-items: center; justify-content: center; color: currentColor; font-feature-settings: "liga"; -webkit-font-smoothing: antialiased; animation: ggpp-cls-spin 1s linear infinite; }
      .ggpp-cls[data-s="live"] .ggpp-cls-icon::before { content: attr(fonticon); }
      .ggpp-cls[data-s="done"]::after, .ggpp-cls[data-s="error"]::after { content: ""; display: block; width: 8px; height: 8px; border-radius: 50%; }
      .ggpp-cls[data-s="done"]::after { background: var(--gem-sys-color--on-surface, currentColor); }
      .ggpp-cls[data-s="error"]::after { background: #ef4444; }
      @keyframes ggpp-cls-spin { to { transform: rotate(360deg); } }
      @media (prefers-reduced-motion: reduce) { .ggpp-cls[data-s="live"] .ggpp-cls-icon { animation: none; } }
      remy-goal-status-badge:has(.ggpp-cls) { display: inline-flex !important; flex-direction: row !important; align-items: center !important; justify-content: center !important; align-self: center !important; flex: none !important; min-width: 16px; height: 16px; min-height: 0 !important; line-height: 1 !important; opacity: 1 !important; visibility: visible !important; }
      gem-nav-list-item[data-test-id='conversation'] :is(.hovered-trailing-content, .conversation-actions-container, .trailing-content):has(.ggpp-cls) { display: inline-flex !important; flex-direction: row !important; flex-wrap: nowrap !important; align-items: center !important; justify-content: flex-end !important; align-self: center !important; width: auto !important; min-height: 0 !important; gap: 4px; opacity: 1 !important; visibility: visible !important; }
      gem-nav-list-item[data-test-id='conversation']:has(.ggpp-cls) .conversation-pin-icon { display: inline-flex !important; align-items: center !important; align-self: center !important; flex: none !important; margin: 0 !important; }
      .hovered-trailing-content:has(> .ggpp-cls) > :not(.ggpp-cls):not(.conversation-pin-icon) { opacity: 0; }
      gem-nav-list-item[data-test-id='conversation']:is(:hover, :focus-within) .hovered-trailing-content:has(> .ggpp-cls) > :not(.ggpp-cls) { opacity: 1; }
      gem-nav-list-item[data-test-id='conversation'] > .ggpp-cls { position: absolute; inset-inline-end: 14px; top: 50%; transform: translateY(-50%); }
      gem-nav-list-item[data-test-id='conversation']:has(circular-progress, [role='progressbar'], mat-progress-spinner, mat-spinner, [data-mat-icon-name='progress_activity']:not(.ggpp-cls-icon), [fonticon='progress_activity']:not(.ggpp-cls-icon)) .ggpp-cls { display: none !important; }
    `);

    const createNativeProgressIcon = () => {
      const mi = document.createElement("mat-icon");
      mi.setAttribute("role", "img");
      mi.setAttribute("aria-hidden", "true");
      mi.className = "ggpp-cls-icon mat-icon notranslate lm-icon-m lumi-symbols mat-ligature-font mat-icon-no-color";
      mi.setAttribute("fonticon", "progress_activity");
      mi.setAttribute("data-mat-icon-type", "font");
      mi.setAttribute("data-mat-icon-name", "progress_activity");
      mi.setAttribute("data-mat-icon-namespace", "lumi-symbols");
      return mi;
    };

    const idOf = (row: Element) => row.querySelector<HTMLAnchorElement>(gemini.SEL.conversationLink)?.href.match(/\/([0-9a-f]{8,})(?:[/?#]|$)/i)?.[1] ?? null;

    function paint() {
      for (const row of gemini.qa(gemini.SEL.conversationRow)) {
        const id = idOf(row);
        const s = id ? status.get(id) : undefined;
        let mark = row.querySelector<HTMLElement>(".ggpp-cls");
        // Hide GG++ status only when a native spinner/flag or populated goal badge is actually visible.
        if (!s || shouldHideChatListStatus(goalBadgeHasVisibleNativeContent(row)) || rowHasNativeStatusChrome(row)) {
          mark?.remove();
          continue;
        }
        if (!mark) {
          mark = h("span", { class: "ggpp-cls", "aria-hidden": "true" });
        }
        placeStatusMark(row, mark);
        mark.dataset.s = s;
        if (s === "live") {
          if (!mark.querySelector(".ggpp-cls-icon")) {
            mark.replaceChildren(createNativeProgressIcon());
          }
        } else if (mark.firstChild) {
          mark.textContent = "";
        }
        mark.title = s === "live" ? "Replying…" : s === "done" ? "New reply" : "Ended with an error";
      }
    }
    const set = (id: string | null, s: Status | null) => {
      if (!id) return;
      if (s) status.set(id, s);
      else status.delete(id);
      paint();
    };

    let pendingNewLive = false;
    ctx.on("gemini:response-start", (e: ResponseEvent) => {
      if (e.conversationId) {
        pendingNewLive = false;
        set(e.conversationId, "live");
      } else {
        pendingNewLive = true;
      }
    });
    ctx.on("gemini:stream-start", (e: ResponseEvent) => e.conversationId !== gemini.route().conversationId && set(e.conversationId, "live"));
    ctx.on("gemini:response-left", (e: ResponseEvent) => set(e.conversationId, "live"));
    // A left chat whose stream was cut off: we can't tell how it ends, so drop the spinner.
    ctx.on("gemini:response-lost", (e: ResponseEvent) => status.get(e.conversationId ?? "") === "live" && set(e.conversationId, null));
    ctx.on("gemini:response-elsewhere", (e: ResponseEvent) => set(e.conversationId, e.error ? "error" : "done"));
    ctx.on("gemini:response-end", (e: ResponseEvent) => {
      pendingNewLive = false;
      const open = e.conversationId === gemini.route().conversationId && !e.hidden;
      set(e.conversationId, e.error ? "error" : open || e.interrupted ? null : "done");
    });
    ctx.on("gemini:route", () => {
      const id = gemini.route().conversationId;
      if (id && (gemini.isGenerating() || pendingNewLive)) {
        pendingNewLive = false;
        set(id, "live");
      } else if (id && status.get(id) !== "live") {
        set(id, null);
      }
    });
    // Keep the active chat's spinner in sync (including when native Gemini hides it on the current chat or subagents are running).
    const syncActiveGenerating = () => {
      const id = gemini.route().conversationId;
      if (!id) return false;
      const active = gemini.isGenerating();
      if (active && status.get(id) !== "live") {
        set(id, "live");
        return true;
      }
      if (!active && status.get(id) === "live") {
        set(id, null);
        return true;
      }
      return false;
    };
    ctx.setInterval(() => {
      if (document.hidden) return;
      if (!syncActiveGenerating() && [...status.values()].some((value) => value === "live")) paint();
    }, 500);
    syncActiveGenerating();
    document.addEventListener(
      "visibilitychange",
      () => {
        const id = gemini.route().conversationId;
        if (!document.hidden && id && status.get(id) === "done") set(id, null);
      },
      { signal: ctx.signal },
    );
    ctx.cleanup(gemini.watch(gemini.SEL.conversationRow, () => void nextFrame(paint)));
    ctx.cleanup(() => document.querySelectorAll(".ggpp-cls").forEach((n) => n.remove()));
  },
});
