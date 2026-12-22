import { definePlugin } from "../../shims/types";
import { classString, h, isVisible, nextFrame } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi, ResponseEvent } from "../gemini";
import {
  findSidebarRowForConversation,
  normalizeConversationId,
  rowShowsNativeSpinner,
  sameConversationId,
} from "../gemini/generationState";
import { shouldHideChatListStatus } from "../gemini/taskLayout";

/** Status marks on side panel chats: replying, finished while you were away, or error. */

export type ChatStatus = "live" | "done" | "error";
type Status = ChatStatus;

export interface ChatListStatusApi {
  /** Return the resolved status for a conversation (`live`, `flag`, `error`, `done`, or `idle`). */
  getResolvedStatus(conversationId: string | null | undefined): "live" | "flag" | "error" | "done" | "idle";
}

/** Native sidenav generating indicators; skip our mark when one is actually visible. */
export const NATIVE_SIDEBAR_SPINNER_SEL = [
  "progress",
  "[role='progressbar']",
  "circular-progress",
  "mat-progress-spinner",
  "mat-spinner",
  "[aria-busy='true']",
  "[data-test-id*='spinner' i]",
  "[data-testid*='spinner' i]",
  "[data-test-id*='loading' i]",
  "[data-testid*='loading' i]",
  "[data-test-id*='progress' i]",
  "[data-testid*='progress' i]",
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
  "[fonticon='flag']",
  "[fonticon='outlined_flag']",
  "[data-test-id*='flag' i]",
  "[data-testid*='flag' i]",
  "[aria-label*='flag' i]",
  "[aria-label*='旗帜']",
  "[aria-label*='旗幟']",
  "[aria-label*='红旗']",
  "[aria-label*='紅旗']",
].join(", ");

/** Native Gemini unread / completed dot indicators on a conversation row. */
export const NATIVE_SIDEBAR_DOT_SEL = [
  "[class*='unread' i]",
  "[data-test-id*='unread' i]",
  "[data-testid*='unread' i]",
  "[aria-label*='unread' i]",
  "[aria-label*='未读']",
  "[aria-label*='未讀']",
  "[class*='status-dot' i]",
  "[class*='unread-dot' i]",
  "[class*='notification-dot' i]",
  "[class*='indicator-dot' i]",
  "[class*='completion-dot' i]",
  "[class*='badge-dot' i]",
].join(", ");

const TRAILING_WRAPPER_RE = /\b(?:hovered-trailing-content|trailing-slot-content|trailing-content|conversation-actions-container)\b/;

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
  "[aria-label*='置頂']",
  "[aria-label*='取消置頂']",
  "[aria-label*='釘選']",
  "[aria-label*='取消釘選']",
  "[aria-label*='已釘選']",
].join(", ");
const PIN_LABEL = /(?:^|[^a-z])(?:un)?pin(?:ned|ning)?(?:\b|$)|(?:取消|已)?(?:置[顶頂]|[钉釘][选選])/i;
const MENU_SEL =
  "[data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], [aria-label*='More options' i], [aria-label*='More action' i], [aria-label*='更多选项'], [aria-label*='更多選項'], [aria-label*='更多動作選項'], [aria-label*='更多操作']";
const FLAG_PATH = /M14\.4\s*6|M14\s+6l-1-2H5v17|M5 21V4h9|M14\.05\s*4\.5/i;
const SPINNER_NAME = /progress_activity|autorenew|(?:^|\s)sync(?:\s|$)|spinner|loading/i;
const TRAILING_RING_SEL = [
  "span:not(.title-text):not([data-test-id='conversation-title']):not([data-testid='conversation-title']):not(.ggpp-cls):not(.ggpp-cls-icon)",
  "i",
  "em",
  "div:not(.title-text):not([data-test-id='conversation-title']):not([data-testid='conversation-title'])",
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
  return classString(el);
}

const PIN_LIGATURE_RE = /^(?:push_pin|keep|keep_off|pin_off|pinned)$/i;

function isPinIconHost(el: Element): boolean {
  if (/\bconversation-pin-icon\b/.test(classNameOf(el))) return true;
  const name = `${el.getAttribute?.("data-mat-icon-name") || ""} ${el.getAttribute?.("fonticon") || ""}`;
  if (/\b(?:push_pin|keep|keep_off|pin_off)\b/i.test(name)) return true;
  if (PIN_LIGATURE_RE.test((el.textContent || "").trim())) return true;
  const own = `${el.getAttribute?.("aria-label") || ""} ${el.getAttribute?.("title") || ""}`;
  return PIN_LABEL.test(own);
}

function isPinChrome(el: Element): boolean {
  if (isPinIconHost(el)) return true;
  try {
    if (el.closest(PIN_SEL)) return true;
  } catch {
    /* tests / invalid selector */
  }
  const label = `${el.getAttribute?.("aria-label") || ""} ${el.getAttribute?.("title") || ""}`;
  return PIN_LABEL.test(label);
}

function rowHasNativePinIcon(row: Element): boolean {
  try {
    for (const el of row.querySelectorAll("mat-icon, .lumi-symbols, .google-symbols, .material-symbols-outlined, .material-symbols-rounded, span[style*='font-variation-settings'], svg, [aria-label]")) {
      if (el.closest?.(".ggpp-cls")) continue;
      if (isPinChrome(el) && isShownStatus(el)) return true;
    }
  } catch {
    /* tests */
  }
  return false;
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

function isTrailingWrapper(el: Element): boolean {
  const tag = (el.tagName || "").toUpperCase();
  if (tag === "REMY-GOAL-STATUS-BADGE") return true;
  return TRAILING_WRAPPER_RE.test(classNameOf(el));
}

function containsGgppMark(el: Element): boolean {
  if (el.closest?.(".ggpp-cls")) return true;
  try {
    return !!el.querySelector?.(".ggpp-cls");
  } catch {
    return false;
  }
}

/** Native spinner/flag/dot is a sibling of the pin inside a trailing status slot. */
function rowHasExtraTrailingStatus(row: Element, ignoreStaticFlagOrDot = false): boolean {
  let trails: Element[] = [];
  try {
    trails = [...row.querySelectorAll(".hovered-trailing-content, .trailing-slot-content, .trailing-content, remy-goal-status-badge")];
  } catch {
    return false;
  }
  for (const trail of trails) {
    const kids = Array.from((trail as { children?: ArrayLike<Element> }).children ?? []);
    for (const child of kids) {
      if (!isShownStatus(child) || isMenuChrome(child)) continue;
      if (isTrailingWrapper(child) || containsGgppMark(child)) continue;
      const cls = classNameOf(child);
      if (/\bggpp-sb-check\b|\bggpp-cls\b/.test(cls)) continue;
      if (isPinIconHost(child) && !looksLikeGeneratingMark(child)) continue;
      if (ignoreStaticFlagOrDot && isStaticFlagOrDotElement(child) && !looksLikeGeneratingMark(child)) continue;
      try {
        if (child.querySelector?.(MENU_SEL) && !looksLikeGeneratingMark(child)) continue;
      } catch {
        /* tests */
      }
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
  if (rowShowsNativeSpinner(host)) return true;
  if (rowHasExtraTrailingStatus(host, true)) return true;
  for (const el of host.querySelectorAll(NATIVE_SIDEBAR_SPINNER_SEL)) {
    if (isShownStatus(el) && !isPinOnlyChrome(el) && !isMenuChrome(el)) return true;
  }
  for (const el of host.querySelectorAll("svg, mat-icon, .google-symbols, .lumi-symbols, .material-symbols-outlined, .material-symbols-rounded, span[style*='font-variation-settings'], [class*='spinner' i], [class*='loading' i]")) {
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

function isCircularRadius(br: string, size?: number): boolean {
  if (!br) return false;
  if (br === "50%" || br === "999px" || br === "9999px" || /50%/.test(br)) return true;
  if (size && size > 0) {
    const px = Number.parseFloat(br);
    if (Number.isFinite(px) && px >= size / 2 - 1) return true;
  }
  return false;
}

function isSolidDotStyle(el: Element, size?: number): boolean {
  if ((el.textContent || "").trim()) return false;
  try {
    const s = getComputedStyle(el);
    if (!isCircularRadius(s.borderRadius || "", size)) return false;
    return !isTransparentColor(s.backgroundColor || "");
  } catch {
    return false;
  }
}

function hasPseudoDot(el: Element): boolean {
  for (const pseudo of ["::before", "::after"] as const) {
    try {
      const s = getComputedStyle(el, pseudo);
      if (!s) continue;
      const content = (s.content || "").trim();
      if (!content || content === "none" || content === "normal") continue;
      if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") continue;
      const w = Number.parseFloat(s.width || "");
      const hVal = Number.parseFloat(s.height || "");
      if (!Number.isFinite(w) || !Number.isFinite(hVal)) continue;
      if (w < 4 || w > 16 || hVal < 4 || hVal > 16 || Math.abs(w - hVal) > 3) continue;
      if (!isCircularRadius(s.borderRadius || "", Math.min(w, hVal))) continue;
      if (!isTransparentColor(s.backgroundColor || "")) return true;
    } catch {
      /* tests */
    }
  }
  return false;
}

function isTrailingDotBox(el: Element, hostBox: DOMRect): boolean {
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.width > 16 || r.height < 4 || r.height > 16) return false;
  if (Math.abs(r.width - r.height) > 3) return false;
  return r.left > hostBox.right - 88 && r.right <= hostBox.right + 4;
}

export function rowHasNativeDot(row: ParentNode): boolean {
  const host = row as Element;
  for (const el of host.querySelectorAll(NATIVE_SIDEBAR_DOT_SEL)) {
    if (isShownStatus(el) && !isPinOnlyChrome(el) && !isMenuChrome(el) && !containsGgppMark(el)) return true;
  }
  try {
    for (const slot of host.querySelectorAll("remy-goal-status-badge, .hovered-trailing-content, .trailing-slot-content, .trailing-content")) {
      if (slot.closest?.(".ggpp-cls")) continue;
      if (hasPseudoDot(slot)) return true;
    }
  } catch {
    /* tests */
  }
  const box = typeof host.getBoundingClientRect === "function" ? host.getBoundingClientRect() : null;
  if (!box) return false;
  const seen = new Set<Element>();
  const consider = (el: Element) => {
    if (seen.has(el)) return false;
    seen.add(el);
    if (!isShownStatus(el) || isPinOnlyChrome(el) || isMenuChrome(el) || containsGgppMark(el)) return false;
    const tag = (el.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "BUTTON" || tag === "A") return false;
    if (/\bggpp-sb-check\b|\bggpp-cls\b/.test(classNameOf(el))) return false;
    if (!isTrailingDotBox(el, box)) return false;
    const r = el.getBoundingClientRect();
    return isSolidDotStyle(el, Math.min(r.width, r.height));
  };
  for (const el of host.querySelectorAll(TRAILING_RING_SEL)) {
    if (consider(el)) return true;
    for (const kid of shadowKids(el)) {
      if (consider(kid)) return true;
    }
  }
  return false;
}

function isReddishColor(color: string | null | undefined): boolean {
  if (!color) return false;
  const c = color.trim().toLowerCase();
  if (!c) return false;
  if (/^#(?:ea4335|d93025|f28b82|f2b8b5|ef4444|dc2626|e53935|f44336|ff5252)$/i.test(c)) return true;
  const m = c.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (!m) return false;
  const r = Number(m[1]);
  const g = Number(m[2]);
  const b = Number(m[3]);
  return r >= 180 && g <= 130 && b <= 130 && r - Math.max(g, b) >= 60;
}

function hasRedFlagTint(el: Element): boolean {
  try {
    const stroke = el.getAttribute?.("stroke");
    const fill = el.getAttribute?.("fill");
    if (isReddishColor(stroke) || isReddishColor(fill)) return true;
    const cs = getComputedStyle(el);
    if (isReddishColor(cs.color) || isReddishColor(cs.stroke) || isReddishColor(cs.fill)) return true;
    for (const shape of el.querySelectorAll?.("path, polygon, rect, line") ?? []) {
      if (isReddishColor(shape.getAttribute?.("stroke")) || isReddishColor(shape.getAttribute?.("fill"))) return true;
    }
  } catch {
    /* tests */
  }
  return false;
}

function isExplicitFlagNode(el: Element): boolean {
  const label = `${el.getAttribute?.("data-mat-icon-name") || ""} ${el.getAttribute?.("fonticon") || ""} ${el.getAttribute?.("aria-label") || ""} ${el.getAttribute?.("title") || ""} ${el.textContent || ""}`.toLowerCase();
  if (label.includes("flag") || label.includes("旗")) return true;
  try {
    if (el.matches?.(NATIVE_SIDEBAR_FLAG_SEL)) return true;
  } catch {
    /* stub */
  }
  try {
    const d = [...(el.querySelectorAll?.("path") ?? [])].map((p) => p.getAttribute?.("d") || "").join(" ");
    if (d && FLAG_PATH.test(d)) return true;
  } catch {
    /* stub */
  }
  return hasRedFlagTint(el);
}

function isStaticFlagOrDotElement(el: Element): boolean {
  if (isExplicitFlagNode(el)) return true;
  try {
    if (el.matches?.(NATIVE_SIDEBAR_DOT_SEL)) return true;
    if (el.querySelector?.(NATIVE_SIDEBAR_FLAG_SEL) || el.querySelector?.(NATIVE_SIDEBAR_DOT_SEL)) return true;
    for (const sub of el.querySelectorAll?.("svg, mat-icon, .google-symbols, .lumi-symbols, span") ?? []) {
      if (isExplicitFlagNode(sub)) return true;
    }
  } catch {
    /* stub */
  }
  const r = el.getBoundingClientRect?.();
  const sz = r && r.width > 0 && r.height > 0 ? Math.min(r.width, r.height) : undefined;
  return isSolidDotStyle(el, sz);
}

export function rowHasNativeFlag(row: ParentNode): boolean {
  const host = row as Element;
  for (const el of host.querySelectorAll(NATIVE_SIDEBAR_FLAG_SEL)) {
    if (isShownStatus(el) && !isPinChrome(el) && !isMenuChrome(el) && !el.closest(".ggpp-cls")) return true;
  }
  for (const el of host.querySelectorAll("svg, mat-icon, .google-symbols, .lumi-symbols, span[style*='font-variation-settings']")) {
    if (!isShownStatus(el) || isPinChrome(el) || isMenuChrome(el) || el.closest(".ggpp-cls")) continue;
    if (isExplicitFlagNode(el)) return true;
  }
  return false;
}

/** Native Gemini flag, spinner, or unread/completed dot already occupies the status slot. */
export function rowHasNativeStatusChrome(row: ParentNode): boolean {
  return rowHasNativeGeneratingSpinner(row) || rowHasNativeFlag(row) || rowHasNativeDot(row);
}

/** True only when remy-goal-status-badge actually renders a visible native icon/spinner (not an empty host on the active chat). */
export function goalBadgeHasVisibleNativeContent(row: ParentNode): boolean {
  const badge = row.querySelector("remy-goal-status-badge");
  if (!badge) return false;
  const kids = Array.from((badge as { children?: ArrayLike<Element> }).children ?? []);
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
  description: "Mark chats in the side panel as replying, finished, or errored.",
  tags: ["Chats", "Notifications"],
  icon: I.list,
  enabledByDefault: true,
  updated: "2026-12-12",
  dependencies: ["gemini"],
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const status = new Map<string, Status>();

    ctx.css(`
      ${gemini.SEL.conversationRow} { position: relative; }
      .ggpp-cls { display: inline-flex; align-items: center; justify-content: center; flex: none; box-sizing: border-box; width: 16px; height: 16px; margin: 0; padding: 0; line-height: 1; border-radius: 50%; pointer-events: none; vertical-align: middle; align-self: center; color: var(--gem-sys-color--on-surface, currentColor); }
      .ggpp-cls[data-s="live"] { background: transparent; border: none; }
      .ggpp-cls[data-s="live"] .ggpp-cls-icon { font-family: "Luminous Symbols", "Google Symbols", "Material Symbols Outlined", "Material Symbols Rounded", "lumi-symbols" !important; font-size: 16px; width: 16px; height: 16px; line-height: 16px; display: inline-flex; align-items: center; justify-content: center; color: currentColor; font-feature-settings: "liga"; font-variation-settings: "FILL" 0, "GRAD" 0, "ROND" 100, "opsz" 16, "wght" 330; -webkit-font-smoothing: antialiased; animation: ggpp-cls-spin 1.5s linear infinite; }
      .ggpp-cls[data-s="live"] .ggpp-cls-icon::before { content: attr(fonticon); }
      .ggpp-cls[data-s="done"]::after, .ggpp-cls[data-s="error"]::after { content: ""; display: block; width: 8px; height: 8px; border-radius: 50%; }
      .ggpp-cls[data-s="done"]::after { background: #3186ff; }
      .ggpp-cls[data-s="error"]::after { background: #ef4444; }
      @keyframes ggpp-cls-spin { to { transform: rotate(360deg); } }
      @media (prefers-reduced-motion: reduce) { .ggpp-cls[data-s="live"] .ggpp-cls-icon { animation: none; } }
      remy-goal-status-badge:has(.ggpp-cls) { display: inline-flex !important; flex-direction: row !important; align-items: center !important; justify-content: center !important; align-self: center !important; flex: none !important; min-width: 16px; height: 16px; min-height: 0 !important; line-height: 1 !important; opacity: 1 !important; visibility: visible !important; }
      ${gemini.SEL.conversationRow} :is(.hovered-trailing-content, .conversation-actions-container, .trailing-content):has(.ggpp-cls) { display: inline-flex !important; flex-direction: row !important; flex-wrap: nowrap !important; align-items: center !important; justify-content: flex-end !important; align-self: center !important; width: auto !important; min-height: 0 !important; gap: 4px; opacity: 1 !important; visibility: visible !important; }
      ${gemini.SEL.conversationRow}:has(.ggpp-cls) .conversation-pin-icon { display: inline-flex !important; align-items: center !important; align-self: center !important; flex: none !important; margin: 0 !important; }
      ${gemini.SEL.conversationRow}:not(:hover):not(:focus-within) .hovered-trailing-content:has(> .ggpp-cls) > :not(.ggpp-cls):not(.conversation-pin-icon),
      gem-nav-list-item[data-test-id='conversation']:not(:hover):not(:focus-within) .hovered-trailing-content:has(> .ggpp-cls) > :not(.ggpp-cls):not(.conversation-pin-icon) { display: none !important; }
      ${gemini.SEL.conversationRow}:is(:hover, :focus-within) .hovered-trailing-content:has(> .ggpp-cls) > :not(.ggpp-cls),
      gem-nav-list-item[data-test-id='conversation']:is(:hover, :focus-within) .hovered-trailing-content:has(> .ggpp-cls) > :not(.ggpp-cls) { display: inline-flex; opacity: 1 !important; visibility: visible !important; }
      [data-test-id='conversation'] > .ggpp-cls,
      [data-testid='conversation'] > .ggpp-cls,
      gem-nav-list-item[data-test-id='conversation'] > .ggpp-cls { position: absolute; inset-inline-end: 14px; top: 50%; transform: translateY(-50%); }
      :is([data-test-id='conversation'], [data-testid='conversation']):has(> .ggpp-cls) a { padding-inline-end: 28px; }
      :is([data-sidenav-island-root], [data-test-id='side-nav'], bard-sidenav) :is([data-test-id='conversation'], [data-testid='conversation']):not(gem-nav-list-item) > .ggpp-cls { inset-inline-end: 8px; }
      :is([data-sidenav-island-root], [data-test-id='side-nav'], bard-sidenav) :is([data-test-id='conversation'], [data-testid='conversation']):not(gem-nav-list-item):has(> .ggpp-cls) a { padding-inline-end: 32px; }
      :is([data-sidenav-island-root], [data-test-id='side-nav'], bard-sidenav) :is([data-test-id='conversation'], [data-testid='conversation'])[data-ggpp-cls-pinned="1"]:not(gem-nav-list-item) > .ggpp-cls { inset-inline-end: 30px; }
      :is([data-sidenav-island-root], [data-test-id='side-nav'], bard-sidenav) :is([data-test-id='conversation'], [data-testid='conversation'])[data-ggpp-cls-pinned="1"]:not(gem-nav-list-item):has(> .ggpp-cls) a { padding-inline-end: 52px; }
      ${gemini.SEL.conversationRow}:has([data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], button[aria-haspopup='menu']):is(:hover, :focus-within, :has([aria-expanded='true'])) > .ggpp-cls { display: none !important; }
      :where([data-test-id='conversation'], [data-testid='conversation'], :is([data-sidenav-island-root], [data-test-id='side-nav'], [data-testid='side-nav'], bard-sidenav) div:has(> [style*='--x-insetInlineEnd'] > [style*='--x-width'] > button[aria-haspopup='menu'])):not([data-pending='true']):not(:has(input:not(.ggpp-sb-check), textarea, [contenteditable='true'])):is(:hover, :focus-within, :has([aria-expanded='true'])) :where([data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], [style*='--x-insetInlineEnd'] > [style*='--x-width'] > button[aria-haspopup='menu']):not([hidden]) { opacity: 0.78 !important; visibility: visible !important; pointer-events: auto !important; }
      :where([data-test-id='conversation'], [data-testid='conversation'], :is([data-sidenav-island-root], [data-test-id='side-nav'], [data-testid='side-nav'], bard-sidenav) div:has(> [style*='--x-insetInlineEnd'] > [style*='--x-width'] > button[aria-haspopup='menu'])):not([data-pending='true']):not(:has(input:not(.ggpp-sb-check), textarea, [contenteditable='true'])) :where([data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], [style*='--x-insetInlineEnd'] > [style*='--x-width'] > button[aria-haspopup='menu']):not([hidden]):is(:hover, :focus-visible, [aria-expanded='true']) { opacity: 1 !important; visibility: visible !important; pointer-events: auto !important; }
      :where([data-test-id='conversation'], [data-testid='conversation'], :is([data-sidenav-island-root], [data-test-id='side-nav'], [data-testid='side-nav'], bard-sidenav) div:has(> [style*='--x-insetInlineEnd'] > [style*='--x-width'] > button[aria-haspopup='menu'])):not([data-pending='true']):not(:has(input:not(.ggpp-sb-check), textarea, [contenteditable='true'])):has(:where([data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], [style*='--x-width'] > button[aria-haspopup='menu']):not([hidden])):is(:hover, :focus-within, :has([aria-expanded='true'])) :where([style*='--x-insetInlineEnd'], [style*='--x-width']) > [aria-hidden='true']:not(button):not(:has(button)) { opacity: 0 !important; pointer-events: none !important; }
      :is([data-sidenav-island-root], [data-test-id='side-nav'], [data-testid='side-nav'], side-navigation-content, bard-sidenav, [data-sidenav-island-root] > *, bard-sidenav > *):is([data-collapsed='true'], [data-ggpp-sidenav-collapsed='1']):not([data-ggpp-never='1']):not([data-ggpp-never='2']):not([data-ggpp-never='3']):not([data-ggpp-never='4']) :where([data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], [style*='--x-insetInlineEnd'] > [style*='--x-width'] > button[aria-haspopup='menu']) { opacity: 0 !important; pointer-events: none !important; }
      :is([data-sidenav-island-root], [data-test-id='side-nav'], [data-testid='side-nav'], side-navigation-content, bard-sidenav, [data-sidenav-island-root] > *, bard-sidenav > *):is([data-collapsed='true'], [data-ggpp-sidenav-collapsed='1']) .ggpp-cls { display: none !important; opacity: 0 !important; pointer-events: none !important; }
      :is([data-sidenav-island-root], [data-test-id='side-nav'], [data-testid='side-nav'], side-navigation-content, bard-sidenav, [data-sidenav-island-root] > *, bard-sidenav > *):is([data-collapsed='true'], [data-ggpp-sidenav-collapsed='1']) :is([data-test-id='conversation'], [data-testid='conversation']):has(> .ggpp-cls) a { padding-inline-end: 0 !important; }
      ${gemini.SEL.conversationRow}:has([data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], button[aria-haspopup='menu']):is(:hover, :focus-within, :has([aria-expanded='true'])) :is(remy-goal-status-badge, .hovered-trailing-content) .ggpp-cls { display: none !important; }
      [data-ggpp-cls-active="1"]:has(circular-progress, [role='progressbar'], mat-progress-spinner, mat-spinner, [aria-busy='true'], [data-test-id*='spinner' i], [data-testid*='spinner' i], [data-test-id*='loading' i], [data-testid*='loading' i], [data-test-id*='progress' i], [data-testid*='progress' i], [data-mat-icon-name='progress_activity']:not(.ggpp-cls-icon), [fonticon='progress_activity']:not(.ggpp-cls-icon)) .ggpp-cls { display: none !important; }
      [data-ggpp-cls-active="1"]:has([data-mat-icon-name='flag'], [data-mat-icon-name='outlined_flag'], [fonticon='flag'], [fonticon='outlined_flag'], [data-test-id*='flag' i], [data-testid*='flag' i], [aria-label*='flag' i]:not([data-test-id='actions-menu-button']):not([data-testid='actions-menu-button']):not([aria-haspopup='menu']), [aria-label*='旗']:not([data-test-id='actions-menu-button']):not([data-testid='actions-menu-button']):not([aria-haspopup='menu']), [class*='unread' i]:not(.ggpp-cls), [data-test-id*='unread' i], [data-testid*='unread' i], [aria-label*='未读']:not([data-test-id='actions-menu-button']):not([data-testid='actions-menu-button']):not([aria-haspopup='menu']), [aria-label*='未讀']:not([data-test-id='actions-menu-button']):not([data-testid='actions-menu-button']):not([aria-haspopup='menu']), [class*='status-dot' i]:not(.ggpp-cls), [class*='unread-dot' i]:not(.ggpp-cls), [class*='notification-dot' i]:not(.ggpp-cls), [class*='indicator-dot' i]:not(.ggpp-cls)) .ggpp-cls:not([data-s="live"]) { display: none !important; }
      [data-ggpp-cls-live="1"] :is([data-ggpp-cls-stale-flag="1"], [data-mat-icon-name='flag'], [data-mat-icon-name='outlined_flag'], [fonticon='flag'], [fonticon='outlined_flag'], [data-test-id*='flag' i], [data-testid*='flag' i], [aria-label*='flag' i], [aria-label*='旗'], [class*='unread' i]:not(.ggpp-cls), [data-test-id*='unread' i], [data-testid*='unread' i], [aria-label*='未读'], [aria-label*='未讀'], [class*='status-dot' i]:not(.ggpp-cls), [class*='unread-dot' i]:not(.ggpp-cls), [class*='notification-dot' i]:not(.ggpp-cls), [class*='indicator-dot' i]:not(.ggpp-cls)):not([data-test-id='actions-menu-button']):not([data-testid='actions-menu-button']):not([aria-haspopup='menu']):not(:has([data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], button[aria-haspopup='menu'])):not([data-test-id='conversation-title']):not([data-testid='conversation-title']):not(a) { display: none !important; }
    `);

    const createNativeProgressIcon = () => {
      const el = document.createElement("span");
      el.setAttribute("role", "img");
      el.setAttribute("aria-hidden", "true");
      el.className = "ggpp-cls-icon notranslate lm-icon-m lumi-symbols mat-ligature-font";
      el.setAttribute("fonticon", "progress_activity");
      el.setAttribute("data-mat-icon-type", "font");
      el.setAttribute("data-mat-icon-name", "progress_activity");
      el.setAttribute("data-mat-icon-namespace", "lumi-symbols");
      return el;
    };

    const rawIdOf = (row: Element) =>
      row.getAttribute?.("data-conversation-id") ||
      row.querySelector?.("[data-conversation-id]")?.getAttribute?.("data-conversation-id") ||
      row.querySelector<HTMLAnchorElement>(gemini.SEL.conversationLink)?.href?.match(/\/((?:c_)?[0-9a-f]{8,})(?:[/?#]|$)/i)?.[1] ||
      null;
    const idOf = (row: Element) => normalizeConversationId(rawIdOf(row));
    const statusOf = (id: string | null | undefined): Status | undefined => {
      const k = normalizeConversationId(id);
      return k ? status.get(k) : undefined;
    };
    const relayTrackedLive = new Set<string>();
    const seenFlags = new Set<string>();
    const staticChromeCache = new WeakMap<Element, { status: Status; sig: string; hide: boolean }>();
    const rowFiberEnvCache = new WeakMap<object, any>();
    let lastRelayEnv: any = null;

    const classifyRelayConversationRecord = (
      rec: any,
      source?: any,
      isPendingProp = false,
    ): "running" | "waiting" | "failed" | "unread" | "idle" | null => {
      if (!rec || typeof rec !== "object") return isPendingProp ? "running" : null;
      const state = rec.conversationState ?? rec.clientConversationState;
      if (rec.clientIsPending === true || state === "CLIENT_CONVERSATION_STATE_RUNNING") {
        return "running";
      }
      if (state === "CLIENT_CONVERSATION_STATE_WAITING_FOR_USER") {
        return "waiting";
      }
      if (state === "CLIENT_CONVERSATION_STATE_FAILED") {
        return "failed";
      }
      if (isPendingProp) return "running";
      if (rec.isUnread === true || rec.unread === true || rec.hasUnreadReply === true) {
        return "unread";
      }
      const uMeta = rec.unreadMetadata;
      const uRec =
        uMeta && typeof uMeta === "object" && typeof uMeta.__ref === "string" && source
          ? source.get?.(uMeta.__ref)
          : uMeta;
      if (
        uRec &&
        typeof uRec === "object" &&
        (uRec.isUnread === true ||
          uRec.unread === true ||
          uRec.hasUnread === true ||
          (typeof uRec.unreadCount === "number" && uRec.unreadCount > 0))
      ) {
        return "unread";
      }
      return "idle";
    };

    const readRelayConversationStateById = (
      normId: string,
    ): "running" | "waiting" | "failed" | "unread" | "idle" | null => {
      if (!normId || !lastRelayEnv) return null;
      try {
        const source = lastRelayEnv.getStore?.()?.getSource?.();
        if (!source || typeof source.get !== "function") return null;
        const rec =
          source.get(`client:assistant_lamda_ClientConversation:c_${normId}`) ??
          source.get(`client:assistant_lamda_ClientConversation:${normId}`) ??
          source.get(`c_${normId}`) ??
          source.get(normId);
        return rec ? classifyRelayConversationRecord(rec, source, false) : null;
      } catch {
        return null;
      }
    };

    const readIslandRowRelayState = (row: Element): "running" | "waiting" | "failed" | "unread" | "idle" | null => {
      try {
        const target: any = (row as any).wrappedJSObject ?? row;
        let fiber: any = null;
        for (const k of Object.keys(target)) {
          if (k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")) {
            fiber = target[k];
            break;
          }
        }
        if (!fiber) return null;
        let cur = fiber;
        let depth = 0;
        let isPendingProp = false;
        let convRefId = "";
        let relayEnv: any = null;
        const visited: object[] = [];
        while (cur && depth < 400) {
          if (typeof cur === "object") {
            visited.push(cur);
            if (!relayEnv && rowFiberEnvCache.has(cur)) relayEnv = rowFiberEnvCache.get(cur);
          }
          const mp = cur.memoizedProps;
          if (mp && typeof mp === "object") {
            if (!convRefId && mp.conversation && typeof mp.conversation === "object" && typeof mp.conversation.__id === "string") {
              convRefId = mp.conversation.__id;
            }
            if (
              mp.isPending === true &&
              (depth <= 8 || (convRefId && mp.conversation && typeof mp.conversation === "object" && mp.conversation.__id === convRefId))
            ) {
              isPendingProp = true;
            }
            if (!relayEnv) {
              const candidates = [
                mp.queryRef?.environment,
                mp.initialQueryRef?.environment,
                mp.environment,
                mp.relayEnvironment,
                mp.value?.environment,
                mp.value,
              ];
              for (const c of candidates) {
                if (c && typeof c === "object" && typeof c.getStore === "function") {
                  relayEnv = c;
                  break;
                }
              }
            }
          }
          if (!relayEnv && cur.memoizedState && typeof cur.memoizedState === "object") {
            let hook = cur.memoizedState;
            let hGuard = 0;
            while (hook && hGuard < 32) {
              const ms = hook.memoizedState;
              if (ms && typeof ms === "object") {
                if (typeof ms.getStore === "function") {
                  relayEnv = ms;
                  break;
                }
                if (Array.isArray(ms) && ms[0] && typeof ms[0].getStore === "function") {
                  relayEnv = ms[0];
                  break;
                }
              }
              hook = hook.next;
              hGuard++;
            }
          }
          if (convRefId && relayEnv) break;
          cur = cur.return;
          depth++;
        }
        if (relayEnv) {
          lastRelayEnv = relayEnv;
          for (const f of visited) rowFiberEnvCache.set(f, relayEnv);
        }
        const env = relayEnv ?? lastRelayEnv;
        if (env && convRefId) {
          const source = env.getStore?.()?.getSource?.();
          const rec = source?.get?.(convRefId);
          if (rec && typeof rec === "object") {
            return classifyRelayConversationRecord(rec, source, isPendingProp);
          }
        }
        return isPendingProp ? "running" : null;
      } catch {
        return null;
      }
    };

    const chromeSignature = (row: Element): string => {
      const childCount = row.childElementCount ?? 0;
      const icons = Array.from(
        row.querySelectorAll("svg, mat-icon, .lumi-symbols, .google-symbols, .material-symbols-outlined, .material-symbols-rounded, span[style*='font-variation-settings'], [role='progressbar'], circular-progress, mat-progress-spinner, mat-spinner"),
      );
      const tags = icons
        .slice(0, 6)
        .map(
          (ic) =>
            `${ic.tagName}:${ic.getAttribute?.("fonticon") || ic.getAttribute?.("data-mat-icon-name") || ic.getAttribute?.("stroke") || (ic.textContent || "").trim().slice(0, 18)}`,
        )
        .join("|");
      return `${childCount}:${icons.length}:${tags}`;
    };

    const clearStaleFlagMarks = (row: Element) => {
      if (row.hasAttribute?.("data-ggpp-cls-live")) row.removeAttribute?.("data-ggpp-cls-live");
      try {
        for (const f of row.querySelectorAll?.("[data-ggpp-cls-stale-flag]") ?? []) {
          f.removeAttribute?.("data-ggpp-cls-stale-flag");
        }
      } catch {
        /* stub */
      }
    };

    function paint() {
      const rows = gemini.qa(gemini.SEL.conversationRow);
      const activeConvKey = normalizeConversationId(gemini.route().conversationId);
      const activeIsGenerating = Boolean(activeConvKey && gemini.isGenerating());
      // Read phase: compute desired state for every row before mutating the DOM to avoid layout thrashing.
      const plans: Array<{ row: HTMLElement; s: Status | undefined; mark: HTMLElement | null; hide: boolean }> = [];
      for (const row of rows) {
        const id = idOf(row);
        let s = id ? status.get(id) : undefined;
        if (id && id === activeConvKey) {
          const fgRelay = readIslandRowRelayState(row);
          if (fgRelay === "waiting" || (!activeIsGenerating && rowHasNativeFlag(row))) seenFlags.add(id);
          else seenFlags.delete(id);
          if (activeIsGenerating && s !== "live") {
            status.set(id, "live");
            s = "live";
          } else if (!activeIsGenerating && s === "live") {
            status.delete(id);
            relayTrackedLive.delete(id);
            s = undefined;
          } else if (!activeIsGenerating && !document.hidden && s === "done") {
            status.delete(id);
            s = undefined;
          }
        } else if (id) {
          const relayState = readIslandRowRelayState(row);
          const hasNativeSpinner = rowHasNativeGeneratingSpinner(row);
          const hasNativeDot = !hasNativeSpinner && rowHasNativeDot(row);
          const hasFlag = relayState === "waiting" || (!hasNativeSpinner && s !== "live" && rowHasNativeFlag(row));
          if (hasFlag) seenFlags.add(id);
          else seenFlags.delete(id);
          if (hasNativeDot && s === "live") {
            // Gemini already rendered a native unread/completed dot without a native spinner:
            // reconcile stale live state immediately so GG++ never wraps a spinner around the dot.
            relayTrackedLive.delete(id);
            status.set(id, "done");
            s = "done";
          } else if (relayState === "running" && !hasNativeDot && s !== "live") {
            status.set(id, "live");
            relayTrackedLive.add(id);
            s = "live";
          } else if (s === "live" && relayState === "failed") {
            relayTrackedLive.delete(id);
            status.set(id, "error");
            s = "error";
          } else if (s === "live" && relayState === "waiting") {
            // Background chat paused on a tool consent prompt: yield immediately to Gemini's red flag.
            relayTrackedLive.delete(id);
            status.delete(id);
            seenFlags.add(id);
            s = undefined;
          } else if (s === "live" && (relayState === "idle" || relayState === "unread") && !hasNativeSpinner) {
            relayTrackedLive.delete(id);
            status.set(id, "done");
            s = "done";
          }
        }
        const mark = row.querySelector<HTMLElement>(".ggpp-cls");
        let hide = !s;
        if (!hide && s) {
          if (s === "done" || s === "error") {
            const sig = chromeSignature(row);
            const cached = staticChromeCache.get(row);
            if (cached && cached.status === s && cached.sig === sig) {
              hide = cached.hide;
            } else {
              hide = shouldHideChatListStatus(goalBadgeHasVisibleNativeContent(row)) || rowHasNativeStatusChrome(row);
              staticChromeCache.set(row, { status: s, sig, hide });
            }
          } else {
            // For `s === "live"`, never let a stale red flag (`WAITING_FOR_USER`) or unread dot suppress the live spinner;
            // only yield when Gemini itself is rendering an active native generating spinner on the row.
            staticChromeCache.delete(row);
            hide = rowHasNativeGeneratingSpinner(row);
          }
        } else {
          staticChromeCache.delete(row);
        }
        plans.push({ row, s, mark, hide });
      }
      // Write phase: apply all DOM mutations in a single batch.
      for (const plan of plans) {
        const { row, s, hide } = plan;
        if (hide || !s) {
          if (row.hasAttribute?.("data-ggpp-cls-active")) row.removeAttribute?.("data-ggpp-cls-active");
          if (row.hasAttribute?.("data-ggpp-cls-pinned")) row.removeAttribute?.("data-ggpp-cls-pinned");
          clearStaleFlagMarks(row);
          plan.mark?.remove();
          continue;
        }
        if (row.getAttribute?.("data-ggpp-cls-active") !== "1") row.setAttribute?.("data-ggpp-cls-active", "1");
        if (s === "live") {
          if (row.getAttribute?.("data-ggpp-cls-live") !== "1") row.setAttribute?.("data-ggpp-cls-live", "1");
          try {
            for (const el of row.querySelectorAll?.("svg, mat-icon, .google-symbols, .lumi-symbols, span[style*='font-variation-settings']") ?? []) {
              if (el.closest?.(".ggpp-cls") || isPinChrome(el) || isMenuChrome(el)) continue;
              if (isExplicitFlagNode(el) && el.getAttribute?.("data-ggpp-cls-stale-flag") !== "1") {
                el.setAttribute?.("data-ggpp-cls-stale-flag", "1");
              }
            }
          } catch {
            /* stub */
          }
        } else {
          clearStaleFlagMarks(row);
        }
        if (rowHasNativePinIcon(row)) {
          if (row.getAttribute?.("data-ggpp-cls-pinned") !== "1") row.setAttribute?.("data-ggpp-cls-pinned", "1");
        } else if (row.hasAttribute?.("data-ggpp-cls-pinned")) {
          row.removeAttribute?.("data-ggpp-cls-pinned");
        }
        let mark = plan.mark;
        if (!mark) {
          mark = h("span", { class: "ggpp-cls", "aria-hidden": "true" });
        }
        placeStatusMark(row, mark);
        if (mark.dataset.s !== s) mark.dataset.s = s;
        if (s === "live") {
          if (!mark.querySelector(".ggpp-cls-icon")) {
            mark.replaceChildren(createNativeProgressIcon());
          }
        } else if (mark.firstChild) {
          mark.textContent = "";
        }
        const nextTitle = s === "live" ? "Replying…" : s === "done" ? "New reply" : "Ended with an error";
        if (mark.getAttribute?.("data-ggpp-tooltip") !== nextTitle) {
          mark.setAttribute?.("data-ggpp-tooltip", nextTitle);
          mark.setAttribute?.("data-ggpp-tooltip-pos", "above");
          if (mark.hasAttribute?.("title")) mark.removeAttribute?.("title");
        }
      }
    }

    let paintScheduled = false;
    const schedulePaint = () => {
      if (paintScheduled) return;
      paintScheduled = true;
      nextFrame(() => {
        paintScheduled = false;
        paint();
      });
    };
    const set = (id: string | null | undefined, s: Status | null) => {
      const k = normalizeConversationId(id);
      if (!k) return;
      const prev = status.get(k);
      if (s) status.set(k, s);
      else status.delete(k);
      paint();
      if (prev !== (s ?? undefined)) {
        if (s === "live" || s === "done" || s === "error") seenFlags.delete(k);
        ctx.emit?.("chatListStatus:changed", { conversationId: k, status: s });
      }
    };

    const hasForegroundPendingConsent = (): boolean => {
      if (typeof document === "undefined") return false;
      try {
        const cards = document.querySelectorAll<HTMLElement>(
          "vega-consent-bubble, [data-testid*='consent-card' i], [data-test-id*='consent-card' i], [data-testid*='tool-confirmation' i], [data-test-id*='tool-confirmation' i]",
        );
        for (const card of cards) {
          if (isVisible(card)) return true;
        }
      } catch {
        /* ignore */
      }
      return false;
    };

    const getResolvedStatus = (rawId: string | null | undefined): "live" | "flag" | "error" | "done" | "idle" => {
      const k = normalizeConversationId(rawId);
      if (!k || k === "home") return "idle";
      const activeKey = normalizeConversationId(gemini.route().conversationId);
      const tracked = status.get(k);
      const row = findSidebarRowForConversation(gemini.qa(gemini.SEL.conversationRow), k, gemini.SEL.conversationLink);
      const relayState = (row ? readIslandRowRelayState(row) : null) ?? readRelayConversationStateById(k);

      if (activeKey && k === activeKey) {
        if (hasForegroundPendingConsent()) return "flag";
        if (gemini.isGenerating() || relayState === "running" || (row && rowHasNativeGeneratingSpinner(row))) {
          return "live";
        }
        if (relayState === "waiting" || (row && rowHasNativeFlag(row))) {
          seenFlags.add(k);
          return "flag";
        }
        seenFlags.delete(k);
        if (tracked === "error" || relayState === "failed") return "error";
        return "idle";
      }

      if (relayState === "waiting") {
        seenFlags.add(k);
        return "flag";
      }
      if (relayState === "running" || (row && rowHasNativeGeneratingSpinner(row)) || tracked === "live") {
        seenFlags.delete(k);
        return "live";
      }
      if (row) {
        if (rowHasNativeFlag(row)) {
          seenFlags.add(k);
          return "flag";
        }
        seenFlags.delete(k);
        if (tracked === "error" || relayState === "failed") return "error";
        if (tracked === "done" || relayState === "unread" || rowHasNativeDot(row)) return "done";
        return "idle";
      }
      if (seenFlags.has(k)) return "flag";
      if (tracked === "error" || relayState === "failed") return "error";
      if (tracked === "done" || relayState === "unread") return "done";
      return "idle";
    };
    ctx.provide?.("chatListStatus", { getResolvedStatus } satisfies ChatListStatusApi);

    let pendingNewLive = false;
    ctx.on("gemini:response-start", (e: ResponseEvent) => {
      if (e.conversationId) {
        pendingNewLive = false;
        set(e.conversationId, "live");
      } else {
        const curId = gemini.route().conversationId;
        if (curId) {
          pendingNewLive = false;
          set(curId, "live");
        } else {
          pendingNewLive = true;
        }
      }
    });
    ctx.on("gemini:stream-start", (e: ResponseEvent) => {
      const curId = gemini.route().conversationId;
      if (!sameConversationId(e.conversationId, curId)) {
        set(e.conversationId, "live");
      } else if (curId && gemini.isGenerating()) {
        set(curId, "live");
      }
    });
    ctx.on("gemini:response-left", (e: ResponseEvent) => set(e.conversationId, "live"));
    // A left chat whose stream was cut off: we can't tell how it ends, so drop the spinner.
    ctx.on("gemini:response-lost", (e: ResponseEvent) => statusOf(e.conversationId) === "live" && set(e.conversationId, null));
    const rowStillSpinning = (id: string | null | undefined): boolean => {
      if (!id) return false;
      const row = findSidebarRowForConversation(gemini.qa(gemini.SEL.conversationRow), id, gemini.SEL.conversationLink);
      if (!row) return false;
      return rowHasNativeGeneratingSpinner(row) || rowShowsNativeSpinner(row);
    };

    ctx.on("gemini:response-elsewhere", (e: ResponseEvent) => {
      if (!e.conversationId) return;
      const curId = gemini.route().conversationId;
      const isCurrent = sameConversationId(e.conversationId, curId);
      if (!e.error && ((isCurrent && gemini.isGenerating()) || rowStillSpinning(e.conversationId))) {
        set(e.conversationId, "live");
        return;
      }
      const open = isCurrent && !document.hidden;
      set(e.conversationId, e.error ? "error" : open ? null : "done");
    });
    ctx.on("gemini:response-end", (e: ResponseEvent) => {
      const curId = gemini.route().conversationId;
      const targetId = e.conversationId ?? curId;
      const isCurrent = e.conversationId == null || sameConversationId(e.conversationId, curId);
      if (!e.error && !e.interrupted && ((isCurrent && gemini.isGenerating()) || rowStillSpinning(targetId))) {
        if (targetId) set(targetId, "live");
        return;
      }
      pendingNewLive = false;
      const open = isCurrent && !e.hidden && !document.hidden;
      set(targetId, e.error ? "error" : open || e.interrupted ? null : "done");
    });
    ctx.on("gemini:route", () => {
      const id = gemini.route().conversationId;
      if (id && (gemini.isGenerating() || pendingNewLive)) {
        pendingNewLive = false;
        set(id, "live");
      } else if (id && statusOf(id) !== "live") {
        set(id, null);
      }
    });
    // Keep the active chat's spinner in sync (including when native Gemini hides it on the current chat or subagents are running).
    const syncActiveGenerating = () => {
      const id = gemini.route().conversationId;
      if (!id) return false;
      const active = gemini.isGenerating();
      const cur = statusOf(id);
      if (active && cur !== "live") {
        set(id, "live");
        return true;
      }
      if (!active && (cur === "live" || (!document.hidden && cur === "done"))) {
        set(id, null);
        return true;
      }
      return false;
    };
    ctx.on("gemini:generating", () => {
      if (!syncActiveGenerating()) paint();
    });
    ctx.on("gemini:send", () => {
      const curId = gemini.route().conversationId;
      if (curId) {
        pendingNewLive = false;
        set(curId, "live");
      } else {
        pendingNewLive = true;
      }
    });
    ctx.setInterval(() => {
      if (document.hidden) return;
      if (!syncActiveGenerating() && status.size > 0) paint();
    }, 500);
    syncActiveGenerating();
    document.addEventListener(
      "visibilitychange",
      () => {
        const id = gemini.route().conversationId;
        if (!document.hidden && id) {
          if (gemini.isGenerating()) set(id, "live");
          else if (statusOf(id) === "done") set(id, null);
        }
      },
      { signal: ctx.signal },
    );
    ctx.cleanup(gemini.watch(gemini.SEL.conversationRow, () => schedulePaint()));
    if (gemini.SEL.sidenav && typeof MutationObserver === "function") {
      ctx.cleanup(
        gemini.watch(gemini.SEL.sidenav, (nav) => {
          const mo = new MutationObserver((records) => {
            for (const r of records) {
              const t = r.target as Element | null;
              if (t?.closest?.(".ggpp-cls")) continue;
              if (r.type === "attributes") {
                const attr = r.attributeName ?? "";
                if (attr.startsWith("data-ggpp-cls")) continue;
              }
              schedulePaint();
              return;
            }
          });
          mo.observe(nav, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["aria-label", "fonticon", "data-mat-icon-name", "stroke", "hidden", "aria-current", "style", "data-status", "data-conversation-id"],
          });
          return () => mo.disconnect();
        }),
      );
    }
    ctx.cleanup(() => {
      document.querySelectorAll(".ggpp-cls").forEach((n) => n.remove());
      document.querySelectorAll("[data-ggpp-cls-active]").forEach((n) => n.removeAttribute("data-ggpp-cls-active"));
      document.querySelectorAll("[data-ggpp-cls-live]").forEach((n) => n.removeAttribute("data-ggpp-cls-live"));
      document.querySelectorAll("[data-ggpp-cls-stale-flag]").forEach((n) => n.removeAttribute("data-ggpp-cls-stale-flag"));
    });
  },
});
