import { describe, expect, test } from "bun:test";
import { buildAccountLinkSelector, extractAccountFromLink, parseAccountLabel } from "./index";

describe("accountSwitcher Island UI & i18n support", () => {
  test("buildAccountLinkSelector covers EN, zh-CN, zh-TW, gem-open-account-menu, and Island SignOutOptions", () => {
    const sel = buildAccountLinkSelector("sidenav-mavatar-footer");
    expect(sel).toContain("a[aria-label^='Google Account']");
    expect(sel).toContain("a[aria-label^='Google 账号']");
    expect(sel).toContain("a[aria-label^='Google 帳戶']");
    expect(sel).toContain("a[gem-open-account-menu]");
    expect(sel).toContain("[data-sidenav-island-root] a[href*='SignOutOptions']");
  });

  test("parseAccountLabel parses English, zh-CN, and zh-TW labels with ASCII or full-width colons", () => {
    expect(parseAccountLabel("Google Account: Jane Doe (jane@gmail.com)")).toEqual({
      name: "Jane Doe",
      email: "jane@gmail.com",
    });
    expect(parseAccountLabel("Google 帳戶：p nnp (nnpp46336@gmail.com)")).toEqual({
      name: "p nnp",
      email: "nnpp46336@gmail.com",
    });
    expect(parseAccountLabel("Google 账号：张三 (zhangsan@gmail.com)")).toEqual({
      name: "张三",
      email: "zhangsan@gmail.com",
    });
    expect(parseAccountLabel("Google 帳戶：王小明 （ming@example.com）")).toEqual({
      name: "王小明",
      email: "ming@example.com",
    });
    expect(parseAccountLabel("Google 帳戶： (onlyemail@gmail.com)")).toEqual({
      name: "onlyemail@gmail.com",
      email: "onlyemail@gmail.com",
    });
    expect(parseAccountLabel("Not an account label")).toBeNull();
  });

  test("extractAccountFromLink reads name, email, and avatar (preferring dataset.ggppLabel when scrubbed)", () => {
    const makeLink = (ariaLabel: string, avatarSrc: string, ggppLabel?: string) =>
      ({
        dataset: ggppLabel ? { ggppLabel } : {},
        getAttribute: (k: string) => (k === "aria-label" ? ariaLabel : null),
        querySelector: (sel: string) =>
          sel === "img" && avatarSrc
            ? { src: avatarSrc, getAttribute: (k: string) => (k === "src" ? avatarSrc : null) }
            : null,
      }) as unknown as HTMLAnchorElement;

    const islandLink = makeLink(
      "Google 帳戶：p nnp (nnpp46336@gmail.com)",
      "https://lh3.googleusercontent.com/avatar.png",
    );
    expect(extractAccountFromLink(islandLink)).toEqual({
      name: "p nnp",
      email: "nnpp46336@gmail.com",
      avatar: "https://lh3.googleusercontent.com/avatar.png",
    });

    const scrubbedLink = makeLink(
      "Google 帳戶：p nnp",
      "https://lh3.googleusercontent.com/avatar2.png",
      "Google 帳戶：p nnp (nnpp46336@gmail.com)",
    );
    expect(extractAccountFromLink(scrubbedLink)).toEqual({
      name: "p nnp",
      email: "nnpp46336@gmail.com",
      avatar: "https://lh3.googleusercontent.com/avatar2.png",
    });

    expect(extractAccountFromLink(null)).toBeNull();
  });
});
