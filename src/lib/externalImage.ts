/**
 * CSP-safe external image loader for userscript plugins running on gemini.google.com.
 *
 * gemini.google.com enforces a strict Content-Security-Policy `img-src` directive that
 * only allows Google-owned origins plus `blob:` and `data:`. Directly setting
 * `<img src="https://raw.githubusercontent.com/...">` is blocked by the browser.
 *
 * This helper fetches external image URLs via the privileged `GM.xmlHttpRequest` /
 * `GM_xmlhttpRequest` API (which bypasses page CSP & CORS), validates/sniffs the
 * image MIME type, optionally downscales raster images on an offscreen `<canvas>`,
 * and returns a self-contained `data:image/...;base64,...` URI.
 */

export interface ExternalImageOptions {
  /** Maximum width/height in pixels for raster downscaling (default: 128). Set 0 to skip scaling. */
  maxSize?: number;
  /** Center-crop raster images into a square before scaling (useful for avatars). */
  cropSquare?: boolean;
  /** Maximum encoded data URL length in characters (default: 131072 = 128 KiB). */
  maxDataUrlLength?: number;
  /** Request timeout in milliseconds (default: 15000). */
  timeoutMs?: number;
}

type GmXhrDetails = {
  method: "GET";
  url: string;
  responseType: "blob" | "arraybuffer";
  timeout?: number;
  anonymous?: boolean;
  headers?: Record<string, string>;
  onload?: (res: GmXhrResponse) => void;
  onerror?: (err: unknown) => void;
  ontimeout?: () => void;
};

type GmXhrResponse = {
  status?: number;
  response?: unknown;
  responseHeaders?: string;
};

type GmXhrFn = (details: GmXhrDetails) => unknown;

const GOOGLE_CSP_IMG_HOST_RE =
  /(?:^|\.)(?:google\.com|googleusercontent\.com|gstatic\.com|ggpht\.com|youtube\.com|youtube-nocookie\.com|ytimg\.com)$/i;

/** Returns true if the URL is already allowed by gemini.google.com's `img-src` CSP. */
export function isCspAllowedGeminiImageUrl(url: string): boolean {
  const s = url.trim();
  if (/^(?:data:image\/|blob:)/i.test(s)) return true;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:") return false;
    return GOOGLE_CSP_IMG_HOST_RE.test(u.hostname);
  } catch {
    return false;
  }
}

/** Sniff an image MIME type from raw bytes, declared MIME type, or URL extension. */
export function sniffImageMime(bytes: Uint8Array, declaredMime = "", url = ""): string | null {
  // 1. Magic-byte detection (most reliable, also handles application/octet-stream from CDNs/raw GitHub).
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  if (bytes.length >= 4 && bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) {
    return "image/x-icon";
  }

  // Check text prefix for SVG vs HTML error page.
  const headLen = Math.min(bytes.length, 512);
  let head = "";
  for (let i = 0; i < headLen; i++) head += String.fromCharCode(bytes[i]);
  const trimmedHead = head.trimStart();
  if (/^<(?:!doctype\s+html|html[\s>])/i.test(trimmedHead)) {
    return null;
  }
  if (/^<svg[\s>]/i.test(trimmedHead) || (/^<\?xml/i.test(trimmedHead) && /<svg[\s>]/i.test(trimmedHead))) {
    return "image/svg+xml";
  }

  // 2. Declared Content-Type header / blob.type.
  const cleanDeclared = declaredMime.split(";")[0]?.trim().toLowerCase() ?? "";
  if (/^image\/(?:png|jpeg|jpg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon|avif)$/i.test(cleanDeclared)) {
    return cleanDeclared === "image/jpg" ? "image/jpeg" : cleanDeclared;
  }

  // 3. Extension fallback for non-HTML responses with generic MIME.
  const path = url.split(/[?#]/, 1)[0]?.toLowerCase() ?? "";
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
  if (path.endsWith(".webp")) return "image/webp";
  if (path.endsWith(".gif")) return "image/gif";
  if (path.endsWith(".svg")) return "image/svg+xml";
  if (path.endsWith(".ico")) return "image/x-icon";
  return null;
}

function parseContentTypeHeader(headers: string | undefined): string {
  if (!headers) return "";
  const m = /(?:^|\r?\n)content-type\s*:\s*([^\r\n]+)/i.exec(headers);
  return m?.[1]?.trim() ?? "";
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function resolveGmXhr(): GmXhrFn | null {
  const g = globalThis as unknown as {
    GM?: { xmlHttpRequest?: GmXhrFn };
    GM_xmlhttpRequest?: GmXhrFn;
  };
  if (typeof g.GM?.xmlHttpRequest === "function") return g.GM.xmlHttpRequest.bind(g.GM);
  if (typeof g.GM_xmlhttpRequest === "function") return g.GM_xmlhttpRequest;
  return null;
}

const IMAGE_ACCEPT_HEADER = "image/avif,image/webp,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5";
const SITE_ICON_PATH_RE =
  /(?:^|\/)(?:favicon|apple-touch-icon|touch-icon|mstile|mask-icon|site-icon|app-icon|icon|logo)[^/]*\.(?:png|ico|svg|webp|jpg|jpeg)$/i;
const RETRYABLE_HTTP_STATUSES = new Set([401, 403, 406, 429, 503]);

/** True when a URL path looks like a site favicon / touch icon (safe for Google favicon fallback on WAF 403). */
export function isSiteIconUrl(url: string): boolean {
  try {
    const u = new URL(url.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    return SITE_ICON_PATH_RE.test(u.pathname);
  } catch {
    return false;
  }
}

/** Build a first-party Google favicon service URL for the host of `url` when direct fetch is WAF-blocked. */
export function buildGoogleFaviconFallbackUrl(url: string, size = 128): string | null {
  try {
    const u = new URL(url.trim());
    if (!u.hostname || GOOGLE_CSP_IMG_HOST_RE.test(u.hostname)) return null;
    const sz = Math.max(16, Math.min(256, Math.round(size)));
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(u.hostname)}&sz=${sz}`;
  } catch {
    return null;
  }
}

async function gmFetchOnce(
  gmXhr: GmXhrFn,
  url: string,
  timeoutMs: number,
  opts: { anonymous: boolean; headers?: Record<string, string> },
): Promise<{ status: number; bytes: Uint8Array | null; contentType: string }> {
  const res = await new Promise<GmXhrResponse>((resolve, reject) => {
    try {
      gmXhr({
        method: "GET",
        url,
        responseType: "arraybuffer",
        timeout: timeoutMs,
        anonymous: opts.anonymous,
        ...(opts.headers ? { headers: opts.headers } : {}),
        onload: (r) => resolve(r),
        onerror: () => reject(new Error("Network error while fetching external image.")),
        ontimeout: () => reject(new Error("Timed out while fetching external image.")),
      });
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });

  const status = typeof res.status === "number" ? res.status : 0;
  let bytes: Uint8Array | null = null;
  let blobType = "";
  if (res.response instanceof ArrayBuffer) {
    bytes = new Uint8Array(res.response);
  } else if (ArrayBuffer.isView(res.response)) {
    bytes = new Uint8Array(res.response.buffer, res.response.byteOffset, res.response.byteLength);
  } else if (typeof Blob !== "undefined" && res.response instanceof Blob) {
    blobType = res.response.type || "";
    bytes = new Uint8Array(await res.response.arrayBuffer());
  }
  const contentType = parseContentTypeHeader(res.responseHeaders) || blobType;
  return { status, bytes, contentType };
}

async function fetchRawBytesViaGm(
  url: string,
  timeoutMs: number,
): Promise<{ bytes: Uint8Array; contentType: string; resolvedUrl: string }> {
  const gmXhr = resolveGmXhr();
  if (!gmXhr) {
    throw new Error("GM.xmlHttpRequest is unavailable in this environment.");
  }

  const isUsableImage = (r: { status: number; bytes: Uint8Array | null; contentType: string }, u: string) =>
    r.status >= 200 && r.status < 300 && !!r.bytes && r.bytes.length > 0 && !!sniffImageMime(r.bytes, r.contentType, u);

  // Stage 1: Anonymous direct fetch (clean, no cookies leaked).
  let first = await gmFetchOnce(gmXhr, url, timeoutMs, {
    anonymous: true,
    headers: { Accept: IMAGE_ACCEPT_HEADER },
  });
  if (isUsableImage(first, url)) {
    return { bytes: first.bytes!, contentType: first.contentType, resolvedUrl: url };
  }

  // Stage 2: Retry with browser cookies + same-origin Referer/Origin for anti-hotlink CDNs & WAF clearances.
  const shouldRetryAuth =
    RETRYABLE_HTTP_STATUSES.has(first.status) ||
    (first.status >= 200 && first.status < 300 && (!first.bytes?.length || !sniffImageMime(first.bytes, first.contentType, url)));
  if (shouldRetryAuth) {
    try {
      const origin = new URL(url).origin;
      const retry = await gmFetchOnce(gmXhr, url, timeoutMs, {
        anonymous: false,
        headers: {
          Accept: IMAGE_ACCEPT_HEADER,
          Referer: `${origin}/`,
          Origin: origin,
        },
      });
      if (isUsableImage(retry, url)) {
        return { bytes: retry.bytes!, contentType: retry.contentType, resolvedUrl: url };
      }
      first = retry;
    } catch {
      // Keep original failure for potential favicon fallback below.
    }
  }

  // Stage 3: For WAF-blocked site icons (e.g. apple-touch-icon.png / favicon.ico returning 403),
  // fall back to Google's first-party favicon service for the same host.
  if (isSiteIconUrl(url)) {
    const fallbackUrl = buildGoogleFaviconFallbackUrl(url, 128);
    if (fallbackUrl) {
      try {
        const fb = await gmFetchOnce(gmXhr, fallbackUrl, timeoutMs, {
          anonymous: true,
          headers: { Accept: IMAGE_ACCEPT_HEADER },
        });
        if (isUsableImage(fb, fallbackUrl)) {
          return { bytes: fb.bytes!, contentType: fb.contentType, resolvedUrl: fallbackUrl };
        }
      } catch {
        // Fall through to report the original error below.
      }
    }
  }

  if (first.status < 200 || first.status >= 300) {
    throw new Error(`HTTP ${first.status || "error"} while fetching image.`);
  }
  if (!first.bytes || first.bytes.length === 0) {
    throw new Error("Empty image response.");
  }
  return { bytes: first.bytes, contentType: first.contentType, resolvedUrl: url };
}

async function downscaleRasterToDataUrl(
  bytes: Uint8Array,
  mime: string,
  maxSize: number,
  cropSquare: boolean,
): Promise<string | null> {
  if (maxSize <= 0 || mime === "image/svg+xml" || mime === "image/gif") return null;
  if (typeof createImageBitmap !== "function" || typeof document === "undefined" || typeof Blob === "undefined") {
    return null;
  }
  try {
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const bmp = await createImageBitmap(new Blob([buf], { type: mime }));
    try {
      const srcW = bmp.width;
      const srcH = bmp.height;
      if (!srcW || !srcH) return null;
      const canvas = document.createElement("canvas");
      if (cropSquare) {
        const side = Math.min(srcW, srcH);
        const out = Math.min(maxSize, side);
        canvas.width = out;
        canvas.height = out;
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.drawImage(bmp, (srcW - side) / 2, (srcH - side) / 2, side, side, 0, 0, out, out);
      } else {
        const scale = Math.min(1, maxSize / Math.max(srcW, srcH));
        const outW = Math.max(1, Math.round(srcW * scale));
        const outH = Math.max(1, Math.round(srcH * scale));
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.drawImage(bmp, 0, 0, outW, outH);
      }
      return canvas.toDataURL("image/png");
    } finally {
      bmp.close?.();
    }
  } catch {
    return null;
  }
}

/**
 * Fetch an external image URL via `GM.xmlHttpRequest` and return a CSP-safe `data:image/...` URL.
 * Already-inlined `data:image/...` inputs are returned as-is.
 */
export async function fetchExternalImageAsDataUrl(rawUrl: string, opts: ExternalImageOptions = {}): Promise<string> {
  const url = rawUrl.trim();
  if (/^data:image\//i.test(url)) return url;
  if (!/^https?:\/\//i.test(url)) {
    throw new Error("Unsupported image URL scheme.");
  }

  const maxSize = opts.maxSize ?? 128;
  const cropSquare = !!opts.cropSquare;
  const maxDataUrlLength = opts.maxDataUrlLength ?? 131072;
  const timeoutMs = opts.timeoutMs ?? 15000;

  const { bytes, contentType, resolvedUrl } = await fetchRawBytesViaGm(url, timeoutMs);
  const mime = sniffImageMime(bytes, contentType, resolvedUrl);
  if (!mime) {
    throw new Error("URL did not return a valid image.");
  }

  const scaled = await downscaleRasterToDataUrl(bytes, mime, maxSize, cropSquare);
  if (scaled && scaled.length <= maxDataUrlLength) {
    return scaled;
  }

  const dataUrl = `data:${mime};base64,${bytesToBase64(bytes)}`;
  if (dataUrl.length > maxDataUrlLength) {
    throw new Error("Image is too large to embed (exceeds 128 KB).");
  }
  return dataUrl;
}
