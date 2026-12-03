import { definePlugin } from "../../shims/types";
import { I } from "../../../../src/lib/icons";
import { FOOTER_DISCLAIMER_CSS } from "../hideFooterDisclaimer/index";

const RULES = {
  hideUpgrade: [
    "[data-test-id='desktop-upgrade-tier2-button']",
    "[data-test-id*='upgrade' i]",
    "[data-test-id*='upsell' i]",
    "top-bar-actions .buttons-container.adv-upsell",
  ],
  hidePromoGreeting: ["new-model-promo-greeting .greeting-container > :not(.ggpp-greeting)"],
  hideGetApp: ["desktop-get-app-button", "[data-test-id='desktop-get-app-button']"],
  hideBanners: ["remy-access-restricted-banner", "condensed-tos-disclaimer", "[data-test-id*='promo' i]", ".promo-banner"],
  hideLockedModels: [
    "[data-test-id^='bard-mode-option-']:has([data-test-id*='upsell' i], [fonticon='lock'])",
    "[data-test-id^='bard-mode-option-'][aria-disabled='true']",
  ],
};

/** Display-none rules, plus the footer disclaimer when that switch is on. The disclaimer keeps its box. */
export function cleanerCss(settings: Record<string, unknown>): string[] {
  const hide = (Object.keys(RULES) as (keyof typeof RULES)[]).filter((k) => settings[k]);
  const css: string[] = [];
  if (hide.length) css.push(`${hide.flatMap((k) => RULES[k]).join(",\n")} { display: none !important; }`);
  if (settings.hideDisclaimer) css.push(FOOTER_DISCLAIMER_CSS);
  return css;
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
    hideDisclaimer: { type: "boolean", label: "Disclaimer line", description: "Hide the footer \"AI can make mistakes\" line in every language, and keep its space so the bottom bar does not shift.", default: false },
  },
  start(ctx) {
    for (const css of cleanerCss(ctx.settings as Record<string, unknown>)) ctx.css(css);
  },
});
