import { definePlugin } from "../../shims/types";
import { eventElement, h, icon, isVisible, sleep } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { extractConnectorsFromDom, mergeDiscoveredConnectors } from "../autoConnectConnector";
import { isMentionPopup, MENTION_POPUP_SEL } from "../betterMentions/dom";
import type { ChatBarApi } from "../chatBar";
import { isActionableSendButton, type GeminiApi } from "../gemini";
import { readSidebarConversations } from "../gemini/sidebarSync";
import type { MenusApi } from "../menus";
import type { UiApi } from "../ui";

export interface AutoConnectorsApi {
  getForConversation(conversationKey?: string): string[];
  apply(rawText: string, conversationKey?: string, existingChips?: readonly string[]): string;
}

/** ChatBar order placed strictly to the left of `usageDisplay` (order: 1). */
export const AUTO_CONNECTORS_CHATBAR_ORDER = 0;

const EDITOR_CHIP_SEL = "[data-at-mention-chip], .query-mention-chip, [data-mention-name], .mention-chip";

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
    const label = (chip.getAttribute("data-mention-name") ?? chip.textContent ?? "").replace(/^@+/, "").replace(/\s+/g, " ").trim();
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
  return `${prefix} ${rawText}`;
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
  dependencies: ["gemini", "chatBar", "ui", "menus"],

  async start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const bar = ctx.use<ChatBarApi>("chatBar");
    const ui = ctx.use<UiApi>("ui");
    const menus = ctx.use<MenusApi>("menus");

    let assigned = await ctx.data.get<Record<string, string[]>>("assigned", {});
    let catalog = normalizeConnectorList(await ctx.data.get<string[]>("catalog", []));

    const saveAssigned = () => ctx.data.set("assigned", assigned);
    const saveCatalog = () => ctx.data.set("catalog", catalog);

    const keyFor = () => gemini.route().conversationId ?? "new";
    const selectedFor = (key: string) => normalizeConnectorList(assigned[key]);

    // ---------- composer chatBar button (left of usageDisplay) ----------

    ctx.cleanup(
      bar.register({
        id: "autoConnectors",
        icon: I.plug,
        order: AUTO_CONNECTORS_CHATBAR_ORDER,
        get title() {
          const selected = selectedFor(keyFor());
          const zh = isZhLocale();
          if (selected.length > 0) {
            const preview = selected.map((c) => `@${c}`).join(", ");
            return zh ? `当前对话自动连接器：${preview}` : `Auto connectors for this chat: ${preview}`;
          }
          return zh ? "当前对话自动包含连接器" : "Auto-include connectors for this chat";
        },
        active: () => selectedFor(keyFor()).length > 0,
        text: () => {
          const n = selectedFor(keyFor()).length;
          return n > 0 ? String(n) : "";
        },
        onClick: () => openPicker(keyFor()),
      }),
    );

    const setSelectedFor = (key: string, next: readonly string[]) => {
      const clean = normalizeConnectorList(next);
      if (clean.length) assigned[key] = clean;
      else delete assigned[key];
      void saveAssigned();
      bar.refresh();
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
    });

    let discoverTimer: number | null = null;
    const scheduleDiscover = () => {
      if (discoverTimer !== null) return;
      discoverTimer = window.setTimeout(() => {
        discoverTimer = null;
        discoverNow();
      }, 300);
    };
    const mo = new MutationObserver(() => scheduleDiscover());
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
      if (bypass || inFlight) return false;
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
      gemini.setEditorText(expanded);
      void (async () => {
        try {
          const end = Date.now() + 2000;
          while (Date.now() < end && !isActionableSendButton(gemini.sendButton())) {
            await sleep(40);
          }
          bypass = true;
          const sent = gemini.send();
          bypass = false;
          if (!sent) {
            gemini.setEditorText(raw);
            ui.toast({
              title: isZhLocale() ? "自动附带连接器发送失败" : "Couldn't send with auto connectors",
              body: isZhLocale() ? "发送按钮未在超时前就绪，已恢复原文本。" : "Send button did not become ready in time.",
              icon: I.plug,
            });
          }
        } finally {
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
          e.ctrlKey ||
          e.metaKey ||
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
          list.replaceChildren(
            ...options.map((name) => {
              const active = selectedKeys.has(name.toLowerCase());
              return h(
                "button",
                {
                  class: "ggpp-menu-item",
                  type: "button",
                  onclick: () => {
                    const next = active
                      ? selected.filter((c) => c.toLowerCase() !== name.toLowerCase())
                      : [...selected, name];
                    setSelectedFor(key, next);
                    draw();
                  },
                },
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

    ctx.cleanup(
      menus.register({
        id: "autoConnectors",
        location: "conversation",
        label: (c) => {
          const list = selectedFor(c.conversationId ?? keyFor());
          const zh = isZhLocale();
          if (!list.length) return zh ? "自动连接器…" : "Auto connectors…";
          const preview = list.map((x) => `@${x}`).join(", ");
          return zh ? `自动连接器：${preview}` : `Connectors: ${preview}`;
        },
        icon: I.plug,
        onSelect: (c) => openPicker(c.conversationId ?? keyFor()),
      }),
    );
  },
});
