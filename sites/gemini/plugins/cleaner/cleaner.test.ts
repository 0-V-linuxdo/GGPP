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
