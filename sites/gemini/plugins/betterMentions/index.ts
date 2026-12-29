import { definePlugin } from "../../shims/types";
import { debounce, eventElement, h, icon, isStreamingOrEditorNode, isVisible } from "../../../../src/lib/dom";
import { fetchExternalImageAsDataUrl, isCspAllowedGeminiImageUrl } from "../../../../src/lib/externalImage";
import { I } from "../../../../src/lib/icons";
import { isRecommendedGoogleConnector } from "../connectorIcons/registry";
import type { GeminiApi } from "../gemini";
import type { UiApi } from "../ui";
import {
  collectPopupSections,
  extractSearchHintLabel,
  findItemIconSlot,
  findNativeSearchHintElements,
  findOrphanedDividerIndices,
  isConnectorsSection,
  isLeafIconSlot,
  isMentionDividerElement,
  isMentionPopup,
  isMissingIconSlot,
  isStylesSection,
  isUnconnectedMentionRow,
  isUnconnectedSectionHeader,
  MENTION_POPUP_SEL,
  collectVisibleMentionNavRows,
  pickDefaultMentionRow,
  stepVisibleMenuIndex,
  type DividerCleanupEntry,
  type MentionRowInfo,
} from "./dom";
import {
  addLibraryIcon,
  DEFAULT_ICON_LIBRARY,
  emptyMentionState,
  getIconPreset,
  ICON_COLORS,
  ICON_PRESETS,
  isSearchHintFooterLabel,
  isSvgIconUrl,
  moveItemInSection,
  normalizeMentionKey,
  normalizeMentionState,
  QUICK_PICK_EMOJIS,
  removeLibraryIcon,
  resolveAutoIcon,
  sanitizeIconUrl,
  setCustomIcon,
  sortSectionItems,
  toggleHidden,
  toggleHiddenSection,
  togglePin,
  type CustomIconSpec,
  type MentionState,
  type SavedLibraryIcon,
} from "./store";

const AT_ICON = [
  "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  "M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.92 7.94",
];

const UP_ICON = ["M18 15l-6-6-6 6"];
const DOWN_ICON = ["M6 9l6 6 6-6"];

const CSS = `
.ggpp-bm-row,
[data-ggpp-bm-row="1"],
:is([role="menuitem"], [role="option"], .at-mentions-v2-item):has(> .ggpp-bm-actions) {
  position: relative !important;
}
.ggpp-bm-row.ggpp-bm-hidden,
.ggpp-bm-row.ggpp-bm-unconnected,
.ggpp-bm-row.ggpp-bm-moved-to-top,
.ggpp-bm-row.ggpp-bm-section-collapsed,
.ggpp-bm-section-hidden,
.ggpp-bm-divider-hidden,
.ggpp-bm-empty-wrap,
[data-ggpp-bm-hidden="1"],
[data-ggpp-bm-section-hidden="1"] {
  display: none !important;
}
.ggpp-bm-row.ggpp-bm-default-active,
[data-ggpp-bm-row="1"][data-ggpp-bm-default-active="1"],
.ggpp-bm-proxy-row.ggpp-bm-default-active {
  background: var(--ggpp-hover, rgb(227 227 227 / 10%)) !important;
  border-radius: 12px;
}
.ggpp-bm-kbd-nav .ggpp-bm-row:not(.ggpp-bm-default-active),
.ggpp-bm-kbd-nav [data-ggpp-bm-row="1"]:not([data-ggpp-bm-default-active="1"]),
.ggpp-bm-kbd-nav .ggpp-bm-proxy-row:not(.ggpp-bm-default-active),
.ggpp-bm-kbd-nav [role="menuitem"][data-highlighted]:not(.ggpp-bm-default-active):not([data-ggpp-bm-default-active="1"]),
.ggpp-bm-kbd-nav .at-mentions-v2-item--active:not(.ggpp-bm-default-active):not([data-ggpp-bm-default-active="1"]),
:is(#at-mentions-v2-panel, .at-mentions-v2-panel, .at-mentions-menu-redesign-panel, [id^="at-mentions-"], [role="menu"], [role="listbox"]):has(.ggpp-bm-default-active, [data-ggpp-bm-default-active="1"]) :is([role="menuitem"][data-highlighted], .at-mentions-v2-item--active):not(.ggpp-bm-default-active):not([data-ggpp-bm-default-active="1"]) {
  background: transparent !important;
  box-shadow: none !important;
  outline: none !important;
}
.ggpp-bm-kbd-nav .ggpp-bm-row:not(.ggpp-bm-default-active)::before,
.ggpp-bm-kbd-nav :is([role="menuitem"][data-highlighted], .at-mentions-v2-item--active):not(.ggpp-bm-default-active)::before,
:is(#at-mentions-v2-panel, .at-mentions-v2-panel, .at-mentions-menu-redesign-panel, [id^="at-mentions-"], [role="menu"], [role="listbox"]):has(.ggpp-bm-default-active) :is([role="menuitem"][data-highlighted], .at-mentions-v2-item--active):not(.ggpp-bm-default-active)::before,
.ggpp-bm-kbd-nav .ggpp-bm-row:not(.ggpp-bm-default-active) .mat-mdc-focus-indicator::before,
.ggpp-bm-kbd-nav .ggpp-bm-row:not(.ggpp-bm-default-active) .mdc-list-item__ripple::before {
  opacity: 0 !important;
  background: transparent !important;
}
#at-mentions-v2-panel.ggpp-bm-has-footer {
  display: flex !important;
  flex-direction: column !important;
}
#at-mentions-v2-panel.ggpp-bm-has-footer > :not(.ggpp-bm-hidden-bar):not(.ggpp-bm-revealed-group):not([aria-live]) {
  flex: 1 1 auto !important;
  min-height: 0 !important;
  padding-bottom: 0 !important;
  margin-bottom: 0 !important;
}
#at-mentions-v2-panel.ggpp-bm-has-footer > .ggpp-bm-revealed-group,
#at-mentions-v2-panel.ggpp-bm-has-footer > .ggpp-bm-hidden-bar {
  flex: 0 0 auto !important;
}
.ggpp-bm-has-footer .mat-mdc-menu-content,
.ggpp-bm-has-footer:not(#at-mentions-v2-panel) > :not(.ggpp-bm-row):not(.ggpp-bm-sec-hdr):not(.ggpp-bm-sec-toggle):not(.ggpp-bm-hidden-bar):not(.ggpp-bm-revealed-group):not(.ggpp-bm-pinned-group):not(.ggpp-bm-loading-hint) {
  padding-bottom: 4px !important;
  margin-bottom: 0 !important;
}
.ggpp-bm-sec-hdr,
[data-ggpp-bm-sec-hdr="1"] {
  display: flex !important;
  align-items: center !important;
  gap: 6px !important;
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
  font-family: var(--ggpp-font, "Google Sans Text", "Google Sans", Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  font-size: 11px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--ggpp-hover, rgb(227 227 227 / 10%));
  color: var(--ggpp-fg-3, #8e918f);
  line-height: 16px;
}
.ggpp-bm-sec-hide-btn {
  margin-left: auto;
  width: 24px;
  height: 24px;
  border-radius: 999px;
  color: var(--ggpp-fg-2, #c4c7c5);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s ease, background 0.1s ease, color 0.1s ease;
}
.ggpp-bm-native-search-hint,
[data-ggpp-bm-native-search-hint="1"] {
  position: relative !important;
  pointer-events: auto !important;
}
.ggpp-bm-sec-hdr:hover .ggpp-bm-sec-hide-btn,
[data-ggpp-bm-sec-hdr="1"]:hover .ggpp-bm-sec-hide-btn,
.ggpp-bm-sec-toggle:hover .ggpp-bm-sec-hide-btn,
.ggpp-bm-native-search-hint:hover .ggpp-bm-sec-hide-btn,
[data-ggpp-bm-native-search-hint="1"]:hover .ggpp-bm-sec-hide-btn,
.ggpp-bm-sec-hide-btn:focus-visible {
  opacity: 1 !important;
  pointer-events: auto !important;
}
.ggpp-bm-sec-hide-btn:hover {
  background: var(--ggpp-hover, rgb(227 227 227 / 12%));
  color: var(--ggpp-fg, #e3e3e3);
}
.ggpp-bm-sec-hide-btn svg {
  width: 14px;
  height: 14px;
  pointer-events: none;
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
[data-ggpp-bm-row="1"]:hover > .ggpp-bm-actions,
:is([role="menuitem"], [role="option"], .at-mentions-v2-item):has(> .ggpp-bm-actions):hover > .ggpp-bm-actions,
.ggpp-bm-proxy-row:hover > .ggpp-bm-actions,
.ggpp-bm-actions:focus-within,
.ggpp-bm-actions.ggpp-bm-has-pin {
  opacity: 1 !important;
  pointer-events: auto !important;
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
[data-ggpp-bm-row="1"]:hover > .ggpp-bm-actions.ggpp-bm-has-pin,
:is([role="menuitem"], [role="option"], .at-mentions-v2-item):has(> .ggpp-bm-actions):hover > .ggpp-bm-actions.ggpp-bm-has-pin,
.ggpp-bm-proxy-row:hover > .ggpp-bm-actions.ggpp-bm-has-pin,
.ggpp-bm-actions.ggpp-bm-has-pin:focus-within {
  right: 8px !important;
  padding: 2px 4px !important;
  background: color-mix(in srgb, var(--ggpp-surface, #282a2c) 92%, transparent) !important;
  border: 1px solid var(--ggpp-border-soft, #333537) !important;
  box-shadow: 0 2px 6px rgb(0 0 0 / 22%) !important;
}
.ggpp-bm-row:hover > .ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-btn,
[data-ggpp-bm-row="1"]:hover > .ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-btn,
:is([role="menuitem"], [role="option"], .at-mentions-v2-item):has(> .ggpp-bm-actions):hover > .ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-btn,
.ggpp-bm-proxy-row:hover > .ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-btn,
.ggpp-bm-actions.ggpp-bm-has-pin:focus-within .ggpp-bm-btn {
  display: inline-flex !important;
}
.ggpp-bm-row:hover > .ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-pin-btn,
[data-ggpp-bm-row="1"]:hover > .ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-pin-btn,
:is([role="menuitem"], [role="option"], .at-mentions-v2-item):has(> .ggpp-bm-actions):hover > .ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-pin-btn,
.ggpp-bm-proxy-row:hover > .ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-pin-btn,
.ggpp-bm-actions.ggpp-bm-has-pin:focus-within .ggpp-bm-pin-btn {
  width: 22px;
  height: 22px;
  color: var(--ggpp-accent, #a8c7fa) !important;
}
.ggpp-bm-row:hover > .ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-pin-btn svg,
[data-ggpp-bm-row="1"]:hover > .ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-pin-btn svg,
:is([role="menuitem"], [role="option"], .at-mentions-v2-item):has(> .ggpp-bm-actions):hover > .ggpp-bm-actions.ggpp-bm-has-pin .ggpp-bm-pin-btn svg,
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
.ggpp-bm-pinned-group,
.ggpp-bm-revealed-group {
  font-family: var(--ggpp-font, "Google Sans Text", "Google Sans", Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
}
.ggpp-bm-proxy-row {
  position: relative;
  font-family: var(--ggpp-font, "Google Sans Text", "Google Sans", Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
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
.ggpp-bm-proxy-row > img,
.ggpp-bm-proxy-row > svg:not(.ggpp-bm-btn svg) {
  width: 20px;
  height: 20px;
  min-width: 20px;
  flex-shrink: 0;
  object-fit: contain;
  display: block;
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
  font-family: var(--ggpp-font, "Google Sans Text", "Google Sans", Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  font-size: 12px;
  color: var(--ggpp-fg-3, #8e918f);
}
.ggpp-bm-hidden-bar:first-child,
.ggpp-bm-hidden-bar.ggpp-bm-hidden-bar--top {
  border-top: none;
}
.ggpp-bm-hidden-bar button {
  border: none;
  background: transparent;
  color: var(--ggpp-accent, #a8c7fa);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 6px;
}
.ggpp-bm-hidden-bar button:hover {
  background: var(--ggpp-hover, rgb(227 227 227 / 8%));
}
@keyframes ggpp-bm-pulse {
  0%, 100% { opacity: 0.35; transform: scale(0.85); }
  50% { opacity: 1; transform: scale(1); }
}
.ggpp-bm-loading-hint {
  display: flex;
  font-family: var(--ggpp-font, "Google Sans Text", "Google Sans", Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  font-size: 12.5px;
  color: var(--ggpp-fg-2, #c4c7c5);
  user-select: none;
}
.ggpp-bm-loading-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ggpp-accent, #a8c7fa);
  flex: 0 0 auto;
  animation: ggpp-bm-pulse 1.1s ease-in-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  .ggpp-bm-loading-dot {
    animation: none;
    opacity: 0.7;
    transform: none;
  }
}
.ggpp-bm-revealed-group {
  margin-top: 4px;
  padding: 4px 0 2px;
  max-height: 168px;
  overflow-y: auto;
  overscroll-behavior: contain;
  border-top: 1px solid var(--ggpp-border-soft, rgb(255 255 255 / 10%));
}
#at-mentions-v2-panel > .ggpp-bm-revealed-group {
  margin-top: 0;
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
.ggpp-bm-icon-url img.ggpp-bm-icon-adaptive,
.ggpp-bm-preview-box img.ggpp-bm-icon-adaptive {
  filter: invert(1) hue-rotate(180deg);
}
.ggpp-bm-picker {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.ggpp-bm-tabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  padding: 3px;
  border-radius: 10px;
  background: var(--ggpp-surface, #282a2c);
  border: 1px solid var(--ggpp-border-soft, #333537);
}
.ggpp-bm-tab {
  height: 30px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ggpp-fg-2, #c4c7c5);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}
.ggpp-bm-tab:hover {
  color: var(--ggpp-fg, #e3e3e3);
}
.ggpp-bm-tab.active {
  background: color-mix(in srgb, var(--ggpp-accent, #a8c7fa) 22%, transparent);
  color: var(--ggpp-accent, #a8c7fa);
  font-weight: 600;
}
.ggpp-bm-tab-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.ggpp-bm-tab-panel[hidden] {
  display: none !important;
}
.ggpp-bm-picker-sec {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ggpp-bm-picker-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.ggpp-bm-picker-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--ggpp-fg-2, #c4c7c5);
}
.ggpp-bm-picker-hint {
  font-size: 11px;
  color: var(--ggpp-fg-3, #8e918f);
}
.ggpp-bm-url-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 40px;
  column-gap: 10px;
  align-items: start;
}
.ggpp-bm-textarea {
  width: 100%;
  min-height: 40px;
  max-height: 88px;
  padding: 9px 10px;
  border-radius: 8px;
  border: 1px solid var(--ggpp-border, #444746);
  background: var(--ggpp-surface, #282a2c);
  color: var(--ggpp-fg, #e3e3e3);
  font-family: inherit;
  font-size: 12.5px;
  line-height: 1.4;
  resize: none;
  overflow-y: auto;
  outline: none;
  box-sizing: border-box;
  transition: border-color 0.14s ease;
}
.ggpp-bm-textarea:focus {
  border-color: var(--ggpp-accent, #a8c7fa);
}
.ggpp-bm-preview-box {
  width: 40px;
  height: 40px;
  border-radius: 8px;
  border: 1px solid var(--ggpp-border-soft, #333537);
  background: var(--ggpp-surface, #282a2c);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  flex-shrink: 0;
  position: relative;
  color: var(--ggpp-fg-3, #8e918f);
  font-size: 18px;
}
.ggpp-bm-preview-box.ggpp-bm-preview-dark {
  background: #131314;
  border-color: #3c4043;
}
.ggpp-bm-preview-box img {
  width: 28px;
  height: 28px;
  object-fit: contain;
  border-radius: 5px;
}
.ggpp-bm-preview-box.is-loading {
  opacity: 0.55;
}
.ggpp-bm-preview-box.is-error {
  border-color: var(--ggpp-danger, #f28b82);
  color: var(--ggpp-danger, #f28b82);
  font-size: 13px;
  font-weight: 600;
}
.ggpp-bm-adaptive-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--ggpp-border-soft, #333537);
  background: var(--ggpp-surface, #282a2c);
}
.ggpp-bm-adaptive-row[hidden] {
  display: none !important;
}
.ggpp-bm-adaptive-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--ggpp-fg, #e3e3e3);
}
.ggpp-bm-help-badge {
  width: 16px;
  height: 16px;
  border-radius: 999px;
  border: 1px solid var(--ggpp-border, #5f6368);
  color: var(--ggpp-fg-2, #c4c7c5);
  font-size: 11px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: help;
  user-select: none;
}
.ggpp-bm-lib-box {
  border-radius: 10px;
  border: 1px solid var(--ggpp-border-soft, #333537);
  background: var(--ggpp-surface, #282a2c);
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ggpp-bm-lib-grid {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 6px;
  max-height: 168px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.ggpp-bm-lib-item {
  position: relative;
  height: 44px;
  padding: 4px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: color-mix(in srgb, var(--ggpp-fg, #e3e3e3) 4%, transparent);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: border-color 0.12s ease, background 0.12s ease, transform 0.1s ease;
  user-select: none;
}
.ggpp-bm-lib-item:hover {
  border-color: var(--ggpp-accent, #a8c7fa);
  background: color-mix(in srgb, var(--ggpp-accent, #a8c7fa) 12%, transparent);
}
.ggpp-bm-lib-item.selected {
  border-color: var(--ggpp-accent, #a8c7fa);
  background: color-mix(in srgb, var(--ggpp-accent, #a8c7fa) 22%, transparent);
}
.ggpp-bm-lib-item.is-extra[hidden] {
  display: none !important;
}
.ggpp-bm-lib-item img {
  width: 22px;
  height: 22px;
  object-fit: contain;
  border-radius: 4px;
  pointer-events: none;
}
.ggpp-bm-lib-item.is-custom::after {
  content: "";
  position: absolute;
  top: 4px;
  right: 4px;
  width: 5px;
  height: 5px;
  border-radius: 999px;
  background: var(--ggpp-accent, #a8c7fa);
}
.ggpp-bm-lib-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 4px;
  border-top: 1px solid var(--ggpp-border-soft, rgb(255 255 255 / 8%));
}
.ggpp-bm-lib-btn {
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ggpp-fg-2, #c4c7c5);
  font-size: 12px;
  font-weight: 500;
  padding: 4px 8px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  transition: background 0.12s ease, color 0.12s ease;
}
.ggpp-bm-lib-btn:hover {
  background: var(--ggpp-hover, rgb(227 227 227 / 10%));
  color: var(--ggpp-fg, #e3e3e3);
}
.ggpp-bm-lib-btn.ggpp-bm-lib-add {
  color: var(--ggpp-accent, #a8c7fa);
}
.ggpp-bm-preset-preview {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid var(--ggpp-border-soft, #333537);
  background: var(--ggpp-surface, #282a2c);
  font-size: 13.5px;
  color: var(--ggpp-fg, #e3e3e3);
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
.ggpp-bm-emoji-grid {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 6px;
}
.ggpp-bm-emoji-btn {
  height: 34px;
  border-radius: 8px;
  border: 1px solid var(--ggpp-border-soft, #333537);
  background: var(--ggpp-surface, #282a2c);
  font-size: 17px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.ggpp-bm-emoji-btn:hover,
.ggpp-bm-emoji-btn.selected {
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
  height: 40px;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid var(--ggpp-border, #444746);
  background: var(--ggpp-surface, #282a2c);
  color: var(--ggpp-fg, #e3e3e3);
  font-size: 13px;
  outline: none;
  box-sizing: border-box;
}
.ggpp-bm-input:focus {
  border-color: var(--ggpp-accent, #a8c7fa);
}
`;

function isZhLocale(): boolean {
  const lang =
    (typeof document !== "undefined" ? document.documentElement?.lang : "") ||
    (typeof navigator !== "undefined" ? navigator.language : "") ||
    "";
  return lang.toLowerCase().startsWith("zh");
}

function buildCustomIconEl(spec: CustomIconSpec | null, autoLabel: string | null, isDark = false): HTMLElement | null {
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
      const src = isDark && spec.darkValue ? spec.darkValue : spec.value;
      const adaptiveCls = isDark && !spec.darkValue && spec.adaptive ? "ggpp-bm-icon-adaptive" : undefined;
      const img = h("img", { src, alt: "", referrerpolicy: "no-referrer", class: adaptiveCls });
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

export interface BetterMentionsApi {
  getState(): MentionState;
  getCustomIcon(name: string): CustomIconSpec | null;
  listCustomIcons(): Record<string, CustomIconSpec>;
  getNativeIconUrl(name: string): string | null;
  listNativeIcons(): Record<string, string>;
  subscribe(fn: () => void): () => void;
}

export default definePlugin({
  id: "betterMentions",
  name: "BetterMentions",
  description: "Pin, reorder, hide, and customize icons in Gemini's @ mention popup.",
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
    hideStylesSection: {
      type: "boolean",
      label: "Hide Styles section",
      description: "Completely hide the Styles category (header and all style items) from the @ mention popup.",
      default: false,
    },
    hideSearchHint: {
      type: "boolean",
      label: 'Hide "Type to search" hint',
      description: 'Hide the "Type to search for more" footer hint in the @ mention popup.',
      default: false,
    },
    collapseStylesByDefault: {
      type: "boolean",
      label: "Collapse Styles section by default",
      description: "Collapse Styles by default in the @ popup (auto-expands when filtering).",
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
    hideUnconnected: {
      type: "boolean",
      label: "Hide uninstalled / unconnected connectors",
      description: "Automatically hide connectors that are not installed or enabled in the @ popup.",
      default: true,
    },
    hideRecommended: {
      type: "boolean",
      label: "Hide built-in Google recommendations",
      description:
        "Hide built-in Google Workspace & Gemini recommended apps (e.g. Google Chat, Google Slides, Gemini Notebook, Verify AI) in the @ popup unless pinned or actively searched.",
      default: false,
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
    const nativeIconUrls: Record<string, string> = {};
    try {
      const savedNative = await ctx.data.get<Record<string, unknown>>("nativeIcons", {});
      if (savedNative && typeof savedNative === "object") {
        for (const [k, v] of Object.entries(savedNative)) {
          const nk = normalizeMentionKey(k.replace(/^@+/, ""));
          const safe = typeof v === "string" ? sanitizeIconUrl(v) : null;
          if (nk && safe) nativeIconUrls[nk] = safe;
        }
      }
    } catch {
      /* ignore corrupted cache */
    }
    const iconSubscribers = new Set<() => void>();
    let revealHidden = false;
    let stylesExpandedOverride: boolean | null = null;
    let mutating = false;
    let scheduled = false;
    let dragState: { sectionKey: string; key: string } | null = null;
    let activePopup: HTMLElement | null = null;
    const proxyClickTargets = new WeakMap<HTMLElement, HTMLElement>();
    let activeDefaultEl: HTMLElement | null = null;
    let activeDefaultClickTarget: HTMLElement | null = null;
    let defaultSelectionApplied = false;
    let defaultSelectionIsConnector = false;
    let keyboardNavActive = false;
    let defaultHoverOrigin: { x: number; y: number } | null = null;
    let synthesizingHover = false;
    let loadingHintTimedOut = false;
    let loadingHintTimer: ReturnType<typeof setTimeout> | null = null;
    const LOADING_HINT_TIMEOUT_MS = 8000;

    const clearLoadingHintTimer = () => {
      if (loadingHintTimer !== null) {
        clearTimeout(loadingHintTimer);
        loadingHintTimer = null;
      }
    };

    const syncLoadingHint = (popup: HTMLElement, shouldShow: boolean) => {
      const existing = popup.querySelector<HTMLElement>(":scope > .ggpp-bm-loading-hint");
      if (!shouldShow) {
        existing?.remove();
        clearLoadingHintTimer();
        return;
      }
      const label = isZhLocale() ? "正在加载连接器…" : "Loading connectors…";
      if (!existing) {
        const hint = h(
          "div",
          {
            class: "ggpp-bm-loading-hint",
            role: "status",
            "aria-live": "polite",
            onpointerdown: preventFocusLoss,
            onmousedown: preventFocusLoss,
          },
          h("span", { class: "ggpp-bm-loading-dot", "aria-hidden": "true" }),
          h("span", null, label),
        );
        popup.prepend(hint);
      } else {
        const span = existing.querySelector("span:last-child");
        if (span && span.textContent !== label) span.textContent = label;
      }
      if (loadingHintTimer === null && !loadingHintTimedOut) {
        loadingHintTimer = setTimeout(() => {
          loadingHintTimer = null;
          loadingHintTimedOut = true;
          scheduleScan();
        }, LOADING_HINT_TIMEOUT_MS);
      }
    };

    const clearDefaultSelection = () => {
      if (activeDefaultEl) {
        activeDefaultEl.classList.remove("ggpp-bm-default-active");
        delete activeDefaultEl.dataset.ggppBmDefaultActive;
      }
      document.querySelectorAll<HTMLElement>(".ggpp-bm-default-active, [data-ggpp-bm-default-active='1']").forEach((el) => {
        el.classList.remove("ggpp-bm-default-active");
        delete el.dataset.ggppBmDefaultActive;
      });
      document.querySelectorAll(".ggpp-bm-kbd-nav").forEach((el) => el.classList.remove("ggpp-bm-kbd-nav"));
      activeDefaultEl = null;
      activeDefaultClickTarget = null;
      keyboardNavActive = false;
      defaultHoverOrigin = null;
    };

    const setKeyboardSelection = (popup: HTMLElement, visualEl: HTMLElement) => {
      const clickTarget = proxyClickTargets.get(visualEl) ?? visualEl;
      if (activeDefaultEl && activeDefaultEl !== visualEl) {
        activeDefaultEl.classList.remove("ggpp-bm-default-active");
        delete activeDefaultEl.dataset.ggppBmDefaultActive;
      }
      popup.classList.add("ggpp-bm-kbd-nav");
      visualEl.classList.add("ggpp-bm-default-active");
      visualEl.dataset.ggppBmDefaultActive = "1";
      activeDefaultEl = visualEl;
      activeDefaultClickTarget = clickTarget;
      keyboardNavActive = true;
      defaultHoverOrigin = null;
      try {
        visualEl.scrollIntoView?.({ block: "nearest" });
      } catch {
        /* ignore in stubs */
      }
    };

    const isMentionPopupOpen = (el: HTMLElement): boolean => {
      const panelHost = el.closest?.<HTMLElement>("#at-mentions-v2-panel") ?? null;
      const checkEl =
        panelHost && (el.classList.contains("ggpp-bm-empty-wrap") || Boolean(el.closest?.(".ggpp-bm-empty-wrap")))
          ? panelHost
          : el;
      if (checkEl.closest?.("[aria-hidden='true'], [hidden], [data-closed], [data-ending-style], [data-state='closed']")) {
        return false;
      }
      const popover = checkEl.closest?.(".cdk-overlay-popover") as HTMLElement | null;
      if (popover) {
        try {
          if (!popover.matches(":popover-open")) return false;
        } catch {
          /* ignore browsers without :popover-open */
        }
      }
      if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
        try {
          const cs = window.getComputedStyle(checkEl);
          if (cs && (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0")) {
            return false;
          }
        } catch {
          /* ignore in stubs without full style engine */
        }
      }
      return isVisible(checkEl);
    };

    const resolveLivePopup = (): HTMLElement | null => {
      if (activePopup && activePopup.isConnected && isMentionPopupOpen(activePopup)) return activePopup;
      const candidates = Array.from(document.querySelectorAll<HTMLElement>(MENTION_POPUP_SEL));
      const found = candidates.find((el) => isMentionPopupOpen(el) && isMentionPopup(el, true)) ?? null;
      if (found) {
        scan();
        if (activePopup && activePopup.isConnected && isMentionPopupOpen(activePopup)) return activePopup;
        return found;
      }
      return null;
    };

    const onDefaultKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) return;
      const isNavKey = !e.shiftKey && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End");
      const isConfirmOrEscKey = (!e.shiftKey && (e.key === "Enter" || e.key === "Tab")) || e.key === "Escape";
      if (!isNavKey && !isConfirmOrEscKey) return;
      if (!activePopup && !activeDefaultEl && !isNavKey) return;
      const target = eventElement(e.target);
      if (target?.closest?.("#ggpp-layer, .ggpp-backdrop, .ggpp-modal") || document.querySelector("#ggpp-layer .ggpp-backdrop")) {
        return;
      }
      const popup = isNavKey ? resolveLivePopup() : (activePopup && activePopup.isConnected && isMentionPopupOpen(activePopup) ? activePopup : null);
      if (popup && isNavKey) {
        let rows = collectVisibleMentionNavRows(popup);
        if (!rows.length) {
          scan();
          rows = collectVisibleMentionNavRows(popup);
        }
        if (!rows.length) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        let curIdx = activeDefaultEl ? rows.indexOf(activeDefaultEl) : -1;
        if (curIdx < 0) {
          const activeEl = typeof document !== "undefined" ? document.activeElement : null;
          curIdx = rows.findIndex(
            (r) =>
              r.hasAttribute?.("data-highlighted") ||
              (activeEl !== null && (r === activeEl || (typeof r.contains === "function" && r.contains(activeEl)))) ||
              r.matches?.(
                ".mdc-list-item--selected, .mat-mdc-option-active, .cdk-option-active, .active, .selected, [aria-selected='true'], [data-highlighted]",
              ),
          );
        }
        const nextIdx = stepVisibleMenuIndex(curIdx, rows.length, e.key);
        if (nextIdx >= 0) {
          setKeyboardSelection(popup, rows[nextIdx]);
        }
        return;
      }

      if (!activeDefaultEl || !activeDefaultClickTarget || !activeDefaultClickTarget.isConnected) return;
      if (activeDefaultEl.hidden || !activeDefaultEl.isConnected) {
        clearDefaultSelection();
        return;
      }
      if (e.key === "Escape") {
        clearDefaultSelection();
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        const clickTarget = activeDefaultClickTarget;
        clearDefaultSelection();
        clickTarget.click();
      }
    };
    window.addEventListener("keydown", onDefaultKeyDown, true);
    ctx.cleanup(() => window.removeEventListener("keydown", onDefaultKeyDown, true));

    const persist = debounce(() => {
      void ctx.data.set("state", state);
    }, 200);
    const persistNativeIcons = debounce(() => {
      void ctx.data.set("nativeIcons", { ...nativeIconUrls });
    }, 400);
    ctx.cleanup(() => {
      persist.cancel();
      persistNativeIcons.cancel();
    });

    const notifyIconChange = () => {
      ctx.emit("betterMentions:icons-changed");
      for (const fn of iconSubscribers) {
        try {
          fn();
        } catch {
          /* isolate subscriber errors */
        }
      }
    };

    const recordNativeIconUrl = (label: string, rawUrl: string) => {
      const key = normalizeMentionKey(String(label ?? "").replace(/^@+/, ""));
      const safe = sanitizeIconUrl(rawUrl);
      if (!key || !safe) return;
      if (nativeIconUrls[key] === safe) return;
      nativeIconUrls[key] = safe;
      persistNativeIcons();
      notifyIconChange();
    };

    const updateState = (next: MentionState) => {
      const prevIconsSig = JSON.stringify(state.icons);
      state = next;
      persist();
      if (JSON.stringify(next.icons) !== prevIconsSig) {
        notifyIconChange();
      }
      if (mutating) scheduleScan();
      else scan();
    };

    ctx.on("data:changed", ({ key, value }: { key: string; value: unknown }) => {
      if (key === "betterMentions:state") {
        const prevIconsSig = JSON.stringify(state.icons);
        state = normalizeMentionState(value);
        if (JSON.stringify(state.icons) !== prevIconsSig) {
          notifyIconChange();
        }
        scheduleScan();
        return;
      }
      if (key === "betterMentions:nativeIcons" && value && typeof value === "object") {
        let changed = false;
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
          const nk = normalizeMentionKey(k.replace(/^@+/, ""));
          const safe = typeof v === "string" ? sanitizeIconUrl(v) : null;
          if (nk && safe && nativeIconUrls[nk] !== safe) {
            nativeIconUrls[nk] = safe;
            changed = true;
          }
        }
        if (changed) {
          notifyIconChange();
          scheduleScan();
        }
      }
    });

    const preventFocusLoss = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };

    let suppressRowClickUntil = 0;
    const onWindowClickCapture = (e: MouseEvent) => {
      if (Date.now() >= suppressRowClickUntil) return;
      const target = eventElement(e.target);
      if (target?.closest?.("#ggpp-layer, .ggpp-backdrop, .ggpp-modal, .ggpp-bm-modal, .ggpp-bm-hidden-bar, .ggpp-bm-revealed-group")) return;
      if (e.type === "click") suppressRowClickUntil = 0;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    };
    window.addEventListener("pointerup", onWindowClickCapture, true);
    window.addEventListener("mouseup", onWindowClickCapture, true);
    window.addEventListener("click", onWindowClickCapture, true);
    ctx.cleanup(() => {
      window.removeEventListener("pointerup", onWindowClickCapture, true);
      window.removeEventListener("mouseup", onWindowClickCapture, true);
      window.removeEventListener("click", onWindowClickCapture, true);
    });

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
      btn.addEventListener("pointerup", (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      });
      btn.addEventListener("mouseup", (e: MouseEvent) => {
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
      const zh = isZhLocale();
      const t = (zhText: string, enText: string) => (zh ? zhText : enText);
      const current = state.icons[itemKey];
      const isDarkNow = ui.theme() === "dark";

      type PickerTab = "url" | "preset" | "emoji";
      let activeTab: PickerTab = current?.kind ?? "url";
      let selectedPresetId = current?.kind === "preset" ? current.id : ICON_PRESETS[0].id;
      let selectedColor =
        current?.kind === "preset" ? (current.color ?? getIconPreset(current.id)?.defaultColor ?? ICON_COLORS[0]) : ICON_COLORS[0];
      let svgAdaptive = current?.kind === "url" ? Boolean(current.adaptive) : false;
      let libExpanded = false;

      const resolvedPreviewCache = new Map<string, string>();
      const resolveUrlForRender = async (rawUrl: string): Promise<string> => {
        if (isCspAllowedGeminiImageUrl(rawUrl)) return rawUrl;
        const cached = resolvedPreviewCache.get(rawUrl);
        if (cached) return cached;
        const inlined = await fetchExternalImageAsDataUrl(rawUrl, { maxSize: 64 });
        resolvedPreviewCache.set(rawUrl, inlined);
        return inlined;
      };

      const autoResizeTextarea = (ta: HTMLTextAreaElement) => {
        ta.style.height = "auto";
        const next = Math.min(88, Math.max(40, ta.scrollHeight));
        ta.style.height = `${next}px`;
      };

      // --- Tab 1: Image URL (Template_shortcuts.js-inspired UX) ---
      const urlInput = h("textarea", {
        class: "ggpp-bm-textarea",
        rows: "1",
        placeholder: t("粘贴图标链接（支持 https:// 或 data:image/）", "Paste an image URL (https:// or data:image/)"),
      }) as HTMLTextAreaElement;
      urlInput.value = current?.kind === "url" ? current.value : "";

      const darkUrlInput = h("textarea", {
        class: "ggpp-bm-textarea",
        rows: "1",
        placeholder: t("可选：深色模式专用图标链接", "Optional: dark-mode icon URL"),
      }) as HTMLTextAreaElement;
      darkUrlInput.value = current?.kind === "url" && current.darkValue ? current.darkValue : "";

      const mainPreviewBox = h("div", { class: "ggpp-bm-preview-box", "aria-label": t("主图标预览", "Icon preview") });
      const darkPreviewBox = h("div", {
        class: "ggpp-bm-preview-box ggpp-bm-preview-dark",
        "aria-label": t("深色模式图标预览", "Dark-mode icon preview"),
      });

      let mainPreviewToken = 0;
      let darkPreviewToken = 0;

      const renderPreviewBox = async (
        box: HTMLElement,
        rawValue: string,
        isDarkSlot: boolean,
        getToken: () => number,
        nextToken: () => number,
      ) => {
        const token = nextToken();
        const trimmed = rawValue.trim();
        box.classList.remove("is-loading", "is-error");
        if (!trimmed) {
          box.replaceChildren(icon(I.palette, 16));
          return;
        }
        const safe = sanitizeIconUrl(trimmed);
        if (!safe) {
          box.classList.add("is-error");
          box.replaceChildren("!");
          return;
        }
        box.classList.add("is-loading");
        try {
          const displaySrc = await resolveUrlForRender(safe);
          if (token !== getToken()) return;
          const adaptiveCls = !isDarkSlot && isDarkNow && !darkUrlInput.value.trim() && svgAdaptive ? "ggpp-bm-icon-adaptive" : undefined;
          const img = h("img", { src: displaySrc, alt: "", referrerpolicy: "no-referrer", class: adaptiveCls });
          img.addEventListener("error", () => {
            if (token !== getToken()) return;
            box.classList.remove("is-loading");
            box.classList.add("is-error");
            box.replaceChildren("!");
          });
          box.classList.remove("is-loading", "is-error");
          box.replaceChildren(img);
        } catch {
          if (token !== getToken()) return;
          box.classList.remove("is-loading");
          box.classList.add("is-error");
          box.replaceChildren("!");
        }
      };

      const updateMainPreview = () =>
        void renderPreviewBox(
          mainPreviewBox,
          urlInput.value,
          false,
          () => mainPreviewToken,
          () => ++mainPreviewToken,
        );
      const updateDarkPreview = () =>
        void renderPreviewBox(
          darkPreviewBox,
          darkUrlInput.value,
          true,
          () => darkPreviewToken,
          () => ++darkPreviewToken,
        );
      const debouncedMainPreview = debounce(updateMainPreview, 300);
      const debouncedDarkPreview = debounce(updateDarkPreview, 300);

      // SVG adaptive toggle row (only visible when main URL is SVG and dark URL is empty)
      const helpBadge = h("span", { class: "ggpp-bm-help-badge", tabindex: "0" }, "?");
      ui.tooltip(
        helpBadge,
        t(
          "仅在主图标为 SVG 且未设置深色模式图标链接时生效；深色模式下自动反色适配",
          "Only applies when the main icon is an SVG and no dark-mode icon URL is set; auto-inverts in dark mode.",
        ),
        "above",
      );
      const adaptiveSwitch = ui.switch(svgAdaptive, (checked) => {
        svgAdaptive = checked;
        const img = mainPreviewBox.querySelector<HTMLImageElement>("img");
        if (img) img.classList.toggle("ggpp-bm-icon-adaptive", isDarkNow && !darkUrlInput.value.trim() && svgAdaptive);
      });
      const adaptiveRow = h(
        "div",
        { class: "ggpp-bm-adaptive-row" },
        h("div", { class: "ggpp-bm-adaptive-label" }, h("span", null, t("SVG 自适应处理", "SVG adaptive processing")), helpBadge),
        adaptiveSwitch,
      );

      const syncAdaptiveVisibility = () => {
        const show = isSvgIconUrl(urlInput.value) && !darkUrlInput.value.trim();
        adaptiveRow.hidden = !show;
        const img = mainPreviewBox.querySelector<HTMLImageElement>("img");
        if (img) img.classList.toggle("ggpp-bm-icon-adaptive", isDarkNow && show && svgAdaptive);
      };

      // Collapsible Preset + User Icon Library
      const libGrid = h("div", { class: "ggpp-bm-lib-grid" });
      const libExpandBtn = h("button", { type: "button", class: "ggpp-bm-lib-btn" });
      const libAddBtn = h(
        "button",
        {
          type: "button",
          class: "ggpp-bm-lib-btn ggpp-bm-lib-add",
          onclick: async () => {
            const safe = sanitizeIconUrl(urlInput.value);
            if (!safe) {
              ui.toast({
                title: t("无法添加到图标库", "Cannot add to library"),
                body: t("请先输入有效的图标链接。", "Enter a valid icon URL first."),
                icon: I.info,
              });
              return;
            }
            let defaultName = label;
            try {
              const host = new URL(safe).hostname.replace(/^www\./, "");
              if (host) defaultName = label || host;
            } catch {
              // keep label
            }
            const name = await ui.prompt({
              title: t("保存到图标库", "Save to icon library"),
              label: t("图标名称", "Icon name"),
              value: defaultName,
            });
            if (!name || !name.trim()) return;
            let storedUrl = safe;
            try {
              storedUrl = await resolveUrlForRender(safe);
            } catch {
              // Keep original URL if prefetch fails; user can still save it.
            }
            const safeDark = sanitizeIconUrl(darkUrlInput.value);
            let storedDark: string | undefined;
            if (safeDark) {
              try {
                storedDark = await resolveUrlForRender(safeDark);
              } catch {
                storedDark = safeDark;
              }
            }
            const nextItem: SavedLibraryIcon = {
              name: name.trim(),
              url: storedUrl,
              ...(storedDark ? { darkUrl: storedDark } : {}),
              ...(!storedDark && isSvgIconUrl(storedUrl) && svgAdaptive ? { adaptive: true } : {}),
            };
            updateState(addLibraryIcon(state, nextItem));
            renderLibraryGrid();
            ui.toast({
              title: t("已保存到图标库", "Saved to icon library"),
              body: nextItem.name,
              icon: I.check,
            });
          },
        },
        t("＋ 存到图标库", "+ Add to library"),
      );

      const renderLibraryGrid = () => {
        const userIcons = state.iconLibrary ?? [];
        const allItems: Array<{ item: SavedLibraryIcon; isCustom: boolean }> = [
          ...userIcons.map((item) => ({ item, isCustom: true })),
          ...DEFAULT_ICON_LIBRARY.map((item) => ({ item, isCustom: false })),
        ];
        const visibleCollapsedCount = 6;
        const currentUrl = urlInput.value.trim();

        const nodes = allItems.map(({ item, isCustom }, idx) => {
          const isExtra = idx >= visibleCollapsedCount;
          const btn = h(
            "button",
            {
              type: "button",
              class: `ggpp-bm-lib-item${isCustom ? " is-custom" : ""}${isExtra ? " is-extra" : ""}${currentUrl === item.url ? " selected" : ""}`,
              hidden: isExtra && !libExpanded ? true : undefined,
              "aria-label": item.name,
            },
            h("img", { src: item.url, alt: item.name, referrerpolicy: "no-referrer" }),
          ) as HTMLButtonElement;
          ui.tooltip(
            btn,
            isCustom ? t(`${item.name}（长按删除）`, `${item.name} (long-press to remove)`) : item.name,
            "above",
          );

          let longPressTimer: ReturnType<typeof setTimeout> | null = null;
          let longPressed = false;
          const cancelLongPress = () => {
            if (longPressTimer !== null) {
              clearTimeout(longPressTimer);
              longPressTimer = null;
            }
          };

          if (isCustom) {
            btn.addEventListener("pointerdown", (e) => {
              if (e.button !== 0) return;
              longPressed = false;
              cancelLongPress();
              longPressTimer = setTimeout(() => {
                longPressTimer = null;
                longPressed = true;
                void ui
                  .confirm({
                    title: t(`从图标库删除“${item.name}”？`, `Remove "${item.name}" from library?`),
                    body: t("删除后不会影响已应用到菜单项的图标。", "Icons already applied to menu items are unaffected."),
                    confirm: t("删除", "Remove"),
                    danger: true,
                  })
                  .then((ok) => {
                    if (!ok) return;
                    updateState(removeLibraryIcon(state, item.url));
                    renderLibraryGrid();
                  });
              }, 700);
            });
            btn.addEventListener("pointerup", cancelLongPress);
            btn.addEventListener("pointerleave", cancelLongPress);
            btn.addEventListener("pointercancel", cancelLongPress);
          }

          btn.addEventListener("click", () => {
            if (longPressed) {
              longPressed = false;
              return;
            }
            urlInput.value = item.url;
            darkUrlInput.value = item.darkUrl ?? "";
            svgAdaptive = Boolean(item.adaptive);
            autoResizeTextarea(urlInput);
            autoResizeTextarea(darkUrlInput);
            syncAdaptiveVisibility();
            updateMainPreview();
            updateDarkPreview();
            renderLibraryGrid();
          });

          return btn;
        });

        libGrid.replaceChildren(...nodes);
        const hiddenCount = Math.max(0, allItems.length - visibleCollapsedCount);
        libExpandBtn.hidden = hiddenCount === 0;
        libExpandBtn.textContent = libExpanded
          ? t("▲ 收起图标库", "▲ Collapse")
          : t(`▼ 展开更多 (${hiddenCount})`, `▼ Show more (${hiddenCount})`);
      };

      libExpandBtn.addEventListener("click", () => {
        libExpanded = !libExpanded;
        renderLibraryGrid();
      });

      urlInput.addEventListener("input", () => {
        autoResizeTextarea(urlInput);
        syncAdaptiveVisibility();
        debouncedMainPreview();
      });
      darkUrlInput.addEventListener("input", () => {
        autoResizeTextarea(darkUrlInput);
        syncAdaptiveVisibility();
        debouncedDarkPreview();
      });

      const urlPanel = h(
        "div",
        { class: "ggpp-bm-tab-panel" },
        h(
          "div",
          { class: "ggpp-bm-picker-sec" },
          h("div", { class: "ggpp-bm-picker-label" }, t("图标链接", "Icon URL")),
          h("div", { class: "ggpp-bm-url-row" }, urlInput, mainPreviewBox),
        ),
        h(
          "div",
          { class: "ggpp-bm-picker-sec" },
          h("div", { class: "ggpp-bm-picker-label" }, t("深色模式图标链接（可选）", "Dark-mode icon URL (optional)")),
          h("div", { class: "ggpp-bm-url-row" }, darkUrlInput, darkPreviewBox),
        ),
        adaptiveRow,
        h(
          "div",
          { class: "ggpp-bm-picker-sec" },
          h(
            "div",
            { class: "ggpp-bm-picker-head" },
            h("div", { class: "ggpp-bm-picker-label" }, t("图标库", "Icon library")),
            h("span", { class: "ggpp-bm-picker-hint" }, t("点击选用 · 长按删除自定义图标", "Click to pick · Long-press to remove")),
          ),
          h(
            "div",
            { class: "ggpp-bm-lib-box" },
            libGrid,
            h("div", { class: "ggpp-bm-lib-bar" }, libExpandBtn, libAddBtn),
          ),
        ),
      );

      // --- Tab 2: Built-in preset icon & color ---
      const presetButtons: HTMLButtonElement[] = [];
      const swatchButtons: HTMLButtonElement[] = [];
      const presetPreviewSlot = h("span", { class: "ggpp-bm-preset-preview-icon" });

      const refreshPresetSelection = () => {
        for (const btn of presetButtons) {
          btn.classList.toggle("selected", btn.dataset.id === selectedPresetId);
          btn.style.color = btn.dataset.id === selectedPresetId ? selectedColor : "";
        }
        for (const sw of swatchButtons) {
          sw.classList.toggle("selected", sw.dataset.color === selectedColor);
        }
        const previewIcon = buildCustomIconEl({ kind: "preset", id: selectedPresetId, color: selectedColor }, null, isDarkNow);
        if (previewIcon) presetPreviewSlot.replaceChildren(previewIcon);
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
              "data-ggpp-tooltip": p.label,
              "data-ggpp-tooltip-pos": "above",
              "aria-label": p.label,
              onclick: () => {
                selectedPresetId = p.id;
                refreshPresetSelection();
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
              refreshPresetSelection();
            },
          });
          swatchButtons.push(sw);
          return sw;
        }),
      );

      const presetPanel = h(
        "div",
        { class: "ggpp-bm-tab-panel" },
        h("div", { class: "ggpp-bm-preset-preview" }, presetPreviewSlot, h("span", null, `@${label}`)),
        h("div", { class: "ggpp-bm-picker-sec" }, h("div", { class: "ggpp-bm-picker-label" }, t("图标", "Icon")), presetGrid),
        h("div", { class: "ggpp-bm-picker-sec" }, h("div", { class: "ggpp-bm-picker-label" }, t("颜色", "Color")), colorRow),
      );

      // --- Tab 3: Emoji ---
      const emojiInput = h("input", {
        type: "text",
        class: "ggpp-bm-input",
        placeholder: t("输入或粘贴 Emoji，例如 🚀", "Type or paste an emoji, e.g. 🚀"),
        value: current?.kind === "emoji" ? current.value : "",
      }) as HTMLInputElement;
      const emojiPreviewBox = h("div", { class: "ggpp-bm-preview-box", "aria-label": t("Emoji 预览", "Emoji preview") });
      const emojiQuickButtons: HTMLButtonElement[] = [];

      const refreshEmojiPreview = () => {
        const val = Array.from(emojiInput.value.trim()).slice(0, 4).join("");
        emojiPreviewBox.replaceChildren(val || "✨");
        for (const btn of emojiQuickButtons) {
          btn.classList.toggle("selected", btn.dataset.emoji === val);
        }
      };

      const emojiGrid = h(
        "div",
        { class: "ggpp-bm-emoji-grid" },
        QUICK_PICK_EMOJIS.map((em) => {
          const btn = h(
            "button",
            {
              type: "button",
              class: "ggpp-bm-emoji-btn",
              dataset: { emoji: em },
              "aria-label": em,
              onclick: () => {
                emojiInput.value = em;
                refreshEmojiPreview();
              },
            },
            em,
          );
          emojiQuickButtons.push(btn);
          return btn;
        }),
      );

      emojiInput.addEventListener("input", refreshEmojiPreview);

      const emojiPanel = h(
        "div",
        { class: "ggpp-bm-tab-panel" },
        h(
          "div",
          { class: "ggpp-bm-picker-sec" },
          h("div", { class: "ggpp-bm-picker-label" }, t("Emoji 图标", "Emoji icon")),
          h("div", { class: "ggpp-bm-url-row" }, emojiInput, emojiPreviewBox),
        ),
        h("div", { class: "ggpp-bm-picker-sec" }, h("div", { class: "ggpp-bm-picker-label" }, t("快捷选择", "Quick pick")), emojiGrid),
      );

      // --- Segmented Tabs ---
      const tabDefs: Array<{ id: PickerTab; label: string; panel: HTMLElement }> = [
        { id: "url", label: t("图片链接", "Image URL"), panel: urlPanel },
        { id: "preset", label: t("内置图标", "Built-in"), panel: presetPanel },
        { id: "emoji", label: "Emoji", panel: emojiPanel },
      ];
      const tabButtons: Array<{ id: PickerTab; btn: HTMLButtonElement; panel: HTMLElement }> = [];
      const setActiveTab = (next: PickerTab) => {
        activeTab = next;
        for (const item of tabButtons) {
          const on = item.id === next;
          item.btn.classList.toggle("active", on);
          item.btn.setAttribute("aria-selected", on ? "true" : "false");
          item.panel.hidden = !on;
        }
      };
      const tabBar = h(
        "div",
        { class: "ggpp-bm-tabs", role: "tablist" },
        tabDefs.map((def) => {
          const btn = h(
            "button",
            {
              type: "button",
              role: "tab",
              class: "ggpp-bm-tab",
              onclick: () => setActiveTab(def.id),
            },
            def.label,
          ) as HTMLButtonElement;
          tabButtons.push({ id: def.id, btn, panel: def.panel });
          return btn;
        }),
      );

      // Initialize all views
      refreshPresetSelection();
      refreshEmojiPreview();
      syncAdaptiveVisibility();
      renderLibraryGrid();
      updateMainPreview();
      updateDarkPreview();
      setActiveTab(activeTab);

      let modalHandle: ReturnType<UiApi["modal"]> | null = null;
      let saveBusy = false;
      const saveBtn = ui.button(t("保存", "Save"), () => void applyActiveTab(), "primary");

      const applyActiveTab = async () => {
        if (saveBusy) return;
        if (activeTab === "preset") {
          updateState(setCustomIcon(state, itemKey, { kind: "preset", id: selectedPresetId, color: selectedColor }));
          modalHandle?.close();
          return;
        }
        if (activeTab === "emoji") {
          const val = emojiInput.value.trim();
          if (!val) {
            ui.toast({
              title: t("请输入 Emoji", "Enter an emoji"),
              body: t("请先输入或点选一个 Emoji。", "Type or pick an emoji first."),
              icon: I.info,
            });
            return;
          }
          updateState(setCustomIcon(state, itemKey, { kind: "emoji", value: Array.from(val).slice(0, 4).join("") }));
          modalHandle?.close();
          return;
        }

        const safeMain = sanitizeIconUrl(urlInput.value);
        if (!safeMain) {
          ui.toast({
            title: t("图标链接无效", "Invalid icon URL"),
            body: t("请使用 https://、http:// 或 data:image/ 链接。", "Use an https://, http://, or data:image/ URL."),
            icon: I.info,
          });
          return;
        }
        const darkRaw = darkUrlInput.value.trim();
        const safeDark = darkRaw ? sanitizeIconUrl(darkRaw) : null;
        if (darkRaw && !safeDark) {
          ui.toast({
            title: t("深色模式图标链接无效", "Invalid dark-mode icon URL"),
            body: t("请使用 https://、http:// 或 data:image/ 链接，或留空。", "Use an https://, http://, or data:image/ URL, or leave blank."),
            icon: I.info,
          });
          return;
        }

        const needsFetch = !isCspAllowedGeminiImageUrl(safeMain) || (safeDark !== null && !isCspAllowedGeminiImageUrl(safeDark));
        let finalMain = safeMain;
        let finalDark = safeDark ?? undefined;
        if (needsFetch) {
          saveBusy = true;
          const prevLabel = saveBtn.textContent;
          saveBtn.disabled = true;
          saveBtn.textContent = t("加载中…", "Loading…");
          try {
            finalMain = await resolveUrlForRender(safeMain);
            if (safeDark) finalDark = await resolveUrlForRender(safeDark);
          } catch (err) {
            ui.toast({
              title: t("无法加载外部图标", "Could not load external icon"),
              body: err instanceof Error ? err.message : t("获取外部图片失败。", "Failed to fetch external image."),
              icon: I.info,
            });
            return;
          } finally {
            saveBusy = false;
            saveBtn.disabled = false;
            saveBtn.textContent = prevLabel;
          }
        }

        const useAdaptive = !finalDark && isSvgIconUrl(urlInput.value) && svgAdaptive;
        updateState(
          setCustomIcon(state, itemKey, {
            kind: "url",
            value: finalMain,
            ...(finalDark ? { darkValue: finalDark } : {}),
            ...(useAdaptive ? { adaptive: true } : {}),
          }),
        );
        modalHandle?.close();
      };

      const onEnterSubmit = (e: KeyboardEvent) => {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          void applyActiveTab();
        }
      };
      emojiInput.addEventListener("keydown", onEnterSubmit);
      urlInput.addEventListener("keydown", onEnterSubmit);
      darkUrlInput.addEventListener("keydown", onEnterSubmit);

      const content = h("div", { class: "ggpp-bm-picker" }, tabBar, urlPanel, presetPanel, emojiPanel);

      modalHandle = ui.modal({
        title: t(`图标设置 · ${label}`, `Icon for ${label}`),
        icon: I.palette,
        width: 460,
        className: "ggpp-bm-modal",
        content,
        footer: [
          ui.button(
            t("恢复默认", "Reset to default"),
            () => {
              updateState(setCustomIcon(state, itemKey, null));
              modalHandle?.close();
            },
            "ghost",
          ),
          ui.button(t("取消", "Cancel"), () => modalHandle?.close(), "ghost"),
          saveBtn,
        ],
      });

      queueMicrotask(() => {
        autoResizeTextarea(urlInput);
        autoResizeTextarea(darkUrlInput);
      });
    }

    const resolvingExternalUrls = new Set<string>();

    function maybeInlineExternalIcon(itemKey: string, custom: CustomIconSpec | null) {
      if (!custom || custom.kind !== "url") return;
      const targets: Array<{ field: "value" | "darkValue"; url: string }> = [];
      if (!isCspAllowedGeminiImageUrl(custom.value)) targets.push({ field: "value", url: custom.value });
      if (custom.darkValue && !isCspAllowedGeminiImageUrl(custom.darkValue)) {
        targets.push({ field: "darkValue", url: custom.darkValue });
      }
      for (const target of targets) {
        const cacheKey = `${itemKey}\0${target.field}\0${target.url}`;
        if (resolvingExternalUrls.has(cacheKey)) continue;
        resolvingExternalUrls.add(cacheKey);
        void fetchExternalImageAsDataUrl(target.url, { maxSize: 64 })
          .then((dataUrl) => {
            const cur = state.icons[itemKey];
            if (cur?.kind !== "url") return;
            if (target.field === "value" && cur.value === target.url) {
              updateState(setCustomIcon(state, itemKey, { ...cur, value: dataUrl }));
            } else if (target.field === "darkValue" && cur.darkValue === target.url) {
              updateState(setCustomIcon(state, itemKey, { ...cur, darkValue: dataUrl }));
            }
          })
          .catch(() => {
            // Leave untouched if the remote host is unreachable.
          });
      }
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
      if (nativeImg && !nativeImg.closest(".ggpp-bm-icon")) {
        const nativeSrc = (nativeImg.getAttribute("src") ?? nativeImg.src ?? "").trim();
        const isBroken = nativeImg.complete && nativeImg.naturalWidth === 0;
        if (nativeSrc && !isBroken) {
          recordNativeIconUrl(label, nativeSrc);
        }
        if (nativeImg.dataset.ggppBmImgBound !== "1") {
          nativeImg.dataset.ggppBmImgBound = "1";
          nativeImg.addEventListener("error", () => scheduleScan(), { once: true });
        }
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

      const isDark = ui.theme() === "dark";
      const sig = `${isDark ? 1 : 0}|${custom ? JSON.stringify(custom) : `auto:${label}`}`;
      if (slot) {
        if (isLeafIconSlot(slot)) {
          if (slot.dataset.ggppBmIconSig === sig && existingSibling && slot.classList.contains("ggpp-bm-native-hidden")) {
            return;
          }
          existingInjected?.remove();
          existingSibling?.remove();
          slot.classList.remove("ggpp-bm-slot-replaced");
          const iconEl = buildCustomIconEl(custom, needsAuto ? label : null, isDark);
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
          const iconEl = buildCustomIconEl(custom, needsAuto ? label : null, isDark);
          if (!iconEl) return;
          slot.classList.add("ggpp-bm-slot-replaced");
          slot.prepend(iconEl);
          slot.dataset.ggppBmIconSig = sig;
        }
      } else {
        if (rowEl.dataset.ggppBmIconSig === sig && existingInjected) return;
        existingInjected?.remove();
        const iconEl = buildCustomIconEl(custom, needsAuto ? label : null, isDark);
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
      if (!ctx.settings.showControls || (row.fixedFooter && !ctx.settings.allowHide)) {
        existing?.remove();
        return;
      }

      if (row.fixedFooter) {
        const isSearchHint = isSearchHintFooterLabel(row.label);
        const sig = `footer|${row.key}|${isSearchHint ? 1 : 0}|${isHidden ? 1 : 0}|${ctx.settings.allowHide ? 1 : 0}`;
        if (existing && existing.dataset.ggppBmSig === sig) return;
        existing?.remove();
        const actions = h("div", { class: "ggpp-bm-actions", dataset: { ggppBmSig: sig } });
        actions.addEventListener("pointerdown", preventFocusLoss);
        actions.addEventListener("mousedown", preventFocusLoss);
        actions.addEventListener("pointerup", preventFocusLoss);
        actions.addEventListener("mouseup", preventFocusLoss);
        actions.addEventListener("click", preventFocusLoss);
        actions.append(
          makeActionBtn(I.eyeOff, isHidden ? "Unhide" : "Hide option", isHidden, () => {
            if (isSearchHint) {
              const nextHide = !isHidden;
              ctx.setSetting("hideSearchHint", nextHide);
              if (!nextHide && state.hidden.includes(row.key)) {
                updateState(toggleHidden(state, row.key));
              } else {
                scan();
              }
            } else {
              updateState(toggleHidden(state, row.key));
            }
          }),
        );
        host.append(actions);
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
      actions.addEventListener("pointerup", preventFocusLoss);
      actions.addEventListener("mouseup", preventFocusLoss);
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
      if (!sections.length) {
        syncLoadingHint(popup, !isFiltering && !loadingHintTimedOut);
        return;
      }

      const pinnedSet = new Set(state.pinned);
      const hiddenSet = new Set(state.hidden);
      const hiddenSectionSet = new Set(state.hiddenSections ?? []);
      const pinMode = ctx.settings.pinMode === "top" ? "top" : "section";
      const stylesHidden = !!ctx.settings.hideStylesSection;
      const searchHintHiddenBySetting = !!ctx.settings.hideSearchHint;
      const stylesCollapsed =
        !isFiltering && (stylesExpandedOverride !== null ? !stylesExpandedOverride : !!ctx.settings.collapseStylesByDefault);

      let hiddenCountInPopup = 0;
      let searchHintHiddenInPopup = false;
      let hiddenSearchHintLabel = "";
      const hiddenSearchHintKeys: string[] = [];
      const hiddenSectionsInPopup: { key: string; label: string; isStyles: boolean }[] = [];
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
          const row = eventElement(e.target)?.closest?.(
            ".ggpp-bm-row, [data-ggpp-bm-row='1'], .ggpp-bm-proxy-row",
          ) as HTMLElement | null;
          if (row && row !== activeDefaultEl) clearDefaultSelection();
        });
      }

      for (const sec of sections) {
        const isStyles = isStylesSection(sec.sectionKey);
        const hideUnconnected = ctx.settings.hideUnconnected !== false;
        const hideRecommended = Boolean(ctx.settings.hideRecommended) && !isFiltering;
        const unconnectedSection = hideUnconnected && !isFiltering && isUnconnectedSectionHeader(sec.sectionLabel);
        const sectionHidden = (isStyles && stylesHidden) || hiddenSectionSet.has(sec.sectionKey) || unconnectedSection;
        if (sectionHidden && !unconnectedSection && !hiddenSectionsInPopup.some((x) => x.key === sec.sectionKey)) {
          hiddenSectionsInPopup.push({ key: sec.sectionKey, label: sec.sectionLabel || sec.sectionKey, isStyles });
        }
        const sectionFolded = isStyles && !sectionHidden && stylesCollapsed;
        if (sectionFolded || sectionHidden) collapsedSectionKeys.add(sec.sectionKey);
        containerSet.add(sec.parent);
        if (sec.parent.parentElement && popup.contains(sec.parent.parentElement)) {
          containerSet.add(sec.parent.parentElement);
        }

        // Wire section header hide button on every section, plus collapsible toggle on Styles.
        if (sec.headerEl) {
          const hdr = sec.headerEl;
          if (!hdr.dataset.ggppBmSectionLabel) hdr.dataset.ggppBmSectionLabel = sec.sectionLabel;
          hdr.dataset.ggppBmSecHdr = "1";
          hdr.dataset.ggppBmSectionHidden = sectionHidden ? "1" : "0";
          hdr.classList.add("ggpp-bm-sec-hdr");
          hdr.classList.remove("ggpp-bm-empty-wrap");
          hdr.classList.toggle("ggpp-bm-section-hidden", sectionHidden);
          if (sectionHidden) {
            hdr.style.setProperty("display", "none", "important");
            hdr.hidden = true;
          } else {
            hdr.style.removeProperty("display");
            hdr.hidden = false;
          }

          const existingSecHide = hdr.querySelector<HTMLElement>(":scope > .ggpp-bm-sec-hide-btn");
          if (isStyles) {
            hdr.classList.add("ggpp-bm-sec-toggle");
            hdr.dataset.ggppBmCollapsed = sectionFolded ? "1" : "0";
            hdr.setAttribute("aria-expanded", sectionFolded || sectionHidden ? "false" : "true");
            if (hdr.dataset.ggppBmToggleBound !== "1") {
              hdr.dataset.ggppBmToggleBound = "1";
              hdr.addEventListener("pointerdown", preventFocusLoss);
              hdr.addEventListener("mousedown", preventFocusLoss);
              hdr.addEventListener("click", (e) => {
                if (eventElement(e.target)?.closest?.(".ggpp-bm-sec-hide-btn")) return;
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
                const countBadge = h("span", { class: "ggpp-bm-sec-count", dataset: { ggppBmSig: badgeSig } }, String(nonFooterCount));
                if (existingSecHide) existingSecHide.before(countBadge);
                else hdr.append(countBadge);
              }
            } else {
              existingCount?.remove();
            }
          }

          const showSecHide = !sectionHidden && !!ctx.settings.showControls && !!ctx.settings.allowHide;
          if (showSecHide) {
            const hideSig = `${sec.sectionKey}|${isStyles ? 1 : 0}`;
            if (!existingSecHide || existingSecHide.dataset.ggppBmSig !== hideSig) {
              existingSecHide?.remove();
              const zh = isZhLocale();
              const secTitle = sec.sectionLabel || sec.sectionKey;
              const hideTip = zh ? `隐藏整个 ${secTitle} 类别` : `Hide ${secTitle} section`;
              const secHideBtn = h(
                "span",
                {
                  role: "button",
                  tabindex: "0",
                  class: "ggpp-bm-sec-hide-btn",
                  dataset: { ggppBmSig: hideSig },
                  "aria-label": hideTip,
                  "data-ggpp-tooltip": hideTip,
                  "data-ggpp-tooltip-pos": "above",
                },
                icon(I.eyeOff, 14),
              );
              const triggerHideSection = (e: Event) => {
                e.preventDefault();
                e.stopPropagation();
                e.stopImmediatePropagation?.();
                if (isStyles) {
                  ctx.setSetting("hideStylesSection", true);
                  scan();
                } else {
                  updateState(toggleHiddenSection(state, sec.sectionKey));
                }
              };
              secHideBtn.addEventListener("pointerdown", (e: PointerEvent) => {
                if (e.button !== 0) return;
                triggerHideSection(e);
              });
              secHideBtn.addEventListener("mousedown", preventFocusLoss);
              secHideBtn.addEventListener("click", preventFocusLoss);
              secHideBtn.addEventListener("keydown", (e: KeyboardEvent) => {
                if (e.key === "Enter" || e.key === " ") triggerHideSection(e);
              });
              hdr.append(secHideBtn);
            }
          } else {
            existingSecHide?.remove();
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

        const isHiddenRecommendedRow = (r: MentionRowInfo) =>
          hideRecommended &&
          !r.fixedFooter &&
          !pinnedSet.has(r.key) &&
          !isSearchHintFooterLabel(r.label) &&
          isRecommendedGoogleConnector(r.label);
        const reorderable = sorted.filter(
          (r) =>
            !r.fixedFooter &&
            !hiddenSet.has(r.key) &&
            !isHiddenRecommendedRow(r) &&
            !(hideUnconnected && isUnconnectedMentionRow(r.el)),
        );
        const reorderableKeys = reorderable.map((r) => r.key);

        for (const row of sorted) {
          row.el.classList.add("ggpp-bm-row");
          row.el.dataset.ggppBmRow = "1";
          const isSearchHint = isSearchHintFooterLabel(row.label);
          row.el.classList.toggle("ggpp-bm-search-hint", isSearchHint);
          row.el.dataset.ggppBmSearchHint = isSearchHint ? "1" : "0";
          row.el.dataset.ggppBmSectionKeys = reorderableKeys.join("\n");
          const isUnconnected = hideUnconnected && !row.fixedFooter && (unconnectedSection || isUnconnectedMentionRow(row.el));
          const isHidden = isSearchHint
            ? searchHintHiddenBySetting || hiddenSet.has(row.key)
            : hiddenSet.has(row.key) || isHiddenRecommendedRow(row);
          if (isHidden && !sectionHidden && !isUnconnected) {
            if (isSearchHint) {
              searchHintHiddenInPopup = true;
              if (!hiddenSearchHintLabel) hiddenSearchHintLabel = row.label;
              if (hiddenSet.has(row.key) && !hiddenSearchHintKeys.includes(row.key)) {
                hiddenSearchHintKeys.push(row.key);
              }
            } else {
              hiddenCountInPopup++;
              hiddenRows.push(row);
            }
          }
          row.el.classList.toggle("ggpp-bm-hidden", isHidden);
          row.el.classList.toggle("ggpp-bm-unconnected", isUnconnected);
          row.el.dataset.ggppBmUnconnected = isUnconnected ? "1" : "0";
          row.el.classList.toggle("ggpp-bm-section-collapsed", sectionFolded);
          row.el.classList.toggle("ggpp-bm-section-hidden", sectionHidden);

          const isPinned = !row.fixedFooter && !isUnconnected && pinnedSet.has(row.key);
          const movedToTop = pinMode === "top" && isPinned && !isHidden && !sectionHidden && !isUnconnected;
          row.el.classList.toggle("ggpp-bm-moved-to-top", movedToTop);
          row.el.dataset.ggppBmMovedToTop = movedToTop ? "1" : "0";
          if (movedToTop) topPinnedRows.push(row);

          // Enforce data-ggpp-bm-hidden + inline display:none !important + hidden so neither Angular Material's
          // display:flex !important nor React className reconciliation can restore hidden/collapsed rows.
          const shouldHideRow = isHidden || isUnconnected || sectionFolded || sectionHidden || movedToTop;
          row.el.dataset.ggppBmHidden = shouldHideRow ? "1" : "0";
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

        // Collapse a section's header automatically if every row inside it is hidden or moved to the top Pinned group (and not merely folded).
        if (sec.headerEl && !sectionHidden && !sectionFolded) {
          const anyVisibleInSection = sorted.some((r) => !r.el.hidden);
          if (!anyVisibleInSection) {
            sec.headerEl.classList.add("ggpp-bm-empty-wrap");
            sec.headerEl.style.setProperty("display", "none", "important");
            sec.headerEl.hidden = true;
          }
        }
      }

      // Render or update the top "Pinned" group only when its content/order changes.
      const existingPinnedGroup = popup.querySelector<HTMLElement>(":scope > .ggpp-bm-pinned-group");
      if (pinMode === "top" && topPinnedRows.length > 0) {
        const pinRank = new Map(state.pinned.map((k, i) => [k, i]));
        topPinnedRows.sort((a, b) => (pinRank.get(a.key) ?? 0) - (pinRank.get(b.key) ?? 0));
        const isDark = ui.theme() === "dark";
        const nativeSrcOfRow = (rowEl: HTMLElement): string => {
          const slot = findItemIconSlot(rowEl);
          const img =
            slot?.tagName?.toLowerCase() === "img"
              ? (slot as HTMLImageElement)
              : slot?.querySelector<HTMLImageElement>("img:not(.ggpp-bm-icon):not([data-ggpp-own])") ?? null;
          return img?.getAttribute("src") ?? img?.src ?? "";
        };
        const pinnedSig = `${isDark ? 1 : 0}|${ctx.settings.showControls ? 1 : 0}|${ctx.settings.autoFillMissingIcons ? 1 : 0}|${topPinnedRows.map((r) => `${r.key}:${r.label}:${nativeSrcOfRow(r.el)}:${JSON.stringify(state.icons[r.key] ?? null)}`).join(",")}`;
        if (!existingPinnedGroup || existingPinnedGroup.dataset.ggppBmSig !== pinnedSig) {
          const topKeys = topPinnedRows.map((r) => r.key);
          const prevProxyClickTarget = activeDefaultEl?.classList.contains("ggpp-bm-proxy-row") ? activeDefaultClickTarget : null;
          existingPinnedGroup?.remove();
          const group = h(
            "div",
            { class: "ggpp-bm-pinned-group", dataset: { ggppBmSig: pinnedSig } },
            h("div", { class: "ggpp-bm-pinned-head" }, icon(I.pin, 14), h("span", null, "Pinned")),
          );

          topPinnedRows.forEach((row, idx) => {
            const proxy = h("div", { class: "ggpp-bm-proxy-row", role: "option" });
            proxyClickTargets.set(proxy, row.el);
            if (prevProxyClickTarget && prevProxyClickTarget === row.el) {
              activeDefaultEl = proxy;
              activeDefaultClickTarget = row.el;
              proxy.classList.add("ggpp-bm-default-active");
            }
            const customSpec = state.icons[row.key] ?? null;
            const slot = findItemIconSlot(row.el);
            const iconNode =
              buildCustomIconEl(customSpec, !customSpec && ctx.settings.autoFillMissingIcons && isMissingIconSlot(slot) ? row.label : null, isDark) ??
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
              if (ctx.settings.allowHide) {
                actions.append(
                  makeActionBtn(I.eyeOff, "Hide option", false, () => updateState(toggleHidden(state, row.key))),
                );
              }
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
      // When inside Island UI `#at-mentions-v2-panel`, mount the footer bar directly on `#at-mentions-v2-panel`
      // outside the inner ScrollArea so it always sits at the very bottom below `Type to search for more`
      // without touching React 19's inner `[role="menu"], searchHint` sibling list.
      const panelHost = popup.closest?.<HTMLElement>("#at-mentions-v2-panel") ?? null;
      const nativeSearchHints = findNativeSearchHintElements(popup, panelHost);
      for (const hintEl of nativeSearchHints) {
        const hintLabel = extractSearchHintLabel(hintEl) || "Type to search for more";
        hintEl.classList.add("ggpp-bm-native-search-hint", "ggpp-bm-search-hint");
        hintEl.dataset.ggppBmNativeSearchHint = "1";
        hintEl.dataset.ggppBmSearchHint = "1";
        const hideHint = searchHintHiddenBySetting;
        hintEl.classList.toggle("ggpp-bm-hidden", hideHint);
        hintEl.dataset.ggppBmHidden = hideHint ? "1" : "0";
        if (hideHint) {
          searchHintHiddenInPopup = true;
          if (!hiddenSearchHintLabel) hiddenSearchHintLabel = hintLabel;
          if (hintEl.dataset.ggppBmWasHidden !== "1") {
            hintEl.dataset.ggppBmPrevDisplay = hintEl.style.getPropertyValue("display");
            hintEl.dataset.ggppBmPrevPriority = hintEl.style.getPropertyPriority("display");
            hintEl.dataset.ggppBmWasHidden = "1";
          }
          hintEl.style.setProperty("display", "none", "important");
          hintEl.hidden = true;
        } else if (hintEl.dataset.ggppBmWasHidden === "1") {
          const prevDisp = hintEl.dataset.ggppBmPrevDisplay ?? "";
          const prevPrio = hintEl.dataset.ggppBmPrevPriority ?? "";
          delete hintEl.dataset.ggppBmWasHidden;
          delete hintEl.dataset.ggppBmPrevDisplay;
          delete hintEl.dataset.ggppBmPrevPriority;
          if (prevDisp) hintEl.style.setProperty("display", prevDisp, prevPrio);
          else hintEl.style.removeProperty("display");
          hintEl.hidden = false;
        }

        const existingHintHide = hintEl.querySelector<HTMLElement>(":scope > .ggpp-bm-sec-hide-btn");
        const showHintHide = !hideHint && !!ctx.settings.showControls && !!ctx.settings.allowHide;
        if (showHintHide) {
          const zh = isZhLocale();
          const hideTip = zh ? "隐藏“输入以搜索更多”提示" : 'Hide "Type to search" hint';
          if (!existingHintHide || existingHintHide.dataset.ggppBmSig !== hideTip) {
            existingHintHide?.remove();
            const hintHideBtn = h(
              "span",
              {
                role: "button",
                tabindex: "0",
                class: "ggpp-bm-sec-hide-btn",
                dataset: { ggppBmSig: hideTip },
                "aria-label": hideTip,
                "data-ggpp-tooltip": hideTip,
                "data-ggpp-tooltip-pos": "above",
              },
              icon(I.eyeOff, 14),
            );
            const triggerHideHint = (e: Event) => {
              e.preventDefault();
              e.stopPropagation();
              e.stopImmediatePropagation?.();
              ctx.setSetting("hideSearchHint", true);
              scan();
            };
            hintHideBtn.addEventListener("pointerdown", (e: PointerEvent) => {
              if (e.button !== 0) return;
              triggerHideHint(e);
            });
            hintHideBtn.addEventListener("mousedown", preventFocusLoss);
            hintHideBtn.addEventListener("click", preventFocusLoss);
            hintHideBtn.addEventListener("keydown", (e: KeyboardEvent) => {
              if (e.key === "Enter" || e.key === " ") triggerHideHint(e);
            });
            hintEl.append(hintHideBtn);
          }
        } else {
          existingHintHide?.remove();
        }
      }

      const panelHasNativeHintSibling = Boolean(panelHost && panelHost !== popup) || nativeSearchHints.length > 0;
      const footerHost = panelHasNativeHintSibling && panelHost ? panelHost : popup;
      if (footerHost !== popup) {
        popup.querySelector<HTMLElement>(":scope > .ggpp-bm-revealed-group")?.remove();
        popup.querySelector<HTMLElement>(":scope > .ggpp-bm-hidden-bar")?.remove();
        popup.classList.remove("ggpp-bm-has-footer");
      }
      const existingRevealed =
        footerHost.querySelector<HTMLElement>(":scope > .ggpp-bm-revealed-group") ??
        popup.querySelector<HTMLElement>(":scope > .ggpp-bm-revealed-group");
      const existingBar =
        footerHost.querySelector<HTMLElement>(":scope > .ggpp-bm-hidden-bar") ??
        popup.querySelector<HTMLElement>(":scope > .ggpp-bm-hidden-bar");
      const hasAnyHidden = hiddenCountInPopup > 0 || hiddenSectionsInPopup.length > 0 || searchHintHiddenInPopup;
      const unhideSearchHint = () => {
        if (ctx.settings.hideSearchHint) ctx.setSetting("hideSearchHint", false);
        if (hiddenSearchHintKeys.some((k) => state.hidden.includes(k))) {
          updateState({ ...state, hidden: state.hidden.filter((k) => !hiddenSearchHintKeys.includes(k)) });
        } else {
          scan();
        }
      };
      if (revealHidden && hasAnyHidden) {
        const isDark = ui.theme() === "dark";
        const revSig = `${isDark ? 1 : 0}|${searchHintHiddenInPopup ? 1 : 0}:${hiddenSearchHintLabel}|${hiddenSectionsInPopup.map((s) => s.key).join(",")}|${hiddenRows.map((r) => {
          const slot = findItemIconSlot(r.el);
          const img =
            slot?.tagName?.toLowerCase() === "img"
              ? (slot as HTMLImageElement)
              : slot?.querySelector<HTMLImageElement>("img:not(.ggpp-bm-icon):not([data-ggpp-own])") ?? null;
          const nSrc = img?.getAttribute("src") ?? img?.src ?? "";
          return `${r.key}:${r.label}:${nSrc}:${JSON.stringify(state.icons[r.key] ?? null)}`;
        }).join(",")}`;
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
              buildCustomIconEl(customSpec, !customSpec && ctx.settings.autoFillMissingIcons && isMissingIconSlot(slot) ? row.label : null, isDark) ??
              (slot ? (slot.cloneNode(true) as HTMLElement) : null);
            if (iconNode) {
              iconNode.classList.remove("ggpp-bm-icon-injected", "ggpp-bm-icon-sibling", "ggpp-bm-native-hidden");
              proxy.append(iconNode);
            }
            proxy.append(h("span", { class: "ggpp-bm-proxy-label" }, row.label));
            const unhideLabel = isZhLocale() ? `取消隐藏 ${row.label}` : `Unhide ${row.label}`;
            const unhideBtn = h(
              "button",
              {
                type: "button",
                class: "ggpp-bm-unhide-btn",
                "aria-label": unhideLabel,
                "data-ggpp-tooltip": unhideLabel,
                "data-ggpp-tooltip-pos": "above",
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
          for (const secInfo of hiddenSectionsInPopup) {
            const zh = isZhLocale();
            const unhideSection = () => {
              if (secInfo.isStyles && ctx.settings.hideStylesSection) {
                ctx.setSetting("hideStylesSection", false);
              }
              if (hiddenSectionSet.has(secInfo.key)) {
                updateState(toggleHiddenSection(state, secInfo.key));
              } else {
                scan();
              }
            };
            const secProxy = h("div", { class: "ggpp-bm-proxy-row ggpp-bm-revealed-row", role: "option" });
            secProxy.append(
              h("span", { class: "ggpp-bm-icon", "aria-hidden": "true" }, icon(secInfo.isStyles ? I.palette : I.eyeOff, 15)),
              h("span", { class: "ggpp-bm-proxy-label" }, zh ? `${secInfo.label}（类别）` : `${secInfo.label} (section)`),
              h(
                "button",
                {
                  type: "button",
                  class: "ggpp-bm-unhide-btn",
                  "aria-label": zh ? `恢复显示 ${secInfo.label}` : `Unhide ${secInfo.label} section`,
                  "data-ggpp-tooltip": zh ? `恢复显示 ${secInfo.label}` : `Unhide ${secInfo.label} section`,
                  "data-ggpp-tooltip-pos": "above",
                  onpointerdown: preventFocusLoss,
                  onmousedown: preventFocusLoss,
                  onclick: (e: MouseEvent) => {
                    e.preventDefault();
                    e.stopPropagation();
                    unhideSection();
                  },
                },
                icon(I.eyeOff, 14),
              ),
            );
            secProxy.addEventListener("pointerdown", preventFocusLoss);
            secProxy.addEventListener("mousedown", preventFocusLoss);
            secProxy.addEventListener("click", (e) => {
              e.preventDefault();
              e.stopPropagation();
              unhideSection();
            });
            revGroup.append(secProxy);
          }
          if (searchHintHiddenInPopup) {
            const zh = isZhLocale();
            const hintDisplay = hiddenSearchHintLabel || (zh ? "输入以搜索更多" : "Type to search for more");
            const hintProxy = h("div", { class: "ggpp-bm-proxy-row ggpp-bm-revealed-row", role: "option" });
            hintProxy.append(
              h("span", { class: "ggpp-bm-icon", "aria-hidden": "true" }, icon(I.search, 15)),
              h("span", { class: "ggpp-bm-proxy-label" }, hintDisplay),
              h(
                "button",
                {
                  type: "button",
                  class: "ggpp-bm-unhide-btn",
                  "aria-label": zh ? `恢复显示 ${hintDisplay}` : `Unhide ${hintDisplay}`,
                  "data-ggpp-tooltip": zh ? `恢复显示 ${hintDisplay}` : `Unhide ${hintDisplay}`,
                  "data-ggpp-tooltip-pos": "above",
                  onpointerdown: preventFocusLoss,
                  onmousedown: preventFocusLoss,
                  onclick: (e: MouseEvent) => {
                    e.preventDefault();
                    e.stopPropagation();
                    unhideSearchHint();
                  },
                },
                icon(I.eyeOff, 14),
              ),
            );
            hintProxy.addEventListener("pointerdown", preventFocusLoss);
            hintProxy.addEventListener("mousedown", preventFocusLoss);
            hintProxy.addEventListener("click", (e) => {
              e.preventDefault();
              e.stopPropagation();
              unhideSearchHint();
            });
            revGroup.append(hintProxy);
          }
          if (existingBar && existingBar.parentElement === footerHost) existingBar.before(revGroup);
          else footerHost.append(revGroup);
        } else if (existingRevealed.parentElement !== footerHost) {
          if (existingBar && existingBar.parentElement === footerHost) existingBar.before(existingRevealed);
          else footerHost.append(existingRevealed);
        }
      } else {
        existingRevealed?.remove();
      }

      // Render or update hidden-items footer bar in-place so clicking Show / Hide again never drops the button mid-click.
      const hiddenSecSummary =
        hiddenSectionsInPopup.length === 1
          ? `${hiddenSectionsInPopup[0].label} hidden`
          : hiddenSectionsInPopup.length > 1
            ? `${hiddenSectionsInPopup.length} sections hidden`
            : "";
      const summaryParts: string[] = [];
      if (hiddenCountInPopup > 0) summaryParts.push(`${hiddenCountInPopup} hidden`);
      if (hiddenSecSummary) summaryParts.push(hiddenSecSummary);
      if (searchHintHiddenInPopup) summaryParts.push("Search hint hidden");
      const hiddenSummaryText = summaryParts.join(" · ");
      if (hasAnyHidden) {
        if (!existingBar) {
          const countSpan = h("span", { class: "ggpp-bm-hidden-count" }, hiddenSummaryText);
          let lastTogglePtrAt = 0;
          const runToggleHidden = (e: Event) => {
            e.preventDefault();
            e.stopPropagation();
            revealHidden = !revealHidden;
            scan();
          };
          const toggleBtn = h(
            "button",
            {
              type: "button",
              class: "ggpp-bm-hidden-toggle",
              onpointerdown: (e: PointerEvent) => {
                if (e.button !== 0) return;
                lastTogglePtrAt = Date.now();
                runToggleHidden(e);
              },
              onmousedown: preventFocusLoss,
              onclick: (e: MouseEvent) => {
                if (Date.now() - lastTogglePtrAt < 450) {
                  e.preventDefault();
                  e.stopPropagation();
                  return;
                }
                runToggleHidden(e);
              },
            },
            revealHidden ? "Hide again" : "Show",
          );
          let lastRestorePtrAt = 0;
          const runRestoreAll = (e: Event) => {
            e.preventDefault();
            e.stopPropagation();
            revealHidden = false;
            if (ctx.settings.hideStylesSection) ctx.setSetting("hideStylesSection", false);
            if (ctx.settings.hideSearchHint) ctx.setSetting("hideSearchHint", false);
            if (state.hidden.length > 0 || (state.hiddenSections?.length ?? 0) > 0) {
              const { hiddenSections: _drop, ...rest } = state;
              updateState({ ...rest, hidden: [] });
            } else {
              scan();
            }
          };
          const restoreBtn = h(
            "button",
            {
              type: "button",
              class: "ggpp-bm-hidden-restore",
              onpointerdown: (e: PointerEvent) => {
                if (e.button !== 0) return;
                lastRestorePtrAt = Date.now();
                runRestoreAll(e);
              },
              onmousedown: preventFocusLoss,
              onclick: (e: MouseEvent) => {
                if (Date.now() - lastRestorePtrAt < 450) {
                  e.preventDefault();
                  e.stopPropagation();
                  return;
                }
                runRestoreAll(e);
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
          footerHost.append(bar);
        } else {
          if (existingBar.parentElement !== footerHost || footerHost.lastElementChild !== existingBar) {
            footerHost.append(existingBar);
          }
          const countSpan = existingBar.querySelector<HTMLElement>(".ggpp-bm-hidden-count");
          if (countSpan && countSpan.textContent !== hiddenSummaryText) countSpan.textContent = hiddenSummaryText;
          const toggleBtn = existingBar.querySelector<HTMLElement>(".ggpp-bm-hidden-toggle");
          const nextToggle = revealHidden ? "Hide again" : "Show";
          if (toggleBtn && toggleBtn.textContent !== nextToggle) toggleBtn.textContent = nextToggle;
        }
      } else {
        existingBar?.remove();
      }

      const hasFooter = hasAnyHidden;
      footerHost.classList.toggle("ggpp-bm-has-footer", hasFooter);

      // Reset prior empty-wrap & divider hides before recomputing cleanly (preserve empty section headers just marked above).
      const wrapScope = panelHost ?? popup;
      if (popup.classList.contains("ggpp-bm-empty-wrap")) {
        popup.classList.remove("ggpp-bm-empty-wrap");
        popup.style.removeProperty("display");
        popup.hidden = false;
      }
      wrapScope.querySelectorAll<HTMLElement>(".ggpp-bm-empty-wrap:not(.ggpp-bm-sec-hdr), .ggpp-bm-divider-hidden").forEach((el) => {
        el.classList.remove("ggpp-bm-empty-wrap", "ggpp-bm-divider-hidden");
        el.style.removeProperty("display");
        el.hidden = false;
      });

      // Collapse native wrapper containers whose only mention rows are hidden/collapsed (e.g. a Styles items/footer wrapper).
      const isRowVisible = (r: HTMLElement) =>
        !r.hidden &&
        r.dataset.ggppBmHidden !== "1" &&
        !r.classList.contains("ggpp-bm-hidden") &&
        !r.classList.contains("ggpp-bm-unconnected") &&
        !r.classList.contains("ggpp-bm-moved-to-top") &&
        !r.classList.contains("ggpp-bm-section-collapsed") &&
        !r.classList.contains("ggpp-bm-section-hidden");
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
          wrap.classList.contains("ggpp-bm-sec-hdr") ||
          wrap.classList.contains("ggpp-bm-sec-toggle") ||
          wrap.querySelector(
            ".ggpp-bm-sec-hdr:not(.ggpp-bm-section-hidden):not(.ggpp-bm-empty-wrap), .ggpp-bm-sec-toggle:not(.ggpp-bm-section-hidden):not(.ggpp-bm-empty-wrap), .ggpp-bm-hidden-bar, .ggpp-bm-revealed-group, .ggpp-bm-pinned-group, .ggpp-bm-loading-hint",
          )
        ) {
          continue;
        }
        const rowsInWrap = Array.from(wrap.querySelectorAll<HTMLElement>(".ggpp-bm-row, [data-ggpp-bm-row='1']"));
        if (!rowsInWrap.length) continue;
        if (!rowsInWrap.some(isRowVisible)) {
          wrap.classList.add("ggpp-bm-empty-wrap");
          wrap.style.setProperty("display", "none", "important");
          wrap.hidden = true;
        }
      }

      // When footerHost is `#at-mentions-v2-panel` outside `<div role="menu">` (`popup`), collapse `<div role="menu">`
      // (and its ScrollArea host if `Type to search for more` is also hidden) when zero visible menu content remains
      // so no blank padding band appears above `Type to search for more` or `.ggpp-bm-hidden-bar`.
      if (footerHost !== popup && panelHost) {
        const hasVisibleInMenu =
          Boolean(
            popup.querySelector(
              ".ggpp-bm-pinned-group, .ggpp-bm-loading-hint, .ggpp-bm-sec-hdr:not(.ggpp-bm-section-hidden):not(.ggpp-bm-empty-wrap), .ggpp-bm-sec-toggle:not(.ggpp-bm-section-hidden):not(.ggpp-bm-empty-wrap)",
            ),
          ) || Array.from(popup.querySelectorAll<HTMLElement>(".ggpp-bm-row, [data-ggpp-bm-row='1']")).some(isRowVisible);
        if (!hasVisibleInMenu) {
          popup.classList.add("ggpp-bm-empty-wrap");
          popup.style.setProperty("display", "none", "important");
          const anyVisibleNativeHint = nativeSearchHints.some(
            (hintEl) => !hintEl.hidden && hintEl.dataset.ggppBmHidden !== "1" && !hintEl.classList.contains("ggpp-bm-hidden"),
          );
          if (!anyVisibleNativeHint && hasFooter) {
            for (const child of Array.from(panelHost.children) as HTMLElement[]) {
              if (child.contains(popup) && !child.classList.contains("ggpp-bm-hidden-bar") && !child.classList.contains("ggpp-bm-revealed-group")) {
                child.classList.add("ggpp-bm-empty-wrap");
                child.style.setProperty("display", "none", "important");
              }
            }
          }
        }
      }

      const activeHiddenBar =
        footerHost.querySelector<HTMLElement>(":scope > .ggpp-bm-hidden-bar") ??
        popup.querySelector<HTMLElement>(":scope > .ggpp-bm-hidden-bar");
      if (activeHiddenBar) {
        const hasVisibleNativeHintAbove = nativeSearchHints.some(
          (hintEl) =>
            !hintEl.hidden &&
            hintEl.dataset.ggppBmHidden !== "1" &&
            !hintEl.classList.contains("ggpp-bm-hidden") &&
            Boolean(activeHiddenBar.compareDocumentPosition(hintEl) & Node.DOCUMENT_POSITION_PRECEDING),
        );
        const hasVisibleAboveBar =
          Boolean(wrapScope.querySelector(".ggpp-bm-pinned-group, .ggpp-bm-revealed-group, .ggpp-bm-loading-hint")) ||
          hasVisibleNativeHintAbove ||
          Array.from(popup.querySelectorAll<HTMLElement>(".ggpp-bm-row, [data-ggpp-bm-row='1']")).some((r) => {
            if (!isRowVisible(r)) return false;
            return Boolean(activeHiddenBar.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_PRECEDING);
          });
        activeHiddenBar.classList.toggle("ggpp-bm-hidden-bar--top", !hasVisibleAboveBar);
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
            child.dataset.ggppBmHidden === "1" ||
            child.dataset.ggppBmSectionHidden === "1" ||
            child.classList.contains("ggpp-bm-hidden") ||
            child.classList.contains("ggpp-bm-unconnected") ||
            child.classList.contains("ggpp-bm-moved-to-top") ||
            child.classList.contains("ggpp-bm-section-collapsed") ||
            child.classList.contains("ggpp-bm-section-hidden") ||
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

      const hasConnectors = sections.some((s) => isConnectorsSection(s.sectionKey));
      const hasVisibleNavRows = collectVisibleMentionNavRows(popup).length > 0;
      syncLoadingHint(
        popup,
        !isFiltering && !loadingHintTimedOut && !hasConnectors && !hasVisibleNavRows && !revealHidden,
      );

      // Default-select the first visible Connector when the popup opens (not while filtering).
      // If an earlier scan only saw non-connector rows (e.g. Skills before Connectors mounted asynchronously),
      // promote selection as soon as the first Connector appears.
      if (isFiltering) {
        if (activeDefaultEl) {
          const stillVisible = keyboardNavActive && activeDefaultEl.isConnected && collectVisibleMentionNavRows(popup).includes(activeDefaultEl);
          if (!stillVisible) clearDefaultSelection();
        }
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
          visualEl.dataset.ggppBmDefaultActive = "1";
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

    function getEditorTextBeforeCaret(): string {
      const full = gemini.editorText();
      try {
        const ed = gemini.editor();
        const sel = window.getSelection?.();
        if (ed && sel && sel.rangeCount > 0 && sel.anchorNode && ed.contains(sel.anchorNode)) {
          const r = document.createRange();
          r.setStart(ed, 0);
          r.setEnd(sel.anchorNode, sel.anchorOffset);
          const before = r.toString();
          if (before.includes("@")) return before;
        }
      } catch {
        /* ignore in stubs */
      }
      return full;
    }

    function resetClosedPopupState() {
      activePopup = null;
      revealHidden = false;
      stylesExpandedOverride = null;
      defaultSelectionApplied = false;
      defaultSelectionIsConnector = false;
      loadingHintTimedOut = false;
      clearLoadingHintTimer();
      if (activeDefaultEl) clearDefaultSelection();
    }

    function scan() {
      scheduled = false;
      if (mutating) return;
      const candidates = Array.from(document.querySelectorAll<HTMLElement>(MENTION_POPUP_SEL)).filter(
        (el) => !el.hasAttribute("data-at-mention-chip"),
      );
      if (!candidates.length || !candidates.some((el) => isMentionPopupOpen(el))) {
        resetClosedPopupState();
        return;
      }
      const caretText = getEditorTextBeforeCaret();
      const editorHasAt = /(?:^|\s)@[^\s]*$/.test(caretText) || /@[^\s]*$/.test(caretText);
      const isFiltering = /(?:^|\s)@[^\s]+$/.test(caretText);
      const popups = candidates.filter((el) => isMentionPopupOpen(el) && isMentionPopup(el, editorHasAt));
      if (!popups.length) {
        resetClosedPopupState();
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
      activePopup = roots[0] ?? null;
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
        (n as Element).classList?.contains("ggpp-bm-sec-count") ||
        (n as Element).classList?.contains("ggpp-bm-sec-hide-btn") ||
        (n as Element).classList?.contains("ggpp-bm-hidden-bar") ||
        (n as Element).classList?.contains("ggpp-bm-revealed-group") ||
        (n as Element).classList?.contains("ggpp-bm-loading-hint") ||
        (n as Element).classList?.contains("ggpp-bm-loading-dot"));

    const EDITOR_INPUT_SEL = "[data-lexical-editor], [data-test-id='prompt-input'], [data-testid='prompt-input'], .ql-editor, rich-textarea";
    const OVERLAY_CONTAINER_SEL =
      "#at-mentions-v2-panel, [id^='at-mentions-'], .at-mentions-v2-panel, .at-mentions-menu-redesign-panel, .cdk-overlay-container, [data-base-ui-portal], [data-floating-ui-portal], at-mentions-menu, at-mention-menu, mention-menu, [role='listbox'], [role='menu']";
    const OVERLAY_NODE_SEL =
      "#at-mentions-v2-panel, [id^='at-mentions-'], .at-mentions-v2-panel, .at-mentions-menu-redesign-panel, .cdk-overlay-pane, [data-base-ui-portal], [data-floating-ui-portal], at-mentions-menu, at-mention-menu, mention-menu, [role='listbox'], [role='menu']";
    const OVERLAY_DESCENDANT_SEL = "#at-mentions-v2-panel, [id^='at-mentions-'], .at-mentions-v2-panel, .at-mentions-menu-redesign-panel, [role='listbox'], [role='menu']";

    const nodeMatchesOverlay = (n: Node): boolean => {
      if (n.nodeType !== 1) return false;
      const el = n as Element;
      if (el.matches?.(".cdk-overlay-popover") || el.closest?.(".cdk-overlay-popover")) return false;
      return Boolean(el.matches?.(OVERLAY_NODE_SEL) || el.querySelector?.(OVERLAY_DESCENDANT_SEL));
    };

    const isMentionOverlayMutation = (r: MutationRecord): boolean => {
      const t = r.target as Element | null;
      if (t?.closest?.(".cdk-overlay-popover")) return false;
      if (t?.closest?.(EDITOR_INPUT_SEL)) return false;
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
        if (r.target !== lastTarget) {
          lastTarget = r.target;
          lastSkip = isStreamingOrEditorNode(r.target);
        }
        if (lastSkip) continue;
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
        if (hit && isMentionOverlayMutation(r)) {
          urgentOverlay = true;
          break;
        }
      }
      if (urgentOverlay) {
        scan();
      } else if (activePopup && !activePopup.isConnected) {
        scheduleScan();
      }
    });
    if (document.body) {
      mo.observe(document.body, { childList: true, subtree: true });
    }
    scheduleScan();

    ctx.on("settings:betterMentions", () => scheduleScan());
    const lookupCustomIcon = (name: string): CustomIconSpec | null => {
      const clean = String(name ?? "").replace(/^@+/, "");
      const strippedKey = normalizeMentionKey(clean);
      if (strippedKey && state.icons[strippedKey]) return state.icons[strippedKey];
      const rawKey = normalizeMentionKey(String(name ?? ""));
      if (rawKey && state.icons[rawKey]) return state.icons[rawKey];
      return null;
    };

    const lookupNativeIconUrl = (name: string): string | null => {
      const strippedKey = normalizeMentionKey(String(name ?? "").replace(/^@+/, ""));
      if (strippedKey && nativeIconUrls[strippedKey]) return nativeIconUrls[strippedKey];
      const rawKey = normalizeMentionKey(String(name ?? ""));
      if (rawKey && nativeIconUrls[rawKey]) return nativeIconUrls[rawKey];
      return null;
    };

    ctx.provide("betterMentions", {
      getState: () => state,
      getCustomIcon: lookupCustomIcon,
      listCustomIcons: () => ({ ...state.icons }),
      getNativeIconUrl: lookupNativeIconUrl,
      listNativeIcons: () => ({ ...nativeIconUrls }),
      subscribe: (fn: () => void) => {
        iconSubscribers.add(fn);
        return () => {
          iconSubscribers.delete(fn);
        };
      },
    } satisfies BetterMentionsApi);
    ctx.emit("betterMentions:icons-changed");

    ctx.cleanup(() => {
      iconSubscribers.clear();
      mo.disconnect();
      clearLoadingHintTimer();
      document.querySelectorAll(".ggpp-bm-actions, .ggpp-bm-pinned-group, .ggpp-bm-revealed-group, .ggpp-bm-hidden-bar, .ggpp-bm-loading-hint, .ggpp-bm-icon, .ggpp-bm-sec-caret, .ggpp-bm-sec-count, .ggpp-bm-sec-hide-btn").forEach((el) => el.remove());
      document.querySelectorAll(".ggpp-bm-sec-hdr, [data-ggpp-bm-sec-hdr='1'], .ggpp-bm-sec-toggle, .ggpp-bm-section-hidden").forEach((el) => {
        el.classList.remove("ggpp-bm-sec-hdr", "ggpp-bm-sec-toggle", "ggpp-bm-section-hidden");
        el.removeAttribute("aria-expanded");
        (el as HTMLElement).style.removeProperty("display");
        (el as HTMLElement).hidden = false;
        delete (el as HTMLElement).dataset.ggppBmCollapsed;
        delete (el as HTMLElement).dataset.ggppBmSectionLabel;
        delete (el as HTMLElement).dataset.ggppBmSecHdr;
        delete (el as HTMLElement).dataset.ggppBmSectionHidden;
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
      document.querySelectorAll(".ggpp-bm-has-footer, .ggpp-bm-default-active, [data-ggpp-bm-default-active='1']").forEach((el) => {
        el.classList.remove("ggpp-bm-has-footer", "ggpp-bm-default-active");
        delete (el as HTMLElement).dataset.ggppBmDefaultActive;
      });
      document.querySelectorAll(".ggpp-bm-native-search-hint, [data-ggpp-bm-native-search-hint='1']").forEach((el) => {
        const htmlEl = el as HTMLElement;
        htmlEl.classList.remove("ggpp-bm-native-search-hint", "ggpp-bm-search-hint", "ggpp-bm-hidden");
        if (htmlEl.dataset.ggppBmWasHidden === "1") {
          const prevDisp = htmlEl.dataset.ggppBmPrevDisplay ?? "";
          const prevPrio = htmlEl.dataset.ggppBmPrevPriority ?? "";
          if (prevDisp) htmlEl.style.setProperty("display", prevDisp, prevPrio);
          else htmlEl.style.removeProperty("display");
          htmlEl.hidden = false;
        }
        delete htmlEl.dataset.ggppBmWasHidden;
        delete htmlEl.dataset.ggppBmPrevDisplay;
        delete htmlEl.dataset.ggppBmPrevPriority;
        delete htmlEl.dataset.ggppBmNativeSearchHint;
        delete htmlEl.dataset.ggppBmSearchHint;
        delete htmlEl.dataset.ggppBmHidden;
      });
      document.querySelectorAll(".ggpp-bm-row, [data-ggpp-bm-row='1']").forEach((el) => {
        el.classList.remove("ggpp-bm-row", "ggpp-bm-hidden", "ggpp-bm-unconnected", "ggpp-bm-moved-to-top", "ggpp-bm-section-collapsed", "ggpp-bm-over", "ggpp-bm-drag", "ggpp-bm-search-hint");
        (el as HTMLElement).style.removeProperty("display");
        (el as HTMLElement).hidden = false;
        delete (el as HTMLElement).dataset.ggppBmRow;
        delete (el as HTMLElement).dataset.ggppBmHidden;
        delete (el as HTMLElement).dataset.ggppBmUnconnected;
        delete (el as HTMLElement).dataset.ggppBmSearchHint;
      });
    });
  },
});
