import { definePlugin } from "../../shims/types";
import { h } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { extractConnectorsFromDom, mergeDiscoveredConnectors } from "../autoConnectConnector";
import type { AutoConnectorsApi } from "../autoConnectors";
import type { GeminiApi } from "../gemini";
import {
  BUILTIN_CONNECTOR_NAMES,
  getConnectorIcon,
  isInsideUnsafeAncestor,
  normalizeConnectorName,
  tokenizeConnectorMentions,
  type ConnectorIconSpec,
} from "./registry";

const SVG_NS = "http://www.w3.org/2000/svg";
const BADGE_CLASS = "ggpp-ci-badge";
const CHIP_ICON_CLASS = "ggpp-ci-chip-icon";
const CHIP_ENHANCED_CLASS = "ggpp-ci-chip-enhanced";
const COMPACT_ROOT_CLASS = "ggpp-ci-compact";
const NATIVE_CHIP_SEL =
  "[data-at-mention-chip], .query-mention-chip, [data-mention-name], .mention-chip";

/**
 * Trusted-Types-safe inline SVG builder: parses simple static `<svg>...</svg>` strings
 * from the connector registry into real SVG DOM elements without `innerHTML` or `DOMParser`.
 */
function buildSvgFromMarkup(markup: string): SVGElement {
  const root = document.createElementNS(SVG_NS, "svg");
  const openTagMatch = markup.match(/^<svg\b([^>]*)>/i);
  if (openTagMatch) {
    for (const attr of openTagMatch[1].matchAll(/([a-zA-Z0-9:-]+)="([^"]*)"/g)) {
      if (attr[1] !== "xmlns") root.setAttribute(attr[1], attr[2]);
    }
  }
  const inner = markup.replace(/^<svg\b[^>]*>/i, "").replace(/<\/svg>\s*$/i, "");
  for (const tagMatch of inner.matchAll(/<([a-zA-Z]+)\b([^>]*)\/?>/g)) {
    const child = document.createElementNS(SVG_NS, tagMatch[1]);
    for (const attr of tagMatch[2].matchAll(/([a-zA-Z0-9:-]+)="([^"]*)"/g)) {
      child.setAttribute(attr[1], attr[2]);
    }
    root.appendChild(child);
  }
  return root;
}

function createConnectorBadge(raw: string, name: string, spec: ConnectorIconSpec): HTMLSpanElement {
  const iconWrap = h("span", { class: "ggpp-ci-icon", "aria-hidden": "true" });
  iconWrap.appendChild(buildSvgFromMarkup(spec.svg));

  const badge = h(
    "span",
    {
      class: BADGE_CLASS,
      "data-ggpp-connector": raw,
      "data-ggpp-connector-id": spec.id,
      title: raw,
      "aria-label": raw,
      style: `--ggpp-ci-color: ${spec.color}`,
    },
    iconWrap,
    // Visually hidden `@Name` text so copy-paste preserves the original `@Connector` mention verbatim.
    h("span", { class: "ggpp-ci-sr" }, raw),
    h("span", { class: "ggpp-ci-label", "aria-hidden": "true" }, name),
  );
  return badge;
}

export default definePlugin({
  id: "connectorIcons",
  name: "ConnectorIcons",
  description:
    "Replace @connector text in sent messages and connector chips with crisp, intuitive inline icons.",
  tags: ["Messages", "Composer"],
  icon: I.puzzle,
  enabledByDefault: true,
  liveSettings: true,
  updated: "2026-12-15",
  dependencies: ["gemini"],
  settings: {
    compactMode: {
      type: "boolean",
      label: "Compact icon-only badges",
      description:
        "Show icon-only pills with the full connector name on hover. Turn off to also show the connector label.",
      default: true,
    },
    replaceInMessages: {
      type: "boolean",
      label: "Replace @mentions in messages",
      description:
        "Replace @Connector mentions in sent user messages with inline icon badges (never edits inputs, code blocks, or emails).",
      default: true,
    },
    enhanceConnectorChips: {
      type: "boolean",
      label: "Enhance connector chips",
      description:
        "Add crisp icons to native Gemini connector chips and AutoConnectors badges.",
      default: true,
    },
  },

  async start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");

    ctx.css(`
      .${BADGE_CLASS} {
        --ggpp-ci-color: #8ab4f8;
        position: relative;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 1px 6px 1px 4px;
        margin: 0 2px;
        border-radius: 6px;
        border: 1px solid color-mix(in srgb, var(--ggpp-ci-color) 32%, transparent);
        background: color-mix(in srgb, var(--ggpp-ci-color) 13%, transparent);
        color: var(--ggpp-ci-color);
        font-size: 0.86em;
        font-weight: 500;
        line-height: 1.35;
        vertical-align: -0.18em;
        cursor: default;
        transition: background-color 140ms ease, border-color 140ms ease, transform 140ms ease;
      }
      .${BADGE_CLASS}:hover {
        background: color-mix(in srgb, var(--ggpp-ci-color) 22%, transparent);
        border-color: color-mix(in srgb, var(--ggpp-ci-color) 52%, transparent);
      }
      .${BADGE_CLASS} .ggpp-ci-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 14px;
        height: 14px;
        flex: 0 0 auto;
      }
      .${BADGE_CLASS} .ggpp-ci-icon svg {
        width: 14px;
        height: 14px;
        display: block;
      }
      .${BADGE_CLASS} .ggpp-ci-label {
        color: var(--gem-sys-color--on-surface, inherit);
        white-space: nowrap;
        max-width: 160px;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .${BADGE_CLASS} .ggpp-ci-sr {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip-path: inset(50%);
        white-space: nowrap;
        border: 0;
        font-size: 1px;
      }
      html.${COMPACT_ROOT_CLASS} .${BADGE_CLASS} {
        padding: 2px 4px;
        gap: 0;
      }
      html.${COMPACT_ROOT_CLASS} .${BADGE_CLASS} .ggpp-ci-label {
        display: none;
      }
      .${CHIP_ICON_CLASS} {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 14px;
        height: 14px;
        margin-right: 4px;
        color: var(--ggpp-ci-color, #8ab4f8);
        flex: 0 0 auto;
        vertical-align: -0.15em;
      }
      .${CHIP_ICON_CLASS} svg {
        width: 14px;
        height: 14px;
        display: block;
      }
      .${CHIP_ENHANCED_CLASS} {
        display: inline-flex;
        align-items: center;
      }
    `);

    let learned: string[] = mergeDiscoveredConnectors(
      [],
      await ctx.data.get<string[]>("learned", []),
    );
    let knownNames: string[] = mergeDiscoveredConnectors(BUILTIN_CONNECTOR_NAMES, learned);

    const saveLearned = () => {
      void ctx.data.set("learned", learned);
    };

    const mergeKnown = (incoming: readonly string[]): boolean => {
      const nextLearned = mergeDiscoveredConnectors(learned, incoming);
      if (nextLearned.length === learned.length) return false;
      learned = nextLearned;
      knownNames = mergeDiscoveredConnectors(BUILTIN_CONNECTOR_NAMES, learned);
      saveLearned();
      return true;
    };

    const discoverConnectors = (): boolean => {
      const discovered: string[] = [];
      try {
        const autoApi = ctx.tryUse<AutoConnectorsApi>("autoConnectors");
        const active = autoApi?.getForConversation?.();
        if (Array.isArray(active) && active.length) discovered.push(...active);
      } catch {
        /* optional dependency */
      }
      try {
        const domFound = extractConnectorsFromDom(document);
        if (domFound.length) discovered.push(...domFound);
      } catch {
        /* ignore */
      }
      return discovered.length ? mergeKnown(discovered) : false;
    };

    const createdBadges = new Set<HTMLSpanElement>();
    const enhancedChips = new Set<HTMLElement>();

    const restoreBadges = () => {
      const parents = new Set<Node>();
      for (const badge of createdBadges) {
        if (badge.isConnected) {
          const parent = badge.parentNode;
          const original = badge.getAttribute("data-ggpp-connector") ?? badge.textContent ?? "";
          badge.replaceWith(document.createTextNode(original));
          if (parent) parents.add(parent);
        }
      }
      createdBadges.clear();
      for (const parent of parents) {
        try {
          parent.normalize();
        } catch {
          /* ignore */
        }
      }
    };

    const restoreChips = () => {
      for (const chip of enhancedChips) {
        if (!chip.isConnected) continue;
        chip.classList.remove(CHIP_ENHANCED_CLASS);
        chip.removeAttribute("data-ggpp-ci-chip");
        chip.querySelectorAll(`.${CHIP_ICON_CLASS}`).forEach((el) => el.remove());
      }
      enhancedChips.clear();
    };

    const transformUserQuery = (queryEl: HTMLElement) => {
      if (ctx.settings.replaceInMessages === false) return;
      const targets = Array.from(queryEl.querySelectorAll<HTMLElement>(gemini.SEL.userText));
      const roots = targets.length ? targets : [queryEl];

      for (const root of roots) {
        if (isInsideUnsafeAncestor(root)) continue;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
          acceptNode(node) {
            if (isInsideUnsafeAncestor(node)) return NodeFilter.FILTER_REJECT;
            const val = node.textContent ?? "";
            return val.includes("@") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
          },
        });
        const textNodes: Text[] = [];
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          textNodes.push(n as Text);
        }
        for (const node of textNodes) {
          const text = node.textContent ?? "";
          const segments = tokenizeConnectorMentions(text, knownNames);
          if (!segments.some((s) => s.type === "mention")) continue;

          const frag = document.createDocumentFragment();
          for (const seg of segments) {
            if (seg.type === "text") {
              frag.appendChild(document.createTextNode(seg.text));
            } else {
              const spec = getConnectorIcon(seg.name);
              const badge = createConnectorBadge(seg.raw, seg.name, spec);
              createdBadges.add(badge);
              frag.appendChild(badge);
            }
          }
          node.replaceWith(frag);
        }
      }
    };

    const enhanceChipsIn = (root: ParentNode = document) => {
      if (ctx.settings.enhanceConnectorChips === false) return;
      const chips = Array.from(root.querySelectorAll<HTMLElement>(NATIVE_CHIP_SEL));
      for (const chip of chips) {
        if (chip.getAttribute("data-ggpp-ci-chip") === "1") continue;
        if (isInsideUnsafeAncestor(chip)) continue;
        if (chip.querySelector(`.${CHIP_ICON_CLASS}, svg, img`)) continue;
        const rawName =
          chip.getAttribute("data-mention-name") ||
          chip.getAttribute("aria-label") ||
          chip.textContent ||
          "";
        const clean = normalizeConnectorName(rawName);
        if (!clean || clean.length > 60) continue;

        const spec = getConnectorIcon(clean);
        const iconEl = h("span", {
          class: CHIP_ICON_CLASS,
          "aria-hidden": "true",
          style: `--ggpp-ci-color: ${spec.color}`,
        });
        iconEl.appendChild(buildSvgFromMarkup(spec.svg));
        chip.prepend(iconEl);
        chip.classList.add(CHIP_ENHANCED_CLASS);
        chip.setAttribute("data-ggpp-ci-chip", "1");
        if (!chip.getAttribute("title")) chip.setAttribute("title", `@${clean}`);
        enhancedChips.add(chip);
      }
    };

    const sweep = () => {
      discoverConnectors();
      if (ctx.settings.replaceInMessages !== false) {
        for (const q of gemini.qa(gemini.SEL.userQuery)) transformUserQuery(q);
      }
      if (ctx.settings.enhanceConnectorChips !== false) {
        enhanceChipsIn(document);
      }
    };

    const applySettings = () => {
      const compact = ctx.settings.compactMode !== false;
      document.documentElement.classList.toggle(COMPACT_ROOT_CLASS, compact);
      if (ctx.settings.replaceInMessages === false) {
        restoreBadges();
      }
      if (ctx.settings.enhanceConnectorChips === false) {
        restoreChips();
      }
      sweep();
    };

    let sweepTimer: number | null = null;
    const scheduleSweep = () => {
      if (sweepTimer !== null) return;
      sweepTimer = window.setTimeout(() => {
        sweepTimer = null;
        sweep();
      }, 180);
    };

    applySettings();

    ctx.on("settings:connectorIcons", applySettings);
    ctx.on("gemini:route", scheduleSweep);
    ctx.on("gemini:response-end", scheduleSweep);

    ctx.cleanup(
      gemini.watch(gemini.SEL.userQuery, (el) => {
        discoverConnectors();
        transformUserQuery(el);
        if (ctx.settings.enhanceConnectorChips !== false) enhanceChipsIn(el);
      }),
    );

    const mo = new MutationObserver(() => scheduleSweep());
    if (document.body) {
      mo.observe(document.body, { childList: true, subtree: true });
    }

    ctx.cleanup(() => {
      mo.disconnect();
      if (sweepTimer !== null) {
        clearTimeout(sweepTimer);
        sweepTimer = null;
      }
      document.documentElement.classList.remove(COMPACT_ROOT_CLASS);
      restoreBadges();
      restoreChips();
    });
  },
});
