export type SidebarFoldKey = "agent" | "dailyBrief" | "library" | "images" | "scheduled" | "customize";

export interface SidebarItemProbe {
  testId?: string | null;
  href?: string | null;
  icon?: string | null;
  label?: string | null;
}

export interface IslandMoreButtonProbe {
  testId?: string | null;
  ariaHasPopup?: string | null;
  ariaLabel?: string | null;
  icon?: string | null;
  text?: string | null;
}

export interface IslandSectionToggleProbe {
  testId?: string | null;
  ariaExpanded?: string | null;
  ariaLabel?: string | null;
  icon?: string | null;
  text?: string | null;
  hasArrowIcon?: boolean;
}

function norm(s: string | null | undefined): string {
  return String(s ?? "").replace(/\s+/g, " ").trim();
}

export function normalizeSidebarPath(href: string | null | undefined): string {
  const raw = norm(href);
  if (!raw) return "";
  try {
    const u = new URL(raw, "https://gemini.google.com/");
    return u.pathname.replace(/^\/u\/\d+(?=\/|$)/, "").replace(/\/+$/, "").toLowerCase();
  } catch {
    return raw.replace(/^\/u\/\d+(?=\/|$)/, "").replace(/[?#].*$/, "").replace(/\/+$/, "").toLowerCase();
  }
}

const ISLAND_OVERFLOW_PATHS = new Set([
  "/videos",
  "/labs",
  "/gems",
  "/mystuff",
  "/agent",
  "/daily-brief",
  "/library",
  "/images",
  "/scheduled",
  "/customize",
]);

export function isIslandOverflowPath(href: string | null | undefined): boolean {
  const path = normalizeSidebarPath(href);
  return !!path && ISLAND_OVERFLOW_PATHS.has(path);
}

/**
 * Identify whether a top-level Gemini sidebar item (`<gem-nav-list-item>` or Island `<a>`)
 * is one of the foldable shortcuts (Agent, Daily brief, Library, Images, Scheduled, Customize).
 */
export function classifySidebarNavItem(probe: SidebarItemProbe): SidebarFoldKey | null {
  const testId = norm(probe.testId).toLowerCase();
  if (
    testId === "conversation" ||
    testId === "new-chat-button" ||
    testId === "overflow-side-nav-entry-button" ||
    testId === "new-notebook-button"
  ) {
    return null;
  }

  const path = normalizeSidebarPath(probe.href);
  const icon = norm(probe.icon).toLowerCase();
  const label = norm(probe.label).toLowerCase();

  if (
    testId.includes("agent") ||
    /(?:^|\/)agent$/.test(path) ||
    icon === "spark_outline" ||
    /^(?:agent|智能体|智能體)(?:\s+(?:new|全新|新))?$/.test(label)
  ) {
    return "agent";
  }

  if (
    testId.includes("daily-brief") ||
    testId.includes("daily_brief") ||
    testId.includes("dailybrief") ||
    /(?:^|\/)(?:daily-brief|daily_brief|brief)$/.test(path) ||
    /^(?:event_available|calendar_today|today|calendar_check|fact_check)$/.test(icon) ||
    /^(?:daily brief|每日简报|每日簡報|每日摘要)$/.test(label)
  ) {
    return "dailyBrief";
  }

  if (
    testId.includes("library") ||
    /(?:^|\/)library$/.test(path) ||
    icon === "features" ||
    icon === "collections_bookmark" ||
    icon === "video_library" ||
    /^(?:library|库|媒體庫|媒体库)$/.test(label)
  ) {
    return "library";
  }

  if (
    testId.includes("image") ||
    /(?:^|\/)(?:images|mystuff\/images)$/.test(path) ||
    /^(?:image|imagesmode|photo_library|gallery_thumbnail|add_photo_alternate)$/.test(icon) ||
    /^(?:images|图片|圖片)$/.test(label)
  ) {
    return "images";
  }

  if (
    testId.includes("scheduled") ||
    /(?:^|\/)scheduled$/.test(path) ||
    /^(?:schedule|event_repeat|alarm)$/.test(icon) ||
    /^(?:scheduled|已安排|已排定|排程)$/.test(label)
  ) {
    return "scheduled";
  }

  if (
    testId.includes("customize") ||
    /(?:^|\/)customize$/.test(path) ||
    /^(?:settings_alt|tune)$/.test(icon) ||
    /^(?:customize|自定义|自訂)$/.test(label)
  ) {
    return "customize";
  }

  return null;
}

export function isNewChatSidebarItem(probe: SidebarItemProbe): boolean {
  const testId = norm(probe.testId).toLowerCase();
  if (
    testId === "conversation" ||
    testId === "overflow-side-nav-entry-button" ||
    testId === "new-notebook-button"
  ) {
    return false;
  }
  if (testId === "new-chat-button" || testId.includes("new-chat") || testId.includes("new_chat")) {
    return true;
  }
  const icon = norm(probe.icon).toLowerCase();
  if (/^(?:gemini_chat|edit_square|chat_add_on|add_comment|square_pen)$/.test(icon)) {
    return true;
  }
  const label = norm(probe.label).toLowerCase();
  if (/^(?:new chat|新对话|新建对话|发起新对话|新對話|新建對話|發起新對話)$/.test(label)) {
    return true;
  }
  return false;
}

export function isIslandMoreButtonProbe(probe: IslandMoreButtonProbe): boolean {
  const testId = norm(probe.testId).toLowerCase();
  if (testId === "actions-menu-button" || testId === "conversation") return false;
  if (norm(probe.ariaHasPopup).toLowerCase() !== "menu") return false;
  const icon = norm(probe.icon).toLowerCase();
  if (icon === "more_horiz" || icon === "more_vert") return true;
  const ariaLabel = norm(probe.ariaLabel).toLowerCase();
  if (/(?:more\s+navigation|更多導覽|更多导航|more\s+options|更多選項|更多选项|^more$|顯示更多|显示更多)/.test(ariaLabel)) {
    return true;
  }
  const text = norm(probe.text).toLowerCase();
  if (/(?:more_horiz|\bmore\b|顯示更多|显示更多)/.test(text)) {
    return true;
  }
  return false;
}

const NOTEBOOKS_LABEL_RE = /\bnotebooks?\b|筆記本|笔记本/i;
const NEW_NOTEBOOK_LABEL_RE = /new\s+notebook|新建笔记|新增筆記/i;
const CHATS_LABEL_RE = /\b(?:recent\s+)?chats?\b|\ball\b|最近对话|最近對話|近期对话|近期對話|对话|對話|全部/i;
const EXPAND_ARROW_RE = /(?:keyboard_arrow_down|keyboard_arrow_right|chevron_right|expand_more|expand_less)/i;

export function isIslandSectionToggleProbe(key: string, probe: IslandSectionToggleProbe): boolean {
  const expanded = norm(probe.ariaExpanded).toLowerCase();
  if (expanded !== "true" && expanded !== "false") return false;
  const testId = norm(probe.testId).toLowerCase();
  if (testId === "new-notebook-button" || testId === "conversation" || testId === "actions-menu-button") {
    return false;
  }
  const ariaLabel = norm(probe.ariaLabel);
  const text = norm(probe.text);
  const icon = norm(probe.icon);
  const hasArrow = !!probe.hasArrowIcon || EXPAND_ARROW_RE.test(icon) || EXPAND_ARROW_RE.test(text);

  if (key === "notebooks") {
    if (NEW_NOTEBOOK_LABEL_RE.test(ariaLabel) || NEW_NOTEBOOK_LABEL_RE.test(text)) return false;
    if (NOTEBOOKS_LABEL_RE.test(ariaLabel)) return true;
    return NOTEBOOKS_LABEL_RE.test(text) && hasArrow;
  }

  if (key === "chats") {
    if (CHATS_LABEL_RE.test(ariaLabel)) return true;
    return CHATS_LABEL_RE.test(text) && hasArrow;
  }

  return false;
}

export function isOverflowMoreMenu(opts: {
  hasOverflowMenuItem: boolean;
  moreButtonExpanded: boolean;
  hasOverflowNavLink?: boolean;
}): boolean {
  return opts.hasOverflowMenuItem || opts.moreButtonExpanded || !!opts.hasOverflowNavLink;
}
