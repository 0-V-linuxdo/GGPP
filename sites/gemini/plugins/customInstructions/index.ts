import { definePlugin } from "../../shims/types";
import { eventElement, h, icon, isVisible, uid, sleep } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { extractConnectorsFromDom } from "../autoConnectConnector";
import {
  bindLexicalConnectors,
  hasConnectorMention,
  isAnyMentionPopupVisible,
  readEditorChipNames,
  splitLeadingConnectorMentions,
  type AutoConnectorsApi,
} from "../autoConnectors";
import type { ChatBarApi } from "../chatBar";
import type { ConnectorIconsApi } from "../connectorIcons";
import { BUILTIN_CONNECTOR_NAMES } from "../connectorIcons/registry";
import {
  areComposerQuotesSubsetOf,
  clearComposerNativeQuote,
  findComposerNativeQuoteEl,
  readComposerNativeQuotePayloads,
} from "../betterQueue/quoteHelper";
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
import type { MenusApi } from "../menus";
import type { UiApi } from "../ui";

export interface CustomInstructionsApi {
  apply(text: string, conversationKey?: string): string;
}


/**
 * Named instruction presets you assign to conversations. When you send a
 * message in an assigned chat, the preset is put in front of it.
 */

interface Preset {
  id: string;
  name: string;
  prompt: string;
}

const LIMIT = 4000;

export default definePlugin({
  id: "customInstructions",
  name: "CustomInstructions",
  description: "Instruction presets you assign per conversation; the preset is sent in front of your messages there.",
  tags: ["Chats", "Composer"],
  icon: I.scroll,
  updated: "2026-10-14",
  liveSettings: true,
  dependencies: ["gemini", "menus", "ui", "chatBar"],
  settings: {
    scope: {
      type: "select",
      label: "Send preset with",
      default: "first",
      options: [
        { value: "first", label: "The first message of the chat" },
        { value: "every", label: "Every message" },
      ],
    },
  },
  async start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const ui = ctx.use<UiApi>("ui");
    let presets = await ctx.data.get<Preset[]>("presets", []);
    let assigned = await ctx.data.get<Record<string, string>>("assigned", {});
    let activePanelEl: HTMLElement | null = null;
    let activePanelDraw: (() => void) | null = null;
    const save = () => Promise.all([ctx.data.set("presets", presets), ctx.data.set("assigned", assigned)]);
    ctx.on("data:changed", ({ key, value }: { key: string; value: unknown }) => {
      if (key === "customInstructions:presets") {
        presets = Array.isArray(value)
          ? value.filter(
              (p): p is Preset =>
                Boolean(p) &&
                typeof p === "object" &&
                typeof (p as Preset).id === "string" &&
                typeof (p as Preset).name === "string" &&
                typeof (p as Preset).prompt === "string",
            )
          : [];
      } else if (key === "customInstructions:assigned") {
        assigned =
          value && typeof value === "object" && !Array.isArray(value)
            ? ({ ...(value as Record<string, string>) })
            : {};
      } else {
        return;
      }
      ctx.tryUse<ChatBarApi>("chatBar")?.refresh();
      if (activePanelEl?.isConnected) activePanelDraw?.();
    });

    /** Key "new" holds the preset for the next new chat; it moves to the real id once Gemini assigns one. */
    const keyFor = () => {
      const raw = gemini.route().conversationId;
      return normalizeConversationId(raw) ?? raw ?? "new";
    };
    const presetFor = (key: string) => {
      const pid = assigned[key] ?? (key !== "new" ? assigned[`c_${key}`] : undefined);
      return presets.find((p) => p.id === pid);
    };
    const knownSidebarIds = new Set<string>();
    const refreshSidebarIds = () => {
      for (const id of readSidebarConversations(document, gemini.SEL).byId.keys()) {
        const norm = normalizeConversationId(id);
        if (norm) knownSidebarIds.add(norm);
      }
    };
    refreshSidebarIds();

    ctx.on("gemini:route", ({ route, prev }) => {
      const normConvId = normalizeConversationId(route.conversationId);
      if (prev.conversationId === null && normConvId && assigned.new && !knownSidebarIds.has(normConvId)) {
        assigned[normConvId] = assigned.new;
        delete assigned.new;
        void save();
      }
      refreshSidebarIds();
      if (normConvId) knownSidebarIds.add(normConvId);
    });

    function applyPreset(rawText: string, k = keyFor()): string {
      const preset = presetFor(k);
      const prefix = preset?.prompt.trim() ?? "";
      if (!prefix) return rawText;
      if (ctx.settings.scope === "first" && gemini.messages().some((m) => m.role === "user")) return rawText;
      const trimmed = rawText.trim();
      if (!trimmed || trimmed.startsWith(prefix)) return rawText;
      if (trimmed.startsWith("@")) {
        const known = [
          ...(ctx.tryUse<AutoConnectorsApi>("autoConnectors")?.getForConversation(k) ?? []),
          ...readEditorChipNames(gemini.editor()),
          ...Object.keys(ctx.tryUse<ConnectorIconsApi>("connectorIcons")?.listNativeIcons?.() ?? {}),
          ...extractConnectorsFromDom(document),
          ...BUILTIN_CONNECTOR_NAMES,
        ];
        const lead = splitLeadingConnectorMentions(trimmed, known);
        if (lead.leadingMentions.length > 0) {
          const header = lead.leadingMentions.map((c) => `@${c}`).join(" ");
          const bodyTrimmed = lead.body.trim();
          if (!bodyTrimmed) return `${header}\n${prefix}`;
          if (bodyTrimmed.startsWith(prefix)) return rawText;
          return `${header}\n${prefix}\n\n---\n\n${bodyTrimmed}`;
        }
      }
      return `${prefix}\n\n---\n\n${trimmed}`;
    }

    ctx.provide("customInstructions", { apply: applyPreset } satisfies CustomInstructionsApi);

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
    function canInterceptNow(isTrusted: boolean, opts: SubmitModOpts | boolean = false) {
      if (bypass || inFlight || !isTrusted) return null;
      if (
        document.documentElement.dataset.ggppAcSending === "1" ||
        document.documentElement.dataset.ggppRewriting === "1"
      ) {
        return null;
      }
      if (shouldYieldToBetterQueue(opts)) return null;
      const activelyGen = gemini.isCurrentTurnGenerating?.() ?? gemini.isGenerating();
      if (activelyGen && !isActionableSendButton(gemini.sendButton())) return null;
      const raw = gemini.editorText();
      const text = raw.trim();
      const convKey = keyFor();
      const expanded = applyPreset(text, convKey);
      if (expanded === text) return null;
      return { raw, text, convKey, expanded };
    }
    function intercept(e: Event) {
      if (e.defaultPrevented) return false;
      const modOpts: SubmitModOpts = {
        altKey: "altKey" in e && Boolean((e as KeyboardEvent | MouseEvent).altKey),
        ctrlKey: "ctrlKey" in e && Boolean((e as KeyboardEvent | MouseEvent).ctrlKey),
        metaKey: "metaKey" in e && Boolean((e as KeyboardEvent | MouseEvent).metaKey),
      };
      const plan = canInterceptNow(e.isTrusted, modOpts);
      if (!plan) return false;
      const { raw, convKey, expanded } = plan;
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
        rawDraft: raw,
        prevTopRequestId,
        prevUserCount,
      });
      const wasGeneratingBefore = gemini.isGenerating();
      const ed = gemini.editor();
      const isLexical =
        !!ed?.hasAttribute?.("data-lexical-editor") ||
        ((ed?.getAttribute?.("data-test-id") === "prompt-input" || ed?.getAttribute?.("data-testid") === "prompt-input") &&
          !!ed?.closest?.("[data-chat-composer-dock]"));
      const norm = (s: string) =>
        s
          .replace(/\r\n?/g, "\n")
          .replace(/\u00a0/g, " ")
          .replace(/[\u200b-\u200d\ufeff]/g, "")
          .replace(/^[ \t]+$/gm, "")
          .trim();
      const hasEditorText = () => {
        const curEd = gemini.editor();
        return (
          norm(gemini.editorText()).length > 0 ||
          readEditorChipNames(curEd).length > 0 ||
          Boolean(
            curEd?.querySelector?.(
              "[data-at-mention-chip], [data-mention-tool-name], .query-mention-chip, [data-mention-name], .mention-chip, .ql-mention, span.mention[data-denotation-char='@'], .extension-mention, .inline-chip, [data-chip-raw-text], [data-doc-chip-title]",
            ),
          )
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
      const existingChips = readEditorChipNames(ed);
      const acApi = ctx.tryUse<AutoConnectorsApi>("autoConnectors");
      const acSelected = acApi?.getForConversation(convKey) ?? [];
      const acMissing = acSelected.filter((c) => !hasConnectorMention(expanded, c, existingChips));
      const finalExpanded = acMissing.length > 0 ? (acApi?.apply(expanded, convKey, existingChips) ?? expanded) : expanded;
      const expectedExpanded = norm(finalExpanded);
      const isQuill = !!ed?.matches?.(".ql-editor");
      const isSameOrPromotedConv = () => {
        const nk = keyFor();
        return nk === convKey || (convKey === "new" && nk !== "new");
      };
      if (!isLexical && existingChips.length === 0 && acMissing.length === 0) {
        gemini.setEditorText(finalExpanded);
      }
      // Let Quill's MutationObserver and Angular's FormControl ingest the updated text before clicking Send.
      void (async () => {
        try {
          if (isLexical || existingChips.length > 0 || acMissing.length > 0) {
            if ((existingChips.length > 0 || acMissing.length > 0) && ed) {
              const known = [
                ...acSelected,
                ...existingChips,
                ...Object.keys(ctx.tryUse<ConnectorIconsApi>("connectorIcons")?.listNativeIcons?.() ?? {}),
                ...extractConnectorsFromDom(document),
                ...BUILTIN_CONNECTOR_NAMES,
              ];
              await bindLexicalConnectors({
                editor: ed,
                raw: expanded,
                missing: acMissing,
                existingChips,
                knownConnectors: known,
                gemini,
                shouldAbort: () => sendSeq !== mySeq || !isSameOrPromotedConv(),
              });
            } else {
              if (hasEditorText()) {
                gemini.setEditorText("");
                const clearEnd = Date.now() + 500;
                while (Date.now() < clearEnd && hasEditorText()) {
                  await sleep(30);
                }
              }
              ed?.focus?.();
              gemini.setEditorText(finalExpanded, false);
              const pasteEnd = Date.now() + 500;
              while (Date.now() < pasteEnd && norm(gemini.editorText()) !== expectedExpanded) {
                await sleep(30);
              }
              if (norm(gemini.editorText()) !== expectedExpanded) {
                if (hasEditorText()) {
                  gemini.setEditorText("");
                  const clearRetryEnd = Date.now() + 400;
                  while (Date.now() < clearRetryEnd && hasEditorText()) {
                    await sleep(30);
                  }
                }
                ed?.focus?.();
                gemini.setEditorText(finalExpanded, false, { skipPaste: true });
                const biEnd = Date.now() + 400;
                while (Date.now() < biEnd && norm(gemini.editorText()) !== expectedExpanded) {
                  await sleep(30);
                }
              }
            }
          }
          await sleep(110);
          const end = Date.now() + (hadAttachmentsBefore ? 10_000 : 2000);
          while (Date.now() < end && composerHasPendingAttachmentUpload(gemini.composer())) {
            await sleep(40);
          }
          while (Date.now() < end && !isActionableSendButton(gemini.sendButton())) {
            await sleep(40);
          }
          if (sendSeq !== mySeq || !isSameOrPromotedConv()) {
            delete document.documentElement.dataset.ggppRewriting;
            purgePersistedGeminiChatDraft(gemini.editor() ?? ed, convKey, { clearAttachments: false });
            endSilent?.();
            return;
          }
          const rewriteReady = !isLexical || hasEditorText();
          let clicked = false;
          let accepted = false;
          if (rewriteReady) {
            delete document.documentElement.dataset.ggppRewriting;
            bypass = true;
            document.documentElement.dataset.ggppCiSending = "1";
            clicked = gemini.send();
            if (clicked) {
              dispatchTriggered = true;
              rewriteGuard.markDispatched(expanded);
              const clickAcceptEnd = Date.now() + (hadAttachmentsBefore ? 8000 : 1100);
              while (Date.now() < clickAcceptEnd && !hasSendBeenAccepted()) {
                await sleep(30);
              }
              accepted = hasSendBeenAccepted();
            }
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
            delete document.documentElement.dataset.ggppCiSending;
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
              if (!hasSendBeenAccepted() && raw.trim()) {
                (gemini.editor() ?? ed)?.focus?.();
                gemini.setEditorText(raw, false);
                if (isLexical || isQuill) {
                  const expectedRaw = norm(raw);
                  const restoreEnd = Date.now() + 320;
                  while (Date.now() < restoreEnd && norm(gemini.editorText()) !== expectedRaw) {
                    await sleep(25);
                  }
                  if (norm(gemini.editorText()) !== expectedRaw) {
                    (gemini.editor() ?? ed)?.focus?.();
                    gemini.setEditorText(raw, false, { skipPaste: true });
                    const retryEnd = Date.now() + 260;
                    while (Date.now() < retryEnd && norm(gemini.editorText()) !== expectedRaw) {
                      await sleep(25);
                    }
                  }
                }
              }
            }
            await waitPaintFrame();
            endSilent?.();
            if (!hasSendBeenAccepted()) {
              ui.toast({ title: "Couldn't send with preset", body: "Send button did not become ready in time.", icon: I.scroll });
            }
          } else {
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
            if (sendSeq === mySeq && onSameOrAnyPromotedKey() && userInputSeq === myInputSeq && hasEditorText()) {
              for (
                let attempt = 0;
                attempt < 3 && sendSeq === mySeq && onSameOrAnyPromotedKey() && userInputSeq === myInputSeq && hasEditorText();
                attempt++
              ) {
                gemini.setEditorText("");
                const wipeEnd = Date.now() + 200;
                while (Date.now() < wipeEnd && userInputSeq === myInputSeq && hasEditorText()) {
                  await sleep(25);
                }
              }
            }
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
            delete document.documentElement.dataset.ggppCiSending;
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
            const popups = Array.from(document.querySelectorAll<HTMLElement>("#at-mentions-v2-panel, .at-mentions-v2-panel, [id^='at-mentions-'], at-mentions-menu, at-mention-menu, mention-menu, .at-mentions-menu-redesign-panel, [role='listbox'], [role='menu']"));
            const editorHasAt = /(?:^|\s)@[^\s@]*$/.test(gemini.editorText());
            return popups.some(
              (p) =>
                isVisible(p) &&
                (p.matches?.(explicitHostSel) || Boolean(p.closest?.(explicitHostSel))
                  ? true
                  : editorHasAt && isAnyMentionPopupVisible(p)),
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
      if (!inFlight && document.documentElement.dataset.ggppCiSending !== "1" && !canInterceptNow(e.isTrusted, modOpts)) return;
      e.stopPropagation();
      e.stopImmediatePropagation();
    };
    window.addEventListener("pointerdown", suppressSpeculativeSendPointer, { capture: true, signal: ctx.signal });
    window.addEventListener("mousedown", suppressSpeculativeSendPointer, { capture: true, signal: ctx.signal });
    window.addEventListener("touchstart", suppressSpeculativeSendPointer, { capture: true, signal: ctx.signal });
    window.addEventListener(
      "click",
      (e) => {
        if (e.defaultPrevented || bypass) return;
        if ("button" in e && typeof (e as MouseEvent).button === "number" && (e as MouseEvent).button !== 0) return;
        const quickBtn = isQuickReplyInteractiveTarget(e.target);
        if (!quickBtn) return;
        if (
          inFlight ||
          document.documentElement.dataset.ggppRewriting === "1" ||
          document.documentElement.dataset.ggppAcSending === "1" ||
          document.documentElement.dataset.ggppCiSending === "1"
        ) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          return;
        }
        const match = resolveQuickReplyClick(e.target);
        if (!match) return;
        const modOpts: SubmitModOpts = {
          altKey: "altKey" in e && Boolean((e as MouseEvent).altKey),
          ctrlKey: "ctrlKey" in e && Boolean((e as MouseEvent).ctrlKey),
          metaKey: "metaKey" in e && Boolean((e as MouseEvent).metaKey),
        };
        const queueShouldHandle = Boolean(
          ctx
            .tryUse<{ shouldQueueQuickReply?: (opts?: SubmitModOpts) => boolean }>("betterQueue")
            ?.shouldQueueQuickReply?.(normalizeSubmitMods(modOpts)),
        );
        if (queueShouldHandle) return;
        const activelyGen = gemini.isCurrentTurnGenerating?.() ?? gemini.isGenerating();
        if (activelyGen) return;
        const ed = gemini.editor();
        if (!ed) return;
        const compNow = gemini.composer();
        if (composerHasStagedAttachments(compNow) || findComposerNativeQuoteEl(compNow)) return;
        const convKey = keyFor();
        const text = match.query.trim();
        if (!text) return;
        const expanded = applyPreset(text, convKey);
        if (expanded === text) return;
        // Order-independent yield: if AutoConnectors also has missing @connectors for this conversation,
        // let AutoConnectors handle the quick-reply so it applies CustomInstructions + binds @Connector chips in one pass.
        const acSelected = ctx.tryUse<AutoConnectorsApi>("autoConnectors")?.getForConversation(convKey) ?? [];
        if (acSelected.some((c) => !hasConnectorMention(expanded, c, []))) return;

        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        const stashedDraft = gemini.editorText();
        const stashedChips = readEditorChipNames(ed);
        const hadStashedDraft = stashedDraft.trim().length > 0 || stashedChips.length > 0;
        inFlight = true;
        const mySeq = ++sendSeq;
        const myInputSeq = userInputSeq;
        const endSilent = gemini.beginSilentComposer?.("send");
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
          rawDraft: hadStashedDraft ? stashedDraft : text,
          prevTopRequestId,
          prevUserCount,
        });
        const wasGeneratingBefore = gemini.isGenerating();
        const norm = (s: string) =>
          s
            .replace(/\r\n?/g, "\n")
            .replace(/\u00a0/g, " ")
            .replace(/[\u200b-\u200d\ufeff]/g, "")
            .replace(/^[ \t]+$/gm, "")
            .trim();
        const hasEditorText = () =>
          norm(gemini.editorText()).length > 0 || readEditorChipNames(gemini.editor()).length > 0;
        const hasNewSubmittedTurn = () => {
          const curUsers = contentUsers();
          return (
            curUsers.length > prevUserCount ||
            (curUsers.length > 0 && curUsers[curUsers.length - 1] !== prevLastUser)
          );
        };
        let dispatchTriggered = false;
        const hasSendBeenAccepted = () =>
          dispatchTriggered &&
          (!hasEditorText() || hasNewSubmittedTurn() || (!wasGeneratingBefore && gemini.isGenerating()));
        const isSameOrPromotedConv = () => {
          const nk = keyFor();
          return nk === convKey || (convKey === "new" && nk !== "new");
        };

        void (async () => {
          try {
            if (hasEditorText()) {
              gemini.setEditorText("");
              const clearEnd = Date.now() + 450;
              while (Date.now() < clearEnd && hasEditorText()) await sleep(25);
            }
            ed.focus?.();
            gemini.setEditorText(expanded, false);
            const expectedExpanded = norm(expanded);
            const pasteEnd = Date.now() + 450;
            while (Date.now() < pasteEnd && norm(gemini.editorText()) !== expectedExpanded) {
              await sleep(30);
            }
            if (norm(gemini.editorText()) !== expectedExpanded) {
              gemini.setEditorText("");
              ed.focus?.();
              gemini.setEditorText(expanded, false, { skipPaste: true });
            }
            await sleep(110);
            const end = Date.now() + 2000;
            while (Date.now() < end && !isActionableSendButton(gemini.sendButton())) {
              await sleep(40);
            }
            if (sendSeq !== mySeq || !isSameOrPromotedConv()) {
              purgePersistedGeminiChatDraft(gemini.editor() ?? ed, convKey, { clearAttachments: false });
              return;
            }
            delete document.documentElement.dataset.ggppRewriting;
            bypass = true;
            document.documentElement.dataset.ggppCiSending = "1";
            const clicked = gemini.send();
            if (clicked) {
              dispatchTriggered = true;
              rewriteGuard.markDispatched(expanded, text);
              const clickEnd = Date.now() + 1100;
              while (Date.now() < clickEnd && !hasSendBeenAccepted()) await sleep(30);
            }
            if (!hasSendBeenAccepted() && (!clicked || isActionableSendButton(gemini.sendButton()))) {
              dispatchTriggered = true;
              rewriteGuard.markDispatched(expanded, text);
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
              while (Date.now() < enterEnd && !hasSendBeenAccepted()) await sleep(35);
            }
            delete document.documentElement.dataset.ggppCiSending;
            bypass = false;
            if (hasSendBeenAccepted()) {
              const wipeEnd = Date.now() + 700;
              while (userInputSeq === myInputSeq && Date.now() < wipeEnd && hasEditorText()) {
                await sleep(25);
              }
              if (userInputSeq === myInputSeq && hasEditorText()) gemini.setEditorText("");
              if (hadStashedDraft && userInputSeq === myInputSeq && isSameOrPromotedConv()) {
                await sleep(160);
                if (userInputSeq === myInputSeq && hasEditorText()) gemini.setEditorText("");
                if (userInputSeq === myInputSeq && !hasEditorText()) {
                  if (stashedChips.length > 0) {
                    await bindLexicalConnectors({
                      editor: gemini.editor() ?? ed,
                      raw: stashedDraft,
                      missing: stashedChips,
                      existingChips: [],
                      knownConnectors: [...stashedChips, ...BUILTIN_CONNECTOR_NAMES],
                      gemini,
                      shouldAbort: () =>
                        sendSeq !== mySeq || !isSameOrPromotedConv() || userInputSeq !== myInputSeq,
                    });
                  } else if (stashedDraft.trim()) {
                    gemini.setEditorText(stashedDraft, false);
                  }
                }
              } else if (!hasEditorText()) {
                collapseIslandComposerPill(gemini.editor());
                syncEmptyComposerPostSend(gemini.editor() ?? ed, keyFor());
                gemini.blurComposer?.();
              }
            } else if (userInputSeq === myInputSeq) {
              if (hasEditorText()) gemini.setEditorText("");
              if (hadStashedDraft) gemini.setEditorText(stashedDraft, false);
            }
          } finally {
            rewriteGuard.release();
            endSilent?.();
            if (sendSeq === mySeq) {
              delete document.documentElement.dataset.ggppRewriting;
              delete document.documentElement.dataset.ggppCiSending;
              bypass = false;
              inFlight = false;
            }
          }
        })();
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

    // ---------- assigning ----------

    function chooser(key: string) {
      const list = h("div", {
        style: {
          display: "flex",
          flexDirection: "column",
          gap: "4px",
          maxHeight: "min(360px, calc(100vh - 200px))",
          minHeight: "0",
          overflowY: "auto",
          overscrollBehavior: "contain",
        },
      });
      const draw = () =>
        list.replaceChildren(
          ...[{ id: "", name: "None" } as Preset, ...presets].map((p) =>
            h(
              "button",
              {
                class: "ggpp-menu-item",
                type: "button",
                onclick: () => {
                  if (p.id) assigned[key] = p.id;
                  else delete assigned[key];
                  void save();
                  bar.refresh();
                  m.close();
                  ui.toast({ title: p.id ? `Instructions: ${p.name}` : "Instructions removed", icon: I.scroll, duration: 2500 });
                },
              },
              h("span", { style: { flex: "1" } }, p.name || "Untitled"),
              (assigned[key] ?? "") === p.id && icon(I.check, 16),
            ),
          ),
        );
      draw();
      const m = ui.modal({
        title: "Instructions for this chat",
        icon: I.scroll,
        width: 380,
        content: presets.length ? list : h("p", { class: "ggpp-muted" }, "No presets yet. Create one in GG++ settings → CustomInstructions."),
      });
    }

    const menus = ctx.use<MenusApi>("menus");
    ctx.cleanup(
      menus.register({
        id: "customInstructions",
        location: "conversation",
        label: (c) => {
          const p = presetFor(c.conversationId ?? keyFor());
          return p ? `Instructions: ${p.name}` : "Instructions…";
        },
        icon: I.scroll,
        when: () => presets.length > 0,
        onSelect: (c) => chooser(c.conversationId ?? keyFor()),
      }),
    );

    const bar = ctx.use<ChatBarApi>("chatBar");
    ctx.cleanup(
      bar.register({
        id: "customInstructions",
        icon: I.scroll,
        title: "Instructions for this chat",
        order: 10,
        active: () => !!presetFor(keyFor()),
        onClick: () => chooser(keyFor()),
      }),
    );
    ctx.on("gemini:route", () => bar.refresh());

    // ---------- preset editor ----------

    ctx.provide("panel:customInstructions", (el: HTMLElement) => {
      activePanelEl = el;
      const draw = () => {
        el.replaceChildren(
          h("div", { class: "ggpp-section-label" }, "Presets"),
          ...presets.map((p) => {
            const name = h("input", { class: "ggpp-input", value: p.name, placeholder: "Preset name" });
            const body = h("textarea", { class: "ggpp-input ggpp-composer-input", rows: 5, value: p.prompt, placeholder: "How should Gemini behave?" });
            const count = h("div", { class: "ggpp-field-desc" });
            const sync = () => {
              count.textContent = `${body.value.length}/${LIMIT}`;
              count.style.color = body.value.length > LIMIT ? "var(--ggpp-danger)" : "";
            };
            sync();
            name.addEventListener("change", () => ((p.name = name.value), void save()));
            body.addEventListener("input", sync);
            body.addEventListener("change", () => ((p.prompt = body.value), void save()));
            return h(
              "div",
              { class: "ggpp-card", style: { padding: "10px", gap: "6px", minHeight: "0" } },
              h(
                "div",
                { style: { display: "flex", gap: "6px", alignItems: "center" } },
                name,
                ui.iconButton(I.trash, "Delete", () => {
                  presets = presets.filter((x) => x !== p);
                  for (const k of Object.keys(assigned)) if (assigned[k] === p.id) delete assigned[k];
                  void save();
                  draw();
                }),
              ),
              body,
              count,
            );
          }),
          ui.button(
            h("span", { style: { display: "inline-flex", gap: "6px", alignItems: "center" } }, icon(I.plus, 16), "New preset"),
            () => {
              presets.push({ id: uid("preset"), name: "", prompt: "" });
              void save();
              draw();
            },
            "ghost",
          ),
          h(
            "p",
            { class: "ggpp-field-desc" },
            "Assign a preset with the scroll button in the message box, or from a conversation's ⋮ menu → Instructions…",
          ),
        );
      };
      activePanelDraw = draw;
      draw();
    });
  },
});
