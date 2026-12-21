import { definePlugin } from "../../shims/types";
import { h } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";
import type { MenusApi } from "../menus";
import type { UiApi } from "../ui";

/**
 * Google keeps several accounts signed in at once (/u/0, /u/1, ...). This
 * remembers which account sits at each slot and switches between them.
 */

interface Account {
  slot: number;
  name: string;
  email: string;
  avatar: string;
  seen: number;
}

const slotOf = () => {
  const fromPath = location.pathname.match(/^\/u\/(\d+)/)?.[1];
  if (fromPath !== undefined) return Number(fromPath);
  const authuser = new URLSearchParams(location.search).get("authuser")?.trim() ?? "";
  return /^\d+$/.test(authuser) ? Number(authuser) : 0;
};

const ACCOUNT_LINK_VARIANTS = [
  "a[aria-label^='Google Account']",
  "a[aria-label^='Google 账号']",
  "a[aria-label^='Google 帳戶']",
  "a[gem-open-account-menu]",
];

export function buildAccountLinkSelector(accountFooter: string): string {
  return [
    ...ACCOUNT_LINK_VARIANTS.map((sel) => `${accountFooter} ${sel}`),
    ...ACCOUNT_LINK_VARIANTS.map((sel) => `[data-sidenav-island-root] ${sel}`),
    ...ACCOUNT_LINK_VARIANTS.map((sel) => `[data-test-id='side-nav'] ${sel}`),
    "[data-sidenav-island-root] a[href*='SignOutOptions']",
    "[data-test-id='side-nav'] a[href*='SignOutOptions']",
    "a[gem-open-account-menu][aria-label]",
    "a[href*='SignOutOptions'][aria-label]",
  ].join(", ");
}

export function parseAccountLabel(label: string): { name: string; email: string } | null {
  const normalized = label.replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  const m = normalized.match(/^(?:[^:：(（]*Google[^:：(（]*[:：]\s*)?(.*?)\s*[（(]([^()（）\s]+@[^()（）\s]+)[）)]/i);
  if (!m) return null;
  const email = m[2].trim();
  const name = m[1].trim() || email;
  return { name, email };
}

export function extractAccountFromLink(
  link: HTMLAnchorElement | null | undefined,
): { name: string; email: string; avatar: string } | null {
  if (!link) return null;
  const label = link.dataset?.ggppLabel ?? link.getAttribute("aria-label") ?? "";
  const parsed = parseAccountLabel(label);
  if (!parsed) return null;
  const img = link.querySelector("img");
  const avatar = img?.src || img?.getAttribute("src") || "";
  return { ...parsed, avatar };
}

export default definePlugin({
  id: "accountSwitcher",
  name: "AccountSwitcher",
  description: "Switch between your signed-in Google accounts from Gemini's settings menu.",
  tags: ["Navigation"],
  icon: I.user,
  updated: "2026-10-14",
  dependencies: ["gemini", "menus", "ui"],
  async start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const ui = ctx.use<UiApi>("ui");
    let accounts = await ctx.data.get<Account[]>("accounts", []);

    // Learn the account shown at this slot from the side panel's and top-bar's account links.
    const accountLinkSelector = buildAccountLinkSelector(gemini.SEL.accountFooter);
    const learn = () => {
      const links = gemini.qa<HTMLAnchorElement>(accountLinkSelector);
      let info: { name: string; email: string; avatar: string } | null = null;
      for (const link of links) {
        const candidate = extractAccountFromLink(link);
        if (!candidate) continue;
        if (!info) {
          info = { ...candidate };
        } else if (!info.avatar && candidate.avatar && candidate.email.toLowerCase() === info.email.toLowerCase()) {
          info.avatar = candidate.avatar;
        }
      }
      if (!info) return;
      const slot = slotOf();
      const next: Account = { slot, name: info.name, email: info.email, avatar: info.avatar, seen: Date.now() };
      const prev = accounts.find((a) => a.slot === slot);
      if (prev && prev.name === next.name && prev.email === next.email && prev.avatar === next.avatar) return;
      accounts = [...accounts.filter((a) => a.slot !== slot && a.email !== next.email), next].sort((a, b) => a.slot - b.slot);
      void ctx.data.set("accounts", accounts);
    };
    ctx.cleanup(
      gemini.watch(
        `${gemini.SEL.accountFooter}, [data-sidenav-island-root] a[href*='SignOutOptions'], [data-sidenav-island-root] a[gem-open-account-menu], [data-test-id='side-nav'] a[href*='SignOutOptions'], a[gem-open-account-menu], a.gb_C[href*='SignOutOptions'], a[href*='SignOutOptions'][aria-label]`,
        () => void ctx.setTimeout(learn, 500),
      ),
    );

    const go = (slot: number) => {
      const rest = location.pathname.replace(/^\/u\/\d+/, "").replace(/^\/app\/.*/, "/app");
      const params = new URLSearchParams(location.search);
      params.delete("authuser");
      const query = params.toString();
      location.assign(`/u/${slot}${rest || "/app"}${query ? `?${query}` : ""}${location.hash || ""}`);
    };

    function open() {
      learn();
      const current = slotOf();
      const maxSlot = Math.max(3, ...accounts.map((a) => a.slot + 1));
      const rows = Array.from({ length: maxSlot + 1 }, (_, slot) => {
        const a = accounts.find((x) => x.slot === slot);
        return h(
          "button",
          { class: "ggpp-menu-item", type: "button", style: { height: "52px" }, onclick: () => (m.close(), slot !== current && go(slot)) },
          a?.avatar
            ? h("img", { src: a.avatar, alt: "", style: { width: "28px", height: "28px", borderRadius: "50%" } })
            : h("span", { style: { width: "28px", height: "28px", borderRadius: "50%", display: "grid", placeItems: "center", background: "var(--ggpp-surface-2)" } }, String(slot)),
          h(
            "span",
            { style: { flex: "1", minWidth: "0", lineHeight: "18px" } },
            h("div", null, a ? a.name : `Account slot ${slot}`),
            h("div", { class: "ggpp-field-desc" }, a ? a.email : "Not visited yet"),
          ),
          slot === current && h("span", { class: "ggpp-pill" }, "Current"),
        );
      });
      const m = ui.modal({
        title: "Switch account",
        icon: I.user,
        width: 420,
        content: [
          h("p", { class: "ggpp-muted" }, "Accounts are listed by Google's sign-in slot. Use Google's account menu to add another account."),
          h("div", { style: { display: "flex", flexDirection: "column" } }, rows),
        ],
      });
    }

    ctx.cleanup(
      ctx.use<MenusApi>("menus").register({ id: "accountSwitcher", location: "settings", label: "Switch account", icon: I.user, order: -50, onSelect: open }),
    );
  },
});
