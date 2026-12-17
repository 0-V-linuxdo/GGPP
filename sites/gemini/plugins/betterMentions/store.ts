/**
 * Pure state, sorting, pinning, hiding, and custom/auto icon resolution for BetterMentions.
 * Kept DOM-free so all behavior is directly unit-tested.
 */

export type CustomIconSpec =
  | { kind: "preset"; id: string; color?: string }
  | { kind: "emoji"; value: string }
  | { kind: "url"; value: string; darkValue?: string; adaptive?: boolean };

export interface SavedLibraryIcon {
  name: string;
  url: string;
  darkUrl?: string;
  adaptive?: boolean;
}

export interface MentionState {
  /** Normalized item keys pinned by the user (order preserved). */
  pinned: string[];
  /** Custom ordering of normalized item keys per section key. */
  order: Record<string, string[]>;
  /** User-configured custom icons keyed by normalized item key. */
  icons: Record<string, CustomIconSpec>;
  /** Normalized item keys hidden by the user. */
  hidden: string[];
  /** Normalized section keys (e.g. "skills", "styles") hidden as whole categories. */
  hiddenSections?: string[];
  /** User-saved reusable custom icon URLs (Template_shortcuts.js style library). */
  iconLibrary?: SavedLibraryIcon[];
}

export const DEFAULT_ICON_LIBRARY: readonly SavedLibraryIcon[] = [
  { name: "Gemini", url: "https://www.gstatic.com/lamda/images/gemini_sparkle_4g_512_lt_f94943af3be039176192d.png" },
  { name: "GitHub", url: "https://www.google.com/s2/favicons?domain=github.com&sz=64" },
  { name: "Google", url: "https://www.google.com/s2/favicons?domain=google.com&sz=64" },
  { name: "Notion", url: "https://www.google.com/s2/favicons?domain=notion.so&sz=64" },
  { name: "Linear", url: "https://www.google.com/s2/favicons?domain=linear.app&sz=64" },
  { name: "Slack", url: "https://www.google.com/s2/favicons?domain=slack.com&sz=64" },
  { name: "Figma", url: "https://www.google.com/s2/favicons?domain=figma.com&sz=64" },
  { name: "Vercel", url: "https://www.google.com/s2/favicons?domain=vercel.com&sz=64" },
  { name: "YouTube", url: "https://www.google.com/s2/favicons?domain=youtube.com&sz=64" },
  { name: "X / Twitter", url: "https://www.google.com/s2/favicons?domain=x.com&sz=64" },
  { name: "Reddit", url: "https://www.google.com/s2/favicons?domain=reddit.com&sz=64" },
  { name: "Stack Overflow", url: "https://www.google.com/s2/favicons?domain=stackoverflow.com&sz=64" },
];

export const QUICK_PICK_EMOJIS = [
  "🚀", "💻", "🔧", "⚡", "✨", "🧠", "🌐", "📁",
  "🔍", "🎨", "📌", "🤖", "📦", "🛠️", "🔥", "💡",
] as const;

export function isSvgIconUrl(raw: string): boolean {
  const s = raw.trim();
  if (!s) return false;
  if (/^data:image\/svg\+xml/i.test(s)) return true;
  const path = s.split(/[?#]/, 1)[0]?.toLowerCase() ?? "";
  return path.endsWith(".svg");
}

export interface IconPreset {
  id: string;
  label: string;
  paths: string[];
  defaultColor: string;
}

export const ICON_COLORS = [
  "#60a5fa", // blue
  "#a78bfa", // violet
  "#34d399", // emerald
  "#2dd4bf", // teal
  "#fbbf24", // amber
  "#fb7185", // rose
  "#f97316", // orange
  "#94a3b8", // slate
] as const;

export const ICON_PRESETS: readonly IconPreset[] = [
  {
    id: "plug",
    label: "MCP / Plug",
    defaultColor: "#a78bfa",
    paths: ["M12 22v-5", "M9 8V2", "M15 8V2", "M18 8v5a6 6 0 0 1-12 0V8z"],
  },
  {
    id: "code",
    label: "Code",
    defaultColor: "#60a5fa",
    paths: ["M16 18l6-6-6-6", "M8 6l-6 6 6 6"],
  },
  {
    id: "terminal",
    label: "Terminal",
    defaultColor: "#34d399",
    paths: ["M4 17l6-6-6-6", "M12 19h8"],
  },
  {
    id: "laptop",
    label: "Laptop / Mac",
    defaultColor: "#2dd4bf",
    paths: ["M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9H4V6z", "M2 18h20"],
  },
  {
    id: "wrench",
    label: "DevTools",
    defaultColor: "#fbbf24",
    paths: [
      "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z",
    ],
  },
  {
    id: "globe",
    label: "Browser / Web",
    defaultColor: "#38bdf8",
    paths: [
      "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z",
      "M2 12h20",
      "M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z",
    ],
  },
  {
    id: "puzzle",
    label: "Extension",
    defaultColor: "#c084fc",
    paths: [
      "M15.39 4.39a1 1 0 0 0 1.68-.47 2.5 2.5 0 1 1 3.01 3.01 1 1 0 0 0-.47 1.68l1.57 1.57a2.41 2.41 0 0 1 0 3.41l-1.57 1.57a1 1 0 0 1-1.68-.47 2.5 2.5 0 1 0-3.01 3.01 1 1 0 0 1 .47 1.68l-1.57 1.57a2.41 2.41 0 0 1-3.41 0l-1.57-1.57a1 1 0 0 0-1.68.47 2.5 2.5 0 1 1-3.01-3.01 1 1 0 0 0 .47-1.68l-1.57-1.57a2.41 2.41 0 0 1 0-3.41l1.57-1.57a1 1 0 0 1 1.68.47 2.5 2.5 0 1 0 3.01-3.01 1 1 0 0 1-.47-1.68l1.57-1.57a2.41 2.41 0 0 1 3.41 0z",
    ],
  },
  {
    id: "database",
    label: "Database",
    defaultColor: "#22d3ee",
    paths: [
      "M12 3c-4.97 0-9 1.34-9 3s4.03 3 9 3 9-1.34 9-3-4.03-3-9-3z",
      "M3 6v6c0 1.66 4.03 3 9 3s9-1.34 9-3V6",
      "M3 12v6c0 1.66 4.03 3 9 3s9-1.34 9-3v-6",
    ],
  },
  {
    id: "cpu",
    label: "Server / CPU",
    defaultColor: "#f97316",
    paths: [
      "M6 6h12v12H6z",
      "M9 9h6v6H9z",
      "M9 2v4",
      "M15 2v4",
      "M9 18v4",
      "M15 18v4",
      "M2 9h4",
      "M2 15h4",
      "M18 9h4",
      "M18 15h4",
    ],
  },
  {
    id: "bot",
    label: "Agent / Bot",
    defaultColor: "#818cf8",
    paths: [
      "M12 8V4H8",
      "M4 8h16v12H4z",
      "M2 14h2",
      "M20 14h2",
      "M9 13v2",
      "M15 13v2",
    ],
  },
  {
    id: "folder",
    label: "Files",
    defaultColor: "#60a5fa",
    paths: ["M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"],
  },
  {
    id: "book",
    label: "Docs / Notes",
    defaultColor: "#94a3b8",
    paths: ["M4 19.5A2.5 2.5 0 0 1 6.5 17H20", "M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"],
  },
  {
    id: "sparkles",
    label: "Sparkles",
    defaultColor: "#fbbf24",
    paths: ["M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"],
  },
  {
    id: "bolt",
    label: "Zap / Fast",
    defaultColor: "#facc15",
    paths: ["M13 2L3 14h9l-1 8 10-12h-9l1-8z"],
  },
  {
    id: "cloud",
    label: "Cloud",
    defaultColor: "#38bdf8",
    paths: ["M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9z"],
  },
  {
    id: "layers",
    label: "Stack",
    defaultColor: "#fb7185",
    paths: ["M12 2l10 5-10 5L2 7z", "M2 17l10 5 10-5", "M2 12l10 5 10-5"],
  },
];

const PRESET_BY_ID = new Map(ICON_PRESETS.map((p) => [p.id, p]));

export function getIconPreset(id: string): IconPreset | undefined {
  return PRESET_BY_ID.get(id);
}

/** Normalize an item or section label into a stable lowercase key. */
export function normalizeMentionKey(label: string): string {
  return label.replace(/\s+/g, " ").trim().toLowerCase();
}

const FIXED_FOOTER_RE =
  /^(?:view all connectors?|manage connectors?|all connectors?|browse connectors?|explore gems?|create (?:a )?style|view all styles?|查看所有连接器|查看所有連接器|檢視所有連接器|管理连接器|管理連接器|所有连接器|所有連接器|浏览连接器|瀏覽連接器|查看所有样式|查看所有樣式|檢視所有樣式|创建样式|建立樣式|查看全部|檢視全部)$/i;

const SEARCH_HINT_FOOTER_RE =
  /^(?:type to search(?: for more(?: connectors?| styles?| items?| tools?| extensions?)?)?|search(?: for)? more(?: connectors?| styles?)?|search connectors?|输入(?:文字|内容)?(?:即可|以)?搜索更多(?:内容|连接器|样式)?|键入(?:文字|内容)?(?:即可|以)?搜索更多(?:内容|连接器|样式)?|搜索更多(?:内容|连接器|样式)?|輸入(?:文字|內容)?(?:即可|以)?搜尋更多(?:內容|連接器|樣式)?|鍵入(?:文字|內容)?(?:即可|以)?搜尋更多(?:內容|連接器|樣式)?|搜尋更多(?:內容|連接器|樣式)?)(?:\.{3}|…)?$/i;

/** Non-selectable search-hint footer rows like "Type to search for more" at the bottom of Connectors. */
export function isSearchHintFooterLabel(label: string): boolean {
  return SEARCH_HINT_FOOTER_RE.test(label.replace(/\s+/g, " ").trim());
}

/** System footer rows like "View all connectors" or "Type to search for more" stay pinned at the bottom of their section. */
export function isFixedFooterLabel(label: string): boolean {
  const clean = label.replace(/\s+/g, " ").trim();
  return FIXED_FOOTER_RE.test(clean) || SEARCH_HINT_FOOTER_RE.test(clean);
}

/** Validate a custom image URL (allow https/http/data:image only; reject javascript: etc.). */
export function sanitizeIconUrl(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^https?:\/\/\S+$/i.test(s)) return s.length <= 4096 ? s : null;
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon|avif);/i.test(s)) {
    return s.length <= 131072 ? s : null;
  }
  return null;
}

export function emptyMentionState(): MentionState {
  return { pinned: [], order: {}, icons: {}, hidden: [] };
}

export function normalizeMentionState(raw: unknown): MentionState {
  if (!raw || typeof raw !== "object") return emptyMentionState();
  const obj = raw as Record<string, unknown>;
  const uniq = (arr: unknown): string[] => {
    if (!Array.isArray(arr)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const v of arr) {
      if (typeof v !== "string") continue;
      const k = normalizeMentionKey(v);
      if (k && !seen.has(k)) {
        seen.add(k);
        out.push(k);
      }
    }
    return out;
  };
  const order: Record<string, string[]> = {};
  if (obj.order && typeof obj.order === "object") {
    for (const [sec, list] of Object.entries(obj.order as Record<string, unknown>)) {
      const sk = normalizeMentionKey(sec);
      const cleaned = uniq(list);
      if (sk && cleaned.length) order[sk] = cleaned;
    }
  }
  const icons: Record<string, CustomIconSpec> = {};
  if (obj.icons && typeof obj.icons === "object") {
    for (const [k, spec] of Object.entries(obj.icons as Record<string, unknown>)) {
      const nk = normalizeMentionKey(k);
      if (!nk || !spec || typeof spec !== "object") continue;
      const sp = spec as Record<string, unknown>;
      if (sp.kind === "preset" && typeof sp.id === "string" && PRESET_BY_ID.has(sp.id)) {
        const color = typeof sp.color === "string" && /^#[0-9a-f]{3,8}$/i.test(sp.color.trim()) ? sp.color.trim() : undefined;
        icons[nk] = color ? { kind: "preset", id: sp.id, color } : { kind: "preset", id: sp.id };
      } else if (sp.kind === "emoji" && typeof sp.value === "string" && sp.value.trim()) {
        icons[nk] = { kind: "emoji", value: Array.from(sp.value.trim()).slice(0, 4).join("") };
      } else if (sp.kind === "url" && typeof sp.value === "string") {
        const safe = sanitizeIconUrl(sp.value);
        if (safe) {
          const safeDark = typeof sp.darkValue === "string" ? sanitizeIconUrl(sp.darkValue) : null;
          const adaptive = sp.adaptive === true;
          icons[nk] = {
            kind: "url",
            value: safe,
            ...(safeDark ? { darkValue: safeDark } : {}),
            ...(adaptive ? { adaptive: true } : {}),
          };
        }
      }
    }
  }
  let iconLibrary: SavedLibraryIcon[] | undefined;
  if (Array.isArray(obj.iconLibrary)) {
    const seen = new Set<string>();
    const cleaned: SavedLibraryIcon[] = [];
    for (const rawItem of obj.iconLibrary) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const item = rawItem as Record<string, unknown>;
      const safeUrl = typeof item.url === "string" ? sanitizeIconUrl(item.url) : null;
      if (!safeUrl || seen.has(safeUrl)) continue;
      seen.add(safeUrl);
      const name = typeof item.name === "string" && item.name.trim() ? item.name.trim().slice(0, 60) : "Icon";
      const safeDark = typeof item.darkUrl === "string" ? sanitizeIconUrl(item.darkUrl) : null;
      cleaned.push({
        name,
        url: safeUrl,
        ...(safeDark ? { darkUrl: safeDark } : {}),
        ...(item.adaptive === true ? { adaptive: true } : {}),
      });
      if (cleaned.length >= 60) break;
    }
    if (cleaned.length) iconLibrary = cleaned;
  }
  const hiddenSections = uniq(obj.hiddenSections);
  return {
    pinned: uniq(obj.pinned),
    order,
    icons,
    hidden: uniq(obj.hidden),
    ...(hiddenSections.length ? { hiddenSections } : {}),
    ...(iconLibrary ? { iconLibrary } : {}),
  };
}

export function addLibraryIcon(state: MentionState, entry: SavedLibraryIcon): MentionState {
  const safeUrl = sanitizeIconUrl(entry.url);
  if (!safeUrl) return state;
  const existing = state.iconLibrary ?? [];
  const safeDark = entry.darkUrl ? sanitizeIconUrl(entry.darkUrl) : null;
  const next: SavedLibraryIcon = {
    name: entry.name.trim().slice(0, 60) || "Icon",
    url: safeUrl,
    ...(safeDark ? { darkUrl: safeDark } : {}),
    ...(entry.adaptive ? { adaptive: true } : {}),
  };
  const idx = existing.findIndex((x) => x.url === safeUrl);
  const updated =
    idx >= 0
      ? existing.map((item, i) => (i === idx ? next : item))
      : [next, ...existing].slice(0, 60);
  return {
    ...state,
    iconLibrary: updated,
  };
}

export function removeLibraryIcon(state: MentionState, url: string): MentionState {
  const existing = state.iconLibrary ?? [];
  const next = existing.filter((x) => x.url !== url);
  if (next.length === existing.length) return state;
  if (!next.length) {
    const { iconLibrary: _drop, ...rest } = state;
    return rest;
  }
  return { ...state, iconLibrary: next };
}

export function togglePin(state: MentionState, key: string): MentionState {
  const nk = normalizeMentionKey(key);
  if (!nk) return state;
  const has = state.pinned.includes(nk);
  return {
    ...state,
    pinned: has ? state.pinned.filter((x) => x !== nk) : [...state.pinned, nk],
  };
}

export function toggleHidden(state: MentionState, key: string): MentionState {
  const nk = normalizeMentionKey(key);
  if (!nk) return state;
  const has = state.hidden.includes(nk);
  return {
    ...state,
    hidden: has ? state.hidden.filter((x) => x !== nk) : [...state.hidden, nk],
  };
}

export function toggleHiddenSection(state: MentionState, sectionKey: string): MentionState {
  const sk = normalizeMentionKey(sectionKey);
  if (!sk) return state;
  const prev = state.hiddenSections ?? [];
  const has = prev.includes(sk);
  const next = has ? prev.filter((x) => x !== sk) : [...prev, sk];
  if (!next.length) {
    const { hiddenSections: _drop, ...rest } = state;
    return rest;
  }
  return {
    ...state,
    hiddenSections: next,
  };
}

export function setCustomIcon(state: MentionState, key: string, spec: CustomIconSpec | null): MentionState {
  const nk = normalizeMentionKey(key);
  if (!nk) return state;
  const nextIcons = { ...state.icons };
  if (!spec) delete nextIcons[nk];
  else nextIcons[nk] = spec;
  return { ...state, icons: nextIcons };
}

/**
 * Reorder `key` within `sectionKey` relative to the currently visible ordered keys.
 * If `key` is pinned, also updates its relative order inside `state.pinned` when moving among pinned items.
 */
export function moveItemInSection(
  state: MentionState,
  sectionKey: string,
  visibleKeys: readonly string[],
  key: string,
  targetIndex: number,
): MentionState {
  const sk = normalizeMentionKey(sectionKey) || "default";
  const nk = normalizeMentionKey(key);
  const vis = visibleKeys.map(normalizeMentionKey).filter(Boolean);
  const from = vis.indexOf(nk);
  if (from < 0) return state;
  const to = Math.max(0, Math.min(vis.length - 1, targetIndex));
  if (from === to) return state;

  const reordered = [...vis];
  const [moved] = reordered.splice(from, 1);
  reordered.splice(to, 0, moved);

  // Merge with any previously known keys in this section that might be filtered out right now.
  const prev = state.order[sk] ?? [];
  const visSet = new Set(reordered);
  const merged = [...reordered, ...prev.filter((k) => !visSet.has(k))];

  // Keep pinned order aligned if both moved item and its new neighbors are pinned.
  let nextPinned = state.pinned;
  if (state.pinned.includes(nk)) {
    const pinnedInVis = reordered.filter((k) => state.pinned.includes(k));
    const pinnedInVisSet = new Set(pinnedInVis);
    let idx = 0;
    nextPinned = state.pinned.map((k) => (pinnedInVisSet.has(k) ? pinnedInVis[idx++] : k));
  }

  return {
    ...state,
    pinned: nextPinned,
    order: { ...state.order, [sk]: merged },
  };
}

export interface SortableMentionItem<T = unknown> {
  key: string;
  label: string;
  fixedFooter?: boolean;
  ref: T;
}

/**
 * Sort items within a section:
 * 1) Pinned items first (ordered by `state.pinned`, falling back to custom section order)
 * 2) Unpinned normal items (ordered by `state.order[sectionKey]`, preserving native order for new items)
 * 3) Fixed footer items ("View all connectors", etc.) always last
 */
export function sortSectionItems<T>(
  items: readonly SortableMentionItem<T>[],
  state: MentionState,
  sectionKey: string,
): SortableMentionItem<T>[] {
  const sk = normalizeMentionKey(sectionKey) || "default";
  const pinRank = new Map(state.pinned.map((k, i) => [k, i]));
  const customRank = new Map((state.order[sk] ?? []).map((k, i) => [k, i]));

  const normal: { item: SortableMentionItem<T>; orig: number }[] = [];
  const pinned: { item: SortableMentionItem<T>; orig: number }[] = [];
  const footers: SortableMentionItem<T>[] = [];

  items.forEach((item, orig) => {
    if (item.fixedFooter || isFixedFooterLabel(item.label)) {
      footers.push(item);
    } else if (pinRank.has(item.key)) {
      pinned.push({ item, orig });
    } else {
      normal.push({ item, orig });
    }
  });

  pinned.sort((a, b) => {
    const pa = pinRank.get(a.item.key) ?? Number.MAX_SAFE_INTEGER;
    const pb = pinRank.get(b.item.key) ?? Number.MAX_SAFE_INTEGER;
    return pa !== pb ? pa - pb : a.orig - b.orig;
  });

  normal.sort((a, b) => {
    const ca = customRank.get(a.item.key);
    const cb = customRank.get(b.item.key);
    if (ca !== undefined && cb !== undefined) return ca - cb;
    if (ca !== undefined) return -1;
    if (cb !== undefined) return 1;
    return a.orig - b.orig;
  });

  return [...pinned.map((x) => x.item), ...normal.map((x) => x.item), ...footers];
}

export type ResolvedAutoIcon =
  | { kind: "preset"; preset: IconPreset; color: string }
  | { kind: "monogram"; text: string; color: string };

const AUTO_RULES: readonly { re: RegExp; presetId: string; color: string }[] = [
  { re: /(?:devtools?|debug|inspect|wrench|chrome[- ]?dev)/i, presetId: "wrench", color: "#fbbf24" },
  { re: /(?:codex|\bcode\b|github|gitlab|vscode|cursor|\bide\b|\brepo\b)/i, presetId: "code", color: "#60a5fa" },
  { re: /(?:macbook|\bmac\b|\brdc\b|\brdp\b|desktop|remote|\bpc\b|\bssh\b|\bvm\b)/i, presetId: "laptop", color: "#2dd4bf" },
  { re: /\b(?:terminal|shell|bash|zsh|cli|iterm)\b/i, presetId: "terminal", color: "#34d399" },
  { re: /\b(?:tabbit|helium|browser|chrome|firefox|safari|arc|web|tab)\b/i, presetId: "globe", color: "#38bdf8" },
  { re: /\b(?:sql|postgres|mysql|sqlite|mongo|redis|db|database|supabase)\b/i, presetId: "database", color: "#22d3ee" },
  { re: /\b(?:file|fs|filesystem|drive|dropbox|folder)\b/i, presetId: "folder", color: "#60a5fa" },
  { re: /\b(?:doc|docs|note|notes|notion|obsidian|wiki|book)\b/i, presetId: "book", color: "#94a3b8" },
  { re: /\b(?:cloud|aws|gcp|azure|vercel|cloudflare)\b/i, presetId: "cloud", color: "#38bdf8" },
  { re: /\b(?:agent|bot|ai|llm|assistant)\b/i, presetId: "bot", color: "#818cf8" },
  { re: /\b(?:mcp|server|connector|bridge|plugin|api)\b/i, presetId: "plug", color: "#a78bfa" },
];

function hashColor(label: string): string {
  let h = 2166136261;
  for (let i = 0; i < label.length; i++) {
    h ^= label.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ICON_COLORS[Math.abs(h) % ICON_COLORS.length];
}

function monogramOf(label: string): string {
  const words = label
    .trim()
    .split(/[\s\-_/]+/)
    .filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return Array.from(words[0]).slice(0, 2).join("").toUpperCase();
  return `${Array.from(words[0])[0] ?? ""}${Array.from(words[1])[0] ?? ""}`.toUpperCase();
}

/** Pick a deterministic, crisp auto-icon for a connector that has no native icon. */
export function resolveAutoIcon(label: string): ResolvedAutoIcon {
  const clean = label.trim();
  for (const rule of AUTO_RULES) {
    if (rule.re.test(clean)) {
      const preset = PRESET_BY_ID.get(rule.presetId);
      if (preset) return { kind: "preset", preset, color: rule.color };
    }
  }
  return { kind: "monogram", text: monogramOf(clean), color: hashColor(clean.toLowerCase()) };
}
