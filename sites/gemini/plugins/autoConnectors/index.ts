import { definePlugin } from "../../shims/types";
import { eventElement, h, icon, isVisible, sleep } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import {
  extractConnectorChipLabel,
  extractConnectorsFromDom,
  extractEnabledConnectorsFromRelayStore,
  extractInstalledConnectorsFromMentionPopups,
  hasRelevantConnectorMutation,
  isOverlayElementVisible,
  mergeDiscoveredConnectors,
} from "../autoConnectConnector";
import type { BetterMentionsApi } from "../betterMentions";
import { extractItemLabel, isMentionPopup, MENTION_ITEM_SEL, MENTION_POPUP_SEL } from "../betterMentions/dom";
import { emptyMentionState, normalizeMentionState, type MentionState } from "../betterMentions/store";
import type { ConnectorIconsApi } from "../connectorIcons";
import {
  BUILTIN_CONNECTOR_NAMES,
  isRecommendedGoogleConnector,
  resolveConnectorIcon,
  type ConnectorIconLookupContext,
} from "../connectorIcons/registry";
import { renderResolvedConnectorIcon } from "../connectorIcons/render";
import type { ChatBarApi } from "../chatBar";
import {
  areComposerQuotesSubsetOf,
  clearComposerNativeQuote,
  findComposerNativeQuoteEl,
  readComposerNativeQuotePayloads,
} from "../betterQueue/quoteHelper";
import type { CustomInstructionsApi } from "../customInstructions";
import {
  clearComposerStagedAttachments,
  collapseIslandComposerPill,
  composerHasPendingAttachmentUpload,
  composerHasStagedAttachments,
  isActionableSendButton,
  isMainComposerSendButton,
  purgePersistedGeminiChatDraft,
  syncEmptyComposerPostSend,
  type GeminiApi,
} from "../gemini";
import { normalizeConversationId, readRelayConversationTurnsWindow } from "../gemini/generationState";
import { isQuickReplyInteractiveTarget, resolveQuickReplyClick } from "../gemini/quickReplyPrompt";
import { beginPreSendRewriteGuard } from "../gemini/reloadTurnHealer";
import { readSidebarConversations } from "../gemini/sidebarSync";
import type { UiApi } from "../ui";
import { computeNativeTooltipPosition } from "../ui/nativeTooltip";

export interface AutoConnectorsApi {
  getForConversation(conversationKey?: string): string[];
  apply(rawText: string, conversationKey?: string, existingChips?: readonly string[]): string;
}

/** ChatBar order placed strictly to the left of `usageDisplay` (order: 1). */
export const AUTO_CONNECTORS_CHATBAR_ORDER = 0;

const EDITOR_CHIP_SEL =
  "[data-at-mention-chip], [data-mention-tool-name], .query-mention-chip, [data-mention-name], .mention-chip, .ql-mention, span.mention[data-denotation-char='@'], .extension-mention, .inline-chip, [data-chip-raw-text], [data-doc-chip-title]";

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function currentLangTag(): string {
  return (
    (typeof document !== "undefined" ? document.documentElement?.getAttribute("lang") || document.documentElement?.lang : "") ||
    (typeof navigator !== "undefined" ? navigator.language : "") ||
    ""
  ).trim();
}

function isZhLocale(): boolean {
  return /^zh/i.test(currentLangTag());
}

function isZhTwLocale(): boolean {
  return /^(?:zh-(?:tw|hk|mo|hant))/i.test(currentLangTag());
}

/** Normalize a list of connector names: strip leading `@`, collapse whitespace, deduplicate case-insensitively. */
export function normalizeConnectorList(raw: readonly string[] | null | undefined): string[] {
  if (!Array.isArray(raw)) return [];
  return mergeDiscoveredConnectors([], raw);
}

/**
 * Reorder `items` by moving `fromName` before or after `toName` (case-insensitive match).
 */
export function reorderConnectorItems(
  items: readonly string[],
  fromName: string,
  toName: string,
  placeAfter: boolean,
): string[] {
  const clean = normalizeConnectorList(items);
  const fromLower = fromName.trim().toLowerCase();
  const toLower = toName.trim().toLowerCase();
  if (!fromLower || !toLower || fromLower === toLower) return clean;
  const fromIdx = clean.findIndex((c) => c.toLowerCase() === fromLower);
  const toIdx = clean.findIndex((c) => c.toLowerCase() === toLower);
  if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return clean;
  const moved = clean[fromIdx];
  const without = clean.filter((_, idx) => idx !== fromIdx);
  const targetIdx = without.findIndex((c) => c.toLowerCase() === toLower);
  if (targetIdx < 0) return clean;
  const insertAt = placeAfter ? targetIdx + 1 : targetIdx;
  without.splice(insertAt, 0, moved);
  return without;
}

export interface FilterConnectorCatalogOptions {
  catalog: readonly string[];
  selected?: readonly string[];
  manualCatalog?: readonly string[];
  hiddenCatalog?: readonly string[];
  betterMentionsHidden?: readonly string[];
  hideRecommended?: boolean;
}

export interface FilteredConnectorCatalogResult {
  visibleCatalog: string[];
  hiddenRecommended: string[];
  hiddenManual: string[];
}

/**
 * Filter `catalog` for the AutoConnectors picker modal:
 * - Always keeps items currently `selected` in the active conversation.
 * - Excludes items manually dismissed via `×` (`hiddenCatalog`) and tracks them in `hiddenManual`.
 * - Excludes items hidden in `BetterMentions` (`betterMentionsHidden`).
 * - When `hideRecommended` is enabled, hides built-in 1P Google Workspace / Gemini recommended
 *   apps (e.g. `@Google Chat`, `@Google Slides`, `@Gemini Notebook`, `@Verify AI`) unless selected
 *   or explicitly added by the user (`manualCatalog`), tracking them in `hiddenRecommended`.
 */
export function filterVisibleConnectorCatalog({
  catalog,
  selected = [],
  manualCatalog = [],
  hiddenCatalog = [],
  betterMentionsHidden = [],
  hideRecommended = true,
}: FilterConnectorCatalogOptions): FilteredConnectorCatalogResult {
  const cleanCatalog = normalizeConnectorList(catalog);
  const selectedKeys = new Set(normalizeConnectorList(selected).map((c) => c.toLowerCase()));
  const manualKeys = new Set(normalizeConnectorList(manualCatalog).map((c) => c.toLowerCase()));
  const acHiddenKeys = new Set(normalizeConnectorList(hiddenCatalog).map((c) => c.toLowerCase()));
  const bmHiddenKeys = new Set(
    (betterMentionsHidden ?? [])
      .map((k) => String(k ?? "").replace(/^@+/, "").replace(/\s+/g, " ").trim().toLowerCase())
      .filter(Boolean),
  );

  const visibleCatalog: string[] = [];
  const hiddenRecommended: string[] = [];
  const hiddenManual: string[] = [];

  for (const name of cleanCatalog) {
    const key = name.toLowerCase();
    if (selectedKeys.has(key)) {
      visibleCatalog.push(name);
      continue;
    }
    if (acHiddenKeys.has(key)) {
      hiddenManual.push(name);
      continue;
    }
    if (bmHiddenKeys.has(key)) {
      continue;
    }
    if (hideRecommended && !manualKeys.has(key) && isRecommendedGoogleConnector(name)) {
      hiddenRecommended.push(name);
      continue;
    }
    visibleCatalog.push(name);
  }

  return { visibleCatalog, hiddenRecommended, hiddenManual };
}

/**
 * Build the picker row list preserving `visibleCatalog` custom drag order for all rows while
 * slotting checked items in the exact per-chat `selected` send order.
 */
export function resolveOrderedConnectorOptions(
  selected: readonly string[],
  visibleCatalog: readonly string[],
): string[] {
  const cleanSelected = normalizeConnectorList(selected);
  const base = mergeDiscoveredConnectors(visibleCatalog, cleanSelected);
  if (cleanSelected.length <= 1) return base;
  const selectedSet = new Set(cleanSelected.map((c) => c.toLowerCase()));
  const slotIndices: number[] = [];
  for (let i = 0; i < base.length; i++) {
    if (selectedSet.has(base[i].toLowerCase())) slotIndices.push(i);
  }
  if (slotIndices.length !== cleanSelected.length) return base;
  const out = [...base];
  for (let i = 0; i < slotIndices.length; i++) {
    out[slotIndices[i]] = cleanSelected[i];
  }
  return out;
}

/** Read connector chip labels already inserted inside the composer editor. */
export function readEditorChipNames(editor: Element | null | undefined): string[] {
  if (!editor || typeof editor.querySelectorAll !== "function") return [];
  const chips = Array.from(editor.querySelectorAll<HTMLElement>(EDITOR_CHIP_SEL));
  const names: string[] = [];
  for (const chip of chips) {
    const label = extractConnectorChipLabel(chip);
    if (label && label.length <= 80) names.push(label);
  }
  return normalizeConnectorList(names);
}

/** Check whether `rawText` (or `existingChips`) already includes `@connector`. */
export function hasConnectorMention(
  rawText: string,
  connector: string,
  existingChips: readonly string[] = [],
): boolean {
  const clean = connector.replace(/^@+/, "").replace(/\s+/g, " ").trim();
  if (!clean) return true;
  const key = clean.toLowerCase();
  if (existingChips.some((c) => c.replace(/^@+/, "").replace(/\s+/g, " ").trim().toLowerCase() === key)) {
    return true;
  }
  const re = new RegExp(
    `(?:^|[\\s(\\[{"'«“‘（【])@${escapeRegExp(clean)}(?=$|\\.(?![A-Za-z0-9-])|[\\s,;:!?)\\]{}<>/"'，。！？；：、】）]|[\\u3040-\\u30ff\\u3400-\\u9fff\\uac00-\\ud7af])`,
    "i",
  );
  return re.test(rawText);
}

export interface SplitLeadingConnectorMentionsResult {
  leadingMentions: string[];
  trailingSep: string;
  body: string;
}

const LEAD_HORIZ_WS_RE = /^[ \t\u00a0\u200b-\u200d\ufeff]*/;
const LEAD_INTER_SEP_RE = /^[\s\u00a0\u200b-\u200d\ufeff]*/;
const LEAD_BOUNDARY_CHAR_RE = /^[\s,;:!?)[\]{}<>/"'，。！？；：、】）\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]$/;
const DOMAIN_CONT_CHAR_RE = /^[A-Za-z0-9-]$/;

/**
 * Extract any contiguous run of leading `@Connector` mentions from the start of `rawText`
 * (even when separated by spaces or newlines) so prepended auto-connectors coalesce onto
 * the same single header row instead of stranding a 3rd `@Connector` on row 2.
 */
export function splitLeadingConnectorMentions(
  rawText: string,
  knownConnectors: readonly string[] = [],
): SplitLeadingConnectorMentionsResult {
  const empty: SplitLeadingConnectorMentionsResult = {
    leadingMentions: [],
    trailingSep: "",
    body: rawText,
  };
  if (!rawText) return empty;
  const leadWs = LEAD_HORIZ_WS_RE.exec(rawText)?.[0] ?? "";
  let cursor = leadWs.length;
  if (cursor >= rawText.length || rawText[cursor] !== "@") return empty;

  const candidates = normalizeConnectorList([...knownConnectors, ...BUILTIN_CONNECTOR_NAMES]).sort(
    (a, b) => b.length - a.length,
  );
  if (!candidates.length) return empty;

  const lowerText = rawText.toLowerCase();
  const leadingMentions: string[] = [];
  let trailingSep = "";
  let bodyStart = cursor;

  while (cursor < rawText.length && rawText[cursor] === "@") {
    const afterAt = cursor + 1;
    let matchedEnd = -1;
    for (const cand of candidates) {
      const endIdx = afterAt + cand.length;
      if (endIdx > rawText.length) continue;
      if (lowerText.slice(afterAt, endIdx) !== cand.toLowerCase()) continue;
      const nextChar = endIdx < rawText.length ? rawText[endIdx] : "";
      if (nextChar) {
        if (nextChar === ".") {
          if (endIdx + 1 < rawText.length && DOMAIN_CONT_CHAR_RE.test(rawText[endIdx + 1])) {
            continue;
          }
        } else if (!LEAD_BOUNDARY_CHAR_RE.test(nextChar)) {
          continue;
        }
      }
      matchedEnd = endIdx;
      break;
    }
    if (matchedEnd < 0) break;

    leadingMentions.push(rawText.slice(afterAt, matchedEnd).replace(/\s+/g, " ").trim());
    const sep = LEAD_INTER_SEP_RE.exec(rawText.slice(matchedEnd))?.[0] ?? "";
    trailingSep = sep;
    bodyStart = matchedEnd + sep.length;
    cursor = bodyStart;
  }

  if (!leadingMentions.length) return empty;
  return {
    leadingMentions: normalizeConnectorList(leadingMentions),
    trailingSep,
    body: rawText.slice(bodyStart),
  };
}

/** Prepend missing `@Connector` mentions to `rawText` while preserving the user's message and avoiding duplicates. */
export function formatMessageWithConnectors(
  rawText: string,
  connectors: readonly string[],
  existingChips: readonly string[] = [],
  extraKnownConnectors: readonly string[] = [],
): string {
  const list = normalizeConnectorList(connectors);
  if (!list.length) return rawText;
  const missing = list.filter((c) => !hasConnectorMention(rawText, c, existingChips));

  const knownPool = normalizeConnectorList([
    ...list,
    ...existingChips,
    ...extraKnownConnectors,
    ...BUILTIN_CONNECTOR_NAMES,
  ]);
  const lead = splitLeadingConnectorMentions(rawText, knownPool);
  if (lead.leadingMentions.length > 0) {
    const headerMentions = normalizeConnectorList([...missing, ...lead.leadingMentions]);
    const header = headerMentions.map((c) => `@${c}`).join(" ");
    const cleanBody = lead.body.replace(/^[ \t]+/, "");
    if (!cleanBody.trim()) return missing.length ? header : rawText;
    return `${header}\n${cleanBody}`;
  }

  if (!missing.length) return rawText;
  const prefix = missing.map((c) => `@${c}`).join(" ");
  if (!rawText.trim()) return prefix;
  return `${prefix}\n${rawText}`;
}

export function isAnyMentionPopupVisible(
  root: ParentNode = document,
  checkVisible: (el: Element) => boolean = isVisible,
): boolean {
  if (!root || typeof root.querySelectorAll !== "function") return false;
  const popups = Array.from(root.querySelectorAll<HTMLElement>(MENTION_POPUP_SEL));
  return popups.some((p) => isOverlayElementVisible(p, checkVisible) && isMentionPopup(p, false));
}

/** Find a clickable mention item matching `connectorName` inside any currently open `@` popup. */
export function findMentionItemForConnector(
  root: ParentNode,
  connectorName: string,
  checkVisible: (el: Element) => boolean = isVisible,
): HTMLElement | null {
  const target = connectorName.replace(/^@+/, "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!target || !root || typeof root.querySelectorAll !== "function") return null;
  const popups = Array.from(root.querySelectorAll<HTMLElement>(MENTION_POPUP_SEL));
  for (const popup of popups) {
    if (!isOverlayElementVisible(popup, checkVisible) || !isMentionPopup(popup, true)) continue;
    const rows = Array.from(popup.querySelectorAll<HTMLElement>(MENTION_ITEM_SEL));
    let proxyFallback: HTMLElement | null = null;
    for (const row of rows) {
      if (row.closest?.(".ggpp-bm-actions")) continue;
      if ((row as HTMLButtonElement).disabled || row.getAttribute?.("aria-disabled") === "true") continue;
      if (
        (row as HTMLElement).hidden === true ||
        row.getAttribute?.("hidden") !== null && row.getAttribute?.("hidden") !== undefined ||
        (row as HTMLElement).dataset?.ggppBmHidden === "1" ||
        row.classList?.contains?.("ggpp-bm-hidden")
      ) {
        continue;
      }
      if (row.classList?.contains("ggpp-bm-proxy-row")) {
        if (!proxyFallback) {
          const proxyLabel = (row.querySelector?.(".ggpp-bm-proxy-label")?.textContent ?? "")
            .replace(/^@+/, "")
            .replace(/\s+/g, " ")
            .trim()
            .toLowerCase();
          if (proxyLabel === target) proxyFallback = row;
        }
        continue;
      }
      const label = extractItemLabel(row).replace(/^@+/, "").replace(/\s+/g, " ").trim().toLowerCase();
      if (label === target) return row;
    }
    if (proxyFallback) return proxyFallback;
  }
  return null;
}

function normEditorText(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/^[ \t]+$/gm, "")
    .trim();
}

export interface LexicalBindOptions {
  editor: HTMLElement;
  raw: string;
  missing: readonly string[];
  existingChips: readonly string[];
  knownConnectors?: readonly string[];
  gemini: Pick<GeminiApi, "editorText" | "setEditorText">;
  root?: ParentNode;
  checkVisible?: (el: Element) => boolean;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
  shouldAbort?: () => boolean;
}

/**
 * Insert missing `@Connector` mentions into Neon Island UI's Lexical editor as real
 * mention chips via `#at-mentions-v2-panel` when available, falling back cleanly to
 * verified Lexical plain-text insertion (`paste` + `skipPaste` retry) when no popup matches.
 */
export async function bindLexicalConnectors({
  editor,
  raw,
  missing,
  existingChips,
  knownConnectors = [],
  gemini,
  root = document,
  checkVisible = isVisible,
  sleepFn = sleep,
  nowFn = Date.now,
  shouldAbort,
}: LexicalBindOptions): Promise<{ usedChips: boolean; boundCount: number }> {
  const postMacroYield = (): Promise<void> =>
    new Promise<void>((resolve) => {
      if (typeof MessageChannel === "function") {
        try {
          const ch = new MessageChannel();
          ch.port1.onmessage = () => {
            ch.port1.onmessage = null;
            resolve();
          };
          ch.port2.postMessage(0);
          return;
        } catch {
          /* fallback below */
        }
      }
      queueMicrotask(resolve);
    });

  const waitUntil = async (pred: () => boolean, timeoutMs: number, intervalMs = 30): Promise<boolean> => {
    if (pred()) return true;
    const useHiddenFastPath =
      sleepFn === sleep && typeof document !== "undefined" && document.hidden === true;
    if (useHiddenFastPath) {
      for (let m = 0; m < 3; m++) {
        if (shouldAbort?.()) return false;
        await postMacroYield();
        if (shouldAbort?.()) return false;
        if (pred()) return true;
      }
    }
    const minPolls = 4;
    let polls = 0;
    const deadline = nowFn() + timeoutMs;
    const observeTarget: Node | null = (() => {
      if (!useHiddenFastPath || typeof MutationObserver !== "function" || typeof Node === "undefined") {
        return null;
      }
      const cand = (root as Document)?.documentElement ?? (root as Document)?.body ?? root;
      return cand instanceof Node ? cand : null;
    })();
    while (nowFn() < deadline || polls < minPolls) {
      if (shouldAbort?.()) return false;
      polls++;
      if (observeTarget) {
        await new Promise<void>((resolve) => {
          let done = false;
          let timerId: ReturnType<typeof setTimeout> | undefined;
          const finish = () => {
            if (done) return;
            done = true;
            mo.disconnect();
            if (timerId !== undefined) clearTimeout(timerId);
            resolve();
          };
          const mo = new MutationObserver(() => {
            if (shouldAbort?.() || pred()) finish();
          });
          try {
            mo.observe(observeTarget, {
              childList: true,
              subtree: true,
              attributes: true,
              characterData: true,
            });
          } catch {
            /* ignore non-DOM stubs */
          }
          timerId = setTimeout(finish, intervalMs);
        });
      } else {
        await sleepFn(intervalMs);
      }
      if (shouldAbort?.()) return false;
      if (pred()) return true;
    }
    return pred();
  };

  const isEditorCleared = () =>
    !normEditorText(gemini.editorText()) &&
    readEditorChipNames(editor).length === 0 &&
    !editor.querySelector?.(EDITOR_CHIP_SEL);

  const clearEditor = async (): Promise<boolean> => {
    if (isEditorCleared()) return true;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt >= 1 && (readEditorChipNames(editor).length > 0 || editor.querySelector?.(EDITOR_CHIP_SEL))) {
        try {
          editor.focus?.();
          editor.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Backspace", code: "Backspace", keyCode: 8, which: 8, bubbles: true, cancelable: true }),
          );
        } catch {
          /* ignore in minimal test DOM */
        }
      }
      gemini.setEditorText("");
      if (await waitUntil(isEditorCleared, 350, 25)) return true;
    }
    return isEditorCleared();
  };

  const dismissPopup = () => {
    if (!isAnyMentionPopupVisible(root, checkVisible)) return;
    try {
      editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
    } catch {
      /* ignore in minimal test DOM */
    }
  };

  const knownPool = normalizeConnectorList([
    ...missing,
    ...existingChips,
    ...knownConnectors,
    ...BUILTIN_CONNECTOR_NAMES,
  ]);
  const lead = splitLeadingConnectorMentions(raw, knownPool);
  const leadLowerSet = new Set(lead.leadingMentions.map((m) => m.toLowerCase()));
  const hasExistingChips = existingChips.length > 0;
  const rebindLeadingExistingChips =
    hasExistingChips &&
    lead.leadingMentions.length > 0 &&
    existingChips.every((c) => leadLowerSet.has(c.toLowerCase()));
  const preserveExistingChips = hasExistingChips && !rebindLeadingExistingChips;
  const targetChips = rebindLeadingExistingChips
    ? normalizeConnectorList([...missing, ...lead.leadingMentions])
    : normalizeConnectorList(missing);
  const rawBodyToAppend = rebindLeadingExistingChips ? lead.body : raw;
  const bodyToAppend = rawBodyToAppend.replace(/^[ \t]+/, "");

  if (!preserveExistingChips) {
    await clearEditor();
  }

  let boundCount = 0;
  const unboundNames: string[] = [];
  const isTrueLexical = Boolean((editor as HTMLElement).hasAttribute?.("data-lexical-editor"));
  if (shouldAbort?.()) { dismissPopup(); return { usedChips: false, boundCount: 0 }; }
  for (const name of targetChips) {
    if (shouldAbort?.()) { dismissPopup(); return { usedChips: false, boundCount }; }
    const curText = gemini.editorText();
    const shouldAppend = preserveExistingChips || boundCount > 0 || normEditorText(curText).length > 0;
    const trigger = shouldAppend && curText.length > 0 && !/\s$/.test(curText) ? " @" : "@";
    const chipsBefore = readEditorChipNames(editor).length;

    gemini.setEditorText(trigger, shouldAppend, { skipPaste: true });
    await waitUntil(
      () =>
        !!findMentionItemForConnector(root, name, checkVisible) ||
        isAnyMentionPopupVisible(root, checkVisible),
      1500,
      25,
    );

    let typedFilter = false;
    let match = findMentionItemForConnector(root, name, checkVisible);
    if (!match && isAnyMentionPopupVisible(root, checkVisible)) {
      typedFilter = true;
      // Unfiltered `@` popups only mount top Google apps ("Type to search for more"), while typing
      // spaces or parentheses (e.g. "Ego (Lite) Mcp") in Lexical closes `#at-mentions-v2-panel`.
      // Type the leading punctuation-free token first ("Ego"), and append the remainder only if needed.
      const firstToken = name.split(/[\s()[\]{}/\\|,;:]+/).find(Boolean) ?? name;
      gemini.setEditorText(firstToken, true, { skipPaste: true });
      await waitUntil(
        () => !!findMentionItemForConnector(root, name, checkVisible),
        firstToken === name ? 900 : 650,
        30,
      );
      match = findMentionItemForConnector(root, name, checkVisible);
      if (!match && firstToken.length < name.length && isAnyMentionPopupVisible(root, checkVisible)) {
        const rest = name.slice(firstToken.length);
        if (rest) {
          gemini.setEditorText(rest, true, { skipPaste: true });
          await waitUntil(() => !!findMentionItemForConnector(root, name, checkVisible), 550, 30);
          match = findMentionItemForConnector(root, name, checkVisible);
        }
      }
    }

    if (shouldAbort?.()) { dismissPopup(); return { usedChips: false, boundCount }; }
    if (match) {
      match.click();
      const targetLower = name.toLowerCase();
      await waitUntil(
        () => {
          const namesNow = readEditorChipNames(editor);
          return (
            namesNow.length > chipsBefore ||
            namesNow.some((c) => c.toLowerCase() === targetLower) ||
            !isAnyMentionPopupVisible(root, checkVisible)
          );
        },
        550,
        30,
      );
      let namesAfter = readEditorChipNames(editor);
      let chipBound =
        namesAfter.length > chipsBefore || namesAfter.some((c) => c.toLowerCase() === targetLower);
      if (!chipBound && isAnyMentionPopupVisible(root, checkVisible)) {
        try {
          match.dispatchEvent?.(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
          match.dispatchEvent?.(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
          match.dispatchEvent?.(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
          match.click();
        } catch {
          /* ignore synthetic test stubs */
        }
        await waitUntil(
          () => {
            const namesNow = readEditorChipNames(editor);
            return namesNow.length > chipsBefore || namesNow.some((c) => c.toLowerCase() === targetLower);
          },
          300,
          30,
        );
        namesAfter = readEditorChipNames(editor);
        chipBound = namesAfter.length > chipsBefore || namesAfter.some((c) => c.toLowerCase() === targetLower);
      }
      const boundViaLegacyText =
        !chipBound &&
        (!isTrueLexical || !typedFilter) &&
        !isAnyMentionPopupVisible(root, checkVisible) &&
        hasConnectorMention(gemini.editorText(), name, namesAfter);
      if (chipBound || boundViaLegacyText) {
        boundCount++;
        continue;
      }
    }

    unboundNames.push(name);
    dismissPopup();
    break;
  }

  if (shouldAbort?.()) { dismissPopup(); return { usedChips: false, boundCount }; }
  if (boundCount === targetChips.length && boundCount > 0 && unboundNames.length === 0) {
    dismissPopup();
    if (!preserveExistingChips && bodyToAppend.trim()) {
      const expectedBody = normEditorText(bodyToAppend);
      const textBeforeAppend = normEditorText(gemini.editorText());
      const hasBodyAppended = () => {
        const cur = normEditorText(gemini.editorText());
        if (cur === textBeforeAppend || !cur.includes(expectedBody)) return false;
        const paraCount = editor.querySelectorAll?.("p")?.length ?? 0;
        return cur.includes(`\n${expectedBody}`) || paraCount >= 2;
      };
      if (!hasBodyAppended() && (!normEditorText(gemini.editorText()).includes(expectedBody) || rebindLeadingExistingChips)) {
        const suffix = `\n${bodyToAppend}`;
        editor.focus?.();
        gemini.setEditorText(suffix, true);
        const okAppend = await waitUntil(hasBodyAppended, 450, 30);
        if (!okAppend && !hasBodyAppended()) {
          // Guard against double-appending when the first write already inserted the body
          // (e.g. without a leading paragraph break or with normalized whitespace).
          const curBeforeRetry = normEditorText(gemini.editorText());
          const bodyLines = expectedBody.split("\n").map((l) => l.trim()).filter(Boolean);
          const alreadyHasBody =
            curBeforeRetry.includes(expectedBody) ||
            (bodyLines.length >= 2 &&
              curBeforeRetry.includes(bodyLines[0]) &&
              curBeforeRetry.endsWith(bodyLines[bodyLines.length - 1]));
          if (!alreadyHasBody) {
            editor.focus?.();
            gemini.setEditorText(suffix, true, { skipPaste: true });
            await waitUntil(hasBodyAppended, 350, 30);
          }
        }
      }
    }
    return { usedChips: true, boundCount };
  }

  // Fallback: no popup matched (e.g. custom/offline connector) -> verified plain-text Lexical write.
  // Note: `text/plain`-only `ClipboardEvent("paste")` (`files.length === 0`) preserves staged composer images/files
  // on Neon Island while reliably inserting multiline `@Connector\nbody` text even after popup focus transitions.
  dismissPopup();
  const unserializedExisting = existingChips.filter((c) => !hasConnectorMention(raw, c));
  const fallbackConnectors = normalizeConnectorList([...missing, ...unserializedExisting]);
  const expanded = formatMessageWithConnectors(raw, fallbackConnectors, [], knownPool);
  const expectedExpanded = normEditorText(expanded);
  const expectedBody = normEditorText(lead.leadingMentions.length > 0 ? lead.body : raw);
  const editorMatchesExpanded = () => {
    const cur = normEditorText(gemini.editorText());
    if (cur === expectedExpanded) return true;
    const chipsNow = readEditorChipNames(editor);
    return (
      fallbackConnectors.every((c) => hasConnectorMention(cur, c, chipsNow)) &&
      (!expectedBody || cur.includes(expectedBody))
    );
  };
  if (!(await clearEditor())) {
    await clearEditor();
  }
  if (shouldAbort?.()) return { usedChips: false, boundCount };
  editor.focus?.();
  gemini.setEditorText(expanded, false);
  const okPaste = await waitUntil(editorMatchesExpanded, 500, 30);
  if (!okPaste && !editorMatchesExpanded()) {
    if (!(await clearEditor())) {
      await clearEditor();
    }
    editor.focus?.();
    gemini.setEditorText(expanded, false, { skipPaste: true });
    const okSkip = await waitUntil(editorMatchesExpanded, 400, 30);
    if (!okSkip && !editorMatchesExpanded() && !normEditorText(gemini.editorText())) {
      editor.focus?.();
      gemini.setEditorText(expanded, false);
      await waitUntil(editorMatchesExpanded, 350, 30);
    }
  }
  return { usedChips: false, boundCount: 0 };
}

export default definePlugin({
  id: "autoConnectors",
  name: "AutoConnectors",
  description: "Automatically include selected @connectors when sending messages in the current conversation.",
  tags: ["Composer", "Chats"],
  icon: I.plug,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-12-21",
  dependencies: ["gemini", "chatBar", "ui"],
  settings: {
    hideRecommended: {
      type: "boolean",
      label: "Hide Google & built-in recommendations",
      description:
        "Hide built-in Google Workspace & Gemini recommended apps (e.g. Google Chat, Google Slides, Gemini Notebook, Verify AI) unless selected or manually added.",
      default: true,
    },
  },

  async start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const bar = ctx.use<ChatBarApi>("chatBar");
    const ui = ctx.use<UiApi>("ui");

    ctx.css(`
      .ggpp-chatbar-btn[data-ggpp-button="autoConnectors"].ggpp-active:not(:hover) {
        background: transparent !important;
      }
      .ggpp-chatbar-btn[data-ggpp-button="autoConnectors"].is-paused,
      .ggpp-chatbar-btn[data-ggpp-button="autoConnectors"][data-paused="true"] {
        opacity: 0.56;
      }
      .ggpp-chatbar-btn[data-ggpp-button="autoConnectors"].is-paused .ggpp-chatbar-label,
      .ggpp-chatbar-btn[data-ggpp-button="autoConnectors"][data-paused="true"] .ggpp-chatbar-label {
        text-decoration: none;
      }
      .ggpp-ac-plug-wrap {
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .ggpp-ac-plug-wrap.is-paused::after {
        content: "";
        position: absolute;
        width: 18px;
        height: 1.6px;
        background: currentColor;
        border-radius: 1px;
        transform: rotate(-45deg);
      }
      .ggpp-ac-paused-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 8px 10px;
        border-radius: 10px;
        font-size: 12px;
        color: var(--ggpp-fg-2);
        background: color-mix(in srgb, var(--ggpp-fg) 6%, transparent);
      }
      .ggpp-ac-list {
        display: flex;
        flex-direction: column;
        gap: 4px;
        max-height: min(320px, calc(100vh - 240px));
        min-height: 0;
        overflow-y: auto;
        overflow-x: hidden;
        overscroll-behavior: contain;
        padding-inline-end: 2px;
      }
      .ggpp-ac-list::-webkit-scrollbar-thumb {
        background-color: var(--ggpp-slim-sb-thumb, color-mix(in srgb, var(--ggpp-fg) 22%, transparent)) !important;
      }
      .ggpp-ac-list:hover::-webkit-scrollbar-thumb,
      .ggpp-ac-list:active::-webkit-scrollbar-thumb {
        background-color: var(--ggpp-slim-sb-thumb-active, color-mix(in srgb, var(--ggpp-fg) 42%, transparent)) !important;
      }
      .ggpp-ac-option-row {
        position: relative;
        display: flex;
        flex: 0 0 auto;
        min-height: 40px;
        align-items: center;
        gap: 10px;
        user-select: none;
        touch-action: pan-y;
      }
      .ggpp-ac-option-row.is-dragging {
        opacity: 0.48;
        background: var(--ggpp-hover);
      }
      .ggpp-ac-option-row.is-drop-before::before,
      .ggpp-ac-option-row.is-drop-after::after {
        content: "";
        position: absolute;
        left: 8px;
        right: 8px;
        height: 2px;
        border-radius: 2px;
        background: var(--ggpp-accent, #8ab4f8);
        pointer-events: none;
      }
      .ggpp-ac-option-row.is-drop-before::before {
        top: -2px;
      }
      .ggpp-ac-option-row.is-drop-after::after {
        bottom: -2px;
      }
      .ggpp-ac-drag-handle {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 14px;
        height: 18px;
        flex: 0 0 14px;
        margin-inline-end: -2px;
        color: var(--ggpp-fg-3);
        opacity: 0.45;
        cursor: grab;
        touch-action: none;
        transition: opacity 0.12s ease, color 0.12s ease;
      }
      .ggpp-ac-option-row:hover .ggpp-ac-drag-handle {
        opacity: 0.9;
        color: var(--ggpp-fg-2);
      }
      .ggpp-ac-option-row.is-dragging .ggpp-ac-drag-handle {
        cursor: grabbing;
      }
      .ggpp-ac-hover-preview {
        position: fixed;
        z-index: 2147483200;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        width: max-content;
        max-width: calc(100vw - 16px);
        padding: 6px 8px;
        border-radius: 12px;
        background: var(--gem-sys-color--surface-container-high, var(--ggpp-surface-2, #2b2c2f));
        color: var(--gem-sys-color--on-surface, var(--ggpp-fg, #e3e3e3));
        border: 1px solid var(--gem-sys-color--outline-variant, rgb(127 127 127 / 22%));
        box-shadow: 0 4px 14px rgb(0 0 0 / 26%);
        pointer-events: none;
        user-select: none;
        opacity: 0;
        transform: scale(0.94);
        transition: opacity 0.08s cubic-bezier(0, 0, 0.2, 1), transform 0.08s cubic-bezier(0, 0, 0.2, 1);
      }
      .ggpp-ac-hover-preview.ggpp-in {
        opacity: 1;
        transform: scale(1);
      }
      @media (prefers-reduced-motion: reduce) {
        .ggpp-ac-hover-preview {
          transition: none;
          transform: none;
        }
      }
      .ggpp-ac-hover-preview[hidden] {
        display: none !important;
      }
      .ggpp-ac-preview-icons {
        display: inline-flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 5px;
      }
      .ggpp-ac-hover-preview.is-paused .ggpp-ac-preview-icons {
        opacity: 0.5;
      }
      .ggpp-ac-preview-chip {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 24px;
        height: 24px;
        border-radius: 7px;
        background: color-mix(in srgb, currentColor 8%, transparent);
        flex: 0 0 24px;
      }
      .ggpp-ac-preview-chip img,
      .ggpp-ac-preview-chip svg {
        width: 18px;
        height: 18px;
        display: block;
        object-fit: contain;
      }
      .ggpp-ac-hover-preview[data-theme="dark"] .ggpp-ac-preview-chip img.ggpp-ci-icon-adaptive {
        filter: invert(1) hue-rotate(180deg);
      }
      .ggpp-ac-preview-paused-tag {
        font: 500 11px/16px var(--ggpp-font);
        color: var(--ggpp-fg-2);
        padding-inline: 2px;
        white-space: nowrap;
      }
      .ggpp-ac-option-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 18px;
        height: 18px;
        flex: 0 0 18px;
      }
      .ggpp-ac-option-icon img,
      .ggpp-ac-option-icon svg {
        width: 18px;
        height: 18px;
        display: block;
        object-fit: contain;
      }
      :root[data-ggpp-theme="dark"] .ggpp-ac-option-icon img.ggpp-ci-icon-adaptive,
      body.dark-theme .ggpp-ac-option-icon img.ggpp-ci-icon-adaptive,
      html.dark-theme .ggpp-ac-option-icon img.ggpp-ci-icon-adaptive,
      html[data-color-scheme="dark"] .ggpp-ac-option-icon img.ggpp-ci-icon-adaptive,
      [data-root-style="dark"] .ggpp-ac-option-icon img.ggpp-ci-icon-adaptive {
        filter: invert(1) hue-rotate(180deg);
      }
      .ggpp-ac-remove-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 24px;
        height: 24px;
        border-radius: 999px;
        color: var(--ggpp-fg-3);
        opacity: 0;
        transition: opacity 0.12s ease, background 0.12s ease, color 0.12s ease;
        flex: none;
      }
      .ggpp-ac-option-row:hover .ggpp-ac-remove-btn,
      .ggpp-ac-remove-btn:focus-visible {
        opacity: 1;
      }
      .ggpp-ac-remove-btn:hover {
        background: var(--ggpp-hover);
        color: var(--ggpp-fg);
      }
      .ggpp-ac-footer-actions {
        display: inline-flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 4px;
        margin-inline-start: auto;
      }
      .ggpp-ac-filter-chip {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        height: 26px;
        padding: 0 9px;
        border-radius: 999px;
        border: 1px solid color-mix(in srgb, var(--ggpp-fg) 14%, transparent);
        background: transparent;
        color: var(--ggpp-fg-2);
        font: 500 12px/1 var(--ggpp-font);
        cursor: pointer;
        white-space: nowrap;
        transition: background 0.12s ease, color 0.12s ease, border-color 0.12s ease;
      }
      .ggpp-ac-filter-chip:hover {
        background: var(--ggpp-hover);
        color: var(--ggpp-fg);
        border-color: color-mix(in srgb, var(--ggpp-fg) 22%, transparent);
      }
    `);

    const normAssignedKey = (k: string): string => {
      if (!k || k === "new") return "new";
      return normalizeConversationId(k) ?? k;
    };
    const normalizeAssignedRecord = (raw: unknown): Record<string, string[]> => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
      const out: Record<string, string[]> = {};
      for (const [k, list] of Object.entries(raw as Record<string, unknown>)) {
        if (!Array.isArray(list)) continue;
        const nk = normAssignedKey(k);
        const merged = normalizeConnectorList([...(out[nk] ?? []), ...(list as string[])]);
        if (merged.length) out[nk] = merged;
      }
      return out;
    };

    let assigned = normalizeAssignedRecord(await ctx.data.get<Record<string, string[]>>("assigned", {}));
    let catalog = normalizeConnectorList(await ctx.data.get<string[]>("catalog", []));
    let manualCatalog = normalizeConnectorList(await ctx.data.get<string[]>("manualCatalog", []));
    let hiddenCatalog = normalizeConnectorList(await ctx.data.get<string[]>("hiddenCatalog", []));
    let paused = !!(await ctx.data.get<boolean>("paused", false));
    let activePickerRedraw: (() => void) | null = null;
    ctx.on("settings:autoConnectors", () => {
      activePickerRedraw?.();
    });
    let fallbackMentionState: MentionState = emptyMentionState();
    try {
      const rawBm = await ctx.data.global?.get<unknown>("betterMentions:state", null);
      if (rawBm) fallbackMentionState = normalizeMentionState(rawBm);
    } catch {
      /* optional fallback */
    }
    ctx.on("data:changed", ({ key, value }: { key: string; value: unknown }) => {
      if (key === "betterMentions:state") {
        fallbackMentionState = normalizeMentionState(value);
        return;
      }
      if (key === "autoConnectors:assigned") {
        assigned = normalizeAssignedRecord(value);
      } else if (key === "autoConnectors:manualCatalog") {
        manualCatalog = Array.isArray(value) ? normalizeConnectorList(value as string[]) : [];
      } else if (key === "autoConnectors:hiddenCatalog") {
        hiddenCatalog = Array.isArray(value) ? normalizeConnectorList(value as string[]) : [];
      } else if (key === "autoConnectors:catalog") {
        catalog = Array.isArray(value) ? normalizeConnectorList(value as string[]) : [];
      } else if (key === "autoConnectors:paused") {
        paused = Boolean(value);
        syncPausedButtonState();
      } else {
        return;
      }
      ctx.tryUse<ChatBarApi>("chatBar")?.refresh();
      activePickerRedraw?.();
    });

    const relayIconCache = new Map<string, { light: string; dark?: string }>();

    const getIconLookupContext = (): ConnectorIconLookupContext => {
      const bm = ctx.tryUse<BetterMentionsApi>("betterMentions");
      const ci = ctx.tryUse<ConnectorIconsApi>("connectorIcons");
      const isDark = gemini.theme() === "dark";
      return {
        getCustomIcon: bm?.getCustomIcon ? (n) => bm.getCustomIcon(n) : undefined,
        customIcons: bm?.listCustomIcons ? bm.listCustomIcons() : fallbackMentionState.icons,
        getNativeIconUrl: (n) => {
          const direct = bm?.getNativeIconUrl?.(n) ?? ci?.getNativeIconUrl?.(n) ?? null;
          if (direct) return direct;
          const cached = relayIconCache.get(String(n ?? "").replace(/^@+/, "").trim().toLowerCase());
          if (!cached) return null;
          return (isDark && cached.dark) ? cached.dark : cached.light;
        },
        nativeIcons: ci?.listNativeIcons?.() ?? bm?.listNativeIcons?.() ?? undefined,
        isDark,
      };
    };

    const saveAssigned = () => ctx.data.set("assigned", assigned);
    const saveCatalog = () => ctx.data.set("catalog", catalog);
    const saveManualCatalog = () => ctx.data.set("manualCatalog", manualCatalog);
    const saveHiddenCatalog = () => ctx.data.set("hiddenCatalog", hiddenCatalog);
    const savePaused = () => ctx.data.set("paused", paused);

    const syncPausedButtonState = () => {
      for (const btn of document.querySelectorAll<HTMLElement>('.ggpp-chatbar-btn[data-ggpp-button="autoConnectors"]')) {
        btn.classList.toggle("is-paused", paused);
        if (paused) btn.dataset.paused = "true";
        else delete btn.dataset.paused;
      }
    };

    const togglePaused = () => {
      paused = !paused;
      void savePaused();
      bar.refresh();
      syncPausedButtonState();
    };

    const keyFor = () => {
      const raw = gemini.route().conversationId;
      return normalizeConversationId(raw) ?? raw ?? "new";
    };
    const selectedFor = (key: string) => {
      const nk = normAssignedKey(key);
      return normalizeConnectorList(assigned[nk] ?? assigned[key] ?? (nk !== "new" ? assigned[`c_${nk}`] : undefined));
    };

    // ---------- hover icon preview above chatBar button ----------

    const previewEl = h("div", {
      class: "ggpp-ac-hover-preview",
      role: "tooltip",
      hidden: true,
    });
    ui.ensureLayer().append(previewEl);

    let previewAnchor: HTMLElement | null = null;
    let previewShowTimer: ReturnType<typeof setTimeout> | undefined;
    let previewHideTimer: ReturnType<typeof setTimeout> | undefined;

    const clearPreviewTimers = () => {
      clearTimeout(previewShowTimer);
      clearTimeout(previewHideTimer);
      previewShowTimer = undefined;
      previewHideTimer = undefined;
    };

    const hideHoverPreview = (immediate = false) => {
      clearTimeout(previewShowTimer);
      previewShowTimer = undefined;
      clearTimeout(previewHideTimer);
      previewHideTimer = undefined;
      if (!previewAnchor && previewEl.hidden) return;
      const finish = () => {
        previewEl.classList.remove("ggpp-in");
        previewEl.hidden = true;
        previewAnchor = null;
        previewHideTimer = undefined;
      };
      if (immediate) finish();
      else {
        previewEl.classList.remove("ggpp-in");
        previewHideTimer = setTimeout(finish, 80);
      }
    };

    const renderAndPositionHoverPreview = (target: HTMLElement) => {
      const selected = selectedFor(keyFor());
      if (!selected.length || !target.isConnected) {
        hideHoverPreview(true);
        return;
      }
      const curTheme = gemini.theme();
      const lookup = getIconLookupContext();
      previewEl.dataset.theme = curTheme;
      previewEl.classList.toggle("is-paused", paused);
      const chips = selected.map((name) =>
        h(
          "span",
          {
            class: "ggpp-ac-preview-chip",
            dataset: { connector: name },
            "aria-label": name,
          },
          renderResolvedConnectorIcon(resolveConnectorIcon(name, lookup), { size: 18 }),
        ),
      );
      const children: Node[] = [h("span", { class: "ggpp-ac-preview-icons" }, ...chips)];
      if (paused) {
        children.push(
          h(
            "span",
            { class: "ggpp-ac-preview-paused-tag" },
            isZhLocale()
              ? /^(?:zh-(?:tw|hk|mo|hant))/i.test(document.documentElement?.lang || navigator.language || "")
                ? "已暫停 · 右鍵恢復"
                : "已暂停 · 右键恢复"
              : "Paused · Right-click",
          ),
        );
      }
      previewEl.replaceChildren(...children);
      ui.ensureLayer();
      previewAnchor = target;
      previewEl.style.left = "0px";
      previewEl.style.top = "0px";
      previewEl.hidden = false;
      const ar = target.getBoundingClientRect();
      if (ar.width <= 0 && ar.height <= 0) {
        hideHoverPreview(true);
        return;
      }
      const pos = computeNativeTooltipPosition({
        anchor: ar,
        tooltip: { width: previewEl.offsetWidth || 44, height: previewEl.offsetHeight || 36 },
        viewport: { width: window.innerWidth || 1280, height: window.innerHeight || 800 },
        placement: "above",
      });
      previewEl.style.left = `${pos.left}px`;
      previewEl.style.top = `${pos.top}px`;
      requestAnimationFrame(() => {
        if (previewAnchor === target) previewEl.classList.add("ggpp-in");
      });
    };

    const scheduleHoverPreview = (target: HTMLElement) => {
      if (!selectedFor(keyFor()).length) {
        hideHoverPreview(true);
        return;
      }
      clearTimeout(previewHideTimer);
      previewHideTimer = undefined;
      if (previewAnchor === target && !previewEl.hidden) {
        renderAndPositionHoverPreview(target);
        return;
      }
      clearTimeout(previewShowTimer);
      previewShowTimer = setTimeout(() => {
        previewShowTimer = undefined;
        renderAndPositionHoverPreview(target);
      }, 40);
    };

    document.addEventListener(
      "pointerover",
      (e) => {
        if ((e as PointerEvent).pointerType === "touch") return;
        const targetEl = eventElement(e.target);
        const btn = targetEl?.closest?.<HTMLElement>(
          '.ggpp-chatbar-btn[data-ggpp-button="autoConnectors"]',
        );
        if (btn) {
          scheduleHoverPreview(btn);
        } else if (
          (previewAnchor || previewShowTimer) &&
          targetEl?.closest?.(
            "[data-base-ui-portal], [data-floating-ui-portal], .cdk-overlay-container, button, [role='button'], [role='menuitem'], a[href]",
          )
        ) {
          hideHoverPreview(true);
        }
      },
      { capture: true, signal: ctx.signal },
    );
    document.addEventListener(
      "pointerout",
      (e) => {
        if (!previewAnchor && !previewShowTimer) return;
        const fromBtn = eventElement(e.target)?.closest?.<HTMLElement>(
          '.ggpp-chatbar-btn[data-ggpp-button="autoConnectors"]',
        );
        if (!fromBtn) return;
        const rel = (e as PointerEvent).relatedTarget as Node | null;
        if (rel && fromBtn.contains(rel)) return;
        hideHoverPreview(false);
      },
      { capture: true, signal: ctx.signal },
    );
    document.addEventListener(
      "focusin",
      (e) => {
        const btn = eventElement(e.target)?.closest?.<HTMLElement>(
          '.ggpp-chatbar-btn[data-ggpp-button="autoConnectors"]',
        );
        if (btn) scheduleHoverPreview(btn);
      },
      { capture: true, signal: ctx.signal },
    );
    document.addEventListener(
      "focusout",
      (e) => {
        if (!previewAnchor && !previewShowTimer) return;
        const fromBtn = eventElement(e.target)?.closest?.<HTMLElement>(
          '.ggpp-chatbar-btn[data-ggpp-button="autoConnectors"]',
        );
        if (fromBtn) hideHoverPreview(false);
      },
      { capture: true, signal: ctx.signal },
    );
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape") hideHoverPreview(true);
      },
      { capture: true, signal: ctx.signal },
    );
    document.addEventListener("pointerdown", () => hideHoverPreview(true), {
      capture: true,
      signal: ctx.signal,
    });
    document.addEventListener("wheel", () => hideHoverPreview(true), {
      capture: true,
      passive: true,
      signal: ctx.signal,
    });
    ctx.on("gemini:route", () => hideHoverPreview(true));
    window.addEventListener("scroll", () => hideHoverPreview(true), {
      capture: true,
      passive: true,
      signal: ctx.signal,
    });
    window.addEventListener("resize", () => hideHoverPreview(true), {
      passive: true,
      signal: ctx.signal,
    });
    window.addEventListener("blur", () => hideHoverPreview(true), {
      signal: ctx.signal,
    });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) hideHoverPreview(true);
      },
      { signal: ctx.signal },
    );
    ctx.cleanup(() => {
      clearPreviewTimers();
      previewEl.remove();
    });

    // ---------- composer chatBar button (left of usageDisplay) ----------

    ctx.cleanup(
      bar.register({
        id: "autoConnectors",
        icon: I.plug,
        order: AUTO_CONNECTORS_CHATBAR_ORDER,
        usesOwnTooltip: () => selectedFor(keyFor()).length > 0,
        get title() {
          if (paused) {
            return isZhLocale() ? "自动连接器已暂停\n右键恢复" : "AutoConnectors paused\nRight-click to resume";
          }
          return isZhLocale() ? "自动连接器" : "Auto connectors";
        },
        active: () => !paused && selectedFor(keyFor()).length > 0,
        text: () => {
          const n = selectedFor(keyFor()).length;
          return n > 0 ? String(n) : "";
        },
        render: () =>
          h(
            "span",
            { class: `ggpp-ac-plug-wrap${paused ? " is-paused" : ""}`, dataset: { paused: paused ? "true" : "false" } },
            icon(I.plug, 18),
          ),
        onClick: () => {
          hideHoverPreview(true);
          openPicker(keyFor());
        },
      }),
    );
    syncPausedButtonState();

    window.addEventListener(
      "contextmenu",
      (e) => {
        const btn = eventElement(e.target)?.closest?.<HTMLElement>('.ggpp-chatbar-btn[data-ggpp-button="autoConnectors"]');
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        togglePaused();
        try {
          const liveBtn = document.querySelector<HTMLElement>('.ggpp-chatbar-btn[data-ggpp-button="autoConnectors"]');
          if (liveBtn && selectedFor(keyFor()).length > 0 && (previewAnchor || liveBtn.matches?.(":hover"))) {
            renderAndPositionHoverPreview(liveBtn);
          } else if (liveBtn?.matches?.(":hover") && typeof PointerEvent === "function") {
            liveBtn.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
          }
        } catch {
          /* ignore in non-browser test stubs */
        }
      },
      { capture: true, signal: ctx.signal },
    );

    const setSelectedFor = (key: string, next: readonly string[]) => {
      const nk = normAssignedKey(key);
      const clean = normalizeConnectorList(next);
      if (nk !== "new") delete assigned[`c_${nk}`];
      if (key !== nk) delete assigned[key];
      if (clean.length) assigned[nk] = clean;
      else {
        delete assigned[nk];
        hideHoverPreview(true);
      }
      void saveAssigned();
      bar.refresh();
      syncPausedButtonState();
    };

    const mergeCatalog = (incoming: readonly string[], isManual = false) => {
      if (isManual) {
        const nextManual = mergeDiscoveredConnectors(manualCatalog, incoming);
        if (nextManual.length !== manualCatalog.length) {
          manualCatalog = nextManual;
          void saveManualCatalog();
        }
      }
      const merged = mergeDiscoveredConnectors(catalog, incoming);
      if (merged.length !== catalog.length) {
        catalog = merged;
        void saveCatalog();
      }
    };

    const replaceDiscoveredCatalog = (liveInstalled: readonly string[]) => {
      const combined = mergeDiscoveredConnectors(manualCatalog, liveInstalled);
      const allowed = new Set(combined.map((c) => c.toLowerCase()));
      const preservedOrder = catalog.filter((c) => allowed.has(c.toLowerCase()));
      const next = mergeDiscoveredConnectors(preservedOrder, combined);
      const same = next.length === catalog.length && next.every((v, i) => v === catalog[i]);
      if (!same) {
        catalog = next;
        void saveCatalog();
      }
    };

    const removeCatalogItem = (name: string) => {
      const target = name.trim().toLowerCase();
      if (!target) return;
      const wasManual = manualCatalog.some((c) => c.toLowerCase() === target);
      if (wasManual) {
        manualCatalog = manualCatalog.filter((c) => c.toLowerCase() !== target);
        void saveManualCatalog();
        const nextCat = catalog.filter((c) => c.toLowerCase() !== target);
        if (nextCat.length !== catalog.length) {
          catalog = nextCat;
          void saveCatalog();
        }
        return;
      }
      const nextHidden = mergeDiscoveredConnectors(hiddenCatalog, [name]);
      if (nextHidden.length !== hiddenCatalog.length) {
        hiddenCatalog = nextHidden;
        void saveHiddenCatalog();
      }
    };

    const unhideCatalogItem = (name: string) => {
      const target = name.trim().toLowerCase();
      if (!target) return;
      const nextHidden = hiddenCatalog.filter((c) => c.toLowerCase() !== target);
      if (nextHidden.length !== hiddenCatalog.length) {
        hiddenCatalog = nextHidden;
        void saveHiddenCatalog();
      }
    };

    const restoreHiddenCatalogItems = () => {
      if (!hiddenCatalog.length) return;
      hiddenCatalog = [];
      void saveHiddenCatalog();
    };

    const discoverNow = () => {
      const relaySnap = extractEnabledConnectorsFromRelayStore(document);
      for (const [k, v] of Object.entries(relaySnap.icons)) {
        relayIconCache.set(k, v);
      }
      if (relaySnap.connectors.length > 0) {
        mergeCatalog(relaySnap.connectors);
      }
      const accDiscovered =
        ctx.tryUse<{ getDiscovered?: () => string[] }>("autoConnectConnector")?.getDiscovered?.() ?? [];
      if (accDiscovered.length > 0) {
        mergeCatalog(accDiscovered);
      }
      const edText = (gemini.editorText() ?? "").trim();
      const isFiltering = /(?:^|\s)@[^\s@]+$/.test(edText);
      const popupSnap = extractInstalledConnectorsFromMentionPopups(document);
      if (popupSnap.hasOpenConnectorsPopup && popupSnap.connectors.length > 0 && !isFiltering) {
        if (popupSnap.isTruncatedPopup || relaySnap.connectors.length > 0) {
          mergeCatalog(popupSnap.connectors);
        } else {
          replaceDiscoveredCatalog(popupSnap.connectors);
        }
        return;
      }
      const found = extractConnectorsFromDom(document);
      if (found.length) mergeCatalog(found);
    };

    const knownSidebarIds = new Set<string>();
    const refreshSidebarIds = () => {
      for (const id of readSidebarConversations(document, gemini.SEL).byId.keys()) {
        const norm = normalizeConversationId(id);
        if (norm) knownSidebarIds.add(norm);
      }
    };
    refreshSidebarIds();
    discoverNow();
    let lastNewChatSendAt = 0;

    ctx.on("gemini:route", ({ route, prev }) => {
      const normConvId = normalizeConversationId(route.conversationId);
      const recentNewChatSend = lastNewChatSendAt > 0 && Date.now() - lastNewChatSendAt < 20_000;
      if (
        (prev.conversationId === null || recentNewChatSend) &&
        normConvId &&
        assigned.new?.length &&
        !assigned[normConvId]?.length &&
        (!knownSidebarIds.has(normConvId) || recentNewChatSend)
      ) {
        assigned[normConvId] = normalizeConnectorList(assigned.new);
        delete assigned.new;
        lastNewChatSendAt = 0;
        void saveAssigned();
      }
      refreshSidebarIds();
      if (normConvId) knownSidebarIds.add(normConvId);
      discoverNow();
      bar.refresh();
      syncPausedButtonState();
    });

    let discoverTimer: number | null = null;
    const scheduleDiscover = () => {
      if (discoverTimer !== null) return;
      discoverTimer = window.setTimeout(() => {
        discoverTimer = null;
        discoverNow();
      }, 300);
    };
    const MO_SKIP_EDITOR_SEL = "[data-ggpp-silent-mask], [data-lexical-editor], rich-textarea, .ql-editor";
    const MO_PAUSED_BTN_SCOPE_SEL = "[data-chat-composer-dock], input-container, .ggpp-chatbar";
    const mo = new MutationObserver((records) => {
      let touchesComposerToolbar = false;
      let lastTarget: Node | null = null;
      let lastInToolbar = false;
      for (let i = 0; i < records.length; i++) {
        const r = records[i];
        if (r.target !== lastTarget) {
          lastTarget = r.target;
          const t = r.target as Element | null;
          lastInToolbar = Boolean(
            t && !t.closest?.(MO_SKIP_EDITOR_SEL) && t.closest?.(MO_PAUSED_BTN_SCOPE_SEL),
          );
        }
        if (lastInToolbar) {
          touchesComposerToolbar = true;
          break;
        }
        const added = r.addedNodes;
        for (let j = 0; j < added.length; j++) {
          const n = added[j];
          if (n.nodeType !== 1) continue;
          const el = n as Element;
          if (el.matches?.(MO_PAUSED_BTN_SCOPE_SEL) || el.querySelector?.(".ggpp-chatbar")) {
            touchesComposerToolbar = true;
            break;
          }
        }
        if (touchesComposerToolbar) break;
      }
      if (touchesComposerToolbar) syncPausedButtonState();
      if (hasRelevantConnectorMutation(records)) scheduleDiscover();
    });
    if (document.body) mo.observe(document.body, { childList: true, subtree: true });
    ctx.cleanup(() => {
      mo.disconnect();
      if (discoverTimer !== null) {
        clearTimeout(discoverTimer);
        discoverTimer = null;
      }
    });

    // ---------- send-time @connector injection ----------

    const getKnownConnectorPool = (extra: readonly string[] = []): string[] => {
      const nativeKeys = Object.keys(
        ctx.tryUse<ConnectorIconsApi>("connectorIcons")?.listNativeIcons?.() ?? {},
      );
      return mergeDiscoveredConnectors(catalog, [
        ...manualCatalog,
        ...extra,
        ...nativeKeys,
        ...BUILTIN_CONNECTOR_NAMES,
      ]);
    };

    function applyConnectors(
      rawText: string,
      conversationKey = keyFor(),
      existingChips = readEditorChipNames(gemini.editor()),
    ): string {
      if (paused) return rawText;
      const list = selectedFor(conversationKey);
      if (!list.length) return rawText;
      return formatMessageWithConnectors(
        rawText,
        list,
        existingChips,
        getKnownConnectorPool([...list, ...existingChips]),
      );
    }

    ctx.provide("autoConnectors", {
      getForConversation: (k = keyFor()) => (paused ? [] : selectedFor(k)),
      apply: applyConnectors,
    } satisfies AutoConnectorsApi);

    let bypass = false;
    let inFlight = false;
    let sendSeq = 0;
    let userInputSeq = 0;

    type SubmitModOpts = { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean };
    const normalizeSubmitMods = (opts: SubmitModOpts | boolean = {}): SubmitModOpts =>
      typeof opts === "boolean" ? { altKey: opts } : opts;

    const shouldYieldToBetterQueue = (opts: SubmitModOpts | boolean = false): boolean =>
      Boolean(
        ctx
          .tryUse<{ shouldInterceptSubmit?: (opts?: SubmitModOpts) => boolean }>("betterQueue")
          ?.shouldInterceptSubmit?.(normalizeSubmitMods(opts)),
      );

    const shouldYieldQuickReplyToBetterQueue = (opts: SubmitModOpts | boolean = false): boolean =>
      Boolean(
        ctx
          .tryUse<{ shouldQueueQuickReply?: (opts?: SubmitModOpts) => boolean }>("betterQueue")
          ?.shouldQueueQuickReply?.(normalizeSubmitMods(opts)),
      );

    function computePendingQuickReplyRewrite(
      quickQuery: string,
      opts: SubmitModOpts | boolean = false,
    ) {
      if (paused || bypass || inFlight) return null;
      if (
        document.documentElement.dataset.ggppCiSending === "1" ||
        document.documentElement.dataset.ggppRewriting === "1"
      ) {
        return null;
      }
      if (shouldYieldQuickReplyToBetterQueue(opts)) return null;
      const convKey = keyFor();
      const list = selectedFor(convKey);
      if (!list.length) return null;
      const activelyGen = gemini.isCurrentTurnGenerating?.() ?? gemini.isGenerating();
      if (activelyGen) return null;
      const trimmedQuery = quickQuery.trim();
      if (!trimmedQuery) return null;
      const raw =
        ctx.tryUse<CustomInstructionsApi>("customInstructions")?.apply(trimmedQuery, convKey) ??
        trimmedQuery;
      const missing = list.filter((c) => !hasConnectorMention(raw, c, []));
      const expanded = applyConnectors(raw, convKey, []);
      if (expanded === raw || !missing.length) return null;
      return { rawDraft: trimmedQuery, convKey, raw, existingChips: [] as string[], missing, expanded };
    }

    function interceptQuickReply(e: Event): boolean {
      if (e.defaultPrevented || bypass) return false;
      if ("button" in e && typeof (e as MouseEvent).button === "number" && (e as MouseEvent).button !== 0) {
        return false;
      }
      const quickBtn = isQuickReplyInteractiveTarget(e.target);
      if (!quickBtn) return false;
      // Swallow duplicate clicks while a composer/quick-reply rewrite is already in flight
      // so rapid double-clicks on `↪ Yes` never leak through to native `onSendPrompt` without @connectors.
      if (
        inFlight ||
        document.documentElement.dataset.ggppRewriting === "1" ||
        document.documentElement.dataset.ggppAcSending === "1" ||
        document.documentElement.dataset.ggppCiSending === "1"
      ) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        return true;
      }
      const match = resolveQuickReplyClick(e.target);
      if (!match) return false;
      const modOpts: SubmitModOpts = {
        altKey: "altKey" in e && Boolean((e as MouseEvent).altKey),
        ctrlKey: "ctrlKey" in e && Boolean((e as MouseEvent).ctrlKey),
        metaKey: "metaKey" in e && Boolean((e as MouseEvent).metaKey),
      };
      if (shouldYieldQuickReplyToBetterQueue(modOpts)) return false;
      const edBefore = gemini.editor();
      if (!edBefore) return false;
      const compNow = gemini.composer();
      if (composerHasStagedAttachments(compNow) || findComposerNativeQuoteEl(compNow)) {
        if (!paused && selectedFor(keyFor()).length > 0) {
          ui.toast({
            title: isZhLocale()
              ? "输入框存在暂存附件或引用"
              : "Staged attachment or quote in composer",
            body: isZhLocale()
              ? "为保护暂存内容不被误发，本次快捷回复按原样发送。"
              : "Sent quick reply directly to avoid consuming your staged attachment or quote.",
            icon: I.plug,
          });
        }
        return false;
      }
      const plan = computePendingQuickReplyRewrite(match.query, modOpts);
      if (!plan) return false;

      const { rawDraft, convKey, raw, missing, expanded } = plan;
      if (convKey === "new") lastNewChatSendAt = Date.now();
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      const stashedUserDraft = gemini.editorText();
      const stashedUserChips = readEditorChipNames(edBefore);
      const hadStashedUserDraft =
        normEditorText(stashedUserDraft).length > 0 || stashedUserChips.length > 0;

      inFlight = true;
      const mySeq = ++sendSeq;
      const myInputSeq = userInputSeq;
      const endSilent = gemini.beginSilentComposer?.("send");
      const waitPaintFrame = () =>
        new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            resolve();
          };
          if (typeof requestAnimationFrame === "function" && !document.hidden) {
            requestAnimationFrame(() => finish());
          }
          window.setTimeout(finish, 34);
        });
      document.documentElement.dataset.ggppRewriting = "1";
      const contentUsers = () =>
        gemini.qa(gemini.SEL.userQuery).filter((u) => gemini.hasUserPromptContent(u));
      const prevUsers = contentUsers();
      const prevUserCount = prevUsers.length;
      const prevLastUser = prevUsers[prevUsers.length - 1] ?? null;
      const prevTopRequestId =
        convKey !== "new"
          ? (readRelayConversationTurnsWindow(document, convKey, gemini.SEL.modelResponse).find((t) =>
              Boolean(t.requestId),
            )?.requestId ?? null)
          : null;
      const rewriteGuard = beginPreSendRewriteGuard({
        convKey,
        rawDraft: hadStashedUserDraft ? stashedUserDraft : rawDraft,
        prevTopRequestId,
        prevUserCount,
      });
      const wasGeneratingBefore = gemini.isGenerating();
      const ed = edBefore;
      const hasEditorText = () => {
        const curEd = gemini.editor();
        return (
          normEditorText(gemini.editorText()).length > 0 ||
          readEditorChipNames(curEd).length > 0 ||
          Boolean(curEd?.querySelector?.(EDITOR_CHIP_SEL))
        );
      };
      const hasNewSubmittedTurn = () => {
        const curUsers = contentUsers();
        return (
          curUsers.length > prevUserCount ||
          (curUsers.length > 0 && curUsers[curUsers.length - 1] !== prevLastUser)
        );
      };
      let dispatchTriggered = false;
      let rollingBackEditor = false;
      const hasSendBeenAccepted = () =>
        dispatchTriggered &&
        ((!rollingBackEditor && !hasEditorText()) ||
          hasNewSubmittedTurn() ||
          (!wasGeneratingBefore && gemini.isGenerating()));
      const isSameOrPromotedConv = () => {
        const nk = keyFor();
        return nk === convKey || (convKey === "new" && nk !== "new");
      };

      const restoreStashedDraftIfNeeded = async () => {
        if (!hadStashedUserDraft || sendSeq !== mySeq || !isSameOrPromotedConv() || userInputSeq !== myInputSeq) {
          return;
        }
        const liveEd = gemini.editor() ?? ed;
        if (!liveEd) return;
        if (stashedUserChips.length > 0) {
          const draftWithChips = formatMessageWithConnectors(
            stashedUserDraft,
            stashedUserChips,
            [],
            getKnownConnectorPool([...stashedUserChips, ...selectedFor(convKey)]),
          );
          await bindLexicalConnectors({
            editor: liveEd,
            raw: draftWithChips,
            missing: stashedUserChips,
            existingChips: [],
            knownConnectors: getKnownConnectorPool([...stashedUserChips, ...selectedFor(convKey)]),
            gemini,
            shouldAbort: () =>
              sendSeq !== mySeq || !isSameOrPromotedConv() || userInputSeq !== myInputSeq,
          });
        } else if (stashedUserDraft.trim()) {
          liveEd.focus?.();
          gemini.setEditorText(stashedUserDraft, false);
        }
      };

      void (async () => {
        try {
          if (hadStashedUserDraft && hasEditorText()) {
            gemini.setEditorText("");
            const clearEnd = Date.now() + 450;
            while (Date.now() < clearEnd && hasEditorText()) {
              await sleep(25);
            }
          }
          await bindLexicalConnectors({
            editor: ed,
            raw,
            missing,
            existingChips: [],
            knownConnectors: getKnownConnectorPool(selectedFor(convKey)),
            gemini,
            shouldAbort: () => sendSeq !== mySeq || !isSameOrPromotedConv(),
          });
          await sleep(110);
          const end = Date.now() + 2000;
          while (Date.now() < end && !isActionableSendButton(gemini.sendButton())) {
            await sleep(40);
          }
          if (sendSeq !== mySeq || !isSameOrPromotedConv()) {
            delete document.documentElement.dataset.ggppRewriting;
            endSilent?.();
            return;
          }
          const rewriteReady = hasEditorText();
          let clicked = false;
          let accepted = false;
          if (rewriteReady) {
            delete document.documentElement.dataset.ggppRewriting;
            bypass = true;
            document.documentElement.dataset.ggppAcSending = "1";
            clicked = gemini.send();
            if (clicked) {
              dispatchTriggered = true;
              rewriteGuard.markDispatched(expanded, rawDraft);
              const clickAcceptEnd = Date.now() + 1100;
              while (Date.now() < clickAcceptEnd && !hasSendBeenAccepted()) {
                await sleep(30);
              }
              accepted = hasSendBeenAccepted();
            }
            if (!accepted && ed && (!clicked || isActionableSendButton(gemini.sendButton()))) {
              dispatchTriggered = true;
              rewriteGuard.markDispatched(expanded, rawDraft);
              ed.focus?.();
              ed.dispatchEvent(
                new KeyboardEvent("keydown", {
                  key: "Enter",
                  code: "Enter",
                  keyCode: 13,
                  which: 13,
                  bubbles: true,
                  cancelable: true,
                }),
              );
              const enterEnd = Date.now() + 1100;
              while (Date.now() < enterEnd && !hasSendBeenAccepted()) {
                await sleep(35);
              }
              accepted = hasSendBeenAccepted();
            }
            delete document.documentElement.dataset.ggppAcSending;
            bypass = false;
          }
          if (!accepted) {
            document.documentElement.dataset.ggppRewriting = "1";
            if (sendSeq === mySeq && keyFor() === convKey && !hasSendBeenAccepted()) {
              if (hasEditorText()) {
                rollingBackEditor = true;
                gemini.setEditorText("");
                const clearEnd = Date.now() + 500;
                while (Date.now() < clearEnd && hasEditorText()) {
                  await sleep(30);
                }
              }
              await restoreStashedDraftIfNeeded();
            }
            await waitPaintFrame();
            endSilent?.();
            if (!hasSendBeenAccepted()) {
              ui.toast({
                title: isZhLocale() ? "自动附带连接器发送失败" : "Couldn't send with auto connectors",
                body: isZhLocale() ? "发送按钮未在超时前就绪。" : "Send button did not become ready in time.",
                icon: I.plug,
              });
            }
          } else {
            const acceptEnd = Date.now() + 950;
            while (userInputSeq === myInputSeq && Date.now() < acceptEnd && hasEditorText()) {
              await sleep(25);
            }
            if (sendSeq === mySeq && isSameOrPromotedConv() && userInputSeq === myInputSeq && hasEditorText()) {
              for (
                let attempt = 0;
                attempt < 3 &&
                sendSeq === mySeq &&
                isSameOrPromotedConv() &&
                userInputSeq === myInputSeq &&
                hasEditorText();
                attempt++
              ) {
                gemini.setEditorText("");
                const wipeEnd = Date.now() + 200;
                while (Date.now() < wipeEnd && userInputSeq === myInputSeq && hasEditorText()) {
                  await sleep(25);
                }
              }
            }
            if (hadStashedUserDraft) {
              // Allow Neon Island's async `resetAfterSend()` settle window to finish before writing back the stashed user draft.
              await sleep(160);
              if (sendSeq === mySeq && isSameOrPromotedConv() && userInputSeq === myInputSeq && hasEditorText()) {
                gemini.setEditorText("");
                const settleClearEnd = Date.now() + 160;
                while (Date.now() < settleClearEnd && userInputSeq === myInputSeq && hasEditorText()) {
                  await sleep(25);
                }
              }
              if (userInputSeq === myInputSeq && !hasEditorText()) {
                await restoreStashedDraftIfNeeded();
              }
              if (sendSeq === mySeq) inFlight = false;
              await waitPaintFrame();
              endSilent?.();
            } else {
              if (sendSeq === mySeq) inFlight = false;
              if (!hasEditorText()) {
                collapseIslandComposerPill(gemini.editor());
              }
              const cEd = gemini.editor() ?? ed;
              if (userInputSeq === myInputSeq && !hasEditorText()) {
                syncEmptyComposerPostSend(cEd, keyFor());
              }
              gemini.blurComposer?.();
              await waitPaintFrame();
              endSilent?.();
            }
          }
        } finally {
          rewriteGuard.release();
          endSilent?.();
          if (sendSeq === mySeq) {
            delete document.documentElement.dataset.ggppRewriting;
            delete document.documentElement.dataset.ggppAcSending;
            bypass = false;
            inFlight = false;
          }
        }
      })();
      return true;
    }

    function computePendingRewrite(opts: SubmitModOpts | boolean = false) {
      if (paused || bypass || inFlight) return null;
      if (
        document.documentElement.dataset.ggppCiSending === "1" ||
        document.documentElement.dataset.ggppRewriting === "1"
      ) {
        return null;
      }
      if (shouldYieldToBetterQueue(opts)) return null;
      const list = selectedFor(keyFor());
      if (!list.length) return null;
      const activelyGen = gemini.isCurrentTurnGenerating?.() ?? gemini.isGenerating();
      if (activelyGen && !isActionableSendButton(gemini.sendButton())) return null;
      const rawDraft = gemini.editorText();
      if (!rawDraft.trim() && !composerHasStagedAttachments(gemini.composer())) return null;
      const convKey = keyFor();
      const raw = ctx.tryUse<CustomInstructionsApi>("customInstructions")?.apply(rawDraft, convKey) ?? rawDraft;
      const existingChips = readEditorChipNames(gemini.editor());
      const missing = list.filter((c) => !hasConnectorMention(raw, c, existingChips));
      const expanded = applyConnectors(raw, convKey, existingChips);
      if (expanded === raw || !missing.length) return null;
      return { rawDraft, convKey, raw, existingChips, missing, expanded };
    }

    function intercept(e: Event): boolean {
      if (e.defaultPrevented || paused || bypass || inFlight) return false;
      const activelyGen = gemini.isCurrentTurnGenerating?.() ?? gemini.isGenerating();
      if (activelyGen && !isActionableSendButton(gemini.sendButton())) return false;
      const modOpts: SubmitModOpts = {
        altKey: "altKey" in e && Boolean((e as KeyboardEvent | MouseEvent).altKey),
        ctrlKey: "ctrlKey" in e && Boolean((e as KeyboardEvent | MouseEvent).ctrlKey),
        metaKey: "metaKey" in e && Boolean((e as KeyboardEvent | MouseEvent).metaKey),
      };
      if (shouldYieldToBetterQueue(modOpts)) return false;
      const plan = computePendingRewrite(modOpts);
      if (!plan) return false;
      const { rawDraft, convKey, raw, existingChips, missing, expanded } = plan;
      if (convKey === "new") lastNewChatSendAt = Date.now();
      e.preventDefault();
      e.stopImmediatePropagation();
      inFlight = true;
      const mySeq = ++sendSeq;
      const myInputSeq = userInputSeq;
      const endSilent = gemini.beginSilentComposer?.("send");
      const waitPaintFrame = () =>
        new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            resolve();
          };
          if (typeof requestAnimationFrame === "function" && !document.hidden) {
            requestAnimationFrame(() => finish());
          }
          window.setTimeout(finish, 34);
        });
      document.documentElement.dataset.ggppRewriting = "1";
      const compBefore = gemini.composer();
      const hadNativeQuote = !!findComposerNativeQuoteEl(compBefore);
      const quotesBeforeSend = hadNativeQuote ? readComposerNativeQuotePayloads(compBefore) : [];
      const hadAttachmentsBefore = composerHasStagedAttachments(compBefore);
      const contentUsers = () =>
        gemini.qa(gemini.SEL.userQuery).filter((u) => gemini.hasUserPromptContent(u));
      const prevUsers = contentUsers();
      const prevUserCount = prevUsers.length;
      const prevLastUser = prevUsers[prevUsers.length - 1] ?? null;
      const prevTopRequestId =
        convKey !== "new"
          ? (readRelayConversationTurnsWindow(document, convKey, gemini.SEL.modelResponse).find((t) =>
              Boolean(t.requestId),
            )?.requestId ?? null)
          : null;
      const rewriteGuard = beginPreSendRewriteGuard({
        convKey,
        rawDraft,
        prevTopRequestId,
        prevUserCount,
      });
      const wasGeneratingBefore = gemini.isGenerating();
      const ed = gemini.editor();
      const isLexical =
        !!ed?.hasAttribute?.("data-lexical-editor") ||
        !!ed?.classList?.contains?.("ql-editor") ||
        !!ed?.closest?.("rich-textarea") ||
        ((ed?.getAttribute?.("data-test-id") === "prompt-input" || ed?.getAttribute?.("data-testid") === "prompt-input") &&
          !!ed?.closest?.("[data-chat-composer-dock]"));
      const hasEditorText = () => {
        const curEd = gemini.editor();
        return (
          normEditorText(gemini.editorText()).length > 0 ||
          readEditorChipNames(curEd).length > 0 ||
          Boolean(curEd?.querySelector?.(EDITOR_CHIP_SEL))
        );
      };
      const hasNewSubmittedTurn = () => {
        const curUsers = contentUsers();
        return (
          curUsers.length > prevUserCount ||
          (curUsers.length > 0 && curUsers[curUsers.length - 1] !== prevLastUser)
        );
      };
      const hasResidualAttachments = () =>
        hadAttachmentsBefore && composerHasStagedAttachments(gemini.composer());
      let dispatchTriggered = false;
      let rollingBackEditor = false;
      const hasSendBeenAccepted = () =>
        dispatchTriggered &&
        ((!rollingBackEditor && !hasEditorText() && !hasResidualAttachments()) ||
          hasNewSubmittedTurn() ||
          (!wasGeneratingBefore && gemini.isGenerating()));
      if (!ed) {
        gemini.setEditorText(expanded);
      }
      const isSameOrPromotedConv = () => {
        const nk = keyFor();
        return nk === convKey || (convKey === "new" && nk !== "new");
      };
      void (async () => {
        try {
          if (ed) {
            await bindLexicalConnectors({
              editor: ed,
              raw,
              missing,
              existingChips,
              knownConnectors: getKnownConnectorPool([...selectedFor(convKey), ...existingChips]),
              gemini,
              shouldAbort: () => sendSeq !== mySeq || !isSameOrPromotedConv(),
            });
          }
          // Let Quill's MutationObserver and Angular's FormControl ingest the updated text before clicking Send,
          // and wait up to 10s when staged attachments are still finishing their upload (`uploadsPending`).
          await sleep(110);
          const end = Date.now() + (hadAttachmentsBefore ? 10_000 : 2000);
          while (
            Date.now() < end &&
            (composerHasPendingAttachmentUpload(gemini.composer()) || !isActionableSendButton(gemini.sendButton()))
          ) {
            await sleep(40);
          }
          if (sendSeq !== mySeq || !isSameOrPromotedConv()) {
            delete document.documentElement.dataset.ggppRewriting;
            purgePersistedGeminiChatDraft(gemini.editor() ?? ed, convKey, { clearAttachments: false });
            endSilent?.();
            return;
          }
          const rewriteReady = !ed || hasEditorText();
          let clicked = false;
          let accepted = false;
          if (rewriteReady) {
            delete document.documentElement.dataset.ggppRewriting;
            bypass = true;
            document.documentElement.dataset.ggppAcSending = "1";
            clicked = gemini.send();
            if (clicked) {
              dispatchTriggered = true;
              rewriteGuard.markDispatched(expanded);
              // When files/images are staged, Neon Island's `onSend` returns `"deferred-no-cooldown"` while
              // the upload finishes and defers `resetAfterSend()` gated on `snapshotToken`; allow up to 8s
              // so we never hit `!sent` rollback mid-upload and invalidate `snapshotToken`.
              const clickAcceptEnd = Date.now() + (hadAttachmentsBefore ? 8000 : 1100);
              while (Date.now() < clickAcceptEnd && !hasSendBeenAccepted()) {
                await sleep(30);
              }
              accepted = hasSendBeenAccepted();
            }
            // Only dispatch synthetic Enter fallback when no attachment upload is already deferred from `clicked`
            // (firing synthetic Enter while `Yp.current.kind === "upload"` triggers `$p()` upload cancellation in Neon Island).
            if (
              !accepted &&
              ed &&
              (!clicked || (!hadAttachmentsBefore && isActionableSendButton(gemini.sendButton())))
            ) {
              dispatchTriggered = true;
              rewriteGuard.markDispatched(expanded);
              ed.focus?.();
              ed.dispatchEvent(
                new KeyboardEvent("keydown", {
                  key: "Enter",
                  code: "Enter",
                  keyCode: 13,
                  which: 13,
                  bubbles: true,
                  cancelable: true,
                }),
              );
              const enterEnd = Date.now() + (hadAttachmentsBefore ? 4000 : 1100);
              while (Date.now() < enterEnd && !hasSendBeenAccepted()) {
                await sleep(35);
              }
              accepted = hasSendBeenAccepted();
            }
            delete document.documentElement.dataset.ggppAcSending;
            bypass = false;
          }
          const sent = accepted;
          if (!sent) {
            document.documentElement.dataset.ggppRewriting = "1";
            if (
              sendSeq === mySeq &&
              keyFor() === convKey &&
              !hasSendBeenAccepted() &&
              !composerHasPendingAttachmentUpload(gemini.composer())
            ) {
              if (hasEditorText()) {
                rollingBackEditor = true;
                gemini.setEditorText("");
                const clearEnd = Date.now() + 500;
                while (Date.now() < clearEnd && hasEditorText()) {
                  await sleep(30);
                }
              }
              if (!hasSendBeenAccepted() && rawDraft.trim()) {
                (gemini.editor() ?? ed)?.focus?.();
                gemini.setEditorText(rawDraft, false);
                if (isLexical) {
                  const expectedDraft = normEditorText(rawDraft);
                  const restoreEnd = Date.now() + 320;
                  while (Date.now() < restoreEnd && normEditorText(gemini.editorText()) !== expectedDraft) {
                    await sleep(25);
                  }
                  if (normEditorText(gemini.editorText()) !== expectedDraft) {
                    (gemini.editor() ?? ed)?.focus?.();
                    gemini.setEditorText(rawDraft, false, { skipPaste: true });
                    const retryEnd = Date.now() + 260;
                    while (Date.now() < retryEnd && normEditorText(gemini.editorText()) !== expectedDraft) {
                      await sleep(25);
                    }
                  }
                }
              }
            }
            await waitPaintFrame();
            endSilent?.();
            if (!hasSendBeenAccepted()) {
              ui.toast({
                title: isZhLocale() ? "自动附带连接器发送失败" : "Couldn't send with auto connectors",
                body: isZhLocale() ? "发送按钮未在超时前就绪，已恢复原文本。" : "Send button did not become ready in time.",
                icon: I.plug,
              });
            }
          } else {
            // Wait up to 2.4s (plus active upload tail up to 4.5s) when images were staged so Neon Island's
            // deferred `resetAfterSend()` finishes clearing both text and `attachmentState` with an intact `snapshotToken`.
            const acceptEnd = Date.now() + (hadAttachmentsBefore ? 2400 : 950);
            const hardUploadEnd = Date.now() + 4500;
            while (
              userInputSeq === myInputSeq &&
              ((Date.now() < acceptEnd && (hasEditorText() || hasResidualAttachments())) ||
                (hadAttachmentsBefore && Date.now() < hardUploadEnd && composerHasPendingAttachmentUpload(gemini.composer())))
            ) {
              await sleep(25);
            }
            const onSameOrAnyPromotedKey = () => {
              const nk = keyFor();
              return nk === convKey || (convKey === "new" && nk !== "new");
            };
            let attachmentsClearedOnce = !hadAttachmentsBefore || !hasResidualAttachments();
            const dismissResidualAttachments = () => {
              if (sendSeq !== mySeq || !onSameOrAnyPromotedKey() || userInputSeq !== myInputSeq) return;
              if (attachmentsClearedOnce) return;
              if (!hasResidualAttachments()) {
                attachmentsClearedOnce = true;
                return;
              }
              if (!hasNewSubmittedTurn() && !hasSendBeenAccepted() && hasEditorText()) return;
              if (composerHasPendingAttachmentUpload(gemini.composer())) return;
              if (clearComposerStagedAttachments(gemini.composer(), gemini.editor())) {
                attachmentsClearedOnce = true;
              }
            };
            if (hadAttachmentsBefore) {
              dismissResidualAttachments();
            }
            // If Gemini accepted the send (including live Steer while generating) yet left residual
            // text or mention chips in the composer, wipe it cleanly as long as the user hasn't typed.
            if (
              sendSeq === mySeq &&
              onSameOrAnyPromotedKey() &&
              userInputSeq === myInputSeq &&
              hasEditorText()
            ) {
              for (
                let attempt = 0;
                attempt < 3 &&
                sendSeq === mySeq &&
                onSameOrAnyPromotedKey() &&
                userInputSeq === myInputSeq &&
                hasEditorText();
                attempt++
              ) {
                gemini.setEditorText("");
                const wipeEnd = Date.now() + 200;
                while (Date.now() < wipeEnd && userInputSeq === myInputSeq && hasEditorText()) {
                  await sleep(25);
                }
              }
            }
            // Unlock `inFlight` immediately once the dispatched prompt has settled so rapid back-to-back
            // `Cmd+Enter` / Send-button submissions are never ignored during cosmetic pill/quote cleanup.
            if (sendSeq === mySeq) {
              inFlight = false;
            }
            let quotesClearedOnce = !hadNativeQuote;
            const dismissResidualQuote = () => {
              if (sendSeq !== mySeq || hasEditorText()) return;
              const compNow = gemini.composer();
              if (!findComposerNativeQuoteEl(compNow)) {
                quotesClearedOnce = true;
                return;
              }
              if (quotesClearedOnce) return;
              if (quotesBeforeSend.length > 0 && !areComposerQuotesSubsetOf(compNow, quotesBeforeSend)) return;
              clearComposerNativeQuote(compNow);
              if (!findComposerNativeQuoteEl(compNow)) quotesClearedOnce = true;
              gemini.blurComposer?.();
              if (!hasEditorText() && !hasResidualAttachments()) {
                collapseIslandComposerPill(gemini.editor());
              }
            };
            if (hadNativeQuote) {
              dismissResidualQuote();
            }
            if (!hasEditorText() && !hasResidualAttachments()) {
              collapseIslandComposerPill(gemini.editor());
            }
            const collapseEnd = Date.now() + 420;
            while (
              Date.now() < collapseEnd &&
              !hasEditorText() &&
              !hasResidualAttachments() &&
              gemini.isComposerExpandedEmpty?.()
            ) {
              collapseIslandComposerPill(gemini.editor());
              await sleep(20);
            }
            const curKeyAfter = keyFor();
            const isSameOrPromoted = () => { const nk = keyFor(); return nk === convKey || (convKey === "new" && nk === curKeyAfter && nk !== "new"); };
            const syncSent = () => {
              const cEd = gemini.editor() ?? ed;
              if (isSameOrPromoted()) {
                if (userInputSeq === myInputSeq && !hasEditorText()) {
                  syncEmptyComposerPostSend(cEd, keyFor());
                  if (convKey === "new" && keyFor() !== "new") purgePersistedGeminiChatDraft(cEd, "__new_chat__", { clearAttachments: true });
                }
              } else {
                purgePersistedGeminiChatDraft(cEd, convKey, { clearAttachments: true });
                if (convKey === "new" && curKeyAfter !== "new") purgePersistedGeminiChatDraft(cEd, curKeyAfter, { clearAttachments: true });
              }
            };
            if (isSameOrPromoted()) gemini.blurComposer?.();
            syncSent();
            await waitPaintFrame();
            endSilent?.();
            syncSent();
            window.setTimeout(() => { if (sendSeq === mySeq && (!isSameOrPromoted() || (userInputSeq === myInputSeq && !hasEditorText() && !hasResidualAttachments()))) syncSent(); }, 460);
            // Guard against late Lexical/Angular reconciliation or stuck attachment tiles after unmasking.
            window.setTimeout(() => {
              if (sendSeq !== mySeq || !onSameOrAnyPromotedKey() || userInputSeq !== myInputSeq) return;
              if (hadAttachmentsBefore) dismissResidualAttachments();
              if (hasEditorText()) {
                gemini.setEditorText("");
                gemini.blurComposer?.();
              }
              if (!hasEditorText() && !hasResidualAttachments()) {
                collapseIslandComposerPill(gemini.editor());
              }
            }, 240);
            if (hadAttachmentsBefore) {
              for (const attDelay of [680, 1400]) {
                window.setTimeout(() => {
                  if (sendSeq !== mySeq || !onSameOrAnyPromotedKey() || userInputSeq !== myInputSeq) return;
                  dismissResidualAttachments();
                  if (!hasEditorText() && !hasResidualAttachments()) {
                    collapseIslandComposerPill(gemini.editor());
                  }
                }, attDelay);
              }
            }
            if (hadNativeQuote) {
              await sleep(60);
              dismissResidualQuote();
              window.setTimeout(dismissResidualQuote, 240);
              window.setTimeout(dismissResidualQuote, 600);
              window.setTimeout(dismissResidualQuote, 1100);
            }
          }
        } finally {
          rewriteGuard.release();
          endSilent?.();
          if (sendSeq === mySeq) {
            delete document.documentElement.dataset.ggppRewriting;
            delete document.documentElement.dataset.ggppAcSending;
            bypass = false;
            inFlight = false;
          }
        }
      })();
      return true;
    }

    window.addEventListener(
      "keydown",
      (e) => {
        if (
          e.isTrusted &&
          e.key !== "Enter" &&
          e.key !== "Shift" &&
          e.key !== "Control" &&
          e.key !== "Meta" &&
          e.key !== "Alt" &&
          gemini.editor()?.contains(e.target as Node)
        ) {
          userInputSeq++;
        }
        const isEligibleEnterTarget = (() => {
          const ed = gemini.editor();
          if (ed?.contains(e.target as Node)) return true;
          const comp = gemini.composer();
          if (!ed || !comp || (!composerHasStagedAttachments(comp) && !findComposerNativeQuoteEl(comp))) {
            return false;
          }
          const el = eventElement(e.target);
          if (
            el?.closest?.(
              "button, a, input, select, textarea, [contenteditable='true'], [role='menu'], [role='listbox'], [role='dialog'], [role='alertdialog'], #ggpp-layer",
            )
          ) {
            return false;
          }
          if (comp.contains(e.target as Node) || el?.closest?.("[data-chat-composer-dock], input-container, input-area-v2")) {
            return true;
          }
          if (e.target === document.body || e.target === document.documentElement || e.target === document || e.target === window) {
            return !Array.from(
              document.querySelectorAll<HTMLElement>(
                "[role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox'], .ggpp-modal, .ggpp-backdrop",
              ),
            ).some((m) => isVisible(m) && m.getAttribute("data-closed") === null && m.getAttribute("aria-hidden") !== "true");
          }
          return false;
        })();
        if (
          e.key !== "Enter" ||
          e.shiftKey ||
          e.altKey ||
          e.repeat ||
          e.isComposing ||
          e.keyCode === 229 ||
          !isEligibleEnterTarget ||
          (() => {
            const explicitHostSel =
              "#at-mentions-v2-panel, .at-mentions-menu-redesign-panel, [data-test-id*='at-mention' i], [data-testid*='at-mention' i], [aria-label='Mentions' i], [aria-label='提及']";
            const popups = Array.from(document.querySelectorAll<HTMLElement>(MENTION_POPUP_SEL));
            const editorHasAt = /(?:^|\s)@[^\s@]*$/.test(gemini.editorText());
            return popups.some(
              (p) =>
                isOverlayElementVisible(p, isVisible) &&
                (p.matches?.(explicitHostSel) || Boolean(p.closest?.(explicitHostSel))
                  ? isMentionPopup(p, false)
                  : editorHasAt && isMentionPopup(p, true)),
            );
          })()
        ) {
          return;
        }
        intercept(e);
      },
      { capture: true, signal: ctx.signal },
    );

    const bumpUserInputOnComposerAttachment = (e: Event) => {
      if (!e.isTrusted) return;
      const t = eventElement(e.target);
      if (t?.closest?.("#ggpp-layer")) return;
      if (e.type === "change") {
        if (e.target instanceof HTMLInputElement && e.target.type === "file" && e.target.files?.length) {
          userInputSeq++;
        }
        return;
      }
      const comp = gemini.composer();
      if (comp && t && !comp.contains(t) && !comp.contains(document.activeElement)) return;
      userInputSeq++;
    };
    document.addEventListener("paste", bumpUserInputOnComposerAttachment, { capture: true, signal: ctx.signal });
    document.addEventListener("drop", bumpUserInputOnComposerAttachment, { capture: true, signal: ctx.signal });
    document.addEventListener("change", bumpUserInputOnComposerAttachment, { capture: true, signal: ctx.signal });

    // Block Neon Island's `onSendPointerDown` speculative pre-send on `[data-test-id="send-button"]`
    // before `click` fires whenever AutoConnectors will intercept and rewrite the prompt; otherwise
    // `onSendPointerDown` dispatches the unexpanded prompt prematurely, morphs Send into Stop, and
    // skips `<form onSubmit>` -> `resetAfterSend()` (leaving images, 2-line pill, and persisted drafts).
    const suppressSpeculativeSendPointer = (e: Event) => {
      if (!e.isTrusted || e.defaultPrevented) return;
      if ("button" in e && typeof (e as MouseEvent).button === "number" && (e as MouseEvent).button !== 0) return;
      const modOpts: SubmitModOpts = {
        altKey: "altKey" in e && Boolean((e as MouseEvent).altKey),
        ctrlKey: "ctrlKey" in e && Boolean((e as MouseEvent).ctrlKey),
        metaKey: "metaKey" in e && Boolean((e as MouseEvent).metaKey),
      };
      if (shouldYieldToBetterQueue(modOpts)) return;
      const btn = eventElement(e.target)?.closest?.<HTMLElement>(gemini.SEL.sendButton);
      if (!btn || !isMainComposerSendButton(btn)) return;
      if (!inFlight && document.documentElement.dataset.ggppAcSending !== "1" && !computePendingRewrite(modOpts)) return;
      e.stopPropagation();
      e.stopImmediatePropagation();
    };
    window.addEventListener("pointerdown", suppressSpeculativeSendPointer, { capture: true, signal: ctx.signal });
    window.addEventListener("mousedown", suppressSpeculativeSendPointer, { capture: true, signal: ctx.signal });
    window.addEventListener("touchstart", suppressSpeculativeSendPointer, { capture: true, signal: ctx.signal });

    window.addEventListener(
      "click",
      (e) => {
        interceptQuickReply(e);
      },
      { capture: true, signal: ctx.signal },
    );

    document.addEventListener(
      "click",
      (e) => {
        const btn = eventElement(e.target)?.closest?.<HTMLElement>(gemini.SEL.sendButton);
        if (btn && isMainComposerSendButton(btn)) intercept(e);
      },
      { capture: true, signal: ctx.signal },
    );

    // ---------- per-conversation picker modal ----------

    function openPicker(key: string) {
      discoverNow();
      const zh = isZhLocale();
      const body = h("div", { style: { display: "flex", flexDirection: "column", gap: "10px", minHeight: "0" } });
      if (paused) {
        const banner = h(
          "div",
          { class: "ggpp-ac-paused-banner" },
          h("span", null, zh ? "自动连接器当前已暂停" : "AutoConnectors is currently paused"),
          ui.button(
            zh ? "恢复" : "Resume",
            () => {
              togglePaused();
              banner.remove();
            },
            "primary",
          ),
        );
        body.append(banner);
      }
      const list = h("div", { class: "ggpp-ac-list" });
      const input = h("input", {
        class: "ggpp-input",
        type: "text",
        placeholder: zh ? "输入连接器名称（如 Webcodex）" : "Add connector name (e.g. Webcodex)",
        style: { flex: "1" },
      }) as HTMLInputElement;

      const addFromInput = () => {
        const clean = input.value.replace(/^@+/, "").replace(/\s+/g, " ").trim();
        if (!clean) return;
        unhideCatalogItem(clean);
        mergeCatalog([clean], true);
        const cur = selectedFor(key);
        if (!cur.some((c) => c.toLowerCase() === clean.toLowerCase())) {
          setSelectedFor(key, [...cur, clean]);
        }
        input.value = "";
        draw();
      };

      input.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" && !ev.isComposing) {
          ev.preventDefault();
          addFromInput();
        }
      });

      const addRow = h(
        "div",
        { style: { display: "flex", gap: "6px", alignItems: "center" } },
        input,
        ui.button(zh ? "添加" : "Add", addFromInput, "primary"),
      );

      const footer = h("div", {
        style: {
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "8px",
        },
      });
      let activeDragCleanup: (() => void) | null = null;

      const draw = () => {
        const zhTw = isZhTwLocale();
        const selected = selectedFor(key);
        const selectedKeys = new Set(selected.map((c) => c.toLowerCase()));
        const manualKeys = new Set(manualCatalog.map((c) => c.toLowerCase()));
        const bmState = ctx.tryUse<BetterMentionsApi>("betterMentions")?.getState?.() ?? fallbackMentionState;
        const hideRec = ctx.settings.hideRecommended !== false;
        const { visibleCatalog, hiddenRecommended, hiddenManual } = filterVisibleConnectorCatalog({
          catalog,
          selected,
          manualCatalog,
          hiddenCatalog,
          betterMentionsHidden: bmState.hidden,
          hideRecommended: hideRec,
        });
        const options = resolveOrderedConnectorOptions(selected, visibleCatalog);
        const hasVisibleUnselectedRecommended =
          !hideRec &&
          visibleCatalog.some((name) => {
            const lower = name.toLowerCase();
            return !selectedKeys.has(lower) && !manualKeys.has(lower) && isRecommendedGoogleConnector(name);
          });

        const applyRowReorder = (fromName: string, toName: string, placeAfter: boolean) => {
          const nextOptions = reorderConnectorItems(options, fromName, toName, placeAfter);
          if (
            nextOptions.length === options.length &&
            nextOptions.every((v, idx) => v === options[idx])
          ) {
            return;
          }
          catalog = mergeDiscoveredConnectors(nextOptions, catalog);
          void saveCatalog();
          const nextSelected = nextOptions.filter((n) => selectedKeys.has(n.toLowerCase()));
          if (nextSelected.length > 0) {
            setSelectedFor(key, nextSelected);
          }
          draw();
        };

        if (!options.length) {
          const hiddenTotal = hiddenRecommended.length + hiddenManual.length;
          const emptyMsg =
            hiddenTotal > 0
              ? zh
                ? zhTw
                  ? `已隱藏 ${hiddenTotal} 個內建推薦或移除的連接器。可點擊下方按鈕顯示，或在上方手動新增。`
                  : `已隐藏 ${hiddenTotal} 个内置推荐或移除的连接器。可点击下方按钮显示，或在上方手动添加。`
                : `${hiddenTotal} built-in or hidden connector${hiddenTotal === 1 ? "" : "s"} hidden. Use the button below to show, or add one above.`
              : zh
                ? zhTw
                  ? "暫未發現連接器。可在輸入框輸入 @ 開啟清單自動識別，或在上方手動新增。"
                  : "暂未发现连接器。可在输入框输入 @ 打开列表自动识别，或在上方手动添加。"
                : "No connectors discovered yet. Type @ in the composer to auto-detect, or add one above.";
          list.replaceChildren(
            h(
              "p",
              { class: "ggpp-muted", style: { margin: "4px 0" } },
              emptyMsg,
            ),
          );
        } else {
          const iconLookup = getIconLookupContext();
          const GRIP_PATHS = [
            "M9 6h.01",
            "M15 6h.01",
            "M9 12h.01",
            "M15 12h.01",
            "M9 18h.01",
            "M15 18h.01",
          ];
          list.replaceChildren(
            ...options.map((name) => {
              const active = selectedKeys.has(name.toLowerCase());
              const resolvedIcon = resolveConnectorIcon(name, iconLookup);
              const dragHandle = h(
                "span",
                {
                  class: "ggpp-ac-drag-handle",
                  "aria-hidden": "true",
                },
                icon(GRIP_PATHS, 14),
              );
              const iconWrap = h(
                "span",
                { class: "ggpp-ac-option-icon", "aria-hidden": "true" },
                renderResolvedConnectorIcon(resolvedIcon, { size: 18 }),
              );
              const removeBtn = !active
                ? h(
                    "span",
                    {
                      class: "ggpp-ac-remove-btn",
                      role: "button",
                      tabindex: -1,
                      "data-ggpp-tooltip": zh
                        ? zhTw
                          ? "隱藏此連接器"
                          : "隐藏此连接器"
                        : "Hide from list",
                      "data-ggpp-tooltip-pos": "above",
                      "aria-label": zh
                        ? zhTw
                          ? `隱藏 ${name}`
                          : `隐藏 ${name}`
                        : `Hide ${name} from list`,
                      onclick: (ev: MouseEvent) => {
                        ev.preventDefault();
                        ev.stopPropagation();
                        removeCatalogItem(name);
                        draw();
                      },
                    },
                    icon(I.x, 14),
                  )
                : null;
              let suppressNextClick = false;
              const rowEl = h(
                "button",
                {
                  class: "ggpp-menu-item ggpp-ac-option-row",
                  type: "button",
                  dataset: { connectorName: name },
                  onclick: (ev: MouseEvent) => {
                    if (suppressNextClick) {
                      suppressNextClick = false;
                      ev.preventDefault();
                      ev.stopPropagation();
                      return;
                    }
                    const next = active
                      ? selected.filter((c) => c.toLowerCase() !== name.toLowerCase())
                      : options.filter(
                          (c) =>
                            selectedKeys.has(c.toLowerCase()) ||
                            c.toLowerCase() === name.toLowerCase(),
                        );
                    setSelectedFor(key, next);
                    draw();
                  },
                },
                dragHandle,
                iconWrap,
                h("span", { style: { flex: "1", textAlign: "left" } }, `@${name}`),
                active ? icon(I.check, 16) : removeBtn,
              );

              rowEl.addEventListener("pointerdown", (downEv: PointerEvent) => {
                if (downEv.button !== 0 || options.length < 2) return;
                if (eventElement(downEv.target)?.closest?.(".ggpp-ac-remove-btn")) return;
                if (downEv.pointerType === "touch" && !eventElement(downEv.target)?.closest?.(".ggpp-ac-drag-handle")) {
                  return;
                }
                activeDragCleanup?.();
                const startX = downEv.clientX;
                const startY = downEv.clientY;
                let dragging = false;
                let dropTargetName = "";
                let dropAfter = false;

                const clearDropMarks = () => {
                  for (const r of list.querySelectorAll<HTMLElement>(".ggpp-ac-option-row")) {
                    r.classList.remove("is-drop-before", "is-drop-after");
                  }
                };

                const onMove = (moveEv: PointerEvent) => {
                  if (!dragging) {
                    if (Math.hypot(moveEv.clientX - startX, moveEv.clientY - startY) < 5) return;
                    dragging = true;
                    suppressNextClick = true;
                    rowEl.classList.add("is-dragging");
                  }
                  moveEv.preventDefault();
                  const listRect = list.getBoundingClientRect();
                  if (listRect.height > 0 && list.scrollHeight > list.clientHeight) {
                    const edge = 28;
                    if (moveEv.clientY < listRect.top + edge) {
                      list.scrollTop -= Math.ceil(((listRect.top + edge - moveEv.clientY) / edge) * 10);
                    } else if (moveEv.clientY > listRect.bottom - edge) {
                      list.scrollTop += Math.ceil(((moveEv.clientY - (listRect.bottom - edge)) / edge) * 10);
                    }
                  }
                  clearDropMarks();
                  dropTargetName = "";
                  const rows = Array.from(list.querySelectorAll<HTMLElement>(".ggpp-ac-option-row"));
                  if (!rows.length) return;
                  let bestRow: HTMLElement | null = null;
                  for (const cand of rows) {
                    const rect = cand.getBoundingClientRect();
                    if (moveEv.clientY <= rect.bottom) {
                      bestRow = cand;
                      dropAfter = moveEv.clientY > rect.top + rect.height / 2;
                      break;
                    }
                  }
                  if (!bestRow) {
                    bestRow = rows[rows.length - 1];
                    dropAfter = true;
                  }
                  const candName = bestRow.dataset.connectorName ?? "";
                  if (candName && candName.toLowerCase() !== name.toLowerCase()) {
                    dropTargetName = candName;
                    bestRow.classList.add(dropAfter ? "is-drop-after" : "is-drop-before");
                  }
                };

                const cleanupDrag = () => {
                  window.removeEventListener("pointermove", onMove, true);
                  window.removeEventListener("pointerup", onUp, true);
                  window.removeEventListener("pointercancel", onCancel, true);
                  window.removeEventListener("blur", onCancel);
                  clearDropMarks();
                  rowEl.classList.remove("is-dragging");
                  if (activeDragCleanup === cleanupDrag) activeDragCleanup = null;
                };
                activeDragCleanup = cleanupDrag;

                const onUp = () => {
                  const hadDrag = dragging;
                  const targetName = dropTargetName;
                  const after = dropAfter;
                  cleanupDrag();
                  if (hadDrag) {
                    window.setTimeout(() => {
                      suppressNextClick = false;
                    }, 80);
                    if (targetName) {
                      applyRowReorder(name, targetName, after);
                    }
                  }
                };

                const onCancel = () => {
                  suppressNextClick = false;
                  cleanupDrag();
                };

                window.addEventListener("pointermove", onMove, true);
                window.addEventListener("pointerup", onUp, true);
                window.addEventListener("pointercancel", onCancel, true);
                window.addEventListener("blur", onCancel);
              });

              return rowEl;
            }),
          );
        }

        const footerNodes: Node[] = [
          h(
            "span",
            { class: "ggpp-field-desc", style: { margin: "0" } },
            zh
              ? zhTw
                ? `僅對目前對話生效（已選 ${selected.length} 個）`
                : `仅对当前对话生效（已选 ${selected.length} 个）`
              : `Current chat only (${selected.length} selected)`,
          ),
        ];
        const actionNodes: Node[] = [];
        if (hiddenRecommended.length > 0 || hasVisibleUnselectedRecommended) {
          const recBtnLabel = hideRec
            ? zh
              ? zhTw
                ? `顯示推薦 (${hiddenRecommended.length})`
                : `显示推荐 (${hiddenRecommended.length})`
              : `Show Google (${hiddenRecommended.length})`
            : zh
              ? zhTw
                ? "隱藏推薦"
                : "隐藏推荐"
              : "Hide Google";
          const recBtnTip = hideRec
            ? zh
              ? zhTw
                ? "顯示已隱藏的 Google 內建推薦連接器"
                : "显示已隐藏的 Google 内置推荐连接器"
              : "Show hidden built-in Google recommendations"
            : zh
              ? zhTw
                ? "隱藏頂部 Google 內建推薦連接器"
                : "隐藏顶部 Google 内置推荐连接器"
              : "Hide top built-in Google recommendations";
          actionNodes.push(
            h(
              "button",
              {
                class: "ggpp-ac-filter-chip",
                type: "button",
                dataset: { action: "toggle-recommended" },
                "data-ggpp-tooltip": recBtnTip,
                "data-ggpp-tooltip-pos": "above",
                onclick: () => {
                  ctx.setSetting("hideRecommended", !hideRec);
                  draw();
                },
              },
              recBtnLabel,
            ),
          );
        }
        if (hiddenManual.length > 0) {
          const restoreLabel = zh
            ? zhTw
              ? `恢復 (${hiddenManual.length})`
              : `恢复 (${hiddenManual.length})`
            : `Restore (${hiddenManual.length})`;
          const restoreTip = zh
            ? zhTw
              ? "恢復手動隱藏的連接器"
              : "恢复手动隐藏的连接器"
            : "Restore manually hidden connectors";
          actionNodes.push(
            h(
              "button",
              {
                class: "ggpp-ac-filter-chip",
                type: "button",
                dataset: { action: "restore-hidden" },
                "data-ggpp-tooltip": restoreTip,
                "data-ggpp-tooltip-pos": "above",
                onclick: () => {
                  restoreHiddenCatalogItems();
                  draw();
                },
              },
              restoreLabel,
            ),
          );
        }
        if (selected.length > 0) {
          actionNodes.push(
            ui.button(
              zh ? (zhTw ? "清除" : "清空") : "Clear",
              () => {
                setSelectedFor(key, []);
                draw();
              },
              "ghost",
            ),
          );
        }
        if (actionNodes.length > 0) {
          footerNodes.push(h("div", { class: "ggpp-ac-footer-actions" }, ...actionNodes));
        }
        footer.replaceChildren(...footerNodes);
      };

      activePickerRedraw = draw;
      draw();
      body.append(addRow, list, footer);

      ui.modal({
        title: zh ? (isZhTwLocale() ? "目前對話自動連接器" : "当前对话自动连接器") : "Auto connectors for this chat",
        icon: I.plug,
        width: 400,
        content: body,
        onClose: () => {
          if (activePickerRedraw === draw) activePickerRedraw = null;
          activeDragCleanup?.();
        },
      });
    }

  },
});
