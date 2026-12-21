/**
 * DOM detection and structural helpers for Gemini's `@` mention popup.
 * Designed to work across Gemini's Angular CDK overlays and inline composer popups,
 * while remaining unit-testable with lightweight DOM stubs.
 */

import { isFixedFooterLabel, isSearchHintFooterLabel, normalizeMentionKey } from "./store";

export const MENTION_POPUP_SEL = [
  "#at-mentions-v2-panel [role='menu']",
  "#at-mentions-v2-panel [role='listbox']",
  "infinite-scroller#at-mentions-v2-panel",
  ".at-mentions-v2-panel",
  ".at-mentions-menu-redesign-panel",
  "at-mentions-menu",
  "at-mention-menu",
  "mention-menu",
  "[data-test-id*='mention' i]:not([data-at-mention-chip])",
  "[data-testid*='mention' i]:not([data-at-mention-chip])",
  ".cdk-overlay-pane [role='listbox']",
  ".cdk-overlay-pane [role='menu']",
  ".cdk-overlay-pane .mat-mdc-menu-panel",
  ".cdk-overlay-pane .mat-mdc-autocomplete-panel",
  ".cdk-overlay-popover [role='listbox']",
  ".cdk-overlay-popover [role='menu']",
  ".cdk-overlay-popover .mat-mdc-menu-panel",
  ".cdk-overlay-popover .mat-mdc-autocomplete-panel",
  "input-container [role='listbox']",
  "input-container [role='menu']",
  "[data-chat-composer-dock] [role='listbox']",
  "[data-chat-composer-dock] [role='menu']",
  "[data-base-ui-portal] [role='listbox']",
  "[data-base-ui-portal] [role='menu']",
  "[data-floating-ui-portal] [role='listbox']",
  "[data-floating-ui-portal] [role='menu']",
  "[role='menu'][aria-label='提及']",
  "[role='menu'][aria-label='Mentions' i]",
  "[role='listbox']",
  "[role='menu']",
].join(", ");

export const MENTION_ITEM_SEL = [
  "[role='option']",
  "[role='menuitem']",
  "mat-option",
  "mat-list-item",
  "gem-menu-item",
  "button.mat-mdc-menu-item",
  "button[id^='at-mentions-v2-item-']",
  ".at-mentions-v2-item",
  "button.at-mention-item",
  ".at-mention-item",
  ".mention-item",
].join(", ");

const SECTION_HEADING_RE =
  /^(?:connectors?|extensions?|skills?|styles?|gems?|apps?|tools?|files?|people|pinned|连接器|連接器|扩展|擴充功能|擴展|技能|样式|樣式|工具|应用|應用|應用程式|文件|檔案|已釘選|釘選|聯絡人|人物)$/i;

const MENTION_SIGNAL_RE =
  /\b(?:connectors?|view all connectors?|view all styles?|type to search(?: for more)?|reusable instructions)\b|连接器|連接器|查看所有连接器|查看所有連接器|檢視所有連接器|查看所有样式|查看所有樣式|檢視所有樣式|输入(?:文字|内容)?(?:即可|以)?搜索更多|键入(?:文字|内容)?(?:即可|以)?搜索更多|輸入(?:文字|內容)?(?:即可|以)?搜尋更多|鍵入(?:文字|內容)?(?:即可|以)?搜尋更多/i;

const NON_MENTION_CHILD_SEL = [
  ".ggpp-native-item",
  ".ggpp-native-flyout",
  "[role='menuitemradio']",
  "[data-test-id^='bard-mode-option-']",
  "[data-testid^='bard-mode-option-']",
  "[data-test-id='overflow-menu-item']",
  "[data-test-id='delete-button']",
  "[data-test-id='pin-button']",
  "[data-test-id='rename-button']",
  "[data-test-id='share-button']",
  "[data-test-id='toggle-shared-links-button']",
].join(", ");

const NON_MENTION_MENU_SIGNALS = [
  /\busage limits?\b|使用限[额額]/i,
  /\bmanage subscription\b|管理[订訂][阅閱]/i,
  /\bpersonal intelligence\b|[个個]人智能/i,
  /\bkeyboard shortcuts?\b|[键鍵][盘盤]快捷[键鍵]/i,
  /\byour public links?\b|公[开開][链鏈]接/i,
  /\bsend feedback\b|[发發]送反[馈饋]/i,
  /\bgemini history\b|活动记录|[历歷]史[记記][录錄]/i,
  /\bdata\s*&\s*privacy\b|[数數]据[与與和][隐隱]私/i,
  /\bpreferences\b|偏好[设設]置/i,
  /\bdeveloper mode\b|[开開][发發]者模式/i,
  /\btask settings?\b|任[务務][设設]置/i,
  /\bmedia watermark\b|媒体水印/i,
  /\bcart and orders?\b|[购購]物[车車][与與和][订訂][单單]/i,
  /\bdeep research\b|深度研究/i,
  /\bcreate image\b|生成图片|製作圖片/i,
  /\bcanvas\b/i,
];

const SINGLE_HIT_NON_MENTION_SIGNALS = [
  /\bupload files?\b|上传文件|上傳檔案/i,
  /\badd from drive\b|从\s*(?:google\s*)?(?:云端硬盘|drive)\s*添加|從\s*(?:google\s*)?(?:雲端硬碟|drive)\s*新增/i,
  /\bimport code\b|导入代码|匯入程式碼/i,
  /\bexport to docs\b|导出到\s*google\s*文档|匯出至\s*google\s*文件/i,
  /\bdraft in gmail\b|在\s*gmail\s*中起草|在\s*gmail\s*中撰寫草稿/i,
  /\bmodify response\b|修改回答|修改回覆/i,
  /\bdouble-check response\b|核查回答|再次檢查回覆/i,
  /\breport legal issue\b|举报法律问题|檢舉法律問題|回報法律問題/i,
];

const PLACEHOLDER_ICON_GLYPH_RE = /^(?:crop_square|check_box_outline_blank|square|stop|rectangle)$/i;

/**
 * Return true when `el` is Gemini's `@` mention popup (not a Settings menu, model picker, sidebar menu, or GG++ menu).
 */
export function isMentionPopup(
  el: {
    tagName?: string;
    className?: unknown;
    id?: string;
    textContent?: string | null;
    getAttribute?: (name: string) => string | null;
    closest?: (sel: string) => unknown;
    querySelector?: (sel: string) => unknown;
    querySelectorAll?: (sel: string) => Iterable<unknown>;
  } | null | undefined,
  editorHasAt: boolean,
): boolean {
  if (!el) return false;
  if (
    el.closest?.(
      "#ggpp-layer, [data-ggpp-own], .ggpp-menu, .ggpp-modal, .ggpp-native-flyout, .ggpp-bm-pinned-group, .ggpp-bm-revealed-group, .ggpp-bm-hidden-bar, .desktop-settings-menu, bard-mode-switcher, .model-picker-container, .bard-mode-list-container, bard-mode-list, .simplified-input-menu, toolbox-drawer, .toolbox-drawer-menu, uploader-file-preview, file-uploader-menu",
    )
  ) {
    return false;
  }
  const tag = (el.tagName ?? "").toLowerCase();
  const cls = typeof el.className === "string" ? el.className.toLowerCase() : "";
  if (/\bdesktop-settings-menu\b|\bggpp-native-flyout\b|\bsimplified-input-menu\b|\btoolbox-drawer-menu\b|\bbard-mode-list-container\b/.test(cls)) return false;
  if (el.getAttribute?.("data-ggpp-thinking-submenu") === "1") return false;
  if (el.querySelector?.(NON_MENTION_CHILD_SEL)) return false;

  const ariaLabel = el.getAttribute?.("aria-label")?.trim() ?? "";
  const id = (el.id ?? "").toLowerCase();
  const isExplicitMentionHost =
    tag.includes("mention") ||
    cls.includes("mention") ||
    id.includes("mention") ||
    /^(?:mentions?|提及)$/i.test(ariaLabel) ||
    Boolean(el.closest?.("#at-mentions-v2-panel, [id^='at-mentions-']")) ||
    Boolean(el.querySelector?.("[id^='at-mentions-v2-']"));
  const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
  if (text && !isExplicitMentionHost) {
    for (const re of SINGLE_HIT_NON_MENTION_SIGNALS) {
      if (re.test(text)) return false;
    }
    let nonMentionHits = 0;
    for (const re of NON_MENTION_MENU_SIGNALS) {
      if (re.test(text)) {
        nonMentionHits++;
        if (nonMentionHits >= 2) return false;
      }
    }
  }

  if (isExplicitMentionHost) return true;

  if (!text) return false;
  if (MENTION_SIGNAL_RE.test(text)) return true;

  if (editorHasAt) {
    const items = el.querySelectorAll ? Array.from(el.querySelectorAll(MENTION_ITEM_SEL)) : [];
    if (items.length >= 1) return true;
  }
  return false;
}

const ICON_FONT_CLASS_RE = /\b(?:google-symbols|lumi-symbols|material-symbols|material-icons|mat-icon|gem-icon)\b/i;

/**
 * True when `el` is an icon element or compact fixed-size icon wrapper (e.g. Island UI's
 * `<div aria-hidden="true" style="--x-width: 20px; --x-height: 20px;">`) whose text content
 * (if any) is an icon ligature rather than a human-readable label.
 */
function isIconLikeElement(el: Element): boolean {
  const tag = (el.tagName ?? "").toLowerCase();
  if (tag === "mat-icon" || tag === "gem-icon" || tag === "svg" || tag === "img") return true;
  const cls = typeof (el as HTMLElement).className === "string" ? (el as HTMLElement).className : "";
  if (ICON_FONT_CLASS_RE.test(cls)) return true;
  const styleAttr = el.getAttribute?.("style") ?? "";
  if (/font-variation-settings/i.test(styleAttr)) return true;
  if (
    /--x-width\s*:\s*(?:1[0-9]|2[0-8])px/i.test(styleAttr) &&
    /--x-height\s*:\s*(?:1[0-9]|2[0-8])px/i.test(styleAttr)
  ) {
    return true;
  }
  return false;
}

/**
 * Extract the primary title label of a mention row, ignoring description subtitles and GG++ controls.
 * Supports Island UI rows where visual text containers have `aria-hidden="true"` because the outer
 * `<button id="at-mentions-v2-item-*">` carries the combined `aria-label="Title, Description"`.
 */
export function extractItemLabel(row: Element): string {
  // Prefer explicit title/name element if present.
  const titleEl = row.querySelector?.(
    "[class*='title' i]:not([class*='subtitle' i]):not([class*='ggpp-']), [class*='name' i]:not([class*='ggpp-']), [data-test-id*='title' i], [data-test-id*='name' i], .mdc-list-item__primary-text",
  );
  const titleText = titleEl?.textContent?.replace(/\s+/g, " ").trim();
  if (titleText) return titleText;

  // Fallback: collect non-GG++, non-icon text chunks (including inside aria-hidden="true" visual containers)
  // and take the first meaningful line/segment.
  const chunks: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      const t = (node.textContent ?? "").replace(/\s+/g, " ").trim();
      if (t) chunks.push(t);
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const cls = typeof (el as HTMLElement).className === "string" ? (el as HTMLElement).className : "";
    const tag = (el.tagName ?? "").toLowerCase();
    if (cls.includes("ggpp-") || tag === "style" || tag === "script" || isIconLikeElement(el)) {
      return;
    }
    for (const child of Array.from(el.childNodes ?? [])) walk(child);
  };
  walk(row);
  if (chunks[0]) return chunks[0];

  // Final fallback: parse title before ", " from aria-label (e.g. "Gemini Notebook, 筆記本是...").
  const ariaLabel = row.getAttribute?.("aria-label")?.replace(/\s+/g, " ").trim() ?? "";
  if (ariaLabel) {
    const firstPart = ariaLabel.split(/,\s+|，|\n/)[0]?.trim() ?? "";
    if (firstPart) return firstPart;
  }
  return "";
}

const SEARCH_ICON_LIGATURE_RE = /^(?:search|manage_search|travel_explore)$/i;

/**
 * Extract the non-icon search-hint footer text from a native non-menuitem hint container
 * (such as Neon Island's `<div aria-hidden="true"><div><span>search</span></div><span>Type to search for more</span></div>`),
 * returning the matched hint text when `isSearchHintFooterLabel` holds, or `null` otherwise.
 */
export function extractSearchHintLabel(el: Element | null | undefined): string | null {
  if (!el) return null;
  const cls = typeof (el as HTMLElement).className === "string" ? (el as HTMLElement).className : "";
  if (
    cls.includes("ggpp-bm-hidden-bar") ||
    cls.includes("ggpp-bm-revealed-group") ||
    cls.includes("ggpp-bm-pinned-group") ||
    cls.includes("ggpp-bm-loading-hint") ||
    cls.includes("ggpp-bm-actions")
  ) {
    return null;
  }
  if (el.matches?.(MENTION_ITEM_SEL) || el.querySelector?.(MENTION_ITEM_SEL)) return null;

  const chunks: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      const t = (node.textContent ?? "").replace(/\s+/g, " ").trim();
      if (t && !SEARCH_ICON_LIGATURE_RE.test(t)) chunks.push(t);
      return;
    }
    if (node.nodeType !== 1) return;
    const childEl = node as Element;
    const cCls = typeof (childEl as HTMLElement).className === "string" ? (childEl as HTMLElement).className : "";
    const tag = (childEl.tagName ?? "").toLowerCase();
    if (
      tag === "style" ||
      tag === "script" ||
      (node !== el && (cCls.includes("ggpp-") || isIconLikeElement(childEl)))
    ) {
      return;
    }
    if ((childEl as HTMLElement).childElementCount === 0) {
      const leaf = (childEl.textContent ?? "").replace(/\s+/g, " ").trim();
      if (SEARCH_ICON_LIGATURE_RE.test(leaf)) return;
    }
    for (const c of Array.from(childEl.childNodes ?? [])) walk(c);
  };
  walk(el);
  const joined = chunks.join(" ").replace(/\s+/g, " ").trim();
  if (joined && isSearchHintFooterLabel(joined)) return joined;
  for (const chunk of chunks) {
    if (isSearchHintFooterLabel(chunk)) return chunk;
  }
  return null;
}

/**
 * Find native non-menuitem search-hint footer elements (e.g. Neon Island's `searchHint` sibling
 * below `<div role="menu">` inside `#at-mentions-v2-panel`'s ScrollArea viewport).
 */
export function findNativeSearchHintElements(
  popup: HTMLElement,
  panelHost?: HTMLElement | null,
): HTMLElement[] {
  const found: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();
  const inspectChildren = (container: HTMLElement) => {
    for (const child of Array.from(container.children ?? [])) {
      const html = child as HTMLElement;
      if (seen.has(html) || html === popup || html.contains?.(popup)) continue;
      if (extractSearchHintLabel(html) !== null) {
        seen.add(html);
        found.push(html);
      }
    }
  };

  inspectChildren(popup);
  if (panelHost && panelHost !== popup) {
    let cur: HTMLElement | null = popup.parentElement;
    while (cur) {
      inspectChildren(cur);
      if (cur === panelHost) break;
      cur = cur.parentElement;
    }
  }
  return found;
}

/**
 * Extract the native section heading label while ignoring any GG++-injected
 * caret or count badge (e.g. `<span class="ggpp-bm-sec-count">8</span>`), so
 * repeated scans never turn `"Styles"` into `"Styles 8"` and unfold the section.
 * Allows reading inside `aria-hidden="true"` wrappers (such as Island UI's
 * `<div aria-hidden="true"><span id="at-mentions-v2-group-title-0">連接器</span></div>`).
 */
export function extractSectionHeaderText(el: Element): string {
  const cached = (el as HTMLElement).dataset?.ggppBmSectionLabel;
  if (cached) return cached;
  const childNodes = Array.from(el.childNodes ?? []);
  if (childNodes.length) {
    const parts: string[] = [];
    const walk = (node: Node) => {
      if (node.nodeType === 3) {
        const t = (node.textContent ?? "").replace(/\s+/g, " ").trim();
        if (t) parts.push(t);
        return;
      }
      if (node.nodeType !== 1) return;
      const nEl = node as Element;
      const cls = typeof (nEl as HTMLElement).className === "string" ? (nEl as HTMLElement).className : "";
      const tag = (nEl.tagName ?? "").toLowerCase();
      if (cls.includes("ggpp-") || tag === "style" || tag === "script" || isIconLikeElement(nEl)) {
        return;
      }
      for (const c of Array.from(nEl.childNodes ?? [])) walk(c);
    };
    for (const c of childNodes) walk(c);
    return parts.join(" ").replace(/\s+/g, " ").trim();
  }
  return (el.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** True when a sibling element inside a mention popup looks like a section header (e.g. "Connectors", "Styles"). */
export function isSectionHeaderElement(el: Element): boolean {
  if (el.matches?.(MENTION_ITEM_SEL)) return false;
  if (el.querySelector?.(MENTION_ITEM_SEL)) return false;
  const cls = typeof (el as HTMLElement).className === "string" ? (el as HTMLElement).className.toLowerCase() : "";
  const id = (el.id ?? "").toLowerCase();
  const text = extractSectionHeaderText(el);
  if (!text || text.length > 48) return false;
  if (SECTION_HEADING_RE.test(text)) return true;
  if (/(?:header|heading|section-title|group-title|category|subheader)/.test(cls)) return true;
  if (id.includes("group-title") || Boolean(el.querySelector?.("[id^='at-mentions-v2-group-title-']"))) return true;
  return false;
}

export interface MentionRowInfo {
  el: HTMLElement;
  key: string;
  label: string;
  sectionKey: string;
  sectionLabel: string;
  fixedFooter: boolean;
}

export interface MentionSectionGroup {
  sectionKey: string;
  sectionLabel: string;
  headerEl: HTMLElement | null;
  parent: HTMLElement;
  items: MentionRowInfo[];
}

export function isStylesSection(sectionKey: string): boolean {
  return /^(?:styles?|样式|樣式)$/i.test(sectionKey.trim());
}

export function isConnectorsSection(sectionKey: string): boolean {
  return /^(?:connectors?|extensions?|apps?|tools?|连接器|連接器|扩展|擴充功能|擴展|应用|應用|應用程式|工具)$/i.test(sectionKey.trim());
}

const UNCONNECTED_SECTION_RE =
  /^(?:available(?:\s+(?:connectors?|apps?|extensions?|tools?))?|more\s+(?:connectors?|apps?|extensions?|tools?)|discover(?:\s+(?:connectors?|apps?|more))?|explore|browse|directory|unconnected|not\s+connected|disconnected|uninstalled|not\s+installed|disabled|未[连連]接|未安[装裝]|未[开開][启啟]|未[启啟]用|已停用|已[关關][闭閉]|更多[连連]接器|可[连連]接|探索|[发發][现現])$/i;

const UNCONNECTED_ACTION_TEXT_RE =
  /^(?:connect|not\s+connected|disconnected|install|not\s+installed|enable|turn\s+on|disabled|off|[连連]接|未[连連]接|安[装裝]|未安[装裝]|[开開][启啟]|未[开開][启啟]|[启啟]用|未[启啟]用|已停用|已[关關][闭閉])$/i;

const UNCONNECTED_ARIA_SEGMENT_RE =
  /(?:^|[,，·|—\-–]\s*)(?:connect|not\s+connected|disconnected|install|not\s+installed|enable|turn\s+on|disabled|未[连連]接|未安[装裝]|未[开開][启啟]|未[启啟]用|已停用|已[关關][闭閉]|去[连連]接|前往[连連]接|点击[连連]接|點擊[连連]接)(?:\s*$|\s*[,，·|—\-–])/i;

const UNCONNECTED_STATUS_ATTR_RE =
  /^(?:disconnected|unconnected|not_connected|not-connected|uninstalled|not_installed|not-installed|disabled|off)$/i;

const UNCONNECTED_CHILD_SEL = [
  "[data-connected='false']",
  "[data-installed='false']",
  "[data-enabled='false']",
  "[data-test-id*='connect-button' i]",
  "[data-testid*='connect-button' i]",
  "[data-test-id*='unconnected' i]",
  "[data-testid*='unconnected' i]",
  "[data-test-id*='not-connected' i]",
  "[data-testid*='not-connected' i]",
  "[data-test-id*='disconnected' i]",
  "[data-testid*='disconnected' i]",
  "[data-test-id*='uninstalled' i]",
  "[data-testid*='uninstalled' i]",
  "[data-test-id*='install-badge' i]",
  "[data-testid*='install-badge' i]",
  "[class*='unconnected' i]",
  "[class*='not-connected' i]",
  "[class*='disconnected' i]",
  "[class*='uninstalled' i]",
  "[class*='connect-badge' i]",
  "[class*='connect-pill' i]",
  "[class*='connect-cta' i]",
].join(", ");

const UNCONNECTED_ICON_GLYPH_RE = /^(?:link_off|cloud_off|power_off|extension_off|plug_off)$/i;

/** True when a mention popup section header explicitly lists uninstalled/unconnected/discoverable items. */
export function isUnconnectedSectionHeader(sectionLabel: string | null | undefined): boolean {
  const clean = String(sectionLabel ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return false;
  return UNCONNECTED_SECTION_RE.test(clean);
}

/**
 * True when a mention popup row represents an uninstalled, unconnected, or disabled connector
 * (e.g. marketplace directory items showing "Connect" / "Not connected" / "Install" / "未连接" / "未开启"
 * or `data-connected="false"` / `aria-disabled="true"`).
 */
export function isUnconnectedMentionRow(row: Element | null | undefined): boolean {
  if (!row) return false;
  const html = row as HTMLElement & { disabled?: boolean };
  if (html.disabled === true || row.getAttribute?.("aria-disabled") === "true") return true;
  if (
    row.getAttribute?.("data-connected") === "false" ||
    row.getAttribute?.("data-installed") === "false" ||
    row.getAttribute?.("data-enabled") === "false"
  ) {
    return true;
  }
  for (const attr of ["data-status", "data-state", "data-connection-state", "data-connector-state"]) {
    const v = row.getAttribute?.(attr)?.trim();
    if (v && UNCONNECTED_STATUS_ATTR_RE.test(v)) return true;
  }

  try {
    const marker = row.querySelector?.(UNCONNECTED_CHILD_SEL);
    if (marker && !marker.closest?.(".ggpp-bm-actions")) return true;
  } catch {
    /* minimal test DOM */
  }

  const label = extractItemLabel(row);
  const labelLower = label.toLowerCase();

  const ariaLabel = (row.getAttribute?.("aria-label") ?? "").replace(/\s+/g, " ").trim();
  if (ariaLabel && UNCONNECTED_ARIA_SEGMENT_RE.test(ariaLabel)) {
    const parts = ariaLabel.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2 && parts.slice(1).some((p) => UNCONNECTED_ACTION_TEXT_RE.test(p) || UNCONNECTED_ARIA_SEGMENT_RE.test(p))) {
      return true;
    }
  }

  try {
    const candidates = row.querySelectorAll?.("button, span, div, mat-icon, gem-icon, [role='button'], [role='status']") ?? [];
    for (const el of Array.from(candidates)) {
      if (el.closest?.(".ggpp-bm-actions, .ggpp-bm-icon")) continue;
      if ((el as HTMLElement).childElementCount > 1) continue;
      const glyph = (
        el.getAttribute?.("data-mat-icon-name") ||
        el.getAttribute?.("fonticon") ||
        ""
      ).trim();
      if (glyph && UNCONNECTED_ICON_GLYPH_RE.test(glyph)) return true;
      const txt = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!txt || txt.length > 24) continue;
      if (txt.toLowerCase() === labelLower) continue;
      if (UNCONNECTED_ICON_GLYPH_RE.test(txt)) return true;
      if (UNCONNECTED_ACTION_TEXT_RE.test(txt)) return true;
    }
  } catch {
    /* minimal test DOM */
  }

  return false;
}

/** True when a DOM element is a native visual divider/separator inside a mention popup (never a GG++ element). */
export function isMentionDividerElement(el: Element): boolean {
  const cls = typeof (el as HTMLElement).className === "string" ? (el as HTMLElement).className.toLowerCase() : "";
  if (cls.includes("ggpp-")) return false;
  if (el.matches?.(MENTION_ITEM_SEL) || el.querySelector?.(MENTION_ITEM_SEL)) return false;
  if (isSectionHeaderElement(el)) return false;
  const tag = (el.tagName ?? "").toLowerCase();
  if (tag === "mat-divider" || tag === "hr") return true;
  if (el.getAttribute?.("role") === "separator") return true;
  const txt = (el.textContent ?? "").trim();
  if (txt) return false;
  if (/(?:divider|separator)/.test(cls)) return true;
  // Wrapper whose only element children are divider elements (e.g. <div class="..."><mat-divider/></div>).
  const kids = Array.from(el.children ?? []);
  if (kids.length > 0 && kids.every((k) => isMentionDividerElement(k))) return true;
  // Visual 1-4px horizontal rule element with no media/interactive children.
  if (
    kids.length === 0 &&
    typeof getComputedStyle === "function" &&
    typeof (el as HTMLElement).getBoundingClientRect === "function"
  ) {
    const rect = (el as HTMLElement).getBoundingClientRect();
    if (rect.height > 0 && rect.height <= 4 && rect.width >= 40) {
      const cs = getComputedStyle(el);
      const hasBorder =
        (parseFloat(cs.borderTopWidth) || 0) > 0 || (parseFloat(cs.borderBottomWidth) || 0) > 0;
      const bg = (cs.backgroundColor ?? "").trim().toLowerCase();
      const hasBg = !!bg && bg !== "transparent" && bg !== "rgba(0, 0, 0, 0)";
      if (hasBorder || hasBg) return true;
    }
  }
  return false;
}

export type DividerCleanupEntry =
  | { kind: "divider" }
  | { kind: "content"; visible: boolean }
  | { kind: "footer" };

/**
 * Return indices of dividers that are orphaned (leading, trailing before empty space/GG++ footer,
 * or immediately consecutive to another visible divider).
 */
export function findOrphanedDividerIndices(entries: readonly DividerCleanupEntry[]): Set<number> {
  const orphaned = new Set<number>();
  let seenVisibleContent = false;
  let lastVisibleKind: "none" | "content" | "divider" = "none";

  // Forward pass: hide leading dividers and consecutive duplicate dividers.
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.kind === "footer") continue;
    if (e.kind === "content") {
      if (e.visible) {
        seenVisibleContent = true;
        lastVisibleKind = "content";
      }
      continue;
    }
    if (!seenVisibleContent || lastVisibleKind === "divider") {
      orphaned.add(i);
    } else {
      lastVisibleKind = "divider";
    }
  }

  // Backward pass: hide trailing dividers with no visible content after them (e.g. above GG++ footer).
  let hasVisibleContentAfter = false;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.kind === "footer") continue;
    if (e.kind === "content") {
      if (e.visible) hasVisibleContentAfter = true;
      continue;
    }
    if (!hasVisibleContentAfter) {
      orphaned.add(i);
    }
  }

  return orphaned;
}

/**
 * Pick the default highlighted mention item when the `@` popup opens:
 * prefers the first visible non-footer row in a Connectors section,
 * falling back to the first visible non-footer row in any non-collapsed section.
 */
export function pickDefaultMentionRow(
  sections: readonly { sectionKey: string; items: readonly MentionRowInfo[] }[],
  hiddenSet: ReadonlySet<string>,
  collapsedSectionKeys: ReadonlySet<string>,
): MentionRowInfo | null {
  for (const sec of sections) {
    if (!isConnectorsSection(sec.sectionKey) || collapsedSectionKeys.has(sec.sectionKey)) continue;
    for (const row of sec.items) {
      if (
        !row.fixedFooter &&
        !hiddenSet.has(row.key) &&
        !row.el?.classList?.contains?.("ggpp-bm-unconnected") &&
        row.el?.dataset?.ggppBmUnconnected !== "1"
      ) {
        return row;
      }
    }
  }
  for (const sec of sections) {
    if (collapsedSectionKeys.has(sec.sectionKey)) continue;
    for (const row of sec.items) {
      if (
        !row.fixedFooter &&
        !hiddenSet.has(row.key) &&
        !row.el?.classList?.contains?.("ggpp-bm-unconnected") &&
        row.el?.dataset?.ggppBmUnconnected !== "1"
      ) {
        return row;
      }
    }
  }
  return null;
}

/**
 * Group mention option rows into reorderable contiguous sibling groups by their section header
 * (e.g. "Connectors", "Styles", or top-level ungrouped items).
 */
export function collectPopupSections(popup: HTMLElement): MentionSectionGroup[] {
  const allRows = Array.from(popup.querySelectorAll<HTMLElement>(MENTION_ITEM_SEL)).filter(
    (el) => !el.closest(".ggpp-bm-pinned-group, .ggpp-bm-actions") && !el.classList.contains("ggpp-bm-proxy-row"),
  );
  if (!allRows.length) return [];

  // Keep only top-most matching rows (avoid nested button inside [role="option"]).
  const rowSet = new Set(allRows);
  const topRows = allRows.filter((el) => {
    let p = el.parentElement;
    while (p && p !== popup) {
      if (rowSet.has(p)) return false;
      p = p.parentElement;
    }
    return true;
  });

  // Group by parentElement, and within each parent split on section headers.
  const byParent = new Map<HTMLElement, HTMLElement[]>();
  for (const row of topRows) {
    const parent = row.parentElement;
    if (!parent) continue;
    let list = byParent.get(parent);
    if (!list) {
      list = [];
      byParent.set(parent, list);
    }
    list.push(row);
  }

  const groups: MentionSectionGroup[] = [];
  for (const [parent, rows] of byParent) {
    const parentRowSet = new Set(rows);
    // Look for a section header immediately preceding `parent` if `parent` itself is a section container.
    let currentLabel = "";
    let currentHeaderEl: HTMLElement | null = null;
    let prev = parent.previousElementSibling;
    while (prev) {
      if (isSectionHeaderElement(prev)) {
        currentLabel = extractSectionHeaderText(prev);
        currentHeaderEl = prev as HTMLElement;
        break;
      }
      prev = prev.previousElementSibling;
    }
    if (!currentLabel) {
      const groupEl =
        parent.getAttribute?.("aria-labelledby")
          ? parent
          : (parent.closest?.("[role='group'][aria-labelledby]") as HTMLElement | null);
      const labelledBy = groupEl?.getAttribute?.("aria-labelledby")?.trim();
      if (labelledBy && /^[A-Za-z0-9_:-]+$/.test(labelledBy)) {
        const labelEl = popup.querySelector<HTMLElement>(`[id="${labelledBy}"]`);
        if (labelEl && isSectionHeaderElement(labelEl)) {
          currentLabel = extractSectionHeaderText(labelEl);
          currentHeaderEl = labelEl;
        }
      }
    }

    let currentItems: MentionRowInfo[] = [];
    const flush = () => {
      if (!currentItems.length) return;
      const sectionLabel = currentLabel || "General";
      const sectionKey = normalizeMentionKey(sectionLabel) || "general";
      groups.push({ sectionKey, sectionLabel, headerEl: currentHeaderEl, parent, items: currentItems });
      currentItems = [];
    };

    for (const child of Array.from(parent.children)) {
      if (child.classList?.contains("ggpp-bm-pinned-group")) continue;
      if (isSectionHeaderElement(child)) {
        flush();
        currentLabel = extractSectionHeaderText(child);
        currentHeaderEl = child as HTMLElement;
        continue;
      }
      if (parentRowSet.has(child as HTMLElement)) {
        const el = child as HTMLElement;
        const label = extractItemLabel(el);
        const key = normalizeMentionKey(label);
        if (!key) continue;
        const sectionLabel = currentLabel || "General";
        const sectionKey = normalizeMentionKey(sectionLabel) || "general";
        currentItems.push({
          el,
          key,
          label,
          sectionKey,
          sectionLabel,
          fixedFooter: isFixedFooterLabel(label),
        });
      }
    }
    flush();
  }

  return groups;
}

/**
 * Inspect whether an `<svg>` is just an empty square/rounded-rect placeholder outline
 * (like Gemini's missing-icon connector box).
 */
export function isPlaceholderSvg(svg: Element): boolean {
  const shapes = Array.from(
    svg.querySelectorAll?.("path, rect, circle, ellipse, polygon, polyline, line") ?? [],
  );
  if (shapes.length === 0) return true;
  if (shapes.length === 1) {
    const tag = shapes[0].tagName.toLowerCase();
    const fill = (shapes[0].getAttribute?.("fill") ?? "").trim().toLowerCase();
    if (tag === "rect" && (fill === "none" || fill === "transparent" || fill === "")) return true;
  }
  return false;
}

const LEAF_ICON_TAGS = new Set(["img", "svg", "mat-icon", "gem-icon", "canvas"]);

/**
 * True when an icon slot is a void/replaced/SVG/icon leaf element (e.g. `<img>`, `<svg>`, `<mat-icon>`).
 * Inserting an HTML `<span>` inside such elements either does nothing (`<img>`) or fails to render (`<svg>`),
 * so replacements must hide the native element and insert a sibling icon before it.
 */
export function isLeafIconSlot(slot: Element | null | undefined): boolean {
  if (!slot?.tagName) return false;
  return LEAF_ICON_TAGS.has(slot.tagName.toLowerCase());
}

/**
 * Find the leading icon slot inside a mention row, if one exists.
 */
export function findItemIconSlot(row: Element): HTMLElement | null {
  const explicit = row.querySelector<HTMLElement>(
    ":scope > [class*='icon' i]:not(.ggpp-bm-icon):not([data-ggpp-own]), :scope > [class*='avatar' i]:not(.ggpp-bm-icon):not([data-ggpp-own]), :scope > [class*='logo' i]:not(.ggpp-bm-icon):not([data-ggpp-own]), :scope > [class*='thumb' i]:not(.ggpp-bm-icon):not([data-ggpp-own]), :scope > [class*='leading' i]:not(.ggpp-bm-icon):not([data-ggpp-own]), :scope > mat-icon:not(.ggpp-bm-icon):not([data-ggpp-own]), :scope > gem-icon:not(.ggpp-bm-icon):not([data-ggpp-own]), :scope > img:not(.ggpp-bm-icon):not([data-ggpp-own])",
  );
  if (explicit) return explicit;

  const deep = row.querySelector<HTMLElement>(
    "[class*='icon' i]:not(.ggpp-bm-icon):not([data-ggpp-own]):not(button), [class*='avatar' i]:not(.ggpp-bm-icon):not([data-ggpp-own]), [class*='logo' i]:not(.ggpp-bm-icon):not([data-ggpp-own]), mat-icon:not(.ggpp-bm-icon):not([data-ggpp-own]), gem-icon:not(.ggpp-bm-icon):not([data-ggpp-own]), img:not(.ggpp-bm-icon):not([data-ggpp-own])",
  );
  if (deep && !deep.closest?.(".ggpp-bm-actions")) return deep;

  // Fallback: first compact visual wrapper before text (e.g. an empty bordered <div>/<span>).
  const firstChild = row.firstElementChild as HTMLElement | null;
  if (firstChild && !firstChild.classList?.contains("ggpp-bm-actions")) {
    const text = (firstChild.textContent ?? "").trim();
    if (!text) return firstChild;
  }
  return null;
}

/**
 * True when an icon slot has no real native icon (empty box, broken/blank `<img>`, or square placeholder icon).
 * Ignores any `.ggpp-bm-icon` node injected by BetterMentions so repeated scans never oscillate.
 */
export function isMissingIconSlot(slot: Element | null | undefined): boolean {
  if (!slot) return true;

  const isOwn = (el: Element) =>
    !!(el.classList?.contains("ggpp-bm-icon") || el.closest?.(".ggpp-bm-icon"));

  const firstNative = <T extends Element>(sel: string): T | null => {
    const all = slot.querySelectorAll ? Array.from(slot.querySelectorAll<T>(sel)) : [];
    for (const el of all) {
      if (!isOwn(el)) return el;
    }
    const single = slot.querySelector?.<T>(sel) ?? null;
    return single && !isOwn(single) ? single : null;
  };

  // Check for real loaded <img>
  const img = slot.tagName?.toLowerCase() === "img" ? (slot as HTMLImageElement) : firstNative<HTMLImageElement>("img");
  if (img) {
    const src = (img.getAttribute?.("src") ?? "").trim();
    if (!src) return true;
    // In browsers, broken images have complete === true && naturalWidth === 0.
    if (typeof img.complete === "boolean" && img.complete && typeof img.naturalWidth === "number" && img.naturalWidth === 0) {
      return true;
    }
    return false;
  }

  // Check for <mat-icon> / <gem-icon> / Material Symbol ligature spans
  const LIGATURE_ICON_SEL =
    "mat-icon, gem-icon, .lumi-symbols, .google-symbols, .material-icons, .material-symbols-outlined, .material-symbols-rounded, span[aria-hidden='true'], [style*='font-variation-settings']";
  const iconEl =
    slot.tagName?.toLowerCase() === "mat-icon" ||
    slot.tagName?.toLowerCase() === "gem-icon" ||
    slot.getAttribute?.("aria-hidden") === "true"
      ? slot
      : firstNative(LIGATURE_ICON_SEL);
  if (iconEl) {
    const glyph = (
      iconEl.getAttribute?.("fonticon") ??
      iconEl.getAttribute?.("data-mat-icon-name") ??
      iconEl.textContent ??
      ""
    ).trim();
    const innerSvg = iconEl.querySelector?.("svg");
    if (innerSvg && !isOwn(innerSvg)) return isPlaceholderSvg(innerSvg);
    if (!glyph || PLACEHOLDER_ICON_GLYPH_RE.test(glyph)) return true;
    return false;
  }

  // Check for inline <svg>
  const svg = slot.tagName?.toLowerCase() === "svg" ? slot : firstNative("svg");
  if (svg) return isPlaceholderSvg(svg);

  // Check for CSS background-image url(...)
  const styleAttr = slot.getAttribute?.("style") ?? "";
  if (/background(?:-image)?\s*:\s*[^;]*url\(/i.test(styleAttr)) return false;

  // Check non-GG++ text content (ignoring our injected .ggpp-bm-icon text/emoji/monogram).
  let nativeText = "";
  const children = Array.from(slot.childNodes ?? []);
  if (children.length) {
    for (const n of children) {
      if (n.nodeType === 3) nativeText += n.textContent ?? "";
      else if (n.nodeType === 1 && !isOwn(n as Element)) nativeText += n.textContent ?? "";
    }
  } else {
    nativeText = slot.textContent ?? "";
  }
  return nativeText.trim().length === 0;
}

export type MenuNavKey = "ArrowDown" | "ArrowUp" | "Home" | "End";

/** Compute the next index in a list of visible menu rows, wrapping on ArrowDown/ArrowUp. */
export function stepVisibleMenuIndex(currentIndex: number, count: number, key: MenuNavKey): number {
  if (count <= 0) return -1;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown") {
    return currentIndex < 0 || currentIndex >= count ? 0 : (currentIndex + 1) % count;
  }
  return currentIndex < 0 || currentIndex >= count ? count - 1 : (currentIndex - 1 + count) % count;
}

/** Collect visible, selectable @-mention rows in visual top-to-bottom order, skipping hidden/collapsed/moved rows. */
export function collectVisibleMentionNavRows(popup: ParentNode): HTMLElement[] {
  let candidates: HTMLElement[] = [];
  try {
    candidates = Array.from(
      popup.querySelectorAll<HTMLElement>(
        ".ggpp-bm-pinned-group > .ggpp-bm-proxy-row, .ggpp-bm-row, [data-ggpp-bm-row='1']",
      ),
    );
  } catch {
    return [];
  }
  const visible: HTMLElement[] = [];
  for (const el of candidates) {
    if (el.hidden) continue;
    if (
      el.dataset?.ggppBmHidden === "1" ||
      el.dataset?.ggppBmUnconnected === "1" ||
      el.dataset?.ggppBmSearchHint === "1" ||
      el.getAttribute?.("data-ggpp-bm-hidden") === "1" ||
      el.getAttribute?.("data-ggpp-bm-unconnected") === "1" ||
      el.getAttribute?.("data-ggpp-bm-search-hint") === "1"
    ) {
      continue;
    }
    const cl = el.classList;
    if (
      cl &&
      (cl.contains("ggpp-bm-hidden") ||
        cl.contains("ggpp-bm-unconnected") ||
        cl.contains("ggpp-bm-moved-to-top") ||
        cl.contains("ggpp-bm-section-collapsed") ||
        cl.contains("ggpp-bm-section-hidden") ||
        cl.contains("ggpp-bm-empty-wrap") ||
        cl.contains("ggpp-bm-search-hint"))
    ) {
      continue;
    }
    if (el.getAttribute?.("aria-disabled") === "true" || (el as HTMLButtonElement).disabled === true) {
      continue;
    }
    if (
      typeof el.closest === "function" &&
      el.closest(".ggpp-bm-revealed-group, .ggpp-bm-hidden-bar, .ggpp-bm-section-hidden, .ggpp-bm-empty-wrap")
    ) {
      continue;
    }
    if (el.style?.display === "none") continue;
    if (typeof getComputedStyle === "function") {
      try {
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden") continue;
      } catch {
        /* stub */
      }
      if (typeof el.getBoundingClientRect === "function") {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
      }
    }
    visible.push(el);
  }
  return visible;
}
