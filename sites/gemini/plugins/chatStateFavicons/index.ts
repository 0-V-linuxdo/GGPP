import { definePlugin } from "../../shims/types";
import { nextFrame } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { composerHasStagedAttachments, type GeminiApi, type ResponseEvent } from "../gemini";
import { sameConversationId } from "../gemini/generationState";

/** Tab icon that shows the current chat's state: generating, done, draft ready or error. */

export type FaviconState = "idle" | "rotate" | "done" | "ready" | "error";

export const ICON_LINK_SEL =
  "link[rel~='icon'], link[rel='apple-touch-icon' i], link[rel='apple-touch-icon-precomposed' i], link[rel='mask-icon' i]";

const COLORS: Record<Exclude<FaviconState, "idle">, string> = {
  rotate: "#3B82F6",
  done: "#22C55E",
  ready: "#F59E0B",
  error: "#EF4444",
};
const EMOJI: Record<Exclude<FaviconState, "idle">, string> = { rotate: "🔄", done: "✔️", ready: "👍", error: "🚫" };

/** Gemini's four-point spark on a 64 grid. */
const SPARK = "M32 6C32 21 43 32 58 32C43 32 32 43 32 58C32 43 21 32 6 32C21 32 32 21 32 6Z";
const GRADIENT = `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4285F4"/><stop offset=".6" stop-color="#9B72CB"/><stop offset="1" stop-color="#D96570"/></linearGradient>`;
const FAVICON_PX = 32;

function glyphSvg(state: Exclude<FaviconState, "idle">, angle: number): string {
  if (state === "rotate") {
    return `<path d="M45 49a6 6 0 1 0 6-6" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" transform="rotate(${angle} 51 49)"/>`;
  }
  if (state === "done") {
    return `<path d="M46 49l4 4 7-8" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  if (state === "ready") {
    return `<path d="M51 56V43M45.5 48.5L51 43l5.5 5.5" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  return `<path d="M46.5 44.5l9 9M55.5 44.5l-9 9" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/>`;
}

export function svgFor(style: string, state: FaviconState, angle = 0): string | null {
  const wrap = (body: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="32" height="32"><defs>${GRADIENT}</defs>${body}</svg>`;
  if (style === "original") {
    return state === "idle" ? null : wrap(`<text x="32" y="50" font-size="48" text-anchor="middle">${EMOJI[state]}</text>`);
  }
  const color = state === "idle" ? "" : COLORS[state];
  const tile = (fill: string) => `<rect width="64" height="64" rx="16" fill="${fill}"/>`;
  switch (style) {
    case "hole":
      return wrap(`${tile("#131314")}<path d="${SPARK}" fill="${color || "url(#g)"}" transform="translate(6 6) scale(.81)"/>`);
    case "bg":
      return wrap(`${tile(color || "#131314")}<path d="${SPARK}" fill="${color ? "#fff" : "url(#g)"}" transform="translate(6 6) scale(.81)"/>`);
    case "dot":
      return wrap(
        `<path d="${SPARK}" fill="url(#g)"/>${color ? `<circle cx="50" cy="50" r="11" fill="#131314"/><circle cx="50" cy="50" r="8" fill="${color}"/>` : ""}`,
      );
    case "badge":
      return wrap(
        `<path d="${SPARK}" fill="url(#g)"/>${state === "idle" ? "" : `<circle cx="51" cy="49" r="13" fill="#131314"/><circle cx="51" cy="49" r="10.5" fill="${color}"/>${glyphSvg(state, angle)}`}`,
      );
    default:
      return null;
  }
}

export function computeFaviconState(input: {
  generating: boolean;
  draft: boolean;
  hasDraft: boolean;
  interrupted: boolean;
  lastError: boolean;
  justFinished: boolean;
}): { state: FaviconState; justFinished: boolean } {
  const { generating, draft, hasDraft, interrupted, lastError } = input;
  if (interrupted && !generating) return { state: draft ? "ready" : "idle", justFinished: false };
  if (lastError && !generating) return { state: "error", justFinished: false };
  if (generating) return { state: "rotate", justFinished: false };
  if (input.justFinished) {
    if (!hasDraft) return { state: "done", justFinished: true };
    return { state: "ready", justFinished: false };
  }
  return { state: draft ? "ready" : "idle", justFinished: false };
}

function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

function paintSpark(ctx: CanvasRenderingContext2D, fill: string | CanvasGradient) {
  ctx.fillStyle = fill;
  ctx.fill(new Path2D(SPARK));
}

function sparkGradient(ctx: CanvasRenderingContext2D) {
  const g = ctx.createLinearGradient(6, 58, 58, 6);
  g.addColorStop(0, "#4285F4");
  g.addColorStop(0.6, "#9B72CB");
  g.addColorStop(1, "#D96570");
  return g;
}

function roundTile(ctx: CanvasRenderingContext2D, fill: string) {
  ctx.fillStyle = fill;
  if (typeof ctx.roundRect === "function") {
    ctx.beginPath();
    ctx.roundRect(0, 0, 64, 64, 16);
    ctx.fill();
    return;
  }
  ctx.fillRect(0, 0, 64, 64);
}

function paintGlyph(ctx: CanvasRenderingContext2D, state: Exclude<FaviconState, "idle">, angle: number) {
  ctx.save();
  ctx.strokeStyle = "#fff";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = 3.2;
  if (state === "rotate") {
    ctx.translate(51, 49);
    ctx.rotate((angle * Math.PI) / 180);
    ctx.translate(-51, -49);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(51, 49, 6, -0.2 * Math.PI, 1.35 * Math.PI);
    ctx.stroke();
  } else if (state === "done") {
    ctx.beginPath();
    ctx.moveTo(46, 49);
    ctx.lineTo(50, 53);
    ctx.lineTo(57, 45);
    ctx.stroke();
  } else if (state === "ready") {
    ctx.beginPath();
    ctx.moveTo(51, 56);
    ctx.lineTo(51, 43);
    ctx.moveTo(45.5, 48.5);
    ctx.lineTo(51, 43);
    ctx.lineTo(56.5, 48.5);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(46.5, 44.5);
    ctx.lineTo(55.5, 53.5);
    ctx.moveTo(55.5, 44.5);
    ctx.lineTo(46.5, 53.5);
    ctx.stroke();
  }
  ctx.restore();
}

function paintBadge(ctx: CanvasRenderingContext2D, state: Exclude<FaviconState, "idle">, angle: number) {
  ctx.beginPath();
  ctx.fillStyle = "#131314";
  ctx.arc(51, 49, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.fillStyle = COLORS[state];
  ctx.arc(51, 49, 10.5, 0, Math.PI * 2);
  ctx.fill();
  paintGlyph(ctx, state, angle);
}

function u32be(n: number): Uint8Array {
  return Uint8Array.of((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function crc32(bytes: Uint8Array): number {
  let c = ~0 >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const body = concatBytes(Uint8Array.from(type, (ch) => ch.charCodeAt(0)), data);
  return concatBytes(u32be(data.length), body, u32be(crc32(body)));
}

function pngFromKey(key: string): string {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const raw = Uint8Array.of(0, (h >>> 16) & 255, (h >>> 8) & 255, h & 255);
  const stored = concatBytes(Uint8Array.of(0x78, 0x01, 0x01, 0x04, 0x00, 0xfb, 0xff), raw, u32be(adler32(raw)));
  const png = concatBytes(
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    pngChunk("IHDR", concatBytes(u32be(1), u32be(1), Uint8Array.of(8, 2, 0, 0, 0))),
    pngChunk("IDAT", stored),
    pngChunk("IEND", new Uint8Array()),
  );
  let bin = "";
  for (let i = 0; i < png.length; i++) bin += String.fromCharCode(png[i]);
  return `data:image/png;base64,${btoa(bin)}`;
}

function pngFromSvg(svg: string): string | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = FAVICON_PX;
    const ctx = canvas.getContext("2d");
    if (ctx && typeof Image === "function") {
      const img = new Image();
      img.src = svgDataUrl(svg);
      if (img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, 0, 0, FAVICON_PX, FAVICON_PX);
        return canvas.toDataURL("image/png");
      }
    }
    return pngFromKey(svg);
  } catch {
    return pngFromKey(svg);
  }
}

function paintOnCanvas(style: string, state: FaviconState, angle: number): string | null {
  const svg = svgFor(style, state, angle);
  if (!svg) return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = FAVICON_PX;
  const ctx = canvas.getContext("2d");
  if (!ctx || typeof Path2D !== "function") return pngFromSvg(svg);
  ctx.scale(FAVICON_PX / 64, FAVICON_PX / 64);
  const color = state === "idle" ? "" : COLORS[state];
  if (style === "original" && state !== "idle") {
    ctx.font = "48px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(EMOJI[state], 32, 34);
    return canvas.toDataURL("image/png");
  }
  if (style === "hole") {
    roundTile(ctx, "#131314");
    ctx.save();
    ctx.translate(6, 6);
    ctx.scale(0.81, 0.81);
    paintSpark(ctx, color || sparkGradient(ctx));
    ctx.restore();
    return canvas.toDataURL("image/png");
  }
  if (style === "bg") {
    roundTile(ctx, color || "#131314");
    ctx.save();
    ctx.translate(6, 6);
    ctx.scale(0.81, 0.81);
    paintSpark(ctx, color ? "#fff" : sparkGradient(ctx));
    ctx.restore();
    return canvas.toDataURL("image/png");
  }
  paintSpark(ctx, sparkGradient(ctx));
  if (style === "dot" && color) {
    ctx.beginPath();
    ctx.fillStyle = "#131314";
    ctx.arc(50, 50, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.fillStyle = color;
    ctx.arc(50, 50, 8, 0, Math.PI * 2);
    ctx.fill();
  } else if (style === "badge" && state !== "idle") {
    paintBadge(ctx, state, angle);
  }
  return canvas.toDataURL("image/png");
}

const faviconHrefCache = new Map<string, string | null>();

export function faviconHref(style: string, state: FaviconState, angle = 0): string | null {
  const normAngle = state === "rotate" && style === "badge" ? ((angle % 360) + 360) % 360 : 0;
  const cacheKey = `${style}:${state}:${normAngle}`;
  if (faviconHrefCache.has(cacheKey)) {
    return faviconHrefCache.get(cacheKey)!;
  }
  let href: string | null;
  let cacheable = true;
  try {
    href = paintOnCanvas(style, state, normAngle);
  } catch {
    const svg = svgFor(style, state, normAngle);
    href = svg ? pngFromSvg(svg) : null;
    cacheable = false;
  }
  if (cacheable) {
    faviconHrefCache.set(cacheKey, href);
  }
  return href;
}

export default definePlugin({
  id: "chatStateFavicons",
  name: "ChatStateFavicons",
  description: "The tab icon shows the chat's state: generating, done, draft ready or error.",
  tags: ["Notifications"],
  icon: I.favicon,
  enabledByDefault: true,
  updated: "2026-12-26",
  dependencies: ["gemini"],
  liveSettings: true,
  settings: {
    style: {
      type: "select",
      label: "Style",
      description: "How the state is drawn on the Gemini icon.",
      default: "badge",
      options: [
        { value: "badge", label: "Badge + glyph" },
        { value: "dot", label: "Color dot" },
        { value: "hole", label: "Icon tint" },
        { value: "bg", label: "Background tint" },
        { value: "original", label: "Emoji only" },
      ],
    },
    waitMode: {
      type: "select",
      label: "Completion timing",
      description:
        "Full finish keeps the spinning tab icon across subagents and post-subagent synthesis; This reply marks completion right after each reply.",
      default: "full",
      options: [
        { value: "full", label: "Full finish (wait for subagents & final synthesis)" },
        { value: "turn", label: "This reply (update right after current reply)" },
      ],
    },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");

    let conversation = gemini.route().conversationId;
    let typedSinceSwitch = true;
    let justFinished = false;
    let lastError = false;
    let interrupted = false;
    let interruptedAt = 0;
    let workflowHold = false;
    let workflowHoldSince = 0;
    let sawExternalLiveForConv = false;
    type ChatListStatusLike = {
      getResolvedStatus?(id: string | null | undefined): "live" | "flag" | "error" | "done" | "idle";
    };
    const isConversationSpinningInDom = (convId: string | null | undefined): boolean => {
      if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return false;
      const routeId = gemini.route().conversationId;
      const isCurrentRoute = !convId || !routeId || convId === routeId || sameConversationId(convId, routeId);
      if (isCurrentRoute && typeof document.querySelector === "function") {
        if (document.querySelector("[data-turn-status='streaming']")) return true;
        const pill = document.querySelector(".ggpp-subagent-pill");
        if (pill && !(pill as HTMLElement).hidden) return true;
      }
      const hex = String(convId ?? routeId ?? "").replace(/^c_/i, "").trim();
      if (hex.length < 6) return false;
      const links = document.querySelectorAll<HTMLAnchorElement>(
        "a[aria-current='page'], a[data-conversation-id], a[href*='/app/']:not([href*='SignOutOptions']):not([href*='accounts.google.com'])",
      );
      for (const a of links) {
        const href = a.getAttribute?.("href") || "";
        if (href.includes("SignOutOptions") || href.includes("accounts.google.com")) continue;
        const dc = (a.getAttribute?.("data-conversation-id") || "").replace(/^c_/i, "").trim();
        if (dc !== hex && !href.includes(`/app/${hex}`)) continue;
        const descId = a.getAttribute?.("aria-describedby") || "";
        if (descId && typeof document.getElementById === "function") {
          const descText = (document.getElementById(descId)?.textContent || "").trim();
          if (/通话中|通話中|generating|in\s+progress|running|正在生成|生成中/i.test(descText)) return true;
        }
        const row =
          (a.closest?.("[data-test-id='conversation'], .conversation-items-container") as HTMLElement | null) ??
          a.parentElement ??
          a;
        if (
          row.querySelector?.(
            ".ggpp-cls[data-state='live'], [data-mat-icon-name='progress_activity'], [fonticon='progress_activity'], circular-progress, mat-progress-spinner, [role='progressbar']",
          )
        ) {
          return true;
        }
        const symEls = row.querySelectorAll?.(".lumi-symbols, .google-symbols, mat-icon") ?? [];
        for (const s of symEls) {
          if ((s.textContent || "").trim() === "progress_activity") return true;
        }
      }
      return false;
    };
    const isExternallyLive = (): boolean => {
      if (interrupted && interruptedAt > 0 && Date.now() - interruptedAt < 4_000) return false;
      const activeConv = gemini.route().conversationId ?? conversation;
      const cls = ctx.tryUse?.<ChatListStatusLike>("chatListStatus");
      const resolved = activeConv ? cls?.getResolvedStatus?.(activeConv) : undefined;
      if (resolved === "live") return true;
      return isConversationSpinningInDom(activeConv);
    };
    const getWaitMode = (): "full" | "turn" => (ctx.settings?.waitMode === "turn" ? "turn" : "full");
    const isBusyForMode = (): boolean => {
      if (getWaitMode() === "turn") {
        return typeof gemini.isReplyStreaming === "function" ? gemini.isReplyStreaming() : gemini.isGenerating();
      }
      const externalLive = isExternallyLive();
      const holdMaxMs = externalLive ? 30 * 60_000 : 185_000;
      if (
        workflowHold &&
        !gemini.isGenerating() &&
        !gemini.isAwaitingSubagentSynthesis?.() &&
        !externalLive &&
        workflowHoldSince > 0 &&
        Date.now() - workflowHoldSince > holdMaxMs
      ) {
        workflowHold = false;
        workflowHoldSince = 0;
      }
      const busy =
        gemini.isGenerating() ||
        Boolean(gemini.isAwaitingSubagentSynthesis?.()) ||
        workflowHold ||
        externalLive;
      if (busy) {
        if (externalLive) sawExternalLiveForConv = true;
      } else if (sawExternalLiveForConv) {
        sawExternalLiveForConv = false;
        if (!interrupted && !lastError) {
          justFinished = true;
        }
      }
      return busy;
    };
    let current: FaviconState | null = null;
    let lastStyle: string | null = null;
    let angle = 0;
    let link: HTMLLinkElement | null = null;
    let applying = false;
    const original: { el: HTMLLinkElement; href: string; rel: string; type: string; sizes: string }[] = [];

    const isSilentComposer = () =>
      typeof document !== "undefined" &&
      (Boolean(document.documentElement?.hasAttribute?.("data-ggpp-silent-composer")) ||
        document.documentElement?.getAttribute?.("data-ggpp-rewriting") === "1");
    const readHasDraft = () =>
      !isSilentComposer() &&
      (!!gemini.editorText().replace(/\u200b/g, "").trim() || composerHasStagedAttachments(gemini.composer?.()));
    let cachedHasDraft = readHasDraft();

    const EDITOR_CONTAINER_SEL = "[data-chat-composer-dock], input-container, rich-textarea, [contenteditable='true'], textarea";
    const isEditorTarget = (target: EventTarget | null): boolean => {
      if (!target || typeof target !== "object") return false;
      const node = target as { nodeType?: number; parentElement?: Element | null; matches?: (s: string) => boolean; closest?: (s: string) => Element | null };
      const el = node.nodeType === 1 ? (node as unknown as Element) : node.parentElement ?? null;
      if (!el) return false;
      const editorSel = gemini.SEL?.editor;
      if (editorSel && (el.matches?.(editorSel) || el.closest?.(editorSel))) return true;
      return !!el.closest?.(EDITOR_CONTAINER_SEL);
    };

    function compute(): FaviconState {
      const next = computeFaviconState({
        generating: isBusyForMode(),
        draft: cachedHasDraft && typedSinceSwitch,
        hasDraft: cachedHasDraft,
        interrupted,
        lastError,
        justFinished,
      });
      justFinished = next.justFinished;
      return next.state;
    }

    function remember(el: HTMLLinkElement) {
      if (el.dataset.ggpp === "favicon") return;
      if (original.some((o) => o.el === el)) return;
      original.push({
        el,
        href: el.getAttribute("href") || "",
        rel: el.rel,
        type: el.type,
        sizes: el.getAttribute("sizes") || "",
      });
    }

    function restore() {
      link?.remove();
      link = null;
      for (const o of original) {
        if (o.href) o.el.setAttribute("href", o.href);
        if (o.rel) o.el.rel = o.rel;
        if (o.type) o.el.type = o.type;
        if (o.sizes) o.el.setAttribute("sizes", o.sizes);
        if (!o.el.isConnected && document.head) document.head.append(o.el);
      }
    }

    function others(): HTMLLinkElement[] {
      return [...document.querySelectorAll<HTMLLinkElement>(ICON_LINK_SEL)].filter((l) => l !== link);
    }

    function apply(state: FaviconState, force = false) {
      if (!document.head) return;
      const style = ctx.settings.style;
      if (style !== lastStyle) force = true;
      const extra = others();
      if (!force && state === current && link?.isConnected && extra.length === 0) {
        return;
      }
      const href = faviconHref(style, state, state === "rotate" ? angle : 0);
      applying = true;
      try {
        current = state;
        lastStyle = style;
        if (!href) {
          restore();
          return;
        }
        for (const l of extra) {
          remember(l);
          l.remove();
        }
        if (!link || !link.isConnected) {
          link = document.createElement("link");
          link.id = "ggpp-favicon";
          link.rel = "icon";
          link.type = "image/png";
          link.setAttribute("sizes", "any");
          link.dataset.ggpp = "favicon";
          link.setAttribute("href", href);
          document.head.append(link);
        } else if (link.getAttribute("href") !== href) {
          link.setAttribute("href", href);
        }
      } finally {
        applying = false;
      }
    }

    let queued = false;
    const update = () => {
      if (queued) return;
      queued = true;
      nextFrame(() => {
        queued = false;
        apply(compute());
      });
    };

    ctx.on("gemini:generating", (on: boolean) => {
      if (on) {
        lastError = false;
        interrupted = false;
        interruptedAt = 0;
        justFinished = false;
        angle = 0;
      }
      cachedHasDraft = readHasDraft();
      update();
    });
    ctx.on("gemini:response-start", (e?: ResponseEvent) => {
      const routeConvId = gemini.route().conversationId;
      if (e?.conversationId && e.conversationId !== routeConvId && !sameConversationId(e.conversationId, routeConvId)) return;
      lastError = false;
      interrupted = false;
      interruptedAt = 0;
      justFinished = false;
      cachedHasDraft = readHasDraft();
      update();
    });
    ctx.on("gemini:reply-turn-start", (e?: ResponseEvent) => {
      const routeConvId = gemini.route().conversationId;
      if (e?.conversationId && e.conversationId !== routeConvId && !sameConversationId(e.conversationId, routeConvId)) return;
      lastError = false;
      interrupted = false;
      interruptedAt = 0;
      justFinished = false;
      cachedHasDraft = readHasDraft();
      update();
    });
    ctx.on("gemini:reply-turn-end", (e?: ResponseEvent) => {
      if (getWaitMode() !== "turn") return;
      const routeConvId = gemini.route().conversationId;
      if (e?.conversationId && e.conversationId !== routeConvId && !sameConversationId(e.conversationId, routeConvId)) return;
      if (isBusyForMode()) return;
      workflowHold = false;
      workflowHoldSince = 0;
      sawExternalLiveForConv = false;
      cachedHasDraft = readHasDraft();
      lastError = !!e?.error;
      interrupted = !!e?.interrupted;
      interruptedAt = interrupted ? Date.now() : 0;
      justFinished = !e?.error && !e?.interrupted;
      apply(compute(), true);
    });
    ctx.on("gemini:response-end", (e: ResponseEvent) => {
      const routeConvId = gemini.route().conversationId;
      if (e.conversationId !== routeConvId && !sameConversationId(e.conversationId, routeConvId)) return;
      cachedHasDraft = readHasDraft();
      if (e.interrupted) {
        interrupted = true;
        interruptedAt = Date.now();
      }
      if (getWaitMode() === "full") {
        const holdSynthesis =
          !e.error &&
          !e.interrupted &&
          (e.workflowComplete === false || Boolean(gemini.isAwaitingSubagentSynthesis?.()) || isExternallyLive());
        if (gemini.isGenerating() || holdSynthesis) {
          if (holdSynthesis) {
            workflowHold = true;
            if (!workflowHoldSince) workflowHoldSince = Date.now();
          }
          apply(compute());
          return;
        }
      } else if (isBusyForMode()) {
        apply(compute());
        return;
      }
      workflowHold = false;
      workflowHoldSince = 0;
      sawExternalLiveForConv = false;
      lastError = !!e.error;
      interrupted = !!e.interrupted;
      interruptedAt = interrupted ? Date.now() : 0;
      justFinished = !e.error && !e.interrupted;
      apply(compute(), true);
    });
    ctx.on("gemini:workflow-complete", (e?: ResponseEvent) => {
      const routeConvId = gemini.route().conversationId;
      if (e?.conversationId && e.conversationId !== routeConvId && !sameConversationId(e.conversationId, routeConvId)) return;
      workflowHold = false;
      workflowHoldSince = 0;
      sawExternalLiveForConv = false;
      if (isBusyForMode()) return;
      if (getWaitMode() === "turn") {
        apply(compute());
        return;
      }
      cachedHasDraft = readHasDraft();
      lastError = false;
      interrupted = false;
      interruptedAt = 0;
      justFinished = true;
      apply(compute(), true);
    });
    ctx.on("chatListStatus:changed", () => {
      update();
    });
    ctx.on("settings:chatStateFavicons", () => {
      if (getWaitMode() === "turn") {
        const wasHolding = workflowHold || Boolean(gemini.isAwaitingSubagentSynthesis?.());
        workflowHold = false;
        workflowHoldSince = 0;
        if (wasHolding && !isBusyForMode() && !lastError && !interrupted) {
          justFinished = true;
        }
      }
      apply(compute(), true);
    });
    ctx.on("gemini:route", () => {
      const id = gemini.route().conversationId;
      if (id === conversation || sameConversationId(id, conversation)) return;
      if (conversation === null && id !== null && isBusyForMode()) {
        conversation = id;
        update();
        return;
      }
      conversation = id;
      workflowHold = false;
      workflowHoldSince = 0;
      sawExternalLiveForConv = false;
      typedSinceSwitch = false;
      cachedHasDraft = readHasDraft();
      justFinished = false;
      lastError = false;
      interrupted = false;
      interruptedAt = 0;
      angle = 0;
      update();
    });
    ctx.on("gemini:new-chat", () => {
      workflowHold = false;
      workflowHoldSince = 0;
      sawExternalLiveForConv = false;
      typedSinceSwitch = false;
      cachedHasDraft = readHasDraft();
      justFinished = false;
      lastError = false;
      interrupted = false;
      interruptedAt = 0;
      angle = 0;
      update();
    });
    const onInput = (e: Event) => {
      if (isSilentComposer() || !isEditorTarget(e.target)) return;
      const target = e.target as { nodeType?: number; parentElement?: Element | null; value?: unknown; textContent?: string | null };
      const el = target.nodeType === 1 ? target : target.parentElement;
      const elVal = (el as { value?: unknown } | null)?.value;
      const rawText = typeof elVal === "string" ? elVal : (el?.textContent ?? "");
      const hasText = !!rawText.replace(/\u200b/g, "").trim();
      cachedHasDraft =
        hasText ||
        composerHasStagedAttachments(
          (el as unknown as Element | null)?.closest?.("[data-chat-composer-dock], input-container, form") ?? null,
        );
      typedSinceSwitch = true;
      update();
    };
    const onAttachmentChange = (e: Event) => {
      if (isSilentComposer()) return;
      if (e.type === "change") {
        const inp = e.target as HTMLInputElement | null;
        if (!inp || inp.tagName !== "INPUT" || inp.type !== "file") return;
      } else if (!isEditorTarget(e.target)) {
        return;
      }
      typedSinceSwitch = true;
      ctx.setTimeout(() => {
        if (isSilentComposer()) return;
        cachedHasDraft = readHasDraft();
        update();
      }, 120);
    };
    document.addEventListener("input", onInput, { capture: true, signal: ctx.signal });
    document.addEventListener("compositionend", onInput, { capture: true, signal: ctx.signal });
    document.addEventListener("paste", onAttachmentChange, { capture: true, signal: ctx.signal });
    document.addEventListener("drop", onAttachmentChange, { capture: true, signal: ctx.signal });
    document.addEventListener("change", onAttachmentChange, { capture: true, signal: ctx.signal });

    let headDirty = true;
    const mo = new MutationObserver(() => {
      if (applying) return;
      headDirty = true;
      if (!link?.isConnected || others().length) {
        current = null;
        update();
      }
    });
    const headRoot = document.head ?? document.documentElement ?? document;
    if (headRoot) {
      mo.observe(headRoot, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["href", "rel", "type", "sizes", "media"],
      });
    }
    ctx.cleanup(() => mo.disconnect());

    // Gecko (Firefox / Zen Browser) batches initial HTML <link rel="icon" sizes="512x512">
    // entries in FaviconLoader until `pageshow` + 500ms (ICON_LOAD_DELAY) and ignores DOMLinkRemoved.
    // Re-appending the existing #ggpp-favicon link after pageshow/load fires a fresh post-batch
    // DOMLinkAdded without allocating a second <link> node.
    const reassertFaviconLink = () => {
      apply(compute(), true);
      if (!link?.isConnected || !document.head) return;
      applying = true;
      try {
        link.remove();
        document.head.append(link);
      } finally {
        applying = false;
      }
    };
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      const onPageShowOrLoad = () => {
        reassertFaviconLink();
        ctx.setTimeout?.(reassertFaviconLink, 650);
        ctx.setTimeout?.(reassertFaviconLink, 1600);
      };
      window.addEventListener("pageshow", onPageShowOrLoad, { signal: ctx.signal });
      window.addEventListener("load", onPageShowOrLoad, { signal: ctx.signal });
    }

    ctx.setInterval(() => {
      if (document.hidden && current !== "rotate" && !isBusyForMode()) return;
      const state = compute();
      if (state === "rotate") {
        const animatesAngle = ctx.settings.style === "badge";
        if (
          animatesAngle &&
          !(typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches)
        ) {
          angle = (angle + 45) % 360;
          apply(state, true);
          return;
        }
        if (state !== current || !link?.isConnected || headDirty || others().length > 0) {
          headDirty = false;
          apply(state, true);
        }
        return;
      }
      if (state !== current || !link?.isConnected || headDirty) {
        headDirty = false;
        apply(state);
      }
    }, 188);

    apply(compute(), true);
    ctx.cleanup(() => restore());
  },
});
