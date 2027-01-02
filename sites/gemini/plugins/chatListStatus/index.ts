import { definePlugin } from "../../shims/types";
import { classString, eventElement, h, isVisible, nextFrame } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi, ResponseEvent } from "../gemini";
import {
  findSidebarRowForConversation,
  normalizeConversationId,
  readRelayConversationState,
  responseIsTrulyFinalized,
  rowShowsNativeSpinner,
  sameConversationId,
} from "../gemini/generationState";
import {
  findExactReactFiber,
  getPageWindow,
  isArrayLikeList,
  toPageCallback,
  toPageData,
} from "../gemini/islandTurnSource";
import { shouldHideChatListStatus } from "../gemini/taskLayout";
import {
  ACTION_TRANSITION_SHIELD_MS,
  createCrossTabChatStatusBus,
  FOREGROUND_AUTHORITY_SHIELD_MS,
  isCrossTabRecordEligibleAgainstServer,
  LIVE_STATUS_HEARTBEAT_MS,
  type CrossTabAuthority,
  type CrossTabConvStatusRecord,
  type ResolvedConvStatus,
} from "./crossTabStatusBus";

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
  "[data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], .ggpp-cls-menu-btn, [aria-label*='More options' i], [aria-label*='More action' i], [aria-label*='更多选项'], [aria-label*='更多選項'], [aria-label*='更多動作選項'], [aria-label*='更多操作']";
const FLAG_PATH = /M14\.4\s*6|M14\s+6l-1-2H5v17|M5 21V4h9|M14\.05\s*4\.5/i;
const SPINNER_NAME =
  /progress_activity|autorenew|(?:^|\s)sync(?:\s|$)|spinner|loading|generating|in\s+progress|in\s+a\s+call|思考中|生成中|回复中|回覆中|通话中|通話中|进行中|進行中|运行中|運行中/i;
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
    const pinAnc = el.closest(PIN_SEL);
    if (
      pinAnc &&
      pinAnc.tagName?.toUpperCase() !== "A" &&
      !pinAnc.matches?.("[data-test-id='conversation'], [data-testid='conversation']") &&
      !pinAnc.querySelector?.("[data-test-id='conversation-title'], [data-testid='conversation-title'], .title-text")
    ) {
      return true;
    }
  } catch {
    /* tests / invalid selector */
  }
  const label = `${el.getAttribute?.("aria-label") || ""} ${el.getAttribute?.("title") || ""}`;
  return PIN_LABEL.test(label);
}

function rowHasNativePinIcon(row: Element): boolean {
  try {
    for (const el of row.querySelectorAll("mat-icon, .lumi-symbols, .google-symbols, .material-symbols-outlined, .material-symbols-rounded, span[style*='font-variation-settings'], svg, [aria-label]")) {
      if (el.closest?.(".ggpp-cls, .ggpp-cls-menu-btn")) continue;
      if (isPinChrome(el) && isShownStatus(el)) return true;
    }
  } catch {
    /* tests */
  }
  return false;
}

function looksLikeGeneratingMark(el: Element): boolean {
  if (el.closest?.(".ggpp-cls, .ggpp-cls-menu-btn")) return false;
  if (looksLikeNamedSpinner(el) || isCircularSpinStyle(el)) return true;
  try {
    const circles = el.querySelectorAll?.("circle");
    if (circles && [...circles].some((c) => !c.closest?.(".ggpp-cls, .ggpp-cls-menu-btn"))) return true;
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
  if (el.closest?.(".ggpp-cls, .ggpp-cls-menu-btn")) return true;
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

function isHoverConcealedRightSlotBadge(el: Element): boolean {
  try {
    const slot = el.closest?.("[style*='--x-width'], .xvy4d1p, .xgd8bvy");
    if (!slot) return false;
    const row = slot.closest?.("[data-test-id='conversation'], [data-testid='conversation']");
    if (
      !row ||
      !row.matches?.(
        ":hover, :focus-within, :has(:is([data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], button[aria-haspopup='menu'], .ggpp-cls-menu-btn)[aria-expanded='true'])",
      )
    ) {
      return false;
    }
    return Boolean(
      row.querySelector?.(
        "[data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], button[aria-haspopup='menu'], .ggpp-cls-menu-btn",
      ),
    );
  } catch {
    return false;
  }
}

function isShownStatus(el: Element): boolean {
  if (el.closest?.(".ggpp-cls, .ggpp-cls-menu-btn")) return false;
  try {
    const s = getComputedStyle(el);
    if (s.display === "none") return false;
    if (s.visibility === "hidden" || s.opacity === "0") {
      if (isHoverConcealedRightSlotBadge(el)) {
        const r = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
        return !r || (r.width > 0 && r.height > 0);
      }
      return false;
    }
  } catch {
    /* tests / detached */
  }
  return isVisible(el);
}

function isTransparentColor(color: string): boolean {
  const c = color.trim().toLowerCase();
  return !c || c === "transparent" || c === "rgba(0, 0, 0, 0)" || /,\s*0\)$/.test(c);
}

function readComputedBorderRadius(s: CSSStyleDeclaration): string {
  const ext = s as unknown as {
    borderStartStartRadius?: string;
    borderEndEndRadius?: string;
  };
  return (
    s.borderRadius ||
    s.borderTopLeftRadius ||
    ext.borderStartStartRadius ||
    s.borderBottomRightRadius ||
    ext.borderEndEndRadius ||
    ""
  );
}

function isCircularSpinStyle(el: Element): boolean {
  try {
    const s = getComputedStyle(el);
    if (s.animationName && s.animationName !== "none") return true;
    const br = readComputedBorderRadius(s);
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
  return r.left > hostBox.right - 116 && r.right <= hostBox.right + 4;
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
    if (!isCircularRadius(readComputedBorderRadius(s), size)) return false;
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
      if (!isCircularRadius(readComputedBorderRadius(s), Math.min(w, hVal))) continue;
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
  return r.left > hostBox.right - 116 && r.right <= hostBox.right + 4;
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
  if (/^#(?:ea4335|d93025|f28b82|f2b8b5|ef4444|dc2626|e53935|f44336|ff5252|fa7b17|f9ab00|e37400|fb8c00|f57c00|ff6d00|ff9100)$/i.test(c)) return true;
  const m = c.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (!m) return false;
  const r = Number(m[1]);
  const g = Number(m[2]);
  const b = Number(m[3]);
  if (r >= 180 && g <= 130 && b <= 130 && r - Math.max(g, b) >= 60) return true;
  return r >= 185 && g >= 85 && g <= 180 && b <= 85 && r - b >= 110 && r - g >= 35;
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
  const prevParent = mark.parentElement;
  const setSlot = (slot: Element | null) => {
    if (prevParent && prevParent !== slot && !prevParent.querySelector?.(".ggpp-cls")) {
      prevParent.removeAttribute?.("data-ggpp-cls-slot");
    }
    if (slot && slot.getAttribute?.("data-ggpp-cls-slot") !== "1") {
      slot.setAttribute?.("data-ggpp-cls-slot", "1");
    }
    if (slot === row) {
      if (row.getAttribute?.("data-ggpp-cls-direct") !== "1") row.setAttribute?.("data-ggpp-cls-direct", "1");
    } else if (row.hasAttribute?.("data-ggpp-cls-direct")) {
      row.removeAttribute?.("data-ggpp-cls-direct");
    }
  };
  const badge = row.querySelector("remy-goal-status-badge");
  if (badge) {
    if (mark.parentElement !== badge) badge.append(mark);
    setSlot(badge);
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
    setSlot(trail);
    return;
  }
  const pin = row.querySelector(".conversation-pin-icon");
  if (pin) {
    if (mark.nextElementSibling !== pin) pin.before(mark);
    setSlot(mark.parentElement ?? row);
    return;
  }
  if (mark.parentElement !== row) row.append(mark);
  setSlot(row);
}

type ChatStatusWaitMode = "full" | "turn";

function normalizeChatStatusWaitMode(v: unknown): ChatStatusWaitMode {
  return v === "turn" ? "turn" : "full";
}

export default definePlugin({
  id: "chatListStatus",
  name: "ChatListStatus",
  description: "Mark chats in the side panel as replying, finished, or errored.",
  tags: ["Chats", "Notifications"],
  icon: I.list,
  enabledByDefault: true,
  updated: "2026-12-26",
  dependencies: ["gemini"],
  liveSettings: true,
  settings: {
    waitMode: {
      type: "select",
      label: "Completion timing",
      description:
        "Full finish holds the replying state across subagents and post-subagent synthesis; This reply updates as soon as each reply finishes.",
      default: "full",
      options: [
        { value: "full", label: "Full finish (wait for subagents & final synthesis)" },
        { value: "turn", label: "This reply (update right after current reply)" },
      ],
    },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const status = new Map<string, Status>();
    const awaitingSynthesisConvs = new Set<string>();
    const getWaitMode = (): ChatStatusWaitMode => normalizeChatStatusWaitMode(ctx.settings?.waitMode);
    const isActiveBusy = (): boolean => {
      if (getWaitMode() === "turn") {
        return typeof gemini.isReplyStreaming === "function" ? gemini.isReplyStreaming() : gemini.isGenerating();
      }
      return gemini.isGenerating() || Boolean(gemini.isAwaitingSubagentSynthesis?.());
    };
    let crossTabBusRef: { tabId: string; get: (cid: string | null | undefined) => { sourceTabId: string; state: string; awaitingSynthesis?: boolean } | null } | null = null;
    const isConvHoldingSynthesis = (rawId: string | null | undefined): boolean => {
      if (getWaitMode() !== "full") return false;
      const k = normalizeConversationId(rawId);
      if (!k) return false;
      if (typeof gemini.isAwaitingSubagentSynthesis === "function") {
        const activeKey = normalizeConversationId(gemini.route().conversationId);
        const geminiHolding = Boolean(gemini.isAwaitingSubagentSynthesis(k));
        if (geminiHolding) return true;
        if (k === activeKey) {
          awaitingSynthesisConvs.delete(k);
          return false;
        }
        const peerRec = crossTabBusRef?.get(k) ?? null;
        const peerHolds = Boolean(
          peerRec &&
            peerRec.sourceTabId !== crossTabBusRef?.tabId &&
            peerRec.state === "live" &&
            peerRec.awaitingSynthesis,
        );
        if (!peerHolds) {
          awaitingSynthesisConvs.delete(k);
          return false;
        }
        return true;
      }
      return awaitingSynthesisConvs.has(k);
    };

    const ROW_MENU_BTN_CSS =
      "[data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], .ggpp-cls-menu-btn, [style*='--x-insetInlineEnd'] > [style*='--x-width'] > button[aria-haspopup='menu']";
    const ROW_HOST_CSS = "[data-test-id='conversation'], [data-testid='conversation'], gem-nav-list-item[data-test-id='conversation']";
    const ROW_ENGAGED_PSEUDO_CSS = ":is(:hover, :focus-within, [data-ggpp-cls-row-menu-open='1'])";
    const COLLAPSED_SIDENAV_CSS =
      ":is([data-sidenav-island-root], [data-test-id='side-nav'], [data-testid='side-nav'], side-navigation-content, bard-sidenav):is([data-collapsed='true'], [data-ggpp-sidenav-collapsed='1'])";

    ctx.css(`
      ${gemini.SEL.conversationRow} { position: relative; }
      .ggpp-cls { display: inline-flex; align-items: center; justify-content: center; flex: none; box-sizing: border-box; width: 16px; height: 16px; margin: 0; padding: 0; line-height: 1; border-radius: 50%; pointer-events: none; vertical-align: middle; align-self: center; color: var(--gem-sys-color--on-surface, currentColor); }
      ${gemini.SEL.conversationRow}:not([data-ggpp-cls-has-menu="1"]) .ggpp-cls { pointer-events: auto; }
      .ggpp-cls[data-s="live"] { background: transparent; border: none; }
      .ggpp-cls[data-s="live"] .ggpp-cls-icon { font-family: "Luminous Symbols", "Google Symbols", "Material Symbols Outlined", "Material Symbols Rounded", "lumi-symbols" !important; font-size: 16px; width: 16px; height: 16px; line-height: 16px; display: inline-flex; align-items: center; justify-content: center; color: currentColor; font-feature-settings: "liga"; font-variation-settings: "FILL" 0, "GRAD" 0, "ROND" 100, "opsz" 16, "wght" 330; -webkit-font-smoothing: antialiased; animation: ggpp-cls-spin 1.5s linear infinite; }
      .ggpp-cls[data-s="live"] .ggpp-cls-icon::before { content: attr(fonticon); }
      .ggpp-cls[data-s="done"]::after, .ggpp-cls[data-s="error"]::after { content: ""; display: block; width: 8px; height: 8px; border-radius: 50%; }
      .ggpp-cls[data-s="done"]::after { background: #3186ff; }
      .ggpp-cls[data-s="error"]::after { background: #ef4444; }
      .ggpp-cls-menu-btn { appearance: none; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; width: 24px !important; height: 24px !important; min-width: 24px !important; min-height: 24px !important; max-width: 24px !important; max-height: 24px !important; margin: 0; padding: 0; border: none; border-radius: 9999px; background: transparent !important; color: var(--gem-sys-color--on-surface, rgb(31, 31, 31)); cursor: pointer; opacity: 0; visibility: hidden; pointer-events: none; z-index: 2; transition: opacity 120ms ease; }
      :is(html[data-color-scheme="dark"], body.dark-theme) .ggpp-cls-menu-btn { color: rgb(230, 230, 230); }
      [style*='--x-width'] > .ggpp-cls-menu-btn { position: absolute; inset: auto; left: 50%; top: 50%; transform: translate(-50%, -50%); }
      :is([data-test-id='conversation'], [data-testid='conversation'], gem-nav-list-item[data-test-id='conversation']) > .ggpp-cls-menu-btn { position: absolute; inset-inline-end: 4px; top: 50%; transform: translateY(-50%); }
      .ggpp-cls-menu-btn:is(:hover, [aria-expanded='true']) { background: transparent !important; }
      .ggpp-cls-menu-btn:focus-visible { outline: 2px solid var(--gem-sys-color--on-surface, currentColor); outline-offset: 1px; }
      .ggpp-cls-lumi-icon { font-family: "Luminous Symbols", "Google Symbols", "Material Symbols Outlined", "Material Symbols Rounded", "lumi-symbols", sans-serif !important; font-size: 20px; width: 20px; height: 20px; line-height: 20px; display: inline-flex; align-items: center; justify-content: center; flex: none; color: inherit; font-weight: 400; font-style: normal; font-feature-settings: "liga"; font-variation-settings: "FILL" 0, "GRAD" 0, "ROND" 100, "opsz" 20, "wght" 320; -webkit-font-smoothing: antialiased; user-select: none; pointer-events: none; }
      .ggpp-cls-lumi-icon.ggpp-cls-google-icon { font-family: "Google Symbols", "Material Symbols Rounded", "Material Symbols Outlined", sans-serif !important; }
      .ggpp-cls-lumi-icon::before { content: attr(fonticon); }
      .ggpp-cls-native-menu { position: fixed; z-index: 2147483046; box-sizing: border-box; width: 240px; padding: 8px; margin: 0; border: none; outline: none; border-radius: 28px; background-color: rgb(255, 255, 255); color: rgb(31, 31, 31); box-shadow: rgba(0, 0, 0, 0.14) 0px 0px 20px 0px; font-family: "Google Sans Flex", "Google Sans Text", "Google Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: block; max-height: min(70vh, calc(100vh - 16px)); overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; }
      body.ggpp-cls-menu-open :is([data-base-ui-portal], [data-floating-ui-portal]):not([data-ggpp-cls-portal]) :is([role="tooltip"], [data-open][data-side]:not([role="menu"]):not([role="dialog"]):not([role="alertdialog"]):not([role="listbox"]):not([role="status"]):not([role="alert"]):not([data-luminous-snackbar-content])) { opacity: 0 !important; visibility: hidden !important; pointer-events: none !important; }
      :is(html[data-color-scheme="dark"], body.dark-theme) .ggpp-cls-native-menu { background-color: rgb(31, 31, 31); color: rgb(230, 230, 230); box-shadow: rgba(0, 0, 0, 0.28) 0px 0px 20px 0px; }
      .ggpp-cls-native-menu [role="menuitem"] { position: relative; display: block; box-sizing: border-box; width: 100%; min-height: 37px; padding: 8px; margin: 0; border: none; border-radius: 20px; background: transparent; color: inherit; cursor: pointer; user-select: none; outline: none; text-align: start; font: inherit; }
      .ggpp-cls-native-menu [role="menuitem"]:is(:hover, :focus-visible, [data-highlighted], [aria-expanded="true"]) { background-color: color-mix(in srgb, currentColor 8%, transparent); }
      .ggpp-cls-native-menu [role="menuitem"].ggpp-cls-danger :is(.ggpp-cls-native-item-icon, .ggpp-cls-native-item-label, .ggpp-cls-lumi-icon) { color: rgb(217, 48, 37) !important; }
      :is(html[data-color-scheme="dark"], body.dark-theme) .ggpp-cls-native-menu [role="menuitem"].ggpp-cls-danger :is(.ggpp-cls-native-item-icon, .ggpp-cls-native-item-label, .ggpp-cls-lumi-icon) { color: rgb(255, 76, 69) !important; }
      .ggpp-cls-native-item-inner { display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0; padding: 0; margin: 0; }
      .ggpp-cls-native-item-icon { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 20px; height: 20px; min-width: 20px; min-height: 20px; margin: 0; padding: 0; color: inherit; }
      .ggpp-cls-native-menu .ggpp-native-item :is(gem-icon, .gem-menu-item-icon, .ggpp-native-icon) { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 20px; height: 20px; min-width: 20px; min-height: 20px; margin: 0; padding: 0; color: inherit !important; }
      .ggpp-cls-native-menu mat-icon { font-family: "Luminous Symbols", "Google Symbols", "Material Symbols Outlined", "Material Symbols Rounded", "lumi-symbols", sans-serif !important; font-size: 20px; width: 20px; height: 20px; line-height: 20px; display: inline-flex; align-items: center; justify-content: center; font-style: normal; font-feature-settings: "liga"; font-variation-settings: "FILL" 0, "GRAD" 0, "ROND" 100, "opsz" 20, "wght" 320; }
      .ggpp-cls-native-menu mat-icon::before { content: attr(fonticon); }
      .ggpp-cls-native-menu .gem-menu-item-trailing-icon { margin-inline-start: auto; }
      .ggpp-cls-native-item-label, .ggpp-cls-native-menu .ggpp-native-label { flex: 1; min-width: 0; font-size: 13px; font-weight: 400; line-height: 21px; color: inherit; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      @keyframes ggpp-cls-spin { to { transform: rotate(360deg); } }
      @media (prefers-reduced-motion: reduce) { .ggpp-cls[data-s="live"] .ggpp-cls-icon { animation: none; } }
      remy-goal-status-badge[data-ggpp-cls-slot="1"] { display: inline-flex !important; flex-direction: row !important; align-items: center !important; justify-content: center !important; align-self: center !important; flex: none !important; min-width: 16px; height: 16px; min-height: 0 !important; line-height: 1 !important; opacity: 1 !important; visibility: visible !important; }
      ${gemini.SEL.conversationRow} :is(.hovered-trailing-content, .conversation-actions-container, .trailing-content)[data-ggpp-cls-slot="1"] { display: inline-flex !important; flex-direction: row !important; flex-wrap: nowrap !important; align-items: center !important; justify-content: flex-end !important; align-self: center !important; width: auto !important; min-height: 0 !important; gap: 4px; opacity: 1 !important; visibility: visible !important; }
      ${gemini.SEL.conversationRow}[data-ggpp-cls-active="1"] .conversation-pin-icon { display: inline-flex !important; align-items: center !important; align-self: center !important; flex: none !important; margin: 0 !important; }
      ${gemini.SEL.conversationRow}:not(:hover):not(:focus-within) .hovered-trailing-content[data-ggpp-cls-slot="1"] > :not(.ggpp-cls):not(.conversation-pin-icon),
      gem-nav-list-item[data-test-id='conversation']:not(:hover):not(:focus-within) .hovered-trailing-content[data-ggpp-cls-slot="1"] > :not(.ggpp-cls):not(.conversation-pin-icon) { display: none !important; }
      ${gemini.SEL.conversationRow}:is(:hover, :focus-within) .hovered-trailing-content[data-ggpp-cls-slot="1"] > :not(.ggpp-cls),
      gem-nav-list-item[data-test-id='conversation']:is(:hover, :focus-within) .hovered-trailing-content[data-ggpp-cls-slot="1"] > :not(.ggpp-cls) { display: inline-flex !important; opacity: 1 !important; visibility: visible !important; }
      [data-test-id='conversation'] > .ggpp-cls,
      [data-testid='conversation'] > .ggpp-cls,
      gem-nav-list-item[data-test-id='conversation'] > .ggpp-cls { position: absolute; inset-inline-end: 14px; top: 50%; transform: translateY(-50%); }
      :is([data-test-id='conversation'], [data-testid='conversation'])[data-ggpp-cls-direct="1"] a { padding-inline-end: 28px; }
      :is([data-sidenav-island-root], [data-test-id='side-nav'], bard-sidenav) :is([data-test-id='conversation'], [data-testid='conversation']):not(gem-nav-list-item) > .ggpp-cls { inset-inline-end: 8px; }
      :is([data-sidenav-island-root], [data-test-id='side-nav'], bard-sidenav) :is([data-test-id='conversation'], [data-testid='conversation']):not(gem-nav-list-item)[data-ggpp-cls-direct="1"] a { padding-inline-end: 32px; }
      :is([data-sidenav-island-root], [data-test-id='side-nav'], bard-sidenav) :is([data-test-id='conversation'], [data-testid='conversation']):not(gem-nav-list-item)[data-ggpp-cls-has-fallback-menu="1"]${ROW_ENGAGED_PSEUDO_CSS} a { padding-inline-end: 32px; }
      :is([data-sidenav-island-root], [data-test-id='side-nav'], bard-sidenav) :is([data-test-id='conversation'], [data-testid='conversation'])[data-ggpp-cls-pinned="1"]:not(gem-nav-list-item) > .ggpp-cls { inset-inline-end: 30px; }
      :is([data-sidenav-island-root], [data-test-id='side-nav'], bard-sidenav) :is([data-test-id='conversation'], [data-testid='conversation'])[data-ggpp-cls-pinned="1"]:not(gem-nav-list-item)[data-ggpp-cls-direct="1"] a { padding-inline-end: 52px; }
      ${gemini.SEL.conversationRow}[data-ggpp-cls-has-menu="1"]${ROW_ENGAGED_PSEUDO_CSS} > .ggpp-cls { display: none !important; }
      :where(${ROW_HOST_CSS}):where(:not([data-ggpp-cls-editing='1'])):where(${ROW_ENGAGED_PSEUDO_CSS}) :where(${ROW_MENU_BTN_CSS}):where(:not([hidden])) { display: inline-flex !important; opacity: 0.89 !important; visibility: visible !important; pointer-events: auto !important; z-index: 2 !important; }
      :where(${ROW_HOST_CSS}):where(:not([data-ggpp-cls-editing='1'])) :where(${ROW_MENU_BTN_CSS}):where(:not([hidden])):where(:hover, :focus-visible, [aria-expanded='true']) { display: inline-flex !important; opacity: 1 !important; visibility: visible !important; pointer-events: auto !important; z-index: 2 !important; }
      :where(${ROW_HOST_CSS}):where(:not([data-ggpp-cls-editing='1']))[data-ggpp-cls-has-menu='1']:where(${ROW_ENGAGED_PSEUDO_CSS}) [style*='--x-width'] > :where(:not(button):not([data-ggpp-cls-has-btn='1'])) { opacity: 0 !important; visibility: hidden !important; pointer-events: none !important; }
      ${COLLAPSED_SIDENAV_CSS} :where(${ROW_MENU_BTN_CSS}) { opacity: 0 !important; visibility: hidden !important; pointer-events: none !important; }
      ${COLLAPSED_SIDENAV_CSS} .ggpp-cls { display: none !important; opacity: 0 !important; pointer-events: none !important; }
      ${COLLAPSED_SIDENAV_CSS} :is([data-test-id='conversation'], [data-testid='conversation']):is([data-ggpp-cls-direct="1"], [data-ggpp-cls-has-fallback-menu="1"]) a { padding-inline-end: 0 !important; }
      ${gemini.SEL.conversationRow}[data-ggpp-cls-has-menu="1"]${ROW_ENGAGED_PSEUDO_CSS} :is(remy-goal-status-badge, .hovered-trailing-content) .ggpp-cls { display: none !important; opacity: 0 !important; pointer-events: none !important; }
      [data-ggpp-cls-active="1"]:has(circular-progress, [role='progressbar'], mat-progress-spinner, mat-spinner, [aria-busy='true'], [data-test-id*='spinner' i], [data-testid*='spinner' i], [data-test-id*='loading' i], [data-testid*='loading' i], [data-test-id*='progress' i], [data-testid*='progress' i], [data-mat-icon-name='progress_activity']:not(.ggpp-cls-icon), [fonticon='progress_activity']:not(.ggpp-cls-icon)) .ggpp-cls { display: none !important; }
      [data-ggpp-cls-active="1"]:has([data-mat-icon-name='flag'], [data-mat-icon-name='outlined_flag'], [fonticon='flag'], [fonticon='outlined_flag'], [data-test-id*='flag' i], [data-testid*='flag' i], [aria-label*='flag' i]:not([data-test-id='actions-menu-button']):not([data-testid='actions-menu-button']):not([aria-haspopup='menu']), [aria-label*='旗']:not([data-test-id='actions-menu-button']):not([data-testid='actions-menu-button']):not([aria-haspopup='menu']), [class*='unread' i]:not(.ggpp-cls), [data-test-id*='unread' i], [data-testid*='unread' i], [aria-label*='未读']:not([data-test-id='actions-menu-button']):not([data-testid='actions-menu-button']):not([aria-haspopup='menu']), [aria-label*='未讀']:not([data-test-id='actions-menu-button']):not([data-testid='actions-menu-button']):not([aria-haspopup='menu']), [class*='status-dot' i]:not(.ggpp-cls), [class*='unread-dot' i]:not(.ggpp-cls), [class*='notification-dot' i]:not(.ggpp-cls), [class*='indicator-dot' i]:not(.ggpp-cls)) .ggpp-cls:not([data-s="live"]) { display: none !important; }
      :is([data-ggpp-cls-live="1"], [data-ggpp-cls-xtab-no-flag="1"]) :is([data-ggpp-cls-stale-flag="1"], [data-mat-icon-name='flag'], [data-mat-icon-name='outlined_flag'], [fonticon='flag'], [fonticon='outlined_flag'], [data-test-id*='flag' i], [data-testid*='flag' i], [aria-label*='flag' i], [aria-label*='旗']):not([data-test-id='actions-menu-button']):not([data-testid='actions-menu-button']):not([aria-haspopup='menu']):not(button):not([role='button']):not([data-ggpp-cls-has-btn='1']):not([data-test-id='conversation-title']):not([data-testid='conversation-title']):not(a),
      :is([data-ggpp-cls-live="1"], [data-ggpp-cls-xtab-no-dot="1"]) :is([data-ggpp-cls-stale-dot="1"], [class*='unread' i]:not(.ggpp-cls), [data-test-id*='unread' i], [data-testid*='unread' i], [aria-label*='未读'], [aria-label*='未讀'], [class*='status-dot' i]:not(.ggpp-cls), [class*='unread-dot' i]:not(.ggpp-cls), [class*='notification-dot' i]:not(.ggpp-cls), [class*='indicator-dot' i]:not(.ggpp-cls)):not([data-test-id='actions-menu-button']):not([data-testid='actions-menu-button']):not([aria-haspopup='menu']):not(button):not([role='button']):not([data-ggpp-cls-has-btn='1']):not([data-test-id='conversation-title']):not([data-testid='conversation-title']):not(a),
      [data-ggpp-cls-xtab-no-spinner="1"] :is([data-ggpp-cls-stale-spinner="1"], circular-progress, [role='progressbar'], mat-progress-spinner, mat-spinner, [aria-busy='true'], [data-test-id*='spinner' i], [data-testid*='spinner' i], [data-test-id*='loading' i], [data-testid*='loading' i], [data-test-id*='progress' i], [data-testid*='progress' i], [data-mat-icon-name='progress_activity']:not(.ggpp-cls-icon), [fonticon='progress_activity']:not(.ggpp-cls-icon)):not(.ggpp-cls):not(.ggpp-cls-icon):not(button):not(a) { display: none !important; }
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

    const readFiberConvId = (row: Element): string | null => {
      try {
        const fiber = findExactReactFiber(row);
        for (let cur = fiber, d = 0; cur && d < 14; cur = cur.return, d++) {
          const mp = cur.memoizedProps;
          if (!mp || typeof mp !== "object") continue;
          const raw =
            (typeof mp.conversationId === "string" && mp.conversationId.trim()) ||
            (typeof mp.conversation?.conversationId === "string" && mp.conversation.conversationId.trim()) ||
            (typeof mp.conversation?.__id === "string"
              ? mp.conversation.__id.replace(/^client:assistant_lamda_ClientConversation:/i, "").trim()
              : "");
          if (raw) return raw;
        }
      } catch {
        /* ignore cross-compartment fiber errors */
      }
      return null;
    };

    const rawIdOf = (row: Element) =>
      row.getAttribute?.("data-conversation-id") ||
      row.querySelector?.("[data-conversation-id]")?.getAttribute?.("data-conversation-id") ||
      row.querySelector<HTMLAnchorElement>(gemini.SEL.conversationLink)?.href?.match(/\/((?:c_)?[0-9a-f]{8,})(?:[/?#]|$)/i)?.[1] ||
      readFiberConvId(row) ||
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
    const patchedRelayByConv = new Map<
      string,
      {
        conversationState: string | null;
        unreadTurnCount: string | null;
        state: ResolvedConvStatus;
        updatedAt: number;
      }
    >();
    const lastServerRelayByConv = new Map<string, "running" | "waiting" | "failed" | "unread" | "idle">();

    const relayConversationStateForResolved = (st: ResolvedConvStatus): string => {
      if (st === "live") return "CLIENT_CONVERSATION_STATE_RUNNING";
      if (st === "flag") return "CLIENT_CONVERSATION_STATE_WAITING_FOR_USER";
      if (st === "error") return "CLIENT_CONVERSATION_STATE_FAILED";
      if (st === "done") return "CLIENT_CONVERSATION_STATE_COMPLETED";
      return "CLIENT_CONVERSATION_STATE_IDLE";
    };

    const syncRelayRecordFromCrossTab = (
      normId: string,
      xtab: CrossTabConvStatusRecord,
      rowHint?: Element | null,
    ): boolean => {
      if (!normId || normId === "home") return false;
      if (!lastRelayEnv && rowHint) {
        readIslandRowRelayState(rowHint);
      }
      if (!lastRelayEnv) {
        for (const r of gemini.qa(gemini.SEL.conversationRow)) {
          readIslandRowRelayState(r);
          if (lastRelayEnv) break;
        }
      }
      const env = lastRelayEnv;
      if (!env) return false;
      const targetState = relayConversationStateForResolved(xtab.state);
      const targetUnreadCount = xtab.unread ? "1" : "0";
      const shouldTouchUnread = !xtab.unread || xtab.state === "done";
      try {
        const source = env.getStore?.()?.getSource?.();
        const recKeyC = `client:assistant_lamda_ClientConversation:c_${normId}`;
        const recKeyBare = `client:assistant_lamda_ClientConversation:${normId}`;
        const rec =
          source?.get?.(recKeyC) ??
          source?.get?.(recKeyBare) ??
          source?.get?.(`c_${normId}`) ??
          source?.get?.(normId) ??
          null;
        if (!rec || typeof rec !== "object") return false;
        const curState = rec.conversationState ?? rec.clientConversationState ?? null;
        const curPending = rec.clientIsPending === true;
        const uMeta = rec.unreadMetadata;
        const uRec =
          uMeta && typeof uMeta === "object" && typeof uMeta.__ref === "string" && source
            ? source.get?.(uMeta.__ref)
            : uMeta;
        const curUnreadNum = Number(uRec?.unreadTurnCount ?? uRec?.unreadCount ?? (rec.isUnread ? 1 : 0)) || 0;
        const unreadNeedsSync = shouldTouchUnread && (xtab.unread ? curUnreadNum <= 0 : curUnreadNum > 0 || rec.isUnread === true);
        const pendingNeedsClear = xtab.state !== "live" && curPending;
        if (curState === targetState && !unreadNeedsSync && !pendingNeedsClear) {
          patchedRelayByConv.set(normId, {
            conversationState: targetState,
            unreadTurnCount: shouldTouchUnread ? targetUnreadCount : null,
            state: xtab.state,
            updatedAt: xtab.updatedAt,
          });
          return false;
        }
        const pageWin = getPageWindow();
        let committed = false;
        if (typeof env.commitUpdate === "function") {
          env.commitUpdate(
            toPageCallback((store: any) => {
              const r =
                store.get?.(recKeyC) ??
                store.get?.(recKeyBare) ??
                store.get?.(`c_${normId}`) ??
                store.get?.(normId);
              if (!r) return;
              committed = true;
              r.setValue?.(targetState, "conversationState");
              if (xtab.state !== "live" && r.getValue?.("clientIsPending") === true) {
                r.setValue?.(false, "clientIsPending");
              }
              if (shouldTouchUnread) {
                const um =
                  r.getLinkedRecord?.("unreadMetadata") ??
                  (xtab.unread ? r.getOrCreateLinkedRecord?.("unreadMetadata", "assistant_lamda_UnreadMetadata") : null);
                const prevVal = um?.getValue?.("unreadTurnCount");
                const typedUnread = typeof prevVal === "number" ? (xtab.unread ? 1 : 0) : targetUnreadCount;
                um?.setValue?.(typedUnread, "unreadTurnCount");
              }
            }, pageWin),
          );
        } else {
          committed = true;
          rec.conversationState = targetState;
          if (xtab.state !== "live" && rec.clientIsPending === true) rec.clientIsPending = false;
          if (shouldTouchUnread) {
            rec.isUnread = xtab.unread;
            if (uRec && typeof uRec === "object") {
              uRec.unreadTurnCount = typeof uRec.unreadTurnCount === "number" ? (xtab.unread ? 1 : 0) : targetUnreadCount;
            } else if (xtab.unread) {
              rec.unreadMetadata = { unreadTurnCount: targetUnreadCount };
            }
          }
        }
        if (!committed) return false;
        patchedRelayByConv.set(normId, {
          conversationState: targetState,
          unreadTurnCount: shouldTouchUnread ? targetUnreadCount : null,
          state: xtab.state,
          updatedAt: xtab.updatedAt,
        });
        return true;
      } catch {
        return false;
      }
    };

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
          Number(uRec.unreadTurnCount) > 0 ||
          (typeof uRec.unreadCount === "number" && uRec.unreadCount > 0))
      ) {
        return "unread";
      }
      return "idle";
    };

    const readRelayConversationStateById = (
      normId: string,
    ): "running" | "waiting" | "failed" | "unread" | "idle" | null => {
      if (!normId) return null;
      if (!lastRelayEnv) {
        return readRelayConversationState(null, normId);
      }
      try {
        const source = lastRelayEnv.getStore?.()?.getSource?.();
        if (!source || typeof source.get !== "function") {
          return readRelayConversationState(null, normId);
        }
        const rec =
          source.get(`client:assistant_lamda_ClientConversation:c_${normId}`) ??
          source.get(`client:assistant_lamda_ClientConversation:${normId}`) ??
          source.get(`c_${normId}`) ??
          source.get(normId);
        return rec ? classifyRelayConversationRecord(rec, source, false) : null;
      } catch {
        return readRelayConversationState(null, normId);
      }
    };

    const readIslandRowRelayState = (row: Element): "running" | "waiting" | "failed" | "unread" | "idle" | null => {
      try {
        const fiber = findExactReactFiber(row);
        if (!fiber) return null;
        let cur = fiber;
        let depth = 0;
        let isPendingProp = false;
        let convRefId = "";
        let relayEnv: any = null;
        const visited: object[] = [];
        const maxD = lastRelayEnv ? 14 : 110;
        while (cur && depth < maxD && !(relayEnv && convRefId)) {
          if (typeof cur === "object") {
            visited.push(cur);
            if (!relayEnv && rowFiberEnvCache.has(cur)) relayEnv = rowFiberEnvCache.get(cur);
          }
          const mp = cur.memoizedProps;
          if (mp && typeof mp === "object") {
            if (!convRefId && mp.conversation && typeof mp.conversation === "object" && typeof mp.conversation.__id === "string") {
              convRefId = mp.conversation.__id;
            } else if (!convRefId && typeof mp.conversationId === "string" && mp.conversationId.trim()) {
              convRefId = `client:assistant_lamda_ClientConversation:${mp.conversationId.trim()}`;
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
          if (!relayEnv && cur.dependencies?.firstContext) {
            let dep = cur.dependencies.firstContext;
            let dGuard = 0;
            while (dep && dGuard < 24) {
              const val = dep.memoizedValue;
              if (val && typeof val === "object") {
                if (typeof val.environment?.getStore === "function") {
                  relayEnv = val.environment;
                  break;
                }
                if (typeof val.getStore === "function") {
                  relayEnv = val;
                  break;
                }
              }
              dep = dep.next;
              dGuard++;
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
                if (isArrayLikeList(ms) && ms[0] && typeof ms[0].getStore === "function") {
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
      const spans = Array.from(row.querySelectorAll("span")).filter(
        (sp) => !sp.closest?.(".ggpp-cls, .ggpp-cls-menu-btn"),
      );
      const spanTail = spans
        .slice(-5)
        .map((sp) => `${sp.hasAttribute?.("hidden") ? "H:" : ""}${classNameOf(sp).slice(0, 24)}:${(sp.textContent || "").trim().slice(0, 20)}`)
        .join("|");
      const icons = Array.from(
        row.querySelectorAll("svg, mat-icon, .lumi-symbols, .google-symbols, .material-symbols-outlined, .material-symbols-rounded, span[style*='font-variation-settings'], [role='progressbar'], circular-progress, mat-progress-spinner, mat-spinner"),
      ).filter((ic) => !ic.closest?.(".ggpp-cls, .ggpp-cls-menu-btn"));
      const tags = icons
        .slice(0, 6)
        .map(
          (ic) =>
            `${ic.tagName}:${ic.getAttribute?.("fonticon") || ic.getAttribute?.("data-mat-icon-name") || ic.getAttribute?.("stroke") || (ic.textContent || "").trim().slice(0, 18)}`,
        )
        .join("|");
      return `${childCount}:${spans.length}:${spanTail}:${icons.length}:${tags}`;
    };

    const fallbackMenuRows = new Set<HTMLElement>();
    let activeFallbackMenuClose: (() => void) | null = null;
    let activeFallbackMenuBtn: HTMLElement | null = null;

    const GOOGLE_SYMBOLS_ONLY_LIGATURES = new Set([
      "check_box",
      "keep_off",
      "mark_chat_unread",
      "mark_chat_read",
    ]);

    const createLumiLigatureIcon = (ligatureName: string): HTMLElement => {
      const useGoogleSymbols = GOOGLE_SYMBOLS_ONLY_LIGATURES.has(ligatureName);
      const el = h("span", {
        class: useGoogleSymbols
          ? "ggpp-cls-lumi-icon ggpp-cls-google-icon notranslate"
          : "ggpp-cls-lumi-icon notranslate",
        role: "img",
        "aria-hidden": "true",
      });
      el.setAttribute("fonticon", ligatureName);
      el.setAttribute("data-mat-icon-type", "font");
      el.setAttribute("data-mat-icon-name", ligatureName);
      el.setAttribute("data-mat-icon-namespace", useGoogleSymbols ? "google-symbols" : "lumi-symbols");
      return el;
    };

    const createMoreVertIcon = (): Element => createLumiLigatureIcon("more_vert");

    const detectMenuLocale = (): "zh-TW" | "zh-CN" | "en" => {
      try {
        const lang = (document.documentElement?.getAttribute?.("lang") ?? "").toLowerCase();
        if (lang.includes("tw") || lang.includes("hk") || lang.includes("hant")) return "zh-TW";
        if (lang.startsWith("zh")) return "zh-CN";
        const sampleAria =
          document
            .querySelector?.("[data-test-id='actions-menu-button'][aria-label], [data-testid='actions-menu-button'][aria-label]")
            ?.getAttribute?.("aria-label") ?? "";
        if (/動作選項|更多選項/.test(sampleAria)) return "zh-TW";
        if (/更多选项|更多操作/.test(sampleAria)) return "zh-CN";
      } catch {
        /* stub */
      }
      return "en";
    };

    const getMenuLabels = () => {
      const loc = detectMenuLocale();
      if (loc === "zh-TW") {
        return {
          select: "選取",
          share: "共用",
          pin: "釘選",
          unpin: "取消釘選",
          pinnedSnack: "已釘選對話",
          unpinnedSnack: "已取消釘選對話",
          rename: "重新命名",
          markUnread: "標示為未讀",
          markRead: "標示為已讀",
          notebook: "新增至筆記本",
          delete: "刪除",
          moreFor: (t: string) => (t ? `「${t}」的更多動作選項` : "更多動作選項"),
        };
      }
      if (loc === "zh-CN") {
        return {
          select: "选择",
          share: "分享",
          pin: "置顶",
          unpin: "取消置顶",
          pinnedSnack: "已置顶对话",
          unpinnedSnack: "已取消置顶对话",
          rename: "重命名",
          markUnread: "标为未读",
          markRead: "标为已读",
          notebook: "添加到笔记本",
          delete: "删除",
          moreFor: (t: string) => (t ? `“${t}”的更多选项` : "更多选项"),
        };
      }
      return {
        select: "Select",
        share: "Share",
        pin: "Pin",
        unpin: "Unpin",
        pinnedSnack: "Pinned",
        unpinnedSnack: "Unpinned",
        rename: "Rename",
        markUnread: "Mark as unread",
        markRead: "Mark as read",
        notebook: "Add to notebook",
        delete: "Delete",
        moreFor: (t: string) => (t ? `More options for ${t}` : "More options"),
      };
    };

    let cachedPinMutationParams: {
      cacheID: string;
      id: string;
      metadata: Record<string, never>;
      name: string;
      operationKind: "mutation";
      text: null;
    } | null = null;
    let pinParamsDiscoveryStarted = false;
    const pinMutationSeqByConv = new Map<string, number>();

    const DEFAULT_PIN_MUTATION_PARAMS = {
      cacheID: "c6932e83cf6a472b8572515a2e6789e7",
      id: "2/FIhSCfXQk2zCDnn48LqXSHy7adQCRL466vsOA0P9i6U=",
      metadata: {},
      name: "usePinConversationMutation",
      operationKind: "mutation" as const,
      text: null,
    };

    const discoverPinMutationParamsInBackground = () => {
      if (pinParamsDiscoveryStarted || typeof performance === "undefined" || typeof fetch !== "function") return;
      pinParamsDiscoveryStarted = true;
      void (async () => {
        try {
          const urls = Array.from(
            new Set(
              (performance.getEntriesByType?.("resource") ?? [])
                .map((e: any) => String(e?.name ?? ""))
                .filter((u) => /\.m?js(?:\?|$)/.test(u) && /shared-|index-|app-|conversation/i.test(u)),
            ),
          );
          for (const u of urls) {
            try {
              const txt = await (await fetch(u)).text();
              const idx = txt.indexOf("usePinConversationMutation");
              if (idx === -1) continue;
              const win = txt.slice(Math.max(0, idx - 300), idx + 2600);
              const m = win.match(
                /cacheID:[`"']([^`"']+)[`"'],\s*id:[`"']([^`"']+)[`"'],\s*metadata:\{\},\s*name:[`"']usePinConversationMutation[`"']/,
              );
              if (m?.[1] && m?.[2]) {
                cachedPinMutationParams = {
                  cacheID: m[1],
                  id: m[2],
                  metadata: {},
                  name: "usePinConversationMutation",
                  operationKind: "mutation",
                  text: null,
                };
                return;
              }
            } catch {
              /* ignore individual chunk fetch failure */
            }
          }
        } catch {
          /* ignore */
        }
      })();
    };

    const extractRowActionBindings = (row: Element, normId: string) => {
      let rowProps: any = null;
      let badgeLabel = "";
      let dialogsLauncher: any = null;
      let selectionCtx: any = null;
      let unreadApi: any = null;
      let snackCtx: any = null;
      let inlineRenameFn: (() => void) | null = null;
      let relayEnv: any = null;
      let convRefId = "";
      try {
        const fiber = findExactReactFiber(row);
        let cur = fiber;
        let depth = 0;
        while (cur && depth < 35) {
          const mp = cur.memoizedProps;
          if (mp && typeof mp === "object") {
            if (!badgeLabel && typeof mp.badgeLabel === "string" && mp.badgeLabel.trim()) {
              badgeLabel = mp.badgeLabel.trim();
            }
            if (!inlineRenameFn && typeof mp.actionsMenu === "function") {
              try {
                const el = mp.actionsMenu(toPageData({}, getPageWindow()));
                if (typeof el?.props?.onStartInlineRename === "function") {
                  inlineRenameFn = el.props.onStartInlineRename;
                }
              } catch {
                /* ignore */
              }
            }
            if (!rowProps && mp.conversation && typeof mp.conversation === "object") {
              rowProps = mp;
              if (typeof mp.conversation.__id === "string") convRefId = mp.conversation.__id;
            }
            if (mp.value && typeof mp.value === "object") {
              if (typeof mp.value.openRenameDialog === "function" || typeof mp.value.openDeleteDialog === "function") {
                dialogsLauncher = dialogsLauncher ?? mp.value;
              }
              if (typeof mp.value.enter === "function" && "isSelectionMode" in mp.value) {
                selectionCtx = selectionCtx ?? mp.value;
              }
              if (!snackCtx && typeof mp.value.add === "function" && typeof mp.value.close === "function") {
                snackCtx = mp.value;
              }
              if (!relayEnv) {
                if (typeof mp.value.environment?.getStore === "function") {
                  relayEnv = mp.value.environment;
                } else if (typeof mp.value.getStore === "function") {
                  relayEnv = mp.value;
                }
              }
            }
          }
          const mc = cur.updateQueue?.memoCache?.data;
          if (!unreadApi && isArrayLikeList(mc)) {
            const outerLen = Math.min(Number(mc.length) || 0, 256);
            for (let i = 0; i < outerLen; i++) {
              const slot = mc[i];
              if (!isArrayLikeList(slot)) continue;
              const innerLen = Math.min(Number(slot.length) || 0, 256);
              for (let j = 0; j < innerLen; j++) {
                const entry = slot[j];
                if (entry && typeof entry === "object" && typeof entry.setConversationUnread === "function") {
                  unreadApi = entry;
                  break;
                }
              }
              if (unreadApi) break;
            }
          }
          let dep = cur.dependencies?.firstContext;
          let dGuard = 0;
          while (dep && dGuard < 24) {
            const val = dep.memoizedValue;
            if (val && typeof val === "object") {
              if (
                !dialogsLauncher &&
                (typeof val.openRenameDialog === "function" || typeof val.openDeleteDialog === "function")
              ) {
                dialogsLauncher = val;
              }
              if (!selectionCtx && typeof val.enter === "function" && "isSelectionMode" in val) {
                selectionCtx = val;
              }
              if (!snackCtx && typeof val.add === "function" && typeof val.close === "function") {
                snackCtx = val;
              }
              if (!relayEnv) {
                if (typeof val.environment?.getStore === "function") relayEnv = val.environment;
                else if (typeof val.getStore === "function") relayEnv = val;
              }
            }
            dep = dep.next;
            dGuard++;
          }
          cur = cur.return;
          depth++;
        }
      } catch {
        /* ignore cross-realm errors */
      }
      const env = relayEnv ?? lastRelayEnv;
      if (env && !lastRelayEnv) lastRelayEnv = env;
      let rec: any = null;
      let source: any = null;
      if (env) {
        try {
          source = env.getStore?.()?.getSource?.() ?? null;
          rec =
            (convRefId ? source?.get?.(convRefId) : null) ??
            source?.get?.(`client:assistant_lamda_ClientConversation:c_${normId}`) ??
            source?.get?.(`client:assistant_lamda_ClientConversation:${normId}`) ??
            null;
        } catch {
          rec = null;
        }
      }
      return { rowProps, badgeLabel, dialogsLauncher, selectionCtx, unreadApi, snackCtx, inlineRenameFn, env, source, convRefId, rec };
    };

    const dismissConcealedRowBadgeTooltip = (row: Element) => {
      try {
        const hasMenuBtn = Boolean(
          row.querySelector?.(
            "[data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], button[aria-haspopup='menu'], .ggpp-cls-menu-btn",
          ),
        );
        if (!hasMenuBtn) return;
        const triggers = Array.from(
          row.querySelectorAll?.<HTMLElement>("[style*='--x-width'] [data-base-ui-tooltip-trigger]:not(a):not(button)") ?? [],
        );
        const { badgeLabel } = extractRowActionBindings(row, idOf(row) ?? "");
        for (const trig of triggers) {
          const descId = trig.getAttribute?.("aria-describedby")?.trim();
          if (descId && typeof document.getElementById === "function") {
            for (const token of descId.split(/\s+/)) {
              const popup = token ? document.getElementById(token) : null;
              if (popup) {
                (popup as HTMLElement).style.display = "none";
                (popup as HTMLElement).style.pointerEvents = "none";
              }
            }
          }
        }
        if (badgeLabel) {
          for (const tip of document.querySelectorAll?.<HTMLElement>(
            "[data-base-ui-portal] [role='tooltip'], [data-floating-ui-portal] [role='tooltip'], [data-base-ui-portal] [data-open], [data-floating-ui-portal] [data-open]",
          ) ?? []) {
            if ((tip.textContent ?? "").trim() === badgeLabel) {
              tip.style.display = "none";
              tip.style.pointerEvents = "none";
            }
          }
        }
      } catch {
        /* stub */
      }
    };

    const openFallbackRowActionsMenu = (row: HTMLElement, btn: HTMLElement, normId: string) => {
      if (activeFallbackMenuClose) {
        const wasSame = activeFallbackMenuBtn === btn;
        activeFallbackMenuClose();
        activeFallbackMenuClose = null;
        activeFallbackMenuBtn = null;
        if (wasSame) return;
      }
      discoverPinMutationParamsInBackground();
      const { rowProps, dialogsLauncher, unreadApi, snackCtx, inlineRenameFn, env, source, convRefId, rec } =
        extractRowActionBindings(row, normId);
      const rawConvAttr = rawIdOf(row) ?? "";
      const fullConvId =
        (typeof rowProps?.conversation?.conversationId === "string" && rowProps.conversation.conversationId) ||
        (typeof rec?.conversationId === "string" && rec.conversationId) ||
        (rawConvAttr.startsWith("c_") ? rawConvAttr : `c_${normId}`);
      const domTitle = (row.querySelector?.(gemini.SEL.conversationTitle)?.textContent ?? "").replace(/\s+/g, " ").trim();
      const rawTitle = (typeof rec?.title === "string" && rec.title.trim()) || domTitle;
      const displayTitle = domTitle || rawTitle || "Chat";
      const notebooks = Array.isArray(rowProps?.notebooks) ? rowProps.notebooks : [];
      const allowedActions: Set<string> | null =
        rowProps?.allowedActions && typeof rowProps.allowedActions.has === "function" ? rowProps.allowedActions : null;
      const actionAllowed = (actionId: string) => !allowedActions || allowedActions.has(actionId);
      const isPinned =
        typeof rec?.pinned === "boolean"
          ? rec.pinned
          : typeof rowProps?.isPinned === "boolean"
            ? rowProps.isPinned
            : rowHasNativePinIcon(row);
      const uMeta = rec?.unreadMetadata;
      const uRec =
        uMeta && typeof uMeta === "object" && typeof uMeta.__ref === "string" && source
          ? source.get?.(uMeta.__ref)
          : uMeta;
      const isUnread =
        Boolean(rec?.isUnread || rec?.unread || rec?.hasUnreadReply) ||
        Boolean(
          uRec &&
            typeof uRec === "object" &&
            (uRec.isUnread === true ||
              uRec.unread === true ||
              uRec.hasUnread === true ||
              Number(uRec.unreadTurnCount) > 0 ||
              (typeof uRec.unreadCount === "number" && uRec.unreadCount > 0)),
        );
      const targetPayload = {
        conversationId: fullConvId,
        rawTitle,
        displayTitle,
        isPinned,
        notebookId: undefined,
        notebooks,
        disableDefaultDeleteRedirect: Boolean(rowProps?.disableDefaultDeleteRedirect),
        confirmBeforeDelete: rowProps?.confirmBeforeDelete,
        onDeleteConfirmed: rowProps?.onDeleteConfirmed,
        onDeleted: rowProps?.onDeleted,
      };
      const L = getMenuLabels();
      type NativeFallbackAction = {
        label: string;
        fonticon: string;
        testId?: string;
        danger?: boolean;
        onClick: () => void;
      };
      const entries: NativeFallbackAction[] = [];

      const showNativeSnack = (title: string) => {
        if (!snackCtx || !title) return;
        try {
          const item = {
            id: `luminous-snack-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            title,
            type: "default",
            priority: "low",
            timeout: 2000,
            data: { dismissible: false },
          };
          if (typeof snackCtx.replace === "function") snackCtx.replace(item);
          else {
            snackCtx.close?.();
            snackCtx.add?.(item);
          }
        } catch {
          /* ignore */
        }
      };

      const toggleRowPinned = () => {
        const nextPinned = !isPinned;
        const seq = (pinMutationSeqByConv.get(fullConvId) ?? 0) + 1;
        pinMutationSeqByConv.set(fullConvId, seq);
        const recordKey = convRefId || `client:assistant_lamda_ClientConversation:${fullConvId}`;
        const pageWin = getPageWindow();
        const applyLocalPin = (val: boolean) => {
          try {
            if (typeof env?.commitUpdate === "function") {
              env.commitUpdate(
                toPageCallback((store: any) => {
                  const r =
                    store.get?.(recordKey) ??
                    store.get?.(`client:assistant_lamda_ClientConversation:${fullConvId}`) ??
                    store.get?.(fullConvId);
                  r?.setValue?.(val, "pinned");
                }, pageWin),
              );
            } else if (rec && typeof rec === "object") {
              rec.pinned = val;
            }
          } catch {
            if (rec && typeof rec === "object") rec.pinned = val;
          }
          schedulePaint();
        };
        applyLocalPin(nextPinned);
        try {
          const net = env?.getNetwork?.() ?? env?._network;
          if (net && typeof net.execute === "function") {
            const params = cachedPinMutationParams ?? toPageData(DEFAULT_PIN_MUTATION_PARAMS, pageWin);
            const obs = net.execute(
              params,
              toPageData({ conversationId: fullConvId, pinned: nextPinned }, pageWin),
              toPageData({}, pageWin),
            );
            obs?.subscribe?.(
              toPageData(
                {
                  next: toPageCallback((payload: any) => {
                    if (pinMutationSeqByConv.get(fullConvId) !== seq) return;
                    if (isArrayLikeList(payload?.errors) && payload.errors.length > 0) {
                      applyLocalPin(isPinned);
                      return;
                    }
                    const serverPinned = payload?.data?.updateConversation?.clientConversation?.pinned;
                    if (typeof serverPinned === "boolean") applyLocalPin(serverPinned);
                    showNativeSnack(nextPinned ? L.pinnedSnack : L.unpinnedSnack);
                  }, pageWin),
                  error: toPageCallback(() => {
                    if (pinMutationSeqByConv.get(fullConvId) !== seq) return;
                    applyLocalPin(isPinned);
                  }, pageWin),
                },
                pageWin,
              ),
            );
          } else {
            showNativeSnack(nextPinned ? L.pinnedSnack : L.unpinnedSnack);
          }
        } catch {
          /* keep optimistic pin in stubbed test environments */
        }
      };

      const toggleRowUnread = () => {
        const nextUnread = !isUnread;
        const pageWin = getPageWindow();
        if (unreadApi && typeof unreadApi.setConversationUnread === "function") {
          try {
            unreadApi.setConversationUnread(
              toPageData(
                {
                  conversationId: fullConvId,
                  timestamp: rec?.timestamp ?? null,
                  unread: nextUnread,
                },
                pageWin,
              ),
            );
            publishCrossTabStatus(normId, nextUnread ? "done" : "idle", "foreground", nextUnread, true);
            schedulePaint();
            return;
          } catch {
            /* fall through to Relay store update */
          }
        }
        try {
          const recordKey = convRefId || `client:assistant_lamda_ClientConversation:${fullConvId}`;
          if (typeof env?.commitUpdate === "function") {
            env.commitUpdate(
              toPageCallback((store: any) => {
                const r =
                  store.get?.(recordKey) ??
                  store.get?.(`client:assistant_lamda_ClientConversation:${fullConvId}`) ??
                  store.get?.(fullConvId);
                const um = r?.getOrCreateLinkedRecord?.("unreadMetadata", "assistant_lamda_UnreadMetadata");
                um?.setValue?.(nextUnread ? "1" : "0", "unreadTurnCount");
              }, pageWin),
            );
          } else if (rec && typeof rec === "object") {
            rec.isUnread = nextUnread;
            rec.unreadMetadata = { ...(typeof rec.unreadMetadata === "object" ? rec.unreadMetadata : {}), unreadTurnCount: nextUnread ? "1" : "0" };
          }
        } catch {
          if (rec && typeof rec === "object") rec.isUnread = nextUnread;
        }
        publishCrossTabStatus(normId, nextUnread ? "done" : "idle", "foreground", nextUnread, {
          force: true,
          actionTransition: true,
          markRead: !nextUnread,
        });
        schedulePaint();
      };

      const sbCheck = row.querySelector?.<HTMLInputElement>(".ggpp-sb-check");
      if (sbCheck) {
        entries.push({
          label: L.select,
          fonticon: "check_box",
          testId: "select-button",
          onClick: () => sbCheck.click(),
        });
      }

      if (actionAllowed("share") && typeof dialogsLauncher?.openShareDialog === "function" && !rec?.isImportedFromExternalSource) {
        entries.push({
          label: L.share,
          fonticon: "share_2",
          testId: "share-button",
          onClick: () => dialogsLauncher.openShareDialog(targetPayload),
        });
      }
      if (actionAllowed("pin-toggle") && (env || rec)) {
        entries.push({
          label: isPinned ? L.unpin : L.pin,
          fonticon: isPinned ? "unpin" : "push_pin",
          testId: isPinned ? "unpin-button" : "pin-button",
          onClick: toggleRowPinned,
        });
      }
      if (actionAllowed("rename") && (typeof dialogsLauncher?.openRenameDialog === "function" || inlineRenameFn)) {
        entries.push({
          label: L.rename,
          fonticon: "edit",
          onClick: () => {
            if (rowProps?.renameMode === "inline" && inlineRenameFn) inlineRenameFn();
            else dialogsLauncher?.openRenameDialog?.(targetPayload);
          },
        });
      }
      if (actionAllowed("unread-toggle") && (unreadApi || env || rec)) {
        entries.push({
          label: isUnread ? L.markRead : L.markUnread,
          fonticon: isUnread ? "mark_chat_read" : "mark_chat_unread",
          testId: isUnread ? "mark-as-read-button" : "mark-as-unread-button",
          onClick: toggleRowUnread,
        });
      }
      if (
        actionAllowed("notebook-add") &&
        typeof dialogsLauncher?.openNotebookDialog === "function" &&
        notebooks.length > 0 &&
        !rec?.isAgentChat &&
        !rec?.projectId
      ) {
        entries.push({
          label: L.notebook,
          fonticon: "notebook",
          onClick: () => dialogsLauncher.openNotebookDialog(targetPayload),
        });
      }
      if (actionAllowed("delete") && typeof dialogsLauncher?.openDeleteDialog === "function") {
        entries.push({
          label: L.delete,
          fonticon: "delete",
          testId: "delete-button",
          danger: true,
          onClick: () => dialogsLauncher.openDeleteDialog(targetPayload),
        });
      }

      if (entries.length === 0) {
        if (sameConversationId(normId, gemini.route().conversationId)) {
          const topMenu =
            gemini.q?.<HTMLElement>(`${gemini.SEL.conversationMenuButton} button, ${gemini.SEL.conversationMenuButton}`) ?? null;
          topMenu?.click?.();
        }
        return;
      }

      btn.setAttribute("aria-expanded", "true");
      activeFallbackMenuBtn = btn;

      const portalEl = h("div", { "data-base-ui-portal": "", "data-ggpp-cls-portal": "1" });
      const menuId = `ggpp-cls-menu-${Math.random().toString(36).slice(2, 8)}`;
      const menuEl = h("div", {
        id: menuId,
        class: "ggpp-cls-native-menu ggpp-cls-fallback-menu",
        role: "menu",
        tabindex: "-1",
        "data-open": "",
        "data-side": "bottom",
        "data-align": "start",
        "aria-label": btn.getAttribute("aria-label") || L.moreFor(displayTitle),
      });
      btn.setAttribute("aria-controls", menuId);

      let closed = false;
      const ac = new AbortController();
      const closeNativeMenu = () => {
        if (closed) return;
        closed = true;
        ac.abort();
        portalEl.remove();
        if (!document.querySelector?.(".ggpp-cls-native-menu")) {
          document.body?.classList?.remove?.("ggpp-cls-menu-open");
        }
        btn.setAttribute("aria-expanded", "false");
        btn.removeAttribute?.("aria-controls");
        syncRowMenuAttributes(row);
        if (activeFallbackMenuBtn === btn) {
          activeFallbackMenuBtn = null;
          activeFallbackMenuClose = null;
        }
      };

      entries.forEach((item, idx) => {
        const iconWrap = h("div", { class: "ggpp-cls-native-item-icon" });
        iconWrap.append(createLumiLigatureIcon(item.fonticon));
        const labelEl = h("div", { class: "ggpp-cls-native-item-label" });
        labelEl.textContent = item.label;
        const innerRow = h("div", { class: "ggpp-cls-native-item-inner" });
        innerRow.append(iconWrap, labelEl);
        const itemEl = h("div", {
          role: "menuitem",
          tabindex: idx === 0 ? "0" : "-1",
          class: item.danger ? "ggpp-cls-native-item ggpp-cls-danger" : "ggpp-cls-native-item",
          onclick: (ev: Event) => {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            const fn = item.onClick;
            closeNativeMenu();
            fn();
          },
        });
        itemEl.append(innerRow);
        if (item.testId) itemEl.setAttribute("data-test-id", item.testId);
        itemEl.addEventListener?.("pointerenter", () => {
          for (const sib of menuEl.querySelectorAll?.<HTMLElement>("[role='menuitem']") ?? []) {
            if (sib === itemEl) sib.setAttribute("data-highlighted", "");
            else sib.removeAttribute("data-highlighted");
          }
        });
        itemEl.addEventListener?.("pointerleave", () => {
          itemEl.removeAttribute?.("data-highlighted");
        });
        menuEl.append(itemEl);
      });

      portalEl.append(menuEl);
      (document.body ?? row).append?.(portalEl);
      document.body?.classList?.add?.("ggpp-cls-menu-open");
      syncRowMenuAttributes(row);

      const positionMenu = () => {
        if (typeof btn.getBoundingClientRect !== "function") return;
        const br = btn.getBoundingClientRect();
        const mr = typeof menuEl.getBoundingClientRect === "function" ? menuEl.getBoundingClientRect() : { width: 240, height: 180 };
        const vw = typeof window !== "undefined" && window.innerWidth ? window.innerWidth : 1280;
        const vh = typeof window !== "undefined" && window.innerHeight ? window.innerHeight : 800;
        const mw = mr.width || 240;
        const mh = mr.height || entries.length * 37 + 16;
        const left = Math.max(8, Math.min(Math.round(br.left), vw - mw - 8));
        const belowTop = Math.round(br.bottom + 4);
        const aboveTop = Math.round(br.top - mh - 4);
        const top = belowTop + mh <= vh - 8 || aboveTop < 8 ? belowTop : aboveTop;
        menuEl.style.left = `${left}px`;
        menuEl.style.top = `${Math.max(8, top)}px`;
      };
      positionMenu();
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
          if (!closed) positionMenu();
        });
      }

      if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
        const isInsideMenuOrFlyout = (target: EventTarget | null): boolean => {
          const el = eventElement(target);
          if (!el) return false;
          if (portalEl.contains?.(el) || btn.contains?.(el)) return true;
          return Boolean(el.closest?.(".ggpp-native-flyout"));
        };
        document.addEventListener(
          "pointerdown",
          (ev) => {
            if (!isInsideMenuOrFlyout(ev.target)) closeNativeMenu();
          },
          { capture: true, signal: ac.signal },
        );
        if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
          window.addEventListener("ggpp:modal-open", closeNativeMenu, { signal: ac.signal });
        }
        document.addEventListener(
          "mousedown",
          (ev) => {
            if (!isInsideMenuOrFlyout(ev.target)) closeNativeMenu();
          },
          { capture: true, signal: ac.signal },
        );
        document.addEventListener(
          "keydown",
          (ev: KeyboardEvent) => {
            if (ev.key === "Escape") {
              ev.preventDefault?.();
              ev.stopPropagation?.();
              closeNativeMenu();
              btn.focus?.();
              return;
            }
            const allItems = Array.from(menuEl.querySelectorAll?.<HTMLElement>("[role='menuitem']") ?? []);
            if (!allItems.length) return;
            const curIdx = allItems.findIndex((it) => it.hasAttribute("data-highlighted") || it === document.activeElement);
            if (ev.key === "ArrowDown" || ev.key === "ArrowUp" || ev.key === "Home" || ev.key === "End") {
              ev.preventDefault?.();
              const nextIdx =
                ev.key === "Home"
                  ? 0
                  : ev.key === "End"
                    ? allItems.length - 1
                    : ev.key === "ArrowDown"
                      ? (curIdx + 1 + allItems.length) % allItems.length
                      : (curIdx - 1 + allItems.length) % allItems.length;
              allItems.forEach((it, i) => {
                if (i === nextIdx) {
                  it.setAttribute("data-highlighted", "");
                  it.focus?.();
                } else {
                  it.removeAttribute("data-highlighted");
                }
              });
            } else if ((ev.key === "Enter" || ev.key === " ") && curIdx >= 0) {
              ev.preventDefault?.();
              allItems[curIdx]?.click?.();
            }
          },
          { capture: true, signal: ac.signal },
        );
      }
      if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener("resize", closeNativeMenu, { passive: true, signal: ac.signal });
        window.addEventListener(
          "scroll",
          (ev) => {
            const t = ev.target as Node | null;
            if (t && menuEl.contains?.(t)) return;
            closeNativeMenu();
          },
          { capture: true, passive: true, signal: ac.signal },
        );
      }
      ctx.cleanup(closeNativeMenu);
      activeFallbackMenuClose = closeNativeMenu;
    };

    const toggleFlagAttr = (el: Element, attr: string, on: boolean) => {
      if (on) {
        if (el.getAttribute?.(attr) !== "1") el.setAttribute?.(attr, "1");
      } else if (el.hasAttribute?.(attr)) {
        el.removeAttribute?.(attr);
      }
    };

    function syncRowMenuAttributes(row: HTMLElement) {
      if (typeof row.querySelectorAll !== "function") return;
      const menuBtns = Array.from(
        row.querySelectorAll<HTMLElement>(
          "[data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], button[aria-haspopup='menu'], .ggpp-cls-menu-btn",
        ),
      );
      const hasMenu = menuBtns.some((b) => !b.hasAttribute("hidden"));
      const hasDirectFallback = Array.from(row.children ?? []).some((c) => c.classList?.contains("ggpp-cls-menu-btn"));
      const menuOpen = menuBtns.some((b) => b.getAttribute("aria-expanded") === "true");
      toggleFlagAttr(row, "data-ggpp-cls-has-menu", hasMenu);
      toggleFlagAttr(row, "data-ggpp-cls-has-fallback-menu", hasDirectFallback);
      toggleFlagAttr(row, "data-ggpp-cls-row-menu-open", menuOpen);

      for (const slot of Array.from(row.querySelectorAll<HTMLElement>("[style*='--x-width']"))) {
        for (const child of Array.from(slot.children ?? [])) {
          if ((child.tagName ?? "").toUpperCase() === "BUTTON") continue;
          const wrapsBtn = Boolean(child.querySelector?.("button"));
          toggleFlagAttr(child, "data-ggpp-cls-has-btn", wrapsBtn);
        }
      }
    }

    const syncRowFallbackMenuButton = (row: HTMLElement, normId: string | null) => {
      if (typeof row.querySelector !== "function" || typeof row.append !== "function") return;
      const existing = row.querySelector<HTMLElement>(".ggpp-cls-menu-btn");
      const hasLegacyTrail = Boolean(row.querySelector(".hovered-trailing-content"));
      const isLegacyTag = (row.tagName ?? "").toUpperCase() === "GEM-NAV-LIST-ITEM";
      const nativeMenuBtn = row.querySelector(
        "[data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], button[aria-haspopup='menu']:not(.ggpp-cls-menu-btn)",
      );
      const inSelectOrEdit = Boolean(
        row.querySelector(
          "[data-test-id='conversation-select-indicator'], [data-testid='conversation-select-indicator'], input:not(.ggpp-sb-check), textarea, [contenteditable='true']",
        ),
      );
      if (inSelectOrEdit) { if (row.getAttribute("data-ggpp-cls-editing") !== "1") row.setAttribute("data-ggpp-cls-editing", "1"); } else if (row.hasAttribute("data-ggpp-cls-editing")) { row.removeAttribute("data-ggpp-cls-editing"); }
      if (!normId || normId === "home" || hasLegacyTrail || isLegacyTag || nativeMenuBtn || inSelectOrEdit) {
        if (existing) {
          if (activeFallbackMenuBtn === existing && activeFallbackMenuClose) activeFallbackMenuClose();
          existing.remove();
        }
        fallbackMenuRows.delete(row);
        syncRowMenuAttributes(row);
        return;
      }

      const titleText = (row.querySelector(gemini.SEL.conversationTitle)?.textContent ?? "").replace(/\s+/g, " ").trim();
      const ariaLabel = getMenuLabels().moreFor(titleText);
      const hostSlot = row.querySelector<HTMLElement>("[style*='--x-insetInlineEnd'] > [style*='--x-width']") ?? row;

      let btn = existing;
      if (!btn) {
        btn = h("button", {
          type: "button",
          class: "ggpp-cls-menu-btn",
          "aria-haspopup": "menu",
          "aria-expanded": "false",
          "aria-label": ariaLabel,
        });
        btn.append(createMoreVertIcon());
        const stop = (ev: Event) => {
          ev.stopPropagation?.();
        };
        btn.addEventListener?.("pointerdown", stop);
        btn.addEventListener?.("mousedown", stop);
        btn.addEventListener?.("click", (ev: Event) => {
          ev.preventDefault?.();
          ev.stopPropagation?.();
          const curId = idOf(row);
          if (curId) openFallbackRowActionsMenu(row, btn!, curId);
        });
      } else if (btn.getAttribute("aria-label") !== ariaLabel) {
        btn.setAttribute("aria-label", ariaLabel);
      }

      if (btn.parentElement !== hostSlot) {
        hostSlot.append(btn);
      }
      fallbackMenuRows.add(row);
      syncRowMenuAttributes(row);
      if (row.matches?.(":hover")) {
        dismissConcealedRowBadgeTooltip(row);
      }
    };

    const resolveOuterNativeBadgeTarget = (el: Element, row: Element): Element | null => {
      let cur: Element | null = el;
      let outer: Element | null = null;
      for (let d = 0; cur && cur !== row && d < 5; cur = cur.parentElement, d++) {
        if (
          cur.matches?.("a, button, [role='button'], [data-ggpp-cls-has-btn='1'], .ggpp-cls, .ggpp-cls-menu-btn") ||
          cur.querySelector?.(
            "a, button, [data-test-id='conversation-title'], [data-testid='conversation-title'], .ggpp-cls, .ggpp-cls-menu-btn",
          ) ||
          isPinIconHost(cur)
        ) {
          break;
        }
        if (
          cur.hasAttribute?.("data-base-ui-tooltip-trigger") ||
          cur.getAttribute?.("aria-hidden") === "true" ||
          cur.parentElement?.matches?.("[style*='--x-width'], .hovered-trailing-content, remy-goal-status-badge")
        ) {
          outer = cur;
        }
      }
      return outer;
    };

    const clearStaleFlagMarks = (row: Element) => {
      if (row.hasAttribute?.("data-ggpp-cls-live")) row.removeAttribute?.("data-ggpp-cls-live");
      const hadNoFlag = Boolean(row.hasAttribute?.("data-ggpp-cls-xtab-no-flag"));
      const hadNoDot = Boolean(row.hasAttribute?.("data-ggpp-cls-xtab-no-dot"));
      const hadNoSpinner = Boolean(row.hasAttribute?.("data-ggpp-cls-xtab-no-spinner"));
      if (hadNoFlag) row.removeAttribute?.("data-ggpp-cls-xtab-no-flag");
      if (hadNoDot) row.removeAttribute?.("data-ggpp-cls-xtab-no-dot");
      if (hadNoSpinner) row.removeAttribute?.("data-ggpp-cls-xtab-no-spinner");
      try {
        for (const f of row.querySelectorAll?.("[data-ggpp-cls-stale-flag]") ?? []) {
          f.removeAttribute?.("data-ggpp-cls-stale-flag");
        }
        if (hadNoDot) {
          for (const d of row.querySelectorAll?.("[data-ggpp-cls-stale-dot]") ?? []) {
            d.removeAttribute?.("data-ggpp-cls-stale-dot");
          }
        }
        if (hadNoSpinner) {
          for (const sp of row.querySelectorAll?.("[data-ggpp-cls-stale-spinner]") ?? []) {
            sp.removeAttribute?.("data-ggpp-cls-stale-spinner");
          }
        }
      } catch {
        /* stub */
      }
    };

    const markStaleFlagNodes = (row: Element) => {
      try {
        for (const el of row.querySelectorAll?.("svg, mat-icon, .google-symbols, .lumi-symbols, span[style*='font-variation-settings']") ?? []) {
          if (el.closest?.(".ggpp-cls") || isPinChrome(el) || isMenuChrome(el)) continue;
          if (isExplicitFlagNode(el)) {
            if (el.getAttribute?.("data-ggpp-cls-stale-flag") !== "1") {
              el.setAttribute?.("data-ggpp-cls-stale-flag", "1");
            }
            const outer = resolveOuterNativeBadgeTarget(el, row);
            if (outer && outer.getAttribute?.("data-ggpp-cls-stale-flag") !== "1") {
              outer.setAttribute?.("data-ggpp-cls-stale-flag", "1");
            }
          }
        }
      } catch {
        /* stub */
      }
    };

    const markStaleDotNodes = (row: Element) => {
      try {
        for (const el of row.querySelectorAll?.(NATIVE_SIDEBAR_DOT_SEL) ?? []) {
          if (el.closest?.(".ggpp-cls") || isPinOnlyChrome(el) || isMenuChrome(el)) continue;
          if (el.getAttribute?.("data-ggpp-cls-stale-dot") !== "1") {
            el.setAttribute?.("data-ggpp-cls-stale-dot", "1");
          }
          const outer = resolveOuterNativeBadgeTarget(el, row);
          if (outer && outer.getAttribute?.("data-ggpp-cls-stale-dot") !== "1") {
            outer.setAttribute?.("data-ggpp-cls-stale-dot", "1");
          }
        }
        const box = typeof row.getBoundingClientRect === "function" ? row.getBoundingClientRect() : null;
        if (!box) return;
        for (const el of row.querySelectorAll?.(TRAILING_RING_SEL) ?? []) {
          if (el.closest?.(".ggpp-cls") || isPinOnlyChrome(el) || isMenuChrome(el) || containsGgppMark(el)) continue;
          const tag = (el.tagName || "").toUpperCase();
          if (tag === "INPUT" || tag === "BUTTON" || tag === "A") continue;
          if (!isTrailingDotBox(el, box)) continue;
          const r = el.getBoundingClientRect();
          if (isSolidDotStyle(el, Math.min(r.width, r.height))) {
            if (el.getAttribute?.("data-ggpp-cls-stale-dot") !== "1") {
              el.setAttribute?.("data-ggpp-cls-stale-dot", "1");
            }
            const outer = resolveOuterNativeBadgeTarget(el, row);
            if (outer && outer.getAttribute?.("data-ggpp-cls-stale-dot") !== "1") {
              outer.setAttribute?.("data-ggpp-cls-stale-dot", "1");
            }
          }
        }
      } catch {
        /* stub */
      }
    };

    const markStaleSpinnerNodes = (row: Element) => {
      try {
        for (const el of row.querySelectorAll?.("svg, mat-icon, .google-symbols, .lumi-symbols, span[style*='font-variation-settings'], [role='progressbar'], circular-progress, mat-progress-spinner, mat-spinner") ?? []) {
          if (el.closest?.(".ggpp-cls") || isPinOnlyChrome(el) || isMenuChrome(el)) continue;
          if (looksLikeNamedSpinner(el) || isCircularSpinStyle(el)) {
            if (el.getAttribute?.("data-ggpp-cls-stale-spinner") !== "1") {
              el.setAttribute?.("data-ggpp-cls-stale-spinner", "1");
            }
            const outer = resolveOuterNativeBadgeTarget(el, row);
            if (outer && outer.getAttribute?.("data-ggpp-cls-stale-spinner") !== "1") {
              outer.setAttribute?.("data-ggpp-cls-stale-spinner", "1");
            }
          }
        }
      } catch {
        /* stub */
      }
    };

    const applyCrossTabSuppressionAttrs = (row: Element, suppress: { noFlag: boolean; noDot: boolean; noSpinner: boolean }) => {
      toggleFlagAttr(row, "data-ggpp-cls-xtab-no-flag", suppress.noFlag);
      toggleFlagAttr(row, "data-ggpp-cls-xtab-no-dot", suppress.noDot);
      toggleFlagAttr(row, "data-ggpp-cls-xtab-no-spinner", suppress.noSpinner);
      if (suppress.noFlag) {
        markStaleFlagNodes(row);
      } else {
        try {
          for (const f of row.querySelectorAll?.("[data-ggpp-cls-stale-flag]") ?? []) {
            if (!row.hasAttribute?.("data-ggpp-cls-live")) f.removeAttribute?.("data-ggpp-cls-stale-flag");
          }
        } catch {
          /* stub */
        }
      }
      if (suppress.noDot) {
        markStaleDotNodes(row);
      } else {
        try {
          for (const d of row.querySelectorAll?.("[data-ggpp-cls-stale-dot]") ?? []) {
            if (!row.hasAttribute?.("data-ggpp-cls-live")) d.removeAttribute?.("data-ggpp-cls-stale-dot");
          }
        } catch {
          /* stub */
        }
      }
      if (suppress.noSpinner) {
        markStaleSpinnerNodes(row);
      } else {
        try {
          for (const sp of row.querySelectorAll?.("[data-ggpp-cls-stale-spinner]") ?? []) {
            sp.removeAttribute?.("data-ggpp-cls-stale-spinner");
          }
        } catch {
          /* stub */
        }
      }
    };

    const isActiveTailTrulyFinalized = (): boolean => {
      const activeTail = gemini.qa(gemini.SEL.modelResponse).pop() ?? null;
      if (!activeTail) return false;
      const activeUsers = gemini.qa(gemini.SEL.userQuery);
      const activeLastUser = activeUsers[activeUsers.length - 1] ?? null;
      const activeTailBeforeUser = Boolean(
        activeLastUser &&
          (activeLastUser.textContent ?? "").trim().length > 0 &&
          typeof activeTail.compareDocumentPosition === "function" &&
          (activeTail.compareDocumentPosition(activeLastUser) & 4) !== 0,
      );
      if (activeTailBeforeUser) return false;
      return responseIsTrulyFinalized(
        activeTail,
        gemini.SEL.responseActions,
        gemini.SEL.error,
        gemini.SEL.conversationTurn,
      );
    };

    let applyRemoteUpdatesInFlight = false;
    const crossTabBus = createCrossTabChatStatusBus({
      isLocalTabOwner: true,
      signal: ctx.signal,
      onRemoteUpdate: (records) => {
        applyRemoteUpdatesInFlight = true;
        try {
          const activeKey = normalizeConversationId(gemini.route().conversationId);
          const changed: Array<{ id: string; next: Status | null }> = [];
          for (const rec of records) {
            const row = findSidebarRowForConversation(gemini.qa(gemini.SEL.conversationRow), rec.convId, gemini.SEL.conversationLink);
            syncRelayRecordFromCrossTab(rec.convId, rec, row);
            const isFocusedHere = !document.hidden && (typeof document.hasFocus !== "function" || document.hasFocus());
            if (activeKey && rec.convId === activeKey && isFocusedHere) {
              if (isActiveBusy()) continue;
              if (isActiveTailTrulyFinalized() && !isConvHoldingSynthesis(rec.convId)) {
                awaitingSynthesisConvs.delete(rec.convId);
                continue;
              }
            }
            if (rec.awaitingSynthesis && rec.state === "live") {
              awaitingSynthesisConvs.add(rec.convId);
            } else if (!rec.awaitingSynthesis) {
              awaitingSynthesisConvs.delete(rec.convId);
            }
            const prev = status.get(rec.convId);
            let nextStatus: Status | null = null;
            if (rec.state === "live") {
              seenFlags.delete(rec.convId);
              nextStatus = "live";
            } else if (rec.state === "flag") {
              relayTrackedLive.delete(rec.convId);
              awaitingSynthesisConvs.delete(rec.convId);
              seenFlags.add(rec.convId);
              nextStatus = null;
            } else if (rec.state === "error") {
              relayTrackedLive.delete(rec.convId);
              awaitingSynthesisConvs.delete(rec.convId);
              seenFlags.delete(rec.convId);
              nextStatus = "error";
            } else if (rec.state === "done" && rec.unread) {
              relayTrackedLive.delete(rec.convId);
              awaitingSynthesisConvs.delete(rec.convId);
              seenFlags.delete(rec.convId);
              nextStatus = "done";
            } else {
              relayTrackedLive.delete(rec.convId);
              awaitingSynthesisConvs.delete(rec.convId);
              seenFlags.delete(rec.convId);
              nextStatus = null;
            }
            if (nextStatus) status.set(rec.convId, nextStatus);
            else status.delete(rec.convId);
            if (prev !== (nextStatus ?? undefined)) {
              changed.push({ id: rec.convId, next: nextStatus });
            }
          }
          schedulePaint();
          for (const ch of changed) {
            ctx.emit?.("chatListStatus:changed", { conversationId: ch.id, status: ch.next });
          }
        } finally {
          applyRemoteUpdatesInFlight = false;
        }
      },
      onLeaseExpired: (expired) => {
        for (const rec of expired) {
          const patched = patchedRelayByConv.get(rec.convId);
          if (patched && patched.state === "live") {
            patchedRelayByConv.delete(rec.convId);
            syncRelayRecordFromCrossTab(rec.convId, {
              ...rec,
              state: "idle",
              unread: false,
              updatedAt: Date.now(),
              leaseUntil: Date.now() + 1000,
            });
            patchedRelayByConv.delete(rec.convId);
          }
          if (rec.sourceTabId !== crossTabBus.tabId && status.get(rec.convId) === "live") {
            status.delete(rec.convId);
            ctx.emit?.("chatListStatus:changed", { conversationId: rec.convId, status: null });
          }
        }
        schedulePaint();
      },
    });
    crossTabBusRef = crossTabBus;
    ctx.cleanup(() => {
      crossTabBusRef = null;
      crossTabBus.close();
    });

    let lastForegroundUserActionAt = 0;
    const publishCrossTabStatus = (
      rawId: string | null | undefined,
      resolved: ResolvedConvStatus,
      authority: CrossTabAuthority,
      unread?: boolean,
      opts?: {
        force?: boolean;
        awaitingSynthesis?: boolean;
        actionTransition?: boolean;
        markRead?: boolean;
      },
    ) => {
      if (applyRemoteUpdatesInFlight) return;
      const k = normalizeConversationId(rawId);
      if (!k || k === "home") return;
      const nowMs = Date.now();
      const recentAction =
        opts?.actionTransition === true ||
        (authority === "foreground" && lastForegroundUserActionAt > 0 && nowMs - lastForegroundUserActionAt <= 2_500);
      crossTabBus.publish({
        convId: k,
        state: resolved,
        unread: unread ?? resolved === "done",
        authority,
        awaitingSynthesis: opts?.awaitingSynthesis ?? (resolved === "live" && isConvHoldingSynthesis(k)),
        actionTransition: recentAction,
        markRead: opts?.markRead,
        force: opts?.force ?? false,
        nowMs,
      });
    };

    const readEffectiveCrossTabForBgRow = (
      normId: string,
      rawRelayState: "running" | "waiting" | "failed" | "unread" | "idle" | null,
    ): CrossTabConvStatusRecord | null => {
      const nowMs = Date.now();
      const xtab = crossTabBus.get(normId, nowMs);
      const patched = patchedRelayByConv.get(normId);
      const prevServer = lastServerRelayByConv.get(normId);
      if (rawRelayState) {
        const wasPatchedSame =
          patched &&
          ((rawRelayState === "running" && patched.state === "live") ||
            (rawRelayState === "waiting" && patched.state === "flag") ||
            (rawRelayState === "failed" && patched.state === "error") ||
            (rawRelayState === "unread" && patched.state === "done") ||
            (rawRelayState === "idle" && (patched.state === "idle" || (patched.state === "done" && patched.unreadTurnCount === "0"))));
        if (!wasPatchedSame) {
          lastServerRelayByConv.set(normId, rawRelayState);
          if (prevServer !== undefined && prevServer !== rawRelayState) {
            const mapped: ResolvedConvStatus =
              rawRelayState === "running"
                ? "live"
                : rawRelayState === "waiting"
                  ? "flag"
                  : rawRelayState === "failed"
                    ? "error"
                    : rawRelayState === "unread"
                      ? "done"
                      : "idle";
            const shieldUntil = xtab
              ? Math.max(xtab.actionShieldUntil ?? 0, xtab.updatedAt + FOREGROUND_AUTHORITY_SHIELD_MS)
              : 0;
            const readBlocked =
              mapped === "done" && typeof xtab?.readAt === "number" && xtab.readAt > 0 && nowMs - xtab.readAt < ACTION_TRANSITION_SHIELD_MS;
            if (!readBlocked && (!xtab || nowMs >= shieldUntil || xtab.authority === "relay")) {
              patchedRelayByConv.delete(normId);
              publishCrossTabStatus(normId, mapped, "relay", mapped === "done");
              return crossTabBus.get(normId, nowMs);
            }
          }
        }
      }
      if (!xtab || xtab.sourceTabId === crossTabBus.tabId) return null;
      if (
        rawRelayState &&
        !isCrossTabRecordEligibleAgainstServer(xtab, {
          hasPrevServerSample: prevServer !== undefined,
          tabBootAt: crossTabBus.bootedAt,
          nowMs,
        })
      ) {
        return null;
      }
      return xtab;
    };

    function paint() {
      const rows = gemini.qa(gemini.SEL.conversationRow);
      const activeConvKey = normalizeConversationId(gemini.route().conversationId);
      const activeIsGenerating = Boolean(activeConvKey && isActiveBusy());
      const changedStatuses: Array<{ id: string; next: Status | null }> = [];
      // Read phase: compute desired state for every row before mutating the DOM to avoid layout thrashing.
      const plans: Array<{
        row: HTMLElement;
        s: Status | undefined;
        mark: HTMLElement | null;
        hide: boolean;
        suppress: { noFlag: boolean; noDot: boolean; noSpinner: boolean };
      }> = [];
      for (const row of rows) {
        const id = idOf(row);
        let s = id ? status.get(id) : undefined;
        let suppress = { noFlag: false, noDot: false, noSpinner: false };
        if (id && id === activeConvKey) {
          const fgRelay = readIslandRowRelayState(row) ?? readRelayConversationStateById(id);
          const fgConsent = hasForegroundPendingConsent();
          if (fgConsent || fgRelay === "waiting" || fgRelay === "failed") {
            awaitingSynthesisConvs.delete(id);
          }
          const turnModeWithStreamHook = getWaitMode() === "turn" && typeof gemini.isReplyStreaming === "function";
          const relayBackedForegroundLive =
            !fgConsent &&
            !turnModeWithStreamHook &&
            fgRelay === "running" &&
            !isActiveTailTrulyFinalized();
          const isFocusedTab = !document.hidden && (typeof document.hasFocus !== "function" || document.hasFocus());
          const peerRecord = crossTabBus.get(id);
          const peerOwnsLiveForActive = Boolean(
            peerRecord &&
              peerRecord.sourceTabId !== crossTabBus.tabId &&
              peerRecord.state === "live" &&
              !isFocusedTab &&
              !(peerRecord.hydratedAtBoot && isActiveTailTrulyFinalized()),
          );
          const localRowBusy =
            fgConsent || fgRelay === "waiting"
              ? false
              : activeIsGenerating || isConvHoldingSynthesis(id) || relayBackedForegroundLive;
          const rowActiveBusy = localRowBusy || (!fgConsent && fgRelay !== "waiting" && peerOwnsLiveForActive);
          const fgHasFlag = fgConsent || (!rowActiveBusy && (fgRelay === "waiting" || rowHasNativeFlag(row)));
          const prevHadFlag = seenFlags.has(id);
          if (fgHasFlag) seenFlags.add(id);
          else seenFlags.delete(id);
          if (rowActiveBusy && s !== "live") {
            status.set(id, "live");
            changedStatuses.push({ id, next: "live" });
            s = "live";
          } else if (!rowActiveBusy && s === "live") {
            status.delete(id);
            relayTrackedLive.delete(id);
            changedStatuses.push({ id, next: null });
            s = undefined;
          } else if (!rowActiveBusy && !document.hidden && s === "done") {
            status.delete(id);
            changedStatuses.push({ id, next: null });
            s = undefined;
          }
          if (!peerOwnsLiveForActive && (!document.hidden || localRowBusy || fgHasFlag)) {
            const fgResolved: ResolvedConvStatus = localRowBusy
              ? "live"
              : fgHasFlag
                ? "flag"
                : s === "error" || fgRelay === "failed"
                  ? "error"
                  : s === "done"
                    ? "done"
                    : "idle";
            const fgAuthority: CrossTabAuthority = document.hidden ? "away-owner" : "foreground";
            const peerForegroundOverride =
              peerRecord &&
              peerRecord.sourceTabId !== crossTabBus.tabId &&
              peerRecord.authority === "foreground" &&
              !isFocusedTab &&
              fgResolved === "idle" &&
              peerRecord.state !== "done";
            if (!peerForegroundOverride) {
              publishCrossTabStatus(id, fgResolved, fgAuthority, fgResolved === "done" && document.hidden, {
                awaitingSynthesis: localRowBusy && isConvHoldingSynthesis(id),
                actionTransition: !document.hidden && prevHadFlag && fgResolved === "live",
                markRead: !document.hidden && fgResolved === "idle",
              });
            }
          }
        } else if (id) {
          const rawRelayState = readRelayConversationStateById(id) ?? readIslandRowRelayState(row);
          const xtab = readEffectiveCrossTabForBgRow(id, rawRelayState);
          if (xtab) {
            syncRelayRecordFromCrossTab(id, xtab, row);
          }
          const relayState = xtab
            ? xtab.state === "live"
              ? "running"
              : xtab.state === "flag"
                ? "waiting"
                : xtab.state === "error"
                  ? "failed"
                  : xtab.state === "done" && xtab.unread
                    ? "unread"
                    : "idle"
            : rawRelayState;
          if (xtab) {
            suppress = {
              noFlag: xtab.state !== "flag",
              noDot: xtab.state === "live" || xtab.state === "flag" || (xtab.state === "idle" && !xtab.unread),
              noSpinner: xtab.state !== "live",
            };
            const desired: Status | undefined =
              xtab.state === "live"
                ? "live"
                : xtab.state === "error"
                  ? "error"
                  : xtab.state === "done" && xtab.unread
                    ? "done"
                    : undefined;
            if (xtab.state === "flag") seenFlags.add(id);
            else seenFlags.delete(id);
            if (desired !== s) {
              if (desired) status.set(id, desired);
              else {
                status.delete(id);
                relayTrackedLive.delete(id);
              }
              changedStatuses.push({ id, next: desired ?? null });
              s = desired;
            }
          } else {
            if (relayState === "waiting" || relayState === "failed") {
              awaitingSynthesisConvs.delete(id);
            }
            const holdingBgSynthesis = isConvHoldingSynthesis(id);
            const fastIdleRow =
              !holdingBgSynthesis &&
              relayState === "idle" &&
              !s &&
              Boolean(row.querySelector?.("[data-test-id='actions-menu-button'], [data-testid='actions-menu-button']")) &&
              !row.querySelector?.("remy-goal-status-badge, .hovered-trailing-content");
            const hasNativeSpinner = fastIdleRow ? false : rowHasNativeGeneratingSpinner(row);
            const hasNativeDot = !holdingBgSynthesis && !fastIdleRow && !hasNativeSpinner && rowHasNativeDot(row);
            const hasFlag =
              relayState === "waiting" ||
              (!holdingBgSynthesis && !fastIdleRow && !hasNativeSpinner && s !== "live" && rowHasNativeFlag(row));
            if (hasFlag) seenFlags.add(id);
            else seenFlags.delete(id);
            if (holdingBgSynthesis && relayState !== "waiting" && relayState !== "failed") {
              if (s !== "live") {
                status.set(id, "live");
                changedStatuses.push({ id, next: "live" });
                s = "live";
              }
            } else if (hasNativeDot && s === "live") {
              // Gemini already rendered a native unread/completed dot without a native spinner:
              // reconcile stale live state immediately so GG++ never wraps a spinner around the dot.
              relayTrackedLive.delete(id);
              status.set(id, "done");
              changedStatuses.push({ id, next: "done" });
              s = "done";
            } else if (relayState === "running" && !hasNativeDot && s !== "live") {
              status.set(id, "live");
              relayTrackedLive.add(id);
              changedStatuses.push({ id, next: "live" });
              s = "live";
            } else if (s === "live" && relayState === "failed") {
              relayTrackedLive.delete(id);
              status.set(id, "error");
              changedStatuses.push({ id, next: "error" });
              s = "error";
            } else if (s === "live" && relayState === "waiting") {
              // Background chat paused on a tool consent prompt: yield immediately to Gemini's red flag.
              relayTrackedLive.delete(id);
              status.delete(id);
              seenFlags.add(id);
              changedStatuses.push({ id, next: null });
              s = undefined;
            } else if (s === "live" && (relayState === "idle" || relayState === "unread") && !hasNativeSpinner) {
              relayTrackedLive.delete(id);
              status.set(id, "done");
              changedStatuses.push({ id, next: "done" });
              s = "done";
            }
          }
        }
        const mark = row.querySelector<HTMLElement>(".ggpp-cls");
        let hide = !s;
        if (!hide && s) {
          if (s === "done" || s === "error") {
            const sig = `${chromeSignature(row)}:${suppress.noFlag ? 1 : 0}${suppress.noDot ? 1 : 0}${suppress.noSpinner ? 1 : 0}`;
            const cached = staticChromeCache.get(row);
            if (cached && cached.status === s && cached.sig === sig) {
              hide = cached.hide;
            } else {
              const hasSuppression = suppress.noFlag || suppress.noDot || suppress.noSpinner;
              const nativeOccupies = hasSuppression
                ? (suppress.noSpinner ? false : rowHasNativeGeneratingSpinner(row)) ||
                  (suppress.noFlag ? false : rowHasNativeFlag(row)) ||
                  (suppress.noDot ? false : rowHasNativeDot(row))
                : rowHasNativeStatusChrome(row);
              hide =
                (!hasSuppression && shouldHideChatListStatus(goalBadgeHasVisibleNativeContent(row))) ||
                nativeOccupies;
              staticChromeCache.set(row, { status: s, sig, hide });
            }
          } else {
            // For `s === "live"`, never let a stale red flag (`WAITING_FOR_USER`) or unread dot suppress the live spinner;
            // only yield when Gemini itself is rendering an active native generating spinner on the row.
            staticChromeCache.delete(row);
            hide = suppress.noSpinner ? false : rowHasNativeGeneratingSpinner(row);
          }
        } else {
          staticChromeCache.delete(row);
        }
        plans.push({ row, s, mark, hide, suppress });
      }
      // Write phase: apply all DOM mutations in a single batch.
      for (const plan of plans) {
        const { row, s, hide, suppress } = plan;
        syncRowFallbackMenuButton(row, idOf(row));
        if (hide || !s) {
          if (row.hasAttribute?.("data-ggpp-cls-active")) row.removeAttribute?.("data-ggpp-cls-active");
          if (row.hasAttribute?.("data-ggpp-cls-pinned")) row.removeAttribute?.("data-ggpp-cls-pinned");
          if (row.hasAttribute?.("data-ggpp-cls-direct")) row.removeAttribute?.("data-ggpp-cls-direct");
          if (row.hasAttribute?.("data-ggpp-cls-slot")) row.removeAttribute?.("data-ggpp-cls-slot");
          const prevParent = plan.mark?.parentElement;
          clearStaleFlagMarks(row);
          if (suppress.noFlag || suppress.noDot || suppress.noSpinner) {
            applyCrossTabSuppressionAttrs(row, suppress);
          }
          plan.mark?.remove();
          if (prevParent && !prevParent.querySelector?.(".ggpp-cls")) {
            prevParent.removeAttribute?.("data-ggpp-cls-slot");
          }
          continue;
        }
        if (row.getAttribute?.("data-ggpp-cls-active") !== "1") row.setAttribute?.("data-ggpp-cls-active", "1");
        if (s === "live") {
          if (row.getAttribute?.("data-ggpp-cls-live") !== "1") row.setAttribute?.("data-ggpp-cls-live", "1");
          applyCrossTabSuppressionAttrs(row, { noFlag: true, noDot: true, noSpinner: false });
          markStaleFlagNodes(row);
        } else {
          if (row.hasAttribute?.("data-ggpp-cls-live")) row.removeAttribute?.("data-ggpp-cls-live");
          applyCrossTabSuppressionAttrs(row, suppress);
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
      for (const ch of changedStatuses) {
        if (ch.next === "live" || ch.next === "done" || ch.next === "error") seenFlags.delete(ch.id);
        ctx.emit?.("chatListStatus:changed", { conversationId: ch.id, status: ch.next });
      }
    }

    let paintScheduled = false;
    const schedulePaint = () => {
      if (paintScheduled) return;
      paintScheduled = true;
      if (typeof requestAnimationFrame === "function") {
        nextFrame(() => {
          paintScheduled = false;
          paint();
        });
      } else {
        paintScheduled = false;
        paint();
      }
    };
    const set = (
      id: string | null | undefined,
      s: Status | null,
      authority: CrossTabAuthority = "foreground",
    ) => {
      const k = normalizeConversationId(id);
      if (!k) return;
      const prev = status.get(k);
      if (s) status.set(k, s);
      else status.delete(k);
      const activeKey = normalizeConversationId(gemini.route().conversationId);
      const effAuth: CrossTabAuthority =
        activeKey && k === activeKey ? (document.hidden ? "away-owner" : "foreground") : authority;
      const resolvedForBus: ResolvedConvStatus = s ? s : "idle";
      const prevHadFlag = seenFlags.has(k);
      publishCrossTabStatus(k, resolvedForBus, effAuth, resolvedForBus === "done", {
        awaitingSynthesis: resolvedForBus === "live" && isConvHoldingSynthesis(k),
        actionTransition:
          effAuth === "foreground" &&
          ((prevHadFlag && resolvedForBus === "live") || (prev === "done" && resolvedForBus === "idle")),
        markRead: effAuth === "foreground" && !document.hidden && resolvedForBus === "idle",
      });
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
        const turnModeWithStreamHook = getWaitMode() === "turn" && typeof gemini.isReplyStreaming === "function";
        const activeTail = gemini.qa(gemini.SEL.modelResponse).pop() ?? null;
        const activeUsers = gemini.qa(gemini.SEL.userQuery);
        const activeLastUser = activeUsers[activeUsers.length - 1] ?? null;
        const activeTailBeforeUser = Boolean(
          activeTail &&
            activeLastUser &&
            (activeLastUser.textContent ?? "").trim().length > 0 &&
            typeof activeTail.compareDocumentPosition === "function" &&
            (activeTail.compareDocumentPosition(activeLastUser) & 4) !== 0,
        );
        const activeTailFinalized =
          !!activeTail &&
          !activeTailBeforeUser &&
          responseIsTrulyFinalized(
            activeTail,
            gemini.SEL.responseActions,
            gemini.SEL.error,
            gemini.SEL.conversationTurn,
          );
        if (
          isActiveBusy() ||
          isConvHoldingSynthesis(k) ||
          (!turnModeWithStreamHook &&
            !activeTailFinalized &&
            (relayState === "running" || (row && rowHasNativeGeneratingSpinner(row))))
        ) {
          return "live";
        }
        if (relayState === "waiting" || (row && rowHasNativeFlag(row))) {
          seenFlags.add(k);
          return "flag";
        }
        seenFlags.delete(k);
        if (tracked === "error" || relayState === "failed") return "error";
        if (tracked === "done" && document.hidden) return "done";
        return "idle";
      }

      const xtab = crossTabBus.get(k);
      if (
        xtab &&
        xtab.sourceTabId !== crossTabBus.tabId &&
        (!relayState ||
          isCrossTabRecordEligibleAgainstServer(xtab, {
            hasPrevServerSample: lastServerRelayByConv.has(k),
            tabBootAt: crossTabBus.bootedAt,
          }))
      ) {
        if (xtab.state === "flag") seenFlags.add(k);
        else seenFlags.delete(k);
        return xtab.state;
      }

      if (relayState === "waiting") {
        seenFlags.add(k);
        return "flag";
      }
      if (getWaitMode() === "turn" && (tracked === "done" || tracked === "error")) {
        seenFlags.delete(k);
        return tracked;
      }
      if (
        isConvHoldingSynthesis(k) ||
        relayState === "running" ||
        (row && rowHasNativeGeneratingSpinner(row)) ||
        tracked === "live"
      ) {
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
    ctx.on("gemini:reply-turn-start", (e: ResponseEvent) => {
      const targetId = e?.conversationId ?? gemini.route().conversationId;
      if (targetId) {
        pendingNewLive = false;
        set(targetId, "live");
      }
    });
    ctx.on("gemini:reply-turn-end", (e: ResponseEvent) => {
      if (getWaitMode() !== "turn") return;
      const curId = gemini.route().conversationId;
      const targetId = e?.conversationId ?? curId;
      if (!targetId) return;
      const isCurrent = e?.conversationId == null || sameConversationId(e.conversationId, curId);
      if (isCurrent && isActiveBusy()) return;
      pendingNewLive = false;
      const open = isCurrent && !e?.hidden && !document.hidden;
      set(targetId, e?.error ? "error" : open || e?.interrupted ? null : "done");
    });
    ctx.on("gemini:stream-start", (e: ResponseEvent) => {
      const curId = gemini.route().conversationId;
      if (!sameConversationId(e.conversationId, curId)) {
        set(e.conversationId, "live", "away-owner");
      } else if (curId && (isActiveBusy() || isConvHoldingSynthesis(curId))) {
        set(curId, "live", "foreground");
      }
    });
    ctx.on("gemini:response-left", (e: ResponseEvent) => {
      const nk = normalizeConversationId(e.conversationId);
      if (nk && Boolean(gemini.isAwaitingSubagentSynthesis?.(e.conversationId))) {
        awaitingSynthesisConvs.add(nk);
      }
      set(e.conversationId, "live", "away-owner");
    });
    // A left chat whose stream was cut off: we can't tell how it ends, so drop the spinner.
    ctx.on("gemini:response-lost", (e: ResponseEvent) => {
      const nk = normalizeConversationId(e.conversationId);
      if (nk) awaitingSynthesisConvs.delete(nk);
      if (statusOf(e.conversationId) === "live") set(e.conversationId, null, "away-owner");
    });
    const rowStillSpinning = (id: string | null | undefined): boolean => {
      if (!id) return false;
      const normId = normalizeConversationId(id) ?? "";
      const xtab = crossTabBus.get(normId);
      if (xtab && xtab.sourceTabId !== crossTabBus.tabId) {
        return xtab.state === "live";
      }
      const row = findSidebarRowForConversation(gemini.qa(gemini.SEL.conversationRow), id, gemini.SEL.conversationLink);
      if (readRelayConversationStateById(normId) === "running") return true;
      if (!row) return false;
      return readIslandRowRelayState(row) === "running" || rowHasNativeGeneratingSpinner(row) || rowShowsNativeSpinner(row);
    };

    ctx.on("gemini:response-elsewhere", (e: ResponseEvent) => {
      if (!e.conversationId) return;
      const normTarget = normalizeConversationId(e.conversationId);
      const curId = gemini.route().conversationId;
      const isCurrent = sameConversationId(e.conversationId, curId);
      if (!e.error && !e.interrupted && getWaitMode() === "full") {
        const holdSynthesis =
          e.workflowComplete === false || Boolean(gemini.isAwaitingSubagentSynthesis?.(e.conversationId));
        if (holdSynthesis || (isCurrent && isActiveBusy()) || rowStillSpinning(e.conversationId)) {
          if (normTarget && holdSynthesis) awaitingSynthesisConvs.add(normTarget);
          set(e.conversationId, "live", isCurrent ? "foreground" : "away-owner");
          return;
        }
      }
      if (normTarget) awaitingSynthesisConvs.delete(normTarget);
      const open = isCurrent && !document.hidden;
      set(e.conversationId, e.error ? "error" : open ? null : "done", isCurrent ? "foreground" : "away-owner");
    });
    ctx.on("gemini:response-end", (e: ResponseEvent) => {
      const curId = gemini.route().conversationId;
      const targetId = e.conversationId ?? curId;
      const normTarget = normalizeConversationId(targetId);
      const isCurrent = e.conversationId == null || sameConversationId(e.conversationId, curId);
      if (!e.error && !e.interrupted) {
        if (getWaitMode() === "full") {
          const holdSynthesis =
            e.workflowComplete === false || Boolean(gemini.isAwaitingSubagentSynthesis?.(targetId));
          if (holdSynthesis || (isCurrent && isActiveBusy()) || rowStillSpinning(targetId)) {
            if (normTarget && holdSynthesis) awaitingSynthesisConvs.add(normTarget);
            if (targetId) set(targetId, "live");
            return;
          }
        } else if (isCurrent && isActiveBusy()) {
          if (targetId) set(targetId, "live");
          return;
        }
      }
      if (normTarget) awaitingSynthesisConvs.delete(normTarget);
      pendingNewLive = false;
      const open = isCurrent && !e.hidden && !document.hidden;
      set(targetId, e.error ? "error" : open || e.interrupted ? null : "done");
    });
    ctx.on("gemini:workflow-complete", (e?: ResponseEvent) => {
      const curId = gemini.route().conversationId;
      const targetId = e?.conversationId ?? curId;
      if (!targetId) return;
      const normTarget = normalizeConversationId(targetId);
      if (normTarget) awaitingSynthesisConvs.delete(normTarget);
      const isCurrent = e?.conversationId == null || sameConversationId(e.conversationId, curId);
      if ((isCurrent && isActiveBusy()) || rowStillSpinning(targetId)) return;
      pendingNewLive = false;
      if (getWaitMode() === "turn" && statusOf(targetId) !== "live") return;
      const open = isCurrent && !document.hidden;
      set(targetId, open ? null : "done");
    });
    ctx.on("gemini:route", () => {
      const id = gemini.route().conversationId;
      if (id && (isActiveBusy() || isConvHoldingSynthesis(id) || pendingNewLive)) {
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
      const active = isActiveBusy() || isConvHoldingSynthesis(id);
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
    ctx.on("settings:chatListStatus", () => {
      if (getWaitMode() === "turn") {
        awaitingSynthesisConvs.clear();
      }
      if (!syncActiveGenerating()) paint();
    });
    ctx.on("gemini:send", () => {
      lastForegroundUserActionAt = Date.now();
      const curId = gemini.route().conversationId;
      const normCur = normalizeConversationId(curId);
      if (normCur) awaitingSynthesisConvs.delete(normCur);
      if (curId) {
        pendingNewLive = false;
        set(curId, "live");
      } else {
        pendingNewLive = true;
      }
    });
    let idlePollTick = 0;
    ctx.setInterval(() => {
      crossTabBus.pruneExpired();
      if (document.hidden) return;
      idlePollTick = (idlePollTick + 1) % 3;
      if (!syncActiveGenerating() && (idlePollTick === 0 || fallbackMenuRows.size > 0 || status.size > 0)) paint();
    }, 500);
    ctx.setInterval(() => {
      const activeKey = normalizeConversationId(gemini.route().conversationId);
      const liveOwned: Array<{ convId: string; authority: CrossTabAuthority; awaitingSynthesis?: boolean }> = [];
      if (activeKey && activeKey !== "home") {
        const row = findSidebarRowForConversation(gemini.qa(gemini.SEL.conversationRow), activeKey, gemini.SEL.conversationLink);
        const fgRelay = (row ? readIslandRowRelayState(row) : null) ?? readRelayConversationStateById(activeKey);
        const fgConsent = hasForegroundPendingConsent();
        const turnModeWithStreamHook = getWaitMode() === "turn" && typeof gemini.isReplyStreaming === "function";
        const relayBackedLive =
          !fgConsent && !turnModeWithStreamHook && fgRelay === "running" && !isActiveTailTrulyFinalized();
        const holdingSynth = isConvHoldingSynthesis(activeKey);
        if (!fgConsent && fgRelay !== "waiting" && (isActiveBusy() || holdingSynth || relayBackedLive)) {
          liveOwned.push({
            convId: activeKey,
            authority: document.hidden ? "away-owner" : "foreground",
            awaitingSynthesis: holdingSynth,
          });
        }
      }
      for (const [cid, st] of status) {
        if (st !== "live" || cid === activeKey) continue;
        const curXtab = crossTabBus.get(cid);
        if (curXtab && curXtab.sourceTabId === crossTabBus.tabId) {
          liveOwned.push({
            convId: cid,
            authority: curXtab.authority,
            awaitingSynthesis: isConvHoldingSynthesis(cid),
          });
        }
      }
      if (liveOwned.length > 0) {
        crossTabBus.heartbeatLive(liveOwned);
      }
    }, LIVE_STATUS_HEARTBEAT_MS);
    const scheduleActionRechecks = () => {
      for (const delay of [60, 220, 650, 1400]) {
        ctx.setTimeout?.(() => {
          if (!syncActiveGenerating()) paint();
        }, delay);
      }
    };
    document.addEventListener(
      "click",
      (ev: Event) => {
        const el = eventElement(ev.target);
        if (!el) return;
        if (
          el.closest?.(
            "vega-consent-bubble, [data-testid*='consent-card' i], [data-test-id*='consent-card' i], [data-testid*='tool-confirmation' i], [data-test-id*='tool-confirmation' i], [data-testid*='dynamo' i], [data-test-id*='dynamo' i], [data-testid*='computer-use' i], [data-test-id*='computer-use' i], main button, [role='dialog'] button",
          )
        ) {
          lastForegroundUserActionAt = Date.now();
          scheduleActionRechecks();
        }
      },
      { capture: true, passive: true, signal: ctx.signal },
    );
    for (const hydrated of crossTabBus.getAll()) {
      if (hydrated.sourceTabId === crossTabBus.tabId) continue;
      const row = findSidebarRowForConversation(gemini.qa(gemini.SEL.conversationRow), hydrated.convId, gemini.SEL.conversationLink);
      const initialServerRelay = (row ? readIslandRowRelayState(row) : null) ?? readRelayConversationStateById(hydrated.convId);
      if (initialServerRelay) {
        lastServerRelayByConv.set(hydrated.convId, initialServerRelay);
      }
      if (
        initialServerRelay &&
        !isCrossTabRecordEligibleAgainstServer(hydrated, {
          hasPrevServerSample: false,
          tabBootAt: crossTabBus.bootedAt,
        })
      ) {
        continue;
      }
      syncRelayRecordFromCrossTab(hydrated.convId, hydrated, row);
      if (hydrated.awaitingSynthesis && hydrated.state === "live") {
        awaitingSynthesisConvs.add(hydrated.convId);
      }
      if (hydrated.state === "live") status.set(hydrated.convId, "live");
      else if (hydrated.state === "error") status.set(hydrated.convId, "error");
      else if (hydrated.state === "done" && hydrated.unread) status.set(hydrated.convId, "done");
      else if (hydrated.state === "flag") seenFlags.add(hydrated.convId);
    }
    syncActiveGenerating();
    paint();
    const onRowHoverGuard = (ev: Event) => {
      const el = eventElement(ev.target);
      const row = el?.closest?.(gemini.SEL.conversationRow);
      if (!row) return;
      if (
        row.closest?.(
          ":is([data-sidenav-island-root], [data-test-id='side-nav'], [data-testid='side-nav'], side-navigation-content, bard-sidenav):is([data-collapsed='true'], [data-ggpp-sidenav-collapsed='1'])",
        )
      ) {
        return;
      }
      dismissConcealedRowBadgeTooltip(row);
    };
    document.addEventListener("pointerover", onRowHoverGuard, { passive: true, signal: ctx.signal });
    document.addEventListener("mouseover", onRowHoverGuard, { passive: true, signal: ctx.signal });
    document.addEventListener(
      "visibilitychange",
      () => {
        const id = gemini.route().conversationId;
        if (!document.hidden && id) {
          if (isActiveBusy() || isConvHoldingSynthesis(id)) set(id, "live");
          else if (statusOf(id) === "done") set(id, null);
        }
      },
      { signal: ctx.signal },
    );
    ctx.cleanup(gemini.watch(gemini.SEL.conversationRow, () => schedulePaint()));
    if (gemini.SEL.sidenav && typeof MutationObserver === "function") {
      ctx.cleanup(
        gemini.watch(gemini.SEL.sidenav, (nav) => {
          const isOwnStatusNode = (n: Node | null | undefined): boolean => {
            if (!n || n.nodeType !== 1) return false;
            const e = n as Element;
            return Boolean(e.hasAttribute?.("data-ggpp-own") || e.matches?.(".ggpp-cls, .ggpp-cls-menu-btn, [class*='ggpp-sb-']") || e.closest?.(".ggpp-cls, .ggpp-cls-menu-btn, [data-ggpp-own]"));
          };
          const mo = new MutationObserver((records) => {
            for (const r of records) {
              const t = r.target as Element | null;
              if (t?.closest?.(".ggpp-cls, .ggpp-cls-menu-btn, [data-ggpp-own]")) continue;
              if (r.type === "childList") {
                const changed = [...Array.from(r.addedNodes), ...Array.from(r.removedNodes)];
                if (changed.length > 0 && changed.every(isOwnStatusNode)) continue;
              }
              if (r.type === "attributes") {
                const attr = r.attributeName ?? "";
                if (attr.startsWith("data-ggpp-")) continue;
                if (attr === "aria-expanded" && t) {
                  const ownerRow = t.closest?.<HTMLElement>(gemini.SEL.conversationRow);
                  if (ownerRow) syncRowMenuAttributes(ownerRow);
                }
              }
              schedulePaint();
              return;
            }
          });
          mo.observe(nav, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["aria-label", "aria-expanded", "fonticon", "data-mat-icon-name", "stroke", "hidden", "aria-current", "style", "data-status", "data-conversation-id"],
          });
          return () => mo.disconnect();
        }),
      );
    }
    ctx.cleanup(() => {
      if (activeFallbackMenuClose) activeFallbackMenuClose();
      document.body?.classList?.remove?.("ggpp-cls-menu-open");
      fallbackMenuRows.clear();
      document.querySelectorAll(".ggpp-cls, .ggpp-cls-menu-btn, .ggpp-cls-fallback-menu").forEach((n) => n.remove());
      document
        .querySelectorAll(
          "[data-ggpp-cls-active], [data-ggpp-cls-live], [data-ggpp-cls-stale-flag], [data-ggpp-cls-stale-dot], [data-ggpp-cls-stale-spinner], [data-ggpp-cls-xtab-no-flag], [data-ggpp-cls-xtab-no-dot], [data-ggpp-cls-xtab-no-spinner], [data-ggpp-cls-slot], [data-ggpp-cls-direct], [data-ggpp-cls-has-menu], [data-ggpp-cls-has-fallback-menu], [data-ggpp-cls-row-menu-open], [data-ggpp-cls-has-btn], [data-ggpp-cls-editing], [data-ggpp-cls-pinned]",
        )
        .forEach((n) => {
          n.removeAttribute("data-ggpp-cls-active");
          n.removeAttribute("data-ggpp-cls-live");
          n.removeAttribute("data-ggpp-cls-stale-flag");
          n.removeAttribute("data-ggpp-cls-stale-dot");
          n.removeAttribute("data-ggpp-cls-stale-spinner");
          n.removeAttribute("data-ggpp-cls-xtab-no-flag");
          n.removeAttribute("data-ggpp-cls-xtab-no-dot");
          n.removeAttribute("data-ggpp-cls-xtab-no-spinner");
          n.removeAttribute("data-ggpp-cls-slot");
          n.removeAttribute("data-ggpp-cls-direct");
          n.removeAttribute("data-ggpp-cls-has-menu");
          n.removeAttribute("data-ggpp-cls-has-fallback-menu");
          n.removeAttribute("data-ggpp-cls-row-menu-open");
          n.removeAttribute("data-ggpp-cls-has-btn");
          n.removeAttribute("data-ggpp-cls-editing");
          n.removeAttribute("data-ggpp-cls-pinned");
        });
    });
  },
});
