import { expect, test } from "bun:test";
import { cleanerCss } from "./index";

const on = {
  hideUpgrade: true,
  hidePromoGreeting: true,
  hideGetApp: true,
  hideBanners: true,
  hideLockedModels: true,
};

test("cleaner display:none rules do not include the footer disclaimer", () => {
  const css = cleanerCss(on);
  expect(css).toHaveLength(1);
  expect(css[0]).toContain("display: none !important");
  expect(css[0]).not.toContain("hallucination-disclaimer");
  expect(css[0]).toContain("condensed-tos-disclaimer");
});

test("cleaner emits no CSS when all toggles are off", () => {
  const css = cleanerCss({
    hideUpgrade: false,
    hidePromoGreeting: false,
    hideGetApp: false,
    hideBanners: false,
    hideLockedModels: false,
  });
  expect(css).toEqual([]);
});

test("cleaner collapses guarded single-child wrappers for upgrade, get-app, and empty promo greeting", () => {
  const upgradeCss = cleanerCss({ ...on, hidePromoGreeting: false, hideGetApp: false, hideBanners: false, hideLockedModels: false })[0];
  expect(upgradeCss).toContain(":is(div, span):not(:has(.ggpp-greeting, [data-chat-composer-dock], input-container, [data-test-id='bard-mode-menu-button'])):has(> :is(");
  expect(upgradeCss).toContain("[data-test-id='desktop-upgrade-tier2-button']");
  expect(upgradeCss).toContain(":only-child)");

  const getAppCss = cleanerCss({ ...on, hideUpgrade: false, hidePromoGreeting: false, hideBanners: false, hideLockedModels: false })[0];
  expect(getAppCss).toContain(":is(div, span):not(:has(.ggpp-greeting, [data-chat-composer-dock], input-container, [data-test-id='bard-mode-menu-button'])):has(> :is(desktop-get-app-button,");
  expect(getAppCss).toContain(":only-child)");

  const promoCss = cleanerCss({ ...on, hideUpgrade: false, hideGetApp: false, hideBanners: false, hideLockedModels: false })[0];
  expect(promoCss).toContain("new-model-promo-greeting:not(:has(.ggpp-greeting))");
});
