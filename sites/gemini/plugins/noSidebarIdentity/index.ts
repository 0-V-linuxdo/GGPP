import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";

/** Account block at the bottom of Gemini's side navigation (avatar, name, plan). */
export const ACCOUNT =
  ":is(sidenav-mavatar-footer, [data-test-id='side-nav'] div:has(> [data-test-id='settings-and-help-button'], > [data-testid='settings-and-help-button']), [data-sidenav-island-root] div:has(> a[gem-open-account-menu]), bard-sidenav div:has(> a[gem-open-account-menu]))";

export const ACCOUNT_EMAIL_LINK_SEL = [
  `${ACCOUNT} a[aria-label^='Google Account']`,
  `${ACCOUNT} a[aria-label^='Google 账号']`,
  `${ACCOUNT} a[aria-label^='Google 帳戶']`,
  `${ACCOUNT} a[gem-open-account-menu][aria-label]`,
  `${ACCOUNT} a[href*='SignOutOptions'][aria-label]`,
  "a[gem-open-account-menu][aria-label]",
  "a[href*='SignOutOptions'][aria-label]",
].join(", ");

const EMAIL_PAREN_RE = /\s*[（(][^()（）\s]+@[^()（）\s]+[）)]/;

export function scrubAccountLinkLabel(label: string): string | null {
  if (!label || !EMAIL_PAREN_RE.test(label)) return null;
  return label.replace(EMAIL_PAREN_RE, "");
}

export default definePlugin({
  id: "noSidebarIdentity",
  name: "NoSidebarIdentity",
  description: "Hide your name, email and plan in the side panel; the avatar stays clickable.",
  tags: ["Privacy"],
  icon: I.userX,
  enabledByDefault: false,
  updated: "2026-12-21",
  settings: {
    hideName: { type: "boolean", label: "Name", description: "Your name next to the side-panel avatar.", default: true },
    hideEmail: { type: "boolean", label: "Email", description: "Your email in the account link's tooltip and label.", default: true },
    hidePlan: { type: "boolean", label: "Plan label", description: "The plan label (Pro, Ultra…) under your name.", default: false },
  },
  start(ctx) {
    const r: string[] = [];
    const { hideName, hidePlan } = ctx.settings;
    const CSS_ACCOUNT = ":is(sidenav-mavatar-footer, [data-sidenav-island-root], [data-test-id='side-nav'], [data-testid='side-nav'], bard-sidenav)";
    const ISLAND_TEXT = `${CSS_ACCOUNT} :is(a[gem-open-account-menu], a[href*='SignOutOptions']) > div:nth-child(2)`;
    if (hideName) {
      r.push(
        `${CSS_ACCOUNT} .mavatar-user-name`,
        `${CSS_ACCOUNT} .mavatar-user-info:has(> .mavatar-user-name:only-child)`,
        `${ISLAND_TEXT} > span:first-child`,
        `${ISLAND_TEXT}[data-ggpp-nsi-name-only='1']`,
        ".ggpp-custom-name",
      );
      if (!hidePlan) {
        const syncNameOnly = () => {
          for (const box of document.querySelectorAll<HTMLElement>(ISLAND_TEXT)) {
            const nameOnly = box.children.length === 1 && box.firstElementChild?.tagName === "SPAN";
            if (nameOnly) {
              if (box.getAttribute("data-ggpp-nsi-name-only") !== "1") box.setAttribute("data-ggpp-nsi-name-only", "1");
            } else if (box.hasAttribute("data-ggpp-nsi-name-only")) {
              box.removeAttribute("data-ggpp-nsi-name-only");
            }
          }
        };
        syncNameOnly();
        ctx.setInterval(syncNameOnly, 2000);
        ctx.cleanup(() => {
          for (const box of document.querySelectorAll<HTMLElement>("[data-ggpp-nsi-name-only]")) {
            box.removeAttribute("data-ggpp-nsi-name-only");
          }
        });
      }
    }
    if (hidePlan) r.push(`${CSS_ACCOUNT} .mavatar-tier-enterprise-labels`, `${ISLAND_TEXT} > div`);
    if (hideName && hidePlan) r.push(`${CSS_ACCOUNT} .mavatar-user-info`, ISLAND_TEXT);
    if (ctx.settings.hideEmail) {
      // The email lives in the avatar link's aria-label (sidebar footer and top-bar Google account menu).
      const links = () => Array.from(document.querySelectorAll<HTMLAnchorElement>(ACCOUNT_EMAIL_LINK_SEL));
      const scrub = () => {
        for (const a of links()) {
          const label = a.getAttribute("aria-label") ?? "";
          const next = scrubAccountLinkLabel(label);
          if (next !== null) {
            a.dataset.ggppLabel ??= label;
            a.setAttribute("aria-label", next);
          }
        }
      };
      scrub();
      ctx.setInterval(scrub, 2000);
      ctx.cleanup(() => {
        for (const a of document.querySelectorAll<HTMLAnchorElement>("a[data-ggpp-label]")) {
          if (a.dataset.ggppLabel) {
            a.setAttribute("aria-label", a.dataset.ggppLabel);
            delete a.dataset.ggppLabel;
          }
        }
      });
    }
    if (r.length) ctx.css(`${r.join(",\n")} { display: none !important; }`);
  },
});
