import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildNavRowSegments,
  computeNavRailLayout,
  filterNavMessages,
  isChromeNavText,
  isTopLevelMessageEl,
  navLabelText,
  type MessageLike,
} from "./navItems";

const HERE = dirname(fileURLToPath(import.meta.url));

function msg(role: MessageLike["role"], text: string, el?: MessageLike["el"]): MessageLike {
  return { role, text, el };
}

describe("isChromeNavText", () => {
  test("empty, ellipsis, and Writing placeholders", () => {
    expect(isChromeNavText("model", "")).toBe(true);
    expect(isChromeNavText("user", "   ")).toBe(true);
    expect(isChromeNavText("user", "…")).toBe(true);
    expect(isChromeNavText("user", "...")).toBe(true);
    expect(isChromeNavText("model", "Writing…")).toBe(true);
    expect(isChromeNavText("model", "Writing...")).toBe(true);
  });

  test("Allow / Cancel / Continue chips in English and Chinese", () => {
    for (const text of ["Cancel", "Allow", "Allow once", "Always allow", "Allow for this chat", "取消", "允许", "始终允许", "允许一次", "允许本次对话", "Continue", "继续", "Keep going"]) {
      expect(isChromeNavText("user", text)).toBe(true);
    }
  });

  test("thinking status and action-only labels", () => {
    for (const text of ["Finished thinking", "思考完成", "思考中", "copy", "Share", "RETRY", "edit", "more", "thinking", "analyzing", "searching", "Copy Share Retry"]) {
      expect(isChromeNavText("model", text)).toBe(true);
    }
  });

  test("permission card titles are chrome", () => {
    expect(isChromeNavText("model", "Run evaluate_script?")).toBe(true);
    expect(isChromeNavText("model", "Allow Gemini to run evaluate_script on your machine?")).toBe(true);
    expect(
      isChromeNavText(
        "model",
        "Run evaluate_script?\nAllow Gemini to run evaluate_script on your machine?\nCancel\nAllow\nWaiting for your input",
      ),
    ).toBe(true);
    expect(isChromeNavText("model", "Waiting for your input")).toBe(true);
    expect(isChromeNavText("model", "{} Cancel Allow")).toBe(true);
    expect(isChromeNavText("model", "Run list_pages?\n{}\nCancel\nAllow\nWaiting for your input")).toBe(true);
  });

  test("real prompts and replies are not chrome", () => {
    expect(isChromeNavText("user", "Allow me to inspect this tab")).toBe(false);
    expect(isChromeNavText("user", "Please continue the TypeScript refactor")).toBe(false);
    expect(isChromeNavText("model", "当前 Tabbit mcp 已连接，可以继续。")).toBe(false);
    expect(isChromeNavText("model", "Here is a plan for the migration.")).toBe(false);
  });
});

describe("navLabelText", () => {
  test("collapses whitespace and blanks chrome", () => {
    expect(navLabelText("  Hello   world  ")).toBe("Hello world");
    expect(navLabelText("Writing...")).toBe("");
    expect(navLabelText("Cancel")).toBe("");
    expect(navLabelText("继续")).toBe("");
    expect(navLabelText("{} Cancel Allow")).toBe("tool");
    expect(navLabelText("Run list_pages? {} Cancel Allow")).toBe("list_pages");
    expect(navLabelText('Run click?\nAllow Gemini to run click on your machine?\n{"pageId":37,"includeSnapshot":true,"uid":"8_24"}\nCancel\nAllow')).toBe("click");
    expect(navLabelText('{"pageId":68,"function":"async () => { return 1; }"}')).toBe("evaluate_script");
  });

  test("labels off-screen confirmation cards from textContent", () => {
    expect(navLabelText(' Run take_snapshot? Allow Gemini to run take_snapshot on your machine? {"pageId":37}')).toBe("take_snapshot");
    expect(navLabelText("")).toBe("");
  });

  test("strips a permission prefix when real markdown follows", () => {
    expect(navLabelText("Run evaluate_script?\nAllow Gemini to run evaluate_script on your machine?\n\nHere is the TypeScript plan.")).toBe(
      "Here is the TypeScript plan.",
    );
  });
});

describe("isTopLevelMessageEl", () => {
  test("drops nested user-query / model-response via parent walk", () => {
    const nested = { tagName: "USER-QUERY", parentNode: { tagName: "MODEL-RESPONSE", parentNode: null } };
    const top = { tagName: "USER-QUERY", parentNode: { tagName: "DIV", parentNode: null } };
    expect(isTopLevelMessageEl(nested)).toBe(false);
    expect(isTopLevelMessageEl(top)).toBe(true);
    expect(isTopLevelMessageEl({ tagName: "MODEL-RESPONSE" })).toBe(true);
  });

  test("uses parent.closest when present", () => {
    const host = { closest: (sel: string) => (sel.includes("model-response") ? {} : null) };
    expect(isTopLevelMessageEl({ tagName: "USER-QUERY", parentElement: host })).toBe(false);
    expect(isTopLevelMessageEl({ tagName: "USER-QUERY", parentElement: { closest: () => null } })).toBe(true);
  });
});

describe("filterNavMessages", () => {
  const liveOutline: MessageLike[] = [
    msg("user", "Help me inspect the current tab"),
    msg("model", "Writing..."),
    msg("user", "Cancel"),
    msg("model", "Run evaluate_script?\nAllow Gemini to run evaluate_script on your machine?\nCancel\nAllow\nWaiting for your input"),
    msg("user", "继续"),
    msg("user", "Allow"),
    msg("user", "Continue"),
    msg("user", "…"),
    msg("model", "当前 Tabbit mcp 已连接，可以继续。"),
    msg("model", "Writing..."),
  ];

  test("keeps the real prompt, tool steps, and reply; drops Cancel / 继续 / Allow chips", () => {
    const kept = filterNavMessages(liveOutline, { showAssistant: true, generating: false });
    expect(kept.map((m) => navLabelText(m.text) || m.text)).toEqual([
      "Help me inspect the current tab",
      "evaluate_script",
      "当前 Tabbit mcp 已连接，可以继续。",
    ]);
    expect(kept.map((m) => m.role)).toEqual(["user", "model", "model"]);
  });

  test("keeps a {} Cancel Allow computer-use step as a tool row", () => {
    const kept = filterNavMessages(
      [msg("user", "Help me inspect the current tab"), msg("model", "当前 Tabbit mcp 已连接，可以继续。"), msg("model", "{} Cancel Allow")],
      { showAssistant: true, generating: true },
    );
    expect(kept.map((m) => navLabelText(m.text) || m.text)).toEqual([
      "Help me inspect the current tab",
      "当前 Tabbit mcp 已连接，可以继续。",
      "tool",
    ]);
  });

  test("while generating, also keeps the last Writing placeholder", () => {
    const kept = filterNavMessages(liveOutline, { showAssistant: true, generating: true });
    expect(kept.map((m) => [m.role, navLabelText(m.text)])).toEqual([
      ["user", "Help me inspect the current tab"],
      ["model", "evaluate_script"],
      ["model", "当前 Tabbit mcp 已连接，可以继续。"],
      ["model", ""],
    ]);
    expect(isChromeNavText(kept[3]!.role, kept[3]!.text)).toBe(true);
  });

  test("H3yun task-mode outline keeps prose and named tool steps, not Allow chips or raw JSON", () => {
    const kept = filterNavMessages(
      [
        msg("user", "直接通过页面设置补齐 订单 的 2 个打印模板及主链路自动化并逐条验证生效。继续"),
        msg("model", "现在响应完全正常。刚实测了 Tabbit mcp 和氚云页面，连接顺畅。"),
        msg("user", "Allow"),
        msg("model", 'Run click?\nAllow Gemini to run click on your machine?\n{"pageId":37,"includeSnapshot":true,"uid":"8_24"}\nCancel\nAllow'),
        msg("user", "Allow"),
        msg("model", "Run list_pages?\nAllow Gemini to run list_pages on your machine?\n{}\nCancel\nAllow"),
        msg("model", '{"pageId":68,"function":"async () => { const get = (u) => fetch(u); return 1; }"}'),
      ],
      { showAssistant: true, generating: false },
    );
    expect(kept.map((m) => navLabelText(m.text))).toEqual([
      "直接通过页面设置补齐 订单 的 2 个打印模板及主链路自动化并逐条验证生效",
      "现在响应完全正常。刚实测了 Tabbit mcp 和氚云页面，连接顺畅。",
      "click",
      "list_pages",
      "evaluate_script",
    ]);
  });

  test("showAssistant false hides model rows including the live placeholder", () => {
    const kept = filterNavMessages(liveOutline, { showAssistant: false, generating: true });
    expect(kept.map((m) => m.text)).toEqual(["Help me inspect the current tab"]);
  });

  test("strips permission chrome from a mixed model message rather than dropping it", () => {
    const kept = filterNavMessages(
      [msg("user", "go"), msg("model", "Run evaluate_script?\nAllow Gemini to run evaluate_script on your machine?\n\nDone with the tab.")],
      { generating: false },
    );
    expect(kept).toHaveLength(2);
    expect(navLabelText(kept[1]!.text)).toBe("Done with the tab.");
  });

  test("does not keep a chrome model when a real user message follows", () => {
    const kept = filterNavMessages(
      [msg("user", "first"), msg("model", "Writing..."), msg("user", "a real follow-up")],
      { generating: true },
    );
    expect(kept.map((m) => m.text)).toEqual(["first", "a real follow-up"]);
  });

  test("ignores nested message nodes", () => {
    const nested = msg("user", "nested should drop", { tagName: "USER-QUERY", parentNode: { tagName: "MODEL-RESPONSE" } });
    const real = msg("user", "visible prompt", { tagName: "USER-QUERY", parentNode: { tagName: "DIV" } });
    expect(filterNavMessages([nested, real]).map((m) => m.text)).toEqual(["visible prompt"]);
  });
});

describe("BetterNavigator wiring", () => {
  test("collect filters messages and live tick is only the last item", () => {
    const src = readFileSync(resolve(HERE, "index.ts"), "utf8");
    expect(src).toContain("liveSettings: true");
    expect(src).toContain('filterNavMessages(all, { showAssistant: ctx.settings.showAssistant, generating: gemini.isGenerating() })');
    expect(src).toContain("allMessages.some((m) => isPermissionWaitText(m.text))");
    expect(src).toContain("isPermissionWaitText");
    expect(src).toContain("liveNavigatorIndex(items.length, gemini.isGenerating() && !waiting)");
    expect(src).toContain("navLabelText(");
    expect(src).not.toMatch(/if \(isChromeNavText/);
    expect(src).not.toMatch(/items\.findLast\(\((?:m|m3)\) => \1\.role === "model"\)/);
  });

  test("nav menu hides horizontal overflow and keeps hover bridge outside scroll container", () => {
    const src = readFileSync(resolve(HERE, "index.ts"), "utf8");
    expect(src).toMatch(/\.ggpp-nav-menu\s*\{[^}]*overflow-y:\s*auto;\s*overflow-x:\s*hidden;/);
    expect(src).not.toContain(".ggpp-nav-menu::after");
    expect(src).toContain(".ggpp-nav-rail::before");
    expect(src).toMatch(/\.ggpp-nav-row\s*>\s*span:last-child\s*\{[^}]*min-width:\s*0;/);
    expect(src).toContain("ggpp-nav-ci");
    expect(src).toContain("buildNavRowSegments(");
  });
});

describe("computeNavRailLayout", () => {
  test("hides rail on ultra-narrow viewports (< 360px)", () => {
    const res = computeNavRailLayout({ scrollerRight: 236, scrollerWidth: 236, contentRight: 210, rem: 16 });
    expect(res.hidden).toBe(true);
    expect(res.compact).toBe(true);
  });

  test("uses compact 0.875rem inner-edge rail on narrow viewports or tight right gutter", () => {
    const narrow = computeNavRailLayout({ scrollerRight: 463, scrollerWidth: 463, contentRight: 453, rem: 16 });
    expect(narrow.hidden).toBe(false);
    expect(narrow.compact).toBe(true);
    expect(narrow.width).toBe(14);
    expect(narrow.left).toBe(448);

    const tightGutter = computeNavRailLayout({ scrollerRight: 1000, scrollerWidth: 1000, contentRight: 970, rem: 16 });
    expect(tightGutter.compact).toBe(true);
    expect(tightGutter.width).toBe(14);
    expect(tightGutter.left).toBe(985);
  });

  test("uses standard 2.5rem rail on wide desktop with ample right gutter", () => {
    const wide = computeNavRailLayout({ scrollerRight: 1400, scrollerWidth: 1200, contentRight: 1050, rem: 16 });
    expect(wide.hidden).toBe(false);
    expect(wide.compact).toBe(false);
    expect(wide.width).toBe(40);
    expect(wide.left).toBe(1348);
  });
});

describe("Island UI mention chip deduplication in outline previews", () => {
  test("navLabelText collapses duplicated @MentionMention strings", () => {
    expect(navLabelText("@Gemini NotebookGemini Notebook")).toBe("@Gemini Notebook");
    expect(navLabelText("@Gemini NotebookGemini Notebook 帮我总结这份文档")).toBe("@Gemini Notebook 帮我总结这份文档");
    expect(navLabelText("请用 @Gemini Notebook 查一下")).toBe("请用 @Gemini Notebook 查一下");
  });

  test("dedupeMentionChipText and extractCleanUserNodeText prevent doubled Island UI [data-at-mention-chip=true] text", async () => {
    const { dedupeMentionChipText, extractCleanUserNodeText } = await import("../gemini");
    expect(dedupeMentionChipText("@Gemini NotebookGemini Notebook")).toBe("@Gemini Notebook");
    expect(dedupeMentionChipText("@Gemini Notebook @Gemini Notebook")).toBe("@Gemini Notebook");
    expect(dedupeMentionChipText("Gemini NotebookGemini Notebook")).toBe("Gemini Notebook");

    // Simulate an Island UI user line containing [data-at-mention-chip="true"] with duplicated text
    // and a connectorIcons .ggpp-ci-badge (.ggpp-ci-sr + .ggpp-ci-label).
    const makeFakeNode = (text: string, opts?: { attrs?: Record<string, string>; classes?: string[]; children?: any[] }) => {
      const attrs = new Map(Object.entries(opts?.attrs ?? {}));
      const classes = new Set(opts?.classes ?? []);
      const node: any = {
        _text: text,
        children: opts?.children ?? [],
        removed: false,
        get textContent(): string {
          if (this.removed) return "";
          if (this.children.length > 0) return this.children.map((c: any) => c.textContent).join("");
          return this._text;
        },
        set textContent(v: string) {
          this._text = v;
          this.children = [];
        },
        hasAttribute: (k: string) => attrs.has(k),
        getAttribute: (k: string) => attrs.get(k) ?? null,
        remove() {
          this.removed = true;
        },
        matches(sel: string) {
          if (sel.includes("[data-at-mention-chip]") && attrs.has("data-at-mention-chip")) return true;
          if (sel.includes(".ggpp-ci-label") && classes.has("ggpp-ci-label")) return true;
          if (sel.includes(".sr-only") && classes.has("sr-only")) return true;
          return false;
        },
        querySelector(sel: string): any {
          return this.querySelectorAll(sel)[0] ?? null;
        },
        querySelectorAll(sel: string): any[] {
          const out: any[] = [];
          const walk = (n: any) => {
            if (n.removed) return;
            for (const c of n.children) {
              if (!c.removed && c.matches(sel)) out.push(c);
              walk(c);
            }
          };
          walk(this);
          return out;
        },
        cloneNode(): any {
          return makeFakeNode(this._text, {
            attrs: Object.fromEntries(attrs),
            classes: [...classes],
            children: this.children.map((c: any) => c.cloneNode()),
          });
        },
      };
      return node;
    };

    const islandChip = makeFakeNode("", {
      attrs: { "data-at-mention-chip": "true" },
      children: [makeFakeNode("@Gemini Notebook"), makeFakeNode("Gemini Notebook")],
    });
    const line = makeFakeNode("", {
      children: [islandChip, makeFakeNode(" 列出要点")],
    });
    expect(extractCleanUserNodeText(line)).toBe("@Gemini Notebook 列出要点");

    const ciBadge = makeFakeNode("", {
      classes: ["ggpp-ci-badge"],
      children: [
        makeFakeNode("@Gemini Notebook", { classes: ["ggpp-ci-sr"] }),
        makeFakeNode("Gemini Notebook", { classes: ["ggpp-ci-label"] }),
      ],
    });
    const badgeLine = makeFakeNode("", {
      children: [ciBadge, makeFakeNode(" 总结")],
    });
    expect(extractCleanUserNodeText(badgeLine)).toBe("@Gemini Notebook 总结");
  });
});

describe("v0.2.275 buildNavRowSegments connector icon replacement", () => {
  const known = ["Mini Rdc", "Webcodex", "Ego(lite) MCP", "Google Workspace", "GitHub"];

  test("replaces leading connector mentions with connector segments and trims prompt body", () => {
    const res = buildNavRowSegments(
      { role: "user", text: "@Mini Rdc @Webcodex 任务: 在mini上,继续执行第32轮实机测绘" },
      { knownConnectors: known },
    );
    expect(res.overflowIcons).toBe(0);
    expect(res.segments).toEqual([
      { type: "connector", name: "Mini Rdc", raw: "@Mini Rdc" },
      { type: "connector", name: "Webcodex", raw: "@Webcodex" },
      { type: "text", text: "任务: 在mini上,继续执行第32轮实机测绘" },
    ]);
  });

  test("replaces Neon Island DOM mention chips without @ prefix in user prompt bubbles", () => {
    const makeText = (t: string): any => ({ nodeType: 3, textContent: t });
    const makeChip = (label: string, toolId?: string): any => ({
      nodeType: 1,
      tagName: "SPAN",
      textContent: label,
      childNodes: [makeText(label)],
      getAttribute: (k: string) =>
        k === "data-at-mention-chip" ? "true" : k === "data-mention-tool-name" ? (toolId ?? null) : null,
      matches: (sel: string) => sel.includes("[data-at-mention-chip]"),
      querySelector: () => null,
    });
    const promptEl: any = {
      nodeType: 1,
      tagName: "DIV",
      childNodes: [makeChip("Mini Rdc", "custom_mcp__minirdc"), makeText(" "), makeChip("Webcodex", "custom_mcp__webcodex"), makeText(" 发现问题: tab switch 异常")],
      getAttribute: () => null,
      matches: () => false,
      querySelector: () => null,
    };
    const res = buildNavRowSegments(
      { role: "user", text: "Mini Rdc Webcodex 发现问题: tab switch 异常", el: promptEl },
      { knownConnectors: known },
    );
    expect(res.overflowIcons).toBe(0);
    expect(res.segments).toEqual([
      { type: "connector", name: "Mini Rdc", toolId: "custom_mcp__minirdc", raw: "@Mini Rdc" },
      { type: "connector", name: "Webcodex", toolId: "custom_mcp__webcodex", raw: "@Webcodex" },
      { type: "text", text: "发现问题: tab switch 异常" },
    ]);
  });

  test("replaces inline @Connector mentions inside model/user text while keeping surrounding text", () => {
    const res = buildNavRowSegments(
      { role: "model", text: "Thinking it through... 查看截图图片 @Mini Rdc @Webcodex 状态" },
      { knownConnectors: known },
    );
    expect(res.overflowIcons).toBe(0);
    expect(res.segments).toEqual([
      { type: "text", text: "Thinking it through... 查看截图图片" },
      { type: "connector", name: "Mini Rdc", raw: "@Mini Rdc" },
      { type: "connector", name: "Webcodex", raw: "@Webcodex" },
      { type: "text", text: "状态" },
    ]);
  });

  test("keeps connector name as readable label when message consists solely of a single connector mention", () => {
    const res = buildNavRowSegments(
      { role: "user", text: "@Webcodex" },
      { knownConnectors: known },
    );
    expect(res.overflowIcons).toBe(0);
    expect(res.segments).toEqual([
      { type: "connector", name: "Webcodex", raw: "@Webcodex" },
      { type: "text", text: "Webcodex" },
    ]);
  });

  test("caps consecutive icons with overflowIcons count when exceeding maxIcons", () => {
    const res = buildNavRowSegments(
      { role: "user", text: "@Mini Rdc @Webcodex @Ego(lite) MCP @GitHub 检查所有连接器" },
      { knownConnectors: known, maxIcons: 2 },
    );
    expect(res.overflowIcons).toBe(2);
    expect(res.segments).toEqual([
      { type: "connector", name: "Mini Rdc", raw: "@Mini Rdc" },
      { type: "connector", name: "Webcodex", raw: "@Webcodex" },
      { type: "text", text: "检查所有连接器" },
    ]);
  });

  test("strips StyleX Material ligature glyphs (keyboard_arrow_down) and recognizes connector spans inside spark-thinking-steps", () => {
    const makeText = (t: string): any => ({ nodeType: 3, textContent: t });
    const makeSpan = (t: string, testId?: string, children?: any[]): any => ({
      nodeType: 1,
      tagName: "SPAN",
      textContent: t,
      childElementCount: children ? children.length : 0,
      childNodes: children ?? [makeText(t)],
      getAttribute: (k: string) => (k === "data-testid" ? (testId ?? null) : null),
      matches: (sel: string) => Boolean(testId && sel.includes(testId)),
      querySelector: () => null,
    });
    const modelEl: any = {
      nodeType: 1,
      tagName: "SECTION",
      childElementCount: 1,
      childNodes: [
        makeSpan("", "spark-thinking-steps", [
          makeSpan("正在深入思考…"),
          makeSpan("keyboard_arrow_down"),
          makeText(" 查看截图图片 "),
          makeSpan("Mini Rdc"),
          makeText(" Running script"),
        ]),
      ],
      getAttribute: () => null,
      matches: () => false,
      querySelector: () => null,
    };
    const res = buildNavRowSegments(
      { role: "model", text: "正在深入思考…keyboard_arrow_down 查看截图图片 Mini Rdc Running script", el: modelEl },
      { knownConnectors: known },
    );
    expect(res.segments).toEqual([
      { type: "text", text: "正在深入思考… 查看截图图片" },
      { type: "connector", name: "Mini Rdc", raw: "@Mini Rdc" },
      { type: "text", text: "Running script" },
    ]);
    expect(isChromeNavText("model", "思考完毕")).toBe(true);
    expect(isChromeNavText("model", "思考完畢")).toBe(true);
  });

  test("v0.2.276: BetterNavigator reconciles rows and .ggpp-nav-ci icon pool in-place without replaceChildren jitter", () => {
    const navSrc = readFileSync(resolve(HERE, "index.ts"), "utf8");
    const renderSrc = readFileSync(resolve(HERE, "../connectorIcons/render.ts"), "utf8");
    const ciSrc = readFileSync(resolve(HERE, "../connectorIcons/index.ts"), "utf8");
    expect(navSrc).toContain("reconcileContainerChildren(ticks, desiredTicks)");
    expect(navSrc).toContain("reconcileContainerChildren(list, desiredRows)");
    expect(navSrc).not.toContain("list.replaceChildren(");
    expect(navSrc).not.toContain("ticks.replaceChildren(");
    expect(navSrc).not.toContain(".ggpp-nav-ci:last-child");
    expect(navSrc).toContain("contain: layout paint;");
    expect(navSrc).toContain("entry.iconPool");
    expect(renderSrc).toContain('decoding: "sync"');
    expect(ciSrc).toContain(".ggpp-nav-rail, [data-ggpp-own]");
  });
});
