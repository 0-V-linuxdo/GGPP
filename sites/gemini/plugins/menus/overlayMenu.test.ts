import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMenuPanelOpen, isNestedOverlayMenu, MENU_PANEL_SEL } from "./overlayMenu";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../../..");
const index = readFileSync(resolve(HERE, "index.ts"), "utf8");
const helper = readFileSync(resolve(HERE, "overlayMenu.ts"), "utf8");
const js = readFileSync(resolve(ROOT, "userscript/GGPP.user.js"), "utf8");

type Attrs = Record<string, string>;

class FakeEl {
  tagName: string;
  id = "";
  className = "";
  hidden = false;
  parent: FakeEl | null = null;
  kids: FakeEl[] = [];
  attrs: Attrs = {};
  text = "";

  constructor(tag: string, init?: { id?: string; className?: string; attrs?: Attrs; hidden?: boolean }) {
    this.tagName = tag.toUpperCase();
    if (init?.id) this.id = init.id;
    if (init?.className) this.className = init.className;
    if (init?.attrs) this.attrs = { ...init.attrs };
    if (init?.hidden) this.hidden = init.hidden;
  }

  get parentElement(): FakeEl | null {
    return this.parent;
  }
  get children(): FakeEl[] {
    return this.kids;
  }
  getAttribute(name: string) {
    if (name === "id") return this.id || null;
    if (name === "class") return this.className || null;
    return this.attrs[name] ?? null;
  }
  setAttribute(name: string, value: string) {
    if (name === "id") this.id = value;
    else if (name === "class") this.className = value;
    else this.attrs[name] = value;
  }
  append(...nodes: FakeEl[]) {
    for (const n of nodes) {
      n.parent = this;
      this.kids.push(n);
    }
    return this;
  }
  contains(other: FakeEl | null): boolean {
    if (!other) return false;
    if (other === this) return true;
    return this.kids.some((k) => k.contains(other));
  }
  matches(sel: string): boolean {
    return splitSel(sel).some((part) => this.matchesOne(part.trim()));
  }
  matchesOne(sel: string): boolean {
    if (!sel) return false;
    if (sel.startsWith("#")) return this.id === sel.slice(1);
    if (sel.startsWith(".")) return this.className.split(/\s+/).includes(sel.slice(1));
    const attr = /^\[([^=\]]+)(?:=['"]?([^'"\]]+)['"]?)?\]$/.exec(sel);
    if (attr) {
      const got = this.getAttribute(attr[1]);
      return attr[2] == null ? got != null : got === attr[2];
    }
    return this.tagName === sel.toUpperCase();
  }
  closest(sel: string): FakeEl | null {
    let n: FakeEl | null = this;
    while (n) {
      if (n.matches(sel)) return n;
      n = n.parent;
    }
    return null;
  }
  compareDocumentPosition(other: FakeEl): number {
    if (other === this) return 0;
    let root: FakeEl = this;
    while (root.parent) root = root.parent;
    const order: FakeEl[] = [];
    const walk = (n: FakeEl) => {
      order.push(n);
      for (const k of n.kids) walk(k);
    };
    walk(root);
    const a = order.indexOf(this);
    const b = order.indexOf(other);
    if (a < 0 || b < 0) return 1;
    return a < b ? 4 : 2;
  }
  querySelector(sel: string): FakeEl | null {
    for (const k of this.kids) {
      if (k.matches(sel)) return k;
      const hit = k.querySelector(sel);
      if (hit) return hit;
    }
    return null;
  }
  querySelectorAll(sel: string): FakeEl[] {
    const out: FakeEl[] = [];
    const walk = (n: FakeEl) => {
      for (const k of n.kids) {
        if (k.matches(sel)) out.push(k);
        walk(k);
      }
    };
    walk(this);
    return out;
  }
}

function splitSel(sel: string): string[] {
  return sel.split(",").map((s) => s.trim()).filter(Boolean);
}

function menu(root: FakeEl, id: string, extras: { visible?: string; expandedItem?: boolean; ggpp?: boolean; controls?: string } = {}) {
  const panel = new FakeEl("div", { id, attrs: { role: "menu", ...(extras.visible ? { "data-visible": extras.visible } : {}) } });
  const item = new FakeEl("button", {
    attrs: {
      role: "menuitem",
      ...(extras.expandedItem ? { "aria-expanded": "true" } : {}),
      ...(extras.controls ? { "aria-controls": extras.controls } : {}),
    },
  });
  panel.append(item);
  if (extras.ggpp) panel.append(new FakeEl("button", { className: "ggpp-native-item" }));
  root.append(panel);
  return panel as unknown as HTMLElement;
}

test("source and userscript skip nested CDK overlay menus", () => {
  expect(helper).toContain("sibling panes, not DOM children");
  expect(index).toContain("lastMenuTrigger");
  expect(index).toContain("nested(panel)");
  expect(index).toContain('from "./overlayMenu"');
  expect(js).toContain("function isNestedOverlayMenu");
  expect(js).toContain("function overlayHost");
  expect(js).toContain("lastMenuTrigger");
  expect(js).toContain("DOCUMENT_POSITION_FOLLOWING");
  expect(js).toContain("function isMenuPanelOpen");
  expect(js).not.toContain('if (other.querySelector(".ggpp-native-item")) return true;');
  expect(js).toMatch(/@version\s+0\.2\.30/);
});

test("a lone open menu is the root, not nested", () => {
  const root = new FakeEl("root");
  const panel = menu(root, "root-settings", { visible: "true" });
  expect(isMenuPanelOpen(panel)).toBe(true);
  expect(isNestedOverlayMenu(panel, root as unknown as ParentNode)).toBe(false);
});

test("Help/Location sibling overlays are nested from aria-controls, not because the root has GG++", () => {
  const root = new FakeEl("root");
  const settings = menu(root, "root-settings", { visible: "true", ggpp: true, controls: "help-submenu" });
  const help = menu(root, "help-submenu", { visible: "true" });
  expect(isNestedOverlayMenu(help, root as unknown as ParentNode)).toBe(true);
  expect(isNestedOverlayMenu(settings, root as unknown as ParentNode)).toBe(false);
});

test("aria-controls from a menuitem in another panel marks a submenu", () => {
  const root = new FakeEl("root");
  menu(root, "root-settings", { visible: "true", controls: "help-submenu" });
  const help = menu(root, "help-submenu", { visible: "true" });
  expect(isNestedOverlayMenu(help, root as unknown as ParentNode)).toBe(true);
});

test("closed leftover menus do not make the next root look nested", () => {
  const root = new FakeEl("root");
  menu(root, "old-conversation", { visible: "false", ggpp: true });
  const next = menu(root, "root-settings", { visible: "true" });
  expect(isMenuPanelOpen(root.querySelector("#old-conversation") as unknown as HTMLElement)).toBe(false);
  expect(isNestedOverlayMenu(next, root as unknown as ParentNode)).toBe(false);
});

test("DOM-nested role=menu inside gem-menu is nested", () => {
  const root = new FakeEl("root");
  const outer = new FakeEl("gem-menu", { attrs: { role: "menu" } });
  const inner = new FakeEl("div", { attrs: { role: "menu" } });
  outer.append(inner);
  root.append(outer);
  expect(MENU_PANEL_SEL).toContain("gem-menu");
  expect(isNestedOverlayMenu(inner as unknown as HTMLElement, root as unknown as ParentNode)).toBe(true);
});

function pane(root: FakeEl, id: string, extras: { visible?: string; expandedItem?: boolean; ggpp?: boolean; controls?: string } = {}) {
  const host = new FakeEl("div", { className: "cdk-overlay-pane" });
  const panel = menu(host, id, extras);
  root.append(host);
  return panel;
}

test("a later CDK overlay pane is nested when opened from a menuitem in the earlier pane", () => {
  const root = new FakeEl("root");
  const settings = pane(root, "root-settings", { visible: "true" });
  const helpItem = (settings as unknown as FakeEl).querySelector("[role='menuitem']") as unknown as HTMLElement;
  const help = pane(root, "help-submenu", { visible: "true" });
  expect(isNestedOverlayMenu(help, root as unknown as ParentNode, helpItem)).toBe(true);
  expect(isNestedOverlayMenu(settings, root as unknown as ParentNode, helpItem)).toBe(false);
});

test("a later independent root is not nested just because Settings still has GG++", () => {
  const root = new FakeEl("root");
  const settings = pane(root, "root-settings", { visible: "true", ggpp: true });
  const conversation = pane(root, "conversation-menu", { visible: "true" });
  expect(isNestedOverlayMenu(conversation, root as unknown as ParentNode)).toBe(false);
  expect(isNestedOverlayMenu(settings, root as unknown as ParentNode)).toBe(false);
});

test("a closed earlier overlay does not make the next root look nested", () => {
  const root = new FakeEl("root");
  pane(root, "old-settings", { visible: "false", ggpp: true });
  const next = pane(root, "root-settings", { visible: "true" });
  expect(isNestedOverlayMenu(next, root as unknown as ParentNode)).toBe(false);
});

test("an expanded menuitem with no aria-controls still nests a later overlay pane", () => {
  const root = new FakeEl("root");
  const settings = pane(root, "root-settings", { visible: "true", expandedItem: true });
  const help = pane(root, "help-submenu", { visible: "true" });
  expect(isNestedOverlayMenu(help, root as unknown as ParentNode)).toBe(true);
  expect(isNestedOverlayMenu(settings, root as unknown as ParentNode)).toBe(false);
});
