import { definePlugin } from "../../shims/types";
import { isStreamingOrEditorNode } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";

export const NO_SHARE_ATTR = "data-ggpp-no-share-link";
export const NO_SHARE_WRAP_ATTR = "data-ggpp-no-share-wrap";

const SHARE_DIRECT_TARGETS = [
  "[role='menuitem'][data-test-id='share-button']",
  "gem-menu-item[data-test-id='share-button']",
  "[role='menuitem'][data-testid='share-button']",
  "gem-menu-item[data-testid='share-button']",
  "[role='menu'] [role='menuitem'][data-testid*='share' i]",
  "[role='menu'] [role='menuitem'][data-test-id*='share' i]",
  "[role='menu'] :is(button, a)[data-testid*='share' i]",
  "[role='menu'] :is(button, a)[data-test-id*='share' i]",
  "[role='menu'] [role='menuitem'][jslog^='211965;']",
  `[${NO_SHARE_ATTR}='1']`,
];

export const NO_SHARE_LINK_CSS = `${SHARE_DIRECT_TARGETS.join(",\n")},
:is(.cdk-overlay-container, .cdk-overlay-popover, [data-base-ui-portal], [data-floating-ui-portal], [role='menu'], gem-menu, .mat-mdc-menu-panel) :is(div, span, li)[${NO_SHARE_WRAP_ATTR}='1']:not([role='menu']):not([data-chat-island-root]):not([data-sidenav-island-root]):not([data-chat-composer-dock]) {
  display: none !important;
}`;

const MENU_CONTAINER_SEL = "[role='menu'], gem-menu, .mat-mdc-menu-panel";
const MENU_ITEM_SEL = "[role='menuitem'], [role='menuitemcheckbox'], [role='menuitemradio'], gem-menu-item, button, a";
const ICON_SEL =
  "[fonticon], [data-mat-icon-name], .material-symbols-outlined, .material-symbols-rounded, .google-symbols, .lumi-symbols, .material-icons, mat-icon, span[aria-hidden='true']";

export const SHARE_LABEL_RE =
  /^(?:share(?:\s+(?:&\s+export|and\s+export|conversation|chat|link|public\s+link))?|create\s+(?:a\s+)?public\s+link|分享(?:對話|对话|聊天|連結|链接|(?:與|与|和|並|并)(?:匯出|导出))?|共用(?:對話|对话|聊天|連結|链接|(?:與|与|和|並|并)(?:匯出|导出))?|(?:建立|创建|產生|生成)公開連結|(?:建立|创建|产生|生成)公开链接)$/i;

const EXCLUDED_SHARE_LABEL_RE = /(?:screen\s*share|share\s*screen|螢幕分享|屏幕共享|unshare)/i;
const SHARE_TESTID_RE = /share/i;
const EXCLUDED_SHARE_TESTID_RE = /(?:unshare|screen[-_]?share)/i;

export const SHARE_ICON_LIGATURES = new Set(["share", "share_1", "share_2", "ios_share"]);

function normalizeText(value: string | null | undefined): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

const GGPP_OWNED_CONTAINER_SEL =
  "#ggpp-layer, [data-ggpp-own], .ggpp-modal, .ggpp-backdrop, .ggpp-menu, .ggpp-native-flyout, .ggpp-native-item, .ggpp-rmc-moved-item, .ggpp-smc-footer, .ggpp-smc-revealed-group";

function isGgppOwned(el: Element): boolean {
  const tag = (el.tagName ?? "").toLowerCase();
  if (tag === "html" || tag === "body") return false;
  const cls = typeof el.className === "string" ? el.className : "";
  if (/\bggpp-(?!rmc-|smc-row\b|smc-has-trail\b|cls-native-|cls-fallback-menu\b)/.test(cls)) return true;
  if (el.closest?.(GGPP_OWNED_CONTAINER_SEL)) return true;
  let cur = el.parentElement;
  while (cur) {
    const t = (cur.tagName ?? "").toLowerCase();
    if (t === "body" || t === "html") break;
    const c = typeof cur.className === "string" ? cur.className : "";
    if (/\bggpp-(?!rmc-|smc-|cls-native-|cls-fallback-menu\b)/.test(c)) return true;
    cur = cur.parentElement;
  }
  return false;
}

function extractShareIconName(el: Element): string {
  const direct = el.getAttribute?.("fonticon") || el.getAttribute?.("data-mat-icon-name");
  if (direct) return direct.trim().toLowerCase();
  const icons = el.querySelectorAll ? Array.from(el.querySelectorAll(ICON_SEL)) : [];
  for (const iconEl of icons) {
    const attr = iconEl.getAttribute?.("fonticon") || iconEl.getAttribute?.("data-mat-icon-name");
    if (attr) return attr.trim().toLowerCase();
    const raw = normalizeText(iconEl.textContent).toLowerCase();
    if (raw && /^[a-z0-9_]+$/.test(raw)) return raw;
  }
  return "";
}

function extractMenuItemText(el: Element): string {
  if (typeof el.cloneNode === "function" && el.querySelector?.(ICON_SEL)) {
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll?.(ICON_SEL).forEach((n) => n.remove());
    const cleaned = normalizeText(clone.textContent);
    if (cleaned) return cleaned;
  }
  let raw = normalizeText(el.textContent);
  if (!raw) return "";
  const icons = el.querySelectorAll ? Array.from(el.querySelectorAll(ICON_SEL)) : [];
  for (const iconEl of icons) {
    const iconText = normalizeText(iconEl.textContent);
    if (iconText && /^[a-z0-9_]+$/i.test(iconText)) {
      if (raw.toLowerCase().startsWith(iconText.toLowerCase())) {
        const rest = raw.slice(iconText.length);
        if (!rest || !/^[a-z]/i.test(rest)) {
          raw = normalizeText(rest);
          continue;
        }
      }
      const escaped = iconText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      raw = normalizeText(raw.replace(new RegExp(`\\b${escaped}\\b`, "gi"), " "));
    }
  }
  return raw;
}

/** Check whether a menu item inside a Gemini menu is a Share / Create public link item. */
export function isShareMenuItem(el: Element | null | undefined): boolean {
  if (!el || typeof el.matches !== "function") return false;
  if (!el.matches(MENU_ITEM_SEL)) return false;
  if (isGgppOwned(el)) return false;
  if (el.closest?.("#at-mentions-v2-panel, .at-mentions-v2-panel, .at-mentions-menu-redesign-panel, at-mentions-menu, at-mention-menu, mention-menu")) return false;
  if (!el.matches("gem-menu-item") && !el.closest?.(MENU_CONTAINER_SEL)) return false;

  const testId = (el.getAttribute?.("data-test-id") ?? el.getAttribute?.("data-testid") ?? "").trim();
  if (testId && SHARE_TESTID_RE.test(testId) && !EXCLUDED_SHARE_TESTID_RE.test(testId)) {
    return true;
  }
  const jslog = (el.getAttribute?.("jslog") ?? "").trim();
  if (jslog.startsWith("211965;")) {
    return true;
  }

  const labels = [
    normalizeText(el.getAttribute?.("aria-label")),
    normalizeText(el.getAttribute?.("title")),
    extractMenuItemText(el),
  ].filter(Boolean);

  for (const label of labels) {
    if (EXCLUDED_SHARE_LABEL_RE.test(label)) return false;
    if (SHARE_LABEL_RE.test(label)) return true;
  }

  const iconName = extractShareIconName(el);
  if (iconName && SHARE_ICON_LIGATURES.has(iconName)) return true;

  return false;
}

/** Mark matching share menu items inside open menus so CSS hides them and collapses wrappers. */
export function markShareMenuItems(root: ParentNode = document): number {
  if (!root || typeof root.querySelectorAll !== "function") return 0;
  let count = 0;
  const menus = Array.from(root.querySelectorAll(MENU_CONTAINER_SEL));
  if ((root as Element).matches?.(MENU_CONTAINER_SEL)) {
    menus.unshift(root as Element);
  }
  for (const menu of menus) {
    if (isGgppOwned(menu)) continue;
    if (menu.closest?.("#at-mentions-v2-panel, .at-mentions-v2-panel, .at-mentions-menu-redesign-panel, at-mentions-menu, at-mention-menu, mention-menu")) continue;
    for (const item of Array.from(menu.querySelectorAll(MENU_ITEM_SEL))) {
      if (isShareMenuItem(item)) {
        if (item.getAttribute(NO_SHARE_ATTR) !== "1") {
          item.setAttribute(NO_SHARE_ATTR, "1");
        }
        const p = item.parentElement;
        if (p) {
          const pTag = (p.tagName ?? "").toUpperCase();
          const kidsCount = typeof p.childElementCount === "number" ? p.childElementCount : (p.children?.length ?? 0);
          if ((pTag === "DIV" || pTag === "SPAN" || pTag === "LI") && kidsCount === 1 && p.getAttribute?.("role") !== "menu") {
            if (p.getAttribute?.(NO_SHARE_WRAP_ATTR) !== "1") {
              p.setAttribute?.(NO_SHARE_WRAP_ATTR, "1");
            }
          }
        }
        count++;
      }
    }
  }
  return count;
}

export function clearHiddenShareMenuItems(root: ParentNode = document): void {
  if (!root || typeof root.querySelectorAll !== "function") return;
  for (const el of Array.from(root.querySelectorAll(`[${NO_SHARE_ATTR}]`))) {
    el.removeAttribute(NO_SHARE_ATTR);
  }
  for (const el of Array.from(root.querySelectorAll(`[${NO_SHARE_WRAP_ATTR}]`))) {
    el.removeAttribute(NO_SHARE_WRAP_ATTR);
  }
}

export default definePlugin({
  id: "noShareLink",
  name: "NoShareLink",
  description: "Hide the button that creates public conversation share links.",
  tags: ["Declutter", "Privacy"],
  icon: I.share,
  enabledByDefault: false,
  updated: "2026-12-16",
  settings: {
    hideChatShare: { type: "boolean", label: "Share conversation", description: "\"Share conversation\" in the conversation menu.", default: true },
  },
  start(ctx) {
    if (!ctx.settings.hideChatShare) return;
    ctx.css(NO_SHARE_LINK_CSS);

    let rafId: number | null = null;
    const scan = () => {
      rafId = null;
      markShareMenuItems(document);
    };
    const schedule = () => {
      if (rafId !== null) return;
      rafId = typeof requestAnimationFrame === "function" ? requestAnimationFrame(scan) : (setTimeout(scan, 16) as unknown as number);
    };

    markShareMenuItems(document);

    const mo = new MutationObserver((records) => {
      let hasMenu = false;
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
        if (target?.closest?.(MENU_CONTAINER_SEL)) {
          hasMenu = true;
          break;
        }
        const added = r.addedNodes;
        for (let i = 0; i < added.length; i++) {
          const n = added[i];
          if (n.nodeType !== 1) continue;
          const el = n as Element;
          if (el.matches?.(MENU_CONTAINER_SEL) || el.querySelector?.(MENU_CONTAINER_SEL)) {
            hasMenu = true;
            break;
          }
        }
        if (hasMenu) break;
      }
      if (hasMenu) {
        markShareMenuItems(document);
        schedule();
      }
    });
    const observeRoot = document.body ?? document.documentElement ?? document;
    mo.observe(observeRoot, { childList: true, subtree: true });

    ctx.cleanup(() => {
      mo.disconnect();
      if (rafId !== null) {
        if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
        else clearTimeout(rafId);
        rafId = null;
      }
      clearHiddenShareMenuItems(document);
    });
  },
});
