import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";

export default definePlugin({
  id: "noShareLink",
  name: "NoShareLink",
  description: "Hide the button that creates public conversation share links.",
  tags: ["Declutter", "Privacy"],
  icon: I.share,
  enabledByDefault: false,
  updated: "2026-10-14",
  settings: {
    hideChatShare: { type: "boolean", label: "Share conversation", description: "\"Share conversation\" in the conversation menu.", default: true },
  },
  start(ctx) {
    if (ctx.settings.hideChatShare) {
      ctx.css("[role='menuitem'][data-test-id='share-button'], gem-menu-item[data-test-id='share-button'] { display: none !important; }");
    }
  },
});
