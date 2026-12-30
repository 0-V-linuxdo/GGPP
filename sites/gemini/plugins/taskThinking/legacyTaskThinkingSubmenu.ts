/**
 * Legacy Angular UI (`gem-menu` / `chat-spark-toggle`) Task-mode Thinking level submenu restoration.
 *
 * Neon Island restores the Task-mode Thinking level submenu via Relay Store (`taskThinkingSubmenu.ts`).
 * Legacy Angular UI has no Relay Store and omits `<gem-menu-item value="thinking_level">` in Task mode
 * — both on the New Chat home page (`chat-spark-toggle` set to `data-value="40"`) and inside existing
 * Task conversations (where `chat-spark-toggle` is unmounted).
 *
 * This module injects a native-styled `Thinking level` (`Low` / `Medium` / `High`) submenu trigger into
 * Legacy Angular's Task-mode `<gem-menu>`, mounts the flyout menu on `document.body` with `position: fixed`
 * (avoiding `.popover-menu { overflow: auto }` clipping), and syncs the active level badge on
 * `bard-mode-menu-button` without using `innerHTML` (TrustedHTML CSP safe).
 */

export type LegacyThinkingLevelNum = 1 | 2 | 4;

export interface LegacyThinkingLevelOption {
  level: LegacyThinkingLevelNum;
  key: "low" | "medium" | "high";
  title: string;
  description: string;
}

export interface LegacyThinkingCopy {
  headerTitle: string;
  options: LegacyThinkingLevelOption[];
}

export interface LegacyTaskSubmenuSyncOptions {
  enabled: boolean;
  activeLevel: number; // 1 = Low, 2 = High, 3 = Deep Think (shown as High), 4 = Medium
  onSelectLevel: (level: LegacyThinkingLevelNum) => void;
  windowObj?: any;
}

const STYLE_ID = "ggpp-tt-legacy-style";
const TRIGGER_ITEM_ATTR = "data-ggpp-task-thinking-item";
const SUBMENU_WRAP_ATTR = "data-ggpp-task-thinking-wrap";
const SUBMENU_ATTR = "data-ggpp-task-thinking-submenu";
const LEVEL_ATTR = "data-ggpp-task-thinking-level";
const BADGE_ATTR = "data-ggpp-task-thinking-badge";
const TRIGGER_LEVEL_ATTR = "data-ggpp-thinking-level";
const MODEL_OPTION_SEL = "[data-test-id^='bard-mode-option-'], [data-testid^='bard-mode-option-']";
const MODE_BUTTON_SEL = "[data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button']";
const AUTO_OPTION_ID = "bard-mode-option-8c46e95b1a07cecc";
const AUTO_LABEL_RE = /^(?:auto|自动|自動|自動選択|자동)(?:\s|$)/i;
const ISLAND_ROOT_SEL = "[data-chat-island-root], declared-route-island-page";
const SPARK_TASK_STEPS_SEL = "spark-thinking-steps, [data-test-id='spark-thinking-steps'], [data-testid='spark-thinking-steps']";
const SVG_NS = "http://www.w3.org/2000/svg";

let submenuSeq = 0;

export function normalizeLegacyActiveLevel(level: number): LegacyThinkingLevelNum {
  if (level === 1) return 1;
  if (level === 4) return 4;
  return 2; // High (and Deep Think fallback)
}

export function legacyLevelNumToKey(level: number): "low" | "medium" | "high" {
  const norm = normalizeLegacyActiveLevel(level);
  if (norm === 1) return "low";
  if (norm === 4) return "medium";
  return "high";
}

function detectLegacyLocale(doc: Document | null | undefined, win?: any): string {
  try {
    const docLang = doc?.documentElement?.lang || win?.document?.documentElement?.lang || "";
    if (typeof docLang === "string" && docLang.trim()) return docLang.trim();
    const navLang = win?.navigator?.language || (typeof navigator !== "undefined" ? navigator.language : "");
    if (typeof navLang === "string" && navLang.trim()) return navLang.trim();
  } catch {
    /* ignore */
  }
  return "en";
}

export function buildLegacyThinkingCopy(locale: string): LegacyThinkingCopy {
  const lower = (locale || "en").toLowerCase();
  const isZhHant =
    lower.includes("hant") ||
    lower.startsWith("zh-tw") ||
    lower.startsWith("zh-hk") ||
    lower.startsWith("zh-mo");
  const isZhHans = !isZhHant && lower.startsWith("zh");

  if (isZhHant) {
    return {
      headerTitle: "思考等級",
      options: [
        { level: 1, key: "low", title: "低", description: "快速、高效率" },
        { level: 4, key: "medium", title: "中", description: "適中深度" },
        { level: 2, key: "high", title: "高", description: "極致詳盡" },
      ],
    };
  }
  if (isZhHans) {
    return {
      headerTitle: "思考等级",
      options: [
        { level: 1, key: "low", title: "低", description: "快速、高效" },
        { level: 4, key: "medium", title: "中", description: "深度适中" },
        { level: 2, key: "high", title: "高", description: "超级详尽" },
      ],
    };
  }
  if (lower.startsWith("ja")) {
    return {
      headerTitle: "思考レベル",
      options: [
        { level: 1, key: "low", title: "低", description: "高速で効率的" },
        { level: 4, key: "medium", title: "中", description: "バランスの取れた深さ" },
        { level: 2, key: "high", title: "高", description: "より徹底的な推論" },
      ],
    };
  }
  if (lower.startsWith("ko")) {
    return {
      headerTitle: "사고 수준",
      options: [
        { level: 1, key: "low", title: "낮음", description: "빠르고 효율적" },
        { level: 4, key: "medium", title: "중간", description: "균형 잡힌 깊이" },
        { level: 2, key: "high", title: "높음", description: "더 철저한 추론" },
      ],
    };
  }
  return {
    headerTitle: "Thinking level",
    options: [
      { level: 1, key: "low", title: "Low", description: "Fast and efficient" },
      { level: 4, key: "medium", title: "Medium", description: "Balanced depth" },
      { level: 2, key: "high", title: "High", description: "Extra thorough" },
    ],
  };
}

function menuLooksLikeLegacyTaskMode(menu: Element): boolean {
  const modelOpts = Array.from(menu.querySelectorAll<HTMLElement>(MODEL_OPTION_SEL));
  if (modelOpts.length === 0) return false;
  // Native Chat mode already renders a native `Thinking level` item when a reasoning model is selected.
  if (menu.querySelector(`gem-menu-item[value='thinking_level']:not([${TRIGGER_ITEM_ATTR}='1'])`)) {
    return false;
  }
  // Legacy Chat mode includes the `Auto` router option; Legacy Task mode omits `Auto`.
  const hasAuto = modelOpts.some((el) => {
    const tid = (el.getAttribute("data-test-id") ?? el.getAttribute("data-testid") ?? "").trim().toLowerCase();
    if (tid === AUTO_OPTION_ID) return true;
    const txt = (el.textContent ?? "").trim();
    return AUTO_LABEL_RE.test(txt);
  });
  return !hasAuto;
}

/**
 * Detect whether Legacy Angular UI is currently in Task mode:
 * - On New Chat home page: `chat-spark-toggle` has `gem-segmented-button[data-value='40']` selected.
 * - Inside an existing Task conversation (`chat-spark-toggle` unmounted): `<spark-thinking-steps>` is
 *   present in the conversation, OR an open `<gem-menu>` has Task-only model options (no `Auto` and no
 *   native `thinking_level` submenu).
 */
export function isLegacyTaskModeActive(doc: Document | null | undefined): boolean {
  if (!doc || typeof doc.querySelector !== "function") return false;
  if (doc.querySelector(ISLAND_ROOT_SEL)) return false;

  const toggle = doc.querySelector("chat-spark-toggle");
  if (toggle) {
    const taskSeg = toggle.querySelector("gem-segmented-button[data-value='40']");
    if (!taskSeg) return false;
    if (taskSeg.classList?.contains("gem-segmented-button-selected")) return true;
    const taskBtn = taskSeg.querySelector("button");
    return (
      taskBtn?.getAttribute("aria-pressed") === "true" ||
      taskBtn?.getAttribute("aria-checked") === "true"
    );
  }

  if (doc.querySelector(SPARK_TASK_STEPS_SEL)) return true;

  if (typeof doc.querySelectorAll === "function") {
    const menus = Array.from(doc.querySelectorAll<HTMLElement>("gem-menu[role='menu'], gem-menu"));
    for (const menu of menus) {
      if (menu.getAttribute(SUBMENU_ATTR) === "1") continue;
      if (menuLooksLikeLegacyTaskMode(menu)) return true;
    }
  }
  return false;
}

function ensureLegacyStyle(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    .ggpp-tt-legacy-badge {
      display: inline-flex;
      align-items: center;
      margin-inline-start: 4px;
      font-family: "Google Sans Flex", "Google Sans", "Helvetica Neue", Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 13px;
      font-weight: 400;
      line-height: 17px;
      color: var(--gem-sys-color--on-surface-variant, color-mix(in srgb, currentColor 65%, transparent));
      pointer-events: none;
    }
    gem-menu-item[${TRIGGER_ITEM_ATTR}="1"] {
      position: relative;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 10px 8px 8px !important;
      min-height: 36px;
      box-sizing: border-box;
      cursor: pointer;
      user-select: none;
      border: none;
      margin: 0;
      border-radius: 12px;
      background: transparent;
      color: var(--gem-sys-color--on-surface, inherit);
      font-family: "Google Sans Flex", "Google Sans", "Helvetica Neue", Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 13px;
      font-weight: 400;
      line-height: 17px;
    }
    gem-menu-item[${TRIGGER_ITEM_ATTR}="1"]:hover,
    gem-menu-item[${TRIGGER_ITEM_ATTR}="1"][aria-expanded="true"] {
      background: var(--gem-sys-color--surface-container-highest, color-mix(in srgb, currentColor 8%, transparent));
    }
    .ggpp-tt-legacy-leading {
      flex: none;
      width: 20px;
      height: 20px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
    }
    .ggpp-tt-legacy-trigger-label {
      flex: 1;
      min-width: 0;
      font-family: "Google Sans Flex", "Google Sans", "Helvetica Neue", Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 13px;
      font-weight: 400;
      line-height: 17px;
      color: inherit;
      white-space: nowrap;
      pointer-events: none;
    }
    .ggpp-tt-legacy-trigger-arrow {
      flex: none;
      width: 20px;
      height: 20px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: inherit;
      opacity: 0.85;
      pointer-events: none;
    }
    .ggpp-tt-legacy-submenu-wrap {
      position: fixed;
      top: 0;
      left: 0;
      z-index: 2147483050;
    }
    .ggpp-tt-legacy-submenu-wrap[hidden] {
      display: none !important;
    }
    gem-menu[${SUBMENU_ATTR}="1"] {
      display: flex;
      flex-direction: column;
      gap: 0;
      min-width: 165px;
      width: max-content;
      padding: 8px;
      border-radius: 20px;
      background: var(--gem-sys-color--surface-container, rgb(31, 31, 31));
      color: var(--gem-sys-color--on-surface, rgb(230, 230, 230));
      border: none;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.24);
      box-sizing: border-box;
      font-family: "Google Sans Flex", "Google Sans", "Helvetica Neue", Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    gem-menu[${SUBMENU_ATTR}="1"] gem-menu-item[${LEVEL_ATTR}] {
      display: flex;
      align-items: center;
      gap: 8px;
      min-height: 52px;
      padding: 8px 10px 8px 8px !important;
      border-radius: 12px;
      cursor: pointer;
      user-select: none;
      min-width: 0;
      background: transparent;
      box-sizing: border-box;
      font-family: "Google Sans Flex", "Google Sans", "Helvetica Neue", Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    gem-menu[${SUBMENU_ATTR}="1"] gem-menu-item[${LEVEL_ATTR}]:hover {
      background: var(--gem-sys-color--surface-container-highest, color-mix(in srgb, currentColor 8%, transparent));
    }
    .ggpp-tt-legacy-opt-check {
      flex: none;
      width: 20px;
      height: 20px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: inherit;
      opacity: 0;
    }
    gem-menu[${SUBMENU_ATTR}="1"] gem-menu-item[${LEVEL_ATTR}][aria-checked="true"] .ggpp-tt-legacy-opt-check {
      opacity: 1;
    }
    .ggpp-tt-legacy-opt-text {
      display: flex;
      flex-direction: column;
      gap: 0;
      min-width: 0;
    }
    .ggpp-tt-legacy-opt-title {
      font-family: "Google Sans Flex", "Google Sans", "Helvetica Neue", Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 13px;
      font-weight: 400;
      line-height: 17px;
      color: inherit;
      white-space: nowrap;
    }
    .ggpp-tt-legacy-opt-desc {
      font-family: "Google Sans Flex", "Google Sans", "Helvetica Neue", Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 13px;
      font-weight: 400;
      line-height: 17px;
      color: var(--gem-sys-color--on-surface-variant, color-mix(in srgb, currentColor 55%, transparent));
      white-space: nowrap;
    }
  `;
  (doc.head ?? doc.documentElement)?.appendChild(style);
}

function createSvgIcon(doc: Document, pathD: string, size = 16): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", pathD);
  svg.appendChild(path);
  return svg;
}

function closeLegacyModelMenu(doc: Document): void {
  const backdrop = doc.querySelector<HTMLElement>(".cdk-overlay-backdrop");
  if (backdrop) {
    backdrop.click();
    return;
  }
  try {
    doc.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
  } catch {
    /* ignore */
  }
}

function pruneOrphanedSubmenuWraps(doc: Document): void {
  const wraps = Array.from(doc.querySelectorAll<HTMLElement>(`[${SUBMENU_WRAP_ATTR}="1"]`));
  for (const wrap of wraps) {
    const subId = wrap.getAttribute("data-ggpp-sub-id");
    if (!subId) {
      wrap.remove();
      continue;
    }
    const owner = doc.querySelector(`[${TRIGGER_ITEM_ATTR}="1"][aria-controls="${subId}"]`);
    if (!owner) {
      wrap.remove();
    }
  }
}

export function syncLegacyTaskThinkingTriggerBadge(
  doc: Document | null | undefined,
  opts: { enabled: boolean; activeLevel: number; windowObj?: any },
): boolean {
  if (!doc || typeof doc.querySelectorAll !== "function") return false;
  const buttons = Array.from(doc.querySelectorAll<HTMLElement>(MODE_BUTTON_SEL));
  if (!buttons.length) return false;

  const taskActive = opts.enabled && isLegacyTaskModeActive(doc);
  const normLevel = normalizeLegacyActiveLevel(opts.activeLevel);
  const levelKey = legacyLevelNumToKey(normLevel);
  const copy = buildLegacyThinkingCopy(detectLegacyLocale(doc, opts.windowObj));
  const activeOption = copy.options.find((o) => o.level === normLevel) ?? copy.options[2];

  if (taskActive) ensureLegacyStyle(doc);

  for (const btn of buttons) {
    const existingBadge = btn.querySelector<HTMLElement>(`[${BADGE_ATTR}="1"]`);
    if (!taskActive) {
      if (btn.hasAttribute(TRIGGER_LEVEL_ATTR)) btn.removeAttribute(TRIGGER_LEVEL_ATTR);
      existingBadge?.remove();
      continue;
    }

    if (btn.getAttribute(TRIGGER_LEVEL_ATTR) !== levelKey) {
      btn.setAttribute(TRIGGER_LEVEL_ATTR, levelKey);
    }

    // Match native Gemini UX: show explicit badge for Medium/High; omit visual badge for Low.
    if (normLevel === 1) {
      existingBadge?.remove();
      continue;
    }

    const badge = existingBadge ?? doc.createElement("span");
    if (!existingBadge) {
      badge.setAttribute(BADGE_ATTR, "1");
      badge.className = "ggpp-tt-legacy-badge";
      const labelHost =
        btn.querySelector<HTMLElement>("[data-test-id='logo-pill-label-container']") ??
        btn.querySelector<HTMLElement>(".mdc-button__label") ??
        btn;
      const chevron = labelHost.querySelector<HTMLElement>(
        "gem-icon, mat-icon, [data-ggpp-ms-chevron='1'], svg",
      );
      if (chevron && chevron.parentElement === labelHost) {
        labelHost.insertBefore(badge, chevron);
      } else {
        labelHost.appendChild(badge);
      }
    }
    if (badge.textContent !== activeOption.title) {
      badge.textContent = activeOption.title;
    }
  }
  return taskActive;
}

function updateInjectedSubmenuState(
  triggerItem: HTMLElement,
  subMenu: HTMLElement | null,
  activeLevel: LegacyThinkingLevelNum,
  copy: LegacyThinkingCopy,
): void {
  const activeOpt = copy.options.find((o) => o.level === activeLevel) ?? copy.options[2];
  const currentSpan = triggerItem.querySelector<HTMLElement>(".ggpp-tt-legacy-trigger-current");
  if (currentSpan && currentSpan.textContent !== activeOpt.title) {
    currentSpan.textContent = activeOpt.title;
  }
  if (!subMenu) return;
  const radios = Array.from(subMenu.querySelectorAll<HTMLElement>(`gem-menu-item[${LEVEL_ATTR}]`));
  for (const r of radios) {
    const lvl = Number(r.getAttribute(LEVEL_ATTR));
    const checked = lvl === activeLevel;
    const nextStr = checked ? "true" : "false";
    if (r.getAttribute("aria-checked") !== nextStr) {
      r.setAttribute("aria-checked", nextStr);
    }
    r.classList.toggle("selected", checked);
  }
}

function positionFixedSubmenu(
  wrap: HTMLElement,
  triggerItem: HTMLElement,
  outerMenu: HTMLElement,
  winObj?: any,
): void {
  try {
    const winW = winObj?.innerWidth ?? (typeof window !== "undefined" ? window.innerWidth : 1280);
    const winH = winObj?.innerHeight ?? (typeof window !== "undefined" ? window.innerHeight : 800);
    const trigRect = triggerItem.getBoundingClientRect();
    const menuRect = outerMenu.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    const subW = wrapRect.width > 0 ? wrapRect.width : 220;
    const subH = wrapRect.height > 0 ? wrapRect.height : 170;

    let left = menuRect.right + 6;
    if (left + subW > winW - 8) {
      left = Math.max(8, menuRect.left - subW - 6);
    }
    let top = trigRect.top - 6;
    if (top + subH > winH - 8) {
      top = Math.max(8, winH - subH - 8);
    }
    if (top < 8) top = 8;

    wrap.style.left = `${Math.round(left)}px`;
    wrap.style.top = `${Math.round(top)}px`;
  } catch {
    /* ignore in stub test DOMs */
  }
}

export function syncLegacyTaskThinkingSubmenu(
  doc: Document | null | undefined,
  opts: LegacyTaskSubmenuSyncOptions,
): boolean {
  if (!doc || typeof doc.querySelectorAll !== "function") return false;
  pruneOrphanedSubmenuWraps(doc);

  const taskActive = opts.enabled && isLegacyTaskModeActive(doc);
  syncLegacyTaskThinkingTriggerBadge(doc, {
    enabled: opts.enabled,
    activeLevel: opts.activeLevel,
    windowObj: opts.windowObj,
  });

  if (!taskActive) {
    for (const injected of Array.from(doc.querySelectorAll(`[${TRIGGER_ITEM_ATTR}="1"], [${SUBMENU_WRAP_ATTR}="1"]`))) {
      injected.remove();
    }
    return false;
  }

  const normLevel = normalizeLegacyActiveLevel(opts.activeLevel);
  const copy = buildLegacyThinkingCopy(detectLegacyLocale(doc, opts.windowObj));
  let injectedOrSynced = false;

  const menus = Array.from(doc.querySelectorAll<HTMLElement>("gem-menu[role='menu'], gem-menu"));
  for (const menu of menus) {
    if (menu.getAttribute(SUBMENU_ATTR) === "1") continue;
    if (!menu.querySelector(MODEL_OPTION_SEL)) continue;
    // Skip if Gemini already rendered a native `Thinking level` submenu item
    const nativeTrigger = menu.querySelector(
      `gem-menu-item[value='thinking_level']:not([${TRIGGER_ITEM_ATTR}='1'])`,
    );
    if (nativeTrigger) {
      const oldTrig = menu.querySelector<HTMLElement>(`[${TRIGGER_ITEM_ATTR}="1"]`);
      const oldId = oldTrig?.getAttribute("aria-controls");
      if (oldId) doc.getElementById?.(oldId)?.closest?.(`[${SUBMENU_WRAP_ATTR}="1"]`)?.remove();
      oldTrig?.remove();
      continue;
    }

    ensureLegacyStyle(doc);
    let triggerItem = menu.querySelector<HTMLElement>(`[${TRIGGER_ITEM_ATTR}="1"]`);
    if (triggerItem) {
      const subId = triggerItem.getAttribute("aria-controls");
      const existingSub = subId ? doc.getElementById?.(subId) : null;
      updateInjectedSubmenuState(triggerItem, existingSub, normLevel, copy);
      injectedOrSynced = true;
      continue;
    }

    const subId = `ggpp-tt-legacy-sub-${++submenuSeq}`;

    triggerItem = doc.createElement("gem-menu-item");
    triggerItem.setAttribute("value", "thinking_level");
    triggerItem.setAttribute("role", "menuitem");
    triggerItem.setAttribute("tabindex", "-1");
    triggerItem.setAttribute("aria-haspopup", "true");
    triggerItem.setAttribute("aria-expanded", "false");
    triggerItem.setAttribute("aria-controls", subId);
    triggerItem.setAttribute(TRIGGER_ITEM_ATTR, "1");
    triggerItem.className = "ggpp-tt-legacy-trigger";

    const leadingSpacer = doc.createElement("span");
    leadingSpacer.className = "ggpp-tt-legacy-leading";

    const labelEl = doc.createElement("span");
    labelEl.className = "ggpp-tt-legacy-trigger-label";
    labelEl.textContent = copy.headerTitle;

    const arrowWrap = doc.createElement("span");
    arrowWrap.className = "ggpp-tt-legacy-trigger-arrow";
    arrowWrap.appendChild(createSvgIcon(doc, "M10 17l5-5-5-5", 16));

    triggerItem.appendChild(leadingSpacer);
    triggerItem.appendChild(labelEl);
    triggerItem.appendChild(arrowWrap);

    const wrap = doc.createElement("div");
    wrap.className = "submenu-container ggpp-tt-legacy-submenu-wrap";
    wrap.setAttribute(SUBMENU_WRAP_ATTR, "1");
    wrap.setAttribute("data-ggpp-sub-id", subId);
    wrap.hidden = true;

    const subMenu = doc.createElement("gem-menu");
    subMenu.id = subId;
    subMenu.setAttribute("role", "menu");
    subMenu.setAttribute(SUBMENU_ATTR, "1");
    subMenu.setAttribute("data-ggpp-thinking-submenu", "1");
    subMenu.className = "ggpp-tt-legacy-submenu";
    try {
      const outerCs = (opts.windowObj ?? (typeof window !== "undefined" ? window : null))?.getComputedStyle?.(menu);
      if (outerCs?.backgroundColor && outerCs.backgroundColor !== "rgba(0, 0, 0, 0)") {
        subMenu.style.backgroundColor = outerCs.backgroundColor;
      }
      if (outerCs?.color) {
        subMenu.style.color = outerCs.color;
      }
    } catch {
      /* ignore in stub test DOMs */
    }

    for (const opt of copy.options) {
      const item = doc.createElement("gem-menu-item");
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("tabindex", "-1");
      item.setAttribute(LEVEL_ATTR, String(opt.level));
      item.setAttribute("aria-checked", opt.level === normLevel ? "true" : "false");
      if (opt.level === normLevel) item.classList.add("selected");

      const checkEl = doc.createElement("span");
      checkEl.className = "ggpp-tt-legacy-opt-check";
      checkEl.appendChild(createSvgIcon(doc, "M5 13l4 4L19 7", 16));

      const textCol = doc.createElement("div");
      textCol.className = "ggpp-tt-legacy-opt-text";
      const titleEl = doc.createElement("span");
      titleEl.className = "ggpp-tt-legacy-opt-title";
      titleEl.textContent = opt.title;
      const descEl = doc.createElement("span");
      descEl.className = "ggpp-tt-legacy-opt-desc";
      descEl.textContent = opt.description;
      textCol.appendChild(titleEl);
      textCol.appendChild(descEl);

      item.appendChild(checkEl);
      item.appendChild(textCol);

      item.addEventListener("click", (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        opts.onSelectLevel(opt.level);
        updateInjectedSubmenuState(triggerItem!, subMenu, opt.level, copy);
        wrap.hidden = true;
        triggerItem!.setAttribute("aria-expanded", "false");
        wrap.remove();
        closeLegacyModelMenu(doc);
      });

      subMenu.appendChild(item);
    }

    wrap.appendChild(subMenu);
    // Mount flyout directly on document.body (outside `.popover-menu { overflow: auto }`) so it is never clipped.
    (doc.body ?? doc.documentElement).appendChild(wrap);

    let closeTimer: ReturnType<typeof setTimeout> | null = null;
    const cancelClose = () => {
      if (closeTimer !== null) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
    };
    const openSubmenu = () => {
      cancelClose();
      if (!triggerItem!.isConnected) {
        wrap.remove();
        return;
      }
      if (!wrap.isConnected) {
        (doc.body ?? doc.documentElement).appendChild(wrap);
      }
      wrap.hidden = false;
      triggerItem!.setAttribute("aria-expanded", "true");
      positionFixedSubmenu(wrap, triggerItem!, menu, opts.windowObj);
    };
    const scheduleClose = () => {
      cancelClose();
      closeTimer = setTimeout(() => {
        wrap.hidden = true;
        triggerItem!.setAttribute("aria-expanded", "false");
      }, 150);
    };

    triggerItem.addEventListener("pointerenter", openSubmenu);
    triggerItem.addEventListener("mouseover", openSubmenu);
    triggerItem.addEventListener("pointerleave", scheduleClose);
    wrap.addEventListener("pointerenter", cancelClose);
    wrap.addEventListener("pointerleave", scheduleClose);
    triggerItem.addEventListener("click", (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      if (wrap.hidden) openSubmenu();
      else {
        wrap.hidden = true;
        triggerItem!.setAttribute("aria-expanded", "false");
      }
    });
    triggerItem.addEventListener("keydown", (ev: KeyboardEvent) => {
      if (ev.key === "ArrowRight" || ev.key === "Enter" || ev.key === " ") {
        ev.stopPropagation();
        ev.preventDefault();
        openSubmenu();
      } else if (ev.key === "ArrowLeft" || ev.key === "Escape") {
        wrap.hidden = true;
        triggerItem!.setAttribute("aria-expanded", "false");
      }
    });

    menu.appendChild(triggerItem);
    injectedOrSynced = true;
  }

  return injectedOrSynced;
}

export function cleanupLegacyTaskThinkingUi(doc: Document | null | undefined): void {
  if (!doc || typeof doc.querySelectorAll !== "function") return;
  for (const el of Array.from(
    doc.querySelectorAll(`[${TRIGGER_ITEM_ATTR}="1"], [${SUBMENU_WRAP_ATTR}="1"], [${BADGE_ATTR}="1"]`),
  )) {
    el.remove();
  }
  for (const btn of Array.from(doc.querySelectorAll<HTMLElement>(MODE_BUTTON_SEL))) {
    if (btn.hasAttribute(TRIGGER_LEVEL_ATTR)) btn.removeAttribute(TRIGGER_LEVEL_ATTR);
  }
  doc.getElementById?.(STYLE_ID)?.remove();
}
