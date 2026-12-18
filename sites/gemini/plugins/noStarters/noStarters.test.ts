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
    contains(other: any) {
      let cur = other;
      while (cur) { if (cur === node) return true; cur = cur.parentElement; }
      return false;
    },
    getAttribute(k: string) {
      return attrs.get(k) ?? null;
    },
    matches(sel: string) {
      return sel.split(",").some((part) => {
        const s = part.trim();
        if (!s) return false;
        if (s.startsWith(".")) return cls.split(/\s+/).includes(s.slice(1));
        const attrMatch = s.match(/^\[([a-z0-9_-]+)(?:(\*)?=['"]([^'"]*)['"](?:\s+(i))?)?\]$/i);
        if (attrMatch) {
          const [, name, op, val, ci] = attrMatch;
          const actual = attrs.get(name);
          if (actual === undefined) return false;
          if (val === undefined) return true;
          const a = ci ? actual.toLowerCase() : actual;
          const b = ci ? val.toLowerCase() : val;
          return op === "*" ? a.includes(b) : a === b;
        }
        return tag.toLowerCase() === s.toLowerCase();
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
      "div:not([data-chat-composer-dock] ~ div):not([data-ggpp-no-starters-keep=\"1\"]):not(:has([data-chat-composer-dock], input-container, bard-mode-switcher, [data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button'], .ggpp-ms, .ggpp-chatbar, h1, .ggpp-greeting)):has(> :is(",
    );
    expect(NO_STARTERS_CSS).toContain(")):not(:has(> :not(:is(");
  });

  test("marks Island UI zero-state starter blocks and chip rows while protecting composer, greeting, sidebar, and disclaimer", () => {
    const root = makeNode("div");
    const sidebar = makeNode("aside");
    sidebar.setAttribute("data-sidenav-island-root", "");
    const sidebarBtn = makeNode("button");
    sidebar.append(sidebarBtn);

    const island = makeNode("main");
    island.setAttribute("data-chat-island-root", "");
    const column = makeNode("div", "home-column");
    const greetingWrap = makeNode("div", "greeting-wrap");
    const greeting = makeNode("h1", "greeting-headline");
    greetingWrap.append(greeting);

    const composer = makeNode("div");
    composer.setAttribute("data-chat-composer-dock", "");
    const promptInput = makeNode("div");
    promptInput.setAttribute("data-test-id", "prompt-input");
    composer.append(promptInput);

    const explicitStarter = makeNode("div");
    explicitStarter.setAttribute("data-testid", "starter-prompt-card");

    const chipRow = makeNode("div", "starter-chips");
    chipRow.append(makeNode("button"), makeNode("button"));

    const disclaimer = makeNode("div", "legal-disclaimer");

    column.append(greetingWrap, explicitStarter, composer, chipRow, disclaimer);
    island.append(sidebar, column);
    root.append(island);

    markZeroStateRecommendations(root as unknown as ParentNode, true);
    expect(explicitStarter.getAttribute("data-ggpp-no-starters")).toBe("1");
    expect(chipRow.getAttribute("data-ggpp-no-starters")).toBe("1");
    expect(composer.getAttribute("data-ggpp-no-starters")).toBeNull();
    expect(greetingWrap.getAttribute("data-ggpp-no-starters")).toBeNull();
    expect(greeting.getAttribute("data-ggpp-no-starters")).toBeNull();
    expect(sidebar.getAttribute("data-ggpp-no-starters")).toBeNull();
    expect(disclaimer.getAttribute("data-ggpp-no-starters")).toBeNull();

    // Once conversation messages appear, Island UI root is no longer zero-state and marks are cleared.
    const msg = makeNode("div");
    msg.setAttribute("data-test-id", "user-query");
    island.append(msg);

    markZeroStateRecommendations(root as unknown as ParentNode, true);
    expect(explicitStarter.getAttribute("data-ggpp-no-starters")).toBeNull();
    expect(chipRow.getAttribute("data-ggpp-no-starters")).toBeNull();
  });

  test("preserves Island UI bottom flex spacer and Chat/Task toggle while hiding only starter suggestions", () => {
    const root = makeNode("div");
    const islandRoot = makeNode("div");
    islandRoot.setAttribute("data-chat-island-root", "");
    const chatContainer = makeNode("div");
    chatContainer.setAttribute("data-chat-container", "");
    const topSpacer = makeNode("div", "top-spacer");
    const dock = makeNode("div");
    dock.setAttribute("data-chat-composer-dock", "");
    const bottomSpacer = makeNode("div", "bottom-spacer");
    const innerWrap = makeNode("div", "inner-wrap");
    const toggleWrap = makeNode("div", "mode-toggle-wrap");
    const chatBtn = makeNode("button");
    chatBtn.textContent = "Chat";
    const taskBtn = makeNode("button");
    taskBtn.textContent = "Task";
    toggleWrap.append(chatBtn);
    toggleWrap.append(taskBtn);
    const starterList = makeNode("div", "starter-list");
    const starterBtn = makeNode("button");
    starterBtn.textContent = "Stack coupons and cashback for me";
    starterList.append(starterBtn);
    innerWrap.append(toggleWrap);
    innerWrap.append(starterList);
    bottomSpacer.append(innerWrap);
    chatContainer.append(topSpacer);
    chatContainer.append(dock);
    chatContainer.append(bottomSpacer);
    islandRoot.append(chatContainer);
    root.append(islandRoot);

    markZeroStateRecommendations(root, true);

    expect(bottomSpacer.getAttribute("data-ggpp-no-starters")).toBeNull();
    expect(bottomSpacer.getAttribute("data-ggpp-no-starters-keep")).toBe("1");
    expect(innerWrap.getAttribute("data-ggpp-no-starters")).toBeNull();
    expect(toggleWrap.getAttribute("data-ggpp-no-starters")).toBeNull();
    expect(starterList.getAttribute("data-ggpp-no-starters")).toBe("1");
  });

  test("hides Island UI starter suggestions inside bottom flex spacer even when [data-zero-state-composer-foot] wraps Chat/Task tabs", () => {
    const root = makeNode("div");
    const islandRoot = makeNode("div");
    islandRoot.setAttribute("data-chat-island-root", "");
    const chatContainer = makeNode("div");
    chatContainer.setAttribute("data-chat-container", "");
    const dock = makeNode("div");
    dock.setAttribute("data-chat-composer-dock", "");

    const bottomSpacer = makeNode("div", "bottom-spacer");
    const composerFoot = makeNode("div");
    composerFoot.setAttribute("data-zero-state-composer-foot", "");
    const tablist = makeNode("div");
    tablist.setAttribute("role", "tablist");
    const chatTab = makeNode("button");
    chatTab.setAttribute("role", "tab");
    chatTab.setAttribute("jslog", "370079;track:impression,generic_click");
    chatTab.textContent = "對話";
    const taskTab = makeNode("button");
    taskTab.setAttribute("role", "tab");
    taskTab.setAttribute("jslog", "370080;track:impression,generic_click");
    taskTab.textContent = "任務";
    tablist.append(chatTab, taskTab);
    composerFoot.append(tablist);

    const starterList = makeNode("div", "starter-list");
    const s1 = makeNode("button");
    s1.textContent = "Stop overpaying on bills";
    const s2 = makeNode("button");
    s2.textContent = "Build a chatbot to learn AI basics";
    starterList.append(s1, s2);

    bottomSpacer.append(composerFoot, starterList);
    chatContainer.append(dock, bottomSpacer);
    islandRoot.append(chatContainer);
    root.append(islandRoot);

    markZeroStateRecommendations(root as unknown as ParentNode, true);

    expect(bottomSpacer.getAttribute("data-ggpp-no-starters")).toBeNull();
    expect(bottomSpacer.getAttribute("data-ggpp-no-starters-keep")).toBe("1");
    expect(composerFoot.getAttribute("data-ggpp-no-starters")).toBeNull();
    expect(composerFoot.getAttribute("data-ggpp-no-starters-keep")).toBe("1");
    expect(starterList.getAttribute("data-ggpp-no-starters")).toBe("1");
  });
});
