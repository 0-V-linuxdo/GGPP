/* global unsafeWindow, exportFunction */
import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";

declare const unsafeWindow: (Window & typeof globalThis) | undefined;
declare const exportFunction:
  | undefined
  | (<T extends (...args: any[]) => any>(fn: T, targetScope: object, options?: object) => T);

const BIDI_MARKS_RE = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * Matches trailing ` - Google Gemini`, ` - Gemini`, ` – Google Gemini`, ` — Google Gemini`,
 * or ` | Google Gemini` (with optional directional marks and whitespace), anchored at the end
 * so hyphens inside conversation titles (e.g. `Browser-Sessions - Part 1 - Google Gemini`) stay intact.
 */
const GEMINI_TITLE_SUFFIX_RE =
  /[\s\u200e\u200f\u202a-\u202e\u2066-\u2069]*[-–—|][\s\u200e\u200f\u202a-\u202e\u2066-\u2069]*(?:Google\s+)?Gemini[\s\u200e\u200f\u202a-\u202e\u2066-\u2069]*$/i;

const BARE_GEMINI_TITLE_RE = /^[\s\u200e\u200f\u202a-\u202e\u2066-\u2069]*(?:Google\s+)?Gemini[\s\u200e\u200f\u202a-\u202e\u2066-\u2069]*$/i;

/**
 * Strip the trailing `- Google Gemini` / `- Gemini` branding suffix from a browser tab title.
 * Never returns `""` for non-empty titles (such as `/app` home `"Google Gemini"`), preventing
 * browsers from falling back to the raw `gemini.google.com/app` URL in the tab strip.
 */
export function stripGeminiTitleSuffix(rawTitle: string, homeFallback = "Gemini"): string {
  if (typeof rawTitle !== "string" || !rawTitle) return "";
  const trimmed = rawTitle.replace(BIDI_MARKS_RE, "").trim();
  if (!trimmed) return rawTitle;
  const safeFallback = homeFallback.trim() || "Gemini";
  if (BARE_GEMINI_TITLE_RE.test(rawTitle)) {
    return safeFallback;
  }
  if (!GEMINI_TITLE_SUFFIX_RE.test(rawTitle)) {
    return rawTitle;
  }
  const stripped = rawTitle
    .replace(GEMINI_TITLE_SUFFIX_RE, "")
    .replace(BIDI_MARKS_RE, "")
    .replace(/\s+/g, " ")
    .trim();
  return stripped || safeFallback;
}

function resolveMainPageWindow(): any {
  try {
    if (typeof unsafeWindow !== "undefined" && unsafeWindow) {
      return (unsafeWindow as any).wrappedJSObject ?? unsafeWindow;
    }
  } catch {
    /* ignore Xray fallback */
  }
  try {
    if (typeof window !== "undefined" && window) {
      return (window as any).wrappedJSObject ?? window;
    }
  } catch {
    /* ignore */
  }
  return null;
}

function exportToScope<T extends (...args: any[]) => any>(targetWin: any, fn: T): T {
  try {
    const localWin = typeof window !== "undefined" ? window : null;
    if (typeof exportFunction === "function" && targetWin && targetWin !== localWin) {
      return exportFunction(fn, targetWin);
    }
  } catch {
    /* ignore */
  }
  return fn;
}

export default definePlugin({
  id: "cleanTabTitle",
  name: "CleanTabTitle",
  description:
    'Remove the trailing "- Google Gemini" / "- Gemini" suffix from browser tab titles (移除标签页标题后缀).',
  tags: ["Declutter", "Appearance"],
  icon: I.favicon,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-12-31",
  dependencies: ["gemini"],
  settings: {
    homeTitle: {
      type: "select",
      label: "Home / Untitled Tab Title",
      description: 'Tab title shown on /app before a chat has its own title (bare "Google Gemini").',
      default: "Gemini",
      options: [
        { label: "Gemini", value: "Gemini" },
        { label: "Google Gemini", value: "Google Gemini" },
      ],
    },
  },
  start(ctx) {
    let lastRawTitle: string | null = null;
    let lastAppliedTitle: string | null = null;
    let applying = false;
    let disposed = false;
    let observedTitleEl: HTMLTitleElement | null = null;
    let titleMo: MutationObserver | null = null;
    let headMo: MutationObserver | null = null;
    const restoreDescriptors: Array<() => void> = [];

    const getHomeFallback = (): string => {
      const v = ctx.settings?.homeTitle;
      return typeof v === "string" && v.trim() ? v.trim() : "Gemini";
    };

    const pageWin = resolveMainPageWindow();
    const localWin: any = typeof window !== "undefined" ? window : null;
    const activeDoc: any = pageWin?.document ?? (typeof document !== "undefined" ? document : null);

    // Capture original native accessors from MAIN world before patching so all internal
    // reads/writes bypass our interceptors and never emit intermediate dirty IPC titles.
    const ownDocDesc = activeDoc ? Object.getOwnPropertyDescriptor(activeDoc, "title") : undefined;
    const pageDocProto = pageWin?.Document?.prototype ?? (activeDoc ? Object.getPrototypeOf(activeDoc) : null);
    const pageDocDesc = pageDocProto ? Object.getOwnPropertyDescriptor(pageDocProto, "title") : undefined;
    const localDocProto =
      localWin?.Document?.prototype && localWin.Document.prototype !== pageDocProto
        ? localWin.Document.prototype
        : null;
    const localDocDesc = localDocProto ? Object.getOwnPropertyDescriptor(localDocProto, "title") : undefined;

    const pageCharProto = pageWin?.CharacterData?.prototype ?? localWin?.CharacterData?.prototype ?? null;
    const pageCharDesc = pageCharProto ? Object.getOwnPropertyDescriptor(pageCharProto, "data") : undefined;

    const pageNodeProto = pageWin?.Node?.prototype ?? localWin?.Node?.prototype ?? null;
    const pageNodeTextDesc = pageNodeProto ? Object.getOwnPropertyDescriptor(pageNodeProto, "textContent") : undefined;

    const pageTitleProto = pageWin?.HTMLTitleElement?.prototype ?? localWin?.HTMLTitleElement?.prototype ?? null;
    const pageTitleTextDesc = pageTitleProto ? Object.getOwnPropertyDescriptor(pageTitleProto, "text") : undefined;

    const rawGetDocTitle = (doc: any): string => {
      if (!doc) return "";
      if (ownDocDesc?.get && doc === activeDoc) return String(ownDocDesc.get.call(doc) ?? "");
      if (pageDocDesc?.get) {
        try {
          return String(pageDocDesc.get.call(doc) ?? "");
        } catch {
          /* fall through */
        }
      }
      if (localDocDesc?.get) {
        try {
          return String(localDocDesc.get.call(doc) ?? "");
        } catch {
          /* fall through */
        }
      }
      return typeof doc.title === "string" ? doc.title : "";
    };

    const rawSetCharData = (textNode: any, val: string) => {
      if (pageCharDesc?.set) {
        pageCharDesc.set.call(textNode, val);
      } else {
        textNode.data = val;
      }
    };

    const rawGetCharData = (textNode: any): string => {
      if (pageCharDesc?.get) {
        return String(pageCharDesc.get.call(textNode) ?? "");
      }
      return String(textNode.data ?? "");
    };

    const rawSetElementText = (el: any, val: string) => {
      if (el?.childNodes?.length === 1 && el.firstChild?.nodeType === 3) {
        if (rawGetCharData(el.firstChild) !== val) {
          rawSetCharData(el.firstChild, val);
        }
        return;
      }
      if (pageNodeTextDesc?.set) {
        const cur = pageNodeTextDesc.get ? String(pageNodeTextDesc.get.call(el) ?? "") : String(el.textContent ?? "");
        if (cur !== val) pageNodeTextDesc.set.call(el, val);
      } else if (el && el.textContent !== val) {
        el.textContent = val;
      }
    };

    const listTitleElements = (doc: any): any[] => {
      const head = doc?.head;
      if (!head) return [];
      if (typeof head.querySelectorAll === "function") {
        return Array.from(head.querySelectorAll("title"));
      }
      const single = head.querySelector?.("title");
      return single ? [single] : [];
    };

    const writeDocTitleCleanly = (doc: any, targetTitle: string) => {
      if (!doc) return;
      if (ownDocDesc?.set && doc === activeDoc) {
        const cur = ownDocDesc.get ? String(ownDocDesc.get.call(doc) ?? "") : "";
        if (cur !== targetTitle) {
          ownDocDesc.set.call(doc, targetTitle);
        }
        return;
      }

      const titles = listTitleElements(doc);
      if (titles.length > 0) {
        const primary = titles[0];
        if (primary?.childNodes?.length === 1 && primary.firstChild?.nodeType === 3) {
          if (rawGetCharData(primary.firstChild) !== targetTitle) {
            rawSetCharData(primary.firstChild, targetTitle);
          }
        } else if (rawGetDocTitle(doc) !== targetTitle) {
          if (pageDocDesc?.set) {
            try {
              pageDocDesc.set.call(doc, targetTitle);
            } catch {
              localDocDesc?.set?.call(doc, targetTitle);
            }
          } else if (localDocDesc?.set) {
            localDocDesc.set.call(doc, targetTitle);
          } else {
            rawSetElementText(primary, targetTitle);
          }
        }
        for (let i = 1; i < titles.length; i++) {
          const extraClean = stripGeminiTitleSuffix(
            String(
              pageNodeTextDesc?.get ? pageNodeTextDesc.get.call(titles[i]) : (titles[i]?.textContent ?? ""),
            ),
            getHomeFallback(),
          );
          rawSetElementText(titles[i], extraClean || targetTitle);
        }
        return;
      }

      if (rawGetDocTitle(doc) !== targetTitle) {
        if (pageDocDesc?.set) {
          try {
            pageDocDesc.set.call(doc, targetTitle);
            return;
          } catch {
            /* fall through */
          }
        }
        localDocDesc?.set?.call(doc, targetTitle);
      }
    };

    const applyIncomingTitle = (doc: any, rawInput: unknown) => {
      const raw = String(rawInput ?? "");
      if (disposed || applying) {
        writeDocTitleCleanly(doc, raw);
        return;
      }
      lastRawTitle = raw;
      const cleaned = stripGeminiTitleSuffix(raw, getHomeFallback());
      lastAppliedTitle = cleaned !== raw ? cleaned : null;
      applying = true;
      try {
        writeDocTitleCleanly(doc, cleaned);
      } finally {
        applying = false;
      }
    };

    const installDocTitlePatch = (targetObj: any, origDesc: PropertyDescriptor | undefined, scopeWin: any) => {
      if (!targetObj || !origDesc?.configurable || typeof origDesc.set !== "function" || typeof origDesc.get !== "function") {
        return;
      }
      try {
        const patchedGet = exportToScope(scopeWin, function (this: any) {
          return origDesc.get!.call(this);
        });
        const patchedSet = exportToScope(scopeWin, function (this: any, val: unknown) {
          const isManagedDoc =
            !disposed &&
            (this === activeDoc ||
              (typeof document !== "undefined" && this === document) ||
              this?.defaultView === pageWin ||
              this?.defaultView === localWin);
          if (!isManagedDoc) {
            return origDesc.set!.call(this, val);
          }
          applyIncomingTitle(this, val);
        });
        Reflect.defineProperty(targetObj, "title", {
          configurable: true,
          enumerable: origDesc.enumerable ?? true,
          get: patchedGet,
          set: patchedSet,
        });
        restoreDescriptors.push(() => {
          try {
            Reflect.defineProperty(targetObj, "title", origDesc);
          } catch {
            /* ignore */
          }
        });
      } catch {
        /* fallback to MutationObserver */
      }
    };

    if (ownDocDesc) {
      installDocTitlePatch(activeDoc, ownDocDesc, pageWin);
    }
    if (pageDocProto && pageDocDesc) {
      installDocTitlePatch(pageDocProto, pageDocDesc, pageWin);
    }
    if (localDocProto && localDocDesc) {
      installDocTitlePatch(localDocProto, localDocDesc, localWin);
    }

    if (pageTitleProto && pageTitleTextDesc?.configurable && typeof pageTitleTextDesc.set === "function") {
      try {
        const patchedTitleTextSet = exportToScope(pageWin, function (this: any, val: unknown) {
          if (disposed || applying) return pageTitleTextDesc.set!.call(this, val);
          const raw = String(val ?? "");
          lastRawTitle = raw;
          const cleaned = stripGeminiTitleSuffix(raw, getHomeFallback());
          lastAppliedTitle = cleaned !== raw ? cleaned : null;
          applying = true;
          try {
            rawSetElementText(this, cleaned);
          } finally {
            applying = false;
          }
        });
        Reflect.defineProperty(pageTitleProto, "text", {
          configurable: true,
          enumerable: pageTitleTextDesc.enumerable ?? true,
          get: pageTitleTextDesc.get,
          set: patchedTitleTextSet,
        });
        restoreDescriptors.push(() => {
          try {
            Reflect.defineProperty(pageTitleProto, "text", pageTitleTextDesc);
          } catch {
            /* ignore */
          }
        });
      } catch {
        /* ignore */
      }
    }

    const patchedTitleInstances = new WeakSet<object>();
    const patchTitleTextNodeInstance = (textNode: any) => {
      if (!textNode || typeof textNode !== "object" || patchedTitleInstances.has(textNode)) return;
      if (!pageCharDesc?.configurable || typeof pageCharDesc.set !== "function") return;
      patchedTitleInstances.add(textNode);
      try {
        const origCharSet = pageCharDesc.set;
        const patchedCharSet = exportToScope(pageWin, function (this: any, val: unknown) {
          const parent = this?.parentNode;
          if (
            disposed ||
            applying ||
            !parent ||
            parent.nodeType !== 1 ||
            (parent.tagName !== "TITLE" && parent.tagName !== "title")
          ) {
            return origCharSet.call(this, val);
          }
          const raw = String(val ?? "");
          lastRawTitle = raw;
          const cleaned = stripGeminiTitleSuffix(raw, getHomeFallback());
          lastAppliedTitle = cleaned !== raw ? cleaned : null;
          if (rawGetCharData(this) !== cleaned) {
            return origCharSet.call(this, cleaned);
          }
        });
        Reflect.defineProperty(textNode, "data", {
          configurable: true,
          enumerable: pageCharDesc.enumerable ?? true,
          get: pageCharDesc.get,
          set: patchedCharSet,
        });
        restoreDescriptors.push(() => {
          try {
            Reflect.deleteProperty(textNode, "data");
          } catch {
            /* ignore */
          }
        });
      } catch {
        /* ignore */
      }
    };

    const patchTitleElementInstance = (titleEl: any) => {
      if (!titleEl || typeof titleEl !== "object") return;
      if (titleEl.firstChild?.nodeType === 3) {
        patchTitleTextNodeInstance(titleEl.firstChild);
      }
      if (patchedTitleInstances.has(titleEl)) return;
      if (!pageNodeTextDesc?.configurable || typeof pageNodeTextDesc.set !== "function") return;
      patchedTitleInstances.add(titleEl);
      try {
        const origNodeSet = pageNodeTextDesc.set;
        const patchedNodeTextSet = exportToScope(pageWin, function (this: any, val: unknown) {
          if (disposed || applying) {
            const res = origNodeSet.call(this, val);
            if (this?.firstChild?.nodeType === 3) patchTitleTextNodeInstance(this.firstChild);
            return res;
          }
          const raw = String(val ?? "");
          lastRawTitle = raw;
          const cleaned = stripGeminiTitleSuffix(raw, getHomeFallback());
          lastAppliedTitle = cleaned !== raw ? cleaned : null;
          applying = true;
          try {
            rawSetElementText(this, cleaned);
            if (this?.firstChild?.nodeType === 3) patchTitleTextNodeInstance(this.firstChild);
          } finally {
            applying = false;
          }
        });
        Reflect.defineProperty(titleEl, "textContent", {
          configurable: true,
          enumerable: pageNodeTextDesc.enumerable ?? true,
          get: pageNodeTextDesc.get,
          set: patchedNodeTextSet,
        });
        restoreDescriptors.push(() => {
          try {
            Reflect.deleteProperty(titleEl, "textContent");
          } catch {
            /* ignore */
          }
        });
      } catch {
        /* ignore */
      }
    };

    const syncTitle = () => {
      if (disposed || applying || !activeDoc) return;
      const titles = listTitleElements(activeDoc);
      for (let i = 0; i < titles.length; i++) {
        patchTitleElementInstance(titles[i]);
      }
      if (titles.length > 1) {
        applying = true;
        try {
          for (let i = 1; i < titles.length; i++) {
            const rawExtra = String(
              pageNodeTextDesc?.get ? pageNodeTextDesc.get.call(titles[i]) : (titles[i]?.textContent ?? ""),
            );
            const cleanExtra = stripGeminiTitleSuffix(rawExtra, getHomeFallback());
            if (cleanExtra !== rawExtra) {
              rawSetElementText(titles[i], cleanExtra);
            }
          }
        } finally {
          applying = false;
        }
      }

      const current = rawGetDocTitle(activeDoc);
      if (typeof current !== "string") return;
      if (lastAppliedTitle !== null && current === lastAppliedTitle) return;

      const next = stripGeminiTitleSuffix(current, getHomeFallback());
      if (next !== current) {
        lastRawTitle = current;
        lastAppliedTitle = next;
        applying = true;
        try {
          writeDocTitleCleanly(activeDoc, next);
        } finally {
          applying = false;
        }
      } else if (lastRawTitle === null) {
        lastRawTitle = current;
      }
    };

    const attachTitleObserver = () => {
      if (!activeDoc || typeof MutationObserver === "undefined") return;
      const nextTitleEl = (activeDoc.head?.querySelector?.("title") as HTMLTitleElement | null) ?? null;
      if (nextTitleEl === observedTitleEl) return;
      titleMo?.disconnect();
      observedTitleEl = nextTitleEl;
      if (!nextTitleEl) {
        titleMo = null;
        return;
      }
      titleMo = new MutationObserver(() => {
        syncTitle();
      });
      titleMo.observe(nextTitleEl, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    };

    syncTitle();
    attachTitleObserver();

    if (activeDoc?.head && typeof MutationObserver !== "undefined") {
      headMo = new MutationObserver((records) => {
        let touchesTitle = false;
        for (let i = 0; i < records.length; i++) {
          const rec = records[i];
          const checkList = (nodes: NodeList) => {
            for (let j = 0; j < nodes.length; j++) {
              const n = nodes[j];
              if (n.nodeType === 1 && (n as Element).tagName?.toUpperCase() === "TITLE") {
                return true;
              }
            }
            return false;
          };
          if (checkList(rec.addedNodes) || checkList(rec.removedNodes)) {
            touchesTitle = true;
            break;
          }
        }
        if (touchesTitle || (activeDoc.head?.querySelector?.("title") ?? null) !== observedTitleEl) {
          attachTitleObserver();
          syncTitle();
        }
      });
      headMo.observe(activeDoc.head, { childList: true });
    }

    ctx.on("gemini:route", syncTitle);
    ctx.on("gemini:response-end", syncTitle);
    ctx.on("settings:cleanTabTitle", () => {
      if (activeDoc && lastRawTitle !== null) {
        const current = rawGetDocTitle(activeDoc);
        if (lastAppliedTitle === null || current === lastAppliedTitle) {
          applyIncomingTitle(activeDoc, lastRawTitle);
          return;
        }
      }
      lastAppliedTitle = null;
      syncTitle();
    });

    ctx.cleanup(() => {
      disposed = true;
      headMo?.disconnect();
      titleMo?.disconnect();
      headMo = null;
      titleMo = null;
      observedTitleEl = null;
      const rawToRestore = lastRawTitle;
      const appliedBeforeCleanup = lastAppliedTitle;
      lastRawTitle = null;
      lastAppliedTitle = null;
      for (let i = restoreDescriptors.length - 1; i >= 0; i--) {
        restoreDescriptors[i]();
      }
      restoreDescriptors.length = 0;
      if (
        activeDoc &&
        rawToRestore !== null &&
        appliedBeforeCleanup !== null &&
        rawGetDocTitle(activeDoc) === appliedBeforeCleanup
      ) {
        activeDoc.title = rawToRestore;
      }
    });
  },
});
