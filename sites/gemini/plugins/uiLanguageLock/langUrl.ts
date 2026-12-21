export type UiLanguage = "zh-CN" | "zh-TW" | "en";

export const UI_LANGUAGE_OPTIONS = [
  { value: "zh-CN", label: "中文 (简体 / zh-CN)" },
  { value: "zh-TW", label: "中文 (繁體 / zh-TW)" },
  { value: "en", label: "English (en)" },
] as const;

export const DEFAULT_UI_LANGUAGE: UiLanguage = "zh-CN";
export const REDIRECT_COOLDOWN_MS = 15_000;

export interface RedirectAttempt {
  target: string;
  at: number;
}

export interface LanguageLockDecision {
  action: "redirect" | "sync-url" | "noop";
  targetUrl?: string;
  reason: string;
}

export function normalizeLangTag(tag: string | null | undefined): string {
  return String(tag ?? "")
    .trim()
    .replace(/_/g, "-")
    .toLowerCase();
}

export function normalizeUiLanguage(raw: unknown): UiLanguage {
  const norm = normalizeLangTag(typeof raw === "string" ? raw : "");
  if (norm === "en" || norm.startsWith("en-")) return "en";
  if (
    norm === "zh-tw" ||
    norm === "zh-hk" ||
    norm === "zh-mo" ||
    norm === "zh-hant" ||
    norm.startsWith("zh-hant-")
  ) {
    return "zh-TW";
  }
  return DEFAULT_UI_LANGUAGE;
}

export function matchesUiLanguage(actualLang: string | null | undefined, target: UiLanguage): boolean {
  const norm = normalizeLangTag(actualLang);
  if (!norm) return false;
  if (target === "en") {
    return norm === "en" || norm.startsWith("en-");
  }
  if (target === "zh-TW") {
    return (
      norm === "zh-tw" ||
      norm === "zh-hk" ||
      norm === "zh-mo" ||
      norm === "zh-hant" ||
      norm.startsWith("zh-hant-")
    );
  }
  return (
    norm === "zh" ||
    norm === "zh-cn" ||
    norm === "zh-hans" ||
    norm.startsWith("zh-hans-") ||
    norm === "zh-sg"
  );
}

export function readRenderedLanguage(
  doc?: { documentElement?: { lang?: string | null } | null } | null,
  wiz?: Record<string, unknown> | null,
): string {
  const htmlLang = doc?.documentElement?.lang;
  if (typeof htmlLang === "string" && htmlLang.trim()) return htmlLang.trim();
  const wizLang = wiz?.TuX5cc;
  if (typeof wizLang === "string" && wizLang.trim()) return wizLang.trim();
  return "";
}

export function buildLockedLanguageUrl(href: string, target: UiLanguage): string {
  const url = new URL(href);
  url.searchParams.set("hl", target);
  return url.toString();
}

export function evaluateLanguageLock(input: {
  href: string;
  renderedLang: string;
  targetLang: UiLanguage;
  lastAttempt: RedirectAttempt | null;
  now: number;
  cooldownMs?: number;
}): LanguageLockDecision {
  const { href, renderedLang, targetLang, lastAttempt, now, cooldownMs = REDIRECT_COOLDOWN_MS } = input;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { action: "noop", reason: "invalid-url" };
  }

  const urlHl = url.searchParams.get("hl");
  const targetUrl = buildLockedLanguageUrl(href, targetLang);
  if (!normalizeLangTag(renderedLang)) {
    return { action: "noop", reason: "lang-unknown" };
  }
  const renderedMatches = matchesUiLanguage(renderedLang, targetLang);

  if (renderedMatches) {
    if (urlHl !== targetLang) {
      return { action: "sync-url", targetUrl, reason: "preserve-hl-param" };
    }
    return { action: "noop", reason: "already-locked" };
  }

  const withinCooldown =
    !!lastAttempt &&
    lastAttempt.target === targetLang &&
    now - lastAttempt.at >= 0 &&
    now - lastAttempt.at < cooldownMs;

  if (withinCooldown) {
    return { action: "noop", reason: "loop-guard" };
  }

  return { action: "redirect", targetUrl, reason: "language-mismatch" };
}
