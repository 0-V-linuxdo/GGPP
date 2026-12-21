import { definePlugin } from "../../shims/types";
import { eventElement, isStreamingOrEditorNode } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";

/**
 * Auto-collapse the "Installed (N)" (`ACTIVE`) and "All (N)" (`ALL`) sections on
 * Gemini's Connectors page (`/customize/connectors`), keeping Custom MCP connectors
 * (`CUSTOM_APPS`) immediately accessible while making section headers clickable to
 * expand or collapse on demand.
 */

export type ConnectorSectionKind = "installed" | "all" | "custom";

const CONNECTORS_ROUTE_RE = /^\/(?:u\/\d+\/)?(?:customize\/connectors|extensions|apps)\/?$/i;
const SKILLS_OR_DISCOVER_SUBROUTE_RE = /^\/(?:u\/\d+\/)?(?:customize\/skills|skills)(?:\/|$)/i;
const CONNECTORS_TAB_LABEL_RE = /^(?:connectors?|连接器|連接器)$/i;

const INSTALLED_HEADING_RE =
  /^(?:installed|active|connected|已安装|已安裝|已启用|已啟用|已连接|已連接)(?:\s*[(（][^()（）]*[)）])?$/i;
const ALL_HEADING_RE =
  /^(?:all|all\s+connectors?|available|全部|所有|全部连接器|全部連接器)(?:\s*[(（][^()（）]*[)）])?$/i;
const CUSTOM_HEADING_RE =
  /^(?:custom(?:\s+mcp|\s+apps?|\s+connectors?)?|自定义(?:\s*(?:mcp|应用|连接器))?|自訂(?:\s*(?:mcp|應用程式|連接器))?)(?:\s*[(（][^()（）]*[)）])?$/i;

const CHEVRON_MASK_SVG =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.25' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")";

/** Check if the URL pathname points to the top-level Connectors list page. */
export function isConnectorsRoute(pathname: string | null | undefined): boolean {
  const clean = String(pathname ?? "").trim();
  if (!clean || SKILLS_OR_DISCOVER_SUBROUTE_RE.test(clean)) return false;
  return CONNECTORS_ROUTE_RE.test(clean);
}

/** Read Neon Island's `activeTab` prop (`"CONNECTORS" | "SKILLS" | "DISCOVER"`) from ancestor React fibers when available. */
export function readCustomizeActiveTabFromFiber(el: Element | null | undefined): string | null {
  if (!el) return null;
  try {
    const raw: any = (el as any).wrappedJSObject ?? el;
    let fiber: any = null;
    for (const k of Object.keys(raw)) {
      if (k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")) {
        fiber = raw[k];
        break;
      }
    }
    let cur = fiber;
    for (let d = 0; cur && d < 20; d++) {
      const tab = cur.memoizedProps?.activeTab;
      if (typeof tab === "string" && tab) return tab;
      cur = cur.return;
    }
  } catch {
    /* ignore Xray / test stubs */
  }
  return null;
}

/** Determine whether the current page / DOM root is actively showing the Connectors catalog surface. */
export function isConnectorsSurfaceActive(
  doc: Document | ParentNode = document,
  pathname: string = typeof location !== "undefined" ? location.pathname : "",
): boolean {
  if (SKILLS_OR_DISCOVER_SUBROUTE_RE.test(pathname)) return false;

  const sampleCat = doc.querySelector?.("section h2 [data-category-id], section h2");
  const fiberTab = readCustomizeActiveTabFromFiber(sampleCat);
  if (fiberTab) return fiberTab === "CONNECTORS";

  if (isConnectorsRoute(pathname)) return true;

  // Fallback for tab-switched or embedded Customize surfaces: verify selected tab & H1 say "Connectors"
  const activeTabs = Array.from(doc.querySelectorAll?.("[role='tab'][aria-selected='true']") ?? []);
  if (activeTabs.length > 0) {
    return activeTabs.some((t) => CONNECTORS_TAB_LABEL_RE.test((t.textContent ?? "").trim()));
  }
  const h1 = doc.querySelector?.("h1");
  if (h1 && CONNECTORS_TAB_LABEL_RE.test((h1.textContent ?? "").trim())) {
    // Distinguish Connectors (`ALL` / `CUSTOM_APPS`) from Skills (`INACTIVE`)
    if (doc.querySelector?.("section h2 [data-category-id='ALL'], section h2 [data-category-id='CUSTOM_APPS']")) {
      return true;
    }
  }
  return false;
}

/** Classify a `<section>` on the Connectors surface as `"installed"`, `"all"`, `"custom"`, or `null`. */
export function classifyConnectorSection(sectionEl: Element | null | undefined): ConnectorSectionKind | null {
  if (!sectionEl || sectionEl.tagName?.toUpperCase() !== "SECTION") return null;
  const h2 = sectionEl.querySelector(":scope > h2") ?? (sectionEl.firstElementChild?.tagName?.toUpperCase() === "H2" ? sectionEl.firstElementChild : null);
  if (!h2) return null;

  // Never hijack Discover category drill-down `<button data-category-id="...">` headers.
  if (h2.querySelector("button[data-category-id]")) return null;

  const catEl = h2.querySelector("[data-category-id]");
  const catId = (catEl?.getAttribute("data-category-id") ?? "").trim().toUpperCase();
  if (catId === "ACTIVE") return "installed";
  if (catId === "ALL") return "all";
  if (catId === "CUSTOM_APPS" || catId === "CUSTOM") return "custom";
  if (catId) return null;

  // Also check React fiber key (`key="ACTIVE" | "ALL" | "CUSTOM_APPS"`) when `data-category-id` is absent
  try {
    const raw: any = (sectionEl as any).wrappedJSObject ?? sectionEl;
    const fk = Object.keys(raw).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
    let cur = fk ? raw[fk] : null;
    for (let d = 0; cur && d < 6; d++) {
      if (cur.key === "ACTIVE") return "installed";
      if (cur.key === "ALL") return "all";
      if (cur.key === "CUSTOM_APPS" || cur.key === "CUSTOM") return "custom";
      cur = cur.return;
    }
  } catch {
    /* ignore */
  }

  const text = (h2.textContent ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  if (INSTALLED_HEADING_RE.test(text)) return "installed";
  if (ALL_HEADING_RE.test(text)) return "all";
  if (CUSTOM_HEADING_RE.test(text)) return "custom";
  return null;
}

/** Check whether the Connectors search input currently has a non-empty filter query. */
export function hasActiveConnectorsSearch(doc: Document | ParentNode = document): boolean {
  const inputs = Array.from(
    doc.querySelectorAll?.<HTMLInputElement>("input[type='search'], input[role='searchbox'], input[enterkeyhint='search']") ?? [],
  );
  for (const inp of inputs) {
    if (typeof inp.value === "string" && inp.value.trim().length > 0) return true;
  }
  const sample = doc.querySelector?.("section h2");
  if (sample) {
    try {
      const raw: any = (sample as any).wrappedJSObject ?? sample;
      const fk = Object.keys(raw).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
      let cur = fk ? raw[fk] : null;
      for (let d = 0; cur && d < 16; d++) {
        if (cur.memoizedProps?.hasActiveSearchQuery === true) return true;
        cur = cur.return;
      }
    } catch {
      /* ignore */
    }
  }
  return false;
}

export interface CollapseConnectorsConfig {
  collapseInstalled: boolean;
  collapseAll: boolean;
  collapseCustom: boolean;
  expandOnSearch: boolean;
}

export function defaultCollapsedForKind(kind: ConnectorSectionKind, cfg: CollapseConnectorsConfig): boolean {
  if (kind === "installed") return Boolean(cfg.collapseInstalled);
  if (kind === "all") return Boolean(cfg.collapseAll);
  return Boolean(cfg.collapseCustom);
}

export const COLLAPSE_CONNECTORS_CSS = `
  section[data-ggpp-cc-section] > h2 {
    cursor: pointer !important;
    user-select: none !important;
    -webkit-user-select: none !important;
    border-radius: 8px;
    padding: 4px 8px !important;
    margin-inline-start: -8px !important;
    width: fit-content !important;
    transition: background-color 0.14s ease;
  }
  section[data-ggpp-cc-section] > h2:hover,
  section[data-ggpp-cc-section] > h2:focus-visible {
    background-color: color-mix(in srgb, currentColor 8%, transparent);
    outline: none;
  }
  section[data-ggpp-cc-section] > h2 > [data-category-id],
  section[data-ggpp-cc-section] > h2:not(:has(> [data-category-id])) {
    display: inline-flex !important;
    align-items: center !important;
    gap: 6px !important;
  }
  section[data-ggpp-cc-section] > h2 > [data-category-id]::after,
  section[data-ggpp-cc-section] > h2:not(:has(> [data-category-id]))::after {
    content: "";
    display: inline-block;
    flex: none;
    width: 16px;
    height: 16px;
    background-color: currentColor;
    opacity: 0.58;
    -webkit-mask: ${CHEVRON_MASK_SVG} center / 16px 16px no-repeat;
    mask: ${CHEVRON_MASK_SVG} center / 16px 16px no-repeat;
    transform: rotate(0deg);
    transition: transform 0.16s cubic-bezier(0.2, 0, 0, 1), opacity 0.14s ease;
  }
  section[data-ggpp-cc-section] > h2:hover > [data-category-id]::after,
  section[data-ggpp-cc-section] > h2:hover:not(:has(> [data-category-id]))::after {
    opacity: 0.88;
  }
  section[data-ggpp-cc-section][data-ggpp-cc-collapsed="1"] > h2 > [data-category-id]::after,
  section[data-ggpp-cc-section][data-ggpp-cc-collapsed="1"] > h2:not(:has(> [data-category-id]))::after {
    transform: rotate(-90deg);
  }
  section[data-ggpp-cc-section][data-ggpp-cc-collapsed="1"] > :not(h2) {
    display: none !important;
  }
  section[data-ggpp-cc-section][data-ggpp-cc-collapsed="1"] {
    gap: 0 !important;
    row-gap: 0 !important;
    margin-bottom: 14px !important;
  }
  @media (prefers-reduced-motion: reduce) {
    section[data-ggpp-cc-section] > h2,
    section[data-ggpp-cc-section] > h2 > [data-category-id]::after,
    section[data-ggpp-cc-section] > h2:not(:has(> [data-category-id]))::after {
      transition: none;
    }
  }
`;

export const collapseConnectorsDef = {
  id: "collapseConnectors",
  name: "CollapseConnectors",
  description: "Auto-collapse the Installed and All sections on the Connectors page, with click-to-toggle headers.",
  tags: ["Declutter", "Navigation"] as const,
  icon: I.fold,
  enabledByDefault: true,
  updated: "2026-12-20",
  dependencies: ["gemini"],
  settings: {
    collapseInstalled: {
      type: "boolean" as const,
      label: "Collapse Installed",
      description: "Start the Installed connectors group collapsed when opening Connectors.",
      default: true,
    },
    collapseAll: {
      type: "boolean" as const,
      label: "Collapse All",
      description: "Start the All connectors group collapsed when opening Connectors.",
      default: true,
    },
    collapseCustom: {
      type: "boolean" as const,
      label: "Collapse Custom MCP",
      description: "Also start the Custom MCP connectors group collapsed.",
      default: false,
    },
    expandOnSearch: {
      type: "boolean" as const,
      label: "Expand while searching",
      description: "Temporarily expand collapsed connector groups while typing in the search box.",
      default: true,
    },
  },
  start(ctx: any) {
    ctx.use<GeminiApi>("gemini");
    ctx.css(COLLAPSE_CONNECTORS_CSS);

    const readConfig = (): CollapseConnectorsConfig => ({
      collapseInstalled: ctx.settings.collapseInstalled !== false,
      collapseAll: ctx.settings.collapseAll !== false,
      collapseCustom: Boolean(ctx.settings.collapseCustom),
      expandOnSearch: ctx.settings.expandOnSearch !== false,
    });

    /** Manual user click overrides during the current Connectors surface visit. */
    const userOverrides = new Map<ConnectorSectionKind, boolean>();
    /** Manual user click overrides applied specifically while an active search query is present. */
    const searchOverrides = new Map<ConnectorSectionKind, boolean>();
    let wasOnConnectorsSurface = false;
    let wasSearching = false;

    const clearSectionAttributes = (sec: Element) => {
      sec.removeAttribute("data-ggpp-cc-section");
      sec.removeAttribute("data-ggpp-cc-collapsed");
      const h2 = sec.querySelector(":scope > h2") ?? (sec.firstElementChild?.tagName === "H2" ? sec.firstElementChild : null);
      if (h2 && h2.getAttribute("data-ggpp-cc-hdr") === "1") {
        h2.removeAttribute("data-ggpp-cc-hdr");
        h2.removeAttribute("role");
        h2.removeAttribute("tabindex");
        h2.removeAttribute("aria-expanded");
      }
    };

    const clearAllEnhancedSections = () => {
      for (const sec of Array.from(document.querySelectorAll("section[data-ggpp-cc-section]"))) {
        clearSectionAttributes(sec);
      }
    };

    const applySectionState = (sec: HTMLElement, kind: ConnectorSectionKind, collapsed: boolean) => {
      if (sec.getAttribute("data-ggpp-cc-section") !== kind) {
        sec.setAttribute("data-ggpp-cc-section", kind);
      }
      const nextVal = collapsed ? "1" : "0";
      if (sec.getAttribute("data-ggpp-cc-collapsed") !== nextVal) {
        sec.setAttribute("data-ggpp-cc-collapsed", nextVal);
      }
      const h2 = (sec.querySelector(":scope > h2") ??
        (sec.firstElementChild?.tagName === "H2" ? sec.firstElementChild : null)) as HTMLElement | null;
      if (h2) {
        if (h2.getAttribute("data-ggpp-cc-hdr") !== "1") h2.setAttribute("data-ggpp-cc-hdr", "1");
        if (h2.getAttribute("role") !== "button") h2.setAttribute("role", "button");
        if (h2.getAttribute("tabindex") !== "0") h2.setAttribute("tabindex", "0");
        const expandedStr = collapsed ? "false" : "true";
        if (h2.getAttribute("aria-expanded") !== expandedStr) {
          h2.setAttribute("aria-expanded", expandedStr);
        }
      }
    };

    const sync = () => {
      const path = typeof location !== "undefined" ? location.pathname : "";
      const active = isConnectorsSurfaceActive(document, path);
      if (!active) {
        if (wasOnConnectorsSurface) {
          wasOnConnectorsSurface = false;
          wasSearching = false;
          userOverrides.clear();
          searchOverrides.clear();
          clearAllEnhancedSections();
        } else if (document.querySelector("section[data-ggpp-cc-section]")) {
          clearAllEnhancedSections();
        }
        return;
      }

      if (!wasOnConnectorsSurface) {
        wasOnConnectorsSurface = true;
        userOverrides.clear();
        searchOverrides.clear();
      }

      const cfg = readConfig();
      const searching = cfg.expandOnSearch && hasActiveConnectorsSearch(document);
      if (!searching && wasSearching) {
        searchOverrides.clear();
      }
      wasSearching = searching;

      const sections = Array.from(document.querySelectorAll<HTMLElement>("section"));
      for (const sec of sections) {
        const kind = classifyConnectorSection(sec);
        if (!kind) {
          if (sec.hasAttribute("data-ggpp-cc-section")) clearSectionAttributes(sec);
          continue;
        }
        let collapsed: boolean;
        if (searching) {
          collapsed = searchOverrides.get(kind) ?? false;
        } else if (userOverrides.has(kind)) {
          collapsed = userOverrides.get(kind)!;
        } else {
          collapsed = defaultCollapsedForKind(kind, cfg);
        }
        applySectionState(sec, kind, collapsed);
      }
    };

    const toggleHeaderSection = (h2: HTMLElement) => {
      const sec = h2.closest<HTMLElement>("section[data-ggpp-cc-section]");
      if (!sec) return;
      const kind = sec.getAttribute("data-ggpp-cc-section") as ConnectorSectionKind | null;
      if (!kind) return;
      const currentlyCollapsed = sec.getAttribute("data-ggpp-cc-collapsed") === "1";
      const nextCollapsed = !currentlyCollapsed;
      const cfg = readConfig();
      if (cfg.expandOnSearch && hasActiveConnectorsSearch(document)) {
        searchOverrides.set(kind, nextCollapsed);
      } else {
        userOverrides.set(kind, nextCollapsed);
      }
      applySectionState(sec, kind, nextCollapsed);
    };

    const targetOf = (ev: Event): HTMLElement | null => {
      const hit = eventElement(ev?.target);
      if (hit) return hit;
      const raw = ev?.target as HTMLElement | null;
      return raw && typeof raw.closest === "function" ? raw : null;
    };

    const onClick = (ev: MouseEvent) => {
      const target = targetOf(ev);
      const h2 = target?.closest?.<HTMLElement>("section[data-ggpp-cc-section] > h2");
      if (!h2) return;
      if (target?.closest?.("a[href], button[data-category-id]")) return;
      ev.preventDefault();
      toggleHeaderSection(h2);
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== "Enter" && ev.key !== " ") return;
      const target = targetOf(ev);
      if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA") return;
      const h2 = target?.closest?.<HTMLElement>("section[data-ggpp-cc-section] > h2");
      if (!h2) return;
      ev.preventDefault();
      toggleHeaderSection(h2);
    };

    let rafId = 0;
    const scheduleSync = () => {
      if (rafId) return;
      const sched =
        typeof requestAnimationFrame === "function"
          ? requestAnimationFrame
          : (cb: () => void) => setTimeout(cb, 16) as unknown as number;
      rafId = sched(() => {
        rafId = 0;
        sync();
      });
    };

    const onInputOrSearch = (ev: Event) => {
      const target = targetOf(ev) as HTMLInputElement | null;
      if (!target || target.tagName !== "INPUT") return;
      if (!wasOnConnectorsSurface && !isConnectorsRoute(location.pathname)) return;
      sync();
    };

    document.addEventListener("click", onClick, { signal: ctx.signal });
    document.addEventListener("keydown", onKeyDown, { signal: ctx.signal });
    document.addEventListener("input", onInputOrSearch, { capture: true, signal: ctx.signal });
    document.addEventListener("search", onInputOrSearch, { capture: true, signal: ctx.signal });
    window.addEventListener("popstate", scheduleSync, { signal: ctx.signal });

    ctx.on("gemini:route", () => scheduleSync());
    ctx.on("settings:collapseConnectors", () => {
      userOverrides.clear();
      searchOverrides.clear();
      sync();
    });

    const MO_SKIP_SEL = "[data-chat-composer-dock], input-container, #ggpp-layer";
    const mo =
      typeof MutationObserver === "function"
        ? new MutationObserver((records) => {
            const path = typeof location !== "undefined" ? location.pathname : "";
            const maybeCustomize =
              path.includes("/customize") ||
              path.includes("/extensions") ||
              path.includes("/apps") ||
              wasOnConnectorsSurface;
            if (!maybeCustomize) return;
            for (let i = 0; i < records.length; i++) {
              const r = records[i];
              if (r.type === "attributes") {
                const attr = r.attributeName ?? "";
                if (attr.startsWith("data-ggpp-cc") || attr === "role" || attr === "tabindex" || attr === "aria-expanded") {
                  continue;
                }
              }
              if (isStreamingOrEditorNode(r.target)) continue;
              const t = r.target as Element | null;
              if (t?.closest?.(MO_SKIP_SEL)) continue;
              scheduleSync();
              return;
            }
          })
        : null;
    if (mo && document.body) {
      mo.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["aria-selected", "data-category-id"],
      });
    }

    sync();

    ctx.cleanup(() => {
      mo?.disconnect();
      if (rafId && typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
      rafId = 0;
      userOverrides.clear();
      searchOverrides.clear();
      clearAllEnhancedSections();
    });
  },
};

export default definePlugin(collapseConnectorsDef as any);
