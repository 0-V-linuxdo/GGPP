import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CustomIconSpec } from "../betterMentions/store";
import {
  BUILTIN_CONNECTOR_NAMES,
  getConnectorIcon,
  isInsideUnsafeAncestor,
  normalizeConnectorName,
  resolveConnectorIcon,
  tokenizeConnectorMentions,
  UNSAFE_ANCESTOR_SELECTOR,
} from "./registry";

describe("normalizeConnectorName", () => {
  test("strips leading @ symbols and normalizes whitespace", () => {
    expect(normalizeConnectorName("@Webcodex")).toBe("Webcodex");
    expect(normalizeConnectorName("@@Mini   Rdc ")).toBe("Mini Rdc");
    expect(normalizeConnectorName("  Google   Drive  ")).toBe("Google Drive");
    expect(normalizeConnectorName("")).toBe("");
  });
});

describe("tokenizeConnectorMentions", () => {
  test("matches a single mention", () => {
    expect(tokenizeConnectorMentions("@Webcodex inspect the repo", BUILTIN_CONNECTOR_NAMES)).toEqual([
      { type: "mention", raw: "@Webcodex", name: "Webcodex" },
      { type: "text", text: " inspect the repo" },
    ]);
  });

  test("matches multiple mentions including multi-word names", () => {
    expect(
      tokenizeConnectorMentions(
        "Use @Mini Rdc and @Macbook RDC with @Google Drive please",
        BUILTIN_CONNECTOR_NAMES,
      ),
    ).toEqual([
      { type: "text", text: "Use " },
      { type: "mention", raw: "@Mini Rdc", name: "Mini Rdc" },
      { type: "text", text: " and " },
      { type: "mention", raw: "@Macbook RDC", name: "Macbook RDC" },
      { type: "text", text: " with " },
      { type: "mention", raw: "@Google Drive", name: "Google Drive" },
      { type: "text", text: " please" },
    ]);
  });

  test("applies longest-match precedence over shorter prefixes", () => {
    const names = ["YouTube", "YouTube Music", "Google", "Google Drive"];
    expect(tokenizeConnectorMentions("Play on @YouTube Music and check @Google Drive", names)).toEqual([
      { type: "text", text: "Play on " },
      { type: "mention", raw: "@YouTube Music", name: "YouTube Music" },
      { type: "text", text: " and check " },
      { type: "mention", raw: "@Google Drive", name: "Google Drive" },
    ]);
  });

  test("matches case-insensitively while preserving raw casing", () => {
    expect(tokenizeConnectorMentions("Check @webcodex and @mini rdc", BUILTIN_CONNECTOR_NAMES)).toEqual([
      { type: "text", text: "Check " },
      { type: "mention", raw: "@webcodex", name: "webcodex" },
      { type: "text", text: " and " },
      { type: "mention", raw: "@mini rdc", name: "mini rdc" },
    ]);
  });

  test("ignores email addresses and domain-like tokens", () => {
    expect(
      tokenizeConnectorMentions("Email user@gmail.com or foo.bar@github.com", BUILTIN_CONNECTOR_NAMES),
    ).toEqual([{ type: "text", text: "Email user@gmail.com or foo.bar@github.com" }]);

    expect(
      tokenizeConnectorMentions("Domain @gmail.com should not match", BUILTIN_CONNECTOR_NAMES),
    ).toEqual([{ type: "text", text: "Domain @gmail.com should not match" }]);

    expect(
      tokenizeConnectorMentions("Identifier foo_1@Webcodex should not match", BUILTIN_CONNECTOR_NAMES),
    ).toEqual([{ type: "text", text: "Identifier foo_1@Webcodex should not match" }]);
  });

  test("allows sentence punctuation right after a mention", () => {
    expect(
      tokenizeConnectorMentions("Ask @Gmail, @Google Docs, and @Webcodex.", BUILTIN_CONNECTOR_NAMES),
    ).toEqual([
      { type: "text", text: "Ask " },
      { type: "mention", raw: "@Gmail", name: "Gmail" },
      { type: "text", text: ", " },
      { type: "mention", raw: "@Google Docs", name: "Google Docs" },
      { type: "text", text: ", and " },
      { type: "mention", raw: "@Webcodex", name: "Webcodex" },
      { type: "text", text: "." },
    ]);
  });

  test("ignores unknown @mentions not in knownNames", () => {
    expect(tokenizeConnectorMentions("Ping @unknownTool about @Webcodex", ["Webcodex"])).toEqual([
      { type: "text", text: "Ping @unknownTool about " },
      { type: "mention", raw: "@Webcodex", name: "Webcodex" },
    ]);
  });

  test("handles empty text or text without @", () => {
    expect(tokenizeConnectorMentions("", BUILTIN_CONNECTOR_NAMES)).toEqual([]);
    expect(tokenizeConnectorMentions("plain text", BUILTIN_CONNECTOR_NAMES)).toEqual([
      { type: "text", text: "plain text" },
    ]);
  });
});

describe("getConnectorIcon", () => {
  test("resolves built-in Google Workspace and MCP connectors case-insensitively", () => {
    const cases: Array<[string, string]> = [
      ["Webcodex", "webcodex"],
      ["@webcodex", "webcodex"],
      ["Mini Rdc", "mini-rdc"],
      ["Macbook RDC", "macbook-rdc"],
      ["Google Drive", "google-drive"],
      ["Gmail", "gmail"],
      ["Google Docs", "google-docs"],
      ["Google Calendar", "google-calendar"],
      ["Google Keep", "google-keep"],
      ["Google Tasks", "google-tasks"],
      ["YouTube", "youtube"],
      ["YouTube Music", "youtube-music"],
      ["Google Maps", "google-maps"],
      ["Google Flights", "google-flights"],
      ["Google Hotels", "google-hotels"],
      ["Google Workspace", "google-workspace"],
      ["GitHub", "github"],
      ["Slack", "slack"],
      ["Linear", "linear"],
      ["Notion", "notion"],
      ["Figma", "figma"],
      ["Spotify", "spotify"],
      ["WhatsApp", "whatsapp"],
    ];

    for (const [name, expectedId] of cases) {
      const spec = getConnectorIcon(name);
      expect(spec.id).toBe(expectedId);
      expect(spec.svg).toContain("<svg ");
      expect(spec.svg).toContain("</svg>");
      expect(spec.color).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  test("applies keyword heuristics for custom learned connectors", () => {
    expect(getConnectorIcon("Office Desktop").id).toBe("heuristic-desktop");
    expect(getConnectorIcon("Studio MacBook Pro").id).toBe("heuristic-laptop");
    expect(getConnectorIcon("My Dev Terminal").id).toBe("heuristic-code");
    expect(getConnectorIcon("Work Mail Box").id).toBe("heuristic-mail");
    expect(getConnectorIcon("Team Drive Sync").id).toBe("heuristic-drive");
    expect(getConnectorIcon("Project Calendar").id).toBe("heuristic-calendar");
    expect(getConnectorIcon("City Map").id).toBe("heuristic-map");
    expect(getConnectorIcon("Indie Music").id).toBe("heuristic-music");
    expect(getConnectorIcon("YouTube Studio").id).toBe("heuristic-youtube");
    expect(getConnectorIcon("Flight Tracker").id).toBe("heuristic-flight");
    expect(getConnectorIcon("Hotel Finder").id).toBe("heuristic-hotel");
  });

  test("falls back to clean plug icon for unrecognized connectors", () => {
    const spec = getConnectorIcon("Acme Quantum Bridge");
    expect(spec.id).toBe("fallback-plug");
    expect(spec.label).toBe("Acme Quantum Bridge");
    expect(spec.svg).toContain("<svg ");
  });
});

describe("isInsideUnsafeAncestor", () => {
  test("detects unsafe ancestors via closest()", () => {
    const makeNode = (matchesUnsafe: boolean) =>
      ({
        nodeType: 3,
        parentElement: {
          closest: (sel: string) => {
            expect(sel).toBe(UNSAFE_ANCESTOR_SELECTOR);
            return matchesUnsafe ? {} : null;
          },
        },
      }) as unknown as Node;

    expect(isInsideUnsafeAncestor(makeNode(true))).toBe(true);
    expect(isInsideUnsafeAncestor(makeNode(false))).toBe(false);
    expect(isInsideUnsafeAncestor(null)).toBe(false);
  });
});


describe("resolveConnectorIcon", () => {
  const customIcons: Record<string, CustomIconSpec> = {
    "mini rdc": {
      kind: "url",
      value: "https://example.com/mini-light.svg",
      darkValue: "https://example.com/mini-dark.svg",
      adaptive: true,
    },
    webcodex: {
      kind: "url",
      value: "https://example.com/webcodex.svg",
      adaptive: true,
    },
    "tabbit mcp": {
      kind: "emoji",
      value: "🌐",
    },
    "helium mcp": {
      kind: "preset",
      id: "terminal",
      color: "#34d399",
    },
    "broken custom": {
      kind: "url",
      value: "javascript:alert(1)",
    },
  };

  const nativeIcons: Record<string, string> = {
    "mini rdc": "https://gstatic.com/native-mini.png",
    "google drive": "https://gstatic.com/native-drive.png",
    "broken custom": "https://gstatic.com/native-fallback.png",
    "unsafe native": "javascript:alert(2)",
  };

  test("prefers BetterMentions custom icon over native and built-in, matching case-insensitively and stripping @", () => {
    const light = resolveConnectorIcon("@Mini   Rdc ", { customIcons, nativeIcons, isDark: false });
    expect(light).toMatchObject({
      source: "custom",
      kind: "url",
      url: "https://example.com/mini-light.svg",
      adaptive: false,
    });

    const dark = resolveConnectorIcon("MINI RDC", { customIcons, nativeIcons, isDark: true });
    expect(dark).toMatchObject({
      source: "custom",
      kind: "url",
      url: "https://example.com/mini-dark.svg",
      adaptive: false,
    });
  });

  test("applies svgAdaptive only in dark mode when no dedicated darkValue URL is configured", () => {
    const light = resolveConnectorIcon("@Webcodex", { customIcons, isDark: false });
    expect(light).toMatchObject({
      source: "custom",
      kind: "url",
      url: "https://example.com/webcodex.svg",
      adaptive: false,
    });

    const dark = resolveConnectorIcon("webcodex", { customIcons, isDark: true });
    expect(dark).toMatchObject({
      source: "custom",
      kind: "url",
      url: "https://example.com/webcodex.svg",
      adaptive: true,
    });
  });

  test("supports BetterMentions emoji and preset custom icons", () => {
    const emojiRes = resolveConnectorIcon("@Tabbit MCP", { customIcons, isDark: true });
    expect(emojiRes).toMatchObject({
      source: "custom",
      kind: "emoji",
      emoji: "🌐",
    });

    const presetRes = resolveConnectorIcon("Helium Mcp", { customIcons, isDark: true });
    expect(presetRes.source).toBe("custom");
    expect(presetRes.kind).toBe("preset");
    if (presetRes.kind === "preset") {
      expect(presetRes.presetId).toBe("terminal");
      expect(presetRes.color).toBe("#34d399");
      expect(presetRes.paths.length).toBeGreaterThan(0);
    }
  });

  test("falls back to cached native icon URL (tier 2) before built-in SVG (tier 3)", () => {
    const nativeRes = resolveConnectorIcon("@Google Drive", { customIcons, nativeIcons, isDark: true });
    expect(nativeRes).toMatchObject({
      source: "native",
      kind: "url",
      url: "https://gstatic.com/native-drive.png",
    });

    const builtinRes = resolveConnectorIcon("@Macbook RDC", { customIcons, nativeIcons, isDark: true });
    expect(builtinRes.source).toBe("builtin");
    expect(builtinRes.kind).toBe("svg");
    if (builtinRes.kind === "svg") {
      expect(builtinRes.spec.id).toBe("macbook-rdc");
    }
  });

  test("rejects unsafe custom/native URLs and falls through to the next valid tier", () => {
    const fellThroughToNative = resolveConnectorIcon("Broken Custom", {
      customIcons,
      nativeIcons,
      isDark: false,
    });
    expect(fellThroughToNative).toMatchObject({
      source: "native",
      kind: "url",
      url: "https://gstatic.com/native-fallback.png",
    });

    const fellThroughToBuiltin = resolveConnectorIcon("Unsafe Native", {
      customIcons,
      nativeIcons,
      isDark: false,
    });
    expect(fellThroughToBuiltin.source).toBe("builtin");
    expect(fellThroughToBuiltin.kind).toBe("svg");
  });

  test("supports callback-based lookup (e.g. BetterMentionsApi.getCustomIcon / getNativeIconUrl)", () => {
    const res = resolveConnectorIcon("@Webcodex", {
      getCustomIcon: (name) => (name.toLowerCase() === "webcodex" ? customIcons.webcodex : null),
      isDark: true,
    });
    expect(res).toMatchObject({
      source: "custom",
      kind: "url",
      url: "https://example.com/webcodex.svg",
      adaptive: true,
    });
  });
});

describe("connectorIcons & autoConnectors custom-icon wiring", () => {
  test("connectorIcons hides native chip text in compact mode and listens for betterMentions:icons-changed", () => {
    const ciSrc = readFileSync(resolve(import.meta.dir, "index.ts"), "utf-8");
    expect(ciSrc).toContain("CHIP_NATIVE_CLASS");
    expect(ciSrc).toContain("clip: rect(0, 0, 0, 0)");
    expect(ciSrc).toContain("opacity: 0;");
    expect(ciSrc).toContain("pointer-events: none;");
    expect(ciSrc).toContain('ctx.on("betterMentions:icons-changed"');
    expect(ciSrc).toContain("filter: invert(1) hue-rotate(180deg)");
  });

  test("autoConnectors modal renders 18px connector icons on the left using shared resolver", () => {
    const acSrc = readFileSync(resolve(import.meta.dir, "../autoConnectors/index.ts"), "utf-8");
    expect(acSrc).toContain("resolveConnectorIcon");
    expect(acSrc).toContain("renderResolvedConnectorIcon(resolvedIcon, { size: 18 })");
    expect(acSrc).toContain("ggpp-ac-option-row");
    expect(acSrc).toContain("ggpp-ac-option-icon");
  });
});

describe("connectorIcons Island UI chip name & fallback-plug label guard", () => {
  test("extractChipDisplayName prefers visible text over opaque Island data-mention-tool-name", async () => {
    const { extractChipDisplayName } = await import("./index");
    const chip = {
      textContent: "Helium Mcp",
      querySelector: () => null,
      getAttribute: (name: string) =>
        name === "data-mention-tool-name"
          ? "custom_mcp__1fed37b5b56680c40006626c67a8941c04515a34a316c649"
          : null,
    } as unknown as Element;
    expect(extractChipDisplayName(chip)).toBe("Helium Mcp");

    const notebookChip = {
      textContent: "Gemini Notebook",
      querySelector: () => null,
      getAttribute: (name: string) =>
        name === "data-mention-tool-name" ? "notebooklm_mcp" : null,
    } as unknown as Element;
    expect(extractChipDisplayName(notebookChip)).toBe("Gemini Notebook");

    // Still falls back to human-readable data-mention-tool-name when text is empty
    const legacyChip = {
      textContent: "",
      querySelector: () => null,
      getAttribute: (name: string) =>
        name === "data-mention-tool-name" ? "GitHub" : null,
    } as unknown as Element;
    expect(extractChipDisplayName(legacyChip)).toBe("GitHub");
  });

  test("compact mode keeps labels visible for fallback-plug chips/badges and hides nested Island native icons", () => {
    const fs = require("node:fs");
    const src = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    expect(src).toContain(':not([data-ggpp-ci-fallback="1"]) .ggpp-ci-label');
    expect(src).toContain(':not([data-ggpp-ci-fallback="1"]) .${CHIP_NATIVE_CLASS}');
    expect(src).toContain('> span[aria-hidden="true"]:has(> img, > svg)');
    expect(src).toContain("--composer-mention-chip-icon-dark");
    expect(src).toContain("#at-mentions-v2-panel");
    expect(UNSAFE_ANCESTOR_SELECTOR).toContain('[data-lexical-editor="true"]');
  });
});
