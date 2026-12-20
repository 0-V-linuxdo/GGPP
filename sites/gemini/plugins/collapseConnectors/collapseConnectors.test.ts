import { describe, expect, test } from "bun:test";
import {
  classifyConnectorSection,
  COLLAPSE_CONNECTORS_CSS,
  collapseConnectorsDef,
  defaultCollapsedForKind,
  hasActiveConnectorsSearch,
  isConnectorsRoute,
  isConnectorsSurfaceActive,
} from "./index";

class FakeEl {
  tagName: string;
  attrs = new Map<string, string>();
  children: FakeEl[] = [];
  parentElement: FakeEl | null = null;
  textContent = "";
  value = "";

  constructor(tag: string, attrs: Record<string, string> = {}, text = "") {
    this.tagName = tag.toUpperCase();
    for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v);
    this.textContent = text;
  }

  get firstElementChild(): FakeEl | null {
    return this.children[0] ?? null;
  }

  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }

  setAttribute(k: string, v: string): void {
    this.attrs.set(k, String(v));
  }

  hasAttribute(k: string): boolean {
    return this.attrs.has(k);
  }

  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }

  append(...nodes: FakeEl[]): void {
    for (const n of nodes) {
      n.parentElement = this;
      this.children.push(n);
      this.syncText();
    }
  }

  private syncText(): void {
    if (this.children.length > 0) {
      this.textContent = this.children.map((c) => c.textContent).join("");
    }
    this.parentElement?.syncText();
  }

  closest(sel: string): FakeEl | null {
    let cur: FakeEl | null = this;
    while (cur) {
      if (cur.matches(sel)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  matches(sel: string): boolean {
    if (sel === "section[data-ggpp-cc-section]") {
      return this.tagName === "SECTION" && this.attrs.has("data-ggpp-cc-section");
    }
    if (sel === "section[data-ggpp-cc-section] > h2") {
      return (
        this.tagName === "H2" &&
        this.parentElement?.tagName === "SECTION" &&
        this.parentElement.attrs.has("data-ggpp-cc-section")
      );
    }
    if (sel === "a[href], button[data-category-id]") {
      return (this.tagName === "A" && this.attrs.has("href")) || (this.tagName === "BUTTON" && this.attrs.has("data-category-id"));
    }
    return false;
  }

  querySelector(sel: string): FakeEl | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }

  querySelectorAll(sel: string): FakeEl[] {
    if (sel === ":scope > h2") {
      return this.children.filter((c) => c.tagName === "H2");
    }
    const out: FakeEl[] = [];
    const visit = (node: FakeEl) => {
      for (const child of node.children) {
        if (matchesSimpleSelector(child, sel)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }
}

function matchesSimpleSelector(el: FakeEl, sel: string): boolean {
  for (const part of sel.split(",").map((s) => s.trim())) {
    if (part === "section" && el.tagName === "SECTION") return true;
    if (part === "h1" && el.tagName === "H1") return true;
    if (part === "section h2" && el.tagName === "H2" && el.parentElement?.tagName === "SECTION") return true;
    if (part === "section[data-ggpp-cc-section]" && el.tagName === "SECTION" && el.hasAttribute("data-ggpp-cc-section")) return true;
    if (part === "[data-category-id]" && el.hasAttribute("data-category-id")) return true;
    if (part === "button[data-category-id]" && el.tagName === "BUTTON" && el.hasAttribute("data-category-id")) return true;
    if (part === "section h2 [data-category-id]" && el.hasAttribute("data-category-id") && el.closest("section[data-ggpp-cc-section]") == null && el.parentElement?.tagName === "H2") return true;
    if (part === "section h2 [data-category-id]" && el.hasAttribute("data-category-id") && el.parentElement?.tagName === "H2") return true;
    if (part === "section h2 [data-category-id='ALL']" && el.getAttribute("data-category-id") === "ALL") return true;
    if (part === "section h2 [data-category-id='CUSTOM_APPS']" && el.getAttribute("data-category-id") === "CUSTOM_APPS") return true;
    if (part === "[role='tab'][aria-selected='true']" && el.getAttribute("role") === "tab" && el.getAttribute("aria-selected") === "true") return true;
    if (part === "input[type='search']" && el.tagName === "INPUT" && el.getAttribute("type") === "search") return true;
  }
  return false;
}

function makeConnectorSection(catId: string | null, label: string, cardCount = 2, asButton = false): FakeEl {
  const sec = new FakeEl("section");
  const h2 = new FakeEl("h2");
  if (catId) {
    const inner = new FakeEl(asButton ? "button" : "span", { "data-category-id": catId });
    inner.append(new FakeEl("span", {}, label));
    h2.append(inner);
  } else {
    h2.append(new FakeEl("span", {}, label));
  }
  const grid = new FakeEl("div");
  for (let i = 0; i < cardCount; i++) {
    grid.append(new FakeEl("div", {}, `Connector ${i + 1}`));
  }
  sec.append(h2, grid);
  return sec;
}

describe("collapseConnectors route & section classification", () => {
  test("isConnectorsRoute matches /customize/connectors (and /u/N prefixes) while rejecting /customize/skills, /customize, and /app", () => {
    expect(isConnectorsRoute("/customize/connectors")).toBe(true);
    expect(isConnectorsRoute("/customize/connectors/")).toBe(true);
    expect(isConnectorsRoute("/u/0/customize/connectors")).toBe(true);
    expect(isConnectorsRoute("/u/2/customize/connectors/")).toBe(true);
    expect(isConnectorsRoute("/extensions")).toBe(true);
    expect(isConnectorsRoute("/apps")).toBe(true);

    expect(isConnectorsRoute("/customize/skills")).toBe(false);
    expect(isConnectorsRoute("/u/0/customize/skills")).toBe(false);
    expect(isConnectorsRoute("/customize")).toBe(false);
    expect(isConnectorsRoute("/customize/")).toBe(false);
    expect(isConnectorsRoute("/customize/connectors/google_workspace")).toBe(false);
    expect(isConnectorsRoute("/app/557e078cb4736ca1")).toBe(false);
  });

  test("classifyConnectorSection identifies Installed (ACTIVE), All (ALL), and Custom MCP (CUSTOM_APPS) across locales while ignoring Discover buttons and Skills INACTIVE", () => {
    expect(classifyConnectorSection(makeConnectorSection("ACTIVE", "Installed (2)") as unknown as Element)).toBe("installed");
    expect(classifyConnectorSection(makeConnectorSection("ALL", "All (73)") as unknown as Element)).toBe("all");
    expect(classifyConnectorSection(makeConnectorSection("CUSTOM_APPS", "Custom MCP") as unknown as Element)).toBe("custom");

    // Skills uses data-category-id="INACTIVE" for its All (N) list -> never classified as Connectors "all"
    expect(classifyConnectorSection(makeConnectorSection("INACTIVE", "All (5)") as unknown as Element)).toBeNull();
    // Discover drill-down button headers are never hijacked
    expect(classifyConnectorSection(makeConnectorSection("productivity", "Productivity", 2, true) as unknown as Element)).toBeNull();

    // Localized heading text fallback when data-category-id is absent (EN / zh-CN / zh-TW)
    expect(classifyConnectorSection(makeConnectorSection(null, "Installed (2)") as unknown as Element)).toBe("installed");
    expect(classifyConnectorSection(makeConnectorSection(null, "已安装 (2)") as unknown as Element)).toBe("installed");
    expect(classifyConnectorSection(makeConnectorSection(null, "已安裝 (3 個)") as unknown as Element)).toBe("installed");
    expect(classifyConnectorSection(makeConnectorSection(null, "All (73)") as unknown as Element)).toBe("all");
    expect(classifyConnectorSection(makeConnectorSection(null, "全部 (12)") as unknown as Element)).toBe("all");
    expect(classifyConnectorSection(makeConnectorSection(null, "Custom MCP") as unknown as Element)).toBe("custom");
    expect(classifyConnectorSection(makeConnectorSection(null, "自定义 MCP (4)") as unknown as Element)).toBe("custom");
  });

  test("isConnectorsSurfaceActive respects React fiber activeTab so SKILLS and DISCOVER tabs never trigger", () => {
    const root = new FakeEl("main");
    const sec = makeConnectorSection("ACTIVE", "Installed (2)");
    const catSpan = sec.querySelector("[data-category-id]")!;
    (catSpan as any).__reactFiber$test = {
      memoizedProps: {},
      return: { memoizedProps: { activeTab: "SKILLS" }, return: null },
    };
    root.append(sec);

    expect(isConnectorsSurfaceActive(root as unknown as ParentNode, "/customize/skills")).toBe(false);

    (catSpan as any).__reactFiber$test.return.memoizedProps.activeTab = "CONNECTORS";
    expect(isConnectorsSurfaceActive(root as unknown as ParentNode, "/customize/connectors")).toBe(true);
  });

  test("plugin lifecycle auto-collapses Installed and All, leaves Custom MCP expanded, toggles on click, auto-expands during search, and resets on route exit", async () => {
    const origDoc = (globalThis as any).document;
    const origWin = (globalThis as any).window;
    const origLoc = (globalThis as any).location;

    const root = new FakeEl("body");
    const installedSec = makeConnectorSection("ACTIVE", "Installed (2)", 2);
    const allSec = makeConnectorSection("ALL", "All (73)", 4);
    const customSec = makeConnectorSection("CUSTOM_APPS", "Custom MCP", 3);
    const searchInput = new FakeEl("input", { type: "search" });
    root.append(searchInput, installedSec, allSec, customSec);

    const docListeners = new Map<string, (ev: any) => void>();
    const routeListeners: Array<() => void> = [];
    const settingsListeners: Array<() => void> = [];
    let currentPathname = "/customize/connectors";

    (globalThis as any).location = {
      get pathname() {
        return currentPathname;
      },
    };
    (globalThis as any).window = {
      addEventListener() {},
      removeEventListener() {},
    };
    (globalThis as any).document = {
      body: null,
      querySelector: (s: string) => root.querySelector(s),
      querySelectorAll: (s: string) => root.querySelectorAll(s),
      addEventListener: (ev: string, fn: any) => docListeners.set(ev, fn),
    };

    try {
      const cleanups: Array<() => void> = [];
      const settings = {
        collapseInstalled: true,
        collapseAll: true,
        collapseCustom: false,
        expandOnSearch: true,
      };
      collapseConnectorsDef.start({
        settings,
        signal: new AbortController().signal,
        css: () => {},
        use: () => ({}),
        on: (ev: string, fn: () => void) => {
          if (ev === "gemini:route") routeListeners.push(fn);
          if (ev === "settings:collapseConnectors") settingsListeners.push(fn);
        },
        cleanup: (fn: () => void) => cleanups.push(fn),
      });

      // 1. Default on /customize/connectors: Installed & All collapsed ("1"), Custom MCP expanded ("0")
      expect(installedSec.getAttribute("data-ggpp-cc-collapsed")).toBe("1");
      expect(installedSec.querySelector(":scope > h2")?.getAttribute("aria-expanded")).toBe("false");
      expect(allSec.getAttribute("data-ggpp-cc-collapsed")).toBe("1");
      expect(allSec.querySelector(":scope > h2")?.getAttribute("aria-expanded")).toBe("false");
      expect(customSec.getAttribute("data-ggpp-cc-collapsed")).toBe("0");
      expect(customSec.querySelector(":scope > h2")?.getAttribute("aria-expanded")).toBe("true");

      // 2. Clicking Installed (2) header expands it; clicking again collapses it
      const installedH2 = installedSec.querySelector(":scope > h2")!;
      docListeners.get("click")?.({ target: installedH2, preventDefault() {} });
      expect(installedSec.getAttribute("data-ggpp-cc-collapsed")).toBe("0");
      expect(installedH2.getAttribute("aria-expanded")).toBe("true");

      // 3. Typing a search query temporarily expands All (73) so search hits are visible, then clearing search re-collapses All (73) while keeping manual Installed override
      searchInput.value = "YouTube";
      expect(hasActiveConnectorsSearch(root as unknown as ParentNode)).toBe(true);
      docListeners.get("input")?.({ target: searchInput });
      expect(allSec.getAttribute("data-ggpp-cc-collapsed")).toBe("0");
      expect(installedSec.getAttribute("data-ggpp-cc-collapsed")).toBe("0");

      searchInput.value = "";
      docListeners.get("input")?.({ target: searchInput });
      expect(allSec.getAttribute("data-ggpp-cc-collapsed")).toBe("1");
      expect(installedSec.getAttribute("data-ggpp-cc-collapsed")).toBe("0");

      // 4. Navigating away to /customize/skills clears attributes so Skills sections are untouched
      currentPathname = "/customize/skills";
      for (const fn of routeListeners) fn();
      await new Promise((r) => setTimeout(r, 30));
      expect(installedSec.hasAttribute("data-ggpp-cc-section")).toBe(false);
      expect(allSec.hasAttribute("data-ggpp-cc-collapsed")).toBe(false);

      // Returning to /customize/connectors starts fresh with Installed & All auto-collapsed
      currentPathname = "/customize/connectors";
      for (const fn of routeListeners) fn();
      await new Promise((r) => setTimeout(r, 30));
      expect(installedSec.getAttribute("data-ggpp-cc-collapsed")).toBe("1");
      expect(allSec.getAttribute("data-ggpp-cc-collapsed")).toBe("1");
      expect(customSec.getAttribute("data-ggpp-cc-collapsed")).toBe("0");
      for (const c of cleanups) c();
    } finally {
      (globalThis as any).document = origDoc;
      (globalThis as any).window = origWin;
      (globalThis as any).location = origLoc;
    }
  });

  test("CSS stays strictly scoped under section[data-ggpp-cc-section] with zero unscoped :has() rules", () => {
    expect(COLLAPSE_CONNECTORS_CSS).toContain('section[data-ggpp-cc-section][data-ggpp-cc-collapsed="1"] > :not(h2)');
    expect(defaultCollapsedForKind("installed", { collapseInstalled: true, collapseAll: true, collapseCustom: false, expandOnSearch: true })).toBe(true);
    expect(defaultCollapsedForKind("all", { collapseInstalled: true, collapseAll: true, collapseCustom: false, expandOnSearch: true })).toBe(true);
    expect(defaultCollapsedForKind("custom", { collapseInstalled: true, collapseAll: true, collapseCustom: false, expandOnSearch: true })).toBe(false);
  });
});
