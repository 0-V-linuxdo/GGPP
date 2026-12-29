/**
 * Pure matching, divider cleanup, and moved-action rules for Gemini's
 * model-response overflow (`...`) menu.
 * Kept DOM-light so every rule is unit-tested directly under Bun.
 */

export interface ResponseMenuItemDef {
  /** Stable rule identifier. */
  id: string;
  /** Setting key on the plugin schema. */
  settingKey: string;
  /** Human-readable English label for the GG++ settings toggle. */
  label: string;
  /** Default enabled state for hiding this item. */
  defaultHidden: boolean;
  /** Matches the item's normalized visible label across EN / ZH-Hans / ZH-Hant variants. */
  labelPattern: RegExp;
  /** Optional `data-test-id` pattern on the row or its descendant. */
  testIdPattern?: RegExp;
  /** Optional Material `fonticon` / `data-mat-icon-name` names. */
  fontIcons?: readonly string[];
  /** True for non-action footer text (e.g. "Used Carbon (High) model"). */
  isFooter?: boolean;
}

export const RESPONSE_MENU_ITEMS: readonly ResponseMenuItemDef[] = [
  {
    id: "branch",
    settingKey: "hideBranch",
    label: "Hide Create new branch",
    defaultHidden: false,
    labelPattern: /^(?:create (?:a )?new branch(?: (?:chat|conversation))?|branch(?: (?:chat|conversation))?|建立新的?分支[对對][话話]|[创創]建新的?分支[对對][话話]|分支[对對][话話])$/i,
    testIdPattern: /(?:^|[-_])branch[-_]?(?:button|chat|conversation|item)(?:[-_]|$)/i,
    fontIcons: ["fork_right", "call_split", "alt_route"],
  },
  {
    id: "listen",
    settingKey: "hideListen",
    label: "Hide Listen",
    defaultHidden: false,
    labelPattern: /^(?:listen|read aloud|朗[读讀]|收[听聽]|[语語]音朗[读讀])$/i,
    testIdPattern: /(?:^|[-_])(?:tts|listen|read[-_]?aloud)(?:[-_]|$)/i,
    fontIcons: ["volume_up", "brand_awareness", "text_to_speech"],
  },
  {
    id: "exportToDocs",
    settingKey: "hideExportToDocs",
    label: "Hide Export to Docs",
    defaultHidden: false,
    labelPattern: /^(?:export to (?:google )?docs?|[导導]出到\s*(?:google\s*)?文[档檔]|[汇匯]出至\s*(?:google\s*)?(?:文件|文[档檔]))$/i,
    testIdPattern: /(?:export[-_]?to[-_]?docs|docs[-_]?export|response[-_]?export[-_]?docs)/i,
    fontIcons: ["docs", "docs_add_on"],
  },
  {
    id: "exportHistory",
    settingKey: "hideExportHistory",
    label: "Hide Export conversation history",
    defaultHidden: false,
    labelPattern: /^(?:export (?:conversation|chat) history|[导導]出[对對][话話][历歷]史|[汇匯]出[对對][话話][纪紀历歷][录錄史]|[导導汇匯]出聊天[记記纪紀][录錄])$/i,
    testIdPattern: /(?:export[-_]?(?:conversation|chat)[-_]?history|export[-_]?history)/i,
  },
  {
    id: "draftInGmail",
    settingKey: "hideDraftInGmail",
    label: "Hide Draft in Gmail",
    defaultHidden: false,
    labelPattern: /^(?:draft in gmail|在\s*gmail\s*中(?:起草|[创創]建草稿|建立草稿|[撰寫]写草稿))$/i,
    testIdPattern: /(?:draft[-_]?in[-_]?gmail|gmail[-_]?draft|response[-_]?export[-_]?gmail)/i,
    fontIcons: ["mail", "mail_outline", "gmail", "drafts"],
  },
  {
    id: "reportLegal",
    settingKey: "hideReportLegal",
    label: "Hide Report legal issue",
    defaultHidden: true,
    labelPattern: /^(?:report (?:a )?legal issue|[报報]告法律[问問][题題]|回[报報]法律[问問][题題]|[举舉][报報]法律[问問][题題])$/i,
    testIdPattern: /(?:report[-_]?legal|legal[-_]?issue|report[-_]?issue)/i,
    fontIcons: ["flag", "outlined_flag"],
  },
  {
    id: "modifyResponse",
    settingKey: "hideModifyResponse",
    label: "Hide Modify response",
    defaultHidden: false,
    labelPattern: /^(?:modify response|修改回答|修改回[复覆])$/i,
    testIdPattern: /modify[-_]?response/i,
    fontIcons: ["tune"],
  },
  {
    id: "doubleCheck",
    settingKey: "hideDoubleCheck",
    label: "Hide Double-check response",
    defaultHidden: false,
    labelPattern: /^(?:double[- ]?check response|核查回答|[复複]查回答|再次[确確][认認]回答)$/i,
    testIdPattern: /(?:double[-_]?check|fact[-_]?check)/i,
  },
  {
    id: "exportOther",
    settingKey: "hideExportOther",
    label: "Hide Export to Sheets / Colab / Replit",
    defaultHidden: false,
    labelPattern: /^(?:export to (?:google )?(?:sheets|colab|replit)|[导導]出到\s*(?:google\s*)?(?:表格|colab|replit)|[汇匯]出至\s*(?:google\s*)?(?:[试試]算表|表格|colab|replit))$/i,
    testIdPattern: /export[-_]?to[-_]?(?:sheets|colab|replit)/i,
  },
  {
    id: "share",
    settingKey: "hideShare",
    label: "Hide Share",
    defaultHidden: false,
    labelPattern: /^(?:share(?:\s*&\s*export)?|分享(?:和[导導]出|[与與][汇匯]出)?|共用(?:和[汇匯]出|[与與][汇匯]出)?)$/i,
    testIdPattern: /(?:^share$|share[-_]?and[-_]?export|share[-_]?response)/i,
    fontIcons: ["share", "share_1", "share_2", "ios_share"],
  },
  {
    id: "responseDetails",
    settingKey: "hideResponseDetails",
    label: "Hide Show response details",
    defaultHidden: false,
    labelPattern: /^(?:(?:show|view) response details|(?:查看|[检檢][视視])回[复覆][详詳](?:情|[细細][资資]料))$/i,
    testIdPattern: /(?:response[-_]?details|view[-_]?details|show[-_]?details|response[-_]?thinking[-_]?steps)/i,
    fontIcons: ["route"],
  },
  {
    id: "modelFooter",
    settingKey: "hideModelFooter",
    label: "Hide model footer (Used ... model)",
    defaultHidden: false,
    labelPattern: /^(?:used\s+.+?\s+model|(?:已)?使用了?\s*.+?\s*模型)$/i,
    testIdPattern: /(?:model[-_]?footer|used[-_]?model|response[-_]?model)/i,
    isFooter: true,
  },
];

export const RESPONSE_PANEL_SEL =
  "[role='menu'], .mat-mdc-menu-panel, gem-menu, .popover-menu, [data-base-ui-portal] [role='listbox'], [data-floating-ui-portal] [role='listbox']";

export const RESPONSE_ROW_SEL =
  "[role='menuitem'], [role='menuitemcheckbox'], [role='menuitemradio'], button.mat-mdc-menu-item, a.mat-mdc-menu-item, gem-menu-item, button";

export const MODEL_FOOTER_RE = /^(?:used\s+.+?\s+model|(?:已)?使用了?\s*.+?\s*模型)$/i;

export const LIKE_BUTTON_SEL = [
  "thumb-up-button",
  "gem-icon-button.thumb-up-button",
  ".thumb-up-button",
  "[data-test-id*='thumb-up' i]",
  "[data-testid='response-thumbs-up-button']",
  "[data-test-id*='good-response' i]",
  "button[aria-label*='Good response' i]",
  "button[aria-label*='喜欢']:not([aria-label*='不喜欢'])",
  "button[aria-label*='喜歡']:not([aria-label*='不喜歡'])",
  "button[aria-label='赞']",
  "button[aria-label='点赞']",
  "button[aria-label='讚']",
  "button[aria-label='點讚']",
  "button[aria-label='答得好']",
  "button[aria-label='好回答']",
].join(", ");

export const STAR_BUTTON_SEL = "button.ggpp-star-btn, .ggpp-star-btn";

export const MORE_TRIGGER_SEL = [
  "[data-test-id='more-menu-button']",
  "[data-test-id*='more-menu' i]",
  "[data-testid='response-more-button']",
  "[data-testid*='more-button' i]",
  "button[aria-haspopup='menu']",
  "button[aria-label*='More' i]",
  "button[aria-label*='更多']",
].join(", ");

const LIKE_ICON_NAMES = new Set(["thumb_up", "thumb_up_off_alt", "thumb_up_alt"]);
const LIKE_LABEL_RE = /(?:good response|like response|点[赞讚]|喜[欢歡]|好回答|^赞$|^讚$)/i;
const MORE_ICON_NAMES = new Set(["more_vert", "more_horiz"]);
const MORE_LABEL_RE = /(?:^more$|more options|more actions|show more|更多)/i;

const EXCLUDED_ANCESTOR_SEL = [
  "#ggpp-layer",
  ".ggpp-native-flyout",
  ".ggpp-modal",
  ".ggpp-menu",
  "#at-mentions-v2-panel",
  ".at-mentions-v2-panel",
  ".at-mentions-menu-redesign-panel",
  "at-mentions-menu",
  "at-mention-menu",
  "mention-menu",
  ".simplified-input-menu",
  "toolbox-drawer",
  ".toolbox-drawer-menu",
  "bard-mode-switcher",
  ".model-picker-container",
  ".desktop-settings-menu",
].join(", ");

const SETTINGS_REJECT_SIGNALS = [
  /usage limits?|使用限[额額]|用量限制/i,
  /manage subscription|管理[订訂][阅閱]/i,
  /personal intelligence|[个個]人智能|個人化智慧服務/i,
  /keyboard shortcuts?|[键鍵][盘盤]快捷[键鍵]/i,
  /data\s*&\s*privacy|[数數]据[与與和][隐隱]私|資料與隱私權/i,
  /gemini history|活动记录|[历歷]史[记記][录錄]|gemini\s*記錄/i,
  /(?:your )?public links|shared links|(?:你的)?公[开開][连連][接結]|(?:共享|共用)[链鏈連][接結]/i,
  /messaging channels|[讯訊]息管道|消息渠道/i,
];

const CONVERSATION_MENU_REJECT_SIGNALS = [
  /\b(?:pin|unpin)\b|置[顶頂]|取消置[顶頂]|[钉釘][选選]|取消[钉釘][选選]/i,
  /\brename\b|重命名|重新命名/i,
  /\bdelete\b|[删刪]除/i,
  /\bmark as unread\b|[标標](?:[记記]|[示誌])?[为為]未[读讀]/i,
  /\bdownload pdf\b|下[载載]\s*pdf/i,
];

const POSITIVE_RESPONSE_TEXT_SIGNALS = [
  /create (?:a )?new branch(?: (?:chat|conversation))?|建立新的?分支[对對][话話]|[创創]建新的?分支[对對][话話]/i,
  /\blisten\b|朗[读讀]|收[听聽]|[语語]音朗[读讀]/i,
  /export to (?:google )?docs?|[导導]出到\s*(?:google\s*)?文[档檔]|[汇匯]出至\s*(?:google\s*)?(?:文件|文[档檔])/i,
  /export (?:conversation|chat) history|[导導]出[对對][话話][历歷]史|[汇匯]出[对對][话話][纪紀历歷][录錄史]|[导導汇匯]出聊天[记記纪紀][录錄]/i,
  /draft in gmail|在\s*gmail\s*中(?:起草|[创創]建草稿|建立草稿|[撰寫]写草稿)/i,
  /report (?:a )?legal issue|[报報]告法律[问問][题題]|回[报報]法律[问問][题題]|[举舉][报報]法律[问問][题題]/i,
  /modify response|修改回答|修改回[复覆]/i,
  /double[- ]?check response|核查回答|[复複]查回答|再次[确確][认認]回答/i,
  /export to (?:google )?(?:sheets|colab|replit)|[导導]出到\s*(?:google\s*)?(?:表格|colab|replit)|[汇匯]出至\s*(?:google\s*)?(?:[试試]算表|表格|colab|replit)/i,
  /\bused\s+\S.+?\s+model\b|(?:已)?使用了?\s*\S.+?\s*模型/i,
];

const POSITIVE_RESPONSE_SELECTOR = [
  "[data-test-id*='export' i]",
  "[data-testid*='export' i]",
  "[data-test-id*='report' i]",
  "[data-testid*='report' i]",
  "[data-test-id*='tts' i]",
  "[data-testid*='tts' i]",
  "[data-test-id*='listen' i]",
  "[data-testid*='listen' i]",
  "[data-test-id*='draft-in-gmail' i]",
  "[data-testid*='draft-in-gmail' i]",
  "[data-test-id*='modify-response' i]",
  "[data-testid*='modify-response' i]",
  "[data-test-id*='double-check' i]",
  "[data-testid*='double-check' i]",
  "[data-test-id='branch-button']",
  "[data-testid='branch-button']",
  "[data-test-id='response-thinking-steps-item']",
  "[data-testid='response-thinking-steps-item']",
  ".response-menu",
].join(", ");

const MODEL_PICKER_SELECTOR = "[data-test-id^='bard-mode-option-'], [data-testid^='bard-mode-option-']";

const CONVERSATION_ACTION_SELECTOR = [
  "[data-test-id='pin-button']",
  "[data-test-id='rename-button']",
  "[data-test-id='delete-button']",
  "[data-test-id*='conversation-actions' i]",
  "[data-testid='pin-button']",
  "[data-testid='rename-button']",
  "[data-testid='delete-button']",
  "[data-testid*='conversation-actions' i]",
].join(", ");

export interface ElementLike {
  tagName?: string;
  className?: unknown;
  textContent?: string | null;
  classList?: { contains: (c: string) => boolean };
  getAttribute?: (name: string) => string | null;
  closest?: (sel: string) => unknown;
  matches?: (sel: string) => boolean;
  querySelector?: (sel: string) => ElementLike | null;
  querySelectorAll?: (sel: string) => Iterable<ElementLike> | ArrayLike<ElementLike>;
  children?: Iterable<ElementLike> | ArrayLike<ElementLike>;
  hidden?: boolean;
  style?: { display?: string };
  click?: () => void;
}

/** Normalize whitespace and strip stray shortcut glyphs from a menu item label. */
export function normalizeResponseMenuLabel(raw: string): string {
  return raw
    .replace(/(?:⌘|⌃|⌥|⇧|Ctrl\+|Alt\+|Shift\+)+\S*/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Extract `data-test-id` from an element or its first tagged descendant. */
export function extractTestId(el: ElementLike): string {
  const direct = el.getAttribute?.("data-test-id") || el.getAttribute?.("data-testid");
  if (direct) return direct;
  const nested = el.querySelector?.("[data-test-id], [data-testid]");
  return nested?.getAttribute?.("data-test-id") || nested?.getAttribute?.("data-testid") || "";
}

/** Extract Material icon name (`fonticon` or `data-mat-icon-name`) from an element or descendant. */
export function extractFontIcon(el: ElementLike): string {
  const direct = el.getAttribute?.("fonticon") || el.getAttribute?.("data-mat-icon-name");
  if (direct) return direct.trim().toLowerCase();
  const iconEl = el.querySelector?.("[fonticon], [data-mat-icon-name]");
  const val = iconEl?.getAttribute?.("fonticon") || iconEl?.getAttribute?.("data-mat-icon-name");
  if (val) return val.trim().toLowerCase();
  const ligatureEl = el.querySelector?.(
    ".lumi-symbols, .google-symbols, .material-icons, .material-symbols-outlined, .material-symbols-rounded, span[aria-hidden='true'], [style*='font-variation-settings']",
  );
  const lig = (ligatureEl?.textContent ?? "").trim().toLowerCase();
  return /^[a-z][a-z0-9_]{1,40}$/.test(lig) ? lig : "";
}

/** Never allow hiding GG++'s own injected items or moved proxy items. */
export function isProtectedGgppElement(el: ElementLike, label: string): boolean {
  if (el.classList?.contains("ggpp-native-item") || el.classList?.contains("ggpp-rmc-moved-item")) return true;
  if (el.closest?.(".ggpp-native-item, .ggpp-rmc-moved-item, #ggpp-layer")) return true;
  return /^gg\+\+$/i.test(label.trim());
}

/**
 * Strictly identifies Gemini's model-response `...` overflow menu and rejects
 * Settings popup, `@` mention popup, model picker, sidebar conversation menu,
 * Tools drawer, and GG++ own modals/flyouts.
 */
export function isResponseOverflowMenu(panel: ElementLike | null | undefined): boolean {
  if (!panel) return false;
  if (panel.closest?.(EXCLUDED_ANCESTOR_SEL)) return false;

  const tag = (panel.tagName ?? "").toLowerCase();
  if (tag.includes("mention") || tag.includes("toolbox") || tag.includes("mode-switcher")) return false;

  const cls = typeof panel.className === "string" ? panel.className : "";
  if (/\b(?:desktop-settings-menu|ggpp-native-flyout|ggpp-modal|ggpp-menu|simplified-input-menu|toolbox-drawer-menu|model-picker-container)\b/i.test(cls)) {
    return false;
  }

  // Strictly reject model picker & sidebar conversation menu by DOM markers.
  if (panel.querySelector?.(MODEL_PICKER_SELECTOR)) return false;
  if (panel.querySelector?.(CONVERSATION_ACTION_SELECTOR)) return false;

  const text = (panel.textContent ?? "").replace(/\s+/g, " ").trim();
  if (!text) return false;

  // Reject Settings popup by signal count (>= 1 strong Settings signal).
  for (const re of SETTINGS_REJECT_SIGNALS) {
    if (re.test(text)) return false;
  }

  // Reject sidebar conversation menu when it contains 2+ conversation-specific actions
  // (e.g. Pin + Rename + Delete, or Rename + Delete, or Pin + Mark as unread).
  let convHits = 0;
  for (const re of CONVERSATION_MENU_REJECT_SIGNALS) {
    if (re.test(text)) {
      convHits++;
      if (convHits >= 2) return false;
    }
  }

  // Must look like a menu with interactive items or explicit response-menu markers.
  const hasMenuClass = /\bresponse-menu\b/i.test(cls);
  const hasPositiveSelector = Boolean(panel.querySelector?.(POSITIVE_RESPONSE_SELECTOR));
  const hasActionNode = Boolean(panel.querySelector?.(RESPONSE_ROW_SEL));

  if (hasMenuClass && (hasActionNode || hasPositiveSelector)) return true;
  if (hasPositiveSelector) return true;

  if (!hasActionNode) return false;

  for (const re of POSITIVE_RESPONSE_TEXT_SIGNALS) {
    if (re.test(text)) return true;
  }
  return false;
}

/** Match a menu item (or footer) against the built-in `RESPONSE_MENU_ITEMS` catalog. */
export function matchBuiltInResponseItem(
  label: string,
  meta?: { testId?: string; fontIcon?: string; includeFooter?: boolean },
): ResponseMenuItemDef | null {
  const clean = normalizeResponseMenuLabel(label);
  const testId = (meta?.testId ?? "").trim();
  const fontIcon = (meta?.fontIcon ?? "").trim().toLowerCase();
  const includeFooter = meta?.includeFooter ?? true;

  if (clean) {
    for (const def of RESPONSE_MENU_ITEMS) {
      if (def.isFooter && !includeFooter) continue;
      if (def.labelPattern.test(clean)) return def;
    }
  }
  if (testId) {
    for (const def of RESPONSE_MENU_ITEMS) {
      if (def.isFooter && !includeFooter) continue;
      if (def.testIdPattern?.test(testId)) return def;
    }
  }
  if (fontIcon) {
    for (const def of RESPONSE_MENU_ITEMS) {
      if (def.isFooter && !includeFooter) continue;
      if (def.fontIcons?.includes(fontIcon)) return def;
    }
  }
  return null;
}

/**
 * Matches a menu item label against comma/newline-separated custom hidden patterns
 * (case-insensitive exact or substring match).
 */
export function matchesCustomHidden(label: string, customHidden: string): boolean {
  const clean = normalizeResponseMenuLabel(label).toLowerCase();
  if (!clean || /^gg\+\+$/i.test(clean)) return false;
  if (!customHidden || !customHidden.trim()) return false;

  const tokens = customHidden
    .split(/[\r\n,，]+/)
    .map((t) => normalizeResponseMenuLabel(t).toLowerCase())
    .filter(Boolean);

  for (const token of tokens) {
    if (clean === token || clean.includes(token)) return true;
  }
  return false;
}

/** Decide whether a response menu item should be hidden given active built-in keys & customHidden. */
export function shouldHideResponseItem(
  label: string,
  enabledBuiltInKeys: ReadonlySet<string>,
  customHidden: string,
  meta?: { testId?: string; fontIcon?: string; includeFooter?: boolean },
): boolean {
  const clean = normalizeResponseMenuLabel(label);
  if (/^gg\+\+$/i.test(clean)) return false;
  if (matchesCustomHidden(clean, customHidden)) return true;
  const def = matchBuiltInResponseItem(clean, meta);
  if (def && enabledBuiltInKeys.has(def.settingKey)) return true;
  return false;
}

/** True when an element inside the response menu is a native visual divider or GG++ separator. */
export function isResponseDividerElement(el: ElementLike): boolean {
  const cls = typeof el.className === "string" ? el.className.toLowerCase() : "";
  if (el.classList?.contains("ggpp-native-sep") || /\bggpp-native-sep\b/.test(cls)) return true;
  if (cls.includes("ggpp-")) return false;
  if (el.matches?.(RESPONSE_ROW_SEL) || el.querySelector?.(RESPONSE_ROW_SEL)) return false;
  const tag = (el.tagName ?? "").toLowerCase();
  if (tag === "mat-divider" || tag === "hr") return true;
  if (el.getAttribute?.("role") === "separator") return true;
  if (/(?:^|\b)(?:mat-divider|menu-divider|section-divider|divider|separator)(?:\b|$)/.test(cls)) {
    return (el.textContent ?? "").trim().length === 0;
  }
  return false;
}

/** True when an element is currently hidden (by our class, `noShareLink`, `hidden` attr, inline `display: none`, or a wrapper whose children are all hidden). */
function isElementHidden(el: ElementLike, hiddenClass: string): boolean {
  if (el.hidden) return true;
  if (el.classList?.contains(hiddenClass)) return true;
  if (el.getAttribute?.("data-ggpp-no-share-link") === "1") return true;
  if (el.style?.display === "none") return true;
  const children = el.children ? Array.from(el.children) : [];
  if (children.length > 0 && children.every((ch) => isElementHidden(ch, hiddenClass))) {
    return true;
  }
  return false;
}

/**
 * Counts remaining visible items in a cleaned response overflow menu panel
 * (visible interactive rows, moved Like/Star items, protected GG++ items, or
 * visible non-divider model footer nodes). Used to avoid leaving an empty dark
 * rounded pill on screen when every item in the menu has been hidden.
 */
export function countVisibleResponseMenuItems(
  panel: ElementLike,
  hiddenClass = "ggpp-rmc-hidden",
): number {
  const rows = panel.querySelectorAll ? Array.from(panel.querySelectorAll(RESPONSE_ROW_SEL)) : [];
  let visible = 0;
  for (const row of rows) {
    if (isElementHidden(row, hiddenClass)) continue;
    if (typeof row.closest === "function") {
      const hiddenAnc = row.closest(`.${hiddenClass}, [hidden]`);
      if (hiddenAnc && hiddenAnc !== panel) continue;
    }
    visible++;
  }
  if (visible > 0) return visible;

  const contentRoot = panel.querySelector?.(".mat-mdc-menu-content") ?? panel;
  const children = contentRoot.children ? Array.from(contentRoot.children) : [];
  for (const child of children) {
    if (isElementHidden(child, hiddenClass) || isResponseDividerElement(child)) continue;
    let rawChild = child.textContent ?? "";
    const cloneable = child as unknown as { cloneNode?: (deep?: boolean) => HTMLElement; querySelector?: (s: string) => unknown };
    if (typeof cloneable.cloneNode === "function" && cloneable.querySelector?.("mat-icon, gem-icon, svg, [aria-hidden='true'], [style*='font-variation-settings']")) {
      const clone = cloneable.cloneNode(true);
      clone.querySelectorAll?.("mat-icon, gem-icon, svg, [aria-hidden='true'], [style*='font-variation-settings']").forEach((n) => n.remove());
      rawChild = clone.textContent ?? "";
    }
    const text = normalizeResponseMenuLabel(rawChild);
    if (text && MODEL_FOOTER_RE.test(text)) visible++;
  }
  return visible;
}

/**
 * Finds dividers inside `panel` that are orphaned because surrounding items or footer
 * were hidden: leading dividers, trailing dividers, or consecutive dividers.
 */
export function findOrphanedDividers<T extends ElementLike>(
  panel: T,
  hiddenClass = "ggpp-rmc-hidden",
): T[] {
  const containers: ElementLike[] = [];
  const menuContent = panel.querySelector?.(".mat-mdc-menu-content");
  if (menuContent) containers.push(menuContent);
  containers.push(panel);

  const visited = new Set<ElementLike>();
  const orphaned: T[] = [];

  for (const container of containers) {
    if (visited.has(container)) continue;
    visited.add(container);

    const children = container.children ? Array.from(container.children) : [];
    if (!children.length) continue;

    const isDiv = children.map((c) => isResponseDividerElement(c));
    if (!isDiv.some(Boolean)) continue;

    const orphanIdx = new Set<number>();

    // Forward pass: leading or consecutive dividers.
    let seenVisible = false;
    let prevVisibleWasDivider = false;
    for (let i = 0; i < children.length; i++) {
      const c = children[i];
      if (isDiv[i]) {
        if (!seenVisible || prevVisibleWasDivider) {
          orphanIdx.add(i);
        } else {
          prevVisibleWasDivider = true;
        }
        continue;
      }
      if (!isElementHidden(c, hiddenClass)) {
        seenVisible = true;
        prevVisibleWasDivider = false;
      }
    }

    // Backward pass: trailing dividers.
    let hasVisibleAfter = false;
    for (let i = children.length - 1; i >= 0; i--) {
      const c = children[i];
      if (isDiv[i]) {
        if (!hasVisibleAfter) orphanIdx.add(i);
        continue;
      }
      if (!isElementHidden(c, hiddenClass)) {
        hasVisibleAfter = true;
      }
    }

    for (const idx of orphanIdx) {
      orphaned.push(children[idx] as T);
    }
  }

  return orphaned;
}

/** True when `el` is Gemini's thumbs-up / Good response button (or its wrapper). */
export function isLikeButton(el: ElementLike | null | undefined): boolean {
  if (!el) return false;
  const tag = (el.tagName ?? "").toLowerCase();
  if (tag === "thumb-down-button") return false;
  if (tag === "thumb-up-button") return true;
  const cls = typeof el.className === "string" ? el.className : "";
  if (/\bthumb-down-button\b/i.test(cls)) return false;
  if (/\bthumb-up-button\b/i.test(cls)) return true;
  const testId = extractTestId(el);
  if (/thumb[s]?[-_]?down|bad[-_]?response|dislike/i.test(testId)) return false;
  if (/thumb[s]?[-_]?up|good[-_]?response/i.test(testId)) return true;
  const fontIcon = extractFontIcon(el);
  if (fontIcon && /thumb_down/i.test(fontIcon)) return false;
  const aria = `${el.getAttribute?.("aria-label") ?? ""} ${el.getAttribute?.("mattooltip") ?? ""}`.trim();
  if (aria && /(?:bad response|dislike|倒[赞讚]|不[赞讚]|不喜[欢歡]|有待加[强強]|回[应應复覆]不好|差[评評])/i.test(aria)) return false;
  if (aria && LIKE_LABEL_RE.test(aria)) return true;
  if (fontIcon && LIKE_ICON_NAMES.has(fontIcon)) return true;
  return false;
}

/** Locate the inline Like button (preferring its outer wrapper if present) inside a response/actions container. */
export function findLikeButton<T extends ElementLike>(container: T | null | undefined): T | null {
  if (!container) return null;
  const direct = container.querySelector?.(LIKE_BUTTON_SEL);
  if (direct) return direct as T;
  const buttons = container.querySelectorAll ? Array.from(container.querySelectorAll("button, gem-icon-button")) : [];
  for (const btn of buttons) {
    if (isLikeButton(btn)) return btn as T;
  }
  return null;
}

/** True when a Like button (or its inner `<button>`) is currently active/pressed. */
export function isLikeButtonActive(el: ElementLike | null | undefined): boolean {
  if (!el) return false;
  const target = resolveClickableTarget(el);
  for (const node of [el, target]) {
    if (!node) continue;
    if (node.getAttribute?.("aria-pressed") === "true") return true;
    const cls = typeof node.className === "string" ? node.className : "";
    if (/\b(?:active|selected|liked|pressed|mat-accent)\b/i.test(cls)) return true;
  }
  return false;
}

/** Locate the inline MessageStars `.ggpp-star-btn` inside a model-response / message-actions container. */
export function findStarButton<T extends ElementLike>(container: T | null | undefined): T | null {
  if (!container) return null;
  const star = container.querySelector?.(STAR_BUTTON_SEL);
  return (star as T) ?? null;
}

/** True when the MessageStars `.ggpp-star-btn` is currently starred (`aria-pressed="true"`). */
export function isStarButtonActive(el: ElementLike | null | undefined): boolean {
  if (!el) return false;
  const target = resolveClickableTarget(el);
  return el.getAttribute?.("aria-pressed") === "true" || target?.getAttribute?.("aria-pressed") === "true";
}

/** Resolve the actual clickable `<button>` inside a wrapper (e.g. `<thumb-up-button>` -> `<button>`). */
export function resolveClickableTarget<T extends ElementLike>(el: T | null | undefined): T | null {
  if (!el) return null;
  const tag = (el.tagName ?? "").toLowerCase();
  if (tag === "button") return el;
  const inner = el.querySelector?.("button");
  return (inner as T) ?? el;
}

const NON_MORE_ACTION_TESTID_RE =
  /\b(?:copy|share|export|redo|regenerate|sources|thumb|feedback|collapse|star|listen|tts|speak)\b/i;

/** True when a button inside `model-response` / `message-actions` is the `...` overflow trigger. */
export function isResponseMoreTrigger(el: ElementLike | null | undefined): boolean {
  if (!el) return false;
  if (el.classList?.contains("ggpp-star-btn") || isLikeButton(el)) return false;
  const testId = extractTestId(el);
  if (/(?:^|[-_])(?:more[-_]?menu|response[-_]?more[-_]?button|more[-_]?button|overflow)(?:$|[-_])/i.test(testId) || /more[-_]?menu|overflow/i.test(testId)) {
    return true;
  }
  if (testId && NON_MORE_ACTION_TESTID_RE.test(testId)) return false;
  const fontIcon = extractFontIcon(el);
  if (fontIcon && MORE_ICON_NAMES.has(fontIcon)) return true;
  const aria = `${el.getAttribute?.("aria-label") ?? ""} ${el.getAttribute?.("mattooltip") ?? ""}`.trim();
  if (aria && MORE_LABEL_RE.test(aria)) return true;
  if (el.getAttribute?.("aria-haspopup") === "menu" && !aria && !fontIcon) return true;
  return false;
}

export interface FiberResponseMenuItemDescriptor {
  id?: string;
  type?: string;
  label?: string;
  dataTestId?: string;
  icon?: string;
}

/**
 * Read Neon Island's `items` prop (`wi`) from the `<Menu data-testid="response-more-menu" items={wi}>`
 * React fiber ancestor wrapping `[data-testid="response-more-button"]`, allowing proactive
 * zero-content detection before the user ever clicks `⋯`. Returns `null` when unavailable (e.g. legacy Angular).
 */
export function readIslandMoreMenuFiberItems(
  triggerEl: unknown,
): FiberResponseMenuItemDescriptor[] | null {
  if (!triggerEl || typeof triggerEl !== "object") return null;
  let raw: any = triggerEl;
  try {
    raw = (triggerEl as any).wrappedJSObject ?? triggerEl;
  } catch {
    raw = triggerEl;
  }
  let fiber: any = null;
  try {
    for (const k of Object.keys(raw)) {
      if (k.startsWith("__reactFiber$")) {
        fiber = raw[k];
        break;
      }
    }
  } catch {
    return null;
  }
  let f = fiber;
  let step = 0;
  while (f && step < 40) {
    try {
      const props = f.memoizedProps;
      if (props && typeof props === "object") {
        if (props["data-testid"] === "chat-response-action-bar") break;
        if (Array.isArray(props.items)) {
          const menuTestId = typeof props["data-testid"] === "string" ? props["data-testid"] : "";
          if (!menuTestId || menuTestId === "response-more-menu" || /more[-_]?menu/i.test(menuTestId)) {
            return props.items.map((it: any) => ({
              id: typeof it?.id === "string" ? it.id : undefined,
              type: typeof it?.type === "string" ? it.type : undefined,
              label: typeof it?.label === "string" ? it.label : undefined,
              dataTestId: typeof it?.dataTestId === "string" ? it.dataTestId : undefined,
              icon: typeof it?.icon === "string" ? it.icon : undefined,
            }));
          }
        }
      }
    } catch {
      /* ignore */
    }
    f = f.return;
    step++;
  }
  return null;
}

const SHARE_FIBER_ITEM_RE = /\b(?:share|public[-_ ]?link)\b|分享|共享|公[开開][链鏈]接/i;

/**
 * Count how many native items from `readIslandMoreMenuFiberItems` will remain visible
 * after applying `responseMenuCleaner` and `noShareLink` rules.
 */
export function countVisibleFiberResponseMenuItems(
  items: readonly FiberResponseMenuItemDescriptor[],
  enabledBuiltInKeys: ReadonlySet<string>,
  customHidden: string,
  opts?: { noShareLinkActive?: boolean },
): number {
  let visible = 0;
  for (const it of items) {
    if (!it || it.type === "divider") continue;
    if (it.id === "model-timestamp-header" || it.type === "custom") {
      if (!enabledBuiltInKeys.has("hideModelFooter")) visible++;
      continue;
    }
    const label = it.label ?? "";
    const testId = it.dataTestId ?? it.id ?? "";
    const fontIcon = it.icon ?? "";
    if (
      opts?.noShareLinkActive &&
      (SHARE_FIBER_ITEM_RE.test(label) || SHARE_FIBER_ITEM_RE.test(testId))
    ) {
      continue;
    }
    const hidden = shouldHideResponseItem(label, enabledBuiltInKeys, customHidden, {
      testId,
      fontIcon,
      includeFooter: true,
    });
    if (!hidden) visible++;
  }
  return visible;
}

const LEGACY_CORE_OVERFLOW_KEYS = [
  "hideListen",
  "hideExportToDocs",
  "hideDraftInGmail",
  "hideReportLegal",
] as const;

/**
 * On Legacy Angular UI (`message-actions`), `<mat-menu>` is lazy-rendered so there is no
 * React fiber `items` prop to inspect before opening. When all 4 standard Legacy overflow
 * items (`Listen`, `Export to Docs`, `Draft in Gmail`, `Report legal issue`) are hidden,
 * the `...` button can be hidden proactively on load (unless Like/Star/GG++ items are moved into it).
 */
export function isLegacyMoreMenuGuaranteedEmpty(enabledBuiltInKeys: ReadonlySet<string>): boolean {
  for (const key of LEGACY_CORE_OVERFLOW_KEYS) {
    if (!enabledBuiltInKeys.has(key)) return false;
  }
  return true;
}
