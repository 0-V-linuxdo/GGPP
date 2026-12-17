import { definePlugin } from "../../shims/types";
import { h } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { readableText, type GeminiApi } from "../gemini";
import type { MenusApi } from "../menus";
import {
  getModelCatalog,
  getReplyModel,
  normalizeResponseId,
  recordModelCapture,
  resolveModelLabel,
  type ModelCaptureResult,
  type ModelLabelFormat,
} from "./parseModelInfo";

const BADGE_CLASS = "ggpp-reply-model";

export function responseIdOfElement(message: Element | null | undefined): string | null {
  if (!message) return null;
  const directCandidates = [
    message.getAttribute?.("data-model-response-turn-id"),
    message.getAttribute?.("data-response-id"),
    message.getAttribute?.("data-message-id"),
    (message as HTMLElement).id,
    message.querySelector<HTMLElement>("[data-model-response-turn-id]")?.getAttribute?.("data-model-response-turn-id"),
    message.closest<HTMLElement>("[data-model-response-turn-id]")?.getAttribute?.("data-model-response-turn-id"),
    message.querySelector<HTMLElement>("[data-response-id]")?.getAttribute?.("data-response-id"),
    message.querySelector<HTMLElement>("[data-message-id]")?.getAttribute?.("data-message-id"),
  ];
  for (const raw of directCandidates) {
    if (!raw) continue;
    const rid = normalizeResponseId(raw);
    if (rid) return rid;
  }
  const mc = message.querySelector<HTMLElement>("message-content[id]");
  if (mc?.id) {
    const rid = normalizeResponseId(mc.id);
    if (rid) return rid;
  }
  const inner = message.querySelector<HTMLElement>("[id*='r_']");
  if (inner?.id) {
    const rid = normalizeResponseId(inner.id);
    if (rid) return rid;
  }
  const conv = message.closest<HTMLElement>(
    ".conversation-container[id], [data-testid='latest-turn-exchange'][id], [id*='r_'], article > div > div[id]",
  );
  if (conv?.id) {
    const rid = normalizeResponseId(conv.id);
    if (rid) return rid;
  }
  return null;
}

const PICKER_ICON_NOISE_SEL = [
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

const PICKER_ARIA_PATTERNS = [
  /currently\s+(.+)$/i,
  /^(?:selected\s+model|model|mode)\s*[:：]\s*(.+)$/i,
  /^(?:所選模型|当前模型|目前模型|已选模型|模型)\s*[:：]\s*(.+)$/i,
];

/** Extract clean model name from the model picker trigger, stripping Material Symbols ligatures. */
export function extractPickerModelName(btn: Element | null | undefined): string | null {
  if (!btn) return null;
  const clean = (s: string) =>
    s
      .replace(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const aria = (btn.getAttribute?.("aria-label") ?? "").trim();
  for (const re of PICKER_ARIA_PATTERNS) {
    const m = aria.match(re);
    if (m?.[1]) {
      const cleanedAria = clean(m[1]);
      if (cleanedAria && cleanedAria.length <= 40) return cleanedAria;
    }
  }
  let raw = "";
  if (typeof btn.cloneNode === "function") {
    const clone = btn.cloneNode(true) as Element;
    try {
      clone.querySelectorAll?.(PICKER_ICON_NOISE_SEL).forEach((n) => n.remove());
    } catch {
      /* ignore minimal test DOMs */
    }
    raw = (clone.textContent ?? "").trim();
  }
  if (!raw) raw = readableText(btn);
  const cleaned = clean(raw);
  return cleaned && cleaned.length <= 40 ? cleaned : null;
}

export default definePlugin({
  id: "responseModel",
  name: "ResponseModel",
  description: "Show which Gemini model generated each reply in the reply actions bar and its More (…) menu.",
  tags: ["Messages"],
  icon: I.brain,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-12-07",
  dependencies: ["gemini", "menus"],
  settings: {
    showInMenu: {
      type: "boolean",
      label: "Show in More (…) menu",
      description: "Show 'Used <model> model' at the bottom of each reply's More (…) menu, like Gemini Desktop.",
      default: true,
    },
    showInline: {
      type: "boolean",
      label: "Show in reply actions bar",
      description: "Display a subtle model badge next to each reply's action buttons.",
      default: true,
    },
    format: {
      type: "select",
      label: "Inline label format",
      description: "How the inline badge formats the model name.",
      default: "name",
      options: [
        { value: "name", label: "Model name (e.g. 4 Neon)" },
        { value: "used", label: "Desktop style (Used 4 Neon model)" },
        { value: "slug", label: "Model ID slug (e.g. gemini-4-neon)" },
      ],
      showIf: (v) => !!v.showInline,
    },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const menus = ctx.use<MenusApi>("menus");

    ctx.css(`
      .${BADGE_CLASS} {
        display: inline-flex;
        align-items: center;
        margin-inline-start: 6px;
        padding: 2px 8px;
        border-radius: 999px;
        font: 400 12px/16px var(--ggpp-font, "Google Sans Text", sans-serif);
        color: var(--gem-sys-color--on-surface-variant, var(--ggpp-fg-2, #9aa0a6));
        background: color-mix(in srgb, currentColor 8%, transparent);
        white-space: nowrap;
        user-select: text;
        align-self: center;
      }
      body.ggpp-immersive-open .${BADGE_CLASS} { display: none !important; }
      model-response message-actions.hide-action-bar,
      .message-actions-hover-boundary message-actions.hide-action-bar,
      .message-actions-hover-boundary .hide-action-bar,
      [data-test-id="model-response"] [data-testid="chat-response-action-bar"],
      [data-testid="model-response"] [data-testid="chat-response-action-bar"] {
        opacity: 1 !important;
        visibility: visible !important;
      }
    `);

    const labelFor = (message: Element | null | undefined, fmt: ModelLabelFormat): string | null => {
      const rid = responseIdOfElement(message);
      if (!rid) return null;
      return resolveModelLabel(getReplyModel(rid), getModelCatalog(), fmt);
    };

    const syncOne = (response: HTMLElement) => {
      const existing = response.querySelector<HTMLElement>(`.${BADGE_CLASS}`);
      if (!ctx.settings.showInline) {
        existing?.remove();
        return;
      }
      const fmt = (ctx.settings.format as ModelLabelFormat) || "name";
      const text = labelFor(response, fmt);
      if (!text) {
        existing?.remove();
        return;
      }
      const actions = response.querySelector<HTMLElement>(gemini.SEL.responseActions);
      const firstChild = actions?.matches("[data-testid='chat-response-action-bar']")
        ? (actions.firstElementChild as HTMLElement | null)
        : null;
      const islandHost =
        firstChild &&
        !firstChild.matches("button, [role='button'], svg") &&
        firstChild.querySelectorAll("button, [role='button']").length >= 2
          ? firstChild
          : null;
      const host =
        actions?.querySelector<HTMLElement>(".buttons-container-v2, .actions-container-v2") ??
        islandHost ??
        actions;
      if (!host) return;
      const usedTitle = labelFor(response, "used") ?? text;
      if (existing) {
        if (existing.textContent !== text) existing.textContent = text;
        if (existing.title !== usedTitle) existing.title = usedTitle;
        if (existing.parentElement !== host) host.append(existing);
        return;
      }
      const badge = h("span", { class: BADGE_CLASS, title: usedTitle }, text);
      host.append(badge);
    };

    const syncAll = () => {
      for (const el of gemini.qa(gemini.SEL.modelResponse)) syncOne(el);
    };

    // Soft fallback for brand-new replies generated in this tab before hNvQHb reloads.
    let activePickerModel: string | null = null;
    let activePickerConvId: string | null = null;
    const readPickerModel = () => extractPickerModelName(gemini.q(gemini.SEL.modeButton));

    ctx.on("gemini:send", () => {
      activePickerModel = readPickerModel();
      activePickerConvId = gemini.route().conversationId;
    });

    ctx.on("gemini:generating", (on: boolean) => {
      if (on) {
        activePickerModel = readPickerModel() ?? activePickerModel;
        activePickerConvId = gemini.route().conversationId;
        return;
      }
      const curConvId = gemini.route().conversationId;
      const sameConv =
        activePickerConvId === curConvId || (activePickerConvId === null && !!curConvId);
      if (activePickerModel && sameConv) {
        const msgs = gemini.messages();
        const lastUserIdx = msgs.findLastIndex((m) => m.role === "user");
        const candidates =
          lastUserIdx >= 0
            ? msgs.slice(lastUserIdx + 1).filter((m) => m.role === "model").map((m) => m.el)
            : gemini.qa(gemini.SEL.modelResponse).slice(-1);
        const replies: { responseId: string; modelName: string; inferred: true }[] = [];
        for (const el of candidates) {
          const rid = responseIdOfElement(el);
          if (rid && !getReplyModel(rid)) {
            replies.push({ responseId: rid, modelName: activePickerModel, inferred: true });
          }
        }
        if (replies.length) {
          recordModelCapture({ replies, catalog: [] });
        }
      }
      activePickerModel = null;
      activePickerConvId = null;
      syncAll();
    });

    ctx.on("net:models", (capture: ModelCaptureResult) => {
      if (capture) recordModelCapture(capture);
      syncAll();
    });

    ctx.on("settings:responseModel", syncAll);
    ctx.on("gemini:route", () => ctx.setTimeout(syncAll, 300));

    ctx.cleanup(
      gemini.watch(gemini.SEL.modelResponse, (response) => {
        syncOne(response);
        let timer: ReturnType<typeof setTimeout> | undefined;
        const mo = new MutationObserver(() => {
          if (timer !== undefined) return;
          timer = setTimeout(() => {
            timer = undefined;
            if (response.isConnected) syncOne(response);
          }, 150);
        });
        mo.observe(response, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["id", "data-model-response-turn-id", "data-response-id", "data-message-id"],
        });
        return () => {
          clearTimeout(timer);
          mo.disconnect();
          response.querySelector(`.${BADGE_CLASS}`)?.remove();
        };
      }),
    );

    ctx.cleanup(
      menus.register({
        id: "ggpp-response-model",
        location: "message",
        order: 999,
        disabled: true,
        when: (c) => !!ctx.settings.showInMenu && !!labelFor(c.message, "used"),
        label: (c) => labelFor(c.message, "used") ?? "",
      }),
    );

    syncAll();
  },
});
