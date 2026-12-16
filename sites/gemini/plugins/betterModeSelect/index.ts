import { definePlugin } from "../../shims/types";
import {h, isEditable, nextFrame, sleep} from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { cleanModelName, extractModelTriggerName, readableText, type GeminiApi } from "../gemini";
import type { UiApi } from "../ui";

/** Pin models from Gemini's model picker as one-click chips next to it; Ctrl+M cycles the pinned ones. */

interface Mode {
  id: string;
  name: string;
  hint: string;
}

export interface ModelsApi {
  /** Name of the selected model as the picker shows it. */
  current(): string;
  list(): { id: string; name: string; hint: string }[];
  /** Switch to the model with this catalog name. False when it is not in the catalog. */
  pickByName(name: string): Promise<boolean>;
}

const OPTION = "[data-test-id^='bard-mode-option-']";

/**
 * Center the model picker popup horizontally on the model trigger button,
 * clamped safely inside the viewport, with a clean gap above (or below) the trigger.
 */
export function computeCenteredMenuPosition(
  triggerRect: { left: number; width: number; top: number; bottom: number },
  paneSize: { width: number; height: number },
  viewport: { width: number; height: number },
  gap = 8,
  margin = 8,
): { left: number; top?: number; bottom?: number } {
  const triggerCenter = triggerRect.left + triggerRect.width / 2;
  const idealLeft = Math.round(triggerCenter - paneSize.width / 2);
  const maxLeft = Math.max(margin, Math.round(viewport.width - paneSize.width - margin));
  const left = Math.max(margin, Math.min(idealLeft, maxLeft));

  const spaceAbove = triggerRect.top - gap - margin;
  const spaceBelow = viewport.height - triggerRect.bottom - gap - margin;
  if (spaceAbove >= paneSize.height || spaceAbove >= spaceBelow) {
    const bottom = Math.max(margin, Math.round(viewport.height - triggerRect.top + gap));
    return { left, bottom };
  }
  const top = Math.max(margin, Math.round(triggerRect.bottom + gap));
  return { left, top };
}

const CHEVRON_LIGATURE_RE =
  /^(?:keyboard_arrow_down|keyboard_arrow_up|expand_more|expand_less|arrow_drop_down|arrow_drop_up|stat_minus_1|stat_1)$/i;

/**
 * Mark leaf icon spans inside Gemini's model picker trigger (e.g. Island UI's
 * `<span>keyboard_arrow_down</span>`) so `body.ggpp-ms-no-chevron` can hide them reliably.
 */
export function markTriggerChevrons(root: ParentNode | null | undefined): number {
  if (!root || typeof root.querySelectorAll !== "function") return 0;
  let marked = 0;
  for (const el of Array.from(root.querySelectorAll("span, i, mat-icon, gem-icon"))) {
    const isLeaf = !el.children || el.children.length === 0;
    const text = (el.textContent ?? "").trim();
    if (isLeaf && CHEVRON_LIGATURE_RE.test(text)) {
      if (el.getAttribute("data-ggpp-ms-chevron") !== "1") {
        el.setAttribute("data-ggpp-ms-chevron", "1");
      }
      marked++;
    } else if (el.getAttribute("data-ggpp-ms-chevron") === "1") {
      el.removeAttribute("data-ggpp-ms-chevron");
    }
  }
  return marked;
}

export interface ModelMenuTarget {
  pane: HTMLElement;
  menu: HTMLElement | null;
  isPopper: boolean;
}

function isPopperPositioner(el: HTMLElement): boolean {
  const st = el.style;
  if (st) {
    if (st.getPropertyValue?.("--available-height")?.trim()) return true;
    if (st.transform && st.transform !== "none") return true;
    if (st.willChange && /\btransform\b/i.test(st.willChange)) return true;
  }
  if (
    el.hasAttribute?.("data-side") ||
    el.hasAttribute?.("data-align") ||
    el.hasAttribute?.("data-base-ui-positioner")
  ) {
    return true;
  }
  if (typeof getComputedStyle === "function") {
    try {
      const cs = getComputedStyle(el);
      if ((cs.transform && cs.transform !== "none") || /\btransform\b/i.test(cs.willChange || "")) {
        return true;
      }
    } catch {
      /* non-DOM test mock */
    }
  }
  return false;
}

/**
 * Resolve the outer overlay/popper element that should receive fixed positioning.
 * On Legacy Angular UI this is `.cdk-overlay-pane` / `.cdk-overlay-popover`.
 * On Island UI (BaseUI Popper), writing `position: fixed` onto inner `[role="menu"]`
 * inside a `transform: translate(...)` wrapper compounds coordinates off-screen and
 * keeps BaseUI's `--available-height` clamp; instead target the outer popper wrapper.
 */
export function resolveModelMenuTarget(optionEl: HTMLElement | null | undefined): ModelMenuTarget | null {
  if (!optionEl || typeof optionEl.closest !== "function") return null;
  const menu = optionEl.closest<HTMLElement>("[role='menu']");
  const cdkPane = optionEl.closest<HTMLElement>(".cdk-overlay-pane, .cdk-overlay-popover");
  if (cdkPane) return { pane: cdkPane, menu, isPopper: false };
  if (!menu) return null;

  let popper: HTMLElement | null = null;
  let cur: HTMLElement | null = menu.parentElement;
  for (let depth = 0; depth < 6 && cur; depth++, cur = cur.parentElement) {
    const tag = cur.tagName?.toLowerCase();
    if (tag === "body" || tag === "html" || tag === "main") break;
    if (cur.getAttribute?.("role") === "main") break;
    if (isPopperPositioner(cur)) {
      popper = cur;
    }
  }
  if (popper) return { pane: popper, menu, isPopper: true };
  return { pane: menu, menu, isPopper: false };
}

export function alignModelMenuTarget(
  target: ModelMenuTarget,
  btnRect: { left: number; width: number; top: number; bottom: number },
  viewport: { width: number; height: number },
  gap = 8,
  margin = 8,
): boolean {
  if (btnRect.width <= 0) return false;
  const { pane, menu, isPopper } = target;
  let availableHeight = viewport.height - margin * 2;

  if (isPopper) {
    const spaceAbove = Math.max(0, btnRect.top - gap - margin);
    const spaceBelow = Math.max(0, viewport.height - btnRect.bottom - gap - margin);
    availableHeight = Math.max(160, Math.round(Math.max(spaceAbove, spaceBelow)));
    pane.style.setProperty("--available-height", `${availableHeight}px`, "important");
    if (menu) {
      menu.style.setProperty("--available-height", `${availableHeight}px`, "important");
      menu.style.setProperty("max-height", `${availableHeight}px`, "important");
      menu.style.removeProperty("position");
      menu.style.removeProperty("inset");
      menu.style.removeProperty("left");
      menu.style.removeProperty("right");
      menu.style.removeProperty("top");
      menu.style.removeProperty("bottom");
    }
  }

  const paneRect = pane.getBoundingClientRect();
  const menuRect = menu && menu !== pane ? menu.getBoundingClientRect() : null;
  const width = Math.max(paneRect.width, menuRect?.width ?? 0);
  const rawHeight = Math.max(paneRect.height, menuRect?.height ?? 0, menu?.scrollHeight ?? 0);
  const height = isPopper ? Math.min(rawHeight, availableHeight) : rawHeight;
  if (width <= 0) return false;

  const pos = computeCenteredMenuPosition(btnRect, { width, height }, viewport, gap, margin);
  pane.style.setProperty("position", "fixed", "important");
  pane.style.setProperty("transform", "none", "important");
  pane.style.setProperty("will-change", "auto", "important");
  pane.style.setProperty("margin", "0", "important");
  pane.style.setProperty("inset", "auto", "important");
  pane.style.setProperty("left", `${pos.left}px`, "important");
  pane.style.setProperty("right", "auto", "important");
  if (pos.bottom !== undefined) {
    pane.style.setProperty("bottom", `${pos.bottom}px`, "important");
    pane.style.setProperty("top", "auto", "important");
  } else if (pos.top !== undefined) {
    pane.style.setProperty("top", `${pos.top}px`, "important");
    pane.style.setProperty("bottom", "auto", "important");
  }
  pane.setAttribute("data-ggpp-ms-aligned", "1");
  return true;
}

export default definePlugin({
  id: "betterModeSelect",
  name: "BetterModeSelect",
  description: "Pin models as one-click chips next to the model picker. Ctrl+M cycles the pinned models.",
  tags: ["Composer"],
  icon: I.layers,
  enabledByDefault: true,
  updated: "2026-10-14",
  dependencies: ["gemini", "ui"],
  liveSettings: true,
  settings: {
    hideNativeTrigger: { type: "boolean", label: "Hide model picker", description: "Hide Gemini's own model button when chips are shown. Thinking level stays reachable only through it.", default: false },
    hideTriggerChevron: { type: "boolean", label: "Hide picker chevron", description: "Hide the expand/collapse chevron icon on Gemini's model button to save horizontal space.", default: true },
    compactMenuWidth: { type: "boolean", label: "Compact model menu", description: "Remove excessive right-side whitespace in the model picker popup.", default: true },
    shortcut: { type: "boolean", label: "Ctrl+M", description: "Cycle pinned models with Ctrl+M.", default: true },
  },
  async start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const ui = ctx.use<UiApi>("ui");
    let catalog = await ctx.data.get<Mode[]>("catalog", []);
    let pins = await ctx.data.get<string[]>("pins", []);
    const bars = new Set<HTMLElement>();

    ctx.css(`
      body.ggpp-ms-silent :is(.cdk-overlay-container, .cdk-overlay-pane, .cdk-overlay-popover, gem-menu, [role="menu"]:has([data-test-id^="bard-mode-option-"])) { opacity: 0 !important; pointer-events: none !important; }
      .ggpp-ms { display: inline-flex; align-items: center; gap: 2px; margin-inline: 2px; pointer-events: auto; position: relative; z-index: 2; }
      .ggpp-ms:empty { display: none; }
      .ggpp-ms-chip {
        all: unset; pointer-events: auto; box-sizing: border-box; height: 32px; padding: 0 10px; border-radius: 16px; cursor: pointer; white-space: nowrap;
        font: 500 13px/32px "Google Sans", var(--ggpp-font); color: var(--gem-sys-color--on-surface-variant, var(--ggpp-fg-2, #9aa0a6));
      }
      .ggpp-ms-chip:hover { background: rgb(127 127 127 / 14%); }
      .ggpp-ms-chip[aria-pressed='true'] { color: #ff7a17; }
      .ggpp-ms-chip:focus-visible { outline: 2px solid var(--ggpp-accent); }
      body.ggpp-ms-hide :is(bard-mode-switcher, [data-test-id="bard-mode-menu-button"]),
      body.ggpp-ms-hide [data-chat-composer-dock] :is(div, span):has(> [data-test-id="bard-mode-menu-button"]:only-child):not(:has(.ggpp-ms, [data-chat-composer-dock])) { display: none !important; }
      body.ggpp-ms-no-chevron [data-test-id="bard-mode-menu-button"] [data-ggpp-ms-chevron="1"],
      body.ggpp-ms-no-chevron button[data-test-id="bard-mode-menu-button"] mat-icon[fonticon*="arrow"],
      body.ggpp-ms-no-chevron button[data-test-id="bard-mode-menu-button"] mat-icon[fonticon*="expand"],
      body.ggpp-ms-no-chevron button[data-test-id="bard-mode-menu-button"] mat-icon[fonticon*="chevron"],
      body.ggpp-ms-no-chevron [data-test-id="bard-mode-menu-button"] > .mat-icon:last-of-type:not(:first-of-type),
      body.ggpp-ms-no-chevron [data-test-id="bard-mode-menu-button"] > svg:last-of-type:not(:first-of-type),
      body.ggpp-ms-no-chevron [data-test-id="bard-mode-menu-button"] :is(.mat-icon, svg)[class*="chevron" i],
      body.ggpp-ms-no-chevron [data-test-id="bard-mode-menu-button"] :is(.mat-icon, svg)[class*="arrow" i] {
        display: none !important; width: 0 !important; margin: 0 !important;
      }
      body.ggpp-ms-no-chevron [data-test-id="bard-mode-menu-button"] {
        padding-inline: 10px !important; gap: 0 !important; min-width: 0 !important;
      }
      body.ggpp-ms-no-chevron [data-test-id="bard-mode-menu-button"] .logo-pill-label-container {
        gap: 0 !important; padding-inline-end: 0 !important;
      }
      body.ggpp-ms-compact-menu .cdk-overlay-pane:has([data-test-id^="bard-mode-option-"]),
      body.ggpp-ms-compact-menu .cdk-overlay-popover:has([data-test-id^="bard-mode-option-"]),
      body.ggpp-ms-compact-menu [role="menu"]:has([data-test-id^="bard-mode-option-"]) {
        min-width: 0 !important; width: auto !important;
      }
      body.ggpp-ms-compact-menu .cdk-overlay-pane:has([data-test-id^="bard-mode-option-"]) > .container,
      body.ggpp-ms-compact-menu .cdk-overlay-popover:has([data-test-id^="bard-mode-option-"]) > .container,
      body.ggpp-ms-compact-menu .popover-menu:has([data-test-id^="bard-mode-option-"]),
      body.ggpp-ms-compact-menu gem-menu:has([data-test-id^="bard-mode-option-"]),
      body.ggpp-ms-compact-menu [role="menu"]:has([data-test-id^="bard-mode-option-"]),
      body.ggpp-ms-compact-menu .mat-mdc-menu-panel:has([data-test-id^="bard-mode-option-"]),
      body.ggpp-ms-compact-menu .mat-mdc-menu-content:has([data-test-id^="bard-mode-option-"]) {
        min-width: 0 !important; width: max-content !important;
      }
      body.ggpp-ms-compact-menu gem-menu:has([data-test-id^="bard-mode-option-"]) gem-menu-item,
      body.ggpp-ms-compact-menu [data-test-id^="bard-mode-option-"] {
        min-width: 0 !important; padding-inline-end: 0 !important; margin-inline-end: 0 !important;
      }
      body.ggpp-ms-compact-menu gem-menu:has([data-test-id^="bard-mode-option-"]) gem-menu-item-content,
      body.ggpp-ms-compact-menu [data-test-id^="bard-mode-option-"] gem-menu-item-content {
        min-width: 0 !important; padding-inline-end: 10px !important;
      }
      body.ggpp-ms-compact-menu gem-menu:has([data-test-id^="bard-mode-option-"]) .trailing-container:not(:has(*)),
      body.ggpp-ms-compact-menu [data-test-id^="bard-mode-option-"] .trailing-container:not(:has(*)) {
        display: none !important; width: 0 !important; min-width: 0 !important;
      }
      @keyframes ggpp-ms-reveal-fallback {
        to { opacity: 1; }
      }
      .cdk-overlay-pane:has([data-test-id^="bard-mode-option-"]):not([data-ggpp-ms-aligned="1"]),
      .cdk-overlay-popover:has([data-test-id^="bard-mode-option-"]):not([data-ggpp-ms-aligned="1"]) {
        opacity: 0;
        animation: ggpp-ms-reveal-fallback 0s 120ms forwards;
      }
      .ggpp-ms-row { display: flex; align-items: center; gap: 8px; padding: 6px 0; }
      .ggpp-ms-row > span { flex: 1; min-width: 0; }
      .ggpp-ms-row small { display: block; color: var(--ggpp-fg-3); }
    `);

    const trigger = () => gemini.q(gemini.SEL.modeButton);
    const currentName = () => extractModelTriggerName(trigger());
    const isCurrent = (m: Mode) => {
      const cur = currentName().toLowerCase();
      return !!cur && (m.name.toLowerCase() === cur || m.name.toLowerCase().endsWith(` ${cur}`));
    };

    function learn(items: HTMLElement[]) {
      const found = items.map((el) => {
        const lines = readableText(el).split("\n").map((l) => cleanModelName(l)).filter(Boolean);
        return { id: el.dataset.testId!.replace("bard-mode-option-", ""), name: lines[0] ?? "", hint: lines.slice(1).join(" ") };
      });
      if (!found.length || JSON.stringify(found) === JSON.stringify(catalog)) return;
      catalog = found;
      pins = pins.filter((p) => catalog.some((m) => m.id === p));
      void ctx.data.set("catalog", catalog);
      render();
    }
    function alignModelMenu(optionEl?: HTMLElement): boolean {
      if (silentDepth > 0) return false;
      const target = resolveModelMenuTarget(optionEl ?? gemini.q(OPTION));
      if (!target) return false;
      const btn = trigger();
      if (!btn) {
        target.pane.setAttribute("data-ggpp-ms-aligned", "1");
        return false;
      }
      return alignModelMenuTarget(
        target,
        btn.getBoundingClientRect(),
        { width: window.innerWidth, height: window.innerHeight },
      );
    }

    // Synchronously align the model picker pane in a microtask before the browser paints frame 0
    // so the popup never flashes at CDK's initial position and then shifts sideways.
    let aligningPane = false;
    const overlayObserver = new MutationObserver(() => {
      if (silentDepth > 0 || aligningPane) return;
      const opt = gemini.q(OPTION);
      if (!opt) return;
      aligningPane = true;
      let aligned = false;
      try {
        aligned = alignModelMenu(opt);
      } finally {
        aligningPane = false;
      }
      if (!aligned) {
        void nextFrame(() => {
          const cur = gemini.q(OPTION);
          if (cur && !alignModelMenu(cur)) {
            resolveModelMenuTarget(cur)?.pane.setAttribute("data-ggpp-ms-aligned", "1");
          }
        });
      }
    });
    const overlayRoot = document.body;
    if (overlayRoot) {
      overlayObserver.observe(overlayRoot, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["style"],
      });
    }
    ctx.cleanup(() => overlayObserver.disconnect());

    // Learn the catalog and re-verify alignment once options settle.
    ctx.cleanup(
      gemini.watch(OPTION, (el) => {
        alignModelMenu(el);
        void nextFrame(() => {
          learn(gemini.qa(OPTION));
          if (!alignModelMenu(el)) {
            resolveModelMenuTarget(el)?.pane.setAttribute("data-ggpp-ms-aligned", "1");
          }
        });
        window.setTimeout(() => alignModelMenu(el), 60);
      }),
    );
    window.addEventListener("resize", () => alignModelMenu(), { passive: true, signal: ctx.signal });

    let silentQueue: Promise<unknown> = Promise.resolve();
    let silentDepth = 0;
    function silently<T>(fn: () => Promise<T>): Promise<T | undefined> {
      const run = async (): Promise<T | undefined> => {
        const btn = trigger();
        if (!btn) return undefined;
        silentDepth++;
        document.body.classList.add("ggpp-ms-silent");
        try {
          btn.click();
          return await fn();
        } finally {
          await sleep(30);
          if (document.querySelector(OPTION)) {
            document.querySelector<HTMLElement>(".cdk-overlay-backdrop")?.click();
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          }
          await sleep(200);
          silentDepth = Math.max(0, silentDepth - 1);
          if (silentDepth === 0) document.body.classList.remove("ggpp-ms-silent");
        }
      };
      const next = silentQueue.then(run, run);
      silentQueue = next.then(() => undefined, () => undefined);
      return next;
    }

    async function waitOptions() {
      for (let i = 0; i < 30; i++) {
        const items = gemini.qa(OPTION);
        if (items.length) return items;
        await sleep(50);
      }
      return [];
    }

    async function pick(id: string) {
      await silently(async () => {
        const items = await waitOptions();
        learn(items);
        items.find((el) => el.dataset.testId === `bard-mode-option-${id}`)?.click();
      });
      setTimeout(render, 300);
    }

    /** Cheap update of which chip is active, without rebuilding the chips. */
    function syncActive() {
      for (const chip of document.querySelectorAll<HTMLElement>(".ggpp-ms-chip")) {
        const m = catalog.find((x) => x.id === chip.dataset.mode);
        if (m) chip.setAttribute("aria-pressed", String(isCurrent(m)));
      }
    }
    ctx.setInterval(syncActive, 1500);

    function render() {
      const list = pins.map((p) => catalog.find((m) => m.id === p)).filter((m): m is Mode => !!m);
      document.body.classList.toggle("ggpp-ms-hide", ctx.settings.hideNativeTrigger && list.length > 0);
      document.body.classList.toggle("ggpp-ms-no-chevron", ctx.settings.hideTriggerChevron);
      markTriggerChevrons(trigger());
      document.body.classList.toggle("ggpp-ms-compact-menu", ctx.settings.compactMenuWidth);
      bars.forEach((bar) =>
        bar.replaceChildren(
          ...list.map((m) =>
            h(
              "button",
              {
                class: "ggpp-ms-chip",
                type: "button",
                title: m.hint ? `${m.name} — ${m.hint}` : m.name,
                "aria-pressed": String(isCurrent(m)),
                dataset: { mode: m.id },
                onclick: (e: Event) => {
                  e.stopPropagation();
                  if (!isCurrent(m)) void pick(m.id);
                },
              },
              m.name,
            ),
          ),
        ),
      );
    }

    ctx.cleanup(
      gemini.watch(`bard-mode-switcher, ${gemini.SEL.modeButton}`, (sw) => {
        if (!sw.matches("bard-mode-switcher") && sw.closest("bard-mode-switcher")) return;
        const host = sw.closest(".model-picker-container") ?? sw;
        const bar = h("span", { class: "ggpp-ms" });
        host.before(bar);
        bars.add(bar);
        markTriggerChevrons(sw);
        render();
        // Keep the active chip in sync with the picker label.
        // Gemini may swap the whole button when the model changes, so watch the switcher subtree.
        const mo = new MutationObserver(() => {
          markTriggerChevrons(sw);
          void nextFrame(syncActive);
        });
        mo.observe(sw, { attributes: true, attributeFilter: ["aria-label"], childList: true, subtree: true, characterData: true });
        return () => {
          mo.disconnect();
          bar.remove();
          bars.delete(bar);
        };
      }),
    );
    ctx.cleanup(() => document.body.classList.remove("ggpp-ms-hide", "ggpp-ms-silent", "ggpp-ms-no-chevron", "ggpp-ms-compact-menu"));
    ctx.on("settings:betterModeSelect", render);
    render();

    // Lets other plugins (BetterQueue) read and switch the model.
    ctx.provide("models", {
      current: () => catalog.find(isCurrent)?.name ?? currentName(),
      list: () => catalog,
      async pickByName(name: string) {
        const target = cleanModelName(name);
        if (!target) return false;
        const m =
          catalog.find((x) => cleanModelName(x.name) === target) ??
          catalog.find((x) => cleanModelName(x.name).toLowerCase() === target.toLowerCase());
        if (!m || isCurrent(m)) return !!m;
        await pick(m.id);
        return true;
      },
    } satisfies ModelsApi);


    window.addEventListener(
      "keydown",
      (e) => {
        if (!ctx.settings.shortcut || e.key.toLowerCase() !== "m" || !e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat || e.isComposing) return;
        if (isEditable(e.target) && !gemini.editor()?.contains(e.target as Node)) return;
        const list = pins.map((p) => catalog.find((m) => m.id === p)).filter((m): m is Mode => !!m);
        if (list.length < 2 || !trigger()) return;
        e.preventDefault();
        e.stopPropagation();
        const i = list.findIndex(isCurrent);
        void pick(list[(i + 1) % list.length].id);
      },
      { capture: true, signal: ctx.signal },
    );

    // Pin editor inside the plugin's settings dialog.
    ctx.provide("panel:betterModeSelect", (el: HTMLElement) => {
      const draw = () => {
        if (!catalog.length) {
          el.replaceChildren(
            h("p", { class: "ggpp-muted" }, "Open Gemini's model picker once so GG++ can learn your models, or:"),
            ui.button("Learn models now", () => void silently(async () => learn(await waitOptions())).then(draw)),
          );
          return;
        }
        const ordered = [...pins.map((p) => catalog.find((m) => m.id === p)!).filter(Boolean), ...catalog.filter((m) => !pins.includes(m.id))];
        el.replaceChildren(
          h("div", { class: "ggpp-section-label" }, "Pinned models"),
          ...ordered.map((m) => {
            const i = pins.indexOf(m.id);
            const move = (d: number) => {
              const j = i + d;
              if (i < 0 || j < 0 || j >= pins.length) return;
              [pins[i], pins[j]] = [pins[j], pins[i]];
              void ctx.data.set("pins", pins);
              draw();
              render();
            };
            return h(
              "div",
              { class: "ggpp-ms-row" },
              h("span", null, m.name, m.hint && h("small", null, m.hint)),
              ui.iconButton(I.chevronDown, "Move down", () => move(1)),
              ui.iconButton(["M18 15l-6-6-6 6"], "Move up", () => move(-1)),
              ui.switch(i >= 0, (on) => {
                pins = on ? [...pins, m.id] : pins.filter((p) => p !== m.id);
                void ctx.data.set("pins", pins);
                draw();
                render();
              }),
            );
          }),
        );
      };
      draw();
    });
  },
});
