import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { isEditorOrSilentMaskNode, isStreamingOrEditorNode } from "../../../../src/lib/dom";
import { buildComposerBottomOffsetCss, buildComposerOpacityCss } from "../betterComposer";
import { cleanerCss } from "../cleaner";
import { hasRelevantConnectorMutation } from "../autoConnectConnector";
import { NO_DICTATION_CSS } from "../noDictation";
import { NO_SHARE_LINK_CSS } from "../noShareLink";
import { NO_STARTERS_CSS } from "../noStarters";
import { buildSlimScrollbarCss } from "../slimScrollbar";
import { buildThinkingPanelCss } from "../thinkingPanel";
import { buildWiderChatCss } from "../widerChat";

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

  test("Issue #3 regression guard: zero broad subtree-invalidating :has() CSS selectors, zero bare-tag :has() CSS hosts, and zero Node/CharacterData prototype wrappers", () => {
    function splitTopLevel(input: string, sep: string): string[] {
      const out: string[] = [];
      let depthParen = 0;
      let depthBracket = 0;
      let quote = "";
      let start = 0;
      for (let i = 0; i < input.length; i++) {
        const ch = input[i];
        if (quote) {
          if (ch === "\\" && i + 1 < input.length) i++;
          else if (ch === quote) quote = "";
          continue;
        }
        if (ch === "'" || ch === '"') quote = ch;
        else if (ch === "(") depthParen++;
        else if (ch === ")") depthParen = Math.max(0, depthParen - 1);
        else if (ch === "[") depthBracket++;
        else if (ch === "]") depthBracket = Math.max(0, depthBracket - 1);
        else if (depthParen === 0 && depthBracket === 0 && ch === sep) {
          out.push(input.slice(start, i));
          start = i + 1;
        }
      }
      out.push(input.slice(start));
      return out;
    }

    function extractSelectorListsFromCss(rawCss: string): string[] {
      const cleaned = rawCss
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\$\{[^}]*\}/g, ".ggpp-interp");
      const selectors: string[] = [];
      const walkBlocks = (chunk: string) => {
        let i = 0;
        while (i < chunk.length) {
          const open = chunk.indexOf("{", i);
          if (open < 0) break;
          const header = chunk.slice(i, open).trim();
          let depth = 1;
          let j = open + 1;
          let quote = "";
          while (j < chunk.length && depth > 0) {
            const c = chunk[j];
            if (quote) {
              if (c === "\\" && j + 1 < chunk.length) j++;
              else if (c === quote) quote = "";
            } else if (c === "'" || c === '"') quote = c;
            else if (c === "{") depth++;
            else if (c === "}") depth--;
            j++;
          }
          const body = chunk.slice(open + 1, j - 1);
          if (/^@(?:media|supports|layer)\b/i.test(header)) {
            walkBlocks(body);
          } else if (!header.startsWith("@") && header.length > 0) {
            for (const sel of splitTopLevel(header, ",")) {
              const s = sel.replace(/\s+/g, " ").trim();
              if (s) selectors.push(s);
            }
          }
          i = j;
        }
      };
      walkBlocks(cleaned);
      return selectors;
    }

    function findInvalidHasSelectors(selectors: readonly string[]): { broad: string[]; bareHost: string[] } {
      const broad: string[] = [];
      const bareHost: string[] = [];
      for (const s of selectors) {
        if (!s.includes(":has(")) continue;
        // 1. Root body:has(...) / html:has(...) invalidates the entire document on DOM mutations
        if (/(?:^|[\s>+~(])(?:body|html)(?:\.[^:\s]+|\[[^\]]+\])*:has\(/i.test(s)) {
          broad.push(s);
          continue;
        }
        // 2. Check combinator + terminal subject after every :has(...) in the selector
        let searchFrom = 0;
        while (true) {
          const hasIdx = s.indexOf(":has(", searchFrom);
          if (hasIdx < 0) break;
          let depth = 1;
          let k = hasIdx + 5;
          let quote = "";
          for (; k < s.length && depth > 0; k++) {
            const c = s[k];
            if (quote) {
              if (c === "\\" && k + 1 < s.length) k++;
              else if (c === quote) quote = "";
            } else if (c === "'" || c === '"') quote = c;
            else if (c === "(") depth++;
            else if (c === ")") depth--;
          }
          searchFrom = k;
          // Strip closing parens of enclosing :not(...) / :is(...) / :where(...)
          // AND strip remaining branches of an enclosing :is(..., ...) when :has() was inside one branch!
          let rest = s.slice(k);
          // Consume non-combinator compound suffixes on this :has() host, stopping at top-level comma or unbalanced ')'
          const trimEnclosingBranch = (str: string): string => {
            let out = "";
            let pD = 0;
            let bD = 0;
            let qq = "";
            let skippingToCloseParen = false;
            for (let idx = 0; idx < str.length; idx++) {
              const ch = str[idx];
              if (qq) {
                if (!skippingToCloseParen) out += ch;
                if (ch === "\\" && idx + 1 < str.length) {
                  idx++;
                  if (!skippingToCloseParen) out += str[idx];
                } else if (ch === qq) {
                  qq = "";
                }
                continue;
              }
              if (ch === "'" || ch === '"') {
                qq = ch;
                if (!skippingToCloseParen) out += ch;
                continue;
              }
              if (ch === "[") {
                bD++;
                if (!skippingToCloseParen) out += ch;
                continue;
              }
              if (ch === "]") {
                bD = Math.max(0, bD - 1);
                if (!skippingToCloseParen) out += ch;
                continue;
              }
              if (bD > 0) {
                if (!skippingToCloseParen) out += ch;
                continue;
              }
              if (ch === "(") {
                pD++;
                if (!skippingToCloseParen) out += ch;
                continue;
              }
              if (ch === ")") {
                if (pD === 0) {
                  // Unbalanced ')' closes an enclosing :is(...) / :not(...) / :where(...) around :has()
                  skippingToCloseParen = false;
                  continue;
                }
                pD--;
                if (!skippingToCloseParen) out += ch;
                continue;
              }
              if (pD === 0 && ch === ",") {
                // Sibling branch inside enclosing :is(..., ...) — skip until matching ')' closes that :is(...)
                skippingToCloseParen = true;
                continue;
              }
              if (!skippingToCloseParen) out += ch;
            }
            return out;
          };
          rest = trimEnclosingBranch(rest);
          // Strip non-combinator compound suffixes attached directly to the :has() host
          let pos = 0;
          let pDepth = 0;
          let bDepth = 0;
          let q = "";
          for (; pos < rest.length; pos++) {
            const ch = rest[pos];
            if (q) {
              if (ch === "\\" && pos + 1 < rest.length) pos++;
              else if (ch === q) q = "";
              continue;
            }
            if (ch === "'" || ch === '"') q = ch;
            else if (ch === "(") pDepth++;
            else if (ch === ")") pDepth = Math.max(0, pDepth - 1);
            else if (ch === "[") bDepth++;
            else if (ch === "]") bDepth = Math.max(0, bDepth - 1);
            else if (pDepth === 0 && bDepth === 0 && /[\s>+~]/.test(ch)) break;
          }
          const afterHost = rest.slice(pos).trim();
          if (afterHost.length > 0) {
            // Extract terminal compound subject (after last top-level combinator)
            let lastComb = -1;
            pDepth = 0;
            bDepth = 0;
            q = "";
            for (let m = 0; m < afterHost.length; m++) {
              const ch = afterHost[m];
              if (q) {
                if (ch === "\\" && m + 1 < afterHost.length) m++;
                else if (ch === q) q = "";
                continue;
              }
              if (ch === "'" || ch === '"') q = ch;
              else if (ch === "(") pDepth++;
              else if (ch === ")") pDepth = Math.max(0, pDepth - 1);
              else if (ch === "[") bDepth++;
              else if (ch === "]") bDepth = Math.max(0, bDepth - 1);
              else if (pDepth === 0 && bDepth === 0 && /[\s>+~]/.test(ch)) lastComb = m;
            }
            const subject = afterHost.slice(lastComb + 1).trim();
            // Strip :not(...), :where(...), [attr...] when checking whether subject has specific .class, #id, or custom-element tag
            const strippedSubject = subject
              .replace(/:not\([^)]*\)/g, "")
              .replace(/\[[^\]]*\]/g, "");
            const hasSpecificClassOrId = /[.#][a-zA-Z_-][\w-]*/.test(strippedSubject);
            const hasCustomTag = /(?:^|[(,\s])[a-z][\w]*-[\w-]+/i.test(strippedSubject);
            // If subject uses :is(a, b), every branch in :is(...) must also have class/id/custom-tag
            const isBranchesMatch = strippedSubject.match(/:is\(([^)]+)\)/);
            const allBranchesSpecific = isBranchesMatch
              ? splitTopLevel(isBranchesMatch[1], ",").every(
                  (br) => /[.#][a-zA-Z_-][\w-]*/.test(br) || /^[a-z][\w]*-[\w-]+/i.test(br.trim()),
                )
              : hasSpecificClassOrId || hasCustomTag;
            if (!allBranchesSpecific) {
              broad.push(s);
              break;
            }
          }
        }
        // 3. Bare HTML tag or bare universal :has() host (e.g. div:has(...), :is(div, span):has(...), or bare :has(...))
        if (
          /(?:^|[\s>+~])(?:div|span|li|p|a|button|\*)(?::not\([^)]*\))*:has\(/i.test(s) ||
          /:is\(\s*(?:div|span|li|p|a|button)(?:\s*,\s*(?:div|span|li|p|a|button))*\s*\)(?::not\([^)]*\))*:has\(/i.test(s) ||
          /(?:^|[\s>+~]):has\(/i.test(s)
        ) {
          bareHost.push(s);
        }
      }
      return { broad, bareHost };
    }

    const cssSources: Array<{ name: string; css: string }> = [
      {
        name: "cleanerCss(all)",
        css: cleanerCss({
          hideUpgrade: true,
          hidePromoGreeting: true,
          hideGetApp: true,
          hideBanners: true,
          hideLockedModels: true,
        }).join("\n"),
      },
      { name: "NO_DICTATION_CSS", css: NO_DICTATION_CSS },
      { name: "NO_SHARE_LINK_CSS", css: NO_SHARE_LINK_CSS },
      { name: "NO_STARTERS_CSS", css: NO_STARTERS_CSS },
      {
        name: "thinkingPanelCss",
        css: buildThinkingPanelCss({ cleanBackground: true, scrollableHistory: true, expandedMaxHeight: 420 }),
      },
      {
        name: "slimScrollbarCss(all+autoHide)",
        css: buildSlimScrollbarCss({ width: 3, scope: "all", autoHide: true }),
      },
      {
        name: "slimScrollbarCss(sidebar+autoHide)",
        css: buildSlimScrollbarCss({ width: 3, scope: "sidebar", autoHide: true }),
      },
      { name: "widerChatCss", css: buildWiderChatCss({ width: 80, fullUserBubble: true }) },
      { name: "betterComposer(0%)", css: buildComposerBottomOffsetCss(0) },
      { name: "betterComposer(50%)", css: buildComposerBottomOffsetCss(50) },
      { name: "betterComposerOpacity(60%)", css: buildComposerOpacityCss(60, 50) },
    ];

    const walkDir = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        const st = statSync(full);
        if (st.isDirectory()) {
          walkDir(full);
        } else if (entry.endsWith(".css")) {
          cssSources.push({ name: full.slice(PLUGINS_DIR.length + 1), css: readFileSync(full, "utf8") });
        } else if (entry.endsWith(".ts") && !entry.endsWith(".test.ts")) {
          const src = readFileSync(full, "utf8");
          for (const m of src.matchAll(/(?:ctx\.css\(\s*|(?:const|export const)\s+[A-Z0-9_]*CSS\s*=\s*)`([\s\S]*?)`/g)) {
            cssSources.push({ name: `${full.slice(PLUGINS_DIR.length + 1)}`, css: m[1] });
          }
        }
      }
    };
    walkDir(PLUGINS_DIR);

    const allBroad: string[] = [];
    const allBareHost: string[] = [];
    for (const { name, css } of cssSources) {
      const sels = extractSelectorListsFromCss(css);
      const { broad, bareHost } = findInvalidHasSelectors(sels);
      for (const b of broad) allBroad.push(`[${name}] ${b}`);
      for (const h of bareHost) allBareHost.push(`[${name}] ${h}`);
    }

    expect(allBroad).toEqual([]);
    expect(allBareHost).toEqual([]);

    const cttSrc = readFileSync(resolve(PLUGINS_DIR, "cleanTabTitle/index.ts"), "utf8");
    expect(cttSrc).not.toContain('defineProperty(nodeProto, "textContent"');
    expect(cttSrc).not.toContain('defineProperty(charDataProto, "data"');
  });
});
