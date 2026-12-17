import { definePlugin } from "../../shims/types";
import { eventElement, h, icon, isVisible, sleep } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { extractConnectorsFromDom, mergeDiscoveredConnectors } from "../autoConnectConnector";
import type { BetterMentionsApi } from "../betterMentions";
import { isMentionPopup, MENTION_POPUP_SEL } from "../betterMentions/dom";
import { emptyMentionState, normalizeMentionState, type MentionState } from "../betterMentions/store";
import type { ConnectorIconsApi } from "../connectorIcons";
import { resolveConnectorIcon, type ConnectorIconLookupContext } from "../connectorIcons/registry";
import { renderResolvedConnectorIcon } from "../connectorIcons/render";
import type { ChatBarApi } from "../chatBar";
import { isActionableSendButton, type GeminiApi } from "../gemini";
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
  const clean = (value: string | null | undefined) =>
    (value ?? "").replace(/[\u200b-\u200d\ufeff]/g, "").replace(/^@+/, "").replace(/\s+/g, " ").trim();
  for (const chip of chips) {
    const label =
      clean(chip.querySelector?.(".query-mention-chip-title")?.textContent) ||
      clean(chip.textContent) ||
      clean(chip.getAttribute("data-mention-name")) ||
      clean(chip.getAttribute("data-mention-tool-name"));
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

function isAnyMentionPopupVisible(root: ParentNode = document): boolean {
  const popups = Array.from(root.querySelectorAll<HTMLElement>(MENTION_POPUP_SEL));
  return popups.some((p) => isVisible(p) && isMentionPopup(p, false));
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
    `);

    let assigned = await ctx.data.get<Record<string, string[]>>("assigned", {});
    let catalog = normalizeConnectorList(await ctx.data.get<string[]>("catalog", []));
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
      const zh = isZhLocale();
      ui.toast({
        title: paused
          ? (zh ? "自动连接器已暂停" : "AutoConnectors paused")
          : (zh ? "自动连接器已恢复" : "AutoConnectors resumed"),
        body: paused
          ? (zh ? "右键插头按钮可随时恢复。" : "Right-click the plug button to resume.")
          : (zh ? "发送消息时将自动附带已选连接器。" : "Selected connectors will be attached on send."),
        icon: I.plug,
        duration: 2200,
      });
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
            return isZhLocale() ? "自动连接器已暂停（右键恢复）" : "AutoConnectors paused (right-click to resume)";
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

    const mergeCatalog = (incoming: readonly string[]) => {
      const merged = mergeDiscoveredConnectors(catalog, incoming);
      if (merged.length !== catalog.length) {
        catalog = merged;
        void saveCatalog();
      }
    };

    const discoverNow = () => {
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
    const MO_SKIP_EDITOR_SEL = "[data-lexical-editor], rich-textarea, .ql-editor";
    const MO_SKIP_COMPOSER_SEL = "[data-chat-composer-dock], input-container";
    const mo = new MutationObserver((records) => {
      let hasNonEditorMutation = false;
      let hasRelevantDiscovery = false;
      for (const r of records) {
        const t = r.target as Element | null;
        if (t?.closest?.(MO_SKIP_EDITOR_SEL)) continue;
        hasNonEditorMutation = true;
        if (t?.closest?.(MENTION_POPUP_SEL)) {
          hasRelevantDiscovery = true;
          break;
        }
        if (t?.closest?.(MO_SKIP_COMPOSER_SEL)) continue;
        hasRelevantDiscovery = true;
        break;
      }
      if (hasNonEditorMutation) syncPausedButtonState();
      if (hasRelevantDiscovery) scheduleDiscover();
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

    function intercept(e: Event): boolean {
      if (e.defaultPrevented || paused || bypass || inFlight) return false;
      const list = selectedFor(keyFor());
      if (!list.length) return false;
      if (gemini.isGenerating() && !isActionableSendButton(gemini.sendButton())) return false;
      const raw = gemini.editorText();
      if (!raw.trim()) return false;
      const expanded = applyConnectors(raw);
      if (expanded === raw) return false;
      e.preventDefault();
      e.stopImmediatePropagation();
      inFlight = true;
      const ed = gemini.editor();
      const isLexical = !!ed?.hasAttribute?.("data-lexical-editor");
      const hasEditorText = () =>
        gemini
          .editorText()
          .replace(/[\u00a0\u200b-\u200d\ufeff]/g, " ")
          .trim().length > 0;
      if (!isLexical) {
        gemini.setEditorText(expanded);
      }
      void (async () => {
        try {
          if (isLexical) {
            if (hasEditorText()) {
              gemini.setEditorText("");
              const clearEnd = Date.now() + 500;
              while (Date.now() < clearEnd && hasEditorText()) {
                await sleep(30);
              }
            }
            gemini.setEditorText(expanded);
          }
          // Let Quill's MutationObserver and Angular's FormControl ingest the updated text before clicking Send.
          await sleep(80);
          const end = Date.now() + 2000;
          while (Date.now() < end && !isActionableSendButton(gemini.sendButton())) {
            await sleep(40);
          }
          bypass = true;
          document.documentElement.dataset.ggppAcSending = "1";
          const sent = gemini.send();
          delete document.documentElement.dataset.ggppAcSending;
          bypass = false;
          if (!sent) {
            if (isLexical && hasEditorText()) {
              gemini.setEditorText("");
              const clearEnd = Date.now() + 500;
              while (Date.now() < clearEnd && hasEditorText()) {
                await sleep(30);
              }
            }
            gemini.setEditorText(raw);
            ui.toast({
              title: isZhLocale() ? "自动附带连接器发送失败" : "Couldn't send with auto connectors",
              body: isZhLocale() ? "发送按钮未在超时前就绪，已恢复原文本。" : "Send button did not become ready in time.",
              icon: I.plug,
            });
          }
        } finally {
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
        mergeCatalog([clean]);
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
        const options = mergeDiscoveredConnectors(selected, catalog);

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
                active && icon(I.check, 16),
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
