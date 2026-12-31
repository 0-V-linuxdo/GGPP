import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";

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
    let observedTitleEl: HTMLTitleElement | null = null;
    let titleMo: MutationObserver | null = null;

    const getHomeFallback = (): string => {
      const v = ctx.settings?.homeTitle;
      return typeof v === "string" && v.trim() ? v.trim() : "Gemini";
    };

    const syncTitle = () => {
      if (applying || typeof document === "undefined") return;
      const current = document.title;
      if (typeof current !== "string") return;
      if (lastAppliedTitle !== null && current === lastAppliedTitle) return;

      lastRawTitle = current;
      const next = stripGeminiTitleSuffix(current, getHomeFallback());
      if (next !== current) {
        applying = true;
        try {
          document.title = next;
          lastAppliedTitle = document.title;
        } finally {
          applying = false;
        }
      } else {
        lastAppliedTitle = null;
      }
    };

    const attachTitleObserver = () => {
      if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
      const nextTitleEl = (document.head?.querySelector?.("title") as HTMLTitleElement | null) ?? null;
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

    let headMo: MutationObserver | null = null;
    if (typeof document !== "undefined" && document.head && typeof MutationObserver !== "undefined") {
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
        if (touchesTitle || (document.head?.querySelector?.("title") ?? null) !== observedTitleEl) {
          attachTitleObserver();
          syncTitle();
        }
      });
      headMo.observe(document.head, { childList: true });
    }

    ctx.on("gemini:route", syncTitle);
    ctx.on("gemini:response-end", syncTitle);
    ctx.on("settings:cleanTabTitle", () => {
      if (lastRawTitle !== null && lastAppliedTitle !== null && document.title === lastAppliedTitle) {
        applying = true;
        try {
          document.title = lastRawTitle;
        } finally {
          applying = false;
        }
      }
      lastAppliedTitle = null;
      syncTitle();
    });

    ctx.cleanup(() => {
      headMo?.disconnect();
      titleMo?.disconnect();
      headMo = null;
      titleMo = null;
      observedTitleEl = null;
      if (
        typeof document !== "undefined" &&
        lastRawTitle !== null &&
        lastAppliedTitle !== null &&
        document.title === lastAppliedTitle
      ) {
        document.title = lastRawTitle;
      }
      lastRawTitle = null;
      lastAppliedTitle = null;
    });
  },
});
