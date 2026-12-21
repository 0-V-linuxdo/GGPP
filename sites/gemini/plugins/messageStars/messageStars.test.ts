import { readFileSync } from "node:fs";
/**
 * Imports product helpers from ./index (same module as inject wiring).
 * Box lacks shims/dom — run on Mac after gated copy (see PATCH.md).
 */
import { describe, expect, test } from "bun:test";
import {
  countNativeActionControls,
  findHeaderStarAnchor,
  insertModelStarButton,
  pickModelStarHost,
  pickUserStarHost,
  placeStarOnHost,
  releaseStarButton,
  resolveModelResponseForActionRow,
  type StarHostLike,
} from "./index";

/** Test-only: baseline comma list (not a product export). */
const LEGACY_MODEL_HOST_SELECTOR_LIST =
  ".actions-container-v2, .buttons-container-v2, .response-actions";

type Insert = { id: string; via: "append" | "before" };
type Node = { id: string; classes: string[]; children: Node[]; btn?: FakeBtn; inserted: Insert[] };
type FakeBtn = { id: string; removed: boolean; parentElement: Host | null; nextElementSibling: Host | null; isConnected: boolean; remove(): void };

type Host = StarHostLike & { append(c: FakeBtn): void; before(c: FakeBtn): void; classes: string[]; _node: Node };

function walk(n: Node, visit: (n: Node) => void) {
  visit(n);
  for (const c of n.children) walk(c, visit);
}

function qs(root: Node, selectorList: string): Node | null {
  const want = selectorList.split(",").map((s) => [...s.trim().matchAll(/\.([a-zA-Z0-9_-]+)/g)].map((m) => m[1]!));
  let found: Node | null = null;
  walk(root, (n) => {
    if (found || n === root) return;
    if (want.some((classes) => classes.length > 0 && classes.every((c) => n.classes.includes(c)))) found = n;
  });
  return found;
}

function parentOf(root: Node, child: Node): Node | undefined {
  for (const c of root.children) {
    if (c === child) return root;
    const p = parentOf(c, child);
    if (p) return p;
  }
  return undefined;
}

const hostCache = new WeakMap<Node, Host>();

function asHost(root: Node, parent?: Node): Host {
  const cached = hostCache.get(root);
  if (cached) return cached;
  const host: Host = {
    _node: root,
    get classes() {
      return root.classes;
    },
    querySelector(sel: string) {
      const n = qs(root, sel);
      return n ? asHost(n, parentOf(root, n) ?? parent) : null;
    },
    get firstElementChild() {
      return root.children[0] ? asHost(root.children[0]!, root) : null;
    },
    append(c: FakeBtn) {
      root.inserted.push({ id: c.id, via: "append" });
      root.btn = c;
      c.parentElement = host;
      c.nextElementSibling = null;
      c.isConnected = true;
    },
    before(c: FakeBtn) {
      if (!parent) throw new Error("before() without parent");
      parent.inserted.push({ id: c.id, via: "before" });
      parent.btn = c;
      c.parentElement = asHost(parent);
      c.nextElementSibling = host;
      c.isConnected = true;
    },
  };
  hostCache.set(root, host);
  return host;
}

function node(id: string, classes: string[], children: Node[] = []): Node {
  return { id, classes, children, inserted: [] };
}

function nestButtonsInsideActions(): Node {
  return node("message-actions", [], [
    node("div", ["actions-container-v2"], [node("div", ["buttons-container-v2"], [node("gem-icon-button", ["thumb-up-button"])])]),
  ]);
}

/** Live Gemini: inner buttons row ends with a flex-grow spacer. */
function nestButtonsWithSpacer(): Node {
  return node("message-actions", [], [
    node("div", ["actions-container-v2"], [
      node("div", ["buttons-container-v2"], [node("gem-icon-button", ["thumb-up-button"]), node("div", ["spacer"])]),
    ]),
  ]);
}

/** Fallback mixed order A: response-actions first in document order. */
function fallbackResponseThenActions(): Node {
  return node("message-actions", [], [node("div", ["response-actions"]), node("div", ["actions-container-v2"])]);
}

/** Fallback mixed order B: actions-container-v2 first in document order. */
function fallbackActionsThenResponse(): Node {
  return node("message-actions", [], [node("div", ["actions-container-v2"]), node("div", ["response-actions"])]);
}

function makeBtn(id: string): FakeBtn {
  return {
    id,
    removed: false,
    parentElement: null,
    nextElementSibling: null,
    isConnected: false,
    remove() {
      this.removed = true;
      this.isConnected = false;
      this.parentElement = null;
      this.nextElementSibling = null;
    },
  };
}

/** Same sequence as product model watch body (no mount* wrapper). */
function modelWatchBody(row: ReturnType<typeof asHost>, msg: object, buttons: Map<object, FakeBtn>, id: string) {
  const host = pickModelStarHost(row) as ReturnType<typeof asHost>;
  let btn = buttons.get(msg);
  if (!btn || !btn.isConnected) {
    btn = makeBtn(id);
    buttons.set(msg, btn);
  }
  placeStarOnHost(host, btn);
  return () => {
    if (btn.parentElement === host) releaseStarButton(buttons, msg, btn);
  };
}

function runTick(
  seen: Map<object, (() => void) | void>,
  inject: { el: object; run: () => (() => void) | void }[],
  disconnected: object[],
) {
  for (const item of inject) {
    if (seen.has(item.el)) continue;
    seen.set(item.el, item.run());
  }
  const disc = new Set(disconnected);
  for (const [el, dispose] of [...seen]) {
    if (!disc.has(el)) continue;
    seen.delete(el);
    dispose?.();
  }
}

describe("pickModelStarHost", () => {
  test("nested → buttons-container-v2", () => {
    const host = pickModelStarHost(asHost(nestButtonsInsideActions()));
    expect((host as ReturnType<typeof asHost>).classes).toContain("buttons-container-v2");
  });

  test("legacy comma list on nest → outer actions (document order)", () => {
    const legacy = asHost(nestButtonsInsideActions()).querySelector(LEGACY_MODEL_HOST_SELECTOR_LIST)!;
    expect((legacy as ReturnType<typeof asHost>).classes).toContain("actions-container-v2");
  });

  test("comma flip still outer under nest", () => {
    const row = asHost(nestButtonsInsideActions());
    const a = row.querySelector(".buttons-container-v2, .actions-container-v2");
    const b = row.querySelector(".actions-container-v2, .buttons-container-v2");
    expect((a as ReturnType<typeof asHost>).classes).toEqual((b as ReturnType<typeof asHost>).classes);
    expect((a as ReturnType<typeof asHost>).classes).toContain("actions-container-v2");
  });

  test("fallback mixed: response before actions → response-actions", () => {
    const host = pickModelStarHost(asHost(fallbackResponseThenActions()));
    expect((host as ReturnType<typeof asHost>).classes).toContain("response-actions");
  });

  test("fallback mixed: actions before response → actions-container-v2", () => {
    const host = pickModelStarHost(asHost(fallbackActionsThenResponse()));
    expect((host as ReturnType<typeof asHost>).classes).toContain("actions-container-v2");
  });

  test("only response-actions", () => {
    const host = pickModelStarHost(asHost(node("message-actions", [], [node("div", ["response-actions"])])));
    expect((host as ReturnType<typeof asHost>).classes).toContain("response-actions");
  });

  test("only actions-container-v2", () => {
    const host = pickModelStarHost(asHost(node("message-actions", [], [node("div", ["actions-container-v2"])])));
    expect((host as ReturnType<typeof asHost>).classes).toContain("actions-container-v2");
  });

  test("empty → row", () => {
    const row = asHost(node("message-actions", [], []));
    expect((pickModelStarHost(row) as ReturnType<typeof asHost>)._node.id).toBe("message-actions");
  });

  test("no class hosts → firstElementChild", () => {
    const row = asHost(node("message-actions", [], [node("div", ["unrelated-wrap"])]));
    const host = pickModelStarHost(row) as ReturnType<typeof asHost>;
    expect(host.classes).toContain("unrelated-wrap");
    expect(host._node.id).toBe("div");
  });
});

describe("model watch body + releaseStarButton", () => {
  test("append lands on inner buttons host", () => {
    const row = asHost(nestButtonsInsideActions());
    const msg = {};
    const buttons = new Map<object, FakeBtn>();
    const dispose = modelWatchBody(row, msg, buttons, "s1");
    const inner = qs(row._node, ".buttons-container-v2")!;
    expect(inner.btn?.id).toBe("s1");
    expect(inner.inserted).toEqual([{ id: "s1", via: "append" }]);
    dispose();
    expect(buttons.has(msg)).toBe(false);
  });

  test("spacer → before on inner buttons host", () => {
    const row = asHost(nestButtonsWithSpacer());
    const msg = {};
    const buttons = new Map<object, FakeBtn>();
    const host = pickModelStarHost(row) as ReturnType<typeof asHost>;
    expect(host.classes).toContain("buttons-container-v2");
    expect(host.classes).not.toContain("spacer");
    modelWatchBody(row, msg, buttons, "s1");
    const inner = qs(row._node, ".buttons-container-v2")!;
    const spacer = qs(row._node, ".spacer")!;
    expect(inner.inserted).toEqual([{ id: "s1", via: "before" }]);
    expect(inner.btn?.id).toBe("s1");
    expect(spacer.inserted).toEqual([]);
    expect(spacer.btn).toBeUndefined();
  });

  test("outer actions host still inserts before descendant spacer", () => {
    const tree = nestButtonsWithSpacer();
    const outer = qs(tree, ".actions-container-v2")!;
    const host = asHost(outer);
    const btn = makeBtn("s1");
    insertModelStarButton(host, btn);
    const inner = qs(tree, ".buttons-container-v2")!;
    const spacer = qs(tree, ".spacer")!;
    expect(inner.inserted).toEqual([{ id: "s1", via: "before" }]);
    expect(inner.btn?.id).toBe("s1");
    expect(outer.inserted).toEqual([]);
    expect(outer.btn).toBeUndefined();
    expect(spacer.inserted).toEqual([]);
    expect(spacer.btn).toBeUndefined();
  });

  test("same-tick new set then old dispose keeps new mapping", () => {
    const msg = {};
    const buttons = new Map<object, FakeBtn>();
    const rowA = asHost(nestButtonsInsideActions());
    const rowB = asHost(nestButtonsInsideActions());
    const seen = new Map<object, (() => void) | void>();
    runTick(seen, [{ el: rowA, run: () => modelWatchBody(rowA, msg, buttons, "A") }], []);
    const btnA = buttons.get(msg)!;
    runTick(seen, [{ el: rowB, run: () => modelWatchBody(rowB, msg, buttons, "B") }], [rowA]);
    expect(btnA.removed).toBe(false);
    expect(buttons.get(msg)?.id).toBe("A");
    expect(buttons.get(msg)?.removed).toBe(false);
  });

  test("unregister-style cleanup clears owned entries", () => {
    const m1 = {};
    const m2 = {};
    const buttons = new Map<object, FakeBtn>();
    const d1 = modelWatchBody(asHost(nestButtonsInsideActions()), m1, buttons, "1");
    const d2 = modelWatchBody(asHost(nestButtonsInsideActions()), m2, buttons, "2");
    d1();
    d2();
    expect(buttons.size).toBe(0);
  });

  test("release does not delete when map points at newer btn", () => {
    const msg = {};
    const buttons = new Map<object, FakeBtn>();
    const oldBtn = makeBtn("old");
    const newBtn = makeBtn("new");
    buttons.set(msg, newBtn);
    releaseStarButton(buttons, msg, oldBtn);
    expect(oldBtn.removed).toBe(true);
    expect(buttons.get(msg)).toBe(newBtn);
  });
});

function nestUserActions(): Node {
  return node("user-query", [], [
    node("div", ["query-content-actions"], [node("div", ["luminous-actions-container"], [node("button", ["copy"])])]),
  ]);
}

function nestUserActionsWithSpacer(): Node {
  return node("user-query", [], [
    node("div", ["query-content-actions"], [
      node("div", ["luminous-actions-container"], [node("button", ["copy"]), node("div", ["spacer"])]),
    ]),
  ]);
}

function userWatchBody(row: ReturnType<typeof asHost>, msg: object, buttons: Map<object, FakeBtn>, id: string) {
  const host = pickUserStarHost(row) as ReturnType<typeof asHost>;
  let btn = buttons.get(msg);
  if (!btn || !btn.isConnected) {
    btn = makeBtn(id);
    buttons.set(msg, btn);
  }
  placeStarOnHost(host, btn);
  return () => {
    if (btn.parentElement === host) releaseStarButton(buttons, msg, btn);
  };
}

describe("pickUserStarHost", () => {
  test("nested → luminous-actions-container", () => {
    const outer = qs(nestUserActions(), ".query-content-actions")!;
    const host = pickUserStarHost(asHost(outer));
    expect((host as ReturnType<typeof asHost>).classes).toContain("luminous-actions-container");
  });

  test("inner luminous row stays inner", () => {
    const inner = qs(nestUserActions(), ".luminous-actions-container")!;
    const host = pickUserStarHost(asHost(inner));
    expect((host as ReturnType<typeof asHost>).classes).toContain("luminous-actions-container");
  });

  test("only query-content-actions → row", () => {
    const row = asHost(node("div", ["query-content-actions"], [node("button", ["copy"])]));
    const host = pickUserStarHost(row) as ReturnType<typeof asHost>;
    expect(host.classes).toContain("query-content-actions");
  });
});

describe("user watch body + spacer", () => {
  test("same host second watch reuses the button", () => {
    const msg = {};
    const buttons = new Map<object, FakeBtn>();
    const row = asHost(qs(nestUserActions(), ".query-content-actions")!);
    const dA = userWatchBody(row, msg, buttons, "A");
    const dB = userWatchBody(row, msg, buttons, "B");
    expect(dB).toBeDefined();
    expect(buttons.get(msg)?.id).toBe("A");
    const btnB = makeBtn("B2");
    buttons.set(msg, btnB);
    dA!();
    expect(buttons.get(msg)).toBe(btnB);
  });

  test("outer wrap first, then inner bar → star moves onto luminous", () => {
    const outerNode = node("div", ["query-content-actions"], [node("button", ["copy"])]);
    const tree = node("user-query", [], [outerNode]);
    const msg = {};
    const buttons = new Map<object, FakeBtn>();
    userWatchBody(asHost(outerNode), msg, buttons, "s1");
    expect(outerNode.inserted).toEqual([{ id: "s1", via: "append" }]);
    const innerNode = node("div", ["luminous-actions-container"], [node("button", ["copy"]), node("div", ["spacer"])]);
    outerNode.children.push(innerNode);
    userWatchBody(asHost(outerNode), msg, buttons, "s2");
    expect(buttons.get(msg)?.id).toBe("s1");
    expect(innerNode.inserted).toEqual([{ id: "s1", via: "before" }]);
  });

  test("outer wrapper inserts on inner luminous host", () => {
    const tree = nestUserActions();
    const outer = asHost(qs(tree, ".query-content-actions")!);
    const msg = {};
    const buttons = new Map<object, FakeBtn>();
    userWatchBody(outer, msg, buttons, "s1");
    const inner = qs(tree, ".luminous-actions-container")!;
    expect(inner.btn?.id).toBe("s1");
    expect(inner.inserted).toEqual([{ id: "s1", via: "append" }]);
    expect(qs(tree, ".query-content-actions")!.inserted).toEqual([]);
  });

  test("spacer → before on inner luminous host", () => {
    const tree = nestUserActionsWithSpacer();
    const outer = asHost(qs(tree, ".query-content-actions")!);
    const msg = {};
    const buttons = new Map<object, FakeBtn>();
    userWatchBody(outer, msg, buttons, "s1");
    const inner = qs(tree, ".luminous-actions-container")!;
    const spacer = qs(tree, ".spacer")!;
    expect(inner.inserted).toEqual([{ id: "s1", via: "before" }]);
    expect(inner.btn?.id).toBe("s1");
    expect(spacer.inserted).toEqual([]);
    expect(qs(tree, ".query-content-actions")!.inserted).toEqual([]);
  });
});

describe("product source markers", () => {
  test("index wires pick/release; no LEGACY export; toggle present; no MutationObserver", async () => {
    const { readFileSync } = await import("node:fs");
    const { dirname, join } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "index.ts"), "utf8");
    expect(src).toContain("pickModelStarHost(actions)");
    expect(src).toContain("releaseStarButton(buttons, msg, btn)");
    expect(src).not.toContain("LEGACY_MODEL_HOST_SELECTOR_LIST");
    expect(src).not.toContain("mountModelStarButton");
    expect(src).toMatch(/function toggle\(el: HTMLElement\)/);
    expect(src).not.toMatch(/MutationObserver/);
    // fallback keeps document-order pair, not response-before-actions priority
    expect(src).toContain('querySelector(".actions-container-v2, .response-actions")');
    expect(src).not.toMatch(/querySelector\("\.response-actions"\)\s*\?\?\s*row\.querySelector\("\.actions-container-v2"\)/);
    expect(src).toContain("insertModelStarButton");
    expect(src).toContain("spacer.before");
    expect(src).toContain(".spacer");
    expect(src).toContain("pickUserStarHost(row)");
    expect(src).toContain("placeStarOnHost");
    expect(src).toContain("user-query:hover .luminous-actions-container .ggpp-star-btn");
    expect(src).toContain(".query-content-actions:not(:has(.luminous-actions-container)) .ggpp-star-btn");
    expect(src).toContain("message-actions .buttons-container-v2");
    expect(src).toContain(".message-actions-hover-boundary .hide-action-bar");
    expect(src).toContain("enabledByDefault: true");
    expect(src).toContain("function relocateStars");
    expect(src).toContain("scheduleSyncNavMarks");
    expect(src).not.toContain("ctx.setInterval(relocateStars, 700)");
    expect(src).toMatch(/if \(!btn \|\| !btn\.isConnected\)/);
    expect(src).not.toMatch(/if \(buttons\.has\(msg\)\) return/);
    expect(src).not.toMatch(/row\.append\(btn\)/);
  });
});

describe("placeStarOnHost late spacer and remount", () => {
  test("enabledByDefault true", async () => {
    const { readFileSync } = await import("node:fs");
    const { dirname, join } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "index.ts"), "utf8");
    expect(src).toMatch(/dependencies:\s*\["gemini"\],\s*enabledByDefault:\s*true/);
  });

  test("late spacer on same host moves star before it", () => {
    const inner = node("div", ["buttons-container-v2"], [node("gem-icon-button", ["thumb-up-button"])]);
    const host = asHost(inner);
    const btn = makeBtn("s1");
    placeStarOnHost(host, btn);
    expect(inner.inserted).toEqual([{ id: "s1", via: "append" }]);
    inner.children.push(node("div", ["spacer"]));
    placeStarOnHost(host, btn);
    expect(inner.inserted).toEqual([
      { id: "s1", via: "append" },
      { id: "s1", via: "before" },
    ]);
  });

  test("already before spacer does not reinsert", () => {
    const row = asHost(nestButtonsWithSpacer());
    const host = pickModelStarHost(row) as ReturnType<typeof asHost>;
    const btn = makeBtn("s1");
    placeStarOnHost(host, btn);
    const inner = qs(row._node, ".buttons-container-v2")!;
    expect(inner.inserted).toEqual([{ id: "s1", via: "before" }]);
    placeStarOnHost(host, btn);
    expect(inner.inserted).toEqual([{ id: "s1", via: "before" }]);
  });

  test("inserts and re-homes Star before an existing .ggpp-reply-model pill so order is always Star -> ModelPill", () => {
    const inner = node("div", ["buttons-container-v2"], [
      node("button", ["more-btn"]),
      node("span", ["ggpp-reply-model"]),
    ]);
    const host = asHost(inner);
    const btn = makeBtn("star1");
    placeStarOnHost(host, btn);
    expect(inner.inserted).toEqual([{ id: "star1", via: "before" }]);
    // Idempotent when already immediately before .ggpp-reply-model
    placeStarOnHost(host, btn);
    expect(inner.inserted).toEqual([{ id: "star1", via: "before" }]);
  });

  test("disconnected remount creates a new button", () => {
    const row = asHost(nestButtonsInsideActions());
    const msg = {};
    const buttons = new Map<object, FakeBtn>();
    modelWatchBody(row, msg, buttons, "s1");
    const old = buttons.get(msg)!;
    expect(old.id).toBe("s1");
    old.remove();
    modelWatchBody(row, msg, buttons, "s2");
    expect(old.removed).toBe(true);
    expect(old.isConnected).toBe(false);
    expect(buttons.get(msg)?.id).toBe("s2");
    expect(buttons.get(msg)?.isConnected).toBe(true);
  });
});

describe("Island UI star button color alignment", () => {
  test("aligns idle Island UI star color to muted dark/light grays while preserving hover and starred states", async () => {
    const { readFileSync } = await import("node:fs");
    const { dirname, join } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "index.ts"), "utf8");

    expect(src).toContain('declared-route-island-page');
    expect(src).toContain('[data-chat-island-root]');
    expect(src).toContain('[data-testid="chat-response-action-bar"]');
    expect(src).toContain('[data-testid="user-turn-actions"]');
    expect(src).toContain("rgba(255, 255, 255, 0.55)");
    expect(src).toContain("rgba(0, 0, 0, 0.55)");
    expect(src).toContain('body.dark-theme, html.dark-theme, [data-root-style="dark"]');
    expect(src).toContain('body.light-theme, html.light-theme, [data-root-style="light"]');

    const darkRuleIdx = src.indexOf("rgba(255, 255, 255, 0.55)");
    const hoverRuleIdx = src.indexOf(".ggpp-star-btn:hover, .ggpp-star-btn:focus-visible");
    const pressedRuleIdx = src.indexOf('.ggpp-star-btn[aria-pressed="true"]');
    const hasStarsRuleIdx = src.indexOf(".ggpp-stars-wrap.ggpp-has .ggpp-star-btn");

    expect(darkRuleIdx).toBeGreaterThan(-1);
    expect(hoverRuleIdx).toBeGreaterThan(darkRuleIdx);
    expect(pressedRuleIdx).toBeGreaterThan(darkRuleIdx);
    expect(hasStarsRuleIdx).toBeGreaterThan(darkRuleIdx);
  });
});

describe("messageStars Island UI native button parity", () => {
  test("Island UI response action bar star matches native rgb(230, 230, 230) and Luminous Symbols star glyph", () => {
    const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    expect(src).toContain('fonticon: "star"');
    expect(src).toContain('font-family: "Luminous Symbols", "Google Symbols"');
    expect(src).toContain('[data-testid="chat-response-action-bar"]) .ggpp-star-btn { color: rgb(230, 230, 230); }');
    expect(src).toContain('.ggpp-stars-wrap .ggpp-star-btn { width: 36px; height: 36px;');
  });
});

describe("findHeaderStarAnchor Neon Island fallback", () => {
  interface AnchorMockEl {
    nodeType: number;
    tagName: string;
    className: string;
    nodeValue?: string;
    attrs: Record<string, string>;
    parentElement: AnchorMockEl | null;
    childNodes: AnchorMockEl[];
    getAttribute(k: string): string | null;
    matches(sel: string): boolean;
    closest(sel: string): AnchorMockEl | null;
    querySelector(sel: string): AnchorMockEl | null;
    querySelectorAll(sel: string): AnchorMockEl[];
    getBoundingClientRect?: () => { top: number; left: number; right: number; bottom: number; width: number; height: number };
  }

  function matchSel(el: AnchorMockEl, selList: string): boolean {
    if (el.nodeType !== 1) return false;
    return selList.split(",").some((raw) => {
      const s = raw.trim();
      if (!s) return false;
      if (s === "button") return el.tagName === "BUTTON";
      const attrEq = s.match(/^\[([a-z0-9_-]+)='([^']+)'\]$/i);
      if (attrEq) return el.attrs[attrEq[1]] === attrEq[2];
      const attrPres = s.match(/^\[([a-z0-9_-]+)\]$/i);
      if (attrPres) return Object.prototype.hasOwnProperty.call(el.attrs, attrPres[1]);
      return el.tagName.toLowerCase() === s.toLowerCase();
    });
  }

  function mkText(text: string): AnchorMockEl {
    return {
      nodeType: 3,
      tagName: "#text",
      className: "",
      nodeValue: text,
      attrs: {},
      parentElement: null,
      childNodes: [],
      getAttribute: () => null,
      matches: () => false,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    };
  }

  function mkEl(
    tag: string,
    opts: {
      attrs?: Record<string, string>;
      kids?: Array<AnchorMockEl | string>;
      rect?: { top: number; left: number; width: number; height: number };
    } = {},
  ): AnchorMockEl {
    const el: AnchorMockEl = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      className: "",
      attrs: { ...(opts.attrs ?? {}) },
      parentElement: null,
      childNodes: [],
      getAttribute: (k) => (Object.prototype.hasOwnProperty.call(el.attrs, k) ? el.attrs[k] : null),
      matches: (sel) => matchSel(el, sel),
      closest: (sel) => {
        for (let cur: AnchorMockEl | null = el; cur; cur = cur.parentElement) {
          if (matchSel(cur, sel)) return cur;
        }
        return null;
      },
      querySelector: (sel) => el.querySelectorAll(sel)[0] ?? null,
      querySelectorAll: (sel) => {
        const out: AnchorMockEl[] = [];
        const walkTree = (n: AnchorMockEl) => {
          for (const c of n.childNodes) {
            if (c.nodeType === 1) {
              if (matchSel(c, sel)) out.push(c);
              walkTree(c);
            }
          }
        };
        walkTree(el);
        return out;
      },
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
    };
    for (const k of opts.kids ?? []) {
      const child = typeof k === "string" ? mkText(k) : k;
      child.parentElement = el;
      el.childNodes.push(child);
    }
    return el;
  }

  const sel = {
    conversationMenuButton: "[data-testid='conversation-actions-menu-icon-button']",
    userQuery: "user-query",
    modelResponse: "model-response",
    sidenav: "side-navigation-content",
    composer: "input-container",
  };

  test("anchors to the leftmost plain-div Island UI pill (Computer) even before CompactRightSidebar marks it, and ignores hidden mobile menu buttons", () => {
    const prevWindow = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = { innerWidth: 1440 };
    try {
      const hiddenMobileMenu = mkEl("button", {
        attrs: { "data-testid": "conversation-actions-menu-icon-button" },
        rect: { top: 0, left: 0, width: 0, height: 0 },
      });
      const computerBtn = mkEl("button", {
        rect: { top: 14, left: 1120, width: 110, height: 36 },
        kids: [mkEl("span", { kids: ["Computer"] })],
      });
      const gettingStartedBtn = mkEl("button", {
        rect: { top: 14, left: 1242, width: 140, height: 36 },
        kids: [mkEl("span", { kids: ["Getting started"] })],
      });
      const body = mkEl("body", {
        kids: [
          mkEl("div", { attrs: { "data-testid": "chat-mobile-header" }, kids: [hiddenMobileMenu] }),
          mkEl("div", { kids: [gettingStartedBtn, computerBtn] }),
        ],
      });

      const anchor = findHeaderStarAnchor(body as unknown as ParentNode, sel, { hasConversation: true });
      expect(anchor).toBe(computerBtn as unknown as Element);

      // On New Chat (no active conversation), fallback does not mount
      const homeAnchor = findHeaderStarAnchor(body as unknown as ParentNode, sel, { hasConversation: false });
      expect(homeAnchor).toBeNull();
    } finally {
      if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = prevWindow;
    }
  });

  test("prefers [data-ggpp-rsb-wrap='1'] wrapper when present around the leftmost top-right pill", () => {
    const pillBtn = mkEl("button", {
      attrs: { "data-ggpp-rsb": "1" },
      kids: [mkEl("span", { kids: ["Getting started"] })],
    });
    const pillWrap = mkEl("remy-workspace-pill", {
      attrs: { "data-ggpp-rsb-wrap": "1" },
      kids: [pillBtn],
    });
    const body = mkEl("body", { kids: [mkEl("div", { kids: [pillWrap] })] });

    const anchor = findHeaderStarAnchor(body as unknown as ParentNode, sel, { hasConversation: true });
    expect(anchor).toBe(pillWrap as unknown as Element);
  });

  test("pickModelStarHost stays pinned to 1-native-button Island inner row after .ggpp-star-btn mounts and returns .ggpp-fallback-action-bar directly", () => {
    const copyBtn = mkEl("button", { attrs: { "aria-label": "Copy" } });
    const innerRow = mkEl("div", { kids: [copyBtn] });
    (innerRow as any).firstElementChild = copyBtn;
    const nativeBar = mkEl("div", { attrs: { "data-testid": "chat-response-action-bar" }, kids: [innerRow] });
    (nativeBar as any).firstElementChild = innerRow;

    expect(countNativeActionControls(innerRow as unknown as StarHostLike)).toBe(1);
    expect(pickModelStarHost(nativeBar as unknown as StarHostLike)).toBe(innerRow as unknown as StarHostLike);

    // Injecting .ggpp-star-btn does not inflate native control count or flip host
    const starBtn = mkEl("button", { attrs: { class: "ggpp-star-btn" } });
    starBtn.parentElement = innerRow;
    innerRow.childNodes.push(starBtn);
    expect(countNativeActionControls(innerRow as unknown as StarHostLike)).toBe(1);
    expect(pickModelStarHost(nativeBar as unknown as StarHostLike)).toBe(innerRow as unknown as StarHostLike);

    // Fallback action bar has .ggpp-fallback-copy-btn as direct first child -> returns fallback bar itself
    const fbCopy = mkEl("button", { attrs: { class: "ggpp-fallback-copy-btn" } });
    const fallbackBar = mkEl("div", { attrs: { class: "ggpp-fallback-action-bar" }, kids: [fbCopy] });
    (fallbackBar as any).firstElementChild = fbCopy;
    expect(pickModelStarHost(fallbackBar as unknown as StarHostLike)).toBe(fallbackBar as unknown as StarHostLike);
  });

  test("resolveModelResponseForActionRow resolves sibling .ggpp-fallback-action-bar and turn-wrapper sibling action bars", () => {
    const modelResp = mkEl("section", { attrs: { "data-test-id": "model-response" } });
    const fallbackBar = mkEl("div", { attrs: { class: "ggpp-fallback-action-bar" } });
    const turnInner = mkEl("div", { kids: [modelResp, fallbackBar] });
    // Wire previousElementSibling on mkEl test nodes
    (fallbackBar as any).previousElementSibling = modelResp;

    const resolved = resolveModelResponseForActionRow(
      fallbackBar as unknown as Element,
      "[data-test-id='model-response']",
    );
    expect(resolved).toBe(modelResp as unknown as HTMLElement);
    expect(turnInner.childNodes.length).toBe(2);
  });
});
