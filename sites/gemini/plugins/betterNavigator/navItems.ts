/** Task-mode / computer-use chrome that should not appear as raw outline text. */
import { truncate } from "../../../../src/lib/text";
import {
  BUILTIN_CONNECTOR_NAMES,
  normalizeConnectorName,
  tokenizeConnectorMentions,
} from "../connectorIcons/registry";

export type NavRole = "user" | "model";

export type NavLabelSegment =
  | { type: "text"; text: string }
  | { type: "connector"; name: string; toolId?: string; raw: string };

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
  "思考完毕",
  "思考完畢",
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

const NAV_CHIP_SELECTOR = [
  "[data-ggpp-ci-name]",
  ".ggpp-ci-badge",
  ".ggpp-ci-chip-enhanced",
  ".ggpp-ci-card-title",
  "[data-at-mention-chip]",
  "[data-mention-tool-name]",
  ".query-mention-chip",
  "[data-mention-name]",
  ".mention-chip",
  ".inline-chip",
  "[data-chip-raw-text]",
].join(", ");

const NAV_SKIP_SUBTREE_SELECTOR = [
  "script",
  "style",
  "noscript",
  "template",
  "svg",
  "mat-icon",
  "gem-icon",
  "message-actions",
  "[data-testid='chat-response-action-bar']",
  "[data-test-id='chat-response-action-bar']",
  "[data-testid='user-turn-actions']",
  "[data-test-id='user-turn-actions']",
  ".luminous-actions-container",
  ".query-content-actions",
  ".ggpp-response-timer",
  ".ggpp-msg-timestamp",
  ".ggpp-subagent-pill-wrap",
  ".ggpp-star-btn",
  "[id^='ggpp-']",
  "[hidden]",
  ".lumi-symbols",
  ".google-symbols",
  ".material-symbols-outlined",
  ".material-symbols-rounded",
  ".cdk-visually-hidden",
  ".sr-only",
  ".visually-hidden",
].join(", ");

const NAV_BLOCK_TAGS = new Set([
  "P",
  "DIV",
  "LI",
  "BR",
  "TR",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "BLOCKQUOTE",
  "PRE",
  "SECTION",
]);

const NAV_MACHINE_TOOL_ID_RE = /^(?:custom_mcp__[a-z0-9_-]+|[a-z0-9]+(?:_[a-z0-9]+)+)$/i;
const NAV_ICON_LIGATURE_RE =
  /^(?:keyboard_arrow_(?:down|up|left|right)|expand_(?:more|less)|chevron_(?:right|left|up|down)|arrow_(?:forward|back|upward|downward|drop_down|drop_up)|progress_activity|autorenew|sync|check|check_circle|close|cancel|info|warning|error|more_(?:vert|horiz)|open_in_new|content_copy|thumb_(?:up|down)|refresh|share|push_pin|auto_awesome|spark)$/i;
const NAV_CONSENT_BUTTON_TEXT_RE =
  /^(?:allow once|always allow|allow for this chat|don['’]t allow|deny|view permissions?|review permissions?|manage permissions?|允许一次|始终允许|允许本次对话|不允许|查看权限|管理权限|允許一次|始終允許|一律允許|允許本次對話|不允許|查看權限|檢視權限|管理權限)$/i;

function extractNavChipIdentity(el: Element): { name: string; toolId?: string } | null {
  const rawToolAttr = (
    el.getAttribute?.("data-ggpp-ci-tool-id") ??
    el.getAttribute?.("data-mention-tool-name") ??
    ""
  )
    .trim()
    .toLowerCase();
  const toolId = rawToolAttr && rawToolAttr.length <= 120 && NAV_MACHINE_TOOL_ID_RE.test(rawToolAttr) ? rawToolAttr : undefined;

  const ciName = normalizeConnectorName(el.getAttribute?.("data-ggpp-ci-name") ?? "");
  if (ciName && ciName.length <= 60) return { name: ciName, toolId };

  const badgeRaw = normalizeConnectorName(
    (el.getAttribute?.("data-ggpp-connector") ?? el.getAttribute?.("data-connector") ?? "").replace(/^@+/, ""),
  );
  if (badgeRaw && badgeRaw.length <= 60) return { name: badgeRaw, toolId };

  const titleEl = el.querySelector?.(".query-mention-chip-title");
  const titleTxt = normalizeConnectorName(titleEl?.textContent ?? "");
  if (titleTxt && titleTxt.length <= 60) return { name: titleTxt, toolId };

  const nativeWrap = el.querySelector?.(".ggpp-ci-chip-native");
  const visibleTxt = normalizeConnectorName(((nativeWrap ?? el).textContent ?? "").replace(/^@+/, ""));
  if (visibleTxt && visibleTxt.length <= 60 && !NAV_MACHINE_TOOL_ID_RE.test(visibleTxt)) {
    return { name: visibleTxt, toolId };
  }

  const mentionAttr = normalizeConnectorName((el.getAttribute?.("data-mention-name") ?? "").replace(/^@+/, ""));
  if (mentionAttr && mentionAttr.length <= 60) return { name: mentionAttr, toolId };

  const ariaAttr = normalizeConnectorName((el.getAttribute?.("aria-label") ?? "").replace(/^@+/, ""));
  if (ariaAttr && ariaAttr.length <= 60) return { name: ariaAttr, toolId };

  const toolHuman = normalizeConnectorName(el.getAttribute?.("data-mention-tool-name") ?? "");
  if (toolHuman && toolHuman.length <= 60 && !NAV_MACHINE_TOOL_ID_RE.test(toolHuman)) {
    return { name: toolHuman, toolId };
  }
  if (visibleTxt && visibleTxt.length <= 60) return { name: visibleTxt, toolId };
  return null;
}

/**
 * Extract ordered text + connector segments for a `BetterNavigator` outline row,
 * preserving document order across both DOM mention chips (`Mini Rdc`, `Webcodex` without `@`)
 * and plain-text `@Connector` mentions, then applying chrome stripping & truncation.
 */
export function buildNavRowSegments(
  msg: { role: NavRole; text: string; el?: Element | null },
  opts?: {
    knownConnectors?: readonly string[];
    maxChars?: number;
    maxIcons?: number;
    generating?: boolean;
  },
): { segments: NavLabelSegment[]; overflowIcons: number; plainLabel: string } {
  const knownPool = opts?.knownConnectors?.length ? opts.knownConnectors : BUILTIN_CONNECTOR_NAMES;
  const knownByLower = new Map<string, string>();
  for (const k of BUILTIN_CONNECTOR_NAMES) {
    const nk = normalizeConnectorName(k);
    if (nk) knownByLower.set(nk.toLowerCase(), nk);
  }
  for (const k of knownPool) {
    const nk = normalizeConnectorName(k);
    if (nk) knownByLower.set(nk.toLowerCase(), nk);
  }
  const maxChars = opts?.maxChars ?? 61;
  const maxIcons = opts?.maxIcons ?? 6;
  const el = msg.el ?? null;

  const rawSegments: NavLabelSegment[] = [];
  let textBuf = "";
  const flushText = () => {
    if (!textBuf) return;
    const deduped = dedupeInlineMentionText(textBuf);
    textBuf = "";
    const tokenized = tokenizeConnectorMentions(deduped, knownPool);
    for (const seg of tokenized) {
      if (seg.type === "mention") {
        rawSegments.push({ type: "connector", name: seg.name, raw: seg.raw });
      } else if (seg.text) {
        rawSegments.push({ type: "text", text: seg.text });
      }
    }
  };

  let walkedDom = false;
  if (el && typeof el.querySelector === "function" && (el as Node).childNodes?.length) {
    let walkRoot: Element = el;
    if (msg.role === "user") {
      const userBox = el.querySelector(
        "[data-testid='user-prompt-content'], [data-test-id='user-prompt-content'], .query-text",
      );
      if (userBox) walkRoot = userBox;
    } else {
      const mdBox = el.querySelector(
        "message-content .markdown-main-panel, message-content .markdown, [data-model-response-turn-id]",
      );
      if (mdBox && collapseNavText(mdBox.textContent ?? "").length > 0) {
        walkRoot = mdBox;
      }
    }

    const walk = (node: Node, inThinkingTicker = false) => {
      if (node.nodeType === 3) {
        const val = node.textContent ?? "";
        if (val) textBuf += val;
        return;
      }
      if (node.nodeType !== 1) return;
      const cur = node as Element;
      if (cur.matches?.(NAV_SKIP_SUBTREE_SELECTOR)) return;
      if ((cur.childElementCount ?? 0) === 0) {
        const rawLeaf = (cur.textContent ?? "").trim();
        if (rawLeaf && NAV_ICON_LIGATURE_RE.test(rawLeaf)) return;
      }
      if (cur.matches?.(NAV_CHIP_SELECTOR)) {
        const ident = extractNavChipIdentity(cur);
        if (ident?.name) {
          flushText();
          rawSegments.push({
            type: "connector",
            name: ident.name,
            toolId: ident.toolId,
            raw: `@${ident.name}`,
          });
          return;
        }
      }
      const nextInThinking =
        inThinkingTicker ||
        Boolean(
          msg.role === "model" &&
            cur.matches?.(
              "spark-thinking-steps, [data-testid='spark-thinking-steps'], [data-test-id='spark-thinking-steps'], [data-testid='spark-thinking-steps-window'], [data-test-id='spark-thinking-steps-window'], model-thoughts",
            ),
        );
      if (nextInThinking && (cur.childElementCount ?? 0) === 0) {
        const leafClean = normalizeConnectorName((cur.textContent ?? "").replace(/^@+/, ""));
        const canonical = leafClean ? knownByLower.get(leafClean.toLowerCase()) : undefined;
        if (canonical) {
          flushText();
          rawSegments.push({
            type: "connector",
            name: canonical,
            raw: `@${canonical}`,
          });
          return;
        }
      }
      const tag = (cur.tagName ?? "").toUpperCase();
      if (tag === "BUTTON" || cur.getAttribute?.("role") === "button") {
        if (msg.role === "user") return;
        const btnText = collapseNavText(cur.textContent ?? "");
        if (!btnText || NAV_CONSENT_BUTTON_TEXT_RE.test(btnText)) return;
      }
      const isBlock = NAV_BLOCK_TAGS.has(tag);
      if (isBlock && textBuf && !/\s$/.test(textBuf)) textBuf += " ";
      const children = cur.childNodes;
      if (children && children.length) {
        for (let i = 0; i < children.length; i++) {
          walk(children[i]!, nextInThinking);
        }
      }
      if (isBlock && textBuf && !/\s$/.test(textBuf)) textBuf += " ";
    };

    try {
      walk(walkRoot);
      flushText();
      walkedDom = rawSegments.length > 0;
    } catch {
      rawSegments.length = 0;
      textBuf = "";
      walkedDom = false;
    }
  }

  if (!walkedDom) {
    const cleaned = navLabelText(msg.text);
    if (cleaned) {
      const tokenized = tokenizeConnectorMentions(cleaned, knownPool);
      for (const seg of tokenized) {
        if (seg.type === "mention") {
          rawSegments.push({ type: "connector", name: seg.name, raw: seg.raw });
        } else if (seg.text) {
          rawSegments.push({ type: "text", text: seg.text });
        }
      }
    }
  }

  // Coalesce adjacent text nodes, deduplicate back-to-back identical connector icons, & normalize whitespace
  const merged: NavLabelSegment[] = [];
  for (const seg of rawSegments) {
    const prev = merged[merged.length - 1];
    if (seg.type === "connector") {
      if (prev?.type === "connector" && prev.name.toLowerCase() === seg.name.toLowerCase()) {
        continue;
      }
      merged.push(seg);
      continue;
    }
    if (prev?.type === "text") {
      prev.text += ` ${seg.text}`;
    } else {
      merged.push({ type: "text", text: seg.text });
    }
  }

  // Strip leading/trailing UI chrome on outer text segments while keeping connector icons intact
  while (merged.length > 0 && merged[0]!.type === "text") {
    const cleanedLead = consumeChromeFromStart(merged[0]!.text, false);
    if (!cleanedLead) {
      merged.shift();
    } else {
      merged[0] = { type: "text", text: cleanedLead };
      break;
    }
  }
  while (merged.length > 0 && merged[merged.length - 1]!.type === "text") {
    const cleanedTail = consumeTrailingButtons(merged[merged.length - 1]!.text);
    if (!cleanedTail || isPermissionPayload(cleanedTail)) {
      merged.pop();
    } else {
      merged[merged.length - 1] = { type: "text", text: cleanedTail };
      break;
    }
  }

  // Normalize text spacing around connector badges
  const normalized: NavLabelSegment[] = [];
  for (let i = 0; i < merged.length; i++) {
    const seg = merged[i]!;
    if (seg.type === "connector") {
      normalized.push(seg);
      continue;
    }
    let t = collapseNavText(seg.text);
    if (!t) continue;
    if (isPermissionPayload(t) || consumeChromeFromStart(t, true) === "") continue;
    normalized.push({ type: "text", text: t });
  }

  const connectors = normalized.filter((s): s is Extract<NavLabelSegment, { type: "connector" }> => s.type === "connector");
  const hasProse = normalized.some((s) => s.type === "text" && s.text.length > 0);
  const mediaFallback =
    !hasProse && el && typeof el.querySelector === "function"
      ? el.querySelector("img:not([data-ggpp-own])")
        ? "Image"
        : el.querySelector(
              "uploader-file-preview, .file-preview-container *, [data-testid*='file-preview' i], [data-testid*='attachment' i]",
            )
          ? "Attachment"
          : ""
      : "";

  if (!hasProse) {
    if (mediaFallback) {
      normalized.push({ type: "text", text: mediaFallback });
    } else if (connectors.length === 1) {
      // Single-connector prompt with zero body text: keep `[icon] Name` so the row is self-descriptive
      normalized.push({ type: "text", text: connectors[0]!.name });
    } else if (connectors.length === 0) {
      const baseFallback =
        navLabelText(msg.text) ||
        (msg.role === "model" && opts?.generating ? "Writing…" : "…");
      const out = truncate(baseFallback, maxChars);
      return {
        segments: [{ type: "text", text: out }],
        overflowIcons: 0,
        plainLabel: out,
      };
    }
  }

  // Enforce icon cap and character truncation budget across remaining segments
  const finalSegments: NavLabelSegment[] = [];
  let usedIcons = 0;
  let overflowIcons = 0;
  let remainingChars = maxChars;
  const plainParts: string[] = [];

  for (const seg of normalized) {
    if (seg.type === "connector") {
      plainParts.push(seg.raw);
      if (usedIcons < maxIcons) {
        finalSegments.push(seg);
        usedIcons++;
        remainingChars = Math.max(12, remainingChars - 2);
      } else {
        overflowIcons++;
      }
      continue;
    }
    plainParts.push(seg.text);
    if (remainingChars <= 0) continue;
    if (seg.text.length <= remainingChars) {
      finalSegments.push(seg);
      remainingChars -= seg.text.length;
    } else {
      finalSegments.push({ type: "text", text: truncate(seg.text, Math.max(4, remainingChars)) });
      remainingChars = 0;
    }
  }

  const plainLabel = truncate(collapseNavText(plainParts.join(" ")) || "…", 96);
  return { segments: finalSegments, overflowIcons, plainLabel };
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
