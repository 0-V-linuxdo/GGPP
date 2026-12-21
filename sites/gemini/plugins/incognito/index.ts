import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";

/** Start every new chat as a Temporary chat. */

export const TEMP_CHAT_DIRECT_SEL = [
  "temp-chat-button gem-icon-button.temp-chat-entry button",
  "temp-chat-button button[aria-label='Temporary chat']",
  "gem-icon-button.temp-chat-button button",
  "[data-test-id='temp-chat-button']",
  "[data-testid='temp-chat-button']",
  "[data-test-id='temporary-chat-button']",
  "[data-testid='temporary-chat-button']",
  "[data-test-id*='temp-chat' i]",
  "[data-testid*='temp-chat' i]",
  "[data-test-id*='temporary-chat' i]",
  "[data-testid*='temporary-chat' i]",
  "[data-test-id*='temporary_chat' i]",
  "[data-testid*='temporary_chat' i]",
  "[data-test-id*='incognito' i]",
  "[data-testid*='incognito' i]",
].join(", ");

export const TEMP_CHAT_SCOPE_SEL = [
  "side-navigation-content",
  "bard-sidenav",
  "[data-sidenav-island-root]",
  "[data-test-id='side-nav']",
  "top-bar-actions",
  "[data-testid='chat-mobile-header']",
  "[data-header-mode] > div > div:has(+ :is([data-testid='chat-split-layout'], [data-test-id='chat-split-layout']))",
  "[data-chat-island-root]",
  "header",
].join(", ");

const TEMP_CHAT_WATCH_SEL = [
  "temp-chat-button",
  "bard-sidenav",
  "[data-sidenav-island-root]",
  "[data-test-id='side-nav']",
  "top-bar-actions",
  "[data-testid='chat-mobile-header']",
  "[data-test-id*='temp-chat' i]",
  "[data-testid*='temp-chat' i]",
  "[data-test-id*='temporary-chat' i]",
  "[data-testid*='temporary-chat' i]",
  "[data-test-id*='incognito' i]",
  "[data-testid*='incognito' i]",
].join(", ");

const INTERACTIVE_SEL = "button, a, [role='button']";
const ICON_SEL =
  "[fonticon], [data-mat-icon-name], .material-symbols-outlined, .material-symbols-rounded, .google-symbols, .lumi-symbols, .material-icons, mat-icon, span[aria-hidden='true']";

export const TEMP_CHAT_LABEL_RE =
  /\b(?:temporary\s+chat|incognito(?:\s+chat)?)\b|臨時對話|临时对话|無痕對話|无痕对话|無痕|无痕/i;

export const TEMP_CHAT_TESTID_RE = /(?:temp[-_]?chat|temporary[-_]?chat|incognito)/i;

export const TEMP_CHAT_ICON_LIGATURES = new Set([
  "gemini_chat_temp",
  "chat_dashed",
  "mode_comment_dashed",
  "temp_chat",
  "temporary_chat",
  "incognito",
  "domino_mask",
  "venetian_mask",
]);

function normalizeText(value: string | null | undefined): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

const GGPP_OWNED_CONTAINER_SEL =
  "#ggpp-layer, [data-ggpp-own], .ggpp-modal, .ggpp-backdrop, .ggpp-menu, .ggpp-native-flyout, .ggpp-native-item";

function isGgppOwned(el: Element): boolean {
  const tag = (el.tagName ?? "").toLowerCase();
  if (tag === "html" || tag === "body") return false;
  const cls = typeof el.className === "string" ? el.className : "";
  if (/\bggpp-/.test(cls)) return true;
  if (el.closest?.(GGPP_OWNED_CONTAINER_SEL)) return true;
  let cur = el.parentElement;
  while (cur) {
    const t = (cur.tagName ?? "").toLowerCase();
    if (t === "body" || t === "html") break;
    const c = typeof cur.className === "string" ? cur.className : "";
    if (/\bggpp-/.test(c)) return true;
    cur = cur.parentElement;
  }
  return false;
}

function resolveInteractiveTarget(el: Element): HTMLElement | null {
  if (el.matches?.(INTERACTIVE_SEL)) return el as HTMLElement;
  const inner = el.querySelector?.(INTERACTIVE_SEL);
  return (inner as HTMLElement | null) ?? null;
}

export function extractMaterialIconName(el: Element): string {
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

function extractCandidateLabels(el: Element): string[] {
  const out: string[] = [];
  for (const attr of ["aria-label", "title", "data-tooltip"]) {
    const v = normalizeText(el.getAttribute?.(attr));
    if (v) out.push(v);
  }
  let rawText = el.textContent;
  if (typeof el.cloneNode === "function" && el.querySelector?.(ICON_SEL)) {
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll?.(ICON_SEL).forEach((n) => n.remove());
    rawText = clone.textContent;
  }
  const text = normalizeText(rawText);
  if (text) out.push(text);
  return out;
}

/** Check whether an interactive button/link represents Gemini's Temporary chat / Incognito entry. */
export function isTempChatButton(el: Element | null | undefined): boolean {
  if (!el || typeof el.matches !== "function") return false;
  if (!el.matches(INTERACTIVE_SEL)) return false;
  if (isGgppOwned(el)) return false;

  const testId = (el.getAttribute?.("data-test-id") ?? el.getAttribute?.("data-testid") ?? "").trim();
  if (testId && TEMP_CHAT_TESTID_RE.test(testId)) return true;

  for (const label of extractCandidateLabels(el)) {
    if (TEMP_CHAT_LABEL_RE.test(label)) return true;
  }

  const iconName = extractMaterialIconName(el);
  if (iconName && TEMP_CHAT_ICON_LIGATURES.has(iconName)) return true;

  return false;
}

/** Locate the Temporary chat trigger across legacy Angular and Island UI sidebar/top bar. */
export function findTempChatButton(root: ParentNode = document): HTMLElement | null {
  if (!root || typeof root.querySelectorAll !== "function") return null;

  for (const match of Array.from(root.querySelectorAll(TEMP_CHAT_DIRECT_SEL))) {
    const target = resolveInteractiveTarget(match);
    if (target && !isGgppOwned(target)) return target;
  }

  const scopes = Array.from(root.querySelectorAll(TEMP_CHAT_SCOPE_SEL));
  for (const scope of scopes) {
    if (isGgppOwned(scope)) continue;
    for (const candidate of Array.from(scope.querySelectorAll(INTERACTIVE_SEL))) {
      if (isTempChatButton(candidate)) return candidate as HTMLElement;
    }
  }

  return null;
}

/** Determine whether Temporary chat mode is already active so we do not toggle it back off. */
export function isTempChatAlreadyOn(btn: Element, root: ParentNode = document): boolean {
  if (btn.getAttribute?.("aria-pressed") === "true") return true;
  const ariaCurrent = btn.getAttribute?.("aria-current");
  if (ariaCurrent === "page" || ariaCurrent === "true") return true;
  if (
    btn.getAttribute?.("data-active") === "true" ||
    btn.getAttribute?.("data-state") === "on" ||
    btn.getAttribute?.("data-selected") === "true"
  ) {
    return true;
  }
  if (btn.closest?.("[aria-pressed='true']")) return true;
  if (
    root.querySelector?.(
      "temp-chat-button button[aria-pressed='true'], gem-icon-button.temp-chat-button[aria-pressed='true'], [data-testid*='temp-chat' i][aria-pressed='true'], [data-test-id*='temp-chat' i][aria-pressed='true'], [data-testid*='temporary-chat' i][aria-pressed='true'], [data-test-id*='temporary-chat' i][aria-pressed='true']",
    )
  ) {
    return true;
  }
  return false;
}

export default definePlugin({
  id: "incognito",
  name: "Incognito",
  description: "Turn on Temporary chat automatically whenever you start a new chat.",
  tags: ["Privacy"],
  icon: I.incognito,
  updated: "2026-12-16",
  dependencies: ["gemini"],
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    let doneFor = "";
    let attemptsForHref = "";
    let attempts = 0;
    const tryEnable = () => {
      const r = gemini.route();
      if (!r.isHome || doneFor === r.href) return;
      const btn = findTempChatButton(document);
      if (!btn) return;
      if (isTempChatAlreadyOn(btn, document)) {
        doneFor = r.href;
        return;
      }
      if (attemptsForHref !== r.href) {
        attemptsForHref = r.href;
        attempts = 0;
      }
      if (attempts >= 3) {
        doneFor = r.href;
        return;
      }
      attempts++;
      btn.click();
      if (isTempChatAlreadyOn(btn, document)) {
        doneFor = r.href;
      } else {
        ctx.setTimeout(() => {
          if (gemini.route().href !== r.href) return;
          const curBtn = findTempChatButton(document);
          if (curBtn && isTempChatAlreadyOn(curBtn, document)) {
            doneFor = r.href;
          }
        }, 200);
      }
    };
    ctx.cleanup(gemini.watch(TEMP_CHAT_WATCH_SEL, () => void ctx.setTimeout(tryEnable, 150)));
    ctx.setTimeout(tryEnable, 150);
    ctx.on("gemini:route", ({ route }) => {
      if (!route.isHome) doneFor = "";
      ctx.setTimeout(tryEnable, 300);
    });
  },
});
