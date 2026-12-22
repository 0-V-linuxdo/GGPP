import { describe, expect, test } from "bun:test";
import { toMarkdown } from "../../../../src/lib/markdown";
import { extractThinkingNodeText, formatMarkdownExport } from "./index";
import { classifyMenuTrigger } from "../menus/index";
import { SEL } from "../gemini/index";

function mkNode(tag: string, attrs: Record<string, string> = {}, kids: any[] = []): any {
  const classes = new Set((attrs.class ?? "").split(/\s+/).filter(Boolean));
  const node: any = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    childNodes: kids,
    parentElement: null as any,
    get children() {
      return this.childNodes.filter((k: any) => k.nodeType === 1);
    },
    get textContent(): string {
      return this.childNodes.map((k: any) => k.textContent ?? "").join("");
    },
    get innerText(): string {
      return this.textContent;
    },
    get className(): string {
      return Array.from(classes).join(" ");
    },
    classList: {
      contains: (c: string) => classes.has(c),
    },
    hasAttribute: (k: string) => Object.prototype.hasOwnProperty.call(attrs, k),
    getAttribute: (k: string) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
    remove() {
      if (this.parentElement) {
        this.parentElement.childNodes = this.parentElement.childNodes.filter((c: any) => c !== this);
        this.parentElement = null;
      }
    },
    cloneNode(deep = true) {
      return mkNode(
        tag,
        { ...attrs },
        deep ? this.childNodes.map((c: any) => (c.cloneNode ? c.cloneNode(true) : { ...c })) : [],
      );
    },
    matches(sel: string): boolean {
      return sel.split(",").some((raw) => {
        const s = raw.trim();
        if (!s) return false;
        if (s === "tr") return this.tagName === "TR";
        if (s === "pre") return this.tagName === "PRE";
        if (s === "img") return this.tagName === "IMG";
        if (s.startsWith(".")) return classes.has(s.slice(1));
        if (s === "[aria-hidden='true']") return attrs["aria-hidden"] === "true";
        if (s === "[class*='ggpp-']") return /\bggpp-/.test(this.className);
        if (s === "[id^='ggpp-']") return (attrs.id ?? "").startsWith("ggpp-");
        if (s === "[data-ggpp-own]") return Object.prototype.hasOwnProperty.call(attrs, "data-ggpp-own");
        if (s === "[data-suppress-highlight-to-ask]") return Object.prototype.hasOwnProperty.call(attrs, "data-suppress-highlight-to-ask");
        if (s === "[data-testid='code-block']" || s === "[data-test-id='code-block']") {
          return attrs["data-testid"] === "code-block" || attrs["data-test-id"] === "code-block";
        }
        if (s === "[data-testid='spark-thinking-steps-header']") return attrs["data-testid"] === "spark-thinking-steps-header";
        if (s === "summary" || s === "button" || s === "svg" || s === "mat-icon" || s === "gem-icon") {
          return this.tagName === s.toUpperCase();
        }
        return false;
      });
    },
    closest(sel: string): any {
      let cur: any = this;
      while (cur) {
        if (cur.matches?.(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll(sel: string): any[] {
      const out: any[] = [];
      const visit = (n: any) => {
        for (const c of n.childNodes ?? []) {
          if (c.nodeType === 1) {
            if (c.matches?.(sel)) out.push(c);
            visit(c);
          }
        }
      };
      visit(this);
      return out;
    },
    querySelector(sel: string): any {
      return this.querySelectorAll(sel)[0] ?? null;
    },
  };
  for (const k of kids) k.parentElement = node;
  return node;
}

const mkTxt = (s: string) => ({
  nodeType: 3,
  textContent: s,
  cloneNode: () => mkTxt(s),
});

describe("toMarkdown, ExportChat & classifyMenuTrigger blind-spot regressions", () => {
  test("toMarkdown skips .ggpp-* badges/timers, thinking blocks, and action bars while sanitizing multi-line table cells and bare language headers", () => {
    const codeBlock = mkNode("div", { "data-test-id": "code-block" }, [
      mkNode("div", { "data-suppress-highlight-to-ask": "" }, [mkTxt("TypeScript")]),
      mkNode("pre", {}, [mkNode("code", {}, [mkTxt("const x: number = 1;")])]),
      mkNode("div", { class: "ggpp-cb-footer" }, [mkTxt("Collapsed 40 lines")]),
    ]);
    const table = mkNode("table", {}, [
      mkNode("tr", {}, [mkNode("th", {}, [mkTxt("Col A")]), mkNode("th", {}, [mkTxt("Col B")])]),
      mkNode("tr", {}, [
        mkNode("td", {}, [mkTxt("Line 1"), mkNode("br"), mkTxt("Line 2")]),
        mkNode("td", {}, [mkTxt("a | b")]),
      ]),
    ]);
    const root = mkNode("div", {}, [
      mkNode("div", { "data-testid": "spark-thinking-steps" }, [mkTxt("Internal chain of thought")]),
      mkNode("span", { class: "ggpp-reply-model" }, [mkTxt("Carbon · High")]),
      mkNode("span", { class: "ggpp-ts" }, [mkTxt("18:05")]),
      mkNode("p", {}, [mkTxt("Hello world")]),
      codeBlock,
      table,
      mkNode("div", { "data-testid": "chat-response-action-bar" }, [mkTxt("thumb_up")]),
    ]);

    const md = toMarkdown(root as unknown as Element);
    expect(md).not.toContain("Internal chain of thought");
    expect(md).not.toContain("Carbon · High");
    expect(md).not.toContain("18:05");
    expect(md).not.toContain("Collapsed 40 lines");
    expect(md).not.toContain("thumb_up");
    expect(md).toContain("```typescript\nconst x: number = 1;\n```");
    expect(md).toContain("| Line 1<br>Line 2 | a \\| b |");
  });

  test("ExportChat Markdown export deduplicates inline reply images while preserving user images and cleaning thinking ligatures/timers", () => {
    const userUploadUrl = "https://lh3.googleusercontent.com/user-upload.png";
    const replyImgUrl = "https://lh3.googleusercontent.com/generated-chart.png";
    const replyBody = mkNode("div", { "data-model-response-turn-id": "1" }, [
      mkNode("p", {}, [mkTxt("See chart below: "), mkNode("img", { src: replyImgUrl, alt: "Chart" })]),
    ]);
    const thoughtsEl = mkNode("div", { "data-testid": "spark-thinking-steps" }, [
      mkNode("div", { "data-testid": "spark-thinking-steps-header" }, [mkTxt("Show thinking")]),
      mkNode("span", { "aria-hidden": "true" }, [mkTxt("progress_activity")]),
      mkNode("span", { class: "ggpp-response-timer" }, [mkTxt("14.2s")]),
      mkNode("p", {}, [mkTxt("Verified edge cases.")]),
    ]);

    const replyMd = toMarkdown(replyBody as unknown as Element);
    const thinking = extractThinkingNodeText(thoughtsEl as unknown as HTMLElement);
    const exported = formatMarkdownExport("Audit Chat", [
      {
        role: "user",
        text: "Check this screenshot",
        markdown: "Check this screenshot",
        images: [userUploadUrl],
      },
      {
        role: "model",
        text: "See chart below:",
        markdown: replyMd,
        thinking,
        images: [replyImgUrl],
      },
    ]);

    // User uploaded image appears once
    expect(exported.split(userUploadUrl).length - 1).toBe(1);
    // Model inline image appears EXACTLY ONCE (not duplicated after t.markdown!)
    expect(exported.split(replyImgUrl).length - 1).toBe(1);
    // Thinking block contains clean thought text without progress_activity ligature or 14.2s timer
    expect(exported).toContain("Verified edge cases.");
    expect(exported).not.toContain("progress_activity");
    expect(exported).not.toContain("14.2s");
  });

  test("classifyMenuTrigger normalizes c_ prefix across sidebar links, /app/c_<id> paths, and Neon Island trigger data-conversation-id", () => {
    const origLoc = (globalThis as any).location;
    try {
      (globalThis as any).location = { pathname: "/gem/my-gem" };
      const topBtn: any = {
        dataset: { testId: "conversation-actions-menu-icon-button" },
        getAttribute: (k: string) => {
          if (k === "aria-label") return "開啟對話動作選單。";
          if (k === "data-test-id") return "conversation-actions-menu-icon-button";
          if (k === "data-conversation-id") return "c_557e078cb4736ca1";
          return null;
        },
        querySelector: () => null,
        querySelectorAll: () => [],
        closest: (sel: string) => (sel === SEL.conversationMenuButton ? topBtn : null),
        matches: () => false,
      };
      const topCtx = classifyMenuTrigger(topBtn, SEL);
      expect(topCtx.location).toBe("conversation");
      expect(topCtx.conversationId).toBe("557e078cb4736ca1");

      const rowLink: any = {
        getAttribute: (k: string) => (k === "href" ? "/app/c_abcdef0123456789" : null),
      };
      const rowEl: any = {
        getAttribute: () => null,
        querySelector: () => rowLink,
      };
      const rowBtn: any = {
        dataset: { testId: "actions-menu-button" },
        getAttribute: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        closest: (sel: string) => (sel === SEL.conversationRow ? rowEl : null),
        matches: () => false,
      };
      const rowCtx = classifyMenuTrigger(rowBtn, SEL);
      expect(rowCtx.location).toBe("conversation");
      expect(rowCtx.conversationId).toBe("abcdef0123456789");
    } finally {
      (globalThis as any).location = origLoc;
    }
  });
});
