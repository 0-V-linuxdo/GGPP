/**
 * DOM helpers. Gemini enforces Trusted Types, so nothing here ever assigns
 * HTML strings: every node is built with createElement / createElementNS.
 */

/** Marks nodes GG++ created (matched by [data-ggpp-own] self-exclusion selectors). */
const OWN = "data-ggpp-own";

type Child = Node | string | number | false | null | undefined | Child[];
type Props = Record<string, any> & {
  class?: string;
  style?: string | Partial<CSSStyleDeclaration> | Record<string, string>;
  dataset?: Record<string, string>;
};

function append(el: Element, child: Child) {
  if (child === null || child === undefined || child === false) return;
  if (Array.isArray(child)) child.forEach((c) => append(el, c));
  else el.append(child instanceof Node ? child : String(child));
}

function applyProps(el: Element, props: Props) {
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") el.setAttribute("class", value);
    else if (key === "style") {
      if (typeof value === "string") {
        (el as HTMLElement).style.cssText = value;
      } else {
        for (const [k, v] of Object.entries(value)) {
          if (k.startsWith("--")) (el as HTMLElement).style.setProperty(k, v as string);
          else ((el as HTMLElement).style as any)[k] = v;
        }
      }
    } else if (key === "dataset") Object.assign((el as HTMLElement).dataset, value);
    else if (key.startsWith("on") && typeof value === "function") {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key in el && !(el instanceof SVGElement)) (el as any)[key] = value;
    else el.setAttribute(key, value === true ? "" : String(value));
  }
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.setAttribute(OWN, "");
  if (props) applyProps(el, props);
  children.forEach((c) => append(el, c));
  return el;
}

const SVG_NS = "http://www.w3.org/2000/svg";

export function svg(tag: string, props?: Props | null, ...children: Child[]): SVGElement {
  const el = document.createElementNS(SVG_NS, tag) as SVGElement;
  if (props) applyProps(el, props);
  children.forEach((c) => append(el, c));
  return el;
}

/** Stroke icon from 24x24 path data (Lucide-style geometry). */
export function icon(paths: string[], size = 18, extra?: Props): SVGElement {
  return svg(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 2,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
      class: "ggpp-icon",
      ...extra,
    },
    paths.map((d) => svg("path", { d })),
  );
}

export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number) {
  let t: ReturnType<typeof setTimeout> | undefined;
  let pendingArgs: A | null = null;
  const wrapped = (...a: A) => {
    pendingArgs = a;
    clearTimeout(t);
    t = setTimeout(() => {
      t = undefined;
      const args = pendingArgs;
      pendingArgs = null;
      if (args) fn(...args);
    }, ms);
  };
  wrapped.cancel = () => {
    clearTimeout(t);
    t = undefined;
    pendingArgs = null;
  };
  wrapped.flush = () => {
    if (t === undefined || !pendingArgs) return false;
    clearTimeout(t);
    t = undefined;
    const args = pendingArgs;
    pendingArgs = null;
    fn(...args);
    return true;
  };
  wrapped.pending = () => t !== undefined;
  return wrapped;
}

export function isVisible(el: Element | null | undefined): el is HTMLElement {
  if (!el || !(el as HTMLElement).isConnected) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

export function onReady(fn: () => void) {
  if (document.body) fn();
  else document.addEventListener("DOMContentLoaded", fn, { once: true });
}

/** Normalize an EventTarget (including Text nodes in Gecko/Blink) to its nearest Element. */
export function eventElement(target: EventTarget | null | undefined): HTMLElement | null {
  if (!target) return null;
  if (typeof Element !== "undefined" && target instanceof Element) return target as HTMLElement;
  const cand = target as { closest?: unknown; parentElement?: unknown; nodeType?: unknown };
  if (typeof cand.closest === "function") return target as HTMLElement;
  const parent = cand.parentElement as { closest?: unknown } | null | undefined;
  if (parent && (typeof parent.closest === "function" || (typeof Element !== "undefined" && parent instanceof Element))) {
    return parent as HTMLElement;
  }
  return null;
}

/** Safe class string across HTMLElement (`string`), SVGElement (`SVGAnimatedString`), and test stubs. */
export function classString(
  el: { className?: unknown; getAttribute?: (name: string) => string | null } | null | undefined,
): string {
  if (!el) return "";
  const raw = el.className;
  if (typeof raw === "string") return raw;
  if (raw && typeof (raw as { baseVal?: unknown }).baseVal === "string") {
    return (raw as { baseVal: string }).baseVal;
  }
  return typeof el.getAttribute === "function" ? (el.getAttribute("class") ?? "") : "";
}

/** Is the event target an editable field (so global shortcuts should back off)? */
export function isEditable(target: EventTarget | null): boolean {
  const el = eventElement(target);
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (typeof el.tagName === "string" && /^(INPUT|TEXTAREA|SELECT)$/i.test(el.tagName)) return true;
  if (el.parentElement?.isContentEditable) return true;
  return typeof el.closest === "function" && !!el.closest("[contenteditable='true'], [contenteditable='']");
}

export function download(filename: string, content: string | Blob, type = "text/plain") {
  const blob = content instanceof Blob ? content : new Blob([content], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: filename, style: { display: "none" } });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function uid(prefix = "id") {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Run fn on the next animation frame, or after 100 ms if frames are paused
 * (occluded windows and background panes can stall rAF while the page still counts as visible).
 */
export function nextFrame(fn: () => void) {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    fn();
  };
  requestAnimationFrame(run);
  setTimeout(run, 100);
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Zero-allocation parentElement walk to detect composer editor or silent-mask subtrees
 * without invoking Blink's CSS selector engine (`el.closest(...)`) on every mutation record.
 */
export function isEditorOrSilentMaskNode(node: Node | null | undefined): boolean {
  let cur: Element | null =
    node && (node as Node).nodeType === 1
      ? (node as Element)
      : (node as Node | null | undefined)?.parentElement ?? null;
  while (cur) {
    if (
      cur.hasAttribute?.("data-ggpp-silent-mask") ||
      cur.hasAttribute?.("data-lexical-editor") ||
      cur.classList?.contains("ql-editor")
    ) {
      return true;
    }
    const tag = cur.localName || cur.tagName;
    if (tag === "rich-textarea" || tag === "RICH-TEXTAREA") return true;
    cur = cur.parentElement;
  }
  return false;
}

/**
 * Zero-allocation parentElement walk to fast-reject high-frequency LLM streaming Markdown
 * mutations, composer typing mutations, and `#ggpp-layer` UI updates in O(depth).
 */
export function isStreamingOrEditorNode(node: Node | null | undefined): boolean {
  let cur: Element | null =
    node && (node as Node).nodeType === 1
      ? (node as Element)
      : (node as Node | null | undefined)?.parentElement ?? null;
  while (cur) {
    if (cur.id === "ggpp-layer") return true;
    const tag = cur.localName || cur.tagName;
    if (
      tag === "message-content" ||
      tag === "MESSAGE-CONTENT" ||
      tag === "rich-textarea" ||
      tag === "RICH-TEXTAREA"
    ) {
      return true;
    }
    const cl = cur.classList;
    if (cl && (cl.contains("markdown") || cl.contains("markdown-main-panel") || cl.contains("ql-editor"))) {
      return true;
    }
    if (
      cur.hasAttribute?.("data-ggpp-silent-mask") ||
      cur.hasAttribute?.("data-lexical-editor") ||
      cur.hasAttribute?.("data-ggpp-own")
    ) {
      return true;
    }
    cur = cur.parentElement;
  }
  return false;
}
