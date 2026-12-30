/**
 * Legacy Angular UI (`gem-menu` / `chat-spark-toggle`) Task-mode Thinking level submenu restoration.
 *
 * Neon Island restores the Task-mode Thinking level submenu via Relay Store (`taskThinkingSubmenu.ts`).
 * Legacy Angular UI does not have a Relay Store and omits `<gem-menu-item value="thinking_level">`
 * whenever `chat-spark-toggle` is in Task mode (`data-value="40"`).
 *
 * This module injects a native-styled `Thinking level` submenu (`Low` / `Medium` / `High`) into
 * Legacy Angular's Task-mode `<gem-menu>` and displays the active level badge on the model picker
 * trigger button (`bard-mode-menu-button`) without using `innerHTML` (TrustedHTML CSP safe).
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
const SUBMENU_ATTR = "data-ggpp-task-thinking-submenu";
const LEVEL_ATTR = "data-ggpp-task-thinking-level";
const BADGE_ATTR = "data-ggpp-task-thinking-badge";
const TRIGGER_LEVEL_ATTR = "data-ggpp-thinking-level";
const MODEL_OPTION_SEL = "[data-test-id^='bard-mode-option-'], [data-testid^='bard-mode-option-']";
const MODE_BUTTON_SEL = "[data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button']";
const SVG_NS = "http://www.w3.org/2000/svg";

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

/**
 * Detect whether Legacy Angular UI is currently in Task mode via `chat-spark-toggle`.
 * Returns `false` in Chat mode (`data-value="0"`) or on Neon Island (no `chat-spark-toggle`).
 */
export function isLegacyTaskModeActive(doc: Document | null | undefined): boolean {
  if (!doc || typeof doc.querySelector !== "function") return false;
  const toggle = doc.querySelector("chat-spark-toggle");
  if (!toggle) return false;
  const taskSeg = toggle.querySelector("gem-segmented-button[data-value='40']");
  if (!taskSeg) return false;
  if (taskSeg.classList?.contains("gem-segmented-button-selected")) return true;
  const taskBtn = taskSeg.querySelector("button");
  if (taskBtn?.getAttribute("aria-pressed") === "true" || taskBtn?.getAttribute("aria-checked") === "true") {
    return true;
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
      font-size: 0.85em;
      font-weight: 500;
      opacity: 0.78;
      line-height: 1;
      pointer-events: none;
    }
    gem-menu-item[${TRIGGER_ITEM_ATTR}="1"] {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 14px;
      min-height: 44px;
      box-sizing: border-box;
      cursor: pointer;
      user-select: none;
      border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent);
      margin-top: 4px;
      border-radius: 8px;
      color: var(--gem-sys-color--on-surface, inherit);
      font-size: 14px;
      line-height: 20px;
    }
    gem-menu-item[${TRIGGER_ITEM_ATTR}="1"]:hover,
    gem-menu-item[${TRIGGER_ITEM_ATTR}="1"][aria-expanded="true"] {
      background: var(--gem-sys-color--surface-container-highest, color-mix(in srgb, currentColor 8%, transparent));
    }
    .ggpp-tt-legacy-trigger-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      width: 100%;
      pointer-events: none;
    }
    .ggpp-tt-legacy-trigger-label {
      font-weight: 500;
      white-space: nowrap;
    }
    .ggpp-tt-legacy-trigger-right {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      color: var(--gem-sys-color--on-surface-variant, color-mix(in srgb, currentColor 70%, transparent));
      font-size: 12px;
      white-space: nowrap;
    }
    .ggpp-tt-legacy-submenu-wrap {
      position: absolute;
      top: -6px;
      left: calc(100% + 6px);
      z-index: 1002;
    }
    .ggpp-tt-legacy-submenu-wrap[data-side="left"] {
      left: auto;
      right: calc(100% + 6px);
    }
    .ggpp-tt-legacy-submenu-wrap[hidden] {
      display: none !important;
    }
    gem-menu[${SUBMENU_ATTR}="1"] {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 210px;
      padding: 6px;
      border-radius: 14px;
      background: var(--gem-sys-color--surface-container, #1e1f20);
      color: var(--gem-sys-color--on-surface, #e3e3e3);
      border: 1px solid color-mix(in srgb, currentColor 12%, transparent);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
      box-sizing: border-box;
    }
    gem-menu[${SUBMENU_ATTR}="1"] gem-menu-item[${LEVEL_ATTR}] {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 8px 12px !important;
      border-radius: 10px;
      cursor: pointer;
      user-select: none;
      min-width: 0;
      box-sizing: border-box;
    }
    gem-menu[${SUBMENU_ATTR}="1"] gem-menu-item[${LEVEL_ATTR}]:hover {
      background: var(--gem-sys-color--surface-container-highest, color-mix(in srgb, currentColor 8%, transparent));
    }
    gem-menu[${SUBMENU_ATTR}="1"] gem-menu-item[${LEVEL_ATTR}][aria-checked="true"] {
      background: var(--gem-sys-color--secondary-container, color-mix(in srgb, currentColor 12%, transparent));
    }
    .ggpp-tt-legacy-opt-text {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }
    .ggpp-tt-legacy-opt-title {
      font-size: 14px;
      font-weight: 500;
      line-height: 18px;
      white-space: nowrap;
    }
    .ggpp-tt-legacy-opt-desc {
      font-size: 12px;
      line-height: 16px;
      color: var(--gem-sys-color--on-surface-variant, color-mix(in srgb, currentColor 68%, transparent));
      white-space: nowrap;
    }
    .ggpp-tt-legacy-opt-check {
      flex: none;
      width: 16px;
      height: 16px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      opacity: 0;
    }
    gem-menu[${SUBMENU_ATTR}="1"] gem-menu-item[${LEVEL_ATTR}][aria-checked="true"] .ggpp-tt-legacy-opt-check {
      opacity: 1;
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
        btn.querySelector<HTMLElement>(".mdc-button__label, [data-test-id='logo-pill-label-container']") ?? btn;
      const chevron = labelHost.querySelector<HTMLElement>(
        "mat-icon, gem-icon, [data-ggpp-ms-chevron='1'], svg",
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
  activeLevel: LegacyThinkingLevelNum,
  copy: LegacyThinkingCopy,
): void {
  const activeOpt = copy.options.find((o) => o.level === activeLevel) ?? copy.options[2];
  const currentSpan = triggerItem.querySelector<HTMLElement>(".ggpp-tt-legacy-trigger-current");
  if (currentSpan && currentSpan.textContent !== activeOpt.title) {
    currentSpan.textContent = activeOpt.title;
  }
  const radios = Array.from(triggerItem.querySelectorAll<HTMLElement>(`gem-menu-item[${LEVEL_ATTR}]`));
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

export function syncLegacyTaskThinkingSubmenu(
  doc: Document | null | undefined,
  opts: LegacyTaskSubmenuSyncOptions,
): boolean {
  if (!doc || typeof doc.querySelectorAll !== "function") return false;
  const taskActive = opts.enabled && isLegacyTaskModeActive(doc);
  syncLegacyTaskThinkingTriggerBadge(doc, {
    enabled: opts.enabled,
    activeLevel: opts.activeLevel,
    windowObj: opts.windowObj,
  });

  if (!taskActive) {
    for (const injected of Array.from(doc.querySelectorAll(`[${TRIGGER_ITEM_ATTR}="1"]`))) {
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
      menu.querySelector(`[${TRIGGER_ITEM_ATTR}="1"]`)?.remove();
      continue;
    }

    ensureLegacyStyle(doc);
    let triggerItem = menu.querySelector<HTMLElement>(`[${TRIGGER_ITEM_ATTR}="1"]`);
    if (triggerItem) {
      updateInjectedSubmenuState(triggerItem, normLevel, copy);
      injectedOrSynced = true;
      continue;
    }

    triggerItem = doc.createElement("gem-menu-item");
    triggerItem.setAttribute("value", "thinking_level");
    triggerItem.setAttribute("role", "menuitem");
    triggerItem.setAttribute("tabindex", "-1");
    triggerItem.setAttribute("aria-haspopup", "true");
    triggerItem.setAttribute("aria-expanded", "false");
    triggerItem.setAttribute(TRIGGER_ITEM_ATTR, "1");
    triggerItem.className = "ggpp-tt-legacy-trigger";

    const row = doc.createElement("div");
    row.className = "ggpp-tt-legacy-trigger-row";

    const labelEl = doc.createElement("span");
    labelEl.className = "ggpp-tt-legacy-trigger-label";
    labelEl.textContent = copy.headerTitle;

    const rightEl = doc.createElement("span");
    rightEl.className = "ggpp-tt-legacy-trigger-right";

    const currentEl = doc.createElement("span");
    currentEl.className = "ggpp-tt-legacy-trigger-current";
    currentEl.textContent = (copy.options.find((o) => o.level === normLevel) ?? copy.options[2]).title;

    const arrowSvg = createSvgIcon(doc, "M9 6l6 6-6 6", 15);
    rightEl.appendChild(currentEl);
    rightEl.appendChild(arrowSvg);

    row.appendChild(labelEl);
    row.appendChild(rightEl);
    triggerItem.appendChild(row);

    const wrap = doc.createElement("div");
    wrap.className = "submenu-container ggpp-tt-legacy-submenu-wrap";
    wrap.hidden = true;

    const subMenu = doc.createElement("gem-menu");
    subMenu.setAttribute("role", "menu");
    subMenu.setAttribute(SUBMENU_ATTR, "1");
    subMenu.setAttribute("data-ggpp-thinking-submenu", "1");
    subMenu.className = "ggpp-tt-legacy-submenu";

    for (const opt of copy.options) {
      const item = doc.createElement("gem-menu-item");
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("tabindex", "-1");
      item.setAttribute(LEVEL_ATTR, String(opt.level));
      item.setAttribute("aria-checked", opt.level === normLevel ? "true" : "false");
      if (opt.level === normLevel) item.classList.add("selected");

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

      const checkEl = doc.createElement("span");
      checkEl.className = "ggpp-tt-legacy-opt-check";
      checkEl.appendChild(createSvgIcon(doc, "M5 13l4 4L19 7", 15));

      item.appendChild(textCol);
      item.appendChild(checkEl);

      item.addEventListener("click", (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        opts.onSelectLevel(opt.level);
        updateInjectedSubmenuState(triggerItem!, opt.level, copy);
        wrap.hidden = true;
        triggerItem!.setAttribute("aria-expanded", "false");
        closeLegacyModelMenu(doc);
      });

      subMenu.appendChild(item);
    }

    wrap.appendChild(subMenu);
    triggerItem.appendChild(wrap);

    let closeTimer: ReturnType<typeof setTimeout> | null = null;
    const cancelClose = () => {
      if (closeTimer !== null) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
    };
    const openSubmenu = () => {
      cancelClose();
      wrap.hidden = false;
      triggerItem!.setAttribute("aria-expanded", "true");
      try {
        const rect = menu.getBoundingClientRect();
        const winW = opts.windowObj?.innerWidth ?? (typeof window !== "undefined" ? window.innerWidth : 1280);
        if (rect.width > 0 && rect.right + 230 > winW) {
          wrap.setAttribute("data-side", "left");
        } else {
          wrap.removeAttribute("data-side");
        }
      } catch {
        /* ignore in test DOM */
      }
    };
    const scheduleClose = () => {
      cancelClose();
      closeTimer = setTimeout(() => {
        wrap.hidden = true;
        triggerItem!.setAttribute("aria-expanded", "false");
      }, 140);
    };

    triggerItem.addEventListener("pointerenter", openSubmenu);
    triggerItem.addEventListener("mouseover", openSubmenu);
    triggerItem.addEventListener("pointerleave", scheduleClose);
    wrap.addEventListener("pointerenter", cancelClose);
    wrap.addEventListener("pointerleave", scheduleClose);
    triggerItem.addEventListener("click", (ev) => {
      if ((ev.target as Element | null)?.closest?.(`gem-menu[${SUBMENU_ATTR}="1"]`)) return;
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
  for (const el of Array.from(doc.querySelectorAll(`[${TRIGGER_ITEM_ATTR}="1"], [${BADGE_ATTR}="1"]`))) {
    el.remove();
  }
  for (const btn of Array.from(doc.querySelectorAll<HTMLElement>(MODE_BUTTON_SEL))) {
    if (btn.hasAttribute(TRIGGER_LEVEL_ATTR)) btn.removeAttribute(TRIGGER_LEVEL_ATTR);
  }
  doc.getElementById?.(STYLE_ID)?.remove();
}
