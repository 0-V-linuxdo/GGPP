import { describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { UiApi } from "../ui";
import {
  BACKUP_FORMAT,
  applyGgImport,
  applyGgUndoImport,
  backupFilename,
  createBackupTabRenderer,
  exportGgBackup,
  parseGgBackup,
  previewGgImport,
  sanitizeGgPluginData,
  type PluginDataBucket,
} from "./backup";

const HERE = dirname(fileURLToPath(import.meta.url));
mock.module(resolve(HERE, "../ui/ui.css"), () => ({ default: "" }));

function installMiniDom() {
  const prev = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    Node: (globalThis as any).Node,
    Element: (globalThis as any).Element,
    HTMLElement: (globalThis as any).HTMLElement,
    SVGElement: (globalThis as any).SVGElement,
    HTMLInputElement: (globalThis as any).HTMLInputElement,
    HTMLButtonElement: (globalThis as any).HTMLButtonElement,
    Event: (globalThis as any).Event,
    MouseEvent: (globalThis as any).MouseEvent,
    CustomEvent: (globalThis as any).CustomEvent,
    MutationObserver: (globalThis as any).MutationObserver,
    matchMedia: (globalThis as any).matchMedia,
  };

  class MiniEvent {
    type: string;
    bubbles: boolean;
    cancelable: boolean;
    defaultPrevented = false;
    propagationStopped = false;
    immediateStopped = false;
    isTrusted = false;
    target: any = null;
    currentTarget: any = null;
    detail: any;
    key?: string;
    button = 0;
    relatedTarget: any = null;
    constructor(type: string, init: any = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = init.cancelable !== undefined ? Boolean(init.cancelable) : true;
      this.detail = init.detail;
      if (init.key !== undefined) this.key = init.key;
      if (init.relatedTarget !== undefined) this.relatedTarget = init.relatedTarget;
    }
    preventDefault() {
      if (this.cancelable) this.defaultPrevented = true;
    }
    stopPropagation() {
      this.propagationStopped = true;
    }
    stopImmediatePropagation() {
      this.immediateStopped = true;
      this.propagationStopped = true;
    }
  }

  class MiniNode {
    parentNode: MiniNode | null = null;
    childNodes: MiniNode[] = [];
    private _listeners = new Map<string, Array<{ fn: (e: any) => void; capture: boolean }>>();

    get parentElement(): MiniElement | null {
      return this.parentNode instanceof MiniElement ? this.parentNode : null;
    }
    get isConnected(): boolean {
      let cur: MiniNode | null = this;
      while (cur) {
        if (cur === doc || cur === doc.documentElement) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    contains(other: any): boolean {
      let cur = other as MiniNode | null;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    appendChild<T extends MiniNode>(child: T): T {
      child.remove();
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    append(...nodes: any[]) {
      for (const n of nodes) {
        if (n == null || n === false) continue;
        this.appendChild(n instanceof MiniNode ? n : new MiniText(String(n)));
      }
    }
    replaceChildren(...nodes: any[]) {
      for (const c of [...this.childNodes]) c.parentNode = null;
      this.childNodes = [];
      this.append(...nodes);
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      if (idx >= 0) this.parentNode.childNodes.splice(idx, 1);
      this.parentNode = null;
    }
    get textContent(): string {
      return this.childNodes.map((c) => c.textContent).join("");
    }
    set textContent(v: string) {
      this.replaceChildren(v ? new MiniText(String(v)) : null);
    }
    addEventListener(type: string, fn: any, opts?: any) {
      if (typeof fn !== "function") return;
      const capture = typeof opts === "boolean" ? opts : Boolean(opts?.capture);
      const list = this._listeners.get(type) ?? [];
      list.push({ fn, capture });
      this._listeners.set(type, list);
    }
    removeEventListener(type: string, fn: any, opts?: any) {
      const capture = typeof opts === "boolean" ? opts : Boolean(opts?.capture);
      const list = this._listeners.get(type);
      if (!list) return;
      this._listeners.set(
        type,
        list.filter((l) => !(l.fn === fn && l.capture === capture)),
      );
    }
    _invokeListeners(ev: MiniEvent, capture: boolean) {
      const list = [...(this._listeners.get(ev.type) ?? [])];
      for (const l of list) {
        if (l.capture !== capture) continue;
        ev.currentTarget = this;
        l.fn.call(this, ev);
        if (ev.immediateStopped) break;
      }
    }
    dispatchEvent(ev: MiniEvent): boolean {
      ev.target = this;
      const path: MiniNode[] = [];
      let cur: MiniNode | null = this.parentNode;
      while (cur) {
        path.push(cur);
        cur = cur.parentNode;
      }
      if (this !== (win as any)) path.push(win as any);
      for (let i = path.length - 1; i >= 0 && !ev.propagationStopped; i--) {
        path[i]._invokeListeners(ev, true);
      }
      if (!ev.propagationStopped) this._invokeListeners(ev, true);
      if (!ev.propagationStopped) this._invokeListeners(ev, false);
      if (ev.bubbles) {
        for (let i = 0; i < path.length && !ev.propagationStopped; i++) {
          path[i]._invokeListeners(ev, false);
        }
      }
      return !ev.defaultPrevented;
    }
  }

  class MiniText extends MiniNode {
    private _val: string;
    constructor(v: string) {
      super();
      this._val = v;
    }
    override get textContent(): string {
      return this._val;
    }
    override set textContent(v: string) {
      this._val = String(v);
    }
  }

  class MiniElement extends MiniNode {
    tagName: string;
    attrs = new Map<string, string>();
    dataset: Record<string, string> = {};
    style: Record<string, any> = { setProperty(k: string, v: string) { this[k] = v; } };
    hidden = false;
    disabled = false;
    type = "";
    accept = "";
    value = "";
    href = "";
    download = "";
    files: any = null;
    tabIndex = 0;

    constructor(tag: string) {
      super();
      this.tagName = tag.toUpperCase();
    }
    get className(): string {
      return this.attrs.get("class") ?? "";
    }
    set className(v: string) {
      this.attrs.set("class", String(v));
    }
    get id(): string {
      return this.attrs.get("id") ?? "";
    }
    set id(v: string) {
      this.attrs.set("id", String(v));
    }
    get lastElementChild(): MiniElement | null {
      for (let i = this.childNodes.length - 1; i >= 0; i--) {
        if (this.childNodes[i] instanceof MiniElement) return this.childNodes[i] as MiniElement;
      }
      return null;
    }
    classList = {
      add: (...tokens: string[]) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        for (const t of tokens) if (t) set.add(t);
        this.className = [...set].join(" ");
      },
      remove: (...tokens: string[]) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        for (const t of tokens) set.delete(t);
        this.className = [...set].join(" ");
      },
      contains: (t: string) => this.className.split(/\s+/).filter(Boolean).includes(t),
      toggle: (t: string, force?: boolean) => {
        const has = this.classList.contains(t);
        const next = force ?? !has;
        if (next) this.classList.add(t);
        else this.classList.remove(t);
        return next;
      },
    };
    setAttribute(k: string, v: string) {
      this.attrs.set(k, String(v));
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[camel] = String(v);
      }
    }
    getAttribute(k: string): string | null {
      return this.attrs.has(k) ? this.attrs.get(k)! : null;
    }
    hasAttribute(k: string): boolean {
      return this.attrs.has(k);
    }
    removeAttribute(k: string) {
      this.attrs.delete(k);
    }
    focus() {
      doc.activeElement = this;
    }
    getBoundingClientRect() {
      return { left: 10, top: 10, right: 90, bottom: 40, width: 80, height: 30 };
    }
    click() {
      const ev = new MiniEvent("click", { bubbles: true, cancelable: true });
      this.dispatchEvent(ev);
    }
    private _matchesSingle(sel: string): boolean {
      const s = sel.trim();
      if (!s) return false;
      if (s.startsWith("#")) return this.id === s.slice(1);
      if (s.startsWith(".")) return this.classList.contains(s.slice(1));
      if (s.startsWith("[") && s.endsWith("]")) {
        const inner = s.slice(1, -1);
        const eq = inner.indexOf("=");
        if (eq < 0) return this.hasAttribute(inner);
        const k = inner.slice(0, eq).trim();
        const v = inner.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
        return this.getAttribute(k) === v;
      }
      return this.tagName === s.toUpperCase();
    }
    querySelectorAll(selector: string): MiniElement[] {
      const parts = selector.trim().split(/\s+/);
      const out: MiniElement[] = [];
      const walk = (node: MiniNode) => {
        for (const c of node.childNodes) {
          if (c instanceof MiniElement) {
            if (matchesChain(c, parts)) out.push(c);
            walk(c);
          }
        }
      };
      const matchesChain = (el: MiniElement, chain: string[]): boolean => {
        if (!el._matchesSingle(chain[chain.length - 1])) return false;
        let cur: MiniElement | null = el.parentElement;
        for (let i = chain.length - 2; i >= 0; i--) {
          while (cur && !cur._matchesSingle(chain[i])) cur = cur.parentElement;
          if (!cur) return false;
          cur = cur.parentElement;
        }
        return true;
      };
      walk(this);
      return out;
    }
    querySelector(selector: string): MiniElement | null {
      return this.querySelectorAll(selector)[0] ?? null;
    }
  }

  class MiniSvgElement extends MiniElement {}

  class MiniDocument extends MiniNode {
    documentElement = new MiniElement("html");
    body = new MiniElement("body");
    hidden = false;
    activeElement: MiniElement | null = null;
    constructor() {
      super();
      this.appendChild(this.documentElement);
      this.documentElement.appendChild(this.body);
    }
    hasFocus() {
      return true;
    }
    createElement(tag: string) {
      return new MiniElement(tag);
    }
    createElementNS(_ns: string, tag: string) {
      return new MiniSvgElement(tag);
    }
    querySelectorAll(sel: string) {
      return this.documentElement.querySelectorAll(sel);
    }
    querySelector(sel: string) {
      return this.documentElement.querySelector(sel);
    }
  }

  const doc = new MiniDocument();
  class MiniWindow extends MiniNode {
    document = doc;
    innerWidth = 1280;
    innerHeight = 800;
    Event = MiniEvent;
    MouseEvent = MiniEvent;
    CustomEvent = MiniEvent;
    setTimeout = setTimeout;
    clearTimeout = clearTimeout;
  }
  const win = new MiniWindow();

  (globalThis as any).Node = MiniNode;
  (globalThis as any).Element = MiniElement;
  (globalThis as any).HTMLElement = MiniElement;
  (globalThis as any).SVGElement = MiniSvgElement;
  (globalThis as any).HTMLInputElement = MiniElement;
  (globalThis as any).HTMLButtonElement = MiniElement;
  (globalThis as any).Event = MiniEvent;
  (globalThis as any).MouseEvent = MiniEvent;
  (globalThis as any).CustomEvent = MiniEvent;
  (globalThis as any).MutationObserver = class {
    observe() {}
    disconnect() {}
  };
  (globalThis as any).matchMedia = () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  });
  (globalThis as any).document = doc;
  (globalThis as any).window = win;

  return {
    window: win,
    document: doc,
    restore() {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete (globalThis as any)[k];
        else (globalThis as any)[k] = v;
      }
    },
  };
}

function createFakeUspp() {
  const settingsState: Record<string, Record<string, any>> = {
    responseTimer: { enabled: true, precision: "100ms" },
    taskThinking: { enabled: false },
    customListPlugin: { enabled: true, patterns: "foo\nbar" },
  };
  const pluginDefs: Record<string, any> = {
    responseTimer: {
      name: "ResponseTimer",
      settings: {
        def: {
          precision: { type: "select", default: "100ms" },
        },
      },
    },
    taskThinking: {
      name: "TaskThinking",
      settings: { def: {} },
    },
    customListPlugin: {
      name: "CustomListPlugin",
      settings: {
        def: {
          patterns: { type: "string", default: "", ggList: true },
        },
      },
    },
    secretPlugin: {
      name: "SecretPlugin",
      settings: {
        def: {
          apiKey: { type: "string", default: "", sensitive: true },
        },
      },
    },
    inputHistory: {
      name: "InputHistory",
      settings: { def: {} },
    },
  };
  settingsState.secretPlugin = { enabled: true, apiKey: "sk-live-secret" };

  const dataStores = new Map<string, PluginDataBucket>();
  const ensureBucket = (name: string): PluginDataBucket => {
    let b = dataStores.get(name);
    if (!b) {
      b = { site: {}, global: {} };
      dataStores.set(name, b);
    }
    return b;
  };

  const DataStore = {
    for(pluginId: string) {
      return {
        async keys() {
          return Object.keys(ensureBucket(pluginId).site);
        },
        async get(k: string) {
          const b = ensureBucket(pluginId);
          return k in b.site ? JSON.parse(JSON.stringify(b.site[k])) : undefined;
        },
        async set(k: string, v: unknown) {
          ensureBucket(pluginId).site[k] = JSON.parse(JSON.stringify(v));
        },
        async del(k: string) {
          delete ensureBucket(pluginId).site[k];
        },
        async clear() {
          ensureBucket(pluginId).site = {};
        },
        global: {
          async keys() {
            return Object.keys(ensureBucket(pluginId).global);
          },
          async get(k: string) {
            const b = ensureBucket(pluginId);
            return k in b.global ? JSON.parse(JSON.stringify(b.global[k])) : undefined;
          },
          async set(k: string, v: unknown) {
            ensureBucket(pluginId).global[k] = JSON.parse(JSON.stringify(v));
          },
          async clear() {
            ensureBucket(pluginId).global = {};
          },
        },
      };
    },
  };

  let undoRecord: {
    at: number;
    settings: Record<string, Record<string, any>>;
    data: Record<string, PluginDataBucket> | null;
  } | null = null;

  const U: any = {
    plugins: pluginDefs,
    DataStore,
    exportSettings({ includeSensitive = false } = {}) {
      const plugins: Record<string, Record<string, any>> = {};
      for (const [id, vals] of Object.entries(settingsState)) {
        const copy = JSON.parse(JSON.stringify(vals));
        if (!includeSensitive) {
          const def = pluginDefs[id]?.settings?.def ?? {};
          for (const [k, opt] of Object.entries(def)) {
            if ((opt as any)?.sensitive) delete copy[k];
          }
        }
        plugins[id] = copy;
      }
      return {
        format: BACKUP_FORMAT,
        version: "0.2.273",
        exportedAt: "2026-12-27T18:30:00.000Z",
        settings: { plugins },
      };
    },
    async exportData(names: string[]) {
      const out: Record<string, PluginDataBucket> = {};
      for (const n of names) {
        const b = dataStores.get(n);
        if (b && (Object.keys(b.site).length || Object.keys(b.global).length)) {
          out[n] = JSON.parse(JSON.stringify(b));
        }
      }
      return out;
    },
    parseBackup(raw: any) {
      const obj = typeof raw === "string" ? JSON.parse(raw) : raw;
      const settings = obj?.format === BACKUP_FORMAT ? obj.settings : obj;
      if (!settings || typeof settings !== "object" || !settings.plugins || typeof settings.plugins !== "object" || Array.isArray(settings.plugins)) {
        throw new Error("No Userscript++ settings found in this file.");
      }
      return {
        settings: JSON.parse(JSON.stringify(settings)),
        data: obj?.data ?? null,
        summary: {
          version: obj?.version ?? null,
          exportedAt: obj?.exportedAt ?? null,
        },
      };
    },
    previewImport(incoming: { plugins: Record<string, Record<string, any>> }) {
      const turnOn: string[] = [];
      const turnOff: string[] = [];
      let changed = 0;
      const invalid: { plugin: string; key: string; reason: string }[] = [];
      for (const [id, nextConf] of Object.entries(incoming.plugins ?? {})) {
        if (!pluginDefs[id]) {
          invalid.push({ plugin: id, key: "*", reason: "unknown plugin" });
          continue;
        }
        const cur = settingsState[id] ?? {};
        if (typeof nextConf.enabled === "boolean" && nextConf.enabled !== cur.enabled) {
          (nextConf.enabled ? turnOn : turnOff).push(id);
        }
        for (const [k, v] of Object.entries(nextConf)) {
          if (k === "enabled") continue;
          if (JSON.stringify(cur[k]) !== JSON.stringify(v)) changed++;
        }
      }
      return { turnOn, turnOff, changed, invalid };
    },
    async importSettings(incoming: { plugins: Record<string, Record<string, any>> }, opts: { data?: Record<string, PluginDataBucket> } = {}) {
      const prevSettings = JSON.parse(JSON.stringify(settingsState));
      let prevData: Record<string, PluginDataBucket> | null = null;
      if (opts.data) {
        // Mirror stock Userscript++: `exportData` omits stores that currently have 0 keys!
        prevData = await U.exportData(Object.keys(opts.data));
      }
      undoRecord = { at: Date.now(), settings: prevSettings, data: prevData };
      for (const [id, conf] of Object.entries(incoming.plugins ?? {})) {
        if (!pluginDefs[id]) continue;
        const cur = settingsState[id] ?? {};
        const def = pluginDefs[id]?.settings?.def ?? {};
        const next = { ...cur, ...conf };
        for (const [k, opt] of Object.entries(def)) {
          if ((opt as any)?.sensitive && !(k in conf) && k in cur) {
            next[k] = cur[k];
          }
        }
        settingsState[id] = next;
      }
      if (opts.data) {
        for (const [name, bucket] of Object.entries(opts.data)) {
          // Stock Userscript++ clears both scopes before writing incoming keys!
          const s = DataStore.for(name);
          await s.clear();
          await s.global.clear();
          for (const [k, v] of Object.entries(bucket.site ?? {})) await s.set(k, v);
          for (const [gk, gv] of Object.entries(bucket.global ?? {})) await s.global.set(gk, gv);
        }
      }
      return false;
    },
    async undoImport() {
      if (!undoRecord) return null;
      for (const k of Object.keys(settingsState)) delete settingsState[k];
      Object.assign(settingsState, JSON.parse(JSON.stringify(undoRecord.settings)));
      if (undoRecord.data) {
        for (const [name, bucket] of Object.entries(undoRecord.data)) {
          const s = DataStore.for(name);
          await s.clear();
          await s.global.clear();
          for (const [k, v] of Object.entries(bucket.site ?? {})) await s.set(k, v);
          for (const [gk, gv] of Object.entries(bucket.global ?? {})) await s.global.set(gk, gv);
        }
      }
      undoRecord = null;
      return false;
    },
    async lastImport() {
      return undoRecord ? { at: undoRecord.at } : null;
    },
  };

  const emitted: Array<{ event: string; payload: unknown }> = [];
  const kernel: any = {
    version: "0.2.273",
    plugins() {
      return Object.entries(pluginDefs).map(([id, p]) => ({
        def: { id, name: p.name },
      }));
    },
    plugin(id: string) {
      return pluginDefs[id] ? { def: { id, name: pluginDefs[id].name } } : undefined;
    },
    values(id: string) {
      return { ...(settingsState[id] ?? {}) };
    },
    emit(event: string, payload?: unknown) {
      emitted.push({ event, payload });
    },
  };

  return { U, kernel, settingsState, ensureBucket, emitted };
}

describe("GG++ Backup & Restore (Userscript++ parity)", () => {
  test("backupFilename produces YYYY-MM-DD filename", () => {
    expect(backupFilename(new Date("2026-12-27T18:30:00Z"))).toBe("ggpp-settings-2026-12-27.json");
  });

  test("exportGgBackup excludes sensitive values & runtime history by default, while exporting core config data", async () => {
    const { U, kernel, ensureBucket } = createFakeUspp();
    ensureBucket("settings").site = {
      favorites: ["responseTimer"],
      pins: ["taskThinking"],
      firstSeen: { responseTimer: 1700000000000 },
    };
    ensureBucket("themes").site = {
      themes: [{ id: "t1", name: "Nord", author: "A", description: "", enabled: true, css: "body{}" }],
    };
    ensureBucket("quickCss").site = { css: ".chat { color: red; }", enabled: true };
    ensureBucket("inputHistory").site = { items: ["secret prompt 1", "secret prompt 2"] };
    ensureBucket("accountSwitcher").site = {
      accounts: [{ slot: 0, email: "agent@example.com", label: "Agent" }],
    };

    const defExport = await exportGgBackup(U, kernel, {
      includeSensitive: false,
      includeData: false,
    });
    expect(defExport.format).toBe(BACKUP_FORMAT);
    expect(defExport.includePluginData).toBe(false);
    expect(defExport.settings.plugins.secretPlugin.apiKey).toBeUndefined();
    expect(defExport.data?.settings?.site).toEqual({
      favorites: ["responseTimer"],
      pins: ["taskThinking"],
    });
    expect(defExport.data?.settings?.site.firstSeen).toBeUndefined();
    expect(defExport.data?.themes?.site.themes).toHaveLength(1);
    expect(defExport.data?.quickCss?.site.css).toBe(".chat { color: red; }");
    expect(defExport.data?.inputHistory).toBeUndefined();
    expect(defExport.data?.accountSwitcher).toBeUndefined();

    const fullExport = await exportGgBackup(U, kernel, {
      includeSensitive: true,
      includeData: true,
    });
    expect(fullExport.includePluginData).toBe(true);
    expect(fullExport.settings.plugins.secretPlugin.apiKey).toBe("sk-live-secret");
    expect(fullExport.data?.inputHistory?.site.items).toEqual(["secret prompt 1", "secret prompt 2"]);
    expect(fullExport.data?.accountSwitcher?.site.accounts).toEqual([
      { slot: 0, email: "agent@example.com", label: "Agent" },
    ]);
  });

  test("parseGgBackup migrates legacy format, neonTaskHigh rename, ggList arrays, and sanitizes malformed data", () => {
    const { U } = createFakeUspp();

    const legacy = parseGgBackup(
      U,
      JSON.stringify({
        neonTaskHigh: { enabled: true, values: {} },
        customListPlugin: { enabled: true, values: { patterns: ["alpha", "beta"] } },
      }),
    );
    expect(legacy.settings.plugins.taskThinking).toEqual({ enabled: true });
    expect(legacy.settings.plugins.neonTaskHigh).toBeUndefined();
    expect(legacy.settings.plugins.customListPlugin.patterns).toBe("alpha\nbeta");

    const malformed = parseGgBackup(
      U,
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: "0.2.273",
        settings: { plugins: { neonTaskHigh: { enabled: true } } },
        data: {
          settings: { site: { favorites: ["neonTaskHigh"], pins: "not-an-array" }, global: {} },
          themes: {
            site: {
              themes: [
                { id: "online-1", name: "Online", author: "", description: "", enabled: true, url: "https://example.com/t.css" },
              ],
            },
            global: {},
          },
          quickCss: { site: { css: 999, enabled: "yes" }, global: {} },
          brokenPlugin: "corrupt-bucket",
        },
      }),
    );
    expect(malformed.data?.settings?.site.favorites).toEqual(["taskThinking"]);
    expect(malformed.data?.settings?.site.pins).toBeUndefined();
    // Online theme with `url` (no `css`) must be preserved
    expect(malformed.data?.themes?.site.themes).toHaveLength(1);
    expect(malformed.data?.quickCss?.site.css).toBeUndefined();
    expect(malformed.data?.quickCss?.site.enabled).toBeUndefined();
    expect(malformed.invalidData.map((x) => `${x.plugin}.${x.key}`)).toEqual(
      expect.arrayContaining([
        "settings.data.pins",
        "quickCss.data.css",
        "quickCss.data.enabled",
        "brokenPlugin.data",
      ]),
    );
  });

  test("previewGgImport reports changed core configuration data (Themes, Quick CSS) even when plugin settings match", async () => {
    const { U, kernel, ensureBucket } = createFakeUspp();
    ensureBucket("quickCss").site = { css: "", enabled: true };
    ensureBucket("themes").site = { themes: [] };

    const backup = await exportGgBackup(U, kernel);
    backup.data!.quickCss.site.css = "body { background: #111; }";
    backup.data!.themes.site.themes = [
      { id: "t1", name: "Dark+", author: "GG", description: "", enabled: true, css: "html{}" },
    ];

    const parsed = parseGgBackup(U, JSON.stringify(backup));
    const preview = await previewGgImport(U, kernel, parsed);
    expect(preview.changed).toBe(0);
    expect(preview.changedData).toEqual(expect.arrayContaining(["Themes", "Quick CSS"]));
  });

  test("applyGgImport preserves runtime cache keys & sensitive accounts on config-only import, and Undo restores all state", async () => {
    const { U, kernel, ensureBucket, emitted } = createFakeUspp();
    // Seed existing live runtime caches & sensitive accounts
    ensureBucket("settings").site = {
      favorites: ["responseTimer"],
      pins: [],
      firstSeen: { responseTimer: 1711111111111 },
    };
    ensureBucket("betterModeSelect").site = {
      pins: ["fast"],
      catalog: [{ id: "fast", name: "Fast" }, { id: "pro", name: "Pro" }],
    };
    ensureBucket("betterMentions").site = {
      state: { v: 1, icons: {}, library: [], order: [], pins: [], hidden: [] },
      nativeIcons: { webcodex: "https://gstatic.com/icon.png" },
    };
    ensureBucket("autoConnectors").site = {
      assigned: { new: ["Webcodex"] },
      manualCatalog: [],
      hiddenCatalog: [],
      paused: false,
      catalog: ["Webcodex", "Ego(lite) MCP"],
    };
    ensureBucket("accountSwitcher").site = {
      accounts: [{ slot: 0, email: "keepme@example.com", label: "Keep" }],
    };
    ensureBucket("quickCss").site = { css: "/* before */", enabled: true };

    const incomingPayload = {
      format: BACKUP_FORMAT,
      version: "0.2.273",
      includePluginData: false,
      settings: {
        plugins: {
          responseTimer: { enabled: true, precision: "1s" },
          taskThinking: { enabled: true },
        },
      },
      data: {
        settings: { site: { favorites: ["taskThinking"], pins: ["taskThinking"] }, global: {} },
        betterModeSelect: { site: { pins: ["pro"] }, global: {} },
        betterMentions: {
          site: { state: { v: 1, icons: {}, library: [], order: ["webcodex"], pins: ["webcodex"], hidden: [] } },
          global: {},
        },
        autoConnectors: {
          site: { assigned: { new: ["Ego(lite) MCP"] }, manualCatalog: ["Custom"], hiddenCatalog: [], paused: true },
          global: {},
        },
        quickCss: { site: { css: "/* imported */", enabled: false }, global: {} },
        // Redacted sensitive placeholder should NOT wipe existing accounts
        accountSwitcher: { site: { accounts: null }, global: {} },
      },
    };

    const parsed = parseGgBackup(U, JSON.stringify(incomingPayload));
    await applyGgImport(U, kernel, parsed);

    // Config keys updated:
    expect(ensureBucket("settings").site.favorites).toEqual(["taskThinking"]);
    expect(ensureBucket("betterModeSelect").site.pins).toEqual(["pro"]);
    expect(ensureBucket("autoConnectors").site.paused).toBe(true);
    expect(ensureBucket("quickCss").site).toEqual({ css: "/* imported */", enabled: false });

    // Non-config runtime caches in the SAME buckets preserved!
    expect(ensureBucket("settings").site.firstSeen).toEqual({ responseTimer: 1711111111111 });
    expect(ensureBucket("betterModeSelect").site.catalog).toEqual([
      { id: "fast", name: "Fast" },
      { id: "pro", name: "Pro" },
    ]);
    expect(ensureBucket("betterMentions").site.nativeIcons).toEqual({
      webcodex: "https://gstatic.com/icon.png",
    });
    expect(ensureBucket("autoConnectors").site.catalog).toEqual(["Webcodex", "Ego(lite) MCP"]);

    // Sensitive accounts preserved!
    expect(ensureBucket("accountSwitcher").site.accounts).toEqual([
      { slot: 0, email: "keepme@example.com", label: "Keep" },
    ]);
    expect(emitted.some((e) => e.event === "data:changed" && (e.payload as any)?.key === "quickCss:css")).toBe(true);

    // Undo restores previous config + settings cleanly!
    const undoRes = await applyGgUndoImport(U, kernel);
    expect(undoRes.undone).toBe(true);
    expect(ensureBucket("settings").site.favorites).toEqual(["responseTimer"]);
    expect(ensureBucket("betterModeSelect").site.pins).toEqual(["fast"]);
    expect(ensureBucket("autoConnectors").site.paused).toBe(false);
    expect(ensureBucket("quickCss").site).toEqual({ css: "/* before */", enabled: true });
    expect(kernel.values("responseTimer").precision).toBe("100ms");
  });

  test("Backup tab UI allows un-prevented file-input click & live Undo toast click while Settings modal is open", async () => {
    const dom = installMiniDom();
    try {
      const { default: uiPlugin } = await import("../ui");
      const services = new Map<string, any>();
      services.set("gemini", {
        theme: () => "dark" as const,
      });
      const cleanups: Array<() => void> = [];
      const ac = new AbortController();
      await (uiPlugin as any).ggDef.start({
        settings: {},
        signal: ac.signal,
        log: { info() {}, warn() {}, error() {} },
        data: { async get(_k: string, d: any) { return d; }, async set() {}, async delete() {} } as any,
        use: (name: string) => services.get(name),
        tryUse: (name: string) => services.get(name),
        provide: (name: string, api: unknown) => services.set(name, api),
        on: () => () => {},
        emit: () => {},
        css: () => dom.document.createElement("style") as any,
        cleanup: (fn: () => void) => cleanups.push(fn),
        setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms) as any,
        setInterval: (fn: () => void, ms?: number) => setInterval(fn, ms) as any,
      } as any);

      const ui = services.get("ui") as UiApi;
      const { U, kernel, ensureBucket } = createFakeUspp();
      ensureBucket("quickCss").site = { css: "/* original */", enabled: true };

      const tabContainer = dom.document.createElement("div");
      const settingsModal = ui.modal({
        title: "GG++",
        className: "ggpp-settings",
        content: tabContainer as any,
      });

      const renderBackup = createBackupTabRenderer({
        U,
        kernel,
        ui,
        syncReloadStateAfterImport: async () => {},
      });
      renderBackup(tabContainer as any, ac.signal);

      let fileInputDefaultPrevented: boolean | null = null;
      const exportedBackup = await exportGgBackup(U, kernel);
      exportedBackup.data!.quickCss.site.css = "/* restored-from-backup */";
      const backupJsonText = JSON.stringify(exportedBackup);

      tabContainer.addEventListener(
        "click",
        (ev: any) => {
          const t = ev.target;
          if (t?.tagName === "INPUT" && t.type === "file") {
            fileInputDefaultPrevented = ev.defaultPrevented;
            t.files = [{ text: async () => backupJsonText }];
            t.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
          }
        },
      );

      const buttons = tabContainer.querySelectorAll("button");
      const importBtn = buttons.find((b) => b.textContent.trim() === "Import")!;
      expect(importBtn).toBeTruthy();
      importBtn.click();

      await new Promise((r) => setTimeout(r, 15));
      expect(fileInputDefaultPrevented).toBe(false);

      const confirmPreview = dom.document.querySelector("[data-ggpp-import-preview]");
      expect(confirmPreview).toBeTruthy();
      expect(confirmPreview?.textContent).toContain("Quick CSS");

      const confirmBtns = dom.document.querySelectorAll(".ggpp-modal-foot button");
      const confirmImportBtn = confirmBtns.find((b) => b.textContent.trim() === "Import")!;
      expect(confirmImportBtn).toBeTruthy();
      confirmImportBtn.click();

      await new Promise((r) => setTimeout(r, 15));
      expect(ensureBucket("quickCss").site.css).toBe("/* restored-from-backup */");

      // Settings modal remains open behind the closed confirm dialog — verify Undo row & toast Undo click!
      expect(tabContainer.textContent).toContain("Undo last import");
      const toastUndoBtn = dom.document
        .querySelectorAll(".ggpp-toasts button")
        .find((b) => b.textContent.trim() === "Undo")!;
      expect(toastUndoBtn).toBeTruthy();

      const clickEv = new dom.window.MouseEvent("click", { bubbles: true, cancelable: true });
      toastUndoBtn.dispatchEvent(clickEv);
      expect(clickEv.defaultPrevented).toBe(false);

      await new Promise((r) => setTimeout(r, 15));
      expect(ensureBucket("quickCss").site.css).toBe("/* original */");

      settingsModal.close();
      ac.abort();
      for (const fn of cleanups) fn();
    } finally {
      dom.restore();
    }
  });

  test("sanitizeGgPluginData drops non-object root gracefully", () => {
    const res = sanitizeGgPluginData(["not", "an", "object"]);
    expect(res.data).toBeNull();
    expect(res.invalidData).toEqual([{ plugin: "data", key: "*", reason: "expected object" }]);
  });

  test("applyGgUndoImport clears buckets that were completely uninitialized (0 keys) prior to import", async () => {
    const { U, kernel, ensureBucket } = createFakeUspp();
    // Notice quickCss and themes have 0 keys before import (just like a fresh install!)
    expect(Object.keys(ensureBucket("quickCss").site)).toHaveLength(0);
    expect(Object.keys(ensureBucket("themes").site)).toHaveLength(0);

    const parsed = parseGgBackup(
      U,
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: "0.2.273",
        includePluginData: false,
        settings: { plugins: { responseTimer: { enabled: true, precision: "100ms" } } },
        data: {
          quickCss: { site: { css: ":root { --test: 1; }", enabled: true }, global: {} },
          themes: {
            site: {
              themes: [{ id: "t1", name: "T", author: "", description: "", enabled: true, css: "body{}" }],
            },
            global: {},
          },
        },
      }),
    );

    await applyGgImport(U, kernel, parsed);
    expect(ensureBucket("quickCss").site.css).toBe(":root { --test: 1; }");
    expect(ensureBucket("themes").site.themes).toHaveLength(1);

    const undone = await applyGgUndoImport(U, kernel);
    expect(undone.undone).toBe(true);
    expect(ensureBucket("quickCss").site).toEqual({});
    expect(ensureBucket("themes").site).toEqual({});
  });
});
