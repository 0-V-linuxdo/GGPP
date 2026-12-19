import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isEditorOrSilentMaskNode, isStreamingOrEditorNode } from "../../../../src/lib/dom";
import { hasRelevantConnectorMutation } from "../autoConnectConnector";
import { cleanerCss } from "../cleaner";
import { NO_SHARE_LINK_CSS } from "../noShareLink";

const PLUGINS_DIR = resolve(import.meta.dir, "..");

function makeChain(specs: Array<{ tag: string; id?: string; classes?: string[]; attrs?: Record<string, string> }>) {
  let parent: any = null;
  for (const spec of specs) {
    const classSet = new Set(spec.classes ?? []);
    const attrs = spec.attrs ?? {};
    const node: any = {
      nodeType: 1,
      id: spec.id ?? "",
      localName: spec.tag.toLowerCase(),
      tagName: spec.tag.toUpperCase(),
      parentElement: parent,
      classList: {
        contains: (c: string) => classSet.has(c),
      },
      hasAttribute: (k: string) => Object.prototype.hasOwnProperty.call(attrs, k),
      getAttribute: (k: string) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
    };
    parent = node;
  }
  return parent;
}

describe("v0.2.204 Blink RecalcStyle, layout batching & streaming MutationObserver optimizations", () => {
  test("isEditorOrSilentMaskNode and isStreamingOrEditorNode fast-reject streaming Markdown and composer input trees", () => {
    const lexicalSpan = makeChain([
      { tag: "div", attrs: { "data-chat-composer-dock": "1" } },
      { tag: "div", attrs: { "data-lexical-editor": "true" } },
      { tag: "p" },
      { tag: "span" },
    ]);
    expect(isEditorOrSilentMaskNode(lexicalSpan)).toBe(true);
    expect(isStreamingOrEditorNode(lexicalSpan)).toBe(true);

    const streamedCode = makeChain([
      { tag: "div", attrs: { "data-test-id": "model-response" } },
      { tag: "message-content" },
      { tag: "div", classes: ["markdown"] },
      { tag: "p" },
      { tag: "code" },
    ]);
    expect(isEditorOrSilentMaskNode(streamedCode)).toBe(false);
    expect(isStreamingOrEditorNode(streamedCode)).toBe(true);

    const ggppLayerToast = makeChain([
      { tag: "div", id: "ggpp-layer" },
      { tag: "div", classes: ["ggpp-toast"] },
    ]);
    expect(isStreamingOrEditorNode(ggppLayerToast)).toBe(true);

    const menuPortalItem = makeChain([
      { tag: "div", classes: ["cdk-overlay-container"] },
      { tag: "div", classes: ["cdk-overlay-pane"] },
      { tag: "div", attrs: { role: "menu" } },
      { tag: "button", attrs: { role: "menuitem" } },
    ]);
    expect(isEditorOrSilentMaskNode(menuPortalItem)).toBe(false);
    expect(isStreamingOrEditorNode(menuPortalItem)).toBe(false);
  });

  test("hasRelevantConnectorMutation ignores plain streaming Markdown tokens while catching inline Continue buttons", () => {
    const markdownTarget = {
      closest: (sel: string) => (sel.includes(".markdown") ? {} : null),
    } as unknown as Element;
    const plainSpan = {
      nodeType: 1,
      matches: () => false,
      querySelector: () => null,
    } as unknown as Node;
    expect(hasRelevantConnectorMutation([{ type: "childList", target: markdownTarget, addedNodes: [plainSpan] }])).toBe(
      false,
    );

    const inlineContinueCard = {
      nodeType: 1,
      matches: () => false,
      querySelector: (sel: string) => (sel.includes("button") ? ({} as Element) : null),
    } as unknown as Node;
    expect(
      hasRelevantConnectorMutation([{ type: "childList", target: markdownTarget, addedNodes: [inlineContinueCard] }]),
    ).toBe(true);
  });

  test("CSS stylesheets anchor :has() selectors away from bare universal subjects and scope menu/zero-state rules", () => {
    const bmSrc = readFileSync(resolve(PLUGINS_DIR, "betterMentions/index.ts"), "utf8");
    expect(bmSrc).not.toMatch(/^\s*:has\(/m);
    expect(bmSrc).toContain(':is([role="menuitem"], [role="option"], .at-mentions-v2-item):has(> .ggpp-bm-actions)');

    const smcSrc = readFileSync(resolve(PLUGINS_DIR, "settingsMenuCleaner/index.ts"), "utf8");
    expect(smcSrc).toContain(
      ':is(.cdk-overlay-container, .cdk-overlay-popover, [data-base-ui-portal], [data-floating-ui-portal], .desktop-settings-menu, [role="menu"], gem-menu) :is(div, span, li)',
    );

    expect(NO_SHARE_LINK_CSS).toContain(
      ":is(.cdk-overlay-container, .cdk-overlay-popover, [data-base-ui-portal], [data-floating-ui-portal], [role='menu'], gem-menu, .mat-mdc-menu-panel) :is(div, span, li)",
    );

    const allCleanerCss = cleanerCss({
      hideUpgrade: true,
      hidePromoGreeting: true,
      hideGetApp: true,
      hideBanners: true,
      hideLockedModels: true,
    })[0];
    expect(allCleanerCss).toContain("top-bar-actions, header");
    expect(allCleanerCss).toContain(".cdk-overlay-container, .cdk-overlay-popover");

    const clsSrc = readFileSync(resolve(PLUGINS_DIR, "chatListStatus/index.ts"), "utf8");
    expect(clsSrc).toContain('[data-ggpp-cls-active="1"]:has(circular-progress');

    const haeSrc = readFileSync(resolve(PLUGINS_DIR, "hideAgentEntry/index.ts"), "utf8");
    expect(haeSrc).toContain('styleEl.media = active ? "all" : "not all"');

    const nsSrc = readFileSync(resolve(PLUGINS_DIR, "noStarters/index.ts"), "utf8");
    expect(nsSrc).toContain('styleEl.media = active ? "all" : "not all"');
  });
});
