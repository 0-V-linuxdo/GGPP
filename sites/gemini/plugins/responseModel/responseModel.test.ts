import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  clearModelStoreForTest,
  formatThinkingLevel,
  getModelCatalog,
  getReplyModel,
  normalizeResponseId,
  normalizeThinkingLevel,
  parseModelsFromResponse,
  recordModelCapture,
  resolveModelLabel,
  stripModelThinkingSuffix,
} from "./parseModelInfo";
import {
  FALLBACK_ACTION_BAR_CLASS,
  extractCleanReplyCopyText,
  extractDomModelInfo,
  extractIslandRelayModelInfo,
  extractPickerModelName,
  placeModelBadge,
  responseIdOfElement,
  responseModelDef,
} from "./index";

beforeEach(() => {
  clearModelStoreForTest();
});

describe("normalizeResponseId", () => {
  test("extracts canonical r_<hex> from DOM IDs and raw hex", () => {
    expect(normalizeResponseId("r_eb13b992a05c9c6f")).toBe("r_eb13b992a05c9c6f");
    expect(normalizeResponseId("eb13b992a05c9c6f")).toBe("r_eb13b992a05c9c6f");
    expect(normalizeResponseId("message-content-id-r_eb13b992a05c9c6f")).toBe("r_eb13b992a05c9c6f");
    expect(normalizeResponseId("model-response-message-contentr_eb13b992a05c9c6f")).toBe("r_eb13b992a05c9c6f");
    expect(normalizeResponseId("user-query-content-0")).toBeNull();
    expect(normalizeResponseId("")).toBeNull();
  });
});

describe("parseModelsFromResponse", () => {
  test("parses hNvQHb batchexecute turn model display name, slug, and hex ID", () => {
    const resp = new Array(32).fill(null);
    resp[14] = "e6fa609c3fa255c0";
    resp[17] = "e6fa609c3fa255c0";
    resp[21] = "4 Neon";
    resp[31] = "gemini-4-neon";

    const turn = [
      ["c_37bde2ba5e2d90a0", "r_eb13b992a05c9c6f"],
      null,
      [["prompt"], 2, null, 1, "e6fa609c3fa255c0", null, 40],
      resp,
    ];
    const inner = JSON.stringify([[turn]]);
    const body = `)]}'\n\n1234\n${JSON.stringify([["wrb.fr", "hNvQHb", inner, null, null, null, "generic"]])}\n`;

    const res = parseModelsFromResponse(
      "https://gemini.google.com/u/1/_/BardChatUi/data/batchexecute?rpcids=hNvQHb",
      body,
    );
    expect(res.replies).toEqual([
      {
        responseId: "r_eb13b992a05c9c6f",
        modelName: "4 Neon",
        modelSlug: "gemini-4-neon",
        modelId: "e6fa609c3fa255c0",
      },
    ]);
    expect(res.catalog).toEqual([]);
  });

  test("parses otAQ7b model catalog hexId -> displayName pairs", () => {
    const payload = new Array(16).fill(null);
    payload[15] = [
      ["auto", "Auto"],
      ["56fdd199312815e2", "4 Hydrogen", "4 Hydrogen"],
      ["e6fa609c3fa255c0", "Neon", "4 Neon"],
      ["95a4c0abcba24364", "Carbon", "4 Carbon"],
    ];
    const body = `)]}'\n\n999\n${JSON.stringify([["wrb.fr", "otAQ7b", JSON.stringify(payload), null, null, null, "generic"]])}\n`;

    const res = parseModelsFromResponse(
      "https://gemini.google.com/u/1/_/BardChatUi/data/batchexecute?rpcids=otAQ7b",
      body,
    );
    expect(res.catalog).toEqual([
      ["56fdd199312815e2", "4 Hydrogen"],
      ["e6fa609c3fa255c0", "4 Neon"],
      ["95a4c0abcba24364", "4 Carbon"],
    ]);
  });

  test("resolves labels across name, used, and slug formats with catalog fallback", () => {
    recordModelCapture({
      catalog: [["56fdd199312815e2", "4 Hydrogen"]],
      replies: [
        { responseId: "r_1111111111111111", modelName: "4 Neon", modelSlug: "gemini-4-neon" },
        { responseId: "r_2222222222222222", modelId: "56fdd199312815e2" },
      ],
    });

    const cat = getModelCatalog();
    expect(resolveModelLabel(getReplyModel("r_1111111111111111"), cat, "name")).toBe("4 Neon");
    expect(resolveModelLabel(getReplyModel("r_1111111111111111"), cat, "used")).toBe("Used 4 Neon model");
    expect(resolveModelLabel(getReplyModel("r_1111111111111111"), cat, "slug")).toBe("gemini-4-neon");
    expect(resolveModelLabel(getReplyModel("2222222222222222"), cat, "used")).toBe("Used 4 Hydrogen model");
  });

  test("server-confirmed model overrides inferred picker fallback, never vice versa", () => {
    recordModelCapture({
      catalog: [],
      replies: [{ responseId: "r_aaaaaaaaaaaaaaaa", modelName: "Neon", inferred: true }],
    });
    expect(getReplyModel("r_aaaaaaaaaaaaaaaa")?.modelName).toBe("Neon");
    expect(getReplyModel("r_aaaaaaaaaaaaaaaa")?.inferred).toBe(true);

    recordModelCapture({
      catalog: [],
      replies: [{ responseId: "r_aaaaaaaaaaaaaaaa", modelName: "4 Neon", modelSlug: "gemini-4-neon" }],
    });
    expect(getReplyModel("r_aaaaaaaaaaaaaaaa")?.modelName).toBe("4 Neon");
    expect(getReplyModel("r_aaaaaaaaaaaaaaaa")?.inferred).toBe(false);

    // Later inferred update must not overwrite confirmed truth
    recordModelCapture({
      catalog: [],
      replies: [{ responseId: "r_aaaaaaaaaaaaaaaa", modelName: "Wrong Picker", inferred: true }],
    });
    expect(getReplyModel("r_aaaaaaaaaaaaaaaa")?.modelName).toBe("4 Neon");
  });

  test("extractPickerModelName strips Material Symbols ligatures and aria-hidden icon spans", () => {
    const mkBtn = (textWithIcon: string, withAriaHidden = false) => {
      const btn = {
        textContent: textWithIcon,
        innerText: textWithIcon,
        cloneNode() {
          if (!withAriaHidden) return { textContent: textWithIcon, querySelectorAll: () => [] };
          return {
            textContent: "Neon",
            querySelectorAll: () => [{ remove() {} }],
          };
        },
      };
      return btn as unknown as Element;
    };
    expect(extractPickerModelName(mkBtn("Neon keyboard_arrow_down"))).toBe("Neon");
    expect(extractPickerModelName(mkBtn("4 Neon expand_more"))).toBe("4 Neon");
    expect(extractPickerModelName(mkBtn("Pro arrow_drop_down"))).toBe("Pro");
    expect(extractPickerModelName(mkBtn("Neon keyboard_arrow_down", true))).toBe("Neon");
    expect(extractPickerModelName(mkBtn("keyboard_arrow_down"))).toBeNull();
    expect(extractPickerModelName(null)).toBeNull();
  });

  test("extractPickerModelName reads aria-label model names across English and Chinese locales", () => {
    const mkAriaBtn = (aria: string) =>
      ({
        getAttribute: (k: string) => (k === "aria-label" ? aria : null),
        textContent: "",
        cloneNode: () => ({ textContent: "", querySelectorAll: () => [] }),
      }) as unknown as Element;
    expect(extractPickerModelName(mkAriaBtn("Model currently 4 Neon"))).toBe("4 Neon");
    expect(extractPickerModelName(mkAriaBtn("当前模型：4 Hydrogen"))).toBe("4 Hydrogen");
  });

  test("responseIdOfElement resolves Neon Island turn IDs, data-response-id, and non-English ancestor containers", () => {
    const mkEl = (opts: {
      attrs?: Record<string, string>;
      id?: string;
      qMap?: Record<string, any>;
      closestMap?: Record<string, any>;
    }) =>
      ({
        id: opts.id ?? "",
        getAttribute: (k: string) => opts.attrs?.[k] ?? null,
        querySelector: (s: string) => opts.qMap?.[s] ?? null,
        closest: (s: string) => opts.closestMap?.[s] ?? null,
      }) as unknown as Element;

    // Ancestor data-model-response-turn-id
    expect(
      responseIdOfElement(
        mkEl({
          closestMap: {
            "[data-model-response-turn-id]": { getAttribute: () => "r_abcdef1234567890" },
          },
        }),
      ),
    ).toBe("r_abcdef1234567890");

    // Direct data-response-id
    expect(responseIdOfElement(mkEl({ attrs: { "data-response-id": "1234567890abcdef" } }))).toBe(
      "r_1234567890abcdef",
    );

    // Non-English ancestor container matched via general selector (no hardcoded English aria-label)
    expect(
      responseIdOfElement(
        mkEl({
          closestMap: {
            ".conversation-container[id], [data-testid='latest-turn-exchange'][id], [id*='r_'], article > div > div[id]":
              { id: "r_fedcba0987654321" },
          },
        }),
      ),
    ).toBe("r_fedcba0987654321");
  });
});

class FakeElement {
  tagName: string;
  attrs = new Map<string, string>();
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  isConnected = true;
  textContent = "";
  title = "";
  id = "";

  constructor(tag: string, attrs: Record<string, string> = {}, text = "") {
    this.tagName = tag.toUpperCase();
    for (const [k, v] of Object.entries(attrs)) this.setAttribute(k, v);
    if (text) this.textContent = text;
  }

  setAttribute(name: string, value: string) {
    this.attrs.set(name, value);
    if (name === "id") this.id = value;
    if (name === "title") this.title = value;
  }

  getAttribute(name: string): string | null {
    if (name === "id" && this.id) return this.id;
    return this.attrs.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    if (name === "id" && this.id) return true;
    return this.attrs.has(name);
  }

  removeAttribute(name: string) {
    this.attrs.delete(name);
    if (name === "id") this.id = "";
    if (name === "title") this.title = "";
  }

  get classList() {
    const read = () => (this.attrs.get("class") ?? "").split(/\s+/).filter(Boolean);
    return {
      contains: (c: string) => read().includes(c),
      add: (c: string) => {
        const set = new Set(read());
        set.add(c);
        this.setAttribute("class", [...set].join(" "));
      },
      remove: (c: string) => {
        const next = read().filter((x) => x !== c);
        this.setAttribute("class", next.join(" "));
      },
    };
  }

  private eventHandlers = new Map<string, Array<(e: any) => void>>();
  addEventListener(type: string, fn: (e: any) => void) {
    const list = this.eventHandlers.get(type) ?? [];
    list.push(fn);
    this.eventHandlers.set(type, list);
  }
  click() {
    for (const fn of this.eventHandlers.get("click") ?? []) {
      fn({ stopPropagation() {}, preventDefault() {} });
    }
  }

  get nextElementSibling(): FakeElement | null {
    if (!this.parentElement) return null;
    const idx = this.parentElement.children.indexOf(this);
    return idx >= 0 ? (this.parentElement.children[idx + 1] ?? null) : null;
  }

  get previousElementSibling(): FakeElement | null {
    if (!this.parentElement) return null;
    const idx = this.parentElement.children.indexOf(this);
    return idx > 0 ? (this.parentElement.children[idx - 1] ?? null) : null;
  }

  after(...nodes: FakeElement[]) {
    if (!this.parentElement) return;
    const parent = this.parentElement;
    for (const n of nodes) {
      if (n.parentElement) {
        n.parentElement.children = n.parentElement.children.filter((c) => c !== n);
      }
      n.parentElement = parent;
    }
    const idx = parent.children.indexOf(this);
    if (idx < 0) parent.children.push(...nodes);
    else parent.children.splice(idx + 1, 0, ...nodes);
  }

  before(...nodes: FakeElement[]) {
    if (!this.parentElement) return;
    const parent = this.parentElement;
    for (const n of nodes) {
      if (n.parentElement) {
        n.parentElement.children = n.parentElement.children.filter((c) => c !== n);
      }
      n.parentElement = parent;
    }
    const idx = parent.children.indexOf(this);
    if (idx < 0) parent.children.unshift(...nodes);
    else parent.children.splice(idx, 0, ...nodes);
  }

  append(...nodes: Array<FakeElement | string>) {
    for (const n of nodes) {
      if (typeof n === "string") {
        this.textContent += n;
      } else {
        if (n.parentElement) {
          n.parentElement.children = n.parentElement.children.filter((c) => c !== n);
        }
        n.parentElement = this;
        this.children.push(n);
      }
    }
  }

  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
    this.parentElement = null;
  }

  get firstElementChild(): FakeElement | null {
    return this.children[0] ?? null;
  }

  matches(selector: string): boolean {
    const trimmed = selector.trim();
    if (trimmed.startsWith(":is(") && trimmed.endsWith(")")) {
      return this.matches(trimmed.slice(4, -1));
    }
    return trimmed
      .split(",")
      .map((s) => s.trim())
      .some((part) => {
        if (part.startsWith(".")) {
          const cls = (this.attrs.get("class") ?? "").split(/\s+/);
          return cls.includes(part.slice(1));
        }
        const attrEq = part.match(/^\[([a-z0-9-]+)=['"]([^'"]+)['"]\]$/i);
        if (attrEq) return this.getAttribute(attrEq[1]) === attrEq[2];
        const attrHas = part.match(/^\[([a-z0-9-]+)\]$/i);
        if (attrHas) return this.getAttribute(attrHas[1]) !== null;
        return this.tagName.toLowerCase() === part.toLowerCase();
      });
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const walk = (node: FakeElement) => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  closest(selector: string): FakeElement | null {
    let cur: FakeElement | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
}

describe("ResponseModel plugin with running subagents", () => {
  const origDocument = (globalThis as any).document;
  const origNode = (globalThis as any).Node;
  const origSvgElement = (globalThis as any).SVGElement;
  const origMutationObserver = (globalThis as any).MutationObserver;

  beforeEach(() => {
    (globalThis as any).Node = FakeElement;
    (globalThis as any).SVGElement = class {};
    (globalThis as any).document = {
      createElement: (tag: string) => new FakeElement(tag),
    };
    (globalThis as any).MutationObserver = class {
      observe() {}
      disconnect() {}
    };
  });

  afterEach(() => {
    (globalThis as any).document = origDocument;
    (globalThis as any).Node = origNode;
    (globalThis as any).SVGElement = origSvgElement;
    (globalThis as any).MutationObserver = origMutationObserver;
  });

  function makeIslandResponse(opts: { turnId?: string; subagentText?: string; withActionBar?: boolean }) {
    const resp = new FakeElement("section", { "data-test-id": "model-response" });
    if (opts.turnId) {
      resp.append(new FakeElement("div", { "data-model-response-turn-id": opts.turnId }, "Starting subagent..."));
    }
    if (opts.subagentText) {
      resp.append(new FakeElement("div", { "data-testid": "subagent-status" }, opts.subagentText));
    }
    if (opts.withActionBar !== false) {
      const actionBar = new FakeElement("div", { "data-testid": "chat-response-action-bar" });
      const row = new FakeElement("div");
      row.append(new FakeElement("button", { "aria-label": "Bad response" }));
      row.append(new FakeElement("button", { "aria-label": "Copy" }));
      row.append(new FakeElement("button", { "aria-label": "More" }));
      actionBar.append(row);
      resp.append(actionBar);
    }
    return resp;
  }

  function bootPlugin(opts: {
    convId?: string | null;
    pickerLabel?: string;
    isGenerating?: () => boolean;
    kernel?: { isEnabled?: (id: string) => boolean; values?: (id: string) => Record<string, unknown> };
    messages: () => Array<{ role: "user" | "model"; el: FakeElement }>;
    responses: () => FakeElement[];
  }) {
    const listeners = new Map<string, Array<(...args: any[]) => void>>();
    const registeredMenus: any[] = [];
    const watchCbs: Array<(el: any) => void> = [];
    const pickerBtn = new FakeElement("button", {
      "data-testid": "bard-mode-menu-button",
      "aria-label": `Model currently ${opts.pickerLabel ?? "4 Neon"}`,
    });

    const geminiMock = {
      SEL: {
        modelResponse: "[data-test-id='model-response']",
        responseActions: ":is(message-actions, [data-testid='chat-response-action-bar'])",
        modeButton: "[data-testid='bard-mode-menu-button']",
      },
      q: (sel: string) => (sel === "[data-testid='bard-mode-menu-button']" ? pickerBtn : null),
      qa: (sel: string) => (sel === "[data-test-id='model-response']" ? opts.responses() : []),
      messages: opts.messages,
      route: () => ({ conversationId: opts.convId ?? "c_subagent_123" }),
      isGenerating: opts.isGenerating ?? (() => false),
      watch: (_sel: string, cb: (el: any) => void) => {
        watchCbs.push(cb);
        for (const r of opts.responses()) cb(r);
        return () => {};
      },
    };

    const menusMock = {
      register: (item: any) => {
        registeredMenus.push(item);
        return () => {};
      },
    };

    const cssTexts: string[] = [];
    const ctx = {
      settings: { showInline: true, showInMenu: true, format: "name" },
      css: (text: string) => {
        cssTexts.push(text);
        return {};
      },
      use: (name: string) => (name === "gemini" ? geminiMock : menusMock),
      tryUse: (name: string) => (name === "kernel" ? opts.kernel : undefined),
      on: (ev: string, fn: (...args: any[]) => void) => {
        const list = listeners.get(ev) ?? [];
        list.push(fn);
        listeners.set(ev, list);
      },
      setTimeout: (fn: () => void) => {
        fn();
        return 0;
      },
      cleanup: () => {},
    };

    responseModelDef.start(ctx as any);

    const emit = (ev: string, ...args: any[]) => {
      for (const fn of listeners.get(ev) ?? []) fn(...args);
    };
    const mountResponse = (el: FakeElement) => {
      for (const cb of watchCbs) cb(el);
    };

    return { cssTexts, emit, mountResponse, registeredMenus };
  }

  test("shows model badge and More menu item while subagents are still running (before gemini:generating(false))", () => {
    const userEl = new FakeElement("section", { "data-test-id": "user-query" }, "Run parallel analysis");
    const respEl = makeIslandResponse({
      turnId: "r_ab12cd3411111111",
      subagentText: "1 subagent running",
      withActionBar: true,
    });
    const responses: FakeElement[] = [];
    let generating = false;

    const { emit, mountResponse, registeredMenus } = bootPlugin({
      pickerLabel: "4 Neon",
      isGenerating: () => generating,
      messages: () => [
        { role: "user", el: userEl },
        ...responses.map((el) => ({ role: "model" as const, el })),
      ],
      responses: () => responses,
    });

    // User sends prompt and generation starts; subagent stays running so gemini:generating(false) does NOT fire.
    emit("gemini:send");
    generating = true;
    emit("gemini:generating", true);

    responses.push(respEl);
    mountResponse(respEl);

    const badge = respEl.querySelector(".ggpp-reply-model");
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe("4 Neon");
    expect(badge?.getAttribute("data-ggpp-tooltip")).toBe("Used 4 Neon model");
    expect(badge?.getAttribute("data-ggpp-tooltip-pos")).toBe("above");
    expect(badge?.getAttribute("title")).toBeNull();
    expect(getReplyModel("r_ab12cd3411111111")?.inferred).toBe(true);

    // More (...) menu also resolves the model while subagent is running
    const menuItem = registeredMenus[0];
    expect(menuItem.when({ message: respEl })).toBe(true);
    expect(menuItem.label({ message: respEl })).toBe("Used 4 Neon model");

    // Server-confirmed metadata later upgrades the inferred fallback cleanly
    emit("net:models", {
      replies: [{ responseId: "r_ab12cd3411111111", modelName: "4 Neon", modelSlug: "gemini-4-neon" }],
      catalog: [],
    });
    expect(getReplyModel("r_ab12cd3411111111")?.inferred).toBe(false);
    expect(respEl.querySelector(".ggpp-reply-model")?.textContent).toBe("4 Neon");
  });

  test("shows model badge on a subagent-running response even before its response ID is stamped in the DOM", () => {
    const userEl = new FakeElement("section", { "data-test-id": "user-query" }, "Investigate logs");
    const respEl = makeIslandResponse({
      subagentText: "1 subagent running",
      withActionBar: true,
    });
    const responses: FakeElement[] = [respEl];

    const { emit } = bootPlugin({
      pickerLabel: "4 Neon",
      isGenerating: () => true,
      messages: () => [
        { role: "user", el: userEl },
        { role: "model", el: respEl },
      ],
      responses: () => responses,
    });

    // Already generating on mount (e.g., opened chat mid-subagent run) -> still renders badge without response ID
    const badge = respEl.querySelector(".ggpp-reply-model");
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe("4 Neon");

    // Once the response ID mounts and server metadata arrives, it updates seamlessly
    respEl.setAttribute("data-model-response-turn-id", "r_ef56ab7822222222");
    emit("net:models", {
      replies: [{ responseId: "r_ef56ab7822222222", modelName: "4 Carbon" }],
      catalog: [],
    });
    expect(respEl.querySelector(".ggpp-reply-model")?.textContent).toBe("4 Carbon");
    expect(respEl.querySelector(".ggpp-reply-model")?.getAttribute("data-ggpp-tooltip")).toBe("Used 4 Carbon model");
    expect(respEl.querySelector(".ggpp-reply-model")?.getAttribute("data-ggpp-tooltip-pos")).toBe("above");
    expect(respEl.querySelector(".ggpp-reply-model")?.getAttribute("title")).toBeNull();
  });

  test("does not mislabel earlier historical turns or idle chats with the current composer picker model", () => {
    const oldUser = new FakeElement("section", { "data-test-id": "user-query" }, "Old question");
    const oldResp = makeIslandResponse({ turnId: "r_1111222233333333", withActionBar: true });
    const newUser = new FakeElement("section", { "data-test-id": "user-query" }, "New subagent task");
    const activeResp = makeIslandResponse({
      turnId: "r_4444555566666666",
      subagentText: "2 subagents running",
      withActionBar: true,
    });

    // Active turn is generating -> ONLY activeResp gets inferred picker model, NOT oldResp
    bootPlugin({
      pickerLabel: "4 Neon",
      isGenerating: () => true,
      messages: () => [
        { role: "user", el: oldUser },
        { role: "model", el: oldResp },
        { role: "user", el: newUser },
        { role: "model", el: activeResp },
      ],
      responses: () => [oldResp, activeResp],
    });

    expect(oldResp.querySelector(".ggpp-reply-model")).toBeNull();
    expect(activeResp.querySelector(".ggpp-reply-model")?.textContent).toBe("4 Neon");

    // Idle conversation -> unknown historical reply is NOT labeled from picker
    clearModelStoreForTest();
    const idleResp = makeIslandResponse({ turnId: "r_idle5555555555", withActionBar: true });
    bootPlugin({
      pickerLabel: "4 Neon",
      isGenerating: () => false,
      messages: () => [
        { role: "user", el: oldUser },
        { role: "model", el: idleResp },
      ],
      responses: () => [idleResp],
    });
    expect(idleResp.querySelector(".ggpp-reply-model")).toBeNull();
  });

  test("More (...) menu resolves model on finished Island UI reply via DOM or picker fallback without polluting inline badge", () => {
    const userEl = new FakeElement("section", { "data-test-id": "user-query" }, "Explain this");
    const finishedResp = makeIslandResponse({ turnId: "r_finished12345678", withActionBar: true });

    const { registeredMenus } = bootPlugin({
      pickerLabel: "4 Neon",
      isGenerating: () => false,
      messages: () => [
        { role: "user", el: userEl },
        { role: "model", el: finishedResp },
      ],
      responses: () => [finishedResp],
    });

    // Passive inline badge stays unlabelled on idle chat without server capture.
    expect(finishedResp.querySelector(".ggpp-reply-model")).toBeNull();

    // Opening the More (...) menu still resolves "Used 4 Neon model" via picker fallback.
    const menuItem = registeredMenus[0];
    expect(menuItem.when({ message: finishedResp })).toBe(true);
    expect(menuItem.label({ message: finishedResp })).toBe("Used 4 Neon model");
    // And does not pollute the shared cache or inline badge.
    expect(getReplyModel("r_finished12345678")).toBeUndefined();
    expect(finishedResp.querySelector(".ggpp-reply-model")).toBeNull();

    // DOM data-model-name attribute takes precedence over picker fallback.
    const attrResp = makeIslandResponse({ turnId: "r_domattr12345678", withActionBar: true });
    attrResp.setAttribute("data-model-name", "4 Carbon");
    expect(extractDomModelInfo(attrResp as unknown as Element)?.modelName).toBe("4 Carbon");
    expect(menuItem.label({ message: attrResp })).toBe("Used 4 Carbon model");
  });

  test("placeModelBadge always keeps the model pill after any inline .ggpp-star-btn (and before .spacer) regardless of mount order", () => {
    const host = new FakeElement("div", { class: "buttons-container-v2" });
    const moreBtn = new FakeElement("button", { "aria-label": "More" });
    const badge = new FakeElement("span", { class: "ggpp-reply-model" }, "Carbon");
    const starBtn = new FakeElement("button", { class: "ggpp-star-btn" });
    Object.defineProperty(FakeElement.prototype, "nextElementSibling", {
      configurable: true,
      get(this: FakeElement) {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx >= 0 ? (this.parentElement.children[idx + 1] ?? null) : null;
      },
    });
    FakeElement.prototype.before = function (this: FakeElement, node: FakeElement) {
      if (!this.parentElement) return;
      if (node.parentElement) {
        node.parentElement.children = node.parentElement.children.filter((c) => c !== node);
      }
      node.parentElement = this.parentElement;
      const idx = this.parentElement.children.indexOf(this);
      this.parentElement.children.splice(idx, 0, node);
    };

    // Case 1: Model badge mounted FIRST, then Star appended AFTER it -> re-syncing placeModelBadge moves badge AFTER Star!
    host.append(moreBtn, badge, starBtn);
    expect(host.children.map((c) => c.getAttribute("class") || c.tagName)).toEqual([
      "BUTTON",
      "ggpp-reply-model",
      "ggpp-star-btn",
    ]);
    placeModelBadge(host as unknown as HTMLElement, badge as unknown as HTMLElement);
    expect(host.children.map((c) => c.getAttribute("class") || c.tagName)).toEqual([
      "BUTTON",
      "ggpp-star-btn",
      "ggpp-reply-model",
    ]);

    // Case 2: Host has a trailing .spacer -> badge stays after Star and before .spacer
    const spacer = new FakeElement("div", { class: "spacer" });
    host.append(spacer);
    placeModelBadge(host as unknown as HTMLElement, badge as unknown as HTMLElement);
    expect(host.children.map((c) => c.getAttribute("class") || c.tagName)).toEqual([
      "BUTTON",
      "ggpp-star-btn",
      "ggpp-reply-model",
      "spacer",
    ]);
  });

  test("parses Neon Island GraphQL executeQuery & chunked executeGraphqlStream payloads and aliases rc_/oxygen_turn/grf1 IDs", () => {
    const grf1Id = `grf1.${Buffer.from("\x08\x01\x12\x12r_f7235ebfd94a22c4", "binary").toString("base64")}`;
    const gqlQueryResp = JSON.stringify({
      data: {
        viewer: {
          bardModeConfigs: [
            { id: "56fdd199312815e2", fullModeName: "4 Hydrogen", titleForPicker: "Hydrogen" },
            { id: "cf41b0e0dd7d53e5", fullModeName: "4 Carbon", titleForPicker: "Carbon" },
          ],
        },
        conversation: {
          turns: {
            edges: [
              {
                node: {
                  __typename: "assistant_lamda_ClientConversationTurn",
                  id: grf1Id,
                  oxygenTurn: { id: "oxygen_turn:557e078cb4736ca1:f7235ebfd94a22c4" },
                  currentTurnIdentifiers: { conversationId: "557e078cb4736ca1", requestId: "r_f7235ebfd94a22c4" },
                  response: {
                    __typename: "assistant_lamda_ClientSavedGenerateResponse",
                    selectedResponseId: "rc_d30dae196b21d366",
                    modelAttributionName: "4 Hydrogen",
                    responseBardModeId: "56fdd199312815e2",
                  },
                },
              },
            ],
          },
        },
      },
    });

    const parsed = parseModelsFromResponse(
      "https://gemini.google.com/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery",
      gqlQueryResp,
    );
    expect(parsed.catalog).toEqual([
      ["56fdd199312815e2", "4 Hydrogen"],
      ["cf41b0e0dd7d53e5", "4 Carbon"],
    ]);
    recordModelCapture(parsed);

    expect(getReplyModel("r_f7235ebfd94a22c4")?.modelName).toBe("4 Hydrogen");
    expect(getReplyModel("rc_d30dae196b21d366")?.modelName).toBe("4 Hydrogen");
    expect(normalizeResponseId("oxygen_turn:557e078cb4736ca1:f7235ebfd94a22c4")).toBe("r_f7235ebfd94a22c4");
    expect(normalizeResponseId("rc_d30dae196b21d366")).toBe("rc_d30dae196b21d366");

    // Multi-object NDJSON / chunked executeGraphqlStream payload
    const streamBody =
      `${JSON.stringify({ data: { streamTurn: { requestId: "r_1234567890abcdef", response: { selectedResponseId: "rc_abcdef1234567890", responseBardModeId: "cf41b0e0dd7d53e5" } } } })}\n` +
      `${JSON.stringify({ data: { streamTurn: { requestId: "r_1234567890abcdef", response: { selectedResponseId: "rc_abcdef1234567890", modelAttributionName: "3.5 Flash-Lite" } } } })}\n`;
    const streamParsed = parseModelsFromResponse("https://gemini.google.com/v1/executeGraphqlStream", streamBody);
    recordModelCapture(streamParsed);
    expect(getReplyModel("r_1234567890abcdef")?.modelName).toBe("3.5 Flash-Lite");
    expect(getReplyModel("rc_abcdef1234567890")?.modelName).toBe("3.5 Flash-Lite");
  });

  test("extractIslandRelayModelInfo hydrates historical SSR/Relay turns and upgrades inferred picker badges without batchexecute", () => {
    const turnStoreId = `grf1.${Buffer.from("\x08\x01\x12\x12r_8899aabbccddeeff", "binary").toString("base64")}`;
    const relayRecords: Record<string, any> = {
      "mode:carbon": {
        __typename: "assistant_lamda_ClientBardModeConfig",
        id: "cf41b0e0dd7d53e5",
        fullModeName: "4 Carbon",
        titleForPicker: "Carbon",
      },
      [turnStoreId]: {
        __typename: "assistant_lamda_ClientConversationTurn",
        id: turnStoreId,
        oxygenTurn: { __ref: "oxygen_turn:032c92c1d85e5dbc:8899aabbccddeeff" },
        currentTurnIdentifiers: { __ref: "ct:1" },
        response: { __ref: "resp:1" },
      },
      "ct:1": {
        conversationId: "032c92c1d85e5dbc",
        requestId: "r_8899aabbccddeeff",
      },
      "resp:1": {
        __typename: "assistant_lamda_ClientSavedGenerateResponse",
        selectedResponseId: "rc_1122334455667788",
        modelAttributionName: "3.5 Flash-Lite",
        responseBardModeId: "cf41b0e0dd7d53e5",
      },
    };
    const relayEnv = {
      getStore: () => ({
        getSource: () => ({
          getRecordIDs: () => Object.keys(relayRecords),
          get: (id: string) => relayRecords[id],
        }),
      }),
    };

    const userEl = new FakeElement("section", { "data-test-id": "user-query" }, "Hello");
    const histResp = makeIslandResponse({ turnId: "r_8899aabbccddeeff", withActionBar: true });
    const bar = histResp.querySelector("[data-testid='chat-response-action-bar']")!;

    // Pre-seed an inferred picker fallback ("4 Neon") to verify Relay truth upgrades it to "3.5 Flash-Lite"
    recordModelCapture({
      catalog: [],
      replies: [{ responseId: "r_8899aabbccddeeff", modelName: "4 Neon", inferred: true }],
    });

    (bar as any).__reactFiber$test = {
      memoizedProps: {},
      return: {
        memoizedProps: { turnRef: { __id: turnStoreId } },
        return: {
          memoizedProps: { turnIdOverride: "r_8899aabbccddeeff" },
          return: {
            memoizedProps: { value: { environment: relayEnv } },
            return: null,
          },
        },
      },
    };

    const directInfo = extractIslandRelayModelInfo(histResp as unknown as Element);
    expect(directInfo?.modelName).toBe("3.5 Flash-Lite");
    expect(directInfo?.inferred).toBe(false);

    bootPlugin({
      pickerLabel: "4 Neon",
      isGenerating: () => false,
      messages: () => [
        { role: "user", el: userEl },
        { role: "model", el: histResp },
      ],
      responses: () => [histResp],
    });

    expect(histResp.querySelector(".ggpp-reply-model")?.textContent).toBe("3.5 Flash-Lite");
    expect(getReplyModel("r_8899aabbccddeeff")?.modelName).toBe("3.5 Flash-Lite");
    expect(getReplyModel("rc_1122334455667788")?.modelName).toBe("3.5 Flash-Lite");

    // Deep production Neon Island fiber hierarchy (d=46 queryRef.environment / d=260 RelayEnvironmentProvider)
    clearModelStoreForTest();
    const deepTurnId = `grf1.${Buffer.from("\x08\x01\x12\x12r_deep112233445566", "binary").toString("base64")}`;
    const deepRecords: Record<string, any> = {
      [deepTurnId]: {
        __typename: "assistant_lamda_ClientConversationTurn",
        id: deepTurnId,
        response: { __ref: `client:${deepTurnId}:response` },
      },
      [`client:${deepTurnId}:response`]: {
        __typename: "assistant_lamda_ClientSavedGenerateResponse",
        selectedResponseId: "rc_878cc1b6e76f0c23",
        modelAttributionName: "4 Hydrogen",
        responseBardModeId: "cf41b0e0dd7d53e5",
      },
    };
    const deepEnv = {
      getStore: () => ({
        getSource: () => ({
          getRecordIDs: () => Object.keys(deepRecords),
          get: (id: string) => deepRecords[id],
        }),
      }),
    };
    const deepResp = makeIslandResponse({ turnId: "r_deep112233445566", withActionBar: true });
    const deepBar = deepResp.querySelector("[data-testid='chat-response-action-bar']")!;
    let rootNode: any = { memoizedProps: { queryRef: { environment: deepEnv } }, return: null };
    for (let i = 0; i < 65; i++) {
      rootNode = { memoizedProps: {}, return: rootNode };
    }
    (deepBar as any).__reactFiber$deep = {
      memoizedProps: {},
      return: {
        memoizedProps: {
          turnRef: { __id: deepTurnId, response: { __id: `client:${deepTurnId}:response` } },
        },
        return: rootNode,
      },
    };
    expect(extractIslandRelayModelInfo(deepResp as unknown as Element)?.modelName).toBe("4 Hydrogen");
  });

  test("extracts, formats, caches, and toggles thinkingLevel from GraphQL and Neon Island Relay records", () => {
    expect(normalizeThinkingLevel("THINKING_LEVEL_STANDARD")).toBe("THINKING_LEVEL_STANDARD");
    expect(normalizeThinkingLevel(2)).toBe("THINKING_LEVEL_EXTENDED");
    expect(normalizeThinkingLevel("4")).toBe("THINKING_LEVEL_MEDIUM");
    expect(normalizeThinkingLevel("THINKING_LEVEL_UNSPECIFIED")).toBeUndefined();

    expect(formatThinkingLevel("THINKING_LEVEL_STANDARD")).toBe("Standard");
    expect(formatThinkingLevel("THINKING_LEVEL_MEDIUM")).toBe("Medium");
    expect(formatThinkingLevel("THINKING_LEVEL_EXTENDED")).toBe("High");
    expect(formatThinkingLevel("THINKING_LEVEL_DEEP_THINK")).toBe("Deep Think");
    expect(formatThinkingLevel("THINKING_LEVEL_STANDARD", "低")).toBe("低");
    expect(formatThinkingLevel("THINKING_LEVEL_UNSPECIFIED")).toBeNull();

    // GraphQL executeQuery turn carrying thinkingLevel
    const gqlBody = JSON.stringify({
      data: {
        turn: {
          currentTurnIdentifiers: { requestId: "r_aaaa1111bbbb2222" },
          response: {
            selectedResponseId: "rc_aaaa1111bbbb2222",
            modelAttributionName: "4 Neon",
            responseBardModeId: "797f3d0293f288ad",
            thinkingLevel: "THINKING_LEVEL_EXTENDED",
          },
        },
      },
    });
    const parsed = parseModelsFromResponse(
      "https://gemini.google.com/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery",
      gqlBody,
    );
    expect(parsed.replies[0]?.thinkingLevel).toBe("THINKING_LEVEL_EXTENDED");
    recordModelCapture(parsed);

    const info = getReplyModel("r_aaaa1111bbbb2222");
    expect(resolveModelLabel(info, getModelCatalog(), "name", true)).toBe("4 Neon · High");
    expect(resolveModelLabel(info, getModelCatalog(), "used", true)).toBe("Used 4 Neon (High) model");
    expect(resolveModelLabel(info, getModelCatalog(), "slug", true)).toBe("4 Neon · High");
    expect(resolveModelLabel(info, getModelCatalog(), "name", false)).toBe("4 Neon");
    expect(resolveModelLabel(info, getModelCatalog(), "used", false)).toBe("Used 4 Neon model");

    // Relay RecordSource with ClientGeminiModePolicy localized thinkingLevel title
    clearModelStoreForTest();
    const turnId = `grf1.${Buffer.from("\x08\x01\x12\x12r_5555666677778888", "binary").toString("base64")}`;
    const records: Record<string, any> = {
      "client:root:viewer:status:geminiModePolicy:configs:3": {
        __typename: "assistant_lamda_ClientGeminiModePolicy_Configs",
        modeConfig: { __ref: "client:root:viewer:status:geminiModePolicy:configs:3:modeConfig" },
        thinkingLevelConfigs: { __refs: ["client:root:viewer:status:geminiModePolicy:configs:3:thinkingLevelConfigs:0"] },
      },
      "client:root:viewer:status:geminiModePolicy:configs:3:modeConfig": {
        __typename: "assistant_lamda_ClientGeminiModeConfig",
        modeCategory: "MODE_CATEGORY_PRO",
      },
      "client:root:viewer:status:geminiModePolicy:configs:3:thinkingLevelConfigs:0": {
        __typename: "assistant_lamda_ClientThinkingLevelConfig",
        thinkingLevel: "THINKING_LEVEL_STANDARD",
        title: "低",
      },
      [turnId]: {
        __typename: "assistant_lamda_ClientConversationTurn",
        id: turnId,
        response: { __ref: `client:${turnId}:response` },
      },
      [`client:${turnId}:response`]: {
        __typename: "assistant_lamda_ClientSavedGenerateResponse",
        selectedResponseId: "rc_5555666677778888",
        modelAttributionName: "4 Neon",
        responseBardModeId: "797f3d0293f288ad",
        resolvedModeCategory: "MODE_CATEGORY_PRO",
        thinkingLevel: "THINKING_LEVEL_STANDARD",
      },
    };
    const relayEnv = {
      getStore: () => ({
        getSource: () => ({
          getRecordIDs: () => Object.keys(records),
          get: (id: string) => records[id],
        }),
      }),
    };
    const resp = makeIslandResponse({ turnId: "r_5555666677778888", withActionBar: true });
    const bar = resp.querySelector("[data-testid='chat-response-action-bar']")!;
    (bar as any).__reactFiber$tl = {
      memoizedProps: {},
      return: {
        memoizedProps: { turnRef: { __id: turnId } },
        return: {
          memoizedProps: { value: { environment: relayEnv } },
          return: null,
        },
      },
    };
    const extracted = extractIslandRelayModelInfo(resp as unknown as Element);
    expect(extracted?.thinkingLevel).toBe("THINKING_LEVEL_STANDARD");
    expect(extracted?.thinkingLevelLabel).toBe("低");
    expect(resolveModelLabel(extracted, getModelCatalog(), "name", true)).toBe("4 Neon · 低");

    // Cross-compartment Xray-waived array-like __refs (Array.isArray === false) still resolves localized thinking title
    clearModelStoreForTest();
    const xrayRefs = Object.assign(Object.create(null), {
      0: "client:root:viewer:status:geminiModePolicy:configs:3:thinkingLevelConfigs:0",
      length: 1,
    });
    expect(Array.isArray(xrayRefs)).toBe(false);
    records["client:root:viewer:status:geminiModePolicy:configs:3"].thinkingLevelConfigs = { __refs: xrayRefs };
    let recordScanCalls = 0;
    const countedEnv = {
      getStore: () => ({
        getSource: () => ({
          getRecordIDs: () => {
            recordScanCalls += 1;
            return Object.keys(records);
          },
          get: (id: string) => records[id],
        }),
      }),
    };
    (bar as any).__reactFiber$tl.return.return.memoizedProps.value.environment = countedEnv;
    const xrayExtracted = extractIslandRelayModelInfo(resp as unknown as Element);
    expect(xrayExtracted?.thinkingLevelLabel).toBe("低");

    // Settled reply with unspecified/missing thinkingLevel (e.g. Helium / Auto / pre-v0.2.222 cache)
    // checks Relay at most ONCE on settle instead of re-scanning Relay on every syncAll() or menu query!
    clearModelStoreForTest();
    recordModelCapture({
      replies: [{ responseId: "r_9999000011112222", modelName: "Helium", inferred: false }],
      catalog: [],
    });
    const heliumTurnId = `grf1.${Buffer.from("\x08\x01\x12\x12r_9999000011112222", "binary").toString("base64")}`;
    const heliumRecords: Record<string, any> = {
      [heliumTurnId]: {
        __typename: "assistant_lamda_ClientConversationTurn",
        id: heliumTurnId,
        response: { __ref: `client:${heliumTurnId}:response` },
      },
      [`client:${heliumTurnId}:response`]: {
        __typename: "assistant_lamda_ClientSavedGenerateResponse",
        selectedResponseId: "rc_9999000011112222",
        modelAttributionName: "Helium",
        thinkingLevel: "THINKING_LEVEL_UNSPECIFIED",
      },
    };
    let heliumScans = 0;
    const heliumEnv = {
      getStore: () => ({
        getSource: () => ({
          getRecordIDs: () => {
            heliumScans += 1;
            return Object.keys(heliumRecords);
          },
          get: (id: string) => heliumRecords[id],
        }),
      }),
    };
    const heliumResp = makeIslandResponse({ turnId: "r_9999000011112222", withActionBar: true });
    const heliumBar = heliumResp.querySelector("[data-testid='chat-response-action-bar']")!;
    (heliumBar as any).__reactFiber$hel = {
      memoizedProps: {},
      return: {
        memoizedProps: { turnRef: { __id: heliumTurnId } },
        return: { memoizedProps: { value: { environment: heliumEnv } }, return: null },
      },
    };
    const { emit, registeredMenus } = bootPlugin({
      isGenerating: () => false,
      messages: () => [{ role: "model", el: heliumResp }],
      responses: () => [heliumResp],
    });
    const scansAfterMount = heliumScans;
    expect(scansAfterMount).toBeLessThanOrEqual(1);
    expect(heliumResp.querySelector(".ggpp-reply-model")?.textContent).toBe("Helium");

    // Triggering multiple net:models syncAll() passes and More (...) menu checks performs ZERO extra Relay scans!
    for (let i = 0; i < 5; i++) {
      emit("net:models", { replies: [], catalog: [] });
      expect(registeredMenus[0].when({ message: heliumResp })).toBe(true);
      expect(registeredMenus[0].label({ message: heliumResp })).toBe("Used Helium model");
    }
    expect(heliumScans).toBe(scansAfterMount);
  });

  test("mounts sibling .ggpp-fallback-action-bar on settled replies when Gemini suppresses native ChatResponseActionBar (_s === false) and hands over cleanly to native bar", () => {
    clearModelStoreForTest();
    recordModelCapture({
      replies: [
        {
          responseId: "r_aaaa2222cccc3333",
          modelName: "4 Neon",
          thinkingLevel: "THINKING_LEVEL_EXTENDED",
          inferred: false,
        },
        {
          responseId: "r_dddd4444eeee5555",
          modelName: "4 Neon",
          thinkingLevel: "THINKING_LEVEL_STANDARD",
          inferred: false,
        },
      ],
      catalog: [],
    });

    const turnWrap1 = new FakeElement("div", { id: "turn_hex_1" });
    const resp1 = makeIslandResponse({ turnId: "r_aaaa2222cccc3333", withActionBar: false });
    resp1.setAttribute("data-turn-status", "settled");
    turnWrap1.append(resp1);

    const turnWrap2 = new FakeElement("div", { id: "turn_hex_2" });
    const resp2 = makeIslandResponse({ turnId: "r_dddd4444eeee5555", withActionBar: false });
    resp2.setAttribute("data-turn-status", "streaming");
    turnWrap2.append(resp2);

    let generating = true;
    const { emit } = bootPlugin({
      isGenerating: () => generating,
      messages: () => [
        { role: "model", el: resp1 },
        { role: "model", el: resp2 },
      ],
      responses: () => [resp1, resp2],
    });

    // Earlier settled turn (resp1) immediately mounts sibling fallback bar even while resp2 is still streaming!
    const fb1 = resp1.nextElementSibling;
    expect(fb1).not.toBeNull();
    expect(fb1?.classList.contains(FALLBACK_ACTION_BAR_CLASS)).toBe(true);
    expect(fb1?.getAttribute("data-ggpp-own")).toBe("1");
    expect(fb1?.matches(":is(message-actions, [data-testid='chat-response-action-bar'])")).toBe(false);
    expect(fb1?.querySelector(".ggpp-fallback-dislike-btn")).not.toBeNull();
    expect((fb1?.querySelector(".ggpp-fallback-like-btn") as any)?.hidden).toBe(true);
    expect(fb1?.querySelector(".ggpp-fallback-copy-btn")).not.toBeNull();
    expect(fb1?.querySelector(".ggpp-reply-model")?.textContent).toBe("4 Neon · High");
    // No foreign nodes injected inside <section data-test-id="model-response">
    expect(resp1.querySelector(`.${FALLBACK_ACTION_BAR_CLASS}`)).toBeNull();

    // Streaming latest turn (resp2) does NOT mount fallback bar while streaming/generating
    expect(resp2.nextElementSibling).toBeNull();

    // Once resp2 settles and generation finishes, resp2 gets its fallback bar too
    resp2.setAttribute("data-turn-status", "settled");
    generating = false;
    emit("gemini:generating", false);

    const fb2 = resp2.nextElementSibling;
    expect(fb2).not.toBeNull();
    expect(fb2?.classList.contains(FALLBACK_ACTION_BAR_CLASS)).toBe(true);
    expect(fb2?.querySelector(".ggpp-fallback-copy-btn")).not.toBeNull();
    expect(fb2?.querySelector(".ggpp-reply-model")?.textContent).toBe("4 Neon · Standard");

    // Simulate MessageStars mounting .ggpp-star-btn on fb2, then Gemini mounting native [data-testid="chat-response-action-bar"]
    const starBtn = new FakeElement("button", { class: "ggpp-star-btn" });
    fb2!.querySelector(".ggpp-reply-model")!.before(starBtn);

    const nativeBar = new FakeElement("div", { "data-testid": "chat-response-action-bar" });
    const nativeInner = new FakeElement("div");
    nativeInner.append(new FakeElement("button", { "aria-label": "Copy" }));
    nativeBar.append(nativeInner);
    resp2.append(nativeBar);
    emit("net:models", { replies: [], catalog: [] });

    // Fallback bar is automatically torn down, and Star + Model badge transfer cleanly onto nativeInner (even with only 1 native button!)
    expect(resp2.nextElementSibling).toBeNull();
    expect(fb2?.parentElement).toBeNull();
    expect(starBtn.parentElement).toBe(nativeInner);
    expect(nativeInner.querySelector(".ggpp-reply-model")?.textContent).toBe("4 Neon · Standard");

    // Repeated syncs with 1 native button + .ggpp-star-btn never flip-flop between nativeBar and nativeInner
    emit("net:models", { replies: [], catalog: [] });
    expect(nativeInner.querySelector(".ggpp-reply-model")?.parentElement).toBe(nativeInner);
  });

  test("extractCleanReplyCopyText extracts reply body without subagent status or thinking noise", () => {
    const resp = makeIslandResponse({
      turnId: "r_copy111122223333",
      subagentText: "2 subagents running",
      withActionBar: false,
    });
    expect(extractCleanReplyCopyText(resp as unknown as Element)).toBe("Starting subagent...");
  });

  test("toMarkdown skips Neon Island [data-suppress-highlight-to-ask] code header chrome while preserving language fence and deduplicating [data-math] KaTeX", async () => {
    const { toMarkdown } = await import("../../../../src/lib/markdown");
    type MdNode = {
      nodeType: number;
      tagName?: string;
      textContent: string;
      attrs?: Record<string, string>;
      parentElement?: MdNode | null;
      childNodes: MdNode[];
      children: MdNode[];
      classList?: { contains: (c: string) => boolean };
      hasAttribute?: (k: string) => boolean;
      getAttribute?: (k: string) => string | null;
      closest?: (sel: string) => MdNode | null;
      querySelector?: (sel: string) => MdNode | null;
    };
    const txt = (s: string): MdNode => ({ nodeType: 3, textContent: s, childNodes: [], children: [] });
    const matchesMd = (n: MdNode, sel: string): boolean =>
      n.nodeType === 1 &&
      sel
        .split(",")
        .map((s) => s.trim())
        .some((part) => {
          if (part === "[data-suppress-highlight-to-ask] span") {
            return n.tagName === "SPAN" && Boolean(n.parentElement?.hasAttribute?.("data-suppress-highlight-to-ask"));
          }
          if (part.startsWith(".")) {
            return (n.attrs?.class ?? "").split(/\s+/).includes(part.slice(1));
          }
          const eq = part.match(/^\[([a-z0-9-]+)=['"]([^'"]+)['"]\]$/i);
          if (eq) return n.attrs?.[eq[1]] === eq[2];
          const has = part.match(/^\[([a-z0-9-]+)\]$/i);
          if (has) return n.attrs !== undefined && has[1] in n.attrs;
          return n.tagName?.toLowerCase() === part.toLowerCase();
        });
    const el = (tag: string, attrs: Record<string, string> = {}, kids: MdNode[] = []): MdNode => {
      const node: MdNode = {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        attrs,
        childNodes: kids,
        children: kids.filter((k) => k.nodeType === 1),
        get textContent() {
          return this.childNodes.map((c) => c.textContent).join("");
        },
        classList: { contains: (c) => (attrs.class ?? "").split(/\s+/).includes(c) },
        hasAttribute: (k) => k in attrs,
        getAttribute: (k) => (k in attrs ? attrs[k] : null),
        closest(sel) {
          let cur: MdNode | null | undefined = this;
          while (cur) {
            if (matchesMd(cur, sel)) return cur;
            cur = cur.parentElement;
          }
          return null;
        },
        querySelector(sel) {
          for (const c of this.children) {
            if (matchesMd(c, sel)) return c;
            const hit = c.querySelector?.(sel);
            if (hit) return hit;
          }
          return null;
        },
      };
      for (const k of kids) k.parentElement = node;
      return node;
    };

    const codeBlock = el("div", { "data-testid": "code-block" }, [
      el("div", { "data-suppress-highlight-to-ask": "" }, [el("span", {}, [txt("JavaScript")])]),
      el("pre", {}, [el("code", {}, [txt("const answer = 42;")])]),
    ]);
    const mathBlock = el("div", { class: "math-block", "data-math": "E = mc^2" }, [
      el("span", { class: "katex-display" }, [txt("E = mc^2 E = mc2")]),
    ]);
    const p = el("p", {}, [
      el("span", { class: "math-inline", "data-math": "x^2 + y^2" }, [txt("x^2 + y^2 x2+y2")]),
    ]);
    const root = el("div", {}, [codeBlock, mathBlock, p]);

    const md = toMarkdown(root as unknown as Element);
    expect(md).toContain("```javascript\nconst answer = 42;\n```");
    expect(md).not.toContain("JavaScript\n");
    expect(md).toContain("$$E = mc^2$$");
    expect(md).not.toContain("E = mc2");
    expect(md).toContain("$x^2 + y^2$");
    expect(md).not.toContain("x2+y2");
  });

  test("eliminates 'Carbon High · High' redundant thinking labels across extractPickerModelName, recordModelCapture, resolveModelLabel, extractDomModelInfo, and persisted cache hydration", () => {
    // 1. extractPickerModelName strips secondary <bdi> and aria-label thinking suffix
    const bdiBtn: any = {
      textContent: "Carbon High keyboard_arrow_down",
      getAttribute: (k: string) => (k === "aria-label" ? "Selected model: Carbon High" : null),
      cloneNode: () => ({
        textContent: "Carbon High",
        querySelectorAll: (sel: string) =>
          sel === "bdi" ? [{ textContent: "Carbon" }, { textContent: "High" }] : [],
      }),
    };
    expect(extractPickerModelName(bdiBtn)).toBe("Carbon");

    const ariaZhBtn: any = {
      textContent: "Carbon 高",
      getAttribute: (k: string) => (k === "aria-label" ? "所選模型：Carbon 高" : null),
      cloneNode: () => ({ textContent: "Carbon 高", querySelectorAll: () => [] }),
    };
    expect(extractPickerModelName(ariaZhBtn)).toBe("Carbon");

    // 2. recordModelCapture drops inferred 'Carbon High' when server confirms modelId + thinkingLevel without modelName
    recordModelCapture({
      catalog: [["95a4c0abcba24364", "Carbon"]],
      replies: [{ responseId: "r_c0ffee1122334455", modelName: "Carbon High", inferred: true }],
    });
    recordModelCapture({
      catalog: [],
      replies: [
        {
          responseId: "r_c0ffee1122334455",
          modelId: "95a4c0abcba24364",
          thinkingLevel: "THINKING_LEVEL_EXTENDED",
          thinkingLevelLabel: "High",
          inferred: false,
        },
      ],
    });
    const upgraded = getReplyModel("r_c0ffee1122334455");
    expect(upgraded?.inferred).toBe(false);
    expect(upgraded?.modelName).toBeUndefined();
    expect(resolveModelLabel(upgraded, getModelCatalog(), "name", true)).toBe("Carbon · High");
    expect(resolveModelLabel(upgraded, getModelCatalog(), "used", true)).toBe("Used Carbon (High) model");

    // 3. resolveModelLabel deduplicates server modelAttributionName / cross-locale pairs & respects showThinkingLevel=false
    const cat = getModelCatalog();
    expect(
      resolveModelLabel(
        {
          responseId: "r_1111222233334444",
          modelName: "Carbon High",
          thinkingLevel: "THINKING_LEVEL_EXTENDED",
          thinkingLevelLabel: "High",
        },
        cat,
        "name",
        true,
      ),
    ).toBe("Carbon · High");
    expect(
      resolveModelLabel(
        {
          responseId: "r_1111222233334444",
          modelName: "Carbon High",
          thinkingLevel: "THINKING_LEVEL_EXTENDED",
          thinkingLevelLabel: "High",
        },
        cat,
        "used",
        true,
      ),
    ).toBe("Used Carbon (High) model");
    expect(
      resolveModelLabel(
        {
          responseId: "r_1111222233334444",
          modelName: "Carbon High",
          thinkingLevel: "THINKING_LEVEL_EXTENDED",
          thinkingLevelLabel: "高",
        },
        cat,
        "name",
        true,
      ),
    ).toBe("Carbon · 高");
    expect(
      resolveModelLabel(
        {
          responseId: "r_1111222233334444",
          modelName: "Carbon 低",
          thinkingLevel: "THINKING_LEVEL_STANDARD",
        },
        cat,
        "name",
        true,
      ),
    ).toBe("Carbon · Standard");
    expect(
      resolveModelLabel(
        {
          responseId: "r_1111222233334444",
          modelName: "Carbon · High",
          thinkingLevel: "THINKING_LEVEL_EXTENDED",
          thinkingLevelLabel: "High",
        },
        cat,
        "name",
        false,
      ),
    ).toBe("Carbon");

    // 4. extractDomModelInfo unwraps existing badge tooltip / text without double-appending '· High'
    const fakeBadge: any = {
      textContent: "Carbon · High",
      title: "",
      getAttribute: (k: string) => (k === "data-ggpp-tooltip" ? "Used Carbon (High) model" : null),
    };
    const fakeMsg: any = {
      id: "r_deadbeef12345678",
      getAttribute: () => null,
      closest: () => null,
      querySelector: (sel: string) => (sel.includes("ggpp-reply-model") ? fakeBadge : null),
    };
    const domExtracted = extractDomModelInfo(fakeMsg as unknown as Element);
    expect(domExtracted?.modelName).toBe("Carbon");
    expect(domExtracted?.thinkingLevelLabel).toBe("High");
    expect(resolveModelLabel(domExtracted, cat, "name", true)).toBe("Carbon · High");

    // 5. stripModelThinkingSuffix keeps standalone model names intact
    expect(stripModelThinkingSuffix("4 Neon").baseName).toBe("4 Neon");
    expect(stripModelThinkingSuffix("Thinking").baseName).toBe("Thinking");
  });

  test("suppresses proto-default THINKING_LEVEL_STANDARD on non-thinking Flash-Lite and falls back to localized Relay thinking titles when modeCategory is absent", () => {
    clearModelStoreForTest();
    const cat = new Map<string, string>();

    // 1. resolveModelLabel & recordModelCapture suppress Standard on 3.5 Flash-Lite
    expect(
      resolveModelLabel(
        {
          responseId: "r_flashlite11112222",
          modelName: "3.5 Flash-Lite",
          thinkingLevel: "THINKING_LEVEL_STANDARD",
          thinkingLevelLabel: "Standard",
        },
        cat,
        "name",
        true,
      ),
    ).toBe("3.5 Flash-Lite");
    expect(
      resolveModelLabel(
        {
          responseId: "r_flashlite11112222",
          modelName: "3.5 Flash-Lite",
          thinkingLevel: "THINKING_LEVEL_STANDARD",
        },
        cat,
        "used",
        true,
      ),
    ).toBe("Used 3.5 Flash-Lite model");

    // 2. GraphQL turn with MODE_CATEGORY_FLASH_LITE + THINKING_LEVEL_STANDARD omits bogus thinkingLevel
    const gqlLite = parseModelsFromResponse(
      "https://gemini.google.com/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery",
      JSON.stringify({
        data: {
          turn: {
            currentTurnIdentifiers: { requestId: "r_aabbccdd11223344" },
            response: {
              selectedResponseId: "rc_aabbccdd11223344",
              modelAttributionName: "3.5 Flash-Lite",
              resolvedModeCategory: "MODE_CATEGORY_FLASH_LITE",
              thinkingLevel: "THINKING_LEVEL_STANDARD",
            },
          },
        },
      }),
    );
    expect(gqlLite.replies[0]?.modelName).toBe("3.5 Flash-Lite");
    expect(gqlLite.replies[0]?.thinkingLevel).toBeUndefined();

    // 3. Relay extraction suppresses Standard on MODE_CATEGORY_FLASH_LITE and localizes historical turns lacking resolvedModeCategory
    const liteTurnId = `grf1.${Buffer.from("\x08\x01\x12\x12r_eeff001122334455", "binary").toString("base64")}`;
    const histTurnId = `grf1.${Buffer.from("\x08\x01\x12\x12r_9988776655443322", "binary").toString("base64")}`;
    const relayRecords: Record<string, any> = {
      "cfg:fast": {
        __typename: "assistant_lamda_ClientGeminiModePolicy_Configs",
        modeConfig: { __ref: "mc:fast" },
        thinkingLevelConfigs: { __refs: ["tl:std", "tl:med", "tl:ext"] },
      },
      "mc:fast": { __typename: "assistant_lamda_ClientBardModeConfig", modeCategory: "MODE_CATEGORY_FAST" },
      "tl:std": { thinkingLevel: "THINKING_LEVEL_STANDARD", title: "低" },
      "tl:med": { thinkingLevel: "THINKING_LEVEL_MEDIUM", title: "中" },
      "tl:ext": { thinkingLevel: "THINKING_LEVEL_EXTENDED", title: "高" },
      "cfg:ultra": {
        __typename: "assistant_lamda_ClientGeminiModePolicy_Configs",
        modeConfig: { __ref: "mc:ultra" },
        thinkingLevelConfigs: { __refs: ["tl:ultra_std"] },
      },
      "mc:ultra": { __typename: "assistant_lamda_ClientBardModeConfig", modeCategory: "MODE_CATEGORY_ULTRA" },
      "tl:ultra_std": { thinkingLevel: "THINKING_LEVEL_STANDARD", title: "標準" },
      [liteTurnId]: {
        __typename: "assistant_lamda_ClientConversationTurn",
        id: liteTurnId,
        response: { __ref: `client:${liteTurnId}:response` },
      },
      [`client:${liteTurnId}:response`]: {
        __typename: "assistant_lamda_ClientSavedGenerateResponse",
        selectedResponseId: "rc_eeff001122334455",
        modelAttributionName: "3.5 Flash-Lite",
        resolvedModeCategory: "MODE_CATEGORY_FLASH_LITE",
        thinkingLevel: "THINKING_LEVEL_STANDARD",
      },
      [histTurnId]: {
        __typename: "assistant_lamda_ClientConversationTurn",
        id: histTurnId,
        response: { __ref: `client:${histTurnId}:response` },
      },
      [`client:${histTurnId}:response`]: {
        __typename: "assistant_lamda_ClientSavedGenerateResponse",
        selectedResponseId: "rc_9988776655443322",
        modelAttributionName: "4 Hydrogen",
        thinkingLevel: "THINKING_LEVEL_STANDARD",
      },
    };
    const env = {
      getStore: () => ({
        getSource: () => ({
          getRecordIDs: () => Object.keys(relayRecords),
          get: (id: string) => relayRecords[id],
        }),
      }),
    };

    const liteEl = makeIslandResponse({ turnId: "r_eeff001122334455", withActionBar: true });
    (liteEl.querySelector("[data-testid='chat-response-action-bar']") as any).__reactFiber$test = {
      memoizedProps: { turnRef: { __id: liteTurnId, response: { __id: `client:${liteTurnId}:response` } }, environment: env },
      return: null,
    };
    const liteInfo = extractIslandRelayModelInfo(liteEl as unknown as Element);
    expect(liteInfo?.modelName).toBe("3.5 Flash-Lite");
    expect(liteInfo?.thinkingLevel).toBeUndefined();
    expect(resolveModelLabel(liteInfo, cat, "name", true)).toBe("3.5 Flash-Lite");

    const histEl = makeIslandResponse({ turnId: "r_9988776655443322", withActionBar: true });
    (histEl.querySelector("[data-testid='chat-response-action-bar']") as any).__reactFiber$test = {
      memoizedProps: { turnRef: { __id: histTurnId, response: { __id: `client:${histTurnId}:response` } }, environment: env },
      return: null,
    };
    const histInfo = extractIslandRelayModelInfo(histEl as unknown as Element);
    expect(histInfo?.modelName).toBe("4 Hydrogen");
    expect(histInfo?.thinkingLevel).toBe("THINKING_LEVEL_STANDARD");
    expect(histInfo?.thinkingLevelLabel).toBe("低");
    expect(resolveModelLabel(histInfo, cat, "name", true)).toBe("4 Hydrogen · 低");
  });

  test("fallback action bar renders Thumbs Down (倒赞) before Copy, coordinates Thumbs Up visibility with ResponseMenuCleaner.likeAction, and toggles mutually-exclusive aria-pressed", () => {
    const turnWrap = new FakeElement("div", { id: "turn_fb_votes" });
    const resp = makeIslandResponse({ turnId: "r_7777888899990000", withActionBar: false });
    resp.setAttribute("data-turn-status", "settled");
    turnWrap.append(resp);

    let rmcEnabled = true;
    let likeAction = "menu";
    const { emit } = bootPlugin({
      isGenerating: () => false,
      kernel: {
        isEnabled: (id) => (id === "responseMenuCleaner" ? rmcEnabled : true),
        values: (id) => (id === "responseMenuCleaner" ? { likeAction } : {}),
      },
      messages: () => [{ role: "model", el: resp }],
      responses: () => [resp],
    });

    const fb = resp.nextElementSibling!;
    expect(fb).not.toBeNull();
    const likeBtn = fb.querySelector(".ggpp-fallback-like-btn") as any;
    const dislikeBtn = fb.querySelector(".ggpp-fallback-dislike-btn") as any;
    const copyBtn = fb.querySelector(".ggpp-fallback-copy-btn") as any;
    expect(likeBtn).not.toBeNull();
    expect(dislikeBtn).not.toBeNull();
    expect(copyBtn).not.toBeNull();

    // Order is strictly: [Like] [Dislike (倒赞)] [Copy]
    const kids = Array.from(fb.children);
    expect(kids.indexOf(likeBtn)).toBeLessThan(kids.indexOf(dislikeBtn));
    expect(kids.indexOf(dislikeBtn)).toBeLessThan(kids.indexOf(copyBtn));

    // Default ResponseMenuCleaner likeAction === "menu": Like hidden inline, Dislike (倒赞) visible inline!
    expect(likeBtn.hidden).toBe(true);
    expect(Boolean(dislikeBtn.hidden)).toBe(false);

    // Switching ResponseMenuCleaner likeAction -> "keep" reveals Like inline live!
    likeAction = "keep";
    emit("settings:responseMenuCleaner", { likeAction: "keep" });
    expect(likeBtn.hidden).toBe(false);

    // Mutually-exclusive feedback toggle state
    dislikeBtn.click();
    expect(dislikeBtn.getAttribute("aria-pressed")).toBe("true");
    expect(likeBtn.getAttribute("aria-pressed")).toBe("false");

    likeBtn.click();
    expect(likeBtn.getAttribute("aria-pressed")).toBe("true");
    expect(dislikeBtn.getAttribute("aria-pressed")).toBe("false");

    likeBtn.click();
    expect(likeBtn.getAttribute("aria-pressed")).toBe("false");
  });

  test("fallback action bar stretches full-width (justify-content: flex-start) and idempotently aligns first button glyph flush-left with centered subagent/reply column", () => {
    const origRaf = (globalThis as any).requestAnimationFrame;
    (globalThis as any).requestAnimationFrame = (fn: () => void) => {
      fn();
      return 1;
    };
    const makeStyleBag = () => {
      const bag = new Map<string, string>();
      return {
        setProperty: (k: string, v: string) => bag.set(k, v),
        getPropertyValue: (k: string) => bag.get(k) ?? "",
        removeProperty: (k: string) => bag.delete(k),
      };
    };
    try {
      const turnWrap = new FakeElement("div", { id: "turn_fb_align" });
      const resp = makeIslandResponse({ turnId: "r_9999000011112222", withActionBar: false });
      resp.setAttribute("data-turn-status", "settled");
      // Simulate full-width 1373px outer container with a centered 708px inner column starting at left=333px
      (resp as any).style = makeStyleBag();
      (resp as any).style.setProperty("--ggpp-ts-start", "333px");
      (resp as any).getBoundingClientRect = () => ({ left: 0, right: 1373, top: 100, bottom: 160, width: 1373, height: 60 });
      turnWrap.append(resp);

      const { cssTexts, emit } = bootPlugin({
        isGenerating: () => false,
        messages: () => [{ role: "model", el: resp }],
        responses: () => [resp],
      });

      const combinedCss = cssTexts.join("\n");
      expect(combinedCss).toContain("justify-content: flex-start;");
      expect(combinedCss).toContain("align-self: stretch;");
      expect(combinedCss).toContain("width: 100%;");
      expect(combinedCss).toContain("padding-inline-start: var(--ggpp-fb-start, 0px);");

      const fb = resp.nextElementSibling as any;
      expect(fb).not.toBeNull();
      fb.style = makeStyleBag();
      // Simulate real browser margin-inline-start reflection on bar.getBoundingClientRect().left
      fb.getBoundingClientRect = () => {
        const optRaw = fb.style?.getPropertyValue?.("--ggpp-fb-optical") ?? "";
        const opt = optRaw !== "" ? parseFloat(optRaw) : -6;
        return { left: opt, right: 1373 + opt, top: 164, bottom: 196, width: 1373, height: 32 };
      };

      // Trigger alignment sync on pass 1 and pass 2 (widerChat:layout) to prove zero 6px oscillation
      emit("widerChat:layout");
      expect(fb.style.getPropertyValue("--ggpp-fb-start")).toBe("327px");
      expect(fb.style.getPropertyValue("--ggpp-fb-optical")).toBe("0px");

      emit("widerChat:layout");
      expect(fb.style.getPropertyValue("--ggpp-fb-start")).toBe("327px");
      expect(fb.style.getPropertyValue("--ggpp-fb-optical")).toBe("0px");
    } finally {
      (globalThis as any).requestAnimationFrame = origRaf;
    }
  });

  test("v0.2.318: preserves Legacy Angular <model-response> fallback action bar inside .response-container-footer while a later turn is generating and ignores 0-button empty <message-actions> shells", () => {
    const turn1 = new FakeElement("div", { class: "conversation-container", id: "turn_hist" });
    const histResp = new FakeElement("model-response", {
      "data-test-id": "model-response",
      class: "enable-lr26-response-chrome-updates",
    });
    const mc1 = new FakeElement(
      "message-content",
      {},
      "Historical reply whose native message-actions was unmounted by LR26.",
    );
    // Empty <message-actions> shell with 0 buttons must NOT suppress fallback bar
    const emptyShell = new FakeElement("message-actions");
    const footer1 = new FakeElement("div", { class: "response-container-footer" });
    footer1.append(emptyShell);
    histResp.append(mc1, footer1);
    turn1.append(histResp);

    const turn2 = new FakeElement("div", { class: "conversation-container", id: "turn_live" });
    const newUser = new FakeElement("user-query", { "data-test-id": "user-query" }, "18:58 follow-up prompt");
    turn2.append(newUser);

    const chatRoot = new FakeElement("div");
    chatRoot.append(turn1, turn2);

    // Simulate active generation right after sending newUser (before new <model-response> even mounts!)
    let generating = true;
    bootPlugin({
      isGenerating: () => generating,
      messages: () => [
        { role: "model", el: histResp },
        { role: "user", el: newUser },
      ],
      responses: () => [histResp],
    });

    const mountedFb = footer1.querySelector(`.${FALLBACK_ACTION_BAR_CLASS}`);
    expect(mountedFb).not.toBeNull();
    expect(mountedFb?.querySelector(".ggpp-fallback-copy-btn")).not.toBeNull();
  });
});
