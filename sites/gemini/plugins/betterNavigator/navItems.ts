/** Task-mode / computer-use chrome that should not appear as raw outline text. */

export type NavRole = "user" | "model";

export type NavEl = {
  closest?: (selector: string) => unknown;
  parentElement?: unknown;
  parentNode?: unknown;
  tagName?: string;
  localName?: string;
  querySelector?: (selector: string) => unknown;
};

export interface MessageLike {
  role: NavRole;
  text: string;
  el?: NavEl | null;
}

const CHROME_LABELS = [
  "allow for this chat",
  "always allow",
  "allow once",
  "keep going",
  "finished thinking",
  "waiting for your input",
  "allow",
  "cancel",
  "continue",
  "copy",
  "share",
  "retry",
  "edit",
  "more",
  "thinking",
  "analyzing",
  "searching",
  "writing",
  "允许本次对话",
  "允许本次聊天",
  "始终允许",
  "允许一次",
  "允许",
  "取消",
  "继续",
  "允許本次對話",
  "始終允許",
  "允許一次",
  "允許",
  "繼續",
  "思考完成",
  "已完成思考",
  "完成思考",
  "思考過程",
  "思考过程",
  "顯示思路",
  "隱藏思路",
  "显示思路",
  "隐藏思路",
  "顯示思考",
  "隱藏思考",
  "显示思考",
  "隐藏思考",
  "展開思考",
  "收合思考",
  "展开思考",
  "收起思考",
  "思考中",
  "等待你的输入",
  "等待您的输入",
  "等待你的輸入",
  "等待您的輸入",
].sort((a, b) => b.length - a.length);

const LONG_CHROME: RegExp[] = [
  /^writing[.\u2026\u22EF]+/i,
  /^run\s+[\w./:-]+\s*\?/i,
  /^allow gemini to\s+run\s+[\w./:-]+(?:\s+on your machine)?\s*\??/i,
  /^waiting for your input\.?/i,
  /^允许\s*gemini[^?？]*[?？]/i,
  /^允許\s*gemini[^?？]*[?？]/i,
  /^(?:等待你的输入|等待您的输入|等待你的輸入|等待您的輸入)/,
];

const ELLIPSIS = /^[.\u2026\u22EF]+/;
const JSON_CRUMB = /^(?:\{\s*\}|\[\s*\]|\{\s*\.\.\.\s*\})$/;
const TOOL_ARG_KEY = /"(?:function|pageId|uid|selector|url|command|script|waitForStableDom|includeSnapshot|resourceTypes|pageSize|pageIdx|value)"/;

export function collapseNavText(text: string): string {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

export function isWritingPlaceholder(text: string): boolean {
  const s = collapseNavText(text);
  if (!s) return true;
  if (ELLIPSIS.test(s) && (s.length === ELLIPSIS.exec(s)![0].length || /^[.\u2026\u22EF]+$/.test(s))) return true;
  return /^writing[.\u2026\u22EF]*$/i.test(s);
}

function matchListed(s: string): number {
  const lower = s.toLowerCase();
  for (const phrase of CHROME_LABELS) {
    if (!lower.startsWith(phrase) && !s.startsWith(phrase)) continue;
    const rest = s.slice(phrase.length);
    if (rest && !/^[\s.。!！?？]/.test(rest)) continue;
    return phrase.length + (rest.match(/^[.。!！?？]+/)?.[0].length ?? 0);
  }
  return 0;
}

function matchListedFromEnd(s: string): number {
  const lower = s.toLowerCase();
  for (const phrase of CHROME_LABELS) {
    if (!lower.endsWith(phrase) && !s.endsWith(phrase)) continue;
    const before = s.slice(0, s.length - phrase.length);
    if (before && !/[\s.。!！?？]$/.test(before)) continue;
    return phrase.length + (before.match(/[.。!！?？]+$/)?.[0].length ?? 0);
  }
  return 0;
}

function matchLong(s: string): number {
  const ellipsis = ELLIPSIS.exec(s);
  if (ellipsis && (s.length === ellipsis[0].length || /^[.\u2026\u22EF]+(?:\s|$)/.test(s))) return ellipsis[0].length;
  for (const re of LONG_CHROME) {
    const m = re.exec(s);
    if (m && m.index === 0) return m[0].length;
  }
  return 0;
}

function consumeChromeFromStart(text: string, buttonsAlways: boolean): string {
  let s = collapseNavText(text);
  let sawLong = false;
  while (s) {
    const long = matchLong(s);
    if (long) {
      s = collapseNavText(s.slice(long));
      sawLong = true;
      continue;
    }
    if (buttonsAlways || sawLong) {
      const listed = matchListed(s);
      if (listed) {
        s = collapseNavText(s.slice(listed));
        continue;
      }
    }
    break;
  }
  return s;
}

function consumeTrailingButtons(text: string): string {
  let s = collapseNavText(text);
  while (s) {
    const listed = matchListedFromEnd(s);
    if (!listed) break;
    s = collapseNavText(s.slice(0, s.length - listed));
  }
  return s;
}

function isPermissionPayload(s: string): boolean {
  const t = collapseNavText(s);
  if (!t) return true;
  if (JSON_CRUMB.test(t)) return true;
  if (!t.startsWith("{") || !t.endsWith("}")) return false;
  if (TOOL_ARG_KEY.test(t)) return true;
  return t.length <= 400 && !/[A-Za-z\u4e00-\u9fff]{4,}\s+[A-Za-z\u4e00-\u9fff]{4,}/.test(t);
}

/** `click` / `evaluate_script` from "Run X?" / "Allow Gemini to run X". */
export function permissionToolName(text: string): string {
  const s = collapseNavText(text);
  const named =
    /(?:^|[?\s])run\s+([\w./:-]+)\s*\?/i.exec(s) ??
    /allow gemini to\s+run\s+([\w./:-]+)/i.exec(s) ??
    /允许\s*gemini[^A-Za-z0-9_]*([\w./:-]+)/i.exec(s) ??
    /允許\s*gemini[^A-Za-z0-9_]*([\w./:-]+)/i.exec(s);
  return named?.[1] ?? "";
}

function inferToolLabel(text: string): string {
  const named = permissionToolName(text);
  if (named) return named;
  const s = collapseNavText(text);
  if (/"function"\s*:/.test(s)) return "evaluate_script";
  if (/"resourceTypes"\s*:/.test(s) || /"pageSize"\s*:/.test(s)) return "list_network_requests";
  if (/"value"\s*:/.test(s) && /"uid"\s*:/.test(s)) return "fill";
  if (/"uid"\s*:/.test(s)) return "click";
  if (JSON_CRUMB.test(s)) return "tool";
  if (isPermissionPayload(s) && s.startsWith("{")) return "tool";
  return "";
}

/** True for empty status, permission cards, continue/allow chips, and action-only labels. */
export function isChromeNavText(_role: NavRole, text: string): boolean {
  const start = consumeChromeFromStart(text, true);
  if (!start) return true;
  const stripped = consumeTrailingButtons(start);
  if (!stripped) return true;
  return isPermissionPayload(stripped);
}

/**
 * Collapse duplicated inline `@MentionMention` text that can arise from mention chips
 * rendering both a visible label and a hidden/auxiliary copy (e.g. `@Gemini NotebookGemini Notebook`).
 */
export function dedupeInlineMentionText(text: string): string {
  return String(text ?? "").replace(
    /(^|[\s(\[（【])@([A-Za-z0-9\u4e00-\u9fff][A-Za-z0-9\u4e00-\u9fff ._+-]{1,40}?)\2(?=$|[\s,.;:!?，。；：！？)\]）】])/gi,
    "$1@$2",
  );
}

/** Outline label: real prose, or a short tool name for computer-use cards. */
export function navLabelText(text: string): string {
  const normalized = dedupeInlineMentionText(text);
  const leftover = consumeChromeFromStart(normalized, false);
  const stripped = leftover ? consumeTrailingButtons(leftover) : "";
  if (stripped && !isPermissionPayload(stripped) && consumeChromeFromStart(stripped, true) !== "") return stripped;
  return inferToolLabel(normalized) || inferToolLabel(stripped);
}

export function isTopLevelMessageEl(el: NavEl | null | undefined): boolean {
  if (!el) return true;
  const parent = (el.parentElement ?? el.parentNode) as NavEl | null | undefined;
  if (parent && typeof parent.closest === "function") {
    try {
      return !parent.closest("user-query, model-response, [data-test-id='user-query'], [data-testid='user-query'], [data-test-id='model-response'], [data-testid='model-response']");
    } catch {
      /* parent walk */
    }
  }
  let node: NavEl | null | undefined = parent;
  const seen = new Set<NavEl>();
  while (node && !seen.has(node)) {
    seen.add(node);
    const tag = String(node.tagName || node.localName || "").toLowerCase();
    if (tag === "user-query" || tag === "model-response") return false;
    const getAttr = (node as { getAttribute?: (k: string) => string | null }).getAttribute;
    const testId = typeof getAttr === "function"
      ? (getAttr.call(node, "data-test-id") ?? getAttr.call(node, "data-testid"))
      : null;
    if (testId === "user-query" || testId === "model-response") return false;
    node = (node.parentElement ?? node.parentNode) as NavEl | null | undefined;
  }
  return true;
}

function hasNavMedia(el: NavEl | null | undefined): boolean {
  if (!el || typeof el.querySelector !== "function") return false;
  try {
    return !!(el.querySelector("img") || el.querySelector("uploader-file-preview, .file-preview-container *, [data-testid*='file-preview' i], [data-testid*='attachment' i]"));
  } catch {
    return false;
  }
}

export function isPermissionWaitText(text: string): boolean {
  const s = collapseNavText(text);
  if (/(?:waiting for your input|等待你的输入|等待您的输入|等待你的輸入|等待您的輸入)/i.test(s)) return true;
  return isChromeNavText("model", s) && /(?:\ballow\b|\bcancel\b|允许|允許|取消)/i.test(s);
}

/**
 * Keep real prompts/replies and computer-use tool steps. Drop Allow/Cancel chips
 * and Writing… placeholders, except the last placeholder while generating.
 */
export function filterNavMessages<T extends MessageLike>(
  messages: readonly T[],
  opts?: { showAssistant?: boolean; generating?: boolean },
): T[] {
  const showAssistant = opts?.showAssistant ?? true;
  const generating = opts?.generating ?? false;
  const top = messages.map((m) => !m.el || isTopLevelMessageEl(m.el));
  const keep = messages.map((m, i) => {
    if (!top[i]) return false;
    if (m.role === "model" && !showAssistant) return false;
    if (hasNavMedia(m.el)) return true;
    return !!navLabelText(m.text);
  });
  if (generating && showAssistant) {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (!top[i] || messages[i]!.role !== "model") continue;
      if (!keep[i] && !keep.some((flag, j) => flag && j > i) && isWritingPlaceholder(messages[i]!.text)) keep[i] = true;
      break;
    }
  }
  return messages.filter((_, i) => keep[i]);
}

export interface NavRailLayoutInput {
  scrollerRight: number;
  scrollerWidth: number;
  contentRight: number | null;
  rem: number;
}

export interface NavRailLayout {
  hidden: boolean;
  compact: boolean;
  left: number;
  width: number;
}

/**
 * Compute BetterNavigator rail visibility, compact mode, and horizontal anchor.
 * - Ultra-narrow (< 360px): hide rail so it never crushes chat content.
 * - Narrow (<= 840px) or tight right gutter (< 52px): compact 1.125rem rail tucked
 *   against the scroller's right edge so it avoids overlapping message text and star buttons.
 * - Wide desktop: standard 2.5rem rail inset 0.75rem from the scroller's right edge.
 */
export function computeNavRailLayout(input: NavRailLayoutInput): NavRailLayout {
  const rem = input.rem > 0 ? input.rem : 16;
  if (input.scrollerWidth < 360) {
    return { hidden: true, compact: true, left: 0, width: 0 };
  }
  const gutter = input.contentRight != null ? input.scrollerRight - input.contentRight : input.scrollerWidth;
  if (input.scrollerWidth <= 840 || gutter < 52) {
    const width = 0.875 * rem;
    return {
      hidden: false,
      compact: true,
      left: Math.max(0, input.scrollerRight - width - 1),
      width,
    };
  }
  const width = 2.5 * rem;
  return {
    hidden: false,
    compact: false,
    left: Math.max(0, input.scrollerRight - width - 0.75 * rem),
    width,
  };
}
