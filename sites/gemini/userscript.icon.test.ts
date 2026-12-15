/**
 * Userscript @icon: Gemini CDN concave sparkle + dual ++ transparent cutouts.
 * Primary @icon is data:image/svg+xml;base64 (Violentmonkey 2.50.0-supported).
 * Google trademarks are not covered by the GPL; this tree does not claim Google trademark authorization.
 */
import { expect, test, describe } from "bun:test";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SITE = HERE;
const ROOT = resolve(HERE, "../..");
const CFG_PATH = join(SITE, "userscript.json");
const US_SVG = join(ROOT, "static/icons/userscript.svg");
const CDN_ORIGINAL = join(SITE, "gemini-cdn-original.svg");

/** Box review drafts copied verbatim 2026-11-18 (Asia/Shanghai). */
const EXPECT_SVG_SHA256 =
  "fd99751a0ef71004349065a79b9674db6453a82ff05442e2cf601848069bdfb5";
const EXPECT_CDN_ORIGINAL_SHA256 =
  "70648972251464cd382d1418e126a5167ad2d7f18b42f06a4ce18866cb0d9831";
const CDN_ORIGINAL_URL =
  "https://storage.googleapis.com/gweb-gemini-cdn/gemini/uploads/c546a20243c57b297546630cf76e417a2483acb8.svg";

function sha256(buf: Buffer | string) {
  return createHash("sha256").update(buf).digest("hex");
}

function loadCfg(path = CFG_PATH) {
  return JSON.parse(readFileSync(path, "utf8")) as {
    icon?: string;
    version?: string;
    name?: string;
  };
}

function iconHeaderLine(cfg: { icon?: string }) {
  if (!cfg.icon) return null;
  return `// @icon         ${cfg.icon}`;
}

function parseSvgDataUri(uri: string) {
  const m = /^data:image\/svg\+xml;base64,([A-Za-z0-9+/]+=*)$/.exec(uri);
  if (!m) throw new Error("not a data:image/svg+xml;base64 URI");
  if (uri.includes("\n") || uri.includes("\r")) throw new Error("URI must be single-line");
  const buf = Buffer.from(m[1], "base64");
  const text = buf.toString("utf8");
  if (!text.includes("<svg") || !text.includes("</svg>")) throw new Error("decoded SVG missing root");
  return { buf, text };
}

function starPathFromSvg(svg: string) {
  const m = /<path[^>]*\sd="([^"]+)"/.exec(svg);
  if (!m) throw new Error("missing path d");
  return m[1];
}

describe("GG++ userscript @icon (SVG data URI + ++ cutouts)", () => {
  test("name/version unchanged; SVG data URI single-line; decode hash matches SVG file", () => {
    const cfg = loadCfg();
    expect(cfg.name).toBe("GG++");
    expect(cfg.version).toBe(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version);
    const { buf, text } = parseSvgDataUri(cfg.icon!);
    expect(sha256(buf)).toBe(EXPECT_SVG_SHA256);
    expect(buf.equals(readFileSync(US_SVG))).toBe(true);
    expect(text).toContain('fill-rule="evenodd"');
    expect(cfg.icon!).not.toMatch(/[\r\n]/);
    // simulate USPP header line: no truncation of value
    const line = iconHeaderLine(cfg)!;
    expect(line).toBe(`// @icon         ${cfg.icon}`);
    expect(line.split("\n")).toHaveLength(1);
    expect(cfg.icon!.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(cfg.icon!.startsWith("data:image/png")).toBe(false);
  });

  test("SVG file matches box review hash; CDN star curve kept; ++ evenodd holes; no sliders", () => {
    const svgBuf = readFileSync(US_SVG);
    expect(sha256(svgBuf)).toBe(EXPECT_SVG_SHA256);
    const svg = svgBuf.toString("utf8");
    expect(svg).toContain("#4893FC");
    expect(svg).toContain("#969DFF");
    expect(svg).toContain("#BD99FE");
    expect(svg).toContain('fill-rule="evenodd"');
    expect(svg).toContain("M21.200,26.300");
    expect(svg).toContain("M39.800,26.300");
    expect(svg).not.toContain("clipPath");
    expect(svg).not.toContain("ggppStarClip");
    expect(svg).not.toMatch(/slider/i);
    expect(svg).not.toContain('rect x="16" y="24.5"');
    expect(svg).not.toContain('circle cx="41" cy="27.75"');
    expect(existsSync(CDN_ORIGINAL)).toBe(true);
    expect(sha256(readFileSync(CDN_ORIGINAL))).toBe(EXPECT_CDN_ORIGINAL_SHA256);
    const origStar = starPathFromSvg(readFileSync(CDN_ORIGINAL, "utf8"));
    expect(starPathFromSvg(svg).startsWith(origStar)).toBe(true);
    expect(CDN_ORIGINAL_URL).toContain("gweb-gemini-cdn");
  });

  test("cwd-independent resolution", () => {
    const prev = process.cwd();
    try {
      process.chdir("/tmp");
      expect(loadCfg(join(SITE, "userscript.json")).icon?.startsWith("data:image/svg+xml;base64,")).toBe(true);
    } finally {
      process.chdir(prev);
    }
  });

  test("USPP-style @icon header is data URI only", () => {
    const cfg = loadCfg();
    const line = iconHeaderLine(cfg)!;
    expect(line.startsWith("// @icon")).toBe(true);
    expect(line).toContain(cfg.icon!);
    expect(line).not.toMatch(/https?:\/\//);
  });
});
