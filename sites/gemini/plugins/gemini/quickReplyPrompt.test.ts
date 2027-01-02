import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  isQuickReplyInteractiveTarget,
  resolveQuickReplyClick,
} from "./quickReplyPrompt";
import {
  beginPreSendRewriteGuard,
  readRecentSendBreadcrumbs,
} from "./reloadTurnHealer";

const HERE = dirname(fileURLToPath(import.meta.url));

interface StubNodeOpts {
  tagName?: string;
  attrs?: Record<string, string>;
  classes?: string[];
  text?: string;
  disabled?: boolean;
  children?: StubEl[];
  extraProps?: Record<string, any>;
}

interface StubEl {
  nodeType: number;
  tagName: string;
  textContent: string;
  disabled: boolean;
  parentElement: StubEl | null;
  childNodes: any[];
  classList: { contains: (c: string) => boolean };
  getAttribute: (name: string) => string | null;
  setAttribute: (name: string, val: string) => void;
  removeAttribute: (name: string) => void;
  matches: (sel: string) => boolean;
  closest: (sel: string) => StubEl | null;
  querySelector: (sel: string) => StubEl | null;
  querySelectorAll: (sel: string) => StubEl[];
  [key: string]: any;
}

function splitSelectors(selList: string): string[] {
  return selList
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function matchSingleSelector(el: StubEl, single: string): boolean {
  let rem = single.trim();
  if (!rem) return false;

  // Handle simple descendant combinator `A B`
  if (rem.includes(" ")) {
    const parts = rem.split(/\s+/).filter(Boolean);
    if (!matchSingleSelector(el, parts[parts.length - 1])) return false;
    let cur = el.parentElement;
    for (let i = parts.length - 2; i >= 0; i--) {
      while (cur && !matchSingleSelector(cur, parts[i])) {
        cur = cur.parentElement;
      }
      if (!cur) return false;
      cur = cur.parentElement;
    }
    return true;
  }

  // Extract `[attr='val']` / `[attr="val"]` / `[attr]`
  const attrRe = /\[([a-zA-Z0-9_-]+)(?:=['"]?([^'"\]]*)['"]?)?\]/g;
  for (const m of rem.matchAll(attrRe)) {
    const attrName = m[1];
    const expected = m[2];
    const actual = el.getAttribute(attrName);
    if (expected === undefined) {
      if (actual === null) return false;
    } else if (actual !== expected) {
      return false;
    }
  }
  rem = rem.replace(attrRe, "");

  // Extract `#id`
  const idMatch = rem.match(/#([a-zA-Z0-9_-]+)/);
  if (idMatch) {
    if (el.getAttribute("id") !== idMatch[1]) return false;
    rem = rem.replace(/#[a-zA-Z0-9_-]+/, "");
  }

  // Extract `.class`
  const classRe = /\.([a-zA-Z0-9_-]+)/g;
  for (const m of rem.matchAll(classRe)) {
    if (!el.classList.contains(m[1])) return false;
  }
  rem = rem.replace(classRe, "").trim();

  // Remaining tag name if any
  if (rem && rem !== "*") {
    if (el.tagName.toLowerCase() !== rem.toLowerCase()) return false;
  }
  return true;
}

function makeEl(opts: StubNodeOpts = {}): StubEl {
  const attrs = new Map<string, string>(Object.entries(opts.attrs ?? {}));
  const classSet = new Set<string>(opts.classes ?? []);
  if (attrs.has("class")) {
    for (const c of (attrs.get("class") ?? "").split(/\s+/).filter(Boolean)) {
      classSet.add(c);
    }
  }
  const children = opts.children ?? [];
  const childNodes: any[] = [];
  if (opts.text !== undefined) {
    childNodes.push({ nodeType: 3, nodeValue: opts.text, textContent: opts.text });
  }
  for (const ch of children) {
    childNodes.push(ch);
  }

  const el: StubEl = {
    nodeType: 1,
    tagName: (opts.tagName ?? "DIV").toUpperCase(),
    get textContent() {
      return childNodes.map((n) => n.textContent ?? n.nodeValue ?? "").join("");
    },
    disabled: Boolean(opts.disabled),
    parentElement: null,
    childNodes,
    classList: {
      contains: (c: string) => classSet.has(c),
    },
    getAttribute: (name: string) => attrs.get(name) ?? null,
    setAttribute: (name: string, val: string) => {
      attrs.set(name, val);
    },
    removeAttribute: (name: string) => {
      attrs.delete(name);
    },
    matches(selList: string) {
      return splitSelectors(selList).some((s) => matchSingleSelector(el, s));
    },
    closest(selList: string) {
      let cur: StubEl | null = el;
      while (cur) {
        if (cur.matches(selList)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelector(selList: string) {
      return el.querySelectorAll(selList)[0] ?? null;
    },
    querySelectorAll(selList: string) {
      const out: StubEl[] = [];
      const walk = (node: StubEl) => {
        for (const ch of node.childNodes) {
          if (ch && ch.nodeType === 1) {
            if ((ch as StubEl).matches(selList)) out.push(ch as StubEl);
            walk(ch as StubEl);
          }
        }
      };
      walk(el);
      return out;
    },
    ...(opts.extraProps ?? {}),
  };

  for (const ch of children) {
    ch.parentElement = el;
  }
  for (const n of childNodes) {
    if (n.nodeType === 3) n.parentElement = el;
  }
  return el;
}

describe("quickReplyPrompt extraction across Neon Island & Legacy Angular", () => {
  const LONG_CSS_PROMPT =
    "请按核查账本开始推进纯 CSS 可修项的修复（优先修复经典滚动槽挤压 250px 右标线、无痕窗口完整隔离态、底栏 Spaces 居中与空 Favorites 坍缩、多选去紫环、分屏居中竖线、ArcTooltip 外阴影及 Ctrl+Tab 20px 圆角），在 Mac mini 实测通过后同步双端。";

  test("extracts underlying query from Neon Island single-item ElicitationsNodeView (`↪ Yes` pill without header)", () => {
    const iconSpan = makeEl({
      tagName: "SPAN",
      attrs: { "aria-hidden": "true" },
      classes: ["google-symbols"],
      text: "prompt_suggestion",
    });
    const labelSpan = makeEl({ tagName: "SPAN", text: "Yes" });
    const yesBtn = makeEl({
      tagName: "BUTTON",
      attrs: { type: "button" },
      children: [iconSpan, labelSpan],
    });
    const elicitationRoot = makeEl({
      tagName: "DIV",
      attrs: { "data-testid": "elicitation", "data-variant": "single" },
      children: [yesBtn],
      extraProps: {
        __reactFiber$island: {
          memoizedProps: { variant: "single", buttonText: "Yes", buttonIcon: "promptSuggestion" },
          return: {
            memoizedProps: { elicitations: { __id: "client:elic_1" }, isStreaming: false },
            updateQueue: {
              memoCache: {
                data: [
                  [
                    {
                      elicitationMessage: null,
                      elicitationRenderingType: "DEFAULT",
                      elicitation: [
                        {
                          label: { text: "Yes" },
                          query: LONG_CSS_PROMPT,
                          queryIntent: "GENERIC",
                        },
                      ],
                    },
                    false,
                    undefined,
                    false,
                    [{ label: "Yes", query: LONG_CSS_PROMPT, queryIntent: "GENERIC" }],
                  ],
                ],
              },
            },
            return: null,
          },
        },
      },
    });
    makeEl({
      tagName: "SECTION",
      attrs: { "data-test-id": "model-response", "data-turn-status": "settled" },
      children: [elicitationRoot],
    });

    // Click directly on the inner text/span inside `↪ Yes`
    const match = resolveQuickReplyClick(labelSpan as unknown as EventTarget);
    expect(match).not.toBeNull();
    expect(match?.kind).toBe("elicitation");
    expect(match?.label).toBe("Yes");
    expect(match?.query).toBe(LONG_CSS_PROMPT);
  });

  test("extracts underlying followUpPrompt from Neon Island FollowUpNodeView (`memoCache`, Relay store Map, and `t[6]` string slot fallback)", () => {
    const yesBtn1 = makeEl({ tagName: "BUTTON", text: "Yes" });
    const headerH3 = makeEl({ tagName: "H3", text: "是否立即按账本推进修复？" });
    const root1 = makeEl({
      tagName: "DIV",
      attrs: { "data-testid": "elicitation", "data-variant": "single" },
      children: [headerH3, yesBtn1],
      extraProps: {
        __reactFiber$island: {
          memoizedProps: {},
          return: {
            memoizedProps: { followUp: { __id: "client:fu_1" }, isStreaming: false },
            updateQueue: {
              memoCache: {
                data: [
                  [
                    null, // simulate masked fragment object at t[0]
                    undefined,
                    undefined,
                    null,
                    "是否立即按账本推进修复？", // t[4] = w
                    false,
                    LONG_CSS_PROMPT, // t[6] = T
                  ],
                ],
              },
            },
            return: null,
          },
        },
      },
    });

    const m1 = resolveQuickReplyClick(yesBtn1 as unknown as EventTarget);
    expect(m1?.kind).toBe("followUp");
    expect(m1?.query).toBe(LONG_CSS_PROMPT);

    // Relay store Map fallback via fiber context dependency
    const records = new Map<string, any>([
      [
        "client:fu_2",
        {
          followUpDisplayText: { __ref: "client:fu_2:disp" },
          followUpPrompt: { __ref: "client:fu_2:prompt" },
          queryIntent: null,
        },
      ],
      ["client:fu_2:disp", { text: "Run full test suite?" }],
      ["client:fu_2:prompt", { text: "Run bun test across all packages and fix failures." }],
    ]);
    const relayEnv = {
      getStore: () => ({
        getSource: () => ({ _records: records }),
      }),
    };
    const yesBtn2 = makeEl({ tagName: "BUTTON", text: "Yes" });
    makeEl({
      tagName: "DIV",
      attrs: { "data-testid": "elicitation", "data-variant": "single" },
      children: [yesBtn2],
      extraProps: {
        __reactFiber$island: {
          memoizedProps: { followUp: { __id: "client:fu_2" }, isStreaming: false },
          dependencies: {
            firstContext: { memoizedValue: { environment: relayEnv }, next: null },
          },
          return: null,
        },
      },
    });

    const m2 = resolveQuickReplyClick(yesBtn2 as unknown as EventTarget);
    expect(m2?.kind).toBe("followUp");
    expect(m2?.query).toBe("Run bun test across all packages and fix failures.");
    expect(root1).toBeDefined();
  });

  test("handles multi-option & compact ElicitationsNodeView with label verification and blocks system intents or streaming state", () => {
    const btnA = makeEl({
      tagName: "BUTTON",
      attrs: { "data-testid": "elicitation-chip" },
      text: "Option A",
    });
    const btnB = makeEl({
      tagName: "BUTTON",
      attrs: { "data-testid": "elicitation-chip" },
      text: "Option B",
    });
    const btnUpgrade = makeEl({
      tagName: "BUTTON",
      attrs: { "data-testid": "elicitation-chip" },
      text: "Enable Personal Context",
    });
    makeEl({
      tagName: "DIV",
      attrs: { "data-testid": "elicitation", "data-variant": "compact" },
      children: [btnA, btnB, btnUpgrade],
      extraProps: {
        __reactFiber$island: {
          memoizedProps: {
            node: {
              items: [
                { label: "Setup Business", query: "", queryIntent: "BUSINESS_HOME_CREATION" },
                { label: "Option A", query: "Execute detailed plan A" },
                { label: "Option B", query: "Execute detailed plan B" },
                {
                  label: "Enable Personal Context",
                  query: "Upgrade personal context",
                  queryIntent: "PERSONAL_CONTEXT_JIT_UPGRADE",
                },
              ],
            },
            isStreaming: false,
          },
          return: null,
        },
      },
    });

    expect(resolveQuickReplyClick(btnA as unknown as EventTarget)?.query).toBe("Execute detailed plan A");
    expect(resolveQuickReplyClick(btnB as unknown as EventTarget)?.query).toBe("Execute detailed plan B");
    // System upgrade intent must NOT be hijacked into a plain composer prompt
    expect(resolveQuickReplyClick(btnUpgrade as unknown as EventTarget)).toBeNull();

    // Streaming turn must NOT be intercepted
    const streamingBtn = makeEl({ tagName: "BUTTON", text: "Yes" });
    makeEl({
      tagName: "DIV",
      attrs: { "data-testid": "elicitation", "data-variant": "single" },
      children: [streamingBtn],
      extraProps: {
        __reactFiber$island: {
          memoizedProps: {
            node: { displayText: "Continue?", prompt: "Continue work" },
            isStreaming: true,
          },
          return: null,
        },
      },
    });
    expect(resolveQuickReplyClick(streamingBtn as unknown as EventTarget)).toBeNull();
  });

  test("survives throwing Xray intermediate fiber getters when walking up to FollowUpNodeView", () => {
    const throwingProps = new Proxy(
      {},
      {
        has() {
          throw new Error("Xray Permission denied to access property");
        },
        get() {
          throw new Error("Xray Permission denied to access property");
        },
      },
    );
    const yesBtn = makeEl({ tagName: "BUTTON", text: "Yes" });
    makeEl({
      tagName: "DIV",
      attrs: { "data-testid": "elicitation", "data-variant": "single" },
      children: [yesBtn],
      extraProps: {
        __reactFiber$island: {
          memoizedProps: throwingProps,
          return: {
            memoizedProps: {
              node: { displayText: "Proceed?", prompt: "Proceed with full audit" },
              isStreaming: false,
            },
            return: null,
          },
        },
      },
    });

    const match = resolveQuickReplyClick(yesBtn as unknown as EventTarget);
    expect(match?.kind).toBe("followUp");
    expect(match?.query).toBe("Proceed with full audit");
  });

  test("extracts Legacy Angular `<follow-up>` prompt from `__ngContext__` and rejects non-chip utility buttons in `<suggested-replies>`", () => {
    const legacyBtn = makeEl({
      tagName: "BUTTON",
      classes: ["follow-up-button"],
      text: "Yes",
    });
    makeEl({
      tagName: "FOLLOW-UP",
      classes: ["follow-up-container"],
      children: [legacyBtn],
      extraProps: {
        __ngContext__: [
          null,
          {
            followUpData: {
              displayText: "要开始同步修复吗？",
              prompt: LONG_CSS_PROMPT,
            },
          },
        ],
      },
    });

    const legacyMatch = resolveQuickReplyClick(legacyBtn as unknown as EventTarget);
    expect(legacyMatch?.kind).toBe("legacyFollowUp");
    expect(legacyMatch?.query).toBe(LONG_CSS_PROMPT);

    // Non-chip scroll/dismiss button inside `<suggested-replies>` must be ignored
    const scrollArrowBtn = makeEl({ tagName: "BUTTON", text: "Scroll right" });
    const chipBtn = makeEl({ tagName: "BUTTON", text: "继续完成第二阶段验证" });
    const replyChip = makeEl({ tagName: "REPLY-CHIP", children: [chipBtn] });
    makeEl({
      tagName: "SUGGESTED-REPLIES",
      children: [replyChip, scrollArrowBtn],
    });

    expect(isQuickReplyInteractiveTarget(scrollArrowBtn as unknown as EventTarget)).toBeNull();
    expect(resolveQuickReplyClick(scrollArrowBtn as unknown as EventTarget)).toBeNull();
    expect(resolveQuickReplyClick(chipBtn as unknown as EventTarget)?.query).toBe(
      "继续完成第二阶段验证",
    );

    // Short "Yes" `<reply-chip>` without accessible underlying query object must NOT degrade to bare "Yes"
    const bareYesBtn = makeEl({ tagName: "BUTTON", text: "Yes" });
    const bareYesChip = makeEl({ tagName: "REPLY-CHIP", children: [bareYesBtn] });
    makeEl({ tagName: "SUGGESTED-REPLIES", children: [bareYesChip] });
    expect(resolveQuickReplyClick(bareYesBtn as unknown as EventTarget)).toBeNull();
  });

  test("strictly excludes action bar, Questionnaire, Deep Research confirmation, MCP consent, dialogs, and #ggpp-layer", () => {
    for (const excludedWrapper of [
      { tagName: "DIV", attrs: { "data-testid": "chat-response-action-bar" } },
      { tagName: "SECTION", attrs: { "data-testid": "questionnaire" } },
      { tagName: "SECTION", attrs: { "data-test-id": "deep-research-confirmation" } },
      { tagName: "DIV", attrs: { "data-test-id": "artifact-entry-chip" } },
      { tagName: "DIV", attrs: { role: "dialog" } },
      { tagName: "MCP-TOOL-UI-FRAME", attrs: {} },
      { tagName: "DIV", attrs: { id: "ggpp-layer" } },
    ]) {
      const innerBtn = makeEl({ tagName: "BUTTON", text: "Yes" });
      const fakeElicitation = makeEl({
        tagName: "DIV",
        attrs: { "data-testid": "elicitation", "data-variant": "single" },
        children: [innerBtn],
        extraProps: {
          __reactFiber$island: {
            memoizedProps: { node: { displayText: "x", prompt: "should never fire" } },
          },
        },
      });
      makeEl({
        tagName: excludedWrapper.tagName,
        attrs: excludedWrapper.attrs,
        children: [fakeElicitation],
      });
      expect(isQuickReplyInteractiveTarget(innerBtn as unknown as EventTarget)).toBeNull();
      expect(resolveQuickReplyClick(innerBtn as unknown as EventTarget)).toBeNull();
    }
  });

  test("reloadTurnHealer markDispatched records quick-reply rawDraft instead of stashed composer draft", () => {
    const store = new Map<string, string>();
    const storage: Storage = {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (k: string) => store.get(k) ?? null,
      key: (i: number) => [...store.keys()][i] ?? null,
      removeItem: (k: string) => {
        store.delete(k);
      },
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };

    const now = Date.now();
    const guard = beginPreSendRewriteGuard({
      convKey: "c_abc123",
      rawDraft: "待会儿再问的未发送草稿",
      prevTopRequestId: "r_prev_1",
      prevUserCount: 2,
      win: null,
      storage,
      nowMs: now,
    });
    // Before dispatch, sessionStorage holds the stashed draft for pre-send crash recovery
    expect([...store.values()].some((v) => v.includes("待会儿再问的未发送草稿"))).toBe(true);

    // Once quick-reply dispatches, breadcrumb promptCore must track the quick-reply query, NOT the stashed draft
    guard.markDispatched(`@Webcodex\n${LONG_CSS_PROMPT}`, LONG_CSS_PROMPT);
    expect([...store.values()].some((v) => v.includes("待会儿再问的未发送草稿"))).toBe(false);
    const crumbs = readRecentSendBreadcrumbs(Date.now() + 50, storage);
    expect(crumbs.length).toBe(1);
    expect(crumbs[0].promptCore).toContain("请按核查账本开始推进纯 CSS 可修项的修复");
    expect(crumbs[0].promptCore).not.toContain("待会儿再问的未发送草稿");
  });

  test("cross-plugin source invariants hold across AutoConnectors, CustomInstructions, BetterQueue, Gemini Core, and MessageTimestamps", () => {
    const acSrc = readFileSync(resolve(HERE, "../autoConnectors/index.ts"), "utf8");
    const ciSrc = readFileSync(resolve(HERE, "../customInstructions/index.ts"), "utf8");
    const bqSrc = readFileSync(resolve(HERE, "../betterQueue/index.ts"), "utf8");
    const gmSrc = readFileSync(resolve(HERE, "./index.ts"), "utf8");
    const mtSrc = readFileSync(resolve(HERE, "../messageTimestamps/index.ts"), "utf8");

    expect(acSrc).toContain("interceptQuickReply(e)");
    expect(acSrc).toContain("shouldQueueQuickReply");
    expect(acSrc).toContain("rewriteGuard.markDispatched(expanded, rawDraft);");
    expect(ciSrc).toContain("shouldQueueQuickReply");
    expect(ciSrc).toContain("acSelected.some((c) => !hasConnectorMention(expanded, c, []))");
    expect(bqSrc).toContain("shouldQueueQuickReply:");
    expect(bqSrc).toContain("enqueueQuickReplyPrompt(");
    expect(gmSrc).toContain("const isAcOrCiDispatch = dsClick?.ggppAcSending === \"1\" || dsClick?.ggppCiSending === \"1\";");
    expect(gmSrc).toContain("snapshotAndRecordSendBreadcrumb(quickMatch.query);");
    expect(gmSrc).toContain("ensureEarlyNetBridgeInstalled();");
    expect(mtSrc).toContain("dsClick?.ggppAcSending !== \"1\" && dsClick?.ggppCiSending !== \"1\"");
  });

  test("v0.2.339 resolves Legacy Angular 18/19 production Ivy `<follow-up>` (`__ngContext__: number`) via wire-captured `batchexecute` (`hNvQHb`) `<FollowUp>` tags", async () => {
    const {
      clearQuickReplyCapturesForTest,
      parseQuickRepliesFromRpcText,
      recordQuickReplyCaptures,
    } = await import("./quickReplyPrompt");

    clearQuickReplyCapturesForTest();

    // Real-world `batchexecute?rpcids=hNvQHb` payload shape with double-escaped `\u003cFollowUp ... /\u003e`
    const expectedQueryV327 =
      "请按这 12 项 Batch-4 纯 CSS 可修清单推进 v1.0.327（WAVE-25 SB125）修复，在 Mac mini 通过真机实测与 validate_gates.py --live-mini 20 项门禁后同步双端并推送。";
    const olderQueryV326 =
      "请继续推进上一轮 v1.0.326 的验证并在完成后汇报。";

    const innerTurnOld = [
      ["r_1111222233334444", "c_19ccd96177ff5a78"],
      null,
      null,
      [
        [
          "rc_aaaa1111bbbb2222",
          [
            "上一轮已完成。\n\n<FollowUp label=\"是否立即按这 12 项清单推进 v1.0.327 修复并在 mini 实测同步？\" query=\"" +
              olderQueryV326 +
              "\" />",
          ],
        ],
      ],
    ];
    const innerTurnLatest = [
      ["r_3f75456c32c09e6e", "c_19ccd96177ff5a78"],
      null,
      null,
      [
        [
          "rc_9988776655443322",
          [
            "核查完毕。\n\n<FollowUp label=\"是否立即按这 12 项清单推进 v1.0.327 修复并在 mini 实测同步？\" query=\"" +
              expectedQueryV327 +
              "\" />\n" +
              "<ElicitationsGroup message=\"后续可选方向\">" +
              "<Elicitation label=\"仅跑 20 项门禁\" query=\"请在 Mac mini 单独执行 validate_gates.py --live-mini 20 项门禁并贴出输出\" />" +
              "</ElicitationsGroup>",
          ],
        ],
      ],
    ];
    const wrbEnvelope =
      ")]}'\n\n" +
      JSON.stringify([
        ["wrb.fr", "hNvQHb", JSON.stringify([[innerTurnOld, innerTurnLatest]]), null, null, null, "generic"],
      ]);

    const parsed = parseQuickRepliesFromRpcText(wrbEnvelope, 1_700_000_000_000);
    expect(parsed.length).toBe(3);
    expect(recordQuickReplyCaptures(parsed)).toBe(3);

    // Build production Angular 19 Ivy DOM where `__ngContext__` is a numeric LView index (`3686`)
    // and `window.ng` does NOT exist!
    const yesSpan = makeEl({ tagName: "SPAN", text: "Yes" });
    const followUpBtn = makeEl({
      tagName: "BUTTON",
      classes: ["follow-up-button"],
      children: [yesSpan],
      extraProps: { __ngContext__: 3688 },
    });
    const labelDiv = makeEl({
      tagName: "DIV",
      classes: ["follow-up-text", "gds-headline-s"],
      text: "是否立即按这 12 项清单推进 v1.0.327 修复并在 mini 实测同步？",
      extraProps: { __ngContext__: 3687 },
    });
    const containerDiv = makeEl({
      tagName: "DIV",
      classes: ["follow-up-container"],
      children: [labelDiv, followUpBtn],
      extraProps: { __ngContext__: 3686 },
    });
    const followUpEl = makeEl({
      tagName: "FOLLOW-UP",
      children: [containerDiv],
      extraProps: { __ngContext__: 3686 },
    });
    makeEl({
      tagName: "MESSAGE-CONTENT",
      attrs: { id: "message-content-id-r_3f75456c32c09e6e" },
      children: [followUpEl],
      extraProps: { __ngContext__: 3680 },
    });

    const resolved = resolveQuickReplyClick(yesSpan as unknown as EventTarget);
    expect(resolved).not.toBeNull();
    expect(resolved?.kind).toBe("legacyFollowUp");
    // Must match `r_3f75456c32c09e6e` specifically, not the older turn sharing the same label!
    expect(resolved?.query).toBe(expectedQueryV327);

    // Also verify `<reply-chip>` inside `<suggested-replies>` resolves its captured `<Elicitation>` full query!
    const chipBtn = makeEl({ tagName: "BUTTON", text: "仅跑 20 项门禁", extraProps: { __ngContext__: 3702 } });
    const replyChip = makeEl({ tagName: "REPLY-CHIP", children: [chipBtn], extraProps: { __ngContext__: 3701 } });
    const suggestedWrap = makeEl({ tagName: "SUGGESTED-REPLIES", children: [replyChip] });
    makeEl({
      tagName: "MESSAGE-CONTENT",
      attrs: { id: "message-content-id-r_3f75456c32c09e6e" },
      children: [suggestedWrap],
    });
    const resolvedChip = resolveQuickReplyClick(chipBtn as unknown as EventTarget);
    expect(resolvedChip?.kind).toBe("legacyReplyChip");
    expect(resolvedChip?.query).toBe("请在 Mac mini 单独执行 validate_gates.py --live-mini 20 项门禁并贴出输出");

    clearQuickReplyCapturesForTest();
  });
});
