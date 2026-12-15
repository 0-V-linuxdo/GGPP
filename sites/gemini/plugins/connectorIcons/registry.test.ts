import { describe, expect, test } from "bun:test";
import {
  BUILTIN_CONNECTOR_NAMES,
  getConnectorIcon,
  isInsideUnsafeAncestor,
  normalizeConnectorName,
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
