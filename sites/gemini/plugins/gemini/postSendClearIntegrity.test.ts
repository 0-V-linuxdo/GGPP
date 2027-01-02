import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { bindLexicalConnectors } from "../autoConnectors/index";
import { hasLiveSteerOrPendingContinuation } from "./generationState";
import {
  collapseIslandComposerPill,
  composerHasStagedAttachments,
  extractEditorText,
  hasComposerEditorContent,
  isInternalEditorWriteActive,
  purgePersistedGeminiChatDraft,
  setEditorElementText,
  syncEmptyComposerPostSend,
} from "./index";

const PLUGINS_DIR = resolve(import.meta.dir, "..");

describe("v0.2.205 post-send composer clear integrity & cross-plugin draft protection", () => {
  test("setEditorElementText clears unfocused Lexical editor across deferred selectionchange microtasks and fences later writes", async () => {
    let lexicalText = "Message clicked via Send button";
    let lexicalSelectionFull = false;
    let isFocused = false;
    const listeners = new Map<string, Array<(e: any) => void>>();

    const doc: any = {
      documentElement: { dataset: { ggppPostSendBlur: "1" } },
      defaultView: null,
      createRange: () => ({
        selectNodeContents: () => {},
        collapse: () => {},
      }),
      execCommand: () => false,
      addEventListener: (t: string, fn: (e: any) => void) => {
        if (!listeners.has(t)) listeners.set(t, []);
        listeners.get(t)!.push(fn);
      },
      dispatchEvent: (evt: any) => {
        if (evt.type === "selectionchange" && isFocused) {
          // Real Lexical commits DOM selectionchange into editorState._selection on a microtask!
          queueMicrotask(() => {
            lexicalSelectionFull = true;
          });
        }
        for (const fn of listeners.get(evt.type) ?? []) fn(evt);
        return true;
      },
    };

    const selObj = {
      isCollapsed: true,
      removeAllRanges: () => {},
      addRange: () => {
        selObj.isCollapsed = false;
      },
      toString: () => (isFocused ? lexicalText : ""),
    };
    doc.defaultView = {
      document: doc,
      Event,
      getSelection: () => selObj,
    };

    const ed: any = {
      nodeType: 1,
      tagName: "DIV",
      ownerDocument: doc,
      get textContent() {
        return lexicalText;
      },
      get childNodes() {
        return lexicalText ? [{ nodeType: 3, textContent: lexicalText }] : [];
      },
      getAttribute: (k: string) => (k === "data-lexical-editor" ? "true" : null),
      hasAttribute: (k: string) => k === "data-lexical-editor",
      querySelector: () => null,
      querySelectorAll: () => [],
      focus: () => {
        // If ggppPostSendBlur focusin gate tried to blur while !isInternalEditorWriteActive, focus would be lost:
        if (doc.documentElement.dataset.ggppPostSendBlur === "1" && !isInternalEditorWriteActive()) {
          isFocused = false;
          return;
        }
        isFocused = true;
      },
      dispatchEvent: (evt: any) => {
        if (evt.type === "beforeinput") {
          evt.preventDefault?.();
          const inputType = evt.inputType ?? "";
          if (inputType === "deleteContentBackward") {
            // Simulate blurred/uncommitted selection deleting only 1 char on synchronous tick,
            // and clearing all text once selectionchange microtask has committed!
            const fullNow = lexicalSelectionFull;
            queueMicrotask(() => {
              lexicalText = fullNow ? "" : lexicalText.slice(0, -1);
            });
          } else if (inputType === "insertText") {
            const incoming = evt.data ?? "";
            const fullNow = lexicalSelectionFull;
            queueMicrotask(() => {
              lexicalText = fullNow ? incoming : `${lexicalText}${incoming}`;
              lexicalSelectionFull = false;
            });
          }
        }
        return !evt.defaultPrevented;
      },
    };

    setEditorElementText(ed as HTMLElement, "");
    // Flush microtasks (initial delete -> selection re-assert -> verified full delete)
    for (let i = 0; i < 6; i++) await Promise.resolve();
    expect(lexicalText).toBe("");
    expect(hasComposerEditorContent(ed as HTMLElement)).toBe(false);

    // Verify epoch fencing: a subsequent non-empty write immediately after setEditorElementText(ed, "")
    // cancels ggppPostSendBlur and is NEVER wiped by stale clear microtasks.
    lexicalText = "Old text";
    lexicalSelectionFull = false;
    doc.documentElement.dataset.ggppPostSendBlur = "1";
    setEditorElementText(ed as HTMLElement, "");
    setEditorElementText(ed as HTMLElement, "Fresh user draft", false, { skipPaste: true });
    expect(doc.documentElement.dataset.ggppPostSendBlur).toBeUndefined();
    for (let i = 0; i < 8; i++) await Promise.resolve();
    expect(lexicalText).toBe("Fresh user draft");

    // Single-call replacement directly on a non-empty unfocused Lexical editor (e.g. InputHistory ArrowUp / restoreDraft)
    // self-repairs any async-selection concatenation across microtasks so old text never remains!
    isFocused = false;
    lexicalSelectionFull = false;
    setEditorElementText(ed as HTMLElement, "Recalled history prompt", false, { skipPaste: true });
    for (let i = 0; i < 8; i++) await Promise.resolve();
    expect(lexicalText).toBe("Recalled history prompt");
  });

  test("hasComposerEditorContent detects chip-only composer states and Quill append keeps text inside the chip paragraph", () => {
    const chipNode: any = {
      nodeType: 1,
      tagName: "SPAN",
      textContent: "",
      childNodes: [],
      hasAttribute: (k: string) => k === "data-at-mention-chip",
      getAttribute: (k: string) => (k === "data-at-mention-chip" ? "true" : null),
      classList: { contains: () => false },
      querySelector: () => null,
    };
    const chipOnlyEditor: any = {
      nodeType: 1,
      tagName: "DIV",
      textContent: "",
      childNodes: [],
      querySelector: (sel: string) => (sel.includes("[data-at-mention-chip]") ? chipNode : null),
    };
    expect(hasComposerEditorContent(chipOnlyEditor as HTMLElement)).toBe(true);

    // Quill (.ql-editor) append after bound mention chip appends inside existing <p> instead of orphaned sibling <p>
    const appendedInsideP: any[] = [];
    const topLevelAppended: any[] = [];
    const paraEl: any = {
      nodeType: 1,
      tagName: "P",
      childNodes: [chipNode],
      append: (...nodes: any[]) => {
        appendedInsideP.push(...nodes);
        paraEl.childNodes.push(...nodes);
      },
    };
    const quillDoc: any = {
      createElement: (tag: string) => ({
        nodeType: 1,
        tagName: tag.toUpperCase(),
        textContent: "",
        childNodes: [],
        append(...c: any[]) {
          this.childNodes.push(...c);
        },
      }),
      createTextNode: (txt: string) => ({ nodeType: 3, textContent: txt }),
      createRange: () => ({ selectNodeContents: () => {}, collapse: () => {} }),
      execCommand: () => false,
    };
    const quillEditor: any = {
      nodeType: 1,
      tagName: "DIV",
      ownerDocument: quillDoc,
      childNodes: [paraEl],
      textContent: "@Webcodex",
      hasAttribute: () => false,
      getAttribute: () => null,
      focus: () => {},
      querySelector: (sel: string) => (sel.includes("[data-at-mention-chip]") ? chipNode : null),
      querySelectorAll: (sel: string) => (sel === "p" ? [paraEl] : []),
      append: (...nodes: any[]) => topLevelAppended.push(...nodes),
      replaceChildren: () => {
        throw new Error("must not replaceChildren over existing mention chip");
      },
      dispatchEvent: () => true,
    };

    setEditorElementText(quillEditor as HTMLElement, " Hello Quill", true);
    expect(topLevelAppended.length).toBe(0);
    expect(appendedInsideP.some((n) => n.nodeType === 3 && n.textContent === " Hello Quill")).toBe(true);
    expect(extractEditorText(quillEditor as unknown as Element)).toContain("Hello Quill");
  });

  test("bindLexicalConnectors falls back cleanly without stray @name residue when 2nd connector fails chip match", async () => {
    let buf = "Original prompt";
    let chips: string[] = [];
    const firstItem = {
      tagName: "DIV",
      className: "at-mentions-v2-item",
      textContent: "ConnectorOne",
      disabled: false,
      classList: { contains: () => false },
      getAttribute: () => null,
      closest: () => null,
      querySelector: () => null,
      click: () => {
        chips.push("ConnectorOne");
        buf = "";
      },
    };
    let popupOpen = false;
    const popup = {
      tagName: "DIV",
      id: "at-mentions-v2-panel",
      className: "at-mentions-v2-panel",
      textContent: "ConnectorOne",
      getAttribute: () => null,
      closest: (sel: string) => (sel.includes("#at-mentions-v2-panel") ? {} : null),
      querySelector: () => null,
      querySelectorAll: () => (popupOpen ? [firstItem] : []),
    };
    const root = {
      querySelectorAll: () => (popupOpen ? [popup] : []),
    } as unknown as ParentNode;

    const editor: any = {
      querySelectorAll: () =>
        chips.map((name) => ({
          textContent: `@${name}`,
          getAttribute: (k: string) => (k === "data-mention-name" ? name : null),
          hasAttribute: (k: string) => k === "data-at-mention-chip",
          querySelector: () => null,
        })),
      dispatchEvent: () => {
        popupOpen = false;
        return true;
      },
    };

    const gemini = {
      editorText: () => {
        const prefix = chips.map((c) => `@${c}`).join(" ");
        return [prefix, buf].filter(Boolean).join(" ").trim();
      },
      setEditorText: (txt: string, append?: boolean) => {
        if (!txt) {
          buf = "";
          chips = [];
          popupOpen = false;
          return true;
        }
        if (txt.trim() === "@") popupOpen = true;
        buf = append ? `${buf}${txt}` : txt;
        return true;
      },
    };

    let clock = 0;
    const res = await bindLexicalConnectors({
      editor: editor as HTMLElement,
      raw: "Original prompt",
      missing: ["ConnectorOne", "OfflineTwo"],
      existingChips: [],
      gemini,
      root,
      checkVisible: () => popupOpen,
      sleepFn: async (ms) => {
        clock += ms;
      },
      nowFn: () => clock,
    });

    expect(res.usedChips).toBe(false);
    expect(buf).toBe("@ConnectorOne @OfflineTwo\nOriginal prompt");
  });

  test("hasLiveSteerOrPendingContinuation ignores cloned buttons inside [data-ggpp-silent-mask]", () => {
    const maskedSubmitBtn = {
      isConnected: true,
      disabled: false,
      closest: (sel: string) => (sel.includes("[data-ggpp-silent-mask]") ? {} : null),
      getBoundingClientRect: () => ({ width: 36, height: 36 }),
    };
    const unfinishedResp = {
      querySelector: () => null,
      textContent: "Streaming...",
    };
    const root = {
      querySelectorAll: (sel: string) => {
        if (sel === "model-response") return [unfinishedResp];
        if (sel.includes("Steer")) return [maskedSubmitBtn];
        return [];
      },
    };
    expect(hasLiveSteerOrPendingContinuation(root as unknown as ParentNode)).toBe(false);
  });

  test("all send/history/queue/probe plugins enforce post-send clear verification and guard against stale draft re-injection", () => {
    const gemSrc = readFileSync(resolve(PLUGINS_DIR, "gemini/index.ts"), "utf8");
    const acSrc = readFileSync(resolve(PLUGINS_DIR, "autoConnectors/index.ts"), "utf8");
    const ciSrc = readFileSync(resolve(PLUGINS_DIR, "customInstructions/index.ts"), "utf8");
    const bqSrc = readFileSync(resolve(PLUGINS_DIR, "betterQueue/index.ts"), "utf8");
    const ihSrc = readFileSync(resolve(PLUGINS_DIR, "inputHistory/index.ts"), "utf8");

    // 1. Capture-phase Enter/Send listeners defer blurComposer until composer actually clears
    expect(gemSrc).toContain("const scheduleBlurWhenComposerClears = () =>");
    expect(gemSrc).not.toMatch(/onSend\(\);\s*queueMicrotask\(/);
    // 2. Silent snapshot mask mounts outside React 19's <form> fiber children
    expect(gemSrc).toContain("const host = dockForm.parentElement instanceof HTMLElement ? dockForm.parentElement : dockForm;");
    // 3. AutoConnectors & CustomInstructions verify send acceptance, guard rollback, and wipe residual composer text
    expect(acSrc).toContain("const hasSendBeenAccepted = () =>");
    expect(acSrc).toContain("hasNewSubmittedTurn()");
    expect(ciSrc).toContain("const hasSendBeenAccepted = () =>");
    // 4. BetterQueue awaits pendingEnqueueClear before snapshotting draft and verifies enqueue clear before blurring
    expect(bqSrc).toContain("clearComposerAfterEnqueue(");
    expect(bqSrc).toContain("if (pendingEnqueueClear)");
    expect(bqSrc).toContain("isStaleQueuedResidue");
    // 5. InputHistory registers Send click on window capture + gemini:send and blocks focusout draft restore during postSendBlur
    expect(ihSrc).toContain("const isProgrammaticSendOrBlurActive = () =>");
    expect(ihSrc).toContain('ctx.on("gemini:send", () => capture());');
    expect(ihSrc).toContain("ds?.ggppPostSendBlur === \"1\"");
    // 6. v0.2.211: forceFallback on surviving chips, orphan silent-mask sweep, Steer-mode residual wipe, full chip selector
    expect(gemSrc).toContain("clearLexical(true)");
    expect(gemSrc).toContain('querySelectorAll?.("[data-ggpp-silent-mask]")');
    expect(acSrc).toContain("userInputSeq === myInputSeq");
    expect(ciSrc).toContain("userInputSeq === myInputSeq");
    expect(bqSrc).toContain("if (composerHasTextOrChips())");
    // 7. v0.2.212: native plain-text post-send residual wipe in scheduleBlurWhenComposerClears & post-unmask text guard
    expect(gemSrc).toContain("const sentTextNorm = edAtSend ? normalizeEditorExtractedText(extractEditorText(edAtSend)) : \"\";");
    expect(gemSrc).toContain("dispatchBeforeInput(\"deleteByCut\")");
    // 8. v0.2.213: pointerdown speculative pre-send suppression, Island clearDraftText + collapsePill + localStorage purge, attachment guard, window pointerdown in inputHistory
    expect(acSrc).toContain("suppressSpeculativeSendPointer");
    expect(ciSrc).toContain("suppressSpeculativeSendPointer");
    expect(bqSrc).toContain("suppressQueueSendPointer");
    expect(acSrc).toContain("hasResidualAttachments()");
    expect(ciSrc).toContain("hasResidualAttachments()");
    expect(ihSrc).toContain('window.addEventListener("pointerdown"');
    expect(gemSrc).toContain("syncEmptyComposerPostSend(");
  });

  test("v0.2.213 syncEmptyComposerPostSend & setEditorElementText purge gemini_chat_drafts_*, collapse 2-line pill, and protect staged image attachments during ggppRewriting", () => {
    let clearDraftCalls = 0;
    let collapsePillCalls = 0;
    let hasBlobImage = false;
    const store = new Map<string, string>([
      [
        "gemini_chat_drafts_109517596015109774519",
        JSON.stringify({
          c_557e078cb4736ca1: { textQuery: "Webcodex Mini Rdc\n其他:补上对应的主页!", updatedAt: 100 },
          other_conv: { textQuery: "Keep this draft", updatedAt: 200 },
        }),
      ],
    ]);
    const fakeLs: any = {
      get length() {
        return store.size;
      },
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    };

    const formEl: any = {
      __reactFiber$test: {
        memoizedProps: {
          ref: {
            current: {
              collapsePill: () => {
                collapsePillCalls++;
              },
            },
          },
        },
        return: {
          memoizedProps: {
            ref: {
              current: {
                clearDraftText: () => {
                  clearDraftCalls++;
                },
              },
            },
          },
          return: null,
        },
      },
      matches: (s: string) => s.includes("form"),
      querySelector: () => null,
      querySelectorAll: (sel: string) => {
        if (hasBlobImage && sel.includes("img[src^='blob:']")) {
          return [{ closest: () => null }];
        }
        return [];
      },
    };

    const doc: any = {
      documentElement: { dataset: {} as Record<string, string> },
      defaultView: {
        localStorage: fakeLs,
        location: { pathname: "/app/557e078cb4736ca1" },
      },
    };

    const ed: any = {
      nodeType: 1,
      tagName: "DIV",
      ownerDocument: doc,
      textContent: "",
      childNodes: [],
      getAttribute: (k: string) => (k === "data-lexical-editor" ? "true" : null),
      hasAttribute: (k: string) => k === "data-lexical-editor",
      closest: () => formEl,
      querySelector: () => null,
      querySelectorAll: () => [],
    };

    // 1. During pre-send ggppRewriting === "1" with a staged blob image, clearDraftText/collapsePill MUST NOT run!
    doc.documentElement.dataset.ggppRewriting = "1";
    hasBlobImage = true;
    expect(composerHasStagedAttachments(formEl)).toBe(true);
    setEditorElementText(ed as HTMLElement, "");
    collapseIslandComposerPill(ed as HTMLElement);
    syncEmptyComposerPostSend(ed as HTMLElement);
    expect(clearDraftCalls).toBe(0);
    expect(collapsePillCalls).toBe(0);

    // 2. Post-send once empty and attachments consumed: clears React draft state, collapses pill to 1-line, and purges localStorage for c_557e078cb4736ca1 only!
    delete doc.documentElement.dataset.ggppRewriting;
    hasBlobImage = false;
    syncEmptyComposerPostSend(ed as HTMLElement);
    expect(clearDraftCalls).toBe(1);
    expect(collapsePillCalls).toBe(1);
    const afterJson = JSON.parse(store.get("gemini_chat_drafts_109517596015109774519")!);
    expect(afterJson.c_557e078cb4736ca1).toBeUndefined();
    expect(afterJson.other_conv?.textQuery).toBe("Keep this draft");

    // 3. purgePersistedGeminiChatDraft preserves entry.attachments if still present while clearing textQuery
    store.set(
      "gemini_chat_drafts_109517596015109774519",
      JSON.stringify({
        __new_chat__: { textQuery: "Stale text", attachments: [{ id: "img1" }] },
      }),
    );
    purgePersistedGeminiChatDraft(ed as HTMLElement, "__new_chat__");
    const newChatEntry = JSON.parse(store.get("gemini_chat_drafts_109517596015109774519")!).__new_chat__;
    expect(newChatEntry.textQuery).toBe("");
    expect(newChatEntry.attachments).toHaveLength(1);
  });

  test("v0.2.211 setEditorElementText escalates to Backspace/Delete fallback when Lexical beforeinput leaves a mention chip behind", async () => {
    let chipAlive = true;
    let backspaceCount = 0;
    const chipEl = {
      nodeType: 1,
      tagName: "SPAN",
      textContent: "Webcodex",
      getAttribute: (k: string) => (k === "data-mention-tool-name" ? "webcodex" : null),
      hasAttribute: (k: string) => k === "data-at-mention-chip" || k === "data-mention-tool-name",
      classList: { contains: () => false },
      matches: () => true,
      querySelector: () => null,
      childNodes: [{ nodeType: 3, textContent: "Webcodex" }],
    };

    const selObj = {
      isCollapsed: true,
      removeAllRanges: () => {},
      addRange: () => {
        selObj.isCollapsed = false;
      },
      toString: () => (chipAlive ? "Webcodex" : ""),
    };
    const doc: any = {
      documentElement: { dataset: {} },
      defaultView: null,
      createRange: () => ({
        selectNodeContents: () => {},
        collapse: (toStart: boolean) => {
          selObj.isCollapsed = true;
          void toStart;
        },
      }),
      execCommand: () => false,
      dispatchEvent: () => true,
    };
    class FakeKeyboardEvent extends Event {
      key: string;
      code: string;
      constructor(type: string, init: any = {}) {
        super(type, init);
        this.key = init.key ?? "";
        this.code = init.code ?? "";
      }
    }
    doc.defaultView = {
      document: doc,
      Event,
      KeyboardEvent: FakeKeyboardEvent,
      getSelection: () => selObj,
    };

    const ed: any = {
      nodeType: 1,
      tagName: "DIV",
      ownerDocument: doc,
      get textContent() {
        return chipAlive ? "Webcodex" : "";
      },
      get childNodes() {
        return chipAlive ? [chipEl] : [];
      },
      getAttribute: (k: string) => (k === "data-lexical-editor" ? "true" : null),
      hasAttribute: (k: string) => k === "data-lexical-editor",
      querySelector: (sel: string) => (chipAlive && sel.includes("data-at-mention-chip") ? chipEl : null),
      querySelectorAll: () => [],
      focus: () => {},
      dispatchEvent: (evt: any) => {
        if (evt.type === "beforeinput") {
          // Simulate Lexical calling preventDefault() yet failing to delete the atomic mention chip
          evt.preventDefault?.();
          return false;
        }
        if (evt.type === "keydown" && evt.key === "Backspace") {
          backspaceCount++;
          chipAlive = false;
          return false;
        }
        return true;
      },
    };

    setEditorElementText(ed as HTMLElement, "");
    await new Promise((r) => setTimeout(r, 25));
    expect(backspaceCount).toBeGreaterThan(0);
    expect(chipAlive).toBe(false);
    expect(hasComposerEditorContent(ed as HTMLElement)).toBe(false);
  });

  test("gemini/index.ts scheduleBlurWhenComposerClears never references undefined conversationId() identifier", () => {
    const src = readFileSync(resolve(PLUGINS_DIR, "gemini/index.ts"), "utf8");
    expect(src).not.toMatch(/\bconversationId\s*\(\s*\)/);
    expect(src).toContain("const sentConvId = parseRoute().conversationId;");
    expect(src).toContain("const curConvId = parseRoute().conversationId;");
  });

  test("SEL.conversationLink and purgePersistedGeminiChatDraft exclude /app/download while supporting /u/<N>/app/<hex> and /gem/<slug>/<hex>", async () => {
    const { SEL, purgePersistedGeminiChatDraft } = await import("./index");
    expect(SEL.conversationLink).toContain(":not([href*='/app/download'])");

    const store = new Map<string, string>([
      [
        "gemini_chat_drafts_1",
        JSON.stringify({
          download: { textQuery: "must not touch" },
          c_download: { textQuery: "must not touch" },
          __new_chat__: { textQuery: "must not touch on /app/download" },
          "557e078cb4736ca1": { textQuery: "clear me" },
          c_557e078cb4736ca1: { textQuery: "clear me too" },
        }),
      ],
    ]);
    const fakeLs: any = {
      get length() {
        return store.size;
      },
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    };
    const mkEd = (pathname: string): any => ({
      ownerDocument: { defaultView: { localStorage: fakeLs, location: { pathname } } },
    });

    // Visiting /app/download must NOT purge "download" or "__new_chat__"
    purgePersistedGeminiChatDraft(mkEd("/app/download"));
    let parsed = JSON.parse(store.get("gemini_chat_drafts_1")!);
    expect(parsed.download?.textQuery).toBe("must not touch");
    expect(parsed.__new_chat__?.textQuery).toBe("must not touch on /app/download");

    // Multi-account /u/2/app/557e078cb4736ca1 purges both bare and c_-prefixed keys
    purgePersistedGeminiChatDraft(mkEd("/u/2/app/557e078cb4736ca1"));
    parsed = JSON.parse(store.get("gemini_chat_drafts_1")!);
    expect(parsed["557e078cb4736ca1"]).toBeUndefined();
    expect(parsed.c_557e078cb4736ca1).toBeUndefined();
    expect(parsed.download?.textQuery).toBe("must not touch");
  });

  test("v0.2.243: composerHasStagedAttachments & clearComposerStagedAttachments handle Neon Island sibling remove buttons and preserve deferred upload snapshotToken", async () => {
    const {
      composerHasStagedAttachments,
      composerHasPendingAttachmentUpload,
      clearComposerStagedAttachments,
    } = await import("./index");

    // Build a realistic Neon Island [data-chat-composer-dock] DOM with <li><div data-testid="attachment-tile"><img ...></div><button aria-label="移除「shot.png」">close</button></li>
    const makeEl = (tag: string, attrs: Record<string, string> = {}, text = ""): any => {
      const el: any = {
        tagName: tag.toUpperCase(),
        nodeType: 1,
        textContent: text,
        value: "",
        type: attrs.type ?? "",
        title: attrs.title ?? "",
        parentElement: null,
        children: [] as any[],
        childNodes: [] as any[],
        _attrs: new Map<string, string>(Object.entries(attrs)),
        onclick: null as (() => void) | null,
        getAttribute(k: string) {
          return this._attrs.has(k) ? this._attrs.get(k)! : null;
        },
        hasAttribute(k: string) {
          return this._attrs.has(k);
        },
        setAttribute(k: string, v: string) {
          this._attrs.set(k, v);
        },
        append(...kids: any[]) {
          for (const k of kids) {
            k.parentElement = this;
            this.children.push(k);
            this.childNodes.push(k);
          }
          return this;
        },
        remove() {
          if (!this.parentElement) return;
          this.parentElement.children = this.parentElement.children.filter((x: any) => x !== this);
          this.parentElement.childNodes = this.parentElement.childNodes.filter((x: any) => x !== this);
          this.parentElement = null;
        },
        click() {
          this.onclick?.();
        },
      };
      const matchesSingle = (node: any, rawSel: string): boolean => {
        const s = rawSel.trim();
        if (!s) return false;
        if (s === "button") return node.tagName === "BUTTON";
        if (s === 'input[type="file"]') return node.tagName === "INPUT" && node.getAttribute("type") === "file";
        if (s === "[data-chat-composer-dock]") return node.hasAttribute("data-chat-composer-dock");
        if (s === "form") return node.tagName === "FORM";
        if (s === "input-container") return node.tagName === "INPUT-CONTAINER";
        if (s === "li") return node.tagName === "LI";
        if (s === "ul li img") {
          return (
            node.tagName === "IMG" &&
            node.parentElement?.tagName === "LI" &&
            node.parentElement?.parentElement?.tagName === "UL"
          );
        }
        if (s === "[data-testid='attachment-tile']") return node.getAttribute("data-testid") === "attachment-tile";
        if (s === "[data-test-id='attachment-tile']") return node.getAttribute("data-test-id") === "attachment-tile";
        if (s === "[data-ggpp-silent-mask]") return node.hasAttribute("data-ggpp-silent-mask");
        if (s === "[data-ggpp-own]") return node.hasAttribute("data-ggpp-own");
        if (s === ".ggpp-chatbar") return (node.getAttribute("class") ?? "").includes("ggpp-chatbar");
        if (s === "[data-lexical-editor='true']") return node.getAttribute("data-lexical-editor") === "true";
        if (s === "[data-test-id='prompt-input']") return node.getAttribute("data-test-id") === "prompt-input";
        if (s === "[data-testid='prompt-input']") return node.getAttribute("data-testid") === "prompt-input";
        if (s === "[role='progressbar']") return node.getAttribute("role") === "progressbar";
        if (s === "img[src^='blob:']") return node.tagName === "IMG" && (node.getAttribute("src") ?? "").startsWith("blob:");
        if (s === "img[src^='https://lh3.googleusercontent.com/']") {
          return node.tagName === "IMG" && (node.getAttribute("src") ?? "").startsWith("https://lh3.googleusercontent.com/");
        }
        if (s === "[data-testid*='attachment' i]") {
          return /attachment/i.test(node.getAttribute("data-testid") ?? "");
        }
        return false;
      };
      el.matches = (selList: string) => selList.split(",").some((part) => matchesSingle(el, part));
      el.closest = (selList: string) => {
        let cur: any = el;
        while (cur) {
          if (cur.matches?.(selList)) return cur;
          cur = cur.parentElement;
        }
        return null;
      };
      el.querySelectorAll = (selList: string) => {
        const out: any[] = [];
        const walk = (n: any) => {
          for (const c of n.children ?? []) {
            if (c.matches?.(selList)) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      };
      el.querySelector = (selList: string) => el.querySelectorAll(selList)[0] ?? null;
      return el;
    };

    const dock = makeEl("div", { "data-chat-composer-dock": "true" });
    const form = makeEl("form");
    const ul = makeEl("ul", { "aria-label": "附加檔案" });
    const li = makeEl("li");
    const tile = makeEl("div", { "data-testid": "attachment-tile" });
    const img = makeEl("img", { src: "blob:https://gemini.google.com/test-1", alt: "shot.png" });
    const progress = makeEl("div", { role: "progressbar" });
    tile.append(img, progress);
    const removeBtn = makeEl("button", { type: "button", "aria-label": "移除「shot.png」" }, "close");
    let removeClicks = 0;
    let sendClicks = 0;
    let plusClicks = 0;
    removeBtn.onclick = () => {
      removeClicks++;
      li.remove();
    };
    li.append(tile, removeBtn);
    ul.append(li);

    const plusBtn = makeEl("button", { type: "button", "aria-label": "開啟輸入選單" }, "add");
    plusBtn.onclick = () => {
      plusClicks++;
    };
    const sendBtn = makeEl("button", { type: "button", "aria-label": "傳送訊息" }, "send");
    sendBtn.onclick = () => {
      sendClicks++;
    };
    const fileInput = makeEl("input", { type: "file" });
    fileInput.value = "C:\\\\fakepath\\\\shot.png";

    // Silent mask clone with an attachment tile must NEVER fool composerHasStagedAttachments
    const mask = makeEl("div", { "data-ggpp-silent-mask": "1" });
    const maskTile = makeEl("div", { "data-testid": "attachment-tile" });
    maskTile.append(makeEl("img", { src: "blob:https://gemini.google.com/mask-1" }));
    mask.append(maskTile);

    const ed = makeEl("div", { "data-lexical-editor": "true", "data-test-id": "prompt-input" });
    form.append(ul, ed, plusBtn, sendBtn, fileInput, mask);
    dock.append(form);

    expect(composerHasStagedAttachments(dock)).toBe(true);
    expect(composerHasPendingAttachmentUpload(dock)).toBe(true);

    // Finish upload progressbar, then clear via sibling remove button without touching plus/send buttons
    progress.remove();
    expect(composerHasPendingAttachmentUpload(dock)).toBe(false);

    const cleared = clearComposerStagedAttachments(dock, ed, { preferRemoveButtons: true });
    expect(cleared).toBe(true);
    expect(removeClicks).toBe(1);
    expect(plusClicks).toBe(0);
    expect(sendClicks).toBe(0);
    expect(fileInput.value).toBe("");
    // Even though the inert [data-ggpp-silent-mask] clone still holds maskTile, real composer reports false!
    expect(composerHasStagedAttachments(dock)).toBe(false);
  });

  test("v0.2.244: isMainComposerSendButton rejects inline turn-edit Send buttons, purgePersistedGeminiChatDraft clears sent attachments, and uploadsPending React prop is detected", async () => {
    const {
      isMainComposerSendButton,
      purgePersistedGeminiChatDraft,
      composerHasPendingAttachmentUpload,
    } = await import("./index");

    const mkBtn = (inTurnEdit: boolean, isStop = false): any => ({
      disabled: false,
      hasAttribute: () => false,
      getAttribute: (k: string) => (k === "aria-label" ? (isStop ? "停止生成" : "Send message") : null),
      matches: () => false,
      querySelector: () => null,
      closest: (sel: string) =>
        inTurnEdit && (sel.includes("[data-testid='user-prompt-bubble']") || sel.includes("[data-chat-scrollport]"))
          ? {}
          : null,
    });

    expect(isMainComposerSendButton(mkBtn(false))).toBe(true);
    expect(isMainComposerSendButton(mkBtn(true))).toBe(false);
    expect(isMainComposerSendButton(mkBtn(false, true))).toBe(false);

    // React fiber `uploadsPending` / `isPendingUploadSubmit` detection even when DOM spinner is absent
    const formWithPendingUpload: any = {
      closest: () => null,
      matches: (s: string) => s === "form",
      querySelector: () => null,
      querySelectorAll: () => [],
      __reactFiber$mock: {
        memoizedProps: { uploadsPending: false, isPendingUploadSubmit: true },
        return: null,
      },
    };
    expect(composerHasPendingAttachmentUpload(formWithPendingUpload)).toBe(true);
    formWithPendingUpload.__reactFiber$mock.memoizedProps.isPendingUploadSubmit = false;
    expect(composerHasPendingAttachmentUpload(formWithPendingUpload)).toBe(false);

    // purgePersistedGeminiChatDraft deletes sent attachments only when clearAttachments: true
    const store = new Map<string, string>([
      [
        "gemini_chat_drafts_1",
        JSON.stringify({
          c_99aa88bb77cc66dd: {
            textQuery: "hello",
            attachments: [{ id: "attachment-1", fileName: "shot.png" }],
          },
        }),
      ],
    ]);
    const fakeLs: any = {
      get length() {
        return store.size;
      },
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    };
    const ed: any = {
      ownerDocument: { defaultView: { localStorage: fakeLs, location: { pathname: "/app/99aa88bb77cc66dd" } } },
    };

    // Without clearAttachments, attachments are preserved while textQuery is cleared
    purgePersistedGeminiChatDraft(ed);
    let parsed = JSON.parse(store.get("gemini_chat_drafts_1")!);
    expect(parsed.c_99aa88bb77cc66dd?.textQuery).toBe("");
    expect(parsed.c_99aa88bb77cc66dd?.attachments?.length).toBe(1);

    // With clearAttachments: true (verified empty post-send), the entire entry including stale attachments is purged
    purgePersistedGeminiChatDraft(ed, undefined, { clearAttachments: true });
    parsed = JSON.parse(store.get("gemini_chat_drafts_1")!);
    expect(parsed.c_99aa88bb77cc66dd).toBeUndefined();
  });

  test("v0.2.246: purges Neon Island Rr.draftsCache + ge.current Map, honors f.ref & wrappedJSObject, scrubs selectedFiles/toolMentions, and fires conversation-deleted only for background keys", async () => {
    const { purgePersistedGeminiChatDraft, syncEmptyComposerPostSend } = await import("./index");
    const ls = new Map([["gemini_chat_drafts_1", JSON.stringify({
      c_557e078cb4736ca1: { textQuery: "@Webcodex Sent", toolMentions: [{ toolName: "Webcodex" }], updatedAt: 1 },
      c_032c92c1d85e5dbc: { textQuery: "Keep Chat B", updatedAt: 2 },
    })]]);
    const fakeLs: any = { get length() { return ls.size; }, key: (k: number) => [...ls.keys()][k] ?? null, getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => ls.set(k, v) };
    const calls: string[] = [], deleted: string[] = [], deletedKeys = new Set<string>();
    const draftsCache = new Map<string, any>([["c_557e078cb4736ca1", { textQuery: "Sent", updatedAt: 1 }], ["c_032c92c1d85e5dbc", { textQuery: "Keep Chat B", updatedAt: 2 }]]);
    let flushes = 0;
    const rr = { draftsCache, deletedKeys, getDraft: (k: string) => draftsCache.get(k), clearDraft: (k: string) => { draftsCache.delete(k); deletedKeys.add(k); }, flushToStorage: () => { flushes++; } };
    const setK = new Set<string>(), ge = new Map<string, any>([["c_557e078cb4736ca1", { textQuery: "Sent" }], ["c_032c92c1d85e5dbc", { textQuery: "Keep Chat B" }]]);
    const deRef = { current: { key: "c_557e078cb4736ca1", textQuery: "Sent", toolMentions: [{}] } as any };
    const pageWin: any = { localStorage: fakeLs, location: { pathname: "/app/557e078cb4736ca1" }, CustomEvent: class { type: string; detail: any; constructor(t: string, o?: any) { this.type = t; this.detail = o?.detail; } }, dispatchEvent: (e: any) => { if (e?.type === "gemini-chat-draft-conversation-deleted") deleted.push(e.detail); return true; } };
    const slot: any[] = ["c_557e078cb4736ca1", setK, ge, rr, { notifyUserInput: () => calls.push("notify"), handlePromptSubmitted: () => {} }];
    const waivedForm: any = { __reactFiber$1: { ref: { current: { clearDraftText: () => calls.push("clear"), collapsePill: () => calls.push("collapse") } }, memoizedProps: {}, return: { memoizedState: { memoizedState: deRef, next: null }, updateQueue: { memoCache: { data: [slot] } }, return: null } } };
    const xrayForm: any = { wrappedJSObject: waivedForm, matches: (q: string) => q.includes("form"), querySelector: () => null, querySelectorAll: () => [] };
    const ed: any = { nodeType: 1, tagName: "DIV", ownerDocument: { documentElement: { dataset: {} }, defaultView: { wrappedJSObject: pageWin, localStorage: fakeLs, location: pageWin.location } }, textContent: "", childNodes: [], getAttribute: (k: string) => k === "data-test-id" ? "prompt-input" : null, hasAttribute: () => false, closest: () => xrayForm, querySelector: () => null, querySelectorAll: () => [] };

    syncEmptyComposerPostSend(ed, "557e078cb4736ca1");
    expect(calls).toEqual(["notify", "clear", "collapse"]);
    expect(draftsCache.has("c_557e078cb4736ca1")).toBe(false);
    expect(ge.has("c_557e078cb4736ca1")).toBe(false);
    expect(ge.get("c_032c92c1d85e5dbc")?.textQuery).toBe("Keep Chat B");
    expect(deRef.current).toBeNull();
    expect(flushes).toBeGreaterThan(0);
    expect(deleted).toEqual([]);

    pageWin.location.pathname = "/app/032c92c1d85e5dbc";
    slot[0] = "c_032c92c1d85e5dbc";
    ge.set("c_557e078cb4736ca1", { textQuery: "Stale" });
    purgePersistedGeminiChatDraft(ed, "557e078cb4736ca1", { clearAttachments: true });
    expect(ge.has("c_557e078cb4736ca1")).toBe(false);
    expect(setK.has("c_557e078cb4736ca1")).toBe(true);
    expect(deleted).toContain("c_557e078cb4736ca1");

    ls.set("gemini_chat_drafts_1", JSON.stringify({ __new_chat__: { textQuery: "T", toolMentions: [{}], selectedFiles: [{ id: "1" }] } }));
    pageWin.location.pathname = "/app";
    slot[0] = "__new_chat__";
    purgePersistedGeminiChatDraft(ed, "new", { clearAttachments: false });
    const nc = JSON.parse(ls.get("gemini_chat_drafts_1")!).__new_chat__;
    expect(nc.textQuery).toBe("");
    expect(nc.toolMentions).toBeUndefined();
    expect(nc.selectedFiles).toHaveLength(1);

    // Simulate React 18/19 double-buffered alternate fiber swap on the same DOM host (`waivedForm.__reactFiber$1` replaced)
    const altSlot: any[] = ["c_9999888877776666", setK, ge, rr, { notifyUserInput: () => {}, handlePromptSubmitted: () => {} }];
    ge.set("c_9999888877776666", { textQuery: "Alt fiber draft" });
    draftsCache.set("c_9999888877776666", { textQuery: "Alt fiber draft" });
    pageWin.location.pathname = "/app/9999888877776666";
    waivedForm.__reactFiber$1 = {
      ref: { current: null },
      memoizedProps: {},
      return: {
        memoizedState: null,
        updateQueue: { memoCache: { data: [altSlot] } },
        return: null,
      },
    };
    purgePersistedGeminiChatDraft(ed, undefined, { clearAttachments: true });
    expect(ge.has("c_9999888877776666")).toBe(false);
    expect(draftsCache.has("c_9999888877776666")).toBe(false);
  });

  test("v0.2.262: preserves native composer focus & caret post-send while keeping draft purge, pill collapse, and InputHistory fencing intact", () => {
    const gemSrc = readFileSync(resolve(PLUGINS_DIR, "gemini/index.ts"), "utf8");
    expect(gemSrc).not.toContain("caret-color: transparent !important;");
    expect(gemSrc).not.toContain("t.blur?.();\n        performComposerBlur(false);");
    expect(gemSrc).not.toContain("ed.blur?.();");

    let activeEl: any = null;
    let collapseCalls = 0;
    let focusCalls = 0;
    const doc: any = {
      get activeElement() {
        return activeEl;
      },
      documentElement: { dataset: {} },
    };
    const ed: any = {
      ownerDocument: doc,
      textContent: "",
      childNodes: [],
      contains: (n: any) => n === ed,
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
      focus: () => {
        focusCalls++;
        activeEl = ed;
      },
      __reactFiber$neon: {
        memoizedProps: {
          ref: {
            current: {
              clearDraftText: () => {},
              collapsePill: () => {
                collapseCalls++;
                // Simulate Neon Island's internal `$k(rn.current)` blurring activeElement on pill collapse
                if (activeEl === ed) activeEl = null;
              },
            },
          },
        },
        return: null,
      },
    };

    // 1. When editor WAS focused, collapseIslandComposerPill & syncEmptyComposerPostSend collapse the pill AND immediately restore focus
    activeEl = ed;
    collapseIslandComposerPill(ed as HTMLElement);
    expect(collapseCalls).toBe(1);
    expect(activeEl).toBe(ed);
    expect(focusCalls).toBe(1);

    syncEmptyComposerPostSend(ed as HTMLElement, "c_1234567890abcdef");
    expect(collapseCalls).toBe(2);
    expect(activeEl).toBe(ed);
    expect(focusCalls).toBe(2);

    // 2. When editor was NOT focused, neither function steals focus
    activeEl = null;
    collapseIslandComposerPill(ed as HTMLElement);
    expect(collapseCalls).toBe(3);
    expect(activeEl).toBeNull();
    expect(focusCalls).toBe(2);
  });

  test("v0.2.281: native quote post-send recovery protects snapshotToken, survives outside-composer pointerdown, uses subset matching, and guards silent @ probes", () => {
    const gemSrc = readFileSync(resolve(PLUGINS_DIR, "gemini/index.ts"), "utf8");
    const acSrc = readFileSync(resolve(PLUGINS_DIR, "autoConnectors/index.ts"), "utf8");
    const ciSrc = readFileSync(resolve(PLUGINS_DIR, "customInstructions/index.ts"), "utf8");
    const bqSrc = readFileSync(resolve(PLUGINS_DIR, "betterQueue/index.ts"), "utf8");
    const accSrc = readFileSync(resolve(PLUGINS_DIR, "autoConnectConnector/index.ts"), "utf8");
    const emSrc = readFileSync(resolve(PLUGINS_DIR, "editMentions/index.ts"), "utf8");

    // 1. Gemini Core captures structured quote payloads, latches quotesClearedOnce, protects snapshotToken for stillHasQuote,
    //    recovers stuck quotes even after postSendUserReengaged, and handles quote-only Enter sends.
    expect(gemSrc).toContain("const sentQuotePayloads = hadQuoteAtSend ? readComposerNativeQuotePayloads(compAtSend) : [];");
    expect(gemSrc).toContain("let quotesClearedOnce = !hadQuoteAtSend;");
    expect(gemSrc).toContain("(stillHasAttachments || stillHasQuote)");
    expect(gemSrc).toContain("areComposerQuotesSubsetOf(compNow, sentQuotePayloads)");
    expect(gemSrc).toContain("hasComposerEditorContent(edNow) || composerHasStagedAttachments(compNow) || composerHasQuoteBanner(compNow)");

    // 2. AutoConnectors, CustomInstructions, and BetterQueue use structured subset matching + quotesClearedOnce latch
    expect(acSrc).toContain("areComposerQuotesSubsetOf(compNow, quotesBeforeSend)");
    expect(ciSrc).toContain("areComposerQuotesSubsetOf(compNow, quotesBeforeSend)");
    expect(bqSrc).toContain("areComposerQuotesSubsetOf(compNow, restoredQuotePayloads)");

    // 3. AutoConnectConnector and EditMentions never run silent @ probes when a native quote banner is staged
    expect(accSrc).toContain("composerHasQuoteBanner(comp)");
    expect(emSrc).toContain("composerHasQuoteBanner(comp)");
  });

  test("v0.2.308: Quill setEditorElementText multiline append after mention chips emits separate <p> blocks instead of <br> inside lastPara", () => {
    const makeQuillHarness = () => {
      const chipNode: any = {
        nodeType: 1,
        tagName: "SPAN",
        classList: { contains: (c: string) => c === "inline-chip" },
        hasAttribute: (a: string) => a === "data-chip-raw-text",
        getAttribute: (a: string) => (a === "data-chip-raw-text" ? "@Webcodex" : null),
        querySelector: () => null,
        childNodes: [{ nodeType: 3, textContent: "Webcodex" }],
        textContent: "Webcodex",
      };
      const paraEl: any = {
        nodeType: 1,
        tagName: "P",
        childNodes: [chipNode],
        append(...nodes: any[]) {
          this.childNodes.push(...nodes);
        },
      };
      const quillDoc: any = {
        createElement: (tag: string) => {
          const el: any = {
            nodeType: 1,
            tagName: tag.toUpperCase(),
            childNodes: [],
            get textContent() {
              return this.childNodes.map((c: any) => c.textContent ?? "").join("");
            },
            set textContent(v: string) {
              this.childNodes = v ? [{ nodeType: 3, textContent: v }] : [];
            },
            append(...c: any[]) {
              this.childNodes.push(...c);
            },
          };
          return el;
        },
        createTextNode: (txt: string) => ({ nodeType: 3, textContent: txt }),
        createRange: () => ({ selectNodeContents: () => {}, collapse: () => {} }),
        execCommand: () => false,
      };
      const quillEditor: any = {
        nodeType: 1,
        tagName: "DIV",
        ownerDocument: quillDoc,
        childNodes: [paraEl],
        hasAttribute: () => false,
        getAttribute: () => null,
        focus: () => {},
        querySelector: (sel: string) => (sel.includes("[data-at-mention-chip]") ? chipNode : null),
        querySelectorAll: (sel: string) =>
          sel === "p" ? quillEditor.childNodes.filter((n: any) => n.tagName === "P") : [],
        append(...nodes: any[]) {
          this.childNodes.push(...nodes);
        },
        replaceChildren: () => {
          throw new Error("must not replaceChildren over existing mention chip");
        },
        dispatchEvent: () => true,
      };
      return { quillEditor, paraEl };
    };

    // Case 1: Leading newline + multiple lines + blank line (AutoConnectors suffix pattern)
    const h1 = makeQuillHarness();
    setEditorElementText(
      h1.quillEditor as HTMLElement,
      "\n问题依旧存在!\n要求:\n\n撤销.306\n深入挖掘问题原因,然后修正!",
      true,
      { skipPaste: true },
    );
    expect(h1.paraEl.childNodes.some((n: any) => n.tagName === "BR")).toBe(false);
    expect(h1.quillEditor.childNodes.length).toBe(6); // chip <p> + 5 body <p>s
    expect(h1.quillEditor.childNodes[3].childNodes[0]?.tagName).toBe("BR"); // blank line -> <p><br></p>
    expect(extractEditorText(h1.quillEditor as unknown as Element)).toBe(
      "@Webcodex\n问题依旧存在!\n要求:\n\n撤销.306\n深入挖掘问题原因,然后修正!",
    );

    // Case 2: Multiline append without leading newline puts line 0 in lastPara and remaining lines in new <p>s
    const h2 = makeQuillHarness();
    setEditorElementText(h2.quillEditor as HTMLElement, " First line\nSecond line\nThird line", true, {
      skipPaste: true,
    });
    expect(h2.paraEl.childNodes.some((n: any) => n.tagName === "BR")).toBe(false);
    expect(h2.quillEditor.childNodes.length).toBe(3);
    expect(extractEditorText(h2.quillEditor as unknown as Element)).toBe("@Webcodex First line\nSecond line\nThird line");
  });

  test("v0.2.309: composerHasStagedAttachments ignores cloned uploader-file-preview inside [data-ggpp-silent-mask] on Legacy Angular input-container", () => {
    const makeNode = (tag: string, attrs: Record<string, string> = {}) => {
      const node: any = {
        tagName: tag.toUpperCase(),
        parentElement: null,
        children: [],
        getAttribute: (k: string) => attrs[k] ?? null,
        hasAttribute: (k: string) => k in attrs,
        matches: (sel: string) =>
          sel.split(",").map((s) => s.trim().toLowerCase()).some((part) => {
            if (part === "[data-ggpp-silent-mask]") return "data-ggpp-silent-mask" in attrs;
            if (part === "[data-ggpp-own]") return "data-ggpp-own" in attrs;
            return part === tag.toLowerCase();
          }),
        closest(sel: string) {
          let cur: any = this;
          while (cur) {
            if (cur.matches(sel)) return cur;
            cur = cur.parentElement;
          }
          return null;
        },
        append(child: any) {
          child.parentElement = this;
          this.children.push(child);
        },
        querySelectorAll(sel: string) {
          const out: any[] = [];
          const walk = (n: any) => {
            for (const c of n.children) {
              if (c.matches(sel)) out.push(c);
              walk(c);
            }
          };
          walk(this);
          return out;
        },
        querySelector(sel: string) {
          return this.querySelectorAll(sel)[0] ?? null;
        },
      };
      return node;
    };

    const inputContainer = makeNode("input-container");
    const realArea = makeNode("input-area-v2");
    const realPreview = makeNode("uploader-file-preview");
    realArea.append(realPreview);
    inputContainer.append(realArea);

    const silentMask = makeNode("input-area-v2", { "data-ggpp-silent-mask": "1" });
    const clonedPreview = makeNode("uploader-file-preview");
    silentMask.append(clonedPreview);
    inputContainer.append(silentMask);

    // Before real composer clears: realPreview is present -> true
    expect(composerHasStagedAttachments(inputContainer)).toBe(true);

    // After Gemini clears the real preview while [data-ggpp-silent-mask] is still mounted:
    // clonedPreview inside the frozen mask MUST be ignored so post-send loops exit immediately!
    realArea.children = [];
    expect(composerHasStagedAttachments(inputContainer)).toBe(false);
  });

  test("v0.2.317: clearComposerStagedAttachments clicks Legacy Angular icon-only close and Remove attachment buttons without clicking Upload/Send buttons", async () => {
    const { clearComposerStagedAttachments } = await import("./index");
    const { debounce } = await import("../../../../src/lib/dom");

    // Verify debounce.flush() synchronously flushes pending queue writes
    let flushedCount = 0;
    const debouncedSave = debounce(() => {
      flushedCount++;
    }, 5000);
    debouncedSave();
    expect(debouncedSave.pending()).toBe(true);
    expect(flushedCount).toBe(0);
    debouncedSave.flush();
    expect(debouncedSave.pending()).toBe(false);
    expect(flushedCount).toBe(1);

    const clickedIds: string[] = [];
    const mkBtn = (id: string, attrs: Record<string, string>, iconFont?: string) => {
      const icons = iconFont
        ? [
            {
              getAttribute: (k: string) => (k === "fonticon" || k === "data-mat-icon-name" ? iconFont : null),
            },
          ]
        : [];
      const btn: any = {
        tagName: "BUTTON",
        type: "button",
        title: attrs.title ?? "",
        textContent: attrs.text ?? "",
        getAttribute: (k: string) => attrs[k] ?? null,
        closest: (sel: string) => {
          if (
            (id === "icon-close" || id === "remove-attach" || id === "zh-remove-attach") &&
            (sel.includes("uploader-file-preview") || sel.includes(".attachment-preview-wrapper"))
          ) {
            return {};
          }
          return null;
        },
        querySelectorAll: () => icons,
        click: () => {
          clickedIds.push(id);
        },
      };
      return btn;
    };

    const uploadPlusBtn = mkBtn("upload-plus", { "aria-label": "Upload & tools" }, "plus");
    const uploadFilesBtn = mkBtn(
      "upload-files",
      { "aria-label": "Upload files", "data-test-id": "local-images-files-uploader-button" },
      "attach_file",
    );
    const sendBtn = mkBtn("send", { "aria-label": "Send message" }, "arrow_upward");
    const iconCloseBtn = mkBtn("icon-close", {}, "close");
    const removeAttachmentBtn = mkBtn("remove-attach", {
      "aria-label": "Remove attachment",
      "data-testid": "remove-attachment-button",
    });
    const zhRemoveAttachmentBtn = mkBtn("zh-remove-attach", { "aria-label": "移除附件" });

    const fakeScope: any = {
      closest: () => null,
      querySelectorAll: (sel: string) => {
        if (sel.includes("uploader-file-preview button")) {
          return [uploadPlusBtn, uploadFilesBtn, sendBtn, iconCloseBtn, removeAttachmentBtn, zhRemoveAttachmentBtn];
        }
        return [];
      },
      querySelector: () => null,
    };

    clearComposerStagedAttachments(fakeScope, null, { preferRemoveButtons: true });
    expect(clickedIds).toEqual(["icon-close", "remove-attach", "zh-remove-attach"]);
  });

  test("v0.2.339: clearComposerStagedAttachments clicks Angular <gem-icon-button><button> with missing type attribute (HTML5 default type==='submit'), skips sibling Edit button & explicit type='submit', handles poisoned filenames/locales, and purges delayed async teardown + cancelScheduledSave", async () => {
    const {
      clearComposerStagedAttachments,
      purgePersistedGeminiChatDraft,
    } = await import("./index");

    const clickedButtons: string[] = [];
    const scheduledTimers: Array<{ fn: () => void; delay: number }> = [];

    // Helper that faithfully reproduces WHATWG HTML5 §4.10.6:
    // A <button> with NO `type` attribute has `getAttribute("type") === null` AND `btn.type === "submit"`!
    const mkRealSpecButton = (opts: {
      id: string;
      explicitTypeAttr?: string | null;
      ariaLabel?: string | null;
      jslog?: string | null;
      ve?: string | null;
      gemBtnClass?: string;
      gemBtnFontIconName?: string;
      matIconName?: string;
      luminousSpanText?: string;
      inPreview?: boolean;
      onClick?: () => void;
    }) => {
      const attrs = new Map<string, string>();
      if (opts.explicitTypeAttr != null) attrs.set("type", opts.explicitTypeAttr);
      if (opts.ariaLabel != null) attrs.set("aria-label", opts.ariaLabel);
      if (opts.jslog != null) attrs.set("jslog", opts.jslog);
      if (opts.ve != null) attrs.set("data-ve", opts.ve);

      const hostGemBtn: any = opts.gemBtnClass || opts.gemBtnFontIconName
        ? {
            tagName: "GEM-ICON-BUTTON",
            classList: {
              contains: (cls: string) => (opts.gemBtnClass ?? "").split(/\s+/).includes(cls),
            },
            getAttribute: (k: string) => {
              if (k === "fonticonname") return opts.gemBtnFontIconName ?? null;
              if (k === "arialabel") return opts.ariaLabel ?? null;
              return null;
            },
          }
        : null;

      const matIcons = opts.matIconName
        ? [
            {
              tagName: "MAT-ICON",
              children: [],
              textContent: "",
              getAttribute: (k: string) =>
                k === "fonticon" || k === "data-mat-icon-name" ? opts.matIconName! : null,
            },
          ]
        : [];

      const lumSpans = opts.luminousSpanText
        ? [
            {
              tagName: "SPAN",
              children: [],
              textContent: opts.luminousSpanText,
              getAttribute: (k: string) => (k === "aria-hidden" ? "true" : null),
            },
          ]
        : [];

      const btn: any = {
        tagName: "BUTTON",
        // HTML5 missing-value default: `.type` is `"submit"` whenever `type` attribute is omitted!
        get type() {
          const attr = attrs.get("type")?.toLowerCase();
          return attr === "button" || attr === "reset" || attr === "submit" ? attr : "submit";
        },
        disabled: false,
        title: "",
        textContent: opts.luminousSpanText ?? "",
        classList: { contains: () => false },
        hasAttribute: (k: string) => attrs.has(k),
        getAttribute: (k: string) => (attrs.has(k) ? attrs.get(k)! : null),
        closest: (sel: string) => {
          if (sel === "gem-icon-button") return hostGemBtn;
          if (
            opts.inPreview !== false &&
            (sel.includes("uploader-file-preview") || sel.includes("[data-test-id='attachment-tile']"))
          ) {
            return {};
          }
          return null;
        },
        querySelectorAll: (sel: string) => {
          if (sel.includes("mat-icon")) return matIcons;
          if (sel.includes("span[aria-hidden='true']")) return lumSpans;
          return [];
        },
        click: () => {
          clickedButtons.push(opts.id);
          opts.onClick?.();
        },
      };
      return btn;
    };

    // 1. Live Angular <uploader-file-preview> with sibling Edit button + Remove button (BOTH missing `type` attr -> `.type === "submit"`!)
    let angularPreviewMounted = true;
    const ngEditBtn = mkRealSpecButton({
      id: "ng-edit",
      explicitTypeAttr: null,
      ariaLabel: "Edit image",
      jslog: "335684;track:generic_click,impression",
      gemBtnClass: "gem-attachment-edit-button",
      gemBtnFontIconName: "edit",
      matIconName: "edit",
    });
    const ngRemoveBtn = mkRealSpecButton({
      id: "ng-remove",
      explicitTypeAttr: null, // <-- NO `type` attribute in live Angular DOM!
      ariaLabel: "Remove attachment",
      jslog: "305702;track:generic_click,impression",
      gemBtnClass: "gem-attachment-close-button",
      gemBtnFontIconName: "close",
      matIconName: "close",
      onClick: () => {
        // Simulate Angular's asynchronous teardown (still mounted synchronously on click!)
      },
    });
    expect(ngRemoveBtn.type).toBe("submit");
    expect(ngRemoveBtn.getAttribute("type")).toBeNull();

    // Explicit `type="submit"` send button MUST never be clicked
    const explicitSubmitBtn = mkRealSpecButton({
      id: "explicit-submit",
      explicitTypeAttr: "submit",
      ariaLabel: "Remove attachment",
      matIconName: "close",
    });

    // 2. Neon Island poisoned filenames & multi-locale remove buttons
    const islandEditBtn = mkRealSpecButton({
      id: "island-edit",
      explicitTypeAttr: "button",
      ariaLabel: "Edit image",
      ve: "335684",
      luminousSpanText: "edit",
    });
    const islandPoisonedStructuralBtn = mkRealSpecButton({
      id: "island-poisoned-structural",
      explicitTypeAttr: "button",
      ariaLabel: "Remove edit_crop_send_stop_mic.png",
      ve: "188891",
      luminousSpanText: "close",
    });
    const islandPoisonedLabelOnlyBtn = mkRealSpecButton({
      id: "island-poisoned-label-only",
      explicitTypeAttr: "button",
      ariaLabel: "Remove edit_crop_send_stop_mic.png",
    });
    const jaLabelOnlyBtn = mkRealSpecButton({
      id: "ja-remove",
      explicitTypeAttr: "button",
      ariaLabel: "edit_stop_send.pngを削除",
    });
    const koLabelOnlyBtn = mkRealSpecButton({
      id: "ko-remove",
      explicitTypeAttr: "button",
      ariaLabel: "crop_mic.png 삭제",
    });
    const deLabelOnlyBtn = mkRealSpecButton({
      id: "de-remove",
      explicitTypeAttr: "button",
      ariaLabel: "stop_send.pdf entfernen",
    });

    const ls = new Map<string, string>([
      [
        "gemini_chat_drafts_1",
        JSON.stringify({
          c_1122334455667788: {
            textQuery: "",
            selectedFiles: [{ id: "file-1", status: "uploaded" }],
            updatedAt: 10,
          },
        }),
      ],
    ]);
    const fakeLs: any = {
      get length() {
        return ls.size;
      },
      key: (i: number) => [...ls.keys()][i] ?? null,
      getItem: (k: string) => ls.get(k) ?? null,
      setItem: (k: string, v: string) => ls.set(k, v),
    };
    let cancelledSaveCount = 0;
    const draftsCache = new Map<string, any>([
      ["c_1122334455667788", { textQuery: "", selectedFiles: [{ id: "file-1" }], updatedAt: 10 }],
    ]);
    const deletedKeys = new Set<string>();
    const rr = {
      draftsCache,
      deletedKeys,
      cancelScheduledSave: () => {
        cancelledSaveCount++;
      },
      getDraft: (k: string) => draftsCache.get(k),
      clearDraft: (k: string) => {
        draftsCache.delete(k);
        deletedKeys.add(k);
      },
      flushToStorage: () => {},
    };
    // Attachment-only `de.current` without `textQuery` or `toolMentions`
    const attOnlyDeRef = {
      current: { key: "c_1122334455667788", selectedFiles: [{ id: "file-1" }] } as any,
    };
    const fakeWin: any = {
      localStorage: fakeLs,
      location: { pathname: "/app/1122334455667788" },
      setTimeout: (fn: () => void, delay: number) => {
        scheduledTimers.push({ fn, delay });
        return scheduledTimers.length;
      },
    };
    const ed: any = {
      ownerDocument: { defaultView: fakeWin },
      closest: () => null,
      __reactFiber$1: {
        memoizedState: { memoizedState: attOnlyDeRef, next: null },
        updateQueue: { memoCache: { data: [["c_1122334455667788", new Set(), new Map(), rr]] } },
        return: null,
      },
    };

    const allButtons = [
      ngEditBtn,
      ngRemoveBtn,
      explicitSubmitBtn,
      islandEditBtn,
      islandPoisonedStructuralBtn,
      islandPoisonedLabelOnlyBtn,
      jaLabelOnlyBtn,
      koLabelOnlyBtn,
      deLabelOnlyBtn,
    ];

    const scope: any = {
      closest: () => null,
      querySelector: (sel: string) => {
        if (angularPreviewMounted && sel.includes("uploader-file-preview")) return {};
        return null;
      },
      querySelectorAll: (sel: string) => {
        if (sel.includes("uploader-file-preview button")) return allButtons;
        if (angularPreviewMounted && sel.includes("uploader-file-preview")) {
          return [{ closest: () => null }];
        }
        return [];
      },
    };

    // Synchronously right after click, Angular's preview is still mounted (`syncCleared === false`),
    // AND delayed draft purge timers are scheduled!
    const syncCleared = clearComposerStagedAttachments(scope, ed, { preferRemoveButtons: true });
    expect(syncCleared).toBe(false);
    expect(clickedButtons).toEqual([
      "ng-remove",
      "island-poisoned-structural",
      "island-poisoned-label-only",
      "ja-remove",
      "ko-remove",
      "de-remove",
    ]);
    expect(scheduledTimers.length).toBe(3);

    // Once Angular finishes tearing down `<uploader-file-preview>`, the scheduled timer purges draftsCache,
    // cancels Rr's debounced saveTimerId, clears attachment-only `de.current`, and wipes localStorage!
    angularPreviewMounted = false;
    for (const t of scheduledTimers) t.fn();
    expect(cancelledSaveCount).toBeGreaterThan(0);
    expect(draftsCache.has("c_1122334455667788")).toBe(false);
    expect(attOnlyDeRef.current).toBeNull();
    expect(JSON.parse(ls.get("gemini_chat_drafts_1")!).c_1122334455667788).toBeUndefined();

    // Direct call check for attachment-only ref clearing
    attOnlyDeRef.current = { key: "c_1122334455667788", attachments: [{ id: "file-2" }] };
    purgePersistedGeminiChatDraft(ed, "1122334455667788", { clearAttachments: true });
    expect(attOnlyDeRef.current).toBeNull();
  });
});
