import { definePlugin } from "../../shims/types";
import { debounce, eventElement, h, icon } from "../../../../src/lib/dom";
import { fetchExternalImageAsDataUrl, isCspAllowedGeminiImageUrl } from "../../../../src/lib/externalImage";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";
import type { UiApi } from "../ui";
import {
  collectPopupSections,
  findItemIconSlot,
  findOrphanedDividerIndices,
  isConnectorsSection,
  isLeafIconSlot,
  isMentionDividerElement,
  isMentionPopup,
  isMissingIconSlot,
  isStylesSection,
  MENTION_POPUP_SEL,
  pickDefaultMentionRow,
  type DividerCleanupEntry,
  type MentionRowInfo,
} from "./dom";
import {
  emptyMentionState,
  getIconPreset,
  ICON_COLORS,
  ICON_PRESETS,
  moveItemInSection,
  normalizeMentionState,
  resolveAutoIcon,
  sanitizeIconUrl,
  setCustomIcon,
  sortSectionItems,
  toggleHidden,
  togglePin,
  type CustomIconSpec,
  type MentionState,
} from "./store";

const AT_ICON = [
  "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  "M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.92 7.94",
];

const UP_ICON = ["M18 15l-6-6-6 6"];
const DOWN_ICON = ["M6 9l6 6 6-6"];

const CSS = `
.ggpp-bm-row {
  position: relative !important;
}
.ggpp-bm-row.ggpp-bm-hidden,
.ggpp-bm-row.ggpp-bm-moved-to-top,
.ggpp-bm-row.ggpp-bm-section-collapsed,
.ggpp-bm-divider-hidden,
.ggpp-bm-empty-wrap {
  display: none !important;
}
.ggpp-bm-row.ggpp-bm-default-active,
.ggpp-bm-proxy-row.ggpp-bm-default-active {
  background: var(--ggpp-hover, rgb(227 227 227 / 10%)) !important;
  border-radius: 12px;
}
.ggpp-bm-has-footer .mat-mdc-menu-content,
.ggpp-bm-has-footer > :not(.ggpp-bm-row):not(.ggpp-bm-sec-toggle):not(.ggpp-bm-hidden-bar):not(.ggpp-bm-revealed-group):not(.ggpp-bm-pinned-group) {
  padding-bottom: 4px !important;
  margin-bottom: 0 !important;
}
.ggpp-bm-sec-toggle {
  cursor: pointer !important;
  user-select: none;
  display: flex !important;
  align-items: center !important;
  gap: 6px !important;
}
.ggpp-bm-sec-toggle:hover {
  color: var(--ggpp-fg, #e3e3e3) !important;
}
.ggpp-bm-sec-caret {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  opacity: 0.8;
  transition: transform 0.14s ease;
}
.ggpp-bm-sec-caret svg {
  width: 13px;
  height: 13px;
}
.ggpp-bm-sec-toggle[data-ggpp-bm-collapsed="1"] .ggpp-bm-sec-caret {
  transform: rotate(-90deg);
}
.ggpp-bm-sec-count {
  font-size: 11px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--ggpp-hover, rgb(227 227 227 / 10%));
  color: var(--ggpp-fg-3, #8e918f);
  line-height: 16px;
}
.ggpp-bm-row.ggpp-bm-over {
  box-shadow: inset 0 2px 0 0 var(--ggpp-accent, #a8c7fa) !important;
}
.ggpp-bm-row.ggpp-bm-drag {
  opacity: 0.55;
}
.ggpp-bm-slot-replaced {
  border: none !important;
  border-color: transparent !important;
  outline: none !important;
  box-shadow: none !important;
  background: transparent !important;
  position: relative;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  overflow: visible !important;
}
.ggpp-bm-slot-replaced > :not(.ggpp-bm-icon) {
  display: none !important;
}
.ggpp-bm-native-hidden {
  display: none !important;
}
.ggpp-bm-icon {
  width: 20px;
  height: 20px;
  min-width: 20px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  font-size: 13px;
  line-height: 1;
  user-select: none;
  box-sizing: border-box;
}
.ggpp-bm-icon-injected {
  margin-right: 10px;
}
.ggpp-bm-icon.ggpp-bm-icon-preset {
  background: color-mix(in srgb, var(--ggpp-bm-c, #a78bfa) 18%, transparent);
  color: var(--ggpp-bm-c, #a78bfa);
  border: 1px solid color-mix(in srgb, var(--ggpp-bm-c, #a78bfa) 35%, transparent);
}
.ggpp-bm-icon.ggpp-bm-icon-preset svg {
  width: 13px;
  height: 13px;
}
.ggpp-bm-icon.ggpp-bm-icon-monogram {
  background: color-mix(in srgb, var(--ggpp-bm-c, #60a5fa) 20%, transparent);
  color: var(--ggpp-bm-c, #60a5fa);
  border: 1px solid color-mix(in srgb, var(--ggpp-bm-c, #60a5fa) 38%, transparent);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: -0.02em;
}
.ggpp-bm-icon.ggpp-bm-icon-emoji {
  background: var(--ggpp-hover, rgb(227 227 227 / 8%));
  font-size: 14px;
}
.ggpp-bm-icon.ggpp-bm-icon-url img {
  width: 18px;
  height: 18px;
  border-radius: 4px;
  object-fit: cover;
  display: block;
}
.ggpp-bm-actions {
  position: absolute;
  right: 8px;
  top: 50%;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px 4px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--ggpp-surface, #282a2c) 92%, transparent);
  border: 1px solid var(--ggpp-border-soft, #333537);
  box-shadow: 0 2px 6px rgb(0 0 0 / 22%);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s ease, background 0.12s ease, border-color 0.12s ease;
  z-index: 5;
}
.ggpp-bm-row:hover > .ggpp-bm-actions,
.ggpp-bm-proxy-row:hover > .ggpp-bm-actions,
.ggpp-bm-actions:focus-within,
.ggpp-bm-actions.ggpp-bm-has-pin {
  opacity: 1;
  pointer-events: auto;
}
/* Resting pinned indicator: align with Gemini's native unboxed 16px muted pushpin */
.ggpp-bm-actions.ggpp-bm-has-pin {
  right: 12px !important;
  padding: 0 !important;
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
}
.ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-btn:not(.ggpp-bm-pin-btn) {
  display: none !important;
}
.ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-pin-btn {
  width: 20px;
  height: 20px;
  color: var(--ggpp-fg-2, #c4c7c5) !important;
}
.ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-pin-btn svg {
  width: 16px;
  height: 16px;
}
/* Expand into full hover toolbar on row hover / action focus */
.ggpp-bm-row:hover > .ggpp-bm-actions.ggpp-bm-has-pin,
.ggpp-bm-proxy-row:hover > .ggpp-bm-actions.ggpp-bm-has-pin,
.ggpp-bm-actions.ggpp-bm-has-pin:focus-within {
  right: 8px !important;
  padding: 2px 4px !important;
  background: color-mix(in srgb, var(--ggpp-surface, #282a2c) 92%, transparent) !important;
  border: 1px solid var(--ggpp-border-soft, #333537) !important;
  box-shadow: 0 2px 6px rgb(0 0 0 / 22%) !important;
}
.ggpp-bm-row:hover > .ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-btn,
.ggpp-bm-proxy-row:hover > .ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-btn,
.ggpp-bm-actions.ggpp-bm-has-pin:focus-within .ggpp-bm-btn {
  display: inline-flex !important;
}
.ggpp-bm-row:hover > .ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-pin-btn,
.ggpp-bm-proxy-row:hover > .ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-pin-btn,
.ggpp-bm-actions.ggpp-bm-has-pin:focus-within .ggpp-bm-pin-btn {
  width: 22px;
  height: 22px;
  color: var(--ggpp-accent, #a8c7fa) !important;
}
.ggpp-bm-row:hover > .ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-pin-btn svg,
.ggpp-bm-proxy-row:hover > .ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-pin-btn svg,
.ggpp-bm-actions.ggpp-bm-has-pin:focus-within .ggpp-bm-pin-btn svg {
  width: 14px;
  height: 14px;
}
.ggpp-bm-btn {
  width: 22px;
  height: 22px;
  padding: 0;
  margin: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ggpp-fg-2, #c4c7c5);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 0.1s ease, color 0.1s ease;
}
.ggpp-bm-btn:hover {
  background: var(--ggpp-hover, rgb(227 227 227 / 12%));
  color: var(--ggpp-fg, #e3e3e3);
}
.ggpp-bm-btn.ggpp-bm-active {
  color: var(--ggpp-accent, #a8c7fa);
}
.ggpp-bm-btn svg {
  width: 14px;
  height: 14px;
}
.ggpp-bm-pinned-group {
  padding: 4px 0 6px;
  margin-bottom: 4px;
  border-bottom: 1px solid var(--ggpp-border-soft, rgb(255 255 255 / 10%));
}
.ggpp-bm-pinned-head {
  font-size: 12px;
  font-weight: 500;
  color: var(--ggpp-fg-3, #8e918f);
  padding: 4px 16px 6px;
  display: flex;
  align-items: center;
  gap: 6px;
  user-select: none;
}
.ggpp-bm-pinned-head svg {
  width: 14px;
  height: 14px;
  color: var(--ggpp-fg-2, #c4c7c5);
}
.ggpp-bm-proxy-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 16px;
  cursor: pointer;
  border-radius: 8px;
  color: var(--ggpp-fg, #e3e3e3);
  font-size: 14px;
  line-height: 1.35;
  transition: background 0.1s ease;
}
.ggpp-bm-proxy-row:hover {
  background: var(--ggpp-hover, rgb(227 227 227 / 8%));
}
.ggpp-bm-proxy-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ggpp-bm-hidden-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 14px;
  margin-top: 0;
  border-top: 1px solid var(--ggpp-border-soft, rgb(255 255 255 / 10%));
  font-size: 12px;
  color: var(--ggpp-fg-3, #8e918f);
}
.ggpp-bm-hidden-bar button {
  border: none;
  background: transparent;
  color: var(--ggpp-accent, #a8c7fa);
  font-size: 12px;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 6px;
}
.ggpp-bm-hidden-bar button:hover {
  background: var(--ggpp-hover, rgb(227 227 227 / 8%));
}
.ggpp-bm-revealed-group {
  margin-top: 4px;
  padding: 4px 0 2px;
  border-top: 1px solid var(--ggpp-border-soft, rgb(255 255 255 / 10%));
}
.ggpp-bm-revealed-row {
  opacity: 0.72;
}
.ggpp-bm-revealed-row:hover {
  opacity: 1;
}
.ggpp-bm-unhide-btn {
  margin-left: auto;
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--ggpp-fg-2, #c4c7c5);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 0.1s ease, color 0.1s ease;
}
.ggpp-bm-unhide-btn:hover {
  background: var(--ggpp-hover, rgb(227 227 227 / 12%));
  color: var(--ggpp-accent, #a8c7fa);
}
.ggpp-bm-unhide-btn svg {
  width: 14px;
  height: 14px;
}
/* Icon picker modal */
.ggpp-bm-picker {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.ggpp-bm-picker-sec {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ggpp-bm-picker-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--ggpp-fg-2, #c4c7c5);
}
.ggpp-bm-preset-grid {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 6px;
}
.ggpp-bm-preset-btn {
  height: 34px;
  border-radius: 8px;
  border: 1px solid var(--ggpp-border-soft, #333537);
  background: var(--ggpp-surface, #282a2c);
  color: var(--ggpp-fg, #e3e3e3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.ggpp-bm-preset-btn:hover {
  border-color: var(--ggpp-accent, #a8c7fa);
}
.ggpp-bm-preset-btn.selected {
  border-color: var(--ggpp-accent, #a8c7fa);
  background: color-mix(in srgb, var(--ggpp-accent, #a8c7fa) 20%, transparent);
}
.ggpp-bm-color-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.ggpp-bm-swatch {
  appearance: none;
  -webkit-appearance: none;
  width: 22px;
  height: 22px;
  border-radius: 999px;
  border: 2px solid transparent;
  cursor: pointer;
  padding: 0;
}
.ggpp-bm-swatch.selected {
  border-color: var(--ggpp-fg, #fff);
  transform: scale(1.1);
}
.ggpp-bm-input-row {
  display: flex;
  gap: 8px;
  align-items: center;
}
.ggpp-bm-input {
  flex: 1;
  min-width: 0;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid var(--ggpp-border, #444746);
  background: var(--ggpp-surface, #282a2c);
  color: var(--ggpp-fg, #e3e3e3);
  font-size: 13px;
  outline: none;
}
.ggpp-bm-input:focus {
  border-color: var(--ggpp-accent, #a8c7fa);
}
`;

function buildCustomIconEl(spec: CustomIconSpec | null, autoLabel: string | null): HTMLElement | null {
  if (spec) {
    if (spec.kind === "preset") {
      const preset = getIconPreset(spec.id);
      if (preset) {
        const color = spec.color || preset.defaultColor;
        const el = h("span", { class: "ggpp-bm-icon ggpp-bm-icon-preset", "aria-hidden": "true" }, icon(preset.paths, 13));
        el.style.setProperty("--ggpp-bm-c", color);
        return el;
      }
    } else if (spec.kind === "emoji") {
      return h("span", { class: "ggpp-bm-icon ggpp-bm-icon-emoji", "aria-hidden": "true" }, spec.value);
    } else if (spec.kind === "url") {
      const img = h("img", { src: spec.value, alt: "", referrerpolicy: "no-referrer" });
      return h("span", { class: "ggpp-bm-icon ggpp-bm-icon-url", "aria-hidden": "true" }, img);
    }
  }
  if (!autoLabel) return null;
  const auto = resolveAutoIcon(autoLabel);
  if (auto.kind === "preset") {
    const el = h("span", { class: "ggpp-bm-icon ggpp-bm-icon-preset", "aria-hidden": "true" }, icon(auto.preset.paths, 13));
    el.style.setProperty("--ggpp-bm-c", auto.color);
    return el;
  }
  const el = h("span", { class: "ggpp-bm-icon ggpp-bm-icon-monogram", "aria-hidden": "true" }, auto.text);
  el.style.setProperty("--ggpp-bm-c", auto.color);
  return el;
}

export default definePlugin({
  id: "betterMentions",
  name: "BetterMentions",
  description: "Pin, reorder, hide, and customize icons for options in Gemini's @ mention popup, with smart default icons for connectors without one.",
  tags: ["Composer"],
  icon: AT_ICON,
  enabledByDefault: true,
  updated: "2026-12-13",
  dependencies: ["gemini", "ui"],
  liveSettings: true,
  settings: {
    pinMode: {
      type: "select",
      label: "Pinned items placement",
      description: "Place pinned options at the top of their own section, or collect them into a Pinned group at the top of the @ popup.",
      options: [
        { value: "section", label: "Top of each section" },
        { value: "top", label: "Pinned group at top" },
      ],
      default: "section",
    },
    collapseStylesByDefault: {
      type: "boolean",
      label: "Collapse Styles section by default",
      description: "Start with the Styles section folded in the @ popup; click Styles to expand or collapse (auto-expands when filtering with @query).",
      default: true,
    },
    defaultSelectFirstConnector: {
      type: "boolean",
      label: "Select first connector by default",
      description: "Automatically highlight the first visible connector when the @ popup opens so pressing Enter or Tab selects it immediately.",
      default: true,
    },
    autoFillMissingIcons: {
      type: "boolean",
      label: "Auto-fill missing connector icons",
      description: "Replace empty square placeholders on connectors that lack a native icon with crisp default icons.",
      default: true,
    },
    allowHide: {
      type: "boolean",
      label: "Allow hiding options",
      description: "Show a Hide button on @ popup items to hide unused connectors or styles (restorable from the popup footer).",
      default: true,
    },
    showControls: {
      type: "boolean",
      label: "Show hover controls",
      description: "Show pin, sort, icon, and hide buttons when hovering an option in the @ popup.",
      default: true,
    },
  },
  async start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const ui = ctx.use<UiApi>("ui");
    ctx.css(CSS);

    let state: MentionState = normalizeMentionState(await ctx.data.get("state", emptyMentionState()));
    let revealHidden = false;
    let stylesExpandedOverride: boolean | null = null;
    let mutating = false;
    let scheduled = false;
    let dragState: { sectionKey: string; key: string } | null = null;
    let activeDefaultEl: HTMLElement | null = null;
    let activeDefaultClickTarget: HTMLElement | null = null;
    let defaultSelectionApplied = false;
    let defaultSelectionIsConnector = false;
    let defaultHoverOrigin: { x: number; y: number } | null = null;
    let synthesizingHover = false;

    const clearDefaultSelection = () => {
      if (activeDefaultEl) {
        activeDefaultEl.classList.remove("ggpp-bm-default-active");
      }
      document.querySelectorAll(".ggpp-bm-default-active").forEach((el) => el.classList.remove("ggpp-bm-default-active"));
      activeDefaultEl = null;
      activeDefaultClickTarget = null;
      defaultHoverOrigin = null;
    };

    const onDefaultKeyDown = (e: KeyboardEvent) => {
      if (!activeDefaultEl || !activeDefaultClickTarget || !activeDefaultClickTarget.isConnected) return;
      const target = eventElement(e.target);
      if (target?.closest?.("#ggpp-layer, .ggpp-backdrop, .ggpp-modal") || document.querySelector("#ggpp-layer .ggpp-backdrop")) {
        return;
      }
      if (activeDefaultEl.hidden || !activeDefaultEl.isConnected) {
        clearDefaultSelection();
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Escape") {
        clearDefaultSelection();
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        const target = activeDefaultClickTarget;
        clearDefaultSelection();
        target.click();
      }
    };
    window.addEventListener("keydown", onDefaultKeyDown, true);
    ctx.cleanup(() => window.removeEventListener("keydown", onDefaultKeyDown, true));

    const persist = debounce(() => {
      void ctx.data.set("state", state);
    }, 200);
    ctx.cleanup(() => persist.cancel());

    const updateState = (next: MentionState) => {
      state = next;
      persist();
      if (mutating) scheduleScan();
      else scan();
    };

    ctx.on("data:changed", ({ key, value }: { key: string; value: unknown }) => {
      if (key !== "betterMentions:state") return;
      state = normalizeMentionState(value);
      scheduleScan();
    });

    const preventFocusLoss = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };

    let suppressRowClickUntil = 0;
    const onWindowClickCapture = (e: MouseEvent) => {
      if (Date.now() >= suppressRowClickUntil) return;
      const target = eventElement(e.target);
      if (target?.closest?.("#ggpp-layer, .ggpp-backdrop, .ggpp-modal, .ggpp-bm-modal")) return;
      suppressRowClickUntil = 0;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    };
    window.addEventListener("click", onWindowClickCapture, true);
    ctx.cleanup(() => window.removeEventListener("click", onWindowClickCapture, true));

    function makeActionBtn(
      paths: string[],
      title: string,
      active: boolean,
      onClick: () => void,
      extraClass = "",
    ): HTMLElement {
      // Render as <span role="button"> rather than <button> because mention rows are native
      // <button> elements; nesting <button> inside <button> breaks click dispatch in Firefox/Gecko.
      const btn = h(
        "span",
        {
          role: "button",
          tabindex: "0",
          class: `ggpp-bm-btn${active ? " ggpp-bm-active" : ""}${extraClass ? ` ${extraClass}` : ""}`,
          "aria-label": title,
          "data-ggpp-tooltip": title,
          "data-ggpp-tooltip-pos": "above",
        },
        icon(paths, 14),
      );
      let lastPointerTriggerAt = 0;
      btn.addEventListener("pointerdown", (e: PointerEvent) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        lastPointerTriggerAt = Date.now();
        suppressRowClickUntil = lastPointerTriggerAt + 450;
        onClick();
      });
      btn.addEventListener("mousedown", (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      });
      btn.addEventListener("click", (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (Date.now() - lastPointerTriggerAt < 500) return;
        onClick();
      });
      btn.addEventListener("keydown", (e: KeyboardEvent) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onClick();
      });
      return btn;
    }

    function openIconPicker(itemKey: string, label: string) {
      const current = state.icons[itemKey];
      let selectedPresetId = current?.kind === "preset" ? current.id : ICON_PRESETS[0].id;
      let selectedColor =
        current?.kind === "preset" ? (current.color ?? getIconPreset(current.id)?.defaultColor ?? ICON_COLORS[0]) : ICON_COLORS[0];

      const presetButtons: HTMLButtonElement[] = [];
      const swatchButtons: HTMLButtonElement[] = [];

      const refreshSelection = () => {
        for (const btn of presetButtons) {
          btn.classList.toggle("selected", btn.dataset.id === selectedPresetId);
          btn.style.color = btn.dataset.id === selectedPresetId ? selectedColor : "";
        }
        for (const sw of swatchButtons) {
          sw.classList.toggle("selected", sw.dataset.color === selectedColor);
        }
      };

      const presetGrid = h(
        "div",
        { class: "ggpp-bm-preset-grid" },
        ICON_PRESETS.map((p) => {
          const b = h(
            "button",
            {
              type: "button",
              class: "ggpp-bm-preset-btn",
              dataset: { id: p.id },
              title: p.label,
              "aria-label": p.label,
              onclick: () => {
                selectedPresetId = p.id;
                refreshSelection();
              },
            },
            icon(p.paths, 16),
          );
          presetButtons.push(b);
          return b;
        }),
      );

      const colorRow = h(
        "div",
        { class: "ggpp-bm-color-row" },
        ICON_COLORS.map((c) => {
          const sw = h("button", {
            type: "button",
            class: "ggpp-bm-swatch",
            dataset: { color: c },
            "aria-label": c,
            style: { backgroundColor: c },
            onclick: () => {
              selectedColor = c;
              refreshSelection();
            },
          });
          swatchButtons.push(sw);
          return sw;
        }),
      );

      const emojiInput = h("input", {
        type: "text",
        class: "ggpp-bm-input",
        placeholder: "e.g. 🚀, 💻, 🔧",
        value: current?.kind === "emoji" ? current.value : "",
      }) as HTMLInputElement;

      const urlInput = h("input", {
        type: "url",
        class: "ggpp-bm-input",
        placeholder: "https://example.com/icon.png",
        value: current?.kind === "url" ? current.value : "",
      }) as HTMLInputElement;

      refreshSelection();

      let modalHandle: ReturnType<UiApi["modal"]> | null = null;

      const applyPreset = () => {
        updateState(setCustomIcon(state, itemKey, { kind: "preset", id: selectedPresetId, color: selectedColor }));
        modalHandle?.close();
      };

      const applyEmoji = () => {
        const val = emojiInput.value.trim();
        if (!val) return;
        updateState(setCustomIcon(state, itemKey, { kind: "emoji", value: Array.from(val).slice(0, 4).join("") }));
        modalHandle?.close();
      };

      let urlApplyBusy = false;
      const urlApplyBtn = ui.button("Apply", () => void applyUrl());

      const applyUrl = async () => {
        if (urlApplyBusy) return;
        const safe = sanitizeIconUrl(urlInput.value);
        if (!safe) {
          ui.toast({ title: "Invalid icon URL", body: "Use an https://, http://, or data:image/ URL.", icon: I.info });
          return;
        }
        let finalValue = safe;
        if (!isCspAllowedGeminiImageUrl(safe)) {
          urlApplyBusy = true;
          const prevLabel = urlApplyBtn.textContent;
          urlApplyBtn.disabled = true;
          urlApplyBtn.textContent = "Loading…";
          try {
            finalValue = await fetchExternalImageAsDataUrl(safe, { maxSize: 64 });
          } catch (err) {
            ui.toast({
              title: "Could not load external icon",
              body: err instanceof Error ? err.message : "Failed to fetch external image.",
              icon: I.info,
            });
            return;
          } finally {
            urlApplyBusy = false;
            urlApplyBtn.disabled = false;
            urlApplyBtn.textContent = prevLabel;
          }
        }
        updateState(setCustomIcon(state, itemKey, { kind: "url", value: finalValue }));
        modalHandle?.close();
      };

      emojiInput.addEventListener("keydown", (e: KeyboardEvent) => {
        if (e.key === "Enter" && !e.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          applyEmoji();
        }
      });
      urlInput.addEventListener("keydown", (e: KeyboardEvent) => {
        if (e.key === "Enter" && !e.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          void applyUrl();
        }
      });

      const content = h(
        "div",
        { class: "ggpp-bm-picker" },
        h(
          "div",
          { class: "ggpp-bm-picker-sec" },
          h("div", { class: "ggpp-bm-picker-label" }, "Built-in icon & color"),
          presetGrid,
          colorRow,
          h("div", { class: "ggpp-bm-input-row" }, ui.button("Apply icon", applyPreset, "primary")),
        ),
        h(
          "div",
          { class: "ggpp-bm-picker-sec" },
          h("div", { class: "ggpp-bm-picker-label" }, "Or use an Emoji"),
          h("div", { class: "ggpp-bm-input-row" }, emojiInput, ui.button("Apply", applyEmoji)),
        ),
        h(
          "div",
          { class: "ggpp-bm-picker-sec" },
          h("div", { class: "ggpp-bm-picker-label" }, "Or paste an image URL"),
          h("div", { class: "ggpp-bm-input-row" }, urlInput, urlApplyBtn),
        ),
      );

      modalHandle = ui.modal({
        title: `Icon for ${label}`,
        icon: I.palette,
        width: 420,
        className: "ggpp-bm-modal",
        content,
        footer: [
          ui.button(
            "Reset to default",
            () => {
              updateState(setCustomIcon(state, itemKey, null));
              modalHandle?.close();
            },
            "ghost",
          ),
          ui.button("Close", () => modalHandle?.close()),
        ],
      });
    }

    const resolvingExternalUrls = new Set<string>();

    function maybeInlineExternalIcon(itemKey: string, custom: CustomIconSpec | null) {
      if (!custom || custom.kind !== "url" || isCspAllowedGeminiImageUrl(custom.value)) return;
      const cacheKey = `${itemKey}\0${custom.value}`;
      if (resolvingExternalUrls.has(cacheKey)) return;
      resolvingExternalUrls.add(cacheKey);
      void fetchExternalImageAsDataUrl(custom.value, { maxSize: 64 })
        .then((dataUrl) => {
          const cur = state.icons[itemKey];
          if (cur?.kind === "url" && cur.value === custom.value) {
            updateState(setCustomIcon(state, itemKey, { kind: "url", value: dataUrl }));
          }
        })
        .catch(() => {
          // Leave untouched if the remote host is unreachable.
        });
    }

    function applyRowIcon(rowEl: HTMLElement, itemKey: string, label: string, fixedFooter: boolean) {
      const custom = state.icons[itemKey] ?? null;
      maybeInlineExternalIcon(itemKey, custom);
      const slot = findItemIconSlot(rowEl);
      const existingInjected = rowEl.querySelector<HTMLElement>(":scope > .ggpp-bm-icon-injected");
      const existingSibling =
        slot?.previousElementSibling?.classList.contains("ggpp-bm-icon-sibling")
          ? (slot.previousElementSibling as HTMLElement)
          : null;

      // Re-scan automatically if a native connector <img> finishes failing after the first scan.
      const nativeImg =
        slot?.tagName?.toLowerCase() === "img"
          ? (slot as HTMLImageElement)
          : slot?.querySelector<HTMLImageElement>("img:not(.ggpp-bm-icon):not([data-ggpp-own])") ?? null;
      if (nativeImg && !nativeImg.closest(".ggpp-bm-icon") && nativeImg.dataset.ggppBmImgBound !== "1") {
        nativeImg.dataset.ggppBmImgBound = "1";
        nativeImg.addEventListener("error", () => scheduleScan(), { once: true });
      }

      const clearReplaced = () => {
        if (slot) {
          slot.classList.remove("ggpp-bm-slot-replaced", "ggpp-bm-native-hidden");
          slot.querySelector(":scope > .ggpp-bm-icon")?.remove();
          delete slot.dataset.ggppBmIconSig;
        }
        existingSibling?.remove();
        existingInjected?.remove();
        delete rowEl.dataset.ggppBmIconSig;
      };

      const needsAuto = !custom && !fixedFooter && !!ctx.settings.autoFillMissingIcons && isMissingIconSlot(slot);
      if (!custom && !needsAuto) {
        clearReplaced();
        return;
      }

      const sig = custom ? JSON.stringify(custom) : `auto:${label}`;
      if (slot) {
        if (isLeafIconSlot(slot)) {
          if (slot.dataset.ggppBmIconSig === sig && existingSibling && slot.classList.contains("ggpp-bm-native-hidden")) {
            return;
          }
          existingInjected?.remove();
          existingSibling?.remove();
          slot.classList.remove("ggpp-bm-slot-replaced");
          const iconEl = buildCustomIconEl(custom, needsAuto ? label : null);
          if (!iconEl) return;
          iconEl.classList.add("ggpp-bm-icon-sibling");
          if (typeof getComputedStyle === "function") {
            const mr = getComputedStyle(slot).marginRight;
            if (mr && mr !== "0px" && mr !== "auto") iconEl.style.marginRight = mr;
          }
          slot.classList.add("ggpp-bm-native-hidden");
          slot.before(iconEl);
          slot.dataset.ggppBmIconSig = sig;
        } else {
          if (slot.dataset.ggppBmIconSig === sig && slot.querySelector(":scope > .ggpp-bm-icon")) return;
          existingInjected?.remove();
          existingSibling?.remove();
          slot.classList.remove("ggpp-bm-native-hidden");
          slot.querySelector(":scope > .ggpp-bm-icon")?.remove();
          const iconEl = buildCustomIconEl(custom, needsAuto ? label : null);
          if (!iconEl) return;
          slot.classList.add("ggpp-bm-slot-replaced");
          slot.prepend(iconEl);
          slot.dataset.ggppBmIconSig = sig;
        }
      } else {
        if (rowEl.dataset.ggppBmIconSig === sig && existingInjected) return;
        existingInjected?.remove();
        const iconEl = buildCustomIconEl(custom, needsAuto ? label : null);
        if (!iconEl) return;
        iconEl.classList.add("ggpp-bm-icon-injected");
        rowEl.prepend(iconEl);
        rowEl.dataset.ggppBmIconSig = sig;
      }
    }

    function attachRowControls(
      host: HTMLElement,
      row: MentionRowInfo,
      sectionVisibleKeys: string[],
      indexInSection: number,
      isPinned: boolean,
      isHidden: boolean,
    ) {
      const existing = host.querySelector<HTMLElement>(":scope > .ggpp-bm-actions");
      if (!ctx.settings.showControls || row.fixedFooter) {
        existing?.remove();
        return;
      }

      const canUp = indexInSection > 0;
      const canDown = indexInSection < sectionVisibleKeys.length - 1;
      const hasCustomIcon = !!state.icons[row.key];
      const sig = `${row.key}|${row.sectionKey}|${isPinned ? 1 : 0}|${isHidden ? 1 : 0}|${hasCustomIcon ? 1 : 0}|${canUp ? 1 : 0}|${canDown ? 1 : 0}|${ctx.settings.allowHide ? 1 : 0}|${indexInSection}|${sectionVisibleKeys.join(",")}`;
      if (existing && existing.dataset.ggppBmSig === sig) return;

      existing?.remove();
      const actions = h("div", { class: `ggpp-bm-actions${isPinned ? " ggpp-bm-has-pin" : ""}`, dataset: { ggppBmSig: sig } });
      actions.addEventListener("pointerdown", preventFocusLoss);
      actions.addEventListener("mousedown", preventFocusLoss);
      actions.addEventListener("click", preventFocusLoss);

      actions.append(
        makeActionBtn(
          I.pin,
          isPinned ? "Unpin" : "Pin to top",
          isPinned,
          () => {
            updateState(togglePin(state, row.key));
          },
          "ggpp-bm-pin-btn",
        ),
      );

      if (canUp) {
        actions.append(
          makeActionBtn(UP_ICON, "Move up", false, () => {
            updateState(moveItemInSection(state, row.sectionKey, sectionVisibleKeys, row.key, indexInSection - 1));
          }),
        );
      }

      if (canDown) {
        actions.append(
          makeActionBtn(DOWN_ICON, "Move down", false, () => {
            updateState(moveItemInSection(state, row.sectionKey, sectionVisibleKeys, row.key, indexInSection + 1));
          }),
        );
      }

      actions.append(
        makeActionBtn(I.palette, "Custom icon", hasCustomIcon, () => {
          openIconPicker(row.key, row.label);
        }),
      );

      if (ctx.settings.allowHide) {
        actions.append(
          makeActionBtn(I.eyeOff, isHidden ? "Unhide" : "Hide option", isHidden, () => {
            updateState(toggleHidden(state, row.key));
          }),
        );
      }

      host.append(actions);
    }

    function bindRowDrag(row: MentionRowInfo, sectionVisibleKeys: string[]) {
      const el = row.el;
      if (row.fixedFooter) return;
      el.dataset.ggppBmSection = row.sectionKey;
      el.dataset.ggppBmKey = row.key;
      if (el.dataset.ggppBmDragBound === "1") return;
      el.dataset.ggppBmDragBound = "1";
      el.draggable = false;

      el.addEventListener("pointerdown", (e: PointerEvent) => {
        if (e.button !== 0 || eventElement(e.target)?.closest?.(".ggpp-bm-actions, button")) {
          el.draggable = false;
          return;
        }
        el.draggable = true;
        const disarm = () => {
          el.draggable = false;
          window.removeEventListener("pointerup", disarm, true);
          window.removeEventListener("mouseup", disarm, true);
        };
        window.addEventListener("pointerup", disarm, true);
        window.addEventListener("mouseup", disarm, true);
      });

      el.addEventListener("dragstart", (e: DragEvent) => {
        const sk = el.dataset.ggppBmSection ?? "";
        const k = el.dataset.ggppBmKey ?? "";
        if (!sk || !k) return;
        dragState = { sectionKey: sk, key: k };
        e.dataTransfer?.setData("text/x-ggpp-mention", `${sk}\n${k}`);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
        el.classList.add("ggpp-bm-drag");
      });

      el.addEventListener("dragend", () => {
        dragState = null;
        el.draggable = false;
        el.classList.remove("ggpp-bm-drag");
      });

      el.addEventListener("dragover", (e: DragEvent) => {
        if (!dragState || dragState.sectionKey !== el.dataset.ggppBmSection) return;
        e.preventDefault();
        el.classList.add("ggpp-bm-over");
      });

      el.addEventListener("dragleave", () => el.classList.remove("ggpp-bm-over"));

      el.addEventListener("drop", (e: DragEvent) => {
        el.classList.remove("ggpp-bm-over");
        if (!dragState || dragState.sectionKey !== el.dataset.ggppBmSection) return;
        e.preventDefault();
        const targetKey = el.dataset.ggppBmKey ?? "";
        if (!targetKey || targetKey === dragState.key) return;
        const keys = (el.dataset.ggppBmSectionKeys ?? "").split("\n").filter(Boolean);
        const targetIdx = keys.indexOf(targetKey);
        if (targetIdx >= 0) {
          updateState(moveItemInSection(state, dragState.sectionKey, keys, dragState.key, targetIdx));
        }
        dragState = null;
      });
    }

    function enhancePopup(popup: HTMLElement, isFiltering: boolean) {
      const sections = collectPopupSections(popup);
      if (!sections.length) return;

      const pinnedSet = new Set(state.pinned);
      const hiddenSet = new Set(state.hidden);
      const pinMode = ctx.settings.pinMode === "top" ? "top" : "section";
      const stylesCollapsed =
        !isFiltering && (stylesExpandedOverride !== null ? !stylesExpandedOverride : !!ctx.settings.collapseStylesByDefault);

      let hiddenCountInPopup = 0;
      const hiddenRows: MentionRowInfo[] = [];
      const topPinnedRows: MentionRowInfo[] = [];
      const sortedSections: { sectionKey: string; items: MentionRowInfo[] }[] = [];
      const collapsedSectionKeys = new Set<string>();
      const containerSet = new Set<HTMLElement>([popup]);

      if (popup.dataset.ggppBmHoverClearBound !== "1") {
        popup.dataset.ggppBmHoverClearBound = "1";
        popup.addEventListener("pointermove", (e: PointerEvent) => {
          if (synthesizingHover || !activeDefaultEl) return;
          if (!defaultHoverOrigin) {
            defaultHoverOrigin = { x: e.clientX, y: e.clientY };
            return;
          }
          if (Math.hypot(e.clientX - defaultHoverOrigin.x, e.clientY - defaultHoverOrigin.y) < 4) return;
          const row = eventElement(e.target)?.closest?.(".ggpp-bm-row, .ggpp-bm-proxy-row") as HTMLElement | null;
          if (row && row !== activeDefaultEl) clearDefaultSelection();
        });
      }

      for (const sec of sections) {
        const isStyles = isStylesSection(sec.sectionKey);
        const sectionFolded = isStyles && stylesCollapsed;
        if (sectionFolded) collapsedSectionKeys.add(sec.sectionKey);
        containerSet.add(sec.parent);
        if (sec.parent.parentElement && popup.contains(sec.parent.parentElement)) {
          containerSet.add(sec.parent.parentElement);
        }

        // Wire collapsible toggle on the Styles section header.
        if (isStyles && sec.headerEl) {
          const hdr = sec.headerEl;
          if (!hdr.dataset.ggppBmSectionLabel) hdr.dataset.ggppBmSectionLabel = sec.sectionLabel;
          hdr.classList.add("ggpp-bm-sec-toggle");
          hdr.dataset.ggppBmCollapsed = sectionFolded ? "1" : "0";
          hdr.setAttribute("aria-expanded", sectionFolded ? "false" : "true");
          if (hdr.dataset.ggppBmToggleBound !== "1") {
            hdr.dataset.ggppBmToggleBound = "1";
            hdr.addEventListener("pointerdown", preventFocusLoss);
            hdr.addEventListener("mousedown", preventFocusLoss);
            hdr.addEventListener("click", (e) => {
              e.preventDefault();
              e.stopPropagation();
              const currentlyCollapsed = hdr.dataset.ggppBmCollapsed === "1";
              stylesExpandedOverride = currentlyCollapsed;
              scheduleScan();
            });
          }
          const nonFooterCount = sec.items.filter((x) => !x.fixedFooter && !hiddenSet.has(x.key)).length;
          const badgeSig = `${sectionFolded ? 1 : 0}|${nonFooterCount}`;
          const existingCaret = hdr.querySelector<HTMLElement>(":scope > .ggpp-bm-sec-caret");
          const existingCount = hdr.querySelector<HTMLElement>(":scope > .ggpp-bm-sec-count");
          if (!existingCaret) {
            hdr.prepend(h("span", { class: "ggpp-bm-sec-caret", "aria-hidden": "true" }, icon(DOWN_ICON, 13)));
          }
          if (sectionFolded && nonFooterCount > 0) {
            if (!existingCount || existingCount.dataset.ggppBmSig !== badgeSig) {
              existingCount?.remove();
              hdr.append(h("span", { class: "ggpp-bm-sec-count", dataset: { ggppBmSig: badgeSig } }, String(nonFooterCount)));
            }
          } else {
            existingCount?.remove();
          }
        }

        const sortable = sec.items.map((item) => ({
          key: item.key,
          label: item.label,
          fixedFooter: item.fixedFooter,
          ref: item,
        }));
        const sorted = sortSectionItems(sortable, state, sec.sectionKey).map((s) => s.ref);
        sortedSections.push({ sectionKey: sec.sectionKey, items: sorted });

        // Reorder DOM nodes within the same parent only when order actually differs.
        const currentEls = sec.items.map((x) => x.el);
        const desiredEls = sorted.map((x) => x.el);
        let orderDiffers = false;
        for (let i = 0; i < desiredEls.length; i++) {
          if (currentEls[i] !== desiredEls[i]) {
            orderDiffers = true;
            break;
          }
        }
        if (orderDiffers && desiredEls.length > 1) {
          // Insert sequentially before the anchor following the last item in this contiguous group.
          const lastOrig = currentEls[currentEls.length - 1];
          const anchor = lastOrig.nextSibling;
          for (const el of desiredEls) {
            sec.parent.insertBefore(el, anchor);
          }
        }

        const reorderable = sorted.filter((r) => !r.fixedFooter && !hiddenSet.has(r.key));
        const reorderableKeys = reorderable.map((r) => r.key);

        for (const row of sorted) {
          row.el.classList.add("ggpp-bm-row");
          row.el.dataset.ggppBmSectionKeys = reorderableKeys.join("\n");
          const isHidden = hiddenSet.has(row.key);
          if (isHidden) {
            hiddenCountInPopup++;
            hiddenRows.push(row);
          }
          row.el.classList.toggle("ggpp-bm-hidden", isHidden);
          row.el.classList.toggle("ggpp-bm-section-collapsed", sectionFolded);

          const isPinned = !row.fixedFooter && pinnedSet.has(row.key);
          const movedToTop = pinMode === "top" && isPinned && !isHidden;
          row.el.classList.toggle("ggpp-bm-moved-to-top", movedToTop);
          if (movedToTop) topPinnedRows.push(row);

          // Enforce inline display:none !important + hidden so Angular Material's display:flex !important cannot override collapsed/hidden rows.
          const shouldHideRow = isHidden || sectionFolded || movedToTop;
          if (shouldHideRow) {
            row.el.style.setProperty("display", "none", "important");
            row.el.hidden = true;
          } else {
            row.el.style.removeProperty("display");
            row.el.hidden = false;
          }

          applyRowIcon(row.el, row.key, row.label, row.fixedFooter);
          const idx = reorderableKeys.indexOf(row.key);
          attachRowControls(row.el, row, reorderableKeys, idx, isPinned, isHidden);
          bindRowDrag(row, reorderableKeys);
        }
      }

      // Render or update the top "Pinned" group only when its content/order changes.
      const existingPinnedGroup = popup.querySelector<HTMLElement>(":scope > .ggpp-bm-pinned-group");
      if (pinMode === "top" && topPinnedRows.length > 0) {
        const pinRank = new Map(state.pinned.map((k, i) => [k, i]));
        topPinnedRows.sort((a, b) => (pinRank.get(a.key) ?? 0) - (pinRank.get(b.key) ?? 0));
        const topKeys = topPinnedRows.map((r) => r.key);
        const pinnedSig = `${ctx.settings.showControls ? 1 : 0}|${ctx.settings.autoFillMissingIcons ? 1 : 0}|${topKeys.map((k) => `${k}:${JSON.stringify(state.icons[k] ?? null)}`).join(",")}`;
        if (!existingPinnedGroup || existingPinnedGroup.dataset.ggppBmSig !== pinnedSig) {
          existingPinnedGroup?.remove();
          const group = h(
            "div",
            { class: "ggpp-bm-pinned-group", dataset: { ggppBmSig: pinnedSig } },
            h("div", { class: "ggpp-bm-pinned-head" }, icon(I.pin, 14), h("span", null, "Pinned")),
          );

          topPinnedRows.forEach((row, idx) => {
            const proxy = h("div", { class: "ggpp-bm-proxy-row", role: "option" });
            const customSpec = state.icons[row.key] ?? null;
            const slot = findItemIconSlot(row.el);
            const iconNode =
              buildCustomIconEl(customSpec, !customSpec && ctx.settings.autoFillMissingIcons && isMissingIconSlot(slot) ? row.label : null) ??
              (slot ? (slot.cloneNode(true) as HTMLElement) : null);
            if (iconNode) {
              iconNode.classList.remove("ggpp-bm-icon-injected", "ggpp-bm-icon-sibling", "ggpp-bm-native-hidden");
              proxy.append(iconNode);
            }
            proxy.append(h("span", { class: "ggpp-bm-proxy-label" }, row.label));
            proxy.addEventListener("mousedown", preventFocusLoss);
            proxy.addEventListener("click", (e) => {
              if (eventElement(e.target)?.closest?.(".ggpp-bm-actions")) return;
              e.preventDefault();
              e.stopPropagation();
              row.el.click();
            });

            if (ctx.settings.showControls) {
              const actions = h("div", { class: "ggpp-bm-actions ggpp-bm-has-pin" });
              actions.addEventListener("pointerdown", preventFocusLoss);
              actions.addEventListener("mousedown", preventFocusLoss);
              actions.addEventListener("click", preventFocusLoss);
              actions.append(
                makeActionBtn(I.pin, "Unpin", true, () => updateState(togglePin(state, row.key)), "ggpp-bm-pin-btn"),
              );
              if (idx > 0) {
                actions.append(
                  makeActionBtn(UP_ICON, "Move up", false, () => {
                    const nextPinned = [...state.pinned];
                    const from = nextPinned.indexOf(row.key);
                    const prevKey = topKeys[idx - 1];
                    const to = nextPinned.indexOf(prevKey);
                    if (from >= 0 && to >= 0) {
                      nextPinned.splice(from, 1);
                      nextPinned.splice(to, 0, row.key);
                      updateState({ ...state, pinned: nextPinned });
                    }
                  }),
                );
              }
              if (idx < topKeys.length - 1) {
                actions.append(
                  makeActionBtn(DOWN_ICON, "Move down", false, () => {
                    const nextPinned = [...state.pinned];
                    const from = nextPinned.indexOf(row.key);
                    const nextKey = topKeys[idx + 1];
                    const to = nextPinned.indexOf(nextKey);
                    if (from >= 0 && to >= 0) {
                      nextPinned.splice(from, 1);
                      nextPinned.splice(to, 0, row.key);
                      updateState({ ...state, pinned: nextPinned });
                    }
                  }),
                );
              }
              actions.append(
                makeActionBtn(I.palette, "Custom icon", !!state.icons[row.key], () => openIconPicker(row.key, row.label)),
              );
              proxy.append(actions);
            }

            group.append(proxy);
          });

          popup.prepend(group);
        }
      } else {
        existingPinnedGroup?.remove();
      }

      // Render revealed hidden items at the bottom (right above the hidden footer bar) so showing them never shifts the active list.
      const existingRevealed = popup.querySelector<HTMLElement>(":scope > .ggpp-bm-revealed-group");
      const existingBar = popup.querySelector<HTMLElement>(":scope > .ggpp-bm-hidden-bar");
      if (revealHidden && hiddenRows.length > 0) {
        const revSig = hiddenRows.map((r) => `${r.key}:${JSON.stringify(state.icons[r.key] ?? null)}`).join(",");
        if (!existingRevealed || existingRevealed.dataset.ggppBmSig !== revSig) {
          existingRevealed?.remove();
          const revGroup = h("div", {
            class: "ggpp-bm-revealed-group",
            dataset: { ggppBmSig: revSig },
            onpointerdown: preventFocusLoss,
            onmousedown: preventFocusLoss,
          });
          for (const row of hiddenRows) {
            const proxy = h("div", { class: "ggpp-bm-proxy-row ggpp-bm-revealed-row", role: "option" });
            const customSpec = state.icons[row.key] ?? null;
            const slot = findItemIconSlot(row.el);
            const iconNode =
              buildCustomIconEl(customSpec, !customSpec && ctx.settings.autoFillMissingIcons && isMissingIconSlot(slot) ? row.label : null) ??
              (slot ? (slot.cloneNode(true) as HTMLElement) : null);
            if (iconNode) {
              iconNode.classList.remove("ggpp-bm-icon-injected", "ggpp-bm-icon-sibling", "ggpp-bm-native-hidden");
              proxy.append(iconNode);
            }
            proxy.append(h("span", { class: "ggpp-bm-proxy-label" }, row.label));
            const unhideBtn = h(
              "button",
              {
                type: "button",
                class: "ggpp-bm-unhide-btn",
                "aria-label": `Unhide ${row.label}`,
                title: `Unhide ${row.label}`,
                onpointerdown: preventFocusLoss,
                onmousedown: preventFocusLoss,
                onclick: (e: MouseEvent) => {
                  e.preventDefault();
                  e.stopPropagation();
                  updateState(toggleHidden(state, row.key));
                },
              },
              icon(I.eyeOff, 14),
            );
            proxy.append(unhideBtn);
            proxy.addEventListener("pointerdown", preventFocusLoss);
            proxy.addEventListener("mousedown", preventFocusLoss);
            proxy.addEventListener("click", (e) => {
              if (eventElement(e.target)?.closest?.(".ggpp-bm-unhide-btn")) return;
              e.preventDefault();
              e.stopPropagation();
              row.el.click();
            });
            revGroup.append(proxy);
          }
          if (existingBar) existingBar.before(revGroup);
          else popup.append(revGroup);
        }
      } else {
        existingRevealed?.remove();
      }

      // Render or update hidden-items footer bar in-place so clicking Show / Hide again never drops the button mid-click.
      if (hiddenCountInPopup > 0) {
        if (!existingBar) {
          const countSpan = h("span", { class: "ggpp-bm-hidden-count" }, `${hiddenCountInPopup} hidden`);
          const toggleBtn = h(
            "button",
            {
              type: "button",
              class: "ggpp-bm-hidden-toggle",
              onpointerdown: preventFocusLoss,
              onmousedown: preventFocusLoss,
              onclick: (e: MouseEvent) => {
                e.preventDefault();
                e.stopPropagation();
                revealHidden = !revealHidden;
                scan();
              },
            },
            revealHidden ? "Hide again" : "Show",
          );
          const restoreBtn = h(
            "button",
            {
              type: "button",
              class: "ggpp-bm-hidden-restore",
              onpointerdown: preventFocusLoss,
              onmousedown: preventFocusLoss,
              onclick: (e: MouseEvent) => {
                e.preventDefault();
                e.stopPropagation();
                revealHidden = false;
                updateState({ ...state, hidden: [] });
              },
            },
            "Restore all",
          );
          const bar = h(
            "div",
            {
              class: "ggpp-bm-hidden-bar",
              onpointerdown: preventFocusLoss,
              onmousedown: preventFocusLoss,
            },
            countSpan,
            h("div", null, toggleBtn, restoreBtn),
          );
          popup.append(bar);
        } else {
          const countSpan = existingBar.querySelector<HTMLElement>(".ggpp-bm-hidden-count");
          const nextCount = `${hiddenCountInPopup} hidden`;
          if (countSpan && countSpan.textContent !== nextCount) countSpan.textContent = nextCount;
          const toggleBtn = existingBar.querySelector<HTMLElement>(".ggpp-bm-hidden-toggle");
          const nextToggle = revealHidden ? "Hide again" : "Show";
          if (toggleBtn && toggleBtn.textContent !== nextToggle) toggleBtn.textContent = nextToggle;
        }
      } else {
        existingBar?.remove();
      }

      const hasFooter = hiddenCountInPopup > 0;
      popup.classList.toggle("ggpp-bm-has-footer", hasFooter);

      // Reset prior empty-wrap & divider hides before recomputing cleanly.
      popup.querySelectorAll<HTMLElement>(".ggpp-bm-empty-wrap, .ggpp-bm-divider-hidden").forEach((el) => {
        el.classList.remove("ggpp-bm-empty-wrap", "ggpp-bm-divider-hidden");
        el.style.removeProperty("display");
        el.hidden = false;
      });

      // Collapse native wrapper containers whose only mention rows are hidden/collapsed (e.g. a Styles items/footer wrapper).
      const candidateWrappers = new Set<HTMLElement>();
      for (const sec of sections) {
        let cur: HTMLElement | null = sec.parent;
        while (cur && cur !== popup) {
          containerSet.add(cur);
          candidateWrappers.add(cur);
          cur = cur.parentElement;
        }
      }
      popup.querySelectorAll<HTMLElement>(".mat-mdc-menu-content").forEach((el) => containerSet.add(el));
      for (const wrap of candidateWrappers) {
        if (
          wrap.classList.contains("ggpp-bm-row") ||
          wrap.classList.contains("ggpp-bm-sec-toggle") ||
          wrap.querySelector(".ggpp-bm-sec-toggle, .ggpp-bm-hidden-bar, .ggpp-bm-revealed-group, .ggpp-bm-pinned-group")
        ) {
          continue;
        }
        const rowsInWrap = Array.from(wrap.querySelectorAll<HTMLElement>(".ggpp-bm-row"));
        if (!rowsInWrap.length) continue;
        const anyVisibleRow = rowsInWrap.some(
          (r) =>
            !r.hidden &&
            !r.classList.contains("ggpp-bm-hidden") &&
            !r.classList.contains("ggpp-bm-moved-to-top") &&
            !r.classList.contains("ggpp-bm-section-collapsed"),
        );
        if (!anyVisibleRow) {
          wrap.classList.add("ggpp-bm-empty-wrap");
          wrap.style.setProperty("display", "none", "important");
          wrap.hidden = true;
        }
      }

      // Hide orphaned native dividers (leading, trailing right above empty space/GG++ footer, or consecutive)
      // across every container inside the popup so collapsing Styles or hiding items never leaves double horizontal lines or blank bands.
      const containersDeepestFirst = Array.from(containerSet).sort((a, b) => {
        const pos = a.compareDocumentPosition(b);
        if (pos & Node.DOCUMENT_POSITION_CONTAINED_BY) return 1;
        if (pos & Node.DOCUMENT_POSITION_CONTAINS) return -1;
        return 0;
      });
      for (const container of containersDeepestFirst) {
        const children = Array.from(container.children) as HTMLElement[];
        if (!children.length) continue;
        const entries: DividerCleanupEntry[] = children.map((child) => {
          if (
            child.classList.contains("ggpp-bm-hidden-bar") ||
            child.classList.contains("ggpp-bm-revealed-group")
          ) {
            return { kind: "footer" };
          }
          if (isMentionDividerElement(child)) {
            return { kind: "divider" };
          }
          const isHiddenEl =
            child.hidden ||
            child.classList.contains("ggpp-bm-hidden") ||
            child.classList.contains("ggpp-bm-moved-to-top") ||
            child.classList.contains("ggpp-bm-section-collapsed") ||
            child.classList.contains("ggpp-bm-empty-wrap") ||
            child.classList.contains("ggpp-bm-divider-hidden") ||
            child.style.display === "none";
          return { kind: "content", visible: !isHiddenEl };
        });
        const orphaned = findOrphanedDividerIndices(entries);
        children.forEach((child, idx) => {
          if (entries[idx].kind !== "divider") return;
          const shouldHide = orphaned.has(idx);
          child.classList.toggle("ggpp-bm-divider-hidden", shouldHide);
          if (shouldHide) {
            child.style.setProperty("display", "none", "important");
            child.hidden = true;
          } else {
            child.style.removeProperty("display");
            child.hidden = false;
          }
        });
      }

      // Default-select the first visible Connector when the popup opens (not while filtering).
      // If an earlier scan only saw non-connector rows (e.g. Skills before Connectors mounted asynchronously),
      // promote selection as soon as the first Connector appears.
      if (isFiltering) {
        if (activeDefaultEl) clearDefaultSelection();
        defaultSelectionApplied = true;
        defaultSelectionIsConnector = true;
      } else if (ctx.settings.defaultSelectFirstConnector !== false && (!defaultSelectionApplied || !defaultSelectionIsConnector)) {
        const defaultRow = pickDefaultMentionRow(sortedSections, hiddenSet, collapsedSectionKeys);
        const pickedIsConnector = !!defaultRow && isConnectorsSection(defaultRow.sectionKey);
        if (defaultRow && (!defaultSelectionApplied || pickedIsConnector)) {
          defaultSelectionApplied = true;
          defaultSelectionIsConnector = pickedIsConnector;
          let visualEl: HTMLElement = defaultRow.el;
          if (pinMode === "top" && defaultRow.el.classList.contains("ggpp-bm-moved-to-top")) {
            const pinnedGroup = popup.querySelector<HTMLElement>(":scope > .ggpp-bm-pinned-group");
            const proxies = pinnedGroup ? Array.from(pinnedGroup.querySelectorAll<HTMLElement>(".ggpp-bm-proxy-row")) : [];
            const matchProxy = proxies.find((p) => p.querySelector(".ggpp-bm-proxy-label")?.textContent === defaultRow.label);
            if (matchProxy) visualEl = matchProxy;
          }
          clearDefaultSelection();
          visualEl.classList.add("ggpp-bm-default-active");
          activeDefaultEl = visualEl;
          activeDefaultClickTarget = defaultRow.el;
          synthesizingHover = true;
          try {
            defaultRow.el.dispatchEvent(new MouseEvent("pointerenter", { bubbles: false }));
            defaultRow.el.dispatchEvent(new MouseEvent("mouseenter", { bubbles: false }));
            defaultRow.el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
          } catch {
            // Ignore synthetic MouseEvent issues in non-browser stubs.
          } finally {
            synthesizingHover = false;
          }
        }
      } else if (activeDefaultEl && (activeDefaultEl.hidden || !activeDefaultEl.isConnected)) {
        clearDefaultSelection();
      }
    }

    function scan() {
      scheduled = false;
      if (mutating) return;
      const editorText = gemini.editorText();
      const editorHasAt = /(?:^|\s)@[^\s]*$/.test(editorText);
      const isFiltering = /(?:^|\s)@[^\s]+$/.test(editorText);
      const candidates = Array.from(document.querySelectorAll<HTMLElement>(MENTION_POPUP_SEL));
      const popups = candidates.filter((el) => isMentionPopup(el, editorHasAt));
      if (!popups.length) {
        revealHidden = false;
        stylesExpandedOverride = null;
        defaultSelectionApplied = false;
        defaultSelectionIsConnector = false;
        if (activeDefaultEl) clearDefaultSelection();
        return;
      }
      // Keep only outermost matched popups.
      const popupSet = new Set(popups);
      const roots = popups.filter((el) => {
        let p = el.parentElement;
        while (p) {
          if (popupSet.has(p)) return false;
          p = p.parentElement;
        }
        return true;
      });
      mutating = true;
      try {
        for (const p of roots) enhancePopup(p, isFiltering);
      } finally {
        mutating = false;
      }
    }

    function scheduleScan() {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(scan);
    }

    const isNoiseNode = (n: Node) =>
      n.nodeType === 1 &&
      ((n as Element).classList?.contains("mat-ripple-element") ||
        (n as Element).classList?.contains("ggpp-bm-actions") ||
        (n as Element).classList?.contains("ggpp-bm-icon") ||
        (n as Element).classList?.contains("ggpp-bm-sec-caret") ||
        (n as Element).classList?.contains("ggpp-bm-sec-count"));

    const mo = new MutationObserver((records) => {
      if (mutating) return;
      const relevant = records.some((r) => {
        for (const n of Array.from(r.addedNodes)) if (!isNoiseNode(n)) return true;
        for (const n of Array.from(r.removedNodes)) if (!isNoiseNode(n)) return true;
        return false;
      });
      if (relevant) scheduleScan();
    });
    if (document.body) {
      mo.observe(document.body, { childList: true, subtree: true });
    }
    scheduleScan();

    ctx.on("settings:betterMentions", () => scheduleScan());

    ctx.cleanup(() => {
      mo.disconnect();
      document.querySelectorAll(".ggpp-bm-actions, .ggpp-bm-pinned-group, .ggpp-bm-revealed-group, .ggpp-bm-hidden-bar, .ggpp-bm-icon, .ggpp-bm-sec-caret, .ggpp-bm-sec-count").forEach((el) => el.remove());
      document.querySelectorAll(".ggpp-bm-sec-toggle").forEach((el) => {
        el.classList.remove("ggpp-bm-sec-toggle");
        el.removeAttribute("aria-expanded");
        delete (el as HTMLElement).dataset.ggppBmCollapsed;
        delete (el as HTMLElement).dataset.ggppBmSectionLabel;
      });
      document.querySelectorAll(".ggpp-bm-slot-replaced, .ggpp-bm-native-hidden").forEach((el) => {
        el.classList.remove("ggpp-bm-slot-replaced", "ggpp-bm-native-hidden");
        delete (el as HTMLElement).dataset.ggppBmIconSig;
      });
      document.querySelectorAll(".ggpp-bm-divider-hidden, .ggpp-bm-empty-wrap").forEach((el) => {
        el.classList.remove("ggpp-bm-divider-hidden", "ggpp-bm-empty-wrap");
        (el as HTMLElement).style.removeProperty("display");
        (el as HTMLElement).hidden = false;
      });
      document.querySelectorAll(".ggpp-bm-has-footer, .ggpp-bm-default-active").forEach((el) => {
        el.classList.remove("ggpp-bm-has-footer", "ggpp-bm-default-active");
      });
      document.querySelectorAll(".ggpp-bm-row").forEach((el) => {
        el.classList.remove("ggpp-bm-row", "ggpp-bm-hidden", "ggpp-bm-moved-to-top", "ggpp-bm-section-collapsed", "ggpp-bm-over", "ggpp-bm-drag");
        (el as HTMLElement).style.removeProperty("display");
        (el as HTMLElement).hidden = false;
      });
    });
  },
});
