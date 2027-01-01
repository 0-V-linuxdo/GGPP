import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CustomIconSpec } from "../betterMentions/store";
import {
  BUILTIN_CONNECTOR_NAMES,
  BUILTIN_GOOGLE_RECOMMENDED_NAMES,
  getConnectorIcon,
  isInsideUnsafeAncestor,
  isRecommendedGoogleConnector,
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
      ["Google Chat", "google-chat"],
      ["Google Meet", "google-meet"],
      ["Gemini Notebook", "gemini-notebook"],
      ["Verify AI", "verify-ai"],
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

  test("UNSAFE_ANCESTOR_SELECTOR excludes visually-hidden screen-reader labels (.cdk-visually-hidden, .sr-only, screen-reader)", () => {
    expect(UNSAFE_ANCESTOR_SELECTOR).toContain(".cdk-visually-hidden");
    expect(UNSAFE_ANCESTOR_SELECTOR).toContain(".sr-only");
    expect(UNSAFE_ANCESTOR_SELECTOR).toContain(".visually-hidden");
    expect(UNSAFE_ANCESTOR_SELECTOR).toContain("[class*='screen-reader' i]");
    expect(UNSAFE_ANCESTOR_SELECTOR).toContain(".ggpp-ci-sr");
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

  test("confirmation card detection resolves connector title across zh-CN, zh-TW, English, and Neon Island consent bubbles", async () => {
    const {
      collectConfirmationCards,
      extractNativeCardTitleText,
      findConfirmationCardTitleTarget,
    } = await import("./index");
    const fs = require("node:fs");
    const src = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");

    // Adaptive dark-mode CSS is properly scoped to dark theme and includes CARD_ICON_CLASS
    expect(src).toContain('html[data-color-scheme="dark"]');
    expect(src).toContain('"data-color-scheme", "data-root-style"');
    expect(src).toContain("CARD_ICON_CLASS");

    const mkEl = (
      tag: string,
      opts: {
        text?: string;
        attrs?: Record<string, string>;
        children?: any[];
      } = {},
    ) => {
      const children = opts.children ?? [];
      const textNode =
        opts.text !== undefined
          ? [{ nodeType: 3, textContent: opts.text }]
          : [];
      const el: any = {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        attributes: opts.attrs ?? {},
        children,
        childNodes: [...textNode, ...children],
        parentElement: null,
        classList: {
          contains: (cls: string) => (opts.attrs?.class ?? "").split(/\s+/).includes(cls),
        },
        getAttribute: (k: string) => opts.attrs?.[k] ?? null,
        hasAttribute: (k: string) => Object.prototype.hasOwnProperty.call(opts.attrs ?? {}, k),
        matches: (sel: string) => {
          if (sel.includes("vega-consent-bubble") && opts.attrs?.["data-testid"] === "vega-consent-bubble") return true;
          if (sel.includes("generic-action-card") && opts.attrs?.["data-test-id"] === "generic-action-card") return true;
          return false;
        },
        closest: (sel: string) => {
          let cur: any = el;
          while (cur) {
            if (sel.includes("button") && cur.tagName === "BUTTON") return cur;
            if (sel.startsWith("a") && sel === "a" && cur.tagName === "A") return cur;
            cur = cur.parentElement;
          }
          return null;
        },
      };
      for (const c of children) c.parentElement = el;
      Object.defineProperty(el, "textContent", {
        get() {
          return (
            (opts.text ?? "") +
            children.map((c: any) => c.textContent ?? "").join(" ")
          ).trim();
        },
      });
      const walkAll = (rootNode: any): any[] => {
        const acc: any[] = [];
        for (const c of rootNode.children ?? []) {
          acc.push(c, ...walkAll(c));
        }
        return acc;
      };
      el.contains = (other: any) => other === el || walkAll(el).includes(other);
      el.querySelectorAll = (sel: string) => {
        const all = walkAll(el);
        if (sel.includes("vega-consent-bubble")) {
          return all.filter((x) => x.matches?.(sel));
        }
        if (sel === "button, [role='button']") {
          return all.filter((x) => x.tagName === "BUTTON" || x.getAttribute("role") === "button");
        }
        const tags = new Set(
          sel
            .split(",")
            .map((s) => s.trim().toUpperCase())
            .filter((s) => /^[A-Z0-9]+$/.test(s)),
        );
        return all.filter(
          (x) =>
            tags.has(x.tagName) ||
            (sel.includes("[role='button']") && x.getAttribute("role") === "button"),
        );
      };
      el.querySelector = (sel: string) => {
        if (sel.includes('data-ggpp-ci-card-title="1"')) {
          return walkAll(el).find((x) => x.getAttribute("data-ggpp-ci-card-title") === "1") ?? null;
        }
        if (sel.startsWith(":scope > img")) {
          return (el.children ?? []).find((x: any) => x.tagName === "IMG") ?? null;
        }
        return null;
      };
      return el;
    };

    // 1) zh-CN MCP permission confirmation card ("Mini Rdc" + "要允许 Gemini 使用“type”吗？" + "查看权限" + 3 buttons)
    const zhTitle = mkEl("div", { text: "Mini Rdc" });
    const zhChevron = mkEl("span", { text: "keyboard_arrow_down" });
    const zhQuestion = mkEl("div", {
      children: [mkEl("span", { text: "要允许 Gemini 使用“type”吗？" }), zhChevron],
    });
    const zhPermLink = mkEl("a", { text: "查看权限" });
    const zhSubtext = mkEl("div", {
      children: [mkEl("span", { text: "选择允许 Gemini 在此应用上执行操作，无需再询问。" }), zhPermLink],
    });
    const zhBtns = mkEl("div", {
      children: [
        mkEl("button", { text: "不允许" }),
        mkEl("button", { text: "允许一次" }),
        mkEl("button", { text: "始终允许" }),
      ],
    });
    const zhCard = mkEl("div", { children: [zhTitle, zhQuestion, zhSubtext, zhBtns] });
    const turnRoot = mkEl("div", { attrs: { "data-testid": "model-response" }, children: [zhCard] });

    const foundZh = collectConfirmationCards(turnRoot as unknown as ParentNode);
    expect(foundZh.length).toBe(1);
    expect(foundZh[0].card).toBe(zhCard);
    expect(foundZh[0].verifiedConsent).toBe(true);

    const targetZh = findConfirmationCardTitleTarget(zhCard, true, ["Mini Rdc", "Webcodex"]);
    expect(targetZh?.titleEl).toBe(zhTitle);
    expect(targetZh?.connectorName).toBe("Mini Rdc");
    expect(targetZh?.nativeLogoImg).toBeNull();
    expect(extractNativeCardTitleText(zhTitle)).toBe("Mini Rdc");

    // 2) Neon Island vega-consent-bubble (English & Traditional Chinese)
    const enH2 = mkEl("h2", { text: "Webcodex" });
    const enCard = mkEl("div", {
      attrs: { "data-testid": "vega-consent-bubble" },
      children: [
        enH2,
        mkEl("p", { text: 'Allow Gemini to use "read_files"?' }),
        mkEl("button", { text: "Allow once" }),
        mkEl("button", { text: "Always allow" }),
      ],
    });
    const targetEn = findConfirmationCardTitleTarget(enCard, true, []);
    expect(targetEn?.titleEl).toBe(enH2);
    expect(targetEn?.connectorName).toBe("Webcodex");

    // 3) Legacy Angular nested MCP consent card (`Tabbit MCP` in outer header, prompt + buttons in inner wrapper)
    const tabbitHeader = mkEl("div", { text: "Tabbit MCP" });
    const legacyPrompt = mkEl("div", { text: "要允许 Gemini 使用“fill”吗？" });
    const legacyDesc = mkEl("div", {
      children: [mkEl("span", { text: "选择允许 Gemini 在此应用上执行操作，无需再询问。" }), mkEl("a", { text: "查看权限" })],
    });
    const legacyBtns = mkEl("div", {
      children: [
        mkEl("button", { text: "不允许" }),
        mkEl("button", { text: "允许一次" }),
        mkEl("button", { text: "始终允许" }),
      ],
    });
    const innerBodyWrap = mkEl("div", { children: [legacyPrompt, legacyDesc, legacyBtns] });
    const outerLegacyCard = mkEl("div", { children: [tabbitHeader, innerBodyWrap] });
    for (const parent of [legacyDesc, legacyBtns, innerBodyWrap, outerLegacyCard]) {
      for (const ch of parent.children) ch.parentElement = parent;
    }
    const legacyModelTurn = mkEl("model-response", { children: [outerLegacyCard] });
    outerLegacyCard.parentElement = legacyModelTurn;

    const foundLegacy = collectConfirmationCards(legacyModelTurn as unknown as ParentNode);
    expect(foundLegacy.length).toBe(1);
    expect(foundLegacy[0].card).toBe(outerLegacyCard);
    const targetLegacy = findConfirmationCardTitleTarget(foundLegacy[0].card, true, []);
    expect(targetLegacy?.titleEl).toBe(tabbitHeader);
    expect(targetLegacy?.connectorName).toBe("Tabbit MCP");
    const resolvedTabbit = resolveConnectorIcon("Tabbit MCP", {});
    expect(resolvedTabbit.kind).toBe("svg");

    // 4) Gemini Share-Info / Sensitive-Action MCP consent card (`要允许 Gemini 共享信息来完成任务吗?` + `不允许`/`允许` + long >800-char payload)
    const shareTitle = mkEl("div", { text: "Webcodex" });
    const shareQuestion = mkEl("div", { text: "要允许 Gemini 共享信息来完成任务吗?" });
    const longCmd = "set -euo pipefail " + "git status --short && ".repeat(48);
    expect(longCmd.length).toBeGreaterThan(900);
    const shareToolRow = mkEl("li", {
      children: [mkEl("span", { attrs: { class: "google-symbols" }, text: "power" }), mkEl("span", { text: " 工具： Run shell" })],
    });
    const shareCmdRow = mkEl("li", { text: `Command: ${longCmd}` });
    const shareList = mkEl("ul", { children: [shareToolRow, shareCmdRow] });
    const shareDisclaimer = mkEl("div", {
      children: [mkEl("span", { text: "请审核你认为可能敏感的操作和信息。" }), mkEl("a", { text: "了解相关风险" })],
    });
    const shareBtns = mkEl("div", {
      children: [mkEl("button", { text: "不允许" }), mkEl("button", { text: "允许" })],
    });
    const shareCard = mkEl("div", {
      children: [shareTitle, shareQuestion, shareList, shareDisclaimer, shareBtns],
    });
    for (const parent of [shareToolRow, shareList, shareDisclaimer, shareBtns, shareCard]) {
      for (const ch of parent.children) ch.parentElement = parent;
    }
    const shareTurn = mkEl("model-response", { children: [shareCard] });
    shareCard.parentElement = shareTurn;

    const foundShare = collectConfirmationCards(shareTurn as unknown as ParentNode);
    expect(foundShare.length).toBe(1);
    expect(foundShare[0].card).toBe(shareCard);
    expect(foundShare[0].verifiedConsent).toBe(true);
    const targetShare = findConfirmationCardTitleTarget(foundShare[0].card, true, []);
    expect(targetShare?.titleEl).toBe(shareTitle);
    expect(targetShare?.connectorName).toBe("Webcodex");
    expect(src).toContain("CARD_TOOL_ICON_CLASS");
    expect(src).toContain("CARD_TOOL_ROW_TEXT_RE");
  });

  test("coalesceSplitConnectorRowsIn merges split 2+1 connector paragraphs and enforces default standalone icon row", async () => {
    const { clearCoalescedConnectorRowsIn, coalesceSplitConnectorRowsIn } = await import("./index");

    type FakeNode = {
      nodeType: number;
      tagName?: string;
      className?: string;
      textContent?: string;
      attrs?: Record<string, string>;
      classes?: Set<string>;
      children?: FakeNode[];
      childNodes?: FakeNode[];
      parentNode?: FakeNode | null;
      ownerDocument?: { createElement: (tag: string) => FakeNode };
      previousSibling?: FakeNode | null;
      nextSibling?: FakeNode | null;
      getAttribute?: (k: string) => string | null;
      setAttribute?: (k: string, v: string) => void;
      removeAttribute?: (k: string) => void;
      hasAttribute?: (k: string) => boolean;
      classList?: { contains: (c: string) => boolean };
      matches?: (sel: string) => boolean;
      querySelectorAll?: (sel: string) => FakeNode[];
      after?: (newNode: FakeNode) => void;
      insertBefore?: (newNode: FakeNode, refNode: FakeNode | null) => FakeNode;
      remove?: () => void;
    };

    const syncChildLinks = (parent: FakeNode) => {
      const list = parent.childNodes ?? [];
      for (let i = 0; i < list.length; i++) {
        list[i].parentNode = parent;
        list[i].previousSibling = i > 0 ? list[i - 1] : null;
        list[i].nextSibling = i + 1 < list.length ? list[i + 1] : null;
      }
      parent.children = list.filter((n) => n.nodeType === 1);
    };

    const fakeDoc = {
      createElement: (tag: string) => mkElem(tag),
    };

    const mkText = (text: string): FakeNode => ({ nodeType: 3, textContent: text });
    const mkElem = (
      tag: string,
      opts: { attrs?: Record<string, string>; classes?: string[]; childNodes?: FakeNode[] } = {},
    ): FakeNode => {
      const attrs: Record<string, string> = { ...(opts.attrs ?? {}) };
      const classes = new Set<string>(opts.classes ?? []);
      const childNodes = [...(opts.childNodes ?? [])];
      const walk = (n: FakeNode): FakeNode[] => {
        const out: FakeNode[] = [];
        for (const c of n.children ?? []) out.push(c, ...walk(c));
        return out;
      };
      const node: FakeNode = {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        attrs,
        classes,
        children: [],
        childNodes,
        parentNode: null,
        ownerDocument: fakeDoc,
        set className(v: string) {
          classes.clear();
          for (const part of String(v ?? "").split(/\s+/).filter(Boolean)) classes.add(part);
        },
        get className() {
          return Array.from(classes).join(" ");
        },
        get textContent() {
          return (node.childNodes ?? []).map((c) => c.textContent ?? "").join("");
        },
        getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
        setAttribute: (k, v) => {
          attrs[k] = v;
        },
        removeAttribute: (k) => {
          delete attrs[k];
        },
        hasAttribute: (k) => Object.prototype.hasOwnProperty.call(attrs, k),
        classList: { contains: (c) => classes.has(c) },
        matches: (sel) => {
          if (sel.includes("user-prompt-content") && attrs["data-testid"] === "user-prompt-content") return true;
          if (sel.includes("[data-at-mention-chip]") && Object.prototype.hasOwnProperty.call(attrs, "data-at-mention-chip")) {
            return true;
          }
          return false;
        },
        insertBefore: (newNode, refNode) => {
          if (newNode.parentNode) newNode.remove?.();
          const list = node.childNodes ?? [];
          const idx = refNode ? list.indexOf(refNode) : -1;
          if (idx >= 0) list.splice(idx, 0, newNode);
          else list.push(newNode);
          syncChildLinks(node);
          return newNode;
        },
        after: (newNode) => {
          const parent = node.parentNode;
          if (!parent) return;
          parent.insertBefore?.(newNode, node.nextSibling ?? null);
        },
        remove: () => {
          const parent = node.parentNode;
          if (!parent || !parent.childNodes) return;
          const idx = parent.childNodes.indexOf(node);
          if (idx >= 0) parent.childNodes.splice(idx, 1);
          node.parentNode = null;
          node.previousSibling = null;
          node.nextSibling = null;
          syncChildLinks(parent);
        },
        querySelectorAll: (sel) => {
          const all = walk(node);
          if (sel === "br") return all.filter((x) => x.tagName === "BR");
          if (sel.includes("user-prompt-content")) return all.filter((x) => x.matches?.(sel));
          if (sel === "[data-ggpp-ci-row]") return all.filter((x) => x.hasAttribute?.("data-ggpp-ci-row"));
          if (sel === "[data-ggpp-ci-br-collapse]") return all.filter((x) => x.hasAttribute?.("data-ggpp-ci-br-collapse"));
          if (sel === "[data-ggpp-ci-row-break]") return all.filter((x) => x.hasAttribute?.("data-ggpp-ci-row-break"));
          return [];
        },
      };
      syncChildLinks(node);
      return node;
    };

    const chip = (name: string) =>
      mkElem("span", {
        attrs: { "data-at-mention-chip": "true" },
        classes: ["ggpp-ci-chip-enhanced"],
        childNodes: [mkText(name)],
      });
    const badge = (name: string) =>
      mkElem("span", {
        classes: ["ggpp-ci-badge"],
        childNodes: [mkText(`@${name}`)],
      });

    // 1) Exact 2+1 layout: <p>[Webcodex] [Mini Rdc]</p><p>[Ego(lite) MCP] 改用ego 来做测试/验收!</p>
    // Default standaloneRow=true puts all 3 icons on Row 1 and inserts exactly 1 row-break after [Ego(lite) MCP]
    const egoChip1 = chip("Ego(lite) MCP");
    const pRow1 = mkElem("p", { childNodes: [chip("Webcodex"), mkText(" "), badge("Mini Rdc")] });
    const pRow2 = mkElem("p", { childNodes: [egoChip1, mkText(" 改用ego 来做测试/验收!")] });
    const promptContent1 = mkElem("div", {
      attrs: { "data-testid": "user-prompt-content" },
      childNodes: [pRow1, pRow2],
    });
    const bubble1 = mkElem("section", { childNodes: [promptContent1] });

    coalesceSplitConnectorRowsIn(bubble1 as unknown as ParentNode);
    expect(pRow1.getAttribute?.("data-ggpp-ci-row")).toBe("cont");
    expect(pRow2.getAttribute?.("data-ggpp-ci-row")).toBe("join");
    expect(pRow1.querySelectorAll?.("[data-ggpp-ci-row-break]").length).toBe(0);
    expect(pRow2.querySelectorAll?.("[data-ggpp-ci-row-break]").length).toBe(1);
    expect(egoChip1.nextSibling?.getAttribute?.("data-ggpp-ci-row-break")).toBe("1");

    // 1b) Single-<p> inline prompt: <p>[Webcodex] [Ego(lite) MCP] 观察结果: 有的和文字之间没有换行!</p>
    const inlineEgo = chip("Ego(lite) MCP");
    const inlineP = mkElem("p", {
      childNodes: [chip("Webcodex"), mkText(" "), inlineEgo, mkText(" 观察结果: 有的和文字之间没有换行!")],
    });
    const inlineContent = mkElem("div", {
      attrs: { "data-testid": "user-prompt-content" },
      childNodes: [inlineP],
    });
    coalesceSplitConnectorRowsIn(inlineContent as unknown as ParentNode);
    expect(inlineP.querySelectorAll?.("[data-ggpp-ci-row-break]").length).toBe(1);
    expect(inlineEgo.nextSibling?.getAttribute?.("data-ggpp-ci-row-break")).toBe("1");

    // Toggling standaloneRow=false removes the injected row-break while keeping multi-paragraph coalescing intact
    coalesceSplitConnectorRowsIn(inlineContent as unknown as ParentNode, undefined, false);
    expect(inlineP.querySelectorAll?.("[data-ggpp-ci-row-break]").length).toBe(0);

    // 2) Three connector-only <p> blocks followed by a plain prose <p> block -> no extra break (zero double blank line)
    const c1 = mkElem("p", { childNodes: [chip("Webcodex")] });
    const c2 = mkElem("p", { childNodes: [badge("Mini Rdc")] });
    const c3 = mkElem("p", { childNodes: [chip("Ego(lite) MCP")] });
    const proseP = mkElem("p", { childNodes: [mkText("仔细检查,是否存在类似的问题?")] });
    const promptContent2 = mkElem("div", {
      attrs: { "data-testid": "user-prompt-content" },
      childNodes: [c1, c2, c3, proseP],
    });
    coalesceSplitConnectorRowsIn(promptContent2 as unknown as ParentNode);
    expect(c1.getAttribute?.("data-ggpp-ci-row")).toBe("cont");
    expect(c2.getAttribute?.("data-ggpp-ci-row")).toBe("cont");
    expect(c3.getAttribute?.("data-ggpp-ci-row")).toBe("join");
    expect(proseP.getAttribute?.("data-ggpp-ci-row")).toBeNull();
    expect(promptContent2.querySelectorAll?.("[data-ggpp-ci-row-break]").length).toBe(0);

    // 3) <br> between connectors collapses while <br> before prose stays untouched (and adds no duplicate break)
    const brBetween = mkElem("br");
    const brBeforeProse = mkElem("br");
    const singleP = mkElem("p", {
      childNodes: [chip("Webcodex"), brBetween, chip("Ego(lite) MCP"), brBeforeProse, mkText("正常排版!")],
    });
    const promptContent3 = mkElem("div", {
      attrs: { "data-testid": "user-prompt-content" },
      childNodes: [singleP],
    });
    coalesceSplitConnectorRowsIn(promptContent3 as unknown as ParentNode);
    expect(brBetween.getAttribute?.("data-ggpp-ci-br-collapse")).toBe("1");
    expect(brBeforeProse.getAttribute?.("data-ggpp-ci-br-collapse")).toBeNull();
    expect(promptContent3.querySelectorAll?.("[data-ggpp-ci-row-break]").length).toBe(0);

    // 4) Cleanup strips all attributes and injected row-break spans reversibly
    clearCoalescedConnectorRowsIn(bubble1 as unknown as ParentNode);
    clearCoalescedConnectorRowsIn(promptContent3 as unknown as ParentNode);
    expect(pRow1.getAttribute?.("data-ggpp-ci-row")).toBeNull();
    expect(pRow2.getAttribute?.("data-ggpp-ci-row")).toBeNull();
    expect(pRow2.querySelectorAll?.("[data-ggpp-ci-row-break]").length).toBe(0);
    expect(brBetween.getAttribute?.("data-ggpp-ci-br-collapse")).toBeNull();

    // 5) Shared data-mention-tool-name values never overwrite distinct human-readable chip labels
    const ciSrc = readFileSync(resolve(import.meta.dir, "index.ts"), "utf8");
    expect(ciSrc).toContain("const hasDistinctRawName = Boolean(rawChipName && !MACHINE_TOOL_ID_RE.test(rawChipName));");
    expect(ciSrc).toContain("const hasDistinctClean = Boolean(clean && !MACHINE_TOOL_ID_RE.test(clean));");
    expect(ciSrc).toContain("standaloneRow:");
  });

  test("isRecommendedGoogleConnector matches built-in 1P Google & Gemini apps across EN/zh-CN/zh-TW without matching custom 3P MCP connectors", () => {
    expect(BUILTIN_GOOGLE_RECOMMENDED_NAMES.length).toBeGreaterThan(20);
    for (const builtin of [
      "Google Chat",
      "@Google Chat",
      "Google Slides",
      "Google 幻灯片",
      "Google 簡報",
      "Google Docs",
      "Google 文档",
      "Google 文件",
      "Google Sheets",
      "Google 試算表",
      "Google Drive",
      "Google 云端硬盘",
      "Google 雲端硬碟",
      "Gmail",
      "YouTube",
      "YouTube Music",
      "Gemini Notebook",
      "NotebookLM",
      "Verify AI",
      "SynthID",
    ]) {
      expect(isRecommendedGoogleConnector(builtin)).toBe(true);
    }

    for (const customMcp of [
      "Webcodex",
      "Mini Rdc",
      "Ego(lite) MCP",
      "Macbook RDC",
      "Google Cloud MCP",
      "Chat",
      "Chat MCP",
      "Docs",
      "Tasks",
      "GitHub",
      "Slack",
      "Linear",
      "Notion",
      "",
    ]) {
      expect(isRecommendedGoogleConnector(customMcp)).toBe(false);
    }
  });
});
