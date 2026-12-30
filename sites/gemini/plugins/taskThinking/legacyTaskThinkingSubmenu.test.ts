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
import {
  AUTO_MODE_CATEGORY_ENUM,
  CARBON_MODE_CATEGORY_ENUM,
  HELIUM_MODE_CATEGORY_ENUM,
  NEON_MODE_CATEGORY_ENUM,
  b64ToBytes,
  bytesToB64,
  concatUint8,
  encodeFieldLenDelim,
  encodeFieldVarint,
  parseWireFields,
  reconcileExt525ModeCategory,
  reconcileProcessSessionUrlModeCategory,
  resolveComposerModeCategoryFromLabel,
} from "./codec";

class FakeEl {
  tagName: string;
  attrs = new Map<string, string>();
  children: FakeEl[] = [];
  parentElement: FakeEl | null = null;
  listeners = new Map<string, Array<(ev: any) => void>>();
  style: Record<string, string> = {};
  hidden = false;
  id = "";
  private _text = "";

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get isConnected(): boolean {
    let cur: FakeEl | null = this;
    while (cur) {
      if (cur.tagName === "HTML") return true;
      cur = cur.parentElement;
    }
    return false;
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

function createFakeDocument(mode: "task" | "chat" | "existing-task" | "existing-chat") {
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

  if (mode === "task" || mode === "chat") {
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
  } else if (mode === "existing-task") {
    const steps = doc.createElement("spark-thinking-steps");
    body.appendChild(steps);
  }

  const triggerBtn = doc.createElement("button");
  triggerBtn.setAttribute("data-test-id", "bard-mode-menu-button");
  triggerBtn.setAttribute("aria-label", "Open mode picker, currently Neon");
  const mdcLabel = doc.createElement("span");
  mdcLabel.className = "mdc-button__label";
  const pillContainer = doc.createElement("div");
  pillContainer.setAttribute("data-test-id", "logo-pill-label-container");
  const primaryText = doc.createElement("span");
  primaryText.textContent = "Neon";
  const chevron = doc.createElement("gem-icon");
  pillContainer.appendChild(primaryText);
  pillContainer.appendChild(chevron);
  mdcLabel.appendChild(pillContainer);
  triggerBtn.appendChild(mdcLabel);
  body.appendChild(triggerBtn);

  const popover = doc.createElement("div");
  popover.className = "popover-menu";
  const menu = doc.createElement("gem-menu");
  menu.setAttribute("role", "menu");
  if (mode === "chat" || mode === "existing-chat") {
    const autoOpt = doc.createElement("gem-menu-item");
    autoOpt.setAttribute("data-test-id", "bard-mode-option-8c46e95b1a07cecc");
    autoOpt.setAttribute("role", "menuitemradio");
    autoOpt.textContent = "Auto Adapts to your needs";
    menu.appendChild(autoOpt);
  }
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
  popover.appendChild(menu);
  body.appendChild(popover);

  return {
    doc: doc as Document,
    triggerBtn: triggerBtn as unknown as HTMLElement,
    pillContainer: pillContainer as unknown as HTMLElement,
    menu: menu as unknown as HTMLElement,
  };
}

describe("TaskThinking Legacy Angular UI submenu & BetterModeSelect parity", () => {
  it("detects Legacy Angular Task mode on home page AND inside existing Task conversations", () => {
    expect(isLegacyTaskModeActive(createFakeDocument("task").doc)).toBe(true);
    expect(isLegacyTaskModeActive(createFakeDocument("existing-task").doc)).toBe(true);
    expect(isLegacyTaskModeActive(createFakeDocument("chat").doc)).toBe(false);
    expect(isLegacyTaskModeActive(createFakeDocument("existing-chat").doc)).toBe(false);
  });

  it("mounts unclipped flyout submenu on document.body, places badge in logo-pill-label-container, and handles selection", () => {
    const { doc, triggerBtn, pillContainer, menu } = createFakeDocument("existing-task");
    const picked: number[] = [];

    const synced = syncLegacyTaskThinkingSubmenu(doc, {
      enabled: true,
      activeLevel: 2, // High
      onSelectLevel: (lvl) => picked.push(lvl),
    });
    expect(synced).toBe(true);

    // Trigger badge sits inside logo-pill-label-container (before chevron) and BetterModeSelect reads it cleanly
    expect(triggerBtn.getAttribute("data-ggpp-thinking-level")).toBe("high");
    const badge = pillContainer.querySelector("[data-ggpp-task-thinking-badge='1']");
    expect(badge?.textContent).toBe("High");
    expect(extractTriggerThinkingLevel(triggerBtn)).toBe("high");

    // Injected trigger item sits in outer menu, while flyout wrap mounts on doc.body (outside .popover-menu overflow:auto)
    const triggerItem = menu.querySelector<HTMLElement>("gem-menu-item[data-ggpp-task-thinking-item='1']");
    expect(triggerItem).toBeTruthy();
    expect(triggerItem?.getAttribute("value")).toBe("thinking_level");
    expect(isThinkingLevelMenuOption(triggerItem)).toBe(true);

    const subId = triggerItem?.getAttribute("aria-controls") ?? "";
    expect(subId.startsWith("ggpp-tt-legacy-sub-")).toBe(true);
    const subMenu = doc.getElementById(subId) as HTMLElement | null;
    expect(subMenu).toBeTruthy();
    const wrap = subMenu?.closest<HTMLElement>("[data-ggpp-task-thinking-wrap='1']");
    expect(wrap?.parentElement).toBe(doc.body);
    expect(isThinkingLevelSubmenu(subMenu)).toBe(true);
    expect(isThinkingLevelSubmenu(menu)).toBe(false);

    // Clicking trigger opens flyout with fixed coordinates; clicking Medium triggers callback & updates state
    triggerItem?.click();
    expect(wrap?.hidden).toBe(false);
    expect(triggerItem?.getAttribute("aria-expanded")).toBe("true");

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

    // Cleanup removes all injected UI, flyout wraps, and attributes
    cleanupLegacyTaskThinkingUi(doc);
    expect(triggerBtn.hasAttribute("data-ggpp-thinking-level")).toBe(false);
    expect(menu.querySelector("[data-ggpp-task-thinking-item='1']")).toBeNull();
    expect(doc.querySelector("[data-ggpp-task-thinking-wrap='1']")).toBeNull();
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

  it("maps composer model labels to BardApplicationMetadata field 15 modeCategory enums", () => {
    expect(resolveComposerModeCategoryFromLabel("Helium")).toBe(HELIUM_MODE_CATEGORY_ENUM);
    expect(resolveComposerModeCategoryFromLabel("Helium High")).toBe(HELIUM_MODE_CATEGORY_ENUM);
    expect(resolveComposerModeCategoryFromLabel("Neon Low")).toBe(NEON_MODE_CATEGORY_ENUM);
    expect(resolveComposerModeCategoryFromLabel("Carbon 高")).toBe(CARBON_MODE_CATEGORY_ENUM);
    expect(resolveComposerModeCategoryFromLabel("Auto")).toBe(AUTO_MODE_CATEGORY_ENUM);
    expect(resolveComposerModeCategoryFromLabel("快速")).toBe(HELIUM_MODE_CATEGORY_ENUM);
    expect(resolveComposerModeCategoryFromLabel("思考")).toBe(NEON_MODE_CATEGORY_ENUM);
  });

  it("reconciles stale field 15 modeCategory on Legacy Angular edit-resend without breaking Redo-with-model", () => {
    const te = new TextEncoder();
    const td = new TextDecoder();
    // Exact Legacy Angular edit-resend bug: field 5 = Helium (56fdd199312815e2), stale field 15 = 3 (Neon)
    const staleB64 = bytesToB64(
      concatUint8([
        encodeFieldVarint(1, 1),
        encodeFieldLenDelim(5, te.encode("56fdd199312815e2")),
        encodeFieldVarint(15, NEON_MODE_CATEGORY_ENUM),
        encodeFieldVarint(16, 1),
      ]),
    );

    // 1. When field 5 matches composer's modeId, stale field 15 is fixed to Helium (1)
    const fixed = reconcileExt525ModeCategory(staleB64, {
      expectedModeCategory: HELIUM_MODE_CATEGORY_ENUM,
      expectedModeId: "56fdd199312815e2",
      forceAlignModeId: false,
    });
    expect(fixed.modified).toBe(true);
    const fixedFields = parseWireFields(b64ToBytes(fixed.b64));
    expect(fixedFields.find((f) => f.fieldNo === 15)?.payload).toBe(HELIUM_MODE_CATEGORY_ENUM);
    expect(td.decode(fixedFields.find((f) => f.fieldNo === 5)?.payload as Uint8Array)).toBe("56fdd199312815e2");

    // 2. On inline edit-submit (forceAlignModeId = true), also fixes stale field 5 if needed
    const bothStaleB64 = bytesToB64(
      concatUint8([
        encodeFieldVarint(1, 1),
        encodeFieldLenDelim(5, te.encode("e6fa609c3fa255c0")),
        encodeFieldVarint(15, NEON_MODE_CATEGORY_ENUM),
      ]),
    );
    const forced = reconcileExt525ModeCategory(bothStaleB64, {
      expectedModeCategory: HELIUM_MODE_CATEGORY_ENUM,
      expectedModeId: "56fdd199312815e2",
      forceAlignModeId: true,
    });
    expect(forced.modified).toBe(true);
    const forcedFields = parseWireFields(b64ToBytes(forced.b64));
    expect(forcedFields.find((f) => f.fieldNo === 15)?.payload).toBe(HELIUM_MODE_CATEGORY_ENUM);
    expect(td.decode(forcedFields.find((f) => f.fieldNo === 5)?.payload as Uint8Array)).toBe("56fdd199312815e2");

    // 3. On Redo-with-different-model (forceAlignModeId = false AND field 5 != composer modeId), leave untouched
    const redoUntouched = reconcileExt525ModeCategory(bothStaleB64, {
      expectedModeCategory: HELIUM_MODE_CATEGORY_ENUM,
      expectedModeId: "56fdd199312815e2",
      forceAlignModeId: false,
    });
    expect(redoUntouched.modified).toBe(false);

    // 4. URL $httpHeaders query param helper patches in-place
    const url = `https://geminiweb-pa.clients6.google.com/v1/processSession?%24httpHeaders=x-goog-ext-525001261-bin%3A${encodeURIComponent(staleB64)}%0D%0A`;
    const patchedUrl = reconcileProcessSessionUrlModeCategory(url, {
      expectedModeCategory: HELIUM_MODE_CATEGORY_ENUM,
      expectedModeId: "56fdd199312815e2",
      forceAlignModeId: true,
    });
    expect(patchedUrl).not.toBe(url);
    expect(patchedUrl).toContain(encodeURIComponent(fixed.b64));
  });
});
