import { describe, expect, it } from "bun:test";
import {
  computePillAlignOffset,
  findActiveSubagentStatus,
  formatSubagentPillCompactLabel,
  formatSubagentPillLabel,
  isGenericBackgroundLabel,
  isSubagentCompletedText,
  MAX_RECENT_SCOPES,
  resolvePillMount,
  SUBAGENT_BOT_ICON,
  parseSubagentRunningText,
} from "./index";

interface MockNode {
  tag: string;
  classes: string[];
  attrs: Record<string, string>;
  style?: Record<string, string>;
  hidden?: boolean;
  nodeType?: number;
  text?: string;
  children: MockNode[];
  parentElement: MockNode | null;
  docOrder: number;
  readonly childElementCount: number;
  readonly firstElementChild: MockNode | null;
  readonly textContent: string;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  matches(sel: string): boolean;
  closest(sel: string): MockNode | null;
  querySelectorAll(sel: string): MockNode[];
  compareDocumentPosition(other: MockNode): number;
}

function matchesSingle(node: MockNode, part: string): boolean {
  const p = part.trim();
  if (!p) return false;
  if (p.startsWith(".")) {
    return node.classes.includes(p.slice(1));
  }
  if (p.startsWith("#")) {
    return node.attrs.id === p.slice(1);
  }
  const attrContains = /^\[([^=\]]+)\*=['"]([^'"]+)['"](?:\s+i)?\]$/.exec(p);
  if (attrContains) {
    const [, attrName, needle] = attrContains;
    const val = attrName === "class" ? node.classes.join(" ") : (node.attrs[attrName] ?? "");
    return val.toLowerCase().includes(needle.toLowerCase());
  }
  const attrExact = /^\[([^=\]]+)=['"]([^'"]+)['"](?:\s+i)?\]$/.exec(p);
  if (attrExact) {
    const [, attrName, expected] = attrExact;
    const val = attrName === "class" ? node.classes.join(" ") : (node.attrs[attrName] ?? "");
    return val.toLowerCase() === expected.toLowerCase();
  }
  const attrPresence = /^\[([^=\]]+)\]$/.exec(p);
  if (attrPresence) {
    return attrPresence[1] in node.attrs;
  }
  return node.tag.toLowerCase() === p.toLowerCase();
}

function matchesSelector(node: MockNode, selector: string): boolean {
  return selector.split(",").some((part) => matchesSingle(node, part));
}

function createNode(
  tag: string,
  opts: {
    classes?: string[];
    attrs?: Record<string, string>;
    style?: Record<string, string>;
    hidden?: boolean;
    nodeType?: number;
    text?: string;
    children?: MockNode[];
  } = {},
): MockNode {
  const node: MockNode = {
    tag,
    classes: opts.classes ?? [],
    attrs: opts.attrs ?? {},
    style: opts.style,
    hidden: opts.hidden,
    nodeType: opts.nodeType,
    text: opts.text,
    children: opts.children ?? [],
    parentElement: null,
    docOrder: 0,
    get childElementCount() {
      return this.children.length;
    },
    get firstElementChild() {
      return this.children[0] ?? null;
    },
    getAttribute(name: string) {
      return name in this.attrs ? this.attrs[name] : null;
    },
    hasAttribute(name: string) {
      return name in this.attrs;
    },
    get textContent() {
      if (this.children.length === 0) return this.text ?? "";
      return (this.text ?? "") + this.children.map((c) => c.textContent).join(" ");
    },
    matches(sel: string) {
      return matchesSelector(this, sel);
    },
    closest(sel: string) {
      let cur: MockNode | null = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll(sel: string) {
      const out: MockNode[] = [];
      const walk = (n: MockNode) => {
        for (const c of n.children) {
          if (c.matches(sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
    compareDocumentPosition(other: MockNode) {
      if (this === other) return 0;
      if (this.docOrder < other.docOrder) return 4; // DOCUMENT_POSITION_FOLLOWING
      return 2; // DOCUMENT_POSITION_PRECEDING
    },
  };
  for (const child of node.children) {
    child.parentElement = node;
  }
  return node;
}

function finalizeTree(root: MockNode): MockNode {
  let order = 0;
  const walk = (n: MockNode, parent: MockNode | null) => {
    n.parentElement = parent;
    n.docOrder = ++order;
    for (const c of n.children) {
      walk(c, n);
    }
  };
  walk(root, null);
  return root;
}

describe("parseSubagentRunningText", () => {
  it("parses English partial, plural, and singular running counts", () => {
    expect(parseSubagentRunningText("1 of 2 subagents running")).toEqual({ running: 1, total: 2 });
    expect(parseSubagentRunningText("1/2 subagents running")).toEqual({ running: 1, total: 2 });
    expect(parseSubagentRunningText("2 subagents running")).toEqual({ running: 2 });
    expect(parseSubagentRunningText("1 subagent running")).toEqual({ running: 1 });
    expect(parseSubagentRunningText("  3 of 5 Subagents Running  ")).toEqual({ running: 3, total: 5 });
  });

  it("parses Chinese partial, plural, singular, and bare running labels", () => {
    expect(parseSubagentRunningText("1/2 个子代理正在运行")).toEqual({ running: 1, total: 2 });
    expect(parseSubagentRunningText("1/2 个子代理运行中")).toEqual({ running: 1, total: 2 });
    expect(parseSubagentRunningText("2 个子代理中有 1 个正在运行")).toEqual({ running: 1, total: 2 });
    expect(parseSubagentRunningText("2 个子代理正在运行")).toEqual({ running: 2 });
    expect(parseSubagentRunningText("1 个子代理运行中")).toEqual({ running: 1 });
    expect(parseSubagentRunningText("子代理运行中")).toEqual({ running: 1 });
  });

  it("returns null for zero running, completed status, empty strings, or long paragraphs", () => {
    expect(parseSubagentRunningText("0 of 2 subagents running")).toBeNull();
    expect(parseSubagentRunningText("0/2 subagents running")).toBeNull();
    expect(parseSubagentRunningText("0 subagents running")).toBeNull();
    expect(parseSubagentRunningText("0/2 个子代理正在运行")).toBeNull();
    expect(parseSubagentRunningText("2 个子代理中有 0 个正在运行")).toBeNull();
    expect(parseSubagentRunningText("0 个子代理运行中")).toBeNull();
    expect(parseSubagentRunningText("2 of 2 subagents completed")).toBeNull();
    expect(parseSubagentRunningText("2/2 subagents completed")).toBeNull();
    expect(parseSubagentRunningText("3 of 2 subagents completed")).toBeNull();
    expect(parseSubagentRunningText("2/2 个子代理已完成")).toBeNull();
    expect(parseSubagentRunningText("2 个子代理已完成")).toBeNull();
    expect(parseSubagentRunningText("")).toBeNull();
    expect(parseSubagentRunningText(null)).toBeNull();
    expect(parseSubagentRunningText(undefined)).toBeNull();

    const longParagraph =
      "This is a very long explanatory paragraph mentioning 2 subagents running in the middle of prose that exceeds eighty characters.";
    expect(longParagraph.length).toBeGreaterThan(80);
    expect(parseSubagentRunningText(longParagraph)).toBeNull();
  });

  it("parses partial-completion text while remaining subagents are still running", () => {
    expect(parseSubagentRunningText("1 of 3 subagents completed")).toEqual({ running: 2, total: 3 });
    expect(parseSubagentRunningText("1/3 subagents completed")).toEqual({ running: 2, total: 3 });
    expect(parseSubagentRunningText("0 of 3 subagents completed")).toEqual({ running: 3, total: 3 });
    expect(parseSubagentRunningText("1/3 个子代理已完成")).toEqual({ running: 2, total: 3 });
    expect(parseSubagentRunningText("3 个子代理中有 1 个已完成")).toEqual({ running: 2, total: 3 });
  });
});

describe("formatSubagentPillLabel", () => {
  it("formats English labels with and without total", () => {
    expect(formatSubagentPillLabel({ running: 1, total: 2 }, false)).toBe("1/2 subagents running");
    expect(formatSubagentPillLabel({ running: 1 }, false)).toBe("1 subagent running");
    expect(formatSubagentPillLabel({ running: 3 }, false)).toBe("3 subagents running");
  });

  it("formats Chinese labels with and without total", () => {
    expect(formatSubagentPillLabel({ running: 1, total: 2 }, true)).toBe("1/2 个子代理运行中");
    expect(formatSubagentPillLabel({ running: 1 }, true)).toBe("1 个子代理运行中");
    expect(formatSubagentPillLabel({ running: 3 }, true)).toBe("3 个子代理运行中");
  });
});

describe("findActiveSubagentStatus", () => {
  it("detects partial completion in responses[N-2] when responses[N-1] is a synthetic continuation", () => {
    const runningStatusSpan = createNode("span", { text: "1 of 2 subagents running" });
    const root = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "Run two parallel research tasks" }),
              createNode("model-response", {
                children: [
                  createNode("div", {
                    classes: ["subagent-status"],
                    children: [runningStatusSpan],
                  }),
                ],
              }),
            ],
          }),
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "" }), // synthetic empty wakeup turn
              createNode("model-response", {
                children: [
                  createNode("div", { text: "Gemini initiated the subagent execution process." }),
                ],
              }),
            ],
          }),
        ],
      }),
    );

    const status = findActiveSubagentStatus(root as unknown as ParentNode);
    expect(status).not.toBeNull();
    expect(status?.running).toBe(1);
    expect(status?.total).toBe(2);
    expect(status?.sourceEl).toBe(runningStatusSpan as unknown as HTMLElement);
  });

  it("keeps detecting running subagents from an earlier turn after a follow-up user message", () => {
    const runningStatusSpan = createNode("span", { text: "3 subagents running" });
    const root = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "First question launching subagents" }),
              createNode("model-response", {
                children: [
                  createNode("div", {
                    classes: ["subagent-status"],
                    children: [runningStatusSpan],
                  }),
                ],
              }),
            ],
          }),
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "发现问题: computer 怎么也被放入右边栏了?" }),
              createNode("model-response", {
                children: [
                  createNode("div", { text: "Thinking it through..." }),
                ],
              }),
            ],
          }),
        ],
      }),
    );

    const status = findActiveSubagentStatus(root as unknown as ParentNode);
    expect(status).not.toBeNull();
    expect(status?.running).toBe(3);
    expect(status?.total).toBeUndefined();
    expect(status?.sourceEl).toBe(runningStatusSpan as unknown as HTMLElement);
    expect(formatSubagentPillLabel(status!, false)).toBe("3 subagents running");
  });

  it("returns null when an earlier turn's subagents are completed and the follow-up turn has none", () => {
    const root = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "First question" }),
              createNode("model-response", {
                children: [
                  createNode("span", { text: "3 of 3 subagents completed" }),
                ],
              }),
            ],
          }),
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "Second question" }),
              createNode("model-response", {
                children: [
                  createNode("div", { text: "All done with the second answer." }),
                ],
              }),
            ],
          }),
        ],
      }),
    );

    expect(findActiveSubagentStatus(root as unknown as ParentNode)).toBeNull();
  });

  it("aggregates running subagents across multiple turns and omits total when mixed", () => {
    const turn1Span = createNode("span", { text: "3 subagents running" });
    const turn2Span = createNode("span", { text: "1 of 2 subagents running" });
    const root = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "Turn 1" }),
              createNode("model-response", { children: [turn1Span] }),
            ],
          }),
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "Turn 2" }),
              createNode("model-response", { children: [turn2Span] }),
            ],
          }),
        ],
      }),
    );

    const status = findActiveSubagentStatus(root as unknown as ParentNode);
    expect(status).not.toBeNull();
    expect(status?.running).toBe(4);
    expect(status?.total).toBeUndefined();
    expect(status?.sourceEl).toBe(turn2Span as unknown as HTMLElement);
    expect(formatSubagentPillLabel(status!, false)).toBe("4 subagents running");
  });

  it("aggregates concurrent running subagents across 3+ consecutive turns including after follow-up turns", () => {
    const turn1Span = createNode("span", { text: "4 subagents running" });
    const turn2Span = createNode("span", { text: "1 subagent running" });
    const turn3Span = createNode("span", { text: "1 subagent running" });
    const root = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "Launch 4 parallel tasks" }),
              createNode("model-response", {
                children: [
                  createNode("div", {
                    classes: ["subagent-status"],
                    children: [turn1Span],
                  }),
                ],
              }),
            ],
          }),
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "Launch another task" }),
              createNode("model-response", {
                children: [
                  createNode("div", {
                    classes: ["subagent-status"],
                    children: [turn2Span],
                  }),
                ],
              }),
            ],
          }),
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "Launch one more task" }),
              createNode("model-response", {
                children: [
                  createNode("div", {
                    classes: ["subagent-status"],
                    children: [turn3Span],
                  }),
                ],
              }),
            ],
          }),
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "Quick follow-up question" }),
              createNode("model-response", {
                children: [createNode("div", { text: "Sure, here is a quick reply." })],
              }),
            ],
          }),
        ],
      }),
    );

    const status = findActiveSubagentStatus(root as unknown as ParentNode);
    expect(status).not.toBeNull();
    expect(status?.running).toBe(6);
    expect(status?.total).toBeUndefined();
    expect(status?.sourceEl).toBe(turn3Span as unknown as HTMLElement);
    expect(formatSubagentPillLabel(status!, false)).toBe("6 subagents running");
    expect(formatSubagentPillCompactLabel(status!, false)).toBe("6 subagents");
  });

  it("sums both running and total when all active turns report explicit totals", () => {
    const turn1Span = createNode("span", { text: "2 of 4 subagents running" });
    const turn2Span = createNode("span", { text: "1 of 2 subagents running" });
    const root = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "Batch 1" }),
              createNode("model-response", { children: [turn1Span] }),
            ],
          }),
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "Batch 2" }),
              createNode("model-response", { children: [turn2Span] }),
            ],
          }),
        ],
      }),
    );

    const status = findActiveSubagentStatus(root as unknown as ParentNode);
    expect(status).not.toBeNull();
    expect(status?.running).toBe(3);
    expect(status?.total).toBe(6);
    expect(status?.sourceEl).toBe(turn2Span as unknown as HTMLElement);
    expect(formatSubagentPillLabel(status!, false)).toBe("3/6 subagents running");
  });

  it("filters out completed turns while still aggregating remaining running turns", () => {
    const turn1Span = createNode("span", { text: "4 subagents running" });
    const turn3Span = createNode("span", { text: "1 subagent running" });
    const root = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "Turn 1 still running" }),
              createNode("model-response", { children: [turn1Span] }),
            ],
          }),
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "Turn 2 finished" }),
              createNode("model-response", {
                children: [
                  createNode("span", { text: "All subagents completed" }),
                  createNode("span", { text: "2 subagents running" }),
                ],
              }),
            ],
          }),
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "Turn 3 still running" }),
              createNode("model-response", { children: [turn3Span] }),
            ],
          }),
        ],
      }),
    );

    const status = findActiveSubagentStatus(root as unknown as ParentNode);
    expect(status).not.toBeNull();
    expect(status?.running).toBe(5);
    expect(status?.total).toBeUndefined();
    expect(status?.sourceEl).toBe(turn3Span as unknown as HTMLElement);
  });

  it("ignores running text inside user-query prompts and #ggpp-layer", () => {
    const root = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", {
                children: [createNode("span", { text: "3 subagents running" })],
              }),
              createNode("model-response", {
                children: [
                  createNode("div", {
                    attrs: { id: "ggpp-layer" },
                    children: [createNode("span", { text: "2 subagents running" })],
                  }),
                  createNode("div", { text: "Done." }),
                ],
              }),
            ],
          }),
        ],
      }),
    );

    expect(findActiveSubagentStatus(root as unknown as ParentNode)).toBeNull();
  });

  it("aggregates across recent model-response scopes when no user-query exists", () => {
    const activeSpan = createNode("span", { text: "2 个子代理正在运行" });
    const root = finalizeTree(
      createNode("div", {
        children: [
          createNode("model-response", {
            children: [createNode("span", { text: "3 subagents running" })],
          }),
          createNode("model-response", {
            children: [createNode("div", { text: "Response 2" })],
          }),
          createNode("model-response", {
            children: [activeSpan],
          }),
          createNode("model-response", {
            children: [createNode("div", { text: "Response 4" })],
          }),
        ],
      }),
    );

    const status = findActiveSubagentStatus(root as unknown as ParentNode);
    expect(status).not.toBeNull();
    expect(status?.running).toBe(5);
    expect(status?.total).toBeUndefined();
    expect(status?.sourceEl).toBe(activeSpan as unknown as HTMLElement);
  });

  it("ignores GG++ own pill nodes so it never self-detects", () => {
    const root = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "Check status" }),
              createNode("model-response", {
                children: [
                  createNode("div", {
                    classes: ["ggpp-subagent-pill-wrap"],
                    attrs: { "data-ggpp-own": "" },
                    children: [
                      createNode("button", {
                        classes: ["ggpp-subagent-pill"],
                        children: [createNode("span", { text: "1/2 subagents running" })],
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    );

    expect(findActiveSubagentStatus(root as unknown as ParentNode)).toBeNull();
  });
});

describe("formatSubagentPillCompactLabel & SUBAGENT_BOT_ICON", () => {
  it("formats compact capsule labels for English and Chinese", () => {
    expect(formatSubagentPillCompactLabel({ running: 3 }, false)).toBe("3 subagents");
    expect(formatSubagentPillCompactLabel({ running: 1 }, false)).toBe("1 subagent");
    expect(formatSubagentPillCompactLabel({ running: 1, total: 2 }, false)).toBe("1/2 subagents");
    expect(formatSubagentPillCompactLabel({ running: 3 }, true)).toBe("3 子代理");
    expect(formatSubagentPillCompactLabel({ running: 1, total: 2 }, true)).toBe("1/2 子代理");
    expect(SUBAGENT_BOT_ICON.length).toBeGreaterThanOrEqual(4);
  });
});

describe("resolvePillMount & computePillAlignOffset", () => {
  function makeMockEl(
    name: string,
    rect?: { left: number; width: number },
    selectorMap?: Record<string, HTMLElement | null>,
  ): HTMLElement {
    return {
      id: name,
      getBoundingClientRect: () => ({
        left: rect?.left ?? 0,
        width: rect?.width ?? 0,
        top: 0,
        right: (rect?.left ?? 0) + (rect?.width ?? 0),
        bottom: 48,
        height: 48,
        x: rect?.left ?? 0,
        y: 0,
        toJSON: () => ({}),
      }),
      querySelector: (sel: string) => selectorMap?.[sel] ?? null,
    } as unknown as HTMLElement;
  }

  it("mounts before .input-area-container and aligns to the visible input-area-v2 .input-area pill", () => {
    const areaContainer = makeMockEl("input-area-container", { left: 0, width: 1200 });
    const inputAreaV2 = makeMockEl("input-area-v2", { left: 0, width: 1200 });
    const innerPill = makeMockEl("input-area", { left: 220, width: 760 });
    const composer = makeMockEl("input-container", { left: 0, width: 1200 }, {
      ".input-area-container": areaContainer,
      "input-area-v2": inputAreaV2,
      "input-area-v2 .input-area": innerPill,
    });

    const mount = resolvePillMount(composer);
    expect(mount.beforeEl).toBe(areaContainer);
    expect(mount.alignRef).toBe(innerPill);
    expect(
      computePillAlignOffset(
        { left: 0, width: 1200 },
        mount.alignRef.getBoundingClientRect(),
      ),
    ).toBe(220);
  });

  it("skips zero-width hidden .input-area and aligns to visible fieldset fallback", () => {
    const inputAreaV2 = makeMockEl("input-area-v2", { left: 0, width: 1000 });
    const hiddenInputArea = makeMockEl("hidden-input-area", { left: 0, width: 0 });
    const visibleFieldset = makeMockEl("fieldset", { left: 260, width: 480 });
    const composer = makeMockEl("input-container", { left: 0, width: 1000 }, {
      "input-area-v2": inputAreaV2,
      "input-area-v2 .input-area": hiddenInputArea,
      "input-area-v2 fieldset": visibleFieldset,
    });

    const mount = resolvePillMount(composer);
    expect(mount.beforeEl).toBe(inputAreaV2);
    expect(mount.alignRef).toBe(visibleFieldset);
    expect(
      computePillAlignOffset(
        { left: 0, width: 1000 },
        mount.alignRef.getBoundingClientRect(),
      ),
    ).toBe(260);
  });

  it("falls back to first matching element or composer when layout rects are zero", () => {
    const textField = makeMockEl("text-input-field", { left: 0, width: 0 });
    const composer = makeMockEl("input-container", { left: 0, width: 0 }, {
      ".text-input-field": textField,
    });
    expect(resolvePillMount(composer)).toEqual({
      beforeEl: null,
      alignRef: textField,
    });

    const bareComposer = makeMockEl("bare-composer", { left: 0, width: 0 }, {});
    expect(resolvePillMount(bareComposer)).toEqual({
      beforeEl: null,
      alignRef: bareComposer,
    });
  });

  it("returns 0 offset when already aligned, negative, zero-width, or out-of-bounds", () => {
    expect(computePillAlignOffset({ left: 120, width: 760 }, { left: 120, width: 760 })).toBe(0);
    expect(computePillAlignOffset({ left: 200, width: 760 }, { left: 120, width: 760 })).toBe(0);
    expect(computePillAlignOffset({ left: 0, width: 0 }, { left: 220, width: 760 })).toBe(0);
    expect(computePillAlignOffset({ left: 0, width: 1200 }, { left: 220, width: 0 })).toBe(0);
    expect(computePillAlignOffset({ left: 0, width: 500 }, { left: 600, width: 300 })).toBe(0);
    expect(computePillAlignOffset(null, { left: 220, width: 760 })).toBe(0);
    expect(computePillAlignOffset({ left: 10.2, width: 1000 }, { left: 250.6, width: 500 })).toBe(240);
  });

  it("v0.2.276: hoists beforeEl on Neon Island [data-chat-composer-dock] and steps above .ggpp-q-slot so SubagentPill sits above BetterQueue", async () => {
    const { resolveQueueMount } = await import("../betterQueue/index");
    const makeDockNode = (name: string, cls = "") => {
      const node: Record<string, unknown> = {
        id: name,
        className: cls,
        children: [] as unknown[],
        parentElement: null as unknown,
        previousElementSibling: null as unknown,
        nextElementSibling: null as unknown,
        classList: {
          contains: (t: string) => cls.split(/\s+/).includes(t),
        },
        matches: (sel: string) => sel === "[data-chat-composer-dock]" && name === "dock",
        getBoundingClientRect: () => ({
          left: name === "form" ? 200 : 0,
          width: name === "form" ? 760 : 1160,
          top: 0,
          right: name === "form" ? 960 : 1160,
          bottom: 48,
          height: 48,
          x: name === "form" ? 200 : 0,
          y: 0,
          toJSON: () => ({}),
        }),
      };
      const syncSibs = (parent: { children: Record<string, unknown>[] }) => {
        for (let i = 0; i < parent.children.length; i++) {
          parent.children[i].parentElement = parent;
          parent.children[i].previousElementSibling = parent.children[i - 1] ?? null;
          parent.children[i].nextElementSibling = parent.children[i + 1] ?? null;
        }
      };
      node.append = (...kids: Record<string, unknown>[]) => {
        for (const k of kids) (node.children as Record<string, unknown>[]).push(k);
        syncSibs(node as unknown as { children: Record<string, unknown>[] });
      };
      node.before = (inserted: Record<string, unknown>) => {
        const p = node.parentElement as { children: Record<string, unknown>[] } | null;
        if (!p) return;
        const oldIdx = p.children.indexOf(inserted);
        if (oldIdx >= 0) p.children.splice(oldIdx, 1);
        const idx = p.children.indexOf(node);
        p.children.splice(idx, 0, inserted);
        syncSibs(p);
      };
      return node as unknown as HTMLElement & { children: HTMLElement[]; append: (...n: HTMLElement[]) => void };
    };

    const dock = makeDockNode("dock");
    const formWrapper = makeDockNode("formWrapper");
    const form = makeDockNode("form");
    formWrapper.append(form);
    dock.append(formWrapper);
    (dock as unknown as { querySelector: (s: string) => HTMLElement | null }).querySelector = (sel: string) => {
      if (sel === "form" || sel === "[data-chat-composer-dock] form") return form;
      return null;
    };

    // Order A: BetterQueue mounts .ggpp-q-slot first, then SubagentPill mounts .ggpp-subagent-pill-wrap
    const qSlot = makeDockNode("qSlot", "ggpp-q-slot");
    const pillWrap = makeDockNode("pillWrap", "ggpp-subagent-pill-wrap");
    const qTarget1 = resolveQueueMount(dock);
    expect(qTarget1.beforeEl).toBe(formWrapper);
    qTarget1.beforeEl!.before(qSlot);

    const pTarget1 = resolvePillMount(dock);
    expect(pTarget1.beforeEl).toBe(qSlot);
    expect(pTarget1.alignRef).toBe(form);
    pTarget1.beforeEl!.before(pillWrap);
    expect(dock.children.map((c) => c.id)).toEqual(["pillWrap", "qSlot", "formWrapper"]);

    // Order B: SubagentPill mounts first, then BetterQueue mounts .ggpp-q-slot -> identical fixed point!
    const dock2 = makeDockNode("dock");
    const formWrapper2 = makeDockNode("formWrapper");
    const form2 = makeDockNode("form");
    formWrapper2.append(form2);
    dock2.append(formWrapper2);
    (dock2 as unknown as { querySelector: (s: string) => HTMLElement | null }).querySelector = (sel: string) => {
      if (sel === "form" || sel === "[data-chat-composer-dock] form") return form2;
      return null;
    };
    const pillWrap2 = makeDockNode("pillWrap", "ggpp-subagent-pill-wrap");
    const qSlot2 = makeDockNode("qSlot", "ggpp-q-slot");
    resolvePillMount(dock2).beforeEl!.before(pillWrap2);
    resolveQueueMount(dock2).beforeEl!.before(qSlot2);
    expect(dock2.children.map((c) => c.id)).toEqual(["pillWrap", "qSlot", "formWrapper"]);
  });
});

describe("findActiveSubagentStatus ignores reply markdown prose", () => {
  it("does not match subagent running text inside message-content or .markdown", () => {
    const proseEl = {
      tagName: "SPAN",
      childElementCount: 0,
      textContent: "3 subagents running",
      closest: (sel: string) => (sel.includes("message-content") ? {} : null),
    };
    const fakeResp = {
      closest: () => null,
      querySelectorAll: () => [proseEl],
    };
    const fakeRoot = {
      querySelectorAll: (sel: string) => (sel === "model-response" ? [fakeResp] : []),
    } as unknown as ParentNode;

    expect(findActiveSubagentStatus(fakeRoot)).toBeNull();
  });
});

describe("parseSubagentRunningText Traditional Chinese support", () => {
  it("parses zh-TW running and partial-completion subagent labels", () => {
    expect(parseSubagentRunningText("2/3 個子代理程式執行中")).toEqual({ running: 2, total: 3 });
    expect(parseSubagentRunningText("3 個子代理中有 1 個正在執行")).toEqual({ running: 1, total: 3 });
    expect(parseSubagentRunningText("2 個子代理運行中")).toEqual({ running: 2 });
    expect(parseSubagentRunningText("子代理程式正在執行")).toEqual({ running: 1 });
    expect(parseSubagentRunningText("1/3 個子代理程式已完成")).toEqual({ running: 2, total: 3 });
    expect(parseSubagentRunningText("3/3 個子代理程式已完成")).toBeNull();
  });
});


describe("parseSubagentRunningText background/parallel task labels", () => {
  it("recognizes Running tasks in parallel and Working in the background", () => {
    expect(parseSubagentRunningText("Running tasks in parallel")).toEqual({ running: 1 });
    expect(parseSubagentRunningText("Working in the background")).toEqual({ running: 1 });
    expect(parseSubagentRunningText("Background tasks running")).toEqual({ running: 1 });
    expect(parseSubagentRunningText("正在并行运行任务")).toEqual({ running: 1 });
    expect(parseSubagentRunningText("并行执行中")).toEqual({ running: 1 });
    expect(parseSubagentRunningText("后台任务运行中")).toEqual({ running: 1 });
    expect(parseSubagentRunningText("正在后台处理")).toEqual({ running: 1 });
  });
});


describe("subagentPill false-positive regressions", () => {
  it("rejects prose sentences, negation, and past-tense text mentioning subagents or background work", () => {
    expect(parseSubagentRunningText("Fix 1 subagent running bug")).toBeNull();
    expect(parseSubagentRunningText("Why does 1 subagent running stay visible?")).toBeNull();
    expect(parseSubagentRunningText("Stopped working in the background")).toBeNull();
    expect(parseSubagentRunningText("Finished running tasks in parallel")).toBeNull();
    expect(parseSubagentRunningText("No longer working in the background")).toBeNull();
    expect(parseSubagentRunningText("子代理运行中 bug 排查")).toBeNull();
    expect(parseSubagentRunningText("已停止后台任务运行中")).toBeNull();

    // Still accepts clean status labels with optional leading bullet / trailing ellipsis
    expect(parseSubagentRunningText("• 2 subagents running...")).toEqual({ running: 2 });
    expect(parseSubagentRunningText("Running tasks in parallel...")).toEqual({ running: 1 });
    expect(parseSubagentRunningText("Working in the background…")).toEqual({ running: 1 });
  });

  it("classifies completion banners and generic background labels accurately", () => {
    expect(isSubagentCompletedText("All subagents completed")).toBe(true);
    expect(isSubagentCompletedText("3 of 3 subagents completed")).toBe(true);
    expect(isSubagentCompletedText("0 subagents running")).toBe(true);
    expect(isSubagentCompletedText("所有子代理已完成")).toBe(true);
    expect(isSubagentCompletedText("2/2 个子代理已完成")).toBe(true);
    expect(isSubagentCompletedText("1 of 3 subagents completed")).toBe(false);
    expect(isSubagentCompletedText("2 subagents running")).toBe(false);

    expect(isGenericBackgroundLabel("Running tasks in parallel")).toBe(true);
    expect(isGenericBackgroundLabel("Working in the background")).toBe(true);
    expect(isGenericBackgroundLabel("后台任务运行中")).toBe(true);
    expect(isGenericBackgroundLabel("2 subagents running")).toBe(false);
  });

  it("suppresses stale running/background labels when the same turn already has a completion banner", () => {
    const root = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "Run research" }),
              createNode("model-response", {
                children: [
                  createNode("div", {
                    classes: ["subagent-card"],
                    children: [
                      createNode("div", { text: "All subagents completed" }),
                      createNode("div", {
                        children: [createNode("span", { text: "Working in the background" })],
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    );

    expect(findActiveSubagentStatus(root as unknown as ParentNode)).toBeNull();
  });

  it("ignores generic background/parallel labels in finalized Classic and Island UI turns without a spinner", () => {
    const classicFinalized = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "Compare options" }),
              createNode("model-response", {
                children: [
                  createNode("div", {
                    children: [createNode("span", { text: "Running tasks in parallel" })],
                  }),
                  createNode("message-actions", { text: "Copy" }),
                ],
              }),
            ],
          }),
        ],
      }),
    );
    expect(findActiveSubagentStatus(classicFinalized as unknown as ParentNode)).toBeNull();

    const islandFinalized = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            attrs: { "data-testid": "latest-turn-exchange" },
            children: [
              createNode("div", {
                attrs: { "data-test-id": "model-response" },
                children: [
                  createNode("div", {
                    attrs: { "data-testid": "spark-thinking-steps" },
                    children: [
                      createNode("button", {
                        attrs: { "data-testid": "spark-thinking-steps-header" },
                        text: "Working in the background",
                      }),
                    ],
                  }),
                  createNode("div", {
                    attrs: { "data-testid": "chat-response-action-bar" },
                    text: "Copy",
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    );
    expect(
      findActiveSubagentStatus(islandFinalized as unknown as ParentNode, {
        modelSel: "[data-test-id='model-response']",
        turnSel: "[data-testid='latest-turn-exchange']",
      }),
    ).toBeNull();

    // When a visible progress spinner is present (still actively running), it IS detected
    const activeHeader = createNode("button", {
      attrs: { "data-testid": "spark-thinking-steps-header" },
      text: "Working in the background",
    });
    const islandActiveWithSpinner = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            attrs: { "data-testid": "latest-turn-exchange" },
            children: [
              createNode("div", {
                attrs: { "data-test-id": "model-response" },
                children: [
                  createNode("div", {
                    attrs: { "data-testid": "spark-thinking-steps" },
                    children: [
                      activeHeader,
                      createNode("div", { attrs: { role: "progressbar" } }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    );
    const active = findActiveSubagentStatus(islandActiveWithSpinner as unknown as ParentNode, {
      modelSel: "[data-test-id='model-response']",
      turnSel: "[data-testid='latest-turn-exchange']",
    });
    expect(active?.running).toBe(1);
    expect(active?.sourceEl).toBe(activeHeader as unknown as HTMLElement);

    // Explicitly idle (isGenerating: false) without a spinner rejects generic background labels
    const unfinalizedIdle = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("model-response", {
                children: [createNode("span", { text: "后台任务运行中" })],
              }),
            ],
          }),
        ],
      }),
    );
    expect(
      findActiveSubagentStatus(unfinalizedIdle as unknown as ParentNode, { isGenerating: false }),
    ).toBeNull();
  });

  it("ignores Island UI user prompt bubbles and expanded thinking-step body prose", () => {
    const root = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            attrs: { "data-testid": "latest-turn-exchange" },
            children: [
              createNode("div", {
                attrs: { "data-testid": "user-prompt-bubble" },
                children: [
                  createNode("div", {
                    attrs: { "data-testid": "user-prompt-content" },
                    children: [createNode("span", { text: "1 subagent running" })],
                  }),
                ],
              }),
              createNode("div", {
                attrs: { "data-test-id": "model-response" },
                children: [
                  createNode("div", {
                    attrs: { "data-testid": "spark-thinking-steps" },
                    children: [
                      createNode("button", {
                        attrs: { "data-testid": "spark-thinking-steps-header" },
                        text: "Thought for 3 seconds",
                      }),
                      createNode("div", {
                        children: [
                          createNode("span", { text: "1 subagent running" }),
                          createNode("div", { text: "Working in the background" }),
                        ],
                      }),
                    ],
                  }),
                  createNode("div", {
                    children: [
                      createNode("p", { children: [createNode("span", { text: "1 subagent running" })] }),
                      createNode("li", { children: [createNode("span", { text: "Working in the background" })] }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    );

    expect(
      findActiveSubagentStatus(root as unknown as ParentNode, {
        modelSel: "[data-test-id='model-response']",
        turnSel: "[data-testid='latest-turn-exchange']",
      }),
    ).toBeNull();
  });

  it("ignores hidden, aria-hidden, sr-only, and inline display:none / opacity:0 status nodes", () => {
    const root = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("model-response", {
                children: [
                  createNode("span", { attrs: { "aria-hidden": "true" }, text: "1 subagent running" }),
                  createNode("span", { attrs: { hidden: "" }, text: "1 subagent running" }),
                  createNode("span", { classes: ["sr-only"], text: "1 subagent running" }),
                  createNode("span", { classes: ["cdk-visually-hidden"], text: "1 subagent running" }),
                  createNode("span", { style: { display: "none" }, text: "1 subagent running" }),
                  createNode("span", { style: { opacity: "0" }, text: "1 subagent running" }),
                  createNode("span", { style: { visibility: "hidden" }, text: "1 subagent running" }),
                ],
              }),
            ],
          }),
        ],
      }),
    );

    expect(findActiveSubagentStatus(root as unknown as ParentNode)).toBeNull();
  });

  it("never falls back to scanning document chrome (sidebar/header) when no conversation turns exist", () => {
    const fakeDocument = finalizeTree(
      createNode("#document", {
        nodeType: 9,
        children: [
          createNode("aside", {
            attrs: { "data-sidenav-island-root": "" },
            children: [
              createNode("span", { text: "1 subagent running" }),
              createNode("div", { text: "Working in the background" }),
            ],
          }),
          createNode("header", {
            children: [createNode("span", { text: "Running tasks in parallel" })],
          }),
        ],
      }),
    );

    expect(findActiveSubagentStatus(fakeDocument as unknown as ParentNode)).toBeNull();
  });

  it("fast-screens non-matching candidate text before calling closest() or style checks", () => {
    let closestCalls = 0;
    const plainNode = {
      tagName: "SPAN",
      childElementCount: 0,
      textContent: "Hello world, ordinary reply text",
      closest: () => {
        closestCalls++;
        return null;
      },
    };
    const longNode = {
      tagName: "DIV",
      childElementCount: 0,
      textContent: "subagent ".repeat(40),
      closest: () => {
        closestCalls++;
        return null;
      },
    };
    const fakeResp = {
      closest: () => null,
      querySelectorAll: () => [plainNode, longNode],
    };
    const fakeRoot = {
      querySelectorAll: (sel: string) => (sel === "model-response" ? [fakeResp] : []),
    } as unknown as ParentNode;

    expect(findActiveSubagentStatus(fakeRoot)).toBeNull();
    expect(closestCalls).toBe(0);
  });

  it("caps scanning to at most the MAX_RECENT_SCOPES most recent conversation turns", () => {
    const fillerTurns = Array.from({ length: MAX_RECENT_SCOPES }, (_, idx) =>
      createNode("div", {
        classes: ["conversation-container"],
        children: [createNode("model-response", { children: [createNode("div", { text: `Turn ${idx + 2}` })] })],
      }),
    );
    const root = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("model-response", {
                children: [createNode("span", { text: "2 subagents running" })],
              }),
            ],
          }),
          ...fillerTurns,
        ],
      }),
    );

    expect(findActiveSubagentStatus(root as unknown as ParentNode)).toBeNull();
  });

  it("parses and formats Traditional Chinese (zh-TW / zh-HK) subagent running and completed status", () => {
    expect(parseSubagentRunningText("3 個子代理執行中")).toEqual({ running: 3 });
    expect(parseSubagentRunningText("正在執行 2 個子代理")).toEqual({ running: 2 });
    expect(isSubagentCompletedText("所有子代理已完成")).toBe(true);
    expect(isSubagentCompletedText("3 個子代理已結束")).toBe(true);
    expect(formatSubagentPillLabel({ running: 3 }, true, true)).toBe("3 個子代理執行中");
    expect(formatSubagentPillLabel({ running: 2, total: 4 }, true, true)).toBe("2/4 個子代理執行中");
    expect(formatSubagentPillLabel({ running: 2 }, true, false)).toBe("2 个子代理运行中");
  });

  it("treats Neon Island data-turn-status='settled' turns without chat-response-action-bar as finalized for generic background labels", () => {
    const settledNoBar = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            attrs: { "data-testid": "latest-turn-exchange" },
            children: [
              createNode("section", {
                attrs: { "data-test-id": "model-response", "data-turn-status": "settled" },
                children: [
                  createNode("div", {
                    attrs: { "data-testid": "spark-thinking-steps" },
                    children: [
                      createNode("button", {
                        attrs: { "data-testid": "spark-thinking-steps-header" },
                        text: "Working in the background",
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    );

    expect(
      findActiveSubagentStatus(settledNoBar as unknown as ParentNode, {
        modelSel: "[data-test-id='model-response']",
        turnSel: "[data-testid='latest-turn-exchange']",
        actionsSel: "[data-testid='chat-response-action-bar']",
      }),
    ).toBeNull();
  });

  it("v0.2.276: ignores persisted '3 subagents running' thinking steps inside cold-loaded historical settled turns", () => {
    const oldModel = createNode("section", {
      attrs: { "data-test-id": "model-response", "data-turn-status": "settled" },
      children: [
        createNode("div", {
          attrs: { "data-testid": "spark-thinking-steps" },
          children: [createNode("span", { text: "3 subagents running" })],
        }),
        createNode("div", { attrs: { "data-testid": "chat-response-action-bar" } }),
      ],
    });
    (oldModel as unknown as Record<string, unknown>).__reactFiber$cold = {
      memoizedProps: {
        value: {
          turnId: "r_cat_hist",
          timestampMs: Date.now() - 48 * 3600_000,
          isSettled: true,
          isColdLoadedTurn: true,
          isPersistedTurn: true,
          hasStreamedInMount: false,
        },
      },
      return: null,
    };
    const tree = finalizeTree(createNode("div", { children: [oldModel] }));
    expect(
      findActiveSubagentStatus(tree as unknown as ParentNode, {
        modelSel: "[data-test-id='model-response']",
        actionsSel: "[data-testid='chat-response-action-bar']",
      }),
    ).toBeNull();
  });
});
