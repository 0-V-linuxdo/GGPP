import { describe, expect, test } from "bun:test";
import {
  compactifyRightSidebarButton,
  extractButtonVisibleText,
  findRightSidebarEntryButtons,
  isRightSidebarEntryCandidate,
  restoreRightSidebarButton,
  RSB_ATTR,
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
  const testIdContains = s.match(/^\[data-test-id\*='([^']+)'(?:\s+i)?\]$/);
  if (testIdContains) {
    return (el.attrs["data-test-id"] ?? "").toLowerCase().includes(testIdContains[1].toLowerCase());
  }
  const testIdExact = s.match(/^\[data-test-id='([^']+)'\]$/);
  if (testIdExact) {
    return el.attrs["data-test-id"] === testIdExact[1];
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
  opts: { className?: string; attrs?: Record<string, string>; kids?: Array<MiniEl | string> } = {},
): MiniEl {
  const el: MiniEl = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    className: opts.className ?? "",
    attrs: { ...(opts.attrs ?? {}) },
    parentElement: null,
    childNodes: [],
    ownerDocument: fakeDoc,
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

  test("excludes Computer and Chinese Computer top-bar pills while keeping genuine right-sidebar pills", () => {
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
    const testIdComputerWrap = makeEl("div", {
      attrs: { "data-test-id": "agent-virtual-machine-entry" },
      kids: [
        makeEl("button", {
          className: "mdc-button",
          kids: [makeEl("span", { className: "mdc-button__label", kids: ["Session"] })],
        }),
      ],
    });
    const iconLigatureBtn = makeEl("button", {
      className: "mdc-button",
      kids: [
        makeEl("mat-icon", { kids: ["desktop_windows"] }),
        makeEl("span", { className: "mdc-button__label", kids: ["Environment"] }),
      ],
    });
    const gemIconAttrBtn = makeEl("button", {
      className: "mdc-button",
      kids: [
        makeEl("gem-icon", { attrs: { fonticon: "laptop" } }),
        makeEl("span", { className: "mdc-button__label", kids: ["Host"] }),
      ],
    });

    const gettingStartedBtn = makeEl("button", {
      className: "mdc-button",
      kids: [
        makeEl("mat-icon", { kids: ["dock_to_left"] }),
        makeEl("span", { className: "mdc-button__label", kids: ["Getting started"] }),
      ],
    });
    const tasksBtn = makeEl("button", {
      className: "mdc-button",
      kids: [makeEl("span", { className: "mdc-button__label", kids: ["Tasks"] })],
    });
    const filesBtn = makeEl("button", {
      className: "mdc-button",
      kids: [makeEl("span", { className: "mdc-button__label", kids: ["Files"] })],
    });
    const moreHost = makeEl("conversation-actions-icon", {
      kids: [
        makeEl("button", {
          attrs: { "aria-label": "More options" },
          kids: [makeEl("mat-icon", { kids: ["more_vert"] })],
        }),
      ],
    });
    const topBar = makeEl("top-bar-actions", {
      kids: [
        computerBtn,
        zhComputerBtn,
        zhOpenComputerBtn,
        ariaComputerBtn,
        testIdVmBtn,
        testIdComputerWrap,
        iconLigatureBtn,
        gemIconAttrBtn,
        gettingStartedBtn,
        tasksBtn,
        filesBtn,
        moreHost,
      ],
    });
    const root = makeEl("div", { kids: [topBar] });

    const found = findRightSidebarEntryButtons(root as unknown as ParentNode);
    expect(found).toHaveLength(3);
    expect(found).toContain(gettingStartedBtn as unknown as HTMLElement);
    expect(found).toContain(tasksBtn as unknown as HTMLElement);
    expect(found).toContain(filesBtn as unknown as HTMLElement);

    syncRightSidebarButtons(root as unknown as ParentNode);
    expect(computerBtn.hasAttribute(RSB_ATTR)).toBe(false);
    expect(zhComputerBtn.hasAttribute(RSB_ATTR)).toBe(false);
    expect(iconLigatureBtn.hasAttribute(RSB_ATTR)).toBe(false);
    expect(gemIconAttrBtn.hasAttribute(RSB_ATTR)).toBe(false);
    expect(gettingStartedBtn.getAttribute(RSB_ATTR)).toBe("1");
    expect(tasksBtn.getAttribute(RSB_ATTR)).toBe("1");
    expect(filesBtn.getAttribute(RSB_ATTR)).toBe("1");
  });

  test("syncRightSidebarButtons restores a previously compactified button if it changes to Computer", () => {
    const labelSpan = makeEl("span", { className: "mdc-button__label", kids: ["Tasks"] });
    const reusedBtn = makeEl("button", {
      attrs: { title: "Tasks" },
      kids: [labelSpan],
    });
    const customWrap = makeEl("remy-panel-entry", { kids: [reusedBtn] });
    const moreHost = makeEl("conversation-actions-icon", {
      kids: [makeEl("button", { attrs: { "aria-label": "More options" } })],
    });
    const topBar = makeEl("top-bar-actions", { kids: [customWrap, moreHost] });
    const root = makeEl("div", { kids: [topBar] });

    syncRightSidebarButtons(root as unknown as ParentNode);
    expect(reusedBtn.getAttribute(RSB_ATTR)).toBe("1");
    expect(reusedBtn.querySelector(`.${RSB_ICON_CLASS}`)).not.toBeNull();
    expect(customWrap.getAttribute(RSB_WRAP_ATTR)).toBe("1");

    // Simulate Angular reusing the button node for "Computer"
    labelSpan.childNodes = [makeText("Computer")];
    labelSpan.childNodes[0].parentElement = labelSpan;

    syncRightSidebarButtons(root as unknown as ParentNode);
    expect(reusedBtn.hasAttribute(RSB_ATTR)).toBe(false);
    expect(reusedBtn.hasAttribute("data-ggpp-tooltip")).toBe(false);
    expect(reusedBtn.querySelector(`.${RSB_ICON_CLASS}`)).toBeNull();
    expect(customWrap.hasAttribute(RSB_WRAP_ATTR)).toBe(false);
    expect(reusedBtn.getAttribute("title")).toBe("Tasks");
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
    expect(found).toHaveLength(2);
    expect(found).toContain(gettingStartedBtn as unknown as HTMLElement);
    expect(found).toContain(openSidePanelBtn as unknown as HTMLElement);
    expect(found).not.toContain(starInnerBtn as unknown as HTMLElement);
    expect(found).not.toContain(computerBtn as unknown as HTMLElement);

    syncRightSidebarButtons(html as unknown as ParentNode);
    expect(gettingStartedBtn.getAttribute(RSB_ATTR)).toBe("1");
    expect(gettingStartedBtn.getAttribute("data-ggpp-tooltip")).toBe("Getting started");
    expect(gettingStartedBtn.querySelector(`.${RSB_ICON_CLASS}`)).not.toBeNull();
    expect(openSidePanelBtn.getAttribute(RSB_ATTR)).toBe("1");
    expect(openSidePanelBtn.getAttribute("data-ggpp-tooltip")).toBe("Open side panel");
    expect(starInnerBtn.hasAttribute(RSB_ATTR)).toBe(false);
    expect(computerBtn.hasAttribute(RSB_ATTR)).toBe(false);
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
  test("excludes zh-TW 電腦 top-bar pill while keeping genuine right-sidebar pills", () => {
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
    const found = findRightSidebarEntryButtons(root as unknown as ParentNode);
    expect(found).toContain(rsbBtn as unknown as HTMLElement);
    expect(found).not.toContain(computerBtn as unknown as HTMLElement);
  });
});
