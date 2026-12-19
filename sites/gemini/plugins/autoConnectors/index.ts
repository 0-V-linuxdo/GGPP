import { definePlugin } from "../../shims/types";
import { eventElement, h, icon, isVisible, sleep } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import {
  extractConnectorChipLabel,
  extractConnectorsFromDom,
  extractInstalledConnectorsFromMentionPopups,
  hasRelevantConnectorMutation,
  isOverlayElementVisible,
  mergeDiscoveredConnectors,
} from "../autoConnectConnector";
import type { BetterMentionsApi } from "../betterMentions";
import { extractItemLabel, isMentionPopup, MENTION_ITEM_SEL, MENTION_POPUP_SEL } from "../betterMentions/dom";
import { emptyMentionState, normalizeMentionState, type MentionState } from "../betterMentions/store";
import type { ConnectorIconsApi } from "../connectorIcons";
import { resolveConnectorIcon, type ConnectorIconLookupContext } from "../connectorIcons/registry";
import { renderResolvedConnectorIcon } from "../connectorIcons/render";
import type { ChatBarApi } from "../chatBar";
import {
  clearComposerNativeQuote,
  findComposerNativeQuoteEl,
  readComposerNativeQuote,
} from "../betterQueue/quoteHelper";
import type { CustomInstructionsApi } from "../customInstructions";
import {
  collapseIslandComposerPill,
  composerHasStagedAttachments,
  isActionableSendButton,
  type GeminiApi,
} from "../gemini";
import { readSidebarConversations } from "../gemini/sidebarSync";
import type { UiApi } from "../ui";

export interface AutoConnectorsApi {
  getForConversation(conversationKey?: string): string[];
  apply(rawText: string, conversationKey?: string, existingChips?: readonly string[]): string;
}

/** ChatBar order placed strictly to the left of `usageDisplay` (order: 1). */
export const AUTO_CONNECTORS_CHATBAR_ORDER = 0;

const EDITOR_CHIP_SEL = "[data-at-mention-chip], [data-mention-tool-name], .query-mention-chip, [data-mention-name], .mention-chip";

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isZhLocale(): boolean {
  const lang =
    (typeof document !== "undefined" ? document.documentElement?.getAttribute("lang") || document.documentElement?.lang : "") ||
    (typeof navigator !== "undefined" ? navigator.language : "") ||
    "";
  return /^zh/i.test(lang.trim());
}

/** Normalize a list of connector names: strip leading `@`, collapse whitespace, deduplicate case-insensitively. */
export function normalizeConnectorList(raw: readonly string[] | null | undefined): string[] {
  if (!Array.isArray(raw)) return [];
  return mergeDiscoveredConnectors([], raw);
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
  const re = new RegExp(`(?:^|[\\s(\\[{"'«“‘（【])@${escapeRegExp(clean)}(?=$|[\\s,.;:!?()\\[\\]{}<>/"'，。！？；：、】）])`, "i");
  return re.test(rawText);
}

/** Prepend missing `@Connector` mentions to `rawText` while preserving the user's message and avoiding duplicates. */
export function formatMessageWithConnectors(
  rawText: string,
  connectors: readonly string[],
  existingChips: readonly string[] = [],
): string {
  const list = normalizeConnectorList(connectors);
  if (!list.length) return rawText;
  const missing = list.filter((c) => !hasConnectorMention(rawText, c, existingChips));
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
  gemini: Pick<GeminiApi, "editorText" | "setEditorText">;
  root?: ParentNode;
  checkVisible?: (el: Element) => boolean;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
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
  gemini,
  root = document,
  checkVisible = isVisible,
  sleepFn = sleep,
  nowFn = Date.now,
}: LexicalBindOptions): Promise<{ usedChips: boolean; boundCount: number }> {
  const waitUntil = async (pred: () => boolean, timeoutMs: number, intervalMs = 30): Promise<boolean> => {
    if (pred()) return true;
    const deadline = nowFn() + timeoutMs;
    while (nowFn() < deadline) {
      await sleepFn(intervalMs);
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

  const preserveExistingChips = existingChips.length > 0;
  if (!preserveExistingChips) {
    await clearEditor();
  }

  let boundCount = 0;
  let hadFailedTrigger = false;
  for (const name of missing) {
    const curText = gemini.editorText();
    const shouldAppend = preserveExistingChips || boundCount > 0 || normEditorText(curText).length > 0;
    const trigger = shouldAppend && curText.length > 0 && !/\s$/.test(curText) ? " @" : "@";
    const chipsBefore = readEditorChipNames(editor).length;

    gemini.setEditorText(trigger, shouldAppend, { skipPaste: true });
    await waitUntil(
      () =>
        !!findMentionItemForConnector(root, name, checkVisible) ||
        isAnyMentionPopupVisible(root, checkVisible),
      850,
      25,
    );

    let match = findMentionItemForConnector(root, name, checkVisible);
    if (!match && isAnyMentionPopupVisible(root, checkVisible)) {
      gemini.setEditorText(name, true, { skipPaste: true });
      await waitUntil(() => !!findMentionItemForConnector(root, name, checkVisible), 380, 30);
      match = findMentionItemForConnector(root, name, checkVisible);
    }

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
        400,
        30,
      );
      const namesAfter = readEditorChipNames(editor);
      if (namesAfter.length > chipsBefore || namesAfter.some((c) => c.toLowerCase() === targetLower)) {
        boundCount++;
        continue;
      }
    }

    hadFailedTrigger = true;
    dismissPopup();
    break;
  }

  if (boundCount === missing.length && boundCount > 0 && !hadFailedTrigger) {
    dismissPopup();
    if (!preserveExistingChips && raw.trim()) {
      const expectedRaw = normEditorText(raw);
      if (!normEditorText(gemini.editorText()).includes(expectedRaw)) {
        const curRawText = editor.textContent ?? gemini.editorText();
        const sep = !curRawText || /\s$/.test(curRawText) ? "" : " ";
        const suffix = `${sep}${raw}`;
        gemini.setEditorText(suffix, true);
        const okAppend = await waitUntil(() => normEditorText(gemini.editorText()).includes(expectedRaw), 450, 30);
        if (!okAppend && !normEditorText(gemini.editorText()).includes(expectedRaw)) {
          gemini.setEditorText(suffix, true, { skipPaste: true });
          await waitUntil(() => normEditorText(gemini.editorText()).includes(expectedRaw), 350, 30);
        }
      }
    }
    return { usedChips: true, boundCount };
  }

  // Fallback: no popup matched (e.g. custom/offline connector) -> verified plain-text Lexical write.
  dismissPopup();
  const expanded = formatMessageWithConnectors(raw, missing, existingChips);
  const expectedExpanded = normEditorText(expanded);
  const expectedRaw = normEditorText(raw);
  const editorMatchesExpanded = () => {
    const cur = normEditorText(gemini.editorText());
    if (cur === expectedExpanded) return true;
    const chipsNow = readEditorChipNames(editor);
    return (
      missing.every((c) => hasConnectorMention(cur, c, chipsNow)) &&
      (!expectedRaw || cur.includes(expectedRaw))
    );
  };
  if (!(await clearEditor())) {
    await clearEditor();
  }
  gemini.setEditorText(expanded);
  const okPaste = await waitUntil(editorMatchesExpanded, 500, 30);
  if (!okPaste && !editorMatchesExpanded()) {
    if (!(await clearEditor())) {
      await clearEditor();
    }
    gemini.setEditorText(expanded, false, { skipPaste: true });
    await waitUntil(editorMatchesExpanded, 400, 30);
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
  updated: "2026-12-15",
  dependencies: ["gemini", "chatBar", "ui"],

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
      .ggpp-ac-option-row {
        display: flex;
        align-items: center;
        gap: 10px;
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
      .ggpp-ac-option-icon img.ggpp-ci-icon-adaptive {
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
    `);

    let assigned = await ctx.data.get<Record<string, string[]>>("assigned", {});
    let catalog = normalizeConnectorList(await ctx.data.get<string[]>("catalog", []));
    let manualCatalog = normalizeConnectorList(await ctx.data.get<string[]>("manualCatalog", []));
    let paused = !!(await ctx.data.get<boolean>("paused", false));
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
      }
    });

    const getIconLookupContext = (): ConnectorIconLookupContext => {
      const bm = ctx.tryUse<BetterMentionsApi>("betterMentions");
      const ci = ctx.tryUse<ConnectorIconsApi>("connectorIcons");
      return {
        getCustomIcon: bm?.getCustomIcon ? (n) => bm.getCustomIcon(n) : undefined,
        customIcons: bm?.listCustomIcons ? bm.listCustomIcons() : fallbackMentionState.icons,
        getNativeIconUrl: (n) => bm?.getNativeIconUrl?.(n) ?? ci?.getNativeIconUrl?.(n) ?? null,
        nativeIcons: ci?.listNativeIcons?.() ?? bm?.listNativeIcons?.() ?? undefined,
        isDark: gemini.theme() === "dark",
      };
    };

    const saveAssigned = () => ctx.data.set("assigned", assigned);
    const saveCatalog = () => ctx.data.set("catalog", catalog);
    const saveManualCatalog = () => ctx.data.set("manualCatalog", manualCatalog);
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

    const keyFor = () => gemini.route().conversationId ?? "new";
    const selectedFor = (key: string) => normalizeConnectorList(assigned[key]);

    // ---------- composer chatBar button (left of usageDisplay) ----------

    ctx.cleanup(
      bar.register({
        id: "autoConnectors",
        icon: I.plug,
        order: AUTO_CONNECTORS_CHATBAR_ORDER,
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
        onClick: () => openPicker(keyFor()),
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
          if (liveBtn?.matches?.(":hover") && typeof PointerEvent === "function") {
            liveBtn.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
          }
        } catch {
          /* ignore in non-browser test stubs */
        }
      },
      { capture: true, signal: ctx.signal },
    );

    const setSelectedFor = (key: string, next: readonly string[]) => {
      const clean = normalizeConnectorList(next);
      if (clean.length) assigned[key] = clean;
      else delete assigned[key];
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
      const next = mergeDiscoveredConnectors(manualCatalog, liveInstalled);
      const same = next.length === catalog.length && next.every((v, i) => v === catalog[i]);
      if (!same) {
        catalog = next;
        void saveCatalog();
      }
    };

    const removeCatalogItem = (name: string) => {
      const target = name.trim().toLowerCase();
      const nextCat = catalog.filter((c) => c.toLowerCase() !== target);
      if (nextCat.length !== catalog.length) {
        catalog = nextCat;
        void saveCatalog();
      }
      const nextManual = manualCatalog.filter((c) => c.toLowerCase() !== target);
      if (nextManual.length !== manualCatalog.length) {
        manualCatalog = nextManual;
        void saveManualCatalog();
      }
    };

    const discoverNow = () => {
      const edText = (gemini.editorText() ?? "").trim();
      const isFiltering = /(?:^|\s)@[^\s@]+$/.test(edText);
      const popupSnap = extractInstalledConnectorsFromMentionPopups(document);
      if (popupSnap.hasOpenConnectorsPopup && popupSnap.connectors.length > 0 && !isFiltering) {
        replaceDiscoveredCatalog(popupSnap.connectors);
        return;
      }
      const found = extractConnectorsFromDom(document);
      if (found.length) mergeCatalog(found);
    };

    const knownSidebarIds = new Set<string>();
    const refreshSidebarIds = () => {
      for (const id of readSidebarConversations(document, gemini.SEL).byId.keys()) knownSidebarIds.add(id);
    };
    refreshSidebarIds();
    discoverNow();

    ctx.on("gemini:route", ({ route, prev }) => {
      if (
        prev.conversationId === null &&
        route.conversationId &&
        assigned.new?.length &&
        !knownSidebarIds.has(route.conversationId)
      ) {
        assigned[route.conversationId] = normalizeConnectorList(assigned.new);
        delete assigned.new;
        void saveAssigned();
      }
      refreshSidebarIds();
      if (route.conversationId) knownSidebarIds.add(route.conversationId);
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

    function applyConnectors(
      rawText: string,
      conversationKey = keyFor(),
      existingChips = readEditorChipNames(gemini.editor()),
    ): string {
      if (paused) return rawText;
      const list = selectedFor(conversationKey);
      if (!list.length) return rawText;
      return formatMessageWithConnectors(rawText, list, existingChips);
    }

    ctx.provide("autoConnectors", {
      getForConversation: (k = keyFor()) => selectedFor(k),
      apply: applyConnectors,
    } satisfies AutoConnectorsApi);

    let bypass = false;
    let inFlight = false;
    let sendSeq = 0;
    let userInputSeq = 0;

    function computePendingRewrite() {
      if (paused || bypass || inFlight) return null;
      if (document.documentElement.dataset.ggppCiSending === "1") return null;
      const list = selectedFor(keyFor());
      if (!list.length) return null;
      if (gemini.isGenerating() && !isActionableSendButton(gemini.sendButton())) return null;
      const rawDraft = gemini.editorText();
      if (!rawDraft.trim()) return null;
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
      if (gemini.isGenerating() && !isActionableSendButton(gemini.sendButton())) return false;
      const plan = computePendingRewrite();
      if (!plan) return false;
      const { rawDraft, convKey, raw, existingChips, missing, expanded } = plan;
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
      const quoteBeforeSend = hadNativeQuote ? readComposerNativeQuote(compBefore) : "";
      const hadAttachmentsBefore = composerHasStagedAttachments(compBefore);
      const contentUsers = () =>
        gemini.qa(gemini.SEL.userQuery).filter((u) => gemini.hasUserPromptContent(u));
      const prevUsers = contentUsers();
      const prevUserCount = prevUsers.length;
      const prevLastUser = prevUsers[prevUsers.length - 1] ?? null;
      const wasGeneratingBefore = gemini.isGenerating();
      const ed = gemini.editor();
      const isLexical =
        !!ed?.hasAttribute?.("data-lexical-editor") ||
        (ed?.getAttribute?.("data-test-id") === "prompt-input" && !!ed?.closest?.("[data-chat-composer-dock]"));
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
      const hasSendBeenAccepted = () =>
        (!hasEditorText() && !hasResidualAttachments()) ||
        hasNewSubmittedTurn() ||
        (!wasGeneratingBefore && gemini.isGenerating());
      if (!ed) {
        gemini.setEditorText(expanded);
      }
      void (async () => {
        try {
          if (ed) {
            await bindLexicalConnectors({
              editor: ed,
              raw,
              missing,
              existingChips,
              gemini,
            });
          }
          // Let Quill's MutationObserver and Angular's FormControl ingest the updated text before clicking Send.
          await sleep(80);
          const end = Date.now() + 2000;
          while (Date.now() < end && !isActionableSendButton(gemini.sendButton())) {
            await sleep(40);
          }
          delete document.documentElement.dataset.ggppRewriting;
          bypass = true;
          document.documentElement.dataset.ggppAcSending = "1";
          const clicked = gemini.send();
          let accepted = false;
          if (clicked) {
            const clickAcceptEnd = Date.now() + (isLexical ? 1100 : 650);
            while (Date.now() < clickAcceptEnd && !hasSendBeenAccepted()) {
              await sleep(25);
            }
            accepted = hasSendBeenAccepted();
          }
          // Only dispatch synthetic Enter fallback if the Send button is still actionable (not already
          // morphed to Stop or busy awaiting async `resetAfterSend()`), so we never invalidate
          // Neon Island's deferred `snapshotToken`.
          if (!accepted && isLexical && ed && (!clicked || isActionableSendButton(gemini.sendButton()))) {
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
          const sent = accepted;
          if (!sent) {
            if (sendSeq === mySeq && keyFor() === convKey && !hasSendBeenAccepted()) {
              if (hasEditorText()) {
                gemini.setEditorText("");
                const clearEnd = Date.now() + 500;
                while (Date.now() < clearEnd && hasEditorText()) {
                  await sleep(30);
                }
              }
              if (!hasSendBeenAccepted()) {
                gemini.setEditorText(rawDraft);
                if (isLexical) {
                  const expectedDraft = normEditorText(rawDraft);
                  const restoreEnd = Date.now() + 320;
                  while (Date.now() < restoreEnd && normEditorText(gemini.editorText()) !== expectedDraft) {
                    await sleep(25);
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
            const acceptEnd = Date.now() + 950;
            while (Date.now() < acceptEnd && (hasEditorText() || hasResidualAttachments())) {
              await sleep(25);
            }
            // If Gemini accepted the send (including live Steer while generating) yet left residual
            // text or mention chips in the composer, wipe it cleanly as long as the user hasn't typed.
            if (
              sendSeq === mySeq &&
              keyFor() === convKey &&
              userInputSeq === myInputSeq &&
              hasEditorText()
            ) {
              for (
                let attempt = 0;
                attempt < 3 &&
                sendSeq === mySeq &&
                keyFor() === convKey &&
                userInputSeq === myInputSeq &&
                hasEditorText();
                attempt++
              ) {
                gemini.setEditorText("");
                const wipeEnd = Date.now() + 200;
                while (Date.now() < wipeEnd && hasEditorText()) {
                  await sleep(25);
                }
              }
            }
            const dismissResidualQuote = () => {
              if (sendSeq !== mySeq || hasEditorText()) return;
              const compNow = gemini.composer();
              if (!findComposerNativeQuoteEl(compNow)) return;
              if (quoteBeforeSend && readComposerNativeQuote(compNow) !== quoteBeforeSend) return;
              clearComposerNativeQuote(compNow);
              gemini.blurComposer?.();
            };
            if (hadNativeQuote) {
              dismissResidualQuote();
            }
            if (!hasEditorText()) {
              collapseIslandComposerPill(gemini.editor());
            }
            const collapseEnd = Date.now() + 420;
            while (Date.now() < collapseEnd && !hasEditorText() && gemini.isComposerExpandedEmpty?.()) {
              collapseIslandComposerPill(gemini.editor());
              await sleep(20);
            }
            gemini.blurComposer?.();
            await waitPaintFrame();
            endSilent?.();
            // Guard against late Lexical reconciliation or delayed popup clicks re-inserting text/chips after unmasking.
            window.setTimeout(() => {
              if (sendSeq !== mySeq || keyFor() !== convKey || userInputSeq !== myInputSeq) return;
              if (hasEditorText()) {
                gemini.setEditorText("");
                gemini.blurComposer?.();
              }
            }, 220);
            if (hadNativeQuote) {
              await sleep(60);
              dismissResidualQuote();
              window.setTimeout(dismissResidualQuote, 240);
              window.setTimeout(dismissResidualQuote, 600);
            }
          }
        } finally {
          endSilent?.();
          delete document.documentElement.dataset.ggppRewriting;
          delete document.documentElement.dataset.ggppAcSending;
          bypass = false;
          inFlight = false;
        }
      })();
      return true;
    }

    document.addEventListener(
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
        if (
          e.key !== "Enter" ||
          e.shiftKey ||
          e.altKey ||
          e.isComposing ||
          e.keyCode === 229 ||
          !gemini.editor()?.contains(e.target as Node) ||
          isAnyMentionPopupVisible(document)
        ) {
          return;
        }
        intercept(e);
      },
      { capture: true, signal: ctx.signal },
    );

    // Block Neon Island's `onSendPointerDown` speculative pre-send on `[data-test-id="send-button"]`
    // before `click` fires whenever AutoConnectors will intercept and rewrite the prompt; otherwise
    // `onSendPointerDown` dispatches the unexpanded prompt prematurely, morphs Send into Stop, and
    // skips `<form onSubmit>` -> `resetAfterSend()` (leaving images, 2-line pill, and persisted drafts).
    const suppressSpeculativeSendPointer = (e: MouseEvent) => {
      if (!e.isTrusted || e.button !== 0 || e.defaultPrevented) return;
      const btn = eventElement(e.target)?.closest?.<HTMLElement>(gemini.SEL.sendButton);
      if (!btn || !isActionableSendButton(btn)) return;
      if (!computePendingRewrite()) return;
      e.stopPropagation();
      e.stopImmediatePropagation();
    };
    document.addEventListener("pointerdown", suppressSpeculativeSendPointer, { capture: true, signal: ctx.signal });
    document.addEventListener("mousedown", suppressSpeculativeSendPointer, { capture: true, signal: ctx.signal });

    document.addEventListener(
      "click",
      (e) => {
        const btn = eventElement(e.target)?.closest?.<HTMLElement>(gemini.SEL.sendButton);
        if (btn && isActionableSendButton(btn)) intercept(e);
      },
      { capture: true, signal: ctx.signal },
    );

    // ---------- per-conversation picker modal ----------

    function openPicker(key: string) {
      discoverNow();
      const zh = isZhLocale();
      const body = h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } });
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
      const list = h("div", { style: { display: "flex", flexDirection: "column", gap: "4px", maxHeight: "260px", overflowY: "auto" } });
      const input = h("input", {
        class: "ggpp-input",
        type: "text",
        placeholder: zh ? "输入连接器名称（如 Webcodex）" : "Add connector name (e.g. Webcodex)",
        style: { flex: "1" },
      }) as HTMLInputElement;

      const addFromInput = () => {
        const clean = input.value.replace(/^@+/, "").replace(/\s+/g, " ").trim();
        if (!clean) return;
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

      const footer = h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" } });

      const draw = () => {
        const selected = selectedFor(key);
        const selectedKeys = new Set(selected.map((c) => c.toLowerCase()));
        const hiddenKeys = new Set(fallbackMentionState.hidden.map((k) => k.trim().toLowerCase()));
        const visibleCatalog = catalog.filter(
          (name) => selectedKeys.has(name.toLowerCase()) || !hiddenKeys.has(name.toLowerCase()),
        );
        const options = mergeDiscoveredConnectors(selected, visibleCatalog);

        if (!options.length) {
          list.replaceChildren(
            h(
              "p",
              { class: "ggpp-muted", style: { margin: "4px 0" } },
              zh
                ? "暂未发现连接器。可在输入框输入 @ 打开列表自动识别，或在上方手动添加。"
                : "No connectors discovered yet. Type @ in the composer to auto-detect, or add one above.",
            ),
          );
        } else {
          const iconLookup = getIconLookupContext();
          list.replaceChildren(
            ...options.map((name) => {
              const active = selectedKeys.has(name.toLowerCase());
              const resolvedIcon = resolveConnectorIcon(name, iconLookup);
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
                      "data-ggpp-tooltip": zh ? "从列表移除" : "Remove from list",
                      "data-ggpp-tooltip-pos": "above",
                      "aria-label": zh ? `从列表移除 ${name}` : `Remove ${name} from list`,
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
              return h(
                "button",
                {
                  class: "ggpp-menu-item ggpp-ac-option-row",
                  type: "button",
                  onclick: () => {
                    const next = active
                      ? selected.filter((c) => c.toLowerCase() !== name.toLowerCase())
                      : [...selected, name];
                    setSelectedFor(key, next);
                    draw();
                  },
                },
                iconWrap,
                h("span", { style: { flex: "1", textAlign: "left" } }, `@${name}`),
                active ? icon(I.check, 16) : removeBtn,
              );
            }),
          );
        }

        const footerNodes: Node[] = [
          h(
            "span",
            { class: "ggpp-field-desc", style: { margin: "0" } },
            zh
              ? `仅对当前对话生效（已选 ${selected.length} 个）`
              : `Current chat only (${selected.length} selected)`,
          ),
        ];
        if (selected.length > 0) {
          footerNodes.push(
            ui.button(
              zh ? "清空" : "Clear",
              () => {
                setSelectedFor(key, []);
                draw();
              },
              "ghost",
            ),
          );
        }
        footer.replaceChildren(...footerNodes);
      };

      draw();
      body.append(addRow, list, footer);

      ui.modal({
        title: zh ? "当前对话自动连接器" : "Auto connectors for this chat",
        icon: I.plug,
        width: 400,
        content: body,
      });
    }

  },
});
