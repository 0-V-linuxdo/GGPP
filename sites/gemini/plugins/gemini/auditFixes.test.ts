import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classString, eventElement, isEditable } from "../../../../src/lib/dom";
import { hasLiveSteerOrPendingContinuation } from "./generationState";
import { elementHasUserPromptContent, isActionableSendButton } from "./index";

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

  test("#ggpp-layer establishes ordered z-index tiers so modals and menus always sit above BetterQueue", () => {
    const uiCss = readFileSync(resolve(PLUGINS, "ui/ui.css"), "utf8");
    const flyoutSrc = readFileSync(resolve(PLUGINS, "menus/nativeFlyout.ts"), "utf8");
    const queueSrc = readFileSync(resolve(PLUGINS, "betterQueue/index.ts"), "utf8");

    expect(queueSrc).toMatch(/\.ggpp-q\s*\{[^}]*z-index:\s*10;/);
    expect(queueSrc).not.toContain("pointercancel");
    expect(uiCss).toMatch(/#ggpp-layer\s+\.ggpp-toasts\s*\{[^}]*z-index:\s*20;/);
    expect(uiCss).toMatch(/\.ggpp-backdrop\s*\{[^}]*z-index:\s*30;/);
    expect(uiCss).toMatch(/\.ggpp-menu\s*\{[^}]*z-index:\s*40;/);
    expect(flyoutSrc).toMatch(/#ggpp-layer\s+\.\$\{NATIVE_FLYOUT_CLASS\}\s*\{[^}]*z-index:\s*45;/);
  });

  test("CustomInstructions polls actionable send button asynchronously and AutoRetry scopes RETRY to the latest turn", () => {
    const ciSrc = readFileSync(resolve(PLUGINS, "customInstructions/index.ts"), "utf8");
    const arSrc = readFileSync(resolve(PLUGINS, "autoRetry/index.ts"), "utf8");

    expect(ciSrc).toContain("while (Date.now() < end && !isActionableSendButton(gemini.sendButton()))");
    expect(ciSrc).not.toContain("}, 60);");
    expect(arSrc).not.toContain("gemini.qa(RETRY).pop()");
  });
});
