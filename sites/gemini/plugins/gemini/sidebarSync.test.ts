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
  test("extractConversationIdFromHref handles /app, /u/1/app, /gem, /chat, c_ prefixes, and query strings", () => {
    expect(extractConversationIdFromHref("https://gemini.google.com/app/abcdef123456?hl=zh-CN")).toBe("abcdef123456");
    expect(extractConversationIdFromHref("https://gemini.google.com/app/c_557e078cb4736ca1")).toBe("557e078cb4736ca1");
    expect(extractConversationIdFromHref("/u/1/chat/c_abcdef1234567890")).toBe("abcdef1234567890");
    expect(extractConversationIdFromHref("/u/1/gem/my-gem/12345678abcd")).toBe("12345678abcd");
    expect(extractConversationIdFromHref("/app")).toBeNull();
    expect(extractConversationIdFromHref("/app/download?entry_point=top_bar_desktop_button")).toBeNull();
    expect(
      extractConversationIdFromHref(
        "https://accounts.google.com/SignOutOptions?hl=zh-TW&continue=https://gemini.google.com/app/557e078cb4736ca1",
      ),
    ).toBeNull();
  });

  test("reconcileCachedConversations normalizes c_<hex> vs <hex> across cached items, seenIds, and currentConversationId", () => {
    const entries: MockEntry[] = [
      { key: "c_557e078cb4736ca1", title: "Old Title" },
      { key: "c_deadbeef12345678", title: "Active Unsynced" },
    ];
    const snapshot: SidebarConversationSnapshot = {
      hasSidenav: true,
      rowCount: 2,
      byId: new Map([["557e078cb4736ca1", "Updated Neon Title"]]),
    };
    const seen = new Set<string>(["c_557e078cb4736ca1"]);
    const res = reconcileCachedConversations(entries, {
      getId: (e) => e.key,
      snapshot,
      seenIds: seen,
      currentConversationId: "deadbeef12345678",
    });
    expect(res.changed).toBe(true);
    expect(res.items).toEqual([
      { key: "c_557e078cb4736ca1", title: "Updated Neon Title" },
      { key: "c_deadbeef12345678", title: "Active Unsynced" },
    ]);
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
