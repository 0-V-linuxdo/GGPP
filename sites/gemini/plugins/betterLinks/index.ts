import { definePlugin } from "../../shims/types";
import { h } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { GeminiApi } from "../gemini";

/** Colour links in replies and turn bare domains (example.com/path) into links. */

const TLDS =
  "com|org|net|io|dev|app|co|ai|gov|edu|me|xyz|gg|tv|cc|so|is|info|tech|pro|site|store|cloud|online|icu|top|be|ly|sh|to|fm|am|us|uk|ca|de|fr|es|it|nl|jp|cn|ru|br|au|in|eu";
const DOMAIN = new RegExp(`(?<![\\w@/:.#-])((?:www\\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+(?:${TLDS})(?:/[^\\s<>"'\`)\\]},，。]*)?)(?![\\w-])`, "gi");
/** Non-global twin for .test(): a global regex keeps lastIndex between calls and skips matches. */
const HAS_DOMAIN = new RegExp(DOMAIN.source, "i");
const HEX = /^#[0-9a-f]{6}$/i;

const LINK_SCOPE =
  ':is(message-content, [data-model-response-turn-id], [data-test-id="model-response"], [data-testid="model-response"], user-query, [data-test-id="user-query"], [data-testid="user-query"])';

const ISLAND_REACT_CONTAINER_SEL = "[data-chat-island-root], [data-chat-container], [data-model-response-turn-id]";
const ISLAND_MESSAGE_SEL =
  "[data-test-id='model-response'], [data-testid='model-response'], [data-test-id='user-query'], [data-testid='user-query'], [data-testid='user-prompt-content']";
const LEGACY_ANGULAR_MESSAGE_SEL = "model-response, user-query";

export function betterLinksCss(settings: {
  linkColor?: unknown;
  enableVisitedColor?: unknown;
  visitedColor?: unknown;
}): string {
  const link = typeof settings.linkColor === "string" && HEX.test(settings.linkColor) ? settings.linkColor : "#4a9eff";
  const visited = typeof settings.visitedColor === "string" && HEX.test(settings.visitedColor) ? settings.visitedColor : "#9b59b6";
  return `
      ${LINK_SCOPE} a[href] { color: ${link} !important; text-decoration-color: ${link} !important; }
      ${settings.enableVisitedColor ? `${LINK_SCOPE} a[href]:visited { color: ${visited} !important; text-decoration-color: ${visited} !important; }` : ""}
    `;
}

/**
 * Detect whether a message container is owned by Island UI's React tree.
 * Mutating React-managed Text nodes via `Text.replaceWith()` breaks React DOM reconciliation
 * and causes `NotFoundError: removeChild` crashes during re-renders or virtual-list recycling.
 */
export function isReactManagedContainer(el: Element | null | undefined): boolean {
  if (!el) return false;
  if (el.matches?.(ISLAND_REACT_CONTAINER_SEL) || el.closest?.(ISLAND_REACT_CONTAINER_SEL)) {
    return true;
  }
  const hasIslandMessageMarker =
    el.matches?.(ISLAND_MESSAGE_SEL) || !!el.closest?.(ISLAND_MESSAGE_SEL);
  if (hasIslandMessageMarker && !el.closest?.(LEGACY_ANGULAR_MESSAGE_SEL)) {
    return true;
  }
  for (const key of Object.keys(el)) {
    if (key.startsWith("__reactFiber$") || key.startsWith("__reactProps$")) {
      return true;
    }
  }
  return false;
}

/**
 * Turn bare domains inside `root` into clickable links when `root` is NOT React-managed.
 * Returns the number of links created (always 0 on Island UI React containers).
 */
export function linkifyElement(root: HTMLElement, made?: HTMLAnchorElement[]): number {
  if (isReactManagedContainer(root)) return 0;

  const doc = root.ownerDocument ?? document;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) =>
      (n.parentElement?.closest("a, code, pre, button, .ggpp-bl")
        ? NodeFilter.FILTER_REJECT
        : HAS_DOMAIN.test(n.textContent ?? "")
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP),
  });
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  let created = 0;
  for (const node of nodes) {
    const text = node.textContent ?? "";
    const frag = doc.createDocumentFragment();
    let last = 0;
    for (const m of text.matchAll(DOMAIN)) {
      frag.append(text.slice(last, m.index));
      const a = h("a", { href: `https://${m[1]}`, target: "_blank", rel: "noopener noreferrer", class: "ggpp-bl" }, m[1]);
      made?.push(a);
      frag.append(a);
      created++;
      last = m.index + m[1].length;
    }
    frag.append(text.slice(last));
    node.replaceWith(frag);
  }
  return created;
}

export default definePlugin({
  id: "betterLinks",
  name: "BetterLinks",
  description: "Customize link and visited-link colors across messages.",
  tags: ["Messages"],
  icon: I.link,
  liveSettings: true,
  updated: "2026-12-21",
  dependencies: ["gemini"],
  settings: {
    linkifyDomains: {
      type: "boolean",
      label: "Linkify bare domains (legacy UI)",
      description: "Detect bare domains in non-React legacy messages and make them clickable.",
      default: true,
      showIf: () =>
        typeof document === "undefined" ||
        !document.querySelector("[data-chat-island-root], [data-chat-container], declared-route-island-page"),
    },
    linkColor: { type: "color", label: "Link color", default: "#4a9eff" },
    enableVisitedColor: { type: "boolean", label: "Visited color", description: "Use a different color for links you already visited.", default: false },
    visitedColor: { type: "color", label: "Visited link color", default: "#9b59b6", showIf: (v) => !!v.enableVisitedColor },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const style = ctx.css(betterLinksCss(ctx.settings));
    ctx.on("settings:betterLinks", () => {
      style.textContent = betterLinksCss(ctx.settings);
    });
    if (!ctx.settings.linkifyDomains) return;

    const made: HTMLAnchorElement[] = [];

    // Only finished replies: touching a streaming reply would fight Gemini's renderer.
    const pass = () => {
      if (gemini.isGenerating()) return;
      for (const el of gemini.qa(`${gemini.SEL.modelResponse} ${gemini.SEL.modelText}, ${gemini.SEL.userQuery} ${gemini.SEL.userText}`)) {
        linkifyElement(el, made);
      }
    };
    // Gemini re-renders a reply once it finishes, which can drop links added too early; run again a
    // few times after the end, and keep the latest reply covered while nothing is generating.
    ctx.on("gemini:response-end", () => [300, 1500, 4000].forEach((ms) => ctx.setTimeout(pass, ms)));
    ctx.on("gemini:generating", (on: boolean) => !on && ctx.setTimeout(pass, 1200));
    ctx.setInterval(pass, 5000);
    ctx.cleanup(gemini.watch(gemini.SEL.modelResponse, () => void ctx.setTimeout(pass, 500)));
    ctx.cleanup(() => {
      for (const a of made) if (a.isConnected) a.replaceWith(a.textContent ?? "");
    });
  },
});
