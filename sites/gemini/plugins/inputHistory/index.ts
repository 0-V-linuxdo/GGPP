import { definePlugin } from "../../shims/types";
import { eventElement, h, icon } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { composerHasStagedAttachments, isMainComposerSendButton, type GeminiApi } from "../gemini";
import { isMentionPopup, MENTION_POPUP_SEL } from "../betterMentions/dom";
import type { UiApi } from "../ui";

/**
 * Shell-style prompt history: ↑/↓ in the message box recall sent prompts,
 * Esc restores the draft, and a counter opens a searchable history list.
 */

const DEDUPE_MS = 2000;
const SETTLE_MS = 120;

const MENTION_POPUP_OPEN_SEL = "#at-mentions-v2-panel, .at-mentions-v2-panel, .at-mentions-menu-redesign-panel, at-mentions-menu, at-mention-menu, mention-menu";
const CLOSED_PORTAL_ANCESTOR_SEL = "[aria-hidden='true'], [hidden], [data-closed], [data-ending-style], [data-state='closed']";

/** Normalize composer text across Quill and Island UI Lexical (`\u00a0` blank lines / NBSP runs). */
export const normalizeHistoryText = (t: string) =>
  t
    .replace(/\u200b/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/^[ \t]+$/gm, "")
    .trim();

const normalize = normalizeHistoryText;

export interface HudRectLike {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

const HUD_OBSTACLE_SEL = ".ggpp-q:not([hidden]), .ggpp-q-slot:not([hidden]), .ggpp-subagent-pill-wrap:not([hidden])";

/**
 * Compute viewport `top` anchor for `.ggpp-ih-hud` so it clears stacked composer
 * banners (`.ggpp-q`, `.ggpp-subagent-pill-wrap`) instead of colliding with them.
 */
export function computeHudAnchorTop(
  boxRect: HudRectLike,
  obstacleRects: readonly HudRectLike[],
  gap = 8,
  minViewportTop = 36,
): number {
  let minTop = boxRect.top;
  for (const obs of obstacleRects) {
    if (obs.width <= 0 || obs.height <= 0) continue;
    const overlapsX = Math.min(boxRect.right, obs.right) - Math.max(boxRect.left, obs.left) > 8;
    if (!overlapsX) continue;
    if (obs.top < boxRect.bottom && obs.bottom >= minTop - 240) {
      minTop = Math.min(minTop, obs.top);
    }
  }
  return Math.max(minViewportTop, Math.round(minTop - gap));
}

/** True while Gemini's `@` mention popup is visibly open so ArrowUp/ArrowDown navigate the popup. */
export function isMentionPopupOpen(root: ParentNode = document): boolean {
  if (!root || typeof root.querySelectorAll !== "function") return false;
  const isNodeVisiblyOpen = (el: HTMLElement): boolean => {
    if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
    if (el.closest?.(CLOSED_PORTAL_ANCESTOR_SEL)) return false;
    if (el.style?.display === "none" || el.style?.visibility === "hidden") return false;
    try {
      const cs = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
      if (cs && (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0")) return false;
    } catch {
      /* ignore in minimal test DOM */
    }
    return true;
  };
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(MENTION_POPUP_OPEN_SEL))) {
    if (isNodeVisiblyOpen(el)) return true;
  }
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(MENTION_POPUP_SEL))) {
    if (!isNodeVisiblyOpen(el)) continue;
    if (isMentionPopup(el, true)) return true;
  }
  return false;
}

export default definePlugin({
  id: "inputHistory",
  name: "InputHistory",
  description: "Recall earlier prompts with ↑ / ↓ in the message box, like a terminal. Esc restores your draft.",
  tags: ["Composer"],
  icon: I.history,
  enabledByDefault: true,
  updated: "2026-12-27",
  dependencies: ["gemini", "ui"],
  liveSettings: true,
  settings: {
    maxEntries: { type: "number", label: "Maximum stored prompts", default: 100, min: 10, max: 500, step: 10, slider: true },
  },
  async start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const ui = ctx.use<UiApi>("ui");
    let list = await ctx.data.get<string[]>("history", []);
    // Prompts sent from another tab join this tab's history (not while browsing it).
    ctx.on("data:changed", ({ key, value }: { key: string; value: string[] }) => {
      if (key === "inputHistory:history" && Array.isArray(value) && cursor < 0) list = value;
    });
    const save = () => ctx.data.set("history", list);

    /** -1 when not browsing; otherwise the index into list being shown. */
    let cursor = -1;
    let draft = "";
    let shown = "";
    let lastCapture = { text: "", at: 0 };
    let modalOpen = false;
    let modalClosedAt = 0;
    let settleUntil = 0;
    let userMovedCaret = false;

    const trim = () => {
      const max = ctx.settings.maxEntries;
      if (list.length > max) list = list.slice(list.length - max);
    };
    ctx.on("settings:inputHistory", () => {
      trim();
      void save();
    });

    /** A send is only recorded once Gemini actually accepts it (a reply starts or a new prompt appears). */
    const pendingQueue: { text: string; at: number }[] = [];
    function pushHistoryEntry(text: string) {
      if (!text) return;
      const now = Date.now();
      if (text === lastCapture.text && now - lastCapture.at < DEDUPE_MS) return;
      lastCapture = { text, at: now };
      if (list[list.length - 1] === text) return;
      list.push(text);
      trim();
    }
    function capture() {
      const text = normalize(gemini.editorText());
      if (text) {
        const now = Date.now();
        const prev = pendingQueue[pendingQueue.length - 1];
        if (!prev || prev.text !== text || now - prev.at >= DEDUPE_MS) {
          pendingQueue.push({ text, at: now });
          if (pendingQueue.length > 25) pendingQueue.shift();
        }
      }
      endBrowsing();
    }
    function commit() {
      if (!pendingQueue.length) return;
      const cutoff = Date.now() - 120_000;
      let changed = false;
      while (pendingQueue.length) {
        const item = pendingQueue.shift()!;
        if (item.at >= cutoff) {
          const beforeLen = list.length;
          const beforeTop = list[list.length - 1];
          pushHistoryEntry(item.text);
          if (list.length !== beforeLen || list[list.length - 1] !== beforeTop) changed = true;
        }
      }
      if (changed) void save();
    }

    // ---------- HUD ----------

    const counter = h("button", { class: "ggpp-ih-count", type: "button", onclick: () => openHistory() });
    const hud = h(
      "div",
      { class: "ggpp-ih-hud", hidden: true },
      counter,
      h("button", { class: "ggpp-ih-x", type: "button", "data-ggpp-tooltip": "Exit history", "data-ggpp-tooltip-pos": "above", "aria-label": "Exit history", onclick: () => restoreDraft() }, icon(I.x, 14)),
    );
    ui.ensureLayer().append(hud);
    ctx.cleanup(() => hud.remove());

    let hudBoxRo: ResizeObserver | null = null;
    let hudObservedEls: HTMLElement[] = [];
    let hudObstacleMo: MutationObserver | null = null;
    let hudObstacleRaf = 0;
    const stopHudResizeObserver = () => {
      hudBoxRo?.disconnect();
      hudObservedEls = [];
      hudObstacleMo?.disconnect();
      hudObstacleMo = null;
      if (hudObstacleRaf && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(hudObstacleRaf);
        hudObstacleRaf = 0;
      }
    };
    ctx.cleanup(stopHudResizeObserver);

    function collectHudObstacles(): HTMLElement[] {
      if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return [];
      return Array.from(document.querySelectorAll<HTMLElement>(HUD_OBSTACLE_SEL)).filter((el) => {
        if (!el.isConnected || el.hidden) return false;
        if (el.style?.display === "none" || el.style?.visibility === "hidden") return false;
        return true;
      });
    }

    function placeHud() {
      if (cursor < 0 || modalOpen) {
        hud.hidden = true;
        stopHudResizeObserver();
        return;
      }
      const box = gemini.q(gemini.SEL.inputArea) ?? gemini.composer();
      if (!box) return;
      const obstacles = collectHudObstacles();
      const nextObserved = [box, ...obstacles];
      if (
        typeof ResizeObserver !== "undefined" &&
        (nextObserved.length !== hudObservedEls.length || nextObserved.some((el, idx) => el !== hudObservedEls[idx]))
      ) {
        if (!hudBoxRo) hudBoxRo = new ResizeObserver(placeHud);
        hudBoxRo.disconnect();
        for (const el of nextObserved) hudBoxRo.observe(el);
        hudObservedEls = nextObserved;
      }
      if (!hudObstacleMo && typeof MutationObserver !== "undefined") {
        const dockRoot =
          box.closest?.<HTMLElement>("[data-chat-composer-dock], .input-area-container") ??
          box.parentElement ??
          document.body;
        if (dockRoot) {
          hudObstacleMo = new MutationObserver(() => {
            if (cursor < 0 || modalOpen || hudObstacleRaf) return;
            if (typeof requestAnimationFrame === "function") {
              hudObstacleRaf = requestAnimationFrame(() => {
                hudObstacleRaf = 0;
                placeHud();
              });
            } else {
              placeHud();
            }
          });
          hudObstacleMo.observe(dockRoot, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["hidden", "class"],
          });
        }
      }
      const r = box.getBoundingClientRect();
      const obstacleRects = obstacles.map((el) => el.getBoundingClientRect());
      counter.textContent = `${cursor + 1} / ${list.length}`;
      counter.setAttribute("aria-label", `Show input history (${cursor + 1} / ${list.length})`);
      hud.hidden = false;
      hud.style.left = `${r.left + r.width / 2}px`;
      hud.style.top = `${computeHudAnchorTop(r, obstacleRects)}px`;
    }
    window.addEventListener("resize", placeHud, { signal: ctx.signal });
    document.addEventListener("scroll", placeHud, { capture: true, passive: true, signal: ctx.signal });

    ctx.css(`
      .ggpp-ih-hud {
        position: fixed; z-index: 4; transform: translate(-50%, -100%);
        display: flex; align-items: center; gap: 2px; padding: 2px 4px 2px 10px; border-radius: 14px;
        background: var(--ggpp-surface-2); color: var(--ggpp-fg-2); box-shadow: var(--ggpp-shadow);
        font: 500 12px/20px var(--ggpp-font); animation: ggpp-ih-in .12s ease-out;
      }
      .ggpp-ih-hud[hidden] { display: none; }
      body.ggpp-immersive-open .ggpp-ih-hud { display: none !important; }
      .ggpp-ih-hud button { all: unset; cursor: pointer; border-radius: 10px; padding: 0 4px; display: inline-grid; place-items: center; }
      .ggpp-ih-hud button:hover { background: var(--ggpp-hover); color: var(--ggpp-fg); }
      .ggpp-ih-count { font-variant-numeric: tabular-nums; }
      @keyframes ggpp-ih-in { from { opacity: 0; } }
      @media (prefers-reduced-motion: reduce) { .ggpp-ih-hud { animation: none; } }
      .ggpp-ih-list { display: flex; flex-direction: column; gap: 4px; max-height: 50vh; overflow-y: auto; overflow-x: hidden; }
      .ggpp-ih-row { display: flex; gap: 8px; align-items: flex-start; min-width: 0; padding: 8px 8px 8px 12px; border-radius: 10px; background: var(--ggpp-surface); cursor: pointer; }
      .ggpp-ih-row.ggpp-live { box-shadow: inset 0 0 0 2px var(--ggpp-accent); }
      .ggpp-ih-idx { color: var(--ggpp-fg-3); font-variant-numeric: tabular-nums; min-width: 2.5em; }
      .ggpp-ih-text { flex: 1; min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
      .ggpp-ih-row.ggpp-open .ggpp-ih-text { -webkit-line-clamp: unset; display: block; }
      .ggpp-ih-actions { display: flex; gap: 2px; }
      .ggpp-ih-actions .ggpp-icon-btn { width: 28px; height: 28px; }
      .ggpp-ih-meta { display: flex; align-items: center; gap: 8px; color: var(--ggpp-fg-2); font-size: 13px; }
      .ggpp-ih-meta span { flex: 1; }
    `);

    // ---------- browsing ----------

    function show(index: number, caretAtStart: boolean) {
      cursor = index;
      shown = list[index];
      gemini.setEditorText(
        shown,
        false,
        composerHasStagedAttachments(gemini.composer?.()) ? { skipPaste: true } : undefined,
      );
      settleUntil = Date.now() + SETTLE_MS;
      userMovedCaret = false;
      setTimeout(() => {
        if (userMovedCaret) return;
        const ed = gemini.editor();
        if (!ed) return;
        const range = document.createRange();
        range.selectNodeContents(ed);
        range.collapse(caretAtStart);
        const sel = getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      }, 0);
      placeHud();
      requestAnimationFrame(placeHud);
    }

    function endBrowsing() {
      cursor = -1;
      shown = "";
      placeHud();
    }

    function restoreDraft() {
      gemini.setEditorText(
        draft,
        false,
        composerHasStagedAttachments(gemini.composer?.()) ? { skipPaste: true } : undefined,
      );
      endBrowsing();
    }

    /** Is a collapsed caret on the first (up) or last (down) visual line of the editor? */
    function caretAtEdge(ed: HTMLElement, up: boolean) {
      const sel = getSelection();
      if (!sel?.rangeCount || !sel.isCollapsed) return false;
      if (ed.classList.contains("ql-blank") || !normalize(ed.innerText)) return true;
      const range = sel.getRangeAt(0);
      let rect = range.getClientRects()[0];
      if (!rect) {
        const probe = range.startContainer.nodeType === Node.ELEMENT_NODE ? (range.startContainer as Element) : range.startContainer.parentElement;
        rect = probe?.getBoundingClientRect() as DOMRect;
      }
      if (!rect) return true;
      const box = ed.getBoundingClientRect();
      const line = parseFloat(getComputedStyle(ed).lineHeight) || 24;
      return up ? rect.top - box.top < line * 0.8 : box.bottom - rect.bottom < line * 0.8;
    }

    const isProgrammaticSendOrBlurActive = () => {
      const ds = document.documentElement?.dataset;
      return Boolean(
        ds?.ggppRewriting === "1" ||
          ds?.ggppAcSending === "1" ||
          ds?.ggppCiSending === "1" ||
          ds?.ggppSilentComposer ||
          ds?.ggppPostSendBlur === "1",
      );
    };

    function onKey(e: KeyboardEvent) {
      if (e.isComposing || e.keyCode === 229) return;
      if (cursor < 0 && e.key !== "Enter" && e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      const ed = gemini.editor();
      if (!ed) return;
      // Gemini blurs the editor on Esc before page scripts see the key, so accept Esc from anywhere while browsing.
      if (
        e.key === "Escape" &&
        cursor >= 0 &&
        !modalOpen &&
        !isProgrammaticSendOrBlurActive() &&
        !isMentionPopupOpen(document) &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey &&
        !e.altKey
      ) {
        ctx.log.debug("restore draft via keydown");
        e.preventDefault();
        e.stopImmediatePropagation();
        restoreDraft();
        ed.focus();
        return;
      }
      if (!ed.contains(e.target as Node)) return;

      if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
        capture();
        return;
      }
      if (cursor >= 0 && Date.now() < settleUntil && /^(Home|End|ArrowLeft|ArrowRight)$/.test(e.key)) userMovedCaret = true;

      if (e.key === "Escape" && cursor >= 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
        if (modalOpen || isProgrammaticSendOrBlurActive()) return;
        e.preventDefault();
        e.stopPropagation();
        restoreDraft();
        return;
      }
      if ((e.key !== "ArrowUp" && e.key !== "ArrowDown") || e.shiftKey || e.ctrlKey || e.metaKey || modalOpen) return;
      if (isMentionPopupOpen(document)) return;
      const up = e.key === "ArrowUp";
      if (!e.altKey && !caretAtEdge(ed, up)) return;

      if (up) {
        if (!list.length) return;
        if (cursor < 0) {
          draft = gemini.editorText();
          e.preventDefault();
          show(list.length - 1, true);
        } else if (cursor > 0) {
          e.preventDefault();
          show(cursor - 1, true);
        }
      } else if (cursor >= 0) {
        e.preventDefault();
        if (cursor < list.length - 1) show(cursor + 1, false);
        else restoreDraft();
      }
    }
    ctx.on("key:early", onKey);
    // Belt and braces for Esc: if Gemini still gets the key first, catch its effects (keyup, or the
    // message box losing focus right after Esc) and restore the draft then.
    let escAt = 0;
    const restoreFromEsc = (why: string) => {
      if (
        cursor < 0 ||
        modalOpen ||
        isProgrammaticSendOrBlurActive() ||
        isMentionPopupOpen(document)
      ) {
        return;
      }
      ctx.log.debug("restore draft via", why);
      restoreDraft();
      gemini.editor()?.focus();
    };
    ctx.on("key:early", (e: KeyboardEvent) => {
      if (e.key === "Escape") escAt = Date.now();
    });
    window.addEventListener(
      "keyup",
      (e) => e.key === "Escape" && !modalOpen && Date.now() - modalClosedAt >= 250 && restoreFromEsc("keyup"),
      { capture: true, signal: ctx.signal },
    );
    // Gemini's Esc handling blurs the message box. Even if no key event reaches GG++, a blur to nowhere
    // (no new focus target, no click just before) while browsing history is that Esc: restore the draft.
    // (Firefox may not deliver this Esc to the page at all, so the blur is the only signal.)
    // Excluded: a click elsewhere, Tab to another control, and the whole window losing focus.
    let pointerAt = 0;
    let windowBlurAt = 0;
    window.addEventListener("pointerdown", () => (pointerAt = Date.now()), { capture: true, signal: ctx.signal });
    window.addEventListener("blur", (e) => e.target === window && (windowBlurAt = Date.now()), { signal: ctx.signal });
    document.addEventListener(
      "focusout",
      (e) => {
        if (cursor < 0 || isProgrammaticSendOrBlurActive() || !gemini.editor()?.contains(e.target as Node)) return;
        const fe = e as FocusEvent;
        const viaEsc = Date.now() - escAt < 500;
        if (!viaEsc && (fe.relatedTarget || Date.now() - pointerAt < 400)) return;
        setTimeout(() => {
          if (cursor < 0 || isProgrammaticSendOrBlurActive()) return;
          if (!viaEsc && Date.now() - windowBlurAt < 150) return;
          const active = document.activeElement;
          if (!viaEsc && active && active !== document.body && !gemini.editor()?.contains(active)) return;
          restoreFromEsc(viaEsc ? "blur after Esc" : "blur to nowhere");
        }, 50);
      },
      { capture: true, signal: ctx.signal },
    );

    // Typing over a recalled entry turns it into the new draft.
    document.addEventListener(
      "input",
      (e) => {
        if (cursor < 0 || (e as InputEvent).isComposing || isProgrammaticSendOrBlurActive()) return;
        const ed = gemini.editor();
        if (!ed?.contains(e.target as Node)) return;
        if (normalize(gemini.editorText()) !== normalize(shown)) {
          draft = gemini.editorText();
          endBrowsing();
        }
      },
      { capture: true, signal: ctx.signal },
    );
    document.addEventListener(
      "mousedown",
      (e) => {
        if (cursor >= 0 && gemini.editor()?.contains(e.target as Node)) userMovedCaret = true;
      },
      { capture: true, signal: ctx.signal },
    );
    // Send button clicks (register on `window` capture so `AutoConnectors` / `CustomInstructions`
    // `document` capture `stopImmediatePropagation()` never leaves `cursor >= 0` across send!).
    window.addEventListener(
      "click",
      (e) => {
        const btn = eventElement(e.target)?.closest?.<HTMLElement>(gemini.SEL.sendButton);
        if (btn && isMainComposerSendButton(btn)) capture();
      },
      { capture: true, signal: ctx.signal },
    );
    ctx.on("gemini:send", () => capture());
    ctx.on("gemini:route", () => {
      draft = "";
      endBrowsing();
    });
    ctx.on("gemini:response-start", commit);
    ctx.on("gemini:stream-start", commit);
    ctx.cleanup(
      gemini.watch(gemini.SEL.userQuery, (el) => {
        if (
          pendingQueue.length &&
          Date.now() - pendingQueue[pendingQueue.length - 1].at < 15_000 &&
          gemini.hasUserPromptContent(el)
        ) {
          setTimeout(commit, 50);
        }
      }),
    );

    // ---------- history browser ----------

    function historyView(container: HTMLElement, inModal: { close(): void } | null) {
      let query = "";
      const meta = h("div", { class: "ggpp-ih-meta" });
      const rows = h("div", { class: "ggpp-ih-list" });
      const search = h("input", { class: "ggpp-input", type: "search", placeholder: "Search prompts", oninput: () => ((query = search.value), render()) });
      container.append(search, meta, rows);

      function render() {
        search.hidden = !list.length;
        const q = query.trim().toLowerCase();
        const items = list.map((text, i) => ({ text, i })).reverse().filter((x) => !q || x.text.toLowerCase().includes(q));
        meta.replaceChildren(
          h("span", null, q ? `${items.length} match${items.length === 1 ? "" : "es"}` : `${list.length} stored prompt${list.length === 1 ? "" : "s"}`),
          ...(list.length
            ? [ui.button(
                "Clear history",
                async () => {
                  if (!(await ui.confirm({ title: "Clear input history", body: "Delete all stored prompts? This cannot be undone.", confirm: "Clear", danger: true }))) return;
                  list = [];
                  endBrowsing();
                  void save();
                  render();
                },
                "ghost",
              )]
            : []),
        );
        if (!items.length) {
          rows.replaceChildren(h("p", { class: "ggpp-muted" }, q ? "No matches." : "No stored prompts."));
          return;
        }
        rows.replaceChildren(
          ...items.map(({ text, i }) => {
            const row = h(
              "div",
              { class: `ggpp-ih-row${inModal && i === cursor ? " ggpp-live" : ""}`, tabindex: 0, role: "button" },
              h("span", { class: "ggpp-ih-idx" }, String(i + 1)),
              h("span", { class: "ggpp-ih-text" }, text),
              h(
                "span",
                { class: "ggpp-ih-actions", onclick: (e: Event) => e.stopPropagation() },
                inModal &&
                  ui.iconButton(I.check, "Use", () => {
                    if (cursor < 0) draft = gemini.editorText();
                    inModal.close();
                    show(i, false);
                  }),
                ui.iconButton(I.copy, "Copy", () => void navigator.clipboard.writeText(text)),
                ui.iconButton(I.trash, "Delete", () => {
                  list.splice(i, 1);
                  if (cursor >= list.length) endBrowsing();
                  void save();
                  render();
                }),
              ),
            );
            const toggle = () => row.classList.toggle("ggpp-open");
            row.addEventListener("click", toggle);
            row.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), toggle()));
            return row;
          }),
        );
        rows.querySelector(".ggpp-live")?.scrollIntoView({ block: "nearest" });
      }
      render();
    }

    function openHistory() {
      modalOpen = true;
      placeHud();
      const body = h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } });
      const m = ui.modal({
        title: "Input history",
        icon: I.history,
        width: 620,
        content: [h("p", { class: "ggpp-muted" }, "Stored on this device."), body],
        onClose: () => {
          modalOpen = false;
          modalClosedAt = Date.now();
          placeHud();
        },
      });
      historyView(body, m);
    }

    ctx.provide("panel:inputHistory", (el: HTMLElement) => historyView(el, null));
    ctx.on("gemini:route", () => {
      if (modalOpen) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
  },
});
