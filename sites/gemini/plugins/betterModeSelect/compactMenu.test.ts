import { shouldHideNativeTrigger } from "./index";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(resolve(here, "./index.ts"), "utf8");
const cssMatch = src.match(/ctx\.css\(`([\s\S]*?)`\);/);
const css = cssMatch?.[1] ?? "";

describe("betterModeSelect compactMenuWidth CSS", () => {
  test("extracts non-empty CSS block with balanced braces", () => {
    expect(css.length).toBeGreaterThan(0);
    const opens = (css.match(/\{/g) ?? []).length;
    const closes = (css.match(/\}/g) ?? []).length;
    expect(opens).toBe(closes);
  });

  test("scopes every ggpp-ms-compact-menu selector to bard-mode-option-* or Island model menuitemradio", () => {
    const compactRules = [...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)]
      .map(([_, sel, body]) => ({ sel: sel.trim(), body: body.trim() }))
      .filter((r) => r.sel.includes("ggpp-ms-compact-menu"));
    expect(compactRules.length).toBeGreaterThanOrEqual(4);
    for (const rule of compactRules) {
      for (const part of rule.sel.split(",").map((s: string) => s.trim())) {
        const isScoped =
          part.includes('data-test-id^="bard-mode-option-"') ||
          part.includes('data-testid^="bard-mode-option-"') ||
          part.includes('role="menuitemradio"');
        expect(isScoped).toBe(true);
      }
    }
  });

  test("shrink-wraps overlay pane, .container, .popover-menu, and gem-menu", () => {
    expect(css).toContain('body.ggpp-ms-compact-menu .cdk-overlay-pane:has([data-test-id^="bard-mode-option-"]) > .container');
    expect(css).toContain('body.ggpp-ms-compact-menu .popover-menu:has([data-test-id^="bard-mode-option-"])');
    expect(css).toContain('body.ggpp-ms-compact-menu gem-menu:has([data-test-id^="bard-mode-option-"])');
    expect(css).toContain("min-width: 0 !important; width: max-content !important;");
  });

  test("does not add extra padding-inline-end on gem-menu-item and collapses empty .trailing-container", () => {
    expect(css).toContain("min-width: 0 !important; padding-inline-end: 0 !important; margin-inline-end: 0 !important;");
    expect(css).toContain("gem-menu-item-content");
    expect(css).toContain("min-width: 0 !important; padding-inline-end: 10px !important;");
    expect(css).toContain('.trailing-container:not(:has(*))');
    expect(css).toContain("display: none !important; width: 0 !important; min-width: 0 !important;");
  });
});

test("computeCenteredMenuPosition centers popup horizontally on model trigger button with viewport clamping", async () => {
  const { computeCenteredMenuPosition } = await import("./index");
  // Normal bottom composer trigger: center X = 900 + 36 = 936; pane width 240 -> left = 816, bottom = 1000 - 920 + 8 = 88
  const centered = computeCenteredMenuPosition(
    { left: 900, width: 72, top: 920, bottom: 956 },
    { width: 240, height: 180 },
    { width: 1440, height: 1000 },
  );
  expect(centered).toEqual({ left: 816, bottom: 88 });

  // Near right edge: clamp to viewport.width - paneSize.width - margin = 1000 - 240 - 8 = 752
  const clampedRight = computeCenteredMenuPosition(
    { left: 930, width: 60, top: 920, bottom: 956 },
    { width: 240, height: 180 },
    { width: 1000, height: 1000 },
  );
  expect(clampedRight).toEqual({ left: 752, bottom: 88 });

  // Top header trigger: opens below trigger with 8px gap
  const topHeader = computeCenteredMenuPosition(
    { left: 160, width: 72, top: 12, bottom: 48 },
    { width: 220, height: 180 },
    { width: 1000, height: 800 },
  );
  expect(topHeader).toEqual({ left: 86, top: 56 });
});

describe("betterModeSelect Island UI BaseUI Popper & chevron fixes", () => {
  function makeMockStyle(initial: Record<string, string> = {}) {
    const map = new Map<string, { val: string; prio: string }>();
    for (const [k, v] of Object.entries(initial)) map.set(k, { val: v, prio: "" });
    return {
      get transform() {
        return map.get("transform")?.val ?? "";
      },
      get willChange() {
        return map.get("will-change")?.val ?? "";
      },
      getPropertyValue(k: string) {
        return map.get(k)?.val ?? "";
      },
      getPropertyPriority(k: string) {
        return map.get(k)?.prio ?? "";
      },
      setProperty(k: string, v: string, prio = "") {
        map.set(k, { val: v, prio });
      },
      removeProperty(k: string) {
        map.delete(k);
      },
    };
  }

  test("skips Island UI BaseUI/FloatingUI Popper positioning so transform/inset/--available-height are never mutated", async () => {
    const { resolveModelMenuTarget, alignModelMenuTarget } = await import("./index");
    const body: any = { tagName: "BODY", parentElement: null, style: makeMockStyle() };
    const popper: any = {
      tagName: "DIV",
      parentElement: body,
      style: makeMockStyle({
        transform: "translate(1175.5px, 972px)",
        "will-change": "transform",
        "--available-height": "320px",
      }),
      attrs: new Map<string, string>(),
      hasAttribute(k: string) { return this.attrs.has(k); },
      getAttribute(k: string) { return this.attrs.get(k) ?? null; },
      setAttribute(k: string, v: string) { this.attrs.set(k, v); },
      getBoundingClientRect: () => ({ width: 280, height: 240, left: 1175.5, top: 732, bottom: 972, right: 1455.5 }),
    };
    const menu: any = {
      tagName: "DIV",
      parentElement: popper,
      style: makeMockStyle({ position: "relative", "max-height": "320px" }),
      scrollHeight: 240,
      attrs: new Map<string, string>([["role", "menu"]]),
      hasAttribute(k: string) { return this.attrs.has(k); },
      getAttribute(k: string) { return this.attrs.get(k) ?? null; },
      setAttribute(k: string, v: string) { this.attrs.set(k, v); },
      getBoundingClientRect: () => ({ width: 280, height: 240, left: 1175.5, top: 732, bottom: 972, right: 1455.5 }),
    };
    const option: any = {
      closest(sel: string) {
        if (sel === "[role='menu']") return menu;
        if (sel.includes(".cdk-overlay-pane")) return null;
        return null;
      },
    };

    // Island UI Popper has no CDK ancestor -> resolveModelMenuTarget returns null.
    expect(resolveModelMenuTarget(option)).toBeNull();

    // Even if alignModelMenuTarget is invoked directly with isPopper: true, it is a no-op.
    const ok = alignModelMenuTarget(
      { pane: popper, menu, isPopper: true },
      { left: 1140, width: 96, top: 936, bottom: 972 },
      { width: 1440, height: 1000 },
    );
    expect(ok).toBe(false);
    expect(popper.style.getPropertyValue("transform")).toBe("translate(1175.5px, 972px)");
    expect(popper.style.getPropertyValue("will-change")).toBe("transform");
    expect(popper.style.getPropertyValue("--available-height")).toBe("320px");
    expect(popper.style.getPropertyValue("position")).toBe("");
    expect(popper.getAttribute("data-ggpp-ms-aligned")).toBeNull();
    expect(menu.style.getPropertyValue("position")).toBe("relative");
    expect(menu.style.getPropertyValue("max-height")).toBe("320px");
  });

  test("continues to resolve and center legacy Angular CDK .cdk-overlay-pane menus", async () => {
    const { resolveModelMenuTarget, alignModelMenuTarget } = await import("./index");
    const cdkPane: any = {
      tagName: "DIV",
      style: makeMockStyle(),
      attrs: new Map<string, string>(),
      hasAttribute(k: string) { return this.attrs.has(k); },
      getAttribute(k: string) { return this.attrs.get(k) ?? null; },
      setAttribute(k: string, v: string) { this.attrs.set(k, v); },
      getBoundingClientRect: () => ({ width: 240, height: 180, left: 0, top: 0, bottom: 180, right: 240 }),
    };
    const option: any = {
      closest(sel: string) {
        if (sel.includes(".cdk-overlay-pane")) return cdkPane;
        return null;
      },
    };

    const target = resolveModelMenuTarget(option);
    expect(target).not.toBeNull();
    expect(target!.pane).toBe(cdkPane);
    expect(target!.isPopper).toBe(false);

    const ok = alignModelMenuTarget(
      target!,
      { left: 900, width: 72, top: 920, bottom: 956 },
      { width: 1440, height: 1000 },
    );
    expect(ok).toBe(true);
    expect(cdkPane.style.getPropertyValue("position")).toBe("fixed");
    expect(cdkPane.style.getPropertyValue("left")).toBe("816px");
    expect(cdkPane.style.getPropertyValue("bottom")).toBe("88px");
    expect(cdkPane.style.getPropertyValue("top")).toBe("auto");
    expect(cdkPane.getAttribute("data-ggpp-ms-aligned")).toBe("1");
  });

  test("markTriggerChevrons stamps Island UI <span>keyboard_arrow_down</span> and CSS hides it under ggpp-ms-no-chevron", async () => {
    const { markTriggerChevrons } = await import("./index");
    const makeSpan = (text: string) => {
      const attrs = new Map<string, string>();
      return {
        textContent: text,
        children: [],
        getAttribute: (k: string) => attrs.get(k) ?? null,
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        removeAttribute: (k: string) => attrs.delete(k),
      };
    };
    const labelSpan = makeSpan("Auto");
    const chevronSpan = makeSpan("keyboard_arrow_down");
    const btn: any = {
      querySelectorAll: () => [labelSpan, chevronSpan],
    };

    expect(markTriggerChevrons(btn)).toBe(1);
    expect(chevronSpan.getAttribute("data-ggpp-ms-chevron")).toBe("1");
    expect(labelSpan.getAttribute("data-ggpp-ms-chevron")).toBeNull();
    expect(css).toContain('body.ggpp-ms-no-chevron [data-test-id="bard-mode-menu-button"] [data-ggpp-ms-chevron="1"]');
  });
});

describe("shouldHideNativeTrigger", () => {
  test("hides native model picker only when replacement chips are mounted right before host", () => {
    expect(shouldHideNativeTrigger({ hideNativeTrigger: true, chipCount: 2, barConnected: true, barDirectlyBeforeHost: true })).toBe(true);
    expect(shouldHideNativeTrigger({ hideNativeTrigger: true, chipCount: 0, barConnected: true, barDirectlyBeforeHost: true })).toBe(false);
    expect(shouldHideNativeTrigger({ hideNativeTrigger: true, chipCount: 2, barConnected: false, barDirectlyBeforeHost: true })).toBe(false);
    expect(shouldHideNativeTrigger({ hideNativeTrigger: true, chipCount: 2, barConnected: true, barDirectlyBeforeHost: false })).toBe(false);
    expect(shouldHideNativeTrigger({ hideNativeTrigger: false, chipCount: 2, barConnected: true, barDirectlyBeforeHost: true })).toBe(false);
  });
});

describe("betterModeSelect Island UI menuitemradio & safe ID", () => {
  test("findModelMenuOptions discovers unlocked Island UI [role='menuitemradio'] via expanded trigger and aria-controls", async () => {
    const { findModelMenuOptions, getModelOptionId } = await import("./index");
    const makeOption = (text: string, locked = false, testId?: string): any => ({
      textContent: text,
      innerText: text,
      dataset: testId ? { testId } : {},
      disabled: locked,
      getAttribute: (k: string) => {
        if (k === "aria-disabled") return locked ? "true" : null;
        if (k === "data-test-id") return testId ?? null;
        return null;
      },
      hasAttribute: (k: string) => (k === "disabled" ? locked : false),
      closest: () => null,
    });

    const optFast = makeOption("Fast\nQuick everyday help");
    const optPro = makeOption("Pro\nComplex math and code");
    const optLocked = makeOption("Ultra\nUpgrade required", true);

    const menu: any = {
      hidden: false,
      matches: (s: string) => s.includes("[role='menu']"),
      closest: () => null,
      querySelectorAll: (sel: string) => (sel.includes("menuitemradio") ? [optFast, optPro, optLocked] : []),
    };
    const triggerBtn: any = {
      getAttribute: (k: string) => {
        if (k === "aria-expanded") return "true";
        if (k === "aria-controls") return "model-menu-1";
        return null;
      },
      hasAttribute: (k: string) => k === "data-popup-open",
    };
    const fakeRoot: any = {
      querySelectorAll: () => [],
      querySelector: () => triggerBtn,
      getElementById: (id: string) => (id === "model-menu-1" ? menu : null),
    };

    const options = findModelMenuOptions(fakeRoot, triggerBtn);
    expect(options).toEqual([optFast, optPro]);
    expect(getModelOptionId(optFast, "Fast")).toBe("fast");
    expect(getModelOptionId(optPro, "2.5 Pro")).toBe("2-5-pro");
    expect(getModelOptionId(makeOption("Thinking", false, "bard-mode-option-thinking"), "Thinking")).toBe("thinking");
  });

  test("CSS covers Island UI silent portals, data-testid chevron hiding, and compact menu rules", () => {
    expect(css).toContain("[data-base-ui-portal]");
    expect(css).toContain("[data-floating-ui-portal]");
    expect(css).toContain('body.ggpp-ms-no-chevron [data-testid="bard-mode-menu-button"] [data-ggpp-ms-chevron="1"]');
    expect(css).toContain('body.ggpp-ms-compact-menu [data-base-ui-portal] [role="menu"]:has([role="menuitemradio"])');
  });

  test("isOptionLocked rejects Neon Island bard-mode-option-upsell_* rows and extractModelOptionMeta parses reversed Task-mode policy options", async () => {
    const { extractModelOptionMeta, isOptionLocked } = await import("./index");
    const upsellEl: any = {
      textContent: "lock\n深入分析\nNeon",
      innerText: "lock\n深入分析\nNeon",
      dataset: { testId: "bard-mode-option-upsell_MODE_CATEGORY_PRO" },
      disabled: false,
      getAttribute: (k: string) => {
        if (k === "data-test-id") return "bard-mode-option-upsell_MODE_CATEGORY_PRO";
        if (k === "aria-haspopup") return "dialog";
        if (k === "aria-description") return "Locked. Upgrade to unlock";
        return null;
      },
      hasAttribute: () => false,
    };
    expect(isOptionLocked(upsellEl)).toBe(true);

    const taskFastEl: any = {
      textContent: "check_small\n全天候貼心協助\n全新\n氦",
      innerText: "check_small\n全天候貼心協助\n全新\n氦",
      dataset: { testId: "bard-mode-option-policy-mode:MODE_PICKER_HOST_REMY:MODE_CATEGORY_FAST" },
      disabled: false,
      getAttribute: (k: string) => {
        if (k === "data-test-id") return "bard-mode-option-policy-mode:MODE_PICKER_HOST_REMY:MODE_CATEGORY_FAST";
        if (k === "aria-checked") return "true";
        return null;
      },
      hasAttribute: () => false,
    };
    expect(isOptionLocked(taskFastEl)).toBe(false);
    expect(extractModelOptionMeta(taskFastEl, "氦")).toEqual({
      name: "氦",
      hint: "全天候貼心協助",
    });

    const chatAutoEl: any = {
      textContent: "check_small\n自動\n根據需求調整回覆",
      innerText: "check_small\n自動\n根據需求調整回覆",
      dataset: { testId: "bard-mode-option-cf41b0e0dd7d53e5" },
      disabled: false,
      getAttribute: (k: string) => {
        if (k === "data-test-id") return "bard-mode-option-cf41b0e0dd7d53e5";
        if (k === "aria-checked") return "true";
        return null;
      },
      hasAttribute: () => false,
    };
    expect(extractModelOptionMeta(chatAutoEl, "自動")).toEqual({
      name: "自動",
      hint: "根據需求調整回覆",
    });
  });

  test("ignores Thinking level submenu options & submenus in BetterModeSelect and strips <bdi> thinking badge suffix in extractModelTriggerName", async () => {
    const { findModelMenuOptions, isThinkingLevelMenuOption, isThinkingLevelSubmenu } = await import("./index");
    const { extractModelTriggerName } = await import("../gemini");

    const mkSubOpt = (text: string, haspopup?: string): any => ({
      textContent: text,
      innerText: text,
      dataset: {},
      disabled: false,
      getAttribute: (k: string) => (k === "aria-haspopup" ? haspopup ?? null : null),
      hasAttribute: () => false,
      closest: () => null,
    });

    const subTrigger = mkSubOpt("思考程度\n低\nkeyboard_arrow_right", "menu");
    const optLow = mkSubOpt("check_small\n低\n適合快速處理日常任務");
    const optMed = mkSubOpt("中\n平衡思考深度與回應速度");
    const optHigh = mkSubOpt("高\n深入推理複雜多步驟任務");

    expect(isThinkingLevelMenuOption(subTrigger)).toBe(true);
    expect(isThinkingLevelMenuOption(optLow)).toBe(true);
    expect(isThinkingLevelMenuOption(optMed)).toBe(true);
    expect(isThinkingLevelMenuOption(optHigh)).toBe(true);

    const subMenu: any = {
      hidden: false,
      matches: (s: string) => s.includes("[role='menu']"),
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: (sel: string) => (sel.includes("menuitemradio") ? [optLow, optMed, optHigh] : []),
    };
    expect(isThinkingLevelSubmenu(subMenu)).toBe(true);

    const fakeRootOnlySubmenu: any = {
      querySelectorAll: (sel: string) => (sel.includes("[role='menu']") ? [subMenu] : []),
      querySelector: () => ({
        getAttribute: (k: string) => (k === "aria-expanded" ? "true" : null),
        hasAttribute: () => true,
      }),
    };
    expect(findModelMenuOptions(fakeRootOnlySubmenu)).toEqual([]);

    // Trigger button with `<bdi>Carbon</bdi> <bdi>High</bdi>` + `aria-label="所選模型：Carbon 高"` returns pure `"Carbon"`
    const triggerWithBdi: any = {
      textContent: "Carbon High keyboard_arrow_down",
      getAttribute: (k: string) => (k === "aria-label" ? "所選模型：Carbon 高" : null),
      cloneNode: () => ({
        textContent: "Carbon High",
        querySelectorAll: (sel: string) =>
          sel === "bdi" ? [{ textContent: "Carbon" }, { textContent: "High" }] : [],
      }),
    };
    expect(extractModelTriggerName(triggerWithBdi)).toBe("Carbon");

    // Trailing or leading "New" / "全新" badge never becomes the extracted model name
    const { extractModelOptionMeta } = await import("./index");
    const taskTrailingBadgeEl: any = {
      textContent: "check_small\n全天候貼心協助\n氦\n全新",
      innerText: "check_small\n全天候貼心協助\n氦\n全新",
      dataset: { testId: "bard-mode-option-policy-mode:MODE_PICKER_HOST_REMY:MODE_CATEGORY_FAST" },
      disabled: false,
      getAttribute: (k: string) =>
        k === "data-test-id" ? "bard-mode-option-policy-mode:MODE_PICKER_HOST_REMY:MODE_CATEGORY_FAST" : null,
      hasAttribute: () => false,
    };
    expect(extractModelOptionMeta(taskTrailingBadgeEl, "")).toEqual({
      name: "氦",
      hint: "全天候貼心協助",
    });

    const chatLeadingBadgeEl: any = {
      textContent: "New\nHelium\nEveryday help",
      innerText: "New\nHelium\nEveryday help",
      dataset: { testId: "bard-mode-option-fast" },
      disabled: false,
      getAttribute: (k: string) => (k === "data-test-id" ? "bard-mode-option-fast" : null),
      hasAttribute: () => false,
    };
    expect(extractModelOptionMeta(chatLeadingBadgeEl, "")).toEqual({
      name: "Helium",
      hint: "Everyday help",
    });
  });

  test("extractModelOptionMeta & sanitizeModelCatalog resolve Island UI unchecked tier-first rows and checked SVG sibling spans without merging Code & complex workCarbon", async () => {
    const { extractModelOptionMeta, sanitizeModelCatalog, repairSavedModelLabel } = await import("./index");

    const mkText = (t: string) => ({ nodeType: 3, textContent: t });
    const mkSpan = (text: string, noise = false) => ({
      nodeType: 1,
      tagName: "SPAN",
      hidden: false,
      hasAttribute: () => false,
      getAttribute: () => "",
      matches: () => noise,
      textContent: text,
      childNodes: [mkText(text)],
    });

    // Unchecked Island [role="menuitemradio"] without data-test-id: "Everyday help" + "Helium"
    const uncheckedHelium: any = {
      nodeType: 1,
      tagName: "DIV",
      dataset: {},
      textContent: "Everyday helpHelium",
      innerText: "Everyday help\nHelium",
      getAttribute: () => null,
      hasAttribute: () => false,
      childNodes: [mkSpan("Everyday help"), mkSpan("Helium")],
    };
    expect(extractModelOptionMeta(uncheckedHelium, "Carbon")).toEqual({
      name: "Helium",
      hint: "Everyday help",
    });

    // Unchecked Island [role="menuitemradio"] without data-test-id: "Deeper analysis" + "Neon"
    const uncheckedNeon: any = {
      nodeType: 1,
      tagName: "DIV",
      dataset: {},
      textContent: "Deeper analysisNeon",
      innerText: "Deeper analysis\nNeon",
      getAttribute: () => null,
      hasAttribute: () => false,
      childNodes: [mkSpan("Deeper analysis"), mkSpan("Neon")],
    };
    expect(extractModelOptionMeta(uncheckedNeon, "Carbon")).toEqual({
      name: "Neon",
      hint: "Deeper analysis",
    });

    // Checked Island [role="menuitemradio"] with <svg> checkmark + adjacent <span>Code & complex work</span><span>Carbon</span>
    const checkedCarbon: any = {
      nodeType: 1,
      tagName: "DIV",
      dataset: {},
      textContent: "Code & complex workCarbon",
      innerText: "Code & complex work\nCarbon",
      getAttribute: (k: string) => (k === "aria-checked" ? "true" : null),
      hasAttribute: () => false,
      querySelector: () => ({}),
      childNodes: [mkSpan("", true), mkSpan("Code & complex work"), mkSpan("Carbon")],
    };
    expect(extractModelOptionMeta(checkedCarbon, "Carbon")).toEqual({
      name: "Carbon",
      hint: "Code & complex work",
    });

    // Auto row keeps "Auto" as primary name
    const autoOpt: any = {
      nodeType: 1,
      tagName: "DIV",
      dataset: {},
      textContent: "Auto\nAdapts to your needs",
      innerText: "Auto\nAdapts to your needs",
      getAttribute: () => null,
      hasAttribute: () => false,
      childNodes: [mkSpan("Auto"), mkSpan("Adapts to your needs")],
    };
    expect(extractModelOptionMeta(autoOpt, "Carbon")).toEqual({
      name: "Auto",
      hint: "Adapts to your needs",
    });

    // Self-heal persisted polluted catalog from earlier builds
    const repaired = sanitizeModelCatalog([
      { id: "everyday-help", name: "Everyday help", hint: "Helium" },
      { id: "deeper-analysis", name: "Deeper analysis", hint: "Neon" },
      { id: "code-complex-workcarbon", name: "Code & complex workCarbon", hint: "" },
    ]);
    expect(repaired.changed).toBe(true);
    expect(repaired.needsRefresh).toBe(false);
    expect(repaired.modes).toEqual([
      { id: "helium", name: "Helium", hint: "Everyday help" },
      { id: "neon", name: "Neon", hint: "Deeper analysis" },
      { id: "carbon", name: "Carbon", hint: "Code & complex work" },
    ]);

    expect(repairSavedModelLabel("Code & complex workCarbon", repaired.modes)).toBe("Carbon");
    expect(repairSavedModelLabel("Everyday help", repaired.modes)).toBe("Helium");
  });
});
