export type SidebarFoldKey = "dailyBrief" | "library" | "images" | "scheduled" | "customize";

export const SIDEBAR_FOLD_KEYS: readonly SidebarFoldKey[] = [
  "dailyBrief",
  "library",
  "images",
  "scheduled",
  "customize",
] as const;

export interface SidebarItemProbe {
  testId?: string | null;
  href?: string | null;
  icon?: string | null;
  label?: string | null;
}

function norm(s: string | null | undefined): string {
  return String(s ?? "").replace(/\s+/g, " ").trim();
}

function normPath(href: string | null | undefined): string {
  const raw = norm(href);
  if (!raw) return "";
  try {
    const u = new URL(raw, "https://gemini.google.com/");
    return u.pathname.replace(/^\/u\/\d+(?=\/|$)/, "").replace(/\/+$/, "").toLowerCase();
  } catch {
    return raw.replace(/^\/u\/\d+(?=\/|$)/, "").replace(/[?#].*$/, "").replace(/\/+$/, "").toLowerCase();
  }
}

/**
 * Identify whether a top-level Gemini sidebar `<gem-nav-list-item>` is one of the
 * foldable shortcuts (Library, Images, Scheduled, Customize).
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

  const path = normPath(probe.href);
  const icon = norm(probe.icon).toLowerCase();
  const label = norm(probe.label).toLowerCase();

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
    /^(?:scheduled|已安排|排程)$/.test(label)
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

export function isOverflowMoreMenu(opts: {
  hasOverflowMenuItem: boolean;
  moreButtonExpanded: boolean;
}): boolean {
  return opts.hasOverflowMenuItem || opts.moreButtonExpanded;
}
