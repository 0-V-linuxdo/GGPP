import { describe, expect, it } from "bun:test";
import {
  buildLegacyThinkingCopy,
  cleanupLegacyTaskThinkingUi,
  isLegacyTaskModeActive,
  syncLegacyTaskThinkingSubmenu,
} from "./legacyTaskThinkingSubmenu";
import {
  extractTriggerThinkingLevel,
  isThinkingLevelMenuOption,
  isThinkingLevelSubmenu,
} from "../betterModeSelect/index";

class FakeEl {
  tagName: string;
  attrs = new Map<string, string>();
  children: FakeEl[] = [];
  parentElement: FakeEl | null = null;
  listeners = new Map<string, Array<(ev: any) => void>>();
  hidden = false;
  id = "";
  private _text = "";

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get className(): string {
    return this.attrs.get("class") ?? "";
  }
  set className(v: string) {
    this.attrs.set("class", v);
  }

  get classList() {
    const classes = () => new Set((this.attrs.get("class") ?? "").split(/\s+/).filter(Boolean));
    return {
      contains: (c: string) => classes().has(c),
      add: (c: string) => {
        const s = classes();
        s.add(c);
        this.attrs.set("class", Array.from(s).join(" "));
      },
      remove: (c: string) => {
        const s = classes();
        s.delete(c);
        this.attrs.set("class", Array.from(s).join(" "));
      },
      toggle: (c: string, force?: boolean) => {
        const s = classes();
        const next = force === undefined ? !s.has(c) : force;
        if (next) s.add(c);
        else s.delete(c);
        this.attrs.set("class", Array.from(s).join(" "));
      },
    };
  }

  get textContent(): string {
    if (this.children.length === 0) return this._text;
    return [this._text, ...this.children.map((c) => c.textContent)].filter(Boolean).join(" ");
  }
  set textContent(v: string) {
    this._text = v;
    this.children = [];
  }

  get innerText(): string {
    return this.textContent;
  }

  get childNodes(): any[] {
    const out: any[] = [];
    if (this._text) out.push({ nodeType: 3, textContent: this._text });
    for (const c of this.children) out.push(c);
    return out;
  }

  get nodeType(): number {
    return 1;
  }

  setAttribute(name: string, val: string) {
    if (name === "id") this.id = val;
    this.attrs.set(name, String(val));
  }
  getAttribute(name: string): string | null {
    if (name === "id" && this.id) return this.id;
    return this.attrs.has(name) ? this.attrs.get(name)! : null;
  }
  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }
  removeAttribute(name: string) {
    this.attrs.delete(name);
  }

  appendChild(child: FakeEl): FakeEl {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  insertBefore(child: FakeEl, ref: FakeEl | null): FakeEl {
    child.parentElement = this;
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx >= 0) this.children.splice(idx, 0, child);
    else this.children.push(child);
    return child;
  }
  remove() {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx >= 0) this.parentElement.children.splice(idx, 1);
    this.parentElement = null;
  }

  addEventListener(type: string, fn: (ev: any) => void) {
    const arr = this.listeners.get(type) ?? [];
    arr.push(fn);
    this.listeners.set(type, arr);
  }
  click() {
    const ev = { target: this, stopPropagation() {}, preventDefault() {} };
    for (const fn of this.listeners.get("click") ?? []) fn(ev);
  }
  getBoundingClientRect() {
    return { left: 100, right: 320, width: 220, top: 100, bottom: 260, height: 160 };
  }

  matches(sel: string): boolean {
    return sel
      .split(",")
      .map((s) => s.trim())
      .some((part) => this.matchesSingle(part));
  }

  private matchesSingle(sel: string): boolean {
    let rest = sel.trim();
    const notMatches: string[] = [];
    rest = rest.replace(/:not\(([^)]+)\)/g, (_m, inner) => {
      notMatches.push(inner.trim());
      return "";
    });
    for (const neg of notMatches) {
      if (this.matchesSingle(neg)) return false;
    }

    const attrChecks: Array<{ name: string; op?: string; val?: string }> = [];
    rest = rest.replace(/\[([^\]=^]+)(?:(\^?=)['"]?([^'"\]]*)['"]?)?\]/g, (_m, name, op, val) => {
      attrChecks.push({ name: name.trim(), op, val });
      return "";
    });

    const classChecks: string[] = [];
    rest = rest.replace(/\.([a-zA-Z0-9_-]+)/g, (_m, cls) => {
      classChecks.push(cls);
      return "";
    });

    const tagCheck = rest.trim().toUpperCase();
    if (tagCheck && tagCheck !== "*" && this.tagName !== tagCheck) return false;
    for (const cls of classChecks) {
      if (!this.classList.contains(cls)) return false;
    }
    for (const a of attrChecks) {
      const actual = this.getAttribute(a.name);
      if (!a.op) {
        if (actual === null) return false;
      } else if (a.op === "=") {
        if (actual !== a.val) return false;
      } else if (a.op === "^=") {
        if (actual === null || !actual.startsWith(a.val ?? "")) return false;
      }
    }
    return true;
  }

  closest(sel: string): FakeEl | null {
    let cur: FakeEl | null = this;
    while (cur) {
      if (cur.matches(sel)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  private walkDescendants(out: FakeEl[] = []): FakeEl[] {
    for (const c of this.children) {
      out.push(c);
      c.walkDescendants(out);
    }
    return out;
  }

  querySelectorAll(sel: string): FakeEl[] {
    const parts = sel.split(",").map((s) => s.trim()).filter(Boolean);
    const all = this.walkDescendants();
    const matched: FakeEl[] = [];
    for (const el of all) {
      for (const p of parts) {
        const tokens = p.split(/\s+/).filter(Boolean);
        if (tokens.length === 1) {
          if (el.matches(tokens[0])) {
            matched.push(el);
            break;
          }
        } else {
          if (!el.matches(tokens[tokens.length - 1])) continue;
          let anc: FakeEl | null = el.parentElement;
          let ok = true;
          for (let i = tokens.length - 2; i >= 0; i--) {
            let found = false;
            while (anc && anc !== this) {
              if (anc.matches(tokens[i])) {
                found = true;
                anc = anc.parentElement;
                break;
              }
              anc = anc.parentElement;
            }
            if (!found) {
              ok = false;
              break;
            }
          }
          if (ok) {
            matched.push(el);
            break;
          }
        }
      }
    }
    return matched;
  }

  querySelector(sel: string): FakeEl | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
}

function createFakeDocument(mode: "task" | "chat") {
  const html = new FakeEl("html");
  (html as any).lang = "en";
  const head = new FakeEl("head");
  const body = new FakeEl("body");
  html.appendChild(head);
  html.appendChild(body);

  const doc: any = {
    documentElement: html,
    head,
    body,
    createElement: (tag: string) => new FakeEl(tag),
    createElementNS: (_ns: string, tag: string) => new FakeEl(tag),
    querySelector: (sel: string) => html.querySelector(sel),
    querySelectorAll: (sel: string) => html.querySelectorAll(sel),
    getElementById: (id: string) => html.querySelectorAll("*").find((e) => e.id === id) ?? null,
    dispatchEvent: () => true,
  };

  const toggle = doc.createElement("chat-spark-toggle");
  const chatSeg = doc.createElement("gem-segmented-button");
  chatSeg.setAttribute("data-value", "0");
  if (mode === "chat") chatSeg.classList.add("gem-segmented-button-selected");
  const chatBtn = doc.createElement("button");
  chatBtn.setAttribute("aria-pressed", mode === "chat" ? "true" : "false");
  chatSeg.appendChild(chatBtn);

  const taskSeg = doc.createElement("gem-segmented-button");
  taskSeg.setAttribute("data-value", "40");
  if (mode === "task") taskSeg.classList.add("gem-segmented-button-selected");
  const taskBtn = doc.createElement("button");
  taskBtn.setAttribute("aria-pressed", mode === "task" ? "true" : "false");
  taskSeg.appendChild(taskBtn);

  toggle.appendChild(chatSeg);
  toggle.appendChild(taskSeg);
  body.appendChild(toggle);

  const triggerBtn = doc.createElement("button");
  triggerBtn.setAttribute("data-test-id", "bard-mode-menu-button");
  triggerBtn.setAttribute("aria-label", "Open mode picker, currently Neon");
  const label = doc.createElement("span");
  label.className = "mdc-button__label";
  label.textContent = "Neon";
  triggerBtn.appendChild(label);
  body.appendChild(triggerBtn);

  const menu = doc.createElement("gem-menu");
  menu.setAttribute("role", "menu");
  const helium = doc.createElement("gem-menu-item");
  helium.setAttribute("data-test-id", "bard-mode-option-56fdd199312815e2");
  helium.setAttribute("role", "menuitemradio");
  helium.textContent = "Everyday help Helium";
  const neon = doc.createElement("gem-menu-item");
  neon.setAttribute("data-test-id", "bard-mode-option-e6fa609c3fa255c0");
  neon.setAttribute("role", "menuitemradio");
  neon.setAttribute("aria-checked", "true");
  neon.textContent = "Deeper analysis Neon";
  menu.appendChild(helium);
  menu.appendChild(neon);
  body.appendChild(menu);

  return { doc: doc as Document, triggerBtn: triggerBtn as unknown as HTMLElement, menu: menu as unknown as HTMLElement };
}

describe("TaskThinking Legacy Angular UI submenu & BetterModeSelect parity", () => {
  it("detects Legacy Angular Task mode vs Chat mode accurately", () => {
    const taskDom = createFakeDocument("task");
    expect(isLegacyTaskModeActive(taskDom.doc)).toBe(true);

    const chatDom = createFakeDocument("chat");
    expect(isLegacyTaskModeActive(chatDom.doc)).toBe(false);
  });

  it("injects Thinking level submenu and trigger badge in Legacy Task mode and handles level selection", () => {
    const { doc, triggerBtn, menu } = createFakeDocument("task");
    const picked: number[] = [];

    const synced = syncLegacyTaskThinkingSubmenu(doc, {
      enabled: true,
      activeLevel: 2, // High
      onSelectLevel: (lvl) => picked.push(lvl),
    });
    expect(synced).toBe(true);

    // Trigger badge reflects High and BetterModeSelect reads it cleanly
    expect(triggerBtn.getAttribute("data-ggpp-thinking-level")).toBe("high");
    expect(triggerBtn.querySelector("[data-ggpp-task-thinking-badge='1']")?.textContent).toBe("High");
    expect(extractTriggerThinkingLevel(triggerBtn)).toBe("high");

    // Injected trigger item & nested submenu match BetterModeSelect's predicates
    const triggerItem = menu.querySelector<HTMLElement>("gem-menu-item[data-ggpp-task-thinking-item='1']");
    expect(triggerItem).toBeTruthy();
    expect(triggerItem?.getAttribute("value")).toBe("thinking_level");
    expect(isThinkingLevelMenuOption(triggerItem)).toBe(true);

    const subMenu = triggerItem?.querySelector<HTMLElement>("gem-menu[data-ggpp-task-thinking-submenu='1']");
    expect(subMenu).toBeTruthy();
    expect(isThinkingLevelSubmenu(subMenu)).toBe(true);
    expect(isThinkingLevelSubmenu(menu)).toBe(false);

    // Clicking Medium radio triggers callback and updates checked state
    const medRadio = subMenu?.querySelector<HTMLElement>("gem-menu-item[data-ggpp-task-thinking-level='4']");
    expect(medRadio).toBeTruthy();
    medRadio?.click();
    expect(picked).toEqual([4]);
    expect(medRadio?.getAttribute("aria-checked")).toBe("true");

    // Re-sync with Low hides visual badge while preserving data-ggpp-thinking-level="low"
    syncLegacyTaskThinkingSubmenu(doc, {
      enabled: true,
      activeLevel: 1,
      onSelectLevel: () => {},
    });
    expect(triggerBtn.getAttribute("data-ggpp-thinking-level")).toBe("low");
    expect(triggerBtn.querySelector("[data-ggpp-task-thinking-badge='1']")).toBeNull();
    expect(extractTriggerThinkingLevel(triggerBtn)).toBe("low");

    // Cleanup removes all injected UI & attributes
    cleanupLegacyTaskThinkingUi(doc);
    expect(triggerBtn.hasAttribute("data-ggpp-thinking-level")).toBe(false);
    expect(menu.querySelector("[data-ggpp-task-thinking-item='1']")).toBeNull();
  });

  it("never injects duplicate submenu in Chat mode or when native Thinking level item exists", () => {
    const { doc, menu } = createFakeDocument("chat");
    const nativeItem = (doc as any).createElement("gem-menu-item");
    nativeItem.setAttribute("value", "thinking_level");
    nativeItem.setAttribute("role", "menuitem");
    nativeItem.setAttribute("aria-haspopup", "true");
    nativeItem.textContent = "Thinking level";
    menu.appendChild(nativeItem);

    expect(isThinkingLevelMenuOption(nativeItem)).toBe(true);
    const synced = syncLegacyTaskThinkingSubmenu(doc, {
      enabled: true,
      activeLevel: 2,
      onSelectLevel: () => {},
    });
    expect(synced).toBe(false);
    expect(menu.querySelector("[data-ggpp-task-thinking-item='1']")).toBeNull();
  });

  it("localizes Legacy Thinking level copy for zh-CN, zh-TW, and en", () => {
    expect(buildLegacyThinkingCopy("zh-CN").headerTitle).toBe("思考等级");
    expect(buildLegacyThinkingCopy("zh-TW").headerTitle).toBe("思考等級");
    expect(buildLegacyThinkingCopy("en-US").headerTitle).toBe("Thinking level");
  });
});
