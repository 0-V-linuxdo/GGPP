import {
  getIconPreset,
  normalizeMentionKey,
  sanitizeIconUrl,
  type CustomIconSpec,
} from "../betterMentions/store";

/**
 * Pure registry and mention-tokenization helpers for ConnectorIcons.
 * Maps built-in Google Workspace / Gemini connectors and common MCP connectors
 * to crisp 14px inline SVGs, with keyword heuristics and a clean plug fallback.
 */

export interface ConnectorIconSpec {
  id: string;
  label: string;
  svg: string;
  color: string;
}

export type MentionSegment =
  | { type: "text"; text: string }
  | { type: "mention"; raw: string; name: string };

/** Selector for ancestor elements whose text nodes must never be transformed. */
export const UNSAFE_ANCESTOR_SELECTOR = [
  "code",
  "pre",
  "a",
  "textarea",
  "input",
  '[contenteditable="true"]',
  '[contenteditable=""]',
  '[data-lexical-editor="true"]',
  ".ql-editor",
  ".edit-rich-textarea",
  ".ggpp-ci-badge",
  ".ggpp-ci-sr",
  ".cdk-visually-hidden",
  ".sr-only",
  ".visually-hidden",
  "[class*='screen-reader' i]",
  "[data-testid*='screen-reader' i]",
  "[data-test-id*='screen-reader' i]",
].join(", ");

const SVG_OPEN =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';

function wrapSvg(inner: string): string {
  return `${SVG_OPEN}${inner}</svg>`;
}

// Reusable 14px crisp vector glyphs
const SVG_TERMINAL = wrapSvg(
  '<rect x="3" y="4" width="18" height="16" rx="2"/><polyline points="7 9 10 12 7 15"/><line x1="13" y1="15" x2="17" y2="15"/>',
);
const SVG_MONITOR = wrapSvg(
  '<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>',
);
const SVG_LAPTOP = wrapSvg(
  '<path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10H4V6z"/><path d="M2 18h20"/>',
);
const SVG_DRIVE = wrapSvg(
  '<path d="M9 4h6l6 10.5L18 20H6l-3-5.5L9 4z"/><path d="M9 4l6 10.5H3"/><path d="M15 4L9 14.5l3 5.5"/>',
);
const SVG_MAIL = wrapSvg(
  '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>',
);
const SVG_DOC = wrapSvg(
  '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/>',
);
const SVG_CALENDAR = wrapSvg(
  '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
);
const SVG_KEEP = wrapSvg(
  '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/>',
);
const SVG_TASKS = wrapSvg(
  '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 5-5.5"/>',
);
const SVG_YOUTUBE = wrapSvg(
  '<rect x="2" y="5" width="20" height="14" rx="4"/><polygon points="10 9 16 12 10 15 10 9" fill="currentColor" stroke="none"/>',
);
const SVG_MUSIC = wrapSvg(
  '<circle cx="8" cy="17" r="3"/><circle cx="18" cy="15" r="3"/><path d="M11 17V5l10-2v12"/>',
);
const SVG_MAP_PIN = wrapSvg(
  '<path d="M12 21s-6-5.7-6-11a6 6 0 1 1 12 0c0 5.3-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>',
);
const SVG_PLANE = wrapSvg(
  '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
);
const SVG_HOTEL = wrapSvg(
  '<path d="M3 20v-8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v8"/><path d="M3 16h18"/><path d="M7 10V7a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v3"/>',
);
const SVG_WORKSPACE = wrapSvg(
  '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
);
const SVG_SHEETS = wrapSvg(
  '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="9" x2="9" y2="21"/>',
);
const SVG_SLIDES = wrapSvg(
  '<rect x="2" y="4" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="18" x2="12" y2="21"/><rect x="6" y="8" width="12" height="6" rx="1"/>',
);
const SVG_PHOTOS = wrapSvg(
  '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
);
const SVG_GITHUB = wrapSvg(
  '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M6 9v6"/><path d="M18 15V9a3 3 0 0 0-3-3h-3"/>',
);
const SVG_SLACK = wrapSvg(
  '<line x1="4" y1="9" x2="20" y2="9"/><line x1="4" y1="15" x2="20" y2="15"/><line x1="10" y1="3" x2="8" y2="21"/><line x1="16" y1="3" x2="14" y2="21"/>',
);
const SVG_LINEAR = wrapSvg(
  '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 12 12 17 22 12"/><polyline points="2 17 12 22 22 17"/>',
);
const SVG_NOTION = wrapSvg(
  '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 16V8l6 8V8"/>',
);
const SVG_FIGMA = wrapSvg(
  '<path d="M9 3h3v6H9a3 3 0 0 1 0-6z"/><path d="M12 3h3a3 3 0 0 1 0 6h-3V3z"/><path d="M9 9h3v6H9a3 3 0 0 1 0-6z"/><circle cx="15" cy="12" r="3"/><path d="M9 15h3v3a3 3 0 1 1-3-3z"/>',
);
const SVG_SPOTIFY = wrapSvg(
  '<circle cx="12" cy="12" r="9"/><path d="M7.5 10.2c2.8-.8 6.2-.6 8.8.8"/><path d="M8.5 13.2c2.2-.6 4.8-.4 6.9.7"/><path d="M9.5 16c1.6-.4 3.5-.3 5 .5"/>',
);
const SVG_WHATSAPP = wrapSvg(
  '<path d="M21 11.5a8.4 8.4 0 0 1-12.6 7.3L3 20l1.3-5.2A8.4 8.4 0 1 1 21 11.5z"/>',
);
const SVG_GOOGLE_CHAT = wrapSvg(
  '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H9l-5 4V5.5z"/><path d="M8.5 9.5c1 1.1 2.2 1.6 3.5 1.6s2.5-.5 3.5-1.6"/>',
);
const SVG_MEET = wrapSvg(
  '<rect x="2" y="6" width="14" height="12" rx="2"/><polygon points="16 10 22 7 22 17 16 14 16 10"/>',
);
const SVG_CONTACTS = wrapSvg(
  '<circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/>',
);
const SVG_NOTEBOOK = wrapSvg(
  '<path d="M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><line x1="8" y1="3" x2="8" y2="21"/><line x1="12" y1="8" x2="16" y2="8"/><line x1="12" y1="12" x2="16" y2="12"/>',
);
const SVG_VERIFY_AI = wrapSvg(
  '<path d="M12 2 4 5v6c0 5.3 3.4 9.8 8 11 4.6-1.2 8-5.7 8-11V5l-8-3z"/><path d="m9 12 2 2 4-4"/>',
);
const SVG_FOLDER = wrapSvg(
  '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/>',
);
const SVG_PLUG = wrapSvg(
  '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
);

interface KnownEntry {
  spec: ConnectorIconSpec;
  aliases?: string[];
}

const KNOWN_ENTRIES: KnownEntry[] = [
  // Google Workspace & Gemini built-in connectors
  {
    spec: { id: "google-chat", label: "Google Chat", svg: SVG_GOOGLE_CHAT, color: "#00ac47" },
    aliases: ["Google 聊天", "Google 對話"],
  },
  {
    spec: { id: "google-drive", label: "Google Drive", svg: SVG_DRIVE, color: "#1a73e8" },
    aliases: ["Drive", "Google 云端硬盘", "云端硬盘", "Google 雲端硬碟", "雲端硬碟"],
  },
  {
    spec: { id: "gmail", label: "Gmail", svg: SVG_MAIL, color: "#ea4335" },
    aliases: ["Google Mail"],
  },
  {
    spec: { id: "google-docs", label: "Google Docs", svg: SVG_DOC, color: "#4285f4" },
    aliases: ["Docs", "Google 文档", "文档", "Google 文件"],
  },
  {
    spec: { id: "google-sheets", label: "Google Sheets", svg: SVG_SHEETS, color: "#0f9d58" },
    aliases: ["Sheets", "Google 表格", "Google 試算表", "試算表"],
  },
  {
    spec: { id: "google-slides", label: "Google Slides", svg: SVG_SLIDES, color: "#f4b400" },
    aliases: ["Slides", "Google 幻灯片", "幻灯片", "Google 簡報", "簡報"],
  },
  {
    spec: { id: "google-calendar", label: "Google Calendar", svg: SVG_CALENDAR, color: "#1a73e8" },
    aliases: ["Calendar", "Google 日历", "日历", "Google 日曆", "日曆"],
  },
  {
    spec: { id: "google-keep", label: "Google Keep", svg: SVG_KEEP, color: "#fbbc04" },
    aliases: ["Keep"],
  },
  {
    spec: { id: "google-tasks", label: "Google Tasks", svg: SVG_TASKS, color: "#1a73e8" },
    aliases: ["Tasks"],
  },
  {
    spec: { id: "google-photos", label: "Google Photos", svg: SVG_PHOTOS, color: "#34a853" },
    aliases: ["Photos", "Google 相册", "相册", "Google 相簿", "相簿"],
  },
  {
    spec: { id: "youtube-music", label: "YouTube Music", svg: SVG_MUSIC, color: "#ff0033" },
    aliases: ["YT Music"],
  },
  {
    spec: { id: "youtube", label: "YouTube", svg: SVG_YOUTUBE, color: "#ff0000" },
  },
  {
    spec: { id: "google-maps", label: "Google Maps", svg: SVG_MAP_PIN, color: "#34a853" },
    aliases: ["Maps", "Google 地图", "地图", "Google 地圖", "地圖"],
  },
  {
    spec: { id: "google-flights", label: "Google Flights", svg: SVG_PLANE, color: "#1a73e8" },
    aliases: ["Flights", "Google 机票", "机票", "Google 航班", "航班"],
  },
  {
    spec: { id: "google-hotels", label: "Google Hotels", svg: SVG_HOTEL, color: "#0b8043" },
    aliases: ["Hotels", "Google 酒店", "酒店", "Google 飯店", "飯店"],
  },
  {
    spec: { id: "google-workspace", label: "Google Workspace", svg: SVG_WORKSPACE, color: "#4285f4" },
    aliases: ["Workspace"],
  },
  {
    spec: { id: "google-meet", label: "Google Meet", svg: SVG_MEET, color: "#00897b" },
  },
  {
    spec: { id: "google-forms", label: "Google Forms", svg: SVG_DOC, color: "#673ab7" },
    aliases: ["Google 表单", "Google 表單"],
  },
  {
    spec: { id: "google-contacts", label: "Google Contacts", svg: SVG_CONTACTS, color: "#1a73e8" },
    aliases: ["Google 通讯录", "Google 聯絡人"],
  },
  {
    spec: { id: "gemini-notebook", label: "Gemini Notebook", svg: SVG_NOTEBOOK, color: "#4285f4" },
    aliases: ["NotebookLM"],
  },
  {
    spec: { id: "verify-ai", label: "Verify AI", svg: SVG_VERIFY_AI, color: "#1a73e8" },
    aliases: ["SynthID"],
  },
  // Common & MCP connectors
  {
    spec: { id: "webcodex", label: "Webcodex", svg: SVG_TERMINAL, color: "#6366f1" },
  },
  {
    spec: { id: "mini-rdc", label: "Mini Rdc", svg: SVG_MONITOR, color: "#0ea5e9" },
  },
  {
    spec: { id: "macbook-rdc", label: "Macbook RDC", svg: SVG_LAPTOP, color: "#0284c7" },
  },
  {
    spec: { id: "github", label: "GitHub", svg: SVG_GITHUB, color: "#8b949e" },
  },
  {
    spec: { id: "slack", label: "Slack", svg: SVG_SLACK, color: "#e01e5a" },
  },
  {
    spec: { id: "linear", label: "Linear", svg: SVG_LINEAR, color: "#5e6ad2" },
  },
  {
    spec: { id: "notion", label: "Notion", svg: SVG_NOTION, color: "#9ca3af" },
  },
  {
    spec: { id: "figma", label: "Figma", svg: SVG_FIGMA, color: "#a259ff" },
  },
  {
    spec: { id: "spotify", label: "Spotify", svg: SVG_SPOTIFY, color: "#1db954" },
  },
  {
    spec: { id: "whatsapp", label: "WhatsApp", svg: SVG_WHATSAPP, color: "#25d366" },
  },
];

const EXACT_LOOKUP = new Map<string, ConnectorIconSpec>();
const BUILTIN_NAME_LIST: string[] = [];

for (const entry of KNOWN_ENTRIES) {
  const canonical = entry.spec.label;
  BUILTIN_NAME_LIST.push(canonical);
  EXACT_LOOKUP.set(canonical.toLowerCase(), entry.spec);
  for (const alias of entry.aliases ?? []) {
    BUILTIN_NAME_LIST.push(alias);
    EXACT_LOOKUP.set(alias.toLowerCase(), entry.spec);
  }
}

/** Default known connector names (canonical + aliases) for mention detection. */
export const BUILTIN_CONNECTOR_NAMES: readonly string[] = Object.freeze(BUILTIN_NAME_LIST);

/**
 * Exact branded names (EN / zh-CN / zh-TW) of built-in 1P Google Workspace & Gemini
 * recommended apps/tools surfaced at the top of `#at-mentions-v2-panel`.
 * Intentionally excludes bare generic single-word nouns (e.g. "Chat", "Docs", "Tasks")
 * and substring patterns so user-configured 3P MCP connectors are never falsely matched.
 */
export const BUILTIN_GOOGLE_RECOMMENDED_NAMES: readonly string[] = Object.freeze([
  "Google Chat",
  "Google 聊天",
  "Google 對話",
  "Google Slides",
  "Google 幻灯片",
  "Google 簡報",
  "Google Docs",
  "Google 文档",
  "Google 文件",
  "Google Sheets",
  "Google 表格",
  "Google 試算表",
  "Google Drive",
  "Google 云端硬盘",
  "Google 雲端硬碟",
  "Gmail",
  "Google Mail",
  "Google Calendar",
  "Google 日历",
  "Google 日曆",
  "Google Keep",
  "Google Tasks",
  "Google Photos",
  "Google 相册",
  "Google 相簿",
  "Google Maps",
  "Google 地图",
  "Google 地圖",
  "Google Flights",
  "Google 机票",
  "Google 航班",
  "Google Hotels",
  "Google 酒店",
  "Google 飯店",
  "Google Workspace",
  "Google Meet",
  "Google Forms",
  "Google 表单",
  "Google 表單",
  "Google Sites",
  "Google 协作平台",
  "Google 協作平台",
  "Google Contacts",
  "Google 通讯录",
  "Google 聯絡人",
  "Google Translate",
  "Google 翻译",
  "Google 翻譯",
  "Google Scholar",
  "Google 学术搜索",
  "Google 學術搜尋",
  "Google Finance",
  "Google 财经",
  "Google 財經",
  "Google Shopping",
  "Google 购物",
  "Google 購物",
  "Google News",
  "Google 新闻",
  "Google 新聞",
  "Google Earth",
  "Google 地球",
  "Google Voice",
  "Google One",
  "Google Play",
  "Google Store",
  "YouTube",
  "YouTube Music",
  "YT Music",
  "Gemini Notebook",
  "NotebookLM",
  "Verify AI",
  "SynthID",
]);

const RECOMMENDED_GOOGLE_KEY_SET: ReadonlySet<string> = new Set(
  BUILTIN_GOOGLE_RECOMMENDED_NAMES.map((n) => n.replace(/\s+/g, " ").trim().toLowerCase()),
);

/** True when `rawName` is a built-in 1P Google Workspace or Gemini recommended app/tool. */
export function isRecommendedGoogleConnector(rawName: string | null | undefined): boolean {
  const clean = String(rawName ?? "")
    .replace(/^@+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!clean) return false;
  return RECOMMENDED_GOOGLE_KEY_SET.has(clean);
}

interface HeuristicRule {
  id: string;
  pattern: RegExp;
  svg: string;
  color: string;
}

const HEURISTIC_RULES: readonly HeuristicRule[] = [
  { id: "heuristic-laptop", pattern: /\bmacbook\b/i, svg: SVG_LAPTOP, color: "#0284c7" },
  {
    id: "heuristic-desktop",
    pattern: /\b(?:rdc|desktop|mac|remote|vnc|ssh|host|pc|mini)\b/i,
    svg: SVG_MONITOR,
    color: "#0ea5e9",
  },
  {
    id: "heuristic-code",
    pattern: /\b(?:codex|code|dev|terminal|cli|git|repo|cursor|vscode|ide)\b/i,
    svg: SVG_TERMINAL,
    color: "#6366f1",
  },
  { id: "heuristic-mail", pattern: /\b(?:mail|email|inbox|outlook)\b/i, svg: SVG_MAIL, color: "#ea4335" },
  { id: "heuristic-drive", pattern: /\b(?:drive|folder|storage|dropbox|box)\b/i, svg: SVG_FOLDER, color: "#1a73e8" },
  { id: "heuristic-doc", pattern: /\b(?:doc|docs|document|wiki|page|confluence)\b/i, svg: SVG_DOC, color: "#4285f4" },
  { id: "heuristic-calendar", pattern: /\b(?:calendar|schedule|cal|meeting)\b/i, svg: SVG_CALENDAR, color: "#1a73e8" },
  { id: "heuristic-map", pattern: /\b(?:map|maps|location|place|nav)\b/i, svg: SVG_MAP_PIN, color: "#34a853" },
  { id: "heuristic-music", pattern: /\b(?:music|audio|song|podcast|sound)\b/i, svg: SVG_MUSIC, color: "#e11d48" },
  { id: "heuristic-youtube", pattern: /\b(?:youtube|video|stream|tube)\b/i, svg: SVG_YOUTUBE, color: "#ff0000" },
  { id: "heuristic-flight", pattern: /\b(?:flight|flights|airline|airport)\b/i, svg: SVG_PLANE, color: "#0284c7" },
  { id: "heuristic-hotel", pattern: /\b(?:hotel|hotels|lodging|stay|airbnb)\b/i, svg: SVG_HOTEL, color: "#0b8043" },
  { id: "heuristic-task", pattern: /\b(?:task|tasks|todo|jira|issue)\b/i, svg: SVG_TASKS, color: "#1a73e8" },
  { id: "heuristic-note", pattern: /\b(?:note|notes|keep|memo|obsidian)\b/i, svg: SVG_KEEP, color: "#f59e0b" },
  {
    id: "heuristic-chat",
    pattern: /\b(?:chat|message|messages|discord|telegram|teams|wechat)\b/i,
    svg: SVG_WHATSAPP,
    color: "#10b981",
  },
];

/** Normalize a connector name: strip leading `@`, collapse whitespace, and trim. */
export function normalizeConnectorName(raw: string): string {
  return String(raw ?? "")
    .replace(/^@+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Resolve an icon spec for any known or learned connector name. */
export function getConnectorIcon(rawName: string): ConnectorIconSpec {
  const clean = normalizeConnectorName(rawName);
  const key = clean.toLowerCase();

  const exact = EXACT_LOOKUP.get(key);
  if (exact) {
    return {
      ...exact,
      label: clean || exact.label,
    };
  }

  for (const rule of HEURISTIC_RULES) {
    if (rule.pattern.test(clean)) {
      return {
        id: rule.id,
        label: clean || "Connector",
        svg: rule.svg,
        color: rule.color,
      };
    }
  }

  return {
    id: "fallback-plug",
    label: clean || "Connector",
    svg: SVG_PLUG,
    color: "#8ab4f8",
  };
}

/** Characters that indicate `@` is part of an email address or identifier rather than a mention. */
const EMAIL_LOCAL_CHAR_RE = /[A-Za-z0-9._%+-]/;
/** Characters that continue an identifier word after a candidate mention name. */
const IDENT_CONTINUE_RE = /[A-Za-z0-9_]/;
const DOMAIN_CHAR_RE = /[A-Za-z0-9-]/;

/**
 * Split `text` into plain-text and `@Connector` mention segments using `knownNames`.
 * - Longest-match first (e.g. `@YouTube Music` wins over `@YouTube`).
 * - Case-insensitive matching.
 * - Boundary-aware: ignores email addresses (`foo@gmail.com`) and partial words (`@gmail.com`, `@Webcodex2`).
 */
export function tokenizeConnectorMentions(
  text: string,
  knownNames: readonly string[],
): MentionSegment[] {
  if (!text) return [];
  if (!text.includes("@") || !knownNames.length) {
    return [{ type: "text", text }];
  }

  // Deduplicate case-insensitively and sort by descending length so longer multi-word names win.
  const seen = new Set<string>();
  const candidates: Array<{ lower: string; len: number }> = [];
  for (const raw of knownNames) {
    const clean = normalizeConnectorName(raw);
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    candidates.push({ lower, len: lower.length });
  }
  if (!candidates.length) return [{ type: "text", text }];
  candidates.sort((a, b) => b.len - a.len);

  const lowerText = text.toLowerCase();
  const segments: MentionSegment[] = [];
  let cursor = 0;
  let searchFrom = 0;

  while (searchFrom < text.length) {
    const atIdx = text.indexOf("@", searchFrom);
    if (atIdx === -1) break;

    // Leading boundary check: reject if preceded by email local-part char (e.g., foo@gmail.com).
    if (atIdx > 0 && EMAIL_LOCAL_CHAR_RE.test(text[atIdx - 1])) {
      searchFrom = atIdx + 1;
      continue;
    }

    const afterAt = atIdx + 1;
    let matchedLen = 0;

    for (const cand of candidates) {
      const endIdx = afterAt + cand.len;
      if (endIdx > text.length) continue;
      if (lowerText.slice(afterAt, endIdx) !== cand.lower) continue;

      // Trailing boundary check:
      // 1) Reject if immediately followed by identifier char (`@Webcodex2`, `@Gmail_app`).
      // 2) Reject if followed by `.` + domain char (`@gmail.com`, `@github.io`), while still
      //    allowing sentence-ending period (`Ask @Gmail.` or `Ask @Gmail. Next`).
      const nextChar = endIdx < text.length ? text[endIdx] : "";
      if (nextChar) {
        if (IDENT_CONTINUE_RE.test(nextChar)) continue;
        if (nextChar === "." && endIdx + 1 < text.length && DOMAIN_CHAR_RE.test(text[endIdx + 1])) {
          continue;
        }
      }

      matchedLen = cand.len;
      break;
    }

    if (matchedLen > 0) {
      if (atIdx > cursor) {
        segments.push({ type: "text", text: text.slice(cursor, atIdx) });
      }
      const raw = text.slice(atIdx, afterAt + matchedLen);
      const name = text.slice(afterAt, afterAt + matchedLen);
      segments.push({ type: "mention", raw, name });
      cursor = afterAt + matchedLen;
      searchFrom = cursor;
    } else {
      searchFrom = atIdx + 1;
    }
  }

  if (cursor < text.length) {
    segments.push({ type: "text", text: text.slice(cursor) });
  }

  return segments;
}

/** Check whether a DOM node sits inside an unsafe ancestor (code, link, editable input, or existing badge). */
export function isInsideUnsafeAncestor(node: Node | null | undefined): boolean {
  if (!node) return false;
  const el =
    node.nodeType === 1
      ? (node as Element)
      : ((node as { parentElement?: Element | null }).parentElement ?? null);
  if (!el || typeof el.closest !== "function") return false;
  return Boolean(el.closest(UNSAFE_ANCESTOR_SELECTOR));
}


export type ResolvedConnectorIcon =
  | {
      source: "custom";
      kind: "url";
      url: string;
      adaptive: boolean;
      color: string;
    }
  | {
      source: "custom";
      kind: "emoji";
      emoji: string;
      color: string;
    }
  | {
      source: "custom";
      kind: "preset";
      presetId: string;
      paths: readonly string[];
      color: string;
    }
  | {
      source: "native";
      kind: "url";
      url: string;
      adaptive: false;
      color: string;
    }
  | {
      source: "builtin";
      kind: "svg";
      spec: ConnectorIconSpec;
      color: string;
    };

export interface ConnectorIconLookupContext {
  customIcons?: Readonly<Record<string, CustomIconSpec>> | null;
  getCustomIcon?: (name: string) => CustomIconSpec | null | undefined;
  nativeIcons?: Readonly<Record<string, string>> | null;
  getNativeIconUrl?: (name: string) => string | null | undefined;
  isDark?: boolean;
}

function lookupNormalizedRecord<T>(
  map: Readonly<Record<string, T>> | null | undefined,
  strippedKey: string,
  rawKey: string,
): T | null {
  if (!map) return null;
  if (strippedKey && Object.prototype.hasOwnProperty.call(map, strippedKey)) {
    return map[strippedKey] ?? null;
  }
  if (rawKey && Object.prototype.hasOwnProperty.call(map, rawKey)) {
    return map[rawKey] ?? null;
  }
  for (const [k, v] of Object.entries(map)) {
    const nk = normalizeMentionKey(k.replace(/^@+/, ""));
    if (nk && (nk === strippedKey || nk === rawKey)) return v ?? null;
  }
  return null;
}

/**
 * Resolve a connector icon using strict 3-tier priority:
 * 1) User's custom icon configured in BetterMentions (respecting dark-mode URL and svgAdaptive)
 * 2) Cached native <img> icon URL captured from Gemini's `@` mention menu / chips
 * 3) Built-in SVG icon from `registry.ts`
 */
export function resolveConnectorIcon(
  rawName: string,
  lookup: ConnectorIconLookupContext = {},
): ResolvedConnectorIcon {
  const clean = normalizeConnectorName(rawName);
  const strippedKey = normalizeMentionKey(clean);
  const rawKey = normalizeMentionKey(String(rawName ?? ""));
  const isDark = Boolean(lookup.isDark);
  const fallbackSpec = getConnectorIcon(clean || rawName);

  // Tier 1: User's custom icon from BetterMentions
  let custom: CustomIconSpec | null = null;
  if (typeof lookup.getCustomIcon === "function") {
    custom = lookup.getCustomIcon(clean) ?? (rawName !== clean ? lookup.getCustomIcon(rawName) ?? null : null);
  }
  if (!custom && lookup.customIcons) {
    custom = lookupNormalizedRecord(lookup.customIcons, strippedKey, rawKey);
  }

  if (custom) {
    if (custom.kind === "url") {
      const safeDark = typeof custom.darkValue === "string" ? sanitizeIconUrl(custom.darkValue) : null;
      const safeLight = typeof custom.value === "string" ? sanitizeIconUrl(custom.value) : null;
      if (isDark && safeDark) {
        return {
          source: "custom",
          kind: "url",
          url: safeDark,
          adaptive: false,
          color: fallbackSpec.color,
        };
      }
      if (safeLight) {
        return {
          source: "custom",
          kind: "url",
          url: safeLight,
          adaptive: Boolean(isDark && !safeDark && custom.adaptive),
          color: fallbackSpec.color,
        };
      }
      if (safeDark) {
        return {
          source: "custom",
          kind: "url",
          url: safeDark,
          adaptive: false,
          color: fallbackSpec.color,
        };
      }
    } else if (custom.kind === "emoji") {
      const emoji = String(custom.value ?? "").trim();
      if (emoji) {
        return {
          source: "custom",
          kind: "emoji",
          emoji,
          color: fallbackSpec.color,
        };
      }
    } else if (custom.kind === "preset") {
      const preset = getIconPreset(custom.id);
      if (preset) {
        return {
          source: "custom",
          kind: "preset",
          presetId: preset.id,
          paths: preset.paths,
          color: custom.color || preset.defaultColor,
        };
      }
    }
  }

  // Tier 2: Cached native icon URL from Gemini's `@` mention menu
  let rawNative: string | null = null;
  if (typeof lookup.getNativeIconUrl === "function") {
    rawNative =
      lookup.getNativeIconUrl(clean) ??
      (rawName !== clean ? lookup.getNativeIconUrl(rawName) ?? null : null);
  }
  if (!rawNative && lookup.nativeIcons) {
    rawNative = lookupNormalizedRecord(lookup.nativeIcons, strippedKey, rawKey);
  }
  const safeNative = rawNative ? sanitizeIconUrl(rawNative) : null;
  if (safeNative) {
    return {
      source: "native",
      kind: "url",
      url: safeNative,
      adaptive: false,
      color: fallbackSpec.color,
    };
  }

  // Tier 3: Built-in SVG from registry.ts
  return {
    source: "builtin",
    kind: "svg",
    spec: fallbackSpec,
    color: fallbackSpec.color,
  };
}
