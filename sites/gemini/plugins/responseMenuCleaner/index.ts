import { definePlugin } from "../../shims/types";
import { eventElement, h, icon, isStreamingOrEditorNode, isVisible } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";
import type { MenusApi } from "../menus";
import { isMenuPanelOpen, isNestedOverlayMenu } from "../menus/overlayMenu";
import {
  countVisibleFiberResponseMenuItems,
  countVisibleResponseMenuItems,
  extractFontIcon,
  extractTestId,
  findLikeButton,
  findOrphanedDividers,
  findStarButton,
  isLikeButtonActive,
  isProtectedGgppElement,
  isLegacyMoreMenuGuaranteedEmpty,
  isResponseDividerElement,
  isResponseMoreTrigger,
  isResponseOverflowMenu,
  isStarButtonActive,
  MODEL_FOOTER_RE,
  MORE_TRIGGER_SEL,
  normalizeResponseMenuLabel,
  readIslandMoreMenuFiberItems,
  resolveClickableTarget,
  RESPONSE_MENU_ITEMS,
  RESPONSE_PANEL_SEL,
  RESPONSE_ROW_SEL,
  shouldHideResponseItem,
} from "./rules";

const THUMBS_UP_ICON = [
  "M7 10v12",
  "M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z",
];

const CSS = `
@keyframes ggpp-rmc-reveal-fallback {
  to { opacity: 1; }
}
/* Pre-paint cloak on Frame 0 so Angular / Neon Island Base UI finishes positioning invisibly
   without flashing the uncleaned native menu before Frame 1 rAF cleaning completes. */
:is(.cdk-overlay-popover, .cdk-overlay-pane) gem-menu[data-test-id="more-menu-button"]:not([data-ggpp-rmc-ready="1"]),
:is(.cdk-overlay-popover, .cdk-overlay-pane) gem-menu:has(> gem-menu-item[data-test-id="listen-button"], > gem-menu-item[data-test-id="tts-button"], > gem-menu-item[data-test-id="export-to-docs-button"], > gem-menu-item[data-test-id="export-docs-button"], > gem-menu-item[data-test-id="export-gmail-button"], > gem-menu-item[data-test-id="report-legal-issue-button"], > gem-menu-item[data-test-id="copy-button"]):not([data-ggpp-rmc-ready="1"]),
:is([data-base-ui-portal], [data-floating-ui-portal]) [role="menu"]:has([data-testid="tts-button"], [data-testid="branch-button"], [data-testid="response-thinking-steps-item"], [data-testid="report-legal-issue-button"]):not([data-ggpp-rmc-ready="1"]) {
  opacity: 0;
  animation: ggpp-rmc-reveal-fallback 0s 120ms forwards;
}
.ggpp-rmc-hidden:not(.ggpp-native-item):not(.ggpp-rmc-moved-item),
.ggpp-rmc-hidden.ggpp-native-sep,
.ggpp-rmc-moved-inline,
.ggpp-rmc-empty-trigger:not([aria-expanded="true"]),
message-actions gem-icon-button:has(.ggpp-rmc-empty-trigger:not([aria-expanded="true"])),
message-actions .more-menu-button-container:has(.ggpp-rmc-empty-trigger:not([aria-expanded="true"])),
:is([role="menu"], .mat-mdc-menu-content, gem-menu) > .ggpp-rmc-hidden-wrap:not([role^="menuitem"]):not(.ggpp-native-item):not(.ggpp-rmc-moved-item),
:is([data-testid="chat-response-action-bar"], message-actions) .ggpp-rmc-inline-wrap-hidden:not([data-testid="chat-response-action-bar"] > div):not(.buttons-container-v2):not(.actions-container-v2):not(.response-actions),
[data-testid="response-more-menu"]:has(.ggpp-rmc-empty-trigger:not([aria-expanded="true"])) {
  display: none !important;
}
.ggpp-rmc-empty-panel {
  display: none !important;
  visibility: hidden !important;
  pointer-events: none !important;
}
.ggpp-rmc-moved-item.ggpp-rmc-fallback {
  all: unset;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 40px;
  padding: 0 12px;
  background: transparent;
  color: var(--gem-sys-color--on-surface, inherit);
  font: inherit;
  font-family: var(--ggpp-font, "Google Sans Text", "Google Sans", Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  font-size: 14px;
  line-height: 20px;
  text-align: left;
  cursor: pointer;
  user-select: none;
}
/* Island UI [role="menu"] fallback items: align height/padding/color with native 36px menu rows. */
:where([role="menu"]:not(gem-menu):not(.mat-mdc-menu-panel):not(.mat-mdc-menu-content)) .ggpp-rmc-moved-item.ggpp-rmc-fallback,
.ggpp-rmc-moved-item.ggpp-rmc-fallback.ggpp-rmc-island {
  height: 36px;
  min-height: 36px;
  padding: 8px;
  border-radius: 8px;
  color: var(--ggpp-fg, #1f1f1f);
}
:where(:root[data-ggpp-theme="dark"], body.dark-theme, html.dark-theme, html[data-color-scheme="dark"], [data-root-style="dark"]) :where([role="menu"]:not(gem-menu):not(.mat-mdc-menu-panel):not(.mat-mdc-menu-content)) .ggpp-rmc-moved-item.ggpp-rmc-fallback:not(.ggpp-rmc-active),
:where(:root[data-ggpp-theme="dark"], body.dark-theme, html.dark-theme, html[data-color-scheme="dark"], [data-root-style="dark"]) .ggpp-rmc-moved-item.ggpp-rmc-fallback.ggpp-rmc-island:not(.ggpp-rmc-active) {
  color: rgb(230, 230, 230);
}
.ggpp-rmc-moved-item.ggpp-rmc-fallback:hover,
.ggpp-rmc-moved-item.ggpp-rmc-fallback:focus-visible {
  background: var(--ggpp-hover, rgb(227 227 227 / 8%));
  outline: none;
}
.ggpp-rmc-moved-item .ggpp-rmc-moved-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  color: currentColor;
}
.ggpp-rmc-moved-item[data-ggpp-rmc-moved="like"].ggpp-rmc-active,
.ggpp-rmc-moved-item[data-ggpp-rmc-moved="like"].ggpp-rmc-active .ggpp-rmc-moved-icon,
.ggpp-rmc-moved-item[data-ggpp-rmc-moved="like"].ggpp-rmc-active .gem-menu-item-label {
  color: var(--gem-sys-color--primary, #a8c7fa);
}
.ggpp-rmc-moved-item[data-ggpp-rmc-moved="like"].ggpp-rmc-active mat-icon {
  color: var(--gem-sys-color--primary, #a8c7fa);
  font-variation-settings: "FILL" 1, "wght" 400, "GRAD" 0, "opsz" 20;
}
.ggpp-rmc-moved-item[data-ggpp-rmc-moved="like"].ggpp-rmc-active svg {
  fill: currentColor;
}
.ggpp-rmc-moved-item[data-ggpp-rmc-moved="star"].ggpp-rmc-active,
.ggpp-rmc-moved-item[data-ggpp-rmc-moved="star"].ggpp-rmc-active .ggpp-rmc-moved-icon,
.ggpp-rmc-moved-item[data-ggpp-rmc-moved="star"].ggpp-rmc-active .gem-menu-item-label,
.ggpp-rmc-moved-item[data-ggpp-rmc-moved="star"].ggpp-rmc-active mat-icon {
  color: #ff7a17;
}
.ggpp-rmc-moved-item[data-ggpp-rmc-moved="star"].ggpp-rmc-active mat-icon {
  font-variation-settings: "FILL" 1, "wght" 400, "GRAD" 0, "opsz" 20;
}
.ggpp-rmc-moved-item[data-ggpp-rmc-moved="star"].ggpp-rmc-active svg {
  fill: currentColor;
}
`;

function buildBuiltInSettingsSchema() {
  const out: Record<string, { type: "boolean"; label: string; description: string; default: boolean }> = {};
  for (const item of RESPONSE_MENU_ITEMS) {
    out[item.settingKey] = {
      type: "boolean",
      label: item.label,
      description: `Hide "${item.label.replace(/^Hide /, "")}" in Gemini's response overflow (...) menu.`,
      default: item.defaultHidden,
    };
  }
  return out;
}

const RESPONSE_ICON_NOISE_SEL =
  "mat-icon, gem-icon, svg, [fonticon], [data-mat-icon-name], .google-symbols, .lumi-symbols, .material-icons, .material-symbols-outlined, .material-symbols-rounded, [style*='font-variation-settings'], [class*='ggpp-'], [class*='shortcut' i]";

export function extractItemText(el: Element): string {
  const labelEl = el.querySelector?.(
    ".gem-menu-item-label, .mat-mdc-menu-item-text, .mdc-list-item__primary-text, [class*='label' i]:not([class*='ggpp-'])",
  );
  if (labelEl) {
    const clone = labelEl.cloneNode(true) as HTMLElement;
    clone.querySelectorAll?.(`${RESPONSE_ICON_NOISE_SEL}, [aria-hidden='true']`).forEach((n) => n.remove());
    const t = normalizeResponseMenuLabel(clone.textContent ?? "");
    if (t) return t;
  }
  const clone = el.cloneNode(true) as HTMLElement;
  clone.querySelectorAll?.(`${RESPONSE_ICON_NOISE_SEL}, [aria-hidden='true']`).forEach((n) => n.remove());
  const text = normalizeResponseMenuLabel(clone.textContent ?? "");
  if (text) return text;

  const ariaLabel = normalizeResponseMenuLabel(el.getAttribute?.("aria-label") ?? "");
  if (ariaLabel) return ariaLabel;

  // Island UI menuitems may wrap the visible text itself in aria-hidden="true"; strip only icon nodes as fallback.
  const fallbackClone = el.cloneNode(true) as HTMLElement;
  fallbackClone.querySelectorAll?.(RESPONSE_ICON_NOISE_SEL).forEach((n) => n.remove());
  return normalizeResponseMenuLabel(fallbackClone.textContent ?? "");
}

function isZhMenu(panel: Element): boolean {
  if (/[\u4e00-\u9fff]/.test(panel.textContent ?? "")) return true;
  if (typeof document !== "undefined") {
    const lang = document.documentElement?.lang ?? "";
    if (lang.toLowerCase().startsWith("zh")) return true;
  }
  return false;
}

function isTraditionalZhMenu(panel: Element): boolean {
  if (/[讀匯報檢視詳細資料開啟傳送複製讚對話紀錄試檔案題與]/.test(panel.textContent ?? "")) {
    return true;
  }
  if (typeof document !== "undefined") {
    const lang = (document.documentElement?.lang ?? "").toLowerCase();
    if (/^zh[-_](?:tw|hk|mo|hant)\b/.test(lang)) return true;
  }
  return false;
}

export interface MovedActionSpec {
  kind: "like" | "star";
  label: string;
  active: boolean;
  onTrigger: () => void;
}

const CLONE_STRIP_ATTRS = [
  "id",
  "jslog",
  "data-test-id",
  "data-testid",
  "aria-describedby",
  "aria-controls",
  "aria-expanded",
  "aria-owns",
  "aria-haspopup",
  "aria-activedescendant",
  "cdk-describedby-host",
  "data-ggpp-item",
];

function findNativeMenuTemplate(host: HTMLElement): HTMLElement | null {
  const candidates = Array.from(
    host.querySelectorAll<HTMLElement>("gem-menu-item, button.mat-mdc-menu-item, [role^='menuitem']"),
  ).filter((el) => !el.classList.contains("ggpp-rmc-moved-item"));
  if (!candidates.length) return null;
  // Prefer a genuine native Gemini item (not GG++'s own injected item) that has a native icon or label slot.
  const hasNativeStructure = (el: HTMLElement) =>
    Boolean(
      el.querySelector?.("gem-icon, mat-icon, .gem-menu-item-label, .mat-mdc-menu-item-text, .ggpp-native-icon") ||
        el.classList.contains("lm-menu-item-theme") ||
        el.tagName.toLowerCase() === "gem-menu-item",
    );
  return (
    candidates.find((el) => !el.classList.contains("ggpp-native-item") && hasNativeStructure(el)) ??
    candidates.find((el) => hasNativeStructure(el)) ??
    null
  );
}

function buildMovedMenuItem(template: HTMLElement | null, spec: MovedActionSpec, sig: string, isIslandMenu = false): HTMLElement {
  const fontIconName = spec.kind === "like" ? "thumb_up" : "star";
  const svgIcon =
    spec.kind === "like"
      ? icon(THUMBS_UP_ICON, 18, { "stroke-width": "1.7" })
      : icon(I.star, 18, { "stroke-width": "1.7" });
  let el: HTMLElement;

  if (template) {
    el = template.cloneNode(true) as HTMLElement;
    const allNodes = [el, ...Array.from(el.querySelectorAll<HTMLElement>("*"))];
    for (const n of allNodes) {
      for (const attr of CLONE_STRIP_ATTRS) n.removeAttribute?.(attr);
    }
    el.classList.remove(
      "mat-mdc-menu-item-highlighted",
      "cdk-focused",
      "cdk-mouse-focused",
      "cdk-keyboard-focused",
      "active",
      "selected",
      "mat-mdc-menu-trigger",
      "mat-mdc-menu-item-submenu-trigger",
      "ggpp-rmc-hidden",
      "ggpp-smc-hidden",
      "ggpp-smc-row",
      "ggpp-smc-has-trail",
      "ggpp-native-item",
    );
    if (el.hasAttribute?.("data-active")) el.setAttribute("data-active", "false");
    el.hidden = false;
    el.style?.removeProperty?.("display");
    el.style?.removeProperty?.("width");
    el.style?.removeProperty?.("height");
    el.style?.removeProperty?.("min-height");
    el.style?.removeProperty?.("max-height");
    el.style?.removeProperty?.("padding");
    el.querySelectorAll?.(
      ".mat-mdc-menu-submenu-icon, .gem-menu-item-hover-trailing-icon, .ggpp-smc-hide-btn, .trailing-container > *, .gem-menu-item-trailing-icon",
    ).forEach((n) => n.remove());

    const leading =
      Array.from(el.querySelectorAll<HTMLElement>("gem-icon, mat-icon, .ggpp-native-icon")).find(
        (n) => !n.closest?.(".trailing-container") && !n.classList.contains("gem-menu-item-trailing-icon"),
      ) ?? null;
    const textEl = [".gem-menu-item-label", ".label span", ".label"]
      .map((sel) => el.querySelector<HTMLElement>(sel))
      .find(Boolean);
    const fallbackText = !textEl ? el.querySelector<HTMLElement>(".mat-mdc-menu-item-text") : null;
    const isIslandStyleX = !leading && !textEl && !fallbackText;

    if (isIslandStyleX) {
      el.removeAttribute?.("href");
      const innerRow =
        el.children?.length === 1 && el.firstElementChild instanceof HTMLElement
          ? (el.firstElementChild as HTMLElement)
          : el;
      innerRow.classList?.add("ggpp-native-inner-row");
      innerRow.querySelectorAll?.("svg, [aria-hidden='true']").forEach((n) => n.remove());
      const leaf = Array.from(innerRow.querySelectorAll?.<HTMLElement>("span, div") ?? []).find(
        (n) => !n.children?.length && (n.textContent ?? "").trim().length > 0,
      );
      for (const child of Array.from(innerRow.children ?? [])) {
        if (child !== leaf && !child.contains?.(leaf ?? null) && !(child.textContent ?? "").trim()) {
          child.remove();
        }
      }
      if (leaf) {
        leaf.textContent = spec.label;
        leaf.classList?.add("ggpp-native-label");
      } else {
        innerRow.replaceChildren(h("span", { class: "gds-body-s gem-menu-item-label ggpp-native-label" }, spec.label));
      }
      const iconWrap = h(
        "span",
        { class: "ggpp-native-icon gem-menu-item-icon ggpp-rmc-moved-icon", "aria-hidden": "true" },
        svgIcon,
      );
      innerRow.prepend(iconWrap);
    } else {
      const nativeMatIcon =
        leading?.tagName?.toLowerCase() === "mat-icon"
          ? leading
          : leading?.querySelector?.<HTMLElement>("mat-icon") ?? null;
      if (leading && nativeMatIcon) {
        nativeMatIcon.setAttribute("role", "img");
        nativeMatIcon.setAttribute("aria-hidden", "true");
        nativeMatIcon.className = "mat-icon notranslate lm-icon-m lumi-symbols mat-ligature-font mat-icon-no-color";
        nativeMatIcon.setAttribute("fonticon", fontIconName);
        nativeMatIcon.setAttribute("data-mat-icon-type", "font");
        nativeMatIcon.setAttribute("data-mat-icon-name", fontIconName);
        nativeMatIcon.setAttribute("data-mat-icon-namespace", "lumi-symbols");
        if (typeof nativeMatIcon.replaceChildren === "function") nativeMatIcon.replaceChildren();
        else nativeMatIcon.textContent = "";
        leading.classList.add("ggpp-rmc-moved-icon");
      } else {
        const iconWrap = h(
          "span",
          { class: "ggpp-native-icon gem-menu-item-icon ggpp-rmc-moved-icon", "aria-hidden": "true" },
          svgIcon,
        );
        if (leading) {
          leading.replaceWith(iconWrap);
        } else {
          iconWrap.classList.add("ggpp-native-icon-pad");
          el.prepend(iconWrap);
        }
      }

      if (textEl) {
        textEl.textContent = spec.label;
      } else if (fallbackText && !fallbackText.querySelector?.("gem-icon, mat-icon, .ggpp-rmc-moved-icon")) {
        fallbackText.textContent = spec.label;
      } else {
        el.append(h("span", { class: "gds-body-s gem-menu-item-label" }, spec.label));
      }
    }

    el.classList.add("ggpp-native-item", "ggpp-rmc-moved-item");
    if (spec.active) el.classList.add("ggpp-rmc-active");
    el.setAttribute("role", "menuitem");
    el.tabIndex = 0;
    el.setAttribute("aria-pressed", spec.active ? "true" : "false");
    el.setAttribute("data-ggpp-rmc-moved", spec.kind);
    el.setAttribute("data-ggpp-rmc-sig", sig);

    const setHover = (on: boolean) => {
      el.classList.toggle("cdk-focused", on);
      el.classList.toggle("cdk-mouse-focused", on);
      el.classList.toggle("active", on);
      if (el.hasAttribute?.("data-active")) el.setAttribute("data-active", on ? "true" : "false");
    };
    el.addEventListener?.("pointerenter", () => setHover(true));
    el.addEventListener?.("pointerleave", () => setHover(false));
    el.addEventListener?.("click", (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      spec.onTrigger();
    });
  } else {
    el = h(
      "button",
      {
        type: "button",
        role: "menuitem",
        class: `mat-mdc-menu-item ggpp-rmc-moved-item ggpp-rmc-fallback${isIslandMenu ? " ggpp-rmc-island" : ""}${spec.active ? " ggpp-rmc-active" : ""}`,
        "aria-pressed": spec.active ? "true" : "false",
        dataset: {
          ggppRmcMoved: spec.kind,
          ggppRmcSig: sig,
        },
        onclick: (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          spec.onTrigger();
        },
      },
      h("span", { class: "ggpp-native-icon gem-menu-item-icon ggpp-rmc-moved-icon", "aria-hidden": "true" }, svgIcon),
      h("span", { class: "gds-body-s gem-menu-item-label ggpp-rmc-moved-label" }, spec.label),
    );
  }

  return el;
}

/**
 * Idempotently syncs moved action items (Like / Star) inside an open response overflow menu.
 * Clones a native sibling menu item template when present so alignment, row height, icon slot,
 * typography, and hover state match native Gemini rows pixel-for-pixel.
 * Exported for direct unit testing.
 */
export function syncMovedMenuItems(panel: HTMLElement, specs: readonly MovedActionSpec[]): void {
  const host = panel.querySelector<HTMLElement>(".mat-mdc-menu-content") ?? panel;
  const wantedKinds = new Set(specs.map((s) => s.kind));

  // Remove stale moved items that are no longer requested.
  host.querySelectorAll<HTMLElement>(".ggpp-rmc-moved-item").forEach((el) => {
    const kind = el.getAttribute("data-ggpp-rmc-moved") as "like" | "star" | null;
    if (!kind || !wantedKinds.has(kind)) el.remove();
  });

  if (!specs.length) return;

  const template = findNativeMenuTemplate(host);
  const isIslandMenu =
    panel.getAttribute?.("role") === "menu" &&
    panel.tagName?.toLowerCase() !== "gem-menu" &&
    !panel.classList?.contains("mat-mdc-menu-panel") &&
    !panel.classList?.contains("mat-mdc-menu-content") &&
    !panel.closest?.(".cdk-overlay-container, .cdk-overlay-pane, .cdk-overlay-popover");

  // Insert right before the footer divider (native or GG++ .ggpp-native-sep) or before the model footer when present.
  const children = Array.from(host.children) as HTMLElement[];
  const isFooterSep = (el: HTMLElement) =>
    isResponseDividerElement(el) || el.classList.contains("ggpp-native-sep");
  const isModelFooter = (el: HTMLElement) =>
    el.classList.contains("ggpp-native-info") || MODEL_FOOTER_RE.test(normalizeResponseMenuLabel(el.textContent ?? ""));
  let insertAnchor: HTMLElement | null = null;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child.classList.contains("ggpp-rmc-moved-item")) continue;
    if (isFooterSep(child)) {
      const next = children.slice(i + 1).find((n) => !n.classList.contains("ggpp-rmc-moved-item"));
      if (next && isModelFooter(next)) {
        insertAnchor = child;
        break;
      }
    }
    if (isModelFooter(child)) {
      insertAnchor = child;
      break;
    }
  }

  for (const spec of specs) {
    const sig = `${spec.kind}|${spec.active ? 1 : 0}|${spec.label}|${template ? "tpl" : isIslandMenu ? "fb-island" : "fb"}`;
    let btn = host.querySelector<HTMLElement>(`.ggpp-rmc-moved-item[data-ggpp-rmc-moved="${spec.kind}"]`);
    if (btn && btn.getAttribute("data-ggpp-rmc-sig") === sig) {
      if (
        insertAnchor &&
        insertAnchor.parentElement === host &&
        typeof btn.compareDocumentPosition === "function" &&
        (btn.compareDocumentPosition(insertAnchor) & 4) === 0
      ) {
        host.insertBefore(btn, insertAnchor);
      }
      continue;
    }
    if (btn) btn.remove();

    btn = buildMovedMenuItem(template, spec, sig, isIslandMenu);

    if (insertAnchor && insertAnchor.parentElement === host) {
      host.insertBefore(btn, insertAnchor);
    } else {
      host.append(btn);
    }
  }
}

export type InlineButtonAction = "menu" | "hide" | "keep";

export function resolveInlineButtonAction(actionVal: unknown, legacyMoveVal: unknown): InlineButtonAction {
  if (actionVal === "menu" || actionVal === "hide" || actionVal === "keep") return actionVal;
  if (legacyMoveVal === false) return "keep";
  return "menu";
}

export default definePlugin({
  id: "responseMenuCleaner",
  name: "ResponseMenuCleaner",
  description: "Hide unwanted options in Gemini's response overflow (...) menu, and move or hide inline Like and Star buttons.",
  tags: ["Messages", "Declutter"],
  icon: I.eyeOff,
  enabledByDefault: true,
  updated: "2026-12-15",
  dependencies: ["gemini"],
  liveSettings: true,
  settings: {
    likeAction: {
      type: "select",
      label: "Inline Like button",
      description: "Move the inline thumbs-up button into the (...) menu, hide it completely, or keep it inline.",
      default: "menu",
      options: [
        { value: "menu", label: "Move to More (…) menu" },
        { value: "hide", label: "Hide completely" },
        { value: "keep", label: "Keep inline" },
      ],
    },
    starAction: {
      type: "select",
      label: "Inline Star button",
      description: "Move the inline Star button into the (...) menu, hide it completely, or keep it inline.",
      default: "menu",
      options: [
        { value: "menu", label: "Move to More (…) menu" },
        { value: "hide", label: "Hide completely" },
        { value: "keep", label: "Keep inline" },
      ],
    },
    ...buildBuiltInSettingsSchema(),
    customHidden: {
      type: "string",
      label: "Custom hidden items",
      description: "Comma- or newline-separated item names to hide (case-insensitive substring match).",
      placeholder: "e.g. Export to Colab, Listen",
      default: "",
    },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    ctx.css(CSS);

    let mutating = false;
    let scheduled = false;
    let rafId = 0;
    let lastResponseEl: HTMLElement | null = null;
    let lastActionBarEl: HTMLElement | null = null;
    let lastMoreTriggerEl: HTMLElement | null = null;
    const panelFirstVisible = new WeakMap<HTMLElement, HTMLElement>();
    const confirmedEmptyTriggers = new WeakMap<HTMLElement, string>();
    let legacyConfirmedEmptySig: string | null = null;

    // Swallow spurious focusout events ONLY while we are synchronously hiding a focused row
    // inside processPanel (mutating === true). Never intercept real user outside-clicks.
    const onFocusOutCapture = (e: FocusEvent) => {
      if (!mutating) return;
      const target = eventElement(e.target);
      if (!target) return;
      const panel = target.closest<HTMLElement>(RESPONSE_PANEL_SEL);
      if (!panel) return;
      const related = eventElement(e.relatedTarget);
      if (related && panel.contains(related) && !related.closest(".ggpp-rmc-hidden")) return;
      const fallback = panelFirstVisible.get(panel);
      if (!fallback || !fallback.isConnected || fallback.classList.contains("ggpp-rmc-hidden")) return;
      e.stopImmediatePropagation();
      fallback.tabIndex = 0;
      if (typeof fallback.focus === "function") {
        try {
          fallback.focus({ preventScroll: true });
        } catch {
          fallback.focus();
        }
      }
    };
    document.addEventListener("focusout", onFocusOutCapture, true);
    ctx.cleanup(() => document.removeEventListener("focusout", onFocusOutCapture, true));

    const getEnabledBuiltInKeys = (): Set<string> => {
      const s = new Set<string>();
      for (const item of RESPONSE_MENU_ITEMS) {
        if (ctx.settings[item.settingKey]) s.add(item.settingKey);
      }
      return s;
    };

    const NON_RESPONSE_BAR_ANCESTOR_SEL =
      "user-query, user-query-content, [data-test-id='user-query'], [data-testid='user-query'], [data-testid='user-turn-actions'], side-navigation-content, [data-sidenav-island-root], [data-test-id='side-nav'], [data-test-id='conversation'], nav, [role='navigation'], #ggpp-layer, .ggpp-backdrop, .ggpp-modal";

    const MODEL_RESPONSE_SEL =
      "model-response, [data-test-id='model-response'], [data-testid='model-response']";

    const resolveResponseOwnerForBar = (bar: HTMLElement): HTMLElement | null => {
      if (bar.closest(NON_RESPONSE_BAR_ANCESTOR_SEL)) return null;
      const direct = bar.closest<HTMLElement>(MODEL_RESPONSE_SEL);
      if (direct) return direct;
      if (
        bar.matches(
          "[data-testid='chat-response-action-bar'], message-actions, .response-actions, .ggpp-fallback-action-bar",
        )
      ) {
        let prev = bar.previousElementSibling as HTMLElement | null;
        while (prev) {
          if (prev.matches?.(MODEL_RESPONSE_SEL)) return prev;
          if (prev.matches?.("user-query, [data-test-id='user-query'], [data-testid='user-query']")) {
            return null;
          }
          prev = prev.previousElementSibling as HTMLElement | null;
        }
        const turnSel =
          gemini.SEL.conversationTurn ||
          "[data-testid='latest-turn-exchange'], [data-turn-id], .conversation-container, article[aria-label='Conversation'] > div > div[id], article > div > div[id]";
        const turnWrap = bar.closest<HTMLElement>(turnSel);
        if (!turnWrap) return null;
        const allInTurn = turnWrap.querySelectorAll<HTMLElement>(MODEL_RESPONSE_SEL);
        if (allInTurn.length > 1) return null;
        return allInTurn[0] ?? null;
      }
      return null;
    };

    const findActionBarForOwner = (owner: HTMLElement): HTMLElement | null => {
      const inner = owner.querySelector<HTMLElement>(
        "[data-testid='chat-response-action-bar'], message-actions, .response-actions",
      );
      if (inner) return inner;
      let sib = owner.nextElementSibling as HTMLElement | null;
      while (sib) {
        if (
          sib.matches?.(MODEL_RESPONSE_SEL) ||
          sib.matches?.("user-query, [data-test-id='user-query'], [data-testid='user-query']")
        ) {
          break;
        }
        if (sib.matches?.("[data-testid='chat-response-action-bar'], message-actions, .response-actions")) {
          return sib;
        }
        const nested = sib.querySelector?.<HTMLElement>(
          "[data-testid='chat-response-action-bar'], message-actions, .response-actions",
        );
        if (nested && !nested.closest?.(NON_RESPONSE_BAR_ANCESTOR_SEL)) return nested;
        sib = sib.nextElementSibling as HTMLElement | null;
      }
      const turnSel =
        gemini.SEL.conversationTurn ||
        "[data-testid='latest-turn-exchange'], [data-turn-id], .conversation-container, article[aria-label='Conversation'] > div > div[id], article > div > div[id]";
      const turnWrap = owner.closest<HTMLElement>(turnSel);
      if (!turnWrap) return null;
      const allInTurn = turnWrap.querySelectorAll<HTMLElement>(MODEL_RESPONSE_SEL);
      if (allInTurn.length > 1) return null;
      const bar = turnWrap.querySelector<HTMLElement>(
        "[data-testid='chat-response-action-bar'], message-actions, .response-actions",
      );
      return bar && !bar.closest(NON_RESPONSE_BAR_ANCESTOR_SEL) ? bar : null;
    };

    const isNoShareLinkChatActive = (): boolean => {
      const kernel = ctx.tryUse<{ isEnabled?: (id: string) => boolean; values?: (id: string) => Record<string, unknown> }>("kernel");
      if (!kernel?.isEnabled?.("noShareLink")) return false;
      const vals = kernel.values?.("noShareLink") ?? {};
      return vals.hideChatShare !== false;
    };

    const computeEmptyTriggerSig = (): string => {
      const likeAction = resolveInlineButtonAction(ctx.settings.likeAction, (ctx.settings as Record<string, unknown>).moveLikeToMenu);
      const starAction = resolveInlineButtonAction(ctx.settings.starAction, (ctx.settings as Record<string, unknown>).moveStarToMenu);
      const customHidden = typeof ctx.settings.customHidden === "string" ? ctx.settings.customHidden.trim() : "";
      const keys = Array.from(getEnabledBuiltInKeys()).sort().join(",");
      const kernel = ctx.tryUse<{ isEnabled?: (id: string) => boolean; values?: (id: string) => Record<string, unknown> }>("kernel");
      const rmShow = kernel?.isEnabled?.("responseModel") ? Boolean(kernel.values?.("responseModel")?.showInMenu) : false;
      return `${likeAction}|${starAction}|${keys}|${customHidden}|${isNoShareLinkChatActive() ? 1 : 0}|${rmShow ? 1 : 0}`;
    };

    const findBarMoreTrigger = (bar: HTMLElement): HTMLElement | null => {
      const cands = Array.from(bar.querySelectorAll<HTMLElement>(`${MORE_TRIGGER_SEL}, button, [role='button'], gem-icon-button`));
      for (const el of cands) {
        if (isResponseMoreTrigger(el)) return resolveClickableTarget(el) ?? el;
      }
      return null;
    };

    const recordTrigger = (e: Event) => {
      const target = eventElement(e.target);
      if (!target || target.closest(NON_RESPONSE_BAR_ANCESTOR_SEL)) return;
      const btn = target.closest<HTMLElement>("button, [role='button'], gem-icon-button");
      if (!btn) return;
      const bar = btn.closest<HTMLElement>("message-actions, [data-testid='chat-response-action-bar'], .ggpp-fallback-action-bar, .response-actions");
      const owner =
        btn.closest<HTMLElement>("model-response, [data-test-id='model-response'], [data-testid='model-response']") ??
        (bar ? resolveResponseOwnerForBar(bar) : null);
      if (!owner) return;
      if (!isResponseMoreTrigger(btn)) return;
      lastResponseEl = owner;
      lastActionBarEl = bar ?? null;
      lastMoreTriggerEl = resolveClickableTarget(btn) ?? btn;
      scheduleScan();
      ctx.setTimeout(scheduleScan, 80);
      ctx.setTimeout(scheduleScan, 200);
    };

    document.addEventListener("pointerdown", recordTrigger, true);
    document.addEventListener("click", recordTrigger, true);
    ctx.cleanup(() => {
      document.removeEventListener("pointerdown", recordTrigger, true);
      document.removeEventListener("click", recordTrigger, true);
    });

    function syncMoreTriggerVisibility(bar: HTMLElement, owner: HTMLElement) {
      const moreBtn = findBarMoreTrigger(bar);
      if (!moreBtn) return;
      const likeAction = resolveInlineButtonAction(ctx.settings.likeAction, (ctx.settings as Record<string, unknown>).moveLikeToMenu);
      const starAction = resolveInlineButtonAction(ctx.settings.starAction, (ctx.settings as Record<string, unknown>).moveStarToMenu);
      const willMoveLike = likeAction === "menu" && Boolean(findLikeButton(bar) ?? findLikeButton(owner));
      const willMoveStar = starAction === "menu" && Boolean(findStarButton(bar) ?? findStarButton(owner));
      const menus = ctx.tryUse<MenusApi>("menus");
      const hasGgppSlotItems = Boolean(
        menus?.hasVisibleItems?.("message", { trigger: moreBtn, message: owner }),
      );

      if (willMoveLike || willMoveStar || hasGgppSlotItems) {
        confirmedEmptyTriggers.delete(moreBtn);
        moreBtn.classList.remove("ggpp-rmc-empty-trigger");
        return;
      }

      const sig = computeEmptyTriggerSig();
      const fiberItems = readIslandMoreMenuFiberItems(moreBtn);
      if (fiberItems !== null) {
        const enabledKeys = getEnabledBuiltInKeys();
        const customHidden = typeof ctx.settings.customHidden === "string" ? ctx.settings.customHidden : "";
        const visibleCount = countVisibleFiberResponseMenuItems(fiberItems, enabledKeys, customHidden, {
          noShareLinkActive: isNoShareLinkChatActive(),
        });
        const shouldHide = visibleCount === 0;
        if (shouldHide) confirmedEmptyTriggers.set(moreBtn, sig);
        else confirmedEmptyTriggers.delete(moreBtn);
        moreBtn.classList.toggle("ggpp-rmc-empty-trigger", shouldHide);
        return;
      }

      const confirmedSig = confirmedEmptyTriggers.get(moreBtn);
      const isLegacyBar = bar.matches("message-actions, .response-actions") || Boolean(bar.closest("message-actions"));
      const proactiveLegacyEmpty = isLegacyBar && isLegacyMoreMenuGuaranteedEmpty(getEnabledBuiltInKeys());
      const shouldHide =
        confirmedSig === sig ||
        proactiveLegacyEmpty;
      moreBtn.classList.toggle("ggpp-rmc-empty-trigger", shouldHide);
    }

    function syncInlineWrapperForBtn(btn: Element | null | undefined) {
      const wrap = btn?.parentElement;
      if (!wrap) return;
      const tag = wrap.tagName;
      if (tag !== "DIV" && tag !== "SPAN") return;
      if (!wrap.closest?.("[data-testid='chat-response-action-bar'], message-actions")) return;
      if (
        wrap.parentElement?.getAttribute("data-testid") === "chat-response-action-bar" ||
        wrap.classList.contains("buttons-container-v2") ||
        wrap.classList.contains("actions-container-v2") ||
        wrap.classList.contains("response-actions")
      ) {
        wrap.classList.remove("ggpp-rmc-inline-wrap-hidden");
        return;
      }
      const onlyChild = wrap.children.length === 1 && wrap.firstElementChild === btn;
      const hiddenChild =
        onlyChild &&
        (btn.classList.contains("ggpp-rmc-moved-inline") ||
          (btn.classList.contains("ggpp-rmc-empty-trigger") && btn.getAttribute("aria-expanded") !== "true")) &&
        !wrap.querySelector("button:not(.ggpp-rmc-moved-inline):not(.ggpp-rmc-empty-trigger), .ggpp-reply-model, .ggpp-star-btn");
      wrap.classList.toggle("ggpp-rmc-inline-wrap-hidden", hiddenChild);
    }

    function syncInlineBar(bar: HTMLElement) {
      const owner = resolveResponseOwnerForBar(bar);
      if (!owner) return;
      const isFallbackBar = bar.classList.contains("ggpp-fallback-action-bar");
      const likeAction = resolveInlineButtonAction(ctx.settings.likeAction, (ctx.settings as Record<string, unknown>).moveLikeToMenu);
      const starAction = resolveInlineButtonAction(ctx.settings.starAction, (ctx.settings as Record<string, unknown>).moveStarToMenu);
      const hideLikeInline = isFallbackBar ? likeAction === "hide" : likeAction === "menu" || likeAction === "hide";
      const hideStarInline = isFallbackBar ? starAction === "hide" : starAction === "menu" || starAction === "hide";

      const likeBtn = findLikeButton(bar);
      if (likeBtn) {
        likeBtn.classList.toggle("ggpp-rmc-moved-inline", hideLikeInline);
        syncInlineWrapperForBtn(likeBtn);
      }
      const starBtn = findStarButton(bar);
      if (starBtn) {
        starBtn.classList.toggle("ggpp-rmc-moved-inline", hideStarInline);
        syncInlineWrapperForBtn(starBtn);
      }
      if (!isFallbackBar) {
        syncMoreTriggerVisibility(bar, owner);
        syncInlineWrapperForBtn(findBarMoreTrigger(bar));
      }
    }

    function syncInlineButtons() {
      const likeAction = resolveInlineButtonAction(ctx.settings.likeAction, (ctx.settings as Record<string, unknown>).moveLikeToMenu);
      const starAction = resolveInlineButtonAction(ctx.settings.starAction, (ctx.settings as Record<string, unknown>).moveStarToMenu);

      // Only touch response action bars (never user-query, header, or sidebar).
      const rawBars = Array.from(
        document.querySelectorAll<HTMLElement>(
          "message-actions, model-response .response-actions, [data-testid='chat-response-action-bar'], .ggpp-fallback-action-bar",
        ),
      );
      const activeHidden = new Set<Element>();

      for (const bar of rawBars) {
        const owner = resolveResponseOwnerForBar(bar);
        if (!owner) continue;
        const isFallbackBar = bar.classList.contains("ggpp-fallback-action-bar");
        const hideLikeInline = isFallbackBar ? likeAction === "hide" : likeAction === "menu" || likeAction === "hide";
        const hideStarInline = isFallbackBar ? starAction === "hide" : starAction === "menu" || starAction === "hide";
        const likeBtn = findLikeButton(bar);
        if (likeBtn) {
          if (hideLikeInline) {
            likeBtn.classList.add("ggpp-rmc-moved-inline");
            activeHidden.add(likeBtn);
          }
          syncInlineWrapperForBtn(likeBtn);
        }
        const starBtn = findStarButton(bar);
        if (starBtn) {
          if (hideStarInline) {
            starBtn.classList.add("ggpp-rmc-moved-inline");
            activeHidden.add(starBtn);
          }
          syncInlineWrapperForBtn(starBtn);
        }
        if (!isFallbackBar) {
          syncMoreTriggerVisibility(bar, owner);
          syncInlineWrapperForBtn(findBarMoreTrigger(bar));
        }
      }

      document.querySelectorAll<HTMLElement>(".ggpp-rmc-moved-inline").forEach((el) => {
        if (!activeHidden.has(el)) {
          el.classList.remove("ggpp-rmc-moved-inline");
          syncInlineWrapperForBtn(el);
        }
      });
    }

    function processPanel(panel: HTMLElement) {
      if (isNestedOverlayMenu(panel, document)) return;

      const enabledKeys = getEnabledBuiltInKeys();
      const customHidden = typeof ctx.settings.customHidden === "string" ? ctx.settings.customHidden : "";

      // 1. Hide/unhide interactive menu rows.
      const rows = Array.from(panel.querySelectorAll<HTMLElement>(RESPONSE_ROW_SEL));
      const rowSet = new Set<Element>(rows);
      const hideDecisions = new Map<HTMLElement, boolean>();
      let firstVisibleRow: HTMLElement | null = null;

      for (const row of rows) {
        if (row.classList.contains("ggpp-rmc-moved-item")) {
          if (!firstVisibleRow) firstVisibleRow = row;
          continue;
        }
        const label = extractItemText(row);
        if (isProtectedGgppElement(row, label)) {
          hideDecisions.set(row, false);
          if (!firstVisibleRow) firstVisibleRow = row;
          continue;
        }
        const hidden = shouldHideResponseItem(label, enabledKeys, customHidden, {
          testId: extractTestId(row),
          fontIcon: extractFontIcon(row),
          includeFooter: true,
        });
        hideDecisions.set(row, hidden);
        if (!hidden && !firstVisibleRow) firstVisibleRow = row;
      }

      // Transfer focus off any row about to be hidden and mark hidden rows inert/unfocusable
      // so Angular's FocusTrap/ListKeyManager never focuses a display:none row or drops focus to
      // document.body (which fires focusout outside <gem-menu> and immediately closes the menu).
      const activeEl = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
      if (firstVisibleRow) panelFirstVisible.set(panel, firstVisibleRow);
      for (const [row, hidden] of hideDecisions) {
        if (hidden) {
          if (row.classList.contains("ggpp-rmc-hidden")) continue;
          const holdsFocus = activeEl && (activeEl === row || row.contains(activeEl));
          const isActiveRow = row.classList.contains("active") || row.tabIndex === 0;
          if (firstVisibleRow && (holdsFocus || isActiveRow)) {
            firstVisibleRow.tabIndex = 0;
            if (holdsFocus && typeof firstVisibleRow.focus === "function") {
              try {
                firstVisibleRow.focus({ preventScroll: true });
              } catch {
                firstVisibleRow.focus();
              }
            }
          }
          if (row.getAttribute("data-ggpp-rmc-prev-tab") === null && row.hasAttribute("tabindex")) {
            row.setAttribute("data-ggpp-rmc-prev-tab", row.getAttribute("tabindex") ?? "");
          }
          row.tabIndex = -1;
          row.setAttribute("aria-hidden", "true");
          try {
            (row as HTMLElement & { inert?: boolean }).inert = true;
          } catch {}
        } else if (row.classList.contains("ggpp-rmc-hidden")) {
          const prevTab = row.getAttribute("data-ggpp-rmc-prev-tab");
          if (prevTab !== null) {
            if (prevTab === "") row.removeAttribute("tabindex");
            else row.setAttribute("tabindex", prevTab);
            row.removeAttribute("data-ggpp-rmc-prev-tab");
          }
          row.removeAttribute("aria-hidden");
          try {
            (row as HTMLElement & { inert?: boolean }).inert = false;
          } catch {}
        }
      }

      let hiddenByUs = 0;
      for (const [row, hidden] of hideDecisions) {
        const wasHidden = row.classList.contains("ggpp-rmc-hidden");
        row.classList.toggle("ggpp-rmc-hidden", hidden);
        if (hidden) {
          hiddenByUs++;
          row.hidden = true;
        } else if (wasHidden) {
          row.hidden = false;
        }
      }

      // 2. Hide/unhide non-button model footer elements (e.g. "Used 4 Neon model").
      const contentRoot = panel.querySelector<HTMLElement>(".mat-mdc-menu-content") ?? panel;
      const contentChildren = Array.from(contentRoot.children) as HTMLElement[];
      for (const child of contentChildren) {
        if (rowSet.has(child) || child.classList.contains("ggpp-rmc-moved-item") || isResponseDividerElement(child)) {
          continue;
        }
        let rawFooter = child.textContent ?? "";
        if (typeof child.cloneNode === "function" && child.querySelector?.("mat-icon, gem-icon, svg, [aria-hidden='true'], [style*='font-variation-settings']")) {
          const clone = child.cloneNode(true) as HTMLElement;
          clone.querySelectorAll?.("mat-icon, gem-icon, svg, [aria-hidden='true'], [style*='font-variation-settings']").forEach((n) => n.remove());
          rawFooter = clone.textContent ?? "";
        }
        const text = normalizeResponseMenuLabel(rawFooter);
        if (!text || !MODEL_FOOTER_RE.test(text)) continue;
        const hidden = shouldHideResponseItem(text, enabledKeys, customHidden, {
          testId: extractTestId(child),
          includeFooter: true,
        });
        if (hidden) hiddenByUs++;
        child.classList.toggle("ggpp-rmc-hidden", hidden);
      }

      // 3. Inject / sync moved Like & Star buttons when enabled and owning response is known.
      const owner = lastResponseEl && lastResponseEl.isConnected ? lastResponseEl : null;
      const activeBar =
        (lastActionBarEl && lastActionBarEl.isConnected ? lastActionBarEl : null) ??
        (owner ? findActionBarForOwner(owner) : null);
      const movedSpecs: MovedActionSpec[] = [];
      const zh = isZhMenu(panel);
      const zhHant = zh && isTraditionalZhMenu(panel);

      const likeAction = resolveInlineButtonAction(ctx.settings.likeAction, (ctx.settings as Record<string, unknown>).moveLikeToMenu);
      const starAction = resolveInlineButtonAction(ctx.settings.starAction, (ctx.settings as Record<string, unknown>).moveStarToMenu);

      if (owner && likeAction === "menu") {
        const likeBtn = findLikeButton(activeBar) ?? findLikeButton(owner);
        const clickable = resolveClickableTarget(likeBtn);
        if (likeBtn && clickable) {
          const active = isLikeButtonActive(likeBtn);
          movedSpecs.push({
            kind: "like",
            label: zh
              ? zhHant
                ? active
                  ? "已讚"
                  : "讚"
                : active
                  ? "已赞"
                  : "赞"
              : active
                ? "Liked"
                : "Good response",
            active,
            onTrigger: () => {
              clickable.click();
              scheduleScan();
            },
          });
        }
      }

      if (owner && starAction === "menu") {
        const starBtn = findStarButton(activeBar) ?? findStarButton(owner);
        const clickable = resolveClickableTarget(starBtn);
        if (starBtn && clickable) {
          const active = isStarButtonActive(starBtn);
          movedSpecs.push({
            kind: "star",
            label: zh ? (active ? "取消收藏" : "收藏") : (active ? "Unstar" : "Star"),
            active,
            onTrigger: () => {
              clickable.click();
              scheduleScan();
            },
          });
        }
      }

      syncMovedMenuItems(panel, movedSpecs);

      // 4. Clean up orphaned dividers (leading, trailing, or consecutive).
      const allDividers: HTMLElement[] = [];
      for (const container of [contentRoot, panel]) {
        for (const child of Array.from(container.children) as HTMLElement[]) {
          if (isResponseDividerElement(child) && !allDividers.includes(child)) {
            allDividers.push(child);
          }
        }
      }
      const orphaned = new Set<Element>(findOrphanedDividers(panel, "ggpp-rmc-hidden"));
      for (const div of allDividers) {
        div.classList.toggle("ggpp-rmc-hidden", orphaned.has(div));
      }

      // 4b. Collapse non-menuitem wrapper div/li elements whose children are all .ggpp-rmc-hidden.
      for (const container of [contentRoot, panel]) {
        for (const child of Array.from(container.children) as HTMLElement[]) {
          const tag = child.tagName;
          if (tag !== "DIV" && tag !== "LI") continue;
          const role = child.getAttribute("role") ?? "";
          if (
            role.startsWith("menuitem") ||
            child.classList.contains("ggpp-native-item") ||
            child.classList.contains("ggpp-rmc-moved-item")
          ) {
            child.classList.remove("ggpp-rmc-hidden-wrap");
            continue;
          }
          const kids = Array.from(child.children);
          const allKidsHidden = kids.length > 0 && kids.every((k) => k.classList.contains("ggpp-rmc-hidden"));
          child.classList.toggle("ggpp-rmc-hidden-wrap", allKidsHidden);
        }
      }

      // 5. Collapse the menu shell when we hid at least one item and zero visible items remain
      // so Gemini doesn't render an empty dark rounded pill.
      // Wait for the `menus` plugin (`data-ggpp-menus-ready="1"`) before collapsing so we never
      // hide the panel before `Used <model> model` (or other GG++ items) are injected.
      const visibleRemaining = countVisibleResponseMenuItems(panel, "ggpp-rmc-hidden");
      const menusReady = panel.getAttribute("data-ggpp-menus-ready") === "1";
      const isEmptyPanel = menusReady && visibleRemaining === 0;
      panel.classList.toggle("ggpp-rmc-empty-panel", isEmptyPanel);
      if (menusReady && lastMoreTriggerEl && lastMoreTriggerEl.isConnected) {
        if (visibleRemaining === 0) {
          const sig = computeEmptyTriggerSig();
          confirmedEmptyTriggers.set(lastMoreTriggerEl, sig);
          lastMoreTriggerEl.classList.add("ggpp-rmc-empty-trigger");
          syncInlineWrapperForBtn(lastMoreTriggerEl);
          if (lastActionBarEl?.matches?.("message-actions, .response-actions") || lastActionBarEl?.closest?.("message-actions")) {
            legacyConfirmedEmptySig = sig;
            syncInlineButtons();
          }
        } else {
          confirmedEmptyTriggers.delete(lastMoreTriggerEl);
          lastMoreTriggerEl.classList.remove("ggpp-rmc-empty-trigger");
          syncInlineWrapperForBtn(lastMoreTriggerEl);
          if (legacyConfirmedEmptySig !== null) {
            legacyConfirmedEmptySig = null;
            syncInlineButtons();
          }
        }
      }

      panel.setAttribute("data-ggpp-rmc-ready", "1");
    }

    function scan() {
      scheduled = false;
      rafId = 0;
      if (mutating) return;

      mutating = true;
      try {
        document.querySelectorAll<HTMLElement>("[data-ggpp-rmc-ready='1'], .ggpp-rmc-empty-panel").forEach((p) => {
          if (!isMenuPanelOpen(p)) {
            p.removeAttribute("data-ggpp-rmc-ready");
            p.classList.remove("ggpp-rmc-empty-panel");
          }
        });

        const panels = Array.from(document.querySelectorAll<HTMLElement>(RESPONSE_PANEL_SEL)).filter(
          (p) =>
            isMenuPanelOpen(p) &&
            (isVisible(p) || p.classList.contains("ggpp-rmc-empty-panel")) &&
            isResponseOverflowMenu(p),
        );
        if (!panels.length) return;

        const panelSet = new Set(panels);
        const roots = panels.filter((p) => {
          let cur = p.parentElement;
          while (cur) {
            if (panelSet.has(cur)) return false;
            cur = cur.parentElement;
          }
          return true;
        });

        for (const p of roots) processPanel(p);
      } finally {
        mutating = false;
      }
    }

    function scheduleScan() {
      if (scheduled) return;
      scheduled = true;
      rafId = requestAnimationFrame(scan);
    }

    const isNoiseNode = (n: Node) =>
      n.nodeType === 1 &&
      ((n as Element).classList?.contains("mat-ripple-element") ||
        (n as Element).classList?.contains("ggpp-rmc-moved-item"));

    const SKIP_MUTATION_SEL =
      "[data-chat-scrollport], [data-chat-composer-dock], [data-lexical-editor], infinite-scroller, message-content, [data-model-response-turn-id], rich-textarea, .ql-editor";
    const OVERLAY_CONTAINER_SEL =
      ".cdk-overlay-container, .cdk-overlay-popover, .cdk-overlay-pane, [data-base-ui-portal], [data-floating-ui-portal], gem-menu, [role='menu']";
    const OVERLAY_NODE_SEL =
      ".cdk-overlay-popover, .cdk-overlay-pane, .mat-mdc-menu-panel, [data-base-ui-portal], [data-floating-ui-portal], gem-menu, [role='menu']";

    const nodeMatchesOverlay = (n: Node): boolean => {
      if (n.nodeType !== 1) return false;
      const el = n as Element;
      return Boolean(el.matches?.(OVERLAY_NODE_SEL) || el.querySelector?.("gem-menu, .mat-mdc-menu-panel, [role='menu']"));
    };

    const isOverlayMutation = (r: MutationRecord): boolean => {
      const t = r.target as Element | null;
      if (t?.closest?.(OVERLAY_CONTAINER_SEL)) return true;
      const added = r.addedNodes;
      for (let i = 0; i < added.length; i++) {
        if (nodeMatchesOverlay(added[i])) return true;
      }
      const removed = r.removedNodes;
      for (let i = 0; i < removed.length; i++) {
        if (nodeMatchesOverlay(removed[i])) return true;
      }
      return false;
    };

    const mo = new MutationObserver((records) => {
      if (mutating) return;
      let urgentOverlay = false;
      let lastTarget: Node | null = null;
      let lastSkip = false;
      for (let idx = 0; idx < records.length; idx++) {
        const r = records[idx];
        const target = r.target as Element | null;
        if (r.type === "attributes" && r.attributeName === "data-ggpp-menus-ready") {
          if (target?.matches?.(RESPONSE_PANEL_SEL)) {
            urgentOverlay = true;
            break;
          }
          continue;
        }
        if (r.target !== lastTarget) {
          lastTarget = r.target;
          lastSkip = isStreamingOrEditorNode(r.target);
        }
        if (lastSkip) continue;
        if (
          target?.closest?.(SKIP_MUTATION_SEL) &&
          !target.closest?.("[role='menu'], gem-menu, .mat-mdc-menu-panel") &&
          !isOverlayMutation(r)
        ) {
          continue;
        }
        let hit = false;
        const added = r.addedNodes;
        for (let i = 0; i < added.length; i++) {
          if (!isNoiseNode(added[i])) { hit = true; break; }
        }
        if (!hit) {
          const removed = r.removedNodes;
          for (let i = 0; i < removed.length; i++) {
            if (!isNoiseNode(removed[i])) { hit = true; break; }
          }
        }
        if (hit && isOverlayMutation(r)) {
          urgentOverlay = true;
          break;
        }
      }
      if (urgentOverlay) {
        // Defer HTML .cdk-overlay-popover menus to rAF so Angular finishes showPopover() + focus init
        // before rows are hidden; classic .cdk-overlay-container menus can still clean synchronously.
        const hasPopover = !!document.querySelector(".cdk-overlay-popover gem-menu, .cdk-overlay-popover [role='menu']");
        const hasMountedRows = !!document.querySelector(`${RESPONSE_PANEL_SEL} ${RESPONSE_ROW_SEL}`);
        if (!hasPopover && hasMountedRows) scan();
        scheduleScan();
      }
    });

    const rmcObserveRoot = document.body ?? document.documentElement;
    if (rmcObserveRoot) {
      mo.observe(rmcObserveRoot, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-ggpp-menus-ready"],
      });
    }
    const isModelBadgeOnlyMutation = (records: MutationRecord[]): boolean => {
      if (!records.length) return false;
      const isBadgeNode = (n: Node | null | undefined): boolean => {
        if (!n || typeof n !== "object") return false;
        const el = (n as Element).nodeType === 3 ? (n as Node).parentElement : (n as HTMLElement);
        if (!el || typeof el.matches !== "function") return false;
        return Boolean(
          el.matches(".ggpp-reply-model, .ggpp-star-btn, .ggpp-rmc-moved-item") ||
            el.closest?.(".ggpp-reply-model, .ggpp-star-btn, .ggpp-rmc-moved-item"),
        );
      };
      for (const r of records) {
        if (r.type !== "childList") return false;
        if (isBadgeNode(r.target)) continue;
        const total = r.addedNodes.length + r.removedNodes.length;
        if (total === 0) return false;
        for (let i = 0; i < r.addedNodes.length; i++) {
          if (!isBadgeNode(r.addedNodes[i])) return false;
        }
        for (let i = 0; i < r.removedNodes.length; i++) {
          if (!isBadgeNode(r.removedNodes[i])) return false;
        }
      }
      return true;
    };

    ctx.cleanup(
      gemini.watch(`${gemini.SEL.responseActions}, .ggpp-fallback-action-bar`, (bar) => {
        syncInlineBar(bar);
        const barMo = new MutationObserver((records) => {
          if (isModelBadgeOnlyMutation(records)) return;
          syncInlineBar(bar);
        });
        barMo.observe(bar, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-expanded"] });
        return () => barMo.disconnect();
      }),
    );
    syncInlineButtons();
    scheduleScan();

    ctx.on("gemini:route", () => syncInlineButtons());
    ctx.on("gemini:response-end", () => syncInlineButtons());
    ctx.on("settings:responseMenuCleaner", () => {
      syncInlineButtons();
      scheduleScan();
    });
    ctx.on("settings:responseModel", () => syncInlineButtons());
    ctx.on("settings:noShareLink", () => syncInlineButtons());
    ctx.on("kernel:changed", () => syncInlineButtons());

    ctx.cleanup(() => {
      mo.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
      document.querySelectorAll("[data-ggpp-rmc-ready]").forEach((el) => el.removeAttribute("data-ggpp-rmc-ready"));
      document.querySelectorAll(".ggpp-rmc-empty-panel, .ggpp-rmc-empty-trigger, .ggpp-rmc-hidden-wrap, .ggpp-rmc-inline-wrap-hidden").forEach((el) =>
        el.classList.remove("ggpp-rmc-empty-panel", "ggpp-rmc-empty-trigger", "ggpp-rmc-hidden-wrap", "ggpp-rmc-inline-wrap-hidden"),
      );
      document.querySelectorAll(".ggpp-rmc-moved-item").forEach((el) => el.remove());
      document.querySelectorAll<HTMLElement>(".ggpp-rmc-hidden, .ggpp-rmc-moved-inline").forEach((el) => {
        el.classList.remove("ggpp-rmc-hidden", "ggpp-rmc-moved-inline");
        el.hidden = false;
        el.removeAttribute("aria-hidden");
        const prevTab = el.getAttribute("data-ggpp-rmc-prev-tab");
        if (prevTab !== null) {
          if (prevTab === "") el.removeAttribute("tabindex");
          else el.setAttribute("tabindex", prevTab);
          el.removeAttribute("data-ggpp-rmc-prev-tab");
        }
        try {
          (el as HTMLElement & { inert?: boolean }).inert = false;
        } catch {}
      });
    });
  },
});
