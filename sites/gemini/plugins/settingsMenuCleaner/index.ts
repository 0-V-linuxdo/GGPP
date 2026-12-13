import { definePlugin } from "../../shims/types";
import { coerceListSetting } from "../../runtime";
import { debounce, h, icon } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { isNestedOverlayMenu } from "../menus/overlayMenu";
import {
  findEmptySectionHeaderIndices,
  isProtectedGgppRow,
  isSettingsMenuPanel,
  isSettingsSectionHeader,
  matchBuiltInSettingsItem,
  normalizeSettingsItemLabel,
  SETTINGS_MENU_ITEMS,
  SETTINGS_PANEL_SEL,
  SETTINGS_ROW_SEL,
  shouldHideSettingsItem,
} from "./rules";

const CSS = `
.ggpp-smc-hidden {
  display: none !important;
}
.ggpp-smc-row {
  position: relative !important;
}
.ggpp-smc-hide-btn {
  position: absolute;
  right: 34px;
  top: 50%;
  transform: translateY(-50%);
  width: 22px;
  height: 22px;
  padding: 0;
  margin: 0;
  border: none;
  border-radius: 6px;
  background: color-mix(in srgb, var(--ggpp-surface, #282a2c) 92%, transparent);
  border: 1px solid var(--ggpp-border-soft, #333537);
  color: var(--ggpp-fg-2, #c4c7c5);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s ease, color 0.1s ease, background 0.1s ease;
  z-index: 5;
}
.ggpp-smc-row:not(.ggpp-smc-has-trail) > .ggpp-smc-hide-btn {
  right: 10px;
}
.ggpp-smc-row:hover > .ggpp-smc-hide-btn,
.ggpp-smc-row:focus-within > .ggpp-smc-hide-btn {
  opacity: 1;
  pointer-events: auto;
}
.ggpp-smc-hide-btn:hover {
  background: var(--ggpp-hover, rgb(227 227 227 / 14%));
  color: var(--ggpp-fg, #e3e3e3);
}
.ggpp-smc-hide-btn svg {
  width: 13px;
  height: 13px;
}
.ggpp-smc-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 14px;
  margin-top: 2px;
  border-top: 1px solid var(--ggpp-border-soft, rgb(255 255 255 / 10%));
  font-size: 12px;
  color: var(--ggpp-fg-3, #8e918f);
}
.ggpp-smc-footer button {
  border: none;
  background: transparent;
  color: var(--ggpp-accent, #a8c7fa);
  font-size: 12px;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 6px;
}
.ggpp-smc-footer button:hover {
  background: var(--ggpp-hover, rgb(227 227 227 / 8%));
}
`;

function buildBuiltInSettingsSchema() {
  const out: Record<string, { type: "boolean"; label: string; description: string; default: boolean }> = {};
  for (const item of SETTINGS_MENU_ITEMS) {
    out[item.key] = {
      type: "boolean",
      label: item.label,
      description: `Hide "${item.label.replace(/^Hide\s+/i, "")}" in Gemini's Settings popup (${item.section}).`,
      default: false,
    };
  }
  return out;
}

function extractRowText(row: Element): string {
  const labelEl = row.querySelector?.(
    ".gem-menu-item-label, .mat-mdc-menu-item-text, .mdc-list-item__primary-text, [class*='label' i]:not([class*='ggpp-'])",
  );
  if (labelEl) {
    const clone = labelEl.cloneNode(true) as HTMLElement;
    clone.querySelectorAll?.("mat-icon, gem-icon, svg, [class*='ggpp-'], [class*='shortcut' i]").forEach((n) => n.remove());
    const t = normalizeSettingsItemLabel(clone.textContent ?? "");
    if (t) return t;
  }
  const clone = row.cloneNode(true) as HTMLElement;
  clone.querySelectorAll?.("mat-icon, gem-icon, svg, [class*='ggpp-'], [class*='shortcut' i]").forEach((n) => n.remove());
  return normalizeSettingsItemLabel(clone.textContent ?? "");
}

function rowHasTrailingIndicator(row: Element): boolean {
  if (row.getAttribute("aria-haspopup") === "menu") return true;
  if (row.classList?.contains("mat-mdc-menu-item-submenu-trigger")) return true;
  if (row.querySelector?.("[class*='shortcut' i], [fonticon='chevron_right'], [data-mat-icon-name='chevron_right']")) return true;
  return /(?:⌘|Ctrl\+)/.test(row.textContent ?? "");
}

export default definePlugin({
  id: "settingsMenuCleaner",
  name: "SettingsMenuCleaner",
  description: "Hide unwanted items from Gemini's bottom-left Settings popup menu (with one-click hover hide and per-item toggles).",
  tags: ["Declutter"],
  icon: I.eyeOff,
  enabledByDefault: true,
  updated: "2026-12-13",
  dependencies: ["gemini"],
  liveSettings: true,
  settings: {
    quickHideButton: {
      type: "boolean",
      label: "Hover hide button",
      description: "Show a subtle eye-off button when hovering any native Settings menu item to hide it in one click.",
      default: true,
    },
    showRestoreFooter: {
      type: "boolean",
      label: "Show hidden-count footer",
      description: "Show a compact footer bar in the Settings popup when items are hidden so you can temporarily reveal or restore them.",
      default: false,
    },
    ...buildBuiltInSettingsSchema(),
    customHidden: {
      type: "list",
      label: "Extra items to hide",
      description: "Exact menu item labels (one per row) to hide in addition to the switches above.",
      placeholder: "e.g. Location",
      default: [] as string[],
    },
  },
  async start(ctx) {
    ctx.css(CSS);

    let quickHidden: string[] = Array.isArray(await ctx.data.get<string[]>("quickHidden", []))
      ? (await ctx.data.get<string[]>("quickHidden", [])).map((s) => normalizeSettingsItemLabel(String(s)).toLowerCase()).filter(Boolean)
      : [];
    let revealHidden = false;
    let mutating = false;
    let scheduled = false;

    const persistQuick = debounce(() => {
      void ctx.data.set("quickHidden", quickHidden);
    }, 150);
    ctx.cleanup(() => persistQuick.cancel());

    ctx.on("data:changed", ({ key, value }: { key: string; value: unknown }) => {
      if (key !== "settingsMenuCleaner:quickHidden" || !Array.isArray(value)) return;
      quickHidden = value.map((s) => normalizeSettingsItemLabel(String(s)).toLowerCase()).filter(Boolean);
      scheduleScan();
    });

    const getEnabledBuiltInKeys = (): Set<string> => {
      const s = new Set<string>();
      for (const item of SETTINGS_MENU_ITEMS) {
        if (ctx.settings[item.key]) s.add(item.key);
      }
      return s;
    };

    const getCustomHiddenLower = (): Set<string> => {
      const s = new Set<string>(quickHidden);
      for (const name of coerceListSetting(ctx.settings.customHidden)) {
        const clean = normalizeSettingsItemLabel(name).toLowerCase();
        if (clean) s.add(clean);
      }
      return s;
    };

    const hideLabel = (label: string) => {
      const def = matchBuiltInSettingsItem(label);
      if (def) {
        ctx.setSetting(def.key, true);
        scheduleScan();
        return;
      }
      const lower = normalizeSettingsItemLabel(label).toLowerCase();
      if (lower && !quickHidden.includes(lower)) {
        quickHidden = [...quickHidden, lower];
        persistQuick();
        scheduleScan();
      }
    };

    const restoreAll = () => {
      for (const item of SETTINGS_MENU_ITEMS) {
        if (ctx.settings[item.key]) ctx.setSetting(item.key, false);
      }
      if (coerceListSetting(ctx.settings.customHidden).length) {
        ctx.setSetting("customHidden", []);
      }
      if (quickHidden.length) {
        quickHidden = [];
        persistQuick();
      }
      revealHidden = false;
      scheduleScan();
    };

    const preventClose = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };

    function processPanel(panel: HTMLElement) {
      if (isNestedOverlayMenu(panel, document)) return;

      const enabledKeys = getEnabledBuiltInKeys();
      const customLower = getCustomHiddenLower();
      const rows = Array.from(panel.querySelectorAll<HTMLElement>(SETTINGS_ROW_SEL));
      if (!rows.length) return;

      // Track hidden state per row and organize by parent to collapse empty section headers.
      const rowHiddenMap = new Map<HTMLElement, boolean>();
      const parents = new Set<HTMLElement>();
      let hiddenCount = 0;

      for (const row of rows) {
        const label = extractRowText(row);
        if (!label || isProtectedGgppRow(row, label)) {
          row.classList.remove("ggpp-smc-hidden", "ggpp-smc-row", "ggpp-smc-has-trail");
          row.querySelector(":scope > .ggpp-smc-hide-btn")?.remove();
          rowHiddenMap.set(row, false);
          if (row.parentElement) parents.add(row.parentElement);
          continue;
        }

        const hidden = shouldHideSettingsItem(label, enabledKeys, customLower);
        if (hidden) hiddenCount++;
        const effectivelyHidden = hidden && !revealHidden;
        row.classList.toggle("ggpp-smc-hidden", effectivelyHidden);
        rowHiddenMap.set(row, effectivelyHidden);
        if (row.parentElement) parents.add(row.parentElement);

        const existingBtn = row.querySelector<HTMLElement>(":scope > .ggpp-smc-hide-btn");
        if (ctx.settings.quickHideButton && !effectivelyHidden) {
          row.classList.add("ggpp-smc-row");
          row.classList.toggle("ggpp-smc-has-trail", rowHasTrailingIndicator(row));
          const btnSig = `${label}|${hidden ? 1 : 0}`;
          if (!existingBtn || existingBtn.dataset.ggppSmcSig !== btnSig) {
            existingBtn?.remove();
            const btn = h(
              "button",
              {
                type: "button",
                class: "ggpp-smc-hide-btn",
                dataset: { ggppSmcSig: btnSig },
                "aria-label": hidden ? `Unhide ${label}` : `Hide ${label}`,
                title: hidden ? `Unhide ${label}` : `Hide ${label}`,
              },
              icon(I.eyeOff, 13),
            );
            btn.addEventListener("pointerdown", preventClose);
            btn.addEventListener("mousedown", preventClose);
            btn.addEventListener("click", (e) => {
              e.preventDefault();
              e.stopPropagation();
              if (hidden) {
                const def = matchBuiltInSettingsItem(label);
                if (def && ctx.settings[def.key]) ctx.setSetting(def.key, false);
                const lower = normalizeSettingsItemLabel(label).toLowerCase();
                if (quickHidden.includes(lower)) {
                  quickHidden = quickHidden.filter((x) => x !== lower);
                  persistQuick();
                }
                scheduleScan();
              } else {
                hideLabel(label);
              }
            });
            row.append(btn);
          }
        } else {
          existingBtn?.remove();
          row.classList.remove("ggpp-smc-row", "ggpp-smc-has-trail");
        }
      }

      // Hide section headers whose items are all hidden.
      for (const parent of parents) {
        const children = Array.from(parent.children) as HTMLElement[];
        const classified = children.map((child) => {
          if (rowHiddenMap.has(child)) {
            return { kind: "item" as const, hidden: !!rowHiddenMap.get(child) };
          }
          if (isSettingsSectionHeader(child)) {
            return { kind: "header" as const };
          }
          return { kind: "other" as const };
        });
        const emptyHeaderIndices = findEmptySectionHeaderIndices(classified);
        children.forEach((child, idx) => {
          if (classified[idx].kind === "header") {
            child.classList.toggle("ggpp-smc-hidden", emptyHeaderIndices.has(idx));
          }
        });
      }

      // Optional restore footer bar (diffed by signature so hover/ripple never kills clicks).
      const existingFooter = panel.querySelector<HTMLElement>(".ggpp-smc-footer");
      const footerSig = `${hiddenCount}|${revealHidden ? 1 : 0}`;
      if (ctx.settings.showRestoreFooter && hiddenCount > 0) {
        if (!existingFooter || existingFooter.dataset.ggppSmcSig !== footerSig) {
          existingFooter?.remove();
          const footer = h(
            "div",
            { class: "ggpp-smc-footer", dataset: { ggppSmcSig: footerSig } },
            h("span", null, `${hiddenCount} hidden`),
            h(
              "div",
              null,
              h(
                "button",
                {
                  type: "button",
                  onmousedown: preventClose,
                  onclick: (e: MouseEvent) => {
                    e.preventDefault();
                    e.stopPropagation();
                    revealHidden = !revealHidden;
                    scheduleScan();
                  },
                },
                revealHidden ? "Hide again" : "Show",
              ),
              h(
                "button",
                {
                  type: "button",
                  onmousedown: preventClose,
                  onclick: (e: MouseEvent) => {
                    e.preventDefault();
                    e.stopPropagation();
                    restoreAll();
                  },
                },
                "Restore all",
              ),
            ),
          );
          const host = panel.querySelector<HTMLElement>(".mat-mdc-menu-content") ?? panel;
          host.append(footer);
        }
      } else {
        existingFooter?.remove();
      }
    }

    function scan() {
      scheduled = false;
      if (mutating) return;
      const panels = Array.from(document.querySelectorAll<HTMLElement>(SETTINGS_PANEL_SEL)).filter((p) =>
        isSettingsMenuPanel(p),
      );
      if (!panels.length) {
        revealHidden = false;
        return;
      }
      const panelSet = new Set(panels);
      const roots = panels.filter((p) => {
        let cur = p.parentElement;
        while (cur) {
          if (panelSet.has(cur)) return false;
          cur = cur.parentElement;
        }
        return true;
      });
      mutating = true;
      try {
        for (const p of roots) processPanel(p);
      } finally {
        mutating = false;
      }
    }

    function scheduleScan() {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(scan);
    }

    const isNoiseNode = (n: Node) =>
      n.nodeType === 1 &&
      ((n as Element).classList?.contains("mat-ripple-element") ||
        (n as Element).classList?.contains("ggpp-smc-hide-btn"));

    const mo = new MutationObserver((records) => {
      if (mutating) return;
      const relevant = records.some((r) => {
        for (const n of Array.from(r.addedNodes)) if (!isNoiseNode(n)) return true;
        for (const n of Array.from(r.removedNodes)) if (!isNoiseNode(n)) return true;
        return false;
      });
      if (relevant) scheduleScan();
    });
    if (document.body) {
      mo.observe(document.body, { childList: true, subtree: true });
    }
    scheduleScan();

    ctx.on("settings:settingsMenuCleaner", () => scheduleScan());

    ctx.cleanup(() => {
      mo.disconnect();
      document.querySelectorAll(".ggpp-smc-hide-btn, .ggpp-smc-footer").forEach((el) => el.remove());
      document.querySelectorAll(".ggpp-smc-hidden, .ggpp-smc-row, .ggpp-smc-has-trail").forEach((el) => {
        el.classList.remove("ggpp-smc-hidden", "ggpp-smc-row", "ggpp-smc-has-trail");
      });
    });
  },
});
