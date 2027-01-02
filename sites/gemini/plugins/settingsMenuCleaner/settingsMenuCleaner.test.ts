import { describe, expect, test } from "bun:test";
import {
  findEmptySectionHeaderIndices,
  isProtectedGgppRow,
  isSettingsMenuPanel,
  matchBuiltInSettingsItem,
  normalizeSettingsItemLabel,
  SETTINGS_MENU_ITEMS,
  shouldHideSettingsItem,
} from "./rules";

describe("settingsMenuCleaner rules", () => {
  test("matches all built-in Gemini Settings popup items in English and Chinese", () => {
    const cases: [string, string][] = [
      ["Usage limits", "hideUsageLimits"],
      ["使用限额", "hideUsageLimits"],
      ["用量限制", "hideUsageLimits"],
      ["Manage subscription", "hideManageSubscription"],
      ["Open agent on start", "hideOpenAgentOnStart"],
      ["Personal Intelligence", "hidePersonalIntelligence"],
      ["個人化智慧服務", "hidePersonalIntelligence"],
      ["Avatar", "hideAvatar"],
      ["Gems", "hideGems"],
      ["Skills", "hideGems"],
      ["技能", "hideGems"],
      ["Theme", "hideTheme"],
      ["Task settings", "hideTaskSettings"],
      ["Browser", "hideBrowser"],
      ["Channels", "hideChannels"],
      ["Messaging channels", "hideChannels"],
      ["訊息管道", "hideChannels"],
      ["消息渠道", "hideChannels"],
      ["Cart and orders", "hideCartAndOrders"],
      ["Media watermark", "hideMediaWatermark"],
      ["Developer Mode", "hideDeveloperMode"],
      ["Keyboard shortcuts ⌘/", "hideKeyboardShortcuts"],
      ["Import memory to Gemini", "hideImportMemory"],
      ["將個人化記憶匯入 Gemini", "hideImportMemory"],
      ["Your public links", "hidePublicLinks"],
      ["Shared links", "hidePublicLinks"],
      ["你的公開連結", "hidePublicLinks"],
      ["共用連結", "hidePublicLinks"],
      ["Send feedback", "hideSendFeedback"],
      ["提供意見", "hideSendFeedback"],
      ["Help", "hideHelp"],
      ["Location", "hideLocation"],
      ["位置", "hideLocation"],
      ["Gemini History", "hideGeminiHistory"],
      ["Gemini 記錄", "hideGeminiHistory"],
    ];

    for (const [label, expectedKey] of cases) {
      const hit = matchBuiltInSettingsItem(label);
      expect(hit?.key).toBe(expectedKey);
    }
    expect(SETTINGS_MENU_ITEMS.length).toBe(20);
    // Locale-agnostic data-test-id fallback for non-EN/ZH locales
    expect(matchBuiltInSettingsItem("Activité", { testId: "desktop-bard-activity-control" })?.key).toBe("hideGeminiHistory");
    expect(matchBuiltInSettingsItem("Canaux", { testId: "desktop-channels-settings-button" })?.key).toBe("hideChannels");
    expect(matchBuiltInSettingsItem("Ouvrir l'agent", { testId: "open-agent-on-start-toggle" })?.key).toBe("hideOpenAgentOnStart");
  });

  test("normalizeSettingsItemLabel strips keyboard shortcut suffixes", () => {
    expect(normalizeSettingsItemLabel("Keyboard shortcuts   ⌘/")).toBe("Keyboard shortcuts");
    expect(normalizeSettingsItemLabel("Keyboard shortcuts Ctrl+/")).toBe("Keyboard shortcuts");
  });

  test("never hides GG++ even if listed in customHidden", () => {
    const enabled = new Set<string>(["hideLocation"]);
    const custom = new Set<string>(["gg++", "custom experimental"]);

    expect(shouldHideSettingsItem("GG++", enabled, custom)).toBe(false);
    expect(shouldHideSettingsItem("Location", enabled, custom)).toBe(true);
    expect(shouldHideSettingsItem("Custom Experimental", enabled, custom)).toBe(true);
    expect(shouldHideSettingsItem("Theme", enabled, custom)).toBe(false);
    expect(isProtectedGgppRow({}, "GG++")).toBe(true);
    expect(isProtectedGgppRow({ classList: { contains: (c) => c === "ggpp-native-item" } }, "Location")).toBe(true);
  });

  test("isSettingsMenuPanel identifies Settings popup and rejects GG++ flyouts / unrelated menus", () => {
    expect(
      isSettingsMenuPanel({
        className: "mat-mdc-menu-panel desktop-settings-menu",
        textContent: "Theme",
        closest: () => null,
      }),
    ).toBe(true);

    expect(
      isSettingsMenuPanel({
        className: "mat-mdc-menu-panel",
        textContent: "Usage limits Manage subscription Preferences Theme Data & privacy Location",
        closest: () => null,
      }),
    ).toBe(true);

    // Nested Theme submenu only has Light / Dark / System
    expect(
      isSettingsMenuPanel({
        className: "mat-mdc-menu-panel",
        textContent: "System Light Dark",
        closest: () => null,
      }),
    ).toBe(false);

    // GG++ flyout
    expect(
      isSettingsMenuPanel({
        className: "mat-mdc-menu-panel ggpp-native-flyout",
        textContent: "Preferences Data & privacy",
        closest: () => ({}),
      }),
    ).toBe(false);
  });

  test("findEmptySectionHeaderIndices hides section headers when all items under them are hidden", () => {
    const entries = [
      { kind: "item" as const, hidden: false }, // Usage limits
      { kind: "header" as const }, // Preferences (idx 1)
      { kind: "item" as const, hidden: true },
      { kind: "item" as const, hidden: true },
      { kind: "header" as const }, // Data & privacy (idx 4)
      { kind: "item" as const, hidden: true },
      { kind: "item" as const, hidden: false }, // Gemini History visible
    ];
    const empty = findEmptySectionHeaderIndices(entries);
    expect(empty.has(1)).toBe(true);
    expect(empty.has(4)).toBe(false);
  });
});

describe("settingsMenuCleaner keyboard navigation skips hidden items", () => {
  test("collectVisibleSettingsRows excludes .ggpp-smc-hidden and stepVisibleSettingsIndex wraps cleanly", async () => {
    const { collectVisibleSettingsRows, stepVisibleSettingsIndex } = await import("./index");
    const makeRow = (hiddenClass: boolean, hiddenAttr = false) => ({
      hidden: hiddenAttr,
      style: { display: "" },
      classList: { contains: (c: string) => hiddenClass && c === "ggpp-smc-hidden" },
      closest: () => null,
    });
    const r1 = makeRow(false);
    const r2 = makeRow(true);
    const r3 = makeRow(false);
    const fakePanel = { querySelectorAll: () => [r1, r2, r3] } as unknown as ParentNode;

    expect(collectVisibleSettingsRows(fakePanel)).toEqual([r1 as unknown as HTMLElement, r3 as unknown as HTMLElement]);
    expect(stepVisibleSettingsIndex(0, 2, "ArrowDown")).toBe(1);
    expect(stepVisibleSettingsIndex(1, 2, "ArrowDown")).toBe(0);
    expect(stepVisibleSettingsIndex(0, 2, "ArrowUp")).toBe(1);

    // Also exclude rows marked only via data-ggpp-smc-hidden="1" (when React reconciles className).
    const rAttrHidden = {
      hidden: false,
      style: { display: "" },
      classList: { contains: () => false },
      getAttribute: (k: string) => (k === "data-ggpp-smc-hidden" ? "1" : null),
      closest: () => null,
    };
    const attrPanel = { querySelectorAll: () => [r1, rAttrHidden, r3] } as unknown as ParentNode;
    expect(collectVisibleSettingsRows(attrPanel)).toEqual([r1 as unknown as HTMLElement, r3 as unknown as HTMLElement]);
  });

  test("isSettingsMenuPanel rejects [role='menu'] inside Island #at-mentions-v2-panel", () => {
    const panel = {
      tagName: "DIV",
      className: "",
      textContent: "Preferences Personal intelligence Keyboard shortcuts",
      closest: (sel: string) => (sel.includes("#at-mentions-v2-panel") ? {} : null),
    };
    expect(isSettingsMenuPanel(panel)).toBe(false);
  });

  test("extractRowText recovers Island UI aria-hidden visual wrappers via aria-label and non-icon fallback", async () => {
    const { extractRowText } = await import("./index");
    const makeIslandRow = (ariaLabel: string | null, innerText: string) => {
      let strippedHidden = false;
      const makeClone = () => ({
        querySelectorAll: (sel: string) => {
          if (sel.includes("[aria-hidden='true']")) {
            return [{ remove: () => { strippedHidden = true; } }];
          }
          return [];
        },
        get textContent() {
          return strippedHidden ? "" : innerText;
        },
      });
      return {
        querySelector: () => null,
        getAttribute: (k: string) => (k === "aria-label" ? ariaLabel : null),
        cloneNode: () => {
          strippedHidden = false;
          return makeClone();
        },
      } as unknown as Element;
    };

    expect(extractRowText(makeIslandRow("Usage limits", "Usage limits"))).toBe("Usage limits");
    expect(extractRowText(makeIslandRow(null, "Personal intelligence"))).toBe("Personal intelligence");
  });

  test("detectRowTrailingKind distinguishes switch, shortcut, trailing icon, and plain rows across Legacy & Island UI", async () => {
    const { detectRowTrailingKind, extractRowText } = await import("./index");
    const makeMockRow = (opts: {
      role?: string;
      classes?: string[];
      attrs?: Record<string, string>;
      matchedSelectors?: string[];
      text?: string;
    }) =>
      ({
        getAttribute: (k: string) => {
          if (k === "role") return opts.role ?? null;
          return opts.attrs?.[k] ?? null;
        },
        hasAttribute: (k: string) => Boolean(opts.attrs && k in opts.attrs),
        classList: { contains: (c: string) => Boolean(opts.classes?.includes(c)) },
        querySelector: (sel: string) =>
          opts.matchedSelectors?.some((token) => sel.includes(token)) ? ({ closest: () => null } as unknown as Element) : null,
        textContent: opts.text ?? "",
      }) as unknown as Element;

    expect(
      detectRowTrailingKind(
        makeMockRow({
          role: "menuitemcheckbox",
          classes: ["p42-settings-toggle-item"],
          attrs: { "aria-checked": "false" },
          matchedSelectors: ["mat-slide-toggle"],
          text: "Open agent on start",
        }),
      ),
    ).toBe("switch");

    expect(
      detectRowTrailingKind(
        makeMockRow({
          role: "menuitem",
          matchedSelectors: ["[data-checked]"],
          text: "Open agent on start",
        }),
      ),
    ).toBe("switch");

    expect(
      detectRowTrailingKind(
        makeMockRow({
          role: "menuitem",
          matchedSelectors: [".shortcut-hint"],
          text: "Keyboard shortcuts ⌘/",
        }),
      ),
    ).toBe("shortcut");

    expect(
      detectRowTrailingKind(
        makeMockRow({
          role: "menuitem",
          attrs: { "aria-haspopup": "menu" },
          matchedSelectors: [".gem-menu-item-trailing-icon"],
          text: "Media watermark",
        }),
      ),
    ).toBe("icon");

    expect(
      detectRowTrailingKind(
        makeMockRow({
          role: "menuitem",
          text: "Usage limits",
        }),
      ),
    ).toBe("none");

    let removedSwitchNoise = false;
    const switchRow = {
      querySelector: (sel: string) => {
        if (sel.includes(":not(.mdc-label)")) return null;
        return { textContent: "Off" };
      },
      getAttribute: () => null,
      cloneNode: () => ({
        querySelectorAll: (sel: string) =>
          sel.includes("mat-slide-toggle")
            ? [{ remove: () => { removedSwitchNoise = true; } }]
            : [],
        get textContent() {
          return removedSwitchNoise ? "Open agent on start" : "Open agent on start Off";
        },
      }),
    } as unknown as Element;
    expect(extractRowText(switchRow)).toBe("Open agent on start");
  });
});
