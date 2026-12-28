import { definePlugin } from "../../shims/types";
import { h, isEditable } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { truncate } from "../../../../src/lib/text";
import type { GeminiApi, Message } from "../gemini";
import type { BetterMentionsApi } from "../betterMentions";
import type { ConnectorIconsApi } from "../connectorIcons";
import { BUILTIN_CONNECTOR_NAMES, resolveConnectorIcon, type ResolvedConnectorIcon } from "../connectorIcons/registry";
import { renderResolvedConnectorIcon } from "../connectorIcons/render";
import { extractConnectorsFromDom } from "../autoConnectConnector";
import { CANVAS_WINDOW_SELECTOR, FOREIGN_TIMELINE_SELECTOR, IMMERSIVE_HOST_SELECTOR, foreignTimelineHideCss, immersiveChromeHideCss, isImmersiveOpen, liveNavigatorIndex, looksLikeCanvasCloseControl, shouldHideRailForImmersive, type ImmersiveChipSignal } from "../gemini/taskLayout";
import { buildNavRowSegments, computeNavRailLayout, filterNavMessages, isPermissionWaitText, navLabelText, type NavLabelSegment } from "./navItems";

/**
 * A Notion-style outline of the conversation: a tick rail at the right edge of
 * the chat with one tick per message, a hover list of every message, and
 * ↑ / ↓ / Home / End to jump between messages.
 */

export interface NavigatorApi {
  /** Jump to a message element (user-query or model-response). */
  jump(el: HTMLElement): void;
  /** Mark extra classes on ticks (used by MessageStars). */
  setMarks(marks: Set<HTMLElement>): void;
}

const READ_LINE = 0.28;
const LOCK_MS = 1000;
const TOP_OFFSET = 72;

export default definePlugin({
  id: "betterNavigator",
  name: "BetterNavigator",
  description: "An outline rail for long chats: hover to see every message, click or use ↑ / ↓ to jump.",
  tags: ["Navigation"],
  icon: I.scroll,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-12-08",
  dependencies: ["gemini"],
  settings: {
    showAssistant: { type: "boolean", label: "Show replies", description: "List Gemini's replies in the outline, not only your messages.", default: true },
    jumpEffect: {
      type: "select",
      label: "Jump effect",
      description: "Highlight the message after jumping to it.",
      default: "border",
      options: [
        { value: "border", label: "Highlight border" },
        { value: "none", label: "None" },
      ],
    },
    keyboard: { type: "boolean", label: "Keyboard navigation", description: "↑ / ↓ / Home / End jump between messages when the message box is not focused; Ctrl/⌘ + ↑ / ↓ go to the top or bottom.", default: true },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    let items: Message[] = [];
    let current = -1;
    let currentEl: HTMLElement | null = null;
    let lockUntil = 0;
    let marks = new Set<HTMLElement>();
    const labels = new WeakMap<HTMLElement, { raw: string; out: string }>();
    const rowSegCache = new WeakMap<
      HTMLElement,
      { raw: string; domTextLen: number; chipCount: number; rev: number; parsed: { segments: NavLabelSegment[]; overflowIcons: number; plainLabel: string } }
    >();

    ctx.css(`
      .ggpp-nav-rail {
        position: fixed; z-index: 900; box-sizing: border-box; display: flex; flex-direction: column; justify-content: center; align-items: flex-end;
        width: 2.5rem; transform: translateY(-50%);
      }
      .ggpp-nav-rail *, .ggpp-nav-rail *::before, .ggpp-nav-rail *::after { box-sizing: border-box; }
      .ggpp-nav-rail[hidden] { display: none; }
      body:has(#ggpp-layer .ggpp-backdrop, .ggpp-rt-overlay, :is([data-base-ui-portal], [data-floating-ui-portal]) :is([role="dialog"][aria-modal="true"], [role="alertdialog"]):not([hidden]):not([data-closed]), .cdk-overlay-container :is(mat-dialog-container, [role="dialog"], [role="alertdialog"]), dialog[open]) .ggpp-nav-rail { opacity: 0 !important; visibility: hidden !important; pointer-events: none !important; }
      ${foreignTimelineHideCss()} { display: none !important; }
      ${immersiveChromeHideCss()} { display: none !important; }
      .ggpp-nav-tick { all: unset; box-sizing: border-box; display: flex; justify-content: flex-end; align-items: center; width: 2.5rem; height: var(--ggpp-tick-h, .75rem); cursor: pointer; flex: none; }
      .ggpp-nav-tick::after { content: ""; height: 1px; width: .375rem; background: var(--ggpp-fg-3); transition: width .15s, background .15s; }
      .ggpp-nav-tick[data-role="model"]::after { width: .75rem; }
      .ggpp-nav-tick.ggpp-cur::after { width: 1rem; height: 2px; background: var(--ggpp-accent); }
      .ggpp-nav-tick.ggpp-live::after { background: none; border-top: 1px dashed var(--ggpp-fg-2); }
      .ggpp-nav-tick.ggpp-marked::after { background: #ff7a17; height: 2px; }
      .ggpp-nav-tick:focus-visible { outline: 2px solid var(--ggpp-accent); }
      .ggpp-nav-rail::before { content: ""; position: absolute; top: -1rem; bottom: -1rem; left: -0.75rem; width: 0.75rem; pointer-events: none; }
      .ggpp-nav-rail:hover::before, .ggpp-nav-rail:focus-within::before, .ggpp-nav-rail.ggpp-open::before { pointer-events: auto; }
      .ggpp-nav-rail.ggpp-nav-compact { width: 0.875rem; padding-right: 1px; opacity: .55; transition: opacity .15s; }
      .ggpp-nav-rail.ggpp-nav-compact:hover, .ggpp-nav-rail.ggpp-nav-compact:focus-within, .ggpp-nav-rail.ggpp-nav-compact.ggpp-open { opacity: 1; }
      .ggpp-nav-rail.ggpp-nav-compact::before { left: -0.375rem; width: 0.375rem; }
      .ggpp-nav-rail.ggpp-nav-compact .ggpp-nav-tick { width: 0.875rem; }
      .ggpp-nav-rail.ggpp-nav-compact .ggpp-nav-tick::after { width: .25rem; }
      .ggpp-nav-rail.ggpp-nav-compact .ggpp-nav-tick[data-role="model"]::after { width: .4375rem; }
      .ggpp-nav-rail.ggpp-nav-compact .ggpp-nav-tick.ggpp-cur::after { width: .625rem; }
      .ggpp-nav-rail.ggpp-nav-compact .ggpp-nav-menu { right: 1.05rem; width: min(16.5rem, calc(100vw - 2rem)); max-height: min(62vh, calc(100vh - 7rem)); }
      .ggpp-nav-menu {
        position: absolute; right: 2.75rem; top: 50%; width: min(18rem, calc(100vw - 4rem)); max-height: 70vh; overflow-y: auto; overflow-x: hidden;
        padding: 8px; border-radius: 12px; background: var(--ggpp-surface); color: var(--ggpp-fg); box-shadow: var(--ggpp-shadow);
        font: 13px/18px var(--ggpp-font); opacity: 0; pointer-events: none; transform: translate(6px, -50%); transition: opacity .2s, transform .2s;
      }
      .ggpp-nav-rail:hover .ggpp-nav-menu, .ggpp-nav-rail:focus-within .ggpp-nav-menu, .ggpp-nav-rail.ggpp-open .ggpp-nav-menu { opacity: 1; pointer-events: auto; transform: translate(0, -50%); }
      .ggpp-nav-head { padding: 2px 8px 6px; color: var(--ggpp-fg-3); font-variant-numeric: tabular-nums; }
      .ggpp-nav-row { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 8px; width: 100%; padding: 5px 8px; border-radius: 8px; border: 1px solid transparent; cursor: pointer; }
      .ggpp-nav-row:hover, .ggpp-nav-row.ggpp-aim { background: var(--ggpp-hover); }
      .ggpp-nav-row.ggpp-cur { border-color: var(--ggpp-accent); }
      .ggpp-nav-row > span:first-child { flex: none; line-height: 1; }
      .ggpp-nav-row > span:last-child { flex: 1; min-width: 0; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ggpp-nav-ci {
        display: inline-flex; align-items: center; justify-content: center;
        width: 16px; height: 16px; margin-right: 4px; border-radius: 4px;
        vertical-align: -3px; line-height: 1;
        color: var(--ggpp-ci-color, var(--ggpp-fg-2));
        background: color-mix(in srgb, var(--ggpp-ci-color, currentColor) 12%, transparent);
      }
      .ggpp-nav-ci[data-after-text="1"] { margin-left: 3px; }
      .ggpp-nav-ci:last-child { margin-right: 0; }
      .ggpp-nav-ci > img, .ggpp-nav-ci > svg { width: 13px; height: 13px; display: block; object-fit: contain; }
      :where(body.dark-theme, html.dark-theme, :root[data-ggpp-theme="dark"], html[data-color-scheme="dark"], [data-root-style="dark"])
        .ggpp-nav-ci img.ggpp-ci-icon-adaptive { filter: invert(1) hue-rotate(180deg); }
      .ggpp-nav-ci-more {
        display: inline-flex; align-items: center; justify-content: center;
        height: 15px; padding: 0 4px; margin-right: 4px; border-radius: 4px;
        font-size: 11px; line-height: 1; color: var(--ggpp-fg-2); background: var(--ggpp-hover); vertical-align: -1px;
      }
      .ggpp-nav-flash { outline: 2px solid var(--ggpp-accent) !important; outline-offset: 4px; border-radius: 12px; transition: outline-color .3s; }
      @media (prefers-reduced-motion: reduce) {
        .ggpp-nav-tick::after, .ggpp-nav-menu { transition: none; }
        .ggpp-nav-flash { outline: none !important; background: color-mix(in srgb, var(--ggpp-accent) 12%, transparent); }
      }
    `);

    const head = h("div", { class: "ggpp-nav-head" });
    const list = h("div", { role: "list" });
    const menu = h("div", { class: "ggpp-nav-menu" }, head, list);
    const ticks = h("div", { style: { display: "contents" } });
    const rail = h("nav", { class: "ggpp-nav-rail", "aria-label": "Conversation outline", hidden: true }, ticks, menu);
    document.body.append(rail);
    ctx.cleanup(() => rail.remove());

    function renderRowLabel(m: Message): { labelEl: HTMLElement; ariaLabel: string } {
      const ci = ctx.tryUse?.<ConnectorIconsApi>("connectorIcons");
      const bm = ctx.tryUse?.<BetterMentionsApi>("betterMentions");
      if (ci && ci.isEnabled?.() === false) {
        const plain = label(m);
        return { labelEl: h("span", { class: "ggpp-nav-label" }, plain), ariaLabel: plain };
      }
      const isStreamingModel = m.role === "model" && gemini.isGenerating();
      const rev = (ci?.getRevision?.() ?? 0) * 2 + (ci ? 1 : 0);
      const domTextLen = m.el?.textContent?.length ?? 0;
      const chipCount =
        typeof m.el?.querySelectorAll === "function"
          ? m.el.querySelectorAll(
              "[data-ggpp-ci-name], .ggpp-ci-badge, [data-at-mention-chip], [data-mention-tool-name], .query-mention-chip, [data-mention-name], .mention-chip",
            ).length
          : 0;
      let parsed = !isStreamingModel ? rowSegCache.get(m.el) : undefined;
      if (
        !parsed ||
        parsed.raw !== m.text ||
        parsed.domTextLen !== domTextLen ||
        parsed.chipCount !== chipCount ||
        parsed.rev !== rev
      ) {
        const fallbackKnown = ci?.getKnownConnectors?.() ?? [
          ...BUILTIN_CONNECTOR_NAMES,
          ...extractConnectorsFromDom(document),
        ];
        const built = buildNavRowSegments(m, {
          knownConnectors: fallbackKnown,
          maxChars: 61,
          maxIcons: 6,
          generating: gemini.isGenerating(),
        });
        parsed = { raw: m.text, domTextLen, chipCount, rev, parsed: built };
        if (!isStreamingModel) rowSegCache.set(m.el, parsed);
      }
      const { segments, overflowIcons, plainLabel } = parsed.parsed;
      if (!segments.some((s) => s.type === "connector")) {
        const plain = segments.map((s) => (s.type === "text" ? s.text : s.raw)).join(" ") || label(m);
        return { labelEl: h("span", { class: "ggpp-nav-label" }, plain), ariaLabel: plain };
      }
      const fallbackLookup = !ci
        ? {
            getCustomIcon: bm?.getCustomIcon ? (name: string) => bm.getCustomIcon(name) : undefined,
            customIcons: bm?.listCustomIcons?.(),
            getNativeIconUrl: bm?.getNativeIconUrl ? (name: string) => bm.getNativeIconUrl?.(name) ?? null : undefined,
            isDark: (() => {
              try {
                return gemini.theme() === "dark";
              } catch {
                return false;
              }
            })(),
          }
        : undefined;
      const children: (Node | string)[] = [];
      let prevWasText = false;
      let insertedOverflow = false;
      for (let idx = 0; idx < segments.length; idx++) {
        const seg = segments[idx]!;
        if (seg.type === "text") {
          children.push(prevWasText ? ` ${seg.text}` : seg.text);
          prevWasText = true;
          continue;
        }
        const resolved: ResolvedConnectorIcon | undefined = ci?.resolveIcon
          ? ci.resolveIcon(seg.name, seg.toolId)
          : resolveConnectorIcon(seg.name, fallbackLookup);
        const iconNode =
          (ci?.renderIcon
            ? ci.renderIcon(seg.name, { size: 13, toolId: seg.toolId })
            : resolved
              ? renderResolvedConnectorIcon(resolved, { size: 13, adaptiveClass: "ggpp-ci-icon-adaptive" })
              : null) ?? null;
        if (!iconNode) {
          children.push(prevWasText ? ` ${seg.name}` : seg.name);
          prevWasText = true;
          continue;
        }
        const badge = h(
          "span",
          {
            class: "ggpp-nav-ci",
            dataset: {
              connector: seg.name,
              ...(prevWasText ? { afterText: "1" } : {}),
            },
            title: `@${seg.name}`,
            "aria-hidden": "true",
            style: resolved?.color ? `--ggpp-ci-color: ${resolved.color}` : undefined,
          },
          iconNode,
        );
        if (iconNode.tagName === "IMG") {
          iconNode.addEventListener(
            "error",
            () => {
              if (badge.isConnected) badge.replaceWith(document.createTextNode(seg.name));
            },
            { once: true },
          );
        }
        children.push(badge);
        prevWasText = false;
        const nextIsConnector = segments[idx + 1]?.type === "connector";
        if (!insertedOverflow && overflowIcons > 0 && !nextIsConnector) {
          children.push(
            h("span", { class: "ggpp-nav-ci-more", "aria-hidden": "true" }, `+${overflowIcons}`),
          );
          insertedOverflow = true;
        }
      }
      if (!insertedOverflow && overflowIcons > 0) {
        children.push(h("span", { class: "ggpp-nav-ci-more", "aria-hidden": "true" }, `+${overflowIcons}`));
      }
      return {
        labelEl: h("span", { class: "ggpp-nav-label" }, ...children),
        ariaLabel: plainLabel,
      };
    }

    function label(m: Message) {
      const cached = labels.get(m.el);
      if (cached && cached.raw === m.text && !(m.role === "model" && gemini.isGenerating())) return cached.out;
      let text = navLabelText(m.text);
      const isFallback = !text;
      if (!text) text = m.el.querySelector("img") ? "Image" : m.el.querySelector("uploader-file-preview, .file-preview-container *, [data-testid*='file-preview' i], [data-testid*='attachment' i]") ? "Attachment" : m.role === "model" && gemini.isGenerating() ? "Writing…" : "…";
      const out = truncate(text, 61);
      if (!isFallback || out === "Image" || out === "Attachment") {
        labels.set(m.el, { raw: m.text, out });
      }
      return out;
    }

    function collect(): Message[] {
      const all = gemini.messages();
      items = filterNavMessages(all, { showAssistant: ctx.settings.showAssistant, generating: gemini.isGenerating() });
      return all;
    }

    function hostOpenSignal(el: HTMLElement): ImmersiveChipSignal {
      const r = el.getBoundingClientRect();
      const preview = el.tagName.toLowerCase() === "inline-preview" ? el : el.querySelector("inline-preview");
      const pr = preview instanceof HTMLElement ? preview.getBoundingClientRect() : null;
      const hasCloseControl = [...el.querySelectorAll<HTMLElement>("button, [role='button']")].some((btn) => {
        const br = btn.getBoundingClientRect();
        if (br.width < 1 || br.height < 1) return false;
        return looksLikeCanvasCloseControl(`${btn.getAttribute("aria-label") ?? ""} ${btn.innerText ?? ""}`);
      });
      return {
        hasInlinePreview: !!pr && pr.width > 0 && pr.height > 0,
        hasCloseControl,
        rect: { width: r.width, height: r.height, top: r.top, bottom: r.bottom, left: r.left, right: r.right },
      };
    }

    function collectImmersiveChips(): ImmersiveChipSignal[] {
      return gemini.qa(gemini.SEL.immersiveHost ?? IMMERSIVE_HOST_SELECTOR).map(hostOpenSignal);
    }

    function immersiveOpen(chips = collectImmersiveChips()) {
      const chatWindow = gemini.q(gemini.SEL.chatWindow);
      return isImmersiveOpen({
        chatWindowHasCanvasStyling: !!gemini.q(gemini.SEL.canvasWindow ?? CANVAS_WINDOW_SELECTOR) || !!chatWindow?.classList.contains("lm-canvas-styling"),
        chips,
        viewportHeight: innerHeight,
      });
    }

    function railBlockedByImmersive(chips = collectImmersiveChips()) {
      const scroller = gemini.scroller();
      if (!scroller) return immersiveOpen(chips);
      const r = scroller.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return true;
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const composer = gemini.composer()?.getBoundingClientRect();
      const bottom = composer && composer.top > r.top ? composer.top : r.bottom;
      const left = r.right - 2.5 * rem - 0.75 * rem;
      return shouldHideRailForImmersive({
        railRect: { left, right: left + 2.5 * rem, top: Math.max(r.top, 0), bottom },
        chips,
        viewportHeight: innerHeight,
      });
    }

    function syncImmersiveClass(chips = collectImmersiveChips()) {
      const open = immersiveOpen(chips);
      document.documentElement.classList.toggle("ggpp-immersive-open", open);
      document.body?.classList.toggle("ggpp-immersive-open", open);
      return open;
    }

    function render() {
      const allMessages = collect();
      syncObservedScroller();
      if (currentEl) {
        const found = items.findIndex((m) => m.el === currentEl);
        if (found >= 0) current = found;
        else if (current >= items.length) current = items.length - 1;
      } else if (current >= items.length) {
        current = items.length - 1;
      }
      const chips = collectImmersiveChips();
      syncImmersiveClass(chips);
      hiddenByViewport = false;
      rail.hidden = items.length < 2 || railBlockedByImmersive(chips);
      if (rail.hidden) return;
      const waiting = allMessages.some((m) => isPermissionWaitText(m.text));
      const liveIdx = liveNavigatorIndex(items.length, gemini.isGenerating() && !waiting);
      const live = liveIdx >= 0 ? items[liveIdx] : undefined;
      ticks.replaceChildren(
        ...items.map((m, i) =>
          h("button", {
            class: `ggpp-nav-tick${i === current ? " ggpp-cur" : ""}${m === live ? " ggpp-live" : ""}${marks.has(m.el) ? " ggpp-marked" : ""}`,
            type: "button",
            dataset: { role: m.role, i: String(i) },
            "aria-label": `Go to message ${i + 1} of ${items.length}`,
            onclick: () => jumpIndex(i),
            onmouseenter: () => aim(i),
          }),
        ),
      );
      list.replaceChildren(
        ...items.map((m, i) => {
          const { labelEl, ariaLabel } = renderRowLabel(m);
          return h(
            "button",
            {
              class: `ggpp-nav-row${i === current ? " ggpp-cur" : ""}`,
              type: "button",
              role: "listitem",
              "aria-label": ariaLabel,
              dataset: { i: String(i) },
              onclick: () => jumpIndex(i),
            },
            h("span", { "aria-hidden": "true" }, m.role === "user" ? "❓" : "🤖"),
            labelEl,
          );
        }),
      );
      head.textContent = `${Math.max(current, 0) + 1} / ${items.length}`;
      place();
    }

    let hiddenByViewport = false;

    function place() {
      if (items.length < 2) {
        hiddenByViewport = false;
        rail.hidden = true;
        return;
      }
      const chips = collectImmersiveChips();
      syncImmersiveClass(chips);
      if (railBlockedByImmersive(chips)) {
        hiddenByViewport = false;
        rail.hidden = true;
        return;
      }
      if (rail.hidden && !hiddenByViewport) {
        render();
        return;
      }
      const scroller = gemini.scroller();
      syncObservedScroller(scroller);
      if (!scroller) return;
      const r = scroller.getBoundingClientRect();
      const innerWidthPx = scroller.clientWidth > 0 ? Math.min(r.width, scroller.clientWidth) : r.width;
      const innerRight = r.left + innerWidthPx;
      const composer = gemini.composer()?.getBoundingClientRect();
      const bottom = composer && composer.top > r.top ? composer.top : r.bottom;
      const height = bottom - Math.max(r.top, 0);
      const per = items.length > 16 ? 0.45 : 0.75;
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const fit = Math.max(2, Math.min(per * rem, (height - 32) / items.length));
      rail.dataset.ticks = String(items.length);
      rail.style.setProperty("--ggpp-tick-h", `${fit}px`);
      let contentRight: number | null = null;
      for (const it of items) {
        const mr = it.el.getBoundingClientRect();
        if (mr.width > 0 && mr.bottom > 0 && mr.top < (innerHeight || 9999)) {
          contentRight = contentRight == null ? mr.right : Math.max(contentRight, mr.right);
        }
      }
      const layout = computeNavRailLayout({
        scrollerRight: innerRight,
        scrollerWidth: innerWidthPx,
        contentRight,
        rem,
      });
      rail.classList.toggle("ggpp-nav-compact", layout.compact);
      if (layout.hidden) {
        hiddenByViewport = true;
        rail.hidden = true;
        return;
      }
      if (hiddenByViewport) {
        hiddenByViewport = false;
        rail.hidden = false;
        if (ticks.childElementCount !== items.length) {
          render();
          return;
        }
      }
      if (rail.hidden) return;
      let left = layout.left;
      const railW = layout.width;
      // Other extensions (e.g. Gemini Voyager's timeline) put their own rail at the same edge; sit beside it.
      for (const other of document.querySelectorAll<HTMLElement>(".gemini-timeline-bar, [class*='timeline-bar']")) {
        if (rail.contains(other)) continue;
        const o = other.getBoundingClientRect();
        if (o.width && o.left < left + railW && o.right > left) left = Math.max(0, o.left - railW - 8);
      }
      rail.style.left = `${left}px`;
      // Keep every tick on screen: clamp the centred rail inside the visible chat area.
      const total = fit * items.length;
      const lo = Math.max(r.top, 0) + total / 2 + 8;
      const hi = Math.min(bottom, innerHeight || bottom) - total / 2 - 8;
      rail.style.top = `${Math.min(Math.max((Math.max(r.top, 0) + bottom) / 2, lo), Math.max(lo, hi))}px`;
    }

    function aim(i: number) {
      list.querySelector(".ggpp-aim")?.classList.remove("ggpp-aim");
      const row = list.children[i] as HTMLElement | undefined;
      row?.classList.add("ggpp-aim");
      row?.scrollIntoView({ block: "nearest" });
    }

    function setCurrent(i: number) {
      currentEl = items[i]?.el ?? null;
      if (i === current) return;
      current = i;
      ticks.querySelector(".ggpp-cur")?.classList.remove("ggpp-cur");
      list.querySelector(".ggpp-cur")?.classList.remove("ggpp-cur");
      ticks.children[i]?.classList.add("ggpp-cur");
      list.children[i]?.classList.add("ggpp-cur");
      head.textContent = `${i + 1} / ${items.length}`;
    }

    function track() {
      if (Date.now() < lockUntil || !items.length) return;
      const scroller = gemini.scroller();
      if (!scroller) return;
      if (scroller.scrollTop <= 4) return setCurrent(0);
      if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 8) return setCurrent(items.length - 1);
      const r = scroller.getBoundingClientRect();
      const line = r.top + r.height * READ_LINE;
      let idx = 0;
      items.forEach((m, i) => {
        if (m.el.getBoundingClientRect().top <= line) idx = i;
      });
      setCurrent(idx);
    }

    function flash(el: HTMLElement) {
      if (ctx.settings.jumpEffect === "none") return;
      const target = el.querySelector<HTMLElement>(".user-query-bubble-with-background, [data-testid='user-prompt-bubble'], .markdown-main-panel, [data-model-response-turn-id]") ?? el;
      target.classList.add("ggpp-nav-flash");
      const ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1000 : 2000;
      ctx.setTimeout(() => target.classList.remove("ggpp-nav-flash"), ms);
    }

    function jump(el: HTMLElement) {
      const scroller = gemini.scroller();
      if (!scroller || !el.isConnected) return;
      const i = items.findIndex((m) => m.el === el);
      if (i >= 0) setCurrent(i);
      lockUntil = Date.now() + LOCK_MS;
      // Let the browser do the scrolling: Gemini's history scroller may be laid out bottom-up, which
      // breaks manual scrollTop arithmetic. Short messages are centred, tall ones start near the top.
      const go = () => {
        const sr = scroller.getBoundingClientRect();
        const tall = el.getBoundingClientRect().height > sr.height * 0.6;
        el.scrollIntoView({ block: tall ? "start" : "center", behavior: "auto" });
        if (tall) {
          const delta = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - TOP_OFFSET;
          if (Math.abs(delta) > 16) scroller.scrollBy({ top: delta });
        }
      };
      go();
      // Images and lazy content can shift layout right after the jump.
      ctx.setTimeout(go, 120);
      ctx.setTimeout(go, 400);
      flash(el);
    }
    const jumpIndex = (i: number) => items[i] && jump(items[i].el);

    let placeRaf = 0;
    const schedulePlace = () => {
      if (placeRaf || document.hidden) return;
      placeRaf = requestAnimationFrame(() => {
        placeRaf = 0;
        place();
      });
    };
    ctx.cleanup(() => {
      if (placeRaf) cancelAnimationFrame(placeRaf);
    });

    let observedScroller: HTMLElement | null = null;
    const resizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => schedulePlace()) : null;
    const syncObservedScroller = (scroller: HTMLElement | null = gemini.scroller()) => {
      if (!resizeObserver || scroller === observedScroller) return;
      if (observedScroller) resizeObserver.unobserve(observedScroller);
      observedScroller = scroller;
      if (scroller) resizeObserver.observe(scroller);
    };
    ctx.cleanup(() => {
      resizeObserver?.disconnect();
      observedScroller = null;
    });

    let pendingRender = false;
    const scheduleRender = () => {
      if (pendingRender) return;
      pendingRender = true;
      ctx.setTimeout(() => {
        pendingRender = false;
        render();
        track();
      }, 150);
    };
    ctx.cleanup(() => {
      document.documentElement.classList.remove("ggpp-immersive-open");
      document.body?.classList.remove("ggpp-immersive-open");
    });
    ctx.cleanup(gemini.watch(`${gemini.SEL.userQuery}, ${gemini.SEL.modelResponse}, ${gemini.SEL.conversationTurn}, ${IMMERSIVE_HOST_SELECTOR}, ${CANVAS_WINDOW_SELECTOR}, ${FOREIGN_TIMELINE_SELECTOR}`, () => { scheduleRender(); return scheduleRender; }));
    ctx.on("settings:betterNavigator", scheduleRender);
    ctx.on("settings:connectorIcons", scheduleRender);
    ctx.on("connectorIcons:updated", scheduleRender);
    ctx.on("betterMentions:icons-changed", scheduleRender);
    ctx.on("gemini:route", () => {
      current = -1;
      currentEl = null;
      syncObservedScroller();
      scheduleRender();
    });
    ctx.on("gemini:generating", scheduleRender);
    ctx.on("gemini:response-end", () => ctx.setTimeout(() => { render(); track(); }, 300));
    let trackRaf = false;
    const scheduleTrack = () => {
      if (trackRaf) return;
      trackRaf = true;
      requestAnimationFrame(() => {
        trackRaf = false;
        track();
      });
    };
    document.addEventListener(
      "scroll",
      (e) => {
        const t = e.target;
        if (t !== document && t !== document.documentElement && t !== document.body && t !== gemini.scroller()) return;
        scheduleTrack();
      },
      { capture: true, passive: true, signal: ctx.signal },
    );
    window.addEventListener("resize", schedulePlace, { signal: ctx.signal });

    async function toEdge(top: boolean) {
      const scroller = gemini.scroller();
      if (!scroller) return;
      let cancelled = false;
      const cancel = () => (cancelled = true);
      for (const ev of ["wheel", "pointerdown", "touchstart"]) scroller.addEventListener(ev, cancel, { once: true, passive: true });
      const edgeNode = () => {
        const turns = gemini.qa(gemini.SEL.conversationTurn);
        return top ? (turns[0] ?? null) : (turns[turns.length - 1] ?? null);
      };
      // Gemini virtualizes turns in both directions; keep scrolling until neither scrollHeight nor the edge turn changes.
      for (let tries = 0; tries < 40 && !cancelled; tries++) {
        const beforeH = scroller.scrollHeight;
        const beforeEdge = edgeNode();
        scroller.scrollTop = top ? 0 : scroller.scrollHeight;
        await new Promise((r) => setTimeout(r, 380));
        if (scroller.scrollHeight === beforeH && edgeNode() === beforeEdge) break;
      }
      if (!cancelled && !top) scroller.scrollTop = scroller.scrollHeight;
      track();
    }

    const MODAL_GUARD_SEL =
      '#ggpp-layer .ggpp-backdrop, .ggpp-rt-overlay, [role="dialog"][aria-modal="true"]:not([hidden]):not([data-closed]), [role="alertdialog"]:not([hidden]):not([data-closed]), .cdk-overlay-container :is(mat-dialog-container, [role="dialog"], [role="alertdialog"]), dialog[open]';

    document.addEventListener(
      "pointerdown",
      (e) => {
        if (rail.classList.contains("ggpp-open") && !rail.contains(e.target as Node)) {
          rail.classList.remove("ggpp-open");
        }
      },
      { capture: true, signal: ctx.signal },
    );
    window.addEventListener("ggpp:modal-open", () => rail.classList.remove("ggpp-open"), { signal: ctx.signal });

    document.addEventListener(
      "keydown",
      (e) => {
        if (!ctx.settings.keyboard || rail.hidden || isEditable(e.target) || e.isComposing) return;
        if (document.querySelector(MODAL_GUARD_SEL)) return;
        if (e.key === "Escape") {
          rail.classList.remove("ggpp-open");
          return;
        }
        if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
          e.preventDefault();
          void toEdge(e.key === "ArrowUp");
          return;
        }
        if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
        const map: Record<string, number> = { ArrowUp: current - 1, ArrowDown: current + 1, Home: 0, End: items.length - 1 };
        if (!(e.key in map)) return;
        const i = Math.min(items.length - 1, Math.max(0, map[e.key]));
        e.preventDefault();
        jumpIndex(i);
        aim(i);
      },
      { signal: ctx.signal },
    );

    function syncMarkClasses() {
      const count = Math.min(items.length, ticks.children.length);
      for (let i = 0; i < count; i++) {
        ticks.children[i].classList.toggle("ggpp-marked", marks.has(items[i].el));
      }
    }

    ctx.provide("navigator", {
      jump,
      setMarks(m) {
        marks = m;
        syncMarkClasses();
      },
    } satisfies NavigatorApi);
    render();
  },
});
