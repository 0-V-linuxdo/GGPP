import { definePlugin } from "../../shims/types";
import {h, isEditable, nextFrame, sleep} from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { cleanModelName, collectSpacedNodeText, extractModelTriggerName, readableText, stripThinkingLevelSuffix, type GeminiApi } from "../gemini";
import type { UiApi } from "../ui";

/** Pin models from Gemini's model picker as one-click chips next to it; Ctrl+M cycles the pinned ones. */

interface Mode {
  id: string;
  name: string;
  hint: string;
}

export type ModeThinkingLevel = "low" | "medium" | "high";

export interface ThinkingLevelEntryCopy {
  title: string;
  subtitle: string;
}

export interface ThinkingMenuCopy {
  headerTitle: string;
  levels: Record<ModeThinkingLevel, ThinkingLevelEntryCopy>;
}

export type PickerLocale = "en" | "zh-CN" | "zh-TW";

export interface ModelsApi {
  /** Name of the selected model as the picker shows it. */
  current(): string;
  /** Explicit thinking level badge shown on the model picker trigger, if any. */
  currentThinkingLevel?(): ModeThinkingLevel | undefined;
  /** Localized native thinking-level header & option copy matching Gemini's mode picker. */
  thinkingMenuCopy?(): ThinkingMenuCopy;
  list(): { id: string; name: string; hint: string }[];
  /** Switch to the model with this catalog name, and optionally select its thinking level (`"low" | "medium" | "high"`). */
  pickByName(name: string, thinkingLevel?: string): Promise<boolean>;
  /** Switch model + thinking level and return the previously active thinking level for post-send restoration. */
  pickModelAndThinking?(
    name: string,
    thinkingLevel?: string,
  ): Promise<{ ok: boolean; switched: boolean; previousThinkingLevel?: ModeThinkingLevel }>;
}

const OPTION = "[data-test-id^='bard-mode-option-'], [data-testid^='bard-mode-option-']";
const CLOSED_OVERLAY_SEL = "[hidden], [aria-hidden='true'], [data-closed], [data-ending-style], [data-state='closed']";
const NON_MODEL_MENU_SEL = "#ggpp-layer, #at-mentions-v2-panel, .at-mentions-v2-panel, .at-mentions-menu-redesign-panel, [id^='at-mentions-'], at-mentions-menu, at-mention-menu, mention-menu, .simplified-input-menu, .toolbox-drawer-menu";

const MODEL_OPTION_BADGE_LINE_RE = /^(?:new|beta|preview|experimental|全新|新|測試版|测试版|預覽版|预览版)$/i;
const MODEL_OPTION_LOCKED_DESC_RE = /\b(?:locked|upgrade\s+to\s+unlock)\b|已鎖定|已锁定|升級即可解鎖|升级即可解锁/i;
const MODEL_AUTO_NAME_RE = /^(?:auto|自動|自动|自動選択|자동)$/i;
const MODEL_TIER_HEADING_RE =
  /^(?:everyday\s+help|quick\s+everyday\s+help|fast\s+all[-\s]around\s+help|best\s+for\s+everyday\s+tasks|deeper\s+analysis|code\s*(?:&|and)\s*complex\s+work|reasoning,?\s*math\s*(?:&|,?\s*and)\s*code|complex\s+(?:tasks|math\s+and\s+code)|adapts\s+to\s+your\s+needs|日常帮助|日常幫助|日常协助|日常協助|全天候貼心協助|全天候贴心协助|更深入的分析|更深入分析|深入分析|深度分析|代码和复杂工作|程式碼和複雜工作|程式碼與複雜工作|代码与复杂工作|编程与复杂(?:工作|任务)|根據需求調整回覆|根据需求调整回复)$/i;
const KNOWN_MODEL_NAME_RE =
  /^(?:auto|fast|flash|pro|thinking|ultra|nano|helium|neon|argon|krypton|xenon|radon|carbon|silicon|titan|(?:gemini\s+)?\d+(?:\.\d+)?(?:\s+(?:flash|pro|thinking|ultra|nano|exp|experimental|preview)(?:[-\s][a-z0-9.]+)*)?|自動|自动|快速|快捷|思考|思考型|專業版|专业版|氦|氖|氬|氩|氪|氙|碳)$/i;
const CONCATENATED_TIER_MODEL_RE =
  /^(everyday\s+help|deeper\s+analysis|code\s*(?:&|and)\s*complex\s+work|日常帮助|日常幫助|日常协助|日常協助|全天候貼心協助|全天候贴心协助|更深入的分析|更深入分析|深入分析|深度分析|代码和复杂工作|程式碼和複雜工作|程式碼與複雜工作|代码与复杂工作|编程与复杂(?:工作|任务))\s*(helium|neon|argon|krypton|xenon|radon|carbon|fast|flash|pro|thinking|ultra|(?:gemini\s+)?\d+(?:\.\d+)?\s*(?:flash|pro|thinking|ultra)|快速|思考|思考型|專業版|专业版|氦|氖|碳)$/i;
const MODEL_OPTION_NOISE_SEL =
  "script, style, mat-icon, gem-icon, svg, [fonticon], [data-mat-icon-name], [aria-hidden='true'], .google-symbols, .lumi-symbols, .material-icons, .material-symbols-outlined, .material-symbols-rounded, .cdk-visually-hidden, .sr-only, [class*='ggpp-'], [id^='ggpp-'], [data-ggpp-own]";
const THINKING_LEVEL_OPTION_NAME_RE =
  /^(?:low|medium|med|high|standard|extended|deep\s*think|minimal|低|中|高|標準|标准|深度思考|極低|极低|낮음|중간|높음)$/i;
const THINKING_SUBMENU_HEADER_RE =
  /^(?:thinking\s+level|thinking\s+effort|思考等级|思考等級|思考程度|思考级别|思考級別|思考レベル|사고\s*수준)(?:$|\s|[:：]|low|medium|high|standard|extended|deep\s*think|minimal|低|中|高|標準|标准|深度思考|極低|极低|낮음|중간|높음)/i;
const TRIGGER_ARIA_PATTERNS = [
  /currently\s+(.+)$/i,
  /^(?:selected\s+model|model|mode)\s*[:：]\s*(.+)$/i,
  /^(?:所選模型|当前模型|目前模型|已选模型|模型)\s*[:：]\s*(.+)$/i,
];
const THINKING_SUFFIX_CAPTURE_RE =
  /(?:\s+|[·•—–-]\s*|\(\s*)(deep\s+think|standard|extended|medium|med|high|low|minimal|低|中|高|標準|标准|深度思考|極低|极低|낮음|중간|높음)\s*\)?$/i;
const THINKING_SUBMENU_PREFIX_TOKEN_RE =
  /^(deep\s*think|standard|extended|medium|med|high|low|minimal|深度思考|標準|标准|極低|极低|低|中|高|낮음|중간|높음)(?:$|\s|快速|深度|超级|適合|适合|平衡|深入|faster|balanced|deeper)/i;

export function normalizeModeThinkingLevel(raw: unknown): ModeThinkingLevel | undefined {
  if (typeof raw !== "string") return undefined;
  const s = cleanModelName(raw).toLowerCase();
  if (!s) return undefined;
  if (
    s === "high" ||
    s === "extended" ||
    s === "deep think" ||
    s === "deepthink" ||
    s === "高" ||
    s === "深度思考" ||
    s === "높음"
  ) {
    return "high";
  }
  if (s === "medium" || s === "med" || s === "中" || s === "중간") {
    return "medium";
  }
  if (
    s === "low" ||
    s === "standard" ||
    s === "minimal" ||
    s === "低" ||
    s === "标准" ||
    s === "標準" ||
    s === "极低" ||
    s === "極低" ||
    s === "낮음"
  ) {
    return "low";
  }
  return undefined;
}

/**
 * Extract explicit thinking level badge (`"low" | "medium" | "high"`) from Gemini's model picker trigger
 * (`<bdi>Carbon</bdi> <bdi>高</bdi>` or `"Carbon High"`). Returns `undefined` when no badge is rendered
 * (such as `Auto`, or Chat-mode `Low` where Gemini omits the secondary badge).
 */
export function extractTriggerThinkingLevel(btn: Element | null | undefined): ModeThinkingLevel | undefined {
  if (!btn) return undefined;
  const ggppAttrLvl = normalizeModeThinkingLevel(btn.getAttribute?.("data-ggpp-thinking-level"));
  if (ggppAttrLvl) return ggppAttrLvl;
  let clone: Element | null = null;
  if (typeof btn.cloneNode === "function") {
    clone = btn.cloneNode(true) as Element;
    try {
      clone.querySelectorAll?.(MODEL_OPTION_NOISE_SEL).forEach((n) => n.remove());
    } catch {
      /* ignore minimal test DOMs */
    }
    try {
      const bdis = clone.querySelectorAll ? Array.from(clone.querySelectorAll("bdi")) : [];
      if (bdis.length >= 2) {
        const secondary = normalizeModeThinkingLevel(bdis[bdis.length - 1].textContent);
        if (secondary) return secondary;
      }
    } catch {
      /* ignore minimal test DOMs */
    }
  }
  const aria = (btn.getAttribute?.("aria-label") ?? "").trim();
  for (const re of TRIGGER_ARIA_PATTERNS) {
    const m = aria.match(re);
    if (m?.[1]) {
      const cleaned = cleanModelName(m[1]);
      const cap = cleaned.match(THINKING_SUFFIX_CAPTURE_RE);
      if (cap?.[1]) {
        const lvl = normalizeModeThinkingLevel(cap[1]);
        if (lvl) return lvl;
      }
    }
  }
  const raw = cleanModelName(clone ? collectSpacedNodeText(clone) : readableText(btn as HTMLElement));
  const cap = raw.match(THINKING_SUFFIX_CAPTURE_RE);
  return cap?.[1] ? normalizeModeThinkingLevel(cap[1]) : undefined;
}

export function matchThinkingSubmenuOptionLevel(el: HTMLElement | null | undefined): ModeThinkingLevel | undefined {
  if (!el) return undefined;
  const lines = collectModelOptionLines(el);
  if (!lines.length) return undefined;
  const direct = normalizeModeThinkingLevel(lines[0]);
  if (direct) return direct;
  const m = lines[0].match(THINKING_SUBMENU_PREFIX_TOKEN_RE);
  return m?.[1] ? normalizeModeThinkingLevel(m[1]) : undefined;
}

export function extractSubmenuTriggerCurrentLevel(el: HTMLElement | null | undefined): ModeThinkingLevel | undefined {
  if (!el) return undefined;
  const lines = collectModelOptionLines(el);
  for (let i = lines.length - 1; i >= 0; i--) {
    const direct = normalizeModeThinkingLevel(lines[i]);
    if (direct) return direct;
    const stripped = lines[i]
      .replace(/^(?:thinking\s+level|thinking\s+effort|思考等级|思考等級|思考程度|思考级别|思考級別|思考レベル|사고\s*수준)\s*[:：]?\s*/i, "")
      .trim();
    const afterHeader = normalizeModeThinkingLevel(stripped);
    if (afterHeader) return afterHeader;
  }
  return undefined;
}

export function isThinkingLevelMenuOption(el: HTMLElement | null | undefined): boolean {
  if (!el) return false;
  const rawTestId = (
    el.dataset?.testId ??
    el.getAttribute?.("data-test-id") ??
    el.getAttribute?.("data-testid") ??
    ""
  ).toLowerCase();
  if (rawTestId.startsWith("bard-mode-option-")) return false;
  if (el.getAttribute?.("aria-haspopup") === "menu") return true;
  const rawValue = (el.getAttribute?.("value") ?? "").trim().toLowerCase();
  if (rawValue === "thinking_level" || rawValue === "thinking-level") return true;
  if (el.hasAttribute?.("data-ggpp-task-thinking-item") || el.hasAttribute?.("data-ggpp-task-thinking-level")) {
    return true;
  }
  if (rawTestId.includes("thinking-level") || rawTestId.includes("thinking_level")) return true;

  const lines = collectModelOptionLines(el);
  if (!lines.length) return false;
  if (THINKING_SUBMENU_HEADER_RE.test(lines[0])) return true;
  if (THINKING_LEVEL_OPTION_NAME_RE.test(lines[0])) return true;
  return THINKING_SUBMENU_PREFIX_TOKEN_RE.test(lines[0]);
}

export function isThinkingLevelSubmenu(menu: HTMLElement | null | undefined): boolean {
  if (!menu || typeof menu.querySelectorAll !== "function") return false;
  if (typeof menu.querySelector === "function" && menu.querySelector(OPTION)) {
    return false;
  }
  const radios = Array.from(menu.querySelectorAll<HTMLElement>("[role='menuitemradio']"));
  if (radios.length > 0 && radios.every((el) => isThinkingLevelMenuOption(el))) {
    return true;
  }
  return false;
}

const CJK_CHAR_RE = /[\u4e00-\u9fff]/;
const TRAD_CJK_HINT_RE = /[選等級與程式碼複雜應極適]/;

export function resolvePickerLocale(opts?: {
  hints?: readonly string[];
  triggerAria?: string | null;
  docLang?: string | null;
}): PickerLocale {
  const hints = (opts?.hints ?? []).map((h) => h.trim()).filter(Boolean);
  if (hints.length > 0) {
    const joined = hints.join(" ");
    if (CJK_CHAR_RE.test(joined)) {
      return TRAD_CJK_HINT_RE.test(joined) ? "zh-TW" : "zh-CN";
    }
    if (/[a-z]{3,}/i.test(joined)) return "en";
  }
  const aria = (opts?.triggerAria ?? "").trim();
  if (aria) {
    if (CJK_CHAR_RE.test(aria)) {
      return TRAD_CJK_HINT_RE.test(aria) ? "zh-TW" : "zh-CN";
    }
    if (/\b(?:selected|currently|model|mode)\b/i.test(aria)) return "en";
  }
  const lang = (opts?.docLang ?? "").trim().toLowerCase();
  if (lang.startsWith("zh-tw") || lang.startsWith("zh-hk") || lang.startsWith("zh-hant")) return "zh-TW";
  if (lang.startsWith("zh")) return "zh-CN";
  return "en";
}

export function resolveDefaultThinkingMenuCopy(locale: PickerLocale = "en"): ThinkingMenuCopy {
  if (locale === "zh-TW") {
    return {
      headerTitle: "思考等級",
      levels: {
        low: { title: "低", subtitle: "快速、高效率" },
        medium: { title: "中", subtitle: "適中深度" },
        high: { title: "高", subtitle: "極致詳盡" },
      },
    };
  }
  if (locale === "zh-CN") {
    return {
      headerTitle: "思考等级",
      levels: {
        low: { title: "低", subtitle: "快速、高效" },
        medium: { title: "中", subtitle: "深度适中" },
        high: { title: "高", subtitle: "超级详尽" },
      },
    };
  }
  return {
    headerTitle: "Thinking level",
    levels: {
      low: { title: "Low", subtitle: "Fast and efficient" },
      medium: { title: "Medium", subtitle: "Balanced depth" },
      high: { title: "High", subtitle: "Extra thorough" },
    },
  };
}

export function resolveFallbackModelTierHint(modelName: string, locale: PickerLocale = "en"): string {
  const s = cleanModelName(modelName).toLowerCase();
  if (!s) return "";
  if (MODEL_AUTO_NAME_RE.test(s)) {
    return locale === "zh-TW" ? "根據需求調整回覆" : locale === "zh-CN" ? "根据需求调整回复" : "Adapts to your needs";
  }
  if (/\b(?:helium|flash|fast)\b|^(?:快速|快捷|氦)$/.test(s)) {
    return locale === "zh-TW" ? "日常協助" : locale === "zh-CN" ? "日常帮助" : "Everyday help";
  }
  if (/\b(?:neon|pro|thinking)\b|^(?:思考|思考型|氖)$/.test(s)) {
    return locale === "zh-TW" ? "深入分析" : locale === "zh-CN" ? "更深入的分析" : "Deeper analysis";
  }
  if (/\b(?:carbon|ultra)\b|^(?:专业版|專業版|碳)$/.test(s)) {
    return locale === "zh-TW" ? "程式碼與複雜工作" : locale === "zh-CN" ? "代码和复杂工作" : "Code & complex work";
  }
  return "";
}

export function extractThinkingSubmenuHeaderTitle(el: HTMLElement | null | undefined): string | undefined {
  if (!el) return undefined;
  const lines = collectModelOptionLines(el);
  if (!lines.length) return undefined;
  const first = cleanModelName(lines[0]);
  if (!first || !THINKING_SUBMENU_HEADER_RE.test(first)) return undefined;
  if (lines.length >= 2 && normalizeModeThinkingLevel(lines[lines.length - 1])) {
    return first;
  }
  const stripped = first
    .replace(/(?:\s*[:：]\s*|\s+)(?:deep\s*think|standard|extended|medium|med|high|low|minimal|低|中|高|標準|标准|深度思考|極低|极低|낮음|중간|높음)$/i, "")
    .trim();
  return stripped || first;
}

export function extractThinkingSubmenuCopyFromRadios(
  radios: readonly HTMLElement[],
): Partial<Record<ModeThinkingLevel, ThinkingLevelEntryCopy>> {
  const out: Partial<Record<ModeThinkingLevel, ThinkingLevelEntryCopy>> = {};
  for (const radio of radios) {
    const lvl = matchThinkingSubmenuOptionLevel(radio);
    if (!lvl) continue;
    const lines = collectModelOptionLines(radio).filter((l) => !MODEL_OPTION_BADGE_LINE_RE.test(l));
    if (!lines.length) continue;
    const title = cleanModelName(lines[0]);
    const subtitle = cleanModelName(lines.slice(1).join(" "));
    if (title) {
      out[lvl] = { title, subtitle };
    }
  }
  return out;
}

export function isOptionLocked(el: HTMLElement): boolean {
  if ((el as HTMLButtonElement).disabled) return true;
  if (el.getAttribute?.("aria-disabled") === "true") return true;
  if (
    el.hasAttribute?.("disabled") ||
    el.hasAttribute?.("data-disabled") ||
    el.hasAttribute?.("data-locked") ||
    el.getAttribute?.("data-ggpp-cleaner-locked-model") === "1"
  ) {
    return true;
  }
  const rawTestId = (
    el.dataset?.testId ??
    el.getAttribute?.("data-test-id") ??
    el.getAttribute?.("data-testid") ??
    ""
  ).toLowerCase();
  if (rawTestId.includes("upsell")) return true;
  if (rawTestId.startsWith("bard-mode-option-") && el.getAttribute?.("aria-haspopup") === "dialog") {
    return true;
  }
  const ariaDesc = `${el.getAttribute?.("aria-description") ?? ""} ${el.getAttribute?.("aria-label") ?? ""}`;
  if (MODEL_OPTION_LOCKED_DESC_RE.test(ariaDesc)) return true;
  if (
    el.querySelector?.(
      "[data-test-id*='upsell' i], [data-testid*='upsell' i], [fonticon='lock'], [data-mat-icon-name='lock'], [fonticon='lock_outline'], [data-mat-icon-name='lock_outline']",
    )
  ) {
    return true;
  }
  if (typeof el.querySelectorAll === "function") {
    for (const node of Array.from(el.querySelectorAll("span, i, mat-icon, gem-icon"))) {
      if (typeof node.childElementCount === "number" && node.childElementCount > 0) continue;
      const t = (node.textContent ?? "").trim().toLowerCase();
      if (t === "lock" || t === "lock_outline") return true;
    }
  }
  return false;
}

export function splitConcatenatedTierModel(raw: string | null | undefined): { name: string; hint: string } | null {
  const cleaned = cleanModelName(raw);
  if (!cleaned) return null;
  const m = cleaned.match(CONCATENATED_TIER_MODEL_RE);
  if (!m) return null;
  const hint = cleanModelName(m[1]);
  const name = cleanModelName(m[2]);
  return name && hint ? { name, hint } : null;
}

export function isTierDescriptionLine(line: string | null | undefined): boolean {
  const s = cleanModelName(line);
  if (!s) return false;
  if (MODEL_TIER_HEADING_RE.test(s)) return true;
  if (KNOWN_MODEL_NAME_RE.test(s)) return false;
  if (/\b(?:everyday|analysis|complex\s+work|adapts\s+to|reasoning)\b/i.test(s)) return true;
  return false;
}

function collectModelOptionLines(el: HTMLElement): string[] {
  const pushLines = (acc: string[], raw: string) => {
    for (const part of raw.split("\n")) {
      const cleaned = cleanModelName(part);
      if (!cleaned) continue;
      const split = splitConcatenatedTierModel(cleaned);
      if (split) {
        acc.push(split.hint, split.name);
      } else {
        acc.push(cleaned);
      }
    }
  };

  const childNodes = (el as { childNodes?: ArrayLike<Node> }).childNodes;
  if (childNodes && typeof childNodes.length === "number" && childNodes.length > 0) {
    const domChunks: string[] = [];
    const walk = (node: Node) => {
      if (node.nodeType === 3) {
        pushLines(domChunks, node.textContent ?? "");
        return;
      }
      if (node.nodeType !== 1) return;
      const elem = node as HTMLElement;
      if (elem !== el) {
        if (elem.hidden === true || elem.hasAttribute?.("hidden")) return;
        if (elem.matches?.(MODEL_OPTION_NOISE_SEL)) return;
        const style = elem.getAttribute?.("style") ?? "";
        if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test(style)) return;
      }
      const kids = (elem as { childNodes?: ArrayLike<Node> }).childNodes;
      if (kids && typeof kids.length === "number" && kids.length > 0) {
        for (let i = 0; i < kids.length; i++) walk(kids[i]);
        return;
      }
      pushLines(domChunks, elem.textContent ?? "");
    };
    walk(el);
    if (domChunks.length > 0) return domChunks;
  }

  const fallback: string[] = [];
  pushLines(fallback, readableText(el));
  return fallback;
}

/**
 * Extract `{ name, hint }` from a model picker option across Chat mode (`name` on line 0,
 * `hint` below) and Neon Island / Policy mode (`Everyday help` + `Helium`, `Deeper analysis` +
 * `Neon`, `Code & complex work` + `Carbon`), even when Island `[role="menuitemradio"]` options
 * omit `data-test-id` or separate title/model into sibling `<span>` elements alongside an `<svg>`.
 */
export function extractModelOptionMeta(
  el: HTMLElement,
  activeTriggerName = "",
  opts?: { menuTrailingModel?: boolean },
): { name: string; hint: string } {
  const rawLines = collectModelOptionLines(el);
  const nonBadgeLines = rawLines.filter((l) => !MODEL_OPTION_BADGE_LINE_RE.test(l));
  const filtered = nonBadgeLines.length > 0 ? nonBadgeLines : rawLines;
  if (!filtered.length) return { name: "", hint: "" };
  if (filtered.length === 1) {
    const split = splitConcatenatedTierModel(filtered[0]);
    return split ?? { name: filtered[0], hint: "" };
  }

  const rawTestId = (
    el.dataset?.testId ??
    el.getAttribute?.("data-test-id") ??
    el.getAttribute?.("data-testid") ??
    ""
  ).toLowerCase();
  const activeLower = cleanModelName(activeTriggerName).toLowerCase();
  const isChecked =
    el.getAttribute?.("aria-checked") === "true" || el.getAttribute?.("aria-selected") === "true";
  const lastLine = filtered[filtered.length - 1];
  const firstLine = filtered[0];

  const firstIsAuto = MODEL_AUTO_NAME_RE.test(firstLine) && !KNOWN_MODEL_NAME_RE.test(lastLine);
  const trailingIsModelName =
    !firstIsAuto &&
    (rawTestId.includes("policy-mode:") ||
      (isChecked &&
        Boolean(activeLower) &&
        lastLine.toLowerCase() === activeLower &&
        firstLine.toLowerCase() !== activeLower) ||
      (isTierDescriptionLine(firstLine) && !isTierDescriptionLine(lastLine)) ||
      (!KNOWN_MODEL_NAME_RE.test(firstLine) && KNOWN_MODEL_NAME_RE.test(lastLine)) ||
      (Boolean(opts?.menuTrailingModel) && !KNOWN_MODEL_NAME_RE.test(firstLine)));

  if (trailingIsModelName) {
    return {
      name: lastLine,
      hint: filtered.slice(0, -1).filter((l) => !MODEL_OPTION_BADGE_LINE_RE.test(l)).join(" "),
    };
  }
  return {
    name: firstLine,
    hint: filtered.slice(1).filter((l) => !MODEL_OPTION_BADGE_LINE_RE.test(l)).join(" "),
  };
}

function slugifyModelId(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Self-heal any previously persisted `catalog` entries where tier descriptions (`Everyday help`,
 * `Deeper analysis`) or merged strings (`Code & complex workCarbon`) were stored as `Mode.name`.
 */
export function sanitizeModelCatalog(
  rawModes: readonly Mode[],
): { modes: Mode[]; changed: boolean; needsRefresh: boolean } {
  let changed = false;
  let needsRefresh = false;
  const seen = new Set<string>();
  const out: Mode[] = [];

  for (const m of rawModes) {
    if (!m || typeof m.name !== "string") {
      changed = true;
      continue;
    }
    let name = cleanModelName(m.name);
    let hint = cleanModelName(m.hint ?? "");
    let id = String(m.id ?? "").trim();
    const oldSlug = slugifyModelId(name);

    const splitName = splitConcatenatedTierModel(name);
    if (splitName) {
      name = splitName.name;
      hint = hint || splitName.hint;
      changed = true;
    } else if (hint && isTierDescriptionLine(name) && !isTierDescriptionLine(hint)) {
      const prevName = name;
      name = hint;
      hint = prevName;
      changed = true;
    } else if (!hint && isTierDescriptionLine(name)) {
      needsRefresh = true;
      changed = true;
      continue;
    }

    if (!name) {
      changed = true;
      continue;
    }
    if (!id || id === oldSlug) {
      const nextSlug = slugifyModelId(name) || "model";
      if (id !== nextSlug) {
        id = nextSlug;
        changed = true;
      }
    }
    if (name !== m.name || hint !== (m.hint ?? "")) changed = true;
    if (seen.has(id)) {
      changed = true;
      continue;
    }
    seen.add(id);
    out.push({ id, name, hint });
  }
  return { modes: out, changed, needsRefresh };
}

/** Repair a saved per-message model label (e.g. `"Code & complex workCarbon"` -> `"Carbon"`). */
export function repairSavedModelLabel(
  raw: string | null | undefined,
  catalog?: readonly { name: string; hint?: string }[],
): string {
  const cleaned = stripThinkingLevelSuffix(raw);
  if (!cleaned) return "";
  const split = splitConcatenatedTierModel(cleaned);
  if (split) return split.name;
  if (catalog?.length && isTierDescriptionLine(cleaned)) {
    const lower = cleaned.toLowerCase();
    const byHint = catalog.find((c) => cleanModelName(c.hint).toLowerCase() === lower);
    if (byHint) return cleanModelName(byHint.name);
  }
  return cleaned;
}

function isMenuContainerClosed(menu: HTMLElement): boolean {
  if (menu.hidden) return true;
  if (menu.closest?.(CLOSED_OVERLAY_SEL)) return true;
  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    try {
      const cs = window.getComputedStyle(menu);
      if (cs && (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0")) return true;
    } catch {
      /* ignore in test stubs */
    }
  }
  return false;
}

/**
 * Derive a stable model option ID from `data-test-id` / `data-testid` when present,
 * or safely fall back to a normalized slug from the cleaned model name (for Island UI
 * `[role="menuitemradio"]` options that omit `data-test-id`).
 */
export function getModelOptionId(el: HTMLElement, cleanedName = ""): string {
  const rawTestId =
    el.dataset?.testId ??
    el.getAttribute?.("data-test-id") ??
    el.getAttribute?.("data-testid") ??
    "";
  if (rawTestId) {
    const stripped = rawTestId.replace(/^bard-mode-option-/, "").trim();
    if (stripped) return stripped;
  }
  const fallbackName = cleanedName || extractModelOptionMeta(el).name;
  const slug = fallbackName
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "model";
}

/**
 * Find model picker option elements across both legacy Angular (`bard-mode-option-*`)
 * and Island UI BaseUI/FloatingUI menus (`[role="menu"]` with `[role="menuitemradio"]` /
 * `[role="menuitem"]` opened by the model trigger button).
 */
export function findModelMenuOptions(
  root: ParentNode = document,
  triggerEl?: HTMLElement | null,
): HTMLElement[] {
  if (!root || typeof root.querySelectorAll !== "function") return [];

  const legacy = Array.from(root.querySelectorAll<HTMLElement>(OPTION)).filter(
    (el) => !isOptionLocked(el) && !isThinkingLevelMenuOption(el) && !el.closest?.(CLOSED_OVERLAY_SEL),
  );
  if (legacy.length > 0) return legacy;

  const btn =
    triggerEl ??
    (typeof root.querySelector === "function"
      ? root.querySelector<HTMLElement>(
          "[data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button'], bard-mode-switcher button",
        )
      : null);
  const triggerExpanded = Boolean(
    btn &&
      (btn.getAttribute?.("aria-expanded") === "true" ||
        btn.hasAttribute?.("data-popup-open") ||
        btn.getAttribute?.("data-state") === "open"),
  );

  const candidateMenus: HTMLElement[] = [];
  const seenMenus = new Set<HTMLElement>();
  const addMenu = (menu: HTMLElement | null | undefined) => {
    if (!menu || seenMenus.has(menu)) return;
    if (menu.closest?.(NON_MODEL_MENU_SEL) || isMenuContainerClosed(menu)) return;
    seenMenus.add(menu);
    candidateMenus.push(menu);
  };

  if (btn) {
    const controlledIds = `${btn.getAttribute?.("aria-controls") ?? ""} ${btn.getAttribute?.("aria-owns") ?? ""}`
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    for (const id of controlledIds) {
      const target =
        typeof (root as Document).getElementById === "function"
          ? (root as Document).getElementById(id)
          : root.querySelector<HTMLElement>(`#${id}`);
      if (!target) continue;
      if (target.matches?.("[role='menu']")) addMenu(target);
      else addMenu(target.querySelector?.<HTMLElement>("[role='menu']") ?? target);
    }
  }

  if (triggerExpanded && candidateMenus.length === 0) {
    for (const menu of Array.from(
      root.querySelectorAll<HTMLElement>(
        "[data-base-ui-portal] [role='menu'], [data-floating-ui-portal] [role='menu'], [role='menu']",
      ),
    )) {
      addMenu(menu);
    }
  }

  for (const menu of candidateMenus) {
    if (isThinkingLevelSubmenu(menu)) continue;
    const radios = Array.from(menu.querySelectorAll<HTMLElement>("[role='menuitemradio']")).filter(
      (el) => !isOptionLocked(el) && !isThinkingLevelMenuOption(el),
    );
    if (radios.length > 0) return radios;
    const items = Array.from(menu.querySelectorAll<HTMLElement>("[role='menuitem']")).filter(
      (el) => !isOptionLocked(el) && !isThinkingLevelMenuOption(el),
    );
    if (items.length > 0) return items;
  }

  return [];
}

/**
 * Center the model picker popup horizontally on the model trigger button,
 * clamped safely inside the viewport, with a clean gap above (or below) the trigger.
 */
export function computeCenteredMenuPosition(
  triggerRect: { left: number; width: number; top: number; bottom: number },
  paneSize: { width: number; height: number },
  viewport: { width: number; height: number },
  gap = 8,
  margin = 8,
): { left: number; top?: number; bottom?: number } {
  const triggerCenter = triggerRect.left + triggerRect.width / 2;
  const idealLeft = Math.round(triggerCenter - paneSize.width / 2);
  const maxLeft = Math.max(margin, Math.round(viewport.width - paneSize.width - margin));
  const left = Math.max(margin, Math.min(idealLeft, maxLeft));

  const spaceAbove = triggerRect.top - gap - margin;
  const spaceBelow = viewport.height - triggerRect.bottom - gap - margin;
  if (spaceAbove >= paneSize.height || spaceAbove >= spaceBelow) {
    const bottom = Math.max(margin, Math.round(viewport.height - triggerRect.top + gap));
    return { left, bottom };
  }
  const top = Math.max(margin, Math.round(triggerRect.bottom + gap));
  return { left, top };
}

const CHEVRON_LIGATURE_RE =
  /^(?:keyboard_arrow_down|keyboard_arrow_up|expand_more|expand_less|arrow_drop_down|arrow_drop_up|stat_minus_1|stat_1)$/i;

/**
 * Mark leaf icon spans inside Gemini's model picker trigger (e.g. Island UI's
 * `<span>keyboard_arrow_down</span>`) so `body.ggpp-ms-no-chevron` can hide them reliably.
 */
export function markTriggerChevrons(root: ParentNode | null | undefined): number {
  if (!root || typeof root.querySelectorAll !== "function") return 0;
  let marked = 0;
  for (const el of Array.from(root.querySelectorAll("span, i, mat-icon, gem-icon"))) {
    const isLeaf = !el.children || el.children.length === 0;
    const text = (el.textContent ?? "").trim();
    if (isLeaf && CHEVRON_LIGATURE_RE.test(text)) {
      if (el.getAttribute("data-ggpp-ms-chevron") !== "1") {
        el.setAttribute("data-ggpp-ms-chevron", "1");
      }
      marked++;
    } else if (el.getAttribute("data-ggpp-ms-chevron") === "1") {
      el.removeAttribute("data-ggpp-ms-chevron");
    }
  }
  return marked;
}

export interface ModelMenuTarget {
  pane: HTMLElement;
  menu: HTMLElement | null;
  isPopper: boolean;
}

/**
 * Resolve the legacy Angular CDK overlay pane that should receive centered fixed positioning.
 * On Island UI (BaseUI / FloatingUI Popper), `[role="menu"]` has no `.cdk-overlay-pane` /
 * `.cdk-overlay-popover` ancestor — we return `null` so BaseUI's native `autoUpdate`
 * positioning loop is never fought or deadlocked by style overrides.
 */
export function resolveModelMenuTarget(optionEl: HTMLElement | null | undefined): ModelMenuTarget | null {
  if (!optionEl || typeof optionEl.closest !== "function") return null;
  const cdkPane = optionEl.closest<HTMLElement>(".cdk-overlay-pane, .cdk-overlay-popover");
  if (!cdkPane) return null;
  const menu = optionEl.closest<HTMLElement>("[role='menu']");
  return { pane: cdkPane, menu, isPopper: false };
}

export function alignModelMenuTarget(
  target: ModelMenuTarget,
  btnRect: { left: number; width: number; top: number; bottom: number },
  viewport: { width: number; height: number },
  gap = 8,
  margin = 8,
): boolean {
  if (target.isPopper || btnRect.width <= 0) return false;
  const { pane, menu } = target;
  const paneRect = pane.getBoundingClientRect();
  const menuRect = menu && menu !== pane ? menu.getBoundingClientRect() : null;
  const width = Math.max(paneRect.width, menuRect?.width ?? 0);
  const height = Math.max(paneRect.height, menuRect?.height ?? 0, menu?.scrollHeight ?? 0);
  if (width <= 0) return false;

  const pos = computeCenteredMenuPosition(btnRect, { width, height }, viewport, gap, margin);
  pane.style.setProperty("position", "fixed", "important");
  pane.style.setProperty("margin", "0", "important");
  pane.style.setProperty("inset", "auto", "important");
  pane.style.setProperty("left", `${pos.left}px`, "important");
  pane.style.setProperty("right", "auto", "important");
  if (pos.bottom !== undefined) {
    pane.style.setProperty("bottom", `${pos.bottom}px`, "important");
    pane.style.setProperty("top", "auto", "important");
  } else if (pos.top !== undefined) {
    pane.style.setProperty("top", `${pos.top}px`, "important");
    pane.style.setProperty("bottom", "auto", "important");
  }
  pane.setAttribute("data-ggpp-ms-aligned", "1");
  return true;
}

export function shouldHideNativeTrigger(opts: {
  hideNativeTrigger: boolean;
  chipCount: number;
  barConnected: boolean;
  barDirectlyBeforeHost: boolean;
}): boolean {
  return !!opts.hideNativeTrigger && opts.chipCount > 0 && opts.barConnected && opts.barDirectlyBeforeHost;
}

export default definePlugin({
  id: "betterModeSelect",
  name: "BetterModeSelect",
  description: "Pin models as one-click chips next to the model picker. Ctrl+M cycles the pinned models.",
  tags: ["Composer"],
  icon: I.layers,
  enabledByDefault: true,
  updated: "2026-12-25",
  dependencies: ["gemini", "ui"],
  liveSettings: true,
  settings: {
    hideNativeTrigger: { type: "boolean", label: "Hide model picker", description: "Hide Gemini's own model button when chips are shown. Thinking level stays reachable only through it.", default: false },
    hideTriggerChevron: { type: "boolean", label: "Hide picker chevron", description: "Hide the expand/collapse chevron icon on Gemini's model button to save horizontal space.", default: true },
    compactMenuWidth: { type: "boolean", label: "Compact model menu", description: "Remove excessive right-side whitespace in the model picker popup.", default: true },
    shortcut: { type: "boolean", label: "Ctrl+M", description: "Cycle pinned models with Ctrl+M.", default: true },
  },
  async start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const ui = ctx.use<UiApi>("ui");
    const initialCatalog = sanitizeModelCatalog(await ctx.data.get<Mode[]>("catalog", []));
    let catalog = initialCatalog.modes;
    if (initialCatalog.changed) {
      void ctx.data.set("catalog", catalog);
    }
    let pins = await ctx.data.get<string[]>("pins", []);
    interface HarvestedThinkingCopy {
      locale: PickerLocale;
      headerTitle?: string;
      levels?: Partial<Record<ModeThinkingLevel, ThinkingLevelEntryCopy>>;
    }
    let harvestedThinking = await ctx.data.get<HarvestedThinkingCopy | null>("thinkingCopy", null);
    let activePanelEl: HTMLElement | null = null;
    let activePanelDraw: (() => void) | null = null;
    interface ModeMount {
      sw: HTMLElement;
      host: HTMLElement;
      bar: HTMLElement;
    }
    const mounts = new Map<HTMLElement, ModeMount>();

    ctx.css(`
      body.ggpp-ms-silent :is(.cdk-overlay-container, .cdk-overlay-pane, .cdk-overlay-popover, gem-menu, [data-base-ui-portal], [data-floating-ui-portal], [role="menu"]) { opacity: 0 !important; pointer-events: none !important; }
      .ggpp-ms { display: inline-flex; align-items: center; gap: 2px; margin-inline: 2px; pointer-events: auto; position: relative; z-index: 2; }
      .ggpp-ms:empty { display: none; }
      .ggpp-ms-chip {
        all: unset; pointer-events: auto; box-sizing: border-box; height: 32px; padding: 0 10px; border-radius: 16px; cursor: pointer; white-space: nowrap;
        font: 500 13px/32px "Google Sans", var(--ggpp-font); color: var(--gem-sys-color--on-surface-variant, var(--ggpp-fg-2, #9aa0a6));
      }
      .ggpp-ms-chip:hover { background: rgb(127 127 127 / 14%); }
      .ggpp-ms-chip[aria-pressed='true'] { color: #ff7a17; }
      .ggpp-ms-chip:focus-visible { outline: 2px solid var(--ggpp-accent); }
      body.ggpp-ms-hide :is(bard-mode-switcher, .model-picker-container, [data-test-id="bard-mode-menu-button"], [data-testid="bard-mode-menu-button"])[data-ggpp-ms-hidden="1"],
      body.ggpp-ms-hide [data-chat-composer-dock] [data-ggpp-ms-hidden-wrap="1"] { display: none !important; }
      body.ggpp-ms-no-chevron [data-test-id="bard-mode-menu-button"] [data-ggpp-ms-chevron="1"],
      body.ggpp-ms-no-chevron [data-testid="bard-mode-menu-button"] [data-ggpp-ms-chevron="1"],
      body.ggpp-ms-no-chevron button[data-test-id="bard-mode-menu-button"] mat-icon[fonticon*="arrow"],
      body.ggpp-ms-no-chevron button[data-test-id="bard-mode-menu-button"] mat-icon[fonticon*="expand"],
      body.ggpp-ms-no-chevron button[data-test-id="bard-mode-menu-button"] mat-icon[fonticon*="chevron"],
      body.ggpp-ms-no-chevron button[data-testid="bard-mode-menu-button"] mat-icon[fonticon*="arrow"],
      body.ggpp-ms-no-chevron button[data-testid="bard-mode-menu-button"] mat-icon[fonticon*="expand"],
      body.ggpp-ms-no-chevron button[data-testid="bard-mode-menu-button"] mat-icon[fonticon*="chevron"],
      body.ggpp-ms-no-chevron [data-test-id="bard-mode-menu-button"] > .mat-icon:last-of-type:not(:first-of-type),
      body.ggpp-ms-no-chevron [data-test-id="bard-mode-menu-button"] > svg:last-of-type:not(:first-of-type),
      body.ggpp-ms-no-chevron [data-testid="bard-mode-menu-button"] > .mat-icon:last-of-type:not(:first-of-type),
      body.ggpp-ms-no-chevron [data-testid="bard-mode-menu-button"] > svg:last-of-type:not(:first-of-type),
      body.ggpp-ms-no-chevron [data-test-id="bard-mode-menu-button"] :is(.mat-icon, svg)[class*="chevron" i],
      body.ggpp-ms-no-chevron [data-test-id="bard-mode-menu-button"] :is(.mat-icon, svg)[class*="arrow" i],
      body.ggpp-ms-no-chevron [data-testid="bard-mode-menu-button"] :is(.mat-icon, svg)[class*="chevron" i],
      body.ggpp-ms-no-chevron [data-testid="bard-mode-menu-button"] :is(.mat-icon, svg)[class*="arrow" i] {
        display: none !important; width: 0 !important; margin: 0 !important;
      }
      body.ggpp-ms-no-chevron [data-test-id="bard-mode-menu-button"],
      body.ggpp-ms-no-chevron [data-testid="bard-mode-menu-button"] {
        padding-inline: 10px !important; gap: 0 !important; min-width: 0 !important;
      }
      body.ggpp-ms-no-chevron [data-test-id="bard-mode-menu-button"] .logo-pill-label-container,
      body.ggpp-ms-no-chevron [data-testid="bard-mode-menu-button"] .logo-pill-label-container {
        gap: 0 !important; padding-inline-end: 0 !important;
      }
      body.ggpp-ms-compact-menu .cdk-overlay-pane:has([data-test-id^="bard-mode-option-"]),
      body.ggpp-ms-compact-menu .cdk-overlay-popover:has([data-test-id^="bard-mode-option-"]),
      body.ggpp-ms-compact-menu [role="menu"]:has([data-test-id^="bard-mode-option-"]),
      body.ggpp-ms-compact-menu [role="menu"]:has([data-testid^="bard-mode-option-"]),
      body.ggpp-ms-compact-menu [data-base-ui-portal] [role="menu"]:has([role="menuitemradio"]):not([data-ggpp-thinking-submenu="1"]),
      body.ggpp-ms-compact-menu [data-floating-ui-portal] [role="menu"]:has([role="menuitemradio"]):not([data-ggpp-thinking-submenu="1"]) {
        min-width: 0 !important; width: auto !important;
      }
      body.ggpp-ms-compact-menu .cdk-overlay-pane:has([data-test-id^="bard-mode-option-"]) > .container,
      body.ggpp-ms-compact-menu .cdk-overlay-popover:has([data-test-id^="bard-mode-option-"]) > .container,
      body.ggpp-ms-compact-menu .popover-menu:has([data-test-id^="bard-mode-option-"]),
      body.ggpp-ms-compact-menu gem-menu:has([data-test-id^="bard-mode-option-"]),
      body.ggpp-ms-compact-menu [role="menu"]:has([data-test-id^="bard-mode-option-"]),
      body.ggpp-ms-compact-menu [role="menu"]:has([data-testid^="bard-mode-option-"]),
      body.ggpp-ms-compact-menu [data-base-ui-portal] [role="menu"]:has([role="menuitemradio"]):not([data-ggpp-thinking-submenu="1"]),
      body.ggpp-ms-compact-menu [data-floating-ui-portal] [role="menu"]:has([role="menuitemradio"]):not([data-ggpp-thinking-submenu="1"]),
      body.ggpp-ms-compact-menu .mat-mdc-menu-panel:has([data-test-id^="bard-mode-option-"]),
      body.ggpp-ms-compact-menu .mat-mdc-menu-content:has([data-test-id^="bard-mode-option-"]) {
        min-width: 0 !important; width: max-content !important;
      }
      body.ggpp-ms-compact-menu gem-menu:has([data-test-id^="bard-mode-option-"]) > gem-menu-item:not([data-ggpp-task-thinking-item="1"]),
      body.ggpp-ms-compact-menu [data-test-id^="bard-mode-option-"],
      body.ggpp-ms-compact-menu [data-testid^="bard-mode-option-"],
      body.ggpp-ms-compact-menu [data-base-ui-portal] [role="menu"]:not([data-ggpp-thinking-submenu="1"]) [role="menuitemradio"],
      body.ggpp-ms-compact-menu [data-floating-ui-portal] [role="menu"]:not([data-ggpp-thinking-submenu="1"]) [role="menuitemradio"] {
        min-width: 0 !important; padding-inline-end: 0 !important; margin-inline-end: 0 !important;
      }
      body.ggpp-ms-compact-menu gem-menu:has([data-test-id^="bard-mode-option-"]) gem-menu-item-content,
      body.ggpp-ms-compact-menu [data-test-id^="bard-mode-option-"] gem-menu-item-content,
      body.ggpp-ms-compact-menu [data-testid^="bard-mode-option-"] gem-menu-item-content {
        min-width: 0 !important; padding-inline-end: 10px !important;
      }
      body.ggpp-ms-compact-menu gem-menu:has([data-test-id^="bard-mode-option-"]) .trailing-container:not(:has(*)),
      body.ggpp-ms-compact-menu [data-test-id^="bard-mode-option-"] .trailing-container:not(:has(*)),
      body.ggpp-ms-compact-menu [data-testid^="bard-mode-option-"] .trailing-container:not(:has(*)) {
        display: none !important; width: 0 !important; min-width: 0 !important;
      }
      @keyframes ggpp-ms-reveal-fallback {
        to { opacity: 1; }
      }
      .cdk-overlay-pane:has([data-test-id^="bard-mode-option-"]):not([data-ggpp-ms-aligned="1"]),
      .cdk-overlay-popover:has([data-test-id^="bard-mode-option-"]):not([data-ggpp-ms-aligned="1"]) {
        opacity: 0;
        animation: ggpp-ms-reveal-fallback 0s 120ms forwards;
      }
      .ggpp-ms-row { display: flex; align-items: center; gap: 8px; padding: 6px 0; }
      .ggpp-ms-row > span { flex: 1; min-width: 0; }
      .ggpp-ms-row small { display: block; color: var(--ggpp-fg-3); }
    `);

    const trigger = () => gemini.q(gemini.SEL.modeButton);
    const currentName = () => extractModelTriggerName(trigger());
    const isCurrent = (m: Mode) => {
      const cur = stripThinkingLevelSuffix(currentName()).toLowerCase();
      const modeName = stripThinkingLevelSuffix(m.name).toLowerCase();
      return !!cur && (modeName === cur || modeName.endsWith(` ${cur}`));
    };

    const knownModesById = new Map<string, Mode>();
    for (const m of catalog) knownModesById.set(m.id, m);

    const resolvePinnedModes = (): Mode[] => {
      const out: Mode[] = [];
      const usedIds = new Set<string>();
      for (const p of pins) {
        let match = catalog.find((m) => m.id === p);
        if (!match) {
          const remembered = knownModesById.get(p);
          if (remembered) {
            const remLower = cleanModelName(remembered.name).toLowerCase();
            match = catalog.find((m) => cleanModelName(m.name).toLowerCase() === remLower);
          }
        }
        if (match && !usedIds.has(match.id)) {
          usedIds.add(match.id);
          out.push(match);
        }
      }
      return out;
    };

    function learn(items: HTMLElement[]) {
      const seen = new Set<string>();
      const found: Mode[] = [];
      const curTrigger = currentName();
      const curLower = cleanModelName(curTrigger).toLowerCase();
      const unlocked = items.filter((el) => !isOptionLocked(el) && !isThinkingLevelMenuOption(el));
      const menuTrailingModel = unlocked.some((el) => {
        const lines = collectModelOptionLines(el).filter((l) => !MODEL_OPTION_BADGE_LINE_RE.test(l));
        if (lines.length < 2) return false;
        const first = lines[0];
        const last = lines[lines.length - 1];
        if (MODEL_AUTO_NAME_RE.test(first)) return false;
        return (
          (Boolean(curLower) && last.toLowerCase() === curLower && first.toLowerCase() !== curLower) ||
          (isTierDescriptionLine(first) && !isTierDescriptionLine(last))
        );
      });
      for (const el of unlocked) {
        const { name, hint } = extractModelOptionMeta(el, curTrigger, { menuTrailingModel });
        if (!name) continue;
        const id = getModelOptionId(el, name);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const mode = { id, name, hint };
        found.push(mode);
        knownModesById.set(id, mode);
      }
      if (!found.length) return;
      const subTrig = findThinkingSubmenuTriggerEl();
      const hdr = extractThinkingSubmenuHeaderTitle(subTrig);
      if (hdr) {
        const loc = resolvePickerLocale({
          hints: [hdr, ...found.map((m) => m.hint)],
          triggerAria: trigger()?.getAttribute("aria-label"),
          docLang: document.documentElement.lang,
        });
        if (!harvestedThinking || harvestedThinking.locale !== loc || harvestedThinking.headerTitle !== hdr) {
          harvestedThinking = {
            locale: loc,
            headerTitle: hdr,
            levels: harvestedThinking?.locale === loc ? harvestedThinking.levels : undefined,
          };
          void ctx.data.set("thinkingCopy", harvestedThinking);
        }
      }
      if (JSON.stringify(found) === JSON.stringify(catalog)) return;
      catalog = found;
      void ctx.data.set("catalog", catalog);
      render();
    }

    function learnThinkingSubmenu(menu: HTMLElement) {
      const radios = Array.from(menu.querySelectorAll<HTMLElement>("[role='menuitemradio'], [role='menuitem']")).filter(
        (el) => !isOptionLocked(el) && matchThinkingSubmenuOptionLevel(el) !== undefined,
      );
      if (!radios.length) return;
      const parsed = extractThinkingSubmenuCopyFromRadios(radios);
      const keys = Object.keys(parsed) as ModeThinkingLevel[];
      if (!keys.length) return;
      const sampleTexts = keys.map((k) => `${parsed[k]?.title ?? ""} ${parsed[k]?.subtitle ?? ""}`);
      const loc = resolvePickerLocale({
        hints: sampleTexts,
        triggerAria: trigger()?.getAttribute("aria-label"),
        docLang: document.documentElement.lang,
      });
      const prevSame = harvestedThinking?.locale === loc ? harvestedThinking : undefined;
      const nextCopy: HarvestedThinkingCopy = {
        locale: loc,
        headerTitle: prevSame?.headerTitle,
        levels: { ...(prevSame?.levels ?? {}), ...parsed },
      };
      if (JSON.stringify(nextCopy) !== JSON.stringify(harvestedThinking)) {
        harvestedThinking = nextCopy;
        void ctx.data.set("thinkingCopy", harvestedThinking);
      }
    }

    function getThinkingMenuCopy(): ThinkingMenuCopy {
      const loc = resolvePickerLocale({
        hints: catalog.map((m) => m.hint),
        triggerAria: trigger()?.getAttribute("aria-label"),
        docLang: typeof document !== "undefined" ? document.documentElement.lang : "en",
      });
      const base = resolveDefaultThinkingMenuCopy(loc);
      if (!harvestedThinking || harvestedThinking.locale !== loc) return base;
      return {
        headerTitle: harvestedThinking.headerTitle || base.headerTitle,
        levels: {
          low: {
            title: harvestedThinking.levels?.low?.title || base.levels.low.title,
            subtitle: harvestedThinking.levels?.low?.subtitle || base.levels.low.subtitle,
          },
          medium: {
            title: harvestedThinking.levels?.medium?.title || base.levels.medium.title,
            subtitle: harvestedThinking.levels?.medium?.subtitle || base.levels.medium.subtitle,
          },
          high: {
            title: harvestedThinking.levels?.high?.title || base.levels.high.title,
            subtitle: harvestedThinking.levels?.high?.subtitle || base.levels.high.subtitle,
          },
        },
      };
    }
    let overlayRoot: HTMLElement | null = null;
    const overlayObserverOpts: MutationObserverInit = {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style"],
    };
    let isAligning = false;
    let overlayObserver: MutationObserver | null = null;
    const observeOverlay = () => {
      if (!overlayObserver || ctx.signal.aborted) return;
      if (!overlayRoot || !overlayRoot.isConnected) {
        overlayRoot = document.querySelector<HTMLElement>(".cdk-overlay-container");
      }
      if (overlayRoot) {
        overlayObserver.observe(overlayRoot, overlayObserverOpts);
      }
    };

    function alignModelMenu(optionEl?: HTMLElement): boolean {
      if (silentDepth > 0 || isAligning) return false;
      const target = resolveModelMenuTarget(optionEl ?? gemini.q(OPTION));
      if (!target) return false;
      isAligning = true;
      overlayObserver?.disconnect();
      try {
        const btn = trigger();
        if (!btn) {
          target.pane.setAttribute("data-ggpp-ms-aligned", "1");
          return false;
        }
        return alignModelMenuTarget(
          target,
          btn.getBoundingClientRect(),
          { width: window.innerWidth, height: window.innerHeight },
        );
      } finally {
        isAligning = false;
        observeOverlay();
      }
    }

    // Synchronously align legacy CDK model picker panes before frame 0 paints,
    // with re-entrancy lock + disconnect() guard so style writes never self-trigger.
    overlayObserver = new MutationObserver(() => {
      if (silentDepth > 0 || isAligning) return;
      const opt = gemini.q(OPTION);
      if (!opt || !resolveModelMenuTarget(opt)) return;
      const aligned = alignModelMenu(opt);
      if (!aligned) {
        void nextFrame(() => {
          const cur = gemini.q(OPTION);
          if (cur && resolveModelMenuTarget(cur) && !alignModelMenu(cur)) {
            resolveModelMenuTarget(cur)?.pane.setAttribute("data-ggpp-ms-aligned", "1");
          }
        });
      }
    });
    observeOverlay();
    ctx.cleanup(() => {
      overlayObserver?.disconnect();
      overlayObserver = null;
    });

    // Learn the catalog and re-verify alignment once options settle.
    ctx.cleanup(
      gemini.watch(`${OPTION}, [role="menu"] [role="menuitemradio"]`, (el) => {
        const parentMenu = el.closest<HTMLElement>("[role='menu']");
        if (parentMenu && isThinkingLevelSubmenu(parentMenu)) {
          parentMenu.setAttribute("data-ggpp-thinking-submenu", "1");
          learnThinkingSubmenu(parentMenu);
          return;
        }
        if (isThinkingLevelMenuOption(el)) return;
        if (el.closest(".cdk-overlay-container")) observeOverlay();
        alignModelMenu(el);
        void nextFrame(() => {
          const opts = findModelMenuOptions(document, trigger());
          if (opts.length) learn(opts);
          if (!alignModelMenu(el)) {
            resolveModelMenuTarget(el)?.pane.setAttribute("data-ggpp-ms-aligned", "1");
          }
        });
        window.setTimeout(() => alignModelMenu(el), 60);
      }),
    );
    window.addEventListener("resize", () => alignModelMenu(), { passive: true, signal: ctx.signal });

    const postMenuMacroYield = (): Promise<void> =>
      new Promise<void>((resolve) => {
        if (typeof MessageChannel === "function") {
          try {
            const ch = new MessageChannel();
            ch.port1.onmessage = () => {
              ch.port1.onmessage = null;
              resolve();
            };
            ch.port2.postMessage(0);
            return;
          } catch {
            /* fallback below */
          }
        }
        queueMicrotask(resolve);
      });

    const uiSleep = async (ms: number): Promise<void> => {
      if (typeof document !== "undefined" && document.hidden === true) {
        await postMenuMacroYield();
        await postMenuMacroYield();
        return;
      }
      await sleep(ms);
    };

    let silentQueue: Promise<unknown> = Promise.resolve();
    let silentDepth = 0;
    function silently<T>(fn: () => Promise<T>): Promise<T | undefined> {
      const run = async (): Promise<T | undefined> => {
        const btn = trigger();
        if (!btn) return undefined;
        silentDepth++;
        document.body.classList.add("ggpp-ms-silent");
        try {
          btn.click();
          return await fn();
        } finally {
          await uiSleep(30);
          const btnExpanded =
            btn.getAttribute("aria-expanded") === "true" ||
            btn.hasAttribute("data-popup-open") ||
            btn.getAttribute("data-state") === "open";
          const hasOpenMenu = btnExpanded || findModelMenuOptions(document, btn).length > 0 || !!document.querySelector(OPTION);
          if (hasOpenMenu) {
            document.querySelector<HTMLElement>(".cdk-overlay-backdrop")?.click();
            const esc = new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true });
            document.dispatchEvent(esc);
            if (btn.isConnected) {
              btn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
            }
          }
          await uiSleep(200);
          silentDepth = Math.max(0, silentDepth - 1);
          if (silentDepth === 0) document.body.classList.remove("ggpp-ms-silent");
        }
      };
      const next = silentQueue.then(run, run);
      silentQueue = next.then(() => undefined, () => undefined);
      return next;
    }

    async function waitOptions() {
      const isHidden = typeof document !== "undefined" && document.hidden === true;
      if (isHidden) {
        for (let m = 0; m < 4; m++) {
          const items = findModelMenuOptions(document, trigger());
          if (items.length) return items;
          await postMenuMacroYield();
        }
        const rootNode = document.documentElement ?? document.body;
        for (let i = 0; i < 4; i++) {
          const items = findModelMenuOptions(document, trigger());
          if (items.length) return items;
          if (typeof MutationObserver === "function" && typeof Node !== "undefined" && rootNode instanceof Node) {
            await new Promise<void>((resolve) => {
              let done = false;
              let tid: ReturnType<typeof setTimeout> | undefined;
              const finish = () => {
                if (done) return;
                done = true;
                mo.disconnect();
                if (tid !== undefined) clearTimeout(tid);
                resolve();
              };
              const mo = new MutationObserver(() => {
                if (findModelMenuOptions(document, trigger()).length > 0) finish();
              });
              try {
                mo.observe(rootNode, { childList: true, subtree: true, attributes: true });
              } catch {
                /* ignore */
              }
              tid = setTimeout(finish, 50);
            });
          } else {
            await sleep(50);
          }
        }
        return findModelMenuOptions(document, trigger());
      }
      for (let i = 0; i < 30; i++) {
        const items = findModelMenuOptions(document, trigger());
        if (items.length) return items;
        await sleep(50);
      }
      return [];
    }

    function findOpenCandidateMenus(): HTMLElement[] {
      const out: HTMLElement[] = [];
      const seen = new Set<HTMLElement>();
      for (const menu of Array.from(
        document.querySelectorAll<HTMLElement>(
          "[data-base-ui-portal] [role='menu'], [data-floating-ui-portal] [role='menu'], .cdk-overlay-container [role='menu'], [role='menu']",
        ),
      )) {
        if (seen.has(menu)) continue;
        if (menu.closest?.(NON_MODEL_MENU_SEL) || isMenuContainerClosed(menu)) continue;
        seen.add(menu);
        out.push(menu);
      }
      return out;
    }

    function findThinkingSubmenuTriggerEl(): HTMLElement | null {
      for (const menu of findOpenCandidateMenus()) {
        if (isThinkingLevelSubmenu(menu)) continue;
        const popupTrigger = menu.querySelector<HTMLElement>(
          "[value='thinking_level'], [data-ggpp-task-thinking-item='1'], [aria-haspopup='menu']",
        );
        if (popupTrigger && !isOptionLocked(popupTrigger)) return popupTrigger;
        for (const item of Array.from(menu.querySelectorAll<HTMLElement>("[role='menuitem'], [role='menuitemradio']"))) {
          const lines = collectModelOptionLines(item);
          if (lines.length && THINKING_SUBMENU_HEADER_RE.test(lines[0]) && !isOptionLocked(item)) {
            return item;
          }
        }
      }
      return null;
    }

    function findThinkingSubmenuRadios(): HTMLElement[] {
      for (const menu of findOpenCandidateMenus()) {
        if (!isThinkingLevelSubmenu(menu)) continue;
        const radios = Array.from(menu.querySelectorAll<HTMLElement>("[role='menuitemradio'], [role='menuitem']")).filter(
          (el) => !isOptionLocked(el) && matchThinkingSubmenuOptionLevel(el) !== undefined,
        );
        if (radios.length > 0) return radios;
      }
      return [];
    }

    let menuSupportsThinkingSubmenu: boolean | null = null;

    async function pick(
      id: string,
      thinkingLevel?: string,
    ): Promise<{ ok: boolean; switched: boolean; previousThinkingLevel?: ModeThinkingLevel }> {
      const targetLevel = normalizeModeThinkingLevel(thinkingLevel);
      const res = await silently(async () => {
        let previousThinkingLevel = extractTriggerThinkingLevel(trigger());
        let didSwitch = false;
        let items = await waitOptions();
        learn(items);
        const curTrigger = currentName();
        const fallbackNameLower = cleanModelName(knownModesById.get(id)?.name ?? "").toLowerCase();
        const matched =
          items.find((el) => {
            const { name } = extractModelOptionMeta(el, curTrigger);
            return getModelOptionId(el, name) === id;
          }) ??
          (fallbackNameLower
            ? items.find((el) => {
                const { name } = extractModelOptionMeta(el, curTrigger);
                return cleanModelName(name).toLowerCase() === fallbackNameLower;
              })
            : undefined);
        if (!matched) {
          return { ok: false, switched: false, previousThinkingLevel };
        }
        const matchedMeta = extractModelOptionMeta(matched, curTrigger);
        const targetModelLower = cleanModelName(matchedMeta.name || fallbackNameLower).toLowerCase();
        const alreadyThisModel =
          matched.getAttribute("aria-checked") === "true" ||
          matched.getAttribute("aria-selected") === "true" ||
          (Boolean(targetModelLower) && stripThinkingLevelSuffix(curTrigger).toLowerCase() === targetModelLower);

        if (previousThinkingLevel === undefined) {
          const existingSub = findThinkingSubmenuTriggerEl();
          if (existingSub) {
            previousThinkingLevel = extractSubmenuTriggerCurrentLevel(existingSub);
          }
        }

        if (!alreadyThisModel) {
          matched.click();
          didSwitch = true;
          for (let i = 0; i < 10; i++) {
            await uiSleep(45);
            if (stripThinkingLevelSuffix(currentName()).toLowerCase() === targetModelLower) break;
          }
          await uiSleep(120);
        }

        if (targetLevel && !MODEL_AUTO_NAME_RE.test(targetModelLower)) {
          const postSwitchBadge = extractTriggerThinkingLevel(trigger());
          if (postSwitchBadge !== targetLevel) {
            if (!findThinkingSubmenuTriggerEl() && findModelMenuOptions(document, trigger()).length === 0) {
              trigger()?.click();
              items = await waitOptions();
              if (items.length) learn(items);
            }
            const subTrigger = findThinkingSubmenuTriggerEl();
            if (
              !subTrigger &&
              !document.querySelector("chat-spark-toggle, spark-thinking-steps") &&
              items.length > 0 &&
              items.some((el) => el.matches?.("[data-test-id^='bard-mode-option-'], gem-menu-item"))
            ) {
              menuSupportsThinkingSubmenu = false;
            }
            if (subTrigger) {
              menuSupportsThinkingSubmenu = true;
              const curSubLevel = extractSubmenuTriggerCurrentLevel(subTrigger);
              if (previousThinkingLevel === undefined && alreadyThisModel) {
                previousThinkingLevel = curSubLevel;
              }
              if (curSubLevel !== targetLevel) {
                let radios = findThinkingSubmenuRadios();
                if (!radios.length) {
                  subTrigger.focus?.();
                  try {
                    subTrigger.dispatchEvent(
                      new KeyboardEvent("keydown", { key: "ArrowRight", code: "ArrowRight", bubbles: true }),
                    );
                  } catch {
                    /* ignore */
                  }
                  for (let i = 0; i < 6 && !radios.length; i++) {
                    await uiSleep(35);
                    radios = findThinkingSubmenuRadios();
                  }
                }
                if (!radios.length) {
                  try {
                    if (typeof PointerEvent === "function") {
                      subTrigger.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true, pointerType: "mouse" }));
                      subTrigger.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" }));
                    }
                    subTrigger.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
                  } catch {
                    /* ignore synthetic event constructor absence in test DOM */
                  }
                  for (let i = 0; i < 5 && !radios.length; i++) {
                    await uiSleep(40);
                    radios = findThinkingSubmenuRadios();
                  }
                }
                if (!radios.length) {
                  subTrigger.click();
                  for (let i = 0; i < 6 && !radios.length; i++) {
                    await uiSleep(45);
                    radios = findThinkingSubmenuRadios();
                  }
                }
                if (radios.length) {
                  const subParent = radios[0].closest<HTMLElement>("[role='menu']");
                  if (subParent) learnThinkingSubmenu(subParent);
                  if (previousThinkingLevel === undefined && alreadyThisModel) {
                    const checkedRadio = radios.find(
                      (r) => r.getAttribute("aria-checked") === "true" || r.classList.contains("selected"),
                    );
                    if (checkedRadio) {
                      previousThinkingLevel = matchThinkingSubmenuOptionLevel(checkedRadio);
                    }
                  }
                  const prefOrder: ModeThinkingLevel[] =
                    targetLevel === "high"
                      ? ["high", "medium", "low"]
                      : targetLevel === "medium"
                        ? ["medium", "high", "low"]
                        : ["low", "medium", "high"];
                  let chosenRadio: HTMLElement | undefined;
                  for (const pref of prefOrder) {
                    chosenRadio = radios.find((r) => matchThinkingSubmenuOptionLevel(r) === pref);
                    if (chosenRadio) break;
                  }
                  if (chosenRadio && chosenRadio.getAttribute("aria-checked") !== "true") {
                    chosenRadio.click();
                    didSwitch = true;
                    await uiSleep(60);
                  }
                }
              }
            }
          }
        }
        return { ok: true, switched: didSwitch, previousThinkingLevel };
      });
      setTimeout(render, 300);
      return res ?? { ok: false, switched: false };
    }

    function clearHiddenMark(el: HTMLElement | null | undefined) {
      if (el?.getAttribute("data-ggpp-ms-hidden") === "1") {
        el.removeAttribute("data-ggpp-ms-hidden");
      }
      const p = el?.parentElement;
      if (p?.getAttribute("data-ggpp-ms-hidden-wrap") === "1") {
        p.removeAttribute("data-ggpp-ms-hidden-wrap");
      }
    }

    /** Ensure every tracked switcher still has its chip bar mounted directly before it and accurate hide state. */
    function syncMounts() {
      const list = resolvePinnedModes();
      let anyHidden = false;
      for (const [sw, mount] of Array.from(mounts.entries())) {
        if (!sw.isConnected) {
          clearHiddenMark(mount.host);
          clearHiddenMark(sw);
          mount.bar.remove();
          mounts.delete(sw);
          continue;
        }
        const nextHost = sw.closest<HTMLElement>(".model-picker-container") ?? sw;
        if (nextHost !== mount.host) {
          clearHiddenMark(mount.host);
          mount.host = nextHost;
        }
        if (mount.host.parentElement) {
          let anchor: HTMLElement = mount.host;
          while (
            anchor.previousElementSibling &&
            anchor.previousElementSibling !== mount.bar &&
            (anchor.previousElementSibling as HTMLElement).classList?.contains("ggpp-ms")
          ) {
            anchor = anchor.previousElementSibling as HTMLElement;
          }
          if (!mount.bar.isConnected || anchor.previousElementSibling !== mount.bar) {
            anchor.before(mount.bar);
          }
        }
        const hideThis = shouldHideNativeTrigger({
          hideNativeTrigger: !!ctx.settings.hideNativeTrigger,
          chipCount: mount.bar.childElementCount,
          barConnected: mount.bar.isConnected,
          barDirectlyBeforeHost: mount.host.previousElementSibling === mount.bar,
        });
        if (hideThis && list.length > 0) {
          if (mount.host.getAttribute("data-ggpp-ms-hidden") !== "1") {
            mount.host.setAttribute("data-ggpp-ms-hidden", "1");
          }
          if (sw.getAttribute("data-ggpp-ms-hidden") !== "1") {
            sw.setAttribute("data-ggpp-ms-hidden", "1");
          }
          const swWrap = sw.parentElement;
          if (
            swWrap &&
            (swWrap.tagName === "DIV" || swWrap.tagName === "SPAN") &&
            swWrap.children.length === 1 &&
            !swWrap.querySelector(".ggpp-ms, [data-chat-composer-dock]")
          ) {
            if (swWrap.getAttribute("data-ggpp-ms-hidden-wrap") !== "1") {
              swWrap.setAttribute("data-ggpp-ms-hidden-wrap", "1");
            }
          } else if (swWrap?.hasAttribute("data-ggpp-ms-hidden-wrap")) {
            swWrap.removeAttribute("data-ggpp-ms-hidden-wrap");
          }
          anyHidden = true;
        } else {
          clearHiddenMark(mount.host);
          clearHiddenMark(sw);
        }
      }
      if (document.body.classList.contains("ggpp-ms-hide") !== anyHidden) {
        document.body.classList.toggle("ggpp-ms-hide", anyHidden);
      }
    }

    // Guard against Legacy Angular UI silently reverting the composer model picker ~200ms after
    // submitting an inline edit (to the edited turn's original model).
    let pendingEditModelRestore: { name: string; level?: ModeThinkingLevel; expiresAt: number } | null = null;
    let editRestoreInFlight = false;

    const captureEditModelGuard = () => {
      if (document.querySelector("[data-chat-island-root], declared-route-island-page")) return;
      const cur = stripThinkingLevelSuffix(currentName());
      if (!cur) return;
      pendingEditModelRestore = {
        name: cur,
        level: extractTriggerThinkingLevel(trigger()),
        expiresAt: Date.now() + 2500,
      };
    };

    const maybeRestorePostEditModel = () => {
      if (!pendingEditModelRestore || editRestoreInFlight) return;
      if (Date.now() > pendingEditModelRestore.expiresAt) {
        pendingEditModelRestore = null;
        return;
      }
      const cur = stripThinkingLevelSuffix(currentName());
      if (!cur || cur.toLowerCase() === pendingEditModelRestore.name.toLowerCase()) return;
      const wanted = pendingEditModelRestore;
      pendingEditModelRestore = null;
      editRestoreInFlight = true;
      void pickModelAndThinkingImpl(wanted.name, wanted.level).finally(() => {
        editRestoreInFlight = false;
      });
    };

    const onEditSubmitCapture = (ev: Event) => {
      const t = ev?.target as Element | null;
      if (!t || typeof t.closest !== "function") return;
      if (
        t.closest(
          "bard-mode-switcher, [data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button'], .ggpp-ms-chip",
        )
      ) {
        pendingEditModelRestore = null;
        return;
      }
      const btn = t.closest("button");
      if (
        btn &&
        btn.closest("user-query, [data-test-id='user-query'], [data-testid='user-query']") &&
        /^(?:update|save|send|更新|保存|儲存|发送|傳送)$/i.test(
          (btn.textContent ?? btn.getAttribute("aria-label") ?? "").trim(),
        )
      ) {
        captureEditModelGuard();
      }
    };
    document.addEventListener("pointerdown", onEditSubmitCapture, { capture: true, signal: ctx.signal });
    document.addEventListener("click", onEditSubmitCapture, { capture: true, signal: ctx.signal });
    document.addEventListener(
      "keydown",
      (ev: KeyboardEvent) => {
        if (ev.key !== "Enter" || (!ev.ctrlKey && !ev.metaKey)) return;
        const t = ev.target as Element | null;
        if (t?.closest?.("user-query, [data-test-id='user-query'], [data-testid='user-query']")) {
          captureEditModelGuard();
        }
      },
      { capture: true, signal: ctx.signal },
    );

    /** Cheap update of which chip is active, without rebuilding the chips. */
    function syncActive() {
      if (document.hidden) return;
      maybeRestorePostEditModel();
      syncMounts();
      for (const chip of document.querySelectorAll<HTMLElement>(".ggpp-ms-chip")) {
        const m = catalog.find((x) => x.id === chip.dataset.mode);
        if (m) {
          const next = String(isCurrent(m));
          if (chip.getAttribute("aria-pressed") !== next) {
            chip.setAttribute("aria-pressed", next);
          }
        }
      }
    }
    ctx.setInterval(syncActive, 1500);

    function render() {
      const list = resolvePinnedModes();
      document.body.classList.toggle("ggpp-ms-no-chevron", ctx.settings.hideTriggerChevron);
      markTriggerChevrons(trigger());
      document.body.classList.toggle("ggpp-ms-compact-menu", ctx.settings.compactMenuWidth);
      for (const { bar } of mounts.values()) {
        bar.replaceChildren(
          ...list.map((m) =>
            h(
              "button",
              {
                class: "ggpp-ms-chip",
                type: "button",
                "data-ggpp-tooltip": m.hint ? `${m.name} — ${m.hint}` : m.name,
                "data-ggpp-tooltip-pos": "above",
                "aria-pressed": String(isCurrent(m)),
                dataset: { mode: m.id },
                onclick: (e: Event) => {
                  e.stopPropagation();
                  if (!isCurrent(m)) void pick(m.id);
                },
              },
              m.name,
            ),
          ),
        );
      }
      syncMounts();
    }

    ctx.cleanup(
      gemini.watch(`bard-mode-switcher, ${gemini.SEL.modeButton}`, (sw) => {
        if (!sw.matches("bard-mode-switcher") && sw.closest("bard-mode-switcher")) return;
        const host = sw.closest<HTMLElement>(".model-picker-container") ?? sw;
        const bar = h("span", { class: "ggpp-ms" });
        host.before(bar);
        const mount: ModeMount = { sw, host, bar };
        mounts.set(sw, mount);
        markTriggerChevrons(sw);
        render();
        // Keep the active chip in sync with the picker label and re-attach bar if React/Angular reconciles it away on send.
        const mo = new MutationObserver(() => {
          markTriggerChevrons(sw);
          void nextFrame(syncActive);
        });
        mo.observe(sw, { attributes: true, attributeFilter: ["aria-label"], childList: true, subtree: true, characterData: true });
        if (host.parentElement) {
          mo.observe(host.parentElement, { childList: true });
        }
        return () => {
          mo.disconnect();
          clearHiddenMark(mount.host);
          clearHiddenMark(sw);
          bar.remove();
          mounts.delete(sw);
          syncMounts();
        };
      }),
    );
    ctx.on("gemini:send", () => void nextFrame(syncActive));
    ctx.on("gemini:response-start", () => void nextFrame(syncActive));
    ctx.on("gemini:response-end", () => void nextFrame(syncActive));
    const syncActiveWithSettle = () => {
      menuSupportsThinkingSubmenu = null;
      void nextFrame(syncActive);
      for (const ms of [180, 480]) {
        ctx.setTimeout(() => syncActive(), ms);
      }
    };
    ctx.on("gemini:route", syncActiveWithSettle);
    ctx.on("gemini:new-chat", syncActiveWithSettle);
    ctx.cleanup(() => document.body.classList.remove("ggpp-ms-hide", "ggpp-ms-silent", "ggpp-ms-no-chevron", "ggpp-ms-compact-menu"));
    ctx.on("settings:betterModeSelect", render);
    ctx.on("data:changed", ({ key, value }: { key: string; value: unknown }) => {
      if (key === "betterModeSelect:pins") {
        pins = Array.isArray(value) ? value.map((v) => String(v)).filter(Boolean) : [];
        render();
        if (activePanelEl?.isConnected) activePanelDraw?.();
      } else if (key === "betterModeSelect:catalog") {
        catalog = sanitizeModelCatalog(Array.isArray(value) ? (value as Mode[]) : []).modes;
        render();
        if (activePanelEl?.isConnected) activePanelDraw?.();
      }
    });
    render();
    if (initialCatalog.needsRefresh || (!catalog.length && pins.length > 0)) {
      ctx.setTimeout(() => {
        if ((initialCatalog.needsRefresh || !catalog.length) && trigger() && !gemini.isGenerating()) {
          void silently(async () => learn(await waitOptions()));
        }
      }, 900);
    }

    // Lets other plugins (BetterQueue) read and switch the model + thinking level.
    const pickModelAndThinkingImpl = async (
      name: string,
      thinkingLevel?: string,
    ): Promise<{ ok: boolean; switched: boolean; previousThinkingLevel?: ModeThinkingLevel }> => {
      const target = stripThinkingLevelSuffix(name);
      if (!target) return { ok: false, switched: false };
      const m =
        catalog.find((x) => stripThinkingLevelSuffix(x.name) === target) ??
        catalog.find((x) => stripThinkingLevelSuffix(x.name).toLowerCase() === target.toLowerCase());
      if (!m) return { ok: false, switched: false };
      const wantedLvl = normalizeModeThinkingLevel(thinkingLevel);
      const curBadge = extractTriggerThinkingLevel(trigger());
      if (
        isCurrent(m) &&
        (!wantedLvl ||
          MODEL_AUTO_NAME_RE.test(target) ||
          curBadge === wantedLvl ||
          (curBadge === undefined && menuSupportsThinkingSubmenu === false))
      ) {
        return { ok: true, switched: false, previousThinkingLevel: curBadge };
      }
      return await pick(m.id, wantedLvl);
    };

    ctx.provide("models", {
      current: () => catalog.find(isCurrent)?.name ?? currentName(),
      currentThinkingLevel: () => extractTriggerThinkingLevel(trigger()),
      thinkingMenuCopy: () => getThinkingMenuCopy(),
      list: () => catalog,
      async pickByName(name: string, thinkingLevel?: string) {
        const res = await pickModelAndThinkingImpl(name, thinkingLevel);
        return res.ok;
      },
      pickModelAndThinking: pickModelAndThinkingImpl,
    } satisfies ModelsApi);


    window.addEventListener(
      "keydown",
      (e) => {
        if (!ctx.settings.shortcut || e.key.toLowerCase() !== "m" || !e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat || e.isComposing) return;
        if (isEditable(e.target) && !gemini.editor()?.contains(e.target as Node)) return;
        const list = resolvePinnedModes();
        if (list.length < 2 || !trigger()) return;
        e.preventDefault();
        e.stopPropagation();
        const i = list.findIndex(isCurrent);
        void pick(list[(i + 1) % list.length].id);
      },
      { capture: true, signal: ctx.signal },
    );

    // Pin editor inside the plugin's settings dialog.
    ctx.provide("panel:betterModeSelect", (el: HTMLElement) => {
      activePanelEl = el;
      const draw = () => {
        if (!catalog.length) {
          el.replaceChildren(
            h("p", { class: "ggpp-muted" }, "Open Gemini's model picker once so GG++ can learn your models, or:"),
            ui.button("Learn models now", () => void silently(async () => learn(await waitOptions())).then(draw)),
          );
          return;
        }
        const ordered = [...pins.map((p) => catalog.find((m) => m.id === p)!).filter(Boolean), ...catalog.filter((m) => !pins.includes(m.id))];
        el.replaceChildren(
          h("div", { class: "ggpp-section-label" }, "Pinned models"),
          ...ordered.map((m) => {
            const i = pins.indexOf(m.id);
            const move = (d: number) => {
              const j = i + d;
              if (i < 0 || j < 0 || j >= pins.length) return;
              [pins[i], pins[j]] = [pins[j], pins[i]];
              void ctx.data.set("pins", pins);
              draw();
              render();
            };
            return h(
              "div",
              { class: "ggpp-ms-row" },
              h("span", null, m.name, m.hint && h("small", null, m.hint)),
              ui.iconButton(I.chevronDown, "Move down", () => move(1)),
              ui.iconButton(["M18 15l-6-6-6 6"], "Move up", () => move(-1)),
              ui.switch(i >= 0, (on) => {
                pins = on ? [...pins, m.id] : pins.filter((p) => p !== m.id);
                void ctx.data.set("pins", pins);
                draw();
                render();
              }),
            );
          }),
        );
      };
      activePanelDraw = draw;
      draw();
    });
  },
});
