import { describe, expect, test } from "bun:test";
import { markZeroStateRecommendations, NO_STARTERS_CSS } from "./index";

function makeNode(tag: string, cls = "") {
  const attrs = new Map<string, string>();
  const children: any[] = [];
  const node: any = {
    tagName: tag.toUpperCase(),
    className: cls,
    parentElement: null as any,
    children,
    get nextElementSibling() {
      const siblings = node.parentElement?.children as any[] | undefined;
      if (!siblings) return null;
      const idx = siblings.indexOf(node);
      return idx >= 0 ? siblings[idx + 1] ?? null : null;
    },
    setAttribute(k: string, v: string) {
      attrs.set(k, v);
    },
    removeAttribute(k: string) {
      attrs.delete(k);
    },
    getAttribute(k: string) {
      return attrs.get(k) ?? null;
    },
    matches(sel: string) {
      return sel.split(",").some((part) => {
        const s = part.trim().toLowerCase();
        if (s.startsWith(".")) return cls.split(/\s+/).includes(s.slice(1));
        return tag.toLowerCase() === s;
      });
    },
    querySelector(sel: string) {
      return node.querySelectorAll(sel)[0] ?? null;
    },
    querySelectorAll(sel: string) {
      const out: any[] = [];
      const walk = (n: any) => {
        for (const c of n.children) {
          if (c.matches(sel)) out.push(c);
          walk(c);
        }
      };
      walk(node);
      return out;
    },
    append(...els: any[]) {
      for (const el of els) {
        el.parentElement = node;
        children.push(el);
      }
    },
  };
  return node;
}

describe("noStarters", () => {
  test("hides recommendation lists after chat-spark-toggle while keeping greeting, composer, and toggle", () => {
    const root = makeNode("div");
    const zs = makeNode("modular-zero-state");
    const blur = makeNode("div", "blur-bg");
    const content = makeNode("div", "content");
    const greeting = makeNode("h1", "greeting-headline");
    const composer = makeNode("input-container");
    const toggleWrap = makeNode("div", "toggle-wrap");
    const toggle = makeNode("chat-spark-toggle");
    const recs = makeNode("div", "task-recommendations");

    toggleWrap.append(toggle);
    content.append(greeting, composer, toggleWrap, recs);
    zs.append(blur, content);
    root.append(zs);

    markZeroStateRecommendations(root as unknown as ParentNode, true);
    expect(recs.getAttribute("data-ggpp-no-starters")).toBe("1");
    expect(greeting.getAttribute("data-ggpp-no-starters")).toBeNull();
    expect(composer.getAttribute("data-ggpp-no-starters")).toBeNull();
    expect(toggle.getAttribute("data-ggpp-no-starters")).toBeNull();
    expect(blur.getAttribute("data-ggpp-no-starters")).toBeNull();

    markZeroStateRecommendations(root as unknown as ParentNode, false);
    expect(recs.getAttribute("data-ggpp-no-starters")).toBeNull();
  });

  test("CSS scopes zero-state-block-picker to suggestions so greeting picker stays visible", () => {
    expect(NO_STARTERS_CSS).toContain("zero-state-block-picker:has(suggestion-block, suggestion),");
    expect(NO_STARTERS_CSS).not.toMatch(/^\s*zero-state-block-picker,\s*$/m);
    expect(NO_STARTERS_CSS).toContain("suggestion-block,");
    expect(NO_STARTERS_CSS).toContain("chat-spark-toggle ~");
    expect(NO_STARTERS_CSS).toContain('data-ggpp-no-starters="1"');
  });

  test("CSS collapses starter-only rows while guarding composer, greeting, and mixed containers", () => {
    expect(NO_STARTERS_CSS).toContain(
      "div:not(:has([data-chat-composer-dock], input-container, h1, .ggpp-greeting)):has(> :is(",
    );
    expect(NO_STARTERS_CSS).toContain(")):not(:has(> :not(:is(");
  });
});
