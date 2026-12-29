import { definePlugin } from "../../shims/types";
import { getKernelFacade } from "../../runtime";
import { eventElement, h, icon, isStreamingOrEditorNode } from "../../../../src/lib/dom";
import { isCspAllowedGeminiImageUrl } from "../../../../src/lib/externalImage";
import { extractEnabledConnectorsFromRelayStore } from "../autoConnectConnector";
import { composerHasQuoteBanner, composerHasStagedAttachments, type GeminiApi } from "../gemini";
import type { UiApi } from "../ui";
import {
  collectPopupSections,
  findItemIconSlot,
  isMentionPopup,
  isUnconnectedMentionRow,
  isUnconnectedSectionHeader,
  MENTION_POPUP_SEL,
} from "../betterMentions/dom";
import {
  emptyMentionState,
  getIconPreset,
  isFixedFooterLabel,
  normalizeMentionKey,
  normalizeMentionState,
  resolveAutoIcon,
  type CustomIconSpec,
  type MentionState,
} from "../betterMentions/store";
import {
  applyMentionCompletion,
  filterAndGroupEditMentions,
  findActiveAtMentionToken,
  mergeMentionCatalog,
  normalizeCatalogData,
  resolveEditMessageInput,
  type ActiveAtMentionToken,
  type EditMessageInput,
  type MentionCatalogEntry,
} from "./helper";

const AT_ICON = [
  "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  "M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.92 7.94",
];

const REFRESH_ICON = [
  "M21 12a9 9 0 1 1-2.64-6.36",
  "M21 3v6h-6",
];

const PIN_ICON = [
  "M12 17v5",
  "M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z",
];

const CSS = `
.ggpp-em-popup {
  position: fixed;
  z-index: 2147483042;
  width: min(340px, calc(100vw - 24px));
  max-height: 320px;
  display: flex;
  flex-direction: column;
  border-radius: 16px;
  background: var(--ggpp-surface, #1e1f20);
  color: var(--ggpp-fg, #e3e3e3);
  border: 1px solid var(--ggpp-border, rgb(255 255 255 / 12%));
  box-shadow: 0 10px 28px rgb(0 0 0 / 34%), 0 2px 8px rgb(0 0 0 / 20%);
  overflow: hidden;
  pointer-events: auto;
  font-family: inherit;
  box-sizing: border-box;
}
.ggpp-em-popup[hidden] {
  display: none !important;
}
@media (max-width: 359.98px) {
  .ggpp-em-popup {
    width: calc(100vw - 12px);
  }
}
.ggpp-em-list {
  overflow-y: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  overscroll-behavior: contain;
}
.ggpp-em-sec-hdr {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px 4px;
  font-size: 12px;
  font-weight: 500;
  color: var(--ggpp-fg-3, #9aa0a6);
  user-select: none;
}
.ggpp-em-row {
  appearance: none;
  -webkit-appearance: none;
  border: 0;
  background: transparent;
  color: inherit;
  width: 100%;
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 10px;
  cursor: pointer;
  text-align: left;
  font-size: 14px;
  line-height: 1.3;
  transition: background 0.1s ease;
}
.ggpp-em-row:hover,
.ggpp-em-row.ggpp-em-active {
  background: var(--ggpp-hover, rgb(227 227 227 / 10%));
}
.ggpp-em-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ggpp-em-pin {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--ggpp-fg-3, #9aa0a6);
  opacity: 0.72;
  flex: 0 0 auto;
}
.ggpp-em-icon {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  overflow: hidden;
}
.ggpp-em-icon-preset {
  color: var(--ggpp-em-c, #a8c7fa);
  background: color-mix(in srgb, var(--ggpp-em-c, #a8c7fa) 16%, transparent);
  border: 1px solid color-mix(in srgb, var(--ggpp-em-c, #a8c7fa) 32%, transparent);
}
.ggpp-em-icon-monogram {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--ggpp-em-c, #a8c7fa);
  background: color-mix(in srgb, var(--ggpp-em-c, #a8c7fa) 18%, transparent);
  border: 1px solid color-mix(in srgb, var(--ggpp-em-c, #a8c7fa) 32%, transparent);
}
.ggpp-em-icon-emoji {
  font-size: 15px;
  line-height: 1;
}
.ggpp-em-icon-url img {
  width: 20px;
  height: 20px;
  object-fit: contain;
  border-radius: 4px;
  display: block;
}
.ggpp-em-icon-adaptive {
  filter: invert(1) hue-rotate(180deg);
}
.ggpp-em-empty {
  padding: 14px 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  text-align: center;
  font-size: 13px;
  color: var(--ggpp-fg-3, #9aa0a6);
}
.ggpp-em-sync-btn {
  appearance: none;
  -webkit-appearance: none;
  border: 1px solid var(--ggpp-border, rgb(255 255 255 / 16%));
  background: var(--ggpp-hover, rgb(227 227 227 / 8%));
  color: var(--ggpp-fg, #e3e3e3);
  border-radius: 999px;
  padding: 5px 12px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.ggpp-em-sync-btn:hover {
  background: color-mix(in srgb, var(--ggpp-accent, #a8c7fa) 18%, transparent);
  border-color: var(--ggpp-accent, #a8c7fa);
}
.ggpp-em-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 10px;
  border-top: 1px solid var(--ggpp-border-soft, rgb(255 255 255 / 8%));
  font-size: 11px;
  color: var(--ggpp-fg-3, #9aa0a6);
  user-select: none;
}
.ggpp-em-icon-btn {
  appearance: none;
  -webkit-appearance: none;
  border: 0;
  background: transparent;
  color: var(--ggpp-fg-3, #9aa0a6);
  border-radius: 6px;
  padding: 3px 6px;
  font-size: 11px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.ggpp-em-icon-btn:hover {
  color: var(--ggpp-fg, #e3e3e3);
  background: var(--ggpp-hover, rgb(227 227 227 / 10%));
}
`;

function isZhLocale(): boolean {
  const lang =
    (typeof document !== "undefined" ? document.documentElement?.lang : "") ||
    (typeof navigator !== "undefined" ? navigator.language : "") ||
    "";
  return lang.toLowerCase().startsWith("zh");
}

function composedEventElement(e: Event): Element | null {
  try {
    const path = typeof e.composedPath === "function" ? e.composedPath() : null;
    if (path && path.length > 0) {
      for (const node of path) {
        const el = eventElement(node as EventTarget);
        if (el) return el;
      }
    }
  } catch {
    /* ignore */
  }
  return eventElement(e.target);
}

function buildEditMentionIcon(
  entry: MentionCatalogEntry,
  customSpec: CustomIconSpec | null,
  autoFillMissingIcons: boolean,
  isDark: boolean,
): HTMLElement | null {
  if (customSpec) {
    if (customSpec.kind === "preset") {
      const preset = getIconPreset(customSpec.id);
      if (preset) {
        const color = customSpec.color || preset.defaultColor;
        const el = h("span", { class: "ggpp-em-icon ggpp-em-icon-preset", "aria-hidden": "true" }, icon(preset.paths, 13));
        el.style.setProperty("--ggpp-em-c", color);
        return el;
      }
    } else if (customSpec.kind === "emoji") {
      return h("span", { class: "ggpp-em-icon ggpp-em-icon-emoji", "aria-hidden": "true" }, customSpec.value);
    } else if (customSpec.kind === "url") {
      const src = isDark && customSpec.darkValue ? customSpec.darkValue : customSpec.value;
      const adaptiveCls = isDark && !customSpec.darkValue && customSpec.adaptive ? "ggpp-em-icon-adaptive" : undefined;
      const img = h("img", { src, alt: "", referrerpolicy: "no-referrer", class: adaptiveCls });
      return h("span", { class: "ggpp-em-icon ggpp-em-icon-url", "aria-hidden": "true" }, img);
    }
  }

  if (entry.iconUrl && (entry.iconUrl.startsWith("data:image/") || isCspAllowedGeminiImageUrl(entry.iconUrl))) {
    const img = h("img", { src: entry.iconUrl, alt: "", referrerpolicy: "no-referrer" });
    return h("span", { class: "ggpp-em-icon ggpp-em-icon-url", "aria-hidden": "true" }, img);
  }

  if (!autoFillMissingIcons) return null;
  const auto = resolveAutoIcon(entry.label);
  if (auto.kind === "preset") {
    const el = h("span", { class: "ggpp-em-icon ggpp-em-icon-preset", "aria-hidden": "true" }, icon(auto.preset.paths, 13));
    el.style.setProperty("--ggpp-em-c", auto.color);
    return el;
  }
  const el = h("span", { class: "ggpp-em-icon ggpp-em-icon-monogram", "aria-hidden": "true" }, auto.text);
  el.style.setProperty("--ggpp-em-c", auto.color);
  return el;
}

function setNativeTextareaValue(ta: HTMLTextAreaElement, nextValue: string, nextCaret: number, insertedData: string): void {
  const protoSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  if (protoSetter) {
    protoSetter.call(ta, nextValue);
  } else {
    ta.value = nextValue;
  }
  try {
    ta.focus();
    ta.setSelectionRange(nextCaret, nextCaret);
  } catch {
    /* ignore */
  }
  try {
    ta.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        cancelable: false,
        inputType: "insertReplacementText",
        data: insertedData,
      }),
    );
  } catch {
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }
  ta.dispatchEvent(new Event("change", { bubbles: true }));
}

function resolveCurrentBlock(root: HTMLElement, focusNode: Node): Node {
  const focusEl = focusNode.nodeType === 1 ? (focusNode as Element) : focusNode.parentElement;
  let block = focusEl?.closest?.("p, li, blockquote, div") ?? null;
  if (block && (!root.contains(block) || block === root)) {
    block = null;
  }
  return block ?? root;
}

function findContentEditableReplaceRange(root: HTMLElement, charsBack: number): { range: Range; nextChar: string } | null {
  const sel = window.getSelection?.();
  if (!sel || sel.rangeCount === 0 || !sel.focusNode || !root.contains(sel.focusNode)) return null;
  const endNode = sel.focusNode;
  const endOffset = sel.focusOffset;
  const scopeNode = resolveCurrentBlock(root, endNode);

  let nextChar = "";
  try {
    const afterRange = document.createRange();
    afterRange.selectNodeContents(scopeNode);
    afterRange.setStart(endNode, endOffset);
    nextChar = (afterRange.toString()[0] ?? "").replace(/\u00a0/g, " ");
  } catch {
    if (endNode.nodeType === Node.TEXT_NODE) {
      nextChar = ((endNode.textContent ?? "")[endOffset] ?? "").replace(/\u00a0/g, " ");
    }
  }

  // Fast path: entire `@query` token is inside the active Text node.
  if (endNode.nodeType === Node.TEXT_NODE && endOffset >= charsBack) {
    const r = document.createRange();
    r.setStart(endNode, endOffset - charsBack);
    r.setEnd(endNode, endOffset);
    return { range: r, nextChar };
  }

  const walker = document.createTreeWalker(scopeNode, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let cur: Node | null;
  while ((cur = walker.nextNode())) {
    textNodes.push(cur as Text);
  }

  const endRange = document.createRange();
  endRange.setStart(endNode, endOffset);
  endRange.setEnd(endNode, endOffset);

  let remaining = charsBack;
  let startNode: Node = endNode;
  let startOffset = endOffset;

  for (let i = textNodes.length - 1; i >= 0; i--) {
    const tn = textNodes[i];
    if (tn !== endNode && endRange.comparePoint(tn, 0) > 0) continue;
    let available = tn.data.length;
    if (tn === endNode) {
      available = endOffset;
    } else if (endRange.comparePoint(tn, tn.data.length) > 0) {
      continue;
    }
    if (available >= remaining) {
      startNode = tn;
      startOffset = available - remaining;
      remaining = 0;
      break;
    }
    remaining -= available;
  }

  if (remaining > 0) return null;
  const r = document.createRange();
  r.setStart(startNode, startOffset);
  r.setEnd(endNode, endOffset);
  return { range: r, nextChar };
}

function readContentEditableToken(root: HTMLElement): { token: ActiveAtMentionToken; tokenRect: DOMRect | null } | null {
  const sel = window.getSelection?.();
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed || !sel.focusNode) return null;
  if (!root.contains(sel.focusNode)) return null;

  const scopeNode = resolveCurrentBlock(root, sel.focusNode);

  try {
    const range = document.createRange();
    range.selectNodeContents(scopeNode);
    range.setEnd(sel.focusNode, sel.focusOffset);
    const beforeText = range.toString();
    const token = findActiveAtMentionToken(beforeText, beforeText.length);
    if (!token) return null;

    let tokenRect: DOMRect | null = null;
    try {
      // Measure the non-collapsed `@query` range first so Firefox never returns {0,0,0,0} on a collapsed caret.
      const replaceFound = findContentEditableReplaceRange(root, token.end - token.start);
      const rect = replaceFound?.range.getBoundingClientRect() ?? sel.getRangeAt(0).getBoundingClientRect();
      if (rect && (rect.height > 0 || rect.width > 0)) {
        tokenRect = rect;
      }
    } catch {
      /* ignore */
    }
    return { token, tokenRect };
  } catch {
    return null;
  }
}

export function applyContentEditableCompletion(root: HTMLElement, token: ActiveAtMentionToken, label: string): void {
  const charsBack = token.end - token.start;
  const found = findContentEditableReplaceRange(root, charsBack);
  if (!found) return;
  const { range, nextChar } = found;
  const needsSpace = !nextChar || !/^\s/.test(nextChar);
  const inserted = `@${label.trim()}${needsSpace ? " " : ""}`;

  root.focus();
  const sel = window.getSelection?.();
  if (sel) {
    sel.removeAllRanges();
    sel.addRange(range);
  }

  const isLexical = root.hasAttribute?.("data-lexical-editor") ?? false;
  const beforeFull = root.textContent ?? "";
  let applied = false;

  if (isLexical) {
    try {
      const beforeEvt = new InputEvent("beforeinput", {
        bubbles: true,
        cancelable: true,
        inputType: "insertReplacementText",
        data: inserted,
      });
      root.dispatchEvent(beforeEvt);
      applied = beforeEvt.defaultPrevented || (root.textContent ?? "") !== beforeFull;
    } catch {
      applied = false;
    }

    if (!applied) {
      try {
        const insertEvt = new InputEvent("beforeinput", {
          bubbles: true,
          cancelable: true,
          inputType: "insertText",
          data: inserted,
        });
        root.dispatchEvent(insertEvt);
        applied = insertEvt.defaultPrevented || (root.textContent ?? "") !== beforeFull;
      } catch {
        applied = false;
      }
    }

    if (!applied && typeof ClipboardEvent === "function") {
      try {
        const dt = typeof DataTransfer === "function" ? new DataTransfer() : null;
        dt?.setData("text/plain", inserted);
        const pasteEvt = new ClipboardEvent("paste", {
          bubbles: true,
          cancelable: true,
          ...(dt ? { clipboardData: dt } : {}),
        });
        root.dispatchEvent(pasteEvt);
        applied = pasteEvt.defaultPrevented || (root.textContent ?? "") !== beforeFull;
      } catch {
        applied = false;
      }
    }

    if (!applied) {
      try {
        const ok = document.execCommand?.("insertText", false, inserted) ?? false;
        applied = ok || (root.textContent ?? "") !== beforeFull;
      } catch {
        applied = false;
      }
    }
    // Never fall back to raw range.insertNode() on a Lexical editor so _keyToDOMMap stays intact.
    if (applied) {
      root.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return;
  }

  try {
    const ok = document.execCommand?.("insertText", false, inserted) ?? false;
    applied = ok && (root.textContent ?? "") !== beforeFull;
  } catch {
    applied = false;
  }

  if (!applied) {
    range.deleteContents();
    const tn = document.createTextNode(inserted);
    range.insertNode(tn);
    const after = document.createRange();
    after.setStartAfter(tn);
    after.collapse(true);
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(after);
    }
    try {
      root.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          cancelable: false,
          inputType: "insertText",
          data: inserted,
        }),
      );
    } catch {
      root.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  root.dispatchEvent(new Event("change", { bubbles: true }));
}

export function extractNativeIconUrl(row: HTMLElement): string | undefined {
  const slot = findItemIconSlot(row);
  const scope = slot ?? row;
  const imgs =
    scope.tagName?.toLowerCase() === "img"
      ? [scope as HTMLImageElement]
      : Array.from(scope.querySelectorAll("img"));
  for (const img of imgs) {
    if (img.closest(".ggpp-bm-icon")) continue;
    const src = (img.getAttribute("src") || img.src || "").trim();
    if (!src) continue;
    if (src.startsWith("data:image/") || isCspAllowedGeminiImageUrl(src)) {
      return src;
    }
  }
  return undefined;
}

function harvestNativeMentionPopups(): MentionCatalogEntry[] {
  const popups = Array.from(document.querySelectorAll<HTMLElement>(MENTION_POPUP_SEL)).filter((el) =>
    isMentionPopup(el, false),
  );
  if (!popups.length) return [];

  const harvested: MentionCatalogEntry[] = [];
  for (const popup of popups) {
    const sections = collectPopupSections(popup);
    for (const sec of sections) {
      const sectionLabel = sec.sectionLabel || (sec.headerEl?.textContent ?? "").trim() || "Connectors";
      if (isUnconnectedSectionHeader(sectionLabel)) continue;
      const sectionKey = sec.sectionKey || normalizeMentionKey(sectionLabel) || "connectors";
      for (const item of sec.items) {
        if (item.fixedFooter || isFixedFooterLabel(item.label)) continue;
        if (
          item.el?.classList?.contains?.("ggpp-bm-unconnected") ||
          item.el?.dataset?.ggppBmUnconnected === "1" ||
          isUnconnectedMentionRow(item.el)
        ) {
          continue;
        }
        const iconUrl = extractNativeIconUrl(item.el);
        harvested.push({
          key: item.key,
          label: item.label,
          sectionKey,
          sectionLabel,
          ...(iconUrl ? { iconUrl } : {}),
        });
      }
    }
  }
  return harvested;
}

export function extractRenderedMentionChipLabel(
  el: Pick<Element, "getAttribute" | "textContent"> & { querySelector?: (sel: string) => { textContent?: string | null } | null },
): string {
  const clean = (value: string | null | undefined) =>
    (value ?? "").replace(/[\u200b-\u200d\ufeff]/g, "").replace(/^@+/, "").replace(/\s+/g, " ").trim();
  return (
    clean(el.querySelector?.(".query-mention-chip-title")?.textContent) ||
    clean(el.textContent) ||
    clean(el.getAttribute("data-mention-name")) ||
    clean(el.getAttribute("data-mention-tool-name"))
  );
}

function harvestRenderedChatMentions(): MentionCatalogEntry[] {
  const titles = Array.from(
    document.querySelectorAll<HTMLElement>(
      '[data-at-mention-chip="true"] .query-mention-chip-title, .query-mention-chip .query-mention-chip-title, .inline-chip .inline-chip-label, [data-at-mention-chip], [data-mention-tool-name], .inline-chip, [data-chip-raw-text]',
    ),
  );
  const entries: MentionCatalogEntry[] = [];
  const seen = new Set<string>();
  for (const el of titles) {
    if (el.closest?.("[data-ggpp-silent-mask]")) continue;
    const label = extractRenderedMentionChipLabel(el);
    if (!label) continue;
    const key = normalizeMentionKey(label);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    entries.push({
      key,
      label,
      sectionKey: "connectors",
      sectionLabel: "Connectors",
    });
  }
  return entries;
}

export default definePlugin({
  id: "editMentions",
  name: "EditMentions",
  description: "Enable the @ mention popup when editing a sent message.",
  tags: ["Composer"],
  icon: AT_ICON,
  enabledByDefault: true,
  updated: "2026-12-14",
  dependencies: ["gemini", "ui"],
  liveSettings: true,
  settings: {},
  async start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const ui = ctx.use<UiApi>("ui");
    ctx.css(CSS);

    const t = (zh: string, en: string) => (isZhLocale() ? zh : en);

    let catalog: MentionCatalogEntry[] = normalizeCatalogData(await ctx.data.get("catalog", []));
    let hasPopupSync = catalog.length > 0;

    const persistCatalog = (incoming: readonly MentionCatalogEntry[], fromNativePopup = false) => {
      if (fromNativePopup && incoming.length > 0) hasPopupSync = true;
      if (!incoming.length) return false;
      const merged = mergeMentionCatalog(catalog, incoming);
      const changed =
        merged.length !== catalog.length ||
        merged.some(
          (e, i) =>
            e.key !== catalog[i]?.key ||
            e.label !== catalog[i]?.label ||
            e.sectionKey !== catalog[i]?.sectionKey ||
            e.iconUrl !== catalog[i]?.iconUrl,
        );
      if (!changed) return false;
      catalog = merged;
      void ctx.data.set("catalog", catalog);
      return true;
    };

    const seedFromAmbientSources = () => {
      const relaySnap = extractEnabledConnectorsFromRelayStore(document);
      if (relaySnap.connectors.length > 0) {
        persistCatalog(
          relaySnap.connectors.map((label) => {
            const ic = relaySnap.icons[label.toLowerCase()];
            const iconUrl = ic?.light && isCspAllowedGeminiImageUrl(ic.light) ? ic.light : undefined;
            return {
              key: normalizeMentionKey(label),
              label: label.trim(),
              sectionKey: "connectors",
              sectionLabel: "Connectors",
              ...(iconUrl ? { iconUrl } : {}),
            };
          }),
        );
      }
      const discovered = ctx.tryUse<{ getDiscovered?: () => string[] }>("autoConnectConnector")?.getDiscovered?.() ?? [];
      if (discovered.length > 0) {
        persistCatalog(
          discovered
            .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
            .map((label) => ({
              key: normalizeMentionKey(label),
              label: label.trim(),
              sectionKey: "connectors",
              sectionLabel: "Connectors",
            })),
        );
      }
      const chatChips = harvestRenderedChatMentions();
      if (chatChips.length > 0) {
        persistCatalog(chatChips);
      }
    };
    seedFromAmbientSources();

    let bmStateOverride: MentionState | null = null;
    let activeInput: EditMessageInput | null = null;
    let activeToken: ActiveAtMentionToken | null = null;
    let activeTokenRect: DOMRect | null = null;
    let lastTokenSig = "";
    let flatEntries: MentionCatalogEntry[] = [];
    let rowButtons: HTMLButtonElement[] = [];
    let activeIndex = 0;
    let dismissedToken: { target: EditMessageInput; start: number; minEnd?: number } | null = null;
    let probing = false;
    let autoProbedOnce = false;
    let harvestScheduled = false;
    let microUpdatePending = false;
    let pendingMicroInput: EditMessageInput | null = null;
    let seededForCurrentOpen = false;

    const popup = h("div", {
      class: "ggpp-em-popup",
      role: "listbox",
      hidden: true,
    });
    const listEl = h("div", { class: "ggpp-em-list" });
    const footerHint = h("span", {}, "↑↓ · Enter · Esc");
    const syncTip = t("从主输入框的 @ 菜单同步选项", "Sync options from main composer's @ menu");
    const syncFooterBtn = h(
      "button",
      {
        type: "button",
        class: "ggpp-em-icon-btn",
        "data-ggpp-tooltip": syncTip,
        "data-ggpp-tooltip-pos": "above",
        "aria-label": syncTip,
      },
      icon(REFRESH_ICON, 12),
      h("span", {}, t("同步", "Sync")),
    );
    const footerEl = h("div", { class: "ggpp-em-footer" }, footerHint, syncFooterBtn);
    popup.append(listEl, footerEl);

    const preventFocusLoss = (e: Event) => {
      e.preventDefault();
    };
    popup.addEventListener("mousedown", preventFocusLoss);
    popup.addEventListener("pointerdown", preventFocusLoss);

    const ensurePopupMounted = () => {
      const layer = ui.ensureLayer();
      if (popup.parentElement !== layer) {
        layer.append(popup);
      }
    };

    const getBmState = (): MentionState => {
      if (bmStateOverride) return bmStateOverride;
      const api = ctx.tryUse<{ getState?: () => MentionState }>("betterMentions");
      if (api?.getState) return api.getState();
      return emptyMentionState();
    };

    const getBmSettings = () => {
      const vals = getKernelFacade()?.values("betterMentions") ?? {};
      return {
        hideStylesSection: Boolean(vals.hideStylesSection),
        autoFillMissingIcons: vals.autoFillMissingIcons !== false,
        pinMode: (vals.pinMode === "top" ? "top" : "section") as "section" | "top",
      };
    };

    const harvestNow = () => {
      harvestScheduled = false;
      const entries = harvestNativeMentionPopups();
      if (entries.length > 0 && persistCatalog(entries, true)) {
        if (!popup.hidden && activeInput) {
          updateForInput(activeInput, true);
        }
      }
    };

    const scheduleHarvest = () => {
      if (harvestScheduled) return;
      harvestScheduled = true;
      requestAnimationFrame(harvestNow);
    };

    const syncFromMainComposer = async (silentIfBusy = false): Promise<number> => {
      if (probing) return 0;
      seedFromAmbientSources();
      const immediate = harvestNativeMentionPopups();
      if (immediate.length > 0) {
        persistCatalog(immediate, true);
        if (activeInput && !popup.hidden) updateForInput(activeInput, true);
        return immediate.length;
      }

      const editor = gemini.editor?.();
      if (!editor || editor === activeInput || activeInput?.contains(editor)) return 0;
      const beforeText = (gemini.editorText?.() ?? editor.textContent ?? "").trim();
      const comp = gemini.composer?.() ?? editor;
      if (beforeText.length > 0 || composerHasStagedAttachments(comp) || composerHasQuoteBanner(comp)) {
        if (!silentIfBusy) {
          ui.toast({
            title: t("无法自动同步 @ 菜单", "Cannot auto-sync @ menu"),
            body: t(
              "主输入框当前有草稿，请在主输入框中手动输入一次 @ 即可自动记住所有选项。",
              "Main composer has a draft. Type @ once in the main composer to sync options.",
            ),
            duration: 3800,
          });
        }
        return 0;
      }

      const prevInput = activeInput;
      const prevStart = prevInput instanceof HTMLTextAreaElement ? prevInput.selectionStart : null;
      const prevEnd = prevInput instanceof HTMLTextAreaElement ? prevInput.selectionEnd : null;
      let prevRange: Range | null = null;
      if (prevInput && !(prevInput instanceof HTMLTextAreaElement)) {
        const sel = window.getSelection?.();
        if (sel && sel.rangeCount > 0 && prevInput.contains(sel.focusNode)) {
          prevRange = sel.getRangeAt(0).cloneRange();
        }
      }

      probing = true;
      const endSilent = gemini.beginSilentComposer?.("probe");
      try {
        const isLexicalEditor = editor.hasAttribute?.("data-lexical-editor") ?? false;
        editor.focus();
        if (isLexicalEditor && typeof gemini.setEditorText === "function") {
          gemini.setEditorText("@", false, { skipPaste: true });
        } else if (isLexicalEditor) {
          let handled = false;
          try {
            const evt = new InputEvent("beforeinput", {
              bubbles: true,
              cancelable: true,
              inputType: "insertText",
              data: "@",
            });
            editor.dispatchEvent(evt);
            handled = evt.defaultPrevented || (editor.textContent ?? "").includes("@");
          } catch {
            handled = false;
          }
          if (!handled) {
            document.execCommand?.("insertText", false, "@");
          }
        } else {
          document.execCommand?.("insertText", false, "@");
          if (!(editor.textContent ?? "").includes("@")) {
            editor.textContent = "@";
            editor.dispatchEvent(new InputEvent("input", { bubbles: true, data: "@", inputType: "insertText" }));
          }
        }
        await new Promise<void>((r) => ctx.setTimeout(r, 380));
        const after = harvestNativeMentionPopups();
        if (after.length > 0) persistCatalog(after, true);
        editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
        if (isLexicalEditor && typeof gemini.setEditorText === "function") {
          gemini.setEditorText("");
        } else if (isLexicalEditor) {
          const selectEditorAll = () => {
            document.execCommand?.("selectAll", false);
            const sel = window.getSelection?.();
            if (sel && document.createRange) {
              const r = document.createRange();
              r.selectNodeContents(editor);
              sel.removeAllRanges();
              sel.addRange(r);
            }
          };
          selectEditorAll();
          let delHandled = false;
          try {
            const delEvt = new InputEvent("beforeinput", {
              bubbles: true,
              cancelable: true,
              inputType: "deleteContentBackward",
            });
            editor.dispatchEvent(delEvt);
            delHandled = delEvt.defaultPrevented;
          } catch {
            delHandled = false;
          }
          if (!delHandled && (editor.textContent ?? "").trim() === "@") {
            selectEditorAll();
            document.execCommand?.("delete", false);
          }
        } else {
          document.execCommand?.("selectAll", false);
          document.execCommand?.("delete", false);
          if ((editor.textContent ?? "").trim() === "@") {
            editor.textContent = "";
            editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
          }
        }
        let retriedClear = false;
        for (let step = 0; step < 8; step++) {
          await new Promise<void>((r) => ctx.setTimeout(r, 40));
          const left = (gemini.editorText?.() ?? editor.textContent ?? "").replace(/[\u200b-\u200d\ufeff]/g, "").trim();
          if (!left) break;
          if (!retriedClear && step >= 2 && typeof gemini.setEditorText === "function") {
            retriedClear = true;
            gemini.setEditorText("");
          }
        }
        return after.length;
      } catch {
        return 0;
      } finally {
        probing = false;
        if (prevInput && prevInput.isConnected) {
          try {
            prevInput.focus();
            if (prevInput instanceof HTMLTextAreaElement && prevStart !== null && prevEnd !== null) {
              prevInput.setSelectionRange(prevStart, prevEnd);
            } else if (prevRange) {
              const sel = window.getSelection?.();
              sel?.removeAllRanges();
              sel?.addRange(prevRange);
            }
          } catch {
            /* ignore */
          }
          updateForInput(prevInput, true);
        } else {
          gemini.editor()?.blur?.();
        }
        endSilent?.();
      }
    };

    syncFooterBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      void syncFromMainComposer(false);
    });

    const closePopup = () => {
      popup.hidden = true;
      activeToken = null;
      activeTokenRect = null;
      lastTokenSig = "";
      flatEntries = [];
      rowButtons = [];
      activeIndex = 0;
      seededForCurrentOpen = false;
    };
    window.addEventListener("ggpp:modal-open", closePopup, { signal: ctx.signal });

    const hasVisibleNativeMentionPanel = (): boolean => {
      const panels = Array.from(
        document.querySelectorAll<HTMLElement>(
          "#at-mentions-v2-panel, .at-mentions-v2-panel, .at-mentions-menu-redesign-panel",
        ),
      );
      for (const panel of panels) {
        if (!panel || !panel.isConnected || panel.hidden) continue;
        if (panel.closest?.("[aria-hidden='true'], [hidden], [data-closed], [data-ending-style], [data-state='closed']")) {
          continue;
        }
        if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
          try {
            const cs = window.getComputedStyle(panel);
            if (cs && (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0")) {
              continue;
            }
          } catch {
            /* ignore in test stubs */
          }
        }
        const rect = panel.getBoundingClientRect?.();
        if (rect && rect.width === 0 && rect.height === 0) continue;
        return true;
      }
      return false;
    };

    const positionPopup = (input: EditMessageInput) => {
      const boxRect = input.getBoundingClientRect();
      if (boxRect.width === 0 && boxRect.height === 0) {
        closePopup();
        return;
      }
      const anchor = activeTokenRect && (activeTokenRect.height > 0 || activeTokenRect.width > 0) ? activeTokenRect : boxRect;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = vw < 360 ? 6 : 12;
      const popupWidth = popup.offsetWidth || Math.max(120, Math.min(340, vw - margin * 2));
      const measuredHeight = popup.offsetHeight || 260;
      const spaceBelow = vh - anchor.bottom - 12;
      const spaceAbove = anchor.top - 12;

      let top: number;
      if (spaceBelow >= Math.min(measuredHeight, 200) || spaceBelow >= spaceAbove) {
        top = Math.min(vh - measuredHeight - 8, anchor.bottom + 6);
      } else {
        top = Math.max(8, anchor.top - measuredHeight - 6);
      }
      const preferredLeft = anchor === boxRect ? boxRect.left : Math.max(boxRect.left, Math.min(anchor.left, boxRect.right - 80));
      const left = Math.max(margin, Math.min(preferredLeft, vw - popupWidth - margin));

      popup.style.left = `${Math.round(left)}px`;
      popup.style.top = `${Math.round(Math.max(8, top))}px`;
    };

    const setActiveRow = (idx: number) => {
      if (!rowButtons.length) return;
      const next = ((idx % rowButtons.length) + rowButtons.length) % rowButtons.length;
      activeIndex = next;
      rowButtons.forEach((btn, i) => {
        const isAct = i === activeIndex;
        btn.classList.toggle("ggpp-em-active", isAct);
        btn.setAttribute("aria-selected", isAct ? "true" : "false");
      });
      rowButtons[activeIndex]?.scrollIntoView?.({ block: "nearest" });
    };

    const commitEntry = (entry: MentionCatalogEntry) => {
      const input = activeInput;
      const token = activeToken;
      if (!input || !token) return;
      const cleanLabel = entry.label.trim();
      dismissedToken = {
        target: input,
        start: token.start,
        minEnd: token.start + 1 + cleanLabel.length + 1,
      };
      closePopup();
      if (input.tagName === "TEXTAREA") {
        const ta = input as HTMLTextAreaElement;
        const { nextText, nextCaret } = applyMentionCompletion(ta.value, token, cleanLabel);
        setNativeTextareaValue(ta, nextText, nextCaret, `@${cleanLabel} `);
      } else {
        applyContentEditableCompletion(input, token, cleanLabel);
      }
    };

    const renderPopup = (input: EditMessageInput, token: ActiveAtMentionToken) => {
      ensurePopupMounted();
      if (popup.hidden && !seededForCurrentOpen) {
        seededForCurrentOpen = true;
        seedFromAmbientSources();
      }
      const bmState = getBmState();
      const bmSettings = getBmSettings();
      const isDark = ui.theme() === "dark";
      const groups = filterAndGroupEditMentions(catalog, token.query, bmState, {
        hideStylesSection: bmSettings.hideStylesSection,
        pinMode: bmSettings.pinMode,
        pinnedSectionLabel: t("已置顶", "Pinned"),
      });

      flatEntries = [];
      rowButtons = [];
      listEl.replaceChildren();

      if (catalog.length === 0) {
        const syncBtn = h(
          "button",
          { type: "button", class: "ggpp-em-sync-btn" },
          icon(REFRESH_ICON, 13),
          h("span", {}, probing ? t("同步中…", "Syncing…") : t("从 @ 菜单同步", "Sync from @ menu")),
        );
        syncBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          void syncFromMainComposer(false);
        });
        listEl.append(
          h(
            "div",
            { class: "ggpp-em-empty" },
            h(
              "div",
              {},
              probing
                ? t("正在从主输入框同步 @ 选项…", "Syncing @ options from main composer…")
                : t("尚未同步 @ 选项，点击同步或在主输入框输入一次 @。", "No @ options cached yet. Sync now or type @ once in the main composer."),
            ),
            syncBtn,
          ),
        );
        popup.hidden = false;
        positionPopup(input);
        if (!autoProbedOnce && !probing) {
          autoProbedOnce = true;
          void syncFromMainComposer(true);
        }
        return;
      }

      if (!hasPopupSync && !autoProbedOnce && !probing) {
        autoProbedOnce = true;
        void syncFromMainComposer(true);
      }

      if (groups.length === 0) {
        if (/\s/.test(token.query)) {
          closePopup();
          return;
        }
        listEl.append(
          h(
            "div",
            { class: "ggpp-em-empty" },
            h("div", {}, t(`未找到匹配 “@${token.query}” 的选项`, `No matches for "@${token.query}"`)),
          ),
        );
        popup.hidden = false;
        positionPopup(input);
        return;
      }

      const pinnedSet = new Set(bmState.pinned);

      for (const group of groups) {
        listEl.append(h("div", { class: "ggpp-em-sec-hdr" }, group.sectionLabel));
        for (const entry of group.items) {
          const rowIndex = flatEntries.length;
          flatEntries.push(entry);
          const customSpec = bmState.icons[entry.key] ?? null;
          const iconEl = buildEditMentionIcon(entry, customSpec, bmSettings.autoFillMissingIcons, isDark);
          const btn = h(
            "button",
            {
              type: "button",
              class: "ggpp-em-row",
              role: "option",
              "aria-selected": "false",
            },
            ...(iconEl ? [iconEl] : []),
            h("span", { class: "ggpp-em-label" }, entry.label),
            ...(pinnedSet.has(entry.key) ? [h("span", { class: "ggpp-em-pin", "aria-hidden": "true" }, icon(PIN_ICON, 12))] : []),
          );
          btn.addEventListener("mouseenter", () => setActiveRow(rowIndex));
          btn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            commitEntry(entry);
          });
          rowButtons.push(btn);
          listEl.append(btn);
        }
      }

      activeIndex = Math.min(activeIndex, Math.max(0, rowButtons.length - 1));
      popup.hidden = false;
      setActiveRow(activeIndex);
      positionPopup(input);
    };

    const updateForInput = (input: EditMessageInput, forceRender = false) => {
      if (!input.isConnected) {
        closePopup();
        return;
      }
      if (hasVisibleNativeMentionPanel()) {
        closePopup();
        return;
      }
      let token: ActiveAtMentionToken | null = null;
      let tokenRect: DOMRect | null = null;

      if (input.tagName === "TEXTAREA") {
        const ta = input as HTMLTextAreaElement;
        const start = ta.selectionStart;
        const end = ta.selectionEnd;
        if (start === null || end === null || start !== end) {
          closePopup();
          return;
        }
        token = findActiveAtMentionToken(ta.value, start);
      } else {
        const res = readContentEditableToken(input);
        if (res) {
          token = res.token;
          tokenRect = res.tokenRect;
        }
      }

      if (!token) {
        dismissedToken = null;
        closePopup();
        return;
      }
      if (dismissedToken && dismissedToken.target === input && dismissedToken.start === token.start) {
        if (dismissedToken.minEnd !== undefined && token.end < dismissedToken.minEnd) {
          dismissedToken = null;
        } else {
          closePopup();
          return;
        }
      }

      const nextSig = `${token.start}:${token.query}`;
      const sameToken = !popup.hidden && activeInput === input && lastTokenSig === nextSig;
      if (sameToken && !forceRender) {
        activeToken = token;
        if (tokenRect) activeTokenRect = tokenRect;
        positionPopup(input);
        return;
      }

      const resetSelection = activeInput !== input || lastTokenSig !== nextSig;
      activeInput = input;
      activeToken = token;
      activeTokenRect = tokenRect;
      lastTokenSig = nextSig;
      if (resetSelection) activeIndex = 0;
      renderPopup(input, token);
    };

    const scheduleMicroUpdate = (input: EditMessageInput) => {
      pendingMicroInput = input;
      if (microUpdatePending) return;
      microUpdatePending = true;
      queueMicrotask(() => {
        microUpdatePending = false;
        const target = pendingMicroInput;
        pendingMicroInput = null;
        if (!probing && target && target.isConnected) {
          updateForInput(target);
        }
      });
    };

    const onInputOrCaret = (e: Event) => {
      if (probing) return;
      const input = resolveEditMessageInput(composedEventElement(e));
      if (!input) return;
      scheduleMicroUpdate(input);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (probing || e.isComposing) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === "Tab" || e.key === "Escape") {
        return;
      }
      const input = resolveEditMessageInput(composedEventElement(e));
      if (!input) return;
      scheduleMicroUpdate(input);
    };

    const onSelectionChange = () => {
      if (probing) return;
      const selNode = window.getSelection?.()?.focusNode ?? null;
      const selEl = selNode ? (selNode.nodeType === 1 ? (selNode as Element) : selNode.parentElement) : null;
      const input = resolveEditMessageInput(selEl) ?? resolveEditMessageInput(document.activeElement);
      if (!input) {
        if (!popup.hidden && activeInput && activeInput !== document.activeElement && !popup.contains(document.activeElement)) {
          closePopup();
        }
        return;
      }
      scheduleMicroUpdate(input);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (popup.hidden || !activeInput || !activeToken || e.isComposing) return;
      const targetEl = composedEventElement(e);
      if (!targetEl || (targetEl !== activeInput && !activeInput.contains(targetEl))) return;

      if (e.key === "ArrowDown") {
        if (rowButtons.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          setActiveRow(activeIndex + 1);
        }
        return;
      }
      if (e.key === "ArrowUp") {
        if (rowButtons.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          setActiveRow(activeIndex - 1);
        }
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        if (flatEntries.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          commitEntry(flatEntries[activeIndex] ?? flatEntries[0]);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        dismissedToken = { target: activeInput, start: activeToken.start };
        closePopup();
      }
    };

    const onFocusOut = (e: FocusEvent) => {
      if (probing) return;
      const targetEl = composedEventElement(e);
      if (!activeInput || !targetEl || (targetEl !== activeInput && !activeInput.contains(targetEl))) return;
      const nextTarget = eventElement(e.relatedTarget);
      if (nextTarget && (popup.contains(nextTarget) || activeInput.contains(nextTarget))) return;
      closePopup();
    };

    const onDocumentPointerDown = (e: Event) => {
      if (popup.hidden) return;
      const target = composedEventElement(e);
      if (!target) return;
      if (popup.contains(target) || target === activeInput || activeInput?.contains(target)) return;
      closePopup();
    };

    const onViewportMove = () => {
      if (popup.hidden || !activeInput) return;
      if (!activeInput.isConnected) {
        closePopup();
        return;
      }
      positionPopup(activeInput);
    };

    window.addEventListener("input", onInputOrCaret, true);
    window.addEventListener("compositionend", onInputOrCaret, true);
    window.addEventListener("click", onInputOrCaret, true);
    window.addEventListener("focusin", onInputOrCaret, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("focusout", onFocusOut, true);
    window.addEventListener("pointerdown", onDocumentPointerDown, true);
    document.addEventListener("selectionchange", onSelectionChange);
    window.addEventListener("resize", onViewportMove);
    window.addEventListener("scroll", onViewportMove, true);

    const MENTION_OVERLAY_HINT_SEL =
      "#at-mentions-v2-panel, .at-mentions-v2-panel, .at-mentions-menu-redesign-panel, [id^='at-mentions-'], .cdk-overlay-container, .cdk-overlay-pane, [data-base-ui-portal], [data-floating-ui-portal], at-mentions-menu, at-mention-menu, mention-menu, [role='listbox'], [role='menu']";
    const MENTION_OVERLAY_DESC_SEL =
      "#at-mentions-v2-panel, .at-mentions-v2-panel, .at-mentions-menu-redesign-panel, [id^='at-mentions-'], at-mentions-menu, at-mention-menu, mention-menu, [role='listbox'], [role='menu']";

    const isMentionOverlayMutation = (r: MutationRecord): boolean => {
      const target = r.target as Element | null;
      if (target?.closest?.("#ggpp-layer")) return false;
      if (target?.closest?.(MENTION_OVERLAY_HINT_SEL)) return true;
      const added = r.addedNodes;
      for (let i = 0; i < added.length; i++) {
        const n = added[i];
        if (n.nodeType !== 1) continue;
        const el = n as Element;
        if (el.id === "ggpp-layer" || el.closest?.("#ggpp-layer")) continue;
        if (el.matches?.(MENTION_OVERLAY_HINT_SEL) || el.querySelector?.(MENTION_OVERLAY_DESC_SEL)) {
          return true;
        }
      }
      return false;
    };

    const mo = new MutationObserver((records) => {
      let lastTarget: Node | null = null;
      let lastSkip = false;
      for (let i = 0; i < records.length; i++) {
        const r = records[i];
        if (r.addedNodes.length === 0) continue;
        if (r.target !== lastTarget) {
          lastTarget = r.target;
          lastSkip = isStreamingOrEditorNode(r.target);
        }
        if (lastSkip) continue;
        if (isMentionOverlayMutation(r)) {
          scheduleHarvest();
          break;
        }
      }
    });
    if (document.body) {
      mo.observe(document.body, { childList: true, subtree: true });
    }
    scheduleHarvest();

    ctx.on("data:changed", (payload: { key?: string; value?: unknown }) => {
      if (!payload?.key) return;
      if (payload.key === "betterMentions:state") {
        bmStateOverride = normalizeMentionState(payload.value);
        if (!popup.hidden && activeInput) updateForInput(activeInput, true);
      } else if (payload.key === "autoConnectConnector:discovered" && Array.isArray(payload.value)) {
        const incoming: MentionCatalogEntry[] = payload.value
          .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
          .map((label) => ({
            key: normalizeMentionKey(label),
            label: label.trim(),
            sectionKey: "connectors",
            sectionLabel: "Connectors",
          }));
        if (persistCatalog(incoming) && !popup.hidden && activeInput) {
          updateForInput(activeInput, true);
        }
      }
    });

    ctx.on("settings:betterMentions", () => {
      if (!popup.hidden && activeInput) updateForInput(activeInput, true);
    });

    ctx.cleanup(() => {
      mo.disconnect();
      window.removeEventListener("input", onInputOrCaret, true);
      window.removeEventListener("compositionend", onInputOrCaret, true);
      window.removeEventListener("click", onInputOrCaret, true);
      window.removeEventListener("focusin", onInputOrCaret, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("focusout", onFocusOut, true);
      window.removeEventListener("pointerdown", onDocumentPointerDown, true);
      document.removeEventListener("selectionchange", onSelectionChange);
      window.removeEventListener("resize", onViewportMove);
      window.removeEventListener("scroll", onViewportMove, true);
      popup.remove();
    });
  },
});
