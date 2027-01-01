import { definePlugin } from "../../shims/types";
import { h, isStreamingOrEditorNode } from "../../../../src/lib/dom";
import { preserveBottomPin } from "../gemini/scrollPin";
import { I } from "../../../../src/lib/icons";
import { extractConnectorsFromDom, mergeDiscoveredConnectors } from "../autoConnectConnector";
import type { AutoConnectorsApi } from "../autoConnectors";
import type { BetterMentionsApi } from "../betterMentions";
import { MENTION_POPUP_SEL } from "../betterMentions/dom";
import {
  emptyMentionState,
  normalizeMentionKey,
  normalizeMentionState,
  sanitizeIconUrl,
  type MentionState,
} from "../betterMentions/store";
import type { GeminiApi } from "../gemini";
import {
  BUILTIN_CONNECTOR_NAMES,
  isInsideUnsafeAncestor,
  normalizeConnectorName,
  resolveConnectorIcon,
  tokenizeConnectorMentions,
  type ConnectorIconLookupContext,
  type ResolvedConnectorIcon,
} from "./registry";
import {
  extractNativeConnectorIconsFromDom,
  renderResolvedConnectorIcon,
} from "./render";

export interface ConnectorIconsApi {
  getNativeIconUrl(name: string): string | null;
  listNativeIcons(): Record<string, string>;
  resolveIcon?(name: string, toolId?: string): ResolvedConnectorIcon;
  renderIcon?(name: string, opts?: { size?: number; toolId?: string }): HTMLElement | null;
  getKnownConnectors?(): string[];
  isEnabled?(): boolean;
  getRevision?(): number;
}

const BADGE_CLASS = "ggpp-ci-badge";
const CHIP_ICON_CLASS = "ggpp-ci-chip-icon";
const CHIP_NATIVE_CLASS = "ggpp-ci-chip-native";
const CHIP_ENHANCED_CLASS = "ggpp-ci-chip-enhanced";
const CARD_ICON_CLASS = "ggpp-ci-card-icon";
const CARD_TOOL_ICON_CLASS = "ggpp-ci-card-tool-icon";
const CARD_TITLE_CLASS = "ggpp-ci-card-title";
const CARD_NATIVE_LOGO_HIDDEN_CLASS = "ggpp-ci-card-native-logo-hidden";
const COMPACT_ROOT_CLASS = "ggpp-ci-compact";
const STANDALONE_ROW_ROOT_CLASS = "ggpp-ci-standalone-row";
const ADAPTIVE_CLASS = "ggpp-ci-icon-adaptive";
const NATIVE_CHIP_SEL =
  "[data-at-mention-chip], [data-mention-tool-name], .query-mention-chip, [data-mention-name], .mention-chip";
const EXPLICIT_CONFIRMATION_CARD_SEL =
  "[data-testid='vega-consent-bubble'], [data-vega-card-slot='consent-card'], [data-testid='tool-consent-tombstone'], [data-test-id='generic-action-card'], [data-testid*='consent-card' i], [data-test-id*='consent-card' i], [data-testid*='tool-confirmation' i], [data-test-id*='tool-confirmation' i], tool-confirmation, mcp-tool-confirmation, extension-confirmation";
const CONSENT_BUTTON_SCOPE_SEL =
  "model-response button, model-response [role='button'], [data-test-id='model-response'] button, [data-test-id='model-response'] [role='button'], [data-testid='model-response'] button, [data-testid='model-response'] [role='button'], [data-testid='latest-turn-exchange'] button, [data-testid='latest-turn-exchange'] [role='button'], [data-vega-turn-key] button, [data-vega-turn-key] [role='button'], .conversation-container button, .conversation-container [role='button'], infinite-scroller button, article button";
const EXCLUDED_CHIP_ANCESTOR_SEL =
  "input-container, input-area-v2, [data-chat-composer-dock], #at-mentions-v2-panel, .at-mentions-v2-panel, .at-mentions-menu-redesign-panel, at-mentions-menu, at-mention-menu, mention-menu, top-bar-actions, [data-testid='chat-mobile-header'], side-navigation-content, [data-sidenav-island-root], modular-zero-state";
const MO_SKIP_ANCESTOR_SEL =
  "input-container, input-area-v2, [data-chat-composer-dock], [data-lexical-editor], .ql-editor, rich-textarea, #ggpp-layer, .ggpp-nav-rail, [data-ggpp-own]";

const CONSENT_ACTION_BUTTON_RE =
  /^(?:allow|allow once|always allow|allow for this chat|don['’]t allow|deny|允许|允许一次|始终允许|允许本次对话|不允许|允許|允許一次|始終允許|一律允許|允許本次對話|不允許)$/i;
const CONSENT_PERMISSIONS_LINK_RE =
  /^(?:view permissions?|review permissions?|manage permissions?|learn about (?:the )?risks?|learn more|查看权限|查看權限|檢視權限|管理权限|管理權限|了解相关风险|瞭解相關風險|了解風險)$/i;
const CONSENT_PROMPT_TEXT_RE =
  /(?:allow gemini to (?:use|share)|要允许\s*gemini\s*(?:使用|共享)|要允許\s*gemini\s*(?:使用|共享)|共享信息来完成任务|共享資訊來完成任務|share info(?:rmation)? to complete|请审核你认为可能敏感的操作和信息|請審核你認為可能敏感的操作和資訊|review actions and info|在此应用上执行操作|在此應用程式上執行操作|without asking again|无需再询问|無需再詢問)/i;
const CARD_TOOL_ROW_TEXT_RE = /(?:^|[\s•·])(?:工具|tools?)\s*[：:]/i;
const CARD_UI_NOISE_TEXT_RE =
  /^(?:keyboard_arrow_down|keyboard_arrow_up|expand_more|expand_less|chevron_right|chevron_left|chevron_down|chevron_up|info|cancel|close|check|check_circle|error|warning|more_vert|more_horiz|open_in_new|lock|shield)$/i;

const DEFAULT_USER_TEXT_SEL =
  ":is([data-testid='user-prompt-content'], [data-test-id='user-prompt-content'], .query-text)";
const COALESCED_ROW_ATTR = "data-ggpp-ci-row";
const COLLAPSED_BR_ATTR = "data-ggpp-ci-br-collapse";
const ROW_BREAK_CLASS = "ggpp-ci-row-break";
const ROW_BREAK_ATTR = "data-ggpp-ci-row-break";
const ROW_BREAK_TRIM_SPACE_ATTR = "data-ggpp-ci-trim-space";

function isRowBreakElement(el: Element | null | undefined): boolean {
  if (!el) return false;
  return Boolean(el.classList?.contains(ROW_BREAK_CLASS) || el.hasAttribute?.(ROW_BREAK_ATTR));
}

function isConnectorDisplayElement(el: Element): boolean {
  if (!el || isRowBreakElement(el)) return false;
  if (el.classList?.contains(BADGE_CLASS) || el.classList?.contains(CHIP_ENHANCED_CLASS)) return true;
  return Boolean(el.matches?.(NATIVE_CHIP_SEL));
}

type InlineBlockToken =
  | { kind: "connector"; el: Element }
  | { kind: "br"; el: Element }
  | { kind: "other"; node: Node };

function collectBlockInlineTokens(block: Element): InlineBlockToken[] {
  const tokens: InlineBlockToken[] = [];
  const walk = (parent: Node) => {
    for (const child of Array.from(parent.childNodes ?? [])) {
      if (child.nodeType === 3) {
        if ((child.textContent ?? "").trim()) tokens.push({ kind: "other", node: child });
        continue;
      }
      if (child.nodeType !== 1) continue;
      const cEl = child as Element;
      if (isRowBreakElement(cEl)) continue;
      if (isConnectorDisplayElement(cEl)) {
        tokens.push({ kind: "connector", el: cEl });
        continue;
      }
      const tag = (cEl.tagName ?? "").toUpperCase();
      if (tag === "BR") {
        if (cEl.getAttribute?.(COLLAPSED_BR_ATTR) !== "1") {
          tokens.push({ kind: "br", el: cEl });
        }
        continue;
      }
      if (
        tag === "CODE" ||
        tag === "PRE" ||
        tag === "IMG" ||
        tag === "SVG" ||
        tag === "TABLE" ||
        tag === "UL" ||
        tag === "OL" ||
        tag === "BLOCKQUOTE"
      ) {
        tokens.push({ kind: "other", node: cEl });
        continue;
      }
      const beforeLen = tokens.length;
      walk(cEl);
      if (tokens.length === beforeLen && (cEl.textContent ?? "").trim()) {
        tokens.push({ kind: "other", node: cEl });
      }
    }
  };
  walk(block);
  return tokens;
}

function classifyUserPromptBlock(block: Element): "only" | "lead" | "plain" {
  const items = collectBlockInlineTokens(block).filter((t) => t.kind !== "br");
  if (!items.length) return "plain";
  if (items.every((t) => t.kind === "connector")) return "only";
  if (items[0].kind === "connector") return "lead";
  return "plain";
}

function inspectLeadingConnectorRun(block: Element): {
  lastConnector: Element | null;
  leadCount: number;
  hasTrailingContent: boolean;
  nextIsNativeBreak: boolean;
} {
  const tokens = collectBlockInlineTokens(block);
  let leadCount = 0;
  let lastConnector: Element | null = null;
  while (leadCount < tokens.length && tokens[leadCount].kind === "connector") {
    lastConnector = (tokens[leadCount] as { kind: "connector"; el: Element }).el;
    leadCount++;
  }
  if (!leadCount || !lastConnector) {
    return { lastConnector: null, leadCount: 0, hasTrailingContent: false, nextIsNativeBreak: false };
  }
  const rest = tokens.slice(leadCount);
  const hasTrailingContent = rest.some((t) => t.kind === "other");
  const nextIsNativeBreak = rest[0]?.kind === "br";
  return { lastConnector, leadCount, hasTrailingContent, nextIsNativeBreak };
}

function createStandaloneRowBreakNode(anchor: Element): HTMLElement | null {
  const doc =
    (anchor as HTMLElement).ownerDocument ??
    (typeof document !== "undefined" ? document : null);
  if (!doc || typeof doc.createElement !== "function") return null;
  const span = doc.createElement("span");
  span.className = ROW_BREAK_CLASS;
  span.setAttribute(ROW_BREAK_ATTR, "1");
  span.setAttribute("data-ggpp-own", "1");
  span.setAttribute("aria-hidden", "true");
  return span;
}

function clearStandaloneBreaksInBlock(block: ParentNode): void {
  const breaks = Array.from(block.querySelectorAll?.(`[${ROW_BREAK_ATTR}]`) ?? []);
  for (const brk of breaks) {
    (brk as HTMLElement).remove?.();
  }
}

function syncStandaloneBreakInBlock(block: Element, shouldBreak: boolean): void {
  if (!shouldBreak) {
    clearStandaloneBreaksInBlock(block);
    return;
  }
  const info = inspectLeadingConnectorRun(block);
  if (!info.lastConnector || !info.hasTrailingContent || info.nextIsNativeBreak) {
    clearStandaloneBreaksInBlock(block);
    return;
  }
  const anchor = info.lastConnector;
  const syncTrimAttr = (brkEl: Element) => {
    const afterBrk = brkEl.nextSibling;
    const hasLeadAsciiSpace =
      afterBrk?.nodeType === 3 && /^[ \t]/.test(afterBrk.textContent ?? "");
    if (hasLeadAsciiSpace) {
      if (brkEl.getAttribute(ROW_BREAK_TRIM_SPACE_ATTR) !== "1") {
        brkEl.setAttribute(ROW_BREAK_TRIM_SPACE_ATTR, "1");
      }
    } else if (brkEl.hasAttribute?.(ROW_BREAK_TRIM_SPACE_ATTR)) {
      brkEl.removeAttribute(ROW_BREAK_TRIM_SPACE_ATTR);
    }
  };
  const nextSib = anchor.nextSibling as Element | null;
  if (nextSib && nextSib.nodeType === 1 && isRowBreakElement(nextSib)) {
    const allBreaks = Array.from(block.querySelectorAll?.(`[${ROW_BREAK_ATTR}]`) ?? []);
    for (const brk of allBreaks) {
      if (brk !== nextSib) (brk as HTMLElement).remove?.();
    }
    syncTrimAttr(nextSib);
    return;
  }
  clearStandaloneBreaksInBlock(block);
  const breakEl = createStandaloneRowBreakNode(anchor);
  if (!breakEl) return;
  if (typeof (anchor as HTMLElement).after === "function") {
    (anchor as HTMLElement).after(breakEl);
  } else if (anchor.parentNode) {
    anchor.parentNode.insertBefore(breakEl, anchor.nextSibling);
  }
  syncTrimAttr(breakEl);
}

function collapseConnectorLineBreaksIn(container: ParentNode): void {
  const brs = Array.from(container.querySelectorAll?.<HTMLElement>("br") ?? []);
  for (const br of brs) {
    let prev: Node | null = br.previousSibling;
    while (
      prev &&
      ((prev.nodeType === 3 && !(prev.textContent ?? "").trim()) ||
        (prev.nodeType === 1 && isRowBreakElement(prev as Element)))
    ) {
      prev = prev.previousSibling;
    }
    let next: Node | null = br.nextSibling;
    while (
      next &&
      ((next.nodeType === 3 && !(next.textContent ?? "").trim()) ||
        (next.nodeType === 1 && isRowBreakElement(next as Element)))
    ) {
      next = next.nextSibling;
    }
    const betweenConnectors =
      prev?.nodeType === 1 &&
      next?.nodeType === 1 &&
      isConnectorDisplayElement(prev as Element) &&
      isConnectorDisplayElement(next as Element);
    if (betweenConnectors) {
      if (br.getAttribute(COLLAPSED_BR_ATTR) !== "1") {
        br.setAttribute(COLLAPSED_BR_ATTR, "1");
      }
    } else if (br.hasAttribute?.(COLLAPSED_BR_ATTR)) {
      br.removeAttribute(COLLAPSED_BR_ATTR);
    }
  }
}

/**
 * Coalesce split leading `@Connector` rows inside sent user-prompt bubbles without reparenting
 * React 19 DOM nodes, and (by default when `standaloneRow` is true) place the leading connector
 * icon row on its own standalone top line above the message text.
 */
export function coalesceSplitConnectorRowsIn(
  root: ParentNode,
  userTextSel: string = DEFAULT_USER_TEXT_SEL,
  standaloneRow = true,
): void {
  if (!root) return;
  const rootEl = root as Element;
  const matched = Array.from(root.querySelectorAll?.<HTMLElement>(userTextSel) ?? []);
  const containers: HTMLElement[] =
    matched.length > 0
      ? matched
      : typeof rootEl.matches === "function" && rootEl.matches(userTextSel)
        ? [root as HTMLElement]
        : [];

  for (const container of containers) {
    collapseConnectorLineBreaksIn(container);
    const blocks = Array.from(container.children ?? []).filter((el): el is HTMLElement => {
      const tag = (el.tagName ?? "").toUpperCase();
      return tag === "P" || tag === "DIV";
    });
    if (!blocks.length) {
      syncStandaloneBreakInBlock(container, standaloneRow);
      continue;
    }

    const kinds = blocks.map((b) => classifyUserPromptBlock(b));
    const desired = new Array<"" | "cont" | "join">(blocks.length).fill("");
    for (let i = 0; i + 1 < blocks.length; i++) {
      if (kinds[i] === "only" && (kinds[i + 1] === "only" || kinds[i + 1] === "lead")) {
        desired[i] = "cont";
        desired[i + 1] = "join";
      }
    }

    for (let i = 0; i < blocks.length; i++) {
      const want = desired[i];
      const cur = blocks[i].getAttribute(COALESCED_ROW_ATTR) ?? "";
      if (want) {
        if (cur !== want) blocks[i].setAttribute(COALESCED_ROW_ATTR, want);
      } else if (cur) {
        blocks[i].removeAttribute(COALESCED_ROW_ATTR);
      }
    }

    let breakBlockIdx = -1;
    if (standaloneRow) {
      let leadRunEnd = 0;
      while (leadRunEnd < blocks.length && kinds[leadRunEnd] === "only") {
        leadRunEnd++;
      }
      if (leadRunEnd < blocks.length && kinds[leadRunEnd] === "lead") {
        const info = inspectLeadingConnectorRun(blocks[leadRunEnd]);
        const isItemizedConnectorList =
          leadRunEnd === 0 &&
          blocks.length >= 2 &&
          kinds[1] === "lead" &&
          info.leadCount === 1;
        if (!isItemizedConnectorList && info.lastConnector && info.hasTrailingContent && !info.nextIsNativeBreak) {
          breakBlockIdx = leadRunEnd;
        }
      }
    }

    for (let i = 0; i < blocks.length; i++) {
      syncStandaloneBreakInBlock(blocks[i], i === breakBlockIdx);
    }
  }
}

export function clearCoalescedConnectorRowsIn(root: ParentNode = document): void {
  if (!root || typeof root.querySelectorAll !== "function") return;
  root.querySelectorAll(`[${COALESCED_ROW_ATTR}]`).forEach((el) => el.removeAttribute(COALESCED_ROW_ATTR));
  root.querySelectorAll(`[${COLLAPSED_BR_ATTR}]`).forEach((el) => el.removeAttribute(COLLAPSED_BR_ATTR));
  root.querySelectorAll(`[${ROW_BREAK_ATTR}]`).forEach((el) => (el as HTMLElement).remove?.());
}

export function extractNativeCardTitleText(el: Element): string {
  let out = "";
  for (const child of Array.from(el.childNodes ?? [])) {
    if (child.nodeType === 3) {
      out += child.textContent ?? "";
    } else if (child.nodeType === 1) {
      const cEl = child as Element;
      if (cEl.classList?.contains(CARD_ICON_CLASS) || cEl.hasAttribute?.("data-ggpp-own")) continue;
      out += cEl.textContent ?? "";
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

export interface ConfirmationCardCandidate {
  card: HTMLElement;
  verifiedConsent: boolean;
}

export function collectConfirmationCards(root: ParentNode): ConfirmationCardCandidate[] {
  const cardMap = new Map<HTMLElement, boolean>();
  const addCard = (el: HTMLElement, verified: boolean) => {
    if (el.closest?.(EXCLUDED_CHIP_ANCESTOR_SEL) || el.closest?.("#ggpp-layer")) return;
    cardMap.set(el, Boolean(cardMap.get(el) || verified));
  };

  for (const el of Array.from(root.querySelectorAll?.<HTMLElement>(EXPLICIT_CONFIRMATION_CARD_SEL) ?? [])) {
    const isGeneric = el.getAttribute?.("data-test-id") === "generic-action-card";
    const text = el.textContent ?? "";
    const verified = !isGeneric || CONSENT_PROMPT_TEXT_RE.test(text);
    addCard(el, verified);
  }

  const isDoc = typeof Document !== "undefined" && root instanceof Document;
  const btnSel = isDoc ? CONSENT_BUTTON_SCOPE_SEL : "button, [role='button']";
  const buttons = Array.from(root.querySelectorAll?.<HTMLElement>(btnSel) ?? []);
  for (const btn of buttons) {
    const btnText = (btn.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!btnText || btnText.length > 32 || !CONSENT_ACTION_BUTTON_RE.test(btnText)) continue;
    if (btn.closest?.(EXCLUDED_CHIP_ANCESTOR_SEL) || btn.closest?.("#ggpp-layer")) continue;

    let cur: HTMLElement | null = btn.parentElement;
    let chosen: HTMLElement | null = null;
    let chosenHasTitle = false;
    for (let depth = 0; depth < 14 && cur; depth++, cur = cur.parentElement) {
      const tag = (cur.tagName ?? "").toLowerCase();
      if (
        tag === "body" ||
        tag === "main" ||
        tag === "article" ||
        tag === "model-response" ||
        tag === "model-response-content" ||
        tag === "structured-content-container" ||
        tag === "message-content" ||
        cur.classList?.contains("markdown") ||
        cur.classList?.contains("markdown-main-panel") ||
        cur.classList?.contains("conversation-container") ||
        cur.classList?.contains("response-container") ||
        cur.classList?.contains("response-content") ||
        cur.getAttribute?.("data-testid") === "model-response" ||
        cur.getAttribute?.("data-test-id") === "model-response" ||
        cur.getAttribute?.("data-testid") === "latest-turn-exchange" ||
        cur.hasAttribute?.("data-vega-turn-key")
      ) {
        break;
      }
      if (cur.matches?.(EXPLICIT_CONFIRMATION_CARD_SEL)) {
        chosen = cur;
        chosenHasTitle = true;
        break;
      }
      const fullText = (cur.textContent ?? "").replace(/\s+/g, " ").trim();
      if (fullText.length > btnText.length + 6 && fullText.length <= 16000) {
        const hasPrompt = CONSENT_PROMPT_TEXT_RE.test(fullText);
        const innerBtns = Array.from(cur.querySelectorAll?.("button, [role='button']") ?? []);
        const btnCombinedLen = innerBtns.reduce((acc, b) => acc + ((b.textContent ?? "").trim().length), 0);
        if (hasPrompt || (innerBtns.length >= 2 && fullText.length > btnCombinedLen + 4)) {
          if (!chosen) {
            chosen = cur;
            chosenHasTitle = Boolean(findConfirmationCardTitleTarget(cur, true));
          } else if (!chosenHasTitle && findConfirmationCardTitleTarget(cur, true)) {
            // Upgrade from an inner body/footer wrapper (prompt + buttons only) to the outer Legacy Angular
            // card shell that also contains the top header row (e.g. `Tabbit MCP`).
            chosen = cur;
            chosenHasTitle = true;
          }
          if (chosen && chosenHasTitle && hasPrompt) {
            break;
          }
        }
      }
    }
    if (chosen) addCard(chosen, true);
  }

  // Deduplicate nested matches: prefer explicit card roots or innermost complete consent cards that carry a title.
  const entries = Array.from(cardMap.entries()).map(([card, verifiedConsent]) => ({ card, verifiedConsent }));
  return entries.filter(({ card, verifiedConsent }) => {
    const outerHasTitle = verifiedConsent ? Boolean(findConfirmationCardTitleTarget(card, true)) : false;
    return !entries.some(
      (other) =>
        other.card !== card &&
        other.verifiedConsent &&
        card.contains?.(other.card) &&
        (!outerHasTitle || Boolean(findConfirmationCardTitleTarget(other.card, true))) &&
        !card.matches?.("[data-testid='tool-consent-tombstone'], [data-test-id='generic-action-card']"),
    );
  });
}

export interface ConfirmationCardTitleTarget {
  titleEl: HTMLElement;
  connectorName: string;
  nativeLogoImg: HTMLImageElement | null;
  nativeLogoUrl: string | null;
}

export function findConfirmationCardTitleTarget(
  card: HTMLElement,
  verifiedConsent: boolean,
  knownNames: readonly string[] = [],
): ConfirmationCardTitleTarget | null {
  const existing = card.querySelector?.<HTMLElement>(`[data-ggpp-ci-card-title="1"]`) ?? null;
  if (existing) {
    const raw = extractNativeCardTitleText(existing) || existing.getAttribute("data-ggpp-ci-name") || "";
    const connectorName = normalizeConnectorName(raw);
    if (!connectorName) return null;
    const headerRow = existing.parentElement;
    const nativeLogoImg =
      headerRow?.querySelector?.<HTMLImageElement>(`:scope > img:not(.${ADAPTIVE_CLASS}):not([data-ggpp-own])`) ?? null;
    const nativeLogoUrl = nativeLogoImg
      ? sanitizeIconUrl((nativeLogoImg.getAttribute("src") ?? nativeLogoImg.src ?? "").trim())
      : null;
    return { titleEl: existing, connectorName, nativeLogoImg, nativeLogoUrl };
  }

  const allDescendants = Array.from(card.querySelectorAll?.<HTMLElement>("h1, h2, h3, h4, span, div, p, button, [role='button']") ?? []);
  let firstPromptOrBtn: HTMLElement | null = null;
  for (const el of allDescendants) {
    const tag = (el.tagName ?? "").toLowerCase();
    if (tag === "button" || el.getAttribute?.("role") === "button") {
      const bt = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      if (CONSENT_ACTION_BUTTON_RE.test(bt)) {
        firstPromptOrBtn = el;
        break;
      }
      continue;
    }
    const nonChildLeaf = Array.from(el.children ?? []).filter((c) => !c.classList?.contains(CARD_ICON_CLASS)).length === 0;
    if (nonChildLeaf) {
      const txt = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      if (txt && CONSENT_PROMPT_TEXT_RE.test(txt)) {
        firstPromptOrBtn = el;
        break;
      }
    }
  }

  const knownLower = new Set(knownNames.map((n) => normalizeConnectorName(n).toLowerCase()).filter(Boolean));
  const candidates = Array.from(card.querySelectorAll?.<HTMLElement>("h1, h2, h3, h4, span, div, p") ?? []);

  for (const el of candidates) {
    if (
      el.hasAttribute?.("data-ggpp-own") ||
      el.classList?.contains("ggpp-greeting") ||
      el.closest?.(`button, [role='button'], pre, code, svg, mat-icon, gem-icon, [data-ggpp-own], .ggpp-greeting, .${CARD_ICON_CLASS}, .${BADGE_CLASS}`)
    ) {
      continue;
    }
    const anchor = el.closest?.("a") as HTMLAnchorElement | null;
    if (anchor && card.contains?.(anchor)) {
      const anchorTxt = (anchor.textContent ?? "").replace(/\s+/g, " ").trim();
      if (CONSENT_PERMISSIONS_LINK_RE.test(anchorTxt)) continue;
      const parentTxt = (anchor.parentElement?.textContent ?? "").replace(/\s+/g, " ").trim();
      if (parentTxt.length > anchorTxt.length + 4) continue;
    }
    const nonOwnChildren = Array.from(el.children ?? []).filter(
      (c) =>
        !c.classList?.contains(CARD_ICON_CLASS) &&
        !c.hasAttribute?.("data-ggpp-own") &&
        ((c.textContent ?? "").trim().length > 0 || Boolean(c.querySelector?.("img, svg, button, [role='button']"))),
    );
    if (nonOwnChildren.length > 0) continue;

    if (
      firstPromptOrBtn &&
      firstPromptOrBtn !== el &&
      typeof firstPromptOrBtn.compareDocumentPosition === "function" &&
      !(firstPromptOrBtn.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING)
    ) {
      continue;
    }

    const raw = extractNativeCardTitleText(el);
    if (!raw || raw.length > 56 || /[?？。！!；;\n]/.test(raw)) continue;
    const clean = normalizeConnectorName(raw);
    if (!clean || clean.length > 56) continue;
    if (
      CONSENT_ACTION_BUTTON_RE.test(clean) ||
      CONSENT_PERMISSIONS_LINK_RE.test(clean) ||
      CONSENT_PROMPT_TEXT_RE.test(clean) ||
      CARD_UI_NOISE_TEXT_RE.test(clean) ||
      /^(?:gemini|allow|choose|select|选择|選擇|要允许|要允許)\b/i.test(clean)
    ) {
      continue;
    }

    if (!verifiedConsent && !knownLower.has(clean.toLowerCase())) {
      continue;
    }

    const headerRow = el.parentElement;
    let nativeLogoImg: HTMLImageElement | null = null;
    let nativeLogoUrl: string | null = null;
    if (headerRow) {
      const img =
        headerRow.querySelector?.<HTMLImageElement>(`:scope > img:not(.${ADAPTIVE_CLASS}):not([data-ggpp-own])`) ??
        headerRow.parentElement?.querySelector?.<HTMLImageElement>(
          `:scope > img:not(.${ADAPTIVE_CLASS}):not([data-ggpp-own])`,
        ) ??
        null;
      if (
        img &&
        (img as HTMLElement).hidden !== true &&
        img.getAttribute?.("aria-hidden") !== "true" &&
        !(img.complete && img.naturalWidth === 0)
      ) {
        const src = sanitizeIconUrl((img.getAttribute("src") ?? img.src ?? "").trim());
        if (src) {
          nativeLogoImg = img;
          nativeLogoUrl = src;
        }
      }
    }

    return { titleEl: el, connectorName: clean, nativeLogoImg, nativeLogoUrl };
  }

  return null;
}


const MACHINE_TOOL_ID_RE = /^(?:custom_mcp__[a-z0-9_-]+|[a-z0-9]+(?:_[a-z0-9]+)+)$/i;

export function extractChipToolId(chip: Element): string {
  const raw = (chip.getAttribute?.("data-mention-tool-name") ?? "").trim().toLowerCase();
  if (!raw || raw.length > 120) return "";
  return MACHINE_TOOL_ID_RE.test(raw) ? raw : "";
}

/**
 * Extract the human-readable connector display name from a Gemini mention chip.
 * On Gemini Neon Island UI, `data-mention-tool-name` holds an internal machine ID
 * (e.g. `notebooklm_mcp` or `custom_mcp__1fed37b5...`), while the visible text holds
 * the actual connector label (`Gemini Notebook`, `Helium Mcp`). Prefer visible text
 * and `data-mention-name` over opaque machine IDs so custom/native icons resolve properly.
 */
export function extractChipDisplayName(chip: Element): string {
  const titleText = normalizeConnectorName(
    chip.querySelector?.(".query-mention-chip-title")?.textContent ?? "",
  );
  if (titleText && titleText.length <= 60) return titleText;

  const nativeWrap = chip.querySelector?.(`:scope > .${CHIP_NATIVE_CLASS}`);
  const textSource = nativeWrap ?? chip;
  let visibleText = "";
  if (textSource && typeof textSource.textContent === "string") {
    visibleText = normalizeConnectorName(textSource.textContent);
  }
  if (visibleText && visibleText.length <= 60) return visibleText;

  const mentionName = normalizeConnectorName(chip.getAttribute?.("data-mention-name") ?? "");
  if (mentionName && mentionName.length <= 60) return mentionName;

  const ariaLabel = normalizeConnectorName(chip.getAttribute?.("aria-label") ?? "");
  if (ariaLabel && ariaLabel.length <= 60) return ariaLabel;

  const toolName = normalizeConnectorName(chip.getAttribute?.("data-mention-tool-name") ?? "");
  if (toolName && toolName.length <= 60 && !MACHINE_TOOL_ID_RE.test(toolName)) return toolName;
  return toolName;
}

function extractCssVarIconUrl(el: HTMLElement, isDark: boolean): string | null {
  const style = el.style;
  if (!style || typeof style.getPropertyValue !== "function") return null;
  const primary = isDark ? "--composer-mention-chip-icon-dark" : "--composer-mention-chip-icon-light";
  const secondary = isDark ? "--composer-mention-chip-icon-light" : "--composer-mention-chip-icon-dark";
  for (const prop of [primary, secondary]) {
    const raw = style.getPropertyValue(prop).trim();
    const m = raw.match(/^url\((["']?)(.*?)\1\)$/i);
    if (m?.[2]) {
      const safe = sanitizeIconUrl(m[2].trim());
      if (safe) return safe;
    }
  }
  return null;
}

function isFallbackPlugIcon(resolved: ResolvedConnectorIcon): boolean {
  return resolved.kind === "svg" && resolved.spec.id === "fallback-plug";
}

function iconSignature(isDark: boolean, resolved: ResolvedConnectorIcon): string {
  if (resolved.kind === "url") {
    return `${isDark ? 1 : 0}|${resolved.source}|url|${resolved.url}|${resolved.adaptive ? 1 : 0}`;
  }
  if (resolved.kind === "emoji") {
    return `${isDark ? 1 : 0}|${resolved.source}|emoji|${resolved.emoji}`;
  }
  if (resolved.kind === "preset") {
    return `${isDark ? 1 : 0}|${resolved.source}|preset|${resolved.presetId}|${resolved.color}`;
  }
  return `${isDark ? 1 : 0}|builtin|svg|${resolved.spec.id}|${resolved.color}`;
}

function createConnectorBadge(
  raw: string,
  name: string,
  resolved: ResolvedConnectorIcon,
  sig: string,
): HTMLSpanElement {
  const iconWrap = h(
    "span",
    { class: "ggpp-ci-icon", "aria-hidden": "true" },
    renderResolvedConnectorIcon(resolved, { size: 16, adaptiveClass: ADAPTIVE_CLASS }),
  );

  const badge = h(
    "span",
    {
      class: BADGE_CLASS,
      "data-ggpp-connector": raw,
      "data-ggpp-ci-name": name,
      "data-ggpp-ci-source": resolved.source,
      "data-ggpp-ci-sig": sig,
      "data-ggpp-ci-fallback": isFallbackPlugIcon(resolved) ? "1" : undefined,
      "data-ggpp-connector-id":
        resolved.kind === "svg"
          ? resolved.spec.id
          : resolved.kind === "preset"
            ? resolved.presetId
            : resolved.source,
      "data-ggpp-tooltip": raw,
      "data-ggpp-tooltip-pos": "above",
      "aria-label": raw,
      style: `--ggpp-ci-color: ${resolved.color}`,
    },
    iconWrap,
    // Visually hidden `@Name` text so copy-paste preserves the original `@Connector` mention verbatim.
    h("span", { class: "ggpp-ci-sr" }, raw),
    h("span", { class: "ggpp-ci-label", "aria-hidden": "true" }, name),
  );
  return badge;
}

export default definePlugin({
  id: "connectorIcons",
  name: "ConnectorIcons",
  description:
    "Replace @connector text in sent messages and connector chips with crisp, intuitive inline icons.",
  tags: ["Messages", "Composer"],
  icon: I.puzzle,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-12-15",
  dependencies: ["gemini"],
  settings: {
    compactMode: {
      type: "boolean",
      label: "Compact icon-only badges",
      description:
        "Show icon-only pills with the full connector name on hover. Turn off to also show the connector label.",
      default: true,
    },
    standaloneRow: {
      type: "boolean",
      label: "Standalone connector icon row",
      description:
        "Place leading connector icons on their own top line above the message text.",
      default: true,
    },
    replaceInMessages: {
      type: "boolean",
      label: "Replace @mentions in messages",
      description:
        "Replace @Connector mentions in sent user messages with inline icon badges (never edits inputs, code blocks, or emails).",
      default: true,
    },
    enhanceConnectorChips: {
      type: "boolean",
      label: "Enhance connector chips",
      description:
        "Add crisp icons to native Gemini connector chips and AutoConnectors badges.",
      default: true,
    },
  },

  async start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");

    ctx.css(`
      .${BADGE_CLASS} {
        --ggpp-ci-color: #8ab4f8;
        position: relative;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 1px 6px 1px 4px;
        margin: 0 2px;
        border-radius: 6px;
        border: 1px solid color-mix(in srgb, var(--ggpp-ci-color) 32%, transparent);
        background: color-mix(in srgb, var(--ggpp-ci-color) 13%, transparent);
        color: var(--ggpp-ci-color);
        font-size: 0.86em;
        font-weight: 500;
        line-height: 1.35;
        vertical-align: -0.18em;
        cursor: default;
        transition: background-color 140ms ease, border-color 140ms ease, transform 140ms ease;
      }
      .${BADGE_CLASS}:hover {
        background: color-mix(in srgb, var(--ggpp-ci-color) 22%, transparent);
        border-color: color-mix(in srgb, var(--ggpp-ci-color) 52%, transparent);
      }
      .${BADGE_CLASS} .ggpp-ci-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 16px;
        height: 16px;
        flex: 0 0 auto;
      }
      .${BADGE_CLASS} .ggpp-ci-icon svg,
      .${BADGE_CLASS} .ggpp-ci-icon img {
        width: 16px;
        height: 16px;
        display: block;
        object-fit: contain;
      }
      :where(body.dark-theme, html.dark-theme, :root[data-ggpp-theme="dark"], html[data-color-scheme="dark"], [data-root-style="dark"])
        :is(.${BADGE_CLASS} .ggpp-ci-icon, .${CHIP_ICON_CLASS}, .${CARD_ICON_CLASS}, .${CARD_TOOL_ICON_CLASS}, .ggpp-nav-ci) img.${ADAPTIVE_CLASS} {
        filter: invert(1) hue-rotate(180deg);
      }
      .${CARD_TITLE_CLASS},
      [data-ggpp-ci-card-title="1"] {
        display: inline-flex !important;
        align-items: center !important;
        gap: 7px !important;
        vertical-align: middle;
      }
      .${CARD_ICON_CLASS} {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 18px;
        height: 18px;
        flex: 0 0 18px;
        color: var(--ggpp-ci-color, #8ab4f8);
      }
      .${CARD_ICON_CLASS} svg,
      .${CARD_ICON_CLASS} img {
        width: 18px;
        height: 18px;
        display: block;
        object-fit: contain;
      }
      .${CARD_TOOL_ICON_CLASS} {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 16px;
        height: 16px;
        flex: 0 0 16px;
        margin-right: 6px;
        vertical-align: -0.18em;
        color: var(--ggpp-ci-color, #8ab4f8);
      }
      .${CARD_TOOL_ICON_CLASS} svg,
      .${CARD_TOOL_ICON_CLASS} img {
        width: 16px;
        height: 16px;
        display: block;
        object-fit: contain;
      }
      .${CARD_NATIVE_LOGO_HIDDEN_CLASS} {
        display: none !important;
      }
      .${BADGE_CLASS} .ggpp-ci-label {
        color: var(--gem-sys-color--on-surface, inherit);
        white-space: nowrap;
        max-width: 160px;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .${BADGE_CLASS} .ggpp-ci-sr {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        clip-path: inset(50%);
        white-space: nowrap;
        border: 0;
        opacity: 0;
        pointer-events: none;
        font-size: 1px;
      }
      html.${COMPACT_ROOT_CLASS} .${BADGE_CLASS}:not([data-ggpp-ci-fallback="1"]) {
        padding: 2px 4px;
        margin: 0 2px;
        gap: 0;
        line-height: 1;
        vertical-align: -0.2em;
      }
      html.${COMPACT_ROOT_CLASS} .${BADGE_CLASS}:not([data-ggpp-ci-fallback="1"]) .ggpp-ci-label {
        display: none;
      }
      .${CHIP_ICON_CLASS} {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 17px;
        height: 17px;
        margin-right: 4px;
        color: var(--ggpp-ci-color, #8ab4f8);
        flex: 0 0 auto;
        vertical-align: -0.2em;
      }
      .${CHIP_ICON_CLASS} svg,
      .${CHIP_ICON_CLASS} img {
        width: 17px;
        height: 17px;
        display: block;
        object-fit: contain;
      }
      .${CHIP_ENHANCED_CLASS} {
        position: relative;
        display: inline-flex;
        align-items: center;
        vertical-align: -0.2em;
      }
      .${CHIP_ENHANCED_CLASS} .${CHIP_NATIVE_CLASS} {
        display: inline-flex;
        align-items: center;
      }
      .${CHIP_ENHANCED_CLASS} .${CHIP_NATIVE_CLASS} img,
      .${CHIP_ENHANCED_CLASS} .${CHIP_NATIVE_CLASS} svg,
      .${CHIP_ENHANCED_CLASS} .${CHIP_NATIVE_CLASS} > span[aria-hidden="true"]:has(> img, > svg) {
        display: none;
      }
      html.${COMPACT_ROOT_CLASS} .${CHIP_ENHANCED_CLASS}:not([data-ggpp-ci-fallback="1"]) {
        gap: 0;
        padding: 2px 4px;
        margin: 0 2px;
        border-radius: 6px;
        line-height: 1;
        vertical-align: -0.2em;
      }
      html.${COMPACT_ROOT_CLASS} .${CHIP_ENHANCED_CLASS}:not([data-ggpp-ci-fallback="1"]) .${CHIP_ICON_CLASS} {
        margin-right: 0;
      }
      html.${COMPACT_ROOT_CLASS} .${CHIP_ENHANCED_CLASS}:not([data-ggpp-ci-fallback="1"]) .${CHIP_NATIVE_CLASS} {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        clip-path: inset(50%);
        white-space: nowrap;
        border: 0;
        opacity: 0;
        pointer-events: none;
        font-size: 1px;
      }
      :is([data-testid="user-prompt-content"], [data-test-id="user-prompt-content"], .query-text):has(> [${COALESCED_ROW_ATTR}]) {
        display: block !important;
      }
      :is([data-testid="user-prompt-content"], [data-test-id="user-prompt-content"], .query-text) > :is(p, div)[${COALESCED_ROW_ATTR}="cont"],
      :is([data-testid="user-prompt-content"], [data-test-id="user-prompt-content"], .query-text) > :is(p, div)[${COALESCED_ROW_ATTR}="join"] {
        display: inline !important;
        margin: 0 !important;
      }
      :is([data-testid="user-prompt-content"], [data-test-id="user-prompt-content"], .query-text) > :is(p, div)[${COALESCED_ROW_ATTR}="cont"]::after {
        content: "";
      }
      :is([data-testid="user-prompt-content"], [data-test-id="user-prompt-content"], .query-text) br[${COLLAPSED_BR_ATTR}="1"] {
        display: none !important;
      }
      .${ROW_BREAK_CLASS} {
        display: none;
        user-select: none;
        pointer-events: none;
      }
      html.${STANDALONE_ROW_ROOT_CLASS} .${ROW_BREAK_CLASS} {
        display: inline;
      }
      html.${STANDALONE_ROW_ROOT_CLASS} .${ROW_BREAK_CLASS}[${ROW_BREAK_TRIM_SPACE_ATTR}="1"] {
        margin-inline-end: -0.26em;
      }
      html.${STANDALONE_ROW_ROOT_CLASS} .${ROW_BREAK_CLASS}::before {
        content: "\\A";
        white-space: pre;
      }
    `);

    let learned: string[] = [];
    let knownNames: string[] = [...BUILTIN_CONNECTOR_NAMES];

    const nativeIcons: Record<string, string> = {};
    const freshNativeKeys = new Set<string>();
    const toolAliases: Record<string, string> = {};
    const toolIcons: Record<string, string> = {};
    let fallbackMentionState: MentionState = emptyMentionState();

    const hydratePersistedState = async () => {
      try {
        const savedLearned = await ctx.data.get<string[]>("learned", []);
        if (Array.isArray(savedLearned) && savedLearned.length) {
          learned = mergeDiscoveredConnectors(learned, savedLearned);
          knownNames = mergeDiscoveredConnectors(BUILTIN_CONNECTOR_NAMES, learned);
        }
      } catch {
        /* ignore */
      }
      try {
        const savedNative = await ctx.data.get<Record<string, unknown>>("nativeIcons", {});
        if (savedNative && typeof savedNative === "object") {
          for (const [k, v] of Object.entries(savedNative)) {
            const nk = normalizeMentionKey(k.replace(/^@+/, ""));
            const safe = typeof v === "string" ? sanitizeIconUrl(v) : null;
            if (nk && safe && !nativeIcons[nk]) nativeIcons[nk] = safe;
          }
        }
        const savedAliases = await ctx.data.get<Record<string, unknown>>("toolAliases", {});
        if (savedAliases && typeof savedAliases === "object") {
          for (const [k, v] of Object.entries(savedAliases)) {
            const tk = String(k ?? "").trim().toLowerCase();
            const name = typeof v === "string" ? normalizeConnectorName(v) : "";
            if (tk && name && name.length <= 60 && !MACHINE_TOOL_ID_RE.test(name) && !toolAliases[tk]) {
              toolAliases[tk] = name;
            }
          }
        }
        const savedToolIcons = await ctx.data.get<Record<string, unknown>>("toolIcons", {});
        if (savedToolIcons && typeof savedToolIcons === "object") {
          for (const [k, v] of Object.entries(savedToolIcons)) {
            const tk = String(k ?? "").trim().toLowerCase();
            const safe = typeof v === "string" ? sanitizeIconUrl(v) : null;
            if (tk && safe && !toolIcons[tk]) toolIcons[tk] = safe;
          }
        }
      } catch {
        /* ignore corrupted native icon cache */
      }
      try {
        const rawBm = await ctx.data.global?.get<unknown>("betterMentions:state", null);
        if (rawBm) fallbackMentionState = normalizeMentionState(rawBm);
      } catch {
        /* optional fallback */
      }
    };

    const saveLearned = () => {
      void ctx.data.set("learned", learned);
    };

    let saveNativeTimer: number | null = null;
    const scheduleSaveNativeIcons = () => {
      if (saveNativeTimer !== null) return;
      saveNativeTimer = window.setTimeout(() => {
        saveNativeTimer = null;
        void ctx.data.set("nativeIcons", { ...nativeIcons });
        void ctx.data.set("toolAliases", { ...toolAliases });
        void ctx.data.set("toolIcons", { ...toolIcons });
      }, 400);
    };

    let iconRevision = 1;
    let notifyUpdateTimer: number | null = null;
    const notifyIconsUpdated = () => {
      iconRevision++;
      if (notifyUpdateTimer !== null) return;
      notifyUpdateTimer = window.setTimeout(() => {
        notifyUpdateTimer = null;
        ctx.emit("connectorIcons:updated");
      }, 30);
    };
    ctx.cleanup(() => {
      if (notifyUpdateTimer !== null) {
        clearTimeout(notifyUpdateTimer);
        notifyUpdateTimer = null;
      }
    });

    const recordNativeIcon = (name: string, rawUrl: string, markFresh = true): boolean => {
      const key = normalizeMentionKey(String(name ?? "").replace(/^@+/, ""));
      const safe = sanitizeIconUrl(rawUrl);
      if (!key || !safe) return false;
      if (markFresh) freshNativeKeys.add(key);
      if (nativeIcons[key] === safe) return false;
      nativeIcons[key] = safe;
      scheduleSaveNativeIcons();
      notifyIconsUpdated();
      return true;
    };

    const recordToolIdentity = (toolId: string, name: string, rawIconUrl?: string | null): boolean => {
      let changed = false;
      if (!toolId) return false;
      const cleanName = normalizeConnectorName(name);
      if (cleanName && cleanName.length <= 60 && !MACHINE_TOOL_ID_RE.test(cleanName)) {
        if (toolAliases[toolId] !== cleanName) {
          toolAliases[toolId] = cleanName;
          changed = true;
        }
      }
      const safeUrl = rawIconUrl ? sanitizeIconUrl(rawIconUrl) : null;
      if (safeUrl && toolIcons[toolId] !== safeUrl) {
        toolIcons[toolId] = safeUrl;
        changed = true;
      }
      if (changed) {
        scheduleSaveNativeIcons();
        notifyIconsUpdated();
      }
      return changed;
    };

    const mergeKnown = (incoming: readonly string[]): boolean => {
      const nextLearned = mergeDiscoveredConnectors(learned, incoming);
      if (nextLearned.length === learned.length) return false;
      learned = nextLearned;
      knownNames = mergeDiscoveredConnectors(BUILTIN_CONNECTOR_NAMES, learned);
      processedQueryText = new WeakMap<HTMLElement, string>();
      saveLearned();
      notifyIconsUpdated();
      return true;
    };

    const isDarkTheme = (): boolean => {
      try {
        return gemini.theme() === "dark";
      } catch {
        return false;
      }
    };

    const getLookupContext = (): ConnectorIconLookupContext => {
      const bm = ctx.tryUse<BetterMentionsApi>("betterMentions");
      return {
        getCustomIcon: bm?.getCustomIcon ? (name) => bm.getCustomIcon(name) : undefined,
        customIcons: bm?.listCustomIcons ? bm.listCustomIcons() : fallbackMentionState.icons,
        getNativeIconUrl: (name) => {
          const key = normalizeMentionKey(String(name ?? "").replace(/^@+/, ""));
          if (key && freshNativeKeys.has(key) && nativeIcons[key]) return nativeIcons[key];
          const fromBm = bm?.getNativeIconUrl?.(name);
          if (fromBm) return fromBm;
          return key ? nativeIcons[key] ?? null : null;
        },
        nativeIcons,
        isDark: isDarkTheme(),
      };
    };

    const discoverConnectors = (): boolean => {
      const discovered: string[] = [];
      try {
        const autoApi = ctx.tryUse<AutoConnectorsApi>("autoConnectors");
        const active = autoApi?.getForConversation?.();
        if (Array.isArray(active) && active.length) discovered.push(...active);
      } catch {
        /* optional dependency */
      }
      try {
        const bm = ctx.tryUse<BetterMentionsApi>("betterMentions");
        const customMap = bm?.listCustomIcons?.() ?? fallbackMentionState.icons;
        for (const key of Object.keys(customMap)) {
          if (key) discovered.push(key);
        }
      } catch {
        /* optional dependency */
      }
      try {
        const domFound = extractConnectorsFromDom(document);
        if (domFound.length) discovered.push(...domFound);
      } catch {
        /* ignore */
      }
      try {
        const nativeFound = extractNativeConnectorIconsFromDom(document);
        let nativeChanged = false;
        for (const [k, url] of Object.entries(nativeFound)) {
          if (recordNativeIcon(k, url)) nativeChanged = true;
        }
        if (nativeChanged) refreshIcons();
      } catch {
        /* ignore */
      }
      return discovered.length ? mergeKnown(discovered) : false;
    };

    const createdBadges = new Set<HTMLSpanElement>();
    const enhancedChips = new Set<HTMLElement>();
    const enhancedCardTitles = new Set<HTMLElement>();
    const enhancedCardToolIcons = new Set<HTMLElement>();
    let processedQueryText = new WeakMap<HTMLElement, string>();

    const refreshIcons = () => {
      const lookup = getLookupContext();
      const isDark = Boolean(lookup.isDark);

      for (const badge of Array.from(createdBadges)) {
        if (!badge.isConnected) {
          createdBadges.delete(badge);
          continue;
        }
        const name = badge.getAttribute("data-ggpp-ci-name") ?? badge.getAttribute("data-ggpp-connector") ?? "";
        if (!name) continue;
        const resolved = resolveConnectorIcon(name, lookup);
        const sig = iconSignature(isDark, resolved);
        if (badge.getAttribute("data-ggpp-ci-sig") === sig) continue;

        const iconWrap = badge.querySelector<HTMLElement>(".ggpp-ci-icon");
        if (iconWrap) {
          iconWrap.replaceChildren(
            renderResolvedConnectorIcon(resolved, { size: 16, adaptiveClass: ADAPTIVE_CLASS }),
          );
        }
        badge.style.setProperty("--ggpp-ci-color", resolved.color);
        badge.setAttribute("data-ggpp-ci-source", resolved.source);
        badge.setAttribute("data-ggpp-ci-sig", sig);
        if (isFallbackPlugIcon(resolved)) badge.setAttribute("data-ggpp-ci-fallback", "1");
        else badge.removeAttribute("data-ggpp-ci-fallback");
      }

      for (const chip of Array.from(enhancedChips)) {
        if (!chip.isConnected) {
          enhancedChips.delete(chip);
          continue;
        }
        const rawChipName = extractChipDisplayName(chip);
        const toolId = chip.getAttribute("data-ggpp-ci-tool-id") ?? extractChipToolId(chip);
        const aliasedName = toolId ? toolAliases[toolId] ?? "" : "";
        const storedName = chip.getAttribute("data-ggpp-ci-name") ?? "";
        const hasDistinctRawName = Boolean(rawChipName && !MACHINE_TOOL_ID_RE.test(rawChipName));
        const name = (hasDistinctRawName ? rawChipName : "") || aliasedName || rawChipName || storedName;
        if (!name) continue;
        if (storedName !== name) {
          chip.setAttribute("data-ggpp-ci-name", name);
          if (chip.getAttribute("data-ggpp-ci-added-tooltip") === "1") {
            chip.setAttribute("data-ggpp-tooltip", `@${name}`);
          }
        }
        let resolved = resolveConnectorIcon(name, lookup);
        if (isFallbackPlugIcon(resolved) && rawChipName && rawChipName !== name) {
          const alt = resolveConnectorIcon(rawChipName, lookup);
          if (!isFallbackPlugIcon(alt)) resolved = alt;
        }
        if (isFallbackPlugIcon(resolved) && toolId && toolIcons[toolId]) {
          resolved = {
            source: "native",
            kind: "url",
            url: toolIcons[toolId],
            adaptive: false,
            color: resolved.color,
          };
        }
        const sig = iconSignature(isDark, resolved);
        if (chip.getAttribute("data-ggpp-ci-sig") === sig) continue;

        const iconEl = chip.querySelector<HTMLElement>(`:scope > .${CHIP_ICON_CLASS}`);
        if (iconEl) {
          iconEl.style.setProperty("--ggpp-ci-color", resolved.color);
          iconEl.replaceChildren(
            renderResolvedConnectorIcon(resolved, { size: 17, adaptiveClass: ADAPTIVE_CLASS }),
          );
        }
        chip.setAttribute("data-ggpp-ci-source", resolved.source);
        chip.setAttribute("data-ggpp-ci-sig", sig);
        if (isFallbackPlugIcon(resolved)) chip.setAttribute("data-ggpp-ci-fallback", "1");
        else chip.removeAttribute("data-ggpp-ci-fallback");
      }

      for (const titleEl of Array.from(enhancedCardTitles)) {
        if (!titleEl.isConnected) {
          enhancedCardTitles.delete(titleEl);
          continue;
        }
        const name = titleEl.getAttribute("data-ggpp-ci-name") ?? extractNativeCardTitleText(titleEl);
        if (!name) continue;
        const resolved = resolveConnectorIcon(name, lookup);
        const sig = iconSignature(isDark, resolved);
        if (titleEl.getAttribute("data-ggpp-ci-sig") === sig && titleEl.querySelector(`:scope > .${CARD_ICON_CLASS}`)) {
          continue;
        }
        let iconEl = titleEl.querySelector<HTMLElement>(`:scope > .${CARD_ICON_CLASS}`);
        if (!iconEl) {
          iconEl = h("span", { class: CARD_ICON_CLASS, "aria-hidden": "true" });
          titleEl.prepend(iconEl);
        }
        iconEl.style.setProperty("--ggpp-ci-color", resolved.color);
        iconEl.replaceChildren(
          renderResolvedConnectorIcon(resolved, { size: 18, adaptiveClass: ADAPTIVE_CLASS }),
        );
        titleEl.setAttribute("data-ggpp-ci-source", resolved.source);
        titleEl.setAttribute("data-ggpp-ci-sig", sig);
      }
      for (const toolIconEl of Array.from(enhancedCardToolIcons)) {
        if (!toolIconEl.isConnected) {
          enhancedCardToolIcons.delete(toolIconEl);
          continue;
        }
        const name = toolIconEl.getAttribute("data-ggpp-ci-name") ?? "";
        if (!name) continue;
        const resolved = resolveConnectorIcon(name, lookup);
        const sig = iconSignature(isDark, resolved);
        if (toolIconEl.getAttribute("data-ggpp-ci-sig") === sig) continue;
        toolIconEl.style.setProperty("--ggpp-ci-color", resolved.color);
        toolIconEl.replaceChildren(
          renderResolvedConnectorIcon(resolved, { size: 16, adaptiveClass: ADAPTIVE_CLASS }),
        );
        toolIconEl.setAttribute("data-ggpp-ci-source", resolved.source);
        toolIconEl.setAttribute("data-ggpp-ci-sig", sig);
      }
      notifyIconsUpdated();
    };

    const restoreBadges = () => {
      const parents = new Set<Node>();
      for (const badge of createdBadges) {
        if (badge.isConnected) {
          const parent = badge.parentNode;
          const original = badge.getAttribute("data-ggpp-connector") ?? badge.textContent ?? "";
          badge.replaceWith(document.createTextNode(original));
          if (parent) parents.add(parent);
        }
      }
      createdBadges.clear();
      processedQueryText = new WeakMap<HTMLElement, string>();
      for (const parent of parents) {
        try {
          parent.normalize();
        } catch {
          /* ignore */
        }
      }
    };

    const restoreChips = () => {
      for (const chip of enhancedChips) {
        if (!chip.isConnected) continue;
        chip.querySelectorAll(`:scope > .${CHIP_ICON_CLASS}`).forEach((el) => el.remove());
        const nativeWrap = chip.querySelector<HTMLElement>(`:scope > .${CHIP_NATIVE_CLASS}`);
        if (nativeWrap) {
          while (nativeWrap.firstChild) {
            chip.insertBefore(nativeWrap.firstChild, nativeWrap);
          }
          nativeWrap.remove();
        }
        chip.classList.remove(CHIP_ENHANCED_CLASS);
        chip.removeAttribute("data-ggpp-ci-chip");
        chip.removeAttribute("data-ggpp-ci-name");
        chip.removeAttribute("data-ggpp-ci-tool-id");
        chip.removeAttribute("data-ggpp-ci-sig");
        chip.removeAttribute("data-ggpp-ci-source");
        chip.removeAttribute("data-ggpp-ci-fallback");
        if (chip.getAttribute("data-ggpp-ci-added-tooltip") === "1") {
          chip.removeAttribute("data-ggpp-tooltip");
          chip.removeAttribute("data-ggpp-tooltip-pos");
          chip.removeAttribute("data-ggpp-ci-added-tooltip");
          const origTitle = chip.getAttribute("data-ggpp-ci-orig-title");
          if (origTitle !== null) {
            chip.setAttribute("title", origTitle);
            chip.removeAttribute("data-ggpp-ci-orig-title");
          }
        }
      }
      enhancedChips.clear();
    };

    const restoreCards = () => {
      for (const titleEl of enhancedCardTitles) {
        if (!titleEl.isConnected) continue;
        titleEl.querySelectorAll(`:scope > .${CARD_ICON_CLASS}`).forEach((el) => el.remove());
        titleEl.classList.remove(CARD_TITLE_CLASS);
        titleEl.removeAttribute("data-ggpp-ci-card-title");
        titleEl.removeAttribute("data-ggpp-ci-name");
        titleEl.removeAttribute("data-ggpp-ci-sig");
        titleEl.removeAttribute("data-ggpp-ci-source");
      }
      document.querySelectorAll(`.${CARD_TOOL_ICON_CLASS}`).forEach((el) => el.remove());
      document.querySelectorAll(`.${CARD_NATIVE_LOGO_HIDDEN_CLASS}`).forEach((el) => {
        el.classList.remove(CARD_NATIVE_LOGO_HIDDEN_CLASS);
      });
      enhancedCardTitles.clear();
      enhancedCardToolIcons.clear();
    };

    const transformUserQuery = (queryEl: HTMLElement) => {
      if (ctx.settings.replaceInMessages === false) return;
      const curText = queryEl.textContent ?? "";
      if (processedQueryText.get(queryEl) === curText) return;
      const targets = Array.from(queryEl.querySelectorAll<HTMLElement>(gemini.SEL.userText));
      const roots = targets.length ? targets : [queryEl];
      const lookup = getLookupContext();
      const isDark = Boolean(lookup.isDark);

      for (const root of roots) {
        if (isInsideUnsafeAncestor(root)) continue;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
          acceptNode(node) {
            if (isInsideUnsafeAncestor(node)) return NodeFilter.FILTER_REJECT;
            if ((node.parentElement)?.closest(`.${CHIP_ENHANCED_CLASS}`)) return NodeFilter.FILTER_REJECT;
            const val = node.textContent ?? "";
            return val.includes("@") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
          },
        });
        const textNodes: Text[] = [];
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          textNodes.push(n as Text);
        }
        for (const node of textNodes) {
          const text = node.textContent ?? "";
          const segments = tokenizeConnectorMentions(text, knownNames);
          if (!segments.some((s) => s.type === "mention")) continue;

          const frag = document.createDocumentFragment();
          for (const seg of segments) {
            if (seg.type === "text") {
              frag.appendChild(document.createTextNode(seg.text));
            } else {
              const resolved = resolveConnectorIcon(seg.name, lookup);
              const sig = iconSignature(isDark, resolved);
              const badge = createConnectorBadge(seg.raw, seg.name, resolved, sig);
              createdBadges.add(badge);
              frag.appendChild(badge);
            }
          }
          node.replaceWith(frag);
        }
      }
      processedQueryText.set(queryEl, queryEl.textContent ?? "");
    };

    const enhanceChipsIn = (root: ParentNode = document) => {
      if (ctx.settings.enhanceConnectorChips === false) return;
      const chips = Array.from(root.querySelectorAll<HTMLElement>(NATIVE_CHIP_SEL));
      if (!chips.length) return;
      const lookup = getLookupContext();
      const isDark = Boolean(lookup.isDark);

      for (const chip of chips) {
        if (isInsideUnsafeAncestor(chip) || chip.closest(`.${BADGE_CLASS}`) || chip.closest(EXCLUDED_CHIP_ANCESTOR_SEL)) continue;

        const clean = extractChipDisplayName(chip);
        const toolId = extractChipToolId(chip);
        const nativeScope = chip.querySelector<HTMLElement>(`:scope > .${CHIP_NATIVE_CLASS}`) ?? chip;
        const nativeImg = nativeScope.querySelector<HTMLImageElement>(
          `img:not(.${ADAPTIVE_CLASS}):not([data-ggpp-own])`,
        );
        let liveIconUrl: string | null = null;
        if (nativeImg && !(nativeImg.complete && nativeImg.naturalWidth === 0)) {
          const imgSrc = (nativeImg.getAttribute("src") ?? nativeImg.src ?? "").trim();
          if (imgSrc) liveIconUrl = sanitizeIconUrl(imgSrc);
        } else {
          liveIconUrl = extractCssVarIconUrl(chip, isDark);
        }

        if (chip.getAttribute("data-ggpp-ci-chip") === "1") {
          enhancedChips.add(chip);
          const hasDistinctClean = Boolean(clean && !MACHINE_TOOL_ID_RE.test(clean));
          if (toolId) {
            chip.setAttribute("data-ggpp-ci-tool-id", toolId);
            if (liveIconUrl && (!toolAliases[toolId] || toolAliases[toolId].toLowerCase() === clean.toLowerCase())) {
              recordToolIdentity(toolId, toolAliases[toolId] || clean, liveIconUrl);
            }
          }
          const effectiveName = (hasDistinctClean ? clean : "") || (toolId && toolAliases[toolId]) || clean;
          if (effectiveName) {
            if (liveIconUrl) recordNativeIcon(effectiveName, liveIconUrl);
            if (chip.getAttribute("data-ggpp-ci-name") !== effectiveName) {
              chip.setAttribute("data-ggpp-ci-name", effectiveName);
              if (chip.getAttribute("data-ggpp-ci-added-tooltip") === "1") {
                chip.setAttribute("data-ggpp-tooltip", `@${effectiveName}`);
              }
            }
          }
          continue;
        }

        if (!clean || clean.length > 60) continue;

        const hasDistinctClean = Boolean(clean && !MACHINE_TOOL_ID_RE.test(clean));
        const effectiveName = (hasDistinctClean ? clean : "") || (toolId && toolAliases[toolId]) || clean;
        if (liveIconUrl) {
          recordNativeIcon(clean, liveIconUrl);
          if (effectiveName !== clean) recordNativeIcon(effectiveName, liveIconUrl);
        }
        if (toolId) {
          // Only record a 1-to-1 toolId alias when toolId is a unique connector ID (not shared across distinct labels).
          const inLatestTurn = Boolean(chip.closest?.("[data-testid='latest-turn-exchange']"));
          if (!toolAliases[toolId] || (inLatestTurn && toolAliases[toolId].toLowerCase() === clean.toLowerCase())) {
            recordToolIdentity(toolId, clean, liveIconUrl);
          } else if (liveIconUrl && toolAliases[toolId].toLowerCase() === clean.toLowerCase()) {
            recordToolIdentity(toolId, toolAliases[toolId], liveIconUrl);
          }
        }

        const finalName = (hasDistinctClean ? clean : "") || (toolId && toolAliases[toolId]) || clean;
        let resolved = resolveConnectorIcon(finalName, lookup);
        if (isFallbackPlugIcon(resolved) && finalName !== clean) {
          const alt = resolveConnectorIcon(clean, lookup);
          if (!isFallbackPlugIcon(alt)) resolved = alt;
        }
        if (isFallbackPlugIcon(resolved) && toolId && toolIcons[toolId]) {
          resolved = {
            source: "native",
            kind: "url",
            url: toolIcons[toolId],
            adaptive: false,
            color: resolved.color,
          };
        }
        const sig = iconSignature(isDark, resolved);

        // Wrap original chip contents into `.ggpp-ci-chip-native` so compact mode hides visible
        // label text while preserving copy-paste and allowing clean restoration on disable.
        const nativeWrap = h("span", { class: CHIP_NATIVE_CLASS });
        while (chip.firstChild) {
          nativeWrap.appendChild(chip.firstChild);
        }

        const iconEl = h(
          "span",
          {
            class: CHIP_ICON_CLASS,
            "aria-hidden": "true",
            style: `--ggpp-ci-color: ${resolved.color}`,
          },
          renderResolvedConnectorIcon(resolved, { size: 17, adaptiveClass: ADAPTIVE_CLASS }),
        );

        chip.append(iconEl, nativeWrap);
        chip.classList.add(CHIP_ENHANCED_CLASS);
        chip.setAttribute("data-ggpp-ci-chip", "1");
        chip.setAttribute("data-ggpp-ci-name", finalName);
        if (toolId) chip.setAttribute("data-ggpp-ci-tool-id", toolId);
        chip.setAttribute("data-ggpp-ci-source", resolved.source);
        chip.setAttribute("data-ggpp-ci-sig", sig);
        if (isFallbackPlugIcon(resolved)) chip.setAttribute("data-ggpp-ci-fallback", "1");
        else chip.removeAttribute("data-ggpp-ci-fallback");
        if (!chip.getAttribute("data-ggpp-tooltip")) {
          const existingTitle = chip.getAttribute("title");
          if (existingTitle) {
            chip.setAttribute("data-ggpp-ci-orig-title", existingTitle);
            chip.removeAttribute("title");
          }
          chip.setAttribute("data-ggpp-tooltip", existingTitle || `@${finalName}`);
          chip.setAttribute("data-ggpp-tooltip-pos", "above");
          chip.setAttribute("data-ggpp-ci-added-tooltip", "1");
        }
        enhancedChips.add(chip);
      }
    };

    const enhanceConfirmationCardsIn = (root: ParentNode = document) => {
      if (ctx.settings.enhanceConnectorChips === false) return;
      const cards = collectConfirmationCards(root);
      if (!cards.length) return;
      const lookup = getLookupContext();
      const isDark = Boolean(lookup.isDark);

      let hasPendingConsentTitle = false;
      for (const { card, verifiedConsent } of cards) {
        const target = findConfirmationCardTitleTarget(card, verifiedConsent, knownNames);
        if (!target) {
          if (verifiedConsent) {
            const tries = (pendingConsentCardRetries.get(card) ?? 0) + 1;
            if (tries <= 2) {
              pendingConsentCardRetries.set(card, tries);
              hasPendingConsentTitle = true;
            }
          }
          continue;
        }
        const { titleEl, connectorName, nativeLogoImg, nativeLogoUrl } = target;
        if (nativeLogoUrl) {
          recordNativeIcon(connectorName, nativeLogoUrl);
        }
        if (verifiedConsent && connectorName) {
          mergeKnown([connectorName]);
        }

        const resolved = resolveConnectorIcon(connectorName, lookup);
        const sig = iconSignature(isDark, resolved);

        // Also upgrade any generic plug / fallback tool icon inside the card's "工具： ..." / "Tool: ..."
        // bullet row (or inner fallback-plug chip) to this confirmation card's resolved connector icon.
        const syncCardInnerToolIcons = () => {
          for (const innerChip of Array.from(card.querySelectorAll?.<HTMLElement>(NATIVE_CHIP_SEL) ?? [])) {
            if (innerChip.getAttribute("data-ggpp-ci-fallback") === "1" && !isFallbackPlugIcon(resolved)) {
              const chipIconWrap = innerChip.querySelector<HTMLElement>(`:scope > .${CHIP_ICON_CLASS}`);
              if (chipIconWrap) {
                chipIconWrap.style.setProperty("--ggpp-ci-color", resolved.color);
                chipIconWrap.replaceChildren(
                  renderResolvedConnectorIcon(resolved, { size: 17, adaptiveClass: ADAPTIVE_CLASS }),
                );
                innerChip.setAttribute("data-ggpp-ci-name", connectorName);
                innerChip.setAttribute("data-ggpp-ci-source", resolved.source);
                innerChip.setAttribute("data-ggpp-ci-sig", sig);
                innerChip.removeAttribute("data-ggpp-ci-fallback");
              }
            }
          }

          const rowCandidates = Array.from(card.querySelectorAll?.<HTMLElement>("li, div, p") ?? []);
          const matchedRows: HTMLElement[] = [];
          const hasMatchedDescendant = new Set<Element>();
          for (let rIdx = rowCandidates.length - 1; rIdx >= 0; rIdx--) {
            const row = rowCandidates[rIdx]!;
            if (hasMatchedDescendant.has(row)) continue;
            if (row === titleEl || titleEl.contains?.(row) || row.contains?.(titleEl)) continue;
            if (row.closest?.("button, [role='button'], a")) continue;
            const rowText = (row.textContent ?? "").replace(/\s+/g, " ").trim();
            if (!rowText || rowText.length > 260 || !CARD_TOOL_ROW_TEXT_RE.test(rowText)) continue;
            matchedRows.push(row);
            for (let anc = row.parentElement; anc && anc !== card; anc = anc.parentElement) {
              if (hasMatchedDescendant.has(anc)) break;
              hasMatchedDescendant.add(anc);
            }
          }
          for (let mIdx = matchedRows.length - 1; mIdx >= 0; mIdx--) {
            const row = matchedRows[mIdx]!;

            const existingToolIcon = row.querySelector<HTMLElement>(`.${CARD_TOOL_ICON_CLASS}`);
            const nativeGlyph = Array.from(
              row.querySelectorAll<HTMLElement>(
                "mat-icon, gem-icon, .google-symbols, .lumi-symbols, .material-symbols-outlined, svg, img",
              ),
            ).find(
              (g) =>
                !g.hasAttribute("data-ggpp-own") &&
                !g.classList.contains(ADAPTIVE_CLASS) &&
                !g.closest(`.${CARD_TOOL_ICON_CLASS}, .${CARD_ICON_CLASS}, .${CHIP_ICON_CLASS}, .${BADGE_CLASS}, button, [role='button']`),
            );
            if (!nativeGlyph && !existingToolIcon) continue;

            let targetNative: HTMLElement | null = nativeGlyph ?? null;
            if (
              targetNative &&
              targetNative.tagName.toUpperCase() === "SVG" &&
              targetNative.parentElement &&
              /^(?:MAT-ICON|GEM-ICON)$/i.test(targetNative.parentElement.tagName)
            ) {
              targetNative = targetNative.parentElement;
            }
            if (targetNative) {
              targetNative.classList.add(CARD_NATIVE_LOGO_HIDDEN_CLASS);
            }

            if (existingToolIcon) {
              if (existingToolIcon.getAttribute("data-ggpp-ci-sig") !== sig) {
                existingToolIcon.style.setProperty("--ggpp-ci-color", resolved.color);
                existingToolIcon.replaceChildren(
                  renderResolvedConnectorIcon(resolved, { size: 16, adaptiveClass: ADAPTIVE_CLASS }),
                );
                existingToolIcon.setAttribute("data-ggpp-ci-name", connectorName);
                existingToolIcon.setAttribute("data-ggpp-ci-source", resolved.source);
                existingToolIcon.setAttribute("data-ggpp-ci-sig", sig);
              }
              enhancedCardToolIcons.add(existingToolIcon);
              continue;
            }

            if (targetNative && targetNative.parentElement) {
              const toolIconEl = h(
                "span",
                {
                  class: CARD_TOOL_ICON_CLASS,
                  "data-ggpp-own": "1",
                  "data-ggpp-ci-name": connectorName,
                  "data-ggpp-ci-source": resolved.source,
                  "data-ggpp-ci-sig": sig,
                  "aria-hidden": "true",
                },
                renderResolvedConnectorIcon(resolved, { size: 16, adaptiveClass: ADAPTIVE_CLASS }),
              );
              toolIconEl.style.setProperty("--ggpp-ci-color", resolved.color);
              targetNative.parentElement.insertBefore(toolIconEl, targetNative);
              enhancedCardToolIcons.add(toolIconEl);
            }
          }
        };
        syncCardInnerToolIcons();

        // If Gemini already renders a non-broken native logo next to the card title and the user has NOT
        // configured a custom icon override in BetterMentions, avoid rendering a duplicate second icon.
        if (nativeLogoImg && resolved.source !== "custom") {
          nativeLogoImg.classList.remove(CARD_NATIVE_LOGO_HIDDEN_CLASS);
          if (titleEl.getAttribute("data-ggpp-ci-card-title") === "1") {
            titleEl.querySelectorAll(`:scope > .${CARD_ICON_CLASS}`).forEach((el) => el.remove());
            titleEl.classList.remove(CARD_TITLE_CLASS);
            titleEl.removeAttribute("data-ggpp-ci-card-title");
            titleEl.removeAttribute("data-ggpp-ci-name");
            titleEl.removeAttribute("data-ggpp-ci-sig");
            titleEl.removeAttribute("data-ggpp-ci-source");
            enhancedCardTitles.delete(titleEl);
          }
          continue;
        }
        if (nativeLogoImg && resolved.source === "custom") {
          nativeLogoImg.classList.add(CARD_NATIVE_LOGO_HIDDEN_CLASS);
        }

        const existingIcon = titleEl.querySelector<HTMLElement>(`:scope > .${CARD_ICON_CLASS}`);
        if (
          titleEl.getAttribute("data-ggpp-ci-card-title") === "1" &&
          titleEl.getAttribute("data-ggpp-ci-sig") === sig &&
          existingIcon
        ) {
          enhancedCardTitles.add(titleEl);
          continue;
        }

        const iconEl =
          existingIcon ??
          h("span", {
            class: CARD_ICON_CLASS,
            "aria-hidden": "true",
          });
        iconEl.style.setProperty("--ggpp-ci-color", resolved.color);
        iconEl.replaceChildren(
          renderResolvedConnectorIcon(resolved, { size: 18, adaptiveClass: ADAPTIVE_CLASS }),
        );
        if (!existingIcon) {
          titleEl.prepend(iconEl);
        }
        titleEl.classList.add(CARD_TITLE_CLASS);
        titleEl.setAttribute("data-ggpp-ci-card-title", "1");
        titleEl.setAttribute("data-ggpp-ci-name", connectorName);
        titleEl.setAttribute("data-ggpp-ci-source", resolved.source);
        titleEl.setAttribute("data-ggpp-ci-sig", sig);
        enhancedCardTitles.add(titleEl);
      }
      if (hasPendingConsentTitle) {
        ctx.setTimeout(() => scheduleSweep(), 220);
      }
    };

    const pendingConsentCardRetries = new WeakMap<HTMLElement, number>();
    let mutating = false;
    const withMutating = (fn: () => void) => {
      if (mutating) return;
      mutating = true;
      try {
        fn();
      } finally {
        mutating = false;
      }
    };

    const transformSingleQuerySync = (q: HTMLElement) => {
      withMutating(() => {
        if (ctx.settings.replaceInMessages !== false) transformUserQuery(q);
        if (ctx.settings.enhanceConnectorChips !== false) enhanceChipsIn(q);
        if (ctx.settings.replaceInMessages !== false || ctx.settings.enhanceConnectorChips !== false) {
          coalesceSplitConnectorRowsIn(q, gemini.SEL.userText, ctx.settings.standaloneRow !== false);
        }
      });
    };

    const sweep = () => {
      preserveBottomPin(
        gemini.scroller?.(),
        () => {
          withMutating(() => {
            discoverConnectors();
            if (ctx.settings.replaceInMessages !== false) {
              for (const q of gemini.qa(gemini.SEL.userQuery)) transformUserQuery(q);
            }
            if (ctx.settings.enhanceConnectorChips !== false) {
              enhanceChipsIn(document);
              enhanceConfirmationCardsIn(document);
            }
            if (ctx.settings.replaceInMessages !== false || ctx.settings.enhanceConnectorChips !== false) {
              const standalone = ctx.settings.standaloneRow !== false;
              for (const q of gemini.qa(gemini.SEL.userQuery)) {
                coalesceSplitConnectorRowsIn(q, gemini.SEL.userText, standalone);
              }
            } else {
              clearCoalescedConnectorRowsIn(document);
            }
            refreshIcons();
          });
        },
        { thresholdPx: 120 },
      );
    };

    const applySettings = () => {
      const compact = ctx.settings.compactMode !== false;
      const standaloneRow = ctx.settings.standaloneRow !== false;
      document.documentElement.classList.toggle(COMPACT_ROOT_CLASS, compact);
      document.documentElement.classList.toggle(STANDALONE_ROW_ROOT_CLASS, standaloneRow);
      if (ctx.settings.replaceInMessages === false) {
        restoreBadges();
      }
      if (ctx.settings.enhanceConnectorChips === false) {
        restoreChips();
        restoreCards();
      }
      sweep();
      notifyIconsUpdated();
    };

    let sweepTimer: number | null = null;
    const scheduleSweep = () => {
      if (sweepTimer !== null) return;
      sweepTimer = window.setTimeout(() => {
        sweepTimer = null;
        sweep();
      }, 180);
    };

    let bmUnsub: (() => void) | null = null;
    let boundBmApi: BetterMentionsApi | null = null;
    const bindBetterMentionsSub = () => {
      const bm = ctx.tryUse<BetterMentionsApi>("betterMentions") ?? null;
      if (!bm || bm === boundBmApi) return;
      bmUnsub?.();
      boundBmApi = bm;
      bmUnsub = bm.subscribe?.(() => {
        discoverConnectors();
        refreshIcons();
      }) ?? null;
    };

    const resolveConnectorForExternal = (rawName: string, rawToolId?: string): ResolvedConnectorIcon => {
      const lookup = getLookupContext();
      const tk = (rawToolId ?? "").trim().toLowerCase();
      const clean = normalizeConnectorName(String(rawName ?? "").replace(/^@+/, ""));
      const hasDistinctClean = Boolean(clean && !MACHINE_TOOL_ID_RE.test(clean));
      const effectiveName = (hasDistinctClean ? clean : "") || (tk && toolAliases[tk]) || clean || rawName;
      let resolved = resolveConnectorIcon(effectiveName, lookup);
      if (isFallbackPlugIcon(resolved) && clean && clean !== effectiveName) {
        const alt = resolveConnectorIcon(clean, lookup);
        if (!isFallbackPlugIcon(alt)) resolved = alt;
      }
      if (isFallbackPlugIcon(resolved) && tk && toolIcons[tk]) {
        resolved = {
          source: "native",
          kind: "url",
          url: toolIcons[tk],
          adaptive: false,
          color: resolved.color,
        };
      }
      return resolved;
    };

    // Register service synchronously BEFORE awaiting IndexedDB so BetterNavigator / AutoConnectors
    // can resolve & render icons immediately on frame 1 at SiteReady.
    ctx.provide("connectorIcons", {
      getNativeIconUrl: (name: string) => {
        const key = normalizeMentionKey(String(name ?? "").replace(/^@+/, ""));
        return key ? nativeIcons[key] ?? null : null;
      },
      listNativeIcons: () => ({ ...nativeIcons }),
      resolveIcon: (name: string, toolId?: string) => resolveConnectorForExternal(name, toolId),
      renderIcon: (name: string, opts?: { size?: number; toolId?: string }) => {
        const clean = normalizeConnectorName(String(name ?? "").replace(/^@+/, ""));
        if (!clean && !opts?.toolId) return null;
        const resolved = resolveConnectorForExternal(clean || name, opts?.toolId);
        return renderResolvedConnectorIcon(resolved, {
          size: opts?.size ?? 14,
          adaptiveClass: ADAPTIVE_CLASS,
        });
      },
      getKnownConnectors: () => [...knownNames],
      isEnabled: () => ctx.settings.replaceInMessages !== false || ctx.settings.enhanceConnectorChips !== false,
      getRevision: () => iconRevision,
    } satisfies ConnectorIconsApi);

    await hydratePersistedState();
    if (ctx.signal.aborted) return;

    bindBetterMentionsSub();
    discoverConnectors();
    applySettings();

    ctx.on("settings:connectorIcons", applySettings);
    ctx.on("gemini:route", scheduleSweep);
    ctx.on("gemini:response-end", scheduleSweep);
    ctx.on("betterMentions:icons-changed", () => {
      bindBetterMentionsSub();
      discoverConnectors();
      refreshIcons();
    });
    ctx.on("data:changed", ({ key, value }: { key: string; value: unknown }) => {
      if (key === "betterMentions:state") {
        fallbackMentionState = normalizeMentionState(value);
        discoverConnectors();
        refreshIcons();
        return;
      }
      if (key === "betterMentions:nativeIcons" && value && typeof value === "object") {
        let changed = false;
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
          const nk = normalizeMentionKey(k.replace(/^@+/, ""));
          const safe = typeof v === "string" ? sanitizeIconUrl(v) : null;
          if (nk && safe && nativeIcons[nk] !== safe) {
            nativeIcons[nk] = safe;
            freshNativeKeys.add(nk);
            changed = true;
          }
        }
        if (changed) refreshIcons();
      }
    });

    ctx.cleanup(
      gemini.watch(gemini.SEL.userQuery, (el) => {
        discoverConnectors();
        transformSingleQuerySync(el);
      }),
    );

    // Synchronously compact @mentions & connector chips when a user-query bubble expands/mounts
    // so Gemini's ResizeObserver never sees a delayed 180ms height shrink and immediately re-collapse it.
    const mo = new MutationObserver((records) => {
      if (mutating) return;
      const syncQueries = new Set<HTMLElement>();
      let needsScheduled = false;
      let lastTarget: Node | null = null;
      let lastSkip = false;
      for (let idx = 0; idx < records.length; idx++) {
        const r = records[idx];
        if (r.target !== lastTarget) {
          lastTarget = r.target;
          lastSkip = isStreamingOrEditorNode(r.target);
        }
        if (lastSkip) {
          // Fast-peek only for newly mounted <button> or explicit confirmation cards inside message-content
          // (streaming Markdown tokens never add <button>, whereas mid-turn tool consent cards do).
          const skippedAdded = r.addedNodes;
          for (let i = 0; i < skippedAdded.length; i++) {
            const sn = skippedAdded[i];
            if (sn.nodeType !== 1) continue;
            const sEl = sn as Element;
            if (sEl.closest?.(MO_SKIP_ANCESTOR_SEL)) continue;
            if (
              sEl.tagName === "BUTTON" ||
              sEl.getAttribute?.("role") === "button" ||
              sEl.matches?.(EXPLICIT_CONFIRMATION_CARD_SEL) ||
              sEl.querySelector?.("button, [role='button']") ||
              sEl.querySelector?.(EXPLICIT_CONFIRMATION_CARD_SEL)
            ) {
              needsScheduled = true;
              break;
            }
          }
          continue;
        }
        const t = r.target as Element | null;
        if (t?.closest?.(MO_SKIP_ANCESTOR_SEL)) continue;
        const hostQuery = t?.closest?.("user-query, [data-test-id='user-query'], [data-testid='user-query'], [role='region']")
          ? (t.closest<HTMLElement>(gemini.SEL.userQuery) ?? null)
          : null;
        if (hostQuery) {
          syncQueries.add(hostQuery);
          continue;
        }
        if (
          t?.closest?.(MENTION_POPUP_SEL) ||
          t?.closest?.(NATIVE_CHIP_SEL) ||
          t?.closest?.(EXPLICIT_CONFIRMATION_CARD_SEL)
        ) {
          needsScheduled = true;
          continue;
        }
        const added = r.addedNodes;
        for (let i = 0; i < added.length; i++) {
          const n = added[i];
          if (n.nodeType !== 1) continue;
          const el = n as HTMLElement;
          if (el.closest?.(MO_SKIP_ANCESTOR_SEL)) continue;
          if (
            el.classList?.contains(BADGE_CLASS) ||
            el.classList?.contains(CHIP_ICON_CLASS) ||
            el.classList?.contains(CHIP_NATIVE_CLASS) ||
            el.classList?.contains(CARD_ICON_CLASS) ||
            el.classList?.contains(ROW_BREAK_CLASS) ||
            el.hasAttribute?.("data-ggpp-own")
          ) {
            continue;
          }
          if (isStreamingOrEditorNode(el)) {
            if (
              el.tagName === "BUTTON" ||
              el.getAttribute?.("role") === "button" ||
              el.matches?.(EXPLICIT_CONFIRMATION_CARD_SEL) ||
              el.querySelector?.("button, [role='button']") ||
              el.querySelector?.(EXPLICIT_CONFIRMATION_CARD_SEL)
            ) {
              needsScheduled = true;
            }
            continue;
          }
          if (el.matches?.(gemini.SEL.userQuery)) {
            syncQueries.add(el);
          } else {
            const innerQueries = el.querySelectorAll?.<HTMLElement>(gemini.SEL.userQuery);
            if (innerQueries && innerQueries.length) {
              innerQueries.forEach((q) => syncQueries.add(q));
            } else {
              const parentQ = el.closest?.<HTMLElement>(gemini.SEL.userQuery);
              if (parentQ) {
                syncQueries.add(parentQ);
              } else if (
                el.tagName === "BUTTON" ||
                el.matches?.(NATIVE_CHIP_SEL) ||
                el.matches?.(MENTION_POPUP_SEL) ||
                el.matches?.(EXPLICIT_CONFIRMATION_CARD_SEL) ||
                el.querySelector?.("button") ||
                el.querySelector?.(NATIVE_CHIP_SEL) ||
                el.querySelector?.(MENTION_POPUP_SEL) ||
                el.querySelector?.(EXPLICIT_CONFIRMATION_CARD_SEL)
              ) {
                needsScheduled = true;
              }
            }
          }
        }
      }
      if (syncQueries.size) {
        syncQueries.forEach((q) => transformSingleQuerySync(q));
      }
      if (needsScheduled) scheduleSweep();
    });
    if (document.body) {
      mo.observe(document.body, { childList: true, subtree: true });
    }

    // Re-render icons automatically when Gemini switches between light and dark theme.
    let lastObservedTheme = gemini.theme();
    const syncThemeIcons = () => {
      const nextTheme = gemini.theme();
      if (nextTheme === lastObservedTheme) return;
      lastObservedTheme = nextTheme;
      refreshIcons();
    };
    const themeMo = new MutationObserver(syncThemeIcons);
    if (document.body) {
      themeMo.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    }
    if (document.documentElement) {
      themeMo.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "data-ggpp-theme", "data-color-scheme", "data-root-style"],
      });
    }
    const mql = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    const onSchemeChange = () => syncThemeIcons();
    mql?.addEventListener?.("change", onSchemeChange);

    ctx.cleanup(() => {
      bmUnsub?.();
      bmUnsub = null;
      boundBmApi = null;
      mo.disconnect();
      themeMo.disconnect();
      mql?.removeEventListener?.("change", onSchemeChange);
      if (sweepTimer !== null) {
        clearTimeout(sweepTimer);
        sweepTimer = null;
      }
      if (saveNativeTimer !== null) {
        clearTimeout(saveNativeTimer);
        saveNativeTimer = null;
      }
      document.documentElement.classList.remove(COMPACT_ROOT_CLASS);
      document.documentElement.classList.remove(STANDALONE_ROW_ROOT_CLASS);
      clearCoalescedConnectorRowsIn(document);
      restoreBadges();
      restoreChips();
      restoreCards();
    });
  },
});
