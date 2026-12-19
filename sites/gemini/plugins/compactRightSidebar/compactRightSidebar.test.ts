import { describe, expect, test } from "bun:test";
import {
  compactifyRightSidebarButton,
  extractButtonVisibleText,
  findRightSidebarEntryButtons,
  isRightSidebarEntryCandidate,
  restoreRightSidebarButton,
  RSB_ATTR,
  RSB_KIND_ATTR,
  RSB_ICON_CLASS,
  RSB_WRAP_ATTR,
  syncRightSidebarButtons,
} from "./index";

interface MiniEl {
  nodeType: number;
  tagName: string;
  className: string;
  nodeValue?: string;
  attrs: Record<string, string>;
  parentElement: MiniEl | null;
  childNodes: MiniEl[];
  ownerDocument: unknown;
  getAttribute(k: string): string | null;
  setAttribute(k: string, v: string): void;
  hasAttribute(k: string): boolean;
  removeAttribute(k: string): void;
  append(...nodes: MiniEl[]): void;
  remove(): void;
  matches(sel: string): boolean;
  closest(sel: string): MiniEl | null;
  querySelector(sel: string): MiniEl | null;
  querySelectorAll(sel: string): MiniEl[];
  getBoundingClientRect?: () => { top: number; left: number; right: number; bottom: number; width: number; height: number };
}

function makeText(text: string): MiniEl {
  return {
    nodeType: 3,
    tagName: "#text",
    className: "",
    nodeValue: text,
    attrs: {},
    parentElement: null,
    childNodes: [],
    ownerDocument: fakeDoc,
    getAttribute: () => null,
    setAttribute: () => {},
    hasAttribute: () => false,
    removeAttribute: () => {},
    append: () => {},
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.childNodes.indexOf(this);
      if (idx >= 0) this.parentElement.childNodes.splice(idx, 1);
      this.parentElement = null;
    },
    matches: () => false,
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
}

function matchSingleSelector(el: MiniEl, raw: string): boolean {
  if (el.nodeType !== 1) return false;
  const s = raw.trim();
  if (!s) return false;
  if (s.startsWith("#")) {
    return el.attrs.id === s.slice(1);
  }
  if (s.startsWith(".")) {
    return el.className.split(/\s+/).includes(s.slice(1));
  }
  if (s === "button") return el.tagName === "BUTTON";
  if (s === "[role='button']") return el.attrs.role === "button";
  if (s === "top-bar-actions") return el.tagName === "TOP-BAR-ACTIONS";
  if (s === "conversation-actions-icon") return el.tagName === "CONVERSATION-ACTIONS-ICON";
  if (s === "mat-icon") return el.tagName === "MAT-ICON";
  if (s === "svg") return el.tagName === "SVG";
  if (s === "[aria-hidden='true']") return el.attrs["aria-hidden"] === "true";
  if (s === `[${RSB_ATTR}="1"]`) return el.attrs[RSB_ATTR] === "1";
  const containsClass = s.match(/^\[class\*='([^']+)'(?:\s+i)?\]$/);
  if (containsClass) {
    return el.className.toLowerCase().includes(containsClass[1].toLowerCase());
  }
  const testIdContains = s.match(/^\[data-test-?id\*='([^']+)'(?:\s+i)?\]$/);
  if (testIdContains) {
    const val = (el.attrs["data-test-id"] ?? el.attrs["data-testid"] ?? "").toLowerCase();
    return val.includes(testIdContains[1].toLowerCase());
  }
  const testIdExact = s.match(/^\[data-test-?id='([^']+)'\]$/);
  if (testIdExact) {
    return el.attrs["data-test-id"] === testIdExact[1] || el.attrs["data-testid"] === testIdExact[1];
  }
  const attrExact = s.match(/^\[([a-z0-9_-]+)='([^']+)'\]$/i);
  if (attrExact) {
    return el.attrs[attrExact[1]] === attrExact[2];
  }
  const attrPresence = s.match(/^\[([a-z0-9_-]+)\]$/i);
  if (attrPresence) {
    return Object.prototype.hasOwnProperty.call(el.attrs, attrPresence[1]);
  }
  return el.tagName.toLowerCase() === s.toLowerCase();
}

function matchesAny(el: MiniEl, selectorList: string): boolean {
  return selectorList.split(",").some((part) => matchSingleSelector(el, part));
}

const fakeDoc = {
  createElement: (tag: string) => makeEl(tag),
  createElementNS: (_ns: string, tag: string) => makeEl(tag),
};

function makeEl(
  tag: string,
  opts: {
    className?: string;
    attrs?: Record<string, string>;
    kids?: Array<MiniEl | string>;
    rect?: { top: number; left: number; width: number; height: number };
  } = {},
): MiniEl {
  const el: MiniEl = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    className: opts.className ?? "",
    attrs: { ...(opts.attrs ?? {}) },
    parentElement: null,
    childNodes: [],
    ownerDocument: fakeDoc,
    ...(opts.rect
      ? {
          getBoundingClientRect: () => ({
            top: opts.rect!.top,
            left: opts.rect!.left,
            right: opts.rect!.left + opts.rect!.width,
            bottom: opts.rect!.top + opts.rect!.height,
            width: opts.rect!.width,
            height: opts.rect!.height,
          }),
        }
      : {}),
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(el.attrs, k) ? el.attrs[k] : null;
    },
    setAttribute(k, v) {
      el.attrs[k] = String(v);
      if (k === "class") el.className = String(v);
    },
    hasAttribute(k) {
      return Object.prototype.hasOwnProperty.call(el.attrs, k);
    },
    removeAttribute(k) {
      delete el.attrs[k];
    },
    append(...nodes) {
      for (const n of nodes) {
        n.remove();
        el.childNodes.push(n);
        n.parentElement = el;
      }
    },
    remove() {
      if (!el.parentElement) return;
      const idx = el.parentElement.childNodes.indexOf(el);
      if (idx >= 0) el.parentElement.childNodes.splice(idx, 1);
      el.parentElement = null;
    },
    matches(sel) {
      return matchesAny(el, sel);
    },
    closest(sel) {
      for (let cur: MiniEl | null = el; cur; cur = cur.parentElement) {
        if (matchesAny(cur, sel)) return cur;
      }
      return null;
    },
    querySelector(sel) {
      return el.querySelectorAll(sel)[0] ?? null;
    },
    querySelectorAll(sel) {
      const out: MiniEl[] = [];
      const walk = (n: MiniEl) => {
        for (const c of n.childNodes) {
          if (c.nodeType === 1) {
            if (matchesAny(c, sel)) out.push(c);
            walk(c);
          }
        }
      };
      walk(el);
      return out;
    },
  };
  for (const k of opts.kids ?? []) {
    el.append(typeof k === "string" ? makeText(k) : k);
  }
  return el;
}

describe("compactRightSidebar", () => {
  test("extractButtonVisibleText reads visible label while ignoring mat-icon ligatures and SR-only spans", () => {
    const btn = makeEl("button", {
      kids: [
        makeEl("mat-icon", { kids: ["dock_to_left"] }),
        makeEl("span", { className: "mdc-button__label", kids: ["  Getting started  "] }),
        makeEl("span", { className: "cdk-visually-hidden", kids: [" Opens side panel"] }),
      ],
    });
    expect(extractButtonVisibleText(btn as unknown as Element)).toBe("Getting started");
  });

  test("finds Getting started pill in top-bar-actions while excluding star, menu, upgrade, temp-chat, and mode buttons", () => {
    const gettingStartedBtn = makeEl("button", {
      className: "mdc-button",
      attrs: { title: "Getting started" },
      kids: [makeEl("span", { className: "mdc-button__label", kids: ["Getting started"] })],
    });
    const rsbHost = makeEl("remy-panel-entry", { kids: [gettingStartedBtn] });
    const upgradeBtn = makeEl("button", {
      attrs: { "data-test-id": "desktop-upgrade-tier2-button" },
      kids: ["Upgrade"],
    });
    const starBtn = makeEl("button", {
      className: "ggpp-star-btn",
      attrs: { "aria-label": "Starred messages" },
    });
    const tempBtn = makeEl("button", {
      className: "temp-chat-button",
      attrs: { "aria-label": "Temporary chat" },
    });
    const moreBtn = makeEl("button", {
      attrs: { "aria-label": "More options" },
      kids: [makeEl("mat-icon", { kids: ["more_vert"] })],
    });
    const moreHost = makeEl("conversation-actions-icon", { kids: [moreBtn] });
    const topBar = makeEl("top-bar-actions", {
      kids: [upgradeBtn, tempBtn, rsbHost, starBtn, moreHost],
    });
    const root = makeEl("div", { kids: [topBar] });

    expect(isRightSidebarEntryCandidate(gettingStartedBtn as unknown as Element)).toBe(true);
    expect(isRightSidebarEntryCandidate(upgradeBtn as unknown as Element)).toBe(false);
    expect(isRightSidebarEntryCandidate(starBtn as unknown as Element)).toBe(false);
    expect(isRightSidebarEntryCandidate(tempBtn as unknown as Element)).toBe(false);
    expect(isRightSidebarEntryCandidate(moreBtn as unknown as Element)).toBe(false);

    const found = findRightSidebarEntryButtons(root as unknown as ParentNode);
    expect(found).toHaveLength(1);
    expect(found[0]).toBe(gettingStartedBtn as unknown as HTMLElement);
  });

  test("compactifyRightSidebarButton converts pill to icon with native tooltip and restoreRightSidebarButton reverts cleanly", () => {
    const labelSpan = makeEl("span", { className: "mdc-button__label", kids: ["Getting started"] });
    const pillBtn = makeEl("button", {
      attrs: { title: "Getting started" },
      kids: [labelSpan],
    });
    const customWrap = makeEl("remy-workspace-pill", { kids: [pillBtn] });

    compactifyRightSidebarButton(pillBtn as unknown as HTMLElement);

    expect(pillBtn.getAttribute(RSB_ATTR)).toBe("1");
    expect(pillBtn.hasAttribute("title")).toBe(false);
    expect(pillBtn.getAttribute("data-ggpp-tooltip")).toBe("Getting started");
    expect(pillBtn.getAttribute("data-ggpp-tooltip-pos")).toBe("below");
    expect(pillBtn.getAttribute("aria-label")).toBe("Getting started");
    expect(pillBtn.querySelector(`.${RSB_ICON_CLASS}`)).not.toBeNull();
    expect(customWrap.getAttribute(RSB_WRAP_ATTR)).toBe("1");

    // Dynamic title update from Gemini updates tooltip without duplicating icon
    labelSpan.childNodes = [makeText("GG++ Refactor Plan")];
    labelSpan.childNodes[0].parentElement = labelSpan;
    compactifyRightSidebarButton(pillBtn as unknown as HTMLElement);
    expect(pillBtn.getAttribute("data-ggpp-tooltip")).toBe("GG++ Refactor Plan");
    expect(pillBtn.querySelectorAll(`.${RSB_ICON_CLASS}`)).toHaveLength(1);

    // Full reversible cleanup
    restoreRightSidebarButton(pillBtn as unknown as HTMLElement);
    expect(pillBtn.hasAttribute(RSB_ATTR)).toBe(false);
    expect(pillBtn.hasAttribute("data-ggpp-tooltip")).toBe(false);
    expect(pillBtn.getAttribute("title")).toBe("Getting started");
    expect(pillBtn.querySelector(`.${RSB_ICON_CLASS}`)).toBeNull();
    expect(customWrap.hasAttribute(RSB_WRAP_ATTR)).toBe(false);
  });

  test("collapses Computer and Chinese Computer top-bar pills with dedicated computer icon alongside right-sidebar pills", () => {
    const computerBtn = makeEl("button", {
      className: "mdc-button",
      attrs: { title: "Computer" },
      kids: [makeEl("span", { className: "mdc-button__label", kids: ["Computer"] })],
    });
    const zhComputerBtn = makeEl("button", {
      className: "mdc-button",
      kids: [makeEl("span", { className: "mdc-button__label", kids: ["电脑"] })],
    });
    const zhOpenComputerBtn = makeEl("button", {
      className: "mdc-button",
      attrs: { "aria-label": "打开电脑" },
      kids: [makeEl("span", { className: "mdc-button__label", kids: ["查看电脑"] })],
    });
    const ariaComputerBtn = makeEl("button", {
      className: "mdc-button",
      attrs: { "aria-label": "Open computer" },
      kids: [makeEl("span", { className: "mdc-button__label", kids: ["VM"] })],
    });
    const testIdVmBtn = makeEl("button", {
      className: "mdc-button",
      attrs: { "data-test-id": "sandbox-viewer-toggle" },
      kids: [makeEl("span", { className: "mdc-button__label", kids: ["Sandbox"] })],
    });
    const iconLigatureBtn = makeEl("button", {
      className: "mdc-button",
      kids: [
        makeEl("mat-icon", { kids: ["laptop_mac"] }),
        makeEl("span", { className: "mdc-button__label", kids: ["Workspace"] }),
      ],
    });
    const gettingStartedBtn = makeEl("button", {
      className: "mdc-button",
      kids: [makeEl("span", { className: "mdc-button__label", kids: ["Getting started"] })],
    });
    const tasksBtn = makeEl("button", {
      className: "mdc-button",
      kids: [makeEl("span", { className: "mdc-button__label", kids: ["Tasks"] })],
    });
    const filesBtn = makeEl("button", {
      className: "mdc-button",
      kids: [makeEl("span", { className: "mdc-button__label", kids: ["Files"] })],
    });
    const topBar = makeEl("top-bar-actions", {
      kids: [
        computerBtn,
        zhComputerBtn,
        zhOpenComputerBtn,
        ariaComputerBtn,
        testIdVmBtn,
        iconLigatureBtn,
        gettingStartedBtn,
        tasksBtn,
        filesBtn,
      ],
    });
    const root = makeEl("div", { kids: [topBar] });

    syncRightSidebarButtons(root as unknown as ParentNode);
    for (const c of [computerBtn, zhComputerBtn, zhOpenComputerBtn, ariaComputerBtn, testIdVmBtn, iconLigatureBtn]) {
      expect(c.getAttribute(RSB_ATTR)).toBe("1");
      expect(c.getAttribute(RSB_KIND_ATTR)).toBe("computer");
      expect(c.querySelector(`.${RSB_ICON_CLASS}`)?.getAttribute(RSB_KIND_ATTR)).toBe("computer");
    }
    expect(computerBtn.getAttribute("data-ggpp-tooltip")).toBe("Computer");
    expect(zhComputerBtn.getAttribute("data-ggpp-tooltip")).toBe("电脑");
    for (const s of [gettingStartedBtn, tasksBtn, filesBtn]) {
      expect(s.getAttribute(RSB_ATTR)).toBe("1");
      expect(s.getAttribute(RSB_KIND_ATTR)).toBe("sidebar");
      expect(s.querySelector(`.${RSB_ICON_CLASS}`)?.getAttribute(RSB_KIND_ATTR)).toBe("sidebar");
    }
  });

  test("syncRightSidebarButtons switches icon kind when a reused button changes from Tasks to Computer", () => {
    const labelSpan = makeEl("span", { className: "mdc-button__label", kids: ["Tasks"] });
    const reusedBtn = makeEl("button", {
      attrs: { title: "Tasks" },
      kids: [labelSpan],
    });
    const customWrap = makeEl("task-panel-entry", { kids: [reusedBtn] });
    const topBar = makeEl("top-bar-actions", { kids: [customWrap] });
    const root = makeEl("div", { kids: [topBar] });

    syncRightSidebarButtons(root as unknown as ParentNode);
    expect(reusedBtn.getAttribute(RSB_ATTR)).toBe("1");
    expect(reusedBtn.getAttribute(RSB_KIND_ATTR)).toBe("sidebar");
    expect(reusedBtn.querySelector(`.${RSB_ICON_CLASS}`)?.getAttribute(RSB_KIND_ATTR)).toBe("sidebar");

    // Simulate Angular/React reusing the button node for "Computer"
    labelSpan.childNodes = [makeText("Computer")];
    labelSpan.childNodes[0].parentElement = labelSpan;

    syncRightSidebarButtons(root as unknown as ParentNode);
    expect(reusedBtn.getAttribute(RSB_ATTR)).toBe("1");
    expect(reusedBtn.getAttribute(RSB_KIND_ATTR)).toBe("computer");
    expect(reusedBtn.getAttribute("data-ggpp-tooltip")).toBe("Computer");
    expect(reusedBtn.querySelector(`.${RSB_ICON_CLASS}`)?.getAttribute(RSB_KIND_ATTR)).toBe("computer");
  });

  test("compacts Getting started and other right-sidebar pills even when body/html/layout ancestors carry ggpp-* state classes", () => {
    const gettingStartedBtn = makeEl("button", {
      className: "mdc-button",
      kids: [makeEl("span", { className: "mdc-button__label", kids: ["Getting started"] })],
    });
    const openSidePanelBtn = makeEl("button", {
      className: "mdc-button",
      kids: [makeEl("span", { className: "mdc-button__label", kids: ["Open side panel"] })],
    });
    const starInnerBtn = makeEl("button", {
      kids: [makeEl("span", { kids: ["Starred"] })],
    });
    const starWrap = makeEl("span", {
      className: "ggpp-stars-wrap",
      kids: [starInnerBtn],
    });
    const computerBtn = makeEl("button", {
      className: "mdc-button",
      kids: [makeEl("span", { className: "mdc-button__label", kids: ["Computer"] })],
    });
    const moreHost = makeEl("conversation-actions-icon", {
      kids: [
        makeEl("button", {
          attrs: { "aria-label": "More options" },
          kids: [makeEl("mat-icon", { kids: ["more_vert"] })],
        }),
      ],
    });
    const rightSection = makeEl("div", {
      className: "right-section",
      kids: [gettingStartedBtn, openSidePanelBtn, computerBtn, starWrap, moreHost],
    });
    const topBar = makeEl("top-bar-actions", { kids: [rightSection] });
    const main = makeEl("main", { className: "chat-app ggpp-wide", kids: [topBar] });
    const body = makeEl("body", {
      className: "dark-theme ggpp-ms-compact-menu ggpp-ms-no-chevron ggpp-immersive-open",
      kids: [main],
    });
    const html = makeEl("html", {
      className: "ggpp-immersive-open",
      kids: [body],
    });

    const found = findRightSidebarEntryButtons(html as unknown as ParentNode);
    expect(found).toHaveLength(3);
    expect(found).toContain(gettingStartedBtn as unknown as HTMLElement);
    expect(found).toContain(openSidePanelBtn as unknown as HTMLElement);
    expect(found).toContain(computerBtn as unknown as HTMLElement);
    expect(found).not.toContain(starInnerBtn as unknown as HTMLElement);

    syncRightSidebarButtons(html as unknown as ParentNode);
    expect(gettingStartedBtn.getAttribute(RSB_ATTR)).toBe("1");
    expect(gettingStartedBtn.getAttribute(RSB_KIND_ATTR)).toBe("sidebar");
    expect(gettingStartedBtn.getAttribute("data-ggpp-tooltip")).toBe("Getting started");
    expect(openSidePanelBtn.getAttribute(RSB_ATTR)).toBe("1");
    expect(openSidePanelBtn.getAttribute(RSB_KIND_ATTR)).toBe("sidebar");
    expect(openSidePanelBtn.getAttribute("data-ggpp-tooltip")).toBe("Open side panel");
    expect(computerBtn.getAttribute(RSB_ATTR)).toBe("1");
    expect(computerBtn.getAttribute(RSB_KIND_ATTR)).toBe("computer");
    expect(computerBtn.getAttribute("data-ggpp-tooltip")).toBe("Computer");
    expect(starInnerBtn.hasAttribute(RSB_ATTR)).toBe(false);
  });

  test("does NOT scan [data-header-mode] chat-container on New Chat, while still finding Island UI remy-plan-pill next to conversation-actions-menu-icon-button", () => {
    const starterBtn1 = makeEl("button", { kids: [makeEl("span", { kids: ["Create image"] })] });
    const starterBtn2 = makeEl("button", { kids: [makeEl("span", { kids: ["Write anything"] })] });
    const composerDock = makeEl("div", {
      attrs: { "data-chat-composer-dock": "" },
      kids: [makeEl("button", { kids: ["Send"] })],
    });
    const newChatContainer = makeEl("div", {
      attrs: { "data-testid": "chat-container", "data-header-mode": "desktop-overlay" },
      kids: [starterBtn1, starterBtn2, composerDock],
    });

    // On New Chat, ZERO buttons inside [data-header-mode] should be transformed
    expect(findRightSidebarEntryButtons(newChatContainer as unknown as ParentNode)).toEqual([]);

    // On an Island UI conversation, the compact top-right overlay bar holds remy-plan-pill + conversation-actions-menu-icon-button
    const remyPill = makeEl("button", {
      attrs: { "data-test-id": "remy-plan-pill" },
      kids: [makeEl("span", { kids: ["Complete"] })],
    });
    const moreBtn = makeEl("button", {
      attrs: {
        "data-test-id": "conversation-actions-menu-icon-button",
        "aria-label": "Open menu for conversation actions.",
      },
      kids: [makeEl("span", { attrs: { "aria-hidden": "true" }, kids: ["more_vert"] })],
    });
    const topRightBar = makeEl("div", { kids: [remyPill, moreBtn] });
    const convInner = makeEl("div", { kids: [topRightBar, starterBtn1, composerDock] });
    const convContainer = makeEl("div", {
      attrs: { "data-testid": "chat-container", "data-header-mode": "desktop-overlay" },
      kids: [convInner],
    });

    const found = findRightSidebarEntryButtons(convContainer as unknown as ParentNode);
    expect(found).toHaveLength(1);
    expect(found).toContain(remyPill as unknown as HTMLElement);
    expect(found).not.toContain(moreBtn as unknown as HTMLElement);
    expect(found).not.toContain(starterBtn1 as unknown as HTMLElement);
  });

  test("excludes buttons inside #ggpp-layer even without ggpp-* class on the button itself", () => {
    const layerBtn = makeEl("button", {
      kids: [makeEl("span", { kids: ["Getting started"] })],
    });
    const layer = makeEl("div", {
      attrs: { id: "ggpp-layer" },
      kids: [layerBtn],
    });
    expect(isRightSidebarEntryCandidate(layerBtn as unknown as Element)).toBe(false);
    expect(layer.querySelector("button")).toBe(layerBtn);
  });
});

describe("compactRightSidebar Traditional Chinese exclusions", () => {
  test("collapses zh-TW 電腦 top-bar pill with computer icon alongside right-sidebar pills", () => {
    const computerBtn = makeEl("button", {
      attrs: { "aria-label": "電腦" },
      kids: [makeEl("span", { kids: ["電腦"] })],
    });
    const rsbBtn = makeEl("button", {
      attrs: { "aria-label": "快速入門" },
      kids: [makeEl("span", { kids: ["快速入門"] })],
    });
    const topBar = makeEl("top-bar-actions", {
      kids: [computerBtn, rsbBtn],
    });
    const root = makeEl("div", { kids: [topBar] });
    syncRightSidebarButtons(root as unknown as ParentNode);
    expect(rsbBtn.getAttribute(RSB_ATTR)).toBe("1");
    expect(rsbBtn.getAttribute(RSB_KIND_ATTR)).toBe("sidebar");
    expect(computerBtn.getAttribute(RSB_ATTR)).toBe("1");
    expect(computerBtn.getAttribute(RSB_KIND_ATTR)).toBe("computer");
    expect(computerBtn.getAttribute("data-ggpp-tooltip")).toBe("電腦");
  });
});

describe("compactRightSidebar Neon Island plain-div top-right pills", () => {
  test("collapses plain-div Computer + Getting started pills outside <header> and <top-bar-actions>", () => {
    const computerBtn = makeEl("button", {
      kids: [
        makeEl("svg", {}),
        makeEl("span", { kids: ["Computer"] }),
      ],
    });
    const gettingStartedBtn = makeEl("button", {
      kids: [makeEl("span", { kids: ["Getting started"] })],
    });
    const dynamicSiblingBtn = makeEl("button", {
      kids: [makeEl("span", { kids: ["GG++ Refactor Plan"] })],
    });
    const plainTopRightBar = makeEl("div", {
      kids: [computerBtn, gettingStartedBtn, dynamicSiblingBtn],
    });
    const islandRoot = makeEl("div", {
      attrs: { "data-chat-island-root": "" },
      kids: [
        makeEl("div", { attrs: { "data-testid": "latest-turn-exchange" } }),
      ],
    });
    const page = makeEl("declared-route-island-page", {
      kids: [plainTopRightBar, islandRoot],
    });

    const found = findRightSidebarEntryButtons(page as unknown as ParentNode);
    expect(found).toHaveLength(3);
    expect(found).toContain(computerBtn as unknown as HTMLElement);
    expect(found).toContain(gettingStartedBtn as unknown as HTMLElement);
    expect(found).toContain(dynamicSiblingBtn as unknown as HTMLElement);

    syncRightSidebarButtons(page as unknown as ParentNode);
    expect(computerBtn.getAttribute(RSB_ATTR)).toBe("1");
    expect(computerBtn.getAttribute(RSB_KIND_ATTR)).toBe("computer");
    expect(computerBtn.getAttribute("data-ggpp-tooltip")).toBe("Computer");
    expect(gettingStartedBtn.getAttribute(RSB_ATTR)).toBe("1");
    expect(gettingStartedBtn.getAttribute(RSB_KIND_ATTR)).toBe("sidebar");
    expect(gettingStartedBtn.getAttribute("data-ggpp-tooltip")).toBe("Getting started");
    expect(dynamicSiblingBtn.getAttribute(RSB_ATTR)).toBe("1");
    expect(dynamicSiblingBtn.getAttribute(RSB_KIND_ATTR)).toBe("sidebar");
  });

  test("respects top-right header strip geometry and excludes hidden, mid-page, left-side, and dialog buttons", () => {
    const prevWindow = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = { innerWidth: 1440 };
    try {
      const topRightComputer = makeEl("button", {
        rect: { top: 14, left: 1120, width: 110, height: 36 },
        kids: [makeEl("span", { kids: ["Computer"] })],
      });
      const topRightGettingStarted = makeEl("button", {
        rect: { top: 14, left: 1242, width: 140, height: 36 },
        kids: [makeEl("span", { kids: ["Getting started"] })],
      });
      const hiddenPill = makeEl("button", {
        rect: { top: 0, left: 0, width: 0, height: 0 },
        kids: [makeEl("span", { kids: ["Computer"] })],
      });
      const midPageBtn = makeEl("button", {
        rect: { top: 320, left: 960, width: 120, height: 36 },
        kids: [makeEl("span", { kids: ["Getting started"] })],
      });
      const leftHeaderBtn = makeEl("button", {
        rect: { top: 14, left: 80, width: 120, height: 36 },
        kids: [makeEl("span", { kids: ["Plan"] })],
      });
      const dialogBtn = makeEl("button", {
        rect: { top: 14, left: 1200, width: 110, height: 36 },
        kids: [makeEl("span", { kids: ["Computer"] })],
      });
      const dialog = makeEl("div", {
        attrs: { role: "dialog" },
        kids: [dialogBtn],
      });
      const body = makeEl("body", {
        kids: [
          makeEl("div", { kids: [topRightComputer, topRightGettingStarted] }),
          makeEl("div", { kids: [hiddenPill, midPageBtn, leftHeaderBtn] }),
          dialog,
        ],
      });

      const found = findRightSidebarEntryButtons(body as unknown as ParentNode);
      expect(found).toHaveLength(2);
      expect(found).toContain(topRightComputer as unknown as HTMLElement);
      expect(found).toContain(topRightGettingStarted as unknown as HTMLElement);
      expect(found).not.toContain(hiddenPill as unknown as HTMLElement);
      expect(found).not.toContain(midPageBtn as unknown as HTMLElement);
      expect(found).not.toContain(leftHeaderBtn as unknown as HTMLElement);
      expect(found).not.toContain(dialogBtn as unknown as HTMLElement);
    } finally {
      if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = prevWindow;
    }
  });

  test("does NOT replace the Create custom app button inside <header> on /customize/connectors", () => {
    const prevWindow = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = { innerWidth: 1440 };
    try {
      const customAppBtn = makeEl("button", {
        attrs: { "aria-label": "建立自訂應用程式", jslog: "358081;track:impression,generic_click" },
        rect: { top: 124, left: 1190, width: 80, height: 36 },
        kids: [
          makeEl("span", { attrs: { "aria-hidden": "true" }, kids: ["add_2"] }),
          makeEl("span", { kids: ["自訂"] }),
        ],
      });
      const customAppEnBtn = makeEl("button", {
        attrs: { "aria-label": "Create custom app" },
        rect: { top: 124, left: 1190, width: 92, height: 36 },
        kids: [makeEl("span", { kids: ["Custom"] })],
      });
      const connectorsHeader = makeEl("header", {
        kids: [customAppBtn, customAppEnBtn],
      });
      const islandPage = makeEl("declared-route-island-page", {
        kids: [connectorsHeader],
      });
      const chatApp = makeEl("chat-app", {
        className: "side-nav-open lr26 customize-route",
        kids: [islandPage],
      });

      expect(findRightSidebarEntryButtons(chatApp as unknown as ParentNode)).toEqual([]);
      syncRightSidebarButtons(chatApp as unknown as ParentNode);
      expect(customAppBtn.hasAttribute(RSB_ATTR)).toBe(false);
      expect(customAppEnBtn.hasAttribute(RSB_ATTR)).toBe(false);
    } finally {
      if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = prevWindow;
    }
  });
});
