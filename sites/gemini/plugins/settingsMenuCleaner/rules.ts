/**
 * Pure matching & section-header cleanup rules for Gemini's bottom-left Settings popup menu.
 * Kept DOM-light so every rule is unit-tested directly under Bun.
 */

export interface SettingsMenuItemDef {
  /** Setting key on the plugin schema. */
  key: string;
  /** Human-readable English label for the GG++ settings toggle. */
  label: string;
  /** Section in Gemini's Settings popup (for organization). */
  section: "Account" | "Preferences" | "Data & privacy";
  /** Matches the item's normalized visible label across EN / ZH / common variants. */
  pattern: RegExp;
  /** Optional `data-test-id` / `data-testid` pattern for locale-agnostic matching. */
  testIdPattern?: RegExp;
}

export const SETTINGS_MENU_ITEMS: readonly SettingsMenuItemDef[] = [
  { key: "hideUsageLimits", label: "Hide Usage limits", section: "Account", pattern: /^(?:usage limits?|使用限[额額]|用量限制)$/i, testIdPattern: /(?:usage[-_]?metrics|usage[-_]?limits)/i },
  { key: "hideManageSubscription", label: "Hide Manage subscription", section: "Account", pattern: /^(?:manage subscription|subscription|upgrade(?:\s+to\s+google\s+ai.+|\s+plan)?|管理[订訂][阅閱]|升[级級](?:至|到)\s*google\s*ai.+)$/i, testIdPattern: /(?:manage[-_]?subscription|settings[-_]?upgrade[-_]?intervention)/i },
  { key: "hideOpenAgentOnStart", label: "Hide Open agent on start", section: "Preferences", pattern: /^(?:open agent on start|[启啟][动動][时時][开開][启啟](?:代理(?:程式)?|智能[体體]|agent))$/i, testIdPattern: /open[-_]?agent[-_]?on[-_]?start/i },
  { key: "hidePersonalIntelligence", label: "Hide Personal Intelligence", section: "Preferences", pattern: /^(?:personal intelligence|[个個]人化?(?:智能|智慧)(?:服[务務])?)$/i, testIdPattern: /personal[-_]?intelligence/i },
  { key: "hideAvatar", label: "Hide Avatar", section: "Preferences", pattern: /^(?:avatar|[头頭]像|虛擬替身)$/i, testIdPattern: /(?:^|[-_])avatar(?:[-_]|$)/i },
  { key: "hideGems", label: "Hide Gems / Skills", section: "Preferences", pattern: /^(?:gems?|gem\s*管理器|skills?|技能(?:管理器)?)$/i, testIdPattern: /(?:gems[-_]?manager|skills[-_]?manager|(?:^|[-_])skills[-_]?(?:settings|button))/i },
  { key: "hideTheme", label: "Hide Theme", section: "Preferences", pattern: /^(?:theme|appearance|主[题題]|外[观觀])$/i, testIdPattern: /(?:desktop[-_]?)?theme[-_]?(?:menu|toggle)/i },
  { key: "hideTaskSettings", label: "Hide Task settings", section: "Preferences", pattern: /^(?:task settings?|任[务務][设設][置定])$/i, testIdPattern: /(?:remote[-_]?browser[-_]?data|task[-_]?settings)/i },
  { key: "hideBrowser", label: "Hide Browser", section: "Preferences", pattern: /^(?:browser|[浏瀏][览覽]器)$/i, testIdPattern: /desktop[-_]?browser[-_]?settings/i },
  { key: "hideChannels", label: "Hide Channels", section: "Preferences", pattern: /^(?:(?:messaging\s+)?channels?|(?:[讯訊]息|消息)?(?:[频頻]道|管道|渠道))$/i, testIdPattern: /channels[-_]?settings/i },
  { key: "hideCartAndOrders", label: "Hide Cart and orders", section: "Preferences", pattern: /^(?:cart and orders?|[购購]物[车車][与與和][订訂][单單])$/i, testIdPattern: /cart[-_]?and[-_]?orders/i },
  { key: "hideMediaWatermark", label: "Hide Media watermark", section: "Preferences", pattern: /^(?:media watermark|媒体水印|媒體浮水印)$/i, testIdPattern: /(?:^|[-_])watermark(?:[-_]|$)/i },
  { key: "hideDeveloperMode", label: "Hide Developer Mode", section: "Preferences", pattern: /^(?:developer mode|[开開][发發]者模式|[开開][发發]人員模式)$/i, testIdPattern: /developer[-_]?mode/i },
  { key: "hideKeyboardShortcuts", label: "Hide Keyboard shortcuts", section: "Preferences", pattern: /^(?:keyboard shortcuts?|[键鍵][盘盤]快捷[键鍵]|鍵盤快速鍵)$/i, testIdPattern: /keyboard[-_]?shortcuts/i },
  { key: "hideImportMemory", label: "Hide Import memory to Gemini", section: "Data & privacy", pattern: /^(?:import memory(?: to gemini)?|[导導]入[记記][忆憶](?:到\s*gemini)?|[将將][个個]人化?[记記][忆憶][汇匯导導]入\s*gemini)$/i, testIdPattern: /(?:import[-_]?hub|import[-_]?memory)/i },
  { key: "hidePublicLinks", label: "Hide Shared / public links", section: "Data & privacy", pattern: /^(?:your public links?|public links?|shared links?|(?:你的)?公[开開][链鏈連][接結]|(?:你的)?(?:共享|共用)[链鏈連][接結])$/i, testIdPattern: /(?:shared[-_]?links|public[-_]?links)/i },
  { key: "hideSendFeedback", label: "Hide Send feedback", section: "Data & privacy", pattern: /^(?:send feedback|feedback|[发發]送反[馈饋]|意[见見]反[馈饋]|傳送意見回饋|提供意[见見])$/i, testIdPattern: /send[-_]?feedback/i },
  { key: "hideHelp", label: "Hide Help", section: "Data & privacy", pattern: /^(?:help|[帮幫]助|[说說]明)$/i, testIdPattern: /(?:^|[-_])help[-_]?button$/i },
  { key: "hideLocation", label: "Hide Location", section: "Data & privacy", pattern: /^(?:location|位置|地点|地點)$/i, testIdPattern: /location[-_]?menu/i },
  { key: "hideGeminiHistory", label: "Hide Gemini History", section: "Data & privacy", pattern: /^(?:gemini history|activity|gemini\s*(?:活[动動][记記][录錄]|[历歷]史[记記][录錄]|[记記纪紀][录錄])|活[动動][记記][录錄])$/i, testIdPattern: /(?:bard[-_]?activity[-_]?control|activity[-_]?link|gemini[-_]?history)/i },
];

export const SETTINGS_PANEL_SEL =
  ".cdk-overlay-container .mat-mdc-menu-panel, .cdk-overlay-container [role='menu'], .desktop-settings-menu, [role='menu']:not(.ggpp-native-flyout)";

export const SETTINGS_ROW_SEL =
  "[role='menuitem'], [role='menuitemcheckbox'], [role='menuitemradio'], button.mat-mdc-menu-item, a.mat-mdc-menu-item, gem-menu-item";

const SECTION_HEADER_RE = /^(?:preferences|data\s*&\s*privacy|account|偏好[设設][置定]|[数數]据[与與和][隐隱]私|資料[与與和]隱私權?|[账帳][户戶])$/i;

const SETTINGS_MENU_SIGNALS = [
  /usage limits?|使用限[额額]|用量限制/i,
  /manage subscription|管理[订訂][阅閱]/i,
  /personal intelligence|[个個]人化?(?:智能|智慧)/i,
  /keyboard shortcuts?|[键鍵][盘盤]快捷[键鍵]|鍵盤快速鍵/i,
  /(?:your )?public links?|shared links?|公[开開][链鏈連][接結]|(?:共享|共用)[链鏈連][接結]/i,
  /send feedback|[发發]送反[馈饋]|傳送意見回饋|提供意[见見]/i,
  /gemini history|活动记录|[历歷]史[记記][录錄]|gemini\s*[记記纪紀][录錄]/i,
  /data\s*&\s*privacy|[数數]据[与與和][隐隱]私|資料[与與和]隱私權?/i,
  /preferences|偏好[设設][置定]/i,
  /task settings?|任[务務][设設][置定]/i,
];

/** Strip shortcut hints (e.g. "⌘/", "Ctrl+/") and extra whitespace from a menu item label. */
export function normalizeSettingsItemLabel(raw: string): string {
  return raw
    .replace(/(?:⌘|⌃|⌥|⇧|Ctrl\+|Alt\+|Shift\+)+\S*/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Never allow hiding GG++'s own settings entry. */
export function isProtectedGgppRow(el: {
  classList?: { contains: (c: string) => boolean };
  closest?: (sel: string) => unknown;
}, label: string): boolean {
  if (el.classList?.contains("ggpp-native-item")) return true;
  if (el.closest?.(".ggpp-native-item, #ggpp-layer")) return true;
  return /^gg\+\+$/i.test(label.trim());
}

/**
 * True when `panel` is Gemini's root Settings popup menu (and not a nested submenu like
 * Theme/Help/Location, a conversation 3-dot menu, a model picker, or a GG++ menu).
 */
export function isSettingsMenuPanel(panel: {
  tagName?: string;
  className?: unknown;
  textContent?: string | null;
  closest?: (sel: string) => unknown;
} | null | undefined): boolean {
  if (!panel) return false;
  if (panel.closest?.("#ggpp-layer, .ggpp-native-flyout, #at-mentions-v2-panel, .at-mentions-v2-panel, .at-mentions-menu-redesign-panel, at-mentions-menu, at-mention-menu, mention-menu, .simplified-input-menu, toolbox-drawer, .toolbox-drawer-menu, bard-mode-switcher, .model-picker-container")) return false;
  const tag = (panel.tagName ?? "").toLowerCase();
  if (tag.includes("mention")) return false;
  const cls = typeof panel.className === "string" ? panel.className : "";
  if (/\bdesktop-settings-menu\b/i.test(cls)) return true;

  const text = (panel.textContent ?? "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  let hits = 0;
  for (const re of SETTINGS_MENU_SIGNALS) {
    if (re.test(text)) {
      hits++;
      if (hits >= 2) return true;
    }
  }
  return false;
}

/** Match a normalized row label (or optional `data-test-id`) against the built-in catalog. */
export function matchBuiltInSettingsItem(
  label: string,
  opts?: { testId?: string | null },
): SettingsMenuItemDef | null {
  const clean = normalizeSettingsItemLabel(label);
  if (clean) {
    for (const def of SETTINGS_MENU_ITEMS) {
      if (def.pattern.test(clean)) return def;
    }
  }
  const testId = (opts?.testId ?? "").trim();
  if (testId) {
    for (const def of SETTINGS_MENU_ITEMS) {
      if (def.testIdPattern?.test(testId)) return def;
    }
  }
  return null;
}

/** Decide whether a row label should be hidden given active built-in toggle keys and custom hidden names. */
export function shouldHideSettingsItem(
  label: string,
  enabledBuiltInKeys: ReadonlySet<string>,
  customHiddenLower: ReadonlySet<string>,
  opts?: { testId?: string | null },
): boolean {
  const clean = normalizeSettingsItemLabel(label);
  if (/^gg\+\+$/i.test(clean)) return false;
  if (clean) {
    const lower = clean.toLowerCase();
    if (customHiddenLower.has(lower)) return true;
  }
  const def = matchBuiltInSettingsItem(clean, opts);
  if (def && enabledBuiltInKeys.has(def.key)) return true;
  return false;
}

/** True when an element inside the settings menu is a section heading (e.g. "Preferences", "Data & privacy"). */
export function isSettingsSectionHeader(el: {
  matches?: (sel: string) => boolean;
  querySelector?: (sel: string) => unknown;
  cloneNode?: (deep?: boolean) => Node;
  textContent?: string | null;
  className?: unknown;
}): boolean {
  if (el.matches?.(SETTINGS_ROW_SEL)) return false;
  if (el.querySelector?.(SETTINGS_ROW_SEL)) return false;
  let rawText = el.textContent ?? "";
  if (typeof el.cloneNode === "function" && el.querySelector?.("mat-icon, gem-icon, svg, [aria-hidden='true'], [style*='font-variation-settings']")) {
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll?.("mat-icon, gem-icon, svg, [aria-hidden='true'], [style*='font-variation-settings']").forEach((n) => n.remove());
    rawText = clone.textContent ?? "";
  }
  const text = rawText.replace(/\s+/g, " ").trim();
  if (!text || text.length > 40) return false;
  if (SECTION_HEADER_RE.test(text)) return true;
  const cls = typeof el.className === "string" ? el.className.toLowerCase() : "";
  return /(?:section-header|menu-header|subheader|group-label)/.test(cls);
}

/** True when an element inside the settings menu is a native visual divider (never a GG++ element). */
export function isSettingsDividerElement(el: {
  tagName?: string;
  className?: unknown;
  getAttribute?: (name: string) => string | null;
  matches?: (sel: string) => boolean;
  querySelector?: (sel: string) => unknown;
  textContent?: string | null;
}): boolean {
  const cls = typeof el.className === "string" ? el.className.toLowerCase() : "";
  if (cls.includes("ggpp-")) return false;
  if (el.matches?.(SETTINGS_ROW_SEL) || el.querySelector?.(SETTINGS_ROW_SEL)) return false;
  const tag = (el.tagName ?? "").toLowerCase();
  if (tag === "mat-divider" || tag === "hr") return true;
  if (el.getAttribute?.("role") === "separator") return true;
  if (/(?:^|\b)(?:mat-divider|menu-divider|section-divider|divider|separator)(?:\b|$)/.test(cls)) {
    return (el.textContent ?? "").trim().length === 0;
  }
  return false;
}

/**
 * Given an ordered sequence of sibling nodes classified as headers or items (with hidden flags),
 * returns the indices of headers whose following section has zero visible items.
 */
export function findEmptySectionHeaderIndices(
  entries: readonly ({ kind: "header" } | { kind: "item"; hidden: boolean } | { kind: "other" })[],
): Set<number> {
  const emptyHeaders = new Set<number>();
  let activeHeaderIdx = -1;
  let visibleInSection = 0;

  const flush = () => {
    if (activeHeaderIdx >= 0 && visibleInSection === 0) {
      emptyHeaders.add(activeHeaderIdx);
    }
  };

  entries.forEach((entry, idx) => {
    if (entry.kind === "header") {
      flush();
      activeHeaderIdx = idx;
      visibleInSection = 0;
    } else if (entry.kind === "item") {
      if (!entry.hidden) visibleInSection++;
    }
  });
  flush();
  return emptyHeaders;
}
