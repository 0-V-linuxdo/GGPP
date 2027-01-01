import { definePlugin } from "../../shims/types";
import { isStreamingOrEditorNode } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";

export const CLEANER_PROMO_ATTR = "data-ggpp-cleaner-promo";
export const CLEANER_LOCKED_MODEL_ATTR = "data-ggpp-cleaner-locked-model";
export const CLEANER_KEEP_ATTR = "data-ggpp-cleaner-keep";
export const CLEANER_UPGRADE_WRAP_ATTR = "data-ggpp-cleaner-upgrade-wrap";
export const CLEANER_PROMO_WRAP_ATTR = "data-ggpp-cleaner-promo-wrap";
export const CLEANER_GETAPP_WRAP_ATTR = "data-ggpp-cleaner-getapp-wrap";
export const CLEANER_LOCKED_WRAP_ATTR = "data-ggpp-cleaner-locked-wrap";

const SAFE_CONTAINER_GUARD =
  `:not(:is(user-query, [data-test-id='user-query'], [data-testid='user-query'], model-response, [data-test-id='model-response'], [data-testid='model-response'], [data-testid='chat-split-layout'], [data-test-id='chat-split-layout'], [data-header-mode], [data-chat-island-root], [data-chat-container], [data-chat-composer-dock], [data-sidenav-island-root], chat-spark-toggle, [role='tablist'], [role='tab'])):not([${CLEANER_KEEP_ATTR}='1'])`;

const RULES = {
  hideUpgrade: [
    "[data-test-id='desktop-upgrade-tier2-button']",
    `[data-test-id*='upgrade' i]${SAFE_CONTAINER_GUARD}`,
    `[data-test-id*='upsell' i]${SAFE_CONTAINER_GUARD}`,
    `[data-testid*='upgrade' i]${SAFE_CONTAINER_GUARD}`,
    `[data-testid*='upsell' i]${SAFE_CONTAINER_GUARD}`,
    "top-bar-actions .buttons-container.adv-upsell",
    `:is(top-bar-actions, header, [data-header-mode], [data-testid='chat-mobile-header'], side-navigation-content, [data-sidenav-island-root], [data-test-id='side-nav'], .cdk-overlay-container, [data-base-ui-portal], [data-floating-ui-portal]) :is(div, span)[${CLEANER_UPGRADE_WRAP_ATTR}='1']${SAFE_CONTAINER_GUARD}`,
  ],
  hidePromoGreeting: [
    `new-model-promo-greeting:not([${CLEANER_KEEP_ATTR}='1'])`,
    "new-model-promo-greeting .greeting-container > :not(.ggpp-greeting)",
    `[data-test-id*='promo-greeting' i]${SAFE_CONTAINER_GUARD}`,
    `[data-testid*='promo-greeting' i]${SAFE_CONTAINER_GUARD}`,
    `[data-test-id*='zero-state-promo' i]${SAFE_CONTAINER_GUARD}`,
    `[data-testid*='zero-state-promo' i]${SAFE_CONTAINER_GUARD}`,
    `[data-test-id*='home-promo' i]${SAFE_CONTAINER_GUARD}`,
    `[data-testid*='home-promo' i]${SAFE_CONTAINER_GUARD}`,
    `[data-test-id*='new-model-promo' i]${SAFE_CONTAINER_GUARD}`,
    `[data-testid*='new-model-promo' i]${SAFE_CONTAINER_GUARD}`,
    `:is([data-chat-island-root], [data-chat-container])[data-ggpp-zero-state='1'] :is([data-testid*='promo' i], [data-test-id*='promo' i])${SAFE_CONTAINER_GUARD}`,
    `[${CLEANER_PROMO_ATTR}='1']`,
    `:is(modular-zero-state, [data-chat-island-root], [data-chat-container]) :is(div, span)[${CLEANER_PROMO_WRAP_ATTR}='1']${SAFE_CONTAINER_GUARD}:not([data-chat-island-root]):not([data-chat-container])`,
  ],
  hideGetApp: [
    "desktop-get-app-button",
    "[data-test-id='desktop-get-app-button']",
    "[data-testid='desktop-get-app-button']",
    `:is(top-bar-actions, header, [data-header-mode], [data-testid='chat-mobile-header'], side-navigation-content, [data-sidenav-island-root], [data-test-id='side-nav'], .cdk-overlay-container, [data-base-ui-portal], [data-floating-ui-portal]) :is(div, span)[${CLEANER_GETAPP_WRAP_ATTR}='1']${SAFE_CONTAINER_GUARD}`,
  ],
  hideBanners: [
    "remy-access-restricted-banner",
    "condensed-tos-disclaimer",
    `[data-test-id*='promo' i]${SAFE_CONTAINER_GUARD}`,
    `[data-testid*='promo' i]${SAFE_CONTAINER_GUARD}`,
    ".promo-banner",
  ],
  hideLockedModels: [
    "[data-test-id^='bard-mode-option-'][data-test-id*='upsell' i]",
    "[data-testid^='bard-mode-option-'][data-testid*='upsell' i]",
    "[data-test-id^='bard-mode-option-'][aria-haspopup='dialog']",
    "[data-testid^='bard-mode-option-'][aria-haspopup='dialog']",
    "[data-test-id^='bard-mode-option-']:has([data-test-id*='upsell' i], [fonticon='lock'])",
    "[data-test-id^='bard-mode-option-'][aria-disabled='true']",
    "[data-testid^='bard-mode-option-'][aria-disabled='true']",
    "[role='menu'] :is([role='menuitemradio'], [role='menuitem']):has([data-test-id*='upsell' i], [data-testid*='upsell' i], [fonticon='lock'], [data-mat-icon-name='lock'])",
    "[role='menu'] :is([role='menuitemradio'], [role='menuitem'])[aria-disabled='true']:has([data-test-id*='mode' i], [data-testid*='mode' i], [data-test-id*='model' i], [data-testid*='model' i])",
    `[${CLEANER_LOCKED_MODEL_ATTR}='1']`,
    `:is(.cdk-overlay-container, .cdk-overlay-popover, [data-base-ui-portal], [data-floating-ui-portal], [role='menu'], gem-menu, .mat-mdc-menu-panel) :is(div, span, li)[${CLEANER_LOCKED_WRAP_ATTR}='1']:not([role='menu']):not([data-chat-island-root]):not([data-chat-composer-dock])`,
  ],
};

const MENU_CONTAINER_SEL = "[role='menu'], [role='listbox'], gem-menu, .mat-mdc-menu-panel";
const MODEL_ITEM_SEL = "[role='menuitemradio'], [role='menuitem'], [data-test-id^='bard-mode-option-']";
const ISLAND_HOME_ROOT_SEL = "[data-chat-island-root], [data-chat-container]";
const TURN_SEL = "[data-test-id='user-query'], [data-testid='user-query'], [data-test-id='model-response'], [data-testid='model-response'], user-query, model-response";
const PROTECTED_DESCENDANT_SEL =
  ".ggpp-greeting, [data-chat-composer-dock], input-container, [data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button'], chat-spark-toggle, [role='tablist'], [role='tab'], [data-test-id='user-query'], [data-testid='user-query'], [data-test-id='model-response'], [data-testid='model-response'], user-query, model-response";

const PROMO_TESTID_RE = /(?:promo|announcement|whats[-_]?new|new[-_]?model[-_]?promo|zero[-_]?state[-_]?promo|home[-_]?promo|upsell|upgrade[-_]?banner)/i;
const PROMO_CTA_RE = /\b(?:let'?s\s+go|try\s+now|try\s+gemini|get\s+started|upgrade|learn\s+more)\b|立即體?驗|立即体验|開始使用|开始使用|升級|升级/i;
const NON_MODEL_LOCK_LABEL_RE = /^(?:lock|privacy|security|password|鎖定|锁定|隱私|隐私|安全)$/i;

function normalizeText(value: string | null | undefined): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

const GGPP_OWNED_CONTAINER_SEL =
  "#ggpp-layer, [data-ggpp-own], .ggpp-modal, .ggpp-backdrop, .ggpp-menu, .ggpp-native-flyout, .ggpp-native-item, .ggpp-rmc-moved-item";

function isGgppOwned(el: Element): boolean {
  const tag = (el.tagName ?? "").toLowerCase();
  if (tag === "html" || tag === "body") return false;
  const cls = typeof el.className === "string" ? el.className : "";
  if (/\bggpp-(?!rmc-|smc-row\b|smc-has-trail\b)/.test(cls)) return true;
  if (el.closest?.(GGPP_OWNED_CONTAINER_SEL)) return true;
  let cur = el.parentElement;
  while (cur) {
    const t = (cur.tagName ?? "").toLowerCase();
    if (t === "body" || t === "html") break;
    const c = typeof cur.className === "string" ? cur.className : "";
    if (/\bggpp-(?!rmc-|smc-)/.test(c)) return true;
    cur = cur.parentElement;
  }
  return false;
}

/** Detect legacy `[fonticon="lock"]` or Island UI Material Symbols `<span>lock</span>`. */
export function hasLockIcon(el: Element | null | undefined): boolean {
  if (!el) return false;
  const direct = (el.getAttribute?.("fonticon") ?? el.getAttribute?.("data-mat-icon-name") ?? "").trim().toLowerCase();
  if (direct === "lock" || direct === "lock_outline") return true;
  if (el.querySelector?.("[fonticon='lock'], [data-mat-icon-name='lock'], [fonticon='lock_outline'], [data-mat-icon-name='lock_outline']")) {
    return true;
  }
  const icons = el.querySelectorAll ? Array.from(el.querySelectorAll("span, i, mat-icon")) : [];
  for (const node of icons) {
    if (typeof node.childElementCount === "number" && node.childElementCount > 0) continue;
    const text = normalizeText(node.textContent).toLowerCase();
    if (text === "lock" || text === "lock_outline") return true;
  }
  return false;
}

function stripLockToken(text: string): string {
  return normalizeText(text.replace(/\block(?:_outline)?\b/gi, " "));
}

/** Check whether a model picker menu item is upgrade-gated / locked in Angular or Island UI. */
export function isLockedModelMenuItem(el: Element | null | undefined): boolean {
  if (!el || typeof el.matches !== "function") return false;
  if (isGgppOwned(el)) return false;
  if (!el.matches(MODEL_ITEM_SEL)) return false;
  if (el.getAttribute?.("aria-haspopup") === "menu") return false;

  const testId = (el.getAttribute?.("data-test-id") ?? el.getAttribute?.("data-testid") ?? "").trim().toLowerCase();
  const hasUpsell =
    testId.includes("upsell") ||
    !!el.querySelector?.("[data-test-id*='upsell' i], [data-testid*='upsell' i]");
  const lockedIcon = hasLockIcon(el);

  if (testId.startsWith("bard-mode-option-")) {
    return (
      lockedIcon ||
      hasUpsell ||
      el.getAttribute?.("aria-disabled") === "true" ||
      el.getAttribute?.("aria-haspopup") === "dialog"
    );
  }

  if (el.matches("[role='menuitemradio']")) {
    return lockedIcon || hasUpsell || el.getAttribute?.("aria-disabled") === "true";
  }

  if (el.matches("[role='menuitem']")) {
    if (el.closest?.("#at-mentions-v2-panel, .at-mentions-v2-panel, .at-mentions-menu-redesign-panel, at-mentions-menu, at-mention-menu, mention-menu")) return false;
    const menu = el.closest?.(MENU_CONTAINER_SEL);
    if (!menu) return false;
    if (hasUpsell) return true;
    if (!lockedIcon) return false;
    const isModelMenu = !!menu.querySelector?.(
      "[role='menuitemradio'], [data-test-id^='bard-mode-option-'], [data-testid*='model' i], [data-testid*='mode' i]",
    );
    if (isModelMenu) return true;
    const label = stripLockToken(el.textContent ?? "");
    return !!label && !NON_MODEL_LOCK_LABEL_RE.test(label);
  }

  return false;
}

/** Check whether an element inside Island UI home zero-state is a promotional greeting/banner. */
export function isIslandPromoGreeting(el: Element | null | undefined): boolean {
  if (!el || typeof el.matches !== "function") return false;
  if (isGgppOwned(el)) return false;
  if (el.matches(ISLAND_HOME_ROOT_SEL) || el.matches(PROTECTED_DESCENDANT_SEL)) return false;
  if (el.querySelector?.(PROTECTED_DESCENDANT_SEL)) return false;

  const homeRoot = el.closest?.(ISLAND_HOME_ROOT_SEL);
  if (!homeRoot) return false;
  if (homeRoot.querySelector?.(TURN_SEL)) return false;

  const testId = (el.getAttribute?.("data-test-id") ?? el.getAttribute?.("data-testid") ?? "").trim();
  if (testId && PROMO_TESTID_RE.test(testId)) return true;

  const role = (el.getAttribute?.("role") ?? "").trim().toLowerCase();
  const cls = typeof el.className === "string" ? el.className : "";
  const isPromoContainer =
    role === "banner" ||
    role === "region" ||
    /\b(?:promo|announcement|banner)\b/i.test(cls);

  if (isPromoContainer) {
    const text = normalizeText(el.textContent);
    if (text && PROMO_CTA_RE.test(text)) return true;
  }

  return false;
}

function markSingleChildWrapper(el: Element, attr: string, allowedTags: readonly string[]): void {
  const p = el.parentElement;
  if (!p) return;
  const tag = (p.tagName ?? "").toUpperCase();
  if (!allowedTags.includes(tag)) return;
  if (typeof p.childElementCount === "number" ? p.childElementCount !== 1 : (p.children?.length ?? 0) !== 1) return;
  if (p.getAttribute?.(attr) !== "1") p.setAttribute?.(attr, "1");
}

/** Mark ancestors of protected chat/composer/greeting nodes so wildcard promo/upgrade selectors never hide app chrome. */
export function markCleanerProtectedAncestors(root: ParentNode = document): void {
  if (!root || typeof root.querySelectorAll !== "function") return;
  for (const node of Array.from(root.querySelectorAll(PROTECTED_DESCENDANT_SEL))) {
    let cur = node.parentElement;
    while (cur) {
      const t = (cur.tagName ?? "").toUpperCase();
      if (t === "BODY" || t === "HTML") break;
      if (cur.getAttribute?.(CLEANER_KEEP_ATTR) !== "1") {
        cur.setAttribute?.(CLEANER_KEEP_ATTR, "1");
      }
      cur = cur.parentElement;
    }
  }
}

/** Mark guarded single-child wrappers for upgrade and get-app buttons without broad CSS `:has()` invalidation. */
export function markCleanerSingleChildWrappers(
  root: ParentNode = document,
  settings?: { hideUpgrade?: unknown; hideGetApp?: unknown; hidePromoGreeting?: unknown; hideBanners?: unknown },
): void {
  if (!root || typeof root.querySelectorAll !== "function") return;
  markCleanerProtectedAncestors(root);
  if (!settings || settings.hideUpgrade) {
    for (const el of Array.from(
      root.querySelectorAll(
        "[data-test-id='desktop-upgrade-tier2-button'], [data-test-id*='upgrade' i], [data-test-id*='upsell' i], [data-testid*='upgrade' i], [data-testid*='upsell' i]",
      ),
    )) {
      if (el.getAttribute?.(CLEANER_KEEP_ATTR) === "1") continue;
      const p = el.parentElement;
      if (p && p.getAttribute?.(CLEANER_KEEP_ATTR) !== "1") {
        markSingleChildWrapper(el, CLEANER_UPGRADE_WRAP_ATTR, ["DIV", "SPAN"]);
      }
    }
  }
  if (!settings || settings.hideGetApp) {
    for (const el of Array.from(
      root.querySelectorAll(
        "desktop-get-app-button, [data-test-id='desktop-get-app-button'], [data-testid='desktop-get-app-button']",
      ),
    )) {
      const p = el.parentElement;
      if (p && p.getAttribute?.(CLEANER_KEEP_ATTR) !== "1") {
        markSingleChildWrapper(el, CLEANER_GETAPP_WRAP_ATTR, ["DIV", "SPAN"]);
      }
    }
  }
}

/** Mark locked model items in open model menus so CSS hides them without leaving empty placeholders. */
export function markLockedModels(root: ParentNode = document): number {
  if (!root || typeof root.querySelectorAll !== "function") return 0;
  let count = 0;
  for (const item of Array.from(root.querySelectorAll(MODEL_ITEM_SEL))) {
    if (isLockedModelMenuItem(item)) {
      if (item.getAttribute(CLEANER_LOCKED_MODEL_ATTR) !== "1") {
        item.setAttribute(CLEANER_LOCKED_MODEL_ATTR, "1");
      }
      markSingleChildWrapper(item, CLEANER_LOCKED_WRAP_ATTR, ["DIV", "SPAN", "LI"]);
      count++;
    }
  }
  return count;
}

/** Mark Island UI home-screen promotional greeting banners so CSS hides them cleanly. */
export function markIslandPromoGreetings(root: ParentNode = document): number {
  if (!root || typeof root.querySelectorAll !== "function") return 0;
  markCleanerProtectedAncestors(root);
  let count = 0;
  const homes = Array.from(root.querySelectorAll(ISLAND_HOME_ROOT_SEL));
  for (const home of homes) {
    if (home.querySelector?.(TURN_SEL)) continue;
    const candidates = Array.from(
      home.querySelectorAll(
        "[data-testid], [data-test-id], [role='banner'], [role='region'], [class*='promo' i], [class*='banner' i]",
      ),
    );
    for (const el of candidates) {
      if (isIslandPromoGreeting(el)) {
        if (el.getAttribute(CLEANER_PROMO_ATTR) !== "1") {
          el.setAttribute(CLEANER_PROMO_ATTR, "1");
        }
        markSingleChildWrapper(el, CLEANER_PROMO_WRAP_ATTR, ["DIV", "SPAN"]);
        count++;
      }
    }
  }
  return count;
}

export function clearCleanerMarks(root: ParentNode = document): void {
  if (!root || typeof root.querySelectorAll !== "function") return;
  const attrs = [
    CLEANER_LOCKED_MODEL_ATTR,
    CLEANER_PROMO_ATTR,
    CLEANER_KEEP_ATTR,
    CLEANER_UPGRADE_WRAP_ATTR,
    CLEANER_PROMO_WRAP_ATTR,
    CLEANER_GETAPP_WRAP_ATTR,
    CLEANER_LOCKED_WRAP_ATTR,
  ];
  for (const attr of attrs) {
    for (const el of Array.from(root.querySelectorAll(`[${attr}]`))) {
      el.removeAttribute(attr);
    }
  }
}

/** Display-none rules for enabled Cleaner toggles. Footer disclaimer is owned by hideFooterDisclaimer. */
export function cleanerCss(settings: Record<string, unknown>): string[] {
  const hide = (Object.keys(RULES) as (keyof typeof RULES)[]).filter((k) => settings[k]);
  if (!hide.length) return [];
  return [`${hide.flatMap((k) => RULES[k]).join(",\n")} { display: none !important; }`];
}

export default definePlugin({
  id: "cleaner",
  name: "Cleaner",
  description: "Hide upgrade prompts, promo banners and locked models.",
  tags: ["Declutter"],
  icon: I.brush,
  enabledByDefault: false,
  liveSettings: true,
  updated: "2026-12-21",
  settings: {
    hideUpgrade: { type: "boolean", label: "Upgrade buttons", description: "The Upgrade / Google AI plan buttons and links.", default: true },
    hidePromoGreeting: { type: "boolean", label: "Home promo", description: "The new-model promo headline and \"Let's go\" button on the home screen.", default: true },
    hideGetApp: { type: "boolean", label: "Get app button", description: "The \"Get app\" promo in the top bar.", default: true },
    hideBanners: { type: "boolean", label: "Promo banners", description: "Promotional banners and cards.", default: true },
    hideLockedModels: { type: "boolean", label: "Locked models", description: "Models you cannot use (upgrade gated) in the model picker.", default: true },
  },
  start(ctx) {
    const style = ctx.css(cleanerCss(ctx.settings as Record<string, unknown>).join("\n"));
    const syncCss = () => {
      const s = ctx.settings as Record<string, unknown>;
      style.textContent = cleanerCss(s).join("\n");
      const anyActive = Boolean(s.hideUpgrade || s.hidePromoGreeting || s.hideGetApp || s.hideBanners || s.hideLockedModels);
      if (!anyActive) clearCleanerMarks(document);
      else {
        markCleanerSingleChildWrappers(document, s);
        if (s.hideLockedModels) markLockedModels(document);
        if (s.hidePromoGreeting) markIslandPromoGreetings(document);
      }
    };
    ctx.on("settings:cleaner", syncCss);

    let rafId: number | null = null;
    const scan = () => {
      rafId = null;
      const s = ctx.settings as Record<string, unknown>;
      if (s.hideUpgrade || s.hidePromoGreeting || s.hideGetApp || s.hideBanners) {
        markCleanerSingleChildWrappers(document, s);
      }
      if (s.hideLockedModels) markLockedModels(document);
      if (s.hidePromoGreeting) markIslandPromoGreetings(document);
    };
    const schedule = () => {
      if (rafId !== null) return;
      rafId = typeof requestAnimationFrame === "function" ? requestAnimationFrame(scan) : (setTimeout(scan, 16) as unknown as number);
    };

    scan();

    const HOME_PROMO_SCOPE_SEL = "[data-chat-island-root], modular-zero-state";

    const CHROME_WRAP_SCOPE_SEL =
      "top-bar-actions, header, [data-header-mode], [data-testid='chat-mobile-header'], side-navigation-content, [data-sidenav-island-root], [data-test-id='side-nav'], .cdk-overlay-container, [data-base-ui-portal], [data-floating-ui-portal]";

    const mo = new MutationObserver((records) => {
      const s = ctx.settings as Record<string, unknown>;
      const watchLocked = !!s.hideLockedModels;
      const watchPromo = !!s.hidePromoGreeting;
      const watchChrome = Boolean(s.hideUpgrade || s.hideGetApp || s.hideBanners);
      if (!watchLocked && !watchPromo && !watchChrome) return;
      let menuChanged = false;
      let promoChanged = false;
      let chromeChanged = false;
      let checkedHome = false;
      let isHome = false;
      let lastTarget: Node | null = null;
      let lastSkip = false;
      for (let idx = 0; idx < records.length; idx++) {
        const r = records[idx];
        if (r.target !== lastTarget) {
          lastTarget = r.target;
          lastSkip = isStreamingOrEditorNode(r.target);
        }
        if (lastSkip) continue;
        const target = r.target as Element | null;
        if (watchChrome && !chromeChanged && r.addedNodes.length > 0) {
          if (target?.closest?.(CHROME_WRAP_SCOPE_SEL)) {
            chromeChanged = true;
          } else {
            for (let i = 0; i < r.addedNodes.length; i++) {
              const n = r.addedNodes[i];
              if (n.nodeType !== 1) continue;
              const el = n as Element;
              if (el.matches?.(CHROME_WRAP_SCOPE_SEL) || el.querySelector?.(CHROME_WRAP_SCOPE_SEL)) {
                chromeChanged = true;
                break;
              }
            }
          }
        }
        if (watchLocked && !menuChanged) {
          if (target?.closest?.(MENU_CONTAINER_SEL)) {
            menuChanged = true;
          } else {
            const added = r.addedNodes;
            for (let i = 0; i < added.length; i++) {
              const n = added[i];
              if (n.nodeType !== 1) continue;
              const el = n as Element;
              if (el.matches?.(MENU_CONTAINER_SEL) || el.querySelector?.(MENU_CONTAINER_SEL)) {
                menuChanged = true;
                break;
              }
            }
          }
        }
        if (watchPromo && !promoChanged) {
          if (!checkedHome) {
            checkedHome = true;
            const path = typeof location !== "undefined" ? location.pathname : "/app";
            isHome = !/^\/(?:u\/\d+\/)?app\/[^/?#]+/.test(path) && !document.querySelector(TURN_SEL);
          }
          if (isHome) {
            if (target?.closest?.(HOME_PROMO_SCOPE_SEL)) {
              promoChanged = true;
            } else {
              const added = r.addedNodes;
              for (let i = 0; i < added.length; i++) {
                const n = added[i];
                if (n.nodeType !== 1) continue;
                const el = n as Element;
                if (el.matches?.(HOME_PROMO_SCOPE_SEL) || el.querySelector?.(HOME_PROMO_SCOPE_SEL)) {
                  promoChanged = true;
                  break;
                }
              }
            }
          }
        }
        if ((!watchLocked || menuChanged) && (!watchPromo || !isHome || promoChanged) && (!watchChrome || chromeChanged)) break;
      }
      if (menuChanged) markLockedModels(document);
      if (menuChanged || promoChanged || chromeChanged) schedule();
    });
    const observeRoot = document.body ?? document.documentElement ?? document;
    if (observeRoot) mo.observe(observeRoot, { childList: true, subtree: true });

    ctx.cleanup(() => {
      mo.disconnect();
      if (rafId !== null) {
        if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
        else clearTimeout(rafId);
        rafId = null;
      }
      clearCleanerMarks(document);
    });
  },
});
