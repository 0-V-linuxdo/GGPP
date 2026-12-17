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
  type ReplyModelInfo,
} from "./parseModelInfo";

const BADGE_CLASS = "ggpp-reply-model";

/** Place the model badge consistently at the trailing end of the action host (after any inline Star button, before `.spacer` when present). */
export function placeModelBadge(host: HTMLElement, badge: HTMLElement): void {
  const spacer = host.querySelector<HTMLElement>(".spacer");
  if (spacer && spacer.parentElement === host) {
    if (badge.parentElement !== host || badge.nextElementSibling !== spacer) {
      spacer.before(badge);
    }
    return;
  }
  const star = host.querySelector<HTMLElement>(".ggpp-star-btn");
  if (star && star.parentElement === host) {
    if (badge.parentElement === host) {
      let cur = star.nextElementSibling;
      let isAfterStar = false;
      while (cur) {
        if (cur === badge) {
          isAfterStar = true;
          break;
        }
        cur = cur.nextElementSibling;
      }
      if (isAfterStar) return;
    }
    host.append(badge);
    return;
  }
  if (badge.parentElement !== host) {
    host.append(badge);
  }
}

export function responseIdOfElement(message: Element | null | undefined): string | null {
  if (!message) return null;
  const directCandidates = [
    message.getAttribute?.("data-model-response-turn-id"),
    message.getAttribute?.("data-response-id"),
    message.getAttribute?.("data-message-id"),
    message.getAttribute?.("data-turn-id"),
    (message as HTMLElement).id,
    message.querySelector<HTMLElement>("[data-model-response-turn-id]")?.getAttribute?.("data-model-response-turn-id"),
    message.closest<HTMLElement>("[data-model-response-turn-id]")?.getAttribute?.("data-model-response-turn-id"),
    message.querySelector<HTMLElement>("[data-response-id]")?.getAttribute?.("data-response-id"),
    message.querySelector<HTMLElement>("[data-message-id]")?.getAttribute?.("data-message-id"),
    message.querySelector<HTMLElement>("[data-turn-id]")?.getAttribute?.("data-turn-id"),
    message.closest<HTMLElement>("[data-turn-id]")?.getAttribute?.("data-turn-id"),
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
  const turn = message.closest<HTMLElement>(
    ".conversation-container, [data-testid='latest-turn-exchange'], article",
  );
  if (turn && turn !== message) {
    const siblingTurnId =
      turn.querySelector<HTMLElement>("[data-model-response-turn-id]")?.getAttribute?.("data-model-response-turn-id") ??
      turn.querySelector<HTMLElement>("[data-response-id]")?.getAttribute?.("data-response-id") ??
      turn.querySelector<HTMLElement>("[data-message-id]")?.getAttribute?.("data-message-id") ??
      turn.querySelector<HTMLElement>("message-content[id]")?.id;
    const rid = normalizeResponseId(siblingTurnId);
    if (rid) return rid;
  }
  return null;
}

/** Extract model metadata from an already-rendered badge or native data-model-* attributes on the response DOM. */
export function extractDomModelInfo(message: Element | null | undefined): ReplyModelInfo | null {
  if (!message) return null;
  const turn = message.closest?.<HTMLElement>(
    ".conversation-container, [data-testid='latest-turn-exchange'], article",
  );
  const badge =
    message.querySelector?.<HTMLElement>(`.${BADGE_CLASS}`) ??
    turn?.querySelector?.<HTMLElement>(`.${BADGE_CLASS}`);
  if (badge) {
    const titleStr = (badge.getAttribute?.("data-ggpp-tooltip") || badge.title || badge.getAttribute?.("title") || "").trim();
    const titleMatch = titleStr.match(/^used\s+(.+?)\s+model$/i);
    const raw = (titleMatch?.[1] ?? badge.textContent ?? "").trim();
    if (raw && raw.length <= 60) {
      return { responseId: responseIdOfElement(message) ?? "", modelName: raw, inferred: true };
    }
  }
  const attrSel = "[data-model-name], [data-model-display-name], [data-model-slug], [data-model-id]";
  const hasAttr =
    message.getAttribute?.("data-model-name") ||
    message.getAttribute?.("data-model-display-name") ||
    message.getAttribute?.("data-model-slug") ||
    message.getAttribute?.("data-model-id");
  const attrHost = hasAttr
    ? message
    : message.querySelector?.<HTMLElement>(attrSel) ?? message.closest?.<HTMLElement>(attrSel);
  if (attrHost) {
    const modelName =
      (attrHost.getAttribute?.("data-model-display-name") || attrHost.getAttribute?.("data-model-name") || "").trim() ||
      undefined;
    const modelSlug = (attrHost.getAttribute?.("data-model-slug") || "").trim() || undefined;
    const modelId = (attrHost.getAttribute?.("data-model-id") || "").trim().toLowerCase() || undefined;
    if (modelName || modelSlug || modelId) {
      return { responseId: responseIdOfElement(message) ?? "", modelName, modelSlug, modelId };
    }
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

export const responseModelDef = {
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

    // Soft fallback for brand-new or still-running replies (e.g. subagents running)
    // before StreamGenerate / hNvQHb delivers server-confirmed model metadata.
    let activePickerModel: string | null = null;
    let activePickerConvId: string | null = null;
    const inferredByElement = new WeakMap<Element, ReplyModelInfo>();
    const readPickerModel = () => extractPickerModelName(gemini.q(gemini.SEL.modeButton));

    const latestTurnModelResponses = (): HTMLElement[] => {
      const msgs = gemini.messages();
      const lastUserIdx = msgs.findLastIndex((m) => m.role === "user");
      return lastUserIdx >= 0
        ? msgs.slice(lastUserIdx + 1).filter((m) => m.role === "model").map((m) => m.el)
        : gemini.qa(gemini.SEL.modelResponse).slice(-1);
    };

    const currentInferredPickerModel = (): string | null => {
      const curConvId = gemini.route().conversationId;
      const sameConv =
        activePickerConvId === curConvId || (activePickerConvId === null && !!curConvId);
      if (activePickerModel && sameConv) return activePickerModel;
      if (gemini.isGenerating?.()) return readPickerModel();
      return null;
    };

    const recordInferredForResponse = (el: Element, modelName: string): ReplyModelInfo => {
      const rid = responseIdOfElement(el);
      if (rid) {
        inferredByElement.delete(el);
        if (!getReplyModel(rid)) {
          recordModelCapture({ replies: [{ responseId: rid, modelName, inferred: true }], catalog: [] });
        }
        return getReplyModel(rid) ?? { responseId: rid, modelName, inferred: true };
      }
      const existing = inferredByElement.get(el);
      if (existing) return existing;
      const info: ReplyModelInfo = { responseId: "", modelName, inferred: true };
      inferredByElement.set(el, info);
      return info;
    };

    const labelFor = (
      message: Element | null | undefined,
      fmt: ModelLabelFormat,
      allowInfer = false,
      forMenu = false,
    ): string | null => {
      if (!message) return null;
      const catalog = getModelCatalog();
      const rid = responseIdOfElement(message);
      if (rid) {
        const cached = getReplyModel(rid);
        if (cached) {
          inferredByElement.delete(message);
          return resolveModelLabel(cached, catalog, fmt);
        }
        const elFallback = inferredByElement.get(message);
        if (elFallback?.modelName) {
          inferredByElement.delete(message);
          recordModelCapture({
            replies: [{ responseId: rid, modelName: elFallback.modelName, inferred: true }],
            catalog: [],
          });
          return resolveModelLabel(getReplyModel(rid), catalog, fmt);
        }
      } else {
        const elFallback = inferredByElement.get(message);
        if (elFallback) return resolveModelLabel(elFallback, catalog, fmt);
      }
      const domFallback = extractDomModelInfo(message);
      if (domFallback) return resolveModelLabel(domFallback, catalog, fmt);
      if (!allowInfer) return null;
      const pickerModel = currentInferredPickerModel();
      if (pickerModel && latestTurnModelResponses().includes(message as HTMLElement)) {
        const info = recordInferredForResponse(message, pickerModel);
        return resolveModelLabel(info, catalog, fmt);
      }
      // When opening a finished reply's (...) menu on Island UI where net:models has no
      // cached entry (e.g. SSR-hydrated chat or uncaptured RPC), fall back to the active
      // picker model without polluting the shared cache or passive inline badges.
      if (forMenu) {
        const fallbackPicker = readPickerModel();
        if (fallbackPicker) {
          return resolveModelLabel({ responseId: rid ?? "", modelName: fallbackPicker, inferred: true }, catalog, fmt);
        }
      }
      return null;
    };

    const syncOne = (response: HTMLElement) => {
      const existing = response.querySelector<HTMLElement>(`.${BADGE_CLASS}`);
      if (!ctx.settings.showInline) {
        existing?.remove();
        return;
      }
      const actions = response.querySelector<HTMLElement>(gemini.SEL.responseActions);
      if (!actions) {
        existing?.remove();
        return;
      }
      const fmt = (ctx.settings.format as ModelLabelFormat) || "name";
      const text = labelFor(response, fmt, true);
      if (!text) {
        existing?.remove();
        return;
      }
      const firstChild = actions.matches("[data-testid='chat-response-action-bar']")
        ? (actions.firstElementChild as HTMLElement | null)
        : null;
      const islandHost =
        firstChild &&
        !firstChild.matches("button, [role='button'], svg") &&
        firstChild.querySelectorAll("button, [role='button']").length >= 2
          ? firstChild
          : null;
      const host =
        actions.querySelector<HTMLElement>(".buttons-container-v2") ??
        actions.querySelector<HTMLElement>(".actions-container-v2, .response-actions") ??
        islandHost ??
        actions;
      if (!host) return;
      const usedTitle = labelFor(response, "used", true) ?? text;
      if (existing) {
        if (existing.textContent !== text) existing.textContent = text;
        if (existing.hasAttribute?.("title")) existing.removeAttribute?.("title");
        if (existing.getAttribute("data-ggpp-tooltip") !== usedTitle) {
          existing.setAttribute("data-ggpp-tooltip", usedTitle);
          existing.setAttribute("data-ggpp-tooltip-pos", "above");
        }
        placeModelBadge(host, existing);
        return;
      }
      const badge = h(
        "span",
        { class: BADGE_CLASS, "data-ggpp-tooltip": usedTitle, "data-ggpp-tooltip-pos": "above" },
        text,
      );
      placeModelBadge(host, badge);
    };

    const syncAll = () => {
      for (const el of gemini.qa(gemini.SEL.modelResponse)) syncOne(el);
    };

    ctx.on("gemini:send", () => {
      activePickerModel = readPickerModel();
      activePickerConvId = gemini.route().conversationId;
    });

    ctx.on("gemini:generating", (on: boolean) => {
      if (on) {
        activePickerModel = readPickerModel() ?? activePickerModel;
        activePickerConvId = gemini.route().conversationId;
        syncAll();
        return;
      }
      const curConvId = gemini.route().conversationId;
      const sameConv =
        activePickerConvId === curConvId || (activePickerConvId === null && !!curConvId);
      if (activePickerModel && sameConv) {
        for (const el of latestTurnModelResponses()) {
          recordInferredForResponse(el, activePickerModel);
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
          attributeFilter: ["id", "data-model-response-turn-id", "data-response-id", "data-message-id", "data-turn-id"],
        });
        return () => {
          clearTimeout(timer);
          mo.disconnect();
          inferredByElement.delete(response);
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
        when: (c) => !!ctx.settings.showInMenu && !!labelFor(c.message, "used", true, true),
        label: (c) => labelFor(c.message, "used", true, true) ?? "",
      }),
    );

    syncAll();
  },
} satisfies Parameters<typeof definePlugin>[0];

export default definePlugin(responseModelDef);
