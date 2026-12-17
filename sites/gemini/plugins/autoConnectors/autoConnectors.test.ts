import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { I } from "../../../../src/lib/icons";
import autoConnectorsPlugin, {
  AUTO_CONNECTORS_CHATBAR_ORDER,
  bindLexicalConnectors,
  findMentionItemForConnector,
  formatMessageWithConnectors,
  hasConnectorMention,
  isAnyMentionPopupVisible,
  normalizeConnectorList,
  readEditorChipNames,
} from "./index";

const HERE = dirname(fileURLToPath(import.meta.url));

describe("autoConnectors helpers", () => {
  test("normalizeConnectorList strips leading @, trims whitespace, and deduplicates case-insensitively", () => {
    expect(normalizeConnectorList(["@Webcodex", "  Mini  Rdc ", "webcodex", "", "  "])).toEqual([
      "Webcodex",
      "Mini Rdc",
    ]);
    expect(normalizeConnectorList(null)).toEqual([]);
  });

  test("hasConnectorMention detects existing inline mentions and chip names case-insensitively", () => {
    expect(hasConnectorMention("@Webcodex please check", "Webcodex")).toBe(true);
    expect(hasConnectorMention("please check @webcodex!", "Webcodex")).toBe(true);
    expect(hasConnectorMention("please check Webcodex", "Webcodex")).toBe(false);
    expect(hasConnectorMention("please check", "Webcodex", ["webcodex"])).toBe(true);
    expect(hasConnectorMention("please check @Mini Rdc", "Mini Rdc")).toBe(true);
  });

  test("formatMessageWithConnectors prepends only missing connectors and keeps message intact", () => {
    expect(formatMessageWithConnectors("fix the bug", ["Webcodex", "Mini Rdc"])).toBe(
      "@Webcodex @Mini Rdc\nfix the bug",
    );
    expect(formatMessageWithConnectors("@Webcodex fix the bug", ["Webcodex", "Mini Rdc"])).toBe(
      "@Mini Rdc\n@Webcodex fix the bug",
    );
    expect(formatMessageWithConnectors("fix the bug", ["Webcodex"], ["Webcodex"])).toBe("fix the bug");
    expect(formatMessageWithConnectors("fix the bug", [])).toBe("fix the bug");
  });

  test("readEditorChipNames extracts normalized connector chip names from composer DOM", () => {
    const makeChip = (attrs: Record<string, string>, textContent: string) => ({
      getAttribute: (name: string) => attrs[name] ?? null,
      textContent,
    });
    const chips = [
      makeChip({ "data-at-mention-chip": "", "data-mention-name": "@Webcodex" }, "@Webcodex"),
      makeChip({ class: "mention-chip" }, "@Mini Rdc"),
    ];
    let seenSelector = "";
    const editor = {
      querySelectorAll(sel: string) {
        seenSelector = sel;
        return chips;
      },
    } as unknown as Element;

    expect(readEditorChipNames(editor)).toEqual(["Webcodex", "Mini Rdc"]);
    expect(seenSelector).toContain("[data-at-mention-chip]");
    expect(seenSelector).toContain(".mention-chip");
    expect(readEditorChipNames(null)).toEqual([]);
  });

  test("registers in chatBar strictly to the left of usageDisplay (order < 1) using the plug icon", () => {
    expect(AUTO_CONNECTORS_CHATBAR_ORDER).toBeLessThan(1);
    const defined = autoConnectorsPlugin({
      StartAt: { Init: "init", SiteReady: "siteReady" },
      definePlugin: (d: unknown) => d,
    });
    expect(defined.ggIcon).toEqual(I.plug);
    expect(I.plug.length).toBe(4);
    const src = readFileSync(resolve(HERE, "index.ts"), "utf8");
    expect(src).toContain('ctx.use<ChatBarApi>("chatBar")');
    expect(src).toContain("order: AUTO_CONNECTORS_CHATBAR_ORDER");
    expect(src).toContain("icon: I.plug");
    expect(src).not.toContain("I.puzzle");
  });

  test("autoConnectors source never passes boolean && directly into replaceChildren", () => {
    const src = readFileSync(resolve(HERE, "index.ts"), "utf8");
    const calls = src.match(/\.replaceChildren\([^;]*\)/gs) ?? [];
    for (const call of calls) {
      expect(call).not.toMatch(/\b&&\b/);
    }
  });

  test("chatBar tooltip stays concise without listing @connector names", () => {
    const src = readFileSync(resolve(HERE, "index.ts"), "utf8");
    expect(src).not.toContain("Auto connectors for this chat:");
    expect(src).not.toContain("当前对话自动连接器：");
    expect(src).toContain(`return isZhLocale() ? "自动连接器" : "Auto connectors";`);
  });

  test("autoConnectors plug button only shows background on hover", () => {
    const src = readFileSync(resolve(HERE, "index.ts"), "utf8");
    expect(src).toContain(`.ggpp-chatbar-btn[data-ggpp-button="autoConnectors"].ggpp-active:not(:hover)`);
    expect(src).toContain("background: transparent !important;");
  });

  test("betterQueue applies autoConnectors with empty existingChips when draining queued messages", () => {
    const bqSrc = readFileSync(resolve(HERE, "../betterQueue/index.ts"), "utf8");
    expect(bqSrc).toContain(`ctx.tryUse<AutoConnectorsApi>("autoConnectors")?.apply(withInstructions, convKey, [])`);
    expect(bqSrc).toContain('document.documentElement.dataset.ggppAcSending === "1"');
  });
});

test("autoConnectors listens on document capture (after betterQueue window capture) and waits for Quill/Angular sync", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  expect(src).toContain('document.addEventListener(\n      "keydown"');
  expect(src).toContain('document.addEventListener(\n      "click"');
  expect(src).toContain("await sleep(80);");
});

test("autoConnectors yields when betterQueue prevented default, still handles live steer sends, and supports right-click pause/resume", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  expect(src).toContain("if (e.defaultPrevented || paused || bypass || inFlight) return false;");
  expect(src).toContain("if (gemini.isGenerating() && !isActionableSendButton(gemini.sendButton())) return false;");
  expect(src).toContain('document.documentElement.dataset.ggppAcSending = "1"');
  expect(src).toContain('"contextmenu"');
  expect(src).toContain("if (paused) return rawText;");
});

describe("autoConnectors Island UI mention chip extraction", () => {
  test("prefers visible textContent and .query-mention-chip-title over opaque data-mention-tool-name", () => {
    const fakeEditor = {
      querySelectorAll: () => [
        {
          textContent: "Gemini Notebook",
          getAttribute: (name: string) => (name === "data-mention-tool-name" ? "notebooklm_mcp" : null),
          querySelector: () => null,
        },
        {
          textContent: "@Helium Mcp",
          getAttribute: (name: string) => (name === "data-mention-tool-name" ? "custom_mcp__197c42b6" : null),
          querySelector: () => null,
        },
        {
          textContent: "",
          getAttribute: (name: string) => (name === "data-mention-tool-name" ? "fallback_tool" : null),
          querySelector: () => null,
        },
      ],
    } as unknown as Element;

    expect(readEditorChipNames(fakeEditor)).toEqual(["Gemini Notebook", "Helium Mcp", "fallback_tool"]);
  });

  test("deduplicates doubled Neon Island UI [data-at-mention-chip=true] text and ignores sr-only spans", () => {
    const fakeEditor = {
      querySelectorAll: () => [
        {
          textContent: "@WebcodexWebcodex",
          getAttribute: (name: string) => (name === "data-at-mention-chip" ? "true" : null),
          querySelector: () => null,
        },
        {
          textContent: "Gemini NotebookGemini Notebook",
          getAttribute: (name: string) => (name === "data-at-mention-chip" ? "true" : null),
          querySelector: () => null,
          childNodes: [
            { nodeType: 1, className: "sr-only", childNodes: [{ nodeType: 3, textContent: "Gemini Notebook" }] },
            { nodeType: 1, className: "chip-label", childNodes: [{ nodeType: 3, textContent: "@Gemini Notebook" }] },
          ],
        },
      ],
    } as unknown as Element;

    expect(readEditorChipNames(fakeEditor)).toEqual(["Webcodex", "Gemini Notebook"]);
  });

  test("isAnyMentionPopupVisible ignores closed/closing Base UI #at-mentions-v2-panel so Enter interception never stalls", () => {
    const makePopup = (closedAttr: string | null) => ({
      tagName: "DIV",
      id: "at-mentions-v2-panel",
      className: "",
      textContent: "Connectors Webcodex",
      getAttribute: () => null,
      closest: (sel: string) => {
        if (closedAttr && sel.includes(closedAttr)) return {};
        if (sel.includes("#at-mentions-v2-panel")) return {};
        return null;
      },
      querySelector: () => null,
      querySelectorAll: () => [],
    });

    const closedRoot = { querySelectorAll: () => [makePopup("[data-closed]")] } as unknown as ParentNode;
    const endingRoot = { querySelectorAll: () => [makePopup("[data-ending-style]")] } as unknown as ParentNode;
    const openRoot = { querySelectorAll: () => [makePopup(null)] } as unknown as ParentNode;

    expect(isAnyMentionPopupVisible(closedRoot, () => true)).toBe(false);
    expect(isAnyMentionPopupVisible(endingRoot, () => true)).toBe(false);
    expect(isAnyMentionPopupVisible(openRoot, () => true)).toBe(true);
  });

  test("bindLexicalConnectors opens @ popup, clicks matching Neon mention item to bind chip, and appends user message", async () => {
    let editorText = "check git status";
    let popupOpen = false;
    const chips: Array<{ textContent: string; getAttribute: (n: string) => string | null; querySelector: () => null }> = [];
    const calls: Array<{ text: string; append?: boolean; opts?: { skipPaste?: boolean } }> = [];

    const webcodexBtn = {
      tagName: "BUTTON",
      id: "at-mentions-v2-item-0",
      className: "",
      classList: { contains: () => false },
      textContent: "Webcodex",
      disabled: false,
      getAttribute: (n: string) => (n === "aria-label" ? "Webcodex, Code tools" : null),
      closest: () => null,
      querySelector: () => null,
      click() {
        chips.push({
          textContent: "@WebcodexWebcodex",
          getAttribute: (n: string) => (n === "data-at-mention-chip" ? "true" : null),
          querySelector: () => null,
        });
        editorText = "@Webcodex ";
        popupOpen = false;
      },
    };

    const popup = {
      tagName: "DIV",
      id: "at-mentions-v2-panel",
      className: "",
      textContent: "Connectors Webcodex",
      getAttribute: () => null,
      closest: (sel: string) => (sel.includes("#at-mentions-v2-panel") ? {} : null),
      querySelector: () => null,
      querySelectorAll: () => [webcodexBtn],
    };

    const root = {
      querySelectorAll: () => (popupOpen ? [popup] : []),
    } as unknown as ParentNode;

    const editor = {
      querySelectorAll: () => chips,
      dispatchEvent: () => true,
    } as unknown as HTMLElement;

    const gemini = {
      editorText: () => editorText,
      setEditorText(text: string, append?: boolean, opts?: { skipPaste?: boolean }) {
        calls.push({ text, append, opts });
        if (!text && !append) {
          editorText = "";
          popupOpen = false;
          return true;
        }
        editorText = append ? `${editorText}${text}` : text;
        if (text.includes("@") && opts?.skipPaste) {
          popupOpen = true;
        }
        return true;
      },
    };

    const result = await bindLexicalConnectors({
      editor,
      raw: "check git status",
      missing: ["Webcodex"],
      existingChips: [],
      gemini,
      root,
      checkVisible: () => true,
      sleepFn: async () => {},
    });

    expect(result).toEqual({ usedChips: true, boundCount: 1 });
    expect(readEditorChipNames(editor)).toEqual(["Webcodex"]);
    expect(editorText).toContain("check git status");
    expect(calls[0]).toEqual({ text: "", append: undefined, opts: undefined });
    expect(calls[1]).toEqual({ text: "@", append: false, opts: { skipPaste: true } });
    expect(findMentionItemForConnector(root, "Webcodex", () => true)).toBeNull();
  });

  test("bindLexicalConnectors falls back cleanly to verified Lexical paste/skipPaste when no mention popup opens", async () => {
    let editorText = "hello world";
    let pasteAttempts = 0;
    const emptyRoot = { querySelectorAll: () => [] } as unknown as ParentNode;
    const editor = {
      querySelectorAll: () => [],
      dispatchEvent: () => true,
    } as unknown as HTMLElement;

    const gemini = {
      editorText: () => editorText,
      setEditorText(text: string, append?: boolean, opts?: { skipPaste?: boolean }) {
        if (!text && !append) {
          editorText = "";
          return true;
        }
        if (!opts?.skipPaste) {
          pasteAttempts++;
          // Simulate paste no-op so skipPaste retry is exercised
          return true;
        }
        editorText = append ? `${editorText}${text}` : text;
        return true;
      },
    };

    let fakeNow = 0;
    const result = await bindLexicalConnectors({
      editor,
      raw: "hello world",
      missing: ["CustomMcp"],
      existingChips: [],
      gemini,
      root: emptyRoot,
      checkVisible: () => true,
      sleepFn: async (ms) => {
        fakeNow += ms;
      },
      nowFn: () => fakeNow,
    });

    expect(result).toEqual({ usedChips: false, boundCount: 0 });
    expect(pasteAttempts).toBe(1);
    expect(editorText).toBe("@CustomMcp\nhello world");
  });
});
