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
import { CANVAS_WINDOW_SELECTOR, FOREIGN_TIMELINE_SELECTOR, IMMERSIVE_HOST_SELECTOR, chipLooksOpenFromDom, foreignTimelineHideCss, immersiveChromeHideCss, isImmersiveOpen, liveNavigatorIndex, looksLikeCanvasCloseControl, rectsOverlap, shouldHideRailForImmersive, type ImmersiveChipSignal } from "../gemini/taskLayout";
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
      body.ggpp-immersive-open[data-ggpp-composer-clear="1"] .ggpp-q:not([hidden]) { display: block !important; }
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
        vertical-align: middle; position: relative; top: -1px; line-height: 1;
        flex: none; contain: layout paint;
        color: var(--ggpp-ci-color, var(--ggpp-fg-2));
        background: color-mix(in srgb, var(--ggpp-ci-color, currentColor) 12%, transparent);
      }
      .ggpp-nav-ci[data-after-text="1"] { margin-left: 3px; }
      .ggpp-nav-ci > img, .ggpp-nav-ci > svg { width: 13px; height: 13px; display: block; object-fit: contain; pointer-events: none; }
      :where(body.dark-theme, html.dark-theme, :root[data-ggpp-theme="dark"], html[data-color-scheme="dark"], [data-root-style="dark"])
        .ggpp-nav-ci img.ggpp-ci-icon-adaptive { filter: invert(1) hue-rotate(180deg); }
      .ggpp-nav-ci-more {
        display: inline-flex; align-items: center; justify-content: center;
        height: 15px; padding: 0 4px; margin-right: 4px; border-radius: 4px;
        font-size: 11px; line-height: 1; color: var(--ggpp-fg-2); background: var(--ggpp-hover);
        vertical-align: middle; position: relative; top: -1px; contain: layout paint;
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

    interface NavRowDomEntry {
      tickEl: HTMLButtonElement;
      rowEl: HTMLButtonElement;
      roleGlyphEl: HTMLSpanElement;
      labelEl: HTMLSpanElement;
      iconPool: Map<string, { badge: HTMLSpanElement; renderSig: string }>;
      labelSig: string;
      ariaLabel: string;
    }
    const rowDomByEl = new WeakMap<HTMLElement, NavRowDomEntry>();
    const pinnedThinkingConnectors = new WeakMap<HTMLElement, Array<{ name: string; toolId?: string }>>();

    function reconcileContainerChildren(container: HTMLElement, desired: readonly HTMLElement[]) {
      let cursor: ChildNode | null = container.firstChild;
      for (let i = 0; i < desired.length; i++) {
        const want = desired[i]!;
        if (cursor === want) {
          cursor = cursor.nextSibling;
          continue;
        }
        container.insertBefore(want, cursor);
      }
      while (cursor) {
        const next = cursor.nextSibling;
        container.removeChild(cursor);
        cursor = next;
      }
    }

    function computeResolvedIconSig(resolved: ResolvedConnectorIcon | undefined): string {
      if (!resolved) return "none";
      if (resolved.kind === "url") return `url:${resolved.url}:${resolved.adaptive ? 1 : 0}:${resolved.color}`;
      if (resolved.kind === "emoji") return `emoji:${resolved.emoji}:${resolved.color}`;
      if (resolved.kind === "preset") return `preset:${resolved.presetId}:${resolved.color}`;
      return `svg:${resolved.spec.id}:${resolved.color}`;
    }

    function syncRowLabelInPlace(m: Message, entry: NavRowDomEntry): string {
      const ci = ctx.tryUse?.<ConnectorIconsApi>("connectorIcons");
      const bm = ctx.tryUse?.<BetterMentionsApi>("betterMentions");
      if (ci && ci.isEnabled?.() === false) {
        const plain = label(m);
        const plainSig = `plain:${plain}`;
        if (entry.labelSig !== plainSig) {
          entry.labelSig = plainSig;
          entry.labelEl.textContent = plain;
        }
        entry.ariaLabel = plain;
        return plain;
      }
      const isStreamingModel = m.role === "model" && gemini.isGenerating();
      const rev = (ci?.getRevision?.() ?? 0) * 2 + (ci ? 1 : 0);
      const domTextLen = m.el?.textContent?.length ?? 0;
      const chipCount =
        typeof m.el?.querySelectorAll === "function"
          ? m.el.querySelectorAll(
              "[data-ggpp-ci-name], .ggpp-ci-badge, [data-at-mention-chip], [data-mention-tool-name], .query-mention-chip, [data-mention-name], .mention-chip, .inline-chip, [data-chip-raw-text]",
            ).length
          : 0;
      let parsed = rowSegCache.get(m.el);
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
        rowSegCache.set(m.el, parsed);
      }

      let { segments, overflowIcons, plainLabel } = parsed.parsed;

      // While a model response is streaming in its rolling `spark-thinking-steps-window` ticker (before final
      // `message-content .markdown` mounts), pin seen connector icons cleanly at the front of the row so
      // scrolling 2-line thought tickers never make connector icons pop in and out or jump mid-sentence!
      if (m.role === "model" && m.el) {
        const hasMountedMarkdown = Boolean(
          typeof m.el.querySelector === "function" &&
            (() => {
              const md = m.el.querySelector(
                "message-content .markdown-main-panel, message-content .markdown, [data-model-response-turn-id]",
              );
              return md && (md.textContent ?? "").trim().length > 0;
            })(),
        );
        if (!hasMountedMarkdown && isStreamingModel) {
          const seen = pinnedThinkingConnectors.get(m.el) ?? [];
          let seenChanged = false;
          for (const seg of segments) {
            if (seg.type !== "connector") continue;
            if (!seen.some((s) => s.name.toLowerCase() === seg.name.toLowerCase())) {
              seen.push({ name: seg.name, toolId: seg.toolId });
              seenChanged = true;
            }
          }
          if (seenChanged) pinnedThinkingConnectors.set(m.el, seen);
          if (seen.length > 0) {
            const proseParts = segments
              .filter((s): s is Extract<NavLabelSegment, { type: "text" }> => s.type === "text")
              .map((s) => s.text.trim())
              .filter(Boolean);
            const combinedProse = truncate(proseParts.join(" "), Math.max(12, 61 - Math.min(seen.length, 6) * 2));
            const pinnedConns: NavLabelSegment[] = seen.slice(0, 6).map((c) => ({
              type: "connector",
              name: c.name,
              toolId: c.toolId,
              raw: `@${c.name}`,
            }));
            overflowIcons = Math.max(0, seen.length - 6);
            segments = combinedProse ? [...pinnedConns, { type: "text", text: combinedProse }] : pinnedConns;
          }
        }
      }

      if (!segments.some((s) => s.type === "connector")) {
        const plain = segments.map((s) => (s.type === "text" ? s.text : s.raw)).join(" ") || label(m);
        const plainSig = `plain:${plain}`;
        if (entry.labelSig !== plainSig) {
          entry.labelSig = plainSig;
          entry.labelEl.textContent = plain;
        }
        entry.ariaLabel = plain;
        return plain;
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

      // Compute full deterministic signature before touching any DOM inside `entry.labelEl`
      const resolvedPerSeg: Array<ResolvedConnectorIcon | undefined> = segments.map((seg) =>
        seg.type === "connector"
          ? ci?.resolveIcon
            ? ci.resolveIcon(seg.name, seg.toolId)
            : resolveConnectorIcon(seg.name, fallbackLookup)
          : undefined,
      );
      const nextSig =
        `rich:${overflowIcons}:` +
        segments
          .map((seg, i) =>
            seg.type === "text"
              ? `T(${seg.text})`
              : `C(${seg.name}|${seg.toolId ?? ""}|${computeResolvedIconSig(resolvedPerSeg[i])})`,
          )
          .join(";");

      if (entry.labelSig === nextSig) {
        entry.ariaLabel = plainLabel;
        return plainLabel;
      }
      entry.labelSig = nextSig;

      const children: (Node | string)[] = [];
      let prevWasText = false;
      let insertedOverflow = false;
      const usedOccurrence = new Map<string, number>();

      for (let idx = 0; idx < segments.length; idx++) {
        const seg = segments[idx]!;
        if (seg.type === "text") {
          children.push(prevWasText ? ` ${seg.text}` : seg.text);
          prevWasText = true;
          continue;
        }
        const resolved = resolvedPerSeg[idx];
        const renderSig = computeResolvedIconSig(resolved);
        const baseKey = `${seg.name.toLowerCase()}::${seg.toolId ?? ""}`;
        const occ = usedOccurrence.get(baseKey) ?? 0;
        usedOccurrence.set(baseKey, occ + 1);
        const poolKey = `${baseKey}#${occ}`;

        let cached = entry.iconPool.get(poolKey);
        if (!cached || cached.renderSig !== renderSig) {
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
              dataset: { connector: seg.name },
              title: `@${seg.name}`,
              "aria-hidden": "true",
              style: resolved?.color ? `--ggpp-ci-color: ${resolved.color}` : undefined,
            },
            iconNode,
          ) as HTMLSpanElement;
          if (iconNode.tagName === "IMG") {
            iconNode.addEventListener(
              "error",
              () => {
                entry.iconPool.delete(poolKey);
                entry.labelSig = "";
                if (badge.isConnected) badge.replaceWith(document.createTextNode(seg.name));
              },
              { once: true },
            );
          }
          cached = { badge, renderSig };
          entry.iconPool.set(poolKey, cached);
        }

        if (prevWasText) cached.badge.dataset.afterText = "1";
        else delete cached.badge.dataset.afterText;

        children.push(cached.badge);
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

      // Preserve mounted `.ggpp-nav-ci` nodes across streaming text updates without destroying/recreating them
      let cursor: ChildNode | null = entry.labelEl.firstChild;
      for (const item of children) {
        if (typeof item === "string") {
          if (cursor && cursor.nodeType === 3) {
            if (cursor.nodeValue !== item) cursor.nodeValue = item;
            cursor = cursor.nextSibling;
          } else {
            entry.labelEl.insertBefore(document.createTextNode(item), cursor);
          }
        } else {
          if (cursor === item) {
            cursor = cursor.nextSibling;
          } else {
            entry.labelEl.insertBefore(item, cursor);
          }
        }
      }
      while (cursor) {
        const next = cursor.nextSibling;
        entry.labelEl.removeChild(cursor);
        cursor = next;
      }

      entry.ariaLabel = plainLabel;
      return plainLabel;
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
      if (document.body) {
        let composerClear = !open;
        if (open) {
          const compEl = gemini.composer();
          const cr = compEl?.getBoundingClientRect();
          if (cr && cr.width > 40 && cr.height > 20 && cr.bottom > 0 && cr.top < innerHeight) {
            const compBox = { left: cr.left, right: cr.right, top: cr.top, bottom: cr.bottom };
            const covered = chips.some((c) => {
              if (!chipLooksOpenFromDom({ ...c, viewportHeight: innerHeight })) return false;
              if (c.rect.left === undefined || c.rect.right === undefined) return false;
              // An in-stream preview sits above the composer inside the scrollport; only hide
              // the queue tray when an immersive surface overlaps the composer horizontally & vertically
              // and spans outside the normal chat turn stream (e.g. a full-bleed canvas overlay).
              return (
                c.rect.width > cr.width + 120 &&
                rectsOverlap(compBox, {
                  left: c.rect.left,
                  right: c.rect.right,
                  top: c.rect.top,
                  bottom: c.rect.bottom,
                })
              );
            });
            composerClear = !covered;
          } else {
            composerClear = false;
          }
        }
        if (composerClear) document.body.setAttribute("data-ggpp-composer-clear", "1");
        else document.body.removeAttribute("data-ggpp-composer-clear");
      }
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
      const desiredTicks: HTMLElement[] = [];
      const desiredRows: HTMLElement[] = [];
      for (let i = 0; i < items.length; i++) {
        const m = items[i]!;
        let entry = rowDomByEl.get(m.el);
        if (!entry) {
          const roleGlyphEl = h("span", { "aria-hidden": "true" }, m.role === "user" ? "❓" : "🤖") as HTMLSpanElement;
          const labelEl = h("span", { class: "ggpp-nav-label" }) as HTMLSpanElement;
          const tickEl = h("button", {
            class: "ggpp-nav-tick",
            type: "button",
            dataset: { role: m.role, i: String(i) },
            onclick: () => jumpIndex(Number(tickEl.dataset.i ?? i)),
            onmouseenter: () => aim(Number(tickEl.dataset.i ?? i)),
          }) as HTMLButtonElement;
          const rowEl = h(
            "button",
            {
              class: "ggpp-nav-row",
              type: "button",
              role: "listitem",
              dataset: { i: String(i) },
              onclick: () => jumpIndex(Number(rowEl.dataset.i ?? i)),
            },
            roleGlyphEl,
            labelEl,
          ) as HTMLButtonElement;
          entry = {
            tickEl,
            rowEl,
            roleGlyphEl,
            labelEl,
            iconPool: new Map(),
            labelSig: "",
            ariaLabel: "",
          };
          rowDomByEl.set(m.el, entry);
        }

        const idxStr = String(i);
        if (entry.tickEl.dataset.i !== idxStr) entry.tickEl.dataset.i = idxStr;
        if (entry.tickEl.dataset.role !== m.role) entry.tickEl.dataset.role = m.role;
        const tickAria = `Go to message ${i + 1} of ${items.length}`;
        if (entry.tickEl.getAttribute("aria-label") !== tickAria) {
          entry.tickEl.setAttribute("aria-label", tickAria);
        }
        const wantTickCls = `ggpp-nav-tick${i === current ? " ggpp-cur" : ""}${m === live ? " ggpp-live" : ""}${marks.has(m.el) ? " ggpp-marked" : ""}`;
        if (entry.tickEl.className !== wantTickCls) entry.tickEl.className = wantTickCls;

        const wantGlyph = m.role === "user" ? "❓" : "🤖";
        if (entry.roleGlyphEl.textContent !== wantGlyph) entry.roleGlyphEl.textContent = wantGlyph;
        if (entry.rowEl.dataset.i !== idxStr) entry.rowEl.dataset.i = idxStr;
        const ariaLabel = syncRowLabelInPlace(m, entry);
        if (entry.rowEl.getAttribute("aria-label") !== ariaLabel) {
          entry.rowEl.setAttribute("aria-label", ariaLabel);
        }
        const wasAimed = entry.rowEl.classList.contains("ggpp-aim");
        const wantRowCls = `ggpp-nav-row${i === current ? " ggpp-cur" : ""}${wasAimed ? " ggpp-aim" : ""}`;
        if (entry.rowEl.className !== wantRowCls) entry.rowEl.className = wantRowCls;

        desiredTicks.push(entry.tickEl);
        desiredRows.push(entry.rowEl);
      }

      reconcileContainerChildren(ticks, desiredTicks);
      reconcileContainerChildren(list, desiredRows);
      const nextHeadText = `${Math.max(current, 0) + 1} / ${items.length}`;
      if (head.textContent !== nextHeadText) head.textContent = nextHeadText;
      place();
    }

    let hiddenByViewport = false;
    let lastTickHPx = "";
    let lastLeftPx = "";
    let lastTopPx = "";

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
      const ticksStr = String(items.length);
      if (rail.dataset.ticks !== ticksStr) rail.dataset.ticks = ticksStr;
      const tickHStr = `${fit}px`;
      if (lastTickHPx !== tickHStr) {
        lastTickHPx = tickHStr;
        rail.style.setProperty("--ggpp-tick-h", tickHStr);
      }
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
      const nextLeftStr = `${Math.round(left * 2) / 2}px`;
      if (lastLeftPx !== nextLeftStr) {
        lastLeftPx = nextLeftStr;
        rail.style.left = nextLeftStr;
      }
      // Keep every tick on screen: clamp the centred rail inside the visible chat area.
      const total = fit * items.length;
      const lo = Math.max(r.top, 0) + total / 2 + 8;
      const hi = Math.min(bottom, innerHeight || bottom) - total / 2 - 8;
      const nextTopStr = `${Math.round(Math.min(Math.max((Math.max(r.top, 0) + bottom) / 2, lo), Math.max(lo, hi)) * 2) / 2}px`;
      if (lastTopPx !== nextTopStr) {
        lastTopPx = nextTopStr;
        rail.style.top = nextTopStr;
      }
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
      if (
        document.body?.classList.contains("ggpp-immersive-open") ||
        gemini.q(gemini.SEL.immersiveHost ?? IMMERSIVE_HOST_SELECTOR)
      ) {
        syncImmersiveClass();
      }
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
      document.body?.removeAttribute("data-ggpp-composer-clear");
    });
    ctx.cleanup(gemini.watch(`${gemini.SEL.userQuery}, ${gemini.SEL.modelResponse}, ${gemini.SEL.conversationTurn}, ${IMMERSIVE_HOST_SELECTOR}, ${CANVAS_WINDOW_SELECTOR}, ${FOREIGN_TIMELINE_SELECTOR}`, () => { scheduleRender(); return scheduleRender; }));
    ctx.on("settings:betterNavigator", scheduleRender);
    ctx.on("widerChat:layout", scheduleRender);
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
