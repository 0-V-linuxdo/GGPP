import { describe, expect, test } from "bun:test";
import { SEL } from "../gemini";
import { emptyMentionState, type MentionState } from "../betterMentions/store";
import {
  applyMentionCompletion,
  filterAndGroupEditMentions,
  findActiveAtMentionToken,
  mergeMentionCatalog,
  normalizeCatalogData,
  resolveEditMessageInput,
  type MentionCatalogEntry,
} from "./helper";

describe("EditMentions token detection", () => {
  test("detects bare @ at start of message, after newline/space, and normalizes Quill &nbsp; (\\u00a0)", () => {
    expect(findActiveAtMentionToken("@", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(findActiveAtMentionToken("一并修正\n\n@", 7)).toEqual({ start: 6, end: 7, query: "" });
    expect(findActiveAtMentionToken("hello @Web", 10)).toEqual({ start: 6, end: 10, query: "Web" });
    expect(findActiveAtMentionToken("请用(@Tabbit\u00a0MCP", 14)).toEqual({ start: 3, end: 14, query: "Tabbit MCP" });
    expect(findActiveAtMentionToken("\u00a0@Webcodex", 10)).toEqual({ start: 1, end: 10, query: "Webcodex" });
    expect(findActiveAtMentionToken("请用@Webcodex", 11)).toEqual({ start: 2, end: 11, query: "Webcodex" });
  });

  test("ignores email addresses, newlines, leading space after @, and long multi-word sentences", () => {
    expect(findActiveAtMentionToken("user@example.com", 16)).toBeNull();
    expect(findActiveAtMentionToken("@Webcodex\nnext line", 19)).toBeNull();
    expect(findActiveAtMentionToken("@ ", 2)).toBeNull();
    expect(findActiveAtMentionToken("@\u00a0", 2)).toBeNull();
    expect(findActiveAtMentionToken("@one two three four", 19)).toBeNull();
  });

  test("replaces active token cleanly without double-spacing", () => {
    const text1 = "仔细检查\n\n@Web";
    const tok1 = findActiveAtMentionToken(text1, text1.length)!;
    expect(applyMentionCompletion(text1, tok1, "Webcodex")).toEqual({
      nextText: "仔细检查\n\n@Webcodex ",
      nextCaret: "仔细检查\n\n@Webcodex ".length,
    });

    const text2 = "请用 @Tab 检查一下";
    const tok2 = findActiveAtMentionToken(text2, 7)!;
    expect(applyMentionCompletion(text2, tok2, "Tabbit MCP")).toEqual({
      nextText: "请用 @Tabbit MCP 检查一下",
      nextCaret: "请用 @Tabbit MCP".length,
    });
  });
});

describe("EditMentions catalog merging, filtering & BetterMentions sync", () => {
  const sampleCatalog: MentionCatalogEntry[] = [
    { key: "webcodex", label: "Webcodex", sectionKey: "connectors", sectionLabel: "Connectors" },
    { key: "tabbit mcp", label: "Tabbit MCP", sectionKey: "connectors", sectionLabel: "Connectors" },
    { key: "macbook rdc", label: "Macbook RDC", sectionKey: "connectors", sectionLabel: "Connectors" },
    { key: "helium mcp", label: "Helium Mcp", sectionKey: "connectors", sectionLabel: "Connectors" },
    { key: "watercolor", label: "Watercolor", sectionKey: "styles", sectionLabel: "Styles" },
  ];

  test("deduplicates entries and preserves iconUrl when incoming omits it", () => {
    const merged = mergeMentionCatalog(
      [
        {
          key: "webcodex",
          label: "Webcodex",
          sectionKey: "connectors",
          sectionLabel: "Connectors",
          iconUrl: "https://www.gstatic.com/icon.png",
        },
      ],
      [
        { key: "webcodex", label: "Webcodex", sectionKey: "connectors", sectionLabel: "Connectors" },
        { key: "view all connectors", label: "View all connectors", sectionKey: "connectors", sectionLabel: "Connectors" },
        { key: "type to search for more", label: "Type to search for more", sectionKey: "connectors", sectionLabel: "Connectors" },
      ],
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].iconUrl).toBe("https://www.gstatic.com/icon.png");
  });

  test("normalizes persisted raw catalog data safely", () => {
    expect(normalizeCatalogData(null)).toEqual([]);
    const normalized = normalizeCatalogData([
      { label: "Webcodex", sectionLabel: "Connectors" },
      { label: "  " },
      42,
    ]);
    expect(normalized).toEqual([
      { key: "webcodex", label: "Webcodex", sectionKey: "connectors", sectionLabel: "Connectors" },
    ]);
  });

  test("respects BetterMentions pinned, hidden items, hiddenSections, hideStylesSection, and pinMode=top", () => {
    const bmState: MentionState = {
      ...emptyMentionState(),
      pinned: ["tabbit mcp", "webcodex"],
      hidden: ["helium mcp"],
      hiddenSections: [],
    };

    const grouped = filterAndGroupEditMentions(sampleCatalog, "", bmState, {
      hideStylesSection: true,
      pinMode: "section",
    });
    expect(grouped.map((g) => g.sectionKey)).toEqual(["connectors"]);
    expect(grouped[0].items.map((i) => i.label)).toEqual(["Tabbit MCP", "Webcodex", "Macbook RDC"]);

    const groupedTop = filterAndGroupEditMentions(sampleCatalog, "", bmState, {
      hideStylesSection: false,
      pinMode: "top",
      pinnedSectionLabel: "Pinned",
    });
    expect(groupedTop.map((g) => g.sectionKey)).toEqual(["pinned", "connectors", "styles"]);
    expect(groupedTop[0].items.map((i) => i.label)).toEqual(["Tabbit MCP", "Webcodex"]);
    expect(groupedTop[1].items.map((i) => i.label)).toEqual(["Macbook RDC"]);
  });

  test("matches substring, &nbsp;, and compact whitespace queries with prefix-first ranking", () => {
    const bmState = emptyMentionState();
    expect(filterAndGroupEditMentions(sampleCatalog, "web", bmState)[0].items.map((i) => i.label)).toEqual(["Webcodex"]);
    expect(filterAndGroupEditMentions(sampleCatalog, "Tabbit\u00a0M", bmState)[0].items.map((i) => i.label)).toEqual(["Tabbit MCP"]);
    expect(filterAndGroupEditMentions(sampleCatalog, "tabbitmcp", bmState)[0].items.map((i) => i.label)).toEqual(["Tabbit MCP"]);
    // Trailing space keeps multi-word continuation ("Tabbit " -> "Tabbit MCP") but closes on completed labels ("Webcodex ", "Tabbit MCP ")
    expect(filterAndGroupEditMentions(sampleCatalog, "Tabbit ", bmState)[0].items.map((i) => i.label)).toEqual(["Tabbit MCP"]);
    expect(filterAndGroupEditMentions(sampleCatalog, "Webcodex ", bmState)).toEqual([]);
    expect(filterAndGroupEditMentions(sampleCatalog, "Tabbit MCP ", bmState)).toEqual([]);
  });
});

function fakeNode(
  tagName: string,
  opts: {
    classes?: string[];
    attrs?: Record<string, string>;
    contenteditable?: string;
    disabled?: boolean;
    readOnly?: boolean;
    parentElement?: any;
    queryResult?: any;
  } = {},
) {
  const classes = new Set(opts.classes ?? []);
  const attrs = opts.attrs ?? {};
  const el: any = {
    tagName: tagName.toUpperCase(),
    disabled: !!opts.disabled,
    readOnly: !!opts.readOnly,
    parentElement: opts.parentElement ?? null,
    querySelector: () => opts.queryResult ?? null,
    getAttribute: (name: string) => attrs[name] ?? null,
    matchesSingle(token: string) {
      const s = token.trim();
      if (s === '.ql-editor[contenteditable="true"]') {
        return classes.has("ql-editor") && opts.contenteditable === "true";
      }
      if (s === '[contenteditable="true"]:not(.ql-clipboard)') {
        return opts.contenteditable === "true" && !classes.has("ql-clipboard");
      }
      if (s === '[contenteditable=""]:not(.ql-clipboard)') {
        return opts.contenteditable === "" && !classes.has("ql-clipboard");
      }
      if (s === '[contenteditable="plaintext-only"]:not(.ql-clipboard)') {
        return opts.contenteditable === "plaintext-only" && !classes.has("ql-clipboard");
      }
      const attrMatch = s.match(/^\[([a-z0-9_-]+)=['"]([^'"]+)['"]\]$/i);
      if (attrMatch) {
        return attrs[attrMatch[1]] === attrMatch[2];
      }
      if (s.startsWith(".")) return classes.has(s.slice(1));
      if (s.startsWith("#") || s.startsWith("[")) return false;
      return s.toUpperCase() === el.tagName;
    },
    closest(sel: string) {
      const parts = sel.split(",").map((x) => x.trim());
      let cur: any = el;
      while (cur) {
        if (parts.some((p) => cur.matchesSingle?.(p))) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
  };
  return el;
}

describe("EditMentions live Gemini DOM input resolution & SEL.editor isolation", () => {
  test("SEL.editor excludes .edit-rich-textarea so gemini.editor() never hijacks sent-message edit box", () => {
    expect(SEL.editor).toContain(":not(.edit-rich-textarea)");
  });

  test("resolves Quill .ql-editor and inner <p> inside user-query > user-query-content > .edit-container > rich-textarea.edit-rich-textarea", () => {
    const uq = fakeNode("user-query");
    const uqc = fakeNode("user-query-content", { parentElement: uq });
    const editContainer = fakeNode("div", { classes: ["edit-container"], parentElement: uqc });
    const editRichTa = fakeNode("rich-textarea", { classes: ["edit-rich-textarea", "gds-body-l"], parentElement: editContainer });
    const qlEditor = fakeNode("div", { classes: ["ql-editor", "textarea"], contenteditable: "true", parentElement: editRichTa });
    const qlClipboard = fakeNode("div", { classes: ["ql-clipboard"], contenteditable: "true", parentElement: editRichTa });
    const innerP = fakeNode("p", { parentElement: qlEditor });
    editRichTa.querySelector = () => qlEditor;

    expect(resolveEditMessageInput(qlEditor)).toBe(qlEditor);
    expect(resolveEditMessageInput(innerP)).toBe(qlEditor);
    expect(resolveEditMessageInput(editRichTa)).toBe(qlEditor);
    expect(resolveEditMessageInput(qlClipboard)).toBeNull();
  });

  test("resolves legacy matInput <textarea> inside user-query-content and rejects input-container main composer", () => {
    const uqc = fakeNode("user-query-content");
    const editForm = fakeNode("mat-form-field", { classes: ["edit-form"], parentElement: uqc });
    const ta = fakeNode("textarea", { parentElement: editForm });
    expect(resolveEditMessageInput(ta)).toBe(ta);

    const inputContainer = fakeNode("input-container");
    const mainRichTa = fakeNode("rich-textarea", { parentElement: inputContainer });
    const mainQl = fakeNode("div", { classes: ["ql-editor"], contenteditable: "true", parentElement: mainRichTa });
    expect(resolveEditMessageInput(mainQl)).toBeNull();
  });
});

describe("EditMentions Island UI mention chip label extraction", () => {
  test("prefers .query-mention-chip-title and visible textContent over opaque data-mention-tool-name", async () => {
    const { extractRenderedMentionChipLabel } = await import("./index");

    const islandNotebook = {
      textContent: "Gemini Notebook",
      getAttribute: (name: string) => (name === "data-mention-tool-name" ? "notebooklm_mcp" : null),
      querySelector: () => null,
    };
    expect(extractRenderedMentionChipLabel(islandNotebook)).toBe("Gemini Notebook");

    const customMcp = {
      textContent: "@Helium Mcp",
      getAttribute: (name: string) => (name === "data-mention-tool-name" ? "custom_mcp__deadbeef1234" : null),
      querySelector: () => null,
    };
    expect(extractRenderedMentionChipLabel(customMcp)).toBe("Helium Mcp");

    const legacyChip = {
      textContent: "ignored wrapper",
      getAttribute: (name: string) => (name === "data-mention-tool-name" ? "opaque_id" : null),
      querySelector: (sel: string) => (sel === ".query-mention-chip-title" ? { textContent: "Webcodex" } : null),
    };
    expect(extractRenderedMentionChipLabel(legacyChip)).toBe("Webcodex");

    const emptyTextFallback = {
      textContent: "   ",
      getAttribute: (name: string) => (name === "data-mention-tool-name" ? "notebooklm_mcp" : null),
      querySelector: () => null,
    };
    expect(extractRenderedMentionChipLabel(emptyTextFallback)).toBe("notebooklm_mcp");
  });
});


describe("EditMentions Island UI native popup icon extraction", () => {
  test("extractNativeIconUrl handles Island UI leaf <img> returned directly by findItemIconSlot", async () => {
    const { extractNativeIconUrl } = await import("./index");
    const imgEl = {
      tagName: "IMG",
      src: "https://www.gstatic.com/images/branding/productlogos/gemini_notebook/v2/192px.svg",
      getAttribute: (k: string) =>
        k === "src" ? "https://www.gstatic.com/images/branding/productlogos/gemini_notebook/v2/192px.svg" : null,
      closest: () => null,
      querySelectorAll: () => [],
    };
    const rowEl = {
      tagName: "BUTTON",
      querySelector: (sel: string) => (sel.includes("img:not") && !sel.startsWith(":scope >") ? imgEl : null),
      querySelectorAll: () => [imgEl],
      firstElementChild: null,
    } as unknown as HTMLElement;

    expect(extractNativeIconUrl(rowEl)).toBe(
      "https://www.gstatic.com/images/branding/productlogos/gemini_notebook/v2/192px.svg",
    );
  });
});

describe("EditMentions Neon UI host, Lexical safety, native panel yield & P1 perf", () => {
  test("resolves Neon sent-message edit inputs inside data-testid user-query, user-prompt-bubble, and latest-turn-exchange", () => {
    for (const testid of ["user-query", "user-prompt-bubble", "latest-turn-exchange"]) {
      const host = fakeNode("div", { attrs: { "data-testid": testid } });
      const editor = fakeNode("div", { contenteditable: "true", parentElement: host });
      expect(resolveEditMessageInput(editor)).toBe(editor);
    }
  });

  test("protects Lexical editors, yields to visible #at-mentions-v2-panel, and applies P1 perf guards", () => {
    const fs = require("node:fs");
    const emSrc = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    const helperSrc = fs.readFileSync(new URL("./helper.ts", import.meta.url), "utf8");

    expect(helperSrc).toContain("article[aria-label='Conversation'] [role='region']");
    expect(emSrc).toContain('root.hasAttribute?.("data-lexical-editor")');
    expect(emSrc).toContain('new InputEvent("beforeinput"');
    expect(emSrc).toContain('inputType: "insertReplacementText"');
    expect(emSrc).toContain('new ClipboardEvent("paste"');
    expect(emSrc).toContain("hasVisibleNativeMentionPanel()");
    expect(emSrc).toContain("isMentionOverlayMutation(r)");
    expect(emSrc).toContain("seededForCurrentOpen");
    expect(emSrc).toContain("beforeEvt.defaultPrevented");
    expect(emSrc).toContain("pasteEvt.defaultPrevented");
  });
});
