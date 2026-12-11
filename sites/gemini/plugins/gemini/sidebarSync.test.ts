import { describe, expect, test } from "bun:test";
import {
  extractConversationIdFromHref,
  reconcileCachedConversations,
  type SidebarConversationSnapshot,
} from "./sidebarSync";

interface MockEntry {
  key: string;
  title: string;
}

describe("sidebarSync", () => {
  test("extractConversationIdFromHref handles /app, /u/1/app, /gem, and query strings", () => {
    expect(extractConversationIdFromHref("https://gemini.google.com/app/abcdef123456?hl=zh-CN")).toBe("abcdef123456");
    expect(extractConversationIdFromHref("/u/1/gem/my-gem/12345678abcd")).toBe("12345678abcd");
    expect(extractConversationIdFromHref("/app")).toBeNull();
  });

  test("updates renamed titles and prunes deleted chats when full sidebar fits below threshold", () => {
    const entries: MockEntry[] = [
      { key: "aaaaaaaa", title: "Void++" },
      { key: "bbbbbbbb", title: "GG++项目进展评估" },
      { key: "home", title: "New chat" },
      { key: "cccccccc", title: "Gemini Windows版Computer U..." },
      { key: "dddddddd", title: "网页内容视觉解析" },
    ];
    const snapshot: SidebarConversationSnapshot = {
      hasSidenav: true,
      rowCount: 3,
      byId: new Map([
        ["aaaaaaaa", "Void++"],
        ["bbbbbbbb", "GG++"],
        ["eeeeeeee", "Cursor 工作区权限授权"],
      ]),
    };
    const seen = new Set<string>();
    const res = reconcileCachedConversations(entries, {
      getId: (e) => (e.key === "home" ? null : e.key),
      snapshot,
      seenIds: seen,
      currentConversationId: "aaaaaaaa",
    });

    expect(res.changed).toBe(true);
    expect(res.items).toEqual([
      { key: "aaaaaaaa", title: "Void++" },
      { key: "bbbbbbbb", title: "GG++" },
      { key: "home", title: "New chat" },
    ]);
  });

  test("does not falsely prune older chats when sidebar is paginated (>= threshold), unless previously seen", () => {
    const byId = new Map<string, string>();
    for (let i = 0; i < 25; i++) {
      byId.set(`aaaa000${i.toString(16).padStart(2, "0")}`, `Chat ${i}`);
    }
    const entries: MockEntry[] = [
      { key: "older9999", title: "Older Paginated Chat" },
      { key: "deleted88", title: "Just Deleted Chat" },
    ];
    const seen = new Set<string>(["deleted88"]);
    const res = reconcileCachedConversations(entries, {
      getId: (e) => e.key,
      snapshot: { hasSidenav: true, rowCount: 25, byId },
      seenIds: seen,
      currentConversationId: null,
    });

    expect(res.changed).toBe(true);
    expect(res.items).toEqual([{ key: "older9999", title: "Older Paginated Chat" }]);
  });

  test("does not prune anything when sidenav is not mounted", () => {
    const entries: MockEntry[] = [{ key: "bbbbbbbb", title: "GG++" }];
    const res = reconcileCachedConversations(entries, {
      getId: (e) => e.key,
      snapshot: { hasSidenav: false, rowCount: 0, byId: new Map() },
      seenIds: new Set(["bbbbbbbb"]),
    });
    expect(res.changed).toBe(false);
    expect(res.items).toEqual(entries);
  });
});
