import { describe, expect, test } from "bun:test";
import { ACCOUNT, ACCOUNT_EMAIL_LINK_SEL, scrubAccountLinkLabel } from "./index";

describe("noSidebarIdentity Neon Island & i18n email scrubbing", () => {
  test("ACCOUNT and ACCOUNT_EMAIL_LINK_SEL cover side-nav footer, gem-open-account-menu, and SignOutOptions links", () => {
    expect(ACCOUNT).toContain("[data-test-id='side-nav']");
    expect(ACCOUNT).toContain("a[gem-open-account-menu]");
    expect(ACCOUNT_EMAIL_LINK_SEL).toContain("a[aria-label^='Google 帳戶']");
    expect(ACCOUNT_EMAIL_LINK_SEL).toContain("a[aria-label^='Google 账号']");
    expect(ACCOUNT_EMAIL_LINK_SEL).toContain("a[href*='SignOutOptions'][aria-label]");
  });

  test("scrubAccountLinkLabel removes ASCII and full-width parenthesized email suffixes across locales", () => {
    expect(scrubAccountLinkLabel("Google 帳戶：p nnp (nnpp46336@gmail.com)")).toBe("Google 帳戶：p nnp");
    expect(scrubAccountLinkLabel("Google 帳戶： p nnp  \n(nnpp46336@gmail.com)")).toBe("Google 帳戶： p nnp");
    expect(scrubAccountLinkLabel("Google 账号：王小明（ming@example.com）")).toBe("Google 账号：王小明");
    expect(scrubAccountLinkLabel("Google Account: Jane Doe")).toBeNull();
  });
});
