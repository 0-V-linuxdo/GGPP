import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";
import {
  DEFAULT_UI_LANGUAGE,
  UI_LANGUAGE_OPTIONS,
  evaluateLanguageLock,
  normalizeUiLanguage,
  readRenderedLanguage,
  type RedirectAttempt,
} from "./langUrl";

const ATTEMPT_STORAGE_KEY = "ggpp:uiLanguageLock:lastAttempt";

function readLastAttempt(): RedirectAttempt | null {
  try {
    const raw = sessionStorage.getItem(ATTEMPT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RedirectAttempt>;
    if (typeof parsed?.target === "string" && typeof parsed?.at === "number" && Number.isFinite(parsed.at)) {
      return { target: parsed.target, at: parsed.at };
    }
  } catch {
    /* ignore storage errors */
  }
  return null;
}

function writeLastAttempt(attempt: RedirectAttempt | null): void {
  try {
    if (!attempt) {
      sessionStorage.removeItem(ATTEMPT_STORAGE_KEY);
    } else {
      sessionStorage.setItem(ATTEMPT_STORAGE_KEY, JSON.stringify(attempt));
    }
  } catch {
    /* ignore storage errors */
  }
}

export default definePlugin({
  id: "uiLanguageLock",
  name: "UILanguageLock",
  description:
    "Lock Gemini's UI language (Chinese or English) and switch automatically.",
  tags: ["Appearance", "Navigation"],
  icon: I.globe,
  enabledByDefault: false,
  liveSettings: true,
  updated: "2026-12-11",
  dependencies: ["gemini"],
  settings: {
    language: {
      type: "select",
      label: "UI Language",
      description:
        "Target UI language for Gemini. Changing this option reloads the page with the matching ?hl= parameter.",
      default: DEFAULT_UI_LANGUAGE,
      options: [...UI_LANGUAGE_OPTIONS],
    },
  },
  start(ctx) {
    const applyLock = (fromSettingsChange = false) => {
      const targetLang = normalizeUiLanguage(ctx.settings.language);
      const pageWin =
        (typeof unsafeWindow !== "undefined" ? (unsafeWindow as unknown as { WIZ_global_data?: Record<string, unknown> }) : null) ??
        (window as unknown as { WIZ_global_data?: Record<string, unknown> });
      const renderedLang = readRenderedLanguage(document, pageWin?.WIZ_global_data ?? null);
      if (fromSettingsChange) {
        writeLastAttempt(null);
      }
      const now = Date.now();
      const decision = evaluateLanguageLock({
        href: location.href,
        renderedLang,
        targetLang,
        lastAttempt: fromSettingsChange ? null : readLastAttempt(),
        now,
      });

      if (decision.action === "redirect" && decision.targetUrl) {
        writeLastAttempt({ target: targetLang, at: now });
        location.replace(decision.targetUrl);
        return;
      }

      if (decision.action === "sync-url" && decision.targetUrl) {
        const syncTarget = decision.targetUrl;
        const doSync = () => {
          if (location.href === syncTarget) return;
          try {
            const cur = new URL(location.href);
            const target = new URL(syncTarget);
            if (cur.origin !== target.origin || cur.pathname !== target.pathname) return;
            history.replaceState(history.state, "", syncTarget);
          } catch {
            /* ignore history errors */
          }
        };
        if (document.readyState === "complete") {
          doSync();
        } else {
          window.addEventListener("load", () => ctx.setTimeout(doSync, 0), { once: true, signal: ctx.signal });
        }
      }
    };

    ctx.on("settings:uiLanguageLock", () => applyLock(true));
    ctx.on("gemini:route", () => applyLock(false));
    applyLock(false);
  },
});
