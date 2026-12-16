import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";

const SAFE_CONTAINER_GUARD =
  ":not(:has(.ggpp-greeting, [data-chat-composer-dock], input-container, [data-test-id='bard-mode-menu-button']))";

const RULES = {
  hideUpgrade: [
    "[data-test-id='desktop-upgrade-tier2-button']",
    `[data-test-id*='upgrade' i]${SAFE_CONTAINER_GUARD}`,
    `[data-test-id*='upsell' i]${SAFE_CONTAINER_GUARD}`,
    `[data-testid*='upgrade' i]${SAFE_CONTAINER_GUARD}`,
    `[data-testid*='upsell' i]${SAFE_CONTAINER_GUARD}`,
    "top-bar-actions .buttons-container.adv-upsell",
    `:is(div, span)${SAFE_CONTAINER_GUARD}:has(> :is([data-test-id='desktop-upgrade-tier2-button'], [data-test-id*='upgrade' i], [data-test-id*='upsell' i], [data-testid*='upgrade' i], [data-testid*='upsell' i]):only-child)`,
  ],
  hidePromoGreeting: [
    "new-model-promo-greeting:not(:has(.ggpp-greeting))",
    "new-model-promo-greeting .greeting-container > :not(.ggpp-greeting)",
  ],
  hideGetApp: [
    "desktop-get-app-button",
    "[data-test-id='desktop-get-app-button']",
    "[data-testid='desktop-get-app-button']",
    `:is(div, span)${SAFE_CONTAINER_GUARD}:has(> :is(desktop-get-app-button, [data-test-id='desktop-get-app-button'], [data-testid='desktop-get-app-button']):only-child)`,
  ],
  hideBanners: [
    "remy-access-restricted-banner",
    "condensed-tos-disclaimer",
    `[data-test-id*='promo' i]${SAFE_CONTAINER_GUARD}`,
    `[data-testid*='promo' i]${SAFE_CONTAINER_GUARD}`,
    ".promo-banner",
  ],
  hideLockedModels: [
    "[data-test-id^='bard-mode-option-']:has([data-test-id*='upsell' i], [fonticon='lock'])",
    "[data-test-id^='bard-mode-option-'][aria-disabled='true']",
  ],
};

/** Display-none rules for enabled Cleaner toggles. Footer disclaimer is owned by hideFooterDisclaimer. */
export function cleanerCss(settings: Record<string, unknown>): string[] {
  const hide = (Object.keys(RULES) as (keyof typeof RULES)[]).filter((k) => settings[k]);
  if (!hide.length) return [];
  return [`${hide.flatMap((k) => RULES[k]).join(",\n")} { display: none !important; }`];
}

export default definePlugin({
  id: "cleaner",
  name: "Cleaner",
  description: "Hide upgrade prompts, promo banners and locked models.",
  tags: ["Declutter"],
  icon: I.brush,
  enabledByDefault: false,
  updated: "2026-12-03",
  settings: {
    hideUpgrade: { type: "boolean", label: "Upgrade buttons", description: "The Upgrade / Google AI plan buttons and links.", default: true },
    hidePromoGreeting: { type: "boolean", label: "Home promo", description: "The new-model promo headline and \"Let's go\" button on the home screen.", default: true },
    hideGetApp: { type: "boolean", label: "Get app button", description: "The \"Get app\" promo in the top bar.", default: true },
    hideBanners: { type: "boolean", label: "Promo banners", description: "Promotional banners and cards.", default: true },
    hideLockedModels: { type: "boolean", label: "Locked models", description: "Models you cannot use (upgrade gated) in the model picker.", default: true },
  },
  start(ctx) {
    for (const css of cleanerCss(ctx.settings as Record<string, unknown>)) ctx.css(css);
  },
});
