import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";

/** Account block at the bottom of Gemini's side navigation (avatar, name, plan). */
export const ACCOUNT = ":is(sidenav-mavatar-footer, [data-test-id='side-nav'] div:has(> [data-test-id='settings-and-help-button']))";

export default definePlugin({
  id: "noSidebarIdentity",
  name: "NoSidebarIdentity",
  description: "Hide your name, email and plan in the side panel; the avatar stays clickable.",
  tags: ["Privacy"],
  icon: I.userX,
  enabledByDefault: false,
  updated: "2026-10-14",
  settings: {
    hideName: { type: "boolean", label: "Name", description: "Your name next to the side-panel avatar.", default: true },
    hideEmail: { type: "boolean", label: "Email", description: "Your email in the account link's tooltip and label.", default: true },
    hidePlan: { type: "boolean", label: "Plan label", description: "The plan label (Pro, Ultra…) under your name.", default: false },
  },
  start(ctx) {
    const r: string[] = [];
    const { hideName, hidePlan } = ctx.settings;
    const ISLAND_TEXT = `${ACCOUNT} a[gem-open-account-menu] > div:nth-child(2)`;
    if (hideName) {
      r.push(
        `${ACCOUNT} .mavatar-user-name`,
        `${ACCOUNT} .mavatar-user-info:has(> .mavatar-user-name:only-child)`,
        `${ISLAND_TEXT} > span:first-child`,
        `${ISLAND_TEXT}:has(> span:only-child)`,
        ".ggpp-custom-name",
      );
    }
    if (hidePlan) r.push(`${ACCOUNT} .mavatar-tier-enterprise-labels`, `${ISLAND_TEXT} > div`);
    if (hideName && hidePlan) r.push(`${ACCOUNT} .mavatar-user-info`, ISLAND_TEXT);
    if (ctx.settings.hideEmail) {
      // The email only lives in the avatar link's label (read by tooltips and screen readers).
      const link = () =>
        document.querySelector<HTMLAnchorElement>(`${ACCOUNT} :is(a[aria-label^='Google Account'], a[gem-open-account-menu][aria-label])`);
      const scrub = () => {
        const a = link();
        const label = a?.getAttribute("aria-label");
        if (a && label && /\(.+@.+\)/.test(label)) {
          a.dataset.ggppLabel = label;
          a.setAttribute("aria-label", label.replace(/\s*\(.+@.+\)/, ""));
        }
      };
      scrub();
      ctx.setInterval(scrub, 2000);
      ctx.cleanup(() => {
        const a = link();
        if (a?.dataset.ggppLabel) {
          a.setAttribute("aria-label", a.dataset.ggppLabel);
          delete a.dataset.ggppLabel;
        }
      });
    }
    if (r.length) ctx.css(`${r.join(",\n")} { display: none !important; }`);
  },
});
