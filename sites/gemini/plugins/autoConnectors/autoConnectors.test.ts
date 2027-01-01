import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { I } from "../../../../src/lib/icons";
import autoConnectorsPlugin, {
  AUTO_CONNECTORS_CHATBAR_ORDER,
  bindLexicalConnectors,
  filterVisibleConnectorCatalog,
  findMentionItemForConnector,
  formatMessageWithConnectors,
  hasConnectorMention,
  isAnyMentionPopupVisible,
  normalizeConnectorList,
  readEditorChipNames,
  reorderConnectorItems,
  resolveOrderedConnectorOptions,
  splitLeadingConnectorMentions,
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
    expect(hasConnectorMention("@Webcodex改用ego", "Webcodex")).toBe(true);
    expect(hasConnectorMention("foo@gmail.com @gmail.com", "Gmail")).toBe(false);
    expect(hasConnectorMention("@Ego(lite) MCP", "Ego")).toBe(false);
    expect(hasConnectorMention("please check Webcodex", "Webcodex")).toBe(false);
    expect(hasConnectorMention("please check", "Webcodex", ["webcodex"])).toBe(true);
    expect(hasConnectorMention("please check @Mini Rdc", "Mini Rdc")).toBe(true);
  });

  test("formatMessageWithConnectors prepends missing connectors and places leading @Connector icons on their own standalone top row", () => {
    expect(formatMessageWithConnectors("fix the bug", ["Webcodex", "Mini Rdc"])).toBe(
      "@Webcodex @Mini Rdc\nfix the bug",
    );
    expect(formatMessageWithConnectors("@Webcodex fix the bug", ["Webcodex", "Mini Rdc"])).toBe(
      "@Mini Rdc @Webcodex\nfix the bug",
    );
    expect(formatMessageWithConnectors("@Webcodex fix the bug", ["Webcodex"])).toBe(
      "@Webcodex\nfix the bug",
    );
    expect(
      formatMessageWithConnectors(
        "@Ego(lite) MCP 改用ego 来做测试/验收!",
        ["Webcodex", "Mini Rdc"],
        [],
        ["Ego(lite) MCP"],
      ),
    ).toBe("@Webcodex @Mini Rdc @Ego(lite) MCP\n改用ego 来做测试/验收!");
    expect(
      formatMessageWithConnectors(
        "@Ego(lite) MCP\n改用ego 来做测试/验收!",
        ["Webcodex", "Mini Rdc"],
        [],
        ["Ego(lite) MCP"],
      ),
    ).toBe("@Webcodex @Mini Rdc @Ego(lite) MCP\n改用ego 来做测试/验收!");
    expect(
      splitLeadingConnectorMentions("@Webcodex\n@Ego(lite) MCP 改用ego", ["Webcodex", "Ego(lite) MCP"]),
    ).toEqual({
      leadingMentions: ["Webcodex", "Ego(lite) MCP"],
      trailingSep: " ",
      body: "改用ego",
    });
    expect(formatMessageWithConnectors("@Webcodex", ["Webcodex"])).toBe("@Webcodex");
    expect(formatMessageWithConnectors("请用 @Webcodex 检查", ["Webcodex"])).toBe("请用 @Webcodex 检查");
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

  test("chatBar tooltip stays concise without listing @connector names and wraps paused hint onto two lines", () => {
    const src = readFileSync(resolve(HERE, "index.ts"), "utf8");
    expect(src).not.toContain("Auto connectors for this chat:");
    expect(src).not.toContain("当前对话自动连接器：");
    expect(src).toContain(`return isZhLocale() ? "自动连接器" : "Auto connectors";`);
    expect(src).toContain(`return isZhLocale() ? "自动连接器已暂停\\n右键恢复" : "AutoConnectors paused\\nRight-click to resume";`);
  });

  test("autoConnectors plug button only shows background on hover", () => {
    const src = readFileSync(resolve(HERE, "index.ts"), "utf8");
    expect(src).toContain(`.ggpp-chatbar-btn[data-ggpp-button="autoConnectors"].ggpp-active:not(:hover)`);
    expect(src).toContain("background: transparent !important;");
  });

  test("betterQueue applies autoConnectors with empty existingChips when draining queued messages", () => {
    const bqSrc = readFileSync(resolve(HERE, "../betterQueue/index.ts"), "utf8");
    expect(bqSrc).toContain(`ctx.tryUse<AutoConnectorsApi>("autoConnectors")?.apply(withInstructions, convKey, [])`);
    expect(bqSrc).toContain('document.documentElement.dataset.ggppAcSending = "1"');
  });
});

test("autoConnectors listens on document capture (after betterQueue window capture) and waits for Quill/Angular sync", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  expect(src).toContain('document.addEventListener(\n      "keydown"');
  expect(src).toContain('document.addEventListener(\n      "click"');
  expect(src).toContain("await sleep(110);");
});

test("autoConnectors yields when betterQueue prevented default, still handles live steer sends, and supports right-click pause/resume", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  expect(src).toContain("if (e.defaultPrevented || paused || bypass || inFlight) return false;");
  expect(src).toContain("const activelyGen = gemini.isCurrentTurnGenerating?.() ?? gemini.isGenerating();");
  expect(src).toContain("if (activelyGen && !isActionableSendButton(gemini.sendButton())) return false;");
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

  test("bindLexicalConnectors + setEditorElementText never duplicates message 3x on microtask-deferred Lexical editors (chip & fallback paths)", async () => {
    const { extractEditorText, setEditorElementText } = await import("../gemini/index");

    const makeAsyncLexicalEnv = (withPopupConnector: boolean) => {
      let currentText = "原始消息内容\n第二行";
      let chipLabel = "";
      let popupOpen = false;
      const listeners = new Map<string, Array<(e: any) => void>>();

      const para = {
        tagName: "P",
        nodeType: 1,
        get childNodes() {
          const nodes: any[] = [];
          if (chipLabel) {
            nodes.push({
              nodeType: 1,
              tagName: "SPAN",
              textContent: chipLabel,
              hasAttribute: (n: string) => n === "data-at-mention-chip",
              getAttribute: (n: string) => (n === "data-at-mention-chip" ? "true" : null),
              classList: { contains: () => false },
              childNodes: [{ nodeType: 3, textContent: chipLabel }],
            });
          }
          if (currentText) {
            nodes.push({ nodeType: 3, textContent: currentText });
          }
          return nodes;
        },
      };

      const doc: any = {
        defaultView: {
          InputEvent: class {
            type: string;
            inputType?: string;
            data?: string;
            defaultPrevented = false;
            constructor(type: string, init?: any) {
              this.type = type;
              this.inputType = init?.inputType;
              this.data = init?.data;
            }
            preventDefault() {
              this.defaultPrevented = true;
            }
          },
          Event: class {
            type: string;
            defaultPrevented = false;
            constructor(type: string) {
              this.type = type;
            }
            preventDefault() {
              this.defaultPrevented = true;
            }
          },
          ClipboardEvent: null,
          DataTransfer: null,
          getSelection: () => ({
            removeAllRanges() {},
            addRange() {},
          }),
        },
        createRange: () => ({
          selectNodeContents() {},
          collapse() {},
        }),
        dispatchEvent: () => true,
        execCommand: (cmd: string, _ui?: boolean, val?: string) => {
          if (cmd === "insertText") {
            queueMicrotask(() => {
              currentText += val ?? "";
            });
            return true;
          }
          return true;
        },
      };

      const editor: any = {
        tagName: "DIV",
        nodeType: 1,
        ownerDocument: doc,
        get textContent() {
          return `${chipLabel}${currentText}`;
        },
        get childNodes() {
          return [para];
        },
        getAttribute: (n: string) => (n === "data-lexical-editor" ? "true" : null),
        hasAttribute: (n: string) => n === "data-lexical-editor",
        focus() {},
        querySelector: (sel: string) => (sel === "p" ? para : null),
        querySelectorAll: (sel: string) => {
          if (sel === "p") return [para];
          if (sel.includes("[data-at-mention-chip]") && chipLabel) {
            return [
              {
                textContent: chipLabel,
                getAttribute: (n: string) => (n === "data-at-mention-chip" ? "true" : null),
                querySelector: () => null,
              },
            ];
          }
          return [];
        },
        addEventListener(type: string, fn: (e: any) => void) {
          const arr = listeners.get(type) ?? [];
          arr.push(fn);
          listeners.set(type, arr);
        },
        dispatchEvent(evt: any) {
          for (const fn of listeners.get(evt.type) ?? []) fn(evt);
          return !evt.defaultPrevented;
        },
      };

      // Mirrors live Neon Island UI Lexical: beforeinput & input queue microtask updates!
      editor.addEventListener("beforeinput", (evt: any) => {
        if (evt.inputType === "deleteContentBackward") {
          evt.preventDefault();
          queueMicrotask(() => {
            currentText = "";
            chipLabel = "";
            popupOpen = false;
          });
        } else if (evt.inputType === "insertText" && typeof evt.data === "string") {
          evt.preventDefault();
          const data = evt.data;
          queueMicrotask(() => {
            currentText += data;
            // Popup only opens on a single "@", NOT "@@@"!
            popupOpen = currentText === "@";
          });
        }
      });
      editor.addEventListener("input", (evt: any) => {
        if (evt.inputType === "insertText" && typeof evt.data === "string") {
          const data = evt.data;
          queueMicrotask(() => {
            currentText += data;
          });
        }
      });

      const connectorBtn = {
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
          chipLabel = "@Webcodex";
          currentText = " ";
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
        querySelectorAll: () => (withPopupConnector ? [connectorBtn] : []),
      };

      const root = {
        querySelectorAll: () => (popupOpen ? [popup] : []),
      } as unknown as ParentNode;

      const gemini = {
        editorText: () => extractEditorText(editor as unknown as Element),
        setEditorText: (t: string, append?: boolean, opts?: { skipPaste?: boolean }) =>
          setEditorElementText(editor as unknown as HTMLElement, t, append, opts),
      };

      return { editor, root, gemini };
    };

    // Case 1: Connector present in #at-mentions-v2-panel -> binds real chip + 1x message (not 3x!)
    let clock1 = 0;
    const env1 = makeAsyncLexicalEnv(true);
    const res1 = await bindLexicalConnectors({
      editor: env1.editor,
      raw: "原始消息内容\n第二行",
      missing: ["Webcodex"],
      existingChips: [],
      gemini: env1.gemini,
      root: env1.root,
      checkVisible: () => true,
      sleepFn: async (ms) => {
        clock1 += ms;
        await Promise.resolve();
      },
      nowFn: () => clock1,
    });
    await Promise.resolve();
    expect(res1).toEqual({ usedChips: true, boundCount: 1 });
    const final1 = env1.gemini.editorText();
    expect(final1.match(/原始消息内容/g)?.length).toBe(1);
    expect(final1).toContain("@Webcodex");
    expect(final1).toContain("原始消息内容\n第二行");

    // Case 2: Unlisted connector fallback -> writes "@CustomOffline\n原始消息内容\n第二行" strictly ONCE (not 3x!)
    let clock2 = 0;
    const env2 = makeAsyncLexicalEnv(false);
    const res2 = await bindLexicalConnectors({
      editor: env2.editor,
      raw: "原始消息内容\n第二行",
      missing: ["CustomOffline"],
      existingChips: [],
      gemini: env2.gemini,
      root: env2.root,
      checkVisible: () => true,
      sleepFn: async (ms) => {
        clock2 += ms;
        await Promise.resolve();
      },
      nowFn: () => clock2,
    });
    await Promise.resolve();
    expect(res2).toEqual({ usedChips: false, boundCount: 0 });
    const final2 = env2.gemini.editorText();
    expect(final2).toBe("@CustomOffline\n原始消息内容\n第二行");
    expect(final2.match(/原始消息内容/g)?.length).toBe(1);
  });

  test("extractEditorText prefixes @ on Island [data-at-mention-chip] chips without leading @ and bindLexicalConnectors avoids redundant double rewrite", async () => {
    const { extractEditorText } = await import("../gemini/index");

    const islandChipNoAt = {
      nodeType: 1,
      tagName: "SPAN",
      textContent: "Gemini Notebook",
      hasAttribute: (n: string) => n === "data-at-mention-chip",
      getAttribute: (n: string) => (n === "data-at-mention-chip" ? "true" : null),
      classList: { contains: () => false },
      querySelector: () => null,
      childNodes: [{ nodeType: 3, textContent: "Gemini Notebook" }],
    };
    const para1 = {
      nodeType: 1,
      tagName: "P",
      childNodes: [islandChipNoAt],
    };
    const para2 = {
      nodeType: 1,
      tagName: "P",
      childNodes: [{ nodeType: 3, textContent: "Follow up question" }],
    };
    const mockEditor = {
      nodeType: 1,
      tagName: "DIV",
      childNodes: [para1, para2],
      querySelectorAll: (sel: string) =>
        sel.includes("[data-at-mention-chip]") ? [islandChipNoAt] : [],
      dispatchEvent: () => true,
    };

    expect(extractEditorText(mockEditor as unknown as Element)).toBe("@Gemini Notebook\nFollow up question");

    // Simulate fallback paste automatically turning "@Gemini Notebook" into an Island chip without "@" in textContent:
    // bindLexicalConnectors must accept it on the first paste without calling skipPaste a second time.
    let skipPasteCalls = 0;
    let pasted = false;
    const emptyRoot = { querySelectorAll: () => [] } as unknown as ParentNode;
    const gemini = {
      editorText: () => (pasted ? "Gemini Notebook\n\nFollow up question" : ""),
      setEditorText(text: string, _append?: boolean, opts?: { skipPaste?: boolean }) {
        if (!text) {
          pasted = false;
          return true;
        }
        if (opts?.skipPaste) {
          if (text !== "@" && text !== "Gemini Notebook") skipPasteCalls++;
          return true;
        }
        pasted = true;
        return true;
      },
    };
    const editorWithPasteChip = {
      querySelectorAll: () => (pasted ? [islandChipNoAt] : []),
      dispatchEvent: () => true,
    } as unknown as HTMLElement;

    let clock = 0;
    await bindLexicalConnectors({
      editor: editorWithPasteChip,
      raw: "Follow up question",
      missing: ["Gemini Notebook"],
      existingChips: [],
      gemini,
      root: emptyRoot,
      checkVisible: () => true,
      sleepFn: async (ms) => {
        clock += ms;
      },
      nowFn: () => clock,
    });

    expect(skipPasteCalls).toBe(0);
  });

  test("autoConnectors & gemini adapter blur composer focus after send and dismiss residual native quote banners", () => {
    const acSrc = readFileSync(resolve(HERE, "index.ts"), "utf8");
    const ciSrc = readFileSync(resolve(HERE, "../customInstructions/index.ts"), "utf8");
    const gemSrc = readFileSync(resolve(HERE, "../gemini/index.ts"), "utf8");

    expect(acSrc).toContain("findComposerNativeQuoteEl(compBefore)");
    expect(acSrc).toContain("clearComposerNativeQuote(compNow)");
    expect(acSrc).toContain("gemini.blurComposer?.()");
    expect(acSrc).toContain('document.documentElement.dataset.ggppRewriting = "1"');
    expect(ciSrc).toContain("clearComposerNativeQuote(compNow)");
    expect(ciSrc).toContain("gemini.blurComposer?.()");
    expect(gemSrc).toContain("function blurComposer()");
  });

  test("sanitizeSilentComposerMask strips duplicate ids/tooltips while preserving CSS layout attributes and stamping [data-ggpp-silent-mask]", async () => {
    const { sanitizeSilentComposerMask } = await import("../gemini/index");

    const makeEl = (tag: string, initialAttrs: Record<string, string>, children: any[] = []) => {
      const attrs = new Map<string, string>(Object.entries(initialAttrs));
      const el: any = {
        tagName: tag.toUpperCase(),
        tabIndex: 0,
        children,
        getAttribute: (k: string) => attrs.get(k) ?? null,
        hasAttribute: (k: string) => attrs.has(k),
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        removeAttribute: (k: string) => attrs.delete(k),
        querySelectorAll: () => {
          const acc: any[] = [];
          const walk = (list: any[]) => {
            for (const c of list) {
              acc.push(c);
              if (c.children?.length) walk(c.children);
            }
          };
          walk(children);
          return acc;
        },
      };
      return el;
    };

    const editorChild = makeEl("div", {
      id: "prompt-input-1",
      autofocus: "",
      contenteditable: "true",
      "data-test-id": "prompt-input",
      "data-lexical-editor": "true",
      role: "textbox",
      class: "x9f619",
    });
    const submitBtn = makeEl("button", {
      id: "send-1",
      type: "submit",
      "data-test-id": "send-button",
      "data-ggpp-tooltip": "Send",
    });
    const shellClone = makeEl("div", { id: "composer-shell", "data-testid": "composer-pill", class: "pill-cls" }, [
      editorChild,
      submitBtn,
    ]);

    sanitizeSilentComposerMask(shellClone);

    expect(shellClone.getAttribute("data-ggpp-silent-mask")).toBe("1");
    expect(shellClone.getAttribute("data-ggpp-own")).toBe("");
    expect(shellClone.getAttribute("aria-hidden")).toBe("true");
    expect(shellClone.inert).toBe(true);
    expect(shellClone.hasAttribute("id")).toBe(false);
    // Preserves CSS-targeted attributes so [data-test-id='prompt-input'] / [data-testid] layout rules never shift inside mask
    expect(shellClone.getAttribute("data-testid")).toBe("composer-pill");
    expect(editorChild.hasAttribute("id")).toBe(false);
    expect(editorChild.hasAttribute("autofocus")).toBe(false);
    expect(editorChild.getAttribute("data-test-id")).toBe("prompt-input");
    expect(editorChild.getAttribute("contenteditable")).toBe("true");
    expect(submitBtn.hasAttribute("id")).toBe(false);
    expect(submitBtn.hasAttribute("data-ggpp-tooltip")).toBe(false);
    expect(submitBtn.getAttribute("data-test-id")).toBe("send-button");
    expect(submitBtn.tabIndex).toBe(-1);
  });

  test("findMentionItemForConnector matches top-pinned BetterMentions connectors via native row or proxy fallback", () => {
    const proxyRow = {
      tagName: "DIV",
      className: "ggpp-bm-proxy-row",
      classList: { contains: (c: string) => c === "ggpp-bm-proxy-row" },
      disabled: false,
      getAttribute: () => null,
      closest: () => null,
      querySelector: (sel: string) =>
        sel === ".ggpp-bm-proxy-label" ? { textContent: "Webcodex" } : null,
    };
    const popup = {
      tagName: "DIV",
      id: "at-mentions-v2-panel",
      className: "",
      textContent: "Pinned Webcodex",
      getAttribute: () => null,
      closest: (sel: string) => (sel.includes("#at-mentions-v2-panel") ? {} : null),
      querySelector: () => null,
      querySelectorAll: () => [proxyRow],
    };
    const root = { querySelectorAll: () => [popup] } as unknown as ParentNode;
    expect(findMentionItemForConnector(root, "webcodex", () => true)).toBe(proxyRow as unknown as HTMLElement);
  });

  test("all 5 programmatic composer flows wrap mutations in gemini.beginSilentComposer to eliminate UI jitter", () => {
    const acSrc = readFileSync(resolve(HERE, "index.ts"), "utf8");
    const ciSrc = readFileSync(resolve(HERE, "../customInstructions/index.ts"), "utf8");
    const bqSrc = readFileSync(resolve(HERE, "../betterQueue/index.ts"), "utf8");
    const emSrc = readFileSync(resolve(HERE, "../editMentions/index.ts"), "utf8");
    const accSrc = readFileSync(resolve(HERE, "../autoConnectConnector/index.ts"), "utf8");
    const gemSrc = readFileSync(resolve(HERE, "../gemini/index.ts"), "utf8");

    expect(gemSrc).toContain("function beginSilentComposer(");
    expect(gemSrc).toContain("function isComposerExpandedEmpty()");
    expect(gemSrc).toContain('ggppPostSendBlur = "1"');
    expect(gemSrc).toContain('document.documentElement?.style?.setProperty("--ggpp-silent-h"');
    expect(acSrc).toContain('gemini.beginSilentComposer?.("send")');
    expect(ciSrc).toContain('gemini.beginSilentComposer?.("send")');
    expect(bqSrc).toContain('gemini.beginSilentComposer?.("send")');
    expect(emSrc).toContain('gemini.beginSilentComposer?.("probe")');
    expect(accSrc).toContain('gemini?.beginSilentComposer?.("probe")');
  });

  test("autoConnectors togglePaused omits redundant state toast while preserving rollback failure toast, and Legacy v2 mention selectors match", async () => {
    const acSrc = readFileSync(resolve(HERE, "index.ts"), "utf8");
    const { MENTION_POPUP_SEL, MENTION_ITEM_SEL } = await import("../betterMentions/dom");

    expect(acSrc).not.toContain("AutoConnectors paused\\\",");
    expect(acSrc).not.toContain("AutoConnectors resumed");
    expect(acSrc).not.toContain("自动连接器已恢复");
    // Rollback error toast on !sent remains intact
    expect(acSrc).toContain("自动附带连接器发送失败");
    // Tooltip paused copy remains intact
    expect(acSrc).toContain("自动连接器已暂停\\n右键恢复");

    expect(MENTION_POPUP_SEL).toContain(".at-mentions-v2-panel");
    expect(MENTION_ITEM_SEL).toContain(".at-mentions-v2-item");
  });

  test("reorderConnectorItems & resolveOrderedConnectorOptions support drag-and-drop sorting and chatBar hover icon preview", () => {
    const items = ["Webcodex", "Ego(lite) MCP", "Tabbit MCP", "Mini Rdc", "Macbook RDC"];
    // Drag Ego(lite) MCP before Webcodex
    expect(reorderConnectorItems(items, "Ego(lite) MCP", "Webcodex", false)).toEqual([
      "Ego(lite) MCP",
      "Webcodex",
      "Tabbit MCP",
      "Mini Rdc",
      "Macbook RDC",
    ]);
    // Drag Webcodex after Mini Rdc
    expect(reorderConnectorItems(items, "Webcodex", "Mini Rdc", true)).toEqual([
      "Ego(lite) MCP",
      "Tabbit MCP",
      "Mini Rdc",
      "Webcodex",
      "Macbook RDC",
    ]);
    // Unselected row dragged above selected rows stays at row 0 while checked slots reflect per-chat send order
    const catalog = ["Mini Rdc", "Webcodex", "Tabbit MCP", "Ego(lite) MCP"];
    expect(resolveOrderedConnectorOptions(["Ego(lite) MCP", "Webcodex"], catalog)).toEqual([
      "Mini Rdc",
      "Ego(lite) MCP",
      "Tabbit MCP",
      "Webcodex",
    ]);

    const acSrc = readFileSync(resolve(HERE, "index.ts"), "utf8");
    expect(acSrc).toContain("ggpp-ac-drag-handle");
    expect(acSrc).toContain("ggpp-ac-hover-preview");
    expect(acSrc).toContain("usesOwnTooltip: () => selectedFor(keyFor()).length > 0");
    expect(acSrc).toContain(':root[data-ggpp-theme="dark"] .ggpp-ac-option-icon img.ggpp-ci-icon-adaptive');
  });

  test("bindLexicalConnectors rebinds leading existingChips onto row 1 before body instead of splitting into 2+1 connector rows", async () => {
    let editorText = "@Ego(lite) MCP 改用ego 来做测试/验收!";
    let popupOpen = false;
    let chips: Array<{ textContent: string; getAttribute: (n: string) => string | null; querySelector: () => null }> = [
      {
        textContent: "Ego(lite) MCP",
        getAttribute: (n: string) => (n === "data-at-mention-chip" ? "true" : null),
        querySelector: () => null,
      },
    ];

    const makeMenuBtn = (label: string) => ({
      tagName: "BUTTON",
      className: "",
      classList: { contains: () => false },
      textContent: label,
      disabled: false,
      getAttribute: (n: string) => (n === "aria-label" ? label : null),
      closest: () => null,
      querySelector: () => null,
      click() {
        chips.push({
          textContent: label,
          getAttribute: (n: string) => (n === "data-at-mention-chip" ? "true" : null),
          querySelector: () => null,
        });
        editorText = `${chips.map((c) => `@${c.textContent}`).join(" ")} `;
        popupOpen = false;
      },
    });

    const popup = {
      tagName: "DIV",
      id: "at-mentions-v2-panel",
      className: "",
      textContent: "Connectors Webcodex Mini Rdc Ego(lite) MCP",
      getAttribute: () => null,
      closest: (sel: string) => (sel.includes("#at-mentions-v2-panel") ? {} : null),
      querySelector: () => null,
      querySelectorAll: () => [makeMenuBtn("Webcodex"), makeMenuBtn("Mini Rdc"), makeMenuBtn("Ego(lite) MCP")],
    };

    const root = {
      querySelectorAll: () => (popupOpen ? [popup] : []),
    } as unknown as ParentNode;

    const editor = {
      get textContent() {
        return editorText;
      },
      querySelector: () => (chips.length > 0 ? chips[0] : null),
      querySelectorAll: () => chips,
      dispatchEvent: () => true,
    } as unknown as HTMLElement;

    const gemini = {
      editorText: () => editorText,
      setEditorText(text: string, append?: boolean, opts?: { skipPaste?: boolean }) {
        if (!text && !append) {
          editorText = "";
          chips = [];
          popupOpen = false;
          return true;
        }
        editorText = append ? `${editorText}${text}` : text;
        if (text.includes("@") && opts?.skipPaste) popupOpen = true;
        return true;
      },
    };

    const res = await bindLexicalConnectors({
      editor,
      raw: "@Ego(lite) MCP 改用ego 来做测试/验收!",
      missing: ["Webcodex", "Mini Rdc"],
      existingChips: ["Ego(lite) MCP"],
      knownConnectors: ["Webcodex", "Mini Rdc", "Ego(lite) MCP"],
      gemini,
      root,
      checkVisible: () => true,
      sleepFn: async () => {},
    });

    expect(res).toEqual({ usedChips: true, boundCount: 3 });
    expect(readEditorChipNames(editor)).toEqual(["Webcodex", "Mini Rdc", "Ego(lite) MCP"]);
    expect(editorText).toBe("@Webcodex @Mini Rdc @Ego(lite) MCP \n改用ego 来做测试/验收!");
    expect(editorText).not.toContain("\n@Ego(lite) MCP");
  });

  test("filterVisibleConnectorCatalog hides top Google recommended apps by default while preserving selected, manually added, and custom MCP connectors", () => {
    const catalog = ["Google Chat", "Google Slides", "Gemini Notebook", "Verify AI", "Webcodex", "Mini Rdc", "Ego(lite) MCP"];

    // Default hideRecommended=true hides top Google/Gemini built-ins while keeping custom MCPs
    const filteredDefault = filterVisibleConnectorCatalog({
      catalog,
      selected: ["Webcodex", "Ego(lite) MCP"],
      hideRecommended: true,
    });
    expect(filteredDefault.visibleCatalog).toEqual(["Webcodex", "Mini Rdc", "Ego(lite) MCP"]);
    expect(filteredDefault.hiddenRecommended).toEqual(["Google Chat", "Google Slides", "Gemini Notebook", "Verify AI"]);
    expect(filteredDefault.hiddenManual).toEqual([]);

    // Toggling hideRecommended=false shows built-ins again while keeping manually dismissed (×) items hidden
    const filteredShown = filterVisibleConnectorCatalog({
      catalog,
      selected: ["Webcodex"],
      hiddenCatalog: ["Google Slides", "Mini Rdc"],
      hideRecommended: false,
    });
    expect(filteredShown.visibleCatalog).toEqual(["Google Chat", "Gemini Notebook", "Verify AI", "Webcodex", "Ego(lite) MCP"]);
    expect(filteredShown.hiddenRecommended).toEqual([]);
    expect(filteredShown.hiddenManual).toEqual(["Google Slides", "Mini Rdc"]);

    // Explicitly selected or manually added Google connector stays visible even when hideRecommended=true
    const filteredExplicit = filterVisibleConnectorCatalog({
      catalog,
      selected: ["Google Chat"],
      manualCatalog: ["Google Slides"],
      betterMentionsHidden: ["Verify AI"],
      hideRecommended: true,
    });
    expect(filteredExplicit.visibleCatalog).toEqual([
      "Google Chat",
      "Google Slides",
      "Webcodex",
      "Mini Rdc",
      "Ego(lite) MCP",
    ]);
    expect(filteredExplicit.hiddenRecommended).toEqual(["Gemini Notebook"]);
  });

  test("AutoConnectors picker list prevents flex-shrink row collapse, enables touch pan-y scrolling, and avoids pruning truncated @ popups", () => {
    const acSrc = readFileSync(resolve(HERE, "index.ts"), "utf8");
    const uiCss = readFileSync(resolve(HERE, "../ui/ui.css"), "utf8");

    // Shared .ggpp-menu-item must never shrink below 40px inside flex-column scroll containers
    expect(uiCss).toMatch(/\.ggpp-menu-item\s*\{[^}]*flex-shrink:\s*0;/);
    expect(uiCss).toMatch(/\.ggpp-menu-item\s*\{[^}]*min-height:\s*40px;/);
    expect(uiCss).toMatch(/\.ggpp-modal-body\s*\{[^}]*min-height:\s*0;/);
    expect(uiCss).toMatch(/\.ggpp-modal-body\s*\{[^}]*overscroll-behavior:\s*contain;/);

    // .ggpp-ac-list and .ggpp-ac-option-row preserve 40px rows and vertical pan scrolling
    expect(acSrc).toContain("ggpp-ac-list");
    expect(acSrc).toMatch(/\.ggpp-ac-list\s*\{[^}]*overflow-y:\s*auto;/);
    expect(acSrc).toMatch(/\.ggpp-ac-list\s*\{[^}]*overscroll-behavior:\s*contain;/);
    expect(acSrc).toMatch(/\.ggpp-ac-option-row\s*\{[^}]*flex:\s*0\s+0\s+auto;/);
    expect(acSrc).toMatch(/\.ggpp-ac-option-row\s*\{[^}]*touch-action:\s*pan-y;/);
    expect(acSrc).toMatch(/\.ggpp-ac-drag-handle\s*\{[^}]*touch-action:\s*none;/);

    // Truncated #at-mentions-v2-panel popups merge rather than wiping previously discovered / Relay-discovered connectors
    expect(acSrc).toContain("extractEnabledConnectorsFromRelayStore");
    expect(acSrc).toContain("popupSnap.isTruncatedPopup");
  });

  test("v0.2.282: dual Legacy Angular UI (.ql-editor / input-container / at-mentions-menu-redesign-panel) & Neon Island parity across AutoConnectors, AutoConnectConnector, CustomInstructions, BetterQueue, and Gemini Core", () => {
    const gemSrc = readFileSync(resolve(HERE, "../gemini/index.ts"), "utf8");
    const accSrc = readFileSync(resolve(HERE, "../autoConnectConnector/index.ts"), "utf8");
    const acSrc = readFileSync(resolve(HERE, "index.ts"), "utf8");
    const ciSrc = readFileSync(resolve(HERE, "../customInstructions/index.ts"), "utf8");
    const bqSrc = readFileSync(resolve(HERE, "../betterQueue/index.ts"), "utf8");

    // 1. Gemini Core SEL.sendButton / stop / mic cover Legacy input-container & input-area-v2 alongside Island dock
    expect(gemSrc).toContain(":is(input-container, input-area-v2) button.send-button:not([class*='ggpp-'])");
    expect(gemSrc).toContain(":is(input-container, input-area-v2) button[aria-label*='Send' i]");
    expect(gemSrc).toContain("selectRange(append, false, false, !append);");

    // 2. AutoConnectConnector silent-opacity whitelist covers Legacy .at-mentions-menu-redesign-panel & .mat-mdc-menu-panel
    expect(accSrc).toContain(".at-mentions-menu-redesign-panel");
    expect(accSrc).toContain(".at-mentions-v2-panel");
    expect(accSrc).toContain(".cdk-overlay-pane .mat-mdc-menu-panel");

    // 3. AutoConnectors & CustomInstructions & BetterQueue support Legacy Quill mention binding and Enter fallback
    expect(acSrc).toContain("boundViaLegacyText");
    expect(acSrc).toContain("const clickAcceptEnd = Date.now() + (hadAttachmentsBefore ? 8000 : 1100);");
    expect(ciSrc).toContain("const clickAcceptEnd = Date.now() + (hadAttachmentsBefore ? 8000 : 1100);");
    expect(bqSrc).toContain("[data-lexical-editor='true'], [enterkeyhint='send'], .ql-editor");
  });

  test("v0.2.318: findMentionItemForConnector skips hidden BetterMentions native rows in favor of visible proxy rows, and CustomInstructions + BetterQueue compose AutoConnectors chips", async () => {
    const hiddenNativeRow = {
      tagName: "BUTTON",
      className: "ggpp-bm-hidden",
      hidden: true,
      dataset: { ggppBmHidden: "1" },
      classList: { contains: (c: string) => c === "ggpp-bm-hidden" },
      disabled: false,
      textContent: "Webcodex",
      getAttribute: (k: string) => (k === "hidden" ? "" : null),
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    const visibleProxyRow = {
      tagName: "DIV",
      className: "ggpp-bm-proxy-row",
      hidden: false,
      dataset: {},
      classList: { contains: (c: string) => c === "ggpp-bm-proxy-row" },
      disabled: false,
      getAttribute: () => null,
      closest: () => null,
      querySelector: (sel: string) => (sel === ".ggpp-bm-proxy-label" ? { textContent: "Webcodex" } : null),
    };
    const popup = {
      tagName: "DIV",
      id: "at-mentions-v2-panel",
      className: "",
      textContent: "Pinned Webcodex",
      getAttribute: () => null,
      closest: (sel: string) => (sel.includes("#at-mentions-v2-panel") ? {} : null),
      querySelector: () => null,
      querySelectorAll: () => [hiddenNativeRow, visibleProxyRow],
    };
    const root = { querySelectorAll: () => [popup] } as unknown as ParentNode;
    expect(findMentionItemForConnector(root, "Webcodex", () => true)).toBe(visibleProxyRow as unknown as HTMLElement);

    // Neon Island Lexical (`data-lexical-editor="true"`) must NOT accept un-chipped typed filter text as boundViaLegacyText
    let lexicalText = "run check";
    let popupVisible = false;
    const deadBtn = {
      tagName: "BUTTON",
      className: "",
      hidden: false,
      dataset: {},
      classList: { contains: () => false },
      disabled: false,
      textContent: "Webcodex",
      getAttribute: () => null,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      click: () => {
        // Closes popup WITHOUT inserting a chip!
        popupVisible = false;
      },
    };
    const lazyPopup = {
      tagName: "DIV",
      id: "at-mentions-v2-panel",
      className: "",
      textContent: "Connectors Webcodex",
      getAttribute: () => null,
      closest: (sel: string) => (sel.includes("#at-mentions-v2-panel") ? {} : null),
      querySelector: () => null,
      querySelectorAll: () => (lexicalText.includes("Webcodex") ? [deadBtn] : []),
    };
    const lexicalEditor = {
      hasAttribute: (k: string) => k === "data-lexical-editor",
      querySelectorAll: () => [],
      dispatchEvent: () => true,
      focus: () => {},
    } as unknown as HTMLElement;
    const res = await bindLexicalConnectors({
      editor: lexicalEditor,
      raw: "run check",
      missing: ["Webcodex"],
      existingChips: [],
      gemini: {
        editorText: () => lexicalText,
        setEditorText: (t: string, append?: boolean) => {
          if (!t && !append) {
            lexicalText = "";
            return true;
          }
          if (t.includes("@") && t.trim() === "@") popupVisible = true;
          lexicalText = append ? `${lexicalText}${t}` : t;
          return true;
        },
      },
      root: { querySelectorAll: () => (popupVisible ? [lazyPopup] : []) } as unknown as ParentNode,
      checkVisible: () => true,
      sleepFn: async () => {},
    });
    expect(res.usedChips).toBe(false);
    expect(lexicalText).toBe("@Webcodex\nrun check");

    const ciSrc = readFileSync(resolve(HERE, "../customInstructions/index.ts"), "utf8");
    const bqSrc = readFileSync(resolve(HERE, "../betterQueue/index.ts"), "utf8");
    expect(ciSrc).toContain("missing: acMissing,");
    expect(bqSrc).toContain("missing: acMissingForQueue,");
    expect(bqSrc).toContain('document.documentElement.dataset.ggppAcSending = "1"');
  });

  test("bindLexicalConnectors binds multi-word parenthesized MCP connectors like 'Ego (Lite) Mcp' via first-token search without closing #at-mentions-v2-panel", async () => {
    let lexicalText = "请检查这个问题";
    let popupVisible = false;
    let typedFilterBuffer = "";
    const boundChips: Array<{ tagName: string; dataset: Record<string, string>; textContent: string; getAttribute: (k: string) => string | null; querySelector: () => null }> = [];

    const makeConnectorItem = (label: string) => ({
      nodeType: 1,
      tagName: "DIV",
      className: "mat-mdc-list-item",
      hidden: false,
      dataset: { testId: "mcp-server-item" },
      classList: { contains: () => false },
      disabled: false,
      textContent: label,
      childNodes: [{ nodeType: 3, textContent: label }],
      getAttribute: (k: string) =>
        k === "data-test-id" ? "mcp-server-item" : k === "role" ? "option" : k === "aria-label" ? label : null,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      click: () => {
        boundChips.push({
          tagName: "SPAN",
          dataset: { atMentionChip: label, chipRawText: `@${label}` },
          textContent: `@${label}`,
          getAttribute: (k: string) =>
            k === "data-at-mention-chip" ? label : k === "data-chip-raw-text" ? `@${label}` : null,
          querySelector: () => null,
        });
        // Replace trailing @filter with bound chip text
        lexicalText = `${boundChips.map((c) => `@${c.dataset.atMentionChip}`).join(" ")} `;
        popupVisible = false;
        typedFilterBuffer = "";
      },
    });

    const topGoogleOnly = [makeConnectorItem("Google Maps"), makeConnectorItem("YouTube")];
    const webcodexItem = makeConnectorItem("Webcodex");
    const egoItem = makeConnectorItem("Ego (Lite) Mcp");

    const livePopup = {
      tagName: "DIV",
      id: "at-mentions-v2-panel",
      className: "at-mentions-menu-redesign-panel",
      get textContent() {
        if (!typedFilterBuffer) return "Google Maps YouTube Type to search for more";
        if (typedFilterBuffer.toLowerCase().startsWith("web")) return "Connectors Webcodex";
        if (typedFilterBuffer.toLowerCase() === "ego") return "Connectors Ego (Lite) Mcp";
        return "";
      },
      getAttribute: () => null,
      closest: (sel: string) => (sel.includes("#at-mentions-v2-panel") ? {} : null),
      querySelector: () => null,
      querySelectorAll: () => {
        if (!typedFilterBuffer) return topGoogleOnly;
        if (typedFilterBuffer.toLowerCase().startsWith("web")) return [webcodexItem];
        if (typedFilterBuffer.toLowerCase() === "ego") return [egoItem];
        return [];
      },
    };

    const lexicalEditor = {
      hasAttribute: (k: string) => k === "data-lexical-editor",
      querySelectorAll: (sel: string) => (sel.includes("data-at-mention-chip") ? [...boundChips] : []),
      dispatchEvent: () => true,
      focus: () => {},
    } as unknown as HTMLElement;

    const res = await bindLexicalConnectors({
      editor: lexicalEditor,
      raw: "请检查这个问题",
      missing: ["Webcodex", "Ego (Lite) Mcp"],
      existingChips: [],
      knownConnectors: ["Webcodex", "Ego (Lite) Mcp"],
      gemini: {
        editorText: () => lexicalText,
        setEditorText: (t: string, append?: boolean) => {
          if (!t && !append) {
            lexicalText = "";
            boundChips.length = 0;
            popupVisible = false;
            typedFilterBuffer = "";
            return true;
          }
          if (t.trim() === "@") {
            popupVisible = true;
            typedFilterBuffer = "";
            lexicalText = append ? `${lexicalText}${t}` : t;
            return true;
          }
          if (popupVisible) {
            // Simulate real Lexical behavior: spaces or parentheses dismiss #at-mentions-v2-panel!
            if (/[\s()]/.test(t)) {
              popupVisible = false;
              typedFilterBuffer = "";
            } else {
              typedFilterBuffer += t;
            }
          }
          lexicalText = append ? `${lexicalText}${t}` : t;
          return true;
        },
      },
      root: { querySelectorAll: () => (popupVisible ? [livePopup] : []) } as unknown as ParentNode,
      checkVisible: () => true,
      sleepFn: async () => {},
    });

    expect(res.usedChips).toBe(true);
    expect(res.boundCount).toBe(2);
    expect(readEditorChipNames(lexicalEditor)).toEqual(["Webcodex", "Ego (Lite) Mcp"]);
    expect(lexicalText).toContain("请检查这个问题");

    const acSrc = readFileSync(resolve(HERE, "./index.ts"), "utf8");
    const ciSrc = readFileSync(resolve(HERE, "../customInstructions/index.ts"), "utf8");
    const bqSrc = readFileSync(resolve(HERE, "../betterQueue/index.ts"), "utf8");
    const geminiSrc = readFileSync(resolve(HERE, "../gemini/index.ts"), "utf8");
    expect(acSrc).toContain("getForConversation: (k = keyFor()) => (paused ? [] : selectedFor(k)),");
    expect(acSrc).toContain("let rollingBackEditor = false;");
    expect(acSrc).toContain("(!rollingBackEditor && !hasEditorText() && !hasResidualAttachments())");
    expect(ciSrc).toContain("let rollingBackEditor = false;");
    expect(ciSrc).toContain("(!rollingBackEditor && !hasEditorText() && !hasResidualAttachments())");
    expect(bqSrc).toContain("if (opts?.ctrlKey || opts?.metaKey) return false;");
    expect(bqSrc).toContain("e.ctrlKey ||");
    expect(bqSrc).toContain("e.metaKey ||");
    expect(acSrc).toContain("ctrlKey: \"ctrlKey\" in e && Boolean((e as KeyboardEvent | MouseEvent).ctrlKey)");
    expect(acSrc).toContain("metaKey: \"metaKey\" in e && Boolean((e as KeyboardEvent | MouseEvent).metaKey)");
    expect(ciSrc).toContain("ctrlKey: \"ctrlKey\" in e && Boolean((e as KeyboardEvent | MouseEvent).ctrlKey)");
    expect(ciSrc).toContain("metaKey: \"metaKey\" in e && Boolean((e as KeyboardEvent | MouseEvent).metaKey)");
    expect(geminiSrc).toContain("?.shouldInterceptSubmit?.({ altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey })");
    expect(geminiSrc).toContain("!preSendRewriteNeeded &&");
    expect(geminiSrc).toContain("isCmdOrCtrlEnter");
    expect(geminiSrc).toContain("input-area-v2) button[aria-label*='Steer' i]");
    // v0.2.325 regressions:
    // 1) `isGeneratingState()` must compute `nextGenState` BEFORE clearing `genStateDirty`
    expect(geminiSrc).toContain("const nextGenState = computeGeneratingState();\n      genStateDirty = false;");
    // 2) `document`-capture `Cmd+Enter` live-steer branch must NOT block `steerBtn.click()` on `!preSendRewriteNeeded`
    expect(geminiSrc).toContain("if (steerBtn && (hasComposerEditorContent(edNow) || composerHasStagedAttachments(compNow)))");
    // 3) `document`-capture Send-button `click` in Gemini Core must yield `onSend()` & `scheduleBlurWhenComposerClears()` when `preSendClickRewriteNeeded`
    expect(geminiSrc).toContain("const preSendClickRewriteNeeded = btn ? isPreSendRewritePending(editor()) : false;");
    expect(geminiSrc).toContain("!preSendClickRewriteNeeded &&");
    // 4) `suppressSpeculativeSendPointer` forwards `{ altKey, ctrlKey, metaKey }` and `inFlight` unlocks early after send settles
    expect(acSrc).toContain("if (!inFlight && document.documentElement.dataset.ggppAcSending !== \"1\" && !computePendingRewrite(modOpts)) return;");
    expect(ciSrc).toContain("if (!inFlight && document.documentElement.dataset.ggppCiSending !== \"1\" && !canInterceptNow(e.isTrusted, modOpts)) return;");
    expect(acSrc).toContain("userInputSeq === myInputSeq &&\n              ((Date.now() < acceptEnd");
  });
});
