import { definePlugin } from "../../shims/types";
import { isStreamingOrEditorNode } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";

/**
 * Collapse Gemini's wide right-sidebar entry pill in the top bar (e.g. "Getting started"
 * or task/workspace side-panel pill next to the conversation menu) into a compact
 * circular icon button with a native Gemini tooltip.
 */

export const RSB_ATTR = "data-ggpp-rsb";
export const RSB_WRAP_ATTR = "data-ggpp-rsb-wrap";
export const RSB_ORIG_ARIA_ATTR = "data-ggpp-rsb-orig-aria";
export const RSB_ORIG_TITLE_ATTR = "data-ggpp-rsb-orig-title";
export const RSB_ICON_CLASS = "ggpp-rsb-icon";

/** Right-panel / right-sidebar 24x24 icon paths (outer rounded frame + right panel divider). */
export const RSB_KIND_ATTR = "data-ggpp-rsb-kind";

export const RIGHT_SIDEBAR_ICON_PATHS = [
  "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z",
  "M15 4v16",
] as const;

/** Laptop / Computer 24x24 icon paths for collapsing the top-bar Computer pill into an icon button. */
export const COMPUTER_ICON_PATHS = [
  "M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10H4V6z",
  "M2 19h20",
] as const;

const IGNORED_TEXT_HOST_SEL = [
  `.${RSB_ICON_CLASS}`,
  "mat-icon",
  "gem-icon",
  "svg",
  ".google-symbols",
  ".lumi-symbols",
  ".material-icons",
  ".cdk-visually-hidden",
  ".sr-only",
  "[aria-hidden='true']",
  ".mdc-button__ripple",
  ".mat-ripple",
  ".mat-mdc-button-touch-target",
].join(", ");

const EXCLUDED_CONTROL_SEL = [
  "conversation-actions-icon",
  "[data-test-id*='conversation-actions' i]",
  ".temp-chat-button",
  "[data-test-id*='temp-chat' i]",
  "[data-test-id='new-chat-button']",
  "[data-test-id*='bard-mode' i]",
  "bard-mode-switcher",
  "desktop-get-app-button",
  "[data-test-id='desktop-get-app-button']",
  "[data-test-id*='upgrade' i]",
  "[data-test-id*='upsell' i]",
  ".adv-upsell",
  ".conversation-title",
  "[data-test-id*='conversation-title' i]",
  "side-navigation-content",
  "[data-sidenav-island-root]",
  "[data-test-id='side-nav']",
  "[data-test-id='side-nav-open-button']",
  "[data-testid='side-nav-open-button']",
  "[data-test-id='side-nav-close-button']",
  "[data-testid='side-nav-close-button']",
  "input-container",
  "[data-chat-composer-dock]",
  "user-query",
  "[data-test-id='user-query']",
  "[data-testid='user-query']",
  "model-response",
  "[data-test-id='model-response']",
  "[data-testid='model-response']",
  ".cdk-overlay-container",
  "[data-base-ui-portal]",
  "[data-floating-ui-portal]",
  "[role='dialog']",
  "[role='alertdialog']",
  "[role='menu']",
  "[role='listbox']",
  "a[href*='accounts.google.com']",
  "[class*='gb_']",
  "[data-test-id='conversation-actions-menu-icon-button']",
  "[data-testid='conversation-actions-menu-icon-button']",
  "spark-thinking-steps",
  "[data-test-id='spark-thinking-steps-header']",
  "[data-testid='spark-thinking-steps-header']",
  "modular-zero-state",
  "zero-state-block-picker",
  "[data-testid='chat-split-transcript-column']",
  "article[aria-label='Conversation']",
  "article:has([data-test-id='user-query'], [data-test-id='model-response'])",
].join(", ");

const EXCLUDED_ARIA_RE =
  /^(?:(?:open sidebar|close sidebar|main menu|google account|google apps|share|new chat|temporary chat|more options|conversation actions|create custom app|custom app|new custom|add custom)\b|打开侧边栏|開啟側邊欄|打開側邊欄|关闭侧边栏|關閉側邊欄|主菜单|主選單|Google\s*账号|Google\s*帳戶|Google\s*应用|Google\s*應用程式|分享|发起新对话|發起新對話|新对话|新對話|临时对话|臨時對話|暫時對話|更多选项|更多選項|建立自訂應用程式|建立自定义应用|创建自定义应用|新增自訂|添加自定义)/i;

const COMPUTER_CONTROL_SEL = [
  "[data-test-id*='computer' i]",
  "[data-testid*='computer' i]",
  "[data-test-id*='virtual-machine' i]",
  "[data-testid*='virtual-machine' i]",
  "[data-test-id*='sandbox-viewer' i]",
  "[data-testid*='sandbox-viewer' i]",
].join(", ");

const COMPUTER_LABEL_RE =
  /^(?:(?:computer|open computer|show computer|view computer|hide computer|sandbox|virtual machine)\b|电脑|電腦|计算机|計算機|打开电脑|開啟電腦|打開電腦|查看电脑|檢視電腦|查看電腦|隐藏电脑|隱藏電腦)/i;

const EXCLUDED_PROMO_TEXT_RE =
  /^(?:(?:upgrade|try gemini|get app|subscribe|google one|get gemini|custom|create custom app)\b|升级|升級|试用|試用|获取应用|取得應用程式|訂閱|自訂|自定义)/i;

const ICON_HOST_SEL = "mat-icon, gem-icon, .google-symbols, .lumi-symbols, .material-icons, span[aria-hidden='true']";

const COMPUTER_ICON_RE =
  /^(?:computer|desktop_windows|desktop_mac|laptop|laptop_mac|laptop_windows|laptop_chromebook)$/i;

const EXPLICIT_RIGHT_PANEL_SEL = [
  "[data-test-id*='side-panel' i]",
  "[data-testid*='side-panel' i]",
  "[data-test-id*='right-panel' i]",
  "[data-testid*='right-panel' i]",
  "[data-test-id*='right-sidebar' i]",
  "[data-testid*='right-sidebar' i]",
  "[data-test-id*='task-panel' i]",
  "[data-testid*='task-panel' i]",
  "[data-test-id*='workspace' i]",
  "[data-testid*='workspace' i]",
  "[data-test-id*='artifact' i]",
  "[data-testid*='artifact' i]",
  "[data-test-id*='studio' i]",
  "[data-testid*='studio' i]",
].join(", ");

/** Extract visible human-readable button label text, ignoring icon ligatures and SR-only spans. */
export function extractButtonVisibleText(btn: Element): string {
  const walk = (node: Node): string => {
    if (node.nodeType === 3 /* TEXT_NODE */) {
      return node.nodeValue ?? "";
    }
    if (node.nodeType !== 1 /* ELEMENT_NODE */) return "";
    const el = node as Element;
    try {
      if (el.matches?.(IGNORED_TEXT_HOST_SEL)) return "";
    } catch {
      /* ignore selector mismatch in minimal mocks */
    }
    let acc = "";
    const children = el.childNodes ?? [];
    for (let i = 0; i < children.length; i++) {
      acc += walk(children[i]);
    }
    return acc;
  };

  return walk(btn).replace(/\s+/g, " ").trim();
}

function extractRawText(node: Node): string {
  if (node.nodeType === 3 /* TEXT_NODE */) {
    return node.nodeValue ?? "";
  }
  if (node.nodeType !== 1 /* ELEMENT_NODE */) return "";
  let acc = "";
  const children = (node as Element).childNodes ?? [];
  for (let i = 0; i < children.length; i++) {
    acc += extractRawText(children[i]);
  }
  return acc;
}

function hasComputerIcon(btn: Element): boolean {
  let icons: Element[] = [];
  try {
    icons = [...(btn.querySelectorAll?.(ICON_HOST_SEL) ?? [])];
  } catch {
    return false;
  }
  for (const icon of icons) {
    for (const attr of ["fonticon", "data-mat-icon-name", "svgicon", "name"]) {
      const val = icon.getAttribute?.(attr)?.trim();
      if (val && COMPUTER_ICON_RE.test(val)) return true;
    }
    const ligature = extractRawText(icon).replace(/\s+/g, " ").trim();
    if (ligature && COMPUTER_ICON_RE.test(ligature)) return true;
  }
  return false;
}

export function isComputerEntryButton(btn: Element): boolean {
  try {
    if (btn.matches?.(COMPUTER_CONTROL_SEL) || btn.closest?.(COMPUTER_CONTROL_SEL)) return true;
  } catch {
    /* ignore minimal test DOMs */
  }
  if (hasComputerIcon(btn)) return true;
  const origAria = btn.getAttribute?.(RSB_ORIG_ARIA_ATTR)?.trim() ?? "";
  const curAria = btn.getAttribute?.("aria-label")?.trim() ?? "";
  if ((origAria && COMPUTER_LABEL_RE.test(origAria)) || (curAria && COMPUTER_LABEL_RE.test(curAria))) return true;
  const origTitle = btn.getAttribute?.(RSB_ORIG_TITLE_ATTR)?.trim() ?? "";
  const curTitle = btn.getAttribute?.("title")?.trim() ?? "";
  if ((origTitle && COMPUTER_LABEL_RE.test(origTitle)) || (curTitle && COMPUTER_LABEL_RE.test(curTitle))) return true;
  const text = extractButtonVisibleText(btn);
  if (text && COMPUTER_LABEL_RE.test(text)) return true;
  return false;
}

const GGPP_ANCESTOR_STOP_TAGS = new Set([
  "TOP-BAR-ACTIONS",
  "HEADER",
  "MAIN",
  "BODY",
  "HTML",
  "CHAT-APP",
  "CHAT-WINDOW",
  "DECLARED-ROUTE-ISLAND-PAGE",
  "BARD-SIDENAV-CONTENT",
  "BARD-SIDENAV-CONTAINER",
]);

function hasGgppIdentity(el: Element): boolean {
  const cls = typeof (el as HTMLElement).className === "string" ? (el as HTMLElement).className : "";
  if (/\bggpp-/i.test(cls)) return true;
  const id = el.getAttribute?.("id") ?? "";
  if (/^ggpp-/i.test(id)) return true;
  return false;
}

/**
 * True when `btn` belongs to a GG++ UI control (e.g. `.ggpp-star-btn`, a button inside
 * `.ggpp-stars-wrap`, or anything inside `#ggpp-layer`), without falsely matching
 * page-level GG++ state classes toggled on `<body>`, `<html>`, or layout containers
 * (such as `body.ggpp-ms-compact-menu`, `body.ggpp-ms-no-chevron`, `html.ggpp-immersive-open`,
 * or `.ggpp-wide`).
 */
function isOwnGgppControl(btn: Element): boolean {
  if (hasGgppIdentity(btn)) return true;
  try {
    if (btn.closest?.("#ggpp-layer")) return true;
  } catch {
    /* ignore minimal test DOMs */
  }
  for (let cur = btn.parentElement; cur; cur = cur.parentElement) {
    const tag = (cur.tagName ?? "").toUpperCase();
    if (GGPP_ANCESTOR_STOP_TAGS.has(tag)) break;
    if (hasGgppIdentity(cur)) return true;
  }
  return false;
}

export function isExcludedTopBarControl(btn: Element): boolean {
  if (isOwnGgppControl(btn)) return true;

  try {
    if (btn.matches?.(EXCLUDED_CONTROL_SEL) || btn.closest?.(EXCLUDED_CONTROL_SEL)) {
      return true;
    }
  } catch {
    /* ignore minimal test DOMs */
  }

  const cls = typeof (btn as HTMLElement).className === "string" ? (btn as HTMLElement).className : "";
  if (/\b(?:ggpp-|temp-chat|adv-upsell|gb_)\S*/i.test(cls)) return true;

  const origAria = btn.getAttribute?.(RSB_ORIG_ARIA_ATTR)?.trim() ?? "";
  const curAria = btn.getAttribute?.("aria-label")?.trim() ?? "";
  if ((origAria && EXCLUDED_ARIA_RE.test(origAria)) || (curAria && EXCLUDED_ARIA_RE.test(curAria))) {
    return true;
  }

  const text = extractButtonVisibleText(btn);
  if (text && EXCLUDED_PROMO_TEXT_RE.test(text)) {
    return true;
  }

  return false;
}

export function isRightSidebarEntryCandidate(btn: Element): boolean {
  if (isExcludedTopBarControl(btn)) return false;

  // Already transformed by us: keep tracking it so label updates stay synced.
  if (btn.getAttribute?.(RSB_ATTR) === "1") return true;

  let explicitMatch = false;
  try {
    explicitMatch =
      !!(btn.matches?.(EXPLICIT_RIGHT_PANEL_SEL) || btn.closest?.(EXPLICIT_RIGHT_PANEL_SEL)) ||
      isComputerEntryButton(btn);
  } catch {
    explicitMatch = isComputerEntryButton(btn);
  }

  const text = extractButtonVisibleText(btn);
  if (!text) return explicitMatch;

  // Exclude pure 1-char glyphs or raw Material icon ligature tokens if not wrapped in mat-icon.
  if (text.length < 2) return false;
  if (/^[a-z0-9]+(?:_[a-z0-9]+)+$/.test(text)) return false;

  return true;
}

const SCOPE_DISQUALIFIER_SEL = [
  "user-query",
  "[data-test-id='user-query']",
  "model-response",
  "[data-test-id='model-response']",
  "input-container",
  "[data-chat-composer-dock]",
  "side-navigation-content",
  "[data-sidenav-island-root]",
  "[data-test-id='side-nav']",
  "[data-testid='chat-split-layout']",
  "[data-testid='chat-split-transcript-column']",
  "modular-zero-state",
  "zero-state-block-picker",
  "article[aria-label='Conversation']",
  "article:has([data-test-id='user-query'], [data-test-id='model-response'])",
].join(", ");

function isSafeTopBarScope(el: Element | null | undefined, extraSel?: string): el is Element {
  if (!el) return false;
  try {
    if (el.matches?.("[data-header-mode], [data-testid='chat-container'], [data-test-id='chat-container']")) {
      return false;
    }
    if (el.querySelector?.(extraSel ? `${SCOPE_DISQUALIFIER_SEL}, ${extraSel}` : SCOPE_DISQUALIFIER_SEL)) {
      return false;
    }
  } catch {
    /* ignore minimal test DOMs */
  }
  return true;
}

const CONVERSATION_MENU_BTN_SEL =
  "conversation-actions-icon, [data-test-id='conversation-actions-menu-icon-button'], [data-testid='conversation-actions-menu-icon-button']";

const PLAN_PILL_HOST_SEL =
  "remy-plan-pill, [data-test-id*='plan-pill' i], [data-testid*='plan-pill' i]";

const GENERIC_HEADER_FALLBACK_SEL = "header, [role='banner']";

const ISLAND_HEADER_FALLBACK_SEL = `${GENERIC_HEADER_FALLBACK_SEL}, ${PLAN_PILL_HOST_SEL}`;

const NON_CONVERSATION_ROUTE_RE =
  /^\/(?:u\/\d+\/)?(?:customize|extensions|apps|gems|library|scheduled|usage|settings|activity|mystuff|videos|labs|images|daily-brief)(?:\/|$)/i;

function isNonConversationRoute(root: ParentNode): boolean {
  try {
    const doc = (root as Document).nodeType === 9 ? (root as Document) : (root as Element).ownerDocument;
    const pathname = doc?.defaultView?.location?.pathname ?? (typeof location !== "undefined" ? location.pathname : "");
    if (pathname && NON_CONVERSATION_ROUTE_RE.test(pathname)) return true;
    const host = (root as Element).nodeType === 1 ? (root as Element) : doc?.body ?? null;
    if (host?.matches?.(".customize-route") || host?.querySelector?.("chat-app.customize-route, .customize-route")) {
      return true;
    }
  } catch {
    /* ignore minimal test DOMs */
  }
  return false;
}

const ISLAND_PAGE_CONTAINER_SEL =
  "[data-chat-island-root], declared-route-island-page, [data-chat-container]";

const ACTIVE_CONVERSATION_SEL =
  "user-query, [data-test-id='user-query'], [data-testid='user-query'], model-response, [data-test-id='model-response'], [data-testid='model-response'], [data-testid='latest-turn-exchange'], [data-testid='user-prompt-content'], [data-model-response-turn-id]";

const KNOWN_RIGHT_PANEL_LABEL_RE =
  /^(?:getting started|open side panel|close side panel|side panel|computer|open computer|show computer|view computer|hide computer|sandbox|virtual machine|plan|files|tasks|progress|workspace|activity|artifacts|canvas|sources|电脑|電腦|计算机|計算機|打开电脑|開啟電腦|打開電腦|查看电脑|檢視電腦|查看電腦|隐藏电脑|隱藏電腦|开始使用|開始使用|快速入门|快速入門|打开侧边面板|開啟側邊面板|侧边面板|側邊面板|计划|計劃|文件|檔案|任务|任務|进度|進度|工作区|工作區|画布|畫布|来源|來源)$/i;

function matchesKnownRightPanelLabel(btn: Element): boolean {
  const text = extractButtonVisibleText(btn);
  if (text && KNOWN_RIGHT_PANEL_LABEL_RE.test(text)) return true;
  const origAria = btn.getAttribute?.(RSB_ORIG_ARIA_ATTR)?.trim() ?? "";
  const curAria = btn.getAttribute?.("aria-label")?.trim() ?? "";
  if ((origAria && KNOWN_RIGHT_PANEL_LABEL_RE.test(origAria)) || (curAria && KNOWN_RIGHT_PANEL_LABEL_RE.test(curAria))) {
    return true;
  }
  const origTitle = btn.getAttribute?.(RSB_ORIG_TITLE_ATTR)?.trim() ?? "";
  const curTitle = btn.getAttribute?.("title")?.trim() ?? "";
  if ((origTitle && KNOWN_RIGHT_PANEL_LABEL_RE.test(origTitle)) || (curTitle && KNOWN_RIGHT_PANEL_LABEL_RE.test(curTitle))) {
    return true;
  }
  return false;
}

/**
 * Check whether `btn` is visibly positioned in the top-right header strip.
 * Returns `null` when layout geometry is unavailable (e.g. headless unit-test mocks).
 */
function isInTopRightHeaderStrip(btn: Element): boolean | null {
  if (typeof btn.getBoundingClientRect !== "function" || typeof window === "undefined" || !(window.innerWidth > 0)) {
    return null;
  }
  const r = btn.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return false;
  return r.top >= 0 && r.top < 96 && r.height >= 20 && r.height <= 56 && r.left > window.innerWidth * 0.5;
}

function hasStrongRightPanelSignal(btn: Element): boolean {
  if (btn.getAttribute?.(RSB_ATTR) === "1") return true;
  if (isComputerEntryButton(btn)) return true;
  try {
    if (btn.matches?.(EXPLICIT_RIGHT_PANEL_SEL) || btn.closest?.(EXPLICIT_RIGHT_PANEL_SEL)) return true;
  } catch {
    /* ignore */
  }
  return matchesKnownRightPanelLabel(btn);
}

function isTopRightHeaderCandidate(btn: Element, hasConversation: boolean): boolean {
  if (isExcludedTopBarControl(btn)) return false;
  const strong = hasStrongRightPanelSignal(btn);
  if (!strong && !(hasConversation && isRightSidebarEntryCandidate(btn))) return false;
  const inStrip = isInTopRightHeaderStrip(btn);
  if (inStrip === false) return false;
  return strong || inStrip === true;
}

export function findRightSidebarEntryButtons(root: ParentNode = document): HTMLElement[] {
  const scopes = new Set<ParentNode>();
  try {
    const rootEl = root && (root as Element).nodeType === 1 ? (root as Element) : null;
    if (rootEl && rootEl.matches?.("top-bar-actions, [data-testid='chat-mobile-header']") && isSafeTopBarScope(rootEl)) {
      scopes.add(rootEl);
    }
    for (const tb of root.querySelectorAll?.("top-bar-actions, [data-testid='chat-mobile-header']") ?? []) {
      if (isSafeTopBarScope(tb)) scopes.add(tb);
    }
    for (const more of root.querySelectorAll?.(CONVERSATION_MENU_BTN_SEL) ?? []) {
      if (more.closest?.("user-query, [data-test-id='user-query'], [data-testid='user-query'], model-response, [data-test-id='model-response'], [data-testid='model-response'], side-navigation-content, [data-sidenav-island-root], [data-test-id='side-nav']")) continue;
      const p = more.parentElement;
      if (isSafeTopBarScope(p)) {
        scopes.add(p);
        const gp = p.parentElement;
        if (isSafeTopBarScope(gp, "bard-mode-switcher")) {
          scopes.add(gp);
        }
      }
    }
    // Neon Island UI fallback: explicit plan-pill hosts when conversation-actions-menu-icon-button is absent.
    for (const h of root.querySelectorAll?.(PLAN_PILL_HOST_SEL) ?? []) {
      if (h.closest?.("user-query, [data-test-id='user-query'], [data-testid='user-query'], model-response, [data-test-id='model-response'], [data-testid='model-response'], side-navigation-content, [data-sidenav-island-root], [data-test-id='side-nav'], [data-chat-composer-dock], input-container")) continue;
      if (isSafeTopBarScope(h, "bard-mode-switcher")) {
        scopes.add(h);
      }
    }
  } catch {
    /* ignore */
  }

  const out: HTMLElement[] = [];
  for (const scope of scopes) {
    let buttons: HTMLElement[] = [];
    try {
      buttons = [...(scope.querySelectorAll?.<HTMLElement>("button, [role='button']") ?? [])];
    } catch {
      continue;
    }
    for (const btn of buttons) {
      if (out.includes(btn)) continue;
      if (isRightSidebarEntryCandidate(btn)) out.push(btn);
    }
  }

  // Generic <header> / [role='banner'] and plain-div Island UI top-right pills (e.g. "Computer" / "Getting started"):
  // never scan generic page headers on non-conversation routes (e.g. /customize/connectors), and always gate
  // generic header / plain-div candidates through top-right header strip + right-panel signal checks.
  if (isNonConversationRoute(root)) return out;

  try {
    const hasConversation = !!root.querySelector?.(ACTIVE_CONVERSATION_SEL);
    const siblingScopes = new Set<Element>();
    const scanRoots: ParentNode[] = [root];
    for (const h of root.querySelectorAll?.<HTMLElement>(GENERIC_HEADER_FALLBACK_SEL) ?? []) {
      if (h.closest?.("user-query, [data-test-id='user-query'], [data-testid='user-query'], model-response, [data-test-id='model-response'], [data-testid='model-response'], side-navigation-content, [data-sidenav-island-root], [data-test-id='side-nav'], [data-chat-composer-dock], input-container")) continue;
      if (isSafeTopBarScope(h, "bard-mode-switcher") && !scanRoots.includes(h)) {
        scanRoots.push(h);
      }
    }
    for (const islandRoot of root.querySelectorAll?.<HTMLElement>(ISLAND_PAGE_CONTAINER_SEL) ?? []) {
      if (!scanRoots.includes(islandRoot)) scanRoots.push(islandRoot);
    }
    const seenButtons = new Set<HTMLElement>(out);
    for (const scanRoot of scanRoots) {
      for (const btn of scanRoot.querySelectorAll?.<HTMLElement>("button, [role='button']") ?? []) {
        if (seenButtons.has(btn)) continue;
        if (!isTopRightHeaderCandidate(btn, hasConversation)) continue;
        seenButtons.add(btn);
        out.push(btn);
        const parent = btn.parentElement;
        if (isSafeTopBarScope(parent, "bard-mode-switcher")) {
          siblingScopes.add(parent);
        }
      }
    }
    // Include sibling right-panel pills sharing the same safe top-right container (e.g. dynamic task/plan titles).
    for (const parent of siblingScopes) {
      for (const sib of parent.querySelectorAll?.<HTMLElement>("button, [role='button']") ?? []) {
        if (seenButtons.has(sib)) continue;
        if (isInTopRightHeaderStrip(sib) === false) continue;
        if (!isRightSidebarEntryCandidate(sib)) continue;
        seenButtons.add(sib);
        out.push(sib);
      }
    }
  } catch {
    /* ignore */
  }
  return out;
}

function createCompactTopBarIcon(doc: Document, kind: "sidebar" | "computer"): HTMLElement {
  const wrap = doc.createElement("span");
  wrap.className = RSB_ICON_CLASS;
  wrap.setAttribute("aria-hidden", "true");
  wrap.setAttribute(RSB_KIND_ATTR, kind);
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "20");
  svg.setAttribute("height", "20");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const paths = kind === "computer" ? COMPUTER_ICON_PATHS : RIGHT_SIDEBAR_ICON_PATHS;
  for (const d of paths) {
    const p = doc.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.append(p);
  }
  wrap.append(svg);
  return wrap;
}

export function compactifyRightSidebarButton(btn: HTMLElement): void {
  const doc = btn.ownerDocument ?? document;
  if (btn.getAttribute(RSB_ATTR) !== "1") {
    const origAria = btn.getAttribute("aria-label");
    const origTitle = btn.getAttribute("title");
    if (origAria !== null) btn.setAttribute(RSB_ORIG_ARIA_ATTR, origAria);
    if (origTitle !== null) btn.setAttribute(RSB_ORIG_TITLE_ATTR, origTitle);
    btn.setAttribute(RSB_ATTR, "1");
  }

  const text = extractButtonVisibleText(btn);
  const fallbackAria = btn.getAttribute(RSB_ORIG_ARIA_ATTR) || btn.getAttribute(RSB_ORIG_TITLE_ATTR) || "Right panel";
  const label = text || fallbackAria;

  if (btn.hasAttribute("title")) btn.removeAttribute("title");
  if (btn.getAttribute("data-ggpp-tooltip") !== label) btn.setAttribute("data-ggpp-tooltip", label);
  if (btn.getAttribute("data-ggpp-tooltip-pos") !== "below") btn.setAttribute("data-ggpp-tooltip-pos", "below");
  if (btn.getAttribute("aria-label") !== label) btn.setAttribute("aria-label", label);

  const kind: "sidebar" | "computer" = isComputerEntryButton(btn) ? "computer" : "sidebar";
  if (btn.getAttribute(RSB_KIND_ATTR) !== kind) btn.setAttribute(RSB_KIND_ATTR, kind);
  const existingIcon = btn.querySelector(`.${RSB_ICON_CLASS}`);
  if (!existingIcon || existingIcon.getAttribute(RSB_KIND_ATTR) !== kind) {
    existingIcon?.remove();
    btn.append(createCompactTopBarIcon(doc, kind));
  }

  const parent = btn.parentElement;
  if (parent && parent.tagName.includes("-") && parent.tagName.toLowerCase() !== "top-bar-actions") {
    parent.setAttribute(RSB_WRAP_ATTR, "1");
  }
}

export function restoreRightSidebarButton(btn: HTMLElement): void {
  btn.querySelectorAll(`.${RSB_ICON_CLASS}`).forEach((n) => n.remove());
  btn.removeAttribute(RSB_ATTR);
  btn.removeAttribute(RSB_KIND_ATTR);
  btn.removeAttribute("data-ggpp-tooltip");
  btn.removeAttribute("data-ggpp-tooltip-pos");

  const origAria = btn.getAttribute(RSB_ORIG_ARIA_ATTR);
  if (origAria !== null) {
    btn.setAttribute("aria-label", origAria);
    btn.removeAttribute(RSB_ORIG_ARIA_ATTR);
  } else {
    btn.removeAttribute("aria-label");
  }

  const origTitle = btn.getAttribute(RSB_ORIG_TITLE_ATTR);
  if (origTitle !== null) {
    btn.setAttribute("title", origTitle);
    btn.removeAttribute(RSB_ORIG_TITLE_ATTR);
  }

  const parent = btn.parentElement;
  if (parent?.getAttribute(RSB_WRAP_ATTR) === "1") {
    parent.removeAttribute(RSB_WRAP_ATTR);
  }
}

export function syncRightSidebarButtons(root: ParentNode = document): void {
  const eligible = findRightSidebarEntryButtons(root);
  const eligibleSet = new Set<HTMLElement>(eligible);
  try {
    for (const existing of root.querySelectorAll?.<HTMLElement>(`[${RSB_ATTR}="1"]`) ?? []) {
      if (!eligibleSet.has(existing)) {
        restoreRightSidebarButton(existing);
      }
    }
  } catch {
    /* ignore minimal test DOMs */
  }
  for (const btn of eligible) {
    compactifyRightSidebarButton(btn);
  }
}

export default definePlugin({
  id: "compactRightSidebar",
  name: "CompactRightSidebar",
  description:
    "Collapse the wide right-sidebar entry pill in the top bar (such as \"Getting started\") into a compact icon button.",
  tags: ["Appearance", "Declutter"],
  icon: I.sidebar,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-12-14",
  dependencies: ["gemini", "ui"],
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");

    ctx.css(`
      [${RSB_WRAP_ATTR}="1"] {
        display: inline-flex !important;
        align-items: center !important;
        min-width: 0 !important;
        width: auto !important;
      }
      button[${RSB_ATTR}="1"],
      [role="button"][${RSB_ATTR}="1"] {
        box-sizing: border-box !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        width: 40px !important;
        height: 40px !important;
        min-width: 40px !important;
        max-width: 40px !important;
        padding: 0 !important;
        border-radius: 50% !important;
        background: transparent !important;
        border: none !important;
        box-shadow: none !important;
        font-size: 0 !important;
        line-height: 0 !important;
        letter-spacing: 0 !important;
        color: var(--gem-sys-color--on-surface-variant, var(--ggpp-fg-2, #9aa0a6)) !important;
        overflow: hidden !important;
        flex: 0 0 40px !important;
      }
      :where(declared-route-island-page, [data-chat-island-root]) :is(button, [role="button"])[${RSB_ATTR}="1"] {
        width: 36px !important;
        height: 36px !important;
        min-width: 36px !important;
        max-width: 36px !important;
        flex: 0 0 36px !important;
        color: rgb(31, 31, 31) !important;
      }
      :where(body.dark-theme, html.dark-theme, :root[data-ggpp-theme="dark"], html[data-color-scheme="dark"], [data-root-style="dark"]) :where(declared-route-island-page, [data-chat-island-root]) :is(button, [role="button"])[${RSB_ATTR}="1"],
      :where(declared-route-island-page[data-root-style="dark"], [data-chat-island-root][data-root-style="dark"]) :is(button, [role="button"])[${RSB_ATTR}="1"] {
        color: rgb(227, 227, 227) !important;
      }
      :is(button, [role="button"])[${RSB_ATTR}="1"]:hover,
      :is(button, [role="button"])[${RSB_ATTR}="1"]:focus-visible {
        background: rgb(127 127 127 / 14%) !important;
      }
      :is(button, [role="button"])[${RSB_ATTR}="1"]:is([aria-expanded="true"], [aria-pressed="true"]) {
        color: var(--gem-sys-color--primary, var(--ggpp-accent)) !important;
        background: color-mix(in srgb, var(--gem-sys-color--primary, var(--ggpp-accent)) 14%, transparent) !important;
      }
      :is(button, [role="button"])[${RSB_ATTR}="1"] > :not(.${RSB_ICON_CLASS}):not(.mat-mdc-button-touch-target):not(.mdc-button__ripple):not(.mat-ripple) {
        display: none !important;
      }
      .${RSB_ICON_CLASS} {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        width: 20px !important;
        height: 20px !important;
        pointer-events: none !important;
        flex: none !important;
      }
      .${RSB_ICON_CLASS} svg {
        display: block;
        width: 20px;
        height: 20px;
      }
      @media (max-width: 560px) {
        button[${RSB_ATTR}="1"],
        [role="button"][${RSB_ATTR}="1"] {
          width: 32px !important;
          height: 32px !important;
          min-width: 32px !important;
          max-width: 32px !important;
          flex: 0 0 32px !important;
        }
      }
    `);

    const observedContainers = new Map<HTMLElement, MutationObserver>();
    const ATTR_FILTER = ["aria-label", "title", "data-test-id", "data-testid", "fonticon", "data-mat-icon-name", "svgicon", "name"];
    const HOT_MUTATION_SEL =
      "user-query, [data-test-id='user-query'], [data-testid='user-query'], model-response, [data-test-id='model-response'], [data-testid='model-response'], #ggpp-layer, [data-chat-composer-dock], input-container";

    let syncScheduled = false;
    const observeHost = (host: HTMLElement) => {
      if (observedContainers.has(host)) return;
      const mo = new MutationObserver(scheduleSync);
      mo.observe(host, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ATTR_FILTER,
      });
      observedContainers.set(host, mo);
    };

    const sync = () => {
      syncScheduled = false;
      for (const [host, mo] of Array.from(observedContainers)) {
        if (!host.isConnected) {
          mo.disconnect();
          observedContainers.delete(host);
        }
      }
      syncRightSidebarButtons(document);
      for (const btn of document.querySelectorAll<HTMLElement>(`[${RSB_ATTR}="1"]`)) {
        const parent = btn.parentElement;
        if (parent && isSafeTopBarScope(parent, "bard-mode-switcher")) {
          observeHost(parent);
        }
      }
    };

    const scheduleSync = () => {
      if (syncScheduled) return;
      syncScheduled = true;
      requestAnimationFrame(sync);
    };

    ctx.cleanup(
      gemini.watch(gemini.SEL.topBar, (topBar) => {
        observeHost(topBar);
        scheduleSync();
        return () => {
          observedContainers.get(topBar)?.disconnect();
          observedContainers.delete(topBar);
        };
      }),
    );
    ctx.cleanup(
      gemini.watch(gemini.SEL.conversationMenuButton, (more) => {
        const p = more.parentElement;
        if (!isSafeTopBarScope(p)) {
          scheduleSync();
          return;
        }
        const gp = p.parentElement;
        const host = isSafeTopBarScope(gp, "bard-mode-switcher") ? (gp as HTMLElement) : (p as HTMLElement);
        observeHost(host);
        scheduleSync();
        return () => {
          observedContainers.get(host)?.disconnect();
          observedContainers.delete(host);
        };
      }),
    );
    ctx.cleanup(
      gemini.watch(ISLAND_HEADER_FALLBACK_SEL, (host) => {
        if (!isSafeTopBarScope(host, "bard-mode-switcher")) return;
        observeHost(host);
        scheduleSync();
        return () => {
          observedContainers.get(host)?.disconnect();
          observedContainers.delete(host);
        };
      }),
    );
    ctx.cleanup(
      gemini.watch(ISLAND_PAGE_CONTAINER_SEL, () => {
        scheduleSync();
      }),
    );

    // Lightweight body observer to catch plain-div Island UI top-right pills (e.g. "Computer" / "Getting started")
    // mounted or re-rendered outside <header> / <top-bar-actions> during navigation or streaming.
    if (typeof MutationObserver !== "undefined" && document.body) {
      const bodyMo = new MutationObserver((records) => {
        let lastTarget: Node | null = null;
        let lastSkip = false;
        for (let i = 0; i < records.length; i++) {
          const rec = records[i];
          if (rec.type !== "childList" || (!rec.addedNodes.length && !rec.removedNodes.length)) continue;
          if (rec.target !== lastTarget) {
            lastTarget = rec.target;
            const target = rec.target instanceof Element ? rec.target : null;
            lastSkip = isStreamingOrEditorNode(rec.target) || Boolean(target?.closest(HOT_MUTATION_SEL));
          }
          if (lastSkip) continue;
          scheduleSync();
          return;
        }
      });
      bodyMo.observe(document.body, { childList: true, subtree: true });
      ctx.cleanup(() => bodyMo.disconnect());
    }

    ctx.on("gemini:route", () => {
      scheduleSync();
      ctx.setTimeout(sync, 350);
      ctx.setTimeout(sync, 900);
    });
    ctx.on("gemini:response-start", scheduleSync);
    ctx.on("gemini:response-end", scheduleSync);

    sync();

    ctx.cleanup(() => {
      for (const mo of observedContainers.values()) mo.disconnect();
      observedContainers.clear();
      document.querySelectorAll<HTMLElement>(`[${RSB_ATTR}="1"]`).forEach(restoreRightSidebarButton);
      document.querySelectorAll<HTMLElement>(`[${RSB_WRAP_ATTR}="1"]`).forEach((el) => el.removeAttribute(RSB_WRAP_ATTR));
    });
  },
});
