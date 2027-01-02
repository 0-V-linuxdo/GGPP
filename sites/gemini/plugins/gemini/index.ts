import { definePlugin } from "../../shims/types";
import { ensureEarlyNetBridgeInstalled } from "../../netBridge";
import { eventElement, isEditorOrSilentMaskNode, isVisible, nextFrame } from "../../../../src/lib/dom";
import { CANVAS_WINDOW_SELECTOR, IMMERSIVE_HOST_SELECTOR, stopButtonCountsAsGenerating } from "./taskLayout";
import {
  COMPLETED_SUBAGENT_MAX_WAIT_MS,
  computeSettleDelayMs,
  DEFAULT_SETTLE_MS,
  evaluateAwayCompletion,
  findSidebarRowForConversation,
  FULL_SUBAGENT_SYNTHESIS_WAIT_MS,
  hasActiveThinkingOrToolCall,
  hasLiveSteerOrPendingContinuation,
  hasCompletedSubagentsAwaitingReply,
  hasRunningSubagents,
  isSubagentIntermediateWakeupResponse,
  isSubagentWaitSentinelText,
  normalizeConversationId,
  probeAndHealStalledIslandTurn,
  readIslandChatSessionActivity,
  readIslandTurnFiberActivity,
  readRelayConversationState,
  readRelayConversationTurnsWindow,
  responseHasCompletedSubagentsBanner,
  responseHasFinalChrome,
  responseHasSubstantiveBody,
  responseHasTerminalFollowUpChips,
  responseIsTrulyFinalized,
  responseLooksLikePreSubagentParkingReply,
  rowShowsGeneratingActivity,
  rowShowsNativeSpinner,
  sameConversationId,
  SUBAGENT_SETTLE_MS,
  type AwayEntry,
} from "./generationState";
import {
  consumeInterruptedRewriteDraft,
  createReloadMissingTurnHealer,
  promoteRecentSendBreadcrumbs,
  recordRecentSendBreadcrumb,
} from "./reloadTurnHealer";
import { readIslandElementTurnSnapshot, resolveLogicalModelGroup } from "./islandTurnSource";
import { resolveQuickReplyClick } from "./quickReplyPrompt";
import { extractConversationIdFromHref, readSidebarConversations } from "./sidebarSync";
import { readCrossTabConvStatusSnapshot } from "../chatListStatus/crossTabStatusBus";
import {
  areComposerQuotesSubsetOf,
  clearComposerNativeQuote,
  readComposerNativeQuotePayloads,
} from "../betterQueue/quoteHelper";
import {
  detectInlineEditSubmitClick,
  detectModelRedoClick,
  isInlineUserEditCancelButton,
  isInlineUserEditInput,
  type TurnRestartPayload,
  type TurnRestartReason,
} from "./turnRestart";

/**
 * Page adapter: the only plugin that knows Gemini's DOM. Other plugins ask it
 * for elements and listen to its events instead of hard-coding selectors, so
 * a Gemini redesign is fixed here once.
 */

/** Every entry is a single selector (lists are wrapped in :is()), so entries compose with combinators. */
export const SEL = {
  main: ":is(bard-sidenav-content, main.chat-app, [role='main'], [data-chat-container])",
  chatWindow: ":is(chat-window, [data-chat-island-root], [data-chat-container])",
  scroller: ":is(infinite-scroller.chat-history, #chat-history, .chat-history-scroll-container, [data-chat-scrollport])",
  conversationTurn: ":is(.conversation-container, [data-testid='latest-turn-exchange'], [data-test-id='latest-turn-exchange'], article[aria-label='Conversation'] > div > div[id], article > div > div[id])",
  userQuery: ":is(user-query, [data-test-id='user-query'], [data-testid='user-query'], [role='region']:not(bard-sidenav):not(side-navigation-content):not([data-sidenav-island-root]):not([data-test-id='side-nav']):not([data-testid='side-nav']):not([data-chat-container]):not([data-chat-island-root]):not([data-chat-scrollport]):not([lcpregion]):not(user-query *, [data-test-id='user-query'] *, [data-testid='user-query'] *):not(:has([data-test-id='user-query'], [data-testid='user-query'])):has([data-testid='user-prompt-content'], [data-test-id='user-prompt-content'], [data-testid='user-prompt-bubble'], [data-test-id='user-prompt-bubble']))",
  userText: ":is(.query-text, [data-testid='user-prompt-content'], [data-test-id='user-prompt-content'])",
  userLine: ":is(.query-text-line, .query-bullet-item, [data-testid='user-prompt-content'] > :is(p, div), [data-test-id='user-prompt-content'] > :is(p, div))",
  userBubble: ":is(.user-query-bubble-with-background, [data-testid='user-prompt-bubble'], [data-test-id='user-prompt-bubble'])",
  modelResponse: ":is(model-response, [data-test-id='model-response'], [data-testid='model-response'])",
  sparkToggle: "chat-spark-toggle",
  sparkTask: "chat-spark-toggle gem-segmented-button[data-value='40']",
  sparkTaskButton: "chat-spark-toggle gem-segmented-button[data-value='40'] button",
  sparkChat: "chat-spark-toggle gem-segmented-button[data-value='0']",
  modelText: ":is(message-content .markdown-main-panel, message-content .markdown, [data-model-response-turn-id])",
  messageContent: ":is(message-content, [data-model-response-turn-id])",
  thoughts: ":is(thinking-overlay, model-thoughts, spark-thinking-steps, thinking-dots-animation, [data-testid='spark-thinking-steps'], [data-test-id='spark-thinking-steps'], [data-testid='spark-thinking-steps-header'], [data-test-id='spark-thinking-steps-header'], [data-testid='structured-thinking-card'], [data-test-id='structured-thinking-card'], [data-testid='structured-thinking-card-toggle'], [data-test-id='structured-thinking-card-toggle'], [data-testid='chat-turn-thinking'], [data-test-id='chat-turn-thinking'], [data-testid='chat-thought-card'], [data-test-id='chat-thought-card'], [data-testid='thinking-dots-animation'], [data-test-id='thinking-dots-animation'], [data-testid='spark-acknowledgement-row'], [data-test-id='spark-acknowledgement-row'], [data-testid='subagents-status-row'], [data-test-id='subagents-status-row'])",
  responseActions: ":is(message-actions, [data-testid='chat-response-action-bar'], [data-test-id='chat-response-action-bar'])",
  composer: ":is(input-container, [data-chat-composer-dock])",
  inputArea: ":is(input-area-v2 .input-area, input-area-v2, [data-chat-composer-dock] form)",
  editor: ":is(rich-textarea:not(.edit-rich-textarea) .ql-editor:is([contenteditable='true'], [contenteditable='plaintext-only'], [contenteditable='']), [data-chat-composer-dock] [data-test-id='prompt-input']:is([contenteditable='true'], [contenteditable='plaintext-only'], [contenteditable='']), [data-chat-composer-dock] [data-testid='prompt-input']:is([contenteditable='true'], [contenteditable='plaintext-only'], [contenteditable='']), [data-chat-composer-dock] [data-lexical-editor='true']:is([contenteditable='true'], [contenteditable='plaintext-only'], [contenteditable='']))",
  leadingActions: ".leading-actions-wrapper",
  trailingActions: ".trailing-actions-wrapper",
  modeButton: ":is([data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button'])",
  sendButton: ":is([data-test-id='send-button-container'] :is(gem-icon-button.send-button button, button:not([class*='ggpp-'])), [data-testid='send-button-container'] :is(gem-icon-button.send-button button, button:not([class*='ggpp-'])), .send-button-container :is(gem-icon-button.send-button button, button:not([class*='ggpp-'])), :is(input-container, input-area-v2) button.send-button:not([class*='ggpp-']), :is(input-container, input-area-v2) button[aria-label*='Send' i]:not([class*='ggpp-']), :is(input-container, input-area-v2) button[aria-label*='Submit' i]:not([class*='ggpp-']), :is(input-container, input-area-v2) button[aria-label*='Steer' i]:not([class*='ggpp-']), :is(input-container, input-area-v2) button[aria-label*='发送']:not([class*='ggpp-']), :is(input-container, input-area-v2) button[aria-label*='傳送']:not([class*='ggpp-']), :is(input-container, input-area-v2) button[aria-label*='提交']:not([class*='ggpp-']), :is(input-container, input-area-v2) button[aria-label*='引导']:not([class*='ggpp-']), :is(input-container, input-area-v2) button[aria-label*='引導']:not([class*='ggpp-']), [data-chat-composer-dock] button[type='submit']:not([class*='ggpp-']), [data-chat-composer-dock] button[aria-label*='Send' i]:not([class*='ggpp-']), [data-chat-composer-dock] button[aria-label*='Submit' i]:not([class*='ggpp-']), [data-chat-composer-dock] button[aria-label*='Steer' i]:not([class*='ggpp-']), [data-chat-composer-dock] button[aria-label*='发送']:not([class*='ggpp-']), [data-chat-composer-dock] button[aria-label*='傳送']:not([class*='ggpp-']), [data-chat-composer-dock] button[aria-label*='提交']:not([class*='ggpp-']), [data-chat-composer-dock] button[aria-label*='引导']:not([class*='ggpp-']), [data-chat-composer-dock] button[aria-label*='引導']:not([class*='ggpp-']), [data-test-id='send-button']:not([class*='ggpp-']), [data-testid='send-button']:not([class*='ggpp-']), [data-test-id='steer-button']:not([class*='ggpp-']), [data-testid='steer-button']:not([class*='ggpp-']))",
  steer: ":is([data-test-id='steer-button']:not([class*='ggpp-']), [data-testid='steer-button']:not([class*='ggpp-']), :is(input-container, input-area-v2, [data-chat-composer-dock]) button[aria-label*='Steer' i]:not([class*='ggpp-']), :is(input-container, input-area-v2, [data-chat-composer-dock]) button[aria-label*='引导']:not([class*='ggpp-']), :is(input-container, input-area-v2, [data-chat-composer-dock]) button[aria-label*='引導']:not([class*='ggpp-']))",
  stop: ":is([data-test-id='send-button-container'] gem-icon-button.send-button.stop, [data-testid='send-button-container'] gem-icon-button.send-button.stop, .send-button-container gem-icon-button.send-button.stop, :is(input-container, input-area-v2) button.send-button.stop, :is(input-container, input-area-v2) button[aria-label*='Stop' i]:not([class*='ggpp-']), :is(input-container, input-area-v2) button:has([fonticon='stop'], [data-mat-icon-name='stop']), [data-test-id='stop-button'], [data-testid='stop-button'], button[data-test-id='stop-button'], button[data-testid='stop-button'], button[aria-label='Stop response'], button[aria-label='Stop generating' i], [data-chat-composer-dock] button[aria-label='Stop' i], [data-chat-composer-dock] button[aria-label^='Stop' i], [data-chat-composer-dock] button[aria-label*='Stop' i]:not([class*='ggpp-']), [data-chat-composer-dock] [role='button'][aria-label^='Stop' i], [data-chat-composer-dock] button:has([fonticon='stop'], [data-mat-icon-name='stop']), button[aria-label*='停止']:not([class*='ggpp-']), button[aria-label*='中止']:not([class*='ggpp-']))",
  mic: ":is(speech-dictation-mic-button, :is(input-container, input-area-v2) button[aria-label*='Dictate' i], :is(input-container, input-area-v2) button:has([fonticon='mic'], [data-mat-icon-name='mic']), [data-chat-composer-dock] button[aria-label='Dictate'], [data-chat-composer-dock] button[aria-label*='Dictate' i], [data-chat-composer-dock] button[aria-label*='Microphone' i], [data-chat-composer-dock] button[aria-label*='语音输入'], [data-chat-composer-dock] button[aria-label*='語音輸入'], [data-chat-composer-dock] button[aria-label*='听写'], [data-chat-composer-dock] button[aria-label*='聽寫'], [data-chat-composer-dock] button[aria-label*='麦克风'], [data-chat-composer-dock] button[aria-label*='麥克風'], [data-chat-composer-dock] button:has([fonticon='mic'], [data-mat-icon-name='mic']))",
  sidenav: ":is(side-navigation-content, [data-sidenav-island-root], [data-test-id='side-nav'], [data-testid='side-nav'], bard-sidenav)",
  sidenavToggle: ":is(side-navigation-content button[aria-label='Close sidebar'], [data-test-id='side-nav-close-button'], [data-testid='side-nav-close-button'], [data-test-id='side-nav-sparkle-button']:not([aria-label*='Gemini' i]):not([aria-label*='New' i]):not([aria-label*='新']), [data-testid='side-nav-sparkle-button']:not([aria-label*='Gemini' i]):not([aria-label*='New' i]):not([aria-label*='新']), button[aria-label='Open sidebar'], button[aria-label='Main menu'], button[aria-label='開啟側欄'], button[aria-label='關閉側欄'], button[aria-label='收合側欄'], button[aria-label='展開側欄'], button[aria-label='打开侧边栏'], button[aria-label='关闭侧边栏'], button[aria-label='收起侧边栏'], button[aria-label='展开侧边栏'], button[aria-label='打开侧栏'], button[aria-label='关闭侧栏'], button[aria-label='主選單'], button[aria-label='主菜单'])",
  conversationRow: ":is(gem-nav-list-item[data-test-id='conversation'], [data-test-id='conversation'], [data-testid='conversation'])",
  conversationTitle: ":is(.title-text, [data-test-id='conversation-title'], [data-testid='conversation-title'])",
  conversationLink: ":is(a[href*='/app/']:not([href*='/app/download']), a[href*='/gem/'], a[href*='/chat/'], a[data-conversation-id]):not([href*='SignOutOptions']):not([href*='accounts.google.com'])",
  rowMenuButton: ":is([data-test-id='actions-menu-button'], [data-testid='actions-menu-button'], .ggpp-cls-menu-btn)",
  accountFooter: ":is(sidenav-mavatar-footer, [data-test-id='side-nav'] div:has(> [data-test-id='settings-and-help-button'], > [data-testid='settings-and-help-button']), [data-testid='side-nav'] div:has(> [data-test-id='settings-and-help-button'], > [data-testid='settings-and-help-button']), [data-sidenav-island-root] div:has(> a[gem-open-account-menu]))",
  topBar: ":is(top-bar-actions, [data-testid='chat-mobile-header'], [data-test-id='chat-mobile-header'], [data-header-mode] > div > div:has(+ :is([data-testid='chat-split-layout'], [data-test-id='chat-split-layout'])), [data-header-mode] > div:not(:has([data-testid='chat-split-layout'], [data-test-id='chat-split-layout'], [data-chat-composer-dock])):has([data-test-id='conversation-actions-menu-icon-button'], [data-testid='conversation-actions-menu-icon-button'], [data-test-id='g1-dynamic-advanced-upsell-button'], [data-testid='g1-dynamic-advanced-upsell-button'], [data-test-id='temp-chat-button'], [data-testid='temp-chat-button']))",
  conversationMenuButton: ":is(conversation-actions-icon, [data-test-id='conversation-actions-menu-icon-button'], [data-testid='conversation-actions-menu-icon-button'])",
  tempChatButton: ":is(gem-icon-button.temp-chat-button, temp-chat-button, [data-test-id='temp-chat-button'], [data-testid='temp-chat-button'], [data-test-id='temporary-chat-button'], [data-testid='temporary-chat-button'], [data-test-id*='temp-chat' i], [data-testid*='temp-chat' i], [data-test-id*='temporary-chat' i], [data-testid*='temporary-chat' i])",
  zeroState: ":is(modular-zero-state, zero-state-block-picker, [data-chat-island-root]:not(:has([data-test-id='user-query'], [data-testid='user-query'], [data-test-id='model-response'], [data-testid='model-response'])), [data-chat-container]:not(:has([data-test-id='user-query'], [data-testid='user-query'], [data-test-id='model-response'], [data-testid='model-response'])))",
  greeting: ":is(.greeting-container h1.greeting-headline, h1.greeting-headline, modular-zero-state assistant-messages-primary h1, modular-zero-state h1:not(.ggpp-greeting), :is([data-chat-island-root], [data-chat-container]):not(:has([data-test-id='user-query'], [data-testid='user-query'], [data-test-id='model-response'], [data-testid='model-response'])) h1:not(.ggpp-greeting))",
  overlay: ":is(.cdk-overlay-container, [data-base-ui-portal], [data-floating-ui-portal])",
  error: ":is(response-container .error-message, .response-error, [data-test-id='error-message'], [data-testid='error-message'])",
  codeBlock: ":is(code-block, [data-testid='code-block'], [data-test-id='code-block'])",
  immersiveChip: "immersive-entry-chip",
  immersiveHost: IMMERSIVE_HOST_SELECTOR,
  inlinePreview: "inline-preview",
  canvasWindow: CANVAS_WINDOW_SELECTOR,
  goalBadge: "remy-goal-status-badge",
  trailingSlot: ".trailing-slot-content",
} as const;

export type Role = "user" | "model";

const INTERRUPT =
  /you stopped this response|response (was )?stopped|你已[让讓]系[统統]停止|你已停止[这這][则則]回[复覆應]|已停止(?:生成|產生|回答|回[复覆應])/i;
/** Gemini reports failed replies as ordinary reply text, e.g. "I encountered an error doing what you asked. Could you try again?" */
const ERROR_TEXT =
  /^(something went wrong|an error occurred|i encountered an error|gemini encountered a delay processing the request|出了[点點][问問][题題]|(?:系[统統])?[发發]生[错錯][误誤]|我遇到(?:了)?[错錯][误誤]|出[错錯]了|(?:Gemini\s*)?[处處]理[请請]求[时時]遇到延[迟遲])/i;

export interface ResponseEvent {
  conversationId: string | null;
  title: string;
  hidden: boolean;
  responseId?: string | null;
  responseEl?: HTMLElement | null;
  text?: string;
  error?: boolean;
  interrupted?: boolean;
  duration?: number;
  startedAt?: number;
  turnStartedAt?: number;
  turnDuration?: number;
  workflowStartedAt?: number;
  workflowDuration?: number;
  resumed?: boolean;
  clampedStall?: boolean;
  workflowComplete?: boolean;
  replyTurnAlreadyEnded?: boolean;
}

export interface Message {
  role: Role;
  el: HTMLElement;
  index: number;
  text: string;
}

export interface Route {
  href: string;
  path: string;
  conversationId: string | null;
  isHome: boolean;
}

export type Watcher = (el: HTMLElement) => void | (() => void);

function parseRoute(): Route {
  const path = location.pathname.replace(/^\/u\/\d+/, "");
  const m = path.match(/\/(?:app|gem\/[^/]+|chat)\/((?:c_)?[0-9a-f]{8,})/i);
  return {
    href: location.href,
    path,
    conversationId: m ? normalizeConversationId(m[1]) : null,
    isHome: /^\/(app|gem\/[^/]+)?\/?$/.test(path),
  };
}

function textOf(el: Element | null | undefined) {
  return (el as HTMLElement | null)?.innerText?.trim() || el?.textContent?.trim() || "";
}

const EDITOR_BLOCK_TAGS = new Set(["P", "DIV", "LI", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "PRE"]);
const EDITOR_LIST_TAGS = new Set(["UL", "OL"]);

/**
 * Read plain text from Quill's `.ql-editor` without Chromium's `innerText`
 * inflating `<p>` / `<p><br></p>` paragraph boundaries into extra blank lines.
 */
function normalizeEditorExtractedText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/^[ \t]+$/gm, "")
    .trim();
}

const EDITOR_SR_ONLY_SEL = ".sr-only, .cdk-visually-hidden, .visually-hidden";
const EDITOR_MENTION_CHIP_SEL =
  "[data-at-mention-chip], [data-mention-tool-name], .query-mention-chip, [data-mention-name], .mention-chip, .ql-mention, span.mention[data-denotation-char='@'], .extension-mention, .inline-chip, [data-chip-raw-text], [data-doc-chip-title]";
const COMPOSER_ATTACHMENT_PREVIEW_SEL =
  "uploader-file-preview, user-query-file-preview, .file-preview-container, .uploaded-file-preview, .attachment-preview, .xap-file-upload-preview, [data-test-id*='file-preview' i], [data-test-id*='attachment-preview' i], [data-test-id*='attachment' i], [data-testid*='file-preview' i], [data-testid*='attachment-preview' i], [data-testid*='attachment' i]";
const COMPOSER_QUOTE_BANNER_SEL =
  "[data-testid='composer-quote-banner'], [data-test-id='composer-quote-banner'], quoted-text, selection-quote, reply-preview, [data-testid*='quote-banner' i], [data-test-id*='quote-banner' i], [data-testid*='composer-quote' i], [data-test-id*='composer-quote' i]";
const COMPOSER_QUOTE_IGNORE_ANCESTOR_SEL =
  "[data-ggpp-silent-mask], [data-ggpp-own], .ggpp-chatbar, #ggpp-layer, user-query, [data-test-id='user-query'], [data-testid='user-query'], [data-testid='user-submitted-quote'], [data-test-id='user-submitted-quote'], [data-testid='user-submitted-quotes'], [data-test-id='user-submitted-quotes'], model-response, [data-test-id='model-response'], [data-testid='model-response'], [data-chat-scrollport], infinite-scroller, chat-history";

export function composerHasQuoteBanner(root: ParentNode | Element | null | undefined): boolean {
  if (!root || typeof (root as ParentNode).querySelector !== "function") return false;
  if (typeof (root as ParentNode).querySelectorAll !== "function") {
    return Boolean((root as ParentNode).querySelector(COMPOSER_QUOTE_BANNER_SEL));
  }
  for (const qEl of Array.from((root as ParentNode).querySelectorAll(COMPOSER_QUOTE_BANNER_SEL))) {
    if ((qEl as HTMLElement).hidden === true || qEl.getAttribute?.("aria-hidden") === "true") continue;
    if ((qEl as HTMLElement).closest?.(COMPOSER_QUOTE_IGNORE_ANCESTOR_SEL)) continue;
    return true;
  }
  return false;
}

export function composerHasStagedAttachments(root: ParentNode | Element | null | undefined): boolean {
  if (!root || typeof (root as ParentNode).querySelector !== "function") return false;
  const el = root as Element;
  const scope =
    (typeof el.closest === "function" ? el.closest("[data-chat-composer-dock], input-container, input-area-v2, form") : null) ??
    el;
  const explicitPreviewSel =
    "uploader-file-preview, user-query-file-preview, .uploaded-file-preview, .xap-file-upload-preview";
  if (typeof scope.querySelectorAll === "function") {
    for (const p of Array.from(scope.querySelectorAll(explicitPreviewSel))) {
      if ((p as HTMLElement).closest?.("[data-ggpp-silent-mask], [data-ggpp-own]")) continue;
      return true;
    }
  } else if (typeof scope.querySelector === "function") {
    const p = scope.querySelector(explicitPreviewSel);
    if (p && !(p as HTMLElement).closest?.("[data-ggpp-silent-mask], [data-ggpp-own]")) {
      return true;
    }
  }
  if (typeof scope.querySelectorAll === "function") {
    for (const c of Array.from(
      scope.querySelectorAll(
        "[data-testid='attachment-tile'], [data-test-id='attachment-tile'], .file-preview-container, .attachment-preview, .attachment-preview-wrapper, [data-test-id*='attachment' i], [data-test-id*='file-preview' i], [data-testid*='attachment' i], [data-testid*='file-preview' i]",
      ),
    )) {
      if ((c as HTMLElement).closest?.("[data-ggpp-silent-mask], [data-ggpp-own]")) continue;
      const tag = (c.tagName || "").toLowerCase();
      if (tag === "button" || tag === "input" || c.getAttribute?.("role") === "button") continue;
      const tid = `${c.getAttribute?.("data-test-id") ?? ""} ${c.getAttribute?.("data-testid") ?? ""}`;
      if (/\battachment-tile\b/i.test(tid)) return true;
      if (!c.children || c.children.length === 0) continue;
      if (/attachment/i.test(tid) && !/preview|chip|card|item|list|tile/i.test(tid)) {
        const onlyAddTrigger =
          c.children.length === 1 &&
          c.firstElementChild?.tagName?.toLowerCase() === "button" &&
          !c.querySelector?.("img, video, audio, .file-preview-container, [data-test-id*='preview' i], [data-testid*='preview' i]");
        if (onlyAddTrigger) continue;
      }
      return true;
    }
    const dock =
      (typeof scope.matches === "function" && scope.matches("[data-chat-composer-dock]")
        ? scope
        : scope.querySelector("[data-chat-composer-dock]")) ?? scope;
    if (typeof dock.querySelectorAll === "function") {
      for (const img of Array.from(
        dock.querySelectorAll(
          "img[src^='blob:'], img[src^='data:image/'], img[src^='https://lh3.googleusercontent.com/'], img[src^='https://contribution.usercontent.google.com/'], ul li img",
        ),
      )) {
        if (
          (img as HTMLElement).closest?.(
            "[data-ggpp-silent-mask], .ggpp-chatbar, [data-ggpp-own], [data-lexical-editor='true'], .ql-editor, rich-textarea, [data-test-id='prompt-input'], [data-testid='prompt-input'], button[aria-label*='Avatar' i], a[href*='SignOutOptions']",
          )
        ) {
          continue;
        }
        return true;
      }
    }
  }
  return false;
}

declare const unsafeWindow: (Window & typeof globalThis) | undefined;
declare const cloneInto:
  | undefined
  | (<T>(obj: T, targetScope: object, options?: { cloneFunctions?: boolean }) => T);

function resolveIslandPageWindow(ed?: Element | null): any {
  const docWin = ed?.ownerDocument?.defaultView as any;
  try {
    if (docWin?.wrappedJSObject) return docWin.wrappedJSObject;
  } catch {
    /* ignore Xray errors */
  }
  try {
    if (docWin && typeof unsafeWindow === "undefined") return docWin;
  } catch {
    /* ignore */
  }
  try {
    if (typeof unsafeWindow !== "undefined" && unsafeWindow) {
      if (!docWin || docWin === (typeof window !== "undefined" ? window : null) || docWin === unsafeWindow) {
        return unsafeWindow;
      }
      return docWin;
    }
  } catch {
    /* ignore */
  }
  return docWin ?? (typeof window !== "undefined" ? window : null);
}

function invokeIslandPageFn(pageWin: any, receiver: any, fn: any, args: unknown[] = []): unknown {
  if (typeof fn !== "function") return undefined;
  try {
    if (pageWin && typeof pageWin.Reflect?.apply === "function" && typeof pageWin.Array === "function") {
      const pageArgs = new pageWin.Array();
      for (const a of args) pageArgs.push(a);
      return pageWin.Reflect.apply(fn, receiver, pageArgs);
    }
  } catch {
    /* fall through to direct apply */
  }
  return fn.apply(receiver, args);
}

function collectIslandFiberTargets(
  rawCandidates: Array<Element | null | undefined>,
  pageWin?: any,
): any[] {
  const seen = new Set<any>();
  const out: any[] = [];
  const pushTarget = (t: any) => {
    if (!t || (typeof t !== "object" && typeof t !== "function") || seen.has(t)) return;
    seen.add(t);
    out.push(t);
  };
  for (const rawCand of rawCandidates) {
    if (!rawCand) continue;
    try {
      if ((rawCand as any).wrappedJSObject) pushTarget((rawCand as any).wrappedJSObject);
    } catch {
      /* ignore Xray errors */
    }
    pushTarget(rawCand);
  }
  try {
    const pageDoc = pageWin?.document;
    const firstOwner = rawCandidates.find(Boolean)?.ownerDocument;
    if (pageDoc && firstOwner && pageDoc !== firstOwner && typeof pageDoc.querySelector === "function") {
      const pageEd = pageDoc.querySelector(
        "[data-chat-composer-dock] [data-test-id='prompt-input'][contenteditable='true'], [data-chat-composer-dock] [data-testid='prompt-input'][contenteditable='true'], [data-chat-composer-dock] [data-lexical-editor='true'][contenteditable='true']",
      );
      if (pageEd) {
        try {
          if (pageEd.wrappedJSObject) pushTarget(pageEd.wrappedJSObject);
        } catch {
          /* ignore */
        }
        pushTarget(pageEd.closest?.("form"));
        pushTarget(pageEd);
        pushTarget(pageEd.parentElement);
      }
    }
  } catch {
    /* ignore cross-compartment document lookup errors */
  }
  return out;
}

function getReactFiberFromElement(cand: any): any {
  if (!cand) return null;
  try {
    for (const k of Object.keys(cand)) {
      if (k.startsWith("__reactFiber$")) return cand[k];
    }
  } catch {
    /* ignore */
  }
  return null;
}

function findIslandComposerUploadPending(scope: Element): boolean {
  const pageWin = resolveIslandPageWindow(scope);
  const targets = collectIslandFiberTargets(
    [
      typeof scope.matches === "function" && scope.matches("form") ? scope : scope.querySelector?.("form"),
      scope.querySelector?.("[data-lexical-editor='true'], [data-test-id='prompt-input'], [data-testid='prompt-input']"),
      scope,
    ],
    pageWin,
  );
  for (const cand of targets) {
    let f: any = getReactFiberFromElement(cand);
    let step = 0;
    while (f && step < 70) {
      const props = f.memoizedProps;
      if (props && (props.uploadsPending === true || props.isPendingUploadSubmit === true)) {
        return true;
      }
      f = f.return;
      step++;
    }
  }
  return false;
}

export function composerHasPendingAttachmentUpload(root: ParentNode | Element | null | undefined): boolean {
  if (!root || typeof (root as ParentNode).querySelectorAll !== "function") return false;
  const el = root as Element;
  const scope =
    (typeof el.closest === "function" ? el.closest("[data-chat-composer-dock], input-container, input-area-v2, form") : null) ??
    el;
  if (typeof scope.querySelectorAll !== "function") return false;
  if (findIslandComposerUploadPending(scope)) return true;
  for (const ind of Array.from(
    scope.querySelectorAll(
      "[role='progressbar'], [aria-busy='true'], mat-spinner, mat-progress-spinner, mat-progress-bar, [data-testid*='progress' i], [data-test-id*='progress' i], [data-testid*='uploading' i], [data-test-id*='uploading' i]",
    ),
  )) {
    if ((ind as HTMLElement).closest?.("[data-ggpp-silent-mask], [data-ggpp-own], .ggpp-chatbar")) continue;
    return true;
  }
  return false;
}

interface IslandComposerControllerRefs {
  clearDraftText?: () => void;
  collapsePill?: () => void;
  resetAfterSend?: () => void;
  notifyUserInput?: () => void;
}

/**
 * Locate Neon Island UI's React composer controller imperative handles (`clearDraftText`, `collapsePill`,
 * `resetAfterSend`) and `useDraftPersistence.notifyUserInput` across page-world / Xray / isolated-sandbox fibers.
 */
function findIslandComposerControllerRefs(ed: HTMLElement | null): IslandComposerControllerRefs {
  const out: IslandComposerControllerRefs = {};
  if (!ed) return out;
  const pageWin = resolveIslandPageWindow(ed);
  const targets = collectIslandFiberTargets([ed.closest?.("form"), ed, ed.parentElement], pageWin);
  const inspectHandleObj = (refCur: any) => {
    if (!refCur || typeof refCur !== "object" || (typeof Element !== "undefined" && refCur instanceof Element)) {
      return;
    }
    if (!out.clearDraftText && typeof refCur.clearDraftText === "function") {
      const targetRef = refCur;
      out.clearDraftText = () => {
        try {
          out.notifyUserInput?.();
        } catch {
          /* ignore */
        }
        invokeIslandPageFn(pageWin, targetRef, targetRef.clearDraftText, []);
      };
    }
    if (!out.collapsePill && typeof refCur.collapsePill === "function") {
      const targetRef = refCur;
      out.collapsePill = () => {
        invokeIslandPageFn(pageWin, targetRef, targetRef.collapsePill, []);
      };
    }
    if (!out.resetAfterSend && typeof refCur.resetAfterSend === "function") {
      const targetRef = refCur;
      out.resetAfterSend = () => {
        invokeIslandPageFn(pageWin, targetRef, targetRef.resetAfterSend, []);
      };
    }
    if (
      !out.notifyUserInput &&
      typeof refCur.notifyUserInput === "function" &&
      typeof refCur.handlePromptSubmitted === "function"
    ) {
      const targetPersistence = refCur;
      out.notifyUserInput = () => {
        invokeIslandPageFn(pageWin, targetPersistence, targetPersistence.notifyUserInput, []);
      };
    }
  };

  for (const cand of targets) {
    if (out.clearDraftText && out.collapsePill && out.resetAfterSend && out.notifyUserInput) break;
    let f: any = getReactFiberFromElement(cand);
    let step = 0;
    while (
      f &&
      step < 80 &&
      (!out.clearDraftText || !out.collapsePill || !out.resetAfterSend || !out.notifyUserInput)
    ) {
      try {
        if (f.ref && typeof f.ref === "object") inspectHandleObj(f.ref.current);
      } catch {
        /* ignore */
      }
      try {
        inspectHandleObj(f.memoizedProps?.ref?.current);
      } catch {
        /* ignore */
      }
      try {
        if (!out.collapsePill && typeof f.memoizedProps?.onPillExpandedChange === "function") {
          const setPill = f.memoizedProps.onPillExpandedChange;
          out.collapsePill = () => {
            invokeIslandPageFn(pageWin, undefined, setPill, [false]);
          };
        }
      } catch {
        /* ignore */
      }
      try {
        let h = f.memoizedState;
        let hi = 0;
        while (h && hi < 90 && (!out.clearDraftText || !out.notifyUserInput)) {
          const ms = h.memoizedState;
          if (ms && typeof ms === "object") {
            if (ms.current && typeof ms.current === "object") inspectHandleObj(ms.current);
            inspectHandleObj(ms);
          }
          h = h.next;
          hi++;
        }
      } catch {
        /* ignore */
      }
      try {
        const mc = f.updateQueue?.memoCache?.data;
        if (!out.notifyUserInput && Array.isArray(mc)) {
          for (const slot of mc) {
            if (!Array.isArray(slot)) continue;
            for (const item of slot) {
              if (item && typeof item === "object") inspectHandleObj(item);
            }
          }
        }
      } catch {
        /* ignore */
      }
      f = f.return;
      step++;
    }
  }
  return out;
}

const ATTACHMENT_REMOVE_LABEL_RE =
  /(?:(?<![\p{L}\p{N}])(?:remove|delete|cancel|close|clear|dismiss|supprimer|retirer|effacer|annuler|fermer|entfernen|löschen|abbrechen|schließen|eliminar|quitar|borrar|cancelar|cerrar|remover|excluir|apagar|fechar|rimuovi|elimina|cancella|annulla|chiudi|verwijderen|wissen|annuleren|sluiten|удалить|убрать|отменить|закрыть|очистить|usuń|anuluj|zamknij|kaldır|sil|iptal|kapat|xóa|gỡ|hủy|đóng|hapus|batal|tutup)(?![\p{L}\p{N}])|移除|删除|刪除|取消|关闭|關閉|清除|清空|舍弃|捨棄|削除|取り消し|閉じる|クリア|삭제|제거|취소|닫기|지우기|ลบ|ยกเลิก|ปิด|हटाएं|हटाएँ|मिटाएं|रद्द करें|बंद करें|إزالة|حذف|إلغاء|إغلاق)/iu;
const ATTACHMENT_NEVER_CLICK_ACTION_RE =
  /(?:(?<![\p{L}\p{N}])(?:send|submit|steer|stop|dictate|microphone|mic|edit|annotate|draw|crop|trim|cut|more_horiz|chevron|arrow_upward|keyboard_arrow|download|play|pause)(?![\p{L}\p{N}])|发送|傳送|提交|引导|引導|停止|中止|语音|語音|听写|聽寫|麦克风|麥克風|编辑|編輯|标注|標註|開啟輸入選單|打开输入菜单|編集|送信|수정|편집|전송|modifier|bearbeiten|editar|modifica)/iu;
const ATTACHMENT_ADD_ONLY_ACTION_RE =
  /(?:(?<![\p{L}\p{N}])(?:add|upload|attach|plus|drive)(?![\p{L}\p{N}])|添加|新增|上传|上傳|附件|追加|アップロード|추가|업로드|ajouter|hochladen|subir|aggiungi)/iu;
const ATTACHMENT_PREVIEW_OPEN_ONLY_RE = /(?:(?<![\p{L}\p{N}])preview(?![\p{L}\p{N}])|预览|預覽|プレビュー|미리보기)/iu;

const ATTACHMENT_REMOVE_JSLOG_RE = /^(?:305702|188891)(?:[;,\s]|$)/;
const ATTACHMENT_NEVER_CLICK_JSLOG_RE = /^(?:335684)(?:[;,\s]|$)/;
const ATTACHMENT_REMOVE_TESTID_RE =
  /\b(?:remove|delete|clear|close|cancel|dismiss)[-_]*(?:attachment|file|chip|tile|media|image|item|region|window)\b/i;

const ATTACHMENT_CLOSE_ICON_TOKENS = new Set([
  "close",
  "close_small",
  "cancel",
  "clear",
  "delete",
  "remove",
  "×",
  "✕",
  "✖",
]);

const ATTACHMENT_NEVER_CLICK_ICON_TOKENS = new Set([
  "edit",
  "draw",
  "brush",
  "crop",
  "content_cut",
  "cut",
  "trim",
  "auto_fix",
  "auto_fix_high",
  "send",
  "arrow_upward",
  "north",
  "stop",
  "stop_circle",
  "mic",
  "microphone",
  "graphic_eq",
  "more_horiz",
  "more_vert",
  "chevron",
  "chevron_left",
  "chevron_right",
  "keyboard_arrow",
  "keyboard_arrow_up",
  "keyboard_arrow_down",
  "expand_more",
  "expand_less",
  "add",
  "add_circle",
  "plus",
  "attach_file",
  "upload",
  "upload_file",
  "folder",
  "drive",
  "add_to_drive",
  "play_arrow",
  "pause",
  "visibility",
  "open_in_new",
  "download",
]);

/**
 * Strip quoted or extension-bearing filenames interpolated into `aria-label` (e.g.
 * `Remove edit_crop_send_stop_mic.png`, `移除「edit_send.png」`, `crop_1.pngを削除`)
 * so words inside the user's filename never collide with `ATTACHMENT_NEVER_CLICK_ACTION_RE`.
 */
function stripAttachmentLabelFilenames(raw: string): string {
  const withoutQuotes = raw.replace(
    /["'“”‘’「」『』《》][^"'“”‘’「」『』《》]+["'“”‘’「」『』《》]/g,
    " ",
  );
  const base = withoutQuotes.trim().length > 0 ? withoutQuotes : raw;
  const withoutExtFiles = base.replace(
    /[^\s"'“”‘’「」『』《》()]+\.[a-z0-9]{1,8}(?![a-z0-9_-])/giu,
    " ",
  );
  return (withoutExtFiles.trim().length > 0 ? withoutExtFiles : base).replace(/\s+/g, " ").trim();
}

function collectAttachmentButtonIconTokens(b: HTMLElement, hostGemBtn: Element | null): string[] {
  const tokens: string[] = [];
  const push = (raw: string | null | undefined) => {
    const t = raw?.trim().toLowerCase();
    if (t) tokens.push(t);
  };
  push(b.getAttribute?.("fonticon"));
  push(b.getAttribute?.("data-mat-icon-name"));
  push(hostGemBtn?.getAttribute?.("fonticonname"));
  if (typeof b.querySelectorAll === "function") {
    for (const ic of Array.from(b.querySelectorAll("[fonticon], [data-mat-icon-name], mat-icon"))) {
      push(ic.getAttribute?.("fonticon"));
      push(ic.getAttribute?.("data-mat-icon-name"));
      if ((ic.tagName || "").toLowerCase() === "mat-icon" && (!ic.children || ic.children.length === 0)) {
        push(ic.textContent);
      }
    }
    for (const sp of Array.from(b.querySelectorAll("span[aria-hidden='true']"))) {
      if (!sp.children || sp.children.length === 0) {
        push(sp.textContent);
      }
    }
  }
  return tokens;
}

/**
 * Clear residual staged file/image attachments from Gemini's composer across both Neon Island
 * (`<li><div data-test-id="attachment-tile">...<button aria-label="Remove ..."><span>close</span></button></div></li>`
 * and `ref.current.resetAfterSend()`) and Legacy Angular (`uploader-file-preview`, `.file-preview-container`,
 * `<gem-icon-button class="gem-attachment-close-button"><button aria-label="Remove attachment">` without `type` attr).
 */
export function clearComposerStagedAttachments(
  root: ParentNode | Element | null | undefined,
  ed?: HTMLElement | null,
  opts?: { preferRemoveButtons?: boolean },
): boolean {
  if (!root || typeof (root as ParentNode).querySelectorAll !== "function") return true;
  const el = root as Element;
  const scope =
    (typeof el.closest === "function" ? el.closest("[data-chat-composer-dock], input-container, input-area-v2, form") : null) ??
    el;
  if (typeof scope.querySelectorAll !== "function") return true;

  const scheduleDelayedAttachmentDraftPurge = () => {
    if (!ed) return;
    const docWin = ed.ownerDocument?.defaultView ?? (typeof window !== "undefined" ? window : null);
    if (typeof docWin?.setTimeout !== "function") return;
    for (const delay of [90, 240, 480]) {
      docWin.setTimeout(() => {
        if (!composerHasStagedAttachments(scope)) {
          purgePersistedGeminiChatDraft(ed, undefined, { clearAttachments: true });
        }
      }, delay);
    }
  };

  if (!opts?.preferRemoveButtons && ed) {
    let invokedReset = false;
    try {
      const resetFn = findIslandComposerControllerRefs(ed).resetAfterSend;
      if (typeof resetFn === "function") {
        resetFn();
        invokedReset = true;
      }
    } catch {
      /* ignore */
    }
    if (!composerHasStagedAttachments(scope)) {
      purgePersistedGeminiChatDraft(ed, undefined, { clearAttachments: true });
      return true;
    }
    if (invokedReset) {
      scheduleDelayedAttachmentDraftPurge();
    }
  }

  const clicked = new Set<HTMLElement>();
  const tryClickRemoveButton = (b: HTMLElement, inExplicitPreview: boolean): boolean => {
    if (clicked.has(b)) return false;
    if (b.closest?.("[data-ggpp-own], .ggpp-chatbar, [data-ggpp-silent-mask]")) return false;
    // CRITICAL: Check explicit `getAttribute("type")` rather than IDL `b.type === "submit"`!
    // Per WHATWG HTML5 §4.10.6, `<button>` without a `type` attribute (such as Angular's
    // `<gem-icon-button><button aria-label="Remove attachment">`) defaults `b.type` to `"submit"`.
    const explicitType =
      typeof b.getAttribute === "function"
        ? (b.getAttribute("type") ?? "").trim().toLowerCase()
        : typeof (b as HTMLButtonElement).type === "string"
          ? (b as HTMLButtonElement).type.trim().toLowerCase()
          : "";
    if (explicitType === "submit") return false;
    if (
      (b as HTMLButtonElement).disabled === true ||
      b.hasAttribute?.("disabled") ||
      (b.getAttribute?.("aria-disabled") ?? "").trim().toLowerCase() === "true"
    ) {
      return false;
    }

    const hostGemBtn =
      typeof b.closest === "function" ? b.closest("gem-icon-button") : null;
    if (
      b.classList?.contains("gem-attachment-edit-button") ||
      hostGemBtn?.classList?.contains("gem-attachment-edit-button")
    ) {
      return false;
    }

    const jslog = `${b.getAttribute?.("jslog") ?? ""} ${hostGemBtn?.getAttribute?.("jslog") ?? ""}`.trim();
    if (jslog && ATTACHMENT_NEVER_CLICK_JSLOG_RE.test(jslog)) return false;
    const veAttr = (b.getAttribute?.("data-ve") ?? b.getAttribute?.("data-ve-id") ?? "").trim();
    if (veAttr === "335684") return false;

    const iconTokens = collectAttachmentButtonIconTokens(b, hostGemBtn);
    if (iconTokens.some((tok) => ATTACHMENT_NEVER_CLICK_ICON_TOKENS.has(tok))) {
      return false;
    }

    const bTid = `${b.getAttribute?.("data-test-id") ?? ""} ${b.getAttribute?.("data-testid") ?? ""}`.trim();

    // Pass 1: Structural remove identity (100% immune to poisoned filenames & UI language).
    const hasStructuralRemoveIdentity =
      Boolean(b.classList?.contains("gem-attachment-close-button")) ||
      Boolean(hostGemBtn?.classList?.contains("gem-attachment-close-button")) ||
      (Boolean(jslog) && ATTACHMENT_REMOVE_JSLOG_RE.test(jslog)) ||
      veAttr === "188891" ||
      veAttr === "305702" ||
      (Boolean(bTid) && ATTACHMENT_REMOVE_TESTID_RE.test(bTid)) ||
      (inExplicitPreview && iconTokens.some((tok) => ATTACHMENT_CLOSE_ICON_TOKENS.has(tok)));

    if (hasStructuralRemoveIdentity) {
      clicked.add(b);
      b.click();
      return true;
    }

    // Pass 2: Filename-stripped multi-locale label classification.
    const rawLabel = [
      b.getAttribute?.("aria-label") ?? "",
      (b as HTMLElement).title ?? "",
      hostGemBtn?.getAttribute?.("arialabel") ?? "",
      b.textContent ?? "",
      bTid,
      iconTokens.join(" "),
    ]
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    const cleanedLabel = stripAttachmentLabelFilenames(rawLabel).toLowerCase();
    if (ATTACHMENT_NEVER_CLICK_ACTION_RE.test(cleanedLabel)) return false;
    const isExplicitRemove = ATTACHMENT_REMOVE_LABEL_RE.test(cleanedLabel);
    if (
      !isExplicitRemove &&
      (ATTACHMENT_ADD_ONLY_ACTION_RE.test(cleanedLabel) || ATTACHMENT_PREVIEW_OPEN_ONLY_RE.test(cleanedLabel))
    ) {
      return false;
    }
    if (isExplicitRemove || (!cleanedLabel && inExplicitPreview)) {
      clicked.add(b);
      b.click();
      return true;
    }
    return false;
  };

  // 1. Direct buttons inside preview elements
  for (const b of Array.from(
    scope.querySelectorAll<HTMLElement>(
      "uploader-file-preview button, uploader-file-preview [role='button'], .attachment-preview-wrapper button, .attachment-preview-wrapper [role='button'], user-query-file-preview button, .uploaded-file-preview button, .file-preview-container button, .xap-file-upload-preview button, [data-test-id*='file-preview' i] button, [data-test-id*='attachment' i] button, [data-testid*='file-preview' i] button, [data-testid*='attachment' i] button",
    ),
  )) {
    const inExplicit = Boolean(
      b.closest?.(
        "uploader-file-preview, .attachment-preview-wrapper, user-query-file-preview, .uploaded-file-preview, .file-preview-container, .xap-file-upload-preview, [data-test-id*='file-preview' i], [data-testid*='file-preview' i], [data-testid='attachment-tile'], [data-test-id='attachment-tile']",
      ),
    );
    tryClickRemoveButton(b, inExplicit);
  }

  // 2. Neon Island sibling remove button inside `<li>` or wrapper around `[data-testid='attachment-tile']` or preview `<img>`
  const anchorNodes = Array.from(
    scope.querySelectorAll<HTMLElement>(
      "[data-testid='attachment-tile'], [data-test-id='attachment-tile'], img[src^='blob:'], img[src^='data:image/'], img[src^='https://lh3.googleusercontent.com/'], img[src^='https://contribution.usercontent.google.com/'], ul li img",
    ),
  );
  for (const node of anchorNodes) {
    if (
      node.closest?.(
        "[data-ggpp-silent-mask], .ggpp-chatbar, [data-ggpp-own], [data-lexical-editor='true'], .ql-editor, rich-textarea, [data-test-id='prompt-input'], [data-testid='prompt-input'], button[aria-label*='Avatar' i]",
      )
    ) {
      continue;
    }
    let cur: HTMLElement | null = node.parentElement;
    for (let depth = 0; cur && cur !== scope && depth < 5; depth++, cur = cur.parentElement) {
      if (
        cur.matches?.("[data-chat-composer-dock], form, input-container, input-area-v2") ||
        cur.querySelector?.("[data-lexical-editor='true'], [data-test-id='prompt-input'], [data-testid='prompt-input'], rich-textarea")
      ) {
        break;
      }
      let hit = false;
      for (const b of Array.from(cur.querySelectorAll<HTMLElement>("button, [role='button']"))) {
        if (tryClickRemoveButton(b, cur.tagName === "LI")) {
          hit = true;
        }
      }
      if (hit) break;
    }
  }

  for (const inp of Array.from(scope.querySelectorAll<HTMLInputElement>('input[type="file"]'))) {
    try {
      inp.value = "";
    } catch {
      /* ignore */
    }
  }

  const allCleared = !composerHasStagedAttachments(scope);
  if (allCleared && ed) {
    purgePersistedGeminiChatDraft(ed, undefined, { clearAttachments: true });
  } else if (clicked.size > 0) {
    scheduleDelayedAttachmentDraftPurge();
  }
  return allCleared;
}

const GEMINI_DRAFT_DELETED_EVENT = "gemini-chat-draft-conversation-deleted";
const DRAFT_KEY_CANDIDATE_RE = /^(?:c_[0-9a-f]{8,}|[0-9a-f]{12,}|__new_chat__(?::.+)?)$/i;

function draftEntryHasStagedFiles(entry: any): boolean {
  if (!entry || typeof entry !== "object") return false;
  return (
    (Array.isArray(entry.attachments) && entry.attachments.length > 0) ||
    (Array.isArray(entry.selectedFiles) && entry.selectedFiles.length > 0)
  );
}

function addNormalizedDraftKeys(keys: Set<string>, rawKey: string, pathname = ""): void {
  const trimmed = rawKey.trim();
  if (!trimmed) return;
  if (trimmed === "new" || trimmed === "__new_chat__") {
    keys.add("__new_chat__");
    const cleanPath = pathname.replace(/^\/u\/\d+/, "");
    const gemNew = cleanPath.match(/^\/gem\/([^/?#]+)\/?$/i);
    if (gemNew?.[1]) keys.add(`__new_chat__:bot:${gemNew[1]}`);
    return;
  }
  if (trimmed.startsWith("__new_chat__:")) {
    keys.add(trimmed);
    keys.add("__new_chat__");
    return;
  }
  const cleanId = trimmed.startsWith("c_c_") ? trimmed.slice(2) : trimmed;
  keys.add(cleanId);
  keys.add(cleanId.startsWith("c_") ? cleanId.slice(2) : `c_${cleanId}`);
}

function deriveRouteDraftKeys(pathname: string): Set<string> {
  const out = new Set<string>();
  const path = (pathname || "").replace(/^\/u\/\d+/, "");
  const m = path.match(/\/(?:app|gem\/[^/]+|chat)\/((?:c_)?[0-9a-f]{8,})(?:[/?#]|$)/i);
  if (m?.[1]) {
    addNormalizedDraftKeys(out, m[1], path);
  } else if (path === "" || path === "/" || path === "/app" || path === "/app/") {
    out.add("__new_chat__");
  } else {
    const gemRoot = path.match(/^\/gem\/([^/?#]+)\/?$/i);
    if (gemRoot?.[1]) {
      out.add(`__new_chat__:bot:${gemRoot[1]}`);
      out.add("__new_chat__");
    }
  }
  return out;
}

function isMapLike(v: any): boolean {
  return Boolean(
    v && typeof v === "object" && typeof v.get === "function" &&
      typeof v.delete === "function" && typeof v.has === "function" &&
      typeof v.size === "number" && typeof v.set === "function",
  );
}

function isSetLike(v: any): boolean {
  return Boolean(
    v && typeof v === "object" && typeof v.add === "function" &&
      typeof v.delete === "function" && typeof v.has === "function" &&
      typeof v.size === "number" && typeof v.get !== "function",
  );
}

function isIslandDraftStoreObject(v: any): boolean {
  return Boolean(
    v && typeof v === "object" && typeof v.clearDraft === "function" &&
      typeof v.getDraft === "function" && ("draftsCache" in v || typeof v.flushToStorage === "function"),
  );
}

function dispatchPageDraftDeletedEvent(pageWin: any, draftKey: string): void {
  if (!pageWin || typeof pageWin.dispatchEvent !== "function") return;
  try {
    const EventCtor = pageWin.CustomEvent ?? (typeof CustomEvent !== "undefined" ? CustomEvent : null);
    if (!EventCtor) return;
    let init: any = { detail: draftKey };
    try {
      if (typeof cloneInto === "function" && pageWin !== (typeof window !== "undefined" ? window : null)) {
        init = cloneInto({ detail: draftKey }, pageWin);
      }
    } catch {}
    pageWin.dispatchEvent(new EventCtor(GEMINI_DRAFT_DELETED_EVENT, init));
  } catch {}
}

function dispatchPageDraftStorageInvalidation(pageWin: any, lsKey: string, nextValue: string): void {
  if (!pageWin || typeof pageWin.dispatchEvent !== "function") return;
  try {
    const StorageEventCtor = pageWin.StorageEvent ?? (typeof StorageEvent !== "undefined" ? StorageEvent : null);
    if (!StorageEventCtor) return;
    let init: any = { key: lsKey, newValue: nextValue };
    try {
      if (typeof cloneInto === "function" && pageWin !== (typeof window !== "undefined" ? window : null)) {
        init = cloneInto({ key: lsKey, newValue: nextValue }, pageWin);
      }
    } catch {}
    pageWin.dispatchEvent(new StorageEventCtor("storage", init));
  } catch {}
}

const draftHostDepthCache = new WeakMap<object, number>();
function purgeIslandInMemoryDraftCaches(
  ed: HTMLElement | null,
  pageWin: any,
  keysToClear: Set<string>,
  activeRouteKeys: Set<string>,
  explicitConvTarget: boolean,
  clearAttachments: boolean,
): { sawDraftStore: boolean; preservedFilesOnKey: Set<string> } {
  const preservedFilesOnKey = new Set<string>();
  let sawDraftStore = false;
  if (!ed && !pageWin?.document) return { sawDraftStore, preservedFilesOnKey };
  const targets = collectIslandFiberTargets(ed ? [ed.closest?.("form"), ed, ed.parentElement] : [], pageWin);
  const visitedStores = new Set<any>();
  const visitedMaps = new Set<any>();
  const visitedSets = new Set<any>();

  const scrubMapEntry = (mapObj: any, dk: string) => {
    try {
      if (!invokeIslandPageFn(pageWin, mapObj, mapObj.has, [dk])) return;
      const entry = invokeIslandPageFn(pageWin, mapObj, mapObj.get, [dk]) as any;
      if (draftEntryHasStagedFiles(entry) && !clearAttachments) {
        preservedFilesOnKey.add(dk);
        if (typeof entry.textQuery === "string") entry.textQuery = "";
        if ("toolMentions" in entry) delete entry.toolMentions;
      } else {
        invokeIslandPageFn(pageWin, mapObj, mapObj.delete, [dk]);
      }
    } catch {}
  };

  const handleDraftStore = (storeObj: any) => {
    if (!storeObj || visitedStores.has(storeObj)) return;
    visitedStores.add(storeObj);
    sawDraftStore = true;
    try {
      if (typeof storeObj.cancelScheduledSave === "function") {
        invokeIslandPageFn(pageWin, storeObj, storeObj.cancelScheduledSave, []);
      }
    } catch {}
    for (const dk of keysToClear) {
      try {
        const cm = isMapLike(storeObj.draftsCache) ? storeObj.draftsCache : null;
        const entry =
          (cm ? invokeIslandPageFn(pageWin, cm, cm.get, [dk]) : undefined) ??
          invokeIslandPageFn(pageWin, storeObj, storeObj.getDraft, [dk]);
        if (draftEntryHasStagedFiles(entry) && !clearAttachments) {
          preservedFilesOnKey.add(dk);
          if (entry && typeof entry === "object") {
            if (typeof (entry as any).textQuery === "string") (entry as any).textQuery = "";
            if ("toolMentions" in (entry as any)) delete (entry as any).toolMentions;
          }
        } else {
          invokeIslandPageFn(pageWin, storeObj, storeObj.clearDraft, [dk]);
          if (cm) invokeIslandPageFn(pageWin, cm, cm.delete, [dk]);
          if (isSetLike(storeObj.deletedKeys)) invokeIslandPageFn(pageWin, storeObj.deletedKeys, storeObj.deletedKeys.add, [dk]);
        }
      } catch {}
    }
    try {
      if (typeof storeObj.flushToStorage === "function") invokeIslandPageFn(pageWin, storeObj, storeObj.flushToStorage, []);
    } catch {}
  };

  for (const cand of targets) {
    const liveRoot = getReactFiberFromElement(cand);
    if (!liveRoot) continue;
    const cachedDepth = typeof cand === "object" && cand ? draftHostDepthCache.get(cand) : undefined;
    const inspectFiberWindow = (startStep: number, maxStep: number): boolean => {
      let f: any = liveRoot;
      for (let skip = 0; f && skip < startStep; skip++) f = f.return;
      let hit = false;
      for (let step = startStep; f && step <= maxStep; step++, f = f.return) {
        try {
          const mc = f.updateQueue?.memoCache?.data;
          if (Array.isArray(mc)) {
            for (const slot of mc) {
              if (!Array.isArray(slot)) continue;
              const stList = slot.filter(isIslandDraftStoreObject);
              const mpList = slot.filter(isMapLike);
              const setList = slot.filter(isSetLike);
              const act = slot.find((x: any) => typeof x === "string" && DRAFT_KEY_CANDIDATE_RE.test(x.trim()))?.trim() ?? "";
              if (stList.length > 0 || (mpList.length > 0 && setList.length > 0 && act)) {
                hit = true;
                if (typeof cand === "object" && cand) draftHostDepthCache.set(cand, step);
                if (act) {
                  activeRouteKeys.add(act);
                  if (!explicitConvTarget) addNormalizedDraftKeys(keysToClear, act);
                }
                for (const st of stList) handleDraftStore(st);
                for (const mp of mpList) {
                  if (visitedMaps.has(mp)) continue;
                  visitedMaps.add(mp);
                  for (const dk of keysToClear) scrubMapEntry(mp, dk);
                }
                if (clearAttachments) {
                  for (const s of setList) {
                    if (visitedSets.has(s)) continue;
                    visitedSets.add(s);
                    for (const dk of keysToClear) {
                      if (act && dk !== act && !activeRouteKeys.has(dk)) {
                        try { invokeIslandPageFn(pageWin, s, s.add, [dk]); } catch {}
                      }
                    }
                  }
                }
              }
            }
          }
        } catch {}
        try {
          for (let h = f.memoizedState, hi = 0; h && hi < 260; hi++, h = h.next) {
            const ms = h.memoizedState;
            if (isIslandDraftStoreObject(ms)) {
              hit = true;
              if (typeof cand === "object" && cand && cachedDepth === undefined) draftHostDepthCache.set(cand, step);
              handleDraftStore(ms);
            } else if (ms && typeof ms === "object" && "current" in ms) {
              const c = ms.current;
              if (isIslandDraftStoreObject(c)) {
                hit = true;
                if (typeof cand === "object" && cand && cachedDepth === undefined) draftHostDepthCache.set(cand, step);
                handleDraftStore(c);
              } else if (
                c &&
                typeof c === "object" &&
                typeof c.key === "string" &&
                keysToClear.has(c.key) &&
                ("toolMentions" in c || "textQuery" in c || "selectedFiles" in c || "attachments" in c)
              ) {
                hit = true;
                ms.current = null;
              }
            }
          }
        } catch {}
      }
      return hit;
    };
    if (cachedDepth !== undefined) {
      const lo = Math.max(0, cachedDepth - 1);
      if (!inspectFiberWindow(lo, cachedDepth + 1)) {
        if (typeof cand === "object" && cand) draftHostDepthCache.delete(cand);
        inspectFiberWindow(0, 54);
      }
    } else {
      inspectFiberWindow(0, 54);
    }
  }
  return { sawDraftStore, preservedFilesOnKey };
}

/**
 * Remove stale text/mention draft entries for `convId` (and `__new_chat__` when on `/app`) from both Neon Island's
 * in-memory caches (`Rr.draftsCache` & `useDraftPersistence` `ge.current`) and `gemini_chat_drafts_*` localStorage.
 */
export function purgePersistedGeminiChatDraft(
  ed: HTMLElement | null,
  convId?: string | null,
  opts?: { clearAttachments?: boolean },
): void {
  const win = ed?.ownerDocument?.defaultView ?? (typeof window !== "undefined" ? window : null);
  const pageWin = resolveIslandPageWindow(ed) ?? win;
  const pathname = pageWin?.location?.pathname ?? win?.location?.pathname ?? "";
  const activeRouteKeys = deriveRouteDraftKeys(pathname);
  const keysToClear = new Set<string>();
  const explicitConvTarget = Boolean(convId && convId.trim());
  if (explicitConvTarget && convId) {
    addNormalizedDraftKeys(keysToClear, convId, pathname);
  } else {
    for (const k of activeRouteKeys) keysToClear.add(k);
  }

  const clearAttachments = Boolean(opts?.clearAttachments);
  const { sawDraftStore, preservedFilesOnKey } = purgeIslandInMemoryDraftCaches(
    ed,
    pageWin,
    keysToClear,
    activeRouteKeys,
    explicitConvTarget,
    clearAttachments,
  );
  if (!keysToClear.size) return;

  let storage: Storage | null = null;
  try {
    storage = win?.localStorage ?? pageWin?.localStorage ?? null;
  } catch {
    storage = null;
  }
  if (storage) {
    try {
      for (let i = 0; i < storage.length; i++) {
        const lsKey = storage.key(i);
        if (!lsKey || !lsKey.startsWith("gemini_chat_drafts_")) continue;
        const raw = storage.getItem(lsKey);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
        let mutated = false;
        for (const dk of keysToClear) {
          if (Object.prototype.hasOwnProperty.call(parsed, dk)) {
            const entry = parsed[dk];
            const hasFiles = draftEntryHasStagedFiles(entry);
            if (!hasFiles || clearAttachments) {
              delete parsed[dk];
              mutated = true;
            } else {
              preservedFilesOnKey.add(dk);
              if (typeof entry?.textQuery === "string" && entry.textQuery.length > 0) {
                entry.textQuery = "";
                mutated = true;
              }
              if (entry && typeof entry === "object" && "toolMentions" in entry) {
                delete entry.toolMentions;
                mutated = true;
              }
            }
          }
        }
        const nextRaw = mutated ? JSON.stringify(parsed) : raw;
        if (mutated) storage.setItem(lsKey, nextRaw);
        if (mutated || !sawDraftStore) dispatchPageDraftStorageInvalidation(pageWin, lsKey, nextRaw);
      }
    } catch {}
  }

  if (activeRouteKeys.size > 0) {
    for (const dk of keysToClear) {
      if (activeRouteKeys.has(dk) || preservedFilesOnKey.has(dk)) continue;
      if (!dk.startsWith("c_") && !dk.startsWith("__new_chat__")) continue;
      dispatchPageDraftDeletedEvent(pageWin, dk);
    }
  }
}

function invokeCollapsePillPreservingFocus(
  ed: HTMLElement,
  refs: ReturnType<typeof findIslandComposerControllerRefs>,
): void {
  const doc = ed.ownerDocument ?? (typeof document !== "undefined" ? document : null);
  const activeBefore = (doc?.activeElement as HTMLElement | null) ?? null;
  const wasFocused = Boolean(activeBefore && (activeBefore === ed || ed.contains?.(activeBefore)));
  try {
    refs.collapsePill?.();
  } catch {
    /* ignore */
  }
  if (wasFocused) {
    const activeAfter = (doc?.activeElement as HTMLElement | null) ?? null;
    if (!activeAfter || (activeAfter !== ed && !ed.contains?.(activeAfter))) {
      try {
        ed.focus?.({ preventScroll: true });
      } catch {
        try {
          ed.focus?.();
        } catch {
          /* ignore */
        }
      }
    }
  }
}

export function collapseIslandComposerPill(ed: HTMLElement | null): void {
  if (!ed || hasComposerEditorContent(ed)) return;
  const dock = ed.closest?.<HTMLElement>("[data-chat-composer-dock], input-container, input-area-v2, form") ?? ed;
  if (composerHasStagedAttachments(dock) || composerHasQuoteBanner(dock)) return;
  invokeCollapsePillPreservingFocus(ed, findIslandComposerControllerRefs(ed));
}

/**
 * Synchronize Neon Island's in-memory React draft store (`clearDraftText`), single-line pill state
 * (`collapsePill`), and `gemini_chat_drafts_*` localStorage once the composer is verified empty post-send.
 */
export function syncEmptyComposerPostSend(ed: HTMLElement | null, convId?: string | null): void {
  if (!ed || hasComposerEditorContent(ed)) return;
  const docEl = ed.ownerDocument?.documentElement ?? (typeof document !== "undefined" ? document.documentElement : null);
  if (docEl?.dataset?.ggppRewriting === "1") return;
  const dock = ed.closest?.<HTMLElement>("[data-chat-composer-dock], input-container, input-area-v2, form") ?? ed;
  const hasAttach = composerHasStagedAttachments(dock);
  const hasQuote = composerHasQuoteBanner(dock);
  const refs = findIslandComposerControllerRefs(ed);
  if (!hasAttach && !hasQuote) {
    try {
      refs.clearDraftText?.();
    } catch {
      /* ignore */
    }
    invokeCollapsePillPreservingFocus(ed, refs);
  }
  purgePersistedGeminiChatDraft(ed, convId, { clearAttachments: !hasAttach });
}

function isEditorSrOnly(el: Element): boolean {
  if (
    el.classList?.contains("sr-only") ||
    el.classList?.contains("cdk-visually-hidden") ||
    el.classList?.contains("visually-hidden")
  ) {
    return true;
  }
  try {
    return typeof el.matches === "function" && el.matches(EDITOR_SR_ONLY_SEL);
  } catch {
    return false;
  }
}

function isEditorMentionChip(el: Element): boolean {
  if (
    el.hasAttribute?.("data-at-mention-chip") ||
    el.hasAttribute?.("data-mention-tool-name") ||
    el.hasAttribute?.("data-chip-raw-text") ||
    el.hasAttribute?.("data-doc-chip-title") ||
    el.classList?.contains("query-mention-chip") ||
    el.classList?.contains("inline-chip")
  ) {
    return true;
  }
  try {
    return typeof el.matches === "function" && el.matches(EDITOR_MENTION_CHIP_SEL);
  } catch {
    return false;
  }
}

function extractEditorMentionChipText(chip: Element): string {
  const collect = (node: Node): string => {
    if (node.nodeType === 3) return node.textContent ?? "";
    if (node.nodeType !== 1) return "";
    const el = node as Element;
    if (isEditorSrOnly(el)) return "";
    let acc = "";
    for (const child of Array.from(el.childNodes ?? [])) acc += collect(child);
    return acc;
  };
  const rawText = (collect(chip) || chip.textContent || "").replace(/[\u200b-\u200d\ufeff]/g, "").trim();
  const titleText = (
    chip.querySelector?.(".query-mention-chip-title, .inline-chip-label")?.textContent ??
    chip.getAttribute?.("data-doc-chip-title") ??
    ""
  ).trim();
  const chipRawAttr = (chip.getAttribute?.("data-chip-raw-text") ?? "").trim();
  const isAtChip =
    rawText.startsWith("@") || chipRawAttr.startsWith("@") || !!chip.hasAttribute?.("data-at-mention-chip");
  let label = "";
  if (titleText) {
    const cleanTitle = titleText.replace(/^@+/, "").replace(/\s+/g, " ").trim();
    label = isAtChip ? `@${cleanTitle}` : cleanTitle;
  } else if (chipRawAttr) {
    label = dedupeMentionChipText(chipRawAttr);
  } else {
    label = dedupeMentionChipText(rawText);
  }
  if (!label) {
    const attrName = (
      chip.getAttribute?.("data-ggpp-ci-name") ||
      chip.getAttribute?.("data-mention-name") ||
      chip.getAttribute?.("aria-label") ||
      ""
    ).trim();
    label = dedupeMentionChipText(attrName);
  }
  if (label && isAtChip && !label.startsWith("@")) {
    label = `@${label}`;
  }
  return label;
}

export function extractEditorText(ed: Element | null | undefined): string {
  if (!ed) return "";
  const children = Array.from(ed.childNodes ?? []);
  const readBlock = (block: Element): string => {
    let out = "";
    let endedWithBr = false;
    const walk = (node: Node) => {
      if (node.nodeType === 3) {
        const text = node.textContent ?? "";
        if (text) {
          out += text;
          endedWithBr = false;
        }
        return;
      }
      if (node.nodeType !== 1) return;
      const el = node as Element;
      if (isEditorSrOnly(el)) return;
      if (isEditorMentionChip(el)) {
        const chipText = extractEditorMentionChipText(el);
        if (chipText) {
          out += chipText;
          endedWithBr = false;
        }
        return;
      }
      if (el.tagName === "BR") {
        out += "\n";
        endedWithBr = true;
        return;
      }
      for (const child of Array.from(el.childNodes ?? [])) walk(child);
    };
    for (const child of Array.from(block.childNodes ?? [])) walk(child);
    if (endedWithBr && out.endsWith("\n")) out = out.slice(0, -1);
    return out;
  };

  const hasBlockChild = children.some(
    (n) =>
      n.nodeType === 1 &&
      (EDITOR_BLOCK_TAGS.has((n as Element).tagName) || EDITOR_LIST_TAGS.has((n as Element).tagName)),
  );
  if (!hasBlockChild) {
    if (children.length === 0) return normalizeEditorExtractedText(textOf(ed));
    return normalizeEditorExtractedText(readBlock(ed));
  }

  const lines: string[] = [];
  for (const node of children) {
    if (node.nodeType === 3) {
      const t = (node.textContent ?? "").replace(/\r\n?/g, "\n");
      if (t.trim()) lines.push(t);
      continue;
    }
    if (node.nodeType !== 1) continue;
    const el = node as Element;
    if (isEditorSrOnly(el)) continue;
    if (isEditorMentionChip(el)) {
      const chipText = extractEditorMentionChipText(el);
      if (chipText) lines.push(chipText);
      continue;
    }
    if (EDITOR_LIST_TAGS.has(el.tagName)) {
      for (const item of Array.from(el.childNodes ?? [])) {
        if (item.nodeType === 1) lines.push(readBlock(item as Element));
      }
    } else if (EDITOR_BLOCK_TAGS.has(el.tagName)) {
      const blockText = readBlock(el);
      if (el.tagName === "BLOCKQUOTE" && blockText.trim()) {
        lines.push(
          blockText
            .split("\n")
            .map((line) => (/^\s*>/.test(line) ? line : `> ${line}`))
            .join("\n"),
        );
      } else {
        lines.push(blockText);
      }
    } else if (el.tagName === "BR") {
      lines.push("");
    } else {
      lines.push(readBlock(el));
    }
  }
  return normalizeEditorExtractedText(lines.join("\n"));
}

/** innerText is empty for content-visibility-skipped / off-screen turns; textContent still has the card. */
/**
 * Collapse duplicated mention chip text such as `@Gemini NotebookGemini Notebook`
 * or `@Gemini Notebook @Gemini Notebook` into a single clean label (`@Gemini Notebook`).
 */
export function dedupeMentionChipText(raw: string): string {
  const cleaned = String(raw ?? "")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";

  const repeatedAt = cleaned.match(/^(@.+?)\s*\1$/i);
  if (repeatedAt?.[1]) return repeatedAt[1].trim();

  const hasAt = cleaned.startsWith("@");
  const body = hasAt ? cleaned.slice(1).trim() : cleaned;
  if (body.length >= 2) {
    const spacedDup = body.match(/^(.+?)\s+\1$/i);
    if (spacedDup?.[1]) return `${hasAt ? "@" : ""}${spacedDup[1].trim()}`;
    if (body.length % 2 === 0) {
      const half = body.length / 2;
      const left = body.slice(0, half);
      const right = body.slice(half);
      if (left.toLowerCase() === right.toLowerCase()) {
        return `${hasAt ? "@" : ""}${left.trim()}`;
      }
    }
  }
  return cleaned;
}

const USER_NOISE_SEL =
  ".cdk-visually-hidden, .sr-only, .visually-hidden, .ggpp-ci-badge .ggpp-ci-label, .ggpp-ci-badge .ggpp-ci-icon, .ggpp-ci-chip-icon";

/**
 * Extract clean user prompt text from a line or prompt container, removing
 * visually-hidden duplicate spans and normalizing Island UI `[data-at-mention-chip="true"]`
 * chips so mention labels never repeat (e.g. `@Gemini NotebookGemini Notebook` -> `@Gemini Notebook`).
 */
export function extractCleanUserNodeText(el: Element | null | undefined, extraRemoveSel?: string): string {
  if (!el) return "";
  if (typeof el.cloneNode !== "function") return (el.textContent ?? "").trim();
  const clone = el.cloneNode(true) as HTMLElement;
  const removeSel = extraRemoveSel ? `${USER_NOISE_SEL}, ${extraRemoveSel}` : USER_NOISE_SEL;
  clone.querySelectorAll?.(removeSel).forEach((n) => n.remove());

  const chips = clone.querySelectorAll?.("[data-at-mention-chip], .query-mention-chip, .inline-chip, [data-chip-raw-text]");
  if (chips && chips.length > 0) {
    chips.forEach((chip) => {
      const rawText = (chip.textContent ?? "").replace(/[\u200b-\u200d\ufeff]/g, "").trim();
      const titleText = (
        chip.querySelector?.(".query-mention-chip-title, .inline-chip-label")?.textContent ??
        chip.getAttribute?.("data-doc-chip-title") ??
        ""
      ).trim();
      const chipRawAttr = (chip.getAttribute?.("data-chip-raw-text") ?? "").trim();
      let label = "";
      if (titleText) {
        const cleanTitle = titleText.replace(/^@+/, "").replace(/\s+/g, " ").trim();
        label =
          rawText.startsWith("@") || chipRawAttr.startsWith("@") || chip.hasAttribute?.("data-at-mention-chip")
            ? `@${cleanTitle}`
            : cleanTitle;
      } else {
        label = dedupeMentionChipText(rawText);
      }
      if (!label) {
        const attrName = (chip.getAttribute?.("data-mention-name") || chip.getAttribute?.("aria-label") || "").trim();
        label = dedupeMentionChipText(attrName);
      }
      if (label) chip.textContent = label;
    });
  }
  return (clone.textContent ?? "").replace(/[\u200b-\u200d\ufeff]/g, "").trim();
}

const READABLE_TEXT_NOISE_SEL =
  "script, style, mat-icon, gem-icon, svg, [fonticon], [data-mat-icon-name], [aria-hidden='true'], [style*='font-variation-settings'], .google-symbols, .lumi-symbols, .material-icons, .material-symbols-outlined, .material-symbols-rounded, .code-block-decoration, [data-suppress-highlight-to-ask], message-actions, [data-testid='chat-response-action-bar'], [data-testid='user-turn-actions'], [class*='ggpp-'], [id^='ggpp-'], [data-ggpp-own]";

const READABLE_BLOCK_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "DIV",
  "DL",
  "DT",
  "DD",
  "FIELDSET",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "FORM",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HR",
  "LI",
  "MAIN",
  "NAV",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "TABLE",
  "TR",
  "UL",
]);

function isHiddenForReadableText(node: Element): boolean {
  if ((node as HTMLElement).hidden === true || node.hasAttribute?.("hidden")) return true;
  const inlineStyle = node.getAttribute?.("style") ?? "";
  if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test(inlineStyle)) return true;
  if (typeof getComputedStyle === "function" && (node as Node).isConnected) {
    try {
      const cs = getComputedStyle(node);
      if (cs.display === "none" || cs.visibility === "hidden") return true;
    } catch {
      /* ignore non-DOM stubs */
    }
  }
  return false;
}

const STACKED_LABEL_CLASS_RE =
  /\b(?:sublabel|subtitle|gem-menu-item-(?:label|sublabel)|mdc-list-item__(?:primary|secondary)-text)\b/i;

function elementBoundarySeparator(el: Element): "break" | "space" | null {
  const tag = el.tagName?.toUpperCase?.() ?? "";
  if (READABLE_BLOCK_TAGS.has(tag)) return "break";
  const cls = typeof (el as HTMLElement).className === "string" ? (el as HTMLElement).className : "";
  if (cls && STACKED_LABEL_CLASS_RE.test(cls)) return "break";
  if (typeof getComputedStyle === "function" && (el as Node).isConnected) {
    try {
      const parent = el.parentElement;
      const pcs = parent ? getComputedStyle(parent) : null;
      const pDisp = pcs?.display ?? "";
      if (pDisp === "flex" || pDisp === "inline-flex") {
        return (pcs?.flexDirection ?? "").startsWith("column") ? "break" : "space";
      }
      if (pDisp === "grid" || pDisp === "inline-grid") {
        return (pcs?.gridAutoFlow ?? "").startsWith("column") ? "space" : "break";
      }
      const cs = getComputedStyle(el);
      const disp = cs.display ?? "";
      if (
        disp === "block" ||
        disp === "flex" ||
        disp === "grid" ||
        disp === "list-item" ||
        disp === "table" ||
        disp === "table-row"
      ) {
        return "break";
      }
    } catch {
      /* ignore non-DOM stubs */
    }
  }
  return null;
}

function collectCleanVisibleText(root: Element): string {
  let out = "";
  const appendBreak = () => {
    if (out && !out.endsWith("\n")) out += "\n";
  };
  const appendSpace = () => {
    if (out && !/[\s\n]$/.test(out)) out += " ";
  };
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      out += node.textContent ?? "";
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (el !== root) {
      if (el.matches?.(READABLE_TEXT_NOISE_SEL)) return;
      if (isHiddenForReadableText(el)) return;
    }
    const tag = el.tagName?.toUpperCase?.() ?? "";
    if (tag === "BR") {
      out += "\n";
      return;
    }
    const sep = el !== root ? elementBoundarySeparator(el) : null;
    if (sep === "break") appendBreak();
    else if (sep === "space") appendSpace();
    const kids = el.childNodes;
    if (kids && typeof kids.length === "number") {
      for (let i = 0; i < kids.length; i++) walk(kids[i]);
    }
    if (sep === "break") appendBreak();
  };
  walk(root);
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function readableText(el: Element | null | undefined): string {
  if (!el) return "";
  const hasNoise =
    typeof (el as ParentNode).querySelector === "function" &&
    Boolean((el as ParentNode).querySelector(READABLE_TEXT_NOISE_SEL));
  if (hasNoise && (el as Node).childNodes && (el as Node).childNodes.length > 0) {
    return collectCleanVisibleText(el);
  }
  const inner = (el as HTMLElement | null)?.innerText?.trim();
  if (inner) return inner;
  if (typeof el.cloneNode === "function" && hasNoise) {
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll?.(READABLE_TEXT_NOISE_SEL).forEach((n) => n.remove());
    return clone.textContent?.trim() ?? "";
  }
  return el.textContent?.trim() || "";
}

/**
 * True only when a `<user-query>` actually holds user-authored prompt text, an
 * `@mention` chip, or real uploaded media/file items. Ignores Gemini's always-mounted
 * empty `<div class="file-preview-container"><!----></div>` wrapper and feature-flag
 * classes like `enable-inline-at-mention-chips` on synthetic subagent wakeup turns.
 */
const MODEL_ICON_NOISE_SEL = [
  "mat-icon",
  "gem-icon",
  "svg",
  ".google-symbols",
  ".lumi-symbols",
  ".material-icons",
  ".material-symbols-outlined",
  ".material-symbols-rounded",
  "[aria-hidden='true']",
  "[data-ggpp-ms-chevron]",
  ".cdk-visually-hidden",
  ".sr-only",
  "script",
  "style",
  "[class*='ggpp-']",
  "[id^='ggpp-']",
].join(", ");

const MODEL_ARIA_PATTERNS = [
  /currently\s+(.+)$/i,
  /^(?:selected\s+model|model|mode)\s*[:：]\s*(.+)$/i,
  /^(?:所選模型|当前模型|目前模型|已选模型|模型)\s*[:：]\s*(.+)$/i,
];

/** Strip Material Symbols ligature tokens (e.g. `keyboard_arrow_down`, `expand_more`) from a model name. */
export function cleanModelName(raw: string | null | undefined): string {
  return String(raw ?? "")
    .replace(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/gi, " ")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const THINKING_SUFFIX_RE =
  /\s*(?:[·•—–-]\s*|\(\s*)?(?:deep\s+think|standard|extended|medium|med|high|low|minimal|低|中|高|標準|标准|深度思考|極低|极低|낮음|중간|높음)\s*\)?$/i;

/**
 * Strip a trailing thinking-level badge token from a combined trigger label (e.g. `"Carbon High"` -> `"Carbon"`,
 * `"Carbon · High"` -> `"Carbon"`, `"Neon 低"` -> `"Neon"`, `"氦 高"` -> `"氦"`) while keeping standalone model names intact.
 */
export function stripThinkingLevelSuffix(raw: string | null | undefined): string {
  const cleaned = cleanModelName(raw);
  if (!cleaned) return "";
  if (!/\s|[·•()]/.test(cleaned)) return cleaned;
  const stripped = cleaned.replace(THINKING_SUFFIX_RE, "").trim();
  return stripped || cleaned;
}

export function collectSpacedNodeText(root: Node | null | undefined): string {
  if (!root) return "";
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      const t = (node.textContent ?? "").trim();
      if (t) parts.push(t);
      return;
    }
    if (node.nodeType !== 1) return;
    const kids = (node as Element).childNodes;
    if (kids && typeof kids.length === "number") {
      for (let i = 0; i < kids.length; i++) walk(kids[i]);
      return;
    }
    const fallback = (node.textContent ?? "").trim();
    if (fallback) parts.push(fallback);
  };
  walk(root);
  return (parts.length ? parts.join(" ") : (root.textContent ?? "")).trim();
}

/** Extract clean model name from Gemini's model picker trigger across Classic and Island UI. */
export function extractModelTriggerName(btn: Element | null | undefined): string {
  if (!btn) return "";
  let clone: Element | null = null;
  if (typeof btn.cloneNode === "function") {
    clone = btn.cloneNode(true) as Element;
    try {
      clone.querySelectorAll?.(MODEL_ICON_NOISE_SEL).forEach((n) => n.remove());
    } catch {
      /* ignore minimal test DOMs */
    }
    try {
      const bdis = clone.querySelectorAll ? Array.from(clone.querySelectorAll("bdi")) : [];
      if (bdis.length >= 2) {
        const primaryBdi = cleanModelName(bdis[0].textContent);
        if (primaryBdi) return primaryBdi;
      }
    } catch {
      /* ignore minimal test DOMs */
    }
  }
  const aria = (btn.getAttribute?.("aria-label") ?? "").trim();
  for (const re of MODEL_ARIA_PATTERNS) {
    const m = aria.match(re);
    if (m?.[1]) {
      const cleaned = stripThinkingLevelSuffix(m[1]);
      if (cleaned) return cleaned;
    }
  }
  let raw = clone ? collectSpacedNodeText(clone) : "";
  if (!raw) raw = readableText(btn);
  return stripThinkingLevelSuffix(raw);
}

export function elementHasUserPromptContent(
  userEl: {
    querySelector: (selector: string) => unknown;
    querySelectorAll: (selector: string) => Iterable<{ children?: { length: number } }>;
  },
  cleanText: string,
): boolean {
  if (cleanText.length > 0) return true;
  if (
    userEl.querySelector(
      "img, video, audio, canvas, user-query-file-preview, uploader-file-preview, .uploaded-file-preview, [data-at-mention-chip], .query-mention-chip, .inline-chip, [data-chip-raw-text]",
    )
  ) {
    return true;
  }
  for (const c of userEl.querySelectorAll(
    ".file-preview-container, [data-test-id*='attachment' i], [data-test-id*='file-preview' i], [data-testid*='attachment' i], [data-testid*='file-preview' i]",
  )) {
    if ((c.children?.length ?? 0) > 0) return true;
  }
  return false;
}

/**
 * True when a composer button is an enabled Send/Steer action rather than a
 * disabled control or Gemini's Stop button (where `.stop` sits on the outer
 * `<gem-icon-button class="send-button stop">` wrapper).
 */
export function isActionableSendButton(
  btn: {
    disabled?: boolean;
    matches?: (sel: string) => boolean;
    closest?: (sel: string) => unknown;
    querySelector?: (sel: string) => unknown;
    hasAttribute?: (name: string) => boolean;
    getAttribute?: (name: string) => string | null;
  } | null | undefined,
): boolean {
  if (!btn) return false;
  if (btn.disabled === true || btn.hasAttribute?.("disabled") || btn.getAttribute?.("aria-disabled") === "true") return false;
  if (btn.matches?.(".stop, [data-test-id='stop-button'], [data-testid='stop-button'], [disabled], [aria-disabled='true']")) return false;
  if (btn.closest?.(".stop, [data-test-id='stop-button'], [data-testid='stop-button'], [disabled], [aria-disabled='true']")) return false;
  if (btn.querySelector?.("[fonticon='stop'], [data-mat-icon-name='stop']")) return false;
  const hiddenGlyph = btn.querySelector?.(".lumi-symbols, span[aria-hidden='true']") as { textContent?: string | null } | null;
  if (hiddenGlyph && /^stop(?:_circle|_rounded)?$/i.test((hiddenGlyph.textContent ?? "").trim())) return false;
  const aria = (btn.getAttribute?.("aria-label") ?? "").trim();
  if (/^(?:stop\b|停止|中止)/i.test(aria)) return false;
  return true;
}

export const NON_MAIN_COMPOSER_ANCESTOR_SEL = [
  "[data-ggpp-silent-mask]",
  "user-query",
  "user-query-content",
  "[data-test-id='user-query']",
  "[data-testid='user-query']",
  "[data-testid='user-prompt-bubble']",
  "[data-test-id='user-prompt-bubble']",
  "[data-testid='user-prompt-content']",
  "[data-test-id='user-prompt-content']",
  ".user-query-container",
  ".query-edit-container",
  ".edit-rich-textarea",
  ".edit-container",
  ".edit-form",
  "model-response",
  "[data-test-id='model-response']",
  "[data-testid='model-response']",
  "[data-chat-scrollport]",
  "infinite-scroller",
  "#chat-history",
  ".chat-history-scroll-container",
].join(", ");

/**
 * True only when `btn` is an actionable Send/Steer button belonging to the main bottom/home composer
 * rather than an inline turn-edit Update/Send button inside conversation history or an inert silent mask.
 */
export function isMainComposerSendButton(
  btn:
    | {
        disabled?: boolean;
        matches?: (sel: string) => boolean;
        closest?: (sel: string) => unknown;
        querySelector?: (sel: string) => unknown;
        hasAttribute?: (name: string) => boolean;
        getAttribute?: (name: string) => string | null;
      }
    | null
    | undefined,
): boolean {
  if (!isActionableSendButton(btn)) return false;
  if (btn?.closest?.(NON_MAIN_COMPOSER_ANCESTOR_SEL)) return false;
  return true;
}

/**
 * Set or append text in Gemini's composer editor, supporting both Island UI's
 * Lexical editor (`[data-lexical-editor]`) and classic Angular Quill (`.ql-editor`).
 *
 * On Lexical, direct DOM mutations (`replaceChildren` / `textContent`) corrupt
 * Lexical's internal `_keyToDOMMap` without updating React/Lexical `EditorState`.
 * Instead we drive selection, deletion, and `ClipboardEvent("paste")` (falling
 * back to `execCommand("insertText")` / `beforeinput` only if unhandled).
 */
let internalEditorWriteDepth = 0;
const editorWriteEpochs = new WeakMap<HTMLElement, number>();

function bumpEditorWriteEpoch(ed: HTMLElement | null | undefined): number {
  if (!ed) return 0;
  const next = (editorWriteEpochs.get(ed) ?? 0) + 1;
  editorWriteEpochs.set(ed, next);
  return next;
}

export function isInternalEditorWriteActive(): boolean {
  return internalEditorWriteDepth > 0;
}

export function hasComposerEditorContent(ed: HTMLElement | null | undefined): boolean {
  if (!ed) return false;
  if (extractEditorText(ed).trim().length > 0) return true;
  if ((ed.textContent ?? "").replace(/[\u200b-\u200d\ufeff]/g, "").trim().length > 0) return true;
  return Boolean(ed.querySelector?.(EDITOR_MENTION_CHIP_SEL));
}

export function setEditorElementText(
  ed: HTMLElement | null | undefined,
  text: string,
  append = false,
  opts?: { skipPaste?: boolean },
): boolean {
  if (!ed) return false;
  const writeEpoch = bumpEditorWriteEpoch(ed);
  internalEditorWriteDepth++;
  try {
  const doc = ed.ownerDocument ?? (typeof document !== "undefined" ? document : null);
  const defaultWin = doc?.defaultView ?? (typeof window !== "undefined" ? window : null);
  const rawUnsafeWin =
    typeof (globalThis as { unsafeWindow?: Window }).unsafeWindow !== "undefined"
      ? (globalThis as { unsafeWindow?: Window }).unsafeWindow ?? null
      : null;
  const win = rawUnsafeWin && doc && rawUnsafeWin.document === doc ? rawUnsafeWin : defaultWin;
  const beforeText = extractEditorText(ed);
  const targetText = append && beforeText ? `${beforeText}${text}` : text;
  if (targetText.trim().length > 0 && doc?.documentElement?.dataset?.ggppPostSendBlur === "1") {
    delete doc.documentElement.dataset.ggppPostSendBlur;
  }
  const norm = (s: string) => normalizeEditorExtractedText(s);
  const isLexical =
    ed.getAttribute?.("data-lexical-editor") === "true" ||
    ed.hasAttribute?.("data-lexical-editor") ||
    (ed.getAttribute?.("data-test-id") === "prompt-input" && !!ed.closest?.("[data-chat-composer-dock]"));

  ed.focus?.();
  const sel =
    typeof win?.getSelection === "function"
      ? win.getSelection()
      : typeof getSelection === "function"
        ? getSelection()
        : null;

  const selectRange = (
    collapseToEnd: boolean,
    notifySelectionChange: boolean,
    collapseInsideEmptyPara = false,
    useSelectAllCmd = false,
  ) => {
    if (sel && doc && typeof doc.createRange === "function") {
      try {
        const range = doc.createRange();
        const firstP = collapseInsideEmptyPara ? ed.querySelector?.("p") : null;
        const paras =
          collapseToEnd && typeof ed.querySelectorAll === "function"
            ? ed.querySelectorAll("p")
            : null;
        const lastP = paras && paras.length > 0 ? paras[paras.length - 1] : null;
        if (firstP) {
          range.selectNodeContents(firstP);
          range.collapse(true);
        } else if (lastP) {
          range.selectNodeContents(lastP);
          range.collapse(false);
        } else {
          range.selectNodeContents(ed);
          if (collapseToEnd) range.collapse(false);
        }
        sel.removeAllRanges();
        sel.addRange(range);
      } catch {
        /* ignore in minimal test DOM */
      }
    }
    if (useSelectAllCmd && !collapseToEnd && doc && typeof doc.execCommand === "function") {
      try {
        doc.execCommand("selectAll");
      } catch {
        /* ignore */
      }
    }
    if (notifySelectionChange && doc && typeof doc.dispatchEvent === "function") {
      try {
        const EventCtor = win?.Event ?? (typeof Event !== "undefined" ? Event : null);
        if (EventCtor) doc.dispatchEvent(new EventCtor("selectionchange"));
      } catch {
        /* ignore */
      }
    }
  };

  if (isLexical) {
    const hasChips = () => Boolean(ed.querySelector?.(EDITOR_MENTION_CHIP_SEL));
    const hasMultipleParagraphs = () => (ed.querySelectorAll?.("p")?.length ?? 0) > 1;
    const isEmpty = () =>
      !hasChips() &&
      !hasMultipleParagraphs() &&
      !extractEditorText(ed) &&
      !(ed.textContent ?? "").replace(/[\u200b-\u200d\ufeff]/g, "").trim();

    const clearLexical = (forceFallback = false) => {
      if (isEmpty()) return;
      // On live Gemini Island UI (Lexical), document.execCommand("delete") is a no-op and can
      // disturb selection, whereas beforeinput("deleteContentBackward") right after selectAll +
      // selectionchange cleanly clears Lexical's EditorState. On retry passes (`forceFallback`),
      // do not short-circuit if Lexical prevented beforeinput yet left text or mention chips behind.
      ed.focus?.();
      selectRange(false, true, false, true);
      const selectionCoversContent =
        !sel ||
        (!sel.isCollapsed &&
          (hasChips() || sel.toString().replace(/[\u200b-\u200d\ufeff]/g, "").length > 0));
      const InputEventCtor = win?.InputEvent ?? (typeof InputEvent !== "undefined" ? InputEvent : null);
      const EventCtor = win?.Event ?? (typeof Event !== "undefined" ? Event : null);
      const dispatchBeforeInput = (inputType: string): boolean => {
        try {
          const evt = InputEventCtor
            ? new InputEventCtor("beforeinput", {
                bubbles: true,
                cancelable: true,
                inputType,
              })
            : EventCtor
              ? Object.assign(new EventCtor("beforeinput", { bubbles: true, cancelable: true }), {
                  inputType,
                })
              : null;
          if (evt) {
            ed.dispatchEvent(evt);
            return !!evt.defaultPrevented;
          }
        } catch {
          /* ignore */
        }
        return false;
      };
      const beforeInputHandled = dispatchBeforeInput("deleteContentBackward");
      if (isEmpty() || (!forceFallback && beforeInputHandled && selectionCoversContent)) return;
      selectRange(false, true, false, true);
      try {
        doc?.execCommand?.("delete");
      } catch {
        /* ignore */
      }
      if (isEmpty()) return;
      selectRange(false, true, false, true);
      const KeyboardEventCtor =
        win?.KeyboardEvent ?? (typeof KeyboardEvent !== "undefined" ? KeyboardEvent : null);
      const dispatchKey = (key: string, keyCode: number) => {
        try {
          if (KeyboardEventCtor) {
            ed.dispatchEvent(
              new KeyboardEventCtor("keydown", {
                bubbles: true,
                cancelable: true,
                key,
                code: key,
                keyCode,
                which: keyCode,
              }),
            );
          }
        } catch {
          /* ignore */
        }
      };
      dispatchKey("Backspace", 8);
      if (isEmpty() || !forceFallback) return;
      selectRange(false, true, false, true);
      dispatchBeforeInput("deleteContentForward");
      dispatchKey("Delete", 46);
      if (!isEmpty()) {
        selectRange(false, true, false, true);
        dispatchBeforeInput("deleteByCut");
      }
      if (hasChips()) {
        // Atomic/mention nodes at the end of a paragraph may ignore select-all deletion
        // when Lexical's internal selection wasn't synced; pop them via collapsed Backspace.
        for (let i = 0; i < 4 && !isEmpty() && hasChips(); i++) {
          selectRange(true, false, false, true);
          dispatchKey("Backspace", 8);
          if (!isEmpty()) dispatchBeforeInput("deleteContentBackward");
        }
      }
    };

    if (!targetText) {
      const dock = ed.closest?.<HTMLElement>("[data-chat-composer-dock], input-container, input-area-v2, form") ?? ed;
      const canUseNativeClearDraft = () =>
        doc?.documentElement?.dataset?.ggppRewriting !== "1" &&
        !composerHasStagedAttachments(dock) &&
        !composerHasQuoteBanner(dock);
      let invokedClearDraft = false;
      const syncIslandClearedDraftAndPill = () => {
        if (!isEmpty()) return;
        const allowNative = canUseNativeClearDraft();
        const refs = findIslandComposerControllerRefs(ed);
        if (allowNative && !invokedClearDraft) {
          invokedClearDraft = true;
          try {
            refs.clearDraftText?.();
          } catch {
            /* ignore */
          }
        }
        if (doc?.documentElement?.dataset?.ggppRewriting !== "1") {
          purgePersistedGeminiChatDraft(ed);
        }
        if (allowNative) {
          invokeCollapsePillPreservingFocus(ed, refs);
        }
      };
      // Prefer Neon Island's own imperative `clearDraftText()` first on full post-send/idle clears
      // (never during `ggppRewriting === "1"` or while attachments/quotes are staged): it atomically
      // resets Lexical valueEpoch, clears `atMentionsController`, and flushes `gemini_chat_drafts_*`.
      if (canUseNativeClearDraft()) {
        const initialRefs = findIslandComposerControllerRefs(ed);
        if (initialRefs.clearDraftText) {
          invokedClearDraft = true;
          try {
            initialRefs.clearDraftText();
          } catch {
            /* ignore */
          }
        }
      }
      if (!isEmpty()) {
        clearLexical(false);
      }
      syncIslandClearedDraftAndPill();
      // When the editor was blurred right before clearing (e.g. pointerdown on Send button),
      // Lexical commits `selectionchange` on a microtask so the first synchronous `beforeinput`
      // can run against a stale/collapsed `_selection`. Re-verify across two microtasks fenced
      // by `writeEpoch`, then escalate to `clearLexical(true)` on a macrotask if chips or text survive.
      if (!isEmpty() && typeof queueMicrotask === "function") {
        queueMicrotask(() => {
          if (editorWriteEpochs.get(ed) !== writeEpoch || isEmpty()) {
            if (editorWriteEpochs.get(ed) === writeEpoch) syncIslandClearedDraftAndPill();
            return;
          }
          internalEditorWriteDepth++;
          try {
            ed.focus?.();
            selectRange(false, true, false, true);
          } finally {
            internalEditorWriteDepth--;
          }
          queueMicrotask(() => {
            if (editorWriteEpochs.get(ed) !== writeEpoch || isEmpty()) {
              if (editorWriteEpochs.get(ed) === writeEpoch) syncIslandClearedDraftAndPill();
              return;
            }
            internalEditorWriteDepth++;
            try {
              ed.focus?.();
              clearLexical(false);
              syncIslandClearedDraftAndPill();
            } finally {
              internalEditorWriteDepth--;
            }
            if (!isEmpty() && typeof setTimeout === "function") {
              setTimeout(() => {
                if (editorWriteEpochs.get(ed) !== writeEpoch || isEmpty()) {
                  if (editorWriteEpochs.get(ed) === writeEpoch) syncIslandClearedDraftAndPill();
                  return;
                }
                internalEditorWriteDepth++;
                try {
                  ed.focus?.();
                  clearLexical(true);
                  syncIslandClearedDraftAndPill();
                } finally {
                  internalEditorWriteDepth--;
                }
              }, 0);
            }
          });
        });
      }
      return true;
    }

    const hadContentBefore = !append && !isEmpty();
    const beforeNorm = hadContentBefore ? norm(beforeText) : "";
    ed.focus?.();
    if (append) {
      selectRange(true, true, false, false);
    } else if (hadContentBefore) {
      clearLexical(hasChips());
      ed.focus?.();
      selectRange(false, true, true, false);
    } else {
      selectRange(false, true, true, false);
    }

    const pasteText = text.replace(/\r\n?/g, "\n");
    const ClipboardEventCtor =
      win?.ClipboardEvent ?? (typeof ClipboardEvent !== "undefined" ? ClipboardEvent : null);
    const DataTransferCtor =
      win?.DataTransfer ?? (typeof DataTransfer !== "undefined" ? DataTransfer : null);
    const InputEventCtor = win?.InputEvent ?? (typeof InputEvent !== "undefined" ? InputEvent : null);
    const EventCtor = win?.Event ?? (typeof Event !== "undefined" ? Event : null);

    const dispatchLexicalInsert = () => {
      let handled = false;
      if (!opts?.skipPaste && ClipboardEventCtor) {
        try {
          let dt: DataTransfer | undefined;
          if (DataTransferCtor) {
            dt = new DataTransferCtor();
            dt.setData("text/plain", pasteText);
          }
          const pasteEvt = new ClipboardEventCtor("paste", {
            bubbles: true,
            cancelable: true,
            ...(dt ? { clipboardData: dt } : {}),
          });
          if (dt && !pasteEvt.clipboardData) {
            try {
              Object.defineProperty(pasteEvt, "clipboardData", { value: dt, configurable: true });
            } catch {
              /* ignore */
            }
          }
          ed.dispatchEvent(pasteEvt);
          if (pasteEvt.defaultPrevented) {
            handled = true;
          }
        } catch {
          /* fall through */
        }
      }

      // Lexical reconciles DOM updates on a microtask rather than synchronously during dispatchEvent/execCommand.
      // Never chain execCommand("insertText") -> beforeinput("insertText") -> input("insertText") based on a 0ms
      // synchronous DOM read, which queues 3 deferred Lexical insertions ("msgmsgmsg"). Prefer beforeinput("insertText")
      // first (preserves multiline "\n", opens "#at-mentions-v2-panel" on "@", and sets defaultPrevented synchronously).
      if (!handled) {
        try {
          const evt = InputEventCtor
            ? new InputEventCtor("beforeinput", {
                bubbles: true,
                cancelable: true,
                inputType: "insertText",
                data: pasteText,
              })
            : EventCtor
              ? Object.assign(new EventCtor("beforeinput", { bubbles: true, cancelable: true }), {
                  inputType: "insertText",
                  data: pasteText,
                })
              : null;
          if (evt) {
            ed.dispatchEvent(evt);
            const afterBefore = norm(extractEditorText(ed));
            const expected = norm(targetText);
            if (
              evt.defaultPrevented ||
              (append ? afterBefore.endsWith(norm(pasteText)) : afterBefore === expected)
            ) {
              handled = true;
            }
          }
        } catch {
          /* fall through */
        }
      }

      if (!handled) {
        let ok = false;
        try {
          ok = !!doc?.execCommand?.("insertText", false, pasteText);
        } catch {
          ok = false;
        }
        const after = norm(extractEditorText(ed));
        const expected = norm(targetText);
        if (ok || (append ? after.endsWith(norm(pasteText)) : after === expected)) {
          handled = true;
        }
      }

      if (!handled) {
        try {
          const inp = InputEventCtor
            ? new InputEventCtor("input", {
                bubbles: true,
                inputType: "insertText",
                data: pasteText,
              })
            : EventCtor
              ? new EventCtor("input", { bubbles: true })
              : null;
          if (inp) ed.dispatchEvent(inp);
        } catch {
          /* ignore */
        }
      }
    };

    dispatchLexicalInsert();

    if (hadContentBefore && beforeNorm && typeof queueMicrotask === "function") {
      const expectedNorm = norm(targetText);
      const residualPrefix = beforeNorm.length >= 2 ? beforeNorm.slice(0, -1) : beforeNorm;
      queueMicrotask(() => {
        queueMicrotask(() => {
          if (editorWriteEpochs.get(ed) !== writeEpoch) return;
          const curNorm = norm(extractEditorText(ed));
          if (curNorm === expectedNorm) return;
          const hasOldResidue =
            curNorm.includes(beforeNorm) ||
            curNorm.includes(residualPrefix) ||
            (Boolean(expectedNorm) &&
              curNorm.length > expectedNorm.length &&
              (curNorm.endsWith(expectedNorm) || curNorm.startsWith(expectedNorm)));
          if (!hasOldResidue) return;
          internalEditorWriteDepth++;
          try {
            ed.focus?.();
            selectRange(false, true, false, true);
          } finally {
            internalEditorWriteDepth--;
          }
          queueMicrotask(() => {
            if (editorWriteEpochs.get(ed) !== writeEpoch) return;
            internalEditorWriteDepth++;
            try {
              ed.focus?.();
              clearLexical();
            } finally {
              internalEditorWriteDepth--;
            }
            queueMicrotask(() => {
              if (editorWriteEpochs.get(ed) !== writeEpoch) return;
              internalEditorWriteDepth++;
              try {
                ed.focus?.();
                selectRange(false, true, true, false);
                dispatchLexicalInsert();
              } finally {
                internalEditorWriteDepth--;
              }
            });
          });
        });
      });
    }
    return true;
  }

  // Classic Quill (.ql-editor) path
  selectRange(append, false, false, !append);
  const InputEventCtor = win?.InputEvent ?? (typeof InputEvent !== "undefined" ? InputEvent : null);
  const EventCtor = win?.Event ?? (typeof Event !== "undefined" ? Event : null);
  const dispatchInput = (inputType: string, data?: string) => {
    try {
      const evt = InputEventCtor
        ? new InputEventCtor("input", { bubbles: true, inputType, ...(data !== undefined ? { data } : {}) })
        : EventCtor
          ? new EventCtor("input", { bubbles: true })
          : null;
      if (evt) ed.dispatchEvent(evt);
    } catch {
      /* ignore */
    }
  };

  if (!targetText) {
    selectRange(false, false, false, true);
    const ok = !!doc?.execCommand?.("delete");
    if (
      !ok ||
      extractEditorText(ed) ||
      (ed.textContent ?? "").trim() ||
      ed.querySelector?.(EDITOR_MENTION_CHIP_SEL)
    ) {
      if (typeof ed.replaceChildren === "function" && doc && typeof doc.createElement === "function") {
        const p = doc.createElement("p");
        p.append(doc.createElement("br"));
        ed.replaceChildren(p);
      } else {
        ed.textContent = "";
      }
      dispatchInput("deleteContentBackward");
    }
  } else {
    const normalizedText = text.replace(/\r\n?/g, "\n");
    const expected = norm(targetText);
    const hasExpectedResult = () => {
      const after = norm(extractEditorText(ed));
      return append ? after.endsWith(norm(normalizedText)) : after === expected;
    };
    // For multiline writes on Quill (.ql-editor), skip execCommand("insertText") and emit
    // canonical <p> paragraphs directly: Chrome's execCommand("insertText") can insert <br>
    // inside <p> (which passes synchronous text checks, then Quill's MutationObserver strips
    // the <br> a microtask later and collapses all newlines), while async paste events race
    // with AutoConnectors's retry loop and duplicate the body.
    const isMultilineQuill = normalizedText.includes("\n");
    const ok = !isMultilineQuill && !!doc?.execCommand?.("insertText", false, normalizedText);
    const handled = ok && hasExpectedResult();
    if (!handled) {
      if (typeof ed.replaceChildren === "function" && doc && typeof doc.createElement === "function") {
        const hasChip = append && !!ed.querySelector?.(EDITOR_MENTION_CHIP_SEL);
        const makeParagraph = (line: string) => {
          const p = doc.createElement("p");
          if (line) p.textContent = line;
          else p.append(doc.createElement("br"));
          return p;
        };
        const existingParas = hasChip && typeof ed.querySelectorAll === "function" ? ed.querySelectorAll("p") : null;
        const lastPara = existingParas && existingParas.length > 0 ? existingParas[existingParas.length - 1] : null;
        let caretTarget: Element = lastPara ?? ed;
        if (hasChip && lastPara) {
          // Quill treats <br> inside a non-empty <p> as a stray Break blot and strips it during
          // MutationObserver sync, collapsing multiline text into a single line. Always emit
          // separate <p> elements for every newline boundary while keeping inline single-line
          // appends inside lastPara.
          const startsWithNewline = normalizedText.startsWith("\n");
          const lines = (startsWithNewline ? normalizedText.slice(1) : normalizedText).split("\n");
          if (startsWithNewline) {
            const paragraphs = lines.map(makeParagraph);
            if (typeof ed.append === "function") ed.append(...paragraphs);
            else paragraphs.forEach((p) => ed.appendChild?.(p));
            caretTarget = paragraphs[paragraphs.length - 1] ?? lastPara;
          } else {
            if (lines[0]) lastPara.append(doc.createTextNode(lines[0]));
            if (lines.length > 1) {
              const restParagraphs = lines.slice(1).map(makeParagraph);
              if (typeof ed.append === "function") ed.append(...restParagraphs);
              else restParagraphs.forEach((p) => ed.appendChild?.(p));
              caretTarget = restParagraphs[restParagraphs.length - 1] ?? lastPara;
            }
          }
        } else {
          const sourceForParagraphs = hasChip ? normalizedText.replace(/^\n/, "") : targetText.replace(/\r\n?/g, "\n");
          const paragraphs = sourceForParagraphs.split("\n").map(makeParagraph);
          if (hasChip) {
            if (typeof ed.append === "function") ed.append(...paragraphs);
            else paragraphs.forEach((p) => ed.appendChild?.(p));
          } else {
            ed.replaceChildren(...paragraphs);
          }
          caretTarget = paragraphs[paragraphs.length - 1] ?? ed;
        }
        if (sel && typeof doc.createRange === "function") {
          const endRange = doc.createRange();
          endRange.selectNodeContents(caretTarget);
          endRange.collapse(false);
          sel.removeAllRanges();
          sel.addRange(endRange);
        }
      } else {
        ed.textContent = targetText;
      }
      dispatchInput("insertText", normalizedText);
    }
  }
  return true;
  } finally {
    internalEditorWriteDepth--;
  }
}

export type SilentComposerMode = "send" | "probe";

const SILENT_COMPOSER_STYLE_ID = "ggpp-silent-composer-style";
const SILENT_COMPOSER_CSS = `
html[data-ggpp-silent-composer] #at-mentions-v2-panel,
html[data-ggpp-silent-composer] .at-mentions-v2-panel,
html[data-ggpp-silent-composer] [id^="at-mentions-"],
html[data-ggpp-silent-composer] at-mentions-menu,
html[data-ggpp-silent-composer] at-mention-menu,
html[data-ggpp-silent-composer] mention-menu,
html[data-ggpp-silent-composer] .at-mentions-menu-redesign-panel,
html[data-ggpp-silent-composer] .cdk-overlay-pane:has(#at-mentions-v2-panel, .at-mentions-v2-panel, at-mentions-menu, at-mention-menu, mention-menu, .at-mentions-menu-redesign-panel),
html[data-ggpp-silent-composer] .cdk-overlay-popover:has(#at-mentions-v2-panel, .at-mentions-v2-panel, at-mentions-menu, at-mention-menu, mention-menu, .at-mentions-menu-redesign-panel),
html[data-ggpp-silent-composer] [data-base-ui-portal]:has(#at-mentions-v2-panel, [id^="at-mentions-"]),
html[data-ggpp-silent-composer] [data-floating-ui-portal]:has(#at-mentions-v2-panel, [id^="at-mentions-"]) {
  opacity: 0 !important;
  pointer-events: none !important;
  transition: none !important;
  animation: none !important;
}

html[data-ggpp-silent-composer] [data-ggpp-silent-shell="1"] {
  opacity: 0 !important;
  pointer-events: none !important;
  height: var(--ggpp-silent-h, 64px) !important;
  min-height: var(--ggpp-silent-h, 64px) !important;
  max-height: var(--ggpp-silent-h, 64px) !important;
  overflow: hidden !important;
  transition: none !important;
  animation: none !important;
}
html[data-ggpp-silent-composer] [data-ggpp-silent-shell="1"] *,
[data-ggpp-silent-notrans="1"],
[data-ggpp-silent-notrans="1"] * {
  transition: none !important;
  animation: none !important;
}
`;

const SILENT_MASK_STRIP_ATTRS = ["id", "autofocus", "data-ggpp-tooltip"];

/**
 * Prepare an inert visual snapshot clone of the composer shell (`[data-ggpp-silent-mask="1"]`).
 * Preserves CSS-layout attributes (`data-test-id`, `data-testid`, `contenteditable`, `role`, `type`,
 * `data-at-mention-chip`) so attribute-targeted Stylesheets compute 0px layout shift inside the mask,
 * while `inert`, `aria-hidden="true"`, `pointer-events: none`, and `[data-ggpp-silent-mask]` filtering
 * keep the clone completely invisible to `gemini.q`/`qa`/`watch` and user interaction.
 */
export function sanitizeSilentComposerMask(mask: HTMLElement): HTMLElement {
  const cleanNode = (el: Element) => {
    for (const attr of SILENT_MASK_STRIP_ATTRS) {
      el.removeAttribute?.(attr);
    }
    if ((el.tagName ?? "").toUpperCase() === "BUTTON") {
      (el as HTMLButtonElement).tabIndex = -1;
    }
  };
  cleanNode(mask);
  const descendants = typeof mask.querySelectorAll === "function" ? Array.from(mask.querySelectorAll("*")) : [];
  for (const child of descendants) cleanNode(child);
  mask.setAttribute?.("data-ggpp-silent-mask", "1");
  mask.setAttribute?.("data-ggpp-own", "");
  mask.setAttribute?.("aria-hidden", "true");
  try {
    (mask as HTMLElement & { inert?: boolean }).inert = true;
  } catch {
    /* ignore in minimal test DOM */
  }
  return mask;
}

export default definePlugin({
  id: "gemini",
  name: "Gemini Adapter",
  description: "Finds Gemini's page parts and reports chat events to other plugins.",
  tags: [],
  required: true,
  hidden: true,
  icon: ["M12 3l2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z"],
  start(ctx) {
    ensureEarlyNetBridgeInstalled();
    const watchers = new Set<{
      selector: string;
      fn: Watcher;
      seen: Map<HTMLElement, (() => void) | void>;
      checked: WeakSet<HTMLElement>;
    }>();
    let route = parseRoute();
    let lastRouteChangeAt = 0;
    let lastStreamStartAt = 0;
    let generating = false;
    let generatingSince = 0;
    /** Start timestamp of the currently streaming DOM reply leg (excludes prior background subagent wait gaps). */
    let replyTurnStartedAt = 0;
    let lastReplyTurnRespEl: HTMLElement | null = null;
    let preSendTailRespEl: HTMLElement | null = null;
    let replyElementStartedAt = new WeakMap<HTMLElement, number>();
    /** Conversation the in-flight reply belongs to. */
    let generatingIn: string | null = null;
    let generatingTitle = "";
    let sentAt = 0;
    let lastSentConvId: string | null = null;
    let lastInteractedModelEl: HTMLElement | null = null;
    let pendingInlineEditCandidate: {
      userEl: HTMLElement;
      inputEl: HTMLElement;
      touchedAt: number;
    } | null = null;
    let lastTurnRestartAt = 0;
    let emitTurnRestartHook:
      | ((
          reason: TurnRestartReason,
          opts?: { userEl?: HTMLElement | null; modelEl?: HTMLElement | null; startedAt?: number },
        ) => void)
      | null = null;
    const away = new Map<string, AwayEntry>();
    /** Per-conversation generation start times preserved across chat switches and mid-turn page reloads. */
    const SESSION_ACTIVE_STARTS_KEY = "ggpp:gemini:active-starts:v1";
    const MAX_PERSISTED_ACTIVE_START_AGE_MS = 6 * 60 * 60_000;
    const rawStartedAtMap = new Map<string, number>();
    const persistActiveStartsToSession = () => {
      try {
        if (typeof sessionStorage === "undefined" || !sessionStorage) return;
        const nowPersist = Date.now();
        const out: Record<string, number> = {};
        for (const [k, ts] of rawStartedAtMap.entries()) {
          if (typeof ts === "number" && Number.isFinite(ts) && ts > 0 && nowPersist - ts <= MAX_PERSISTED_ACTIVE_START_AGE_MS) {
            out[k] = ts;
          }
        }
        sessionStorage.setItem(SESSION_ACTIVE_STARTS_KEY, JSON.stringify(out));
      } catch {
        /* ignore storage errors */
      }
    };
    try {
      if (typeof sessionStorage !== "undefined" && sessionStorage) {
        const raw = sessionStorage.getItem(SESSION_ACTIVE_STARTS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          const nowHydrate = Date.now();
          if (parsed && typeof parsed === "object") {
            for (const [k, ts] of Object.entries(parsed)) {
              const nk = normalizeConversationId(k) || k;
              if (
                nk &&
                typeof ts === "number" &&
                Number.isFinite(ts) &&
                ts > 0 &&
                nowHydrate - ts <= MAX_PERSISTED_ACTIVE_START_AGE_MS
              ) {
                rawStartedAtMap.set(nk, ts);
              }
            }
          }
        }
      }
    } catch {
      /* ignore */
    }
    const normStartKey = (cid: string): string => normalizeConversationId(cid) || cid;
    const startedAtByConv = {
      get(cid: string): number | undefined {
        return rawStartedAtMap.get(normStartKey(cid)) ?? rawStartedAtMap.get(cid);
      },
      set(cid: string, ts: number) {
        rawStartedAtMap.set(normStartKey(cid), ts);
        persistActiveStartsToSession();
        return startedAtByConv;
      },
      delete(cid: string): boolean {
        const a = rawStartedAtMap.delete(normStartKey(cid));
        const b = rawStartedAtMap.delete(cid);
        if (a || b) persistActiveStartsToSession();
        return a || b;
      },
      has(cid: string): boolean {
        return rawStartedAtMap.has(normStartKey(cid)) || rawStartedAtMap.has(cid);
      },
    };
    /** Per-conversation overall multi-step workflow start times preserved until workflowComplete. */
    const workflowStartedAtByConv = new Map<string, number>();
    /** Unsettled mid-turn finish snapshots so tool/handoff pauses resume with original startedAt. */
    const NEW_UNSETTLED_KEY = "__new__";
    const unsettledKeyOf = (cid: string | null | undefined) => normalizeConversationId(cid) || cid || NEW_UNSETTLED_KEY;
    const lastUnsettledFinishByConv = new Map<
      string,
      {
        startedAt: number;
        finishedAt: number;
        userCount: number;
        modelCount: number;
        lastUserEl: HTMLElement | null;
        lastRespEl: HTMLElement | null;
      }
    >();
    type SubagentWorkflowEntry = {
      sawRunning: boolean;
      launchRespEl: HTMLElement | null;
      launchRespId: string | null;
      launchModelCount: number;
      absorbedModelCount: number;
      lastRunningAt: number;
      completedSeenAt: number;
      bodyLenAtComplete: number;
      awaitingSynthesis: boolean;
      holdReleasedEmitted: boolean;
      awayTurnNotified?: boolean;
      awayFirstQuietAt?: number;
      awaySawSecondWave?: boolean;
    };
    const subagentWorkflowByConv = new Map<string, SubagentWorkflowEntry>();
    const knownSidebarConvIds = new Set<string>();
    const refreshKnownSidebarIds = () => {
      try {
        for (const id of readSidebarConversations(document, SEL).byId.keys()) {
          const norm = normalizeConversationId(id);
          if (norm) knownSidebarConvIds.add(norm);
        }
      } catch {
        /* ignore in minimal test DOM */
      }
    };
    refreshKnownSidebarIds();
    let scheduled = false;
    let cachedEditor: HTMLElement | null = null;
    let cachedScroller: HTMLElement | null = null;

    const isSilentMaskNode = (el: Element | null | undefined): boolean =>
      Boolean(
        el &&
          ((el as HTMLElement).hasAttribute?.("data-ggpp-silent-mask") ||
            el.closest?.("[data-ggpp-silent-mask]")),
      );

    const q = <T extends HTMLElement = HTMLElement>(s: string, root: ParentNode = document): T | null => {
      const first = root.querySelector<T>(s);
      if (!first || !isSilentMaskNode(first)) return first;
      for (const el of root.querySelectorAll<T>(s)) {
        if (!isSilentMaskNode(el)) return el;
      }
      return null;
    };
    const qa = <T extends HTMLElement = HTMLElement>(s: string, root: ParentNode = document): T[] =>
      [...root.querySelectorAll<T>(s)].filter((el) => !isSilentMaskNode(el));

    const FAST_USER_TURN_PROBE_SEL =
      "user-query, [data-test-id='user-query'], [data-testid='user-query'], [data-testid='user-prompt-content'], [data-test-id='user-prompt-content'], [data-testid='user-prompt-bubble'], [data-test-id='user-prompt-bubble']";
    const FAST_ANY_TURN_PROBE_SEL =
      "user-query, [data-test-id='user-query'], [data-testid='user-query'], model-response, [data-test-id='model-response'], [data-testid='model-response'], [data-model-response-turn-id]";
    const OVERLAY_BODY_OPEN_SEL =
      '#ggpp-layer .ggpp-backdrop, .ggpp-rt-overlay, :is([data-base-ui-portal], [data-floating-ui-portal]) :is([role="dialog"][aria-modal="true"], [role="alertdialog"]):not([hidden]):not([data-closed]), .cdk-overlay-container :is(mat-dialog-container, [role="dialog"], [role="alertdialog"]), dialog[open]';
    const SNACKBAR_BODY_OPEN_SEL = "[data-luminous-snackbar-content]:not([hidden])";
    const OVERLAY_MUTATION_HINT_SEL =
      "#ggpp-layer, .ggpp-backdrop, .ggpp-rt-overlay, [data-base-ui-portal], [data-floating-ui-portal], .cdk-overlay-container, mat-dialog-container, dialog, [role='dialog'], [role='alertdialog'], [data-luminous-snackbar-content]";

    const syncOverlayBodyState = () => {
      const body = document.body;
      if (!body) return;
      const overlayOpen = Boolean(document.querySelector(OVERLAY_BODY_OPEN_SEL));
      if (body.classList.contains("ggpp-overlay-open") !== overlayOpen) {
        body.classList.toggle("ggpp-overlay-open", overlayOpen);
      }
      const snackbarOpen = Boolean(document.querySelector(SNACKBAR_BODY_OPEN_SEL));
      if (body.classList.contains("ggpp-snackbar-open") !== snackbarOpen) {
        body.classList.toggle("ggpp-snackbar-open", snackbarOpen);
      }
    };

    const syncZeroStateRoots = () => {
      const isZeroRoute = Boolean(route.isHome && !route.conversationId);
      const hosts = document.querySelectorAll<HTMLElement>("[data-chat-island-root], [data-chat-container]");
      for (let i = 0; i < hosts.length; i++) {
        const hEl = hosts[i]!;
        const empty = isZeroRoute && !hEl.querySelector(FAST_ANY_TURN_PROBE_SEL);
        if (empty) {
          if (hEl.getAttribute("data-ggpp-zero-state") !== "1") {
            hEl.setAttribute("data-ggpp-zero-state", "1");
          }
        } else if (hEl.hasAttribute("data-ggpp-zero-state")) {
          hEl.removeAttribute("data-ggpp-zero-state");
        }
      }
    };

    function runWatchers() {
      syncZeroStateRoots();
      if (!watchers.size) return;
      type WatcherEntry = typeof watchers extends Set<infer T> ? T : never;
      const fastGroups = new Map<string, WatcherEntry[]>();
      const hasGroups = new Map<string, WatcherEntry[]>();
      for (const w of watchers) {
        const targetMap = w.selector.includes(":has(") ? hasGroups : fastGroups;
        let list = targetMap.get(w.selector);
        if (!list) {
          list = [];
          targetMap.set(w.selector, list);
        }
        list.push(w);
      }

      const dispatchGroup = (group: WatcherEntry[], el: HTMLElement) => {
        if (el.closest?.("[data-ggpp-silent-mask]")) return;
        for (const w of group) {
          if (w.seen.has(el)) continue;
          let dispose: (() => void) | void = undefined;
          try {
            dispose = w.fn(el);
          } catch (e) {
            ctx.log.error("watcher failed", w.selector, e);
          }
          w.seen.set(el, dispose);
        }
      };

      if (fastGroups.size > 0) {
        const fastSelectors = [...fastGroups.keys()];
        let found: HTMLElement[];
        try {
          found = qa(fastSelectors.join(", "));
        } catch {
          found = fastSelectors.flatMap((sel) => {
            try {
              return qa(sel);
            } catch {
              return [];
            }
          });
        }
        if (fastGroups.size === 1) {
          const soleGroup = fastGroups.values().next().value!;
          for (const el of found) dispatchGroup(soleGroup, el);
        } else {
          for (const [sel, group] of fastGroups) {
            const primary = group[0];
            for (const el of found) {
              if (group.every((w) => w.seen.has(el)) || primary.checked.has(el)) continue;
              try {
                if (!el.matches(sel)) {
                  for (const w of group) w.checked.add(el);
                  continue;
                }
              } catch {
                continue;
              }
              dispatchGroup(group, el);
            }
          }
        }
      }

      if (hasGroups.size > 0) {
        let hasAnyUserPrompt: boolean | null = null;
        for (const [sel, group] of hasGroups) {
          if (sel === SEL.userQuery) {
            if (hasAnyUserPrompt === null) hasAnyUserPrompt = !!q(FAST_USER_TURN_PROBE_SEL);
            if (!hasAnyUserPrompt) continue;
          }
          let matched: HTMLElement[];
          try {
            matched = qa(sel);
          } catch {
            matched = [];
          }
          for (const el of matched) dispatchGroup(group, el);
        }
      }

      for (const w of watchers) {
        for (const [el, dispose] of w.seen) {
          if (el.isConnected) continue;
          w.seen.delete(el);
          try {
            dispose?.();
          } catch (e) {
            ctx.log.error("watcher cleanup failed", e);
          }
        }
      }
    }

    let trackLeftRunningFn: ((leftId: string) => void) | null = null;
    function checkRoute() {
      if (location.href === route.href) return;
      cachedEditor = null;
      cachedScroller = null;
      const prev = route;
      route = parseRoute();
      // Check knownSidebarConvIds BEFORE refreshKnownSidebarIds() so a newly promoted /app -> /app/<id>
      // row mounted in the same React commit is not misclassified as a pre-existing sidebar conversation.
      const normRouteConvId = normalizeConversationId(route.conversationId);
      const wasKnownSidebarConv = !!normRouteConvId && knownSidebarConvIds.has(normRouteConvId);
      refreshKnownSidebarIds();
      const hasActiveLocalHomeTurn =
        (sentAt > 0 && lastSentConvId === "__new_chat__" && Date.now() - sentAt <= 120_000) ||
        (generating && generatingIn === null) ||
        lastUnsettledFinishByConv.has(NEW_UNSETTLED_KEY) ||
        subagentWorkflowByConv.has(NEW_UNSETTLED_KEY) ||
        workflowStartedAtByConv.has(NEW_UNSETTLED_KEY);
      const isNewPromotion =
        prev.conversationId === null &&
        !!normRouteConvId &&
        !wasKnownSidebarConv &&
        hasActiveLocalHomeTurn;
      if (isNewPromotion && route.conversationId) {
        const promotedUnsettled = lastUnsettledFinishByConv.get(NEW_UNSETTLED_KEY);
        if (promotedUnsettled) {
          lastUnsettledFinishByConv.set(unsettledKeyOf(route.conversationId), promotedUnsettled);
          lastUnsettledFinishByConv.delete(NEW_UNSETTLED_KEY);
        }
        const promotedWorkflow = subagentWorkflowByConv.get(NEW_UNSETTLED_KEY);
        if (promotedWorkflow) {
          subagentWorkflowByConv.set(unsettledKeyOf(route.conversationId), promotedWorkflow);
          subagentWorkflowByConv.delete(NEW_UNSETTLED_KEY);
        }
        const promotedWfStart = workflowStartedAtByConv.get(NEW_UNSETTLED_KEY);
        if (promotedWfStart !== undefined) {
          workflowStartedAtByConv.set(unsettledKeyOf(route.conversationId), promotedWfStart);
          workflowStartedAtByConv.delete(NEW_UNSETTLED_KEY);
        }
      }
      if (generating && generatingIn === null && isNewPromotion && isGenerating()) {
        generatingIn = route.conversationId;
        if (route.conversationId && generatingSince > 0) {
          startedAtByConv.set(route.conversationId, generatingSince);
        }
      } else if (generating && !sameConversationId(prev.conversationId, route.conversationId)) {
        if (generatingIn !== null && !sameConversationId(route.conversationId, generatingIn)) {
          leave();
          if (!isGenerating()) {
            (endTimer as { _cancel?: () => void } | undefined)?._cancel?.();
            clearTimeout(endTimer);
            endTimer = undefined;
            generating = false;
            sawSubagentsInTurn = false;
            subagentLaunchResp = null;
      subagentCompletedSeenAt = 0;
      lastSubagentsRunningAt = 0;
            ctx.emit("gemini:generating", false);
          }
        } else if (generatingIn === null && !isGenerating()) {
          (endTimer as { _cancel?: () => void } | undefined)?._cancel?.();
          clearTimeout(endTimer);
          endTimer = undefined;
          generating = false;
          sawSubagentsInTurn = false;
          subagentLaunchResp = null;
      subagentCompletedSeenAt = 0;
      lastSubagentsRunningAt = 0;
          ctx.emit("gemini:generating", false);
        }
      }
      if (!sameConversationId(prev.conversationId, route.conversationId)) {
        const destWf = subagentWorkflowByConv.get(unsettledKeyOf(route.conversationId));
        if (destWf?.awaitingSynthesis) {
          sawSubagentsInTurn = true;
          if (destWf.launchRespEl?.isConnected) {
            subagentLaunchResp = destWf.launchRespEl;
          }
        }
      }
      if (!generating && prev.conversationId && !sameConversationId(prev.conversationId, route.conversationId)) trackLeftRunningFn?.(prev.conversationId);
      if (normRouteConvId) knownSidebarConvIds.add(normRouteConvId);
      if (activeSilentShell && !activeSilentShell.isConnected) {
        releaseAllSilentTokens();
      }
      lastRouteChangeAt = Date.now();
      syncZeroStateRoots();
      ctx.emit("gemini:route", { route, prev, isNewPromotion });
    }

    const isMainComposerEditor = (el: HTMLElement) => !el.closest(NON_MAIN_COMPOSER_ANCESTOR_SEL);

    function editor() {
      if (
        cachedEditor?.isConnected &&
        cachedEditor.matches(SEL.editor) &&
        isMainComposerEditor(cachedEditor) &&
        isVisible(cachedEditor)
      ) {
        return cachedEditor;
      }
      const all = qa(SEL.editor).filter(isMainComposerEditor);
      if (all.length === 1) {
        cachedEditor = all[0];
        return cachedEditor;
      }
      const inComposer = all.filter((el) => !!el.closest("input-container, input-area-v2, [data-chat-composer-dock]"));
      cachedEditor =
        inComposer.length === 1
          ? inComposer[0]
          : inComposer.length
            ? (inComposer.find(isVisible) ?? inComposer[0] ?? null)
            : (all.find(isVisible) ?? all[0] ?? null);
      return cachedEditor;
    }

    const hasUserPromptContent = (el: HTMLElement): boolean =>
      elementHasUserPromptContent(el, messageText(el, "user"));

    let subagentCompletedSeenAt = 0;
    let subagentCompletedResp: HTMLElement | null = null;
    let lastSubagentsRunningAt = 0;
    let sawSubagentsInTurn = false;
    let subagentLaunchResp: HTMLElement | null = null;
    const recordSubagentState = (subagentsRunning: boolean) => {
      if (!subagentsRunning) return;
      sawSubagentsInTurn = true;
      const responses = qa(SEL.modelResponse);
      subagentLaunchResp = responses[responses.length - 1] ?? null;
    };
    let genStateDirty = true;
    let cachedGenAt = 0;
    let cachedGenHref = "";
    let cachedGenState: {
      active: boolean;
      rawActive: boolean;
      replyStreaming: boolean;
      subagentsRunning: boolean;
      rawSubagentsRunning: boolean;
      completedAwaiting: boolean;
    } = {
      active: false,
      rawActive: false,
      replyStreaming: false,
      subagentsRunning: false,
      rawSubagentsRunning: false,
      completedAwaiting: false,
    };
    let genCacheMo: MutationObserver | null = null;

    const isGgppOwnNode = (node: Node | null | undefined): boolean => {
      let cur: Element | null =
        node && node.nodeType === 1 ? (node as Element) : node?.parentElement ?? null;
      while (cur) {
        if (cur.id === "ggpp-layer" || cur.hasAttribute?.("data-ggpp-own") || cur.hasAttribute?.("data-ggpp-silent-mask")) {
          return true;
        }
        cur = cur.parentElement;
      }
      return false;
    };

    const isHiddenFileInput = (n: Node | null | undefined) => n?.nodeType === 1 && (n as HTMLInputElement).tagName === "INPUT" && (n as HTMLInputElement).type === "file";
    const recordTouchesGenerationSignal = (r: MutationRecord): boolean => {
      if (isHiddenFileInput(r.target) || isGgppOwnNode(r.target)) return false;
      if (r.type === "attributes") {
        const attr = r.attributeName ?? "";
        if (attr.startsWith("data-ggpp-")) return false;
        return true;
      }
      if (r.type === "childList") {
        const added = r.addedNodes;
        const removed = r.removedNodes;
        if (added.length + removed.length === 0) return false;
        for (let i = 0; i < added.length; i++) {
          if (!isGgppOwnNode(added[i])) return true;
        }
        for (let i = 0; i < removed.length; i++) {
          if (!isGgppOwnNode(removed[i])) return true;
        }
        return false;
      }
      return true;
    };

    const genObserveRoot = document.documentElement ?? document;
    if (typeof MutationObserver === "function" && genObserveRoot) {
      genCacheMo = new MutationObserver((records) => {
        if (genStateDirty) return;
        for (let i = 0; i < records.length; i++) {
          if (recordTouchesGenerationSignal(records[i])) {
            genStateDirty = true;
            break;
          }
        }
      });
      genCacheMo.observe(genObserveRoot, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: [
          "class",
          "style",
          "hidden",
          "aria-hidden",
          "disabled",
          "aria-disabled",
          "aria-busy",
          "aria-label",
          "aria-pressed",
          "aria-expanded",
          "contenteditable",
          "data-state",
          "data-turn-status",
          "data-progressive-mode",
          "data-test-id",
          "data-testid",
          "role",
          "fonticon",
          "data-mat-icon-name",
          "inert",
          "open",
        ],
      });
      ctx.cleanup(() => {
        genCacheMo?.disconnect();
        genCacheMo = null;
      });
    }

    function syncSubagentWorkflowState(
      nowMs: number,
      rawSubagentsRunning: boolean,
      rawActive: boolean,
      activeRowSpinner: boolean,
    ): SubagentWorkflowEntry | null {
      const wKey = unsettledKeyOf(route.conversationId);
      const responses = qa(SEL.modelResponse);
      const lastResp = responses[responses.length - 1] ?? null;
      let entry = subagentWorkflowByConv.get(wKey) ?? null;

      if (rawSubagentsRunning) {
        if (
          !entry ||
          (entry.completedSeenAt > 0 &&
            !entry.awaitingSynthesis &&
            lastResp &&
            entry.launchRespEl &&
            lastResp !== entry.launchRespEl)
        ) {
          entry = {
            sawRunning: true,
            launchRespEl: lastResp,
            launchRespId: lastResp ? responseId(lastResp) : null,
            launchModelCount: responses.length,
            absorbedModelCount: responses.length,
            lastRunningAt: nowMs,
            completedSeenAt: 0,
            bodyLenAtComplete: 0,
            awaitingSynthesis: true,
            holdReleasedEmitted: false,
          };
          subagentWorkflowByConv.set(wKey, entry);
        } else {
          entry.sawRunning = true;
          entry.lastRunningAt = nowMs;
          entry.completedSeenAt = 0;
          entry.awaitingSynthesis = true;
          entry.holdReleasedEmitted = false;
          if (!entry.launchRespEl || !entry.launchRespEl.isConnected) {
            const launchIdx = Math.max(0, Math.min(responses.length - 1, (entry.launchModelCount || 1) - 1));
            const reboundLaunch = responses[launchIdx] ?? lastResp;
            entry.launchRespEl = reboundLaunch;
            entry.launchRespId = reboundLaunch ? responseId(reboundLaunch) : entry.launchRespId;
            if (entry.launchModelCount <= 0 && responses.length > 0) {
              entry.launchModelCount = responses.length;
            }
          }
          if (
            responses.length > entry.absorbedModelCount &&
            lastResp &&
            isSubagentIntermediateWakeupResponse(lastResp, { inSubagentExchange: true })
          ) {
            entry.absorbedModelCount = responses.length;
          }
        }
        return entry;
      }

      if (!entry && lastResp && responseHasCompletedSubagentsBanner(lastResp, SEL.conversationTurn)) {
        const awayHadSubagents = !!route.conversationId && away.get(route.conversationId)?.hadSubagents === true;
        const recentLocalSubagents =
          sawSubagentsInTurn || (lastSubagentsRunningAt > 0 && nowMs - lastSubagentsRunningAt <= 60_000);
        const relayRunning =
          activeRowSpinner ||
          (!!route.conversationId &&
            readRelayConversationState(findConversationRow(route.conversationId), route.conversationId) === "running");
        const chatSession = readIslandChatSessionActivity(document, SEL.modelResponse);
        const sessionActive = Boolean(
          chatSession &&
            (chatSession.hasActiveStream ||
              chatSession.isStreaming ||
              chatSession.hasWatchingTurn ||
              chatSession.hasRunningAgenticTask),
        );
        if (awayHadSubagents || recentLocalSubagents || relayRunning || sessionActive) {
          entry = {
            sawRunning: true,
            launchRespEl: lastResp,
            launchRespId: responseId(lastResp),
            launchModelCount: responses.length,
            absorbedModelCount: responses.length,
            lastRunningAt: nowMs,
            completedSeenAt: nowMs,
            bodyLenAtComplete: messageText(lastResp, "model").trim().length,
            awaitingSynthesis: true,
            holdReleasedEmitted: false,
          };
          subagentWorkflowByConv.set(wKey, entry);
        }
      }

      if (!entry || !entry.awaitingSynthesis) return entry;

      if (lastResp) {
        const lastText = messageText(lastResp, "model");
        const turnStatus = (lastResp.getAttribute?.("data-turn-status") ?? "").trim().toLowerCase();
        const ft = readIslandTurnFiberActivity(lastResp);
        const interrupted =
          turnStatus === "stopped" ||
          turnStatus === "cancelled" ||
          ft?.isStopped === true ||
          INTERRUPT.test(lastText.slice(-200)) ||
          INTERRUPT.test(lastResp.querySelector(".info-content")?.textContent ?? "");
        const error =
          !interrupted &&
          (turnStatus === "failed" ||
            ft?.isFailed === true ||
            lastResp.querySelector(SEL.error) !== null ||
            (lastText.length < 400 && ERROR_TEXT.test(lastText.trim())));
        if (interrupted || error) {
          subagentWorkflowByConv.delete(wKey);
          return null;
        }

        // Absorb intermediate `<Automated subagent execution update>` wakeup turns (`WAITING_FOR_SUBAGENTS` or
        // thinking/tool-only turns) without moving `launchRespEl` / `bodyLenAtComplete` off Turn A!
        if (
          responses.length > entry.absorbedModelCount &&
          isSubagentIntermediateWakeupResponse(lastResp, { inSubagentExchange: true })
        ) {
          entry.absorbedModelCount = responses.length;
          entry.lastRunningAt = nowMs;
          return entry;
        }

        const launchIdx = Math.max(0, Math.min(responses.length - 1, (entry.launchModelCount || 1) - 1));
        const launchSlotResp = responses[launchIdx] ?? null;
        const hasCompletedBannerOnLast = responseHasCompletedSubagentsBanner(lastResp, SEL.conversationTurn);
        const hasCompletedBannerOnLaunchSlot = Boolean(
          launchSlotResp && responseHasCompletedSubagentsBanner(launchSlotResp, SEL.conversationTurn),
        );
        if (
          entry.completedSeenAt === 0 &&
          (hasCompletedBannerOnLast ||
            hasCompletedBannerOnLaunchSlot ||
            (entry.sawRunning && nowMs - entry.lastRunningAt >= 250))
        ) {
          entry.completedSeenAt = nowMs;
          const anchorEl =
            entry.launchRespEl && entry.launchRespEl.isConnected
              ? entry.launchRespEl
              : (launchSlotResp ?? lastResp);
          entry.bodyLenAtComplete = messageText(anchorEl, "model").trim().length;
        }

        const curRespId = responseId(lastResp);
        const isSameLaunchNode =
          (!!entry.launchRespEl?.isConnected && lastResp === entry.launchRespEl) ||
          (entry.launchModelCount > 0 && responses.length === entry.launchModelCount && hasCompletedBannerOnLast);
        const curBodyLen = lastText.trim().length;
        const grewSubstantialInPlace =
          isSameLaunchNode &&
          entry.completedSeenAt > 0 &&
          ((entry.bodyLenAtComplete > 0 && curBodyLen >= entry.bodyLenAtComplete + 60) ||
            (entry.bodyLenAtComplete === 0 && !hasCompletedBannerOnLast && responseHasSubstantiveBody(lastResp)));
        // React 19 `punctualRefresh` can replace Turn A's `<section>` in place and promote `client:...` -> `r_...`
        // right when `3 subagents running` flips to `All subagents completed` (mounting `[data-testid="chat-response-action-bar"]`!).
        // Keep `entry.launchRespEl` AND outer `subagentLaunchResp` bound to the replaced Turn A node.
        if (
          entry.launchModelCount > 0 &&
          launchSlotResp &&
          hasCompletedBannerOnLaunchSlot &&
          !(launchSlotResp === lastResp && grewSubstantialInPlace)
        ) {
          entry.launchRespEl = launchSlotResp;
          const slotId = responseId(launchSlotResp);
          if (slotId) entry.launchRespId = slotId;
          if (sawSubagentsInTurn) subagentLaunchResp = launchSlotResp;
        }
        const effectiveFloor = Math.max(entry.launchModelCount, entry.absorbedModelCount);
        const isNewSynthesisTurn =
          !isSubagentIntermediateWakeupResponse(lastResp, { inSubagentExchange: true }) &&
          ((effectiveFloor > 0 && responses.length > effectiveFloor) ||
            (effectiveFloor === 0 &&
              !hasCompletedBannerOnLast &&
              ((!!entry.launchRespEl?.isConnected && lastResp !== entry.launchRespEl) ||
                (!!entry.launchRespId && !!curRespId && curRespId !== entry.launchRespId))));
        const hasTerminalFollowUps = responseHasTerminalFollowUpChips(lastResp, SEL.conversationTurn);
        const lastSubSnap = readIslandElementTurnSnapshot(lastResp);
        const settledNonSubagentIslandTurn =
          !hasCompletedBannerOnLast &&
          lastSubSnap?.hasFiberMeta === true &&
          lastSubSnap.hasDispatchedSubagentToolCall === false &&
          lastSubSnap.suppressCompleteForSubagents !== true &&
          !isSubagentIntermediateWakeupResponse(lastResp, { inSubagentExchange: true });

        if ((isNewSynthesisTurn || grewSubstantialInPlace || hasTerminalFollowUps || settledNonSubagentIslandTurn) && !rawActive) {
          const synthesisHasFinal =
            responseHasSubstantiveBody(lastResp) &&
            responseIsTrulyFinalized(
              lastResp,
              SEL.responseActions,
              SEL.error,
              SEL.conversationTurn,
            );
          if (synthesisHasFinal) {
            entry.awaitingSynthesis = false;
          }
        }
      }

      return entry;
    }

    function computeGeneratingState(): {
      active: boolean;
      rawActive: boolean;
      replyStreaming: boolean;
      subagentsRunning: boolean;
      rawSubagentsRunning: boolean;
      completedAwaiting: boolean;
    } {
      const nowMs = Date.now();
      const hasStop = qa(SEL.stop).some(
        (el) =>
          !el.closest?.("[data-ggpp-silent-mask]") &&
          stopButtonCountsAsGenerating(isVisible(el), !!el.closest(SEL.immersiveHost ?? SEL.immersiveChip)),
      );
      const subagentsRunning = hasRunningSubagents(document, SEL.modelResponse, {
        turnSel: SEL.conversationTurn,
        userSel: SEL.userQuery,
        hasPromptContent: hasUserPromptContent,
      });
      if (subagentsRunning) {
        recordSubagentState(true);
        lastSubagentsRunningAt = nowMs;
        subagentCompletedSeenAt = 0;
        subagentCompletedResp = null;
      }
      const curTailResp = qa(SEL.modelResponse).pop() ?? null;
      if (!subagentsRunning && subagentCompletedResp && curTailResp && curTailResp !== subagentCompletedResp) {
        subagentCompletedSeenAt = 0;
        subagentCompletedResp = null;
      }
      const activeRowSpinner =
        !!route.conversationId && rowShowsGeneratingActivity(findConversationRow(route.conversationId), route.conversationId);
      const contentUsersForGen = qa(SEL.userQuery).filter(hasUserPromptContent);
      const latestUserForGen = contentUsersForGen[contentUsersForGen.length - 1] ?? null;
      const tailIsBeforeLatestUserForGen = Boolean(
        curTailResp &&
          latestUserForGen &&
          typeof curTailResp.compareDocumentPosition === "function" &&
          (curTailResp.compareDocumentPosition(latestUserForGen) & 4) !== 0,
      );
      if (!subagentsRunning && curTailResp && !tailIsBeforeLatestUserForGen) {
        const tailSubSnap = readIslandElementTurnSnapshot(curTailResp);
        const wKeyForTail = unsettledKeyOf(route.conversationId);
        const alreadyEmittedThisTail =
          emittedReplyTurnRecords.get(wKeyForTail)?.respEl === curTailResp &&
          responseIsTrulyFinalized(curTailResp, SEL.responseActions, SEL.error, SEL.conversationTurn) &&
          !responseLooksLikePreSubagentParkingReply(curTailResp, SEL.conversationTurn) &&
          tailSubSnap?.suppressCompleteForSubagents !== true &&
          !(typeof tailSubSnap?.dispatchedSubagentRunningCount === "number" && tailSubSnap.dispatchedSubagentRunningCount > 0);
        if (
          tailSubSnap?.hasDispatchedSubagentToolCall === true &&
          tailSubSnap.isHistoricalColdLoad !== true &&
          tailSubSnap.hasStreamedInMount !== false &&
          tailSubSnap.isFailed !== true &&
          tailSubSnap.isStopped !== true &&
          !responseHasTerminalFollowUpChips(curTailResp, SEL.conversationTurn) &&
          !alreadyEmittedThisTail &&
          !(
            typeof tailSubSnap.dispatchedSubagentTotalCount === "number" &&
            tailSubSnap.dispatchedSubagentTotalCount > 0 &&
            tailSubSnap.dispatchedSubagentRunningCount === 0
          ) &&
          !subagentWorkflowByConv.has(wKeyForTail)
        ) {
          const allModelsNow = qa(SEL.modelResponse);
          sawSubagentsInTurn = true;
          subagentLaunchResp = curTailResp;
          lastSubagentsRunningAt = nowMs;
          subagentWorkflowByConv.set(wKeyForTail, {
            sawRunning: true,
            launchRespEl: curTailResp,
            launchRespId: responseId(curTailResp),
            launchModelCount: allModelsNow.length,
            absorbedModelCount: allModelsNow.length,
            lastRunningAt: nowMs,
            completedSeenAt: 0,
            bodyLenAtComplete: messageText(curTailResp, "model").trim().length,
            awaitingSynthesis: true,
            holdReleasedEmitted: false,
          });
        }
      }
      const hasRecentImmediateSendForGen =
        (sentAt > 0 && nowMs - sentAt <= 8_000) || (lastTurnRestartAt > 0 && nowMs - lastTurnRestartAt <= 8_000);
      const tailRespFinalized =
        !!curTailResp &&
        !tailIsBeforeLatestUserForGen &&
        !hasRecentImmediateSendForGen &&
        responseIsTrulyFinalized(curTailResp, SEL.responseActions, SEL.error, SEL.conversationTurn);
      const hiddenRelaySettledAfterStreamEnd =
        document.hidden === true &&
        tailRespFinalized &&
        !subagentsRunning &&
        !hasInFlightFn?.(route.conversationId ?? "") &&
        ((lastActiveStreamEndAt > 0 && lastActiveStreamEndAt >= (generatingSince || 0)) ||
          (healedFromStallAt > 0 && healedFromStallAt >= (generatingSince || 0)));
      const effectiveRowSpinnerForSubagents =
        activeRowSpinner && (!tailRespFinalized || (!!subagentLaunchResp && curTailResp === subagentLaunchResp));
      const recentSubagentTransition =
        sawSubagentsInTurn || (lastSubagentsRunningAt > 0 && nowMs - lastSubagentsRunningAt <= 20_000);
      const activeWfEntry = subagentWorkflowByConv.get(unsettledKeyOf(route.conversationId));
      const completedWaitCapMs =
        sawSubagentsInTurn || Boolean(activeWfEntry?.awaitingSynthesis) || effectiveRowSpinnerForSubagents
          ? FULL_SUBAGENT_SYNTHESIS_WAIT_MS
          : COMPLETED_SUBAGENT_MAX_WAIT_MS;
      const completedAwaiting =
        !subagentsRunning &&
        hasCompletedSubagentsAwaitingReply(document, {
          modelSel: SEL.modelResponse,
          turnSel: SEL.conversationTurn,
          userSel: SEL.userQuery,
          hasPromptContent: hasUserPromptContent,
          actionsSel: SEL.responseActions,
          errorSel: SEL.error,
          subagentLaunchResp: activeWfEntry?.launchRespEl?.isConnected ? activeWfEntry.launchRespEl : subagentLaunchResp,
          launchModelCount: activeWfEntry?.launchModelCount ?? 0,
          absorbedModelCount: activeWfEntry?.absorbedModelCount ?? 0,
          awaitingSynthesis: Boolean(activeWfEntry?.awaitingSynthesis),
          recentTransition: recentSubagentTransition,
          rowHasNativeSpinner: effectiveRowSpinnerForSubagents,
          completedSeenAt: subagentCompletedSeenAt || undefined,
          now: nowMs,
          maxWaitMs: completedWaitCapMs,
        });
      if (completedAwaiting) {
        if (!subagentCompletedSeenAt) {
          subagentCompletedSeenAt = nowMs;
          subagentCompletedResp = curTailResp;
        }
      } else if (
        !subagentsRunning &&
        subagentCompletedSeenAt > 0 &&
        nowMs - subagentCompletedSeenAt <= completedWaitCapMs
      ) {
        subagentCompletedSeenAt = 0;
        subagentCompletedResp = null;
      }
      const hasActiveThinking = hasActiveThinkingOrToolCall(
        document,
        SEL.modelResponse,
        SEL.responseActions,
        SEL.error,
        SEL.conversationTurn,
      );
      const hasLiveSteer = hasLiveSteerOrPendingContinuation(document, {
        turnSel: SEL.conversationTurn,
        userSel: SEL.userQuery,
        modelSel: SEL.modelResponse,
        actionsSel: SEL.responseActions,
        errorSel: SEL.error,
        hasPromptContent: hasUserPromptContent,
      });
      const hasSteer = qa(SEL.steer).some(
        (el) =>
          !el.closest?.("[data-ggpp-silent-mask]") &&
          stopButtonCountsAsGenerating(isVisible(el), !!el.closest(SEL.immersiveHost ?? SEL.immersiveChip)),
      );
      const chatSessionNow = readIslandChatSessionActivity(document, SEL.modelResponse);
      const chatSessionBusy = Boolean(
        chatSessionNow &&
          !chatSessionNow.isSubagentAwaitingInput &&
          (chatSessionNow.hasActiveStream ||
            chatSessionNow.isStreaming ||
            chatSessionNow.hasRunningAgenticTask ||
            (!tailRespFinalized && chatSessionNow.hasWatchingTurn)),
      );
      const relayConvRunning =
        !!route.conversationId &&
        !tailRespFinalized &&
        readRelayConversationState(findConversationRow(route.conversationId), route.conversationId) === "running";
      const peerCrossTabSnap = route.conversationId
        ? readCrossTabConvStatusSnapshot(route.conversationId, nowMs, {
            excludeOwnTab: true,
            excludeHydratedBoot: true,
          })
        : null;
      const peerCrossTabLive = Boolean(peerCrossTabSnap && !tailRespFinalized && peerCrossTabSnap.state === "live");
      const effectiveHasStop = hasStop && !(hiddenRelaySettledAfterStreamEnd && !completedAwaiting);
      const effectiveHasSteer = hasSteer && !(hiddenRelaySettledAfterStreamEnd && !completedAwaiting);
      const effectiveChatSessionBusy =
        chatSessionBusy &&
        !(hiddenRelaySettledAfterStreamEnd && !completedAwaiting && chatSessionNow?.hasRunningAgenticTask !== true);
      const effectiveHasLiveSteer = hasLiveSteer && !(hiddenRelaySettledAfterStreamEnd && !completedAwaiting);
      const replyStreaming =
        effectiveHasStop ||
        effectiveHasSteer ||
        effectiveChatSessionBusy ||
        hasActiveThinking ||
        effectiveHasLiveSteer ||
        (activeRowSpinner && !tailRespFinalized && !subagentsRunning && !completedAwaiting);
      const rawActive =
        effectiveHasStop ||
        effectiveHasSteer ||
        effectiveChatSessionBusy ||
        relayConvRunning ||
        peerCrossTabLive ||
        subagentsRunning ||
        hasActiveThinking ||
        (activeRowSpinner && !tailRespFinalized) ||
        effectiveHasLiveSteer;
      syncSubagentWorkflowState(nowMs, subagentsRunning, rawActive, activeRowSpinner && !tailRespFinalized);
      const active = rawActive || completedAwaiting;
      if (
        !active &&
        tailRespFinalized &&
        route.conversationId &&
        startedAtByConv.has(route.conversationId)
      ) {
        startedAtByConv.delete(route.conversationId);
      }
      return {
        active,
        rawActive,
        replyStreaming,
        subagentsRunning: subagentsRunning || completedAwaiting,
        rawSubagentsRunning: subagentsRunning,
        completedAwaiting,
      };
    }

    function isAwaitingSubagentSynthesis(targetConvId?: string | null): boolean {
      if (targetConvId !== undefined && targetConvId !== null && !sameConversationId(targetConvId, route.conversationId)) {
        const bgEntry = subagentWorkflowByConv.get(unsettledKeyOf(targetConvId));
        if (!bgEntry || !bgEntry.awaitingSynthesis) return false;
        const bgRow = findConversationRow(targetConvId);
        const bgRelay = readRelayConversationState(bgRow, targetConvId);
        if (bgRelay === "waiting" || bgRelay === "failed") {
          bgEntry.awaitingSynthesis = false;
          return false;
        }
        const nowMs = Date.now();
        const anchor = bgEntry.completedSeenAt > 0 ? bgEntry.completedSeenAt : bgEntry.lastRunningAt;
        const bgRunning =
          Boolean(bgRow && rowShowsGeneratingActivity(bgRow, targetConvId)) || bgRelay === "running";
        const maxHoldMs = bgRunning ? 30 * 60_000 : FULL_SUBAGENT_SYNTHESIS_WAIT_MS;
        if (anchor > 0 && nowMs - anchor > maxHoldMs) {
          bgEntry.awaitingSynthesis = false;
          return false;
        }
        return true;
      }
      const st = isGeneratingState();
      if (st.rawSubagentsRunning) return true;
      const wKey = unsettledKeyOf(route.conversationId);
      const entry = subagentWorkflowByConv.get(wKey);
      const nowMs = Date.now();
      const allSynthResponses = qa(SEL.modelResponse);
      const curTailForSynth = allSynthResponses[allSynthResponses.length - 1] ?? null;
      const contentUsersForSynth = qa(SEL.userQuery).filter(hasUserPromptContent);
      const latestUserForSynth = contentUsersForSynth[contentUsersForSynth.length - 1] ?? null;
      const tailBeforeLatestUserForSynth = Boolean(
        curTailForSynth &&
          latestUserForSynth &&
          typeof curTailForSynth.compareDocumentPosition === "function" &&
          (curTailForSynth.compareDocumentPosition(latestUserForSynth) & 4) !== 0,
      );
      const hasRecentSendForSynth =
        (sentAt > 0 && nowMs - sentAt <= 8_000) || (lastTurnRestartAt > 0 && nowMs - lastTurnRestartAt <= 8_000);
      const localTailSettledNonLaunch =
        !!curTailForSynth &&
        !tailBeforeLatestUserForSynth &&
        !hasRecentSendForSynth &&
        responseHasSubstantiveBody(curTailForSynth) &&
        responseIsTrulyFinalized(curTailForSynth, SEL.responseActions, SEL.error, SEL.conversationTurn) &&
        !isSubagentIntermediateWakeupResponse(curTailForSynth, { inSubagentExchange: true }) &&
        (!responseHasCompletedSubagentsBanner(curTailForSynth, SEL.conversationTurn) ||
          responseHasTerminalFollowUpChips(curTailForSynth, SEL.conversationTurn));
      if (!entry || !entry.awaitingSynthesis) {
        if (st.completedAwaiting) return true;
        if (route.conversationId && !localTailSettledNonLaunch) {
          const peerSnap = readCrossTabConvStatusSnapshot(route.conversationId, nowMs, {
            excludeOwnTab: true,
            excludeHydratedBoot: true,
          });
          if (peerSnap?.awaitingSynthesis) return true;
        }
        return false;
      }
      const chatSession = readIslandChatSessionActivity(document, SEL.modelResponse);
      if (chatSession?.isSubagentAwaitingInput) {
        entry.awaitingSynthesis = false;
        return false;
      }
      const anchor = entry.completedSeenAt > 0 ? entry.completedSeenAt : entry.lastRunningAt;
      const effectiveFloorForSynth = Math.max(entry.launchModelCount, entry.absorbedModelCount);
      const tailHasTerminalFollowUps =
        !!curTailForSynth && responseHasTerminalFollowUpChips(curTailForSynth, SEL.conversationTurn);
      const tailStillOnLaunchTurn =
        !!curTailForSynth &&
        !tailHasTerminalFollowUps &&
        (curTailForSynth === entry.launchRespEl ||
          isSubagentIntermediateWakeupResponse(curTailForSynth, { inSubagentExchange: true }) ||
          (effectiveFloorForSynth > 0 && allSynthResponses.length <= effectiveFloorForSynth));
      const curTailFinalizedForSynth =
        !!curTailForSynth &&
        !tailStillOnLaunchTurn &&
        responseIsTrulyFinalized(curTailForSynth, SEL.responseActions, SEL.error, SEL.conversationTurn);
      if (curTailFinalizedForSynth && responseHasSubstantiveBody(curTailForSynth) && !st.replyStreaming) {
        entry.awaitingSynthesis = false;
        return false;
      }
      const activeRowSpinner =
        !curTailFinalizedForSynth &&
        !!route.conversationId &&
        rowShowsGeneratingActivity(findConversationRow(route.conversationId), route.conversationId);
      const relayRunning =
        activeRowSpinner ||
        (!curTailFinalizedForSynth &&
          !!route.conversationId &&
          readRelayConversationState(findConversationRow(route.conversationId), route.conversationId) === "running") ||
        Boolean(
          chatSession &&
            (chatSession.hasActiveStream ||
              chatSession.isStreaming ||
              (!curTailFinalizedForSynth && chatSession.hasWatchingTurn) ||
              chatSession.hasRunningAgenticTask),
        );
      const maxHoldMs = relayRunning || st.replyStreaming ? 30 * 60_000 : FULL_SUBAGENT_SYNTHESIS_WAIT_MS;
      if (anchor > 0 && nowMs - anchor > maxHoldMs) {
        entry.awaitingSynthesis = false;
        return false;
      }
      return true;
    }

    function isGeneratingState(): {
      active: boolean;
      rawActive: boolean;
      replyStreaming: boolean;
      subagentsRunning: boolean;
      rawSubagentsRunning: boolean;
      completedAwaiting: boolean;
    } {
      if (!genCacheMo) return computeGeneratingState();
      if (!genStateDirty) {
        const pending = genCacheMo.takeRecords();
        for (let i = 0; i < pending.length; i++) {
          if (recordTouchesGenerationSignal(pending[i])) {
            genStateDirty = true;
            break;
          }
        }
      }
      const nowMs = Date.now();
      const curHref = typeof location !== "undefined" ? location.href : "";
      const ttlMs = cachedGenState.active || sawSubagentsInTurn || lastSubagentsRunningAt > 0 ? 180 : 220;
      if (!genStateDirty && curHref === cachedGenHref && nowMs - cachedGenAt <= ttlMs) {
        return cachedGenState;
      }
      const nextGenState = computeGeneratingState();
      genStateDirty = false;
      cachedGenAt = nowMs;
      cachedGenHref = curHref;
      cachedGenState = nextGenState;
      return cachedGenState;
    }

    function isGenerating() {
      return isGeneratingState().active;
    }

    function title() {
      const active = q<HTMLAnchorElement>(
        `${SEL.conversationRow} a[aria-current='page'], ${SEL.conversationRow} a.is-active, ${SEL.conversationRow}[data-status='active'] a`,
      );
      const fromRow = textOf(active?.querySelector(SEL.conversationTitle) ?? active);
      if (fromRow) return fromRow;
      const t = document.title.replace(/\s*[-–|]\s*(Google\s+)?Gemini\s*$/i, "").trim();
      if (t && !/^(Google )?Gemini$/i.test(t)) return t;
      const contentEls = messageEls().filter((el) => !el.matches(SEL.userQuery) || hasUserPromptContent(el));
      const first = contentEls.find((el) => el.matches(SEL.userQuery)) ?? contentEls[0];
      return first ? messageText(first, first.matches(SEL.userQuery) ? "user" : "model").replace(/\s+/g, " ").trim().slice(0, 60) || "Gemini" : "Gemini";
    }

    /** Pending "reply ended" decision: the stop button can vanish a moment before the URL changes. */
    let endTimer: ReturnType<typeof setTimeout> | undefined;
    ctx.cleanup(() => clearTimeout(endTimer));
    const SETTLE_MS = DEFAULT_SETTLE_MS;

    const getSettleDelayMs = (): number => {
      const responses = qa(SEL.modelResponse);
      const lastResp = responses[responses.length - 1] ?? null;
      const lastText = lastResp ? messageText(lastResp, "model") : "";
      const explicitlyStopped =
        INTERRUPT.test(lastText.slice(-200)) ||
        (!!lastResp && INTERRUPT.test(lastResp.querySelector(".info-content")?.textContent ?? ""));
      return computeSettleDelayMs({
        sawSubagentsInTurn,
        subagentLaunchResp,
        lastResp,
        responseActionsSel: SEL.responseActions,
        errorSel: SEL.error,
        turnSel: SEL.conversationTurn,
        explicitlyStopped,
        settleMs: SETTLE_MS,
        subagentSettleMs: SUBAGENT_SETTLE_MS,
      });
    };

    let activeTurnSignature = "";
    let lastTurnProgressAt = 0;
    let lastActiveStreamEndAt = 0;
    let preHiddenLastProgressAt = 0;
    let lastVisibleWakeAt = 0;
    let stallProbeCount = 0;
    let lastStallProbeAt = 0;
    let stallProbeInFlight = false;
    let stallProbeTimeoutId: ReturnType<typeof setTimeout> | undefined;
    let healedFromStallAt = 0;
    let preHealLastProgressAt = 0;

    const resetActiveTurnStallState = (nowTs = Date.now()) => {
      activeTurnSignature = "";
      lastTurnProgressAt = nowTs;
      lastActiveStreamEndAt = 0;
      preHiddenLastProgressAt = 0;
      stallProbeCount = 0;
      lastStallProbeAt = 0;
      stallProbeInFlight = false;
      healedFromStallAt = 0;
      preHealLastProgressAt = 0;
      if (stallProbeTimeoutId !== undefined) {
        clearTimeout(stallProbeTimeoutId);
        stallProbeTimeoutId = undefined;
      }
    };

    const computeActiveTurnSignature = (): string => {
      const models = qa(SEL.modelResponse);
      const lastResp = models[models.length - 1];
      if (!lastResp) return "";
      const bodyTxt = messageText(lastResp, "model");
      const statusAttr = lastResp.getAttribute?.("data-turn-status") ?? "";
      let thinkSig = "";
      try {
        const thoughts = lastResp.querySelectorAll(
          "spark-thinking-steps, [data-testid='spark-thinking-steps'], [data-test-id='spark-thinking-steps'], [data-testid='chat-turn-thinking'], [data-test-id='chat-turn-thinking'], model-thoughts",
        );
        for (let i = 0; i < thoughts.length; i++) {
          const raw = (thoughts[i].textContent ?? "").replace(/\b\d+(?:m\s*\d+s|\.\ds|s)\b/g, "").trim();
          thinkSig += `|${raw.length}:${raw.slice(-64)}`;
        }
      } catch {
        /* ignore selector fallback */
      }
      return `${models.length}:${statusAttr}:${bodyTxt.length}:${bodyTxt.slice(-64)}${thinkSig}`;
    };

    const sampleActiveTurnProgress = (nowTs = Date.now()): boolean => {
      if (!generating) return false;
      const sig = computeActiveTurnSignature();
      if (sig && sig !== activeTurnSignature) {
        activeTurnSignature = sig;
        lastTurnProgressAt = nowTs;
        stallProbeCount = 0;
        return true;
      }
      if (!lastTurnProgressAt) lastTurnProgressAt = generatingSince || nowTs;
      return false;
    };

    const maybeHealStalledThinkingTurn = (forceImmediateCheck = false) => {
      if (!generating || !route.conversationId) return;
      const nowTs = Date.now();
      sampleActiveTurnProgress(nowTs);
      const idleMs = Math.max(0, nowTs - (lastTurnProgressAt || generatingSince || nowTs));
      const backoffMs =
        stallProbeCount === 0 ? 5_500 : Math.min(60_000, Math.round(12_000 * Math.pow(1.6, stallProbeCount)));
      if (!forceImmediateCheck && (stallProbeInFlight || nowTs - lastStallProbeAt < backoffMs)) return;

      const savedProgressBeforeProbe = lastTurnProgressAt || generatingSince || nowTs;
      const streamEndedRecently =
        lastActiveStreamEndAt > 0 &&
        lastActiveStreamEndAt >= (generatingSince || 0) &&
        !hasInFlightFn?.(route.conversationId);

      const res = probeAndHealStalledIslandTurn(document, route.conversationId, SEL.modelResponse, {
        idleMs: forceImmediateCheck ? Math.max(idleMs, 6_500) : idleMs,
        streamEnded: streamEndedRecently,
        responseActionsSel: SEL.responseActions,
        errorSel: SEL.error,
        turnSel: SEL.conversationTurn,
        onComplete: (settled) => {
          stallProbeInFlight = false;
          if (stallProbeTimeoutId !== undefined) {
            clearTimeout(stallProbeTimeoutId);
            stallProbeTimeoutId = undefined;
          }
          if (ctx.signal.aborted) return;
          if (settled) {
            healedFromStallAt = Date.now();
            preHealLastProgressAt = savedProgressBeforeProbe;
            genStateDirty = true;
            checkGenerating();
            schedule();
          }
        },
      });

      if (res.healedStore || res.settled) {
        healedFromStallAt = nowTs;
        preHealLastProgressAt = savedProgressBeforeProbe;
        genStateDirty = true;
        checkGenerating();
        schedule();
      } else if (res.triggeredNetworkRefetch) {
        stallProbeInFlight = true;
        lastStallProbeAt = nowTs;
        stallProbeCount += 1;
        if (stallProbeTimeoutId !== undefined) clearTimeout(stallProbeTimeoutId);
        stallProbeTimeoutId = setTimeout(() => {
          stallProbeTimeoutId = undefined;
          stallProbeInFlight = false;
        }, 12_000);
      }
    };

    ctx.cleanup(() => {
      if (stallProbeTimeoutId !== undefined) clearTimeout(stallProbeTimeoutId);
    });
    const lastWorkflowStartedAtByConv = new Map<string, number>();
    const emittedReplyTurnRecords = new Map<
      string,
      {
        respEl: HTMLElement | null;
        respId: string | null;
        subIdx: number;
        textLen: number;
        turnStartedAt: number;
      }
    >();
    ctx.setInterval(() => {
      if (generating && route.conversationId) {
        maybeHealStalledThinkingTurn(false);
      }
      const curWKey = unsettledKeyOf(route.conversationId);
      const wf = subagentWorkflowByConv.get(curWKey);
      if (wf && !wf.holdReleasedEmitted) {
        const stillHolding = isAwaitingSubagentSynthesis();
        if (!stillHolding && !generating && endTimer === undefined) {
          wf.holdReleasedEmitted = true;
          wf.awaitingSynthesis = false;
          subagentWorkflowByConv.delete(curWKey);
          const wfStart = workflowStartedAtByConv.get(curWKey) ?? lastWorkflowStartedAtByConv.get(curWKey);
          workflowStartedAtByConv.delete(curWKey);
          if (wfStart) lastWorkflowStartedAtByConv.set(curWKey, wfStart);
          const nowWf = Date.now();
          const tailForWf = qa(SEL.modelResponse).pop() ?? null;
          ctx.emit("gemini:workflow-complete", {
            conversationId: route.conversationId,
            title: title(),
            hidden: document.hidden,
            responseId: tailForWf ? responseId(tailForWf) : null,
            responseEl: tailForWf,
            text: tailForWf ? messageText(tailForWf, "model") : "",
            startedAt: wfStart,
            workflowStartedAt: wfStart,
            duration: wfStart ? Math.max(0, nowWf - wfStart) : undefined,
            workflowDuration: wfStart ? Math.max(0, nowWf - wfStart) : undefined,
            workflowComplete: true,
          } satisfies ResponseEvent);
        }
      }
    }, 2_000);
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener(
        "visibilitychange",
        () => {
          const nowVis = Date.now();
          if (document.hidden) {
            if (generating) {
              sampleActiveTurnProgress(nowVis);
              preHiddenLastProgressAt = lastTurnProgressAt || generatingSince || nowVis;
            }
          } else {
            lastVisibleWakeAt = nowVis;
            if (generating && route.conversationId) {
              ctx.setTimeout(() => maybeHealStalledThinkingTurn(true), 400);
            }
          }
        },
        { signal: ctx.signal },
      );
    }

    let prevRawActive = false;
    let prevReplyStreaming = false;
    let replyEndTimer: ReturnType<typeof setTimeout> | undefined;
    let unfinalizedReplyRespEl: HTMLElement | null = null;
    let unfinalizedReplyMeta: {
      convId: string | null;
      subIdx: number;
      startedAt: number;
    } | null = null;
    ctx.cleanup(() => clearTimeout(replyEndTimer));

    const getModelSubIndex = (el: HTMLElement | null | undefined): number => {
      if (!el) return 0;
      return resolveLogicalModelGroup(el, {
        SEL,
        qa,
        hasUserPromptContent,
        messages,
      }).subIndex;
    };

    const readAuthoritativeModelElementStart = (
      el: HTMLElement | null | undefined,
      subIdx: number,
    ): number | undefined => {
      if (!el) return undefined;
      const readOne = (node: HTMLElement): number | undefined => {
        const s = readIslandElementTurnSnapshot(node);
        if (typeof s?.timestampMs === "number" && Number.isFinite(s.timestampMs) && s.timestampMs > 0) {
          return s.timestampMs;
        }
        if (
          typeof s?.requestTimestampMs === "number" &&
          Number.isFinite(s.requestTimestampMs) &&
          s.requestTimestampMs > 0
        ) {
          return s.requestTimestampMs;
        }
        const ds = Number(node.dataset?.ggppStartMs);
        if (Number.isFinite(ds) && ds > 100_000_000_000) return ds;
        return undefined;
      };
      const cand = readOne(el);
      if (cand === undefined) return undefined;
      const nowMs = Date.now();
      if (cand > nowMs + 5_000 || nowMs - cand > 6 * 60 * 60_000) return undefined;
      if (subIdx > 0) {
        const grp = resolveLogicalModelGroup(el, { SEL, qa, hasUserPromptContent, messages });
        for (let i = 0; i < subIdx && i < grp.groupModels.length; i++) {
          const sib = grp.groupModels[i];
          if (!sib || sib === el) continue;
          const sibTs = readOne(sib);
          if (sibTs !== undefined && (Math.abs(cand - sibTs) <= 1_000 || cand < sibTs - 1_000)) {
            return undefined;
          }
        }
      }
      return cand;
    };

    const recordOrReadReplyElementStart = (
      el: HTMLElement | null | undefined,
      candidateStart: number,
    ): { startAt: number; wasExisting: boolean } => {
      if (!el || el === preSendTailRespEl) {
        return { startAt: candidateStart, wasExisting: false };
      }
      const subIdx = getModelSubIndex(el);
      const authElemStart = readAuthoritativeModelElementStart(el, subIdx);
      const existing = replyElementStartedAt.get(el);
      if (typeof existing === "number" && existing > 0) {
        if (typeof authElemStart === "number" && existing - authElemStart > 2_000) {
          replyElementStartedAt.set(el, authElemStart);
          return { startAt: authElemStart, wasExisting: true };
        }
        return { startAt: existing, wasExisting: true };
      }
      const effectiveCand =
        typeof authElemStart === "number" && candidateStart - authElemStart > 2_000
          ? authElemStart
          : candidateStart;
      const startAt =
        subIdx === 0 && generatingSince > 0
          ? Math.min(effectiveCand, generatingSince)
          : effectiveCand;
      replyElementStartedAt.set(el, startAt);
      return { startAt, wasExisting: false };
    };

    const emitReplyTurnEndNow = (targetRespOverride?: HTMLElement | null) => {
      if (replyEndTimer !== undefined) {
        clearTimeout(replyEndTimer);
        replyEndTimer = undefined;
      }
      const nowTurnEnd = Date.now();
      const curWKey = unsettledKeyOf(route.conversationId);
      const targetResp = targetRespOverride ?? lastReplyTurnRespEl ?? qa(SEL.modelResponse).pop() ?? null;
      const inSubagentHold = Boolean(subagentWorkflowByConv.get(curWKey)?.awaitingSynthesis) || sawSubagentsInTurn;
      if (targetResp && isSubagentIntermediateWakeupResponse(targetResp, { inSubagentExchange: inSubagentHold })) {
        if (!targetResp || unfinalizedReplyRespEl === targetResp) {
          unfinalizedReplyRespEl = null;
          unfinalizedReplyMeta = null;
        }
        replyTurnStartedAt = 0;
        return;
      }
      const targetFt = targetResp ? readIslandTurnFiberActivity(targetResp) : null;
      const validFallbackGenStart =
        generatingSince > 0 &&
        !(
          typeof targetFt?.timestampMs === "number" &&
          targetFt.timestampMs > 0 &&
          targetFt.timestampMs - generatingSince > 15_000
        )
          ? generatingSince
          : 0;
      const elemStart =
        targetResp && targetResp !== preSendTailRespEl
          ? replyElementStartedAt.get(targetResp)
          : undefined;
      const targetSubIdx = getModelSubIndex(targetResp);
      const tStart =
        targetSubIdx > 0
          ? (elemStart && elemStart > 0
              ? elemStart
              : replyTurnStartedAt > 0
                ? replyTurnStartedAt
                : validFallbackGenStart || nowTurnEnd)
          : (validFallbackGenStart ||
              (elemStart && elemStart > 0 ? elemStart : 0) ||
              (replyTurnStartedAt > 0 ? replyTurnStartedAt : nowTurnEnd));
      const tDur = tStart > 0 ? Math.max(0, nowTurnEnd - tStart) : 0;
      const wfStart = workflowStartedAtByConv.get(curWKey) ?? (validFallbackGenStart || tStart);
      const wfDur = wfStart > 0 ? Math.max(0, nowTurnEnd - wfStart) : tDur;
      const st = isGeneratingState();
      const wfComplete = !st.active && !isAwaitingSubagentSynthesis();
      const targetRespId = targetResp ? responseId(targetResp) : null;
      const targetRespText = targetResp ? messageText(targetResp, "model") : "";
      if (targetResp && tStart > 0) {
        replyElementStartedAt.set(targetResp, tStart);
      }
      emittedReplyTurnRecords.set(curWKey, {
        respEl: targetResp,
        respId: targetRespId,
        subIdx: targetSubIdx,
        textLen: targetRespText.trim().length,
        turnStartedAt: tStart,
      });
      if (!targetResp || unfinalizedReplyRespEl === targetResp) {
        unfinalizedReplyRespEl = null;
        unfinalizedReplyMeta = null;
      }
      replyTurnStartedAt = 0;
      ctx.emit("gemini:reply-turn-end", {
        conversationId: route.conversationId,
        title: generatingTitle || title(),
        hidden: document.hidden,
        responseId: targetRespId,
        responseEl: targetResp,
        text: targetRespText,
        startedAt: tStart,
        duration: tDur,
        turnStartedAt: tStart,
        turnDuration: tDur,
        workflowStartedAt: wfStart,
        workflowDuration: wfDur,
        workflowComplete: wfComplete,
      } satisfies ResponseEvent);
    };

    function checkGenerating() {
      checkRoute();
      const { active: now, rawActive, replyStreaming, subagentsRunning } = isGeneratingState();
      if (pendingInlineEditCandidate && (now || replyStreaming)) {
        const cand = pendingInlineEditCandidate;
        pendingInlineEditCandidate = null;
        if (!cand.inputEl.isConnected && Date.now() - cand.touchedAt <= 15_000) {
          emitTurnRestartHook?.("edit", { userEl: cand.userEl });
        }
      }
      const curWKey = unsettledKeyOf(route.conversationId);
      const allModelElsForTurn = qa(SEL.modelResponse);
      const curTailForTurn = allModelElsForTurn[allModelElsForTurn.length - 1] ?? null;
      if (
        unfinalizedReplyMeta &&
        !sameConversationId(unfinalizedReplyMeta.convId, route.conversationId) &&
        unfinalizedReplyMeta.convId !== route.conversationId
      ) {
        unfinalizedReplyRespEl = null;
        unfinalizedReplyMeta = null;
      } else if (
        unfinalizedReplyRespEl &&
        !unfinalizedReplyRespEl.isConnected &&
        unfinalizedReplyMeta
      ) {
        // Re-bind across React 19 `punctualRefresh` `<section>` replacement so `turn_A` never drops `gemini:reply-turn-end`
        const candidatePrev =
          allModelElsForTurn.length >= 2 && curTailForTurn && getModelSubIndex(curTailForTurn) === unfinalizedReplyMeta.subIdx + 1
            ? allModelElsForTurn[allModelElsForTurn.length - 2]
            : allModelElsForTurn.find((m) => getModelSubIndex(m) === unfinalizedReplyMeta!.subIdx) ?? null;
        if (candidatePrev && candidatePrev !== curTailForTurn) {
          if (unfinalizedReplyMeta.startedAt > 0 && !replyElementStartedAt.has(candidatePrev)) {
            replyElementStartedAt.set(candidatePrev, unfinalizedReplyMeta.startedAt);
          }
          unfinalizedReplyRespEl = candidatePrev;
        }
      }

      if (replyStreaming) {
        const prevUnfinalized =
          unfinalizedReplyRespEl && unfinalizedReplyRespEl.isConnected
            ? unfinalizedReplyRespEl
            : lastReplyTurnRespEl && lastReplyTurnRespEl.isConnected
              ? lastReplyTurnRespEl
              : null;
        const switchedToNewModelResp =
          !!curTailForTurn &&
          !!prevUnfinalized &&
          curTailForTurn !== prevUnfinalized;
        if (replyEndTimer !== undefined && !switchedToNewModelResp) {
          clearTimeout(replyEndTimer);
          replyEndTimer = undefined;
        } else if (!prevReplyStreaming || switchedToNewModelResp || replyTurnStartedAt <= 0) {
          if (
            switchedToNewModelResp &&
            prevUnfinalized &&
            (prevReplyStreaming ||
              replyEndTimer !== undefined ||
              replyTurnStartedAt > 0 ||
              unfinalizedReplyRespEl === prevUnfinalized)
          ) {
            emitReplyTurnEndNow(prevUnfinalized);
          } else if (replyEndTimer !== undefined) {
            clearTimeout(replyEndTimer);
            replyEndTimer = undefined;
          }
          const nowTurnStart = Date.now();
          const { startAt: resolvedTurnStart, wasExisting } = recordOrReadReplyElementStart(
            curTailForTurn,
            nowTurnStart,
          );
          replyTurnStartedAt = resolvedTurnStart;
          lastReplyTurnRespEl = curTailForTurn;
          unfinalizedReplyRespEl = curTailForTurn;
          unfinalizedReplyMeta = curTailForTurn
            ? {
                convId: route.conversationId,
                subIdx: getModelSubIndex(curTailForTurn),
                startedAt: resolvedTurnStart,
              }
            : null;
          const wfStart = workflowStartedAtByConv.get(curWKey) ?? (generatingSince > 0 ? generatingSince : resolvedTurnStart);
          workflowStartedAtByConv.set(curWKey, wfStart);
          if (!wasExisting || switchedToNewModelResp) {
            ctx.emit("gemini:reply-turn-start", {
              conversationId: route.conversationId,
              title: generatingTitle || title(),
              hidden: document.hidden,
              responseId: curTailForTurn ? responseId(curTailForTurn) : null,
              responseEl: curTailForTurn,
              startedAt: replyTurnStartedAt,
              turnStartedAt: replyTurnStartedAt,
              workflowStartedAt: wfStart,
            } satisfies ResponseEvent);
          }
        } else if (curTailForTurn && (!lastReplyTurnRespEl || !lastReplyTurnRespEl.isConnected)) {
          const allContentUsersForInherit = qa(SEL.userQuery).filter(hasUserPromptContent);
          const lastUserForInherit = allContentUsersForInherit[allContentUsersForInherit.length - 1] ?? null;
          const tailIsBeforeLastUser = Boolean(
            lastUserForInherit &&
              typeof curTailForTurn.compareDocumentPosition === "function" &&
              (curTailForTurn.compareDocumentPosition(lastUserForInherit) & 4) !== 0,
          );
          if (!tailIsBeforeLastUser) {
            if (lastReplyTurnRespEl && lastReplyTurnRespEl !== curTailForTurn) {
              const inheritedStart =
                replyElementStartedAt.get(lastReplyTurnRespEl) ?? (replyTurnStartedAt || generatingSince);
              const prevModelEl =
                allModelElsForTurn.length >= 2 ? allModelElsForTurn[allModelElsForTurn.length - 2] : null;
              const prevModelSnap = prevModelEl ? readIslandElementTurnSnapshot(prevModelEl) : null;
              const prevModelTs = prevModelSnap?.responseTimestampMs ?? prevModelSnap?.timestampMs;
              const inheritedIsStale =
                typeof inheritedStart === "number" &&
                typeof prevModelTs === "number" &&
                inheritedStart <= prevModelTs + 1_000;
              if (typeof inheritedStart === "number" && inheritedStart > 0 && !inheritedIsStale) {
                replyElementStartedAt.set(curTailForTurn, inheritedStart);
              }
            }
            lastReplyTurnRespEl = curTailForTurn;
            unfinalizedReplyRespEl = curTailForTurn;
            unfinalizedReplyMeta = {
              convId: route.conversationId,
              subIdx: getModelSubIndex(curTailForTurn),
              startedAt: replyElementStartedAt.get(curTailForTurn) ?? (replyTurnStartedAt || generatingSince),
            };
          }
        }
      } else if (prevReplyStreaming && replyEndTimer === undefined) {
        const endedRespSnapshot = lastReplyTurnRespEl ?? curTailForTurn;
        const runReplyEndFinalize = () => {
          replyEndTimer = undefined;
          if (ctx.signal.aborted) return;
          const curSt = isGeneratingState();
          if (curSt.replyStreaming) return;
          const endedSnap = endedRespSnapshot ? readIslandElementTurnSnapshot(endedRespSnapshot) : null;
          if (
            endedSnap?.isActivelyStreaming ||
            ((curSt.rawActive || curSt.subagentsRunning) && endedSnap?.isTerminal !== true)
          ) {
            return;
          }
          emitReplyTurnEndNow(endedRespSnapshot);
        };
        if (
          document.hidden &&
          endedRespSnapshot &&
          readIslandElementTurnSnapshot(endedRespSnapshot)?.isTerminal === true
        ) {
          const microReplySentinel = -1 as unknown as ReturnType<typeof setTimeout>;
          replyEndTimer = microReplySentinel;
          queueMicrotask(() => {
            if (replyEndTimer !== microReplySentinel || ctx.signal.aborted) return;
            runReplyEndFinalize();
          });
        } else {
          replyEndTimer = setTimeout(runReplyEndFinalize, 260);
        }
      } else if (
        !replyStreaming &&
        replyEndTimer === undefined &&
        unfinalizedReplyRespEl &&
        unfinalizedReplyRespEl.isConnected &&
        readIslandElementTurnSnapshot(unfinalizedReplyRespEl)?.isTerminal === true
      ) {
        const wfNow = subagentWorkflowByConv.get(curWKey);
        const isAlreadyEmittedLaunchTurn =
          Boolean(wfNow?.awaitingSynthesis) &&
          (unfinalizedReplyRespEl === wfNow?.launchRespEl ||
            emittedReplyTurnRecords.get(curWKey)?.respEl === unfinalizedReplyRespEl);
        if (isAlreadyEmittedLaunchTurn) {
          unfinalizedReplyRespEl = null;
          unfinalizedReplyMeta = null;
        } else {
          emitReplyTurnEndNow(unfinalizedReplyRespEl);
        }
      }
      prevReplyStreaming = replyStreaming;

      if (prevRawActive && !rawActive) {
        ctx.emit("gemini:turn-idle", { conversationId: route.conversationId });
      }
      prevRawActive = rawActive;
      const curWf = subagentWorkflowByConv.get(curWKey);
      if (curWf && !curWf.holdReleasedEmitted && !curWf.awaitingSynthesis && !now && endTimer === undefined) {
        curWf.holdReleasedEmitted = true;
        subagentWorkflowByConv.delete(curWKey);
        const wfStart = workflowStartedAtByConv.get(curWKey) ?? lastWorkflowStartedAtByConv.get(curWKey);
        workflowStartedAtByConv.delete(curWKey);
        if (wfStart) lastWorkflowStartedAtByConv.set(curWKey, wfStart);
        const nowWf = Date.now();
        const tailForWf = qa(SEL.modelResponse).pop() ?? null;
        ctx.emit("gemini:workflow-complete", {
          conversationId: route.conversationId,
          title: title(),
          hidden: document.hidden,
          responseId: tailForWf ? responseId(tailForWf) : null,
          responseEl: tailForWf,
          text: tailForWf ? messageText(tailForWf, "model") : "",
          startedAt: wfStart,
          workflowStartedAt: wfStart,
          duration: wfStart ? Math.max(0, nowWf - wfStart) : undefined,
          workflowDuration: wfStart ? Math.max(0, nowWf - wfStart) : undefined,
          workflowComplete: true,
        } satisfies ResponseEvent);
      }
      if (now) recordSubagentState(subagentsRunning);
      if (now === generating) {
        if (now) {
          sampleActiveTurnProgress();
          if (route.conversationId !== generatingIn && generatingIn !== null) leave();
        } else if (
          route.conversationId &&
          startedAtByConv.has(route.conversationId) &&
          !(sentAt > 0 && Date.now() - sentAt <= 15_000) &&
          !(lastTurnRestartAt > 0 && Date.now() - lastTurnRestartAt <= 15_000)
        ) {
          const idleTail = qa(SEL.modelResponse).pop() ?? null;
          const idleUsers = qa(SEL.userQuery).filter(hasUserPromptContent);
          const idleLastUser = idleUsers[idleUsers.length - 1] ?? null;
          const idleTailBeforeUser = Boolean(
            idleTail &&
              idleLastUser &&
              typeof idleTail.compareDocumentPosition === "function" &&
              (idleTail.compareDocumentPosition(idleLastUser) & 4) !== 0,
          );
          if (
            idleTail &&
            !idleTailBeforeUser &&
            responseIsTrulyFinalized(idleTail, SEL.responseActions, SEL.error, SEL.conversationTurn)
          ) {
            startedAtByConv.delete(route.conversationId);
          }
        }
        return;
      }
      generating = now;
      if (now) {
        // Same reply resumed (e.g. the button flickered or subagents handed off): keep its start time.
        if (endTimer) {
          (endTimer as { _cancel?: () => void } | undefined)?._cancel?.();
          clearTimeout(endTimer);
          endTimer = undefined;
          const sentNewTurnDuringDebounce =
            sentAt > 0 &&
            generatingSince > 0 &&
            sentAt > generatingSince + 2_000 &&
            (lastSentConvId === "__new_chat__"
              ? route.conversationId === null
              : sameConversationId(lastSentConvId, route.conversationId));
          if (route.conversationId === generatingIn && !sentNewTurnDuringDebounce) return;
        }
        const existingWf = subagentWorkflowByConv.get(unsettledKeyOf(route.conversationId));
        sawSubagentsInTurn = subagentsRunning || Boolean(existingWf?.awaitingSynthesis);
        subagentLaunchResp = subagentsRunning
          ? (qa(SEL.modelResponse).pop() ?? null)
          : (existingWf?.launchRespEl?.isConnected ? existingWf.launchRespEl : null);
        const nowGuard = Date.now();
        const convSentAt =
          sentAt > 0 &&
          (lastSentConvId === "__new_chat__"
            ? route.conversationId === null
            : sameConversationId(lastSentConvId, route.conversationId))
            ? sentAt
            : 0;
        const rawTailRespForStart = qa(SEL.modelResponse).pop() ?? null;
        const contentUsersForStart = qa(SEL.userQuery).filter(hasUserPromptContent);
        const latestUserForStart = contentUsersForStart[contentUsersForStart.length - 1] ?? null;
        const rawTailIsBeforeLatestUser = Boolean(
          rawTailRespForStart &&
            latestUserForStart &&
            typeof rawTailRespForStart.compareDocumentPosition === "function" &&
            (rawTailRespForStart.compareDocumentPosition(latestUserForStart) & 4) !== 0,
        );
        const rawTailSnapForStart =
          rawTailRespForStart && !rawTailIsBeforeLatestUser
            ? readIslandElementTurnSnapshot(rawTailRespForStart)
            : null;
        const tailRespForStart =
          rawTailRespForStart &&
          !rawTailIsBeforeLatestUser &&
          !(rawTailSnapForStart?.isTerminal === true && !rawTailSnapForStart?.isActivelyStreaming)
            ? rawTailRespForStart
            : null;
        const tailSnapForStart = tailRespForStart ? rawTailSnapForStart : null;
        const tailSubIdxForStart = getModelSubIndex(tailRespForStart);
        const prevModelFloorForStart = (() => {
          const allModels = qa(SEL.modelResponse);
          const stopIdx = tailRespForStart ? allModels.indexOf(tailRespForStart) : allModels.length;
          const limit = stopIdx >= 0 ? stopIdx : allModels.length;
          for (let i = limit - 1; i >= 0; i--) {
            const m = allModels[i];
            if (!m || m === tailRespForStart) continue;
            const s = readIslandElementTurnSnapshot(m);
            const ts = s?.responseTimestampMs ?? s?.timestampMs ?? s?.requestTimestampMs;
            if (typeof ts === "number" && ts > 0) return ts;
            const ds = Number(m.dataset?.ggppStartMs);
            if (Number.isFinite(ds) && ds > 100_000_000_000) return ds;
          }
          return undefined;
        })();
        const isStaleAgainstSendOrTurn = (ts: number): boolean => {
          if (nowGuard - ts > 6 * 60 * 60_000 || ts > nowGuard + 5_000) return true;
          if (prevModelFloorForStart !== undefined && ts <= prevModelFloorForStart + 1_000) return true;
          if (convSentAt > 0 && (nowGuard - convSentAt <= 6_000 || ts < convSentAt - 2_000)) return true;
          if (typeof tailSnapForStart?.timestampMs === "number" && tailSnapForStart.timestampMs - ts > 10_000) {
            return true;
          }
          return false;
        };
        let preservedStart: number | undefined;
        const rawConvStart = route.conversationId ? startedAtByConv.get(route.conversationId) : undefined;
        if (rawConvStart !== undefined) {
          if (!isStaleAgainstSendOrTurn(rawConvStart)) {
            preservedStart = rawConvStart;
          } else if (route.conversationId) {
            startedAtByConv.delete(route.conversationId);
          }
        }
        const uKey = unsettledKeyOf(route.conversationId);
        if (preservedStart === undefined) {
          const unsettled = lastUnsettledFinishByConv.get(uKey);
          if (unsettled) {
            const nowCheck = Date.now();
            const curUsers = qa(SEL.userQuery).filter(hasUserPromptContent);
            const curLastUser = curUsers[curUsers.length - 1] ?? null;
            const curModels = qa(SEL.modelResponse);
            const curLastResp = curModels[curModels.length - 1] ?? null;
            const sameLogicalUserTurn =
              curUsers.length <= unsettled.userCount &&
              (curLastUser === unsettled.lastUserEl ||
                (!unsettled.lastUserEl?.isConnected &&
                  curModels.length <= unsettled.modelCount &&
                  (curLastResp === unsettled.lastRespEl || !unsettled.lastRespEl?.isConnected)));
            const curLastUnfinalized = Boolean(
              curLastResp &&
                !responseHasFinalChrome(curLastResp, SEL.responseActions, SEL.error, SEL.conversationTurn),
            );
            const maxUnsettledGapMs = curLastUnfinalized ? 6 * 60 * 60_000 : 600_000;
            if (
              convSentAt < unsettled.finishedAt &&
              (convSentAt <= 0 || nowCheck - convSentAt > 4000) &&
              nowCheck - unsettled.finishedAt <= maxUnsettledGapMs &&
              nowCheck - unsettled.startedAt <= 6 * 60 * 60_000 &&
              !isStaleAgainstSendOrTurn(unsettled.startedAt) &&
              sameLogicalUserTurn
            ) {
              preservedStart = unsettled.startedAt;
            } else {
              lastUnsettledFinishByConv.delete(uKey);
            }
          }
        }
        const readDirectStartForModel = (
          el: HTMLElement | null | undefined,
          snap?: ReturnType<typeof readIslandElementTurnSnapshot> | null,
        ): number | undefined => {
          if (!el) return undefined;
          const s = snap !== undefined ? snap : readIslandElementTurnSnapshot(el);
          if (typeof s?.timestampMs === "number" && Number.isFinite(s.timestampMs) && s.timestampMs > 0) {
            return s.timestampMs;
          }
          if (
            typeof s?.requestTimestampMs === "number" &&
            Number.isFinite(s.requestTimestampMs) &&
            s.requestTimestampMs > 0
          ) {
            return s.requestTimestampMs;
          }
          const ds = Number(el.dataset?.ggppStartMs);
          if (Number.isFinite(ds) && ds > 100_000_000_000) return ds;
          return undefined;
        };
        const tailAuthStart = (() => {
          const cand = readDirectStartForModel(tailRespForStart, tailSnapForStart);
          if (cand === undefined) return undefined;
          if (tailSubIdxForStart > 0 && tailRespForStart) {
            const grp = resolveLogicalModelGroup(tailRespForStart, {
              SEL,
              qa,
              hasUserPromptContent,
              messages,
            });
            for (let i = 0; i < tailSubIdxForStart && i < grp.groupModels.length; i++) {
              const sib = grp.groupModels[i];
              if (!sib || sib === tailRespForStart) continue;
              const sibTs = readDirectStartForModel(sib);
              if (sibTs !== undefined && (Math.abs(cand - sibTs) <= 1_000 || cand < sibTs - 1_000)) {
                return undefined;
              }
            }
          }
          return cand;
        })();
        const tailLooksUnfinished = tailSnapForStart
          ? Boolean(tailSnapForStart.isActivelyStreaming || tailSnapForStart.isTerminal === false)
          : Boolean(
              tailRespForStart &&
                !responseHasFinalChrome(tailRespForStart, SEL.responseActions, SEL.error, SEL.conversationTurn),
            );
        if (
          tailLooksUnfinished &&
          typeof tailAuthStart === "number" &&
          !isStaleAgainstSendOrTurn(tailAuthStart) &&
          (preservedStart === undefined || Math.abs(preservedStart - tailAuthStart) > 5_000)
        ) {
          preservedStart = tailAuthStart;
        }
        const resumed = preservedStart !== undefined;
        const nowStart = Date.now();
        generatingSince = preservedStart ?? nowStart;
        const curTailAtStart = qa(SEL.modelResponse).pop() ?? null;
        if (replyTurnStartedAt <= 0) {
          const { startAt: resolvedTurnStart } = recordOrReadReplyElementStart(
            curTailAtStart,
            resumed ? generatingSince : nowStart,
          );
          replyTurnStartedAt = resolvedTurnStart;
          lastReplyTurnRespEl = curTailAtStart;
        } else if (
          resumed &&
          typeof tailAuthStart === "number" &&
          !isStaleAgainstSendOrTurn(tailAuthStart) &&
          replyTurnStartedAt - tailAuthStart > 2_000
        ) {
          replyTurnStartedAt = tailAuthStart;
          if (curTailAtStart) replyElementStartedAt.set(curTailAtStart, tailAuthStart);
        }
        const wfStart = workflowStartedAtByConv.get(uKey) ?? generatingSince;
        workflowStartedAtByConv.set(uKey, wfStart);
        generatingIn = route.conversationId;
        resetActiveTurnStallState(Date.now());
        sampleActiveTurnProgress(Date.now());
        if (generatingIn) startedAtByConv.set(generatingIn, generatingSince);
        generatingTitle = title();
        ctx.emit("gemini:response-start", {
          conversationId: generatingIn,
          title: generatingTitle,
          hidden: document.hidden,
          startedAt: generatingSince,
          turnStartedAt: replyTurnStartedAt,
          workflowStartedAt: wfStart,
          resumed,
        } satisfies ResponseEvent);
        ctx.emit("gemini:generating", true);
        return;
      }
      if (route.conversationId !== generatingIn && generatingIn !== null) {
        leave();
        ctx.emit("gemini:generating", false);
        return;
      }
      // Leaving a chat often removes the stop button before the URL changes, and subagents have a
      // 1-2s handoff gap before the main agent begins its final synthesis reply. Wait before finishing.
      (endTimer as { _cancel?: () => void } | undefined)?._cancel?.();
      clearTimeout(endTimer);
      const delayMs = getSettleDelayMs();
      const armedConvId = generatingIn;
      const armedLast = messageEls().findLast((el) => !el.matches(SEL.userQuery)) ?? qa(SEL.modelResponse).pop();
      const armedRowSpinner =
        !!armedConvId && rowShowsGeneratingActivity(findConversationRow(armedConvId), armedConvId);
      const armedWfEntry = subagentWorkflowByConv.get(unsettledKeyOf(armedConvId));
      const armedWaitCapMs =
        sawSubagentsInTurn || Boolean(armedWfEntry?.awaitingSynthesis) || armedRowSpinner
          ? FULL_SUBAGENT_SYNTHESIS_WAIT_MS
          : COMPLETED_SUBAGENT_MAX_WAIT_MS;
      const armedCompletedAwaiting = hasCompletedSubagentsAwaitingReply(document, {
        modelSel: SEL.modelResponse,
        turnSel: SEL.conversationTurn,
        userSel: SEL.userQuery,
        hasPromptContent: hasUserPromptContent,
        actionsSel: SEL.responseActions,
        errorSel: SEL.error,
        subagentLaunchResp: armedWfEntry?.launchRespEl?.isConnected ? armedWfEntry.launchRespEl : subagentLaunchResp,
        launchModelCount: armedWfEntry?.launchModelCount ?? 0,
        absorbedModelCount: armedWfEntry?.absorbedModelCount ?? 0,
        awaitingSynthesis: Boolean(armedWfEntry?.awaitingSynthesis),
        recentTransition: sawSubagentsInTurn || (lastSubagentsRunningAt > 0 && Date.now() - lastSubagentsRunningAt <= 20_000),
        rowHasNativeSpinner: armedRowSpinner,
        completedSeenAt: subagentCompletedSeenAt || undefined,
        maxWaitMs: armedWaitCapMs,
      });
      const armedAlreadyFinalized =
        !!armedLast &&
        delayMs <= SETTLE_MS &&
        responseIsTrulyFinalized(armedLast, SEL.responseActions, SEL.error, SEL.conversationTurn) &&
        (!sawSubagentsInTurn || armedLast !== subagentLaunchResp) &&
        !armedCompletedAwaiting;
      const armedSnapshot = armedAlreadyFinalized
        ? (() => {
            const lastText = messageText(armedLast, "model");
            const interrupted =
              INTERRUPT.test(lastText.slice(-200)) ||
              INTERRUPT.test(armedLast.querySelector(".info-content")?.textContent ?? "");
            const error =
              !interrupted &&
              (armedLast.querySelector(SEL.error) !== null || (lastText.length < 400 && ERROR_TEXT.test(lastText.trim())));
            return {
              conversationId: armedConvId,
              title: title(),
              responseId: responseId(armedLast),
              text: lastText,
              error,
              interrupted,
              startedAt: generatingSince,
            };
          })()
        : null;
      const finalizeEnd = () => {
        endTimer = undefined;
        checkRoute();
        const recheck = isGeneratingState();
        if (generating || recheck.active) {
          generating = true;
          recordSubagentState(recheck.subagentsRunning);
          return;
        }
        if (route.conversationId !== generatingIn && generatingIn !== null) {
          if (armedSnapshot) {
            sawSubagentsInTurn = false;
            subagentLaunchResp = null;
      subagentCompletedSeenAt = 0;
      lastSubagentsRunningAt = 0;
            if (armedSnapshot.conversationId) {
              startedAtByConv.delete(armedSnapshot.conversationId);
              workflowStartedAtByConv.delete(unsettledKeyOf(armedSnapshot.conversationId));
            }
            const armedDur = Date.now() - armedSnapshot.startedAt;
            ctx.emit("gemini:response-end", {
              conversationId: armedSnapshot.conversationId,
              title: armedSnapshot.title,
              hidden: document.hidden,
              responseId: armedSnapshot.responseId,
              text: armedSnapshot.text,
              error: armedSnapshot.error,
              interrupted: armedSnapshot.interrupted,
              duration: armedDur,
              startedAt: armedSnapshot.startedAt,
              turnStartedAt: armedSnapshot.startedAt,
              turnDuration: armedDur,
              workflowStartedAt: armedSnapshot.startedAt,
              workflowDuration: armedDur,
              workflowComplete: true,
            } satisfies ResponseEvent);
          } else {
            leave();
          }
        } else {
          finish();
        }
        ctx.emit("gemini:generating", false);
      };
      // In background tabs, Chromium throttles setTimeout to 1s-60s. When the final reply already
      // mounted its response-actions/error/info bar (and isn't a subagent handoff), finalize via
      // an unthrottled microtask so completion notifications fire without background timer lag.
      if (document.hidden && armedAlreadyFinalized) {
        let cancelled = false;
        const microSentinel = { _cancel: () => { cancelled = true; } } as unknown as ReturnType<typeof setTimeout>;
        endTimer = microSentinel;
        queueMicrotask(() => {
          if (cancelled || endTimer !== microSentinel || ctx.signal.aborted) return;
          finalizeEnd();
        });
      } else {
        endTimer = setTimeout(finalizeEnd, delayMs);
      }
    }

    function finish() {
      const elapsed = Date.now() - generatingSince;
      const isRouteFlicker =
        lastRouteChangeAt > 0 &&
        generatingSince >= lastRouteChangeAt - 100 &&
        generatingSince - lastRouteChangeAt < 1200 &&
        elapsed < 1500 &&
        lastStreamStartAt < lastRouteChangeAt;
      const last = messageEls().findLast((el) => !el.matches(SEL.userQuery)) ?? qa(SEL.modelResponse).pop();
      const lastText = last ? messageText(last, "model") : "";
      // "You stopped this response" is a note below the reply, outside the reply text.
      const interrupted = INTERRUPT.test(lastText.slice(-200)) || (!!last && INTERRUPT.test(last.querySelector(".info-content")?.textContent ?? ""));
      const error = !interrupted && !!last && (last.querySelector(SEL.error) !== null || (lastText.length < 400 && ERROR_TEXT.test(lastText.trim())));
      const workflowComplete = error || interrupted ? true : !isAwaitingSubagentSynthesis();
      sawSubagentsInTurn = false;
      subagentLaunchResp = null;
      subagentCompletedSeenAt = 0;
      subagentCompletedResp = null;
      lastSubagentsRunningAt = 0;
      if (route.conversationId) startedAtByConv.delete(route.conversationId);
      if (isRouteFlicker || isSubagentWaitSentinelText(lastText)) return;
      const uKey = unsettledKeyOf(route.conversationId);
      const hadFinalChrome =
        !!last && responseIsTrulyFinalized(last, SEL.responseActions, SEL.error, SEL.conversationTurn);
      if (!hadFinalChrome && !error && !interrupted && generatingSince > 0) {
        const curUsers = qa(SEL.userQuery).filter(hasUserPromptContent);
        const curModels = qa(SEL.modelResponse);
        lastUnsettledFinishByConv.set(uKey, {
          startedAt: generatingSince,
          finishedAt: Date.now(),
          userCount: curUsers.length,
          modelCount: curModels.length,
          lastUserEl: curUsers[curUsers.length - 1] ?? null,
          lastRespEl: last ?? curModels[curModels.length - 1] ?? null,
        });
      } else {
        lastUnsettledFinishByConv.delete(uKey);
      }
      const rawEndAt = Date.now();
      let effectiveEndAt = rawEndAt;
      const lastSnapForClamp = last ? readIslandElementTurnSnapshot(last) : null;
      const skipBackwardStallClamp = Boolean(lastSnapForClamp?.isMultiStepActuationTurn);
      if (
        !skipBackwardStallClamp &&
        !error &&
        !interrupted &&
        generatingSince > 0 &&
        healedFromStallAt > 0 &&
        rawEndAt - healedFromStallAt <= 12_000 &&
        preHealLastProgressAt >= generatingSince &&
        rawEndAt - preHealLastProgressAt >= 6_000
      ) {
        effectiveEndAt = Math.max(generatingSince + 1_000, preHealLastProgressAt);
      } else if (
        !skipBackwardStallClamp &&
        !error &&
        !interrupted &&
        generatingSince > 0 &&
        lastVisibleWakeAt > 0 &&
        rawEndAt - lastVisibleWakeAt <= 8_000 &&
        preHiddenLastProgressAt >= generatingSince &&
        lastVisibleWakeAt - preHiddenLastProgressAt >= 45_000
      ) {
        effectiveEndAt = Math.max(generatingSince + 1_000, preHiddenLastProgressAt);
      } else if (
        !skipBackwardStallClamp &&
        !error &&
        !interrupted &&
        generatingSince > 0 &&
        lastActiveStreamEndAt >= generatingSince &&
        rawEndAt - lastActiveStreamEndAt >= 15_000 &&
        (lastTurnProgressAt <= 0 || lastTurnProgressAt <= lastActiveStreamEndAt + 3_000)
      ) {
        effectiveEndAt = Math.max(generatingSince + 1_000, Math.max(lastActiveStreamEndAt, lastTurnProgressAt));
      }
      const effectiveDuration = Math.max(0, effectiveEndAt - generatingSince);
      const clampedStall = effectiveEndAt < rawEndAt - 4_000;
      const wfStart =
        workflowStartedAtByConv.get(uKey) ?? lastWorkflowStartedAtByConv.get(uKey) ?? generatingSince;
      if (wfStart > 0) lastWorkflowStartedAtByConv.set(uKey, wfStart);
      const wfDuration = wfStart > 0 ? Math.max(0, effectiveEndAt - wfStart) : effectiveDuration;
      const elemStart =
        last && last !== preSendTailRespEl ? replyElementStartedAt.get(last) : undefined;
      const lastSubIdx = getModelSubIndex(last);
      const curFinishRespId = last ? responseId(last) : null;
      const prevTurnRec = emittedReplyTurnRecords.get(uKey);
      const matchesPrevReplyTurn = Boolean(
        prevTurnRec &&
          (last === prevTurnRec.respEl ||
            (!!prevTurnRec.respId && !!curFinishRespId && curFinishRespId === prevTurnRec.respId) ||
            (lastSubIdx === prevTurnRec.subIdx && Math.abs(lastText.trim().length - prevTurnRec.textLen) < 60)),
      );
      const tStart =
        matchesPrevReplyTurn && prevTurnRec && prevTurnRec.turnStartedAt > 0
          ? prevTurnRec.turnStartedAt
          : lastSubIdx > 0
            ? (elemStart && elemStart > 0
                ? elemStart
                : replyTurnStartedAt > 0
                  ? replyTurnStartedAt
                  : generatingSince)
            : (generatingSince > 0
                ? generatingSince
                : (elemStart && elemStart > 0 ? elemStart : replyTurnStartedAt));
      const tDuration = tStart > 0 ? Math.max(0, effectiveEndAt - tStart) : effectiveDuration;
      if (replyEndTimer !== undefined) {
        clearTimeout(replyEndTimer);
        replyEndTimer = undefined;
      }
      replyTurnStartedAt = 0;
      unfinalizedReplyRespEl = null;
      unfinalizedReplyMeta = null;
      if (workflowComplete) {
        workflowStartedAtByConv.delete(uKey);
        const wf = subagentWorkflowByConv.get(uKey);
        if (wf) {
          wf.awaitingSynthesis = false;
          wf.holdReleasedEmitted = true;
        }
        subagentWorkflowByConv.delete(uKey);
      }
      resetActiveTurnStallState(0);
      ctx.emit("gemini:response-end", {
        conversationId: route.conversationId,
        title: title(),
        hidden: document.hidden,
        responseId: curFinishRespId,
        responseEl: last ?? null,
        text: lastText,
        error,
        interrupted,
        duration: effectiveDuration,
        startedAt: generatingSince,
        turnStartedAt: tStart,
        turnDuration: tDuration,
        workflowStartedAt: wfStart,
        workflowDuration: wfDuration,
        workflowComplete,
        ...(matchesPrevReplyTurn ? { replyTurnAlreadyEnded: true } : {}),
        ...(clampedStall ? { clampedStall: true } : {}),
      } satisfies ResponseEvent);
    }

    /** The user navigated away from a chat whose reply is still streaming on the server. */
    function leave() {
      if (generatingIn === null) return;
      const left = generatingIn;
      const leftTitle = generatingTitle;
      const leftStart = generatingSince;
      const leftHadSubagents =
        sawSubagentsInTurn || Boolean(subagentWorkflowByConv.get(unsettledKeyOf(left))?.awaitingSynthesis);
      sawSubagentsInTurn = false;
      subagentLaunchResp = null;
      subagentCompletedSeenAt = 0;
      subagentCompletedResp = null;
      lastSubagentsRunningAt = 0;
      if (replyEndTimer !== undefined) {
        clearTimeout(replyEndTimer);
        replyEndTimer = undefined;
      }
      replyTurnStartedAt = 0;
      lastReplyTurnRespEl = null;
      unfinalizedReplyRespEl = null;
      unfinalizedReplyMeta = null;
      if (leftStart > 0) startedAtByConv.set(left, leftStart);
      ctx.emit("gemini:response-left", {
        conversationId: left,
        title: leftTitle,
        hidden: document.hidden,
        startedAt: leftStart || undefined,
      } satisfies ResponseEvent);
      const leftTailBeforeSwitch = qa(SEL.modelResponse).pop() ?? null;
      const leftTailSnap = leftTailBeforeSwitch ? readIslandElementTurnSnapshot(leftTailBeforeSwitch) : null;
      const leftTurnStillHandedOff = Boolean(
        leftTailSnap &&
          (!leftTailSnap.conversationId || sameConversationId(leftTailSnap.conversationId, left)) &&
          (leftTailSnap.isHandedOff || leftTailSnap.isActivelyStreaming),
      );
      generatingIn = route.conversationId;
      if (generating && generatingIn) {
        const destTail = qa(SEL.modelResponse).pop() ?? null;
        const destSnap = destTail ? readIslandElementTurnSnapshot(destTail) : null;
        const savedDest = startedAtByConv.get(generatingIn);
        const nowDest = Date.now();
        const validSavedDest =
          typeof savedDest === "number" &&
          savedDest > 0 &&
          nowDest - savedDest <= 6 * 60 * 60_000 &&
          !(typeof destSnap?.timestampMs === "number" && destSnap.timestampMs - savedDest > 10_000)
            ? savedDest
            : undefined;
        generatingSince =
          validSavedDest ??
          (destSnap?.isActivelyStreaming && typeof destSnap.timestampMs === "number"
            ? destSnap.timestampMs
            : nowDest);
        startedAtByConv.set(generatingIn, generatingSince);
      }
      generatingTitle = title();
      const leftSentAt =
        sentAt > 0 &&
        (lastSentConvId === "__new_chat__" ? left === null : sameConversationId(lastSentConvId, left))
          ? sentAt
          : 0;
      const _lr = findConversationRow(left), _ls = readRelayConversationState(_lr, left), initialSpinner = rowShowsGeneratingActivity(_lr, left) || _ls === "running" || leftTurnStillHandedOff;
      if (!initialSpinner && _ls !== null && _ls !== "running" && !hasInFlightFn?.(left) && (leftSentAt <= 0 || Date.now() - leftSentAt > 4000)) {
        startedAtByConv.delete(left);
        workflowStartedAtByConv.delete(unsettledKeyOf(left));
        return;
      }
      away.set(left, {
        title: leftTitle,
        leftAt: Date.now(),
        lastData: 0,
        endedAt: 0,
        sawNativeSpinner: initialSpinner,
        spinnerClearedAt: 0,
        hadSubagents: leftHadSubagents,
      });
    }

    let domDirty = true;
    let checkAwayFn: (() => void) | null = null;
    let hasInFlightFn: ((id: string) => boolean) | null = null;

    function tick() {
      scheduled = false;
      lastTick = Date.now();
      checkRoute();
      checkGenerating();
      checkAwayFn?.();
      if (domDirty) {
        domDirty = false;
        runWatchers();
      }
    }

    // At most one pass every ~180 ms: Gemini mutates the DOM thousands of times while loading.
    // Never schedule via requestAnimationFrame while document.hidden is true: rAF is suspended in
    // background tabs, which would latch `scheduled = true` and stall completion detection until return.
    let lastTick = 0;
    let lastHiddenMicroCheck = 0;
    let hiddenMicroQueued = false;
    let hiddenTrailingChannelQueued = false;
    const postHiddenImmediate = (fn: () => void) => {
      if (typeof MessageChannel === "function") {
        try {
          const ch = new MessageChannel();
          ch.port1.onmessage = () => {
            ch.port1.onmessage = null;
            fn();
          };
          ch.port2.postMessage(0);
          return;
        } catch {
          /* fallback to microtask */
        }
      }
      queueMicrotask(fn);
    };
    const schedule = (markDirty = true) => {
      if (markDirty) domDirty = true;
      // MutationObserver is NOT throttled in hidden tabs, whereas setTimeout is throttled to 1s-60s.
      // When a reply is active or tracked in `away`, run a lightweight unthrottled microtask/MessageChannel check
      // so mounting .response-actions, Relay store settle, or clearing a sidebar spinner is detected immediately.
      if (document.hidden && (generating || endTimer || away.size > 0)) {
        const now = Date.now();
        if (!hiddenMicroQueued && now - lastHiddenMicroCheck >= 120) {
          hiddenMicroQueued = true;
          queueMicrotask(() => {
            hiddenMicroQueued = false;
            if (ctx.signal.aborted) return;
            lastHiddenMicroCheck = Date.now();
            checkRoute();
            checkGenerating();
            checkAwayFn?.();
          });
        } else if (!hiddenTrailingChannelQueued) {
          hiddenTrailingChannelQueued = true;
          postHiddenImmediate(() => {
            hiddenTrailingChannelQueued = false;
            if (ctx.signal.aborted || !document.hidden) return;
            lastHiddenMicroCheck = Date.now();
            checkRoute();
            checkGenerating();
            checkAwayFn?.();
          });
        }
      }
      if (scheduled) return;
      scheduled = true;
      const wait = Math.max(0, 180 - (Date.now() - lastTick));
      if (document.hidden) {
        setTimeout(tick, Math.max(wait, 180));
      } else if (wait > 0) {
        setTimeout(() => nextFrame(tick), wait);
      } else {
        nextFrame(tick);
      }
    };

    const INLINE_MARKDOWN_TAGS = new Set([
      "span",
      "p",
      "strong",
      "em",
      "b",
      "i",
      "u",
      "s",
      "code",
      "li",
      "ul",
      "ol",
      "br",
      "hr",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "blockquote",
      "table",
      "thead",
      "tbody",
      "tr",
      "th",
      "td",
      "sup",
      "sub",
    ]);

    const isInsideSeenMarkdownStream = (node: Node | null): boolean => {
      let cur: Element | null = node?.nodeType === 1 ? (node as Element) : node?.parentElement ?? null;
      while (cur) {
        if (
          cur.classList?.contains("markdown") ||
          cur.classList?.contains("markdown-main-panel") ||
          cur.hasAttribute?.("data-model-response-turn-id")
        ) {
          return true;
        }
        cur = cur.parentElement;
      }
      return false;
    };

    const isPureInlineMarkdownNode = (node: Node): boolean => {
      if (node.nodeType === 3 || node.nodeType === 8) return true;
      if (node.nodeType !== 1) return false;
      const el = node as Element;
      const tag = (el.localName || el.tagName || "").toLowerCase();
      if (!INLINE_MARKDOWN_TAGS.has(tag)) return false;
      if (el.hasAttribute?.("data-test-id") || el.hasAttribute?.("data-testid") || el.hasAttribute?.("role")) {
        return false;
      }
      const children = el.children;
      if (!children || children.length === 0) return true;
      if (children.length > 8) return false;
      for (let i = 0; i < children.length; i++) {
        if (!isPureInlineMarkdownNode(children[i])) return false;
      }
      return true;
    };

    const nodeTouchesOverlay = (node: Node | null): boolean => {
      if (!node || node.nodeType !== 1) return false;
      const el = node as Element;
      return Boolean(
        el.id === "ggpp-layer" ||
          el.matches?.(OVERLAY_MUTATION_HINT_SEL) ||
          el.closest?.(OVERLAY_MUTATION_HINT_SEL) ||
          el.querySelector?.(
            ".ggpp-backdrop, .ggpp-rt-overlay, [role='dialog'], [role='alertdialog'], mat-dialog-container, dialog, [data-luminous-snackbar-content]",
          ),
      );
    };

    const onMutations = (records: MutationRecord[]) => {
      let hasStructuralChildList = false;
      let hasAnyChildList = false;
      let hasAttr = false;
      let invalidatedChecked = false;
      let overlayMaybeChanged = false;
      let lastTarget: Node | null = null;
      let lastTargetSkip = false;
      let lastTargetInMarkdown = false;

      for (let idx = 0; idx < records.length; idx++) {
        const r = records[idx];
        const target = r.target;
        if (!overlayMaybeChanged) {
          if (nodeTouchesOverlay(target)) {
            overlayMaybeChanged = true;
          } else if (r.type === "childList") {
            for (let i = 0; i < r.addedNodes.length && !overlayMaybeChanged; i++) {
              if (nodeTouchesOverlay(r.addedNodes[i])) overlayMaybeChanged = true;
            }
            for (let i = 0; i < r.removedNodes.length && !overlayMaybeChanged; i++) {
              if (nodeTouchesOverlay(r.removedNodes[i])) overlayMaybeChanged = true;
            }
          }
        }
        if (target !== lastTarget) {
          lastTarget = target;
          lastTargetSkip = isHiddenFileInput(target) || isEditorOrSilentMaskNode(target) || isGgppOwnNode(target);
          lastTargetInMarkdown = !lastTargetSkip && isInsideSeenMarkdownStream(target);
        }
        if (lastTargetSkip) continue;

        if (r.type === "childList") {
          const added = r.addedNodes;
          const removed = r.removedNodes;
          const total = added.length + removed.length;
          if (total === 0) continue;

          let hasNonOwn = false;
          let allInlineStream = lastTargetInMarkdown;
          for (let i = 0; i < added.length; i++) {
            const n = added[i];
            if (n.nodeType === 1 && ((n as Element).hasAttribute?.("data-ggpp-silent-mask") || (n as Element).hasAttribute?.("data-ggpp-own") || (n as Element).id === "ggpp-layer")) {
              continue;
            }
            hasNonOwn = true;
            if (allInlineStream && !isPureInlineMarkdownNode(n)) {
              allInlineStream = false;
            }
          }
          for (let i = 0; i < removed.length; i++) {
            const n = removed[i];
            if (n.nodeType === 1 && ((n as Element).hasAttribute?.("data-ggpp-silent-mask") || (n as Element).hasAttribute?.("data-ggpp-own") || (n as Element).id === "ggpp-layer")) {
              continue;
            }
            hasNonOwn = true;
            if (allInlineStream && !isPureInlineMarkdownNode(n)) {
              allInlineStream = false;
            }
          }
          if (!hasNonOwn) continue;
          hasAnyChildList = true;
          if (!allInlineStream) {
            hasStructuralChildList = true;
          }
        } else if (r.type === "attributes") {
          const attr = r.attributeName ?? "";
          if (attr.startsWith("data-ggpp-")) continue;
          hasAttr = true;
          if (target.nodeType === 1 && watchers.size > 0 && !lastTargetInMarkdown) {
            const targetEl = target as HTMLElement;
            for (const w of watchers) {
              if (w.checked.delete(targetEl)) invalidatedChecked = true;
            }
          }
        }
      }
      if (overlayMaybeChanged) {
        syncOverlayBodyState();
      }
      if (hasStructuralChildList) {
        syncZeroStateRoots();
      }
      if (!hasAnyChildList && !hasAttr) return;
      genStateDirty = true;
      schedule(hasStructuralChildList || invalidatedChecked);
    };

    syncOverlayBodyState();
    syncZeroStateRoots();
    const mo = new MutationObserver(onMutations);
    const observeRoot = document.documentElement ?? document;
    if (observeRoot) {
      mo.observe(observeRoot, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
          "class",
          "aria-label",
          "hidden",
          "open",
          "data-closed",
          "aria-hidden",
          "disabled",
          "aria-disabled",
          "aria-busy",
          "data-state",
          "data-test-id",
          "data-testid",
          "data-turn-status",
          "data-progressive-mode",
          "role",
        ],
      });
    }
    ctx.cleanup(() => {
      mo.disconnect();
      document.body?.classList.remove("ggpp-overlay-open", "ggpp-snackbar-open");
      document.querySelectorAll("[data-ggpp-zero-state]").forEach((el) => el.removeAttribute("data-ggpp-zero-state"));
    });
    const notifyHistoryRoute = () => {
      if (ctx.signal.aborted) return;
      queueMicrotask(() => {
        if (ctx.signal.aborted) return;
        checkRoute();
        schedule(true);
      });
    };
    window.addEventListener("popstate", () => {
      checkRoute();
      schedule(true);
    }, { signal: ctx.signal });
    const navApi = (window as unknown as { navigation?: EventTarget }).navigation;
    if (navApi && typeof navApi.addEventListener === "function") {
      navApi.addEventListener("currententrychange", notifyHistoryRoute, { signal: ctx.signal });
    }
    if (typeof history !== "undefined" && typeof history.pushState === "function") {
      const origPushState = history.pushState;
      const origReplaceState = history.replaceState;
      const wrappedPushState = function (this: History, ...args: Parameters<History["pushState"]>) {
        const ret = origPushState.apply(this, args);
        notifyHistoryRoute();
        return ret;
      };
      const wrappedReplaceState = function (this: History, ...args: Parameters<History["replaceState"]>) {
        const ret = origReplaceState.apply(this, args);
        notifyHistoryRoute();
        return ret;
      };
      history.pushState = wrappedPushState;
      history.replaceState = wrappedReplaceState;
      ctx.cleanup(() => {
        if (history.pushState === wrappedPushState) history.pushState = origPushState;
        if (history.replaceState === wrappedReplaceState) history.replaceState = origReplaceState;
      });
    }
    let lastNewChatEmitAt = 0;
    const emitNewChatIfHome = () => {
      const now = Date.now();
      if (lastNewChatEmitAt > 0 && now - lastNewChatEmitAt < 30) return;
      lastNewChatEmitAt = now;
      queueMicrotask(() => {
        if (ctx.signal.aborted) return;
        checkRoute();
        schedule(true);
        ctx.emit("gemini:new-chat", { route });
      });
    };
    document.addEventListener(
      "click",
      (e) => {
        const me = e as MouseEvent;
        if ((typeof me.button === "number" && me.button !== 0) || me.metaKey || me.ctrlKey || me.shiftKey || me.altKey) return;
        const t = e.target instanceof Element ? e.target : (e.target as Node | null)?.parentElement ?? null;
        if (!t) return;
        if (
          t.closest?.(
            "[data-test-id='new-chat-button'], [data-testid='new-chat-button'], .ggpp-sb-plus, a[href='/app'], a[href^='/app?'], a[href*='/u/'][href$='/app'], a[href*='/u/'][href*='/app?']",
          )
        ) {
          emitNewChatIfHome();
        }
      },
      { capture: true, signal: ctx.signal },
    );
    document.addEventListener(
      "keydown",
      (e) => {
        if (!e.isTrusted) return;
        if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && (e.key === "o" || e.key === "O" || e.code === "KeyO")) {
          emitNewChatIfHome();
        }
      },
      { capture: true, signal: ctx.signal },
    );
    document.addEventListener(
      "visibilitychange",
      () => {
        if (!document.hidden) {
          if (generating || endTimer) {
            checkRoute();
            checkGenerating();
          }
          checkAwayFn?.();
        }
      },
      { signal: ctx.signal },
    );
    // rAF is paused in background tabs; keep detecting completion there without idle full-DOM scans.
    ctx.setInterval(() => {
      checkRoute();
      if ((document.hidden && (generating || endTimer || away.size > 0)) || generating || endTimer) checkGenerating();
      if (domDirty && !document.hidden) {
        domDirty = false;
        runWatchers();
      }
    }, 700);
    ctx.cleanup(() => {
      for (const w of watchers) for (const d of w.seen.values()) d?.();
      watchers.clear();
    });

    function responseId(el: HTMLElement) {
      const snap = readIslandElementTurnSnapshot(el);
      const raw =
        el.getAttribute("data-response-id") ||
        q("[data-response-id]", el)?.getAttribute("data-response-id") ||
        snap?.responseId ||
        q("[data-model-response-turn-id]", el)?.getAttribute("data-model-response-turn-id") ||
        el.getAttribute("data-model-response-turn-id") ||
        q("[data-highlight-to-ask-turn-id]", el)?.getAttribute("data-highlight-to-ask-turn-id") ||
        el.getAttribute("data-highlight-to-ask-turn-id") ||
        el.getAttribute("data-turn-id") ||
        el.getAttribute("data-vega-request-id") ||
        el.getAttribute("data-vega-turn-key") ||
        snap?.requestId ||
        snap?.turnId ||
        snap?.clientTurnId ||
        q(SEL.messageContent, el)?.id ||
        q("[id*='r_']", el)?.id ||
        el.closest<HTMLElement>(".conversation-container[id]")?.id ||
        el.closest<HTMLElement>(
          "[data-testid='latest-turn-exchange'][id], [data-test-id='latest-turn-exchange'][id], article[aria-label='Conversation'] > div > div[id], article > div > div[id]",
        )?.id ||
        "";
      const cleaned = raw.replace(/^(?:message-content-id-|model-response-message-content[-_]?)/, "").trim();
      return cleaned || null;
    }

    function messageEls(): HTMLElement[] {
      // Named Chat/Task hosts only. Extra custom children of .conversation-container
      // (chat-day-timestamp, placeholders) are not messages — collecting them put a
      // live dashed tick on a non-last item and padded the outline.
      return qa(`${SEL.userQuery}, ${SEL.modelResponse}`);
    }

    function messages(opts?: { includeSynthetic?: boolean }): Message[] {
      const list = opts?.includeSynthetic
        ? messageEls()
        : messageEls().filter((el) => !el.matches(SEL.userQuery) || hasUserPromptContent(el));
      return list.map((el, index) => {
        const role: Role = el.matches(SEL.userQuery) ? "user" : "model";
        let cachedText: string | undefined;
        return {
          role,
          el,
          index,
          get text() {
            return (cachedText ??= messageText(el, role));
          },
        };
      });
    }

    function messageText(el: HTMLElement, role: Role = el.matches(SEL.userQuery) ? "user" : "model") {
      if (role === "user") {
        const lines = qa(SEL.userLine, el);
        if (lines.length) {
          const fromLines = lines.map((l) => extractCleanUserNodeText(l)).join("\n").trim();
          if (fromLines) return fromLines;
        }
        const box = q(SEL.userText, el);
        if (box) {
          const fromBox = extractCleanUserNodeText(box);
          if (fromBox) return fromBox;
        }
        if (typeof el.cloneNode === "function") {
          return extractCleanUserNodeText(
            el,
            "script, style, message-actions, .luminous-actions-container, .query-content-actions, button, svg, mat-icon, gem-icon, [class*='ggpp-']:not(.ggpp-ci-badge):not(.ggpp-ci-sr):not(.ggpp-ci-chip-enhanced):not(.ggpp-ci-chip-native), [id^='ggpp-']",
          );
        }
        return textOf(el);
      }
      const fromMd = readableText(q(SEL.modelText, el));
      return fromMd || readableText(el);
    }

    function setEditorText(text: string, append = false, opts?: { skipPaste?: boolean }) {
      return setEditorElementText(editor(), text, append, opts);
    }

    function theme(): "dark" | "light" {
      const root = document.documentElement;
      const scheme = root?.getAttribute("data-color-scheme")?.trim().toLowerCase();
      if (scheme === "dark" || scheme === "light") return scheme;
      if (root?.classList.contains("dark-theme")) return "dark";
      if (root?.classList.contains("light-theme")) return "light";
      const rootStyle = (
        root?.getAttribute("data-root-style") ??
        document.querySelector("[data-root-style]")?.getAttribute("data-root-style") ??
        ""
      )
        .trim()
        .toLowerCase();
      if (rootStyle === "dark" || rootStyle === "light") return rootStyle;
      const body = document.body;
      if (body?.classList.contains("dark-theme")) return "dark";
      if (body?.classList.contains("light-theme")) return "light";
      const bg = body ? getComputedStyle(body).backgroundColor : "";
      const m = bg.match(/\d+(\.\d+)?/g);
      if (m && m.length >= 3 && (m[3] === undefined || Number(m[3]) > 0)) {
        const [r, g, b] = m.map(Number);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128 ? "dark" : "light";
      }
      return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }

    // Network-level stream tracking (extension build): replies finishing in chats you are not viewing.
    const streams = new Map<string, { title: string }>();
    /** Which conversation each in-flight request belongs to, decided when it started. */
    const requests = new Map<string, string>();
    /**
     * Chats left while their reply was still being written. Gemini streams replies over a long-lived
     * connection, so a left chat's reply is done once that stream goes quiet: no data mentioning the
     * chat (or, if ids can't be seen, no data at all) for QUIET_MS.
     */
    const QUIET_MS = 2000;
    /** After the reply request ends, wait this long for Gemini to retry before calling the reply done. */
    const CONFIRM_MS = 1000;
    const SPINNER_SETTLE_MS = 750;
    let lastAnyStart = 0;
    const GIVE_UP_MS = 6 * 60 * 60_000;
    let lastAnyData = 0;
    const findAwayEntry = (id: string | null | undefined): AwayEntry | undefined => {
      if (!id) return undefined;
      return away.get(id) ?? away.get(id.replace(/^c_/i, "")) ?? away.get(`c_${id.replace(/^c_/i, "")}`);
    };
    ctx.on("net:chunk", (e: { ids: string[]; bytes: number }) => {
      if (!e.bytes) return;
      const now = Date.now();
      lastAnyData = now;
      for (const id of e.ids) {
        if (route.conversationId && sameConversationId(id, route.conversationId)) {
          lastTurnProgressAt = now;
          lastActiveStreamEndAt = 0;
        }
        const a = findAwayEntry(id);
        if (a) a.lastData = now;
      }
    });
    const hasInFlightFor = (id: string) =>
      [...requests.values()].some((rid) => sameConversationId(rid, id)) ||
      [...streams.keys()].some((sid) => sameConversationId(sid, id));
    function findConversationRow(id: string) {
      return (findSidebarRowForConversation(qa(SEL.conversationRow), id, SEL.conversationLink) as HTMLElement | null) ?? null;
    }
    const checkAway = () => {
      if (away.size === 0) return;
      checkRoute();
      const now = Date.now();
      for (const [id, a] of away) {
        if (sameConversationId(id, route.conversationId)) {
          away.delete(id);
          continue;
        }
        const inFlight = hasInFlightFor(id);
        const row = findConversationRow(id);
        const peerXtab = readCrossTabConvStatusSnapshot(id, now, { excludeOwnTab: true });
        const peerStillLive = Boolean(peerXtab && (peerXtab.state === "live" || peerXtab.awaitingSynthesis));
        const holdingLocalSynth = isAwaitingSubagentSynthesis(id);
        const decision = evaluateAwayCompletion({
          entry: a,
          now,
          inFlight: inFlight || peerStillLive || holdingLocalSynth,
          rowHasNativeSpinner: rowShowsGeneratingActivity(row, id) || peerStillLive,
          lastAnyData,
          lastAnyStart,
          confirmMs: CONFIRM_MS,
          quietMs: QUIET_MS,
          spinnerSettleMs: SPINNER_SETTLE_MS,
          giveUpMs: GIVE_UP_MS,
        });
        if (decision === "wait") continue;
        away.delete(id);
        // If another visible foreground window already read and settled this conversation after `leftAt`,
        // stay silent instead of firing a duplicate background completion event.
        if (
          decision === "emit" &&
          peerXtab &&
          peerXtab.authority === "foreground" &&
          peerXtab.state === "idle" &&
          !peerXtab.unread &&
          typeof peerXtab.readAt === "number" &&
          peerXtab.readAt >= a.leftAt
        ) {
          startedAtByConv.delete(id);
          workflowStartedAtByConv.delete(unsettledKeyOf(id));
          continue;
        }
        const wfKey = unsettledKeyOf(id);
        const startedAt = startedAtByConv.get(id);
        const wfStartedAt =
          workflowStartedAtByConv.get(wfKey) ?? lastWorkflowStartedAtByConv.get(wfKey) ?? startedAt;
        if (wfStartedAt) lastWorkflowStartedAtByConv.set(wfKey, wfStartedAt);
        const awayError = readRelayConversationState(row, id) === "failed";
        const awayWorkflowComplete = awayError ? true : !isAwaitingSubagentSynthesis(id);
        startedAtByConv.delete(id);
        if (awayWorkflowComplete) {
          workflowStartedAtByConv.delete(wfKey);
        }
        if (decision === "drop") {
          ctx.emit("gemini:response-lost", {
            conversationId: id,
            title: rowTitle(id) ?? a.title,
            hidden: document.hidden,
          } satisfies ResponseEvent);
          continue;
        }
        const verifiedAwayTiming = a.sawNativeSpinner || a.lastData > 0 || a.endedAt > 0;
        const effectiveAwayEnd =
          a.endedAt > 0
            ? a.endedAt
            : a.spinnerClearedAt > 0
              ? a.spinnerClearedAt
              : startedAt && a.lastData > startedAt && now - a.lastData >= 45_000 && document.hidden
                ? a.lastData
                : now;
        const awayDur = verifiedAwayTiming && startedAt ? Math.max(0, effectiveAwayEnd - startedAt) : undefined;
        const awayWfDur = verifiedAwayTiming && wfStartedAt ? Math.max(0, effectiveAwayEnd - wfStartedAt) : awayDur;
        ctx.emit("gemini:response-elsewhere", {
          conversationId: id,
          title: rowTitle(id) ?? a.title,
          hidden: document.hidden,
          error: awayError,
          startedAt,
          duration: awayDur,
          workflowStartedAt: wfStartedAt,
          workflowDuration: awayWfDur,
          workflowComplete: awayWorkflowComplete,
        } satisfies ResponseEvent);
      }
    };
    checkAwayFn = checkAway;
    hasInFlightFn = hasInFlightFor;
    trackLeftRunningFn = (leftId: string) => {
      if ([...away.keys()].some((k) => sameConversationId(k, leftId))) return;
      const lr = findConversationRow(leftId), rs = readRelayConversationState(lr, leftId), sp = rs === "running" || rowShowsGeneratingActivity(lr, leftId);
      const justSent = Date.now() - sentAt < 6000 && (lastSentConvId === "__new_chat__" || sameConversationId(lastSentConvId, leftId));
      if (!sp && !(justSent && rs === null)) return;
      const t = rowTitle(leftId) ?? "Chat";
      const st = startedAtByConv.get(leftId) || (Date.now() - sentAt < 8000 ? sentAt : Date.now());
      startedAtByConv.set(leftId, st);
      const hadSubagents = Boolean(subagentWorkflowByConv.get(unsettledKeyOf(leftId))?.awaitingSynthesis);
      ctx.emit("gemini:response-left", { conversationId: leftId, title: t, hidden: document.hidden, startedAt: st } satisfies ResponseEvent);
      away.set(leftId, { title: t, leftAt: Date.now(), lastData: 0, endedAt: 0, sawNativeSpinner: sp, spinnerClearedAt: 0, hadSubagents });
    };
    ctx.setInterval(checkAway, 500);
    const rowTitle = (id: string) =>
      findConversationRow(id)?.querySelector(SEL.conversationTitle)?.textContent?.trim();
    // Gemini also opens short processSession requests that are not replies (e.g. on page load). Only a
    // request that starts right after you send, or while a reply is on screen, is treated as a reply.
    const snapshotAndRecordSendBreadcrumb = (promptOverride?: string) => {
      try {
        const activeCid = parseRoute().conversationId;
        const relayTurns = activeCid ? readRelayConversationTurnsWindow(document, activeCid, SEL.modelResponse) : [];
        let prevTopRequestId = relayTurns.find((t) => Boolean(t.requestId))?.requestId ?? null;
        if (!prevTopRequestId) {
          const tailResp = qa(SEL.modelResponse).pop() ?? null;
          prevTopRequestId = tailResp ? (readIslandElementTurnSnapshot(tailResp)?.requestId ?? null) : null;
        }
        const prevUserCount = qa(SEL.userQuery).filter((u) => hasUserPromptContent(u)).length;
        const promptText = promptOverride ?? extractEditorText(editor());
        recordRecentSendBreadcrumb({
          convId: activeCid,
          promptText,
          prevTopRequestId,
          prevUserCount,
        });
      } catch {
        /* ignore breadcrumb errors */
      }
    };
    const onSend = () => {
      sentAt = Date.now();
      const activeCid = parseRoute().conversationId;
      lastSentConvId = activeCid ?? "__new_chat__";
      if (activeCid) {
        startedAtByConv.delete(activeCid);
      }
      lastUnsettledFinishByConv.delete(unsettledKeyOf(activeCid));
      subagentWorkflowByConv.delete(unsettledKeyOf(activeCid));
      workflowStartedAtByConv.delete(unsettledKeyOf(activeCid));
      lastWorkflowStartedAtByConv.delete(unsettledKeyOf(activeCid));
      emittedReplyTurnRecords.delete(unsettledKeyOf(activeCid));
      if (replyEndTimer !== undefined) {
        clearTimeout(replyEndTimer);
        replyEndTimer = undefined;
      }
      replyTurnStartedAt = 0;
      lastReplyTurnRespEl = null;
      unfinalizedReplyRespEl = null;
      unfinalizedReplyMeta = null;
      preSendTailRespEl = qa(SEL.modelResponse).pop() ?? null;
      replyElementStartedAt = new WeakMap<HTMLElement, number>();
      sawSubagentsInTurn = false;
      subagentLaunchResp = null;
      subagentCompletedSeenAt = 0;
      subagentCompletedResp = null;
      lastSubagentsRunningAt = 0;
      genStateDirty = true;
    };

    const emitTurnRestart = (
      reason: TurnRestartReason,
      opts: { userEl?: HTMLElement | null; modelEl?: HTMLElement | null; startedAt?: number } = {},
    ) => {
      const nowRestart = opts.startedAt ?? Date.now();
      if (nowRestart - lastTurnRestartAt < 250) return;
      lastTurnRestartAt = nowRestart;
      pendingInlineEditCandidate = null;
      onSend();
      sentAt = nowRestart;
      const activeCid = parseRoute().conversationId;
      let userEl = opts.userEl ?? null;
      let modelEl = opts.modelEl ?? null;
      if (reason === "edit" && userEl && !modelEl) {
        const msgsNow = messages();
        const uIdx = msgsNow.findIndex((m) => m.el === userEl || userEl!.contains(m.el) || m.el.contains(userEl!));
        if (uIdx >= 0) {
          userEl = msgsNow[uIdx].el;
          for (let i = uIdx + 1; i < msgsNow.length; i++) {
            if (msgsNow[i].role === "model") {
              modelEl = msgsNow[i].el;
              break;
            }
          }
        }
      } else if (reason === "redo" && modelEl && !userEl) {
        userEl = resolveLogicalModelGroup(modelEl, { SEL, qa }).ownerUserEl;
      }
      const payload: TurnRestartPayload = {
        conversationId: activeCid,
        reason,
        userEl,
        modelEl,
        startedAt: nowRestart,
      };
      ctx.emit("gemini:turn-restart", payload);
    };
    emitTurnRestartHook = emitTurnRestart;

    // Clear composer focus right after a prompt is submitted so the box returns to its default
    // unfocused state immediately instead of lingering in focused state for 2-6s (across Gemini's
    // +130-320ms post-submit prompt-input.focus() and in-place send-button -> stop-button morph).
    const POST_SEND_MENTION_POPUP_SEL =
      "#at-mentions-v2-panel, .at-mentions-v2-panel, .at-mentions-menu-redesign-panel, at-mentions-menu, at-mention-menu, mention-menu";
    const isMentionMenuOpenNow = (): boolean => {
      for (const el of qa(POST_SEND_MENTION_POPUP_SEL)) {
        if (el.hidden || el.getAttribute("aria-hidden") === "true") continue;
        if (el.closest?.("[hidden], [aria-hidden='true'], [data-closed], [data-ending-style]")) continue;
        if (isVisible(el)) return true;
      }
      return false;
    };

    let postSendBlurSeq = 0;
    let postSendUserReengaged = false;
    const postSendBlurTimers = new Set<ReturnType<typeof setTimeout>>();
    const postSendAwaitClearTimers = new Set<ReturnType<typeof setTimeout>>();
    const clearPostSendAwaitClearTimers = () => {
      for (const t of postSendAwaitClearTimers) clearTimeout(t);
      postSendAwaitClearTimers.clear();
    };
    const clearPostSendBlurTimers = () => {
      clearPostSendAwaitClearTimers();
      for (const t of postSendBlurTimers) clearTimeout(t);
      postSendBlurTimers.clear();
      delete document.documentElement?.dataset?.ggppPostSendBlur;
    };
    ctx.cleanup(clearPostSendBlurTimers);

    const isRewritingBeforeSend = () =>
      document.documentElement?.dataset?.ggppRewriting === "1" || isInternalEditorWriteActive();

    const isRouteMatchingTarget = (t?: string | null): boolean => {
      if (t === undefined) return true;
      const c = parseRoute().conversationId;
      return (!t || t === "new" || t === "__new_chat__") ? c === null : Boolean(c && sameConversationId(c, t));
    };
    const hasOpenModalDialog = (): boolean => {
      try {
        return Boolean(
          document.querySelector?.('[aria-modal="true"], dialog[open], #ggpp-layer [role="dialog"]'),
        );
      } catch {
        return false;
      }
    };
    const performComposerBlur = (allowWhileEditorNonEmpty = false, targetConvId?: string | null) => {
      if (isRewritingBeforeSend() || !isRouteMatchingTarget(targetConvId)) return;
      const ed = editor();
      if (!ed) return;
      if (!allowWhileEditorNonEmpty && hasComposerEditorContent(ed)) return;
      const comp = ed.closest<HTMLElement>(SEL.composer) ?? q(SEL.composer);
      const curActive = (document.activeElement as HTMLElement | null) ?? null;
      const alreadyInEditor = Boolean(curActive && (curActive === ed || ed.contains(curActive)));
      if (!alreadyInEditor && !postSendUserReengaged && !hasOpenModalDialog()) {
        const canRestoreToEditor =
          !curActive ||
          curActive === document.body ||
          curActive === document.documentElement ||
          Boolean(comp?.contains(curActive) && !curActive.closest("#ggpp-layer"));
        if (canRestoreToEditor) {
          try {
            ed.focus({ preventScroll: true });
          } catch {
            try {
              ed.focus();
            } catch {
              /* ignore */
            }
          }
        }
      }
      if (!allowWhileEditorNonEmpty && !hasComposerEditorContent(ed)) {
        syncEmptyComposerPostSend(ed, targetConvId);
      }
    };

    function blurComposer() {
      blurComposerForRoute();
    }

    function blurComposerForRoute(targetConvId?: string | null) {
      const locked = targetConvId !== undefined ? targetConvId : (parseRoute().conversationId ?? "__new_chat__");
      ensureSilentComposerStyle();
      clearPostSendBlurTimers();
      const seq = ++postSendBlurSeq;
      postSendUserReengaged = false;
      if (document.documentElement?.dataset) {
        document.documentElement.dataset.ggppPostSendBlur = "1";
      }
      if (!isRewritingBeforeSend()) performComposerBlur(false, locked);
      for (const delay of [40, 140, 280, 440, 560]) {
        const timer = setTimeout(() => {
          postSendBlurTimers.delete(timer);
          if (postSendBlurTimers.size === 0) {
            delete document.documentElement?.dataset?.ggppPostSendBlur;
          }
          if (ctx.signal.aborted || seq !== postSendBlurSeq || postSendUserReengaged || isRewritingBeforeSend() || !isRouteMatchingTarget(locked)) return;
          performComposerBlur(false, locked);
        }, delay);
        postSendBlurTimers.add(timer);
      }
    }

    // Never arm `ggppPostSendBlur` or remove selection/focus synchronously during capture-phase
    // `Enter` / `Send` click dispatch (before Gemini's target/bubble submit & Lexical clear microtasks
    // run). Wait until Gemini actually empties the composer before locking out post-send re-focus,
    // and wipe the exact sent plain text or residual chip if Gemini accepted the send yet left it stuck.
    const scheduleBlurWhenComposerClears = () => {
      clearPostSendAwaitClearTimers();
      const seq = ++postSendBlurSeq;
      postSendUserReengaged = false;
      let edAtSend = editor();
      const sentTextNorm = edAtSend ? normalizeEditorExtractedText(extractEditorText(edAtSend)) : "";
      const hadContentAtSend = !!edAtSend && hasComposerEditorContent(edAtSend);
      const compAtSend = edAtSend?.closest<HTMLElement>(SEL.composer) ?? q(SEL.composer);
      const hadAttachmentsAtSend = composerHasStagedAttachments(compAtSend);
      const hadQuoteAtSend = composerHasQuoteBanner(compAtSend);
      const sentQuotePayloads = hadQuoteAtSend ? readComposerNativeQuotePayloads(compAtSend) : [];
      let quotesClearedOnce = !hadQuoteAtSend;
      const sentConvId = parseRoute().conversationId;
      let sentWriteEpoch = edAtSend ? (editorWriteEpochs.get(edAtSend) ?? 0) : 0;
      const contentUsers = () => qa(SEL.userQuery).filter((u) => hasUserPromptContent(u));
      const prevUsers = contentUsers();
      const prevUserCount = prevUsers.length;
      const prevLastUser = prevUsers[prevUsers.length - 1] ?? null;
      const wasGeneratingBefore = isGenerating();
      let wipeAttempts = 0;
      const scheduleDelays =
        hadAttachmentsAtSend || hadQuoteAtSend
          ? [24, 60, 120, 220, 360, 540, 760, 1100, 1650, 2300, 3100]
          : [24, 60, 120, 220, 360, 540, 760, 1100];

      for (const delay of scheduleDelays) {
        const timer = setTimeout(() => {
          postSendAwaitClearTimers.delete(timer);
          const ds = document.documentElement?.dataset;
          if (
            ctx.signal.aborted ||
            seq !== postSendBlurSeq ||
            isRewritingBeforeSend() ||
            ((ds?.ggppAcSending === "1" || ds?.ggppCiSending === "1") && delay < 2200)
          ) {
            return;
          }
          const ed = editor();
          const compNow = ed?.closest<HTMLElement>(SEL.composer) ?? q(SEL.composer);
          if (hadQuoteAtSend && !composerHasQuoteBanner(compNow)) {
            quotesClearedOnce = true;
          }
          const stillHasAttachments = hadAttachmentsAtSend && composerHasStagedAttachments(compNow);
          const stillHasQuote = hadQuoteAtSend && !quotesClearedOnce && composerHasQuoteBanner(compNow);
          const curUsers = contentUsers();
          const hasNewTurn =
            curUsers.length > prevUserCount ||
            (curUsers.length > 0 && curUsers[curUsers.length - 1] !== prevLastUser);
          const accepted = hasNewTurn || (!wasGeneratingBefore && isGenerating());
          const curConvId = parseRoute().conversationId;
          const sentDraftKey = sentConvId ?? "__new_chat__";
          const onSameRoute = !sentConvId ? curConvId === null : Boolean(curConvId && sameConversationId(curConvId, sentConvId));
          const promotedFromNew = !sentConvId && curConvId !== null && accepted;

          // If the user clicked elsewhere on the page (setting postSendUserReengaged), stop blurring/text-wiping,
          // but still recover a verified residual attachment or quote banner from the just-accepted send without stealing focus.
          if (postSendUserReengaged) {
            const curEpoch = ed ? (editorWriteEpochs.get(ed) ?? 0) : 0;
            const untouchedSinceSend = !ed || (ed === edAtSend ? curEpoch === sentWriteEpoch : curEpoch === 0);
            if (
              stillHasAttachments &&
              accepted &&
              delay >= 1650 &&
              !composerHasPendingAttachmentUpload(compNow) &&
              (!ed || !hasComposerEditorContent(ed)) &&
              (onSameRoute || promotedFromNew) &&
              (!sentConvId || !curConvId || sameConversationId(curConvId, sentConvId)) &&
              untouchedSinceSend
            ) {
              clearComposerStagedAttachments(compNow, ed);
            }
            if (
              stillHasQuote &&
              accepted &&
              delay >= 540 &&
              (!ed || !hasComposerEditorContent(ed)) &&
              (onSameRoute || promotedFromNew) &&
              (!sentConvId || !curConvId || sameConversationId(curConvId, sentConvId)) &&
              (sentQuotePayloads.length === 0 || areComposerQuotesSubsetOf(compNow, sentQuotePayloads)) &&
              untouchedSinceSend
            ) {
              clearComposerNativeQuote(compNow);
              if (!composerHasQuoteBanner(compNow)) quotesClearedOnce = true;
              const activeKey = promotedFromNew && curConvId ? curConvId : sentDraftKey;
              for (const settleDelay of [80, 260]) {
                const st = setTimeout(() => {
                  if (ctx.signal.aborted || seq !== postSendBlurSeq || isRewritingBeforeSend()) return;
                  const curEd = editor();
                  if (curEd && !hasComposerEditorContent(curEd)) {
                    syncEmptyComposerPostSend(curEd, activeKey);
                  }
                }, settleDelay);
                ctx.cleanup(() => clearTimeout(st));
              }
            }
            return;
          }
          const schedulePostDebounceDraftSweep = (promotedId?: string | null) => {
            for (const extraDelay of [380, 900]) {
              const st = setTimeout(() => {
                if (ctx.signal.aborted || isRewritingBeforeSend()) return;
                const dsNow = document.documentElement?.dataset;
                if (dsNow?.ggppAcSending === "1" || dsNow?.ggppCiSending === "1") return;
                const nowId = parseRoute().conversationId;
                const curEd = editor();
                const curComp = curEd?.closest<HTMLElement>(SEL.composer) ?? q(SEL.composer);
                const stillOrigin = !sentConvId ? nowId === null : Boolean(nowId && sameConversationId(nowId, sentConvId));
                if (stillOrigin) {
                  if (seq !== postSendBlurSeq || postSendUserReengaged || (curEd && hasComposerEditorContent(curEd)) || composerHasStagedAttachments(curComp)) return;
                  syncEmptyComposerPostSend(curEd, sentDraftKey);
                } else {
                  purgePersistedGeminiChatDraft(curEd ?? edAtSend, sentDraftKey, { clearAttachments: true });
                }
                if (promotedId) {
                  const onProm = Boolean(nowId && sameConversationId(nowId, promotedId));
                  if (onProm) {
                    if (seq !== postSendBlurSeq || postSendUserReengaged || (curEd && hasComposerEditorContent(curEd)) || composerHasStagedAttachments(curComp)) return;
                    syncEmptyComposerPostSend(curEd, promotedId);
                  } else {
                    purgePersistedGeminiChatDraft(curEd ?? edAtSend, promotedId, { clearAttachments: true });
                  }
                }
              }, extraDelay);
              ctx.cleanup(() => clearTimeout(st));
            }
          };

          if (!onSameRoute && !promotedFromNew) {
            if (accepted || !edAtSend?.isConnected || !hasComposerEditorContent(edAtSend)) {
              clearPostSendAwaitClearTimers();
              purgePersistedGeminiChatDraft(ed ?? edAtSend, sentDraftKey, { clearAttachments: true });
              schedulePostDebounceDraftSweep(null);
            }
            return;
          }

          if (!ed || !hasComposerEditorContent(ed)) {
            if (stillHasAttachments) {
              if (delay < 1650 || composerHasPendingAttachmentUpload(compNow)) return;
              if (!accepted) return;
              if (!sentConvId || !curConvId || sameConversationId(curConvId, sentConvId)) {
                const cleared = clearComposerStagedAttachments(compNow, ed);
                if (!cleared && delay < 3100) return;
              }
            }
            if (stillHasQuote) {
              if (delay < 540 || !accepted) return;
              if (
                (!sentConvId || !curConvId || sameConversationId(curConvId, sentConvId)) &&
                (sentQuotePayloads.length === 0 || areComposerQuotesSubsetOf(compNow, sentQuotePayloads))
              ) {
                clearComposerNativeQuote(compNow);
                if (!composerHasQuoteBanner(compNow)) quotesClearedOnce = true;
              }
              // React Fiber `onDismissReplyQuote()` commits asynchronously; keep polling if the banner is still mounted.
              if (composerHasQuoteBanner(compNow) && delay < 2300) return;
            }
            const activeKey = promotedFromNew && curConvId ? curConvId : sentDraftKey;
            if (ed) syncEmptyComposerPostSend(ed, activeKey);
            clearPostSendAwaitClearTimers();
            blurComposerForRoute(promotedFromNew ? curConvId : sentDraftKey);
            const clearAtt = !composerHasStagedAttachments(compNow);
            purgePersistedGeminiChatDraft(ed ?? edAtSend, sentDraftKey, { clearAttachments: clearAtt });
            if (promotedFromNew && curConvId) purgePersistedGeminiChatDraft(ed ?? edAtSend, curConvId, { clearAttachments: clearAtt });
            schedulePostDebounceDraftSweep(promotedFromNew ? curConvId : null);
            return;
          }
          if (delay < 480 || !hadContentAtSend || wipeAttempts >= 3) return;
          // CRITICAL: Never wipe Lexical text at 540ms-1650ms while a staged attachment or quote is still awaiting
          // Neon Island's deferred `resetAfterSend()`, or `getSendSnapshotToken()` increments and aborts
          // Gemini's clear (leaving the sent image or quote stuck in the composer!).
          if (
            (stillHasAttachments || stillHasQuote) &&
            (delay < 2200 || (stillHasAttachments && composerHasPendingAttachmentUpload(compNow)))
          ) {
            return;
          }
          if (sentConvId && curConvId && !sameConversationId(curConvId, sentConvId)) return;
          const curEpoch = editorWriteEpochs.get(ed) ?? 0;
          if (ed === edAtSend ? curEpoch !== sentWriteEpoch : curEpoch > 0) return;
          if (!accepted) return;
          const curTextNorm = normalizeEditorExtractedText(extractEditorText(ed));
          const onlyChipsLeft = !curTextNorm && Boolean(ed.querySelector?.(EDITOR_MENTION_CHIP_SEL));
          if (onlyChipsLeft || (sentTextNorm && curTextNorm === sentTextNorm)) {
            if (stillHasAttachments && !hasNewTurn) return;
            wipeAttempts++;
            if (stillHasAttachments) {
              clearComposerStagedAttachments(compNow, ed);
            }
            if (stillHasQuote && (sentQuotePayloads.length === 0 || areComposerQuotesSubsetOf(compNow, sentQuotePayloads))) {
              clearComposerNativeQuote(compNow);
              if (!composerHasQuoteBanner(compNow)) quotesClearedOnce = true;
            }
            if (hasComposerEditorContent(ed)) {
              setEditorElementText(ed, "");
            }
            edAtSend = ed;
            sentWriteEpoch = editorWriteEpochs.get(ed) ?? 0;
          }
        }, delay);
        postSendAwaitClearTimers.add(timer);
      }
    };

    document.addEventListener(
      "pointerdown",
      (e) => {
        if (!e.isTrusted || (postSendBlurTimers.size === 0 && postSendAwaitClearTimers.size === 0)) return;
        const t = eventElement(e.target);
        const sendCand = t?.closest?.<HTMLElement>(SEL.sendButton);
        if (!t || (sendCand && isMainComposerSendButton(sendCand))) return;
        postSendUserReengaged = true;
        const comp = editor()?.closest<HTMLElement>(SEL.composer) ?? q(SEL.composer);
        if (comp?.contains(t)) {
          clearPostSendBlurTimers();
        }
      },
      { capture: true, signal: ctx.signal },
    );

    const isPreSendRewritePending = (edTarget: HTMLElement | null): boolean => {
      const cidNow = parseRoute().conversationId;
      const convKeyNow = normalizeConversationId(cidNow) ?? cidNow ?? "new";
      const curDraft = extractEditorText(edTarget ?? editor());
      const curTrim = curDraft.trim();
      const ciApiNow = ctx.tryUse?.<{ apply?: (raw: string, k?: string) => string }>("customInstructions");
      const ciExpanded = ciApiNow?.apply ? ciApiNow.apply(curTrim, convKeyNow) : curTrim;
      if (ciExpanded !== curTrim) return true;
      const acApiNow = ctx.tryUse?.<{
        getForConversation?: (k?: string) => string[];
        apply?: (raw: string, k?: string) => string;
      }>("autoConnectors");
      const acList = acApiNow?.getForConversation?.(convKeyNow) ?? [];
      if (acList.length > 0 && acApiNow?.apply) {
        const compCheck = (edTarget ?? editor())?.closest<HTMLElement>(SEL.composer) ?? q(SEL.composer);
        if (!curTrim && !composerHasStagedAttachments(compCheck)) return false;
        return acApiNow.apply(ciExpanded, convKeyNow) !== ciExpanded;
      }
      return false;
    };

    document.addEventListener(
      "keydown",
      (e) => {
        const edNow = editor();
        if (
          e.isTrusted &&
          e.key !== "Enter" &&
          e.key !== "Shift" &&
          e.key !== "Control" &&
          e.key !== "Meta" &&
          e.key !== "Alt" &&
          edNow?.contains(e.target as Node)
        ) {
          bumpEditorWriteEpoch(edNow);
          if (postSendBlurTimers.size > 0 || postSendAwaitClearTimers.size > 0) {
            postSendUserReengaged = true;
            clearPostSendBlurTimers();
          }
        }
        const inlineEditTarget = eventElement(e.target);
        const inlineEditUserEl = isInlineUserEditInput(inlineEditTarget, SEL.userQuery);
        if (inlineEditUserEl && inlineEditTarget) {
          if (e.key === "Escape") {
            pendingInlineEditCandidate = null;
          } else {
            const inlineInputEl =
              inlineEditTarget.closest<HTMLElement>(
                "textarea, [contenteditable='true'], [contenteditable=''], [contenteditable='plaintext-only']",
              ) ?? inlineEditTarget;
            pendingInlineEditCandidate = {
              userEl: inlineEditUserEl,
              inputEl: inlineInputEl,
              touchedAt: Date.now(),
            };
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && !e.isComposing) {
              ctx.setTimeout(() => {
                if (
                  pendingInlineEditCandidate?.userEl === inlineEditUserEl &&
                  (!inlineInputEl.isConnected || isGeneratingState().rawActive)
                ) {
                  emitTurnRestart("edit", { userEl: inlineEditUserEl });
                }
              }, 60);
            }
          }
          return;
        }
        const compForEnter = edNow?.closest<HTMLElement>(SEL.composer) ?? q(SEL.composer);
        const targetInComposerWithAttachment =
          !edNow?.contains(e.target as Node) &&
          Boolean(edNow && compForEnter && composerHasStagedAttachments(compForEnter)) &&
          (() => {
            const tEl = eventElement(e.target);
            if (
              tEl?.closest?.(
                "button, a, input, select, textarea, [contenteditable='true'], [role='menu'], [role='listbox'], [role='dialog'], [role='alertdialog'], #ggpp-layer",
              )
            ) {
              return false;
            }
            if (compForEnter.contains(e.target as Node) || tEl?.closest?.("[data-chat-composer-dock], input-container, input-area-v2")) return true;
            if (
              e.target === document.body ||
              e.target === document.documentElement ||
              e.target === document ||
              e.target === window
            ) {
              return !Array.from(
                document.querySelectorAll<HTMLElement>(
                  "[role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox'], .ggpp-modal, .ggpp-backdrop",
                ),
              ).some(
                (m) => isVisible(m) && m.getAttribute("data-closed") === null && m.getAttribute("aria-hidden") !== "true",
              );
            }
            return false;
          })();
        if (
          e.key === "Enter" &&
          !e.shiftKey &&
          !e.altKey &&
          !e.repeat &&
          !e.isComposing &&
          e.keyCode !== 229 &&
          !e.defaultPrevented &&
          (edNow?.contains(e.target as Node) || targetInComposerWithAttachment)
        ) {
          const ds = document.documentElement?.dataset;
          if (isRewritingBeforeSend() || ds?.ggppAcSending === "1" || ds?.ggppCiSending === "1") {
            return;
          }
          const compNow = edNow!.closest<HTMLElement>(SEL.composer) ?? q(SEL.composer);
          const isCmdOrCtrlEnter = Boolean(e.metaKey || e.ctrlKey);
          // Image/file-attached Enter & Cmd/Ctrl+Enter submission guard:
          // 1) When an attachment is staged with empty Lexical text (image-only prompt), Neon Island's
          //    Lexical `Enter` handler inserts `<p><br></p>` or ignores `Enter` instead of submitting.
          // 2) When an attachment is still mid-upload (`uploadsPending`) right after paste/drop, Neon Island
          //    drops `Enter` because `[data-test-id="send-button"]` is temporarily disabled.
          // 3) When `Cmd+Enter` / `Ctrl+Enter` is pressed with no rewrite/queue interceptor active, route it
          //    cleanly through the main Send/Steer button (or preserve the draft if Send is blocked/busy).
          const betterQueueShouldIntercept = Boolean(
            ctx
              .tryUse?.<{
                shouldInterceptSubmit?: (opts?: { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }) => boolean;
              }>("betterQueue")
              ?.shouldInterceptSubmit?.({ altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey }),
          );
          const preSendRewriteNeeded = isPreSendRewritePending(edNow);
          if (
            e.isTrusted &&
            isCmdOrCtrlEnter &&
            (generating || isAwaitingSubagentSynthesis()) &&
            !betterQueueShouldIntercept &&
            !isMentionMenuOpenNow()
          ) {
            const isMainSend = (b: HTMLElement) =>
              (isVisible(b) || Boolean(b.closest?.('[data-ggpp-silent-shell="1"]'))) &&
              isMainComposerSendButton(b) &&
              !b.hasAttribute("disabled") &&
              b.getAttribute("aria-disabled") !== "true";
            const steerBtn =
              (compNow ? qa(SEL.sendButton, compNow).find(isMainSend) : undefined) ??
              qa(SEL.sendButton).find(isMainSend);
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            // `document` capture `keydown` runs strictly after `window` capture `keydown` (`BetterQueue`,
            // `CustomInstructions`, `AutoConnectors`). Reaching here with `!e.defaultPrevented` means no
            // `window` capture rewrite plugin intercepted the key, so click `steerBtn` directly instead
            // of dropping `Cmd+Enter` / `Ctrl+Enter` into a no-op dead zone.
            if (steerBtn && (hasComposerEditorContent(edNow) || composerHasStagedAttachments(compNow))) {
              snapshotAndRecordSendBreadcrumb();
              ctx.emit("gemini:send");
              steerBtn.click();
              scheduleBlurWhenComposerClears();
            }
            return;
          }
          if (
            e.isTrusted &&
            !generating &&
            !isAwaitingSubagentSynthesis() &&
            !e.altKey &&
            !betterQueueShouldIntercept &&
            !isMentionMenuOpenNow() &&
            ((!preSendRewriteNeeded &&
              composerHasStagedAttachments(compNow) &&
              (!hasComposerEditorContent(edNow) || composerHasPendingAttachmentUpload(compNow))) ||
              (isCmdOrCtrlEnter && (hasComposerEditorContent(edNow) || composerHasStagedAttachments(compNow))))
          ) {
            e.preventDefault();
            e.stopPropagation();
            const sendSeqAtEnter = ++postSendBlurSeq;
            postSendUserReengaged = false;
            const clickSendNow = (): boolean => {
              if (
                generating ||
                isAwaitingSubagentSynthesis() ||
                Boolean(
                  ctx
                    .tryUse?.<{ shouldInterceptSubmit?: (opts?: { altKey?: boolean }) => boolean }>("betterQueue")
                    ?.shouldInterceptSubmit?.({ altKey: false }),
                )
              ) {
                return false;
              }
              const isMainSend = (b: HTMLElement) =>
                (isVisible(b) || Boolean(b.closest?.('[data-ggpp-silent-shell="1"]'))) && isMainComposerSendButton(b);
              const curComp = editor()?.closest<HTMLElement>(SEL.composer) ?? q(SEL.composer);
              const btn =
                (curComp ? qa(SEL.sendButton, curComp).find(isMainSend) : undefined) ??
                qa(SEL.sendButton).find(isMainSend);
              if (!btn) return false;
              snapshotAndRecordSendBreadcrumb();
              onSend();
              ctx.emit("gemini:send");
              btn.click();
              scheduleBlurWhenComposerClears();
              return true;
            };
            if (!composerHasPendingAttachmentUpload(compNow) && clickSendNow()) {
              return;
            }
            const deadline = Date.now() + 10_000;
            const pollDeferredImageEnter = () => {
              if (
                ctx.signal.aborted ||
                generating ||
                isAwaitingSubagentSynthesis() ||
                sendSeqAtEnter !== postSendBlurSeq ||
                postSendUserReengaged ||
                Date.now() > deadline
              ) {
                return;
              }
              const curEd = editor();
              const curComp = curEd?.closest<HTMLElement>(SEL.composer) ?? q(SEL.composer);
              if (!composerHasStagedAttachments(curComp)) return;
              if (!composerHasPendingAttachmentUpload(curComp) && clickSendNow()) return;
              const t = setTimeout(pollDeferredImageEnter, 60);
              postSendAwaitClearTimers.add(t);
            };
            const t = setTimeout(pollDeferredImageEnter, 60);
            postSendAwaitClearTimers.add(t);
            return;
          }
          if (
            !e.defaultPrevented &&
            !betterQueueShouldIntercept &&
            !preSendRewriteNeeded &&
            !isMentionMenuOpenNow() &&
            !isRewritingBeforeSend() &&
            (hasComposerEditorContent(edNow) || composerHasStagedAttachments(compNow) || composerHasQuoteBanner(compNow))
          ) {
            snapshotAndRecordSendBreadcrumb();
          }
          if (
            !generating &&
            !betterQueueShouldIntercept &&
            !preSendRewriteNeeded &&
            !isMentionMenuOpenNow() &&
            (hasComposerEditorContent(edNow) || composerHasStagedAttachments(compNow) || composerHasQuoteBanner(compNow))
          ) {
            onSend();
            if (!isRewritingBeforeSend()) {
              scheduleBlurWhenComposerClears();
            }
          }
        }
      },
      { capture: true, signal: ctx.signal },
    );
    document.addEventListener(
      "click",
      (e) => {
        const targetEl = eventElement(e.target);
        const clickedModel = targetEl?.closest?.<HTMLElement>(SEL.modelResponse);
        if (clickedModel) lastInteractedModelEl = clickedModel;
        if (isInlineUserEditCancelButton(targetEl, SEL.userQuery)) {
          pendingInlineEditCandidate = null;
          return;
        }
        if (!e.defaultPrevented) {
          const editSubmitUser = detectInlineEditSubmitClick(targetEl, SEL.userQuery);
          if (editSubmitUser) {
            emitTurnRestart("edit", { userEl: editSubmitUser });
            return;
          }
          const redoHit = detectModelRedoClick(targetEl, {
            modelResponseSel: SEL.modelResponse,
            lastInteractedModelEl,
            getAllModels: () => qa(SEL.modelResponse),
          });
          if (redoHit) {
            emitTurnRestart("redo", { modelEl: redoHit.modelEl });
            return;
          }
        }
        const btn = targetEl?.closest?.<HTMLElement>(SEL.sendButton);
        const betterQueueInterceptClick = Boolean(
          ctx
            .tryUse?.<{
              shouldInterceptSubmit?: (opts?: { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }) => boolean;
            }>("betterQueue")
            ?.shouldInterceptSubmit?.({ altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey }),
        );
        const preSendClickRewriteNeeded = btn ? isPreSendRewritePending(editor()) : false;
        const dsClick = document.documentElement?.dataset;
        const isAcOrCiDispatch = dsClick?.ggppAcSending === "1" || dsClick?.ggppCiSending === "1";
        if (
          btn &&
          !e.defaultPrevented &&
          !betterQueueInterceptClick &&
          !preSendClickRewriteNeeded &&
          !isRewritingBeforeSend() &&
          !isAcOrCiDispatch &&
          !(btn as HTMLButtonElement).disabled &&
          btn.getAttribute("aria-disabled") !== "true" &&
          isMainComposerSendButton(btn)
        ) {
          snapshotAndRecordSendBreadcrumb();
        }
        if (generating) return;
        const quickMatch =
          !btn && !e.defaultPrevented && !isRewritingBeforeSend() && !isAcOrCiDispatch
            ? resolveQuickReplyClick(targetEl)
            : null;
        if (quickMatch) {
          snapshotAndRecordSendBreadcrumb(quickMatch.query);
          onSend();
          ctx.emit("gemini:send");
          return;
        }
        if (
          btn &&
          !e.defaultPrevented &&
          !betterQueueInterceptClick &&
          !preSendClickRewriteNeeded &&
          !isAcOrCiDispatch &&
          !(btn as HTMLButtonElement).disabled &&
          btn.getAttribute("aria-disabled") !== "true" &&
          !/\bsteer\b|引导|引導/i.test(
            `${btn.getAttribute("aria-label") ?? ""} ${btn.getAttribute("data-test-id") ?? ""} ${btn.getAttribute("data-testid") ?? ""}`,
          ) &&
          isMainComposerSendButton(btn)
        ) {
          onSend();
          if (!isRewritingBeforeSend()) {
            scheduleBlurWhenComposerClears();
          }
        }
      },
      { capture: true, signal: ctx.signal },
    );
    ctx.on("net:stream-start", (e: { conversationId: string | null; requestId: string }) => {
      checkRoute();
      const now = Date.now();
      // A reply request you didn't just send (e.g. Gemini retrying a reply in a chat you left) cancels
      // pending "done" calls; one you sent in the chat on screen doesn't.
      if (now - sentAt > 1500) {
        lastAnyStart = now;
        if (!e.conversationId && !generating) {
          for (const a of away.values()) a.endedAt = 0;
        }
      }
      const matchedAwayEntry = findAwayEntry(e.conversationId);
      const isTrackedAway = !!matchedAwayEntry;
      if (!isTrackedAway && now - sentAt > 5000 && !generating) return;
      // Ignore internal hidden subagent `c_<hex>` streams that belong to neither the active chat nor a tracked `away` chat.
      if (
        !isTrackedAway &&
        e.conversationId &&
        route.conversationId &&
        !sameConversationId(e.conversationId, route.conversationId) &&
        !(now - sentAt <= 8000 && lastSentConvId && sameConversationId(e.conversationId, lastSentConvId))
      ) {
        return;
      }
      // A request is always sent from the chat on screen, so that is the best owner when the body can't be read.
      const rawId = e.conversationId ?? route.conversationId ?? "new";
      const canonicalActive =
        rawId !== "new" && route.conversationId && sameConversationId(rawId, route.conversationId)
          ? route.conversationId
          : rawId;
      const awayKey =
        canonicalActive !== "new"
          ? ([...away.keys()].find((k) => sameConversationId(k, canonicalActive)) ?? canonicalActive)
          : "new";
      const id = awayKey;
      if (e.requestId) requests.set(e.requestId, id);
      const awayEntry = findAwayEntry(id);
      if (awayEntry) {
        awayEntry.endedAt = 0;
        awayEntry.lastData = now;
      }
      streams.set(id, { title: rowTitle(id) ?? awayEntry?.title ?? title() });
      lastStreamStartAt = Date.now();
      if (id === "new" || sameConversationId(id, route.conversationId)) {
        lastActiveStreamEndAt = 0;
        lastTurnProgressAt = lastStreamStartAt;
      }
      ctx.emit("gemini:stream-start", { conversationId: id === "new" ? null : id, title: streams.get(id)!.title, hidden: document.hidden } satisfies ResponseEvent);
    });
    const reloadTurnHealer = createReloadMissingTurnHealer({
      getRoot: () => document,
      getCurrentConvId: () => parseRoute().conversationId,
      isBusyOrRewriting: () => generating || isRewritingBeforeSend(),
      readDomUserTexts: () =>
        qa(SEL.userQuery)
          .filter((u) => hasUserPromptContent(u))
          .map((u) => messageText(u)),
      modelResponseSel: SEL.modelResponse,
    });
    ctx.cleanup(() => reloadTurnHealer.cancel());

    const tryRestoreInterruptedRewriteDraft = (convId: string | null) => {
      const pendingDraft = consumeInterruptedRewriteDraft(convId ?? "new");
      if (!pendingDraft) return;
      let attempts = 0;
      const attemptRestore = () => {
        if (ctx.signal.aborted) return;
        if (!isRouteMatchingTarget(convId ?? "new")) return;
        const ed = editor();
        if (!ed) {
          if (++attempts <= 20) ctx.setTimeout(attemptRestore, 120);
          return;
        }
        if (!hasComposerEditorContent(ed)) {
          setEditorText(pendingDraft, false);
        }
      };
      attemptRestore();
    };

    reloadTurnHealer.scheduleForConversation(route.conversationId);
    tryRestoreInterruptedRewriteDraft(route.conversationId);

    ctx.on("gemini:route", ({ route: r, prev }: { route: Route; prev: Route }) => {
      if (prev.conversationId === null && r.conversationId && streams.has("new")) {
        streams.set(r.conversationId, streams.get("new")!);
        streams.delete("new");
      }
      if (prev.conversationId === null && r.conversationId) {
        for (const [rid, owner] of requests) if (owner === "new") requests.set(rid, r.conversationId);
        promoteRecentSendBreadcrumbs(r.conversationId);
      }
      reloadTurnHealer.scheduleForConversation(r.conversationId);
      tryRestoreInterruptedRewriteDraft(r.conversationId);
    });
    ctx.on("net:subagent-launch", (e: { conversationId: string | null; requestId: string }) => {
      checkRoute();
      const now = Date.now();
      const mappedOwner = e.requestId ? requests.get(e.requestId) : undefined;
      const targetId = mappedOwner ?? e.conversationId ?? route.conversationId;
      const isCurrentActive =
        targetId === "new"
          ? route.conversationId === null
          : Boolean(targetId === null ? route.conversationId === null : sameConversationId(targetId, route.conversationId));
      if (isCurrentActive) {
        const responses = qa(SEL.modelResponse);
        const tailResp = responses[responses.length - 1] ?? null;
        const wKey = unsettledKeyOf(route.conversationId);
        const existing = subagentWorkflowByConv.get(wKey);
        if (
          tailResp &&
          responseIsTrulyFinalized(tailResp, SEL.responseActions, SEL.error, SEL.conversationTurn) &&
          (responseHasTerminalFollowUpChips(tailResp, SEL.conversationTurn) ||
            Boolean(existing && existing.launchModelCount > 0 && responses.length > existing.launchModelCount && responseHasSubstantiveBody(tailResp)))
        ) {
          return;
        }
        sawSubagentsInTurn = true;
        lastSubagentsRunningAt = now;
        if (tailResp) subagentLaunchResp = tailResp;
        subagentWorkflowByConv.set(wKey, {
          sawRunning: true,
          launchRespEl: tailResp ?? (existing?.launchRespEl?.isConnected ? existing.launchRespEl : null),
          launchRespId: tailResp ? responseId(tailResp) : (existing?.launchRespId ?? null),
          launchModelCount: Math.max(existing?.launchModelCount ?? 0, responses.length),
          absorbedModelCount: Math.max(existing?.absorbedModelCount ?? 0, responses.length),
          lastRunningAt: now,
          completedSeenAt: 0,
          bodyLenAtComplete: tailResp ? messageText(tailResp, "model").trim().length : (existing?.bodyLenAtComplete ?? 0),
          awaitingSynthesis: true,
          holdReleasedEmitted: false,
        });
        if (endTimer) {
          (endTimer as { _cancel?: () => void } | undefined)?._cancel?.();
          clearTimeout(endTimer);
          endTimer = undefined;
        }
        genStateDirty = true;
        if (!generating) {
          checkGenerating();
        }
        return;
      }
      if (targetId && targetId !== "new") {
        const awayEntry = findAwayEntry(targetId);
        if (awayEntry) {
          awayEntry.hadSubagents = true;
          awayEntry.endedAt = 0;
          awayEntry.lastData = now;
        }
        const wKey = unsettledKeyOf(targetId);
        const existing = subagentWorkflowByConv.get(wKey);
        subagentWorkflowByConv.set(wKey, {
          sawRunning: true,
          launchRespEl: existing?.launchRespEl ?? null,
          launchRespId: existing?.launchRespId ?? null,
          launchModelCount: existing?.launchModelCount ?? 0,
          absorbedModelCount: existing?.absorbedModelCount ?? 0,
          lastRunningAt: now,
          completedSeenAt: 0,
          bodyLenAtComplete: existing?.bodyLenAtComplete ?? 0,
          awaitingSynthesis: true,
          holdReleasedEmitted: false,
        });
      }
    });
    ctx.on("net:stream-end", (e: { conversationId: string | null; requestId: string; error: boolean }) => {
      checkRoute();
      // Gemini opens a short and a long processSession per send; the reply text streams in the long one.
      const id = requests.get(e.requestId);
      requests.delete(e.requestId);
      if (!id) return;
      const hasOtherActiveRequests = [...requests.values()].some((rid) => sameConversationId(rid, id));
      let info = streams.get(id);
      if (!info) {
        for (const [sid, sInfo] of streams) {
          if (sameConversationId(sid, id)) {
            info = sInfo;
            break;
          }
        }
      }
      if (!hasOtherActiveRequests) {
        for (const sid of [...streams.keys()]) {
          if (sameConversationId(sid, id)) streams.delete(sid);
        }
      }
      if (sameConversationId(id, route.conversationId)) {
        if (!hasOtherActiveRequests) lastActiveStreamEndAt = Date.now();
        if (!hasOtherActiveRequests) checkGenerating();
        if (!hasOtherActiveRequests) schedule();
        if (!hasOtherActiveRequests) {
          if (document.hidden && generating) {
            postHiddenImmediate(() => {
              if (ctx.signal.aborted || !generating || !sameConversationId(id, route.conversationId)) return;
              const immediateRes = probeAndHealStalledIslandTurn(
                document,
                route.conversationId,
                SEL.modelResponse,
                {
                  idleMs: 0,
                  streamEnded: true,
                  responseActionsSel: SEL.responseActions,
                  errorSel: SEL.error,
                  turnSel: SEL.conversationTurn,
                },
              );
              if (immediateRes.healedStore || immediateRes.settled) {
                healedFromStallAt = Date.now();
                genStateDirty = true;
                checkGenerating();
                schedule();
              }
            });
            ctx.setTimeout(() => {
              if (!ctx.signal.aborted && generating && sameConversationId(id, route.conversationId)) {
                maybeHealStalledThinkingTurn(true);
              }
            }, 1_100);
          }
          ctx.setTimeout(() => {
            if (!ctx.signal.aborted && generating && sameConversationId(id, route.conversationId)) {
              maybeHealStalledThinkingTurn(true);
            }
          }, 6_200);
        }
        return;
      }
      // The reply text streams in the longest of these requests. When the last one for a chat you left
      // ends, start the confirmation wait; the interval above reports it once nothing restarts.
      const awayKey = [...away.keys()].find((k) => sameConversationId(k, id));
      const a = awayKey ? away.get(awayKey) : undefined;
      if (!a || hasOtherActiveRequests || hasInFlightFor(id)) return;
      if (rowShowsGeneratingActivity(findConversationRow(awayKey!), awayKey!)) {
        a.sawNativeSpinner = true;
        a.spinnerClearedAt = 0;
        a.lastData = Date.now();
        a.endedAt = 0;
        return;
      }
      if (e.error) {
        // Leaving a chat can abort its stream; Gemini then replays the reply when you come back. We
        // can't know when it really finishes, so say nothing rather than announce it too early —
        // while keeping `startedAtByConv` intact so returning to the chat preserves its true start time!
        away.delete(awayKey!);
        ctx.emit("gemini:response-lost", { conversationId: awayKey!, title: a.title, hidden: document.hidden } satisfies ResponseEvent);
        return;
      }
      a.endedAt = Date.now();
      if (info?.title) a.title = info.title;
      ctx.setTimeout(checkAway, CONFIRM_MS + 25);
    });

    /** Call fn for every current and future element matching selector; its return value runs on removal. */
    function watch(selector: string, fn: Watcher) {
      const w = { selector, fn, seen: new Map(), checked: new WeakSet<HTMLElement>() };
      watchers.add(w);
      schedule();
      return () => {
        watchers.delete(w);
        for (const d of w.seen.values()) d?.();
      };
    }

    // Incrementally register sidebar conversation ids as rows mount so checkRoute() stays O(1) when URL is unchanged.
    ctx.cleanup(
      watch(SEL.conversationRow, (row) => {
        const link = row.querySelector<HTMLAnchorElement>(SEL.conversationLink);
        const id =
          extractConversationIdFromHref(link?.getAttribute("href") ?? link?.href) ??
          normalizeConversationId(
            link?.getAttribute?.("data-conversation-id") ?? row.getAttribute?.("data-conversation-id"),
          );
        if (id) knownSidebarConvIds.add(id);
      }),
    );

    // Track true collapsed rail state by rendered width instead of `.rail`,
    // because Gemini keeps `.rail` on `side-navigation-content` even when expanded.
    const syncSidenavCollapsed = (nav: HTMLElement) => {
      const width = typeof nav.getBoundingClientRect === "function" ? nav.getBoundingClientRect().width : 0;
      const attrCollapsed =
        nav.getAttribute("data-collapsed") === "true" ||
        !!nav.querySelector?.(":scope > [data-collapsed='true'], [data-test-id='side-nav'][data-collapsed='true']");
      const collapsed = attrCollapsed || (width > 0 && width <= 120) ? "1" : "0";
      if (nav.getAttribute("data-ggpp-sidenav-collapsed") !== collapsed) {
        nav.setAttribute("data-ggpp-sidenav-collapsed", collapsed);
      }
    };
    ctx.cleanup(
      watch(SEL.sidenav, (nav) => {
        syncSidenavCollapsed(nav);
        const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => syncSidenavCollapsed(nav)) : null;
        ro?.observe(nav);
        return () => {
          ro?.disconnect();
          nav.removeAttribute("data-ggpp-sidenav-collapsed");
        };
      }),
    );

    // Visual snapshot freeze (`beginSilentComposer`) for zero-jitter pre-send rewrites & `@` probes.
    let silentStyleEl: HTMLStyleElement | null = null;
    const ensureSilentComposerStyle = () => {
      if (silentStyleEl?.isConnected) return;
      silentStyleEl = document.getElementById(SILENT_COMPOSER_STYLE_ID) as HTMLStyleElement | null;
      if (!silentStyleEl && document.head) {
        silentStyleEl = document.createElement("style");
        silentStyleEl.id = SILENT_COMPOSER_STYLE_ID;
        silentStyleEl.textContent = SILENT_COMPOSER_CSS;
        document.head.append(silentStyleEl);
      }
    };

    const findComposerShell = (ed: HTMLElement | null): { shell: HTMLElement; host: HTMLElement } | null => {
      if (!ed) return null;
      const dockForm = ed.closest<HTMLElement>("[data-chat-composer-dock] form");
      if (dockForm) {
        const shell =
          Array.from(dockForm.children).find(
            (c): c is HTMLElement =>
              c instanceof HTMLElement && !c.hasAttribute("data-ggpp-silent-mask") && c.contains(ed),
          ) ?? null;
        if (shell) {
          // Mount the snapshot mask outside React 19's `<form>` fiber children (while staying
          // inside `[data-chat-composer-dock]` so StyleX/dock selectors preserve 0px layout shift).
          const host = dockForm.parentElement instanceof HTMLElement ? dockForm.parentElement : dockForm;
          return { shell, host };
        }
      }
      const legacyShell = ed.closest<HTMLElement>("input-area-v2") ?? ed.closest<HTMLElement>(".input-area");
      if (legacyShell?.parentElement) {
        return { shell: legacyShell, host: legacyShell.parentElement };
      }
      return null;
    };

    const silentTokens = new Map<symbol, ReturnType<typeof setTimeout>>();
    let activeSilentMask: HTMLElement | null = null;
    let activeSilentShell: HTMLElement | null = null;
    let activeSilentHost: HTMLElement | null = null;

    const teardownSilentComposerDom = () => {
      const mask = activeSilentMask;
      const shell = activeSilentShell;
      const host = activeSilentHost;
      const wasSendSilent = document.documentElement?.dataset?.ggppSilentComposer === "send";
      activeSilentMask = null;
      activeSilentShell = null;
      activeSilentHost = null;

      if (shell?.isConnected) {
        shell.setAttribute("data-ggpp-silent-notrans", "1");
        shell.removeAttribute("data-ggpp-silent-shell");
        shell.style.removeProperty("--ggpp-silent-h");
      }
      document.documentElement?.style?.removeProperty("--ggpp-silent-h");
      delete document.documentElement?.dataset?.ggppSilentComposer;
      mask?.remove();
      for (const stray of Array.from(document.querySelectorAll?.("[data-ggpp-silent-mask]") ?? [])) {
        stray.remove();
      }
      for (const strayShell of Array.from(document.querySelectorAll?.("[data-ggpp-silent-shell]") ?? [])) {
        if (strayShell !== shell) strayShell.removeAttribute("data-ggpp-silent-shell");
      }
      if (host?.dataset?.ggppSilentRel === "1") {
        delete host.dataset.ggppSilentRel;
        host.style.removeProperty("position");
      }
      if (shell?.isConnected) {
        // Force synchronous style/layout flush while transitions remain suppressed, then re-assert
        // 1-line pill collapse once `--ggpp-silent-h` is unlocked so multi-line -> single-line snaps cleanly.
        void shell.offsetHeight;
        if (wasSendSilent && !isRewritingBeforeSend()) {
          const curEd = editor();
          if (isRouteMatchingTarget(lastSentConvId ?? undefined)) {
            if (curEd && !hasComposerEditorContent(curEd)) { syncEmptyComposerPostSend(curEd, lastSentConvId); void shell.offsetHeight; }
          } else if (lastSentConvId && Date.now() - sentAt < 10_000) {
            purgePersistedGeminiChatDraft(curEd, lastSentConvId, { clearAttachments: true });
          }
        }
        const clearNoTrans = () => shell.removeAttribute("data-ggpp-silent-notrans");
        if (!document.hidden) nextFrame(clearNoTrans);
        setTimeout(clearNoTrans, 50);
      }
    };

    const releaseAllSilentTokens = () => {
      for (const timer of silentTokens.values()) clearTimeout(timer);
      silentTokens.clear();
      teardownSilentComposerDom();
    };
    ctx.cleanup(() => {
      releaseAllSilentTokens();
      silentStyleEl?.remove();
      silentStyleEl = null;
    });

    function beginSilentComposer(mode: SilentComposerMode = "send"): () => void {
      ensureSilentComposerStyle();
      const wasIdle = silentTokens.size === 0;
      const tok = Symbol("ggpp-silent-composer");
      const release = () => {
        const timer = silentTokens.get(tok);
        if (timer === undefined) return;
        clearTimeout(timer);
        silentTokens.delete(tok);
        if (silentTokens.size === 0) {
          teardownSilentComposerDom();
        }
      };
      const watchdog = setTimeout(release, mode === "send" ? 8000 : 4500);
      silentTokens.set(tok, watchdog);

      if (wasIdle) {
        if (document.documentElement?.dataset) {
          document.documentElement.dataset.ggppSilentComposer = mode;
        }
        const pair = findComposerShell(editor());
        if (pair) {
          const { shell, host } = pair;
          const rect = typeof shell.getBoundingClientRect === "function" ? shell.getBoundingClientRect() : null;
          const hostRect = typeof host.getBoundingClientRect === "function" ? host.getBoundingClientRect() : null;
          if (rect && hostRect && rect.width > 0 && rect.height > 0) {
            const hostCS = typeof window.getComputedStyle === "function" ? window.getComputedStyle(host) : null;
            if (hostCS?.position === "static") {
              host.dataset.ggppSilentRel = "1";
              host.style.setProperty("position", "relative", "important");
            }
            const borderTop = hostCS ? parseFloat(hostCS.borderTopWidth) || 0 : 0;
            const borderLeft = hostCS ? parseFloat(hostCS.borderLeftWidth) || 0 : 0;
            const topPx = rect.top - hostRect.top - borderTop;
            const leftPx = rect.left - hostRect.left - borderLeft;
            const mask = sanitizeSilentComposerMask(shell.cloneNode(true) as HTMLElement);
            mask.style.cssText += `;position:absolute !important;top:${topPx}px !important;left:${leftPx}px !important;width:${rect.width}px !important;height:${rect.height}px !important;min-height:${rect.height}px !important;max-height:${rect.height}px !important;margin:0 !important;pointer-events:none !important;user-select:none !important;z-index:3 !important;transition:none !important;animation:none !important;box-sizing:border-box !important;`;
            document.documentElement?.style?.setProperty("--ggpp-silent-h", `${rect.height}px`);
            shell.setAttribute("data-ggpp-silent-shell", "1");
            host.append(mask);
            activeSilentMask = mask;
            activeSilentShell = shell;
            activeSilentHost = host;
          }
        }
      } else if (mode === "send" && document.documentElement?.dataset) {
        document.documentElement.dataset.ggppSilentComposer = "send";
      }

      return release;
    }

    function isComposerExpandedEmpty(): boolean {
      const ed = editor();
      if (!ed || hasComposerEditorContent(ed)) return false;
      const pair = findComposerShell(ed);
      if (!pair) return false;
      const { shell } = pair;
      if (composerHasQuoteBanner(shell) || composerHasStagedAttachments(shell)) {
        return false;
      }
      if ((ed.querySelectorAll?.("p")?.length ?? 0) > 1) {
        return true;
      }
      if (shell.querySelector(".text-input-field.height-expanded-past-single-line")) {
        return true;
      }
      let cur: HTMLElement | null = ed;
      while (cur && cur !== shell) {
        const inlineStyle = cur.getAttribute("style") ?? "";
        if (/--x-gridColumn\s*:\s*1\s*\/\s*-1/.test(inlineStyle)) return true;
        if (typeof window.getComputedStyle === "function") {
          try {
            const cs = window.getComputedStyle(cur);
            if (cs.gridColumnStart === "1" && cs.gridColumnEnd === "-1") return true;
          } catch {
            /* ignore */
          }
        }
        cur = cur.parentElement;
      }
      return false;
    }

    ctx.provide("gemini", {
      SEL,
      q,
      qa,
      watch,
      route: () => {
        if (location.href !== route.href) checkRoute();
        return route;
      },
      title,
      editor,
      editorText: () => extractEditorText(editor()),
      setEditorText,
      blurComposer,
      beginSilentComposer,
      isComposerExpandedEmpty,
      composer: () => editor()?.closest<HTMLElement>(SEL.composer) ?? q(SEL.composer),
      responseId,
      sendButton: () => {
        const isMainSend = (b: HTMLElement) =>
          (isVisible(b) ||
            (Boolean(document.documentElement?.dataset?.ggppSilentComposer) &&
              Boolean(b.closest?.('[data-ggpp-silent-shell="1"]')) &&
              !b.hidden)) &&
          isMainComposerSendButton(b);
        const comp = editor()?.closest<HTMLElement>(SEL.composer) ?? q(SEL.composer);
        return (comp ? qa(SEL.sendButton, comp).find(isMainSend) : undefined) ?? qa(SEL.sendButton).find(isMainSend) ?? null;
      },
      send() {
        const isMainSend = (b: HTMLElement) =>
          (isVisible(b) ||
            (Boolean(document.documentElement?.dataset?.ggppSilentComposer) &&
              Boolean(b.closest?.('[data-ggpp-silent-shell="1"]')) &&
              !b.hidden)) &&
          isMainComposerSendButton(b);
        const comp = editor()?.closest<HTMLElement>(SEL.composer) ?? q(SEL.composer);
        const btn = (comp ? qa(SEL.sendButton, comp).find(isMainSend) : undefined) ?? qa(SEL.sendButton).find(isMainSend);
        if (!btn) return false;
        snapshotAndRecordSendBreadcrumb();
        onSend();
        ctx.emit("gemini:send");
        btn.click();
        scheduleBlurWhenComposerClears();
        return true;
      },
      isGenerating: () => generating || endTimer !== undefined,
      isCurrentTurnGenerating: () => isGeneratingState().rawActive,
      isReplyStreaming: () => isGeneratingState().replyStreaming,
      isAwaitingSubagentSynthesis: (targetConvId?: string | null) => isAwaitingSubagentSynthesis(targetConvId),
      hasUserPromptContent,
      messages,
      messageText,
      scroller: () => {
        if (cachedScroller?.isConnected && cachedScroller.matches(SEL.scroller)) {
          return cachedScroller;
        }
        const all = qa(SEL.scroller);
        if (all.length === 1) {
          cachedScroller = all[0];
          return cachedScroller;
        }
        cachedScroller =
          all.find((el) => el.scrollHeight > el.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) ??
          all[0] ??
          null;
        return cachedScroller;
      },
      sidenav: () => q(SEL.sidenav),
      toggleSidenav: () => q(SEL.sidenavToggle)?.click(),
      theme,
      newChatUrl: () => {
        const prefix = location.pathname.match(/^\/u\/\d+/)?.[0] ?? "";
        return `${prefix}/app`;
      },
      navigate(url: string) {
        const target = new URL(url, location.href);
        const normPath = (p: string) => p.replace(/\/+$/, "");
        const targetPath = normPath(target.pathname);
        const curPath = normPath(location.pathname);
        const isAppRoot = /^(\/u\/\d+)?\/app$/.test(targetPath);
        if (isAppRoot) {
          const newChat = q("[data-test-id='new-chat-button'] a, [data-test-id='new-chat-button'] button, [data-test-id='new-chat-button'], [data-testid='new-chat-button']");
          if (newChat) {
            newChat.click();
            emitNewChatIfHome();
            return;
          }
        }
        // Let Gemini's router handle it when an in-app link exists (ignore query params like ?hl=).
        const link = qa<HTMLAnchorElement>("a[href]").find((l) => {
          if (l.href === target.href) return true;
          try {
            const u = new URL(l.href, location.href);
            return u.origin === target.origin && normPath(u.pathname) === targetPath;
          } catch {
            return false;
          }
        });
        if (link) return link.click();
        location.assign(target.href);
      },
    });
  },
});

export type GeminiApi = {
  SEL: typeof SEL;
  q<T extends HTMLElement = HTMLElement>(s: string, root?: ParentNode): T | null;
  qa<T extends HTMLElement = HTMLElement>(s: string, root?: ParentNode): T[];
  watch(selector: string, fn: Watcher): () => void;
  route(): Route;
  title(): string;
  editor(): HTMLElement | null;
  editorText(): string;
  setEditorText(text: string, append?: boolean, opts?: { skipPaste?: boolean }): boolean;
  blurComposer(): void;
  beginSilentComposer(mode?: SilentComposerMode): () => void;
  isComposerExpandedEmpty(): boolean;
  composer(): HTMLElement | null;
  responseId(modelResponse: HTMLElement): string | null;
  sendButton(): HTMLElement | null;
  send(): boolean;
  isGenerating(): boolean;
  isCurrentTurnGenerating?(): boolean;
  isReplyStreaming?(): boolean;
  isAwaitingSubagentSynthesis?(targetConvId?: string | null): boolean;
  hasUserPromptContent(userEl: HTMLElement): boolean;
  messages(opts?: { includeSynthetic?: boolean }): Message[];
  messageText(el: HTMLElement, role?: Role): string;
  scroller(): HTMLElement | null;
  sidenav(): HTMLElement | null;
  toggleSidenav(): void;
  theme(): "dark" | "light";
  newChatUrl(): string;
  navigate(url: string): void;
};
