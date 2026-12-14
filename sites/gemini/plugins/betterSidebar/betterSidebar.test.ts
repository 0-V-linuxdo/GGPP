import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classifySidebarNavItem, isNewChatSidebarItem, isOverflowMoreMenu } from "./classifySidebarItem";
import betterSidebarPlugin, { isSidebarContentReady } from "./index";

describe("classifySidebarNavItem", () => {
  test("classifies Library, Images, Scheduled, and Customize across locales", () => {
    expect(classifySidebarNavItem({ testId: "library-side-nav-entry-button", href: "library", icon: "features", label: "库" })).toBe("library");
    expect(classifySidebarNavItem({ href: "/u/1/library", label: "Library" })).toBe("library");

    expect(classifySidebarNavItem({ href: "/u/1/images", icon: "imagesmode", label: "Images" })).toBe("images");
    expect(classifySidebarNavItem({ icon: "photo_library", label: "图片" })).toBe("images");

    expect(classifySidebarNavItem({ href: "/scheduled", icon: "schedule", label: "已安排" })).toBe("scheduled");
    expect(classifySidebarNavItem({ href: "/u/1/scheduled", label: "Scheduled" })).toBe("scheduled");

    expect(classifySidebarNavItem({ href: "/customize", icon: "settings_alt", label: "自定义" })).toBe("customize");
    expect(classifySidebarNavItem({ label: "Customize" })).toBe("customize");
  });

  test("ignores New chat, More, Notebooks, and conversation rows", () => {
    expect(classifySidebarNavItem({ testId: "new-chat-button", href: "/app", icon: "gemini_chat", label: "New chat" })).toBeNull();
    expect(classifySidebarNavItem({ testId: "overflow-side-nav-entry-button", icon: "more_horiz", label: "More" })).toBeNull();
    expect(classifySidebarNavItem({ testId: "new-notebook-button", href: "/notebooks/create", icon: "add_2", label: "New notebook" })).toBeNull();
    expect(classifySidebarNavItem({ testId: "conversation", href: "/u/1/app/37bde2ba5e2d90a0", label: "Library notes" })).toBeNull();
  });
});

describe("isOverflowMoreMenu", () => {
  test("matches when overflow-menu-item is present or More button is expanded", () => {
    expect(isOverflowMoreMenu({ hasOverflowMenuItem: true, moreButtonExpanded: false })).toBe(true);
    expect(isOverflowMoreMenu({ hasOverflowMenuItem: false, moreButtonExpanded: true })).toBe(true);
    expect(isOverflowMoreMenu({ hasOverflowMenuItem: false, moreButtonExpanded: false })).toBe(false);
  });
});

describe("betterSidebar merged shortcut folding", () => {
  test("strips HIDE_MORE_ATTR on cloned More items and prefers visible native templates", () => {
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "index.ts"), "utf8");
    expect(src).toContain("clone.removeAttribute(HIDE_MORE_ATTR);");
    expect(src).toContain("!el.hasAttribute(HIDE_MORE_ATTR)");
  });

  test("exposes sidebarMore settings under betterSidebar with opt-in foldShortcuts default", () => {
    const def = (betterSidebarPlugin as any)({
      definePlugin: (d: any) => d,
      definePluginSettings: (d: any) => ({ def: d, store: {} }),
      OptionType: { BOOLEAN: 0, STRING: 1, NUMBER: 2, SELECT: 3, SLIDER: 4 },
      StartAt: { Init: 0, SiteReady: 1 },
    });
    expect(def.name).toBe("betterSidebar");
    expect(def.settings.def.hideNewChat.default).toBe(false);
    expect(def.settings.def.foldShortcuts.default).toBe(false);
    expect(def.settings.def.dailyBrief.default).toBe(true);
    expect(def.settings.def.library.default).toBe(true);
    expect(def.settings.def.images.default).toBe(true);
    expect(def.settings.def.scheduled.default).toBe(true);
    expect(def.settings.def.customize.default).toBe(false);
  });
});

describe("isNewChatSidebarItem", () => {
  test("matches New chat across testId, icon, and locales without matching conversations", () => {
    expect(isNewChatSidebarItem({ testId: "new-chat-button" })).toBe(true);
    expect(isNewChatSidebarItem({ icon: "edit_square", label: "New chat" })).toBe(true);
    expect(isNewChatSidebarItem({ icon: "gemini_chat", label: "发起新对话" })).toBe(true);
    expect(isNewChatSidebarItem({ label: "新对话" })).toBe(true);
    expect(isNewChatSidebarItem({ testId: "conversation", label: "New chat" })).toBe(false);
    expect(isNewChatSidebarItem({ testId: "new-notebook-button", label: "New notebook" })).toBe(false);
  });
});

describe("isSidebarContentReady", () => {
  const fakeRoot = (opts: { loading?: boolean; containerLoaded?: boolean; hasContent?: boolean; hasContainer?: boolean }): ParentNode =>
    ({
      querySelector(sel: string) {
        if (sel.includes("loading-content-spinner-container.is-loading")) return opts.loading ? {} : null;
        if (sel.includes("sidenav-with-history-container")) {
          if (opts.hasContainer === false) return null;
          return {
            classList: { contains: (c: string) => c === "content-loaded" && !!opts.containerLoaded },
            querySelector: () => (opts.hasContent ? {} : null),
          };
        }
        return null;
      },
    }) as unknown as ParentNode;

  test("defers DOM injection while sidebar spinner is loading or container lacks content-loaded", () => {
    expect(isSidebarContentReady(fakeRoot({ loading: true, containerLoaded: false }))).toBe(false);
    expect(isSidebarContentReady(fakeRoot({ loading: false, containerLoaded: false, hasContent: false }))).toBe(false);
    expect(isSidebarContentReady(fakeRoot({ loading: true, containerLoaded: true }))).toBe(false);
  });

  test("allows DOM injection once content-loaded or sidebar sections/conversations are rendered", () => {
    expect(isSidebarContentReady(fakeRoot({ loading: false, containerLoaded: true }))).toBe(true);
    expect(isSidebarContentReady(fakeRoot({ loading: false, containerLoaded: false, hasContent: true }))).toBe(true);
    expect(isSidebarContentReady(fakeRoot({ hasContainer: false }))).toBe(true);
  });
});
