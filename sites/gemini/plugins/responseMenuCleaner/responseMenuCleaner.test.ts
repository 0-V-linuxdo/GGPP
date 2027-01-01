import { describe, expect, test } from "bun:test";
import {
  countVisibleResponseMenuItems,
  findLikeButton,
  findOrphanedDividers,
  findStarButton,
  isLikeButton,
  isLikeButtonActive,
  isProtectedGgppElement,
  isResponseMoreTrigger,
  isResponseOverflowMenu,
  isStarButtonActive,
  matchBuiltInResponseItem,
  matchesCustomHidden,
  resolveClickableTarget,
  RESPONSE_MENU_ITEMS,
  shouldHideResponseItem,
  type ElementLike,
} from "./rules";

interface FakeNode extends ElementLike {
  tagName: string;
  className: string;
  attrs: Record<string, string>;
  children: FakeNode[];
  parentElement: FakeNode | null;
  hidden: boolean;
  style: { display: string; removeProperty?: (k: string) => void };
  tabIndex?: number;
  hasAttribute?: (k: string) => boolean;
  removeAttribute?: (k: string) => void;
  cloneNode?: (deep?: boolean) => FakeNode;
  replaceWith?: (other: FakeNode) => void;
  prepend?: (...nodes: FakeNode[]) => void;
  dataset: Record<string, string>;
  listeners: Record<string, ((e: any) => void)[]>;
  classList: {
    contains: (c: string) => boolean;
    add: (...cs: string[]) => void;
    remove: (...cs: string[]) => void;
    toggle: (c: string, force?: boolean) => boolean;
  };
  setAttribute: (k: string, v: string) => void;
  getAttribute: (k: string) => string | null;
  append: (...nodes: FakeNode[]) => void;
  insertBefore: (node: FakeNode, ref: FakeNode | null) => FakeNode;
  remove: () => void;
  addEventListener: (ev: string, fn: (e: any) => void) => void;
  click: () => void;
}

function matchesSimple(node: FakeNode, sel: string): boolean {
  return sel
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .some((part) => {
      // Split compound selector like button.ggpp-star-btn or .cls[attr="val"]
      const attrMatches = Array.from(part.matchAll(/\[([^\]=^$*]+)(?:([*^$]?)=['"]?([^'"\]]+)['"]?)?(?:\s+i)?\]/gi));
      const base = part.replace(/\[[^\]]+\]/g, "");
      const classes = base.match(/\.[A-Za-z0-9_-]+/g)?.map((c) => c.slice(1)) ?? [];
      const idMatch = base.match(/#([A-Za-z0-9_-]+)/);
      const tag = base.replace(/[.#][A-Za-z0-9_-]+/g, "").trim().toLowerCase();

      if (tag && tag !== "*" && node.tagName.toLowerCase() !== tag) return false;
      if (idMatch && node.attrs.id !== idMatch[1]) return false;
      for (const cls of classes) {
        if (!node.classList.contains(cls)) return false;
      }
      for (const m of attrMatches) {
        const attrName = m[1].trim();
        const op = m[2] ?? "";
        const expected = m[3];
        const actual = node.getAttribute(attrName);
        if (actual == null) return false;
        if (expected !== undefined) {
          const ci = /i\]$/i.test(m[0]);
          const a = ci ? actual.toLowerCase() : actual;
          const b = ci ? expected.toLowerCase() : expected;
          if (op === "" && a !== b) return false;
          if (op === "*" && !a.includes(b)) return false;
          if (op === "^" && !a.startsWith(b)) return false;
          if (op === "$" && !a.endsWith(b)) return false;
        }
      }
      return true;
    });
}

function makeNode(
  tagName: string,
  opts: {
    className?: string;
    text?: string;
    attrs?: Record<string, string>;
    children?: FakeNode[];
    hidden?: boolean;
  } = {},
): FakeNode {
  const classes = new Set((opts.className ?? "").split(/\s+/).filter(Boolean));
  const attrs: Record<string, string> = { ...(opts.attrs ?? {}) };
  let ownText = opts.text ?? "";
  const children: FakeNode[] = [];
  const listeners: Record<string, ((e: any) => void)[]> = {};

  const node: FakeNode = {
    tagName: tagName.toUpperCase(),
    get className() {
      return Array.from(classes).join(" ");
    },
    set className(v: string) {
      classes.clear();
      for (const c of v.split(/\s+/).filter(Boolean)) classes.add(c);
    },
    attrs,
    children,
    parentElement: null,
    hidden: opts.hidden ?? false,
    style: { display: "", removeProperty: () => {} },
    hasAttribute(k: string) {
      return k in attrs;
    },
    removeAttribute(k: string) {
      delete attrs[k];
    },
    cloneNode(deep = false) {
      return makeNode(tagName, {
        className: Array.from(classes).join(" "),
        text: ownText,
        attrs: { ...attrs },
        children: deep ? children.map((c) => c.cloneNode!(true)) : [],
        hidden: node.hidden,
      });
    },
    replaceWith(other: FakeNode) {
      if (!node.parentElement) return;
      const idx = node.parentElement.children.indexOf(node);
      if (idx >= 0) {
        other.parentElement = node.parentElement;
        node.parentElement.children.splice(idx, 1, other);
        node.parentElement = null;
      }
    },
    prepend(...nodes: FakeNode[]) {
      for (const n of nodes.reverse()) {
        n.parentElement = node;
        children.unshift(n);
      }
    },
    dataset: new Proxy(
      {},
      {
        get: (_, prop: string) => {
          const kebab = "data-" + prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
          return attrs[kebab];
        },
        set: (_, prop: string, val: string) => {
          const kebab = "data-" + prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
          attrs[kebab] = String(val);
          return true;
        },
      },
    ),
    listeners,
    get textContent() {
      if (!children.length) return ownText;
      return [ownText, ...children.map((c) => c.textContent ?? "")].filter(Boolean).join(" ");
    },
    set textContent(v: string | null) {
      ownText = v ?? "";
      children.length = 0;
    },
    classList: {
      contains: (c: string) => classes.has(c),
      add: (...cs: string[]) => cs.forEach((c) => classes.add(c)),
      remove: (...cs: string[]) => cs.forEach((c) => classes.delete(c)),
      toggle: (c: string, force?: boolean) => {
        const next = force === undefined ? !classes.has(c) : force;
        if (next) classes.add(c);
        else classes.delete(c);
        return next;
      },
    },
    setAttribute(k: string, v: string) {
      if (k === "class") {
        node.className = v;
      } else {
        attrs[k] = String(v);
      }
    },
    getAttribute(k: string) {
      if (k === "class") return node.className;
      return k in attrs ? attrs[k] : null;
    },
    matches(sel: string) {
      return matchesSimple(node, sel);
    },
    closest(sel: string) {
      let cur: FakeNode | null = node;
      while (cur) {
        if (matchesSimple(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelector(sel: string) {
      for (const child of children) {
        if (matchesSimple(child, sel)) return child;
        const found = child.querySelector?.(sel);
        if (found) return found;
      }
      return null;
    },
    querySelectorAll(sel: string) {
      const out: FakeNode[] = [];
      const walk = (n: FakeNode) => {
        for (const child of n.children) {
          if (matchesSimple(child, sel)) out.push(child);
          walk(child);
        }
      };
      walk(node);
      return out;
    },
    append(...nodes: (FakeNode | string)[]) {
      for (const c of nodes) {
        if (typeof c === "string") {
          ownText += c;
          continue;
        }
        if (c.parentElement) c.remove();
        c.parentElement = node;
        children.push(c);
      }
    },
    insertBefore(newNode: FakeNode, ref: FakeNode | null) {
      if (newNode.parentElement) newNode.remove();
      newNode.parentElement = node;
      const idx = ref ? children.indexOf(ref) : -1;
      if (idx >= 0) children.splice(idx, 0, newNode);
      else children.push(newNode);
      return newNode;
    },
    remove() {
      if (!node.parentElement) return;
      const idx = node.parentElement.children.indexOf(node);
      if (idx >= 0) node.parentElement.children.splice(idx, 1);
      node.parentElement = null;
    },
    addEventListener(ev: string, fn: (e: any) => void) {
      (listeners[ev] ??= []).push(fn);
    },
    click() {
      const ev = { preventDefault() {}, stopPropagation() {} };
      for (const fn of listeners.click ?? []) fn(ev);
    },
  };

  if (opts.children) {
    node.append(...opts.children);
  }
  return node;
}

describe("responseMenuCleaner rules", () => {
  test("matches all built-in response overflow menu items in EN and ZH (Simplified & Traditional)", () => {
    const cases: [string, string][] = [
      ["Listen", "hideListen"],
      ["朗读", "hideListen"],
      ["收听", "hideListen"],
      ["语音朗读", "hideListen"],
      ["朗讀", "hideListen"],
      ["Export to Docs", "hideExportToDocs"],
      ["导出到 Google 文档", "hideExportToDocs"],
      ["导出到文档", "hideExportToDocs"],
      ["匯出至 Google 文件", "hideExportToDocs"],
      ["Export conversation history", "hideExportHistory"],
      ["导出对话历史", "hideExportHistory"],
      ["导出聊天记录", "hideExportHistory"],
      ["匯出對話紀錄", "hideExportHistory"],
      ["Draft in Gmail", "hideDraftInGmail"],
      ["在 Gmail 中起草", "hideDraftInGmail"],
      ["在 Gmail 中创建草稿", "hideDraftInGmail"],
      ["在 Gmail 中建立草稿", "hideDraftInGmail"],
      ["Report legal issue", "hideReportLegal"],
      ["报告法律问题", "hideReportLegal"],
      ["举报法律问题", "hideReportLegal"],
      ["回報法律問題", "hideReportLegal"],
      ["Modify response", "hideModifyResponse"],
      ["修改回答", "hideModifyResponse"],
      ["修改回复", "hideModifyResponse"],
      ["修改回覆", "hideModifyResponse"],
      ["Double-check response", "hideDoubleCheck"],
      ["核查回答", "hideDoubleCheck"],
      ["复查回答", "hideDoubleCheck"],
      ["複查回答", "hideDoubleCheck"],
      ["Export to Sheets", "hideExportOther"],
      ["Export to Colab", "hideExportOther"],
      ["Export to Replit", "hideExportOther"],
      ["导出到表格", "hideExportOther"],
      ["导出到 Colab", "hideExportOther"],
      ["Share", "hideShare"],
      ["分享", "hideShare"],
      ["分享和导出", "hideShare"],
      ["Show response details", "hideResponseDetails"],
      ["View response details", "hideResponseDetails"],
      ["查看回覆詳細資料", "hideResponseDetails"],
      ["查看回复详情", "hideResponseDetails"],
      ["Used 4 Neon model", "hideModelFooter"],
      ["使用了 Gemini 2.5 Pro 模型", "hideModelFooter"],
      ["Create new branch", "hideBranch"],
      ["建立新的分支對話", "hideBranch"],
    ];

    for (const [label, expectedKey] of cases) {
      const hit = matchBuiltInResponseItem(label);
      expect(hit?.settingKey).toBe(expectedKey);
    }
    expect(RESPONSE_MENU_ITEMS.length).toBe(12);
  });

  test("falls back to data-test-id and fonticon when label is localized or unrecognized", () => {
    expect(matchBuiltInResponseItem("Écouter", { fontIcon: "volume_up" })?.settingKey).toBe("hideListen");
    expect(matchBuiltInResponseItem("Écouter", { fontIcon: "brand_awareness" })?.settingKey).toBe("hideListen");
    expect(matchBuiltInResponseItem("Signaler", { fontIcon: "flag" })?.settingKey).toBe("hideReportLegal");
    expect(matchBuiltInResponseItem("Unknown", { testId: "export-to-docs-button" })?.settingKey).toBe("hideExportToDocs");
    expect(matchBuiltInResponseItem("Unknown", { testId: "response-export-docs-item" })?.settingKey).toBe("hideExportToDocs");
    expect(matchBuiltInResponseItem("Unknown", { testId: "draft-in-gmail-btn" })?.settingKey).toBe("hideDraftInGmail");
    expect(matchBuiltInResponseItem("Unknown", { testId: "response-export-gmail-item" })?.settingKey).toBe("hideDraftInGmail");
    expect(matchBuiltInResponseItem("Unknown", { testId: "response-thinking-steps-item" })?.settingKey).toBe("hideResponseDetails");
    expect(matchBuiltInResponseItem("Unknown", { testId: "branch-button" })?.settingKey).toBe("hideBranch");
    expect(matchBuiltInResponseItem("Unknown", { fontIcon: "route" })?.settingKey).toBe("hideResponseDetails");
  });

  test("isResponseOverflowMenu identifies Gemini response overflow menu and strictly rejects other popups", () => {
    // 1. Positive: response overflow menu (English)
    const responseMenuEn = makeNode("div", {
      className: "mat-mdc-menu-panel",
      attrs: { role: "menu" },
      children: [
        makeNode("button", { attrs: { role: "menuitem" }, text: "Listen" }),
        makeNode("button", { attrs: { role: "menuitem" }, text: "Export to Docs" }),
        makeNode("button", { attrs: { role: "menuitem" }, text: "Export conversation history" }),
        makeNode("button", { attrs: { role: "menuitem" }, text: "Draft in Gmail" }),
        makeNode("button", { attrs: { role: "menuitem" }, text: "Report legal issue" }),
        makeNode("mat-divider"),
        makeNode("div", { text: "Used 4 Neon model" }),
      ],
    });
    expect(isResponseOverflowMenu(responseMenuEn)).toBe(true);

    // 2. Positive: response overflow menu (Chinese)
    const responseMenuZh = makeNode("div", {
      className: "mat-mdc-menu-panel",
      attrs: { role: "menu" },
      children: [
        makeNode("button", { attrs: { role: "menuitem" }, text: "朗读" }),
        makeNode("button", { attrs: { role: "menuitem" }, text: "导出到 Google 文档" }),
        makeNode("button", { attrs: { role: "menuitem" }, text: "在 Gmail 中起草" }),
        makeNode("button", { attrs: { role: "menuitem" }, text: "报告法律问题" }),
      ],
    });
    expect(isResponseOverflowMenu(responseMenuZh)).toBe(true);

    // 3. Reject: Settings popup
    const settingsPopup = makeNode("div", {
      className: "mat-mdc-menu-panel desktop-settings-menu",
      attrs: { role: "menu" },
      children: [
        makeNode("button", { attrs: { role: "menuitem" }, text: "Usage limits" }),
        makeNode("button", { attrs: { role: "menuitem" }, text: "Manage subscription" }),
        makeNode("button", { attrs: { role: "menuitem" }, text: "Theme" }),
      ],
    });
    expect(isResponseOverflowMenu(settingsPopup)).toBe(false);

    // 4. Reject: Model picker
    const modelPicker = makeNode("div", {
      className: "mat-mdc-menu-panel",
      attrs: { role: "menu" },
      children: [
        makeNode("button", { attrs: { role: "menuitem", "data-test-id": "bard-mode-option-fast" }, text: "Fast" }),
        makeNode("button", { attrs: { role: "menuitem", "data-test-id": "bard-mode-option-pro" }, text: "Pro" }),
      ],
    });
    expect(isResponseOverflowMenu(modelPicker)).toBe(false);

    // 5. Reject: Sidebar conversation menu
    const conversationMenu = makeNode("div", {
      className: "mat-mdc-menu-panel",
      attrs: { role: "menu" },
      children: [
        makeNode("button", { attrs: { role: "menuitem" }, text: "Pin" }),
        makeNode("button", { attrs: { role: "menuitem" }, text: "Rename" }),
        makeNode("button", { attrs: { role: "menuitem" }, text: "Delete" }),
        makeNode("button", { attrs: { role: "menuitem" }, text: "Mark as unread" }),
      ],
    });
    expect(isResponseOverflowMenu(conversationMenu)).toBe(false);

    // 6. Reject: @ mention popup
    const mentionHost = makeNode("at-mentions-menu");
    const mentionPopup = makeNode("div", {
      className: "mat-mdc-menu-panel",
      attrs: { role: "menu" },
      children: [makeNode("button", { attrs: { role: "menuitem" }, text: "Listen" })],
    });
    mentionHost.append(mentionPopup);
    expect(isResponseOverflowMenu(mentionPopup)).toBe(false);

    // 7. Reject: Tools drawer
    const toolsDrawer = makeNode("toolbox-drawer");
    const toolsMenu = makeNode("div", {
      className: "mat-mdc-menu-panel",
      attrs: { role: "menu" },
      children: [makeNode("button", { attrs: { role: "menuitem" }, text: "Deep Research" })],
    });
    toolsDrawer.append(toolsMenu);
    expect(isResponseOverflowMenu(toolsMenu)).toBe(false);

    // 8. Reject: GG++ modal/flyout
    const ggppLayer = makeNode("div", { attrs: { id: "ggpp-layer" } });
    const ggppMenu = makeNode("div", {
      className: "mat-mdc-menu-panel ggpp-native-flyout",
      attrs: { role: "menu" },
      children: [makeNode("button", { attrs: { role: "menuitem" }, text: "Listen" })],
    });
    ggppLayer.append(ggppMenu);
    expect(isResponseOverflowMenu(ggppMenu)).toBe(false);
  });

  test("matchesCustomHidden supports comma/newline-separated case-insensitive matching and protects GG++", () => {
    const custom = "export to colab, draft in gmail\n导出聊天记录";
    expect(matchesCustomHidden("Export to Colab", custom)).toBe(true);
    expect(matchesCustomHidden("Draft in Gmail", custom)).toBe(true);
    expect(matchesCustomHidden("导出聊天记录", custom)).toBe(true);
    expect(matchesCustomHidden("Listen", custom)).toBe(false);
    expect(matchesCustomHidden("GG++", "gg++, listen")).toBe(false);

    const enabled = new Set<string>(["hideReportLegal"]);
    expect(shouldHideResponseItem("Report legal issue", enabled, "")).toBe(true);
    expect(shouldHideResponseItem("Listen", enabled, "")).toBe(false);
    expect(shouldHideResponseItem("Listen", enabled, "listen")).toBe(true);
    expect(isProtectedGgppElement(makeNode("button", { className: "ggpp-rmc-moved-item" }), "Star")).toBe(true);
  });

  test("findOrphanedDividers hides leading, trailing (hidden model footer), and consecutive dividers", () => {
    // Trailing divider when "Used 4 Neon model" footer is hidden
    const divBeforeFooter = makeNode("mat-divider");
    const footer = makeNode("div", { className: "ggpp-rmc-hidden", text: "Used 4 Neon model" });
    const content = makeNode("div", {
      className: "mat-mdc-menu-content",
      children: [
        makeNode("button", { attrs: { role: "menuitem" }, text: "Listen" }),
        makeNode("button", { attrs: { role: "menuitem" }, text: "Export to Docs" }),
        divBeforeFooter,
        footer,
      ],
    });
    const panel = makeNode("div", { className: "mat-mdc-menu-panel", children: [content] });

    expect(findOrphanedDividers(panel)).toEqual([divBeforeFooter]);

    // When footer is visible, divider is NOT orphaned
    footer.classList.remove("ggpp-rmc-hidden");
    expect(findOrphanedDividers(panel)).toEqual([]);

    // Leading + consecutive dividers
    const divLead = makeNode("hr");
    const divMid1 = makeNode("div", { attrs: { role: "separator" } });
    const divMid2 = makeNode("div", { attrs: { role: "separator" } });
    const panel2 = makeNode("div", {
      className: "mat-mdc-menu-panel",
      children: [
        makeNode("button", { className: "ggpp-rmc-hidden", attrs: { role: "menuitem" }, text: "Listen" }),
        divLead,
        makeNode("button", { attrs: { role: "menuitem" }, text: "Export to Docs" }),
        divMid1,
        makeNode("button", { className: "ggpp-rmc-hidden", attrs: { role: "menuitem" }, text: "Draft in Gmail" }),
        divMid2,
        makeNode("button", { attrs: { role: "menuitem" }, text: "Report legal issue" }),
      ],
    });
    const orphans = findOrphanedDividers(panel2);
    expect(orphans).toContain(divLead);
    expect(orphans).toContain(divMid2);
    expect(orphans).not.toContain(divMid1);
  });
});

describe("responseMenuCleaner Like & Star move-to-menu helpers", () => {
  test("findLikeButton, isLikeButtonActive, findStarButton, isStarButtonActive, and isResponseMoreTrigger work accurately", () => {
    const innerLikeBtn = makeNode("button", {
      attrs: { "aria-label": "Good response", "aria-pressed": "false" },
      children: [makeNode("mat-icon", { attrs: { fonticon: "thumb_up" } })],
    });
    const likeWrapper = makeNode("thumb-up-button", { children: [innerLikeBtn] });
    const moreBtn = makeNode("button", {
      attrs: { "data-test-id": "more-menu-button", "aria-label": "More", "aria-haspopup": "menu" },
      children: [makeNode("mat-icon", { attrs: { fonticon: "more_vert" } })],
    });
    const starBtn = makeNode("button", {
      className: "ggpp-star-btn",
      attrs: { "aria-pressed": "true", "aria-label": "Star" },
    });
    const actions = makeNode("message-actions", {
      children: [likeWrapper, moreBtn, starBtn],
    });

    expect(isLikeButton(likeWrapper)).toBe(true);
    expect(findLikeButton(actions)).toBe(likeWrapper);
    expect(resolveClickableTarget(likeWrapper)).toBe(innerLikeBtn);
    expect(isLikeButtonActive(likeWrapper)).toBe(false);

    // Thumbs-down / Bad response buttons across zh-CN, zh-TW, and English must NEVER match isLikeButton or findLikeButton!
    for (const bad of [
      makeNode("button", {
        attrs: { "aria-label": "Bad response" },
        children: [makeNode("span", { attrs: { fonticon: "thumb_down" } })],
      }),
      makeNode("button", { attrs: { "aria-label": "回应不好" } }),
      makeNode("button", { attrs: { "aria-label": "不喜欢" } }),
      makeNode("button", { attrs: { "aria-label": "有待加強" } }),
      makeNode("button", { className: "ggpp-fallback-dislike-btn", attrs: { "aria-label": "回应不好" } }),
    ]) {
      expect(isLikeButton(bad)).toBe(false);
    }

    innerLikeBtn.setAttribute("aria-pressed", "true");
    expect(isLikeButtonActive(likeWrapper)).toBe(true);

    expect(findStarButton(actions)).toBe(starBtn);
    expect(isStarButtonActive(starBtn)).toBe(true);

    expect(isResponseMoreTrigger(moreBtn)).toBe(true);
    expect(isResponseMoreTrigger(likeWrapper)).toBe(false);
    expect(isResponseMoreTrigger(starBtn)).toBe(false);
  });

  test("syncMovedMenuItems injects Like and Star idempotently before footer divider, proxies clicks, and cleans up", async () => {
    const prevDoc = (globalThis as any).document;
    const prevNode = (globalThis as any).Node;
    // Minimal DOM factory so `h()` and `icon()` from src/lib/dom work in Bun unit tests.
    (globalThis as any).Node = {
      [Symbol.hasInstance]: (v: unknown) => Boolean(v && typeof v === "object" && "tagName" in v),
    };
    (globalThis as any).document = {
      createElement: (tag: string) => makeNode(tag),
      createElementNS: (_ns: string, tag: string) => makeNode(tag),
      createTextNode: (t: string) => makeNode("#text", { text: t }),
    };

    try {
      const { syncMovedMenuItems } = await import("./index");

      const footerDiv = makeNode("mat-divider");
      const footerEl = makeNode("div", { text: "Used 4 Neon model" });
      const content = makeNode("div", {
        className: "mat-mdc-menu-content",
        children: [
          makeNode("button", { attrs: { role: "menuitem" }, text: "Listen" }),
          footerDiv,
          footerEl,
        ],
      });
      const panel = makeNode("div", { className: "mat-mdc-menu-panel", children: [content] });

      let likeClicks = 0;
      let starClicks = 0;
      const specs = [
        { kind: "like" as const, label: "Good response", active: false, onTrigger: () => likeClicks++ },
        { kind: "star" as const, label: "Star", active: false, onTrigger: () => starClicks++ },
      ];

      // First injection
      syncMovedMenuItems(panel as unknown as HTMLElement, specs);
      const moved1 = Array.from(content.querySelectorAll(".ggpp-rmc-moved-item"));
      expect(moved1.length).toBe(2);
      // Positioned right before the footer divider
      expect(content.children.indexOf(moved1[0])).toBe(1);
      expect(content.children.indexOf(moved1[1])).toBe(2);
      expect(content.children.indexOf(footerDiv)).toBe(3);

      // Idempotent re-sync does not duplicate or replace nodes
      syncMovedMenuItems(panel as unknown as HTMLElement, specs);
      const moved2 = Array.from(content.querySelectorAll(".ggpp-rmc-moved-item"));
      expect(moved2.length).toBe(2);
      expect(moved2[0]).toBe(moved1[0]);
      expect(moved2[1]).toBe(moved1[1]);

      // Clicking proxies to native button callback
      moved2[0].click();
      moved2[1].click();
      expect(likeClicks).toBe(1);
      expect(starClicks).toBe(1);

      // Updating active state updates label & active class
      syncMovedMenuItems(panel as unknown as HTMLElement, [
        { kind: "like", label: "Liked", active: true, onTrigger: () => likeClicks++ },
        { kind: "star", label: "Unstar", active: true, onTrigger: () => starClicks++ },
      ]);
      const moved3 = Array.from(content.querySelectorAll(".ggpp-rmc-moved-item"));
      expect(moved3.length).toBe(2);
      expect(moved3[0].classList.contains("ggpp-rmc-active")).toBe(true);
      expect(moved3[1].classList.contains("ggpp-rmc-active")).toBe(true);

      // Disabling removes injected items cleanly
      syncMovedMenuItems(panel as unknown as HTMLElement, []);
      expect(Array.from(content.querySelectorAll(".ggpp-rmc-moved-item")).length).toBe(0);
    } finally {
      (globalThis as any).document = prevDoc;
      (globalThis as any).Node = prevNode;
    }
  });

  test("syncMovedMenuItems clones native sibling menu item template for pixel-aligned styling", async () => {
    const prevDoc = (globalThis as any).document;
    const prevNode = (globalThis as any).Node;
    (globalThis as any).Node = {
      [Symbol.hasInstance]: (v: unknown) => Boolean(v && typeof v === "object" && "tagName" in v),
    };
    (globalThis as any).document = {
      createElement: (tag: string) => makeNode(tag),
      createElementNS: (_ns: string, tag: string) => makeNode(tag),
      createTextNode: (t: string) => makeNode("#text", { text: t }),
    };

    try {
      const { syncMovedMenuItems } = await import("./index");
      const nativeIcon = makeNode("gem-icon", { className: "gem-menu-item-icon" });
      const nativeLabel = makeNode("span", { className: "gds-body-s gem-menu-item-label", text: "Listen" });
      const nativeRow = makeNode("button", {
        className: "mat-mdc-menu-item mat-focus-indicator lm-menu-item-theme",
        attrs: { role: "menuitem", id: "native-listen", "data-test-id": "listen-btn" },
        children: [nativeIcon, nativeLabel],
      });
      const content = makeNode("div", {
        className: "mat-mdc-menu-content",
        children: [nativeRow],
      });
      const panel = makeNode("div", { className: "mat-mdc-menu-panel", children: [content] });

      syncMovedMenuItems(panel as unknown as HTMLElement, [
        { kind: "like", label: "Good response", active: false, onTrigger: () => {} },
      ]);

      const moved = content.querySelector(".ggpp-rmc-moved-item");
      expect(moved).toBeTruthy();
      expect(moved!.classList.contains("lm-menu-item-theme")).toBe(true);
      expect(moved!.classList.contains("ggpp-native-item")).toBe(true);
      expect(moved!.classList.contains("ggpp-rmc-fallback")).toBe(false);
      expect(moved!.getAttribute("id")).toBeNull();
      expect(moved!.getAttribute("data-test-id")).toBeNull();
      expect(moved!.querySelector(".gem-menu-item-label")?.textContent).toBe("Good response");
      expect(moved!.querySelector(".ggpp-native-icon.gem-menu-item-icon.ggpp-rmc-moved-icon")).toBeTruthy();
    } finally {
      (globalThis as any).document = prevDoc;
      (globalThis as any).Node = prevNode;
    }
  });
});

describe("responseMenuCleaner inline action & menus coexistence", () => {
  test("resolveInlineButtonAction supports menu, hide, keep and legacy boolean fallback", async () => {
    const { resolveInlineButtonAction } = await import("./index");
    expect(resolveInlineButtonAction("menu", true)).toBe("menu");
    expect(resolveInlineButtonAction("hide", true)).toBe("hide");
    expect(resolveInlineButtonAction("keep", true)).toBe("keep");
    expect(resolveInlineButtonAction(undefined, false)).toBe("keep");
    expect(resolveInlineButtonAction(undefined, true)).toBe("menu");
    expect(resolveInlineButtonAction(undefined, undefined)).toBe("menu");
  });

  test("menus/index.ts ignores .ggpp-rmc-moved-item when checking whether fill() already ran", async () => {
    const { readFileSync } = await import("node:fs");
    const menusSrc = readFileSync(new URL("../menus/index.ts", import.meta.url), "utf8");
    expect(menusSrc).toContain('!panel.querySelector(".ggpp-native-item:not(.ggpp-rmc-moved-item)")');
  });

  test("menus/index.ts inserts ggpp-native-sep after .ggpp-rmc-moved-item and syncMovedMenuItems anchors before ggpp-native-sep", async () => {
    const { readFileSync } = await import("node:fs");
    const menusSrc = readFileSync(new URL("../menus/index.ts", import.meta.url), "utf8");
    expect(menusSrc).toContain('const moved = [...panel.querySelectorAll<HTMLElement>(".ggpp-rmc-moved-item")];');
    expect(menusSrc).toContain('tail.after(h("div", { class: "ggpp-native-item ggpp-native-sep", role: "separator" }), ...nodes)');
    const rmcSrc = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    expect(rmcSrc).toContain('el.classList.contains("ggpp-native-sep")');
  });
});

describe("responseMenuCleaner Island UI fallback item alignment", () => {
  test("CSS aligns Island UI [role=menu] .ggpp-rmc-fallback to 36px height, 8px padding, and rgb(230, 230, 230) dark color without overriding active states", async () => {
    const { readFileSync } = await import("node:fs");
    const rmcSrc = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    expect(rmcSrc).toContain(':where([role="menu"]:not(gem-menu):not(.mat-mdc-menu-panel):not(.mat-mdc-menu-content)) .ggpp-rmc-moved-item.ggpp-rmc-fallback');
    expect(rmcSrc).toContain(".ggpp-rmc-moved-item.ggpp-rmc-fallback.ggpp-rmc-island");
    expect(rmcSrc).toContain("height: 36px;");
    expect(rmcSrc).toContain("min-height: 36px;");
    expect(rmcSrc).toContain("padding: 8px;");
    expect(rmcSrc).toContain("color: rgb(230, 230, 230);");
    expect(rmcSrc).toContain(":not(.ggpp-rmc-active)");
  });

  test("syncMovedMenuItems stamps ggpp-rmc-island on fallback buttons inside Island UI [role=menu]", async () => {
    const { syncMovedMenuItems } = await import("./index");
    const prevDoc = (globalThis as any).document;
    const prevNode = (globalThis as any).Node;
    class FakeEl {
      tagName: string;
      children: FakeEl[] = [];
      parentElement: FakeEl | null = null;
      attrs = new Map<string, string>();
      classes = new Set<string>();
      textContent = "";
      dataset: Record<string, string> = {};
      classList = {
        add: (...cs: string[]) => cs.forEach((c) => this.classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
        contains: (c: string) => this.classes.has(c),
        toggle: (c: string, force?: boolean) => (force === false ? this.classes.delete(c) : this.classes.add(c)),
      };
      constructor(tag: string, attrs?: Record<string, string>) {
        this.tagName = tag.toUpperCase();
        for (const [k, v] of Object.entries(attrs ?? {})) this.attrs.set(k, v);
      }
      set className(v: string) {
        this.classes = new Set(v.split(/\s+/).filter(Boolean));
      }
      get className() {
        return [...this.classes].join(" ");
      }
      getAttribute(k: string) { return this.attrs.get(k) ?? null; }
      setAttribute(k: string, v: string) {
        if (k === "class") this.className = v;
        else this.attrs.set(k, v);
      }
      hasAttribute(k: string) { return this.attrs.has(k); }
      closest() { return null; }
      append(...nodes: FakeEl[]) {
        for (const n of nodes) {
          if (typeof n === "string") { this.textContent += n; continue; }
          n.parentElement = this;
          this.children.push(n);
        }
      }
      remove() {
        if (!this.parentElement) return;
        this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
        this.parentElement = null;
      }
      addEventListener() {}
      querySelector(sel: string): FakeEl | null { return this.querySelectorAll(sel)[0] ?? null; }
      querySelectorAll(sel: string): FakeEl[] {
        const out: FakeEl[] = [];
        for (const c of this.children) {
          if (sel === ".ggpp-rmc-moved-item" && c.classes.has("ggpp-rmc-moved-item")) out.push(c);
          if (sel.includes("ggpp-rmc-moved-item") && c.classes.has("ggpp-rmc-moved-item")) {
            const m = sel.match(/data-ggpp-rmc-moved="([^"]+)"/);
            if (!m || c.attrs.get("data-ggpp-rmc-moved") === m[1]) out.push(c);
          }
          out.push(...c.querySelectorAll(sel));
        }
        return out;
      }
    }
    (globalThis as any).Node = FakeEl;
    (globalThis as any).document = {
      createElement: (tag: string) => new FakeEl(tag),
      createElementNS: (_ns: string, tag: string) => new FakeEl(tag),
      createTextNode: (t: string) => t,
    };
    try {
      const islandMenu = new FakeEl("div", { role: "menu" });
      syncMovedMenuItems(islandMenu as unknown as HTMLElement, [
        { kind: "like", label: "赞", active: false, onTrigger: () => {} },
        { kind: "star", label: "收藏", active: false, onTrigger: () => {} },
      ]);
      expect(islandMenu.children.length).toBe(2);
      for (const item of islandMenu.children) {
        expect(item.classList.contains("ggpp-rmc-fallback")).toBe(true);
        expect(item.classList.contains("ggpp-rmc-island")).toBe(true);
      }
    } finally {
      (globalThis as any).document = prevDoc;
      (globalThis as any).Node = prevNode;
    }
  });

  test("isResponseOverflowMenu rejects Island #at-mentions-v2-panel and extractItemText falls back to aria-label", async () => {
    const mentionMenu = {
      tagName: "DIV",
      className: "",
      textContent: "Listen Export to Docs Report legal issue",
      closest: (sel: string) => (sel.includes("#at-mentions-v2-panel") ? {} : null),
      querySelector: () => null,
    };
    expect(isResponseOverflowMenu(mentionMenu)).toBe(false);

    const { extractItemText } = await import("./index");
    const ariaOnlyRow = {
      querySelector: () => null,
      getAttribute: (k: string) => (k === "aria-label" ? "Export to Docs" : null),
      cloneNode: () => ({ querySelectorAll: () => [], textContent: "" }),
    } as unknown as Element;
    expect(extractItemText(ariaOnlyRow)).toBe("Export to Docs");
  });

  test("extractItemText strips Island UI .lumi-symbols / font-variation-settings icon ligatures so Draft in Gmail matches", async () => {
    const { extractItemText } = await import("./index");
    let strippedSel = "";
    const islandDraftRow = {
      querySelector: () => null,
      getAttribute: () => null,
      cloneNode: () => {
        const clone = {
          textContent: "mail Draft in Gmail",
          querySelectorAll: (sel: string) => {
            strippedSel = sel;
            if (sel.includes(".lumi-symbols") && sel.includes("font-variation-settings")) {
              return [{ remove: () => { clone.textContent = "Draft in Gmail"; } }];
            }
            return [];
          },
        };
        return clone;
      },
    } as unknown as Element;

    const label = extractItemText(islandDraftRow);
    expect(strippedSel).toContain(".lumi-symbols");
    expect(strippedSel).toContain("[style*='font-variation-settings']");
    expect(label).toBe("Draft in Gmail");
    expect(shouldHideResponseItem(label, new Set(["hideDraftInGmail"]), "")).toBe(true);
  });

  test("matchBuiltInResponseItem prioritizes label/testId over fontIcon and avoids generic description/article false positives", () => {
    // Explicit label always wins even if an earlier rule's fontIcon is present.
    expect(matchBuiltInResponseItem("Draft in Gmail", { fontIcon: "docs" })?.settingKey).toBe("hideDraftInGmail");
    expect(matchBuiltInResponseItem("Report legal issue", { fontIcon: "docs" })?.settingKey).toBe("hideReportLegal");
    // Generic document icons ("description", "article") do not falsely hide unrelated items as Export to Docs.
    expect(matchBuiltInResponseItem("Export to Markdown", { fontIcon: "description" })).toBeNull();
    expect(matchBuiltInResponseItem("Read article", { fontIcon: "article" })).toBeNull();
    // Specific Docs icons still work as localized fallback.
    expect(matchBuiltInResponseItem("ドキュメントにエクスポート", { fontIcon: "docs" })?.settingKey).toBe("hideExportToDocs");
    expect(matchBuiltInResponseItem("ドキュメントにエクスポート", { fontIcon: "docs_add_on" })?.settingKey).toBe("hideExportToDocs");
  });

  test("countVisibleResponseMenuItems detects empty panels when all rows are hidden vs visible siblings, moved items, or footer", () => {
    const docsRow = makeNode("div", { attrs: { role: "menuitem" }, text: "Export to Docs" });
    const gmailRow = makeNode("div", {
      className: "ggpp-rmc-hidden",
      attrs: { role: "menuitem" },
      text: "Draft in Gmail",
      hidden: true,
    });
    const panel = makeNode("div", {
      attrs: { role: "menu" },
      children: [docsRow, gmailRow],
    });

    // Only Draft in Gmail hidden -> Export to Docs still visible.
    expect(countVisibleResponseMenuItems(panel)).toBe(1);

    // Both hidden -> 0 visible items (triggers .ggpp-rmc-empty-panel collapse).
    docsRow.classList.add("ggpp-rmc-hidden");
    docsRow.hidden = true;
    expect(countVisibleResponseMenuItems(panel)).toBe(0);

    // Nested button inside a hidden menuitem does not falsely count as visible.
    docsRow.append(makeNode("button", { text: "Inner" }));
    expect(countVisibleResponseMenuItems(panel)).toBe(0);

    // A visible moved Like item keeps the panel non-empty.
    const movedLike = makeNode("button", {
      className: "ggpp-rmc-moved-item",
      attrs: { role: "menuitem", "data-ggpp-rmc-moved": "like" },
      text: "Good response",
    });
    panel.append(movedLike);
    expect(countVisibleResponseMenuItems(panel)).toBe(1);
    movedLike.remove();

    // A visible model footer also keeps the panel non-empty.
    const footer = makeNode("div", { text: "Used 4 Neon model" });
    panel.append(footer);
    expect(countVisibleResponseMenuItems(panel)).toBe(1);
    footer.classList.add("ggpp-rmc-hidden");
    expect(countVisibleResponseMenuItems(panel)).toBe(0);
  });

  test("CSS guards wrapper collapsing against visible siblings and defines .ggpp-rmc-empty-panel", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    expect(src).toContain(':is([role="menu"], .mat-mdc-menu-content, gem-menu) > .ggpp-rmc-hidden-wrap:not([role^="menuitem"]):not(.ggpp-native-item):not(.ggpp-rmc-moved-item)');
    expect(src).toContain(".ggpp-rmc-inline-wrap-hidden");
    expect(src).toContain(".ggpp-rmc-empty-panel");
    expect(src).toContain(".ggpp-rmc-hidden.ggpp-native-sep");
  });

  test("when all native rows (Export to Docs, Draft in Gmail) are hidden, Used <model> model stays visible without stray leading divider or empty-panel collapse", async () => {
    const { classifyMenuTrigger, resolveTailInsertAnchor } = await import("../menus/index");
    const { MENU_PANEL_SEL } = await import("../menus/overlayMenu");

    // 1. Island UI menu with hidden Export to Docs & Draft in Gmail inside single-child wrappers.
    const docsRow = makeNode("div", {
      className: "ggpp-rmc-hidden",
      attrs: { role: "menuitem" },
      text: "Export to Docs",
      hidden: true,
    });
    const docsWrap = makeNode("div", { children: [docsRow] });
    const gmailRow = makeNode("div", {
      className: "ggpp-rmc-hidden",
      attrs: { role: "menuitem" },
      text: "Draft in Gmail",
      hidden: true,
    });
    const gmailWrap = makeNode("div", { children: [gmailRow] });
    const panel = makeNode("div", {
      attrs: { role: "menu", "data-ggpp-menus-ready": "1" },
      children: [docsWrap, gmailWrap],
    });

    // resolveTailInsertAnchor steps out of gmailWrap so injected model info is a direct child of panel.
    const insertAnchor = resolveTailInsertAnchor(
      panel as unknown as HTMLElement,
      gmailRow as unknown as HTMLElement,
    );
    expect(insertAnchor as unknown).toBe(gmailWrap);

    // Injecting Used 4 Neon model (without leading sep) keeps panel non-empty (count === 1).
    const modelInfo = makeNode("div", {
      className: "ggpp-native-item ggpp-native-info",
      attrs: { role: "menuitem", "aria-disabled": "true", "data-ggpp-item": "ggpp-response-model" },
      text: "Used 4 Neon model",
    });
    panel.append(modelInfo);
    expect(countVisibleResponseMenuItems(panel)).toBe(1);

    // If menus ran first and inserted .ggpp-native-sep before RMC hid all native rows,
    // findOrphanedDividers treats .ggpp-native-sep as a leading orphaned divider even when
    // the hidden native rows are wrapped in single-child divs.
    const sep = makeNode("div", {
      className: "ggpp-native-item ggpp-native-sep",
      attrs: { role: "separator" },
    });
    const panelWithLeadingSep = makeNode("div", {
      attrs: { role: "menu", "data-ggpp-menus-ready": "1" },
      children: [docsWrap, gmailWrap, sep, modelInfo],
    });
    expect(findOrphanedDividers(panelWithLeadingSep)).toEqual([sep]);

    // When a moved item or visible native item precedes .ggpp-native-sep, it is NOT orphaned.
    const movedLike = makeNode("button", {
      className: "ggpp-rmc-moved-item",
      attrs: { role: "menuitem", "data-ggpp-rmc-moved": "like" },
      text: "Good response",
    });
    const panelWithMoved = makeNode("div", {
      attrs: { role: "menu", "data-ggpp-menus-ready": "1" },
      children: [docsWrap, gmailWrap, movedLike, sep, modelInfo],
    });
    expect(findOrphanedDividers(panelWithMoved)).toEqual([]);

    // 2. Island UI trigger inside [data-testid="chat-response-action-bar"] outside model-response
    // still classifies as "message" and resolves the sibling model-response.
    const modelResp = makeNode("section", { attrs: { "data-test-id": "model-response" } });
    const moreBtn = makeNode("button", { attrs: { "aria-label": "More", "data-testid": "response-more-button" } });
    const actionBar = makeNode("div", {
      attrs: { "data-testid": "chat-response-action-bar" },
      children: [moreBtn],
    });
    makeNode("div", {
      attrs: { "data-testid": "latest-turn-exchange" },
      children: [modelResp, actionBar],
    });
    const ctx = classifyMenuTrigger(
      moreBtn as unknown as HTMLElement,
      {
        modelResponse: "model-response, [data-test-id='model-response'], [data-testid='model-response']",
        responseActions: "message-actions, [data-testid='chat-response-action-bar']",
        conversationRow: "[data-test-id='conversation']",
        conversationLink: "a[href*='/app/']",
        conversationMenuButton: "[data-test-id='conversation-actions-menu-icon-button']",
      } as any,
    );
    expect(ctx.location).toBe("message");
    expect(ctx.message as unknown).toBe(modelResp);

    // 3. Portal listbox selector is included in MENU_PANEL_SEL and RMC waits for data-ggpp-menus-ready.
    expect(MENU_PANEL_SEL).toContain("[data-base-ui-portal] [role='listbox']");
    expect(MENU_PANEL_SEL).toContain("[data-floating-ui-portal] [role='listbox']");

    const fs = await import("node:fs");
    const rmcSrc = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    const menusSrc = fs.readFileSync(new URL("../menus/index.ts", import.meta.url), "utf8");
    expect(rmcSrc).toContain('panel.getAttribute("data-ggpp-menus-ready") === "1"');
    expect(rmcSrc).toContain('attributeFilter: ["data-ggpp-menus-ready"]');
    expect(menusSrc).toContain('!n.classList.contains("ggpp-rmc-hidden")');
    expect(menusSrc).toContain('panel.classList.remove("ggpp-rmc-empty-panel")');
  });

  test("proactively detects empty Island response-more-button via React fiber items and rejects copy/share menu buttons", async () => {
    const {
      countVisibleFiberResponseMenuItems,
      countVisibleResponseMenuItems,
      isResponseMoreTrigger,
      readIslandMoreMenuFiberItems,
    } = await import("./rules");

    // Rejects response-copy-button & response-share-export-button even when aria-haspopup="menu"
    const copyMenuBtn = makeNode("button", {
      attrs: { "data-testid": "response-copy-button", "aria-haspopup": "menu", "aria-label": "Copy" },
    });
    const shareMenuBtn = makeNode("button", {
      attrs: { "data-testid": "response-share-export-button", "aria-haspopup": "menu", "aria-label": "Share & export" },
    });
    const realMoreBtn = makeNode("button", {
      attrs: { "data-testid": "response-more-button", "aria-haspopup": "menu", "aria-label": "More" },
    });
    expect(isResponseMoreTrigger(copyMenuBtn)).toBe(false);
    expect(isResponseMoreTrigger(shareMenuBtn)).toBe(false);
    expect(isResponseMoreTrigger(realMoreBtn)).toBe(true);

    // Reads items array from <Menu data-testid="response-more-menu" items={wi}> React fiber ancestor
    (realMoreBtn as any).__reactFiber$island = {
      memoizedProps: { "data-testid": "response-more-button" },
      return: {
        memoizedProps: {
          "data-testid": "response-more-menu",
          items: [
            { id: "branch-divider", type: "divider" },
            { id: "report-legal-issue", type: "action", dataTestId: "report-legal-issue-button", label: "Report legal issue", icon: "flag" },
            { id: "share", type: "action", dataTestId: "share-button", label: "Share", icon: "share" },
          ],
        },
        return: null,
      },
    };
    const fiberItems = readIslandMoreMenuFiberItems(realMoreBtn);
    expect(fiberItems?.length).toBe(3);

    // Only Report legal hidden -> Share still visible (count = 1)
    expect(
      countVisibleFiberResponseMenuItems(fiberItems!, new Set(["hideReportLegal"]), ""),
    ).toBe(1);

    // Report legal hidden + noShareLink active -> 0 visible items left -> auto-hide ⋯ trigger!
    expect(
      countVisibleFiberResponseMenuItems(fiberItems!, new Set(["hideReportLegal"]), "", { noShareLinkActive: true }),
    ).toBe(0);

    // Also treats [data-ggpp-no-share-link="1"] as hidden in DOM panel item counting
    const shareDomItem = makeNode("button", {
      attrs: { role: "menuitem", "data-ggpp-no-share-link": "1" },
      text: "Share",
    });
    const domPanel = makeNode("div", {
      attrs: { role: "menu" },
      children: [shareDomItem],
    });
    expect(countVisibleResponseMenuItems(domPanel)).toBe(0);
  });

  test("classifyMenuTrigger isolates multi-turn localized <article aria-label='對話'> without bleeding Turn 1 into Turn 2", async () => {
    const { classifyMenuTrigger } = await import("../menus/index");
    const sel = {
      modelResponse: "model-response, [data-test-id='model-response'], [data-testid='model-response']",
      userQuery: "user-query, [data-test-id='user-query'], [data-testid='user-query']",
      responseActions: "message-actions, [data-testid='chat-response-action-bar']",
      conversationTurn:
        ".conversation-container, [data-testid='latest-turn-exchange'], [data-turn-id]",
      conversationRow: "[data-test-id='conversation']",
      conversationLink: "a[href*='/app/']",
      conversationMenuButton: "[data-test-id='actions-menu-button']",
    } as any;

    const resp1 = makeNode("section", { attrs: { "data-test-id": "model-response" } });
    const bar1 = makeNode("div", { attrs: { "data-testid": "chat-response-action-bar" } });
    (bar1 as any).previousElementSibling = resp1;
    const turn1 = makeNode("div", { attrs: { id: "6dc679370153fcc6" }, children: [resp1, bar1] });

    const resp2 = makeNode("section", { attrs: { "data-test-id": "model-response" } });
    const more2 = makeNode("button", { attrs: { "data-testid": "response-more-button", "aria-label": "更多" } });
    const bar2 = makeNode("div", { attrs: { "data-testid": "chat-response-action-bar" }, children: [more2] });
    (bar2 as any).previousElementSibling = resp2;
    const turn2 = makeNode("div", { attrs: { id: "7ed890123456abcd" }, children: [resp2, bar2] });

    const listWrap = makeNode("div", { children: [turn1, turn2] });
    makeNode("article", { attrs: { "aria-label": "對話" }, children: [listWrap] });

    const classified = classifyMenuTrigger(more2 as unknown as HTMLElement, sel);
    expect(classified.location).toBe("message");
    expect(classified.message as unknown).toBe(resp2);
  });

  test("rejects zh-TW conversation actions menu (釘選 + 重新命名 + 下載 PDF + 匯出至文件) and zh-TW Settings menu (個人化智慧服務 / Gemini 記錄)", async () => {
    const zhTwConvMenu = makeNode("div", {
      attrs: { role: "menu" },
      children: [
        makeNode("div", { attrs: { role: "menuitem" }, text: "share_1分享對話" }),
        makeNode("div", { attrs: { role: "menuitem" }, text: "push_pin釘選" }),
        makeNode("div", { attrs: { role: "menuitem" }, text: "edit重新命名" }),
        makeNode("div", { attrs: { role: "menuitem" }, text: "download下載 PDF" }),
        makeNode("div", { attrs: { role: "menuitem" }, text: "docs匯出至文件" }),
      ],
    });
    expect(isResponseOverflowMenu(zhTwConvMenu)).toBe(false);

    const zhTwSettingsMenu = makeNode("div", {
      attrs: { role: "menu" },
      children: [
        makeNode("a", { attrs: { role: "menuitem" }, text: "個人化智慧服務" }),
        makeNode("a", { attrs: { role: "menuitem" }, text: "Gemini 記錄" }),
      ],
    });
    expect(isResponseOverflowMenu(zhTwSettingsMenu)).toBe(false);

    const { classifyMenuTrigger } = await import("../menus/index");
    const sel = {
      modelResponse: "[data-test-id='model-response']",
      userQuery: "[data-test-id='user-query']",
      responseActions: "[data-testid='chat-response-action-bar']",
      conversationTurn: "[data-testid='latest-turn-exchange']",
      conversationRow: "[data-test-id='conversation']",
      conversationLink: "a[href*='/app/'], a[data-conversation-id]",
      conversationMenuButton: "[data-test-id='conversation-actions-menu-icon-button']",
    } as any;
    const rowTrigger = makeNode("button", { attrs: { "aria-label": "更多動作選項" } });
    const link = makeNode("a", { attrs: { "data-conversation-id": "c_557e078cb4736ca1" } });
    makeNode("div", {
      attrs: { "data-test-id": "conversation", "data-conversation-id": "c_557e078cb4736ca1" },
      children: [link, rowTrigger],
    });
    const rowCtx = classifyMenuTrigger(rowTrigger as unknown as HTMLElement, sel);
    expect(rowCtx.location).toBe("conversation");
    expect(rowCtx.conversationId).toBe("557e078cb4736ca1");
  });

  test("proactively hides Legacy Angular message-actions More (...) button when all 4 core overflow items are hidden", async () => {
    const { isLegacyMoreMenuGuaranteedEmpty } = await import("./rules");
    const indexSrc = (await import("node:fs")).readFileSync(
      new URL("./index.ts", import.meta.url),
      "utf8",
    );

    expect(
      isLegacyMoreMenuGuaranteedEmpty(
        new Set(["hideListen", "hideExportToDocs", "hideDraftInGmail", "hideReportLegal"]),
      ),
    ).toBe(true);
    expect(
      isLegacyMoreMenuGuaranteedEmpty(
        new Set(["hideExportToDocs", "hideDraftInGmail", "hideReportLegal"]),
      ),
    ).toBe(false);
    expect(indexSrc).toContain('message-actions gem-icon-button:has(.ggpp-rmc-empty-trigger:not([aria-expanded="true"]))');
    expect(indexSrc).toContain('message-actions .more-menu-button-container:has(.ggpp-rmc-empty-trigger:not([aria-expanded="true"]))');
  });
});
