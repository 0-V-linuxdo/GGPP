import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";
import { ACCOUNT } from "../noSidebarIdentity";

export const AREAS = {
  avatar: [`${ACCOUNT} .mavatar-container`, `${ACCOUNT} a[gem-open-account-menu] > div:first-child`, ".ggpp-custom-avatar"],
  name: [`${ACCOUNT} .mavatar-user-info`, `${ACCOUNT} a[gem-open-account-menu] > div:nth-child(2)`, ".ggpp-custom-name"],
  conversations: [
    "conversations-list .title-text",
    "[data-test-id='conversation'] [data-test-id='conversation-title']",
    "top-bar-actions .conversation-title",
    "[data-testid='chat-mobile-header'] [data-test-id='conversation-title']",
  ],
  gems: [
    ":is(side-navigation-content, [data-sidenav-island-root]) :is(.gem-title, .bot-name, project-item-button-gem .title-text)",
    "[data-sidenav-island-root] a[href*='/gem/']",
    "[data-sidenav-island-root] a[href*='/gems/']",
    "[data-sidenav-island-root] :is(nav[aria-label*='Gem' i], nav[aria-label*='Notebook' i], nav[aria-label*='筆記本'], nav[aria-label*='笔记本']) :is(a, button)",
  ],
  greeting: [
    ".greeting-container",
    "h1.greeting-headline",
    ":is([data-chat-island-root], [data-chat-container]):not(:has([data-test-id='user-query'], [data-test-id='model-response'])) h1:not(.ggpp-greeting)",
  ],
};

export function buildStreamerCss(settings: Record<keyof typeof AREAS, boolean> & { strength: number }): string {
  const sel = (Object.keys(AREAS) as (keyof typeof AREAS)[]).filter((k) => settings[k]).flatMap((k) => AREAS[k]);
  if (!sel.length) return "";
  const list = sel.join(",\n");
  return `
      ${list} { filter: blur(${settings.strength}px) !important; transition: filter .2s ease; }
      :is(${sel.map((s) => `${s}:hover`).join(", ")}) { filter: none !important; }
      @media (prefers-reduced-motion: reduce) { ${list} { transition: none !important; } }
    `;
}

export default definePlugin({
  id: "streamerMode",
  name: "StreamerMode",
  description: "Blur personal details while screen sharing. Hover an item to reveal it.",
  tags: ["Privacy"],
  icon: I.eyeOff,
  liveSettings: true,
  updated: "2026-10-14",
  settings: {
    avatar: { type: "boolean", label: "Avatar", default: true },
    name: { type: "boolean", label: "Name", default: true },
    conversations: { type: "boolean", label: "Conversation titles", description: "Titles in the recent chats list.", default: true },
    gems: { type: "boolean", label: "Gem names", default: true },
    greeting: { type: "boolean", label: "Home greeting", description: "The greeting that contains your first name.", default: true },
    strength: { type: "number", label: "Blur strength", default: 6, min: 2, max: 16, slider: true, unit: "px" },
  },
  start(ctx) {
    const style = ctx.css("");
    const apply = () => {
      style.textContent = buildStreamerCss(ctx.settings);
    };
    ctx.on("settings:streamerMode", apply);
    apply();
  },
});
