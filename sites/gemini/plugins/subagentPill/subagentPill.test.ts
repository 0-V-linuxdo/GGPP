import { describe, expect, it } from "bun:test";
import {
  findActiveSubagentStatus,
  formatSubagentPillCompactLabel,
  formatSubagentPillLabel,
  SUBAGENT_BOT_ICON,
  parseSubagentRunningText,
} from "./index";

interface MockNode {
  tag: string;
  classes: string[];
  attrs: Record<string, string>;
  text?: string;
  children: MockNode[];
  parentElement: MockNode | null;
  docOrder: number;
  readonly childElementCount: number;
  readonly textContent: string;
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
  const attrContains = /^\[([^=\]]+)\*=['"]([^'"]+)['"](?:\s+i)?\]$/.exec(p);
  if (attrContains) {
    const [, attrName, needle] = attrContains;
    const val = attrName === "class" ? node.classes.join(" ") : (node.attrs[attrName] ?? "");
    return val.toLowerCase().includes(needle.toLowerCase());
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
  opts: { classes?: string[]; attrs?: Record<string, string>; text?: string; children?: MockNode[] } = {},
): MockNode {
  const node: MockNode = {
    tag,
    classes: opts.classes ?? [],
    attrs: opts.attrs ?? {},
    text: opts.text,
    children: opts.children ?? [],
    parentElement: null,
    docOrder: 0,
    get childElementCount() {
      return this.children.length;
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
    expect(parseSubagentRunningText("2 个子代理已完成")).toBeNull();
    expect(parseSubagentRunningText("")).toBeNull();
    expect(parseSubagentRunningText(null)).toBeNull();
    expect(parseSubagentRunningText(undefined)).toBeNull();

    const longParagraph =
      "This is a very long explanatory paragraph mentioning 2 subagents running in the middle of prose that exceeds eighty characters.";
    expect(longParagraph.length).toBeGreaterThan(80);
    expect(parseSubagentRunningText(longParagraph)).toBeNull();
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

  it("ignores stale running text from an older turn before the latest real user-query", () => {
    const root = finalizeTree(
      createNode("div", {
        children: [
          createNode("div", {
            classes: ["conversation-container"],
            children: [
              createNode("user-query", { text: "First question" }),
              createNode("model-response", {
                children: [
                  createNode("span", { text: "2 subagents running" }), // stale older turn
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

    const status = findActiveSubagentStatus(root as unknown as ParentNode);
    expect(status).toBeNull();
  });

  it("falls back to the last 3 model-response scopes when no user-query exists", () => {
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
    expect(status?.running).toBe(2);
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
