import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  NATIVE_SIDEBAR_DOT_SEL,
  NATIVE_SIDEBAR_FLAG_SEL,
  NATIVE_SIDEBAR_SPINNER_SEL,
  placeStatusMark,
  rowHasNativeDot,
  rowHasNativeFlag,
  rowHasNativeGeneratingSpinner,
  rowHasNativeStatusChrome,
} from "./index";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../../..");

const nativeGetComputedStyle = globalThis.getComputedStyle;

beforeAll(() => {
  globalThis.getComputedStyle = ((el: Element) => {
    const style = (el as { _style?: CSSStyleDeclaration })._style;
    return (
      style ??
      ({
        visibility: "visible",
        display: "block",
        opacity: "1",
        animationName: "none",
        borderRadius: "0px",
        borderTopColor: "",
        borderRightColor: "",
        borderLeftColor: "",
        borderBottomColor: "",
        borderTopWidth: "0px",
      } as unknown as CSSStyleDeclaration)
    );
  }) as typeof getComputedStyle;
});

afterAll(() => {
  globalThis.getComputedStyle = nativeGetComputedStyle;
});

describe("chatListStatus restore", () => {
  test("plugin is on by default and hides when native spinner or flag is visible", () => {
    const src = readFileSync(resolve(HERE, "index.ts"), "utf8");
    expect(src).toMatch(/enabledByDefault:\s*true/);
    expect(src).not.toMatch(/Off by default: Gemini already shows a spinner/);
    expect(src).toContain("rowHasNativeStatusChrome(row)");
    expect(src).toContain("rowHasNativeFlag");
    expect(src).toContain("rowHasNativeDot");
    expect(src).toContain("placeStatusMark(row, mark)");
    expect(src).toContain("remy-goal-status-badge");
    expect(src).not.toContain("title.before(mark)");
    expect(src).not.toContain("right: 36px");
    expect(src).toContain("width: 16px");
    expect(src).toContain("currentColor");
    expect(src).toContain("animation: ggpp-cls-spin 1.5s linear infinite;");
    expect(src).not.toContain("animation: ggpp-cls-spin 1s linear infinite;");
    expect(src).toContain('font-variation-settings: "FILL" 0, "GRAD" 0, "ROND" 100, "opsz" 16, "wght" 330;');
    expect(src).toContain('.ggpp-cls[data-s="done"]::after { background: #3186ff; }');
    expect(src).not.toContain('.ggpp-cls[data-s="done"]::after { background: var(--gem-sys-color--on-surface');
    expect(src).not.toMatch(/if \(s === "live" && row\.querySelector\(/);
    expect(src).not.toMatch(/const PIN_SEL[\s\S]{0,500}aria-label\*='pin'/);
    expect(src).toContain("[aria-label='Pin' i]");
    expect(src).toContain("looksLikeTrailingRing");
    expect(src).toContain("isPinOnlyChrome");
    expect(src).toContain("looksLikeGeneratingMark");
    expect(src).toContain("rowHasExtraTrailingStatus");
    expect(src).toContain("hovered-trailing-content");
    expect(src).toContain("gem-icon");
    expect(src).toMatch(/status\.size > 0[\s\S]{0,20}paint\(\)/);
    expect(src).toContain("}, 500)");
  });

  test("v2 restore re-enables retired profiles; old retire-off is gone", () => {
    const migrate = readFileSync(resolve(ROOT, "sites/gemini/migrate.ts"), "utf8");
    const site = readFileSync(resolve(ROOT, "sites/gemini/index.ts"), "utf8");
    expect(migrate).toContain('ggpp:restored-chatListStatus-v2');
    expect(migrate).not.toContain('chatListStatus: { enabled: true }');
    expect(migrate).toContain('U.setPluginEnabled?.("chatListStatus", true)');
    expect(migrate).not.toMatch(/setPluginEnabled\?\.\("chatListStatus", false\)/);
    expect(migrate).not.toContain("ggpp:retired-chatListStatus-v1");
    expect(site).toContain("retireRedundantPlugins()");
  });
});

function fakeEl(opts: {
  visible?: boolean;
  sel?: string;
  closest?: (s: string) => unknown;
  attrs?: Record<string, string>;
  html?: string;
  className?: string;
  tagName?: string;
  box?: { left: number; right: number; width: number; height: number };
  children?: Array<{ getAttribute: (n: string) => string | null }>;
  style?: Record<string, string>;
  kind?: string;
}) {
  const visible = opts.visible !== false;
  const size = visible ? 16 : 0;
  const box = opts.box ?? { left: 200, right: 216, width: size, height: size };
  const el = {
    isConnected: true,
    _kind: opts.kind,
    _style: opts.style,
    tagName: opts.tagName || "DIV",
    className: opts.className || "",
    getBoundingClientRect: () => ({ width: box.width, height: box.height, left: box.left, right: box.right, top: 0, bottom: box.height }),
    closest: opts.closest ?? ((s: string) => (opts.sel && s.includes(opts.sel) ? {} : null)),
    getAttribute: (n: string) => opts.attrs?.[n] ?? null,
    textContent: opts.attrs?.text ?? "",
    outerHTML: opts.html ?? "",
    querySelector: (s: string) => (s.includes("circle") && opts.kind === "svg-ring" ? {} : null),
    querySelectorAll: (s: string) => (s.includes("path") ? opts.children ?? [] : []),
  };
  return el;
}

function fakeRow(nodes: unknown[], hostBox = { left: 0, right: 260, width: 260, height: 40 }) {
  return {
    querySelectorAll: (sel: string) => {
      const all = nodes as Array<{ _kind?: string }>;
      if (sel.includes("[role='progressbar']") || sel.includes("circular-progress")) {
        return all.filter((n) => n._kind === "spinner");
      }
      if (sel.includes("unread") || sel.includes("status-dot")) {
        return all.filter((n) => n._kind === "dot-sel");
      }
      if (sel.includes("flag") || sel.includes("红旗") || sel.includes("旗帜")) {
        return all.filter((n) => n._kind === "flag");
      }
      if (sel.startsWith("svg, mat-icon") || sel.startsWith("svg, mat-icon, .google-symbols")) {
        return all.filter((n) => n._kind === "flag" || n._kind === "svg" || n._kind === "svg-ring");
      }
      if (sel.includes("hovered-trailing-content")) {
        return all.filter((n) => n._kind === "trail");
      }
      if (sel.startsWith("span,") || sel.includes("gem-icon-button") || sel.includes("gem-icon")) {
        return all.filter(
          (n) => n._kind === "ring" || n._kind === "svg-ring" || n._kind === "spinner" || n._kind === "svg" || n._kind === "gem-icon" || n._kind === "dot",
        );
      }
      return [];
    },
    getBoundingClientRect: () => hostBox,
  } as unknown as ParentNode;
}

describe("rowHasNativeGeneratingSpinner", () => {
  test("selector covers progressbar hosts", () => {
    expect(NATIVE_SIDEBAR_SPINNER_SEL).toContain("[role='progressbar']");
    expect(NATIVE_SIDEBAR_SPINNER_SEL).toContain("circular-progress");
    expect(NATIVE_SIDEBAR_SPINNER_SEL).toContain("mat-progress-spinner");
    expect(NATIVE_SIDEBAR_SPINNER_SEL).toContain("progress_activity");
  });

  test("false when the row has no native spinner", () => {
    expect(rowHasNativeGeneratingSpinner(fakeRow([]))).toBe(false);
  });

  test("false for a zero-size progressbar (native spinner missing)", () => {
    const hidden = fakeEl({ visible: false, kind: "spinner" });
    expect(rowHasNativeGeneratingSpinner(fakeRow([hidden]))).toBe(false);
  });

  test("true only when a native spinner has layout size", () => {
    const hidden = fakeEl({ visible: false, kind: "spinner" });
    const shown = fakeEl({ visible: true, kind: "spinner" });
    expect(rowHasNativeGeneratingSpinner(fakeRow([hidden, shown]))).toBe(true);
  });

  test("true for Gemini progress_activity generating icon", () => {
    const icon = fakeEl({ visible: true, attrs: { "data-mat-icon-name": "progress_activity" }, kind: "spinner" });
    expect(rowHasNativeGeneratingSpinner(fakeRow([icon]))).toBe(true);
    expect(rowHasNativeStatusChrome(fakeRow([icon]))).toBe(true);
  });

  test("aria-label=spinner is a spinner, not a pin", () => {
    const spinner = fakeEl({
      visible: true,
      kind: "svg",
      attrs: { "aria-label": "spinner" },
      closest: () => null,
    });
    expect(rowHasNativeGeneratingSpinner(fakeRow([spinner]))).toBe(true);
    expect(rowHasNativeStatusChrome(fakeRow([spinner]))).toBe(true);
  });

  test("unlabeled trailing CSS ring hides GG++", () => {
    const ring = fakeEl({
      visible: true,
      kind: "ring",
      box: { left: 188, right: 204, width: 16, height: 16 },
      closest: () => null,
      style: {
        visibility: "visible",
        display: "block",
        opacity: "1",
        animationName: "rotate",
        borderRadius: "50%",
        borderTopColor: "currentColor",
        borderRightColor: "transparent",
        borderLeftColor: "transparent",
        borderBottomColor: "transparent",
        borderTopWidth: "2px",
      },
    });
    expect(rowHasNativeGeneratingSpinner(fakeRow([ring]))).toBe(true);
    expect(rowHasNativeStatusChrome(fakeRow([ring]))).toBe(true);
  });

  test("unlabeled 16px ring inside pinned container still hides GG++", () => {
    const ring = fakeEl({
      visible: true,
      kind: "ring",
      box: { left: 188, right: 204, width: 16, height: 16 },
      closest: (sel: string) => (sel.includes("Pinned chat") || sel.includes("Pin") ? {} : null),
      style: {
        visibility: "visible",
        display: "block",
        opacity: "1",
        animationName: "rotate",
        borderRadius: "50%",
        borderTopColor: "currentColor",
        borderRightColor: "transparent",
        borderLeftColor: "transparent",
        borderBottomColor: "transparent",
        borderTopWidth: "2px",
      },
    });
    expect(rowHasNativeGeneratingSpinner(fakeRow([ring]))).toBe(true);
    expect(rowHasNativeStatusChrome(fakeRow([ring]))).toBe(true);
  });

  test("pin-only trailing control is not a native spinner", () => {
    const pin = fakeEl({
      visible: true,
      kind: "ring",
      box: { left: 188, right: 204, width: 16, height: 16 },
      closest: (sel: string) => (sel.includes("Pinned chat") || sel.includes("Pin") ? {} : null),
      attrs: { "aria-label": "Pinned chat" },
      style: {
        visibility: "visible",
        display: "block",
        opacity: "1",
        animationName: "none",
        borderRadius: "0px",
        borderTopColor: "",
        borderRightColor: "",
        borderLeftColor: "",
        borderBottomColor: "",
        borderTopWidth: "0px",
      },
    });
    expect(rowHasNativeGeneratingSpinner(fakeRow([pin]))).toBe(false);
    expect(rowHasNativeFlag(fakeRow([pin]))).toBe(false);
    expect(rowHasNativeStatusChrome(fakeRow([pin]))).toBe(false);
  });

  test("unlabeled gem-icon sibling of pin hides GG++", () => {
    const pin = fakeEl({
      visible: true,
      kind: "pin-host",
      className: "gem-conversation-actions-menu-button conversation-pin-icon ng-star-inserted",
      tagName: "GEM-ICON",
      attrs: { "aria-label": "Pinned chat" },
      box: { left: 208, right: 232, width: 24, height: 24 },
    });
    const spin = fakeEl({
      visible: true,
      kind: "gem-icon",
      className: "ng-star-inserted",
      tagName: "GEM-ICON",
      closest: () => null,
      box: { left: 176, right: 200, width: 24, height: 24 },
    });
    const trail = {
      _kind: "trail",
      children: [spin, pin],
    };
    expect(rowHasNativeGeneratingSpinner(fakeRow([trail]))).toBe(true);
    expect(rowHasNativeStatusChrome(fakeRow([trail]))).toBe(true);
  });

  test("pin-only hovered trailing content keeps GG++", () => {
    const pin = fakeEl({
      visible: true,
      kind: "pin-host",
      className: "gem-conversation-actions-menu-button conversation-pin-icon ng-star-inserted",
      tagName: "GEM-ICON",
      attrs: { "aria-label": "Pinned chat" },
      box: { left: 208, right: 232, width: 24, height: 24 },
    });
    const trail = {
      _kind: "trail",
      children: [pin],
    };
    expect(rowHasNativeGeneratingSpinner(fakeRow([trail]))).toBe(false);
    expect(rowHasNativeStatusChrome(fakeRow([trail]))).toBe(false);
  });

  test("no native chrome keeps GG++ live mark", () => {
    const titleDot = fakeEl({
      visible: true,
      kind: "ring",
      box: { left: 12, right: 20, width: 8, height: 8 },
      closest: () => null,
      style: { animationName: "none", borderRadius: "50%" },
    });
    expect(rowHasNativeGeneratingSpinner(fakeRow([titleDot]))).toBe(false);
    expect(rowHasNativeStatusChrome(fakeRow([titleDot]))).toBe(false);
  });
});

describe("native flag hides GG++ status", () => {
  test("selector includes Gemini flag hosts", () => {
    expect(NATIVE_SIDEBAR_FLAG_SEL).toContain("data-mat-icon-name='flag'");
    expect(NATIVE_SIDEBAR_FLAG_SEL).toContain("红旗");
  });

  test("true for a named mat-icon flag", () => {
    const flag = fakeEl({ visible: true, attrs: { "data-mat-icon-name": "flag" }, kind: "flag" });
    const row = fakeRow([flag]);
    expect(rowHasNativeFlag(row)).toBe(true);
    expect(rowHasNativeStatusChrome(row)).toBe(true);
  });

  test("true for a trailing unlabeled flag SVG", () => {
    const svg = fakeEl({
      visible: true,
      kind: "svg",
      box: { left: 200, right: 220, width: 20, height: 20 },
      children: [{ getAttribute: (n: string) => (n === "d" ? "M14.4 6L14 4H5v17h2v-7h5.6l.4 2h7V6z" : null) }],
    });
    expect(rowHasNativeFlag(fakeRow([svg]))).toBe(true);
  });

  test("false for the pin icon", () => {
    const pin = fakeEl({
      visible: true,
      kind: "flag",
      closest: (s: string) => (s.includes("Pin") || s.includes("置顶") ? {} : null),
      attrs: { "aria-label": "Pinned chat" },
    });
    expect(rowHasNativeFlag(fakeRow([pin]))).toBe(false);
    expect(rowHasNativeStatusChrome(fakeRow([pin]))).toBe(false);
  });

  test("native spinner also counts as status chrome", () => {
    const spinner = fakeEl({ visible: true, kind: "spinner" });
    expect(rowHasNativeStatusChrome(fakeRow([spinner]))).toBe(true);
  });

  test("opacity:0 hidden flag does not hide GG++ status", () => {
    const hiddenFlag = fakeEl({
      visible: true,
      kind: "flag",
      attrs: { "data-mat-icon-name": "flag" },
      style: { visibility: "visible", display: "block", opacity: "0" },
    });
    expect(rowHasNativeFlag(fakeRow([hiddenFlag]))).toBe(false);
  });
});

describe("native unread/completed dot hides GG++ status", () => {
  test("selector covers unread and status-dot markers", () => {
    expect(NATIVE_SIDEBAR_DOT_SEL).toContain("unread");
    expect(NATIVE_SIDEBAR_DOT_SEL).toContain("status-dot");
  });

  test("trailing solid blue dot hides GG++ status", () => {
    const blueDot = fakeEl({
      visible: true,
      kind: "dot",
      tagName: "SPAN",
      box: { left: 222, right: 230, width: 8, height: 8 },
      closest: () => null,
      style: {
        visibility: "visible",
        display: "block",
        opacity: "1",
        animationName: "none",
        borderRadius: "50%",
        backgroundColor: "rgb(66, 133, 244)",
      },
    });
    expect(rowHasNativeDot(fakeRow([blueDot]))).toBe(true);
    expect(rowHasNativeStatusChrome(fakeRow([blueDot]))).toBe(true);
  });

  test("semantic unread dot element hides GG++ status", () => {
    const unread = fakeEl({
      visible: true,
      kind: "dot-sel",
      tagName: "SPAN",
      className: "unread-indicator",
      closest: () => null,
    });
    expect(rowHasNativeDot(fakeRow([unread]))).toBe(true);
    expect(rowHasNativeStatusChrome(fakeRow([unread]))).toBe(true);
  });

  test("left-side dot next to title or text pill is not a native trailing dot", () => {
    const leftDot = fakeEl({
      visible: true,
      kind: "dot",
      tagName: "SPAN",
      box: { left: 12, right: 20, width: 8, height: 8 },
      closest: () => null,
      style: {
        visibility: "visible",
        display: "block",
        opacity: "1",
        borderRadius: "50%",
        backgroundColor: "rgb(66, 133, 244)",
      },
    });
    const textBadge = fakeEl({
      visible: true,
      kind: "dot",
      tagName: "SPAN",
      attrs: { text: "3" },
      box: { left: 220, right: 232, width: 12, height: 12 },
      closest: () => null,
      style: {
        visibility: "visible",
        display: "block",
        opacity: "1",
        borderRadius: "50%",
        backgroundColor: "rgb(66, 133, 244)",
      },
    });
    expect(rowHasNativeDot(fakeRow([leftDot]))).toBe(false);
    expect(rowHasNativeDot(fakeRow([textBadge]))).toBe(false);
  });

  test("remy-goal-status-badge hosting only .ggpp-cls inside trailing container never self-triggers", () => {
    const badgeWithGgpp = {
      ...fakeEl({
        visible: true,
        tagName: "REMY-GOAL-STATUS-BADGE",
        box: { left: 210, right: 226, width: 16, height: 16 },
        closest: () => null,
      }),
      querySelector: (sel: string) => (sel === ".ggpp-cls" ? {} : null),
    };
    const trail = {
      _kind: "trail",
      children: [badgeWithGgpp],
    };
    expect(rowHasNativeGeneratingSpinner(fakeRow([trail]))).toBe(false);
    expect(rowHasNativeStatusChrome(fakeRow([trail]))).toBe(false);
  });
});


function mini(tag: string, className = "", attrs: Record<string, string> = {}) {
  const kids: any[] = [];
  const node: any = {
    tagName: tag.toUpperCase(),
    className,
    classList: { contains: (c: string) => ` ${className} `.includes(` ${c} `) },
    children: kids,
    parentElement: null,
    get nextElementSibling() {
      const p = node.parentElement;
      if (!p) return null;
      const i = p.children.indexOf(node);
      return i >= 0 ? p.children[i + 1] ?? null : null;
    },
    get previousElementSibling() {
      const p = node.parentElement;
      if (!p) return null;
      const i = p.children.indexOf(node);
      return i > 0 ? p.children[i - 1] ?? null : null;
    },
    getAttribute: (name: string) => attrs[name] ?? null,
    querySelector(sel: string) {
      const match = (el: any) => {
        if (sel.startsWith(".")) return ` ${el.className} `.includes(` ${sel.slice(1)} `);
        return el.tagName === sel.toUpperCase();
      };
      const walk = (el: any): any => {
        for (const child of el.children) {
          if (match(child)) return child;
          const hit = walk(child);
          if (hit) return hit;
        }
        return null;
      };
      return walk(node);
    },
    append(...els: any[]) {
      for (const el of els) {
        if (el.parentElement) {
          const arr = el.parentElement.children as any[];
          const i = arr.indexOf(el);
          if (i >= 0) arr.splice(i, 1);
        }
        el.parentElement = node;
        kids.push(el);
      }
    },
    insertBefore(el: any, before: any) {
      if (el.parentElement) {
        const arr = el.parentElement.children as any[];
        const i = arr.indexOf(el);
        if (i >= 0) arr.splice(i, 1);
      }
      el.parentElement = node;
      const i = before ? kids.indexOf(before) : -1;
      kids.splice(i >= 0 ? i : kids.length, 0, el);
    },
    before(el: any) {
      node.parentElement.insertBefore(el, node);
    },
  };
  return node;
}

describe("placeStatusMark", () => {
  test("uses remy-goal-status-badge instead of prefixing the title", () => {
    const row = mini("div");
    const title = mini("div", "title-text");
    const badge = mini("remy-goal-status-badge");
    const pin = mini("span", "conversation-pin-icon");
    row.append(title, badge, pin);
    const mark = mini("span", "ggpp-cls");
    placeStatusMark(row as unknown as Element, mark as unknown as HTMLElement);
    expect(mark.parentElement).toBe(badge);
    expect(title.previousElementSibling).toBe(null);
  });

  test("falls back to hovered-trailing-content before the pin", () => {
    const row = mini("div");
    const title = mini("div", "title-text");
    const trail = mini("div", "hovered-trailing-content");
    const pin = mini("span", "conversation-pin-icon", { "aria-label": "Pinned chat" });
    trail.append(pin);
    row.append(title, trail);
    const mark = mini("span", "ggpp-cls");
    placeStatusMark(row as unknown as Element, mark as unknown as HTMLElement);
    expect(mark.parentElement).toBe(trail);
    expect(mark.nextElementSibling).toBe(pin);
    expect(title.previousElementSibling).toBe(null);
  });

  test("wrapper hosting .ggpp-cls is never misdetected as a native spinner (no 500ms blink loop)", () => {
    const wrapperWithGgpp = {
      ...fakeEl({
        visible: true,
        kind: "ring",
        box: { left: 188, right: 204, width: 16, height: 16 },
        closest: () => null,
      }),
      querySelector: (sel: string) => (sel === ".ggpp-cls" ? {} : null),
      querySelectorAll: (sel: string) => (sel === "circle" ? [{ closest: (s: string) => (s === ".ggpp-cls" ? {} : null) }] : []),
    };
    expect(rowHasNativeGeneratingSpinner(fakeRow([wrapperWithGgpp as any]))).toBe(false);
  });

  test("falls back to row host with centered trailing CSS and uniform 16px indicator box", () => {
    const row = mini("gem-nav-list-item");
    const link = mini("a");
    const title = mini("div", "title-text");
    link.append(title);
    row.append(link);
    const mark = mini("span", "ggpp-cls");
    placeStatusMark(row as unknown as Element, mark as unknown as HTMLElement);
    expect(mark.parentElement).toBe(row);

    const src = readFileSync(resolve(HERE, "index.ts"), "utf8");
    expect(src).toContain('.ggpp-cls[data-s="done"]::after');
    expect(src).toContain("flex-direction: row !important; flex-wrap: nowrap !important;");
    expect(src).toContain("min-height: 0 !important;");
    expect(src).toContain("gem-nav-list-item[data-test-id='conversation'] > .ggpp-cls { position: absolute; inset-inline-end: 14px; top: 50%; transform: translateY(-50%); }");
  });

  test("collapses non-hovered trailing menu siblings with display: none so .ggpp-cls aligns with the spinner column", () => {
    const src = readFileSync(resolve(HERE, "index.ts"), "utf8");
    expect(src).toContain(
      'gem-nav-list-item[data-test-id=\'conversation\']:not(:hover):not(:focus-within) .hovered-trailing-content[data-ggpp-cls-slot="1"] > :not(.ggpp-cls):not(.conversation-pin-icon) { display: none !important; }',
    );
    expect(src).not.toContain(
      ".hovered-trailing-content:has(> .ggpp-cls) > :not(.ggpp-cls):not(.conversation-pin-icon) { opacity: 0; }",
    );
    expect(src).toContain(
      'gem-nav-list-item[data-test-id=\'conversation\']:is(:hover, :focus-within) .hovered-trailing-content[data-ggpp-cls-slot="1"] > :not(.ggpp-cls) { display: inline-flex !important; opacity: 1 !important; visibility: visible !important; }',
    );
  });

  test("uses Gemini native #3186ff blue for the done dot instead of pale --gem-sys-color--primary", () => {
    const src = readFileSync(resolve(HERE, "index.ts"), "utf8");
    expect(src).toContain('.ggpp-cls[data-s="done"]::after { background: #3186ff; }');
    expect(src).not.toContain("--gem-sys-color--primary");
  });

  test("aligns fallback .ggpp-cls to 8px native spinner column (center 16px from right edge) and reserves 32px link padding in Neon Island UI", () => {
    const src = readFileSync(resolve(HERE, "index.ts"), "utf8");
    expect(src).toContain(
      ":is([data-sidenav-island-root], [data-test-id='side-nav'], bard-sidenav) :is([data-test-id='conversation'], [data-testid='conversation']):not(gem-nav-list-item) > .ggpp-cls { inset-inline-end: 8px; }",
    );
    expect(src).toContain(
      ':is([data-sidenav-island-root], [data-test-id=\'side-nav\'], bard-sidenav) :is([data-test-id=\'conversation\'], [data-testid=\'conversation\']):not(gem-nav-list-item)[data-ggpp-cls-direct="1"] a { padding-inline-end: 32px; }',
    );
    expect(src).not.toContain("inset-inline-end: 22px");
    expect(src).toContain(
      '${gemini.SEL.conversationRow}[data-ggpp-cls-has-menu="1"]${ROW_ENGAGED_PSEUDO_CSS} > .ggpp-cls { display: none !important; }',
    );
    expect(src).toContain("[aria-label*='釘選']");
    expect(src).toContain("[aria-label*='更多動作選項']");
  });
});


describe("chatListStatus premature-completion guards", () => {
  test("does not flip live -> done on response-end while generating or response-elsewhere while sidebar row spins", () => {
    const target = resolve(HERE, "index.ts");
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.CHAT_LIST_STATUS_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

function makeEl(tag, cls = "") {
  const el = {
    tagName: tag.toUpperCase(),
    className: cls,
    dataset: {},
    attrs: {},
    textContent: "",
    title: "",
    children: [],
    parentElement: null,
    classList: { contains: (c) => el.className.split(/\s+/).includes(c) },
    setAttribute(k, v) { el.attrs[k] = v; if (k === "class") el.className = String(v); },
    getAttribute(k) { return el.attrs[k] ?? null; },
    get firstChild() { return el.children[0] ?? null; },
    append(...nodes) {
      for (const n of nodes) {
        if (n) { n.parentElement = el; el.children.push(n); }
      }
    },
    insertBefore(node) {
      node.parentElement = el;
      el.children.push(node);
    },
    replaceChildren(...nodes) {
      el.children = [];
      el.append(...nodes);
    },
    remove() {
      if (el.parentElement) {
        el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
        el.parentElement = null;
      }
    },
    querySelector(sel) {
      if (sel === ".ggpp-cls-icon") return el.children.find((c) => c.className.includes("ggpp-cls-icon")) ?? null;
      return null;
    },
    querySelectorAll() { return []; },
  };
  return el;
}

function makeRow(id, getSpinning) {
  const markHost = makeEl("div", "hovered-trailing-content");
  const spinnerEl = {
    closest: () => null,
    getAttribute: (k) => (k === "data-mat-icon-name" ? "progress_activity" : ""),
    getBoundingClientRect: () => ({ width: 16, height: 16 }),
    classList: { contains: () => false },
    children: [],
  };
  return {
    id,
    markHost,
    querySelector(sel) {
      if (sel === "a") return { href: "https://gemini.google.com/app/" + id };
      if (sel === ".ggpp-cls") return markHost.children.find((c) => c.className.includes("ggpp-cls")) ?? null;
      if (sel === ".hovered-trailing-content") return markHost;
      return null;
    },
    querySelectorAll(sel) {
      if (getSpinning() && (sel.includes("progress_activity") || sel.includes("progressbar"))) return [spinnerEl];
      return [];
    },
  };
}

let generating = true;
let rowASpinning = false;
let rowBSpinning = true;
const rowA = makeRow("aaaa1111", () => rowASpinning);
const rowB = makeRow("bbbb2222", () => rowBSpinning);

globalThis.document = {
  hidden: true,
  createElement: (tag) => makeEl(tag),
  createTextNode: (t) => String(t),
  addEventListener() {},
  querySelectorAll: () => [],
};

const listeners = new Map();
const gemini = {
  SEL: { conversationRow: ".row", conversationLink: "a" },
  route: () => ({ conversationId: "aaaa1111" }),
  isGenerating: () => generating,
  qa: (sel) => (sel === ".row" ? [rowA, rowB] : []),
  watch: () => () => {},
};

const ctx = {
  signal: new AbortController().signal,
  css() {},
  cleanup() {},
  setInterval() { return 1; },
  use: (id) => (id === "gemini" ? gemini : {}),
  on(ev, fn) { listeners.set(ev, fn); },
};

const mod = await import(pathToFileURL(target).href);
mod.default.start(ctx);

// 1) Active chat aaaa1111 gets premature response-end while generating === true -> must stay live.
listeners.get("gemini:response-start")({ conversationId: "aaaa1111", title: "A", hidden: true });
listeners.get("gemini:response-end")({ conversationId: "aaaa1111", title: "A", hidden: true });
const stateAWhileGenerating = rowA.querySelector(".ggpp-cls")?.dataset.s ?? null;

// 2) Once generating === false, response-end flips aaaa1111 to done (tab hidden).
generating = false;
listeners.get("gemini:response-end")({ conversationId: "aaaa1111", title: "A", hidden: true });
const stateAAfterComplete = rowA.querySelector(".ggpp-cls")?.dataset.s ?? null;

// 3) Background chat bbbb2222 gets premature response-elsewhere while its sidebar row still spins -> stays live (not done).
listeners.get("gemini:response-elsewhere")({ conversationId: "bbbb2222", title: "B", hidden: false });
// Spinner hides our mark while spinning; turn off spinner without another event and check if it stayed live (not done).
rowBSpinning = false;
listeners.get("gemini:route")(); // triggers paint via status check or let's trigger response-start/paint
// Wait: route didn't change aaaa1111; trigger response-elsewhere only after spinner cleared to verify done transition:
const stateBBeforeFinalElsewhere = rowB.querySelector(".ggpp-cls")?.dataset.s ?? null;
listeners.get("gemini:response-elsewhere")({ conversationId: "bbbb2222", title: "B", hidden: false });
const stateBAfterFinalElsewhere = rowB.querySelector(".ggpp-cls")?.dataset.s ?? null;

console.log(JSON.stringify({
  stateAWhileGenerating,
  stateAAfterComplete,
  stateBBeforeFinalElsewhere,
  stateBAfterFinalElsewhere,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(HERE, "../../../.."),
      env: { ...process.env, CHAT_LIST_STATUS_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.stateAWhileGenerating).toBe("live");
    expect(out.stateAAfterComplete).toBe("done");
    expect(out.stateBBeforeFinalElsewhere).toBe("live");
    expect(out.stateBAfterFinalElsewhere).toBe("done");
  });
});

describe("chatListStatus native progress_activity glyph", () => {
  test("renders Gemini native Luminous Symbols progress_activity ligature instead of hand-drawn SVG arc", () => {
    const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    expect(src).toContain('fonticon", "progress_activity"');
    expect(src).toContain('font-family: "Luminous Symbols", "Google Symbols"');
    expect(src).toContain('content: attr(fonticon)');
    expect(src).not.toContain('M12 3a9 9 0 1 1-9 9');
  });

  test("Neon Island UI red flag inside a[href] and .lumi-symbols outlined_flag hide GG++ status mark", () => {
    const redFlagInLink = fakeEl({
      visible: true,
      kind: "svg",
      tagName: "SVG",
      attrs: { stroke: "#ef4444" },
      box: { left: 238, right: 254, width: 16, height: 16 },
      closest: (s: string) => (s.includes("a[href]") ? {} : null),
    });
    expect(rowHasNativeFlag(fakeRow([redFlagInLink]))).toBe(true);
    expect(rowHasNativeStatusChrome(fakeRow([redFlagInLink]))).toBe(true);

    const lumiFlag = fakeEl({
      visible: true,
      kind: "flag",
      tagName: "SPAN",
      className: "lumi-symbols",
      attrs: { fonticon: "outlined_flag", text: "outlined_flag" },
      closest: (s: string) => (s.includes("a[href]") ? {} : null),
    });
    expect(rowHasNativeFlag(fakeRow([lumiFlag]))).toBe(true);
    expect(rowHasNativeStatusChrome(fakeRow([lumiFlag]))).toBe(true);
  });

  test("normalizes c_ vs bare hex conversation IDs and upgrades premature blue done dot to live while active chat is generating", () => {
    const target = resolve(HERE, "index.ts");
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.CHAT_LIST_STATUS_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

function makeEl(tag, cls = "") {
  const el = {
    tagName: tag.toUpperCase(),
    className: cls,
    dataset: {},
    attrs: {},
    textContent: "",
    children: [],
    parentElement: null,
    classList: { contains: (c) => el.className.split(/\s+/).includes(c) },
    setAttribute(k, v) { el.attrs[k] = v; if (k === "class") el.className = String(v); },
    getAttribute(k) { return el.attrs[k] ?? null; },
    hasAttribute(k) { return el.attrs[k] !== undefined; },
    removeAttribute(k) { delete el.attrs[k]; },
    get firstChild() { return el.children[0] ?? null; },
    append(...nodes) { for (const n of nodes) if (n) { n.parentElement = el; el.children.push(n); } },
    insertBefore(node) { node.parentElement = el; el.children.push(node); },
    replaceChildren(...nodes) { el.children = []; el.append(...nodes); },
    remove() {
      if (el.parentElement) {
        el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
        el.parentElement = null;
      }
    },
    querySelector(sel) {
      if (sel === ".ggpp-cls-icon") return el.children.find((c) => c.className.includes("ggpp-cls-icon")) ?? null;
      return null;
    },
    querySelectorAll() { return []; },
  };
  return el;
}

const markHost = makeEl("div", "hovered-trailing-content");
const row = {
  getAttribute: (k) => (k === "data-conversation-id" ? "c_deadbeef1234" : null),
  querySelector(sel) {
    if (sel === "a") return { getAttribute: () => "/app/deadbeef1234", href: "https://gemini.google.com/app/deadbeef1234" };
    if (sel === ".ggpp-cls") return markHost.children.find((c) => c.className.includes("ggpp-cls")) ?? null;
    if (sel === ".hovered-trailing-content") return markHost;
    return null;
  },
  querySelectorAll: () => [],
};

let generating = false;
globalThis.document = {
  hidden: true,
  createElement: (tag) => makeEl(tag),
  createTextNode: (t) => String(t),
  addEventListener() {},
  querySelectorAll: () => [],
};

const listeners = new Map();
const gemini = {
  SEL: { conversationRow: ".row", conversationLink: "a" },
  route: () => ({ conversationId: "deadbeef1234" }),
  isGenerating: () => generating,
  qa: (sel) => (sel === ".row" ? [row] : []),
  watch: () => () => {},
};
const ctx = {
  signal: new AbortController().signal,
  css() {},
  cleanup() {},
  setInterval() { return 1; },
  use: (id) => (id === "gemini" ? gemini : {}),
  on(ev, fn) { listeners.set(ev, fn); },
};

const mod = await import(pathToFileURL(target).href);
mod.default.start(ctx);

// Background event arrives with "c_" prefix while route has bare hex -> must normalize to same key and NOT stick as "done" once foregrounded & generating!
listeners.get("gemini:response-elsewhere")({ conversationId: "c_deadbeef1234", title: "T", hidden: true });
const whileHiddenDone = row.querySelector(".ggpp-cls")?.dataset.s ?? null;

// User foregrounds chat while thinking/replying is active -> paint immediately flips blue dot to live spinner!
globalThis.document.hidden = false;
generating = true;
listeners.get("gemini:stream-start")({ conversationId: "c_deadbeef1234", title: "T", hidden: false });
const whileForegroundGenerating = row.querySelector(".ggpp-cls")?.dataset.s ?? null;

console.log(JSON.stringify({ whileHiddenDone, whileForegroundGenerating }));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(HERE, "../../../.."),
      env: { ...process.env, CHAT_LIST_STATUS_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.whileHiddenDone).toBe("done");
    expect(out.whileForegroundGenerating).toBe("live");
  });

  test("active generating conversation overrides stale red flag with live spinner and restores flag yield once idle", () => {
    const target = fileURLToPath(new URL("./index.ts", import.meta.url));
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.CHAT_LIST_STATUS_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

globalThis.getComputedStyle = () => ({
  visibility: "visible",
  display: "block",
  opacity: "1",
  animationName: "none",
  borderRadius: "0px",
  borderTopWidth: "0px",
});

function makeEl(tag, cls = "") {
  const el = {
    isConnected: true,
    tagName: tag.toUpperCase(),
    className: cls,
    dataset: {},
    attrs: {},
    textContent: "",
    outerHTML: "",
    children: [],
    parentElement: null,
    classList: { contains: (c) => el.className.split(/\s+/).includes(c) },
    setAttribute(k, v) { el.attrs[k] = String(v); if (k === "class") el.className = String(v); },
    getAttribute(k) { return el.attrs[k] ?? null; },
    hasAttribute(k) { return el.attrs[k] !== undefined; },
    removeAttribute(k) { delete el.attrs[k]; },
    getBoundingClientRect: () => ({ width: 16, height: 16, left: 228, right: 244, top: 12, bottom: 28 }),
    closest: () => null,
    get firstChild() { return el.children[0] ?? null; },
    append(...nodes) { for (const n of nodes) if (n) { n.parentElement = el; el.children.push(n); } },
    insertBefore(node) { node.parentElement = el; el.children.push(node); },
    replaceChildren(...nodes) { el.children = []; el.append(...nodes); },
    remove() {
      if (el.parentElement) {
        el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
        el.parentElement = null;
      }
    },
    querySelector(sel) {
      if (sel === ".ggpp-cls-icon") return el.children.find((c) => c.className.includes("ggpp-cls-icon")) ?? null;
      return null;
    },
    querySelectorAll() { return []; },
  };
  return el;
}

const staleFlagSvg = makeEl("svg");
staleFlagSvg.setAttribute("stroke", "#ef4444");
staleFlagSvg.outerHTML = '<svg stroke="#ef4444" viewBox="0 0 24 24"><path d="M5 21V4h9l.4 2H20v10h-7l-.4-2H7v7H5Z"/></svg>';

const markHost = makeEl("div", "hovered-trailing-content");
const rowAttrs = { "data-conversation-id": "59494382380aff50" };
const row = {
  childElementCount: 2,
  setAttribute(k, v) { rowAttrs[k] = String(v); },
  getAttribute(k) { return rowAttrs[k] ?? null; },
  hasAttribute(k) { return rowAttrs[k] !== undefined; },
  removeAttribute(k) { delete rowAttrs[k]; },
  getBoundingClientRect: () => ({ width: 260, height: 40, left: 0, right: 260, top: 0, bottom: 40 }),
  querySelector(sel) {
    if (sel.includes("a[href")) return { getAttribute: () => "/app/59494382380aff50", href: "https://gemini.google.com/app/59494382380aff50" };
    if (sel === ".ggpp-cls") return markHost.children.find((c) => c.className.includes("ggpp-cls")) ?? null;
    if (sel === ".hovered-trailing-content") return markHost;
    return null;
  },
  querySelectorAll(sel) {
    if (sel === "[data-ggpp-cls-stale-flag]") return staleFlagSvg.hasAttribute("data-ggpp-cls-stale-flag") ? [staleFlagSvg] : [];
    if (sel.startsWith("svg, mat-icon")) return [staleFlagSvg];
    return [];
  },
};

let generating = false;
globalThis.document = {
  hidden: false,
  createElement: (tag) => makeEl(tag),
  createTextNode: (t) => String(t),
  addEventListener() {},
  querySelectorAll: () => [],
};

const listeners = new Map();
const gemini = {
  SEL: { conversationRow: ".row", conversationLink: "a[href*='/app/']" },
  route: () => ({ conversationId: "59494382380aff50" }),
  isGenerating: () => generating,
  qa: (sel) => (sel === ".row" ? [row] : []),
  watch: () => () => {},
};
const ctx = {
  signal: new AbortController().signal,
  css() {},
  cleanup() {},
  setInterval() { return 1; },
  use: (id) => (id === "gemini" ? gemini : {}),
  on(ev, fn) { listeners.set(ev, fn); },
};

const mod = await import(pathToFileURL(target).href);
mod.default.start(ctx);

// 1. Background completion when tab hidden on a flagged row: static "done" dot yields to native red flag!
globalThis.document.hidden = true;
listeners.get("gemini:response-elsewhere")({ conversationId: "59494382380aff50", title: "Zen侧边栏", hidden: true });
const doneWithFlag = row.querySelector(".ggpp-cls")?.dataset.s ?? null;
const liveAttrWhenDone = row.getAttribute("data-ggpp-cls-live");

// 2. Active turn starts generating (gemini:generating(true) fires immediately without waiting 500ms):
//    Live spinner MUST render even though stale red flag is still present, and stale flag is marked!
globalThis.document.hidden = false;
generating = true;
listeners.get("gemini:generating")(true);
const liveWithFlag = row.querySelector(".ggpp-cls")?.dataset.s ?? null;
const liveAttrWhenGenerating = row.getAttribute("data-ggpp-cls-live");
const staleFlagMarked = staleFlagSvg.getAttribute("data-ggpp-cls-stale-flag");

// 3. Generation finishes (gemini:generating(false)): live spinner & stale-flag suppression cleanly clear!
generating = false;
listeners.get("gemini:generating")(false);
const afterStopMark = row.querySelector(".ggpp-cls")?.dataset.s ?? null;
const liveAttrAfterStop = row.getAttribute("data-ggpp-cls-live");
const staleFlagAfterStop = staleFlagSvg.getAttribute("data-ggpp-cls-stale-flag");

console.log(JSON.stringify({
  doneWithFlag,
  liveAttrWhenDone,
  liveWithFlag,
  liveAttrWhenGenerating,
  staleFlagMarked,
  afterStopMark,
  liveAttrAfterStop,
  staleFlagAfterStop,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(HERE, "../../../.."),
      env: { ...process.env, CHAT_LIST_STATUS_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.doneWithFlag).toBeNull();
    expect(out.liveAttrWhenDone).toBeNull();
    expect(out.liveWithFlag).toBe("live");
    expect(out.liveAttrWhenGenerating).toBe("1");
    expect(out.staleFlagMarked).toBe("1");
    expect(out.afterStopMark).toBeNull();
    expect(out.liveAttrAfterStop).toBeNull();
    expect(out.staleFlagAfterStop).toBeNull();
  });

  test("reconciles stale background live spinner when native unread blue dot appears or Relay returns idle", () => {
    const target = resolve(HERE, "index.ts");
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
const target = process.env.CHAT_LIST_STATUS_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

function makeEl(tag, extra = {}) {
  const attrs = { ...(extra.attrs || {}) };
  const children = [];
  const el = {
    tagName: tag.toUpperCase(),
    className: extra.className || "",
    textContent: "",
    isConnected: true,
    dataset: {},
    style: {},
    children,
    parentElement: null,
    classList: { contains: (c) => el.className.split(/\s+/).includes(c) },
    setAttribute(k, v) { attrs[k] = String(v); if (k === "class") el.className = String(v); },
    getAttribute(k) { return attrs[k] ?? null; },
    hasAttribute(k) { return attrs[k] !== undefined; },
    removeAttribute(k) { delete attrs[k]; },
    matches(sel) {
      if (sel.includes("unread")) return el.className.includes("unread");
      return false;
    },
    closest() { return null; },
    getBoundingClientRect: () => extra.box || { width: 8, height: 8, left: 244, right: 252, top: 16, bottom: 24 },
    getClientRects: () => [extra.box || { width: 8, height: 8, left: 244, right: 252, top: 16, bottom: 24 }],
    append(...nodes) {
      for (const n of nodes) {
        if (typeof n === "object" && n) {
          n.parentElement = el;
          children.push(n);
        }
      }
    },
    insertBefore(n, ref) {
      if (n.parentElement) n.remove();
      n.parentElement = el;
      const idx = ref ? children.indexOf(ref) : -1;
      if (idx >= 0) children.splice(idx, 0, n);
      else children.push(n);
      return n;
    },
    replaceChildren(...nodes) {
      children.length = 0;
      el.append(...nodes);
    },
    remove() {
      if (!el.parentElement) return;
      const idx = el.parentElement.children.indexOf(el);
      if (idx >= 0) el.parentElement.children.splice(idx, 1);
      el.parentElement = null;
    },
    querySelector(sel) {
      if (sel === ".ggpp-cls") return children.find((c) => c.className.includes("ggpp-cls")) ?? null;
      return null;
    },
    querySelectorAll() { return []; },
  };
  return el;
}

let showNativeBlueDot = false;
let relayConvState = "CLIENT_CONVERSATION_STATE_RUNNING";
const blueDot = makeEl("span", {
  className: "x1a2b3c",
  box: { width: 8, height: 8, left: 244, right: 252, top: 16, bottom: 24 },
});

globalThis.getComputedStyle = (el) => {
  if (el === blueDot) {
    return {
      display: "block",
      visibility: "visible",
      opacity: "1",
      borderRadius: "50%",
      backgroundColor: "rgb(49, 134, 255)",
      color: "rgb(49, 134, 255)",
    };
  }
  return { display: "block", visibility: "visible", opacity: "1", borderRadius: "0px", backgroundColor: "transparent", color: "inherit" };
};

const markHost = makeEl("div", { className: "hovered-trailing-content", box: { width: 24, height: 24, left: 236, right: 260, top: 8, bottom: 32 } });
const rowAttrs = { "data-conversation-id": "bbbb222233334444" };
const relayEnv = {
  getStore: () => ({
    getSource: () => ({
      get: (id) => (id === "conv_b" ? { clientIsPending: false, conversationState: relayConvState } : null),
    }),
  }),
};
const rowB = {
  childElementCount: 2,
  setAttribute(k, v) { rowAttrs[k] = String(v); },
  getAttribute(k) { return rowAttrs[k] ?? null; },
  hasAttribute(k) { return rowAttrs[k] !== undefined; },
  removeAttribute(k) { delete rowAttrs[k]; },
  getBoundingClientRect: () => ({ width: 260, height: 40, left: 0, right: 260, top: 0, bottom: 40 }),
  querySelector(sel) {
    if (sel.includes("a[href")) return { getAttribute: () => "/app/bbbb222233334444", href: "https://gemini.google.com/app/bbbb222233334444" };
    if (sel === ".ggpp-cls") return markHost.children.find((c) => c.className.includes("ggpp-cls")) ?? null;
    if (sel === ".hovered-trailing-content") return markHost;
    return null;
  },
  querySelectorAll(sel) {
    if (showNativeBlueDot && (sel === "span, div, i" || sel.includes("span"))) return [blueDot];
    return [];
  },
  __reactFiber$row: {
    memoizedProps: { conversation: { __id: "conv_b" } },
    return: { memoizedProps: { value: { environment: relayEnv } }, return: null },
  },
};

globalThis.document = {
  hidden: false,
  createElement: (tag) => makeEl(tag),
  createTextNode: (t) => String(t),
  addEventListener() {},
  querySelectorAll: () => [],
};

const listeners = new Map();
const gemini = {
  SEL: { conversationRow: ".row", conversationLink: "a[href*='/app/']" },
  route: () => ({ conversationId: "aaaa111122223333" }),
  isGenerating: () => false,
  qa: (sel) => (sel === ".row" ? [rowB] : []),
  watch: () => () => {},
};
const ctx = {
  signal: new AbortController().signal,
  css() {},
  cleanup() {},
  setInterval() { return 1; },
  use: (id) => (id === "gemini" ? gemini : {}),
  on(ev, fn) { listeners.set(ev, fn); },
};

const mod = await import(pathToFileURL(target).href);
mod.default.start(ctx);

// 1. Background chat marked live by non-Relay event (response-left)
listeners.get("gemini:response-left")({ conversationId: "bbbb222233334444" });
const liveBeforeFinish = rowB.querySelector(".ggpp-cls")?.dataset.s ?? null;

// 2. Reply finishes and native StyleX blue unread dot appears (even if Relay state is still stale RUNNING!)
showNativeBlueDot = true;
listeners.get("gemini:generating")(false);
const markWhenBlueDotShown = rowB.querySelector(".ggpp-cls")?.dataset.s ?? null;
const liveAttrWhenBlueDotShown = rowB.getAttribute("data-ggpp-cls-live");

// 3. Another non-Relay live chat without native dot: once Relay transitions to idle, live -> done!
showNativeBlueDot = false;
listeners.get("gemini:response-left")({ conversationId: "bbbb222233334444" });
relayConvState = "CLIENT_CONVERSATION_STATE_IDLE";
listeners.get("gemini:generating")(false);
const stateAfterRelayIdle = rowB.querySelector(".ggpp-cls")?.dataset.s ?? null;

console.log(JSON.stringify({
  liveBeforeFinish,
  markWhenBlueDotShown,
  liveAttrWhenBlueDotShown,
  stateAfterRelayIdle,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(HERE, "../../../.."),
      env: { ...process.env, CHAT_LIST_STATUS_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.liveBeforeFinish).toBe("live");
    expect(out.markWhenBlueDotShown).toBeNull();
    expect(out.liveAttrWhenBlueDotShown).toBeNull();
    expect(out.stateAfterRelayIdle).toBe("done");
  });

  test("CSS reveals stationary-hovered 3-dot actions-menu-button and .ggpp-cls-menu-btn (including pending/streaming rows) while hiding overlapping right-slot badges and protecting .ggpp-sb-check, inline rename, and collapsed 52px rail", () => {
    const src = readFileSync(resolve(HERE, "index.ts"), "utf8");
    expect(src).toContain("[data-test-id='actions-menu-button']");
    expect(src).toContain(".ggpp-cls-menu-btn");
    expect(src).not.toContain(":not([data-pending='true'])");
    expect(src).not.toContain("[data-sidenav-island-root] > *");
    expect(src).toContain("[style*='--x-width'] > :where(:not(button):not([data-ggpp-cls-has-btn='1']))");
    expect(src).toContain("visibility: hidden !important; pointer-events: none !important;");
    expect(src).toContain(":where(:not([data-ggpp-cls-editing='1']))");
    expect(src).not.toContain(":not(:has(input:not(.ggpp-sb-check), textarea, [contenteditable='true']))");
    expect(src).toContain(":is([data-collapsed='true'], [data-ggpp-sidenav-collapsed='1'])");
    expect(src).toContain("getResolvedStatus");
  });

  test("mounts fallback .ggpp-cls-menu-btn when Neon Island unmounts actions-menu-button during clientIsPending streaming, dispatches native ConversationActionDialogsHost actions, and yields once native actions-menu-button remounts", () => {
    const target = resolve(HERE, "index.ts");
    const driver = `
import { mock } from "bun:test";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const target = process.env.CHAT_LIST_STATUS_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin: (p) => p,
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => [String(name)] }),
}));

function makeDomNode(tag, attrsInit = {}) {
  const attrs = { ...attrsInit };
  const children = [];
  const listeners = new Map();
  let ownText = "";
  const node = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    className: attrs.class || "",
    get textContent() {
      return ownText + children.map((c) => c.textContent ?? "").join("");
    },
    set textContent(v) {
      ownText = String(v ?? "");
      for (const c of children) c.parentElement = null;
      children.length = 0;
    },
    isConnected: true,
    dataset: {},
    style: {},
    children,
    parentElement: null,
    classList: { contains: (c) => String(node.className || "").split(/\\s+/).includes(c) },
    setAttribute(k, v) {
      attrs[k] = String(v);
      if (k === "class") node.className = String(v);
    },
    getAttribute(k) { return attrs[k] ?? null; },
    hasAttribute(k) { return attrs[k] !== undefined; },
    removeAttribute(k) { delete attrs[k]; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    click() {
      const fns = listeners.get("click") || [];
      for (const fn of fns) fn({ type: "click", target: node, preventDefault() {}, stopPropagation() {} });
    },
    matches(sel) {
      if (sel.includes(".ggpp-cls-menu-btn") && node.classList.contains("ggpp-cls-menu-btn")) return true;
      if (sel.includes(".ggpp-cls") && node.classList.contains("ggpp-cls")) return true;
      return false;
    },
    closest(sel) {
      let cur = node;
      while (cur) {
        if (sel.includes(".ggpp-cls-menu-btn") && cur.classList?.contains("ggpp-cls-menu-btn")) return cur;
        if (sel.includes(".ggpp-cls") && cur.classList?.contains("ggpp-cls")) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    getBoundingClientRect: () => ({ width: 24, height: 24, left: 232, right: 256, top: 4, bottom: 28 }),
    getClientRects: () => [{ width: 24, height: 24, left: 232, right: 256, top: 4, bottom: 28 }],
    append(...nodes) {
      for (const n of nodes) {
        if (typeof n === "string") {
          ownText += n;
        } else if (n && typeof n === "object") {
          if (n.parentElement) n.remove?.();
          n.parentElement = node;
          children.push(n);
        }
      }
    },
    insertBefore(n, ref) {
      if (n.parentElement) n.remove?.();
      n.parentElement = node;
      const idx = ref ? children.indexOf(ref) : -1;
      if (idx >= 0) children.splice(idx, 0, n);
      else children.push(n);
      return n;
    },
    replaceChildren(...nodes) {
      for (const c of children) c.parentElement = null;
      children.length = 0;
      ownText = "";
      node.append(...nodes);
    },
    remove() {
      if (!node.parentElement) return;
      const idx = node.parentElement.children.indexOf(node);
      if (idx >= 0) node.parentElement.children.splice(idx, 1);
      node.parentElement = null;
    },
    querySelectorAll(sel) {
      const out = [];
      const visit = (cur) => {
        for (const c of cur.children || []) {
          if (matchesSimple(c, sel)) out.push(c);
          visit(c);
        }
      };
      visit(node);
      return out;
    },
    querySelector(sel) {
      return node.querySelectorAll(sel)[0] ?? null;
    },
  };
  return node;
}

function matchesSimple(el, sel) {
  if (sel === ".ggpp-cls") return el.classList?.contains("ggpp-cls");
  if (sel === ".ggpp-cls-menu-btn") return el.classList?.contains("ggpp-cls-menu-btn");
  if (sel === ".ggpp-cls-icon") return el.classList?.contains("ggpp-cls-icon");
  if (sel === ".ggpp-cls-native-menu") return el.classList?.contains("ggpp-cls-native-menu");
  if (sel === ".ggpp-cls-lumi-icon") return el.classList?.contains("ggpp-cls-lumi-icon");
  if (sel.includes("[style*='--x-insetInlineEnd'] > [style*='--x-width']")) {
    return (el.getAttribute("style") || "").includes("--x-width") && (el.parentElement?.getAttribute("style") || "").includes("--x-insetInlineEnd");
  }
  if (sel.includes("actions-menu-button") && (el.getAttribute("data-test-id") === "actions-menu-button" || el.getAttribute("data-testid") === "actions-menu-button")) {
    return true;
  }
  if (sel.includes("conversation-title") && el.getAttribute("data-test-id") === "conversation-title") return true;
  if (sel === "[data-conversation-id]" && el.hasAttribute("data-conversation-id")) return true;
  if (sel.includes("a[data-conversation-id]") && el.tagName === "A" && el.hasAttribute("data-conversation-id")) return true;
  if (sel === "[role='menuitem']") return el.getAttribute("role") === "menuitem";
  if (sel === "[role='menu']") return el.getAttribute("role") === "menu";
  return false;
}

globalThis.getComputedStyle = () => ({
  display: "flex",
  visibility: "visible",
  opacity: "1",
  borderRadius: "0px",
  backgroundColor: "transparent",
  color: "inherit",
});

const body = makeDomNode("body");
globalThis.document = {
  hidden: false,
  body,
  documentElement: { getAttribute: (k) => (k === "lang" ? "zh-CN" : null) },
  createElement: (tag) => makeDomNode(tag),
  createElementNS: (_ns, tag) => makeDomNode(tag),
  createTextNode: (t) => String(t),
  addEventListener() {},
  querySelector: (sel) => body.querySelector(sel),
  querySelectorAll: (sel) => body.querySelectorAll(sel),
};

const dialogCalls = [];
const dialogsLauncher = {
  openShareDialog: (p) => dialogCalls.push(["share", p.conversationId, p.displayTitle]),
  openRenameDialog: (p) => dialogCalls.push(["rename", p.conversationId, p.displayTitle]),
  openNotebookDialog: (p) => dialogCalls.push(["notebook", p.conversationId]),
  openDeleteDialog: (p) => dialogCalls.push(["delete", p.conversationId, p.displayTitle]),
};

let pendingA = true;
let pendingB = true;
const recA = { conversationId: "c_1111222233334444", title: "Zen Browser 侧边栏", pinned: false, get clientIsPending() { return pendingA; }, conversationState: "CLIENT_CONVERSATION_STATE_RUNNING" };
const recB = { conversationId: "c_5555666677778888", title: "汇喜订单 流程梳理", pinned: false, get clientIsPending() { return pendingB; }, conversationState: null };
const relayEnv = {
  getStore: () => ({
    getSource: () => ({
      get: (id) => {
        if (id === "conv_a") return recA;
        if (id === "conv_b") return recB;
        return null;
      },
    }),
  }),
};

// Row A: Bug 1 state (clientIsPending: true + RUNNING -> has --x-width slot, no native actions-menu-button)
const rowA = makeDomNode("div", { "data-test-id": "conversation" });
const linkA = makeDomNode("a", { "data-conversation-id": "c_1111222233334444", href: "/app/1111222233334444" });
const titleA = makeDomNode("span", { "data-test-id": "conversation-title" });
titleA.textContent = "Zen Browser 侧边栏";
linkA.append(titleA);
const insetA = makeDomNode("div", { style: "--x-insetInlineEnd: 4px;" });
const slotA = makeDomNode("div", { style: "--x-width: 24px;" });
insetA.append(slotA);
rowA.append(linkA, insetA);
rowA.__reactFiber$test = {
  memoizedProps: { badgeLabel: "In progress" },
  return: {
    memoizedProps: { conversation: { __id: "conv_a", conversationId: "c_1111222233334444" }, notebooks: [{ id: "nb1" }] },
    dependencies: {
      firstContext: {
        memoizedValue: { environment: relayEnv },
        next: { memoizedValue: dialogsLauncher, next: null },
      },
    },
    return: null,
  },
};

// Row B: Bug 2 state (clientIsPending: true + conversationState: null -> no --x-width slot, no native actions-menu-button, only .ggpp-cls)
const rowB = makeDomNode("div", { "data-test-id": "conversation" });
const linkB = makeDomNode("a", { "data-conversation-id": "c_5555666677778888", href: "/app/5555666677778888" });
const titleB = makeDomNode("span", { "data-test-id": "conversation-title" });
titleB.textContent = "汇喜订单 流程梳理";
linkB.append(titleB);
rowB.append(linkB);
rowB.__reactFiber$test = {
  memoizedProps: {},
  return: {
    memoizedProps: { conversation: { __id: "conv_b", conversationId: "c_5555666677778888" }, notebooks: [] },
    dependencies: {
      firstContext: {
        memoizedValue: { environment: relayEnv },
        next: { memoizedValue: dialogsLauncher, next: null },
      },
    },
    return: null,
  },
};
body.append(rowA, rowB);

const events = new Map();
const gemini = {
  SEL: {
    conversationRow: "[data-test-id='conversation']",
    conversationLink: "a[data-conversation-id]",
    conversationTitle: "[data-test-id='conversation-title']",
    conversationMenuButton: "[data-test-id='conversation-actions-menu-icon-button']",
  },
  route: () => ({ conversationId: "1111222233334444" }),
  isGenerating: () => true,
  qa: () => [rowA, rowB],
  q: () => null,
  watch: () => () => {},
};
const ctx = {
  signal: new AbortController().signal,
  css() {},
  cleanup() {},
  setInterval() { return 1; },
  use: (id) => (id === "gemini" ? gemini : {}),
  on(ev, fn) { events.set(ev, fn); },
};

const mod = await import(pathToFileURL(target).href);
mod.default.start(ctx);
events.get("gemini:generating")(true);

const btnA = rowA.querySelector(".ggpp-cls-menu-btn");
const btnAInSlot = btnA?.parentElement === slotA;
const btnB = rowB.querySelector(".ggpp-cls-menu-btn");
const btnBOnRow = btnB?.parentElement === rowB;
const rowBClsState = rowB.querySelector(".ggpp-cls")?.dataset.s ?? null;

// Click fallback 3-dot button on Row A -> opens menu -> click Rename
btnA.click();
const expandedWhileOpen = btnA.getAttribute("aria-expanded");
const menuPanelA = body.querySelector(".ggpp-cls-native-menu");
const btnAIconFont = btnA.querySelector(".ggpp-cls-lumi-icon")?.getAttribute("fonticon") ?? null;
const menuItems = body.querySelectorAll("[role='menuitem']");
const menuLabels = menuItems.map((m) => m.textContent);
const menuIcons = menuItems.map((m) => m.querySelector(".ggpp-cls-lumi-icon")?.getAttribute("fonticon"));
const deleteHasTestId = menuItems.some((m) => m.getAttribute("data-test-id") === "delete-button");
const renameItem = menuItems.find((m) => m.textContent === "重命名");
renameItem.click();
const expandedAfterClick = btnA.getAttribute("aria-expanded");

// Click fallback 3-dot button on Row B (standard 5-item menu without notebooks) -> test Pin + Mark as unread + Delete
btnB.click();
const menuLabelsB = body.querySelectorAll("[role='menuitem']").map((m) => m.textContent);
const menuIconsB = body.querySelectorAll("[role='menuitem']").map((m) => m.querySelector(".ggpp-cls-lumi-icon")?.getAttribute("fonticon"));
const pinItemB = body.querySelectorAll("[role='menuitem']").find((m) => m.textContent === "置顶");
pinItemB.click();
// Re-open Row B menu -> Pin should now read "取消置顶" (unpin) and click "标为未读"
btnB.click();
const menuLabelsBAfterPin = body.querySelectorAll("[role='menuitem']").map((m) => m.textContent);
const menuIconsBAfterPin = body.querySelectorAll("[role='menuitem']").map((m) => m.querySelector(".ggpp-cls-lumi-icon")?.getAttribute("fonticon"));
const unreadItemB = body.querySelectorAll("[role='menuitem']").find((m) => m.textContent === "标为未读");
unreadItemB.click();
// Re-open Row B menu -> Unread should now read "标为已读" (mark_chat_read) -> click Delete
btnB.click();
const menuLabelsBAfterUnread = body.querySelectorAll("[role='menuitem']").map((m) => m.textContent);
const menuIconsBAfterUnread = body.querySelectorAll("[role='menuitem']").map((m) => m.querySelector(".ggpp-cls-lumi-icon")?.getAttribute("fonticon"));
const deleteItemB = body.querySelectorAll("[role='menuitem']").find((m) => m.textContent === "删除");
deleteItemB.click();

// Now simulate stream completion: Neon Island remounts native actions-menu-button on Row A
pendingA = false;
const nativeBtnA = makeDomNode("button", { "data-test-id": "actions-menu-button", "aria-haspopup": "menu" });
slotA.append(nativeBtnA);
events.get("gemini:generating")(false);
const btnAAfterNativeRemount = rowA.querySelector(".ggpp-cls-menu-btn");

console.log(JSON.stringify({
  btnAInSlot,
  btnAAria: btnA?.getAttribute("aria-label"),
  btnBOnRow,
  rowBClsState,
  expandedWhileOpen,
  hasNativeMenuPanel: Boolean(menuPanelA),
  btnAIconFont,
  menuLabels,
  menuIcons,
  menuLabelsB,
  menuIconsB,
  menuLabelsBAfterPin,
  menuIconsBAfterPin,
  menuLabelsBAfterUnread,
  menuIconsBAfterUnread,
  deleteHasTestId,
  expandedAfterClick,
  dialogCalls,
  btnAAfterNativeRemountExists: Boolean(btnAAfterNativeRemount),
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(HERE, "../../../.."),
      env: { ...process.env, CHAT_LIST_STATUS_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.btnAInSlot).toBe(true);
    expect(out.btnAAria).toBe("“Zen Browser 侧边栏”的更多选项");
    expect(out.btnBOnRow).toBe(true);
    expect(out.rowBClsState).toBe("live");
    expect(out.expandedWhileOpen).toBe("true");
    expect(out.hasNativeMenuPanel).toBe(true);
    expect(out.btnAIconFont).toBe("more_vert");
    expect(out.menuLabels).toEqual(["分享", "置顶", "重命名", "标为未读", "添加到笔记本", "删除"]);
    expect(out.menuIcons).toEqual(["share_2", "push_pin", "edit", "mark_chat_unread", "notebook", "delete"]);
    expect(out.menuLabelsB).toEqual(["分享", "置顶", "重命名", "标为未读", "删除"]);
    expect(out.menuIconsB).toEqual(["share_2", "push_pin", "edit", "mark_chat_unread", "delete"]);
    expect(out.menuLabelsBAfterPin).toEqual(["分享", "取消置顶", "重命名", "标为未读", "删除"]);
    expect(out.menuIconsBAfterPin).toEqual(["share_2", "unpin", "edit", "mark_chat_unread", "delete"]);
    expect(out.menuLabelsBAfterUnread).toEqual(["分享", "取消置顶", "重命名", "标为已读", "删除"]);
    expect(out.menuIconsBAfterUnread).toEqual(["share_2", "unpin", "edit", "mark_chat_read", "delete"]);
    expect(out.deleteHasTestId).toBe(true);
    expect(out.expandedAfterClick).toBe("false");
    expect(out.dialogCalls).toEqual([
      ["rename", "c_1111222233334444", "Zen Browser 侧边栏"],
      ["delete", "c_5555666677778888", "汇喜订单 流程梳理"],
    ]);
    expect(out.btnAAfterNativeRemountExists).toBe(false);
  });

  test("waitMode aligns sidebar row badges and getResolvedStatus across subagent synthesis pauses (full default vs turn)", () => {
    const target = resolve(HERE, "index.ts");
    const driver = String.raw`
import { mock } from "bun:test";
import { resolve, dirname } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.CHAT_LIST_STATUS_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin: (p) => p,
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, name) => String(name) }),
}));

function makeEl(tag, opts = {}) {
  const attrs = {};
  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    className: opts.className ?? "",
    textContent: "",
    children: [],
    dataset: {},
    style: {},
    parentElement: null,
    classList: {
      contains: (c) => String(el.className || "").split(/\\s+/).includes(c),
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
      if (k === "class") el.className = String(v);
    },
    getAttribute(k) { return attrs[k] ?? null; },
    hasAttribute(k) { return attrs[k] !== undefined; },
    removeAttribute(k) { delete attrs[k]; },
    append(...kids) {
      for (const k of kids) {
        if (k && typeof k === "object") {
          k.parentElement = el;
          if (!el.children.includes(k)) el.children.push(k);
        }
      }
    },
    insertBefore(node) {
      el.append(node);
      return node;
    },
    replaceChildren(...kids) {
      for (const c of el.children) c.parentElement = null;
      el.children.length = 0;
      el.append(...kids);
    },
    remove() {
      if (el.parentElement) {
        const idx = el.parentElement.children.indexOf(el);
        if (idx >= 0) el.parentElement.children.splice(idx, 1);
        el.parentElement = null;
      }
    },
    querySelector(sel) {
      if (sel === ".ggpp-cls-icon") return el.children.find((c) => String(c.className || "").includes("ggpp-cls-icon")) ?? null;
      return null;
    },
    querySelectorAll: () => [],
    getBoundingClientRect: () => opts.box ?? { width: 16, height: 16, left: 240, right: 256, top: 12, bottom: 28 },
  };
  return el;
}

globalThis.getComputedStyle = () => ({
  display: "block",
  visibility: "visible",
  opacity: "1",
  borderRadius: "0px",
  backgroundColor: "transparent",
  color: "inherit",
});

let relayStateA = "CLIENT_CONVERSATION_STATE_IDLE";
let relayStateB = "CLIENT_CONVERSATION_STATE_IDLE";
const relayEnv = {
  getStore: () => ({
    getSource: () => ({
      get: (id) => {
        if (id === "conv_a") return { clientIsPending: false, conversationState: relayStateA };
        if (id === "conv_b") return { clientIsPending: false, conversationState: relayStateB };
        return null;
      },
    }),
  }),
};

function makeRow(convId, relayKey) {
  const host = makeEl("div", { className: "hovered-trailing-content", box: { width: 24, height: 24, left: 236, right: 260, top: 8, bottom: 32 } });
  const attrs = { "data-conversation-id": convId };
  return {
    childElementCount: 2,
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k] ?? null; },
    hasAttribute(k) { return attrs[k] !== undefined; },
    removeAttribute(k) { delete attrs[k]; },
    getBoundingClientRect: () => ({ width: 260, height: 40, left: 0, right: 260, top: 0, bottom: 40 }),
    querySelector(sel) {
      if (sel.includes("a[href")) return { getAttribute: () => "/app/" + convId, href: "https://gemini.google.com/app/" + convId };
      if (sel === ".ggpp-cls") return host.children.find((c) => String(c.className || "").includes("ggpp-cls")) ?? null;
      if (sel === ".hovered-trailing-content") return host;
      return null;
    },
    querySelectorAll: () => [],
    __reactFiber$row: {
      memoizedProps: { conversation: { __id: relayKey } },
      return: { memoizedProps: { value: { environment: relayEnv } }, return: null },
    },
  };
}

const rowA = makeRow("aaaa111122223333", "conv_a");
const rowB = makeRow("bbbb222233334444", "conv_b");

let docHidden = false;
globalThis.document = {
  get hidden() { return docHidden; },
  createElement: (tag) => makeEl(tag),
  createTextNode: (t) => String(t),
  addEventListener() {},
  querySelectorAll: () => [],
};

let generating = false;
let replyStreaming = false;
const awaitingByConv = new Map();
const listeners = new Map();
let providedApi = null;
const settings = { waitMode: "full" };

const gemini = {
  SEL: { conversationRow: ".row", conversationLink: "a[href*='/app/']", conversationTitle: ".title" },
  route: () => ({ conversationId: "aaaa111122223333" }),
  isGenerating: () => generating,
  isReplyStreaming: () => replyStreaming,
  isAwaitingSubagentSynthesis: (id) => Boolean(awaitingByConv.get(id ?? "aaaa111122223333")),
  qa: (sel) => (sel === ".row" ? [rowA, rowB] : []),
  watch: () => () => {},
};
const ctx = {
  settings,
  signal: new AbortController().signal,
  css() {},
  cleanup() {},
  setInterval() { return 1; },
  use: (id) => (id === "gemini" ? gemini : {}),
  provide(_id, api) { providedApi = api; },
  emit() {},
  on(ev, fn) { listeners.set(ev, fn); },
};

const mod = await import(pathToFileURL(target).href);
expectDefault: if (mod.default.settings?.waitMode?.default !== "full") throw new Error("waitMode default must be full");
mod.default.start(ctx);

// 1. Active chat in "full" mode: Turn 1a finishes (generating -> false), subagent synthesis hold is active
generating = true;
replyStreaming = true;
awaitingByConv.set("aaaa111122223333", true);
listeners.get("gemini:response-start")({ conversationId: "aaaa111122223333" });
generating = false;
replyStreaming = false;
listeners.get("gemini:response-end")({ conversationId: "aaaa111122223333", workflowComplete: false });
listeners.get("gemini:generating")(false);
const activeMarkDuringHoldFull = rowA.querySelector(".ggpp-cls")?.dataset.s ?? null;
const activeResolvedDuringHoldFull = providedApi.getResolvedStatus("aaaa111122223333");

// 2. Background chat B in "full" mode: intermediate response-elsewhere with workflowComplete: false while Relay transitions to IDLE
awaitingByConv.set("bbbb222233334444", true);
listeners.get("gemini:response-elsewhere")({ conversationId: "bbbb222233334444", workflowComplete: false });
relayStateB = "CLIENT_CONVERSATION_STATE_IDLE";
listeners.get("gemini:generating")(false);
const bgMarkDuringHoldFull = rowB.querySelector(".ggpp-cls")?.dataset.s ?? null;
const bgResolvedDuringHoldFull = providedApi.getResolvedStatus("bbbb222233334444");

// 3a. v0.2.344: Even BEFORE gemini:workflow-complete fires (e.g. timeout expiry or local finalized DOM),
//     once isAwaitingSubagentSynthesis flips false, a normal gemini:generating(false) poll MUST immediately
//     purge awaitingSynthesisConvs and release the active spinner instead of self-latching in "live"!
awaitingByConv.set("aaaa111122223333", false);
listeners.get("gemini:generating")(false);
const activeMarkAfterSynthFlagCleared = rowA.querySelector(".ggpp-cls")?.dataset.s ?? null;

// 3b. Final workflow-complete releases both foreground (visible -> cleared/idle) and background (done)
awaitingByConv.set("bbbb222233334444", false);
listeners.get("gemini:workflow-complete")({ conversationId: "aaaa111122223333", workflowComplete: true });
listeners.get("gemini:workflow-complete")({ conversationId: "bbbb222233334444", workflowComplete: true });
const activeMarkAfterWfComplete = rowA.querySelector(".ggpp-cls")?.dataset.s ?? null;
const bgMarkAfterWfComplete = rowB.querySelector(".ggpp-cls")?.dataset.s ?? null;

// 4. Switch to "turn" mode: hidden active chat settles to "done" immediately on gemini:reply-turn-end even while subagents keep generating = true!
settings.waitMode = "turn";
listeners.get("settings:chatListStatus")();
docHidden = true;
generating = true;
replyStreaming = true;
awaitingByConv.set("aaaa111122223333", true);
listeners.get("gemini:reply-turn-start")({ conversationId: "aaaa111122223333" });
const activeMarkTurnStreaming = rowA.querySelector(".ggpp-cls")?.dataset.s ?? null;
replyStreaming = false;
listeners.get("gemini:reply-turn-end")({ conversationId: "aaaa111122223333", hidden: true });
const activeMarkTurnAfterReplyEndHidden = rowA.querySelector(".ggpp-cls")?.dataset.s ?? null;
const activeResolvedTurnAfterReplyEndHidden = providedApi.getResolvedStatus("aaaa111122223333");

console.log(JSON.stringify({
  activeMarkDuringHoldFull,
  activeResolvedDuringHoldFull,
  bgMarkDuringHoldFull,
  bgResolvedDuringHoldFull,
  activeMarkAfterSynthFlagCleared,
  activeMarkAfterWfComplete,
  bgMarkAfterWfComplete,
  activeMarkTurnStreaming,
  activeMarkTurnAfterReplyEndHidden,
  activeResolvedTurnAfterReplyEndHidden,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(HERE, "../../../.."),
      env: { ...process.env, CHAT_LIST_STATUS_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.activeMarkDuringHoldFull).toBe("live");
    expect(out.activeResolvedDuringHoldFull).toBe("live");
    expect(out.bgMarkDuringHoldFull).toBe("live");
    expect(out.bgResolvedDuringHoldFull).toBe("live");
    expect(out.activeMarkAfterSynthFlagCleared).toBeNull();
    expect(out.activeMarkAfterWfComplete).toBeNull();
    expect(out.bgMarkAfterWfComplete).toBe("done");
    expect(out.activeMarkTurnStreaming).toBe("live");
    expect(out.activeMarkTurnAfterReplyEndHidden).toBe("done");
    expect(out.activeResolvedTurnAfterReplyEndHidden).toBe("done");
  });

  test("v0.2.267: hides duplicate done blue dot on pinned Gemini Task button rows when Neon Island BadgeIndicator mounts with Firefox Gecko logical borderTopLeftRadius", () => {
    const target = resolve(HERE, "./index.ts");
    const driver = `
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.CHAT_LIST_STATUS_INDEX;
const here = dirname(target);
mock.module(resolve(here, "../../shims/types"), () => ({ definePlugin: (p) => p }));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({ I: new Proxy({}, { get: (_, n) => String(n) }) }));

globalThis.requestAnimationFrame = (fn) => { fn(0); return 1; };
globalThis.setTimeout = () => 1;
globalThis.clearTimeout = () => {};

let unreadCount = "0";
const relayEnv = {
  getStore: () => ({
    getSource: () => ({
      get: (id) => {
        if (String(id).includes("cccc333344445555")) {
          return {
            conversationState: "CLIENT_CONVERSATION_STATE_IDLE",
            clientIsPending: false,
            pinned: true,
            unreadMetadata: { unreadTurnCount: unreadCount },
          };
        }
        return null;
      },
    }),
  }),
};

function makeEl(tag, cls = "", text = "") {
  const attrs = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    className: cls,
    dataset: {},
    style: {},
    textContent: text,
    isConnected: true,
    parentElement: null,
    children: [],
    _rect: { left: 0, top: 0, right: 260, bottom: 36, width: 260, height: 36 },
    _computed: {
      display: "inline-flex",
      visibility: "visible",
      opacity: "1",
      borderRadius: "",
      borderTopLeftRadius: "",
      backgroundColor: "transparent",
      animationName: "none",
    },
    get childElementCount() { return this.children.length; },
    get firstChild() { return this.children[0] ?? null; },
    get nextElementSibling() {
      if (!this.parentElement) return null;
      const i = this.parentElement.children.indexOf(this);
      return this.parentElement.children[i + 1] ?? null;
    },
    classList: {
      contains(c) { return String(el.className).split(/\\s+/).includes(c); },
      add(c) { if (!this.contains(c)) el.className = (el.className + " " + c).trim(); },
      remove(c) { el.className = String(el.className).split(/\\s+/).filter((x) => x !== c).join(" "); },
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
      if (k === "class") this.className = String(v);
    },
    getAttribute(k) {
      if (k === "class") return this.className || null;
      return attrs.get(k) ?? null;
    },
    hasAttribute(k) { return attrs.has(k); },
    removeAttribute(k) { attrs.delete(k); },
    getBoundingClientRect() { return this._rect; },
    append(...nodes) {
      for (const n of nodes) {
        if (typeof n === "string") continue;
        n.remove?.();
        n.parentElement = this;
        n.isConnected = this.isConnected;
        this.children.push(n);
      }
    },
    insertBefore(n, ref) {
      n.remove?.();
      n.parentElement = this;
      n.isConnected = this.isConnected;
      const i = ref ? this.children.indexOf(ref) : -1;
      if (i >= 0) this.children.splice(i, 0, n);
      else this.children.push(n);
      return n;
    },
    before(n) {
      if (!this.parentElement) return;
      this.parentElement.insertBefore(n, this);
    },
    replaceChildren(...nodes) {
      for (const c of [...this.children]) c.remove?.();
      this.append(...nodes);
    },
    remove() {
      if (!this.parentElement) return;
      const i = this.parentElement.children.indexOf(this);
      if (i >= 0) this.parentElement.children.splice(i, 1);
      this.parentElement = null;
      this.isConnected = false;
    },
    matches(sel) {
      return String(sel).split(",").map((s) => s.trim()).some((p) => {
        if (!p) return false;
        if (p === ".ggpp-cls") return this.classList.contains("ggpp-cls");
        if (p === ".ggpp-cls-icon") return this.classList.contains("ggpp-cls-icon");
        if (p === ".ggpp-cls-menu-btn") return this.classList.contains("ggpp-cls-menu-btn");
        if (p === "[data-test-id='conversation']" || p === "[data-testid='conversation']") return this.getAttribute("data-test-id") === "conversation";
        if (p === "[data-test-id='conversation-title']" || p === "[data-testid='conversation-title']") return this.getAttribute("data-test-id") === "conversation-title";
        if (p.startsWith("span:not(")) return this.tagName === "SPAN" && this.getAttribute("data-test-id") !== "conversation-title" && !this.classList.contains("ggpp-cls") && !this.classList.contains("ggpp-cls-icon");
        if (p.startsWith("div:not(")) return this.tagName === "DIV" && this.getAttribute("data-test-id") !== "conversation-title";
        if (p === "span") return this.tagName === "SPAN";
        if (p === "svg") return this.tagName === "SVG";
        if (p === "button") return this.tagName === "BUTTON";
        if (p === "[aria-label]") return this.hasAttribute("aria-label");
        if (p.includes("Pinned chat") || p.includes("置顶")) return /Pinned|置顶/i.test(this.getAttribute("aria-label") || "");
        return false;
      });
    },
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches?.(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const c of node.children ?? []) {
          if (c.matches?.(sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; },
  };
  return el;
}

globalThis.getComputedStyle = (el) => el._computed ?? {
  display: "inline-flex",
  visibility: "visible",
  opacity: "1",
  borderRadius: "",
  borderTopLeftRadius: "",
  backgroundColor: "transparent",
  animationName: "none",
};

// Build Gemini Task pinned button row ("💼 工作进度", as="button", no <a> link, aria-label="Pinned chat: 💼 工作进度")
const taskRow = makeEl("div", "xxbjj12");
taskRow.setAttribute("data-test-id", "conversation");
taskRow.setAttribute("aria-label", "Pinned chat: 💼 工作进度");
const btn = makeEl("button");
const title = makeEl("span", "", "💼 工作进度");
title.setAttribute("data-test-id", "conversation-title");
btn.append(title);

const trailingHost = makeEl("div", "xxx7yvo xbffwuu");
trailingHost._rect = { left: 196, top: 6, right: 256, bottom: 30, width: 60, height: 24 };
const rightPinSlot = makeEl("div", "xvy4d1p xd697ya");
rightPinSlot._rect = { left: 232, top: 6, right: 256, bottom: 30, width: 24, height: 24 };
const pinSvg = makeEl("svg");
pinSvg.setAttribute("aria-label", "Pinned");
pinSvg._rect = { left: 236, top: 10, right: 252, bottom: 26, width: 16, height: 16 };
rightPinSlot.append(pinSvg);
trailingHost.append(rightPinSlot);

const srSpan = makeEl("span", "", "Pinned chat");
srSpan.setAttribute("hidden", "");
srSpan.setAttribute("id", ":r1a:");

taskRow.append(btn, trailingHost, srSpan);
taskRow.wrappedJSObject = {
  __reactFiber$ff135: {
    memoizedProps: {},
    return: {
      memoizedProps: {
        conversationId: "c_cccc333344445555",
        conversation: { __id: "client:assistant_lamda_ClientConversation:c_cccc333344445555", conversationId: "c_cccc333344445555" },
        environment: relayEnv,
      },
      return: null,
    },
  },
};

globalThis.document = {
  hidden: false,
  createElement: (tag) => makeEl(tag),
  createTextNode: (t) => String(t),
  addEventListener() {},
  querySelectorAll: () => [],
};

const listeners = new Map();
const gemini = {
  SEL: { conversationRow: "[data-test-id='conversation']", conversationLink: "a[href*='/app/']", conversationTitle: "[data-test-id='conversation-title']" },
  route: () => ({ conversationId: "aaaa111122223333" }),
  isGenerating: () => false,
  isReplyStreaming: () => false,
  isAwaitingSubagentSynthesis: () => false,
  qa: (sel) => (sel.includes("conversation") ? [taskRow] : []),
  watch: () => () => {},
};

const mod = await import(pathToFileURL(process.env.CHAT_LIST_STATUS_INDEX).href);
mod.default.start({
  settings: { waitMode: "full" },
  signal: new AbortController().signal,
  css() {},
  cleanup() {},
  setInterval() { return 1; },
  use: (id) => (id === "gemini" ? gemini : {}),
  provide() {},
  emit() {},
  on(ev, fn) { listeners.set(ev, fn); },
});

// Frame 1: background task finishes BEFORE Neon Island mounts BadgeIndicator -> GG++ shows single fallback done dot
listeners.get("gemini:response-elsewhere")({ conversationId: "cccc333344445555", workflowComplete: true });
const markBeforeNativeBadge = taskRow.querySelector(".ggpp-cls")?.dataset.s ?? null;

// Frame 2: Neon Island mounts BadgeIndicator (<span class="x47corl"><span class="x1yeh98g x14jqsep">)
// On Firefox Nightly (Gecko), borderRadius shorthand is "" while borderTopLeftRadius is "9999px"!
unreadCount = "1";
srSpan.textContent = "Pinned chat, Unread";
const badgeOuter = makeEl("span", "x47corl");
badgeOuter._rect = { left: 208, top: 8, right: 228, bottom: 28, width: 20, height: 20 };
const badgeDot = makeEl("span", "x1yeh98g x14jqsep");
badgeDot._rect = { left: 214, top: 14, right: 222, bottom: 22, width: 8, height: 8 };
badgeDot._computed = {
  display: "block",
  visibility: "visible",
  opacity: "1",
  borderRadius: "",
  borderTopLeftRadius: "9999px",
  backgroundColor: "rgb(49, 134, 255)",
  animationName: "none",
};
badgeOuter.append(badgeDot);
trailingHost.insertBefore(badgeOuter, rightPinSlot);

listeners.get("gemini:generating")(false);
const markAfterNativeBadge = taskRow.querySelector(".ggpp-cls");

console.log(JSON.stringify({
  markBeforeNativeBadge,
  markAfterNativeBadgeRemoved: markAfterNativeBadge === null,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(HERE, "../../../.."),
      env: { ...process.env, CHAT_LIST_STATUS_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.markBeforeNativeBadge).toBe("done");
    expect(out.markAfterNativeBadgeRemoved).toBe(true);
  });
});
