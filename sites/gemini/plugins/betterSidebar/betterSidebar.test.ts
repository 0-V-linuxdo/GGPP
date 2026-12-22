import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  classifySidebarNavItem,
  isIslandMoreButtonProbe,
  isIslandOverflowPath,
  isIslandSectionToggleProbe,
  isNewChatSidebarItem,
  isOverflowMoreMenu,
} from "./classifySidebarItem";
import betterSidebarPlugin, {
  buildIslandMenuItem,
  findIslandSectionToggle,
  isSidebarContentReady,
  resolveIslandHideTarget,
} from "./index";

describe("classifySidebarNavItem", () => {
  test("classifies Agent, Library, Images, Scheduled, and Customize across locales", () => {
    expect(classifySidebarNavItem({ href: "/agent", icon: "spark_outline", label: "Agent NEW" })).toBe("agent");
    expect(classifySidebarNavItem({ href: "/u/1/agent", label: "Agent 全新" })).toBe("agent");

    expect(classifySidebarNavItem({ testId: "library-side-nav-entry-button", href: "library", icon: "features", label: "库" })).toBe("library");
    expect(classifySidebarNavItem({ href: "/u/1/library", label: "Library" })).toBe("library");
    expect(classifySidebarNavItem({ href: "/library", icon: "features", label: "媒體庫" })).toBe("library");

    expect(classifySidebarNavItem({ href: "/u/1/images", icon: "imagesmode", label: "Images" })).toBe("images");
    expect(classifySidebarNavItem({ icon: "photo_library", label: "图片" })).toBe("images");

    expect(classifySidebarNavItem({ href: "/scheduled", icon: "schedule", label: "已安排" })).toBe("scheduled");
    expect(classifySidebarNavItem({ href: "/scheduled", icon: "schedule", label: "已排定" })).toBe("scheduled");
    expect(classifySidebarNavItem({ href: "/u/1/scheduled", label: "Scheduled" })).toBe("scheduled");

    expect(classifySidebarNavItem({ href: "/customize", icon: "settings_alt", label: "自定义" })).toBe("customize");
    expect(classifySidebarNavItem({ href: "/customize", icon: "settings_alt", label: "自訂" })).toBe("customize");
    expect(classifySidebarNavItem({ label: "Customize" })).toBe("customize");
  });

  test("ignores New chat, More, Notebooks, and conversation rows", () => {
    expect(classifySidebarNavItem({ testId: "new-chat-button", href: "/app", icon: "gemini_chat", label: "New chat" })).toBeNull();
    expect(classifySidebarNavItem({ testId: "overflow-side-nav-entry-button", icon: "more_horiz", label: "More" })).toBeNull();
    expect(classifySidebarNavItem({ testId: "new-notebook-button", href: "/notebooks/create", icon: "add_2", label: "New notebook" })).toBeNull();
    expect(classifySidebarNavItem({ testId: "conversation", href: "/u/1/app/37bde2ba5e2d90a0", label: "Library notes" })).toBeNull();
  });
});

describe("isOverflowMoreMenu", () => {
  test("matches when overflow-menu-item is present, More button is expanded, or Island overflow link exists", () => {
    expect(isOverflowMoreMenu({ hasOverflowMenuItem: true, moreButtonExpanded: false })).toBe(true);
    expect(isOverflowMoreMenu({ hasOverflowMenuItem: false, moreButtonExpanded: true })).toBe(true);
    expect(isOverflowMoreMenu({ hasOverflowMenuItem: false, moreButtonExpanded: false, hasOverflowNavLink: true })).toBe(true);
    expect(isOverflowMoreMenu({ hasOverflowMenuItem: false, moreButtonExpanded: false })).toBe(false);
  });
});

describe("Island UI probes", () => {
  test("isIslandMoreButtonProbe identifies More button across locales and rejects row actions", () => {
    expect(isIslandMoreButtonProbe({ ariaHasPopup: "menu", ariaLabel: "More navigation options", icon: "more_horiz", text: "more_horiz More" })).toBe(true);
    expect(isIslandMoreButtonProbe({ ariaHasPopup: "menu", ariaLabel: "更多導覽選項", text: "顯示更多" })).toBe(true);
    expect(isIslandMoreButtonProbe({ ariaHasPopup: "menu", text: "显示更多" })).toBe(true);
    expect(isIslandMoreButtonProbe({ ariaHasPopup: "menu", testId: "actions-menu-button", icon: "more_vert", text: "" })).toBe(false);
    expect(isIslandMoreButtonProbe({ ariaHasPopup: null, text: "More" })).toBe(false);
  });

  test("isIslandOverflowPath recognizes native BaseUI More menu links", () => {
    expect(isIslandOverflowPath("/videos")).toBe(true);
    expect(isIslandOverflowPath("/u/1/videos")).toBe(true);
    expect(isIslandOverflowPath("/labs")).toBe(true);
    expect(isIslandOverflowPath("/u/0/labs")).toBe(true);
    expect(isIslandOverflowPath("/app/37bde2ba5e2d90a0")).toBe(false);
  });

  test("isIslandSectionToggleProbe matches Notebooks section header across locales", () => {
    expect(isIslandSectionToggleProbe("notebooks", { ariaExpanded: "true", ariaLabel: "Notebooks" })).toBe(true);
    expect(isIslandSectionToggleProbe("notebooks", { ariaExpanded: "true", ariaLabel: "筆記本" })).toBe(true);
    expect(isIslandSectionToggleProbe("notebooks", { ariaExpanded: "false", ariaLabel: "笔记本" })).toBe(true);
    expect(isIslandSectionToggleProbe("notebooks", { ariaExpanded: "true", text: "Notebooks keyboard_arrow_down" })).toBe(true);
    expect(isIslandSectionToggleProbe("notebooks", { ariaExpanded: "true", text: "筆記本 chevron_right" })).toBe(true);
    expect(isIslandSectionToggleProbe("notebooks", { ariaExpanded: "true", testId: "new-notebook-button", ariaLabel: "New notebook" })).toBe(false);
    expect(isIslandSectionToggleProbe("notebooks", { ariaExpanded: null, ariaLabel: "Notebooks" })).toBe(false);
  });
});

describe("betterSidebar merged shortcut folding", () => {
  test("strips HIDE_MORE_ATTR on cloned More items and prefers visible native templates", () => {
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "index.ts"), "utf8");
    expect(src).toContain("clone.removeAttribute(HIDE_MORE_ATTR);");
    expect(src).toContain("!el.hasAttribute(HIDE_MORE_ATTR)");
  });

  test("exposes sidebarMore settings under betterSidebar with opt-in foldShortcuts default", () => {
    const def = (betterSidebarPlugin as any)({
      definePlugin: (d: any) => d,
      definePluginSettings: (d: any) => ({ def: d, store: {} }),
      OptionType: { BOOLEAN: 0, STRING: 1, NUMBER: 2, SELECT: 3, SLIDER: 4 },
      StartAt: { Init: 0, SiteReady: 1 },
    });
    expect(def.name).toBe("betterSidebar");
    expect(def.settings.def.hideNewChat.default).toBe(false);
    expect(def.settings.def.foldShortcuts.default).toBe(false);
    expect(def.settings.def.agent.default).toBe(true);
    expect(def.settings.def.dailyBrief.default).toBe(true);
    expect(def.settings.def.library.default).toBe(true);
    expect(def.settings.def.images.default).toBe(true);
    expect(def.settings.def.scheduled.default).toBe(true);
    expect(def.settings.def.customize.default).toBe(false);
  });
});

describe("isNewChatSidebarItem", () => {
  test("matches New chat across testId, icon, and locales without matching conversations", () => {
    expect(isNewChatSidebarItem({ testId: "new-chat-button" })).toBe(true);
    expect(isNewChatSidebarItem({ icon: "edit_square", label: "New chat" })).toBe(true);
    expect(isNewChatSidebarItem({ icon: "gemini_chat", label: "发起新对话" })).toBe(true);
    expect(isNewChatSidebarItem({ label: "新对话" })).toBe(true);
    expect(isNewChatSidebarItem({ testId: "conversation", label: "New chat" })).toBe(false);
    expect(isNewChatSidebarItem({ testId: "new-notebook-button", label: "New notebook" })).toBe(false);
  });
});

describe("isSidebarContentReady", () => {
  const fakeRoot = (opts: {
    loading?: boolean;
    containerLoaded?: boolean;
    hasContent?: boolean;
    hasContainer?: boolean;
    island?: boolean;
    islandReady?: boolean;
  }): ParentNode =>
    ({
      querySelector(sel: string) {
        if (sel.includes("data-sidenav-island-root")) {
          if (!opts.island) return null;
          return {
            querySelector: () => (opts.islandReady ? {} : null),
          };
        }
        if (sel.includes("loading-content-spinner-container.is-loading")) return opts.loading ? {} : null;
        if (sel.includes("sidenav-with-history-container")) {
          if (opts.hasContainer === false) return null;
          return {
            classList: { contains: (c: string) => c === "content-loaded" && !!opts.containerLoaded },
            querySelector: () => (opts.hasContent ? {} : null),
          };
        }
        return null;
      },
    }) as unknown as ParentNode;

  test("defers DOM injection while sidebar spinner is loading or container lacks content-loaded", () => {
    expect(isSidebarContentReady(fakeRoot({ loading: true, containerLoaded: false }))).toBe(false);
    expect(isSidebarContentReady(fakeRoot({ loading: false, containerLoaded: false, hasContent: false }))).toBe(false);
    expect(isSidebarContentReady(fakeRoot({ loading: true, containerLoaded: true }))).toBe(false);
  });

  test("allows DOM injection once content-loaded or sidebar sections/conversations are rendered", () => {
    expect(isSidebarContentReady(fakeRoot({ loading: false, containerLoaded: true }))).toBe(true);
    expect(isSidebarContentReady(fakeRoot({ loading: false, containerLoaded: false, hasContent: true }))).toBe(true);
    expect(isSidebarContentReady(fakeRoot({ hasContainer: false }))).toBe(true);
  });

  test("recognizes Island UI [data-sidenav-island-root] hydration state", () => {
    expect(isSidebarContentReady(fakeRoot({ island: true, islandReady: false }))).toBe(false);
    expect(isSidebarContentReady(fakeRoot({ island: true, islandReady: true }))).toBe(true);
  });
});

describe("Island UI DOM helpers", () => {
  interface MockEl {
    tagName: string;
    nodeType: 1;
    parentElement: MockEl | null;
    childNodes: MockNode[];
    attrs: Map<string, string>;
    classes: Set<string>;
    styleMap: Map<string, string>;
    listeners: Map<string, ((e: any) => void)[]>;
    isConnected: boolean;
    clicked: number;
    dispatched: any[];
    ownerDocument: any;
    style: { removeProperty: (k: string) => void };
    classList: { add: (...c: string[]) => void; remove: (...c: string[]) => void; contains: (c: string) => boolean };
    getAttribute: (k: string) => string | null;
    setAttribute: (k: string, v: string) => void;
    removeAttribute: (k: string) => void;
    hasAttribute: (k: string) => boolean;
    contains: (n: any) => boolean;
    matches: (sel: string) => boolean;
    closest: (sel: string) => any;
    querySelector: (sel: string) => any;
    querySelectorAll: (sel: string) => any[];
    cloneNode: (deep?: boolean) => MockEl;
    append: (...nodes: any[]) => void;
    replaceWith: (n: any) => void;
    addEventListener: (t: string, fn: (e: any) => void) => void;
    dispatchEvent: (e: any) => boolean;
    click: () => void;
    textContent: string;
    nextElementSibling: MockEl | null;
  }
  type MockNode = MockEl | { nodeType: 3; nodeValue: string; parentElement: MockEl | null };

  function makeText(text: string): { nodeType: 3; nodeValue: string; parentElement: MockEl | null } {
    return { nodeType: 3, nodeValue: text, parentElement: null };
  }

  function makeEl(tag: string, attrs: Record<string, string> = {}, children: MockNode[] = [], doc?: any): MockEl {
    const attrMap = new Map(Object.entries(attrs));
    const classes = new Set((attrs.class || "").split(/\s+/).filter(Boolean));
    const listeners = new Map<string, ((e: any) => void)[]>();
    const el: MockEl = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      parentElement: null,
      childNodes: [],
      attrs: attrMap,
      classes,
      styleMap: new Map(),
      listeners,
      isConnected: true,
      clicked: 0,
      dispatched: [],
      ownerDocument: doc,
      nextElementSibling: null,
      style: { removeProperty: (k: string) => el.styleMap.delete(k) },
      classList: {
        add: (...cs: string[]) => cs.forEach((c) => classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => classes.delete(c)),
        contains: (c: string) => classes.has(c),
      },
      getAttribute: (k: string) => (k === "class" ? [...classes].join(" ") || null : (attrMap.get(k) ?? null)),
      setAttribute: (k: string, v: string) => {
        attrMap.set(k, v);
        if (k === "class") {
          classes.clear();
          v.split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
        }
      },
      removeAttribute: (k: string) => attrMap.delete(k),
      hasAttribute: (k: string) => attrMap.has(k),
      contains(target: any) {
        if (target === el) return true;
        for (const ch of el.childNodes) {
          if (ch === target) return true;
          if (ch.nodeType === 1 && (ch as MockEl).contains(target)) return true;
        }
        return false;
      },
      matches(sel: string) {
        return sel.split(",").some((part) => {
          const s = part.trim();
          if (s === "nav") return el.tagName === "NAV";
          if (s === "a[href]") return el.tagName === "A" && el.hasAttribute("href");
          if (s === "button") return el.tagName === "BUTTON";
          if (s === "button[aria-expanded]") return el.tagName === "BUTTON" && el.hasAttribute("aria-expanded");
          if (s === "button[aria-haspopup='menu']" || s === 'button[aria-haspopup="menu"]') return el.tagName === "BUTTON" && el.getAttribute("aria-haspopup") === "menu";
          if (s === "[data-test-id='conversation']" || s === '[data-test-id="conversation"]') return el.getAttribute("data-test-id") === "conversation";
          if (s === "[data-testid='conversation']" || s === '[data-testid="conversation"]') return el.getAttribute("data-testid") === "conversation";
          if (s === "[data-sidenav-island-root]") return el.hasAttribute("data-sidenav-island-root");
          if (s === "[role='menu']" || s === '[role="menu"]') return el.getAttribute("role") === "menu";
          if (s === "[aria-hidden='true']") return el.getAttribute("aria-hidden") === "true";
          if (s === ".google-symbols") return el.classList.contains("google-symbols");
          if (s === ".lumi-symbols") return el.classList.contains("lumi-symbols");
          if (s === "mat-icon") return el.tagName === "MAT-ICON";
          if (s === "svg") return el.tagName === "SVG";
          if (s === ".label") return el.classList.contains("label");
          if (s === ".title-text") return el.classList.contains("title-text");
          return false;
        });
      },
      closest(sel: string) {
        let cur: MockEl | null = el;
        while (cur) {
          if (cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel: string) {
        const out: MockEl[] = [];
        const walk = (node: MockEl) => {
          for (const ch of node.childNodes) {
            if (ch.nodeType === 1) {
              const ce = ch as MockEl;
              if (ce.matches(sel)) out.push(ce);
              walk(ce);
            }
          }
        };
        walk(el);
        return out;
      },
      querySelector(sel: string) {
        return el.querySelectorAll(sel)[0] ?? null;
      },
      cloneNode(deep = false) {
        const clonedAttrs: Record<string, string> = {};
        for (const [k, v] of attrMap.entries()) clonedAttrs[k] = v;
        if (classes.size) clonedAttrs.class = [...classes].join(" ");
        const clonedChildren = deep
          ? el.childNodes.map((ch) => (ch.nodeType === 3 ? makeText(ch.nodeValue) : (ch as MockEl).cloneNode(true)))
          : [];
        return makeEl(tag, clonedAttrs, clonedChildren, el.ownerDocument);
      },
      append(...nodes: any[]) {
        for (const n of nodes) {
          n.parentElement = el;
          el.childNodes.push(n);
        }
      },
      replaceWith(next: any) {
        if (!el.parentElement) return;
        const idx = el.parentElement.childNodes.indexOf(el);
        if (idx >= 0) {
          next.parentElement = el.parentElement;
          el.parentElement.childNodes[idx] = next;
          el.parentElement = null;
        }
      },
      addEventListener(type: string, fn: (e: any) => void) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      dispatchEvent(e: any) {
        el.dispatched.push(e);
        for (const fn of listeners.get(e.type) ?? []) fn(e);
        return true;
      },
      click() {
        el.clicked++;
        el.dispatchEvent({ type: "click", preventDefault() {}, stopPropagation() {} });
      },
      get textContent(): string {
        return el.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : (c as MockEl).textContent)).join("");
      },
      set textContent(v: string) {
        el.childNodes = [makeText(v)];
      },
    };
    for (const ch of children) {
      ch.parentElement = el;
      el.childNodes.push(ch);
    }
    return el;
  }

  test("resolveIslandHideTarget hides exclusive 1-child and 2-child wrappers without touching shared containers", () => {
    const agentLink = makeEl("a", { href: "/agent" }, [makeText("Agent")]);
    const agentBadge = makeEl("div", {}, [makeText("NEW")]);
    const agentWrapper = makeEl("div", {}, [agentLink, agentBadge]);

    const libLink = makeEl("a", { href: "/library" }, [makeText("Library")]);
    const libWrapper = makeEl("div", {}, [libLink]);

    const moreBtn = makeEl("button", { "aria-haspopup": "menu" }, [makeText("More")]);
    const moreWrapper = makeEl("div", {}, [moreBtn]);

    const sharedList = makeEl("div", {}, [agentWrapper, libWrapper, moreWrapper]);
    const nav = makeEl("nav", { "aria-label": "其他動作選單" }, [sharedList]);

    expect(resolveIslandHideTarget(agentLink as any, nav as any)).toBe(agentWrapper as any);
    expect(resolveIslandHideTarget(libLink as any, nav as any)).toBe(libWrapper as any);
    expect(resolveIslandHideTarget(agentLink as any, nav as any)).not.toBe(sharedList as any);
    expect(resolveIslandHideTarget(agentLink as any, nav as any)).not.toBe(nav as any);
  });

  test("buildIslandMenuItem clones native BaseUI menuitem without moving React triggerEl and dispatches Escape + click", () => {
    const docDispatched: any[] = [];
    const fakeDoc = {
      querySelector: () => null,
      createElement: (tag: string) => makeEl(tag, {}, [], fakeDoc),
      dispatchEvent: (e: any) => {
        docDispatched.push(e);
        return true;
      },
    };
    const origNav = makeEl("nav", {}, [], fakeDoc);
    const origTrigger = makeEl(
      "a",
      { href: "/library" },
      [makeEl("span", { class: "google-symbols", "aria-hidden": "true" }, [makeText("features")], fakeDoc), makeEl("span", {}, [makeText("Library")], fakeDoc)],
      fakeDoc,
    );
    origNav.append(origTrigger);

    const nativeTemplate = makeEl(
      "a",
      { role: "menuitem", href: "/videos", class: "obf_item_cls", "data-highlighted": "" },
      [makeEl("span", { class: "google-symbols obf_ic", "aria-hidden": "true" }, [makeText("movie")], fakeDoc), makeEl("span", { class: "obf_lbl" }, [makeText("Videos")], fakeDoc)],
      fakeDoc,
    );
    const menu = makeEl("div", { role: "menu" }, [nativeTemplate], fakeDoc);

    const cloned = buildIslandMenuItem(
      nativeTemplate as any,
      {
        key: "library",
        label: "Library",
        icon: "features",
        href: "/library",
        itemEl: origTrigger as any,
        triggerEl: origTrigger as any,
      },
      () => {},
    ) as unknown as MockEl;
    menu.append(cloned);

    expect(origTrigger.parentElement).toBe(origNav);
    expect(cloned).not.toBe(origTrigger);
    expect(cloned.getAttribute("href")).toBe("/library");
    expect(cloned.getAttribute("data-ggpp-sidebar-more")).toBe("library");
    expect(cloned.hasAttribute("data-highlighted")).toBe(false);
    expect(cloned.classList.contains("obf_item_cls")).toBe(true);
    expect(cloned.textContent).toBe("featuresLibrary");

    const origKeyboardEvent = globalThis.KeyboardEvent;
    (globalThis as any).KeyboardEvent = class {
      type: string;
      key: string;
      constructor(type: string, init: any) {
        this.type = type;
        this.key = init?.key;
      }
    };
    try {
      cloned.click();
    } finally {
      (globalThis as any).KeyboardEvent = origKeyboardEvent;
    }

    expect(origTrigger.clicked).toBe(1);
    expect(menu.dispatched.some((e) => e.key === "Escape")).toBe(true);
    expect(docDispatched.some((e) => e.key === "Escape")).toBe(true);
  });

  test("findIslandSectionToggle locates Notebooks and All/Chats toggle buttons inside [data-sidenav-island-root]", () => {
    const nbBtn = makeEl("button", { "aria-expanded": "true", "aria-label": "筆記本" }, [makeText("筆記本")]);
    const allChatsBtn = makeEl("button", { "aria-expanded": "true", "aria-label": "展開或收合「全部」" }, [makeText("全部")]);
    const otherBtn = makeEl("button", { "aria-expanded": "true", "aria-label": "Other" }, [makeText("Other")]);
    const island = makeEl("div", { "data-sidenav-island-root": "" }, [otherBtn, nbBtn, allChatsBtn]);
    const root = makeEl("body", {}, [island]);

    expect(findIslandSectionToggle(root as any, "notebooks")).toBe(nbBtn as any);
    expect(findIslandSectionToggle(root as any, "chats")).toBe(allChatsBtn as any);
  });

  test("findIslandShortcutNavs discovers BOTH primary actions nav (Agent + New chat) and secondary actions nav (Library + More)", async () => {
    const { findIslandShortcutNavs } = await import("./index");
    const agentLink = makeEl("a", { href: "/agent" }, [makeText("Agent")]);
    const newChatLink = makeEl("a", { href: "/app", "data-test-id": "new-chat-button" }, [makeText("New chat")]);
    const primaryNav = makeEl("nav", { "aria-label": "主要動作選單" }, [
      makeEl("div", {}, [agentLink]),
      makeEl("div", {}, [newChatLink]),
    ]);

    const libLink = makeEl("a", { href: "/library" }, [makeText("Library")]);
    const moreBtn = makeEl("button", { "aria-haspopup": "menu", "aria-label": "更多導覽選項" }, [makeText("顯示更多")]);
    const secondaryNav = makeEl("nav", { "aria-label": "其他動作選單" }, [
      makeEl("div", {}, [libLink]),
      moreBtn,
    ]);

    const notebooksNav = makeEl("nav", { "aria-label": "筆記本" }, [
      makeEl("a", { href: "/notebooks/create" }, [makeText("新增筆記本")]),
    ]);
    const recentNav = makeEl("nav", { "aria-label": "近期對話" }, [
      makeEl("div", { "data-test-id": "conversation" }, [makeEl("a", { href: "/app/abc12345" }, [makeText("Chat 1")])]),
    ]);
    const outerNav = makeEl("nav", { "aria-label": "導覽" }, [primaryNav, secondaryNav, notebooksNav, recentNav]);
    const island = makeEl("div", { "data-sidenav-island-root": "" }, [outerNav]);

    const navs = findIslandShortcutNavs(island as any);
    expect(navs).toHaveLength(2);
    expect(navs).toContain(primaryNav as any);
    expect(navs).toContain(secondaryNav as any);
    expect(navs).not.toContain(outerNav as any);
    expect(navs).not.toContain(notebooksNav as any);
    expect(navs).not.toContain(recentNav as any);
  });

  test("buildIslandMenuItem strips target, rel, data-highlighted, and data-ve-uid when cloning /labs into an in-app shortcut", async () => {
    const { buildIslandMenuItem } = await import("./index");
    const labsTemplate = makeEl(
      "a",
      {
        role: "menuitem",
        href: "/labs",
        target: "_blank",
        rel: "noopener noreferrer",
        id: "base-ui-_r_1_",
        "data-highlighted": "",
        "data-ve-uid": "uid123",
      },
      [
        makeEl("span", { "aria-hidden": "true" }, [makeText("google_labs")]),
        makeEl("span", {}, [makeText("Labs")]),
      ],
    );
    const triggerEl = makeEl("a", { href: "/agent" }, [makeText("Agent")]);
    const cloned = buildIslandMenuItem(labsTemplate as any, {
      key: "agent",
      label: "Agent",
      icon: "smart_toy",
      href: "/agent",
      triggerEl: triggerEl as any,
    });
    expect(cloned.getAttribute("href")).toBe("/agent");
    expect(cloned.getAttribute("target")).toBeNull();
    expect(cloned.getAttribute("rel")).toBeNull();
    expect(cloned.getAttribute("id")).toBeNull();
    expect(cloned.getAttribute("data-highlighted")).toBeNull();
    expect(cloned.getAttribute("data-ve-uid")).toBeNull();
  });

  test("titleRowHover CSS covers current Neon Island [data-test-id='side-nav'] and bard-sidenav alongside [data-sidenav-island-root]", async () => {
    const { readFileSync } = await import("node:fs");
    const { dirname, join } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "index.ts"), "utf8");
    expect(src).toContain(
      ':is([data-sidenav-island-root], [data-test-id="side-nav"], [data-testid="side-nav"], bard-sidenav) :is(div, span):has(> .ggpp-sb-plus):not(:has(> button[aria-controls])) { opacity: 0; transition: opacity .15s; }',
    );
  });
});
