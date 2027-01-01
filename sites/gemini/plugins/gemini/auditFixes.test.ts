import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classString, eventElement, isEditable } from "../../../../src/lib/dom";
import { hasLiveSteerOrPendingContinuation } from "./generationState";
import { elementHasUserPromptContent, extractEditorText, isActionableSendButton } from "./index";

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGINS = resolve(HERE, "..");

describe("v0.2.92 cross-plugin audit fixes", () => {
  test("eventElement, classString, and isEditable handle Text nodes, SVGAnimatedString, and contenteditable descendants", () => {
    const editorHost = {
      isContentEditable: true,
      tagName: "DIV",
      closest: (sel: string) => (sel.includes("contenteditable") ? editorHost : null),
    };
    const chipSvg = {
      tagName: "svg",
      className: { baseVal: "conversation-pin-icon chip-svg" },
      parentElement: editorHost,
      closest: (sel: string) => editorHost.closest(sel),
      getAttribute: (name: string) => (name === "class" ? "conversation-pin-icon chip-svg" : null),
    };
    const textNode = {
      nodeType: 3,
      parentElement: chipSvg,
    };

    expect(eventElement(textNode as unknown as EventTarget)).toBe(chipSvg as unknown as HTMLElement);
    expect(eventElement(null)).toBeNull();
    expect(classString(chipSvg)).toBe("conversation-pin-icon chip-svg");
    expect(isEditable(textNode as unknown as EventTarget)).toBe(true);
    expect(isEditable(chipSvg as unknown as EventTarget)).toBe(true);
  });

  test("isActionableSendButton rejects disabled properties, disabled ancestors, and stop icons", () => {
    expect(
      isActionableSendButton({
        disabled: true,
        getAttribute: () => "Send message",
      }),
    ).toBe(false);

    expect(
      isActionableSendButton({
        closest: (sel: string) => (sel.includes("aria-disabled") ? {} : null),
        getAttribute: () => "Send message",
      }),
    ).toBe(false);

    expect(
      isActionableSendButton({
        closest: () => null,
        querySelector: (sel: string) => (sel.includes("stop") ? {} : null),
        getAttribute: () => "",
      }),
    ).toBe(false);

    expect(
      isActionableSendButton({
        disabled: false,
        closest: () => null,
        querySelector: () => null,
        getAttribute: (n: string) => (n === "aria-label" ? "Steer" : null),
      }),
    ).toBe(true);
  });

  test("hasLiveSteerOrPendingContinuation stays true during Task live Steer and empty subagent continuation containers", () => {
    const steerBtn = {
      isConnected: true,
      getBoundingClientRect: () => ({ width: 32, height: 32 }),
    };
    const unfinishedResp = {
      querySelector: () => null,
      textContent: "Working on files...",
    };
    const rootWithSteer = {
      querySelectorAll: (sel: string) => {
        if (sel === "model-response") return [unfinishedResp];
        if (sel.includes("Steer")) return [steerBtn];
        return [];
      },
    };
    expect(hasLiveSteerOrPendingContinuation(rootWithSteer as unknown as ParentNode)).toBe(true);

    const finishedResp = {
      querySelector: (sel: string) => (sel === "message-actions" ? {} : null),
      textContent: "Done",
    };
    const emptySubagentUser = {
      querySelector: () => null,
      querySelectorAll: () => [{ children: { length: 0 } }],
    };
    const turn1 = {
      querySelectorAll: () => [],
    };
    const turn2 = {
      querySelectorAll: (sel: string) => {
        if (sel === "user-query") return [emptySubagentUser];
        if (sel === "model-response") return [];
        return [];
      },
    };
    const rootWithPendingSubagentTurn = {
      querySelectorAll: (sel: string) => {
        if (sel === "model-response") return [finishedResp];
        if (sel === ".conversation-container") return [turn1, turn2];
        return [];
      },
    };
    expect(
      hasLiveSteerOrPendingContinuation(rootWithPendingSubagentTurn as unknown as ParentNode, {
        hasPromptContent: (u) => elementHasUserPromptContent(u, ""),
      }),
    ).toBe(true);
  });

  test("#ggpp-layer uses position: static (no stacking-context trap) and establishes a strict monotonic root z-index hierarchy", () => {
    const uiCss = readFileSync(resolve(PLUGINS, "ui/ui.css"), "utf8");
    const flyoutSrc = readFileSync(resolve(PLUGINS, "menus/nativeFlyout.ts"), "utf8");
    const queueSrc = readFileSync(resolve(PLUGINS, "betterQueue/index.ts"), "utf8");
    const ihSrc = readFileSync(resolve(PLUGINS, "inputHistory/index.ts"), "utf8");
    const navSrc = readFileSync(resolve(PLUGINS, "betterNavigator/index.ts"), "utf8");
    const ctSrc = readFileSync(resolve(PLUGINS, "completeToast/index.ts"), "utf8");
    const starsSrc = readFileSync(resolve(PLUGINS, "messageStars/index.ts"), "utf8");
    const emSrc = readFileSync(resolve(PLUGINS, "editMentions/index.ts"), "utf8");
    const clsSrc = readFileSync(resolve(PLUGINS, "chatListStatus/index.ts"), "utf8");
    const rtSrc = readFileSync(resolve(PLUGINS, "recentTopics/index.ts"), "utf8");
    const udSrc = readFileSync(resolve(PLUGINS, "usageDisplay/index.ts"), "utf8");
    const acSrc = readFileSync(resolve(PLUGINS, "autoConnectors/index.ts"), "utf8");

    // #ggpp-layer must NOT trap children in a stacking context (even under custom themes)
    expect(uiCss).toMatch(/#ggpp-layer\s*\{[^}]*position:\s*static\s*!important;[^}]*z-index:\s*auto\s*!important;[^}]*isolation:\s*auto\s*!important;/);
    expect(uiCss).not.toMatch(/#ggpp-layer\s*\{[^}]*z-index:\s*2147483000/);

    // Native BaseUI/FloatingUI portals must never create a level-0 stacking-context trap and native tooltips must sit at 50000
    expect(uiCss).toMatch(
      /:is\(\[data-base-ui-portal\],\s*\[data-floating-ui-portal\]\):not\(\[data-ggpp-cls-portal\]\)\s*\{[^}]*position:\s*static\s*!important;[^}]*z-index:\s*auto\s*!important;[^}]*isolation:\s*auto\s*!important;/,
    );
    expect(uiCss).toContain("--x9bx1oe: 50000;");
    expect(uiCss).toMatch(/:has\(>\s*\[role="tooltip"\]\)[\s\S]*?z-index:\s*50000\s*!important;/);
    expect(uiCss).toMatch(/body\s*>\s*:where\(\.cdk-overlay-container\)\s*\{[^}]*z-index:\s*1000;/);

    // Composer-adjacent overlays sit just above Gemini composer chrome (1..2) and yield to all native floating layers (5..50000+)
    expect(queueSrc).toMatch(/\.ggpp-q\s*\{[^}]*z-index:\s*3;/);
    expect(queueSrc).not.toContain("pointercancel");
    expect(ihSrc).toMatch(/\.ggpp-ih-hud\s*\{[^}]*z-index:\s*4;/);
    expect(navSrc).toMatch(/z-index:\s*900;/);

    // Persistent top-right completeToast reserves bottom clearance for bottom-right update/action toasts and yields to open modals/snackbars
    expect(ctSrc).toMatch(
      /\.ggpp-ct-stack\s*\{[^}]*z-index:\s*2147482500;[^}]*max-height:\s*calc\(100vh\s*-\s*9\.5rem(?:\s*-\s*var\(--ggpp-notify-stack-offset,\s*0px\))?\);/,
    );
    expect(ctSrc).toContain("body.ggpp-snackbar-open");
    const geminiCoreSrc = readFileSync(resolve(PLUGINS, "gemini/index.ts"), "utf8");
    expect(geminiCoreSrc).toContain("[data-luminous-snackbar-content]");

    // High-tier GG++ modals, menus, toasts, hover previews, and tooltips follow a strict monotonic ladder
    expect(uiCss).toMatch(/\.ggpp-backdrop\s*\{[^}]*z-index:\s*2147483030;/);
    expect(uiCss).toMatch(/\.ggpp-menu\s*\{[^}]*z-index:\s*2147483040;/);
    expect(starsSrc).toMatch(/\.ggpp-stars-list\s*\{[^}]*z-index:\s*2147483041;/);
    expect(emSrc).toMatch(/\.ggpp-em-popup\s*\{[^}]*z-index:\s*2147483042;/);
    expect(flyoutSrc).toMatch(/#ggpp-layer\s+\.\$\{NATIVE_FLYOUT_CLASS\}\s*\{[^}]*z-index:\s*2147483045;/);
    expect(clsSrc).toMatch(/\.ggpp-cls-native-menu\s*\{[^}]*z-index:\s*2147483046;/);
    expect(rtSrc).toMatch(/\.ggpp-rt-overlay\s*\{[^}]*z-index:\s*2147483100;/);
    expect(uiCss).toMatch(
      /#ggpp-layer\s+\.ggpp-toasts\s*\{[^}]*z-index:\s*2147483150;[^}]*bottom:\s*calc\(16px\s*\+\s*var\(--ggpp-notify-stack-offset,\s*0px\)\);/,
    );
    expect(udSrc).toContain("z-index:2147483200");
    expect(acSrc).toContain("z-index: 2147483200;");
    expect(uiCss).toMatch(/#ggpp-layer\s+\.ggpp-mat-tooltip\s*\{[^}]*z-index:\s*2147483300;/);

    // Anti-regression gates for all 9 global floating-UI / containing-block / dismissal classes:
    // 1) @layer base must NEVER contain !important on z-index/position/pointer-events (CSS cascade layer inversion guard)
    const layerBaseBlock = uiCss.match(/@layer\s+base\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(layerBaseBlock.length).toBeGreaterThan(0);
    expect(layerBaseBlock).not.toContain("!important");

    // 2) Full portal stacking-context neutralization (opacity/clip-path/mask/mix-blend-mode/perspective/container-type)
    expect(uiCss).toMatch(/#ggpp-layer\s*\{[^}]*clip-path:\s*none\s*!important;[^}]*perspective:\s*none\s*!important;[^}]*container-type:\s*normal\s*!important;/);
    expect(uiCss).toMatch(
      /:is\(\[data-base-ui-portal\],\s*\[data-floating-ui-portal\]\):not\(\[data-ggpp-cls-portal\]\)\s*\{[^}]*opacity:\s*1\s*!important;[^}]*clip-path:\s*none\s*!important;[^}]*perspective:\s*none\s*!important;/,
    );

    // 3) BetterComposer backdrop-filter must ONLY appear on ::before pseudo-element (never on form / .input-area host)
    const bcSrc = readFileSync(resolve(PLUGINS, "betterComposer/index.ts"), "utf8");
    expect(bcSrc).toContain("form::before");
    expect(bcSrc).toContain('form:has([role="tooltip"], [data-morph-tooltip])');
    expect(bcSrc).not.toMatch(/\[data-chat-composer-dock\]\s+form\s*\{[^}]*backdrop-filter:/);

    // 4) Update-UI notification container must allow pointer pass-through on empty stack tracks
    const patchUpdateSrc = readFileSync(resolve(HERE, "../../../../scripts/patch-update-ui.mjs"), "utf8");
    expect(patchUpdateSrc).toContain("pointer-events: none !important;");
  });

  test("CustomInstructions polls actionable send button asynchronously and AutoRetry scopes RETRY to the latest turn", () => {
    const ciSrc = readFileSync(resolve(PLUGINS, "customInstructions/index.ts"), "utf8");
    const arSrc = readFileSync(resolve(PLUGINS, "autoRetry/index.ts"), "utf8");

    expect(ciSrc).toContain("while (Date.now() < end && !isActionableSendButton(gemini.sendButton()))");
    expect(ciSrc).not.toContain("}, 60);");
    expect(arSrc).not.toContain("gemini.qa(RETRY).pop()");
  });

  test("collapsed sidenav rules gate on data-ggpp-sidenav-collapsed rather than side-navigation-content.rail", () => {
    const settingsCss = readFileSync(resolve(PLUGINS, "settings/settings.css"), "utf8");
    const csiSrc = readFileSync(resolve(PLUGINS, "customSidebarIdentity/index.ts"), "utf8");
    const tooltipSrc = readFileSync(resolve(PLUGINS, "ui/nativeTooltip.ts"), "utf8");

    expect(settingsCss).not.toContain("side-navigation-content.rail");
    expect(csiSrc).not.toContain("side-navigation-content.rail");
    expect(tooltipSrc).not.toContain("side-navigation-content.rail");

    expect(settingsCss).toContain(
      ".mavatar-settings-button-wrapper:has(.ggpp-sidenav-settings) { display: inline-flex; flex-direction: row; flex-wrap: nowrap; align-items: center; gap: 2px; }",
    );
    expect(settingsCss).toContain(
      'side-navigation-content[data-ggpp-sidenav-collapsed="1"] .mavatar-settings-button-wrapper:has(.ggpp-sidenav-settings) { flex-direction: column; gap: 2px; }',
    );
    expect(csiSrc).toContain(
      'side-navigation-content[data-ggpp-sidenav-collapsed="1"] sidenav-mavatar-footer .mavatar-container',
    );
    expect(settingsCss).toContain("side-navigation-content .bottom-gradient { bottom: -2px !important; height: 18px !important; }");
    expect(settingsCss).toContain("side-navigation-content .top-gradient { top: -2px !important; height: 18px !important; }");
  });

  test("extractEditorText preserves exact blank lines from Quill <p>/<p><br></p> without innerText newline inflation", () => {
    const textNode = (text: string) => ({ nodeType: 3, textContent: text });
    const elNode = (tagName: string, childNodes: unknown[] = []) => ({
      nodeType: 1,
      tagName,
      childNodes,
    });

    // Simulate Chromium innerText inflating `<p>A</p><p><br></p><p>B</p>` into 4 blank lines.
    const quillWithOneBlankLine = {
      innerText: "仔细检查,是否存在类似的问题?\n\n\n\n\n一并修正",
      textContent: "仔细检查,是否存在类似的问题?一并修正",
      childNodes: [
        elNode("P", [textNode("仔细检查,是否存在类似的问题?")]),
        elNode("P", [elNode("BR")]),
        elNode("P", [textNode("一并修正")]),
      ],
    };
    expect(extractEditorText(quillWithOneBlankLine as unknown as Element)).toBe(
      "仔细检查,是否存在类似的问题?\n\n一并修正",
    );

    const quillAdjacentLines = {
      innerText: "line1\n\nline2",
      childNodes: [
        elNode("P", [textNode("line1")]),
        elNode("P", [textNode("line2")]),
      ],
    };
    expect(extractEditorText(quillAdjacentLines as unknown as Element)).toBe("line1\nline2");

    const quillEmpty = {
      innerText: "\n",
      childNodes: [elNode("P", [elNode("BR")])],
    };
    expect(extractEditorText(quillEmpty as unknown as Element)).toBe("");

    const quillInlineBr = {
      childNodes: [elNode("P", [textNode("a"), elNode("BR"), textNode("b")])],
    };
    expect(extractEditorText(quillInlineBr as unknown as Element)).toBe("a\nb");

    const quillBlockquote = {
      childNodes: [
        elNode("BLOCKQUOTE", [textNode("quoted line")]),
        elNode("P", [textNode("follow up")]),
      ],
    };
    expect(extractEditorText(quillBlockquote as unknown as Element)).toBe("> quoted line\nfollow up");
  });
});
