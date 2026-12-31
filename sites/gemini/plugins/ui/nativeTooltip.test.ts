import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { computeNativeTooltipPosition, resolvePreferredPlacement } from "./nativeTooltip";
import { GOOGLE_TOPIC_PALETTE, pickGoogleTopicTone } from "../recentTopics/index";

describe("nativeTooltip positioning & placement", () => {
  test("auto-selects right placement only when sidenav is truly collapsed, below in top-bar-actions, and above otherwise", () => {
    const collapsedNavByAttr = {
      getAttribute: (name: string) => (name === "data-ggpp-sidenav-collapsed" ? "1" : null),
      getBoundingClientRect: () => ({ width: 72 }),
    };
    const collapsedRailBtn = {
      closest: (sel: string) => (sel.includes("side-navigation-content") ? collapsedNavByAttr : null),
    } as unknown as Element;
    expect(resolvePreferredPlacement(collapsedRailBtn, "above")).toBe("right");

    const islandCollapsedRailBtn = {
      closest: (sel: string) => (sel.includes("[data-sidenav-island-root]") ? collapsedNavByAttr : null),
    } as unknown as Element;
    expect(resolvePreferredPlacement(islandCollapsedRailBtn, "above")).toBe("right");

    const collapsedNavByWidth = {
      getAttribute: () => null,
      getBoundingClientRect: () => ({ width: 68 }),
    };
    const narrowRailBtn = {
      closest: (sel: string) => (sel.includes("side-navigation-content") ? collapsedNavByWidth : null),
    } as unknown as Element;
    expect(resolvePreferredPlacement(narrowRailBtn, "above")).toBe("right");

    // Gemini keeps `.rail` on `side-navigation-content` even when expanded; keep explicit "above" when wide.
    const expandedRailNav = {
      getAttribute: (name: string) => (name === "data-ggpp-sidenav-collapsed" ? "0" : null),
      getBoundingClientRect: () => ({ width: 280 }),
    };
    const expandedFooterBtn = {
      closest: (sel: string) => (sel.includes("side-navigation-content") ? expandedRailNav : null),
    } as unknown as Element;
    expect(resolvePreferredPlacement(expandedFooterBtn, "above")).toBe("above");

    const topBarBtn = {
      closest: (sel: string) => (sel.includes("top-bar-actions") ? {} : null),
    } as unknown as Element;
    expect(resolvePreferredPlacement(topBarBtn, null)).toBe("below");

    const islandHeaderBtn = {
      closest: (sel: string) => (sel.includes("[data-testid='chat-mobile-header']") ? {} : null),
    } as unknown as Element;
    expect(resolvePreferredPlacement(islandHeaderBtn, null)).toBe("below");

    // Current Neon Island <bard-sidenav> / [data-test-id="side-nav"][data-collapsed="true"] & [data-header-mode] top bar
    const collapsedSideNavEl = {
      getAttribute: (name: string) => (name === "data-collapsed" ? "true" : null),
      getBoundingClientRect: () => ({ width: 52 }),
    };
    const neonCollapsedRailBtn = {
      closest: (sel: string) => (sel.includes("[data-test-id='side-nav']") ? collapsedSideNavEl : null),
    } as unknown as Element;
    expect(resolvePreferredPlacement(neonCollapsedRailBtn, "above")).toBe("right");

    const neonOverlayTopBarBtn = {
      closest: (sel: string) => (sel === "[data-header-mode]" ? {} : null),
    } as unknown as Element;
    expect(resolvePreferredPlacement(neonOverlayTopBarBtn, null)).toBe("below");

    const neonComposerBtnInsideHeaderMode = {
      closest: (sel: string) =>
        sel === "[data-header-mode]" || sel.includes("[data-chat-composer-dock]") ? {} : null,
    } as unknown as Element;
    expect(resolvePreferredPlacement(neonComposerBtnInsideHeaderMode, null)).toBe("above");

    const modelActionBarBtn = {
      closest: (sel: string) => (sel.includes("message-actions") ? {} : null),
    } as unknown as Element;
    expect(resolvePreferredPlacement(modelActionBarBtn, null)).toBe("below");

    const neonModelActionBarBtn = {
      closest: (sel: string) => (sel.includes("[data-testid='chat-response-action-bar']") ? {} : null),
    } as unknown as Element;
    expect(resolvePreferredPlacement(neonModelActionBarBtn, null)).toBe("below");

    const fallbackActionBarBtn = {
      closest: (sel: string) => (sel.includes(".ggpp-fallback-action-bar") ? {} : null),
    } as unknown as Element;
    expect(resolvePreferredPlacement(fallbackActionBarBtn, null)).toBe("below");

    const userTurnActionBarBtn = {
      closest: (sel: string) => (sel.includes("[data-testid='user-turn-actions']") ? {} : null),
    } as unknown as Element;
    expect(resolvePreferredPlacement(userTurnActionBarBtn, null)).toBe("below");

    const legacyUserTurnActionBtn = {
      closest: (sel: string) => (sel.includes("user-query .luminous-actions-container") ? {} : null),
    } as unknown as Element;
    expect(resolvePreferredPlacement(legacyUserTurnActionBtn, null)).toBe("below");

    // Sibling native button explicit mattooltipposition inheritance
    const nativeSiblingBelow = {
      hasAttribute: (name: string) => name !== "data-ggpp-tooltip" && name === "mattooltipposition",
      getAttribute: (name: string) => (name === "mattooltipposition" ? "below" : null),
    };
    const siblingFollowingBtn: Record<string, unknown> = {
      closest: () => null,
      getAttribute: () => null,
    };
    siblingFollowingBtn.parentElement = { children: [nativeSiblingBelow, siblingFollowingBtn] };
    expect(resolvePreferredPlacement(siblingFollowingBtn as unknown as Element, null)).toBe("below");

    const footerBtn = {
      closest: () => null,
    } as unknown as Element;
    expect(resolvePreferredPlacement(footerBtn, "above")).toBe("above");
  });

  test("positions above, below, and right cleanly and flips when near viewport edge", () => {
    const viewport = { width: 1280, height: 800 };
    const tooltip = { width: 72, height: 32 };

    // Sidenav expanded footer button near bottom -> places above
    const above = computeNativeTooltipPosition({
      anchor: { left: 180, right: 220, top: 740, bottom: 780, width: 40, height: 40 },
      tooltip,
      viewport,
      placement: "above",
    });
    expect(above).toEqual({ placement: "above", left: 164, top: 700 });

    // Sidenav rail button -> places to the right, vertically centered
    const right = computeNativeTooltipPosition({
      anchor: { left: 16, right: 48, top: 720, bottom: 752, width: 32, height: 32 },
      tooltip,
      viewport,
      placement: "right",
    });
    expect(right).toEqual({ placement: "right", left: 56, top: 720 });

    // Top-bar button near top edge requesting above -> flips to below
    const flipped = computeNativeTooltipPosition({
      anchor: { left: 1180, right: 1220, top: 12, bottom: 52, width: 40, height: 40 },
      tooltip,
      viewport,
      placement: "above",
    });
    expect(flipped.placement).toBe("below");
    expect(flipped.top).toBe(60);
  });

  test("action-bar controls follow native below placement while sidebar plus stays above, and ui resets tip coords & stale placement", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const starsSrc = readFileSync(resolve(here, "../messageStars/index.ts"), "utf8");
    const rmSrc = readFileSync(resolve(here, "../responseModel/index.ts"), "utf8");
    const rtSrc = readFileSync(resolve(here, "../recentTopics/index.ts"), "utf8");
    const ctSrc = readFileSync(resolve(here, "../completeToast/index.ts"), "utf8");
    const uiSrc = readFileSync(resolve(here, "./index.ts"), "utf8");
    const sbSrc = readFileSync(resolve(here, "../betterSidebar/index.ts"), "utf8");

    expect(starsSrc).toContain('btn.setAttribute("data-ggpp-tooltip-pos", "below")');
    expect(starsSrc).not.toContain('btn.setAttribute("data-ggpp-tooltip-pos", "above")');
    expect(rmSrc).not.toContain('"data-ggpp-tooltip-pos": "above"');
    expect(rmSrc).toContain('"data-ggpp-tooltip-pos": "below"');
    expect(rtSrc).not.toContain('badge.setAttribute("title", label)');
    expect(rtSrc).toContain('badge.setAttribute("data-ggpp-tooltip", label)');
    expect(ctSrc).toContain('"data-ggpp-tooltip-pos": "below"');
    expect(uiSrc).toContain('tipEl.style.left = "0px";');
    expect(uiSrc).toContain('tipEl.style.top = "0px";');
    expect(uiSrc).toContain('else el.removeAttribute("data-ggpp-tooltip-pos");');
    expect(sbSrc).toContain('"data-ggpp-tooltip": "New chat"');
    expect(sbSrc).toContain('"data-ggpp-tooltip-pos": "above"');

    const uiCss = readFileSync(resolve(here, "./ui.css"), "utf8");
    expect(uiCss).toContain("white-space: pre-line;");
    expect(uiCss).toContain("max-width: min(16rem, calc(100vw - 16px));");
  });
});

describe("RecentTopics Google four-color tonal palette", () => {
  test("uses official Google Blue, Red, Yellow, and Green tonal families", () => {
    expect(GOOGLE_TOPIC_PALETTE.map((t) => t.id)).toEqual(["blue", "red", "yellow", "green"]);
    expect(pickGoogleTopicTone("home").id).toBe("blue");

    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const tone = pickGoogleTopicTone(`conv_${i}_abcdef`);
      seen.add(tone.id);
      expect(tone.lightAccent).toMatch(/^#[0-9a-f]{6}$/i);
      expect(tone.darkAccent).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(seen.size).toBe(4);
  });

  test("native tooltip CSS uses high-contrast theme tokens and never stamps unscoped probe color", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const uiSrc = readFileSync(resolve(here, "index.ts"), "utf8");
    const cssSrc = readFileSync(resolve(here, "ui.css"), "utf8");
    expect(uiSrc).not.toContain("sampleNativeTooltipChrome");
    expect(cssSrc).toContain("--ggpp-tooltip-bg: #e3e3e3;");
    expect(cssSrc).toContain("--ggpp-tooltip-fg: #1f1f1f;");
    expect(cssSrc).toContain("color: var(--gem-sys-color--inverse-on-surface, var(--ggpp-tooltip-fg)) !important;");
    expect(cssSrc).toContain("padding: 8px 16px;");
    expect(cssSrc).toContain("border-radius: 12px;");
    expect(cssSrc).toContain("white-space: pre-line;");
    expect(cssSrc).toContain("overflow-wrap: break-word;");
    expect(cssSrc).toContain("transition: opacity 0.08s");
  });

  test("GG++ tooltips use unified near-instant hover delay matching native buttons", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const uiSrc = readFileSync(resolve(here, "index.ts"), "utf8");
    const usageSrc = readFileSync(resolve(here, "../usageDisplay/index.ts"), "utf8");
    expect(uiSrc).toContain("const delay = Date.now() < tipWarmUntil ? 0 : 40;");
    expect(usageSrc).toContain("showDelayMs: 40,");
    expect(usageSrc).toContain("hideDelayMs: 80,");
  });

  test("settings, chatBar, and ui avoid raw OS title attributes and cancel pending hover timers on pointerout", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const uiSrc = readFileSync(resolve(here, "index.ts"), "utf8");
    const settingsSrc = readFileSync(resolve(here, "../settings/index.ts"), "utf8");
    const chatBarSrc = readFileSync(resolve(here, "../chatBar/index.ts"), "utf8");

    expect(settingsSrc).not.toContain("{ class: `ggpp-badge ${cls}`, title }");
    expect(settingsSrc).not.toContain('class: "ggpp-card-name", title:');
    expect(settingsSrc).not.toContain("{ title: lockReason }");
    expect(settingsSrc).not.toContain('class: "ggpp-card-desc", title:');
    expect(settingsSrc).not.toContain('class: "ggpp-hint", title:');
    expect(chatBarSrc).not.toContain("? { title: tip }");
    expect(uiSrc).toContain("const active = tipAnchor ?? tipPending;");
    expect(uiSrc).toContain("else if (tipPending) cancelPendingTip();");
  });
});
