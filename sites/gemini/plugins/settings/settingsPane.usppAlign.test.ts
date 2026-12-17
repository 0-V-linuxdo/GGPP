import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(resolve(HERE, "settings.css"), "utf8");
const index = readFileSync(resolve(HERE, "index.ts"), "utf8");
const js = readFileSync(resolve(HERE, "../../../../userscript/GGPP.user.js"), "utf8");

test("plugins pane does not inject hideBlue heartbeat", () => {
  expect(index).not.toContain("runtimeFingerprint");
  expect(index).not.toContain("ggpp-runtime-fp");
  expect(index).not.toContain("GGPP-HB-");
  expect(js).not.toContain("GGPP-HB-20261118-R1");
  expect(js).not.toContain("ggpp-runtime-fp");
});

test("category tabs match USPP nowrap + overflow-x, not wrap", () => {
  const cats = css.slice(css.indexOf(".ggpp-cats {"), css.indexOf(".ggpp-cat {"));
  expect(cats).toContain("flex-wrap: nowrap");
  expect(cats).toContain("overflow-x: auto");
  expect(cats).not.toContain("flex-wrap: wrap");
  expect(css).toContain("white-space: nowrap");
  expect(js).toContain(".ggpp-cats::-webkit-scrollbar { display: none; }");
});

test("Recent tab is omitted when no plugin has updated, like USPP", () => {
  expect(index).toContain("const hasRecent = all.some((p) => !!p.def.updated)");
  expect(index).toContain('...(hasRecent ? (["Recent"] as const) : [])');
  expect(js).toContain('...hasRecent ? ["Recent"] : []');
});

test("search placeholder uses visible plugin count, not the active category", () => {
  expect(index).toContain("Search ${visible().length} plugins...");
  expect(js).toContain("Search ${visible().length} plugins...");
  expect(index).not.toContain("Search ${count} plugins...");
});
