import { h, icon } from "../../../../src/lib/dom";
import {
  collectPopupSections,
  findItemIconSlot,
  isMentionPopup,
  MENTION_POPUP_SEL,
} from "../betterMentions/dom";
import { normalizeMentionKey, sanitizeIconUrl } from "../betterMentions/store";
import type { ResolvedConnectorIcon } from "./registry";

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Trusted-Types-safe inline SVG builder: parses simple static `<svg>...</svg>` strings
 * from the connector registry into real SVG DOM elements without `innerHTML` or `DOMParser`.
 */
export function buildSvgFromMarkup(markup: string): SVGElement {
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

/**
 * Render a `ResolvedConnectorIcon` into a Trusted-Types-safe DOM element (never uses `innerHTML`).
 */
export function renderResolvedConnectorIcon(
  resolved: ResolvedConnectorIcon,
  options: { size?: number; adaptiveClass?: string } = {},
): HTMLElement {
  const size = options.size ?? 16;
  const adaptiveClass = options.adaptiveClass ?? "ggpp-ci-icon-adaptive";

  if (resolved.kind === "url") {
    return h("img", {
      src: resolved.url,
      alt: "",
      width: size,
      height: size,
      decoding: "sync",
      draggable: false,
      referrerpolicy: "no-referrer",
      class: resolved.adaptive ? adaptiveClass : undefined,
      style: {
        width: `${size}px`,
        height: `${size}px`,
        objectFit: "contain",
        display: "block",
        borderRadius: "3px",
      },
    });
  }

  if (resolved.kind === "emoji") {
    return h(
      "span",
      {
        class: "ggpp-ci-emoji",
        style: {
          fontSize: `${Math.max(12, size - 2)}px`,
          lineHeight: "1",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          width: `${size}px`,
          height: `${size}px`,
        },
      },
      resolved.emoji,
    );
  }

  if (resolved.kind === "preset") {
    const svg = icon([...resolved.paths], size);
    svg.style.color = resolved.color;
    svg.style.width = `${size}px`;
    svg.style.height = `${size}px`;
    svg.style.display = "block";
    return svg as unknown as HTMLElement;
  }

  const svg = buildSvgFromMarkup(resolved.spec.svg);
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.style.width = `${size}px`;
  svg.style.height = `${size}px`;
  svg.style.display = "block";
  svg.style.color = resolved.spec.color;
  return svg as unknown as HTMLElement;
}

/**
 * Extract native `<img>` icon URLs from any open Gemini `@` mention popup rows.
 */
export function extractNativeConnectorIconsFromDom(root: ParentNode = document): Record<string, string> {
  if (!root || typeof root.querySelectorAll !== "function") return {};
  const found: Record<string, string> = {};
  const popups = Array.from(root.querySelectorAll<HTMLElement>(MENTION_POPUP_SEL));
  for (const popup of popups) {
    if (!isMentionPopup(popup, false)) continue;
    const sections = collectPopupSections(popup);
    for (const sec of sections) {
      for (const item of sec.items) {
        if (item.fixedFooter || !item.label) continue;
        const slot = findItemIconSlot(item.el);
        const img =
          slot?.tagName?.toLowerCase() === "img"
            ? (slot as HTMLImageElement)
            : slot?.querySelector<HTMLImageElement>("img:not(.ggpp-bm-icon):not([data-ggpp-own])") ?? null;
        if (!img || img.closest(".ggpp-bm-icon")) continue;
        if (img.complete && img.naturalWidth === 0) continue;
        const safe = sanitizeIconUrl(img.getAttribute("src") ?? img.src ?? "");
        const key = normalizeMentionKey(item.label.replace(/^@+/, ""));
        if (key && safe) found[key] = safe;
      }
    }
  }
  return found;
}
