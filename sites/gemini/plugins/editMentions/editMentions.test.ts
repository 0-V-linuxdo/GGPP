import { describe, expect, test } from "bun:test";
import { emptyMentionState, type MentionState } from "../betterMentions/store";
import {
  applyMentionCompletion,
  filterAndGroupEditMentions,
  findActiveAtMentionToken,
  mergeMentionCatalog,
  normalizeCatalogData,
  type MentionCatalogEntry,
} from "./helper";

describe("EditMentions token detection", () => {
  test("detects bare @ at start of message or after newline/space", () => {
    expect(findActiveAtMentionToken("@", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(findActiveAtMentionToken("一并修正\n\n@", 7)).toEqual({ start: 6, end: 7, query: "" });
    expect(findActiveAtMentionToken("hello @Web", 10)).toEqual({ start: 6, end: 10, query: "Web" });
    expect(findActiveAtMentionToken("请用(@Tabbit MCP", 14)).toEqual({ start: 3, end: 14, query: "Tabbit MCP" });
  });

  test("ignores email addresses, newlines, leading space after @, and long multi-word sentences", () => {
    expect(findActiveAtMentionToken("user@example.com", 16)).toBeNull();
    expect(findActiveAtMentionToken("@Webcodex\nnext line", 19)).toBeNull();
    expect(findActiveAtMentionToken("@ ", 2)).toBeNull();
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

  test("matches substring and compact whitespace queries with prefix-first ranking", () => {
    const bmState = emptyMentionState();
    const res1 = filterAndGroupEditMentions(sampleCatalog, "web", bmState);
    expect(res1[0].items.map((i) => i.label)).toEqual(["Webcodex"]);

    const res2 = filterAndGroupEditMentions(sampleCatalog, "tabbitmcp", bmState);
    expect(res2[0].items.map((i) => i.label)).toEqual(["Tabbit MCP"]);
  });
});
