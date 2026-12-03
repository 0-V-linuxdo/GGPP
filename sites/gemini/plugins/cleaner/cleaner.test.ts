import { expect, test } from "bun:test";
import { cleanerCss } from "./index";
import { FOOTER_DISCLAIMER_CSS } from "../hideFooterDisclaimer/index";

const on = {
  hideUpgrade: true,
  hidePromoGreeting: true,
  hideGetApp: true,
  hideBanners: true,
  hideLockedModels: true,
  hideDisclaimer: false,
};

test("cleaner display:none rules do not include the footer disclaimer", () => {
  const css = cleanerCss(on);
  expect(css).toHaveLength(1);
  expect(css[0]).toContain("display: none !important");
  expect(css[0]).not.toContain("hallucination-disclaimer");
  expect(css[0]).toContain("condensed-tos-disclaimer");
});

test("cleaner disclaimer switch reserves space instead of removing the box", () => {
  const css = cleanerCss({ ...on, hideDisclaimer: true, hideUpgrade: false, hidePromoGreeting: false, hideGetApp: false, hideBanners: false, hideLockedModels: false });
  expect(css).toEqual([FOOTER_DISCLAIMER_CSS]);
  expect(css[0]).toContain("visibility: hidden !important");
  expect(css[0]).not.toMatch(/display\s*:/i);
});
