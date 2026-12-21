import { describe, expect, test } from "bun:test";
import {
  addLibraryIcon,
  DEFAULT_ICON_LIBRARY,
  emptyMentionState,
  isFixedFooterLabel,
  isSvgIconUrl,
  moveItemInSection,
  normalizeMentionKey,
  normalizeMentionState,
  removeLibraryIcon,
  resolveAutoIcon,
  sanitizeIconUrl,
  setCustomIcon,
  sortSectionItems,
  toggleHidden,
  toggleHiddenSection,
  togglePin,
} from "./store";
import {
  extractSectionHeaderText,
  findOrphanedDividerIndices,
  isConnectorsSection,
  isLeafIconSlot,
  isMentionDividerElement,
  isMentionPopup,
  isMissingIconSlot,
  isPlaceholderSvg,
  isSectionHeaderElement,
  isStylesSection,
  pickDefaultMentionRow,
  type MentionRowInfo,
} from "./dom";

describe("betterMentions store", () => {
  test("pinning moves items to top of section while keeping fixed footer last", () => {
    let state = emptyMentionState();
    state = togglePin(state, "Webcodex");
    state = togglePin(state, "Helium DevTools");

    const raw = [
      { key: normalizeMentionKey("Gemini Notebook"), label: "Gemini Notebook", ref: 1 },
      { key: normalizeMentionKey("Tabbit MCP"), label: "Tabbit MCP", ref: 2 },
      { key: normalizeMentionKey("Webcodex"), label: "Webcodex", ref: 3 },
      { key: normalizeMentionKey("Macbook RDC"), label: "Macbook RDC", ref: 4 },
      { key: normalizeMentionKey("Helium DevTools"), label: "Helium DevTools", ref: 5 },
      { key: normalizeMentionKey("View all connectors"), label: "View all connectors", ref: 6 },
    ];

    const sorted = sortSectionItems(raw, state, "connectors").map((x) => x.label);
    expect(sorted).toEqual([
      "Webcodex",
      "Helium DevTools",
      "Gemini Notebook",
      "Tabbit MCP",
      "Macbook RDC",
      "View all connectors",
    ]);
  });

  test("moveItemInSection reorders unpinned and pinned items and preserves filtered-out keys", () => {
    let state = emptyMentionState();
    const visible = ["gemini notebook", "tabbit mcp", "webcodex", "macbook rdc"];

    // Move "webcodex" (index 2) to index 0
    state = moveItemInSection(state, "connectors", visible, "webcodex", 0);
    expect(state.order.connectors).toEqual(["webcodex", "gemini notebook", "tabbit mcp", "macbook rdc"]);

    // Pin two items and swap them
    state = togglePin(state, "webcodex");
    state = togglePin(state, "tabbit mcp");
    state = moveItemInSection(state, "connectors", ["webcodex", "tabbit mcp", "gemini notebook"], "tabbit mcp", 0);
    expect(state.pinned).toEqual(["tabbit mcp", "webcodex"]);
  });

  test("isFixedFooterLabel matches English and Chinese connector/style footer actions", () => {
    expect(isFixedFooterLabel("View all connectors")).toBe(true);
    expect(isFixedFooterLabel("查看所有连接器")).toBe(true);
    expect(isFixedFooterLabel("Webcodex")).toBe(false);
    expect(isFixedFooterLabel("Gemini Notebook")).toBe(false);
  });

  test("resolveAutoIcon picks semantic icons for missing-icon connectors and falls back to monogram", () => {
    const webcodex = resolveAutoIcon("Webcodex");
    expect(webcodex.kind).toBe("preset");
    if (webcodex.kind === "preset") expect(webcodex.preset.id).toBe("code");

    const devtools = resolveAutoIcon("Helium DevTools");
    expect(devtools.kind).toBe("preset");
    if (devtools.kind === "preset") expect(devtools.preset.id).toBe("wrench");

    const mac = resolveAutoIcon("Macbook RDC");
    expect(mac.kind).toBe("preset");
    if (mac.kind === "preset") expect(mac.preset.id).toBe("laptop");

    const tabbit = resolveAutoIcon("Tabbit MCP");
    expect(tabbit.kind).toBe("preset");
    if (tabbit.kind === "preset") expect(tabbit.preset.id).toBe("globe");

    const generic = resolveAutoIcon("Acme Widget");
    expect(generic.kind).toBe("monogram");
    if (generic.kind === "monogram") expect(generic.text).toBe("AW");
  });

  test("sanitizeIconUrl rejects unsafe schemes and allows https/data:image", () => {
    expect(sanitizeIconUrl("https://example.com/icon.png")).toBe("https://example.com/icon.png");
    expect(sanitizeIconUrl("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
    expect(sanitizeIconUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeIconUrl("data:text/html,<script>1</script>")).toBeNull();
    expect(sanitizeIconUrl("")).toBeNull();
  });

  test("normalizeMentionState cleans invalid entries and preserves valid icons/hidden/pins", () => {
    let state = emptyMentionState();
    state = togglePin(state, "Webcodex");
    state = toggleHidden(state, "monochrome");
    state = setCustomIcon(state, "Webcodex", { kind: "emoji", value: "🚀" });
    const roundTrip = normalizeMentionState({
      ...state,
      icons: {
        ...state.icons,
        bad: { kind: "url", value: "javascript:alert(1)" },
      },
    });
    expect(roundTrip.pinned).toEqual(["webcodex"]);
    expect(roundTrip.hidden).toEqual(["monochrome"]);
    expect(roundTrip.icons.webcodex).toEqual({ kind: "emoji", value: "🚀" });
    expect(roundTrip.icons.bad).toBeUndefined();
  });
});

describe("betterMentions dom helpers", () => {
  test("isPlaceholderSvg distinguishes empty square box from real icon svg", () => {
    const emptyBox = {
      querySelectorAll: () => [{ tagName: "rect", getAttribute: (n: string) => (n === "fill" ? "none" : null) }],
    };
    const realIcon = {
      querySelectorAll: () => [
        { tagName: "path", getAttribute: () => null },
        { tagName: "circle", getAttribute: () => null },
      ],
    };
    expect(isPlaceholderSvg(emptyBox as unknown as Element)).toBe(true);
    expect(isPlaceholderSvg(realIcon as unknown as Element)).toBe(false);
  });

  test("isMissingIconSlot detects empty placeholder box, broken img, and preserves loaded img", () => {
    const emptyBox = {
      tagName: "DIV",
      textContent: "",
      getAttribute: () => null,
      querySelector: () => null,
    };
    expect(isMissingIconSlot(emptyBox as unknown as Element)).toBe(true);

    const brokenImg = {
      tagName: "IMG",
      complete: true,
      naturalWidth: 0,
      getAttribute: (k: string) => (k === "src" ? "https://broken" : null),
      querySelector: () => null,
    };
    expect(isMissingIconSlot(brokenImg as unknown as Element)).toBe(true);

    const validImg = {
      tagName: "IMG",
      complete: true,
      naturalWidth: 24,
      getAttribute: (k: string) => (k === "src" ? "https://gstatic.com/notebook.png" : null),
      querySelector: () => null,
    };
    expect(isMissingIconSlot(validImg as unknown as Element)).toBe(false);

    // Slot containing ONLY our own injected .ggpp-bm-icon must still report missing=true so scan() never oscillates!
    const injectedSvg = {
      tagName: "SVG",
      classList: { contains: () => false },
      closest: (sel: string) => (sel === ".ggpp-bm-icon" ? {} : null),
      querySelectorAll: () => [{ tagName: "path", getAttribute: () => null }, { tagName: "path", getAttribute: () => null }],
    };
    const slotWithInjected = {
      tagName: "DIV",
      textContent: "WC",
      childNodes: [{ nodeType: 1, textContent: "WC", classList: { contains: (c: string) => c === "ggpp-bm-icon" }, closest: () => null }],
      getAttribute: () => null,
      querySelector: (sel: string) => (sel === "svg" ? injectedSvg : null),
      querySelectorAll: (sel: string) => (sel === "svg" ? [injectedSvg] : []),
    };
    expect(isMissingIconSlot(slotWithInjected as unknown as Element)).toBe(true);
  });

  test("isMentionPopup recognizes Connectors popup and rejects GG++ layer", () => {
    const ggpp = {
      tagName: "DIV",
      className: "ggpp-menu",
      textContent: "Connectors",
      closest: () => ({}),
    };
    expect(isMentionPopup(ggpp, true)).toBe(false);

    const realPopup = {
      tagName: "DIV",
      className: "mat-mdc-menu-panel",
      textContent: "Skills Connectors Gemini Notebook Tabbit MCP View all connectors Styles",
      closest: () => null,
    };
    expect(isMentionPopup(realPopup, false)).toBe(true);

    // Must reject Gemini Settings menu even when editorHasAt is true
    const settingsPopup = {
      tagName: "DIV",
      className: "mat-mdc-menu-panel",
      textContent: "Account Usage limits Manage subscription Preferences Personal Intelligence Gems Developer Mode Keyboard shortcuts Data & privacy Your public links Gemini History GG++",
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [{}, {}],
    };
    expect(isMentionPopup(settingsPopup, true)).toBe(false);
    expect(isMentionPopup(settingsPopup, false)).toBe(false);

    // Must reject menus containing GG++ native items or sidebar overflow items
    const withGgppItem = {
      tagName: "DIV",
      className: "mat-mdc-menu-panel",
      textContent: "Extensions",
      closest: () => null,
      querySelector: (sel: string) => (sel.includes(".ggpp-native-item") ? {} : null),
      querySelectorAll: () => [{}],
    };
    expect(isMentionPopup(withGgppItem, true)).toBe(false);
  });

  test("extractSectionHeaderText ignores GG++ caret and count badge so Styles stays collapsed on re-scan", () => {
    const headerWithBadge = {
      tagName: "DIV",
      className: "section-title ggpp-bm-sec-toggle",
      textContent: "Styles8",
      dataset: {},
      matches: () => false,
      querySelector: () => null,
      childNodes: [
        { nodeType: 1, tagName: "SPAN", className: "ggpp-bm-sec-caret", textContent: "", getAttribute: () => "true", childNodes: [] },
        { nodeType: 3, textContent: "Styles" },
        { nodeType: 1, tagName: "SPAN", className: "ggpp-bm-sec-count", textContent: "8", getAttribute: () => null, childNodes: [] },
      ],
    };
    const label = extractSectionHeaderText(headerWithBadge as unknown as Element);
    expect(label).toBe("Styles");
    expect(isSectionHeaderElement(headerWithBadge as unknown as Element)).toBe(true);
    expect(isStylesSection(label)).toBe(true);
  });

  test("isStylesSection matches English and Chinese Styles headings only", () => {
    expect(isStylesSection("styles")).toBe(true);
    expect(isStylesSection("Styles")).toBe(true);
    expect(isStylesSection("样式")).toBe(true);
    expect(isStylesSection("connectors")).toBe(false);
    expect(isStylesSection("skills")).toBe(false);
  });

  test("isLeafIconSlot detects void/replaced/SVG/icon leaf tags that cannot host prepended HTML", () => {
    expect(isLeafIconSlot({ tagName: "IMG" } as Element)).toBe(true);
    expect(isLeafIconSlot({ tagName: "svg" } as Element)).toBe(true);
    expect(isLeafIconSlot({ tagName: "MAT-ICON" } as Element)).toBe(true);
    expect(isLeafIconSlot({ tagName: "GEM-ICON" } as Element)).toBe(true);
    expect(isLeafIconSlot({ tagName: "CANVAS" } as Element)).toBe(true);
    expect(isLeafIconSlot({ tagName: "DIV" } as Element)).toBe(false);
    expect(isLeafIconSlot({ tagName: "SPAN" } as Element)).toBe(false);
    expect(isLeafIconSlot(null)).toBe(false);
  });

  test("findOrphanedDividerIndices hides leading, trailing-before-footer, and duplicate dividers while keeping live separators", () => {
    const orphaned = findOrphanedDividerIndices([
      { kind: "divider" }, // 0: leading orphan
      { kind: "content", visible: true }, // 1: Skills
      { kind: "divider" }, // 2: valid separator between Skills and Connectors
      { kind: "divider" }, // 3: consecutive duplicate orphan
      { kind: "content", visible: true }, // 4: Connectors
      { kind: "content", visible: true }, // 5: > Styles 8 header
      { kind: "content", visible: false }, // 6: collapsed style item
      { kind: "divider" }, // 7: trailing orphan above hidden View all styles + GG++ footer
      { kind: "content", visible: false }, // 8: collapsed View all styles
      { kind: "footer" }, // 9: .ggpp-bm-hidden-bar
    ]);
    expect(Array.from(orphaned).sort((a, b) => a - b)).toEqual([0, 3, 7]);
  });

  test("isMentionDividerElement matches native dividers and ignores GG++ elements", () => {
    expect(isMentionDividerElement({ tagName: "MAT-DIVIDER", className: "mat-divider", getAttribute: () => null } as unknown as Element)).toBe(true);
    expect(isMentionDividerElement({ tagName: "HR", className: "", getAttribute: () => null } as unknown as Element)).toBe(true);
    expect(isMentionDividerElement({ tagName: "DIV", className: "section-divider", textContent: "", getAttribute: () => "separator" } as unknown as Element)).toBe(true);
    expect(isMentionDividerElement({ tagName: "DIV", className: "ggpp-bm-hidden-bar", textContent: "", getAttribute: () => null } as unknown as Element)).toBe(false);
  });

  test("pickDefaultMentionRow selects the first visible non-footer connector ahead of Skills", () => {
    const mk = (key: string, label: string, sectionKey: string, fixedFooter = false): MentionRowInfo => ({
      el: {} as HTMLElement,
      key,
      label,
      sectionKey,
      sectionLabel: sectionKey,
      fixedFooter,
    });
    const sections = [
      { sectionKey: "general", items: [mk("skills", "Skills", "general")] },
      {
        sectionKey: "connectors",
        items: [
          mk("webcodex", "Webcodex", "connectors"),
          mk("tabbit mcp", "Tabbit MCP", "connectors"),
          mk("view all connectors", "View all connectors", "connectors", true),
        ],
      },
      { sectionKey: "styles", items: [mk("concise", "Concise", "styles")] },
    ];
    expect(isConnectorsSection("connectors")).toBe(true);
    expect(isConnectorsSection("连接器")).toBe(true);
    expect(isConnectorsSection("styles")).toBe(false);

    // Defaults to Webcodex (first connector), NOT Skills
    expect(pickDefaultMentionRow(sections, new Set(), new Set(["styles"]))?.key).toBe("webcodex");
    // Skips hidden first connector -> picks Tabbit MCP
    expect(pickDefaultMentionRow(sections, new Set(["webcodex"]), new Set(["styles"]))?.key).toBe("tabbit mcp");
    // Falls back to Skills when all non-footer connectors are hidden
    expect(pickDefaultMentionRow(sections, new Set(["webcodex", "tabbit mcp"]), new Set(["styles"]))?.key).toBe("skills");
  });

  test("action buttons avoid nested <button> inside native mention rows and trigger reliably on pointerdown", () => {
    const { readFileSync } = require("node:fs") as typeof import("node:fs");
    const { dirname, resolve } = require("node:path") as typeof import("node:path");
    const { fileURLToPath } = require("node:url") as typeof import("node:url");
    const here = dirname(fileURLToPath(import.meta.url));
    const bmSrc = readFileSync(resolve(here, "index.ts"), "utf8");
    const makeBtnBlock = bmSrc.slice(bmSrc.indexOf("function makeActionBtn("), bmSrc.indexOf("function openIconPicker("));
    expect(makeBtnBlock).toContain('"span"');
    expect(makeBtnBlock).toContain('role: "button"');
    expect(makeBtnBlock).not.toContain('h(\n        "button"');
    expect(makeBtnBlock).toContain("suppressRowClickUntil");
    expect(makeBtnBlock).toContain("lastPointerTriggerAt");
    expect(bmSrc).toContain("if (mutating) scheduleScan();\n      else scan();");

    const smcSrc = readFileSync(resolve(here, "../settingsMenuCleaner/index.ts"), "utf8");
    expect(smcSrc).toContain('role: "button"');
    expect(smcSrc).toContain('class: "ggpp-smc-hide-btn"');
    expect(smcSrc).toContain("suppressRowClickUntil");
  });

  test("color swatches pass object style and dom.ts also supports string style", () => {
    const { readFileSync } = require("node:fs") as typeof import("node:fs");
    const { dirname, resolve } = require("node:path") as typeof import("node:path");
    const { fileURLToPath } = require("node:url") as typeof import("node:url");
    const here = dirname(fileURLToPath(import.meta.url));
    const bmSrc = readFileSync(resolve(here, "index.ts"), "utf8");
    expect(bmSrc).toContain("style: { backgroundColor: c }");
    expect(bmSrc).not.toContain("style: `background:${c}`");

    const domSrc = readFileSync(resolve(here, "../../../../src/lib/dom.ts"), "utf8");
    expect(domSrc).toContain('typeof value === "string"');
    expect(domSrc).toContain("style.cssText = value");
  });

  test("sanitizeIconUrl allows inlined data:image URIs > 4KB while rejecting unsafe schemes", () => {
    const bigDataUrl = `data:image/png;base64,${"A".repeat(8192)}`;
    expect(sanitizeIconUrl(bigDataUrl)).toBe(bigDataUrl);
    expect(sanitizeIconUrl(`data:image/png;base64,${"A".repeat(140000)}`)).toBeNull();
    expect(sanitizeIconUrl("javascript:alert(1)")).toBeNull();
  });

  test("externalImage helper detects CSP hosts, sniffs image bytes, and inlines via GM.xmlHttpRequest", async () => {
    const {
      fetchExternalImageAsDataUrl,
      isCspAllowedGeminiImageUrl,
      sniffImageMime,
    } = await import("../../../../src/lib/externalImage");

    expect(isCspAllowedGeminiImageUrl("data:image/png;base64,abc")).toBe(true);
    expect(isCspAllowedGeminiImageUrl("https://lh3.googleusercontent.com/a/avatar")).toBe(true);
    expect(
      isCspAllowedGeminiImageUrl("https://raw.githubusercontent.com/yyjeqhc/webcodex/main/docs/assets/brand/webcodex-app-icon.png"),
    ).toBe(false);

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    expect(sniffImageMime(pngBytes, "application/octet-stream", "https://example.com/icon")).toBe("image/png");
    expect(sniffImageMime(new TextEncoder().encode("<!DOCTYPE html><html>404</html>"), "text/html", "https://example.com/x.png")).toBeNull();
    expect(sniffImageMime(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), "text/plain")).toBe("image/svg+xml");

    const prevGm = (globalThis as Record<string, unknown>).GM;
    try {
      (globalThis as Record<string, unknown>).GM = {
        xmlHttpRequest: (details: { onload?: (res: unknown) => void }) => {
          details.onload?.({
            status: 200,
            response: pngBytes.buffer,
            responseHeaders: "content-type: application/octet-stream\r\n",
          });
        },
      };
      const inlined = await fetchExternalImageAsDataUrl(
        "https://raw.githubusercontent.com/yyjeqhc/webcodex/main/docs/assets/brand/webcodex-app-icon.png",
        { maxSize: 0 },
      );
      expect(inlined.startsWith("data:image/png;base64,")).toBe(true);
    } finally {
      if (prevGm === undefined) delete (globalThis as Record<string, unknown>).GM;
      else (globalThis as Record<string, unknown>).GM = prevGm;
    }
  });

  test("isMentionPopup keeps matching an enhanced popup with ggpp-bm-has-footer on live re-scans", () => {
    // Regression: adding ggpp-bm-has-footer to the native popup previously made
    // el.closest("[class*='ggpp-']") match the popup itself, blocking all live
    // Pin / reorder / icon updates until the popup was closed and reopened.
    const enhancedPopup = {
      tagName: "DIV",
      className: "mat-mdc-menu-panel ggpp-bm-has-footer",
      textContent: "Skills Connectors Webcodex Tabbit MCP View all connectors Styles",
      closest: (sel: string) => {
        if (sel.includes("[class*='ggpp-']")) return enhancedPopup;
        return null;
      },
      querySelector: () => null,
      querySelectorAll: () => [{}],
    };
    expect(isMentionPopup(enhancedPopup, true)).toBe(true);
  });

  test("onDefaultKeyDown and onWindowClickCapture ignore events inside GG++ modals and openIconPicker sets ggpp-bm-modal", async () => {
    const fs = await import("node:fs");
    const bmSrc = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    const defaultKeyBlock = bmSrc.slice(bmSrc.indexOf("const onDefaultKeyDown ="), bmSrc.indexOf("window.addEventListener(\"keydown\", onDefaultKeyDown"));
    expect(defaultKeyBlock).toContain("#ggpp-layer, .ggpp-backdrop, .ggpp-modal");
    expect(defaultKeyBlock).toContain('document.querySelector("#ggpp-layer .ggpp-backdrop")');

    const clickCaptureBlock = bmSrc.slice(bmSrc.indexOf("const onWindowClickCapture ="), bmSrc.indexOf("window.addEventListener(\"click\", onWindowClickCapture"));
    expect(clickCaptureBlock).toContain("#ggpp-layer, .ggpp-backdrop, .ggpp-modal, .ggpp-bm-modal");

    const pickerBlock = bmSrc.slice(bmSrc.indexOf("function openIconPicker("), bmSrc.indexOf("const resolvingExternalUrls ="));
    expect(pickerBlock).toContain('className: "ggpp-bm-modal"');
  });

  test("externalImage retries HTTP 403 with same-origin Referer and falls back to Google favicon for WAF-blocked site icons", async () => {
    const { buildGoogleFaviconFallbackUrl, fetchExternalImageAsDataUrl, isSiteIconUrl } = await import(
      "../../../../src/lib/externalImage"
    );
    expect(isSiteIconUrl("https://www.tabbit.ai/apple-touch-icon.png")).toBe(true);
    expect(isSiteIconUrl("https://example.com/favicon.ico")).toBe(true);
    expect(isSiteIconUrl("https://example.com/photos/banner.png")).toBe(false);
    expect(buildGoogleFaviconFallbackUrl("https://www.tabbit.ai/apple-touch-icon.png", 128)).toBe(
      "https://www.google.com/s2/favicons?domain=www.tabbit.ai&sz=128",
    );

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const calls: { url: string; anonymous?: boolean; referer?: string }[] = [];
    const g = globalThis as unknown as { GM?: unknown };
    const prevGm = g.GM;
    g.GM = {
      xmlHttpRequest(details: {
        url: string;
        anonymous?: boolean;
        headers?: Record<string, string>;
        onload?: (r: { status: number; response: ArrayBuffer; responseHeaders: string }) => void;
      }) {
        calls.push({ url: details.url, anonymous: details.anonymous, referer: details.headers?.Referer });
        if (details.url.includes("www.google.com/s2/favicons")) {
          details.onload?.({ status: 200, response: pngBytes.buffer, responseHeaders: "content-type: image/png\r\n" });
        } else {
          details.onload?.({ status: 403, response: new TextEncoder().encode("<html>403</html>").buffer, responseHeaders: "content-type: text/html\r\n" });
        }
      },
    };
    try {
      const dataUrl = await fetchExternalImageAsDataUrl("https://www.tabbit.ai/apple-touch-icon.png", { maxSize: 0 });
      expect(dataUrl.startsWith("data:image/png;base64,")).toBe(true);
      expect(calls.length).toBe(3);
      expect(calls[0]).toEqual({ url: "https://www.tabbit.ai/apple-touch-icon.png", anonymous: true, referer: undefined });
      expect(calls[1]).toEqual({
        url: "https://www.tabbit.ai/apple-touch-icon.png",
        anonymous: false,
        referer: "https://www.tabbit.ai/",
      });
      expect(calls[2]?.url).toBe("https://www.google.com/s2/favicons?domain=www.tabbit.ai&sz=128");
    } finally {
      g.GM = prevGm;
    }
  });

  test("upgraded icon store supports SVG detection, dark-mode URL, SVG adaptive flag, and custom icon library", () => {
    expect(isSvgIconUrl("https://example.com/logo.svg")).toBe(true);
    expect(isSvgIconUrl("https://example.com/logo.svg?v=2#icon")).toBe(true);
    expect(isSvgIconUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=")).toBe(true);
    expect(isSvgIconUrl("https://example.com/logo.png")).toBe(false);
    expect(DEFAULT_ICON_LIBRARY.length).toBeGreaterThanOrEqual(8);

    let state = emptyMentionState();
    state = setCustomIcon(state, "Webcodex", {
      kind: "url",
      value: "https://example.com/light.svg",
      darkValue: "https://example.com/dark.svg",
      adaptive: true,
    });
    state = addLibraryIcon(state, {
      name: "My Logo",
      url: "https://example.com/light.svg",
      adaptive: true,
    });
    // Duplicate URL updates existing entry in place without duplicating.
    state = addLibraryIcon(state, {
      name: "My Logo Renamed",
      url: "https://example.com/light.svg",
      adaptive: true,
    });
    expect(state.iconLibrary).toHaveLength(1);
    expect(state.iconLibrary?.[0]?.name).toBe("My Logo Renamed");

    const normalized = normalizeMentionState({
      ...state,
      iconLibrary: [
        ...(state.iconLibrary ?? []),
        { name: "Bad", url: "javascript:alert(1)" },
      ],
    });
    expect(normalized.icons["webcodex"]).toEqual({
      kind: "url",
      value: "https://example.com/light.svg",
      darkValue: "https://example.com/dark.svg",
      adaptive: true,
    });
    expect(normalized.iconLibrary).toEqual([
      { name: "My Logo Renamed", url: "https://example.com/light.svg", adaptive: true },
    ]);

    const removed = removeLibraryIcon(normalized, "https://example.com/light.svg");
    expect(removed.iconLibrary).toBeUndefined();
  });

  test("upgraded openIconPicker exposes segmented tabs, live previews, dark-mode URL, SVG adaptive toggle, and collapsible library", async () => {
    const fs = await import("node:fs");
    const bmSrc = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    const pickerBlock = bmSrc.slice(bmSrc.indexOf("function openIconPicker("), bmSrc.indexOf("const resolvingExternalUrls ="));
    expect(pickerBlock).toContain("ggpp-bm-tabs");
    expect(pickerBlock).toContain("ggpp-bm-preview-box");
    expect(pickerBlock).toContain("ggpp-bm-preview-dark");
    expect(pickerBlock).toContain("ggpp-bm-adaptive-row");
    expect(pickerBlock).toContain("ggpp-bm-lib-grid");
    expect(pickerBlock).toContain("ggpp-bm-emoji-grid");
    expect(pickerBlock).toContain("addLibraryIcon");
    expect(pickerBlock).toContain("removeLibraryIcon");
    expect(pickerBlock).toContain('className: "ggpp-bm-modal"');
  });

  test("hideStylesSection setting and hover hide/restore controls cover header, rows, wrappers, dividers, and footer", async () => {
    const fs = await import("node:fs");
    const bmSrc = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    expect(bmSrc).toContain("hideStylesSection:");
    expect(bmSrc).toContain("ggpp-bm-section-hidden");
    expect(bmSrc).toContain("ggpp-bm-sec-hide-btn");
    expect(bmSrc).toContain('ctx.setSetting("hideStylesSection", true)');
    expect(bmSrc).toContain('ctx.setSetting("hideStylesSection", false)');
    expect(bmSrc).toContain(".ggpp-bm-sec-toggle:not(.ggpp-bm-section-hidden)");
  });

  test("fixedFooter rows (View all connectors), Pinned proxies, and all section headers support hiding and recovery", async () => {
    let state = emptyMentionState();
    state = toggleHiddenSection(state, "Skills");
    expect(state.hiddenSections).toEqual(["skills"]);
    expect(normalizeMentionState(state).hiddenSections).toEqual(["skills"]);
    state = toggleHiddenSection(state, "Skills");
    expect(state.hiddenSections).toBeUndefined();

    const fs = await import("node:fs");
    const bmSrc = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    const controlsBlock = bmSrc.slice(bmSrc.indexOf("function attachRowControls("), bmSrc.indexOf("function bindRowDrag("));
    expect(controlsBlock).toContain("if (row.fixedFooter)");
    expect(controlsBlock).toContain("toggleHidden(state, row.key)");

    const pinnedBlock = bmSrc.slice(bmSrc.indexOf("topPinnedRows.forEach("), bmSrc.indexOf("popup.prepend(group);"));
    expect(pinnedBlock).toContain("if (ctx.settings.allowHide)");
    expect(pinnedBlock).toContain("toggleHidden(state, row.key)");

    expect(bmSrc).toContain("ggpp-bm-sec-hdr");
    expect(bmSrc).toContain("toggleHiddenSection(state, sec.sectionKey)");
  });
});

describe("betterMentions keyboard navigation skips hidden rows", () => {
  test("collectVisibleMentionNavRows skips hidden, moved-to-top, collapsed, and section-hidden rows while keeping pinned proxies", async () => {
    const { collectVisibleMentionNavRows, stepVisibleMenuIndex } = await import("./dom");
    const makeRow = (classes: string[], hidden = false, inRevealed = false) => ({
      hidden,
      style: { display: "" },
      classList: { contains: (c: string) => classes.includes(c) },
      closest: (sel: string) => (inRevealed && sel.includes("ggpp-bm-revealed-group") ? {} : null),
    });

    const pinnedProxy = makeRow(["ggpp-bm-proxy-row"]);
    const hiddenRow = makeRow(["ggpp-bm-row", "ggpp-bm-hidden"], true);
    const movedRow = makeRow(["ggpp-bm-row", "ggpp-bm-moved-to-top"], true);
    const collapsedRow = makeRow(["ggpp-bm-row", "ggpp-bm-section-collapsed"], true);
    const visibleRow = makeRow(["ggpp-bm-row"]);
    const revealedRow = makeRow(["ggpp-bm-proxy-row"], false, true);

    const fakePopup = {
      querySelectorAll: () => [pinnedProxy, hiddenRow, movedRow, collapsedRow, visibleRow, revealedRow],
    } as unknown as ParentNode;

    const visible = collectVisibleMentionNavRows(fakePopup);
    expect(visible).toEqual([pinnedProxy as unknown as HTMLElement, visibleRow as unknown as HTMLElement]);

    expect(stepVisibleMenuIndex(-1, 2, "ArrowDown")).toBe(0);
    expect(stepVisibleMenuIndex(0, 2, "ArrowDown")).toBe(1);
    expect(stepVisibleMenuIndex(1, 2, "ArrowDown")).toBe(0);
    expect(stepVisibleMenuIndex(0, 2, "ArrowUp")).toBe(1);
    expect(stepVisibleMenuIndex(1, 2, "Home")).toBe(0);
    expect(stepVisibleMenuIndex(0, 2, "End")).toBe(1);
  });
});

test("betterMentions/index.ts imports isVisible used by onDefaultKeyDown", () => {
  const fs = require("node:fs");
  const src = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  expect(src).toMatch(/import\s*\{[^}]*\bisVisible\b[^}]*\}\s*from\s*["']\.\.\/\.\.\/\.\.\/\.\.\/src\/lib\/dom["']/);
});

test("betterMentions/index.ts preserves keyboard navigation while filtering, rebuilds proxies safely, and falls back to live popup lookup", () => {
  const fs = require("node:fs");
  const src = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  expect(src).toContain("let keyboardNavActive = false;");
  expect(src).toContain("const resolveLivePopup = (): HTMLElement | null =>");
  expect(src).toContain("const stillVisible = keyboardNavActive && activeDefaultEl.isConnected && collectVisibleMentionNavRows(popup).includes(activeDefaultEl);");
  expect(src).toContain('const prevProxyClickTarget = activeDefaultEl?.classList.contains("ggpp-bm-proxy-row") ? activeDefaultClickTarget : null;');
});

test("betterMentions/index.ts renders a lightweight loading hint while connectors are pending and cleans it up", () => {
  const fs = require("node:fs");
  const src = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  expect(src).toContain(".ggpp-bm-loading-hint");
  expect(src).toContain("正在加载连接器…");
  expect(src).toContain("Loading connectors…");
  expect(src).toContain("const LOADING_HINT_TIMEOUT_MS = 8000;");
  expect(src).toContain("syncLoadingHint(");
  expect(src).toContain('classList?.contains("ggpp-bm-loading-hint")');
  expect(src).toContain("clearLoadingHintTimer();");
});

test("isMentionPopup rejects Gemini simplified-input-menu (Upload files / Add from Drive) even when editorHasAt is true", async () => {
  const { isMentionPopup } = await import("./dom");
  const uploadMenu = {
    tagName: "MAT-ACTION-LIST",
    className: "mat-mdc-action-list mat-mdc-list-base mdc-list ui-improvements-phase-1 simplified-input-menu",
    textContent: "Upload files Add from Drive",
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [{}, {}],
  };
  expect(isMentionPopup(uploadMenu, true)).toBe(false);
});

test("isMentionPopup rejects response overflow, tools drawer, and mode picker menus even when editorHasAt is true", async () => {
  const { isMentionPopup } = await import("./dom");
  const makeMenu = (tagName: string, className: string, textContent: string) => ({
    tagName,
    className,
    textContent,
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [{}, {}],
  });
  expect(isMentionPopup(makeMenu("DIV", "mat-mdc-menu-panel", "Export to Docs Draft in Gmail"), true)).toBe(false);
  expect(isMentionPopup(makeMenu("DIV", "toolbox-drawer-menu", "Deep Research Canvas Create image"), true)).toBe(false);
  expect(isMentionPopup(makeMenu("DIV", "bard-mode-list-container", "Fast Thinking Pro"), true)).toBe(false);
  expect(isMentionPopup(makeMenu("DIV", "mat-mdc-menu-panel", "Upload files"), true)).toBe(false);
});

test("betterMentions scan(), menus watch(), settingsMenuCleaner scan(), and skillBlocker guard against hidden/unrelated overlays", () => {
  const fs = require("node:fs");
  const bmSrc = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const menusSrc = fs.readFileSync(new URL("../menus/index.ts", import.meta.url), "utf8");
  const smcSrc = fs.readFileSync(new URL("../settingsMenuCleaner/index.ts", import.meta.url), "utf8");
  const sbSrc = fs.readFileSync(new URL("../skillBlocker/index.ts", import.meta.url), "utf8");
  expect(bmSrc).toContain("candidates.filter((el) => isMentionPopupOpen(el) && isMentionPopup(el, editorHasAt))");
  const overlayMenuSrc = fs.readFileSync(new URL("../menus/overlayMenu.ts", import.meta.url), "utf8");
  expect(menusSrc).toContain("isExcludedMenuPanel(panel)");
  expect(overlayMenuSrc).toContain("#at-mentions-v2-panel, [id^='at-mentions-'], at-mentions-menu, at-mention-menu, mention-menu, .simplified-input-menu, toolbox-drawer, .toolbox-drawer-menu");
  expect(smcSrc).toContain("(p) => isVisible(p) && isSettingsMenuPanel(p)");
  expect(sbSrc).toContain("const SKIP_SCOPE =");
});

test("updated @ popup search-hint footer ('Type to search for more') is treated as fixedFooter, recognized as mention signal, and skipped in keyboard nav", async () => {
  const { isFixedFooterLabel, isSearchHintFooterLabel, sortSectionItems, emptyMentionState } = await import("./store");
  const { isMentionPopup, collectVisibleMentionNavRows, MENTION_POPUP_SEL } = await import("./dom");

  for (const label of [
    "Type to search for more",
    "Type to search for more connectors",
    "Search for more",
    "输入以搜索更多",
    "键入以搜索更多",
    "輸入以搜尋更多",
  ]) {
    expect(isSearchHintFooterLabel(label)).toBe(true);
    expect(isFixedFooterLabel(label)).toBe(true);
  }
  expect(isSearchHintFooterLabel("View all connectors")).toBe(false);
  expect(isFixedFooterLabel("View all connectors")).toBe(true);
  expect(isSearchHintFooterLabel("Webcodex")).toBe(false);

  // Sorting keeps "Type to search for more" pinned at the bottom after pinned & custom-ordered connectors.
  const state = { ...emptyMentionState(), pinned: ["tabbit mcp"] };
  const sorted = sortSectionItems(
    [
      { key: "webcodex", label: "Webcodex", fixedFooter: false },
      { key: "type to search for more", label: "Type to search for more", fixedFooter: true },
      { key: "tabbit mcp", label: "Tabbit MCP", fixedFooter: false },
    ],
    state,
    "connectors",
  );
  expect(sorted.map((x) => x.label)).toEqual(["Tabbit MCP", "Webcodex", "Type to search for more"]);

  // isMentionPopup recognizes updated @ popup via "Type to search for more" even without "View all connectors".
  const updatedPopup = {
    tagName: "DIV",
    className: "mat-mdc-menu-panel",
    textContent: "Webcodex Tabbit MCP Type to search for more",
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [{}, {}, {}],
  };
  expect(isMentionPopup(updatedPopup, false)).toBe(true);

  // MENTION_POPUP_SEL supports .cdk-overlay-popover containers.
  expect(MENTION_POPUP_SEL).toContain(".cdk-overlay-popover [role='listbox']");
  expect(MENTION_POPUP_SEL).toContain(".cdk-overlay-popover [role='menu']");

  // Keyboard navigation skips .ggpp-bm-search-hint and aria-disabled="true" rows.
  const mkRow = (id: string, classes: string[], ariaDisabled?: string) => ({
    id,
    hidden: false,
    classList: { contains: (c: string) => classes.includes(c) },
    getAttribute: (k: string) => (k === "aria-disabled" ? ariaDisabled ?? null : null),
    closest: () => null,
    style: {},
  });
  const rows = [
    mkRow("r1", ["ggpp-bm-row"]),
    mkRow("r2", ["ggpp-bm-row", "ggpp-bm-search-hint"]),
    mkRow("r3", ["ggpp-bm-row"], "true"),
    mkRow("r4", ["ggpp-bm-row"]),
  ];
  const fakePopup = {
    querySelectorAll: () => rows,
  } as unknown as ParentNode;
  const navRows = collectVisibleMentionNavRows(fakePopup);
  expect(navRows.map((r: any) => r.id)).toEqual(["r1", "r4"]);

  // Hidden bar and injected UI explicitly set sans-serif font-family (no serif fallback on updated @ popup).
  const fs = require("node:fs");
  const bmSrc = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  expect(bmSrc).toContain('.ggpp-bm-hidden-bar {');
  expect(bmSrc).toMatch(/\.ggpp-bm-hidden-bar\s*\{[^}]*font-family:\s*var\(--ggpp-font/);
});

test("Island UI zh-TW @ mention popup (aria-label='提及', at-mentions-v2-group-title/item, portal selectors) is recognized cleanly", async () => {
  const {
    isMentionPopup,
    isSectionHeaderElement,
    isConnectorsSection,
    MENTION_POPUP_SEL,
    MENTION_ITEM_SEL,
  } = await import("./dom");
  const { isFixedFooterLabel } = await import("./store");

  expect(MENTION_POPUP_SEL).toContain("[data-base-ui-portal] [role='menu']");
  expect(MENTION_POPUP_SEL).toContain("[data-floating-ui-portal] [role='listbox']");
  expect(MENTION_ITEM_SEL).toContain("button[id^='at-mentions-v2-item-']");

  const fakeIslandPopup = {
    tagName: "DIV",
    className: "",
    textContent: "連接器 Helium Mcp Gemini Notebook 查看所有連接器",
    getAttribute: (name: string) => (name === "aria-label" ? "提及" : name === "role" ? "menu" : null),
    closest: () => null,
    querySelector: (sel: string) =>
      sel === "[id^='at-mentions-v2-']" ? { id: "at-mentions-v2-item-0" } : null,
    querySelectorAll: () => [{ id: "at-mentions-v2-item-0" }],
  };
  expect(isMentionPopup(fakeIslandPopup, false)).toBe(true);

  const fakeZhTwPopupNoAria = {
    tagName: "DIV",
    className: "",
    textContent: "連接器 Helium Mcp 查看所有連接器",
    getAttribute: () => null,
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  expect(isMentionPopup(fakeZhTwPopupNoAria, false)).toBe(true);

  for (const heading of ["連接器", "擴充功能", "擴展", "技能", "樣式", "工具", "應用", "檔案"]) {
    const el = {
      tagName: "SPAN",
      className: "",
      textContent: heading,
      childNodes: [],
      matches: () => false,
      querySelector: () => null,
    } as unknown as Element;
    expect(isSectionHeaderElement(el)).toBe(true);
  }

  expect(isConnectorsSection("連接器")).toBe(true);
  expect(isConnectorsSection("擴充功能")).toBe(true);
  expect(isConnectorsSection("應用")).toBe(true);

  for (const footer of ["查看所有連接器", "檢視所有連接器", "查看所有樣式", "檢視所有樣式", "建立樣式"]) {
    expect(isFixedFooterLabel(footer)).toBe(true);
  }
});


test("live Island UI #at-mentions-v2-panel DOM with aria-hidden children is parsed, labeled, and enhanced cleanly", async () => {
  const {
    collectPopupSections,
    extractItemLabel,
    extractSectionHeaderText,
    findItemIconSlot,
    isLeafIconSlot,
    isMentionPopup,
    isMissingIconSlot,
    isSectionHeaderElement,
    MENTION_POPUP_SEL,
    pickDefaultMentionRow,
  } = await import("./dom");
  const { isFixedFooterLabel, isSearchHintFooterLabel } = await import("./store");

  expect(MENTION_POPUP_SEL).toContain("#at-mentions-v2-panel [role='menu']");

  type StubNode = {
    nodeType: number;
    textContent: string;
    tagName?: string;
    id?: string;
    className?: string;
    attrs?: Record<string, string>;
    childNodes?: StubNode[];
    children?: StubNode[];
    parentElement?: StubNode | null;
    previousElementSibling?: StubNode | null;
    firstElementChild?: StubNode | null;
    classList?: { contains: (c: string) => boolean };
    dataset?: Record<string, string>;
    getAttribute?: (k: string) => string | null;
    matches?: (sel: string) => boolean;
    closest?: (sel: string) => StubNode | null;
    querySelector?: (sel: string) => StubNode | null;
    querySelectorAll?: (sel: string) => StubNode[];
  };

  const txt = (s: string): StubNode => ({ nodeType: 3, textContent: s });

  const matchSimple = (el: StubNode, sel: string): boolean => {
    for (const part of sel.split(",").map((p) => p.trim()).filter(Boolean)) {
      if (part === "#at-mentions-v2-panel" && el.id === "at-mentions-v2-panel") return true;
      if (part === "[id^='at-mentions-']" && (el.id ?? "").startsWith("at-mentions-")) return true;
      if (part === "[id^='at-mentions-v2-']" && (el.id ?? "").startsWith("at-mentions-v2-")) return true;
      if (part === "[id^='at-mentions-v2-group-title-']" && (el.id ?? "").startsWith("at-mentions-v2-group-title-")) return true;
      if (part === "button[id^='at-mentions-v2-item-']" && el.tagName === "BUTTON" && (el.id ?? "").startsWith("at-mentions-v2-item-")) return true;
      if (part === "[role='menuitem']" && el.attrs?.role === "menuitem") return true;
      if (part === "[role='menu']" && el.attrs?.role === "menu") return true;
      if (part === "[role='group'][aria-labelledby]" && el.attrs?.role === "group" && Boolean(el.attrs?.["aria-labelledby"])) return true;
      if (part.startsWith("img") && el.tagName === "IMG") return true;
    }
    return false;
  };

  const makeEl = (tag: string, attrs: Record<string, string> = {}, kids: StubNode[] = []): StubNode => {
    const el: StubNode = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: attrs.id ?? "",
      className: attrs.class ?? "",
      attrs,
      childNodes: kids,
      children: kids.filter((k) => k.nodeType === 1),
      parentElement: null,
      previousElementSibling: null,
      firstElementChild: null,
      dataset: {},
      classList: { contains: (c: string) => (attrs.class ?? "").split(/\s+/).includes(c) },
      get textContent() {
        return (el.childNodes ?? []).map((c) => c.textContent).join("");
      },
      getAttribute(k: string) {
        return k in attrs ? attrs[k] : null;
      },
      matches(sel: string) {
        return matchSimple(el, sel);
      },
      closest(sel: string) {
        let cur: StubNode | null | undefined = el;
        while (cur) {
          if (matchSimple(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel: string) {
        const out: StubNode[] = [];
        const walk = (n: StubNode) => {
          for (const c of n.children ?? []) {
            if (matchSimple(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      querySelector(sel: string) {
        return el.querySelectorAll!(sel)[0] ?? null;
      },
    };
    let prev: StubNode | null = null;
    for (const c of el.children!) {
      c.parentElement = el;
      c.previousElementSibling = prev;
      prev = c;
    }
    el.firstElementChild = el.children![0] ?? null;
    return el;
  };

  const img0 = makeEl("img", {
    alt: "",
    "aria-hidden": "true",
    src: "https://www.gstatic.com/images/branding/productlogos/gemini_notebook/v2/192px.svg",
  });
  const item0 = makeEl(
    "button",
    {
      "aria-label": "Gemini Notebook, 筆記本是 Gemini 系列應用程式中的專屬空間...",
      id: "at-mentions-v2-item-0",
      role: "menuitem",
      tabindex: "-1",
      type: "button",
      style: "--x-minHeight: 36px;",
    },
    [
      makeEl("div", { "aria-hidden": "true", style: "--x-width: 20px; --x-height: 20px;" }, [img0]),
      makeEl("div", { "aria-hidden": "true", style: "--x-minWidth: 0px;" }, [
        makeEl("span", {}, [txt("Gemini Notebook")]),
        makeEl("span", {}, [txt("筆記本是 Gemini 系列應用程式中的專屬空間...")]),
      ]),
    ],
  );
  const item1 = makeEl(
    "button",
    {
      "aria-label": "Verify AI, Tool to verify provenance...",
      id: "at-mentions-v2-item-1",
      role: "menuitem",
      tabindex: "-1",
      type: "button",
    },
    [
      makeEl("div", { "aria-hidden": "true", style: "--x-width: 20px; --x-height: 20px;" }, [
        makeEl("span", { "aria-hidden": "true" }, [txt("extension")]),
      ]),
      makeEl("div", { "aria-hidden": "true", style: "--x-minWidth: 0px;" }, [
        makeEl("span", {}, [txt("Verify AI")]),
        makeEl("span", {}, [txt("Tool to verify provenance...")]),
      ]),
    ],
  );
  const itemAriaOnly = makeEl(
    "button",
    {
      "aria-label": "Google Workspace, Access Docs and Gmail",
      id: "at-mentions-v2-item-2",
      role: "menuitem",
      type: "button",
    },
    [makeEl("div", { "aria-hidden": "true", style: "--x-width: 20px; --x-height: 20px;" }, [])],
  );

  const groupTitleSpan = makeEl("span", { id: "at-mentions-v2-group-title-0" }, [txt("連接器")]);
  const headerWrapper = makeEl("div", { "aria-hidden": "true" }, [groupTitleSpan]);
  const itemsWrap = makeEl("div", { role: "none" }, [item0, item1, itemAriaOnly]);
  const groupEl = makeEl("div", { "aria-labelledby": "at-mentions-v2-group-title-0", role: "group" }, [
    headerWrapper,
    itemsWrap,
  ]);
  const menuEl = makeEl("div", { "aria-label": "提及", role: "menu" }, [groupEl]);
  const searchHint = makeEl("div", { "aria-hidden": "true" }, [
    makeEl("div", {}, [makeEl("span", { "aria-hidden": "true" }, [txt("search")])]),
    makeEl("span", {}, [txt("輸入文字即可搜尋更多內容")]),
  ]);
  const panel = makeEl("div", { id: "at-mentions-v2-panel" }, [
    makeEl("div", { role: "presentation" }, [
      makeEl("div", { role: "group", "data-id": "base-ui-_r_3c_-viewport", tabindex: "-1", "aria-label": "提及" }, [
        makeEl("div", { role: "presentation" }, [menuEl, searchHint]),
      ]),
    ]),
  ]);

  expect(panel.id).toBe("at-mentions-v2-panel");
  expect(isMentionPopup(menuEl as any, false)).toBe(true);
  expect(extractSectionHeaderText(headerWrapper as unknown as Element)).toBe("連接器");
  expect(isSectionHeaderElement(headerWrapper as unknown as Element)).toBe(true);
  expect(extractItemLabel(item0 as unknown as Element)).toBe("Gemini Notebook");
  expect(extractItemLabel(item1 as unknown as Element)).toBe("Verify AI");
  expect(extractItemLabel(itemAriaOnly as unknown as Element)).toBe("Google Workspace");

  const sections = collectPopupSections(menuEl as unknown as HTMLElement);
  expect(sections.length).toBe(1);
  expect(sections[0].sectionLabel).toBe("連接器");
  expect(sections[0].headerEl).toBe(headerWrapper as unknown as HTMLElement);
  expect(sections[0].items.map((x) => x.label)).toEqual(["Gemini Notebook", "Verify AI", "Google Workspace"]);

  const defaultRow = pickDefaultMentionRow(sections, new Set(), new Set());
  expect(defaultRow?.label).toBe("Gemini Notebook");

  const slot0 = findItemIconSlot(item0 as unknown as Element);
  expect(slot0).toBe(img0 as unknown as HTMLElement);
  expect(isLeafIconSlot(slot0)).toBe(true);
  expect(isMissingIconSlot(slot0)).toBe(false);

  expect(isSearchHintFooterLabel("輸入文字即可搜尋更多內容")).toBe(true);
  expect(isSearchHintFooterLabel("输入文字即可搜索更多内容")).toBe(true);
  expect(isFixedFooterLabel("輸入文字即可搜尋更多內容")).toBe(true);

  // Verify betterMentions/index.ts observes #at-mentions-v2-panel mutations and constrains cloned proxy <img> icons.
  const fs = require("node:fs");
  const bmSrc = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  expect(bmSrc).toContain("#at-mentions-v2-panel, [id^='at-mentions-']");
  expect(bmSrc).toContain(".ggpp-bm-proxy-row > img");
});

test("betterMentions Base UI closing guard, [data-highlighted] dual-highlight fix, and #at-mentions-v2-panel hidden-bar placement", () => {
  const fs = require("node:fs");
  const bmSrc = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");

  // Base UI closing / exit-animation guard in isMentionPopupOpen
  const openFn = bmSrc.slice(bmSrc.indexOf("const isMentionPopupOpen ="), bmSrc.indexOf("const resolveLivePopup ="));
  expect(openFn).toContain("[aria-hidden='true'], [hidden], [data-closed], [data-ending-style], [data-state='closed']");
  expect(openFn).toContain("getComputedStyle");
  expect(openFn).toContain('cs.visibility === "hidden"');
  expect(openFn).toContain('cs.opacity === "0"');

  // CSS suppresses native Base UI [role="menuitem"][data-highlighted] double highlight
  expect(bmSrc).toContain('[role="menuitem"][data-highlighted]:not(.ggpp-bm-default-active)');

  // Keyboard navigation recognizes [data-highlighted] and document.activeElement
  const keyFn = bmSrc.slice(bmSrc.indexOf("const onDefaultKeyDown ="), bmSrc.indexOf('window.addEventListener("keydown", onDefaultKeyDown'));
  expect(keyFn).toContain('hasAttribute?.("data-highlighted")');
  expect(keyFn).toContain("document.activeElement");

  // Hidden bar avoids wedging between menu items and native search hint inside #at-mentions-v2-panel
  expect(bmSrc).toContain("panelHasNativeHintSibling");
  expect(bmSrc).toContain('popup.closest?.<HTMLElement>("#at-mentions-v2-panel")');
});

test("isUnconnectedMentionRow & isUnconnectedSectionHeader filter uninstalled/disabled connectors without false positives", async () => {
  const { isUnconnectedMentionRow, isUnconnectedSectionHeader } = await import("./dom");

  expect(isUnconnectedSectionHeader("Connectors")).toBe(false);
  expect(isUnconnectedSectionHeader("连接器")).toBe(false);
  expect(isUnconnectedSectionHeader("連接器")).toBe(false);
  expect(isUnconnectedSectionHeader("Available connectors")).toBe(true);
  expect(isUnconnectedSectionHeader("More connectors")).toBe(true);
  expect(isUnconnectedSectionHeader("未连接")).toBe(true);
  expect(isUnconnectedSectionHeader("未安裝")).toBe(true);

  const mkRow = (opts: {
    label: string;
    attrs?: Record<string, string>;
    badgeText?: string;
    disabled?: boolean;
  }) => {
    const badge = opts.badgeText
      ? {
          tagName: "SPAN",
          className: "badge",
          textContent: opts.badgeText,
          childElementCount: 0,
          getAttribute: () => null,
          closest: () => null,
        }
      : null;
    const title = {
      tagName: "SPAN",
      className: "title",
      textContent: opts.label,
      childElementCount: 0,
      getAttribute: () => null,
      closest: () => null,
    };
    return {
      tagName: "BUTTON",
      disabled: !!opts.disabled,
      textContent: opts.badgeText ? `${opts.label} ${opts.badgeText}` : opts.label,
      getAttribute: (k: string) => opts.attrs?.[k] ?? null,
      querySelector: (sel: string) => {
        if (sel.includes("title")) return title;
        return null;
      },
      querySelectorAll: () => (badge ? [title, badge] : [title]),
      closest: () => null,
    } as unknown as Element;
  };

  expect(isUnconnectedMentionRow(mkRow({ label: "Webcodex" }))).toBe(false);
  expect(isUnconnectedMentionRow(mkRow({ label: "Helium Mcp" }))).toBe(false);
  expect(isUnconnectedMentionRow(mkRow({ label: "Airtable", badgeText: "Connect" }))).toBe(true);
  expect(isUnconnectedMentionRow(mkRow({ label: "Albertsons", badgeText: "未连接" }))).toBe(true);
  expect(isUnconnectedMentionRow(mkRow({ label: "Angi", attrs: { "data-connected": "false" } }))).toBe(true);
  expect(isUnconnectedMentionRow(mkRow({ label: "Any.do", attrs: { "aria-label": "Any.do, Not connected" } }))).toBe(true);
  expect(isUnconnectedMentionRow(mkRow({ label: "Gemini Notebook", attrs: { "aria-disabled": "true" } }))).toBe(true);
});

test("Island UI React className reset preserves hover controls, hidden rows, nav rows, and pointerup/mouseup suppression", async () => {
  const { collectVisibleMentionNavRows, isUnconnectedMentionRow, pickDefaultMentionRow } = await import("./dom");
  const fs = require("node:fs");
  const bmSrc = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");

  // CSS rules must survive React overwriting element.className on hover/highlight (wiping .ggpp-bm-row / .ggpp-bm-hidden).
  expect(bmSrc).toContain('[data-ggpp-bm-row="1"],');
  expect(bmSrc).toContain(":has(> .ggpp-bm-actions) {");
  expect(bmSrc).toContain('[data-ggpp-bm-hidden="1"],');
  expect(bmSrc).toContain('[data-ggpp-bm-row="1"]:hover > .ggpp-bm-actions,');
  expect(bmSrc).toContain(":has(> .ggpp-bm-actions):hover > .ggpp-bm-actions,");
  expect(bmSrc).toContain('[data-ggpp-bm-sec-hdr="1"]:hover .ggpp-bm-sec-hide-btn,');

  // Row enhancement mirrors class state onto React-untouched data-ggpp-bm-* attributes.
  expect(bmSrc).toContain('row.el.dataset.ggppBmRow = "1";');
  expect(bmSrc).toContain('row.el.dataset.ggppBmHidden = shouldHideRow ? "1" : "0";');

  // Window capture guard suppresses pointerup/mouseup as well as click so hiding on pointerdown never selects the next row in Base UI.
  expect(bmSrc).toContain('window.addEventListener("pointerup", onWindowClickCapture, true);');
  expect(bmSrc).toContain('window.addEventListener("mouseup", onWindowClickCapture, true);');
  expect(bmSrc).toContain('if (e.type === "click") suppressRowClickUntil = 0;');

  // Simulate Island UI rows after React wipes .ggpp-bm-row / .ggpp-bm-hidden from classList while data-ggpp-bm-* persists.
  const mkWipedRow = (id: string, dataset: Record<string, string>) => ({
    id,
    hidden: false,
    dataset,
    classList: { contains: () => false },
    getAttribute: (k: string) => {
      if (k === "data-ggpp-bm-hidden") return dataset.ggppBmHidden ?? null;
      if (k === "data-ggpp-bm-unconnected") return dataset.ggppBmUnconnected ?? null;
      if (k === "data-ggpp-bm-search-hint") return dataset.ggppBmSearchHint ?? null;
      return null;
    },
    closest: () => null,
    style: {},
  });

  const keepRow = mkWipedRow("keep", { ggppBmRow: "1", ggppBmHidden: "1" });
  const tasksRow = mkWipedRow("tasks", { ggppBmRow: "1", ggppBmHidden: "0" });
  const gmailRow = mkWipedRow("gmail", { ggppBmRow: "1", ggppBmHidden: "0" });
  const calRow = mkWipedRow("cal", { ggppBmRow: "1", ggppBmUnconnected: "1" });

  const popupStub = {
    querySelectorAll: (sel: string) => (sel.includes("[data-ggpp-bm-row='1']") ? [keepRow, tasksRow, gmailRow, calRow] : []),
  } as unknown as ParentNode;

  const navRows = collectVisibleMentionNavRows(popupStub);
  expect(navRows.map((r) => r.id)).toEqual(["tasks", "gmail"]);

  const picked = pickDefaultMentionRow(
    [
      {
        sectionKey: "connectors",
        items: [
          { el: calRow as unknown as HTMLElement, key: "google calendar", label: "Google Calendar", sectionKey: "connectors", sectionLabel: "Connectors", fixedFooter: false },
          { el: tasksRow as unknown as HTMLElement, key: "google tasks", label: "Google Tasks", sectionKey: "connectors", sectionLabel: "Connectors", fixedFooter: false },
        ],
      },
    ],
    new Set(),
    new Set(),
  );
  expect(picked?.key).toBe("google tasks");

  // Connected Google Workspace connectors (Google Keep, Google Tasks, Gmail, Google Calendar) are never misclassified as unconnected.
  for (const [name, desc] of [
    ["Google Keep", "Create and edit notes and lists in Google Keep. Gemini may use this app automatically."],
    ["Google Tasks", "Create and manage tasks in Google Tasks. Gemini may use this app automatically."],
    ["Gmail", "Find, summarize, and draft emails in Gmail. Gemini may use this app automatically."],
    ["Google Calendar", "Create and manage events in Google Calendar. Gemini may use this app automatically."],
  ]) {
    const row = {
      tagName: "BUTTON",
      disabled: false,
      textContent: `${name} ${desc}`,
      getAttribute: (k: string) => (k === "aria-label" ? `${name}, ${desc}` : null),
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
    } as unknown as Element;
    expect(isUnconnectedMentionRow(row)).toBe(false);
  }
});

test("betterMentions places .ggpp-bm-hidden-bar at bottom of #at-mentions-v2-panel and supports hiding Type to search for more", async () => {
  const { extractSearchHintLabel, findNativeSearchHintElements } = await import("./dom");
  const fs = require("node:fs");
  const bmSrc = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");

  // 1) CSS flex-column layout keeps ScrollArea flexible and pins hidden-bar at the bottom of #at-mentions-v2-panel
  expect(bmSrc).toContain("#at-mentions-v2-panel.ggpp-bm-has-footer {");
  expect(bmSrc).toContain("flex-direction: column !important;");
  expect(bmSrc).toContain("hideSearchHint:");
  expect(bmSrc).toContain('summaryParts.push("Search hint hidden")');
  // Open-state check delegates to #at-mentions-v2-panel when <div role="menu"> is collapsed via .ggpp-bm-empty-wrap
  expect(bmSrc).toContain('panelHost && (el.classList.contains("ggpp-bm-empty-wrap") || Boolean(el.closest?.(".ggpp-bm-empty-wrap")))');

  // 2) Icon-ligature stripping matches Neon Island's <div aria-hidden="true"><div><span>search</span></div><span>Type to search for more</span></div>
  const mkNode = (tag: string, text?: string, children: any[] = [], attrs: Record<string, string> = {}) => {
    const el: any = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      className: attrs.class ?? "",
      children,
      childElementCount: children.length,
      childNodes: text !== undefined ? [{ nodeType: 3, textContent: text }, ...children] : children,
      parentElement: null,
      getAttribute: (k: string) => attrs[k] ?? null,
      matches: () => false,
      querySelector: () => null,
      contains: (other: any) => other === el || children.some((c) => c.contains?.(other)),
    };
    for (const c of children) c.parentElement = el;
    Object.defineProperty(el, "textContent", {
      get: () => ((text ?? "") + children.map((c) => c.textContent ?? "").join("")).trim(),
    });
    return el;
  };

  const menuPopup = mkNode("div", undefined, [], { role: "menu" });
  const searchIconWrap = mkNode("div", undefined, [mkNode("span", "search", [], { "aria-hidden": "true" })]);
  const hintSpanEn = mkNode("span", "Type to search for more");
  const nativeHintEn = mkNode("div", undefined, [searchIconWrap, hintSpanEn], { "aria-hidden": "true" });

  const viewportGroup = mkNode("div", undefined, [menuPopup, nativeHintEn], { role: "group" });
  const scrollAreaRoot = mkNode("div", undefined, [viewportGroup], { role: "presentation" });
  const panelHost = mkNode("div", undefined, [scrollAreaRoot], { id: "at-mentions-v2-panel" });

  expect(extractSearchHintLabel(nativeHintEn)).toBe("Type to search for more");
  const hints = findNativeSearchHintElements(menuPopup, panelHost);
  expect(hints).toEqual([nativeHintEn]);

  // Subsequent scans after stamping ggpp-bm-native-search-hint & appending .ggpp-bm-sec-hide-btn still match!
  nativeHintEn.className = "ggpp-bm-native-search-hint ggpp-bm-search-hint";
  const hideBtnChild = mkNode("span", undefined, [], { class: "ggpp-bm-sec-hide-btn", role: "button" });
  nativeHintEn.children.push(hideBtnChild);
  nativeHintEn.childNodes.push(hideBtnChild);
  nativeHintEn.childElementCount = nativeHintEn.children.length;
  expect(extractSearchHintLabel(nativeHintEn)).toBe("Type to search for more");
  expect(findNativeSearchHintElements(menuPopup, panelHost)).toEqual([nativeHintEn]);

  // Also works for zh-CN & zh-TW search hints with leading "search" icon glyph
  const nativeHintZh = mkNode("div", undefined, [
    mkNode("div", undefined, [mkNode("span", "search")]),
    mkNode("span", "输入文字即可搜索更多内容"),
  ]);
  expect(extractSearchHintLabel(nativeHintZh)).toBe("输入文字即可搜索更多内容");

  // 3) Neon Island bare <span aria-hidden="true"> placeholder ligatures (e.g. check_box_outline_blank / extension) are detected as missing icon slots
  const neonPlaceholderSlot = mkNode("span", "check_box_outline_blank", [], { "aria-hidden": "true" });
  neonPlaceholderSlot.querySelectorAll = () => [];
  const neonCustomLigatureSlot = mkNode("span", "terminal", [], { "aria-hidden": "true" });
  neonCustomLigatureSlot.querySelectorAll = () => [];
  expect(isMissingIconSlot(neonPlaceholderSlot)).toBe(true);
  expect(isMissingIconSlot(neonCustomLigatureSlot)).toBe(false);
});
